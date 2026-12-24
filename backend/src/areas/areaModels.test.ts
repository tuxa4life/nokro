import { lonLatToWorld, metresPerWorldUnit, worldToLonLat, type CityModel, type GridArea, type TerrainGrid } from '@nokro/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuildCache, type BuildContext } from '../cache/buildCache.ts'
import type { DiskCache } from '../cache/diskCache.ts'
import { chunkPositions } from '../export/positions.ts'
import type { OsmElement } from '../osm/footprints.ts'
import type { TerrainSource } from '../providers/elevation.ts'
import { AreaModels } from './areaModels.ts'

const fetchMock = vi.fn<typeof fetch>()
beforeEach(() => vi.stubGlobal('fetch', fetchMock))
afterEach(() => {
    fetchMock.mockReset()
    vi.unstubAllGlobals()
})

const [X, Y] = [10230, 6100] // Tbilisi
const SCALE = 2 ** 14
const context = (): BuildContext => ({ signal: new AbortController().signal, onProgress: () => {} })

/** A square building, placed by fractions of the tile from its north-west corner. */
const box = (id: number, u: number, v: number, tags: Record<string, string> = {}, size = 0.01): OsmElement => ({
    type: 'way',
    id,
    tags: { building: 'yes', height: '10', ...tags },
    geometry: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(([x, y]) => {
        const [lon, lat] = worldToLonLat((X + u + x * size) / SCALE, (Y + v + y * size) / SCALE)
        return { lon, lat }
    }),
})

/** Rises towards the east by 100 m per tile. */
const hillside = {
    load: async (area: GridArea): Promise<TerrainGrid> => ({
        ...area,
        metres: Float32Array.from({ length: area.columns * area.rows }, (_, i) =>
            500 + (((area.column + (i % area.columns)) / 2 ** area.level) * SCALE - X) * 100,
        ),
    }),
} as TerrainSource

const noFiles = { read: async () => null, write: async () => {} } as unknown as DiskCache
const serve = (...elements: OsmElement[]) => fetchMock.mockImplementation(async () => Response.json({ elements }))

describe('AreaModels', () => {
    const [west, north] = worldToLonLat(X / SCALE, Y / SCALE)
    const [east, south] = worldToLonLat((X + 1) / SCALE, (Y + 1) / SCALE)
    const area = { bounds: { south, west, north, east }, circle: false }
    const areas = (terrain = hillside) => new AreaModels(new BuildCache(noFiles), terrain)

    it('uses the same scale for heights, hills and distances', async () => {
        serve(box(1, 0.1, 0.5, { height: '40' }), box(2, 0.9, 0.5, { height: '40' }))
        const model = await areas().build(area, context())
        const p = chunkPositions(model.chunks[0], model.verticalScale, true)
        const at = (vertex: number) => [p[vertex * 3], p[vertex * 3 + 1], p[vertex * 3 + 2]]
        // Each box has 8 vertices, ground ones first.
        const [west1, east1] = [at(0), at(8)]
        const tileMetres = metresPerWorldUnit(worldToLonLat(...lonLatToWorld(west, (south + north) / 2))[1]) / SCALE
        const unitsPerMetre = Math.hypot(east1[0] - west1[0], east1[2] - west1[2]) / (0.8 * tileMetres)
        expect((at(4)[1] - west1[1]) / unitsPerMetre).toBeCloseTo(40, 0)
        expect((east1[1] - west1[1]) / unitsPerMetre).toBeCloseTo(80, 0)
        expect(west1[1]).toBeCloseTo(0, 1)
    })

    it('exports flat ground when the terrain is unavailable, and says so', async () => {
        serve(box(1, 0.1, 0.5), box(2, 0.9, 0.5))
        const model = await areas({ load: () => Promise.reject(new Error('down')) } as unknown as TerrainSource).build(area, context())
        expect(model.notices).toEqual([expect.stringMatching(/no terrain/)])
        expect(model.buildingCount).toBe(2)
        expect(model.terrain).toBeUndefined()
    })

    /** How far the terrain reaches from the middle, relative to a tile. The model is 3000 units wide. */
    const extent = (model: CityModel) => {
        const { chunks, verticalScale } = model.terrain!
        const points = chunks.flatMap((chunk) => {
            const p = chunkPositions(chunk, verticalScale, true)
            return Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3], p[i * 3 + 2]])
        })
        return {
            width: Math.max(...points.map(([x]) => x)) - Math.min(...points.map(([x]) => x)),
            corner: Math.max(...points.map(([x, z]) => Math.hypot(x, z))),
        }
    }

    it('covers the whole area with terrain, also where nothing is built', async () => {
        serve(box(1, 0.5, 0.5))
        const { width, corner } = extent(await areas().build(area, context()))
        expect(width).toBeCloseTo(3000, 0)
        expect(corner).toBeCloseTo(1500 * Math.SQRT2, 0)
    })

    it('rounds off a circle and leaves out what is only in the corners of its box', async () => {
        const elements = [box(1, 0.5, 0.5), box(2, 0.02, 0.02), box(3, 0.95, 0.5)]
        serve(...elements)
        const model = await areas().build({ ...area, circle: true }, context())
        expect(model.buildingCount).toBe(2)
        const { width, corner } = extent(model)
        expect(width).toBeCloseTo(3000, 0)
        expect(corner).toBeCloseTo(1500, 0)
        expect((await areas().build(area, context())).buildingCount).toBe(3)
    })

    it.each([true, false])('reaches out to hold buildings that cross the edge (circle: %s)', async (circle) => {
        serve(box(1, 0.5, 0.5), box(2, 0.95, 0.5, {}, 0.1)) // ends 0.05 outside
        const model = await areas().build({ ...area, circle }, context())
        expect(model.buildingCount).toBe(2)
        const p = chunkPositions(model.chunks[0], model.verticalScale, true)
        const furthest = Math.max(...Array.from({ length: p.length / 3 }, (_, i) => Math.abs(p[i * 3])))
        expect(furthest).toBeGreaterThan(1300)
        expect(furthest).toBeLessThanOrEqual(1500.1)
    })

    it('keeps circles and boxes apart', async () => {
        serve(box(1, 0.5, 0.5), box(2, 0.02, 0.02))
        const position = [south, west, north, east].map((v) => v.toFixed(5)).join(',')
        const shared = areas()
        expect((await shared.get(`area-${position}`, context())).buildingCount).toBe(2)
        expect((await shared.get(`circle-${position}`, context())).buildingCount).toBe(1)
    })

    it('says so when there are no buildings', async () => {
        serve()
        await expect(areas().build(area, context())).rejects.toMatchObject({ statusCode: 404 })
    })

    it.each([
        ['nonsense', 404],
        ['area-1.0,2.0,3.0,4.0/../../x', 404],
        ['area-41.7,44.8,41.6,44.9', 400], // south above north
        ['area-40.0,40.0,45.0,45.0', 400], // half a country
        ['circle-40.0,40.0,45.0,45.0', 400],
        ['square-41.6,44.8,41.7,44.9', 404],
    ])('rejects %s', async (key, statusCode) => {
        await expect(areas().get(key, context())).rejects.toMatchObject({ statusCode })
        expect(fetchMock).not.toHaveBeenCalled()
    })
})
