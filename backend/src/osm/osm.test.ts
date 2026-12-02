import { describe, expect, it } from 'vitest'
import type { Point } from '../geo/polygon.ts'
import { keepCentral, parseFootprints, parseMetres, resolveParts, type OsmElement } from './footprints.ts'
import { buildingsQuery } from './query.ts'

const geometry = (points: number[][]) => points.map(([lon, lat]) => ({ lon, lat }))
const box = (x: number, y: number, size: number) => [[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]
const way = (id: number, points: number[][], tags: Record<string, string> = { building: 'yes' }): OsmElement => ({
    type: 'way',
    id,
    tags,
    geometry: geometry(points),
})

describe('buildingsQuery', () => {
    it('measures every `around` from the place itself, not from earlier results', () => {
        const query = buildingsQuery({ type: 'node', id: 77, radius: 2000 })
        expect(query).toContain('node(77)->.place;')
        expect(query.match(/around/g)).toHaveLength(5)
        expect(query.match(/around\.place:2000/g)).toHaveLength(5)
    })

    it('offsets relation ids into the area id space', () => {
        expect(buildingsQuery({ type: 'relation', id: 123 })).toContain('area:3600000123')
    })

    it('turns a way into a search area', () => {
        expect(buildingsQuery({ type: 'way', id: 55 })).toContain('way(55);map_to_area->.place;')
    })

    it('orders an area as south, west, north, east', () => {
        const bounds = { south: 1, west: 2, north: 3, east: 4 }
        expect(buildingsQuery({ type: 'area', bounds })).toContain("way['building'](1,2,3,4)")
    })
})

describe('heights', () => {
    const heights = (tags: Record<string, string>) => {
        const [{ base, top }] = parseFootprints([way(1, box(0, 0, 1), { building: 'yes', ...tags })])
        return { base, top }
    }

    it('reads the units OSM allows', () => {
        expect(parseMetres('12')).toBe(12)
        expect(parseMetres('12.5 m')).toBe(12.5)
        expect(parseMetres('12,5')).toBe(12.5)
        expect(parseMetres("40'")).toBeCloseTo(12.192)
        expect(parseMetres('tall')).toBeUndefined()
        expect(parseMetres(undefined)).toBeUndefined()
    })

    it('prefers the measured height, then the levels, then a default', () => {
        expect(heights({ height: '20', 'building:levels': '3' }).top).toBe(20)
        expect(heights({ 'building:levels': '5' }).top).toBe(15)
        expect(heights({ 'building:levels': 'abc' }).top).toBe(9)
        expect(heights({}).top).toBe(9)
    })

    it('lifts parts that start above the ground', () => {
        expect(heights({ height: '30', min_height: '12' })).toEqual({ base: 12, top: 30 })
        expect(heights({ 'building:levels': '6', 'building:min_level': '2' })).toEqual({ base: 6, top: 18 })
    })

    it('never ends below where it starts', () => {
        expect(heights({ min_height: '40' })).toEqual({ base: 40, top: 43 })
    })
})

describe('parseFootprints', () => {
    const relation = (members: OsmElement['members'], tags = {}): OsmElement => ({
        type: 'relation',
        id: 9,
        tags: { type: 'multipolygon', building: 'yes', ...tags },
        members,
    })
    const member = (ref: number, role: string, points: number[][]) => ({ type: 'way', ref, role, geometry: geometry(points) })

    it('keeps courtyards as holes', () => {
        const [footprint, ...rest] = parseFootprints([
            relation([member(1, 'outer', box(0, 0, 10)), member(2, 'inner', box(4, 4, 2))]),
        ])
        expect(rest).toHaveLength(0)
        expect(footprint.outer).toHaveLength(4)
        expect(footprint.holes).toHaveLength(1)
    })

    it('gives each courtyard to the outline around it', () => {
        const footprints = parseFootprints([
            relation([
                member(1, 'outer', box(0, 0, 10)),
                member(2, 'outer', box(20, 0, 10)),
                member(3, 'inner', box(24, 4, 2)),
            ]),
        ])
        expect(footprints.map((f) => f.holes.length)).toEqual([0, 1])
    })

    it('joins an outline that is split across ways into one building', () => {
        const footprints = parseFootprints([
            relation([member(1, 'outer', [[0, 0], [4, 0], [4, 4]]), member(2, 'outer', [[0, 0], [0, 4], [4, 4]])]),
        ])
        expect(footprints).toHaveLength(1)
        expect(footprints[0].outer).toHaveLength(4)
    })

    it('does not draw a building twice when its outline way is tagged too', () => {
        const outline = box(0, 0, 10)
        expect(parseFootprints([way(1, outline), relation([member(1, 'outer', outline)])])).toHaveLength(1)
    })

    it('stands a small square in for a building mapped as a point', () => {
        const [{ outer }] = parseFootprints([{ type: 'node', id: 1, lat: 60, lon: 20, tags: { building: 'yes' } }])
        const width = (outer[1][0] - outer[0][0]) * 111320 * Math.cos((60 * Math.PI) / 180)
        const height = (outer[2][1] - outer[1][1]) * 111320
        expect(width).toBeCloseTo(16, 6)
        expect(height).toBeCloseTo(16, 6)
    })

    it('skips entrances, non-buildings and broken outlines', () => {
        const clipped = { ...way(1, []), geometry: [{ lon: 0, lat: 0 }, null, { lon: 1, lat: 1 }] }
        const entrance: OsmElement = { type: 'node', id: 2, lat: 1, lon: 1, tags: { building: 'entrance' } }
        expect(parseFootprints([clipped, entrance, way(3, box(0, 0, 1), { building: 'no' })])).toEqual([])
    })
})

describe('resolveParts', () => {
    const E = 1e-4 // about 10 m
    const outline = way(1, box(0, 0, 10 * E), { building: 'yes', height: '50' })
    const part = (id: number, points: number[][], tags = {}) => way(id, points, { 'building:part': 'yes', ...tags })
    const half = (x: number) => [[x, 0], [x + 5 * E, 0], [x + 5 * E, 10 * E], [x, 10 * E], [x, 0]]

    it('replaces an outline that its parts cover', () => {
        const result = resolveParts(parseFootprints([outline, part(2, half(0)), part(3, half(5 * E))]))
        expect(result).toHaveLength(2)
        expect(result.every((f) => f.isPart && f.site)).toBe(true)
    })

    it('keeps an outline when only a detail is mapped', () => {
        expect(resolveParts(parseFootprints([outline, part(2, box(0, 0, 2 * E))]))).toHaveLength(2)
    })

    it('does not count raised parts as covering the ground plan', () => {
        const raised = part(2, box(0, 0, 10 * E), { min_height: '20', height: '30' })
        expect(resolveParts(parseFootprints([outline, raised]))).toHaveLength(2)
    })
})

describe('keepCentral', () => {
    it('keeps the buildings nearest the middle', () => {
        const at = (x: number) => ({ outer: [[x, 0], [x + 1, 0], [x, 1]] as Point[], holes: [], base: 0, top: 9, isPart: false })
        const kept = keepCentral([at(-50), at(-1), at(0), at(1), at(50)], 3)
        expect(kept.map((f) => f.outer[0][0]).sort((a, b) => a - b)).toEqual([-1, 0, 1])
    })
})
