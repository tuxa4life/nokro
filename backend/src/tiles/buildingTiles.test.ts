import { gunzipSync } from 'node:zlib'
import { decodeModel, worldToLonLat, type CityModel, type GridArea, type TerrainGrid } from '@nokro/shared'
import { describe, expect, it, vi } from 'vitest'
import { BuildCache } from '../cache/buildCache.ts'
import type { DiskCache } from '../cache/diskCache.ts'
import { chunkPositions } from '../export/positions.ts'
import type { Point } from '../geo/polygon.ts'
import type { Footprint } from '../osm/footprints.ts'
import type { fetchBuildings } from '../providers/vectorTiles.ts'
import { BuildingTiles } from './buildingTiles.ts'

const [X, Y] = [10230, 6100] // Tbilisi
const SCALE = 2 ** 14
const OVERLAP = 64 / 4096

interface Box {
    west: number
    north: number
    east: number
    south: number
    top?: number
}

/** A building placed by fractions of the tile at X, Y from its north-west corner. */
const small = (u: number, v: number, top = 10): Box => ({ west: u, north: v, east: u + 0.01, south: v + 0.01, top })

/** Serves boxes the way vector tiles do: clipped a little beyond the edges of each tile. */
const clipped = (...boxes: Box[]): typeof fetchBuildings => async (x, y) =>
    boxes.flatMap(({ west, north, east, south, top = 10 }): Footprint[] => {
        const [w, e] = [Math.max(west, x - X - OVERLAP), Math.min(east, x - X + 1 + OVERLAP)]
        const [n, s] = [Math.max(north, y - Y - OVERLAP), Math.min(south, y - Y + 1 + OVERLAP)]
        if (w >= e || n >= s) return []
        const at = (u: number, v: number): Point => worldToLonLat((X + u) / SCALE, (Y + v) / SCALE)
        return [{ outer: [at(w, n), at(e, n), at(e, s), at(w, s)], holes: [], base: 0, top, isPart: true }]
    })

/** Rises towards the east by 100 m per tile. */
const hillside = {
    load: async (area: GridArea): Promise<TerrainGrid> => ({
        ...area,
        metres: Float32Array.from({ length: area.columns * area.rows }, (_, i) =>
            500 + (((area.column + (i % area.columns)) / 2 ** area.level) * SCALE - X) * 100,
        ),
    }),
}

const noFiles = { read: async () => null, write: async () => {} } as unknown as DiskCache
const tiles = (...boxes: Box[]) => new BuildingTiles(new BuildCache(noFiles), hillside, clipped(...boxes))
const countsOf = (model: CityModel) => model.chunks.map((c) => c.buildingStarts.length)

describe('BuildingTiles', () => {
    /** Which of the tiles around X, Y draw a building. */
    const drawnBy = async (box: Box) => {
        const found: string[] = []
        for (const dy of [-1, 0, 1]) {
            for (const dx of [-1, 0, 1]) {
                if ((await tiles(box).build(X + dx, Y + dy)).buildingCount > 0) found.push(`${dx},${dy}`)
            }
        }
        return found
    }

    it.each<[string, Box, string[]]>([
        ['inside', small(0.5, 0.5), ['0,0']],
        ['on the edge, mostly here', small(0.992, 0.5), ['0,0']],
        ['on the edge, mostly there', small(0.997, 0.5), ['1,0']],
        ['on a corner', small(-0.004, -0.004), ['0,0']],
        ['long, from next door', { west: -0.2, north: 0.5, east: 0.01, south: 0.52 }, ['-1,0']],
        ['long, from next door, along the top', { west: -0.2, north: 0.002, east: 0.01, south: 0.01 }, ['-1,0']],
        ['long, across the side, along the top', { west: -0.2, north: 0.002, east: 0.2, south: 0.01 }, ['-1,0', '0,0']],
        ['long, across the side and just over the top', { west: -0.2, north: -0.004, east: 0.2, south: 0.01 }, ['-1,0', '0,0']],
        ['huge, over a corner', { west: -0.2, north: -0.2, east: 0.2, south: 0.2 }, ['-1,-1', '0,-1', '-1,0', '0,0']],
    ])('draws a building once, or in full where no tile has all of it: %s', async (_, box, expected) => {
        expect(await drawnBy(box)).toEqual(expected)
    })

    it('keeps blocks of a quarter tile apart, so that they can come and go one by one', async () => {
        expect(countsOf(await tiles(small(0.1, 0.1), small(0.2, 0.2), small(0.6, 0.1)).build(X, Y))).toEqual([2, 1])
    })

    it('stands buildings on the lowest ground around them, in true metres', async () => {
        const model = await tiles(small(0.25, 0.75, 30)).build(X, Y)
        const p = chunkPositions(model.chunks[0], model.verticalScale, true)
        const heights = [...p].filter((_, i) => i % 3 === 1)
        expect(Math.min(...heights)).toBeCloseTo(525, 1) // its west side is a quarter up the hill
        expect(Math.max(...heights)).toBeCloseTo(555, 1)

        // x and z are in tile widths from the middle; east is -X and north is +Z.
        const xs = [...p].filter((_, i) => i % 3 === 0)
        const zs = [...p].filter((_, i) => i % 3 === 2)
        expect(Math.max(...xs)).toBeCloseTo(0.25, 5)
        expect(Math.max(...zs)).toBeCloseTo(-0.25, 5)
        expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.01, 5)
    })

    it('serves a compressed model', async () => {
        const context = { signal: new AbortController().signal, onProgress: vi.fn() }
        const mesh = gunzipSync(await tiles(small(0.5, 0.5), small(0.6, 0.6)).mesh(X, Y, context))
        expect(decodeModel(new Uint8Array(mesh).buffer).buildingCount).toBe(2)
    })

    it('treats an area without buildings as an answer, not as an error', async () => {
        expect(await tiles().build(X, Y)).toMatchObject({ buildingCount: 0, chunks: [] })
    })
})
