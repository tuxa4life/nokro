import type { VectorTile } from '@mapbox/vector-tile'
import { TREE, TREE_CELLS, treeSpot } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { plantTrees } from './planting.ts'

const [X, Y] = [10230, 6100] // Tbilisi, where a tile is 1826 m wide
const EXTENT = 4096
const METRE = EXTENT / 1826

type Line = [x: number, y: number][]
interface Feature {
    type: 2 | 3
    properties: Record<string, string>
    lines: Line[]
}

const box = (left: number, top: number, right: number, bottom: number): Line => [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]]
const area = (properties: Record<string, string>, ...lines: Line[]): Feature => ({ type: 3, properties, lines })
const line = (properties: Record<string, string>, ...lines: Line[]): Feature => ({ type: 2, properties, lines })
const everywhere = box(-64, -64, EXTENT + 64, EXTENT + 64)

const plant = (layers: Record<string, Feature[]>) => {
    const read = Object.entries(layers).map(([name, features]) => [
        name,
        {
            extent: EXTENT,
            length: features.length,
            feature: (i: number) => ({ ...features[i], loadGeometry: () => features[i].lines.map((l) => l.map(([x, y]) => ({ x, y }))) }),
        },
    ])
    const grid = plantTrees({ layers: Object.fromEntries(read) } as unknown as VectorTile, X, Y)
    /** Every tree, in the tile's units. */
    const trees = [...grid.keys()]
        .filter((cell) => grid[cell] !== TREE.none)
        .map((cell) => ({ kind: grid[cell], at: treeSpot(X, Y, cell).map((part) => part * EXTENT) }))
    return { grid, trees }
}

describe('plantTrees', () => {
    it('plants woods densely and parks loosely, and nothing elsewhere', () => {
        const { trees } = plant({
            landcover: [
                area({ class: 'wood', subclass: 'forest' }, box(0, 0, 1000, 1000)),
                area({ class: 'grass', subclass: 'park' }, box(2000, 0, 3000, 1000)),
                area({ class: 'grass', subclass: 'grass' }, box(0, 2000, 1000, 3000)),
            ],
        })
        const [wood, park] = [TREE.wood, TREE.park].map((kind) => trees.filter((tree) => tree.kind === kind))
        const hectares = (1000 / METRE / 100) ** 2
        expect(wood.length / hectares).toBeGreaterThan(150)
        expect(park.length / hectares).toBeGreaterThan(25)
        expect(park.length / hectares).toBeLessThan(55)
        expect(wood.length + park.length).toBe(trees.length)
        for (const { at: [x, y] } of wood) expect(x < 1000 && y < 1000).toBe(true)
        for (const { at: [x, y] } of park) expect(x > 2000 && x < 3000 && y < 1000).toBe(true)
    })

    it('leaves clearings and the ground between separate woods empty', () => {
        const clearing = box(1000, 1000, 2000, 2000).toReversed() as Line
        const { trees } = plant({ landcover: [area({ class: 'wood' }, box(500, 500, 2500, 2500), clearing, box(3000, 3000, 3500, 3500))] })
        const count = (left: number, top: number, right: number, bottom: number) =>
            trees.filter(({ at: [x, y] }) => x > left && x < right && y > top && y < bottom).length
        expect(count(1000, 1000, 2000, 2000)).toBe(0)
        expect(count(2500, 2500, 3000, 3000)).toBe(0)
        expect(count(3000, 3000, 3500, 3500)).toBeGreaterThan(400)
    })

    it('treats a wood within a park as a wood', () => {
        const wood = area({ class: 'wood' }, everywhere)
        const park = area({ class: 'grass', subclass: 'park' }, everywhere)
        expect(plant({ landcover: [wood, park] }).grid).toEqual(plant({ landcover: [park, wood] }).grid)
        expect(plant({ landcover: [park, wood] }).trees.every(({ kind }) => kind === TREE.wood)).toBe(true)
    })

    it('keeps trees off roads, walls, water and pitches', () => {
        const middle = box(1500, 1500, 2500, 2500)
        const cases: [string, Record<string, Feature[]>, (x: number, y: number) => number][] = [
            ['road', { transportation: [line({ class: 'primary' }, [[-64, 2048], [EXTENT + 64, 2048]])] }, (_, y) => Math.abs(y - 2048) - 6 * METRE],
            ['building', { building: [area({}, middle)] }, (x, y) => Math.max(Math.abs(x - 2000), Math.abs(y - 2000)) - 500 - 1.7 * METRE],
            ['lake', { water: [area({ class: 'lake' }, middle)] }, (x, y) => Math.max(Math.abs(x - 2000), Math.abs(y - 2000)) - 500],
            ['pitch', { landuse: [area({ class: 'pitch' }, middle)] }, (x, y) => Math.max(Math.abs(x - 2000), Math.abs(y - 2000)) - 500],
        ]
        const landcover = [area({ class: 'wood' }, everywhere)]
        const all = plant({ landcover }).trees.length
        for (const [name, layers, clearance] of cases) {
            const { trees } = plant({ landcover, ...layers })
            expect(trees.length, name).toBeLessThan(all)
            expect(Math.min(...trees.map(({ at: [x, y] }) => clearance(x, y))), name).toBeGreaterThan(0)
        }
    })

    it('grows trees over tunnels and under cable cars', () => {
        const landcover = [area({ class: 'wood' }, everywhere)]
        const across: Line = [[0, 2048], [EXTENT, 2048]]
        const transportation = [line({ class: 'motorway', brunnel: 'tunnel' }, across), line({ class: 'aerialway' }, across)]
        expect(plant({ landcover, transportation }).grid).toEqual(plant({ landcover }).grid)
    })

    it('leaves a tile without woods or parks empty', () => {
        expect(plant({}).grid).toEqual(new Uint8Array(TREE_CELLS ** 2))
        expect(plant({ landcover: [area({ class: 'sand' }, everywhere)] }).trees).toEqual([])
    })
})
