import { describe, expect, it } from 'vitest'
import { describeBuilding, groupBuildings, keepCentral, parseFootprints, parseMetres, type OsmElement } from './footprints.ts'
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
    it('orders an area as south, west, north, east', () => {
        const query = buildingsQuery({ south: 1, west: 2, north: 3, east: 4 }, 90)
        expect(query).toContain("way['building'](1.000000,2.000000,3.000000,4.000000)")
        expect(query).toContain('[timeout:90]')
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

describe('groupBuildings', () => {
    const E = 1e-4 // about 10 m
    const outline = way(1, box(0, 0, 10 * E), { building: 'yes', height: '50' })
    const part = (id: number, points: number[][], tags = {}) => way(id, points, { 'building:part': 'yes', ...tags })
    const half = (x: number) => [[x, 0], [x + 5 * E, 0], [x + 5 * E, 10 * E], [x, 10 * E], [x, 0]]
    const group = (...elements: OsmElement[]) =>
        groupBuildings(parseFootprints(elements)).map((b) => ({ id: b.outline.source.id, drawn: b.solids.map((s) => s.source.id) }))

    it('replaces an outline that its parts cover', () => {
        expect(group(outline, part(2, half(0)), part(3, half(5 * E)))).toEqual([{ id: 1, drawn: [2, 3] }])
    })

    it('keeps an outline when only a detail is mapped', () => {
        expect(group(outline, part(2, box(0, 0, 2 * E)))).toEqual([{ id: 1, drawn: [2, 1] }])
    })

    it('does not count raised parts as covering the ground plan', () => {
        const raised = part(2, box(0, 0, 10 * E), { min_height: '20', height: '30' })
        expect(group(outline, raised)).toEqual([{ id: 1, drawn: [2, 1] }])
    })

    it('draws a part without a building around it on its own', () => {
        expect(group(outline, part(2, box(1, 1, E)))).toEqual([{ id: 1, drawn: [1] }, { id: 2, drawn: [2] }])
    })
})

describe('keepCentral', () => {
    it('keeps the buildings nearest the middle', () => {
        const buildings = groupBuildings(parseFootprints([-50, -1, 0, 1, 50].map((x, i) => way(i, box(x, 0, 0.5)))))
        const kept = keepCentral(buildings, 3)
        expect(kept.map((b) => b.outline.outer[0][0]).sort((a, b) => a - b)).toEqual([-1, 0, 1])
    })
})

describe('describeBuilding', () => {
    const describeTags = (tags: Record<string, string>) =>
        describeBuilding(groupBuildings(parseFootprints([way(7, box(0, 0, 1), tags)]))[0])

    it('collects what is known', () => {
        const tags = {
            building: 'train_station',
            name: 'სადგური',
            'name:en': 'Station',
            'addr:street': 'Main Street',
            'addr:housenumber': '5a',
            height: '21.34',
            'building:levels': '4',
            start_date: '1952',
        }
        expect(describeTags(tags)).toEqual({
            osm: 'way/7',
            name: 'Station',
            kind: 'train station',
            address: 'Main Street 5a',
            height: 21.3,
            heightSource: 'measured',
            levels: 4,
            built: '1952',
        })
    })

    it('takes the height from the tallest part', () => {
        const tower = way(8, box(0, 0, 1), { 'building:part': 'yes', 'building:levels': '18' })
        const [mall] = groupBuildings(parseFootprints([way(7, box(0, 0, 1), { building: 'retail' }), tower]))
        expect(describeBuilding(mall)).toMatchObject({ osm: 'way/7', height: 54, heightSource: 'levels', levels: 18 })
    })

    it('says when the height is only an assumption', () => {
        expect(describeTags({ building: 'yes', 'building:levels': '5' })).toMatchObject({ height: 15, heightSource: 'levels' })
        const unknown = describeTags({ building: 'yes' })
        expect(unknown).toMatchObject({ height: 9, heightSource: 'assumed' })
        expect(unknown.kind).toBeUndefined()
    })
})
