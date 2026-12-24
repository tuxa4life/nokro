import { gunzipSync } from 'node:zlib'
import { BUILDING_BLOCKS, CORNER_STEPS, worldToLonLat, type GridArea, type Skyline, type TerrainGrid } from '@nokro/shared'
import { describe, expect, it, vi } from 'vitest'
import { BuildCache } from '../cache/buildCache.ts'
import type { DiskCache } from '../cache/diskCache.ts'
import type { Point, Ring } from '../geo/polygon.ts'
import type { Footprint } from '../osm/footprints.ts'
import { boxAround, createSkyline } from './skyline.ts'
import { SkylineTiles } from './skylineTiles.ts'

const [X, Y] = [10230, 6100] // third column and first row of its skyline tile
const METRES_PER_STEP = 0.446 // in Tbilisi

/** 123 m above the sea everywhere. */
const plain = { load: async (area: GridArea): Promise<TerrainGrid> => ({ ...area, metres: new Float32Array(area.columns * area.rows).fill(123) }) }
const terrain = await plain.load({ level: 18, column: 163_600, row: 97_500, columns: 200, rows: 200 })

/** Corners in steps from the north-west of the building tile at X, Y. */
const ring = (...corners: Point[]): Ring =>
    corners.map(([x, y]) => worldToLonLat((X + x / CORNER_STEPS) / 2 ** 14, (Y + y / CORNER_STEPS) / 2 ** 14))
const square = (x: number, y: number, size: number) => ring([x, y], [x + size, y], [x + size, y + size], [x, y + size])
const footprint = (outer: Ring, top: number, more: Partial<Footprint> = {}): Footprint => ({ outer, holes: [], base: 0, top, isPart: true, ...more })
const skylineOf = (...footprints: Footprint[]) => createSkyline([{ x: X, y: Y, footprints }], terrain)

describe('boxAround', () => {
    it('follows a turned outline', () => {
        const turned: Ring = [[0, 0], [40, 30], [28, 46], [-12, 16]] // 50 by 20
        const { middle, width, depth, angle } = boxAround(turned)
        expect([width, depth].map(Math.round)).toEqual([50, 20])
        expect(middle.map(Math.round)).toEqual([14, 23])
        expect(Math.tan(angle)).toBeCloseTo(0.75)
    })

    it('covers as much ground as an outline that is no rectangle', () => {
        const { width, depth } = boxAround([[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]])
        expect(width * depth).toBeCloseTo(75)
    })
})

describe('createSkyline', () => {
    it('describes a tower', async () => {
        const { palette, boxes } = await skylineOf(footprint(square(1100, 2000, 60), 90, { color: 'beige' }))
        expect(palette).toEqual(['beige'])
        expect(boxes).toHaveLength(1)
        const [cornerX, cornerY, offsetX, offsetY, blockX, blockY, elevation, base, top, height, width, depth, , color] = boxes[0]
        expect([cornerX + offsetX, cornerY + offsetY]).toEqual([2 * CORNER_STEPS + 1130, 2030])
        expect([Math.abs(offsetX), Math.abs(offsetY)]).toEqual([30, 30])
        expect([blockX, blockY]).toEqual([2 * BUILDING_BLOCKS + 1, 1])
        expect([elevation, base, top, height, color]).toEqual([123, 0, 90, 90, 1])
        for (const side of [width, depth]) expect(Math.abs(side - 60 * METRES_PER_STEP)).toBeLessThan(1)
    })

    it('leaves out what cannot be seen from afar', async () => {
        const tops = async (...footprints: Footprint[]) => (await skylineOf(...footprints)).boxes.map(([, , , , , , , , top]) => top)
        expect(await tops(footprint(square(0, 0, 60), 29))).toEqual([])
        expect(await tops(footprint(square(0, 0, 200), 20))).toEqual([20]) // 90 m wide
        expect(await tops(footprint(square(0, 0, 200), 14))).toEqual([])
        expect(await tops(footprint(square(0, 0, 40), 80, { base: 78 }))).toEqual([]) // a slab on a roof
    })

    it('leaves buildings on the edge to one tile', async () => {
        expect((await skylineOf(footprint(square(-40, 0, 60), 50))).boxes).toHaveLength(0)
        expect((await skylineOf(footprint(square(-20, 0, 60), 50))).boxes).toHaveLength(1)
    })

    it('shows the parts of a building in place of its outline', async () => {
        const { palette, boxes } = await skylineOf(
            footprint(square(1000, 1000, 200), 150, { isPart: false, color: 'white' }),
            footprint(square(1010, 1010, 180), 40),
            footprint(square(1080, 1080, 40), 150, { base: 40, color: 'red' }),
        )
        expect(boxes.map(([, , , , , , , base, top, height]) => [base, top, height])).toEqual([[0, 40, 150], [40, 150, 150]])
        expect(boxes.map((box) => palette[box[13] - 1])).toEqual(['white', 'red'])
        // Both name the same corner, by which the browser gives them the same look.
        expect(boxes[0].slice(0, 2)).toEqual(boxes[1].slice(0, 2))
    })
})

describe('SkylineTiles', () => {
    it('reads the 16 building tiles of a skyline tile, a few at a time', async () => {
        let [running, most] = [0, 0]
        const fetchTile = vi.fn(async () => {
            most = Math.max(most, ++running)
            await new Promise((resolve) => setTimeout(resolve, 1))
            running--
            return null
        })
        const noFiles = { read: async () => null, write: async () => {} } as unknown as DiskCache
        const tiles = new SkylineTiles(new BuildCache(noFiles), plain, fetchTile)
        const context = { signal: new AbortController().signal, onProgress: () => {} }
        const [zipped] = await Promise.all([1, 2, 3].map((x) => tiles.boxes(2556 + x, 1525, context)))
        expect(JSON.parse(gunzipSync(zipped).toString()) as Skyline).toEqual({ palette: [], boxes: [] })
        expect(new Set(fetchTile.mock.calls.map((call) => String(call))).size).toBe(48)
        expect(fetchTile.mock.calls).toContainEqual([10228, 6100])
        expect(fetchTile.mock.calls).toContainEqual([10231, 6103])
        expect(most).toBeLessThanOrEqual(8)
    })
})
