import { gzipSync } from 'node:zlib'
import { terrainTileArea, unpackHeights, type BuildingInfo, type CityModel, type GridArea } from '@nokro/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, type Services } from './app.ts'
import { PublicError } from './errors.ts'
import { buildChunks } from './mesh/buildings.ts'

const model: CityModel = {
    notices: ['note'],
    ...buildChunks([[{ elevation: 0, solids: [{ outer: [[0, 0], [9, 0], [9, 9], [0, 9]], holes: [], base: 0, top: 5 }] }]]),
}
const info: BuildingInfo = { osm: 'way/1', height: 9, heightSource: 'assumed' }
const AREA = 'area-41.68500,44.79500,41.70000,44.81500'

const services = {
    terrain: { load: vi.fn<Services['terrain']['load']>() },
    buildings: { mesh: vi.fn<Services['buildings']['mesh']>() },
    trees: { grid: vi.fn<Services['trees']['grid']>() },
    skyline: { boxes: vi.fn<Services['skyline']['boxes']>() },
    areas: { get: vi.fn<Services['areas']['get']>() },
    findBuilding: vi.fn<Services['findBuilding']>(),
}
const app = () => createApp(services)

beforeEach(() => {
    vi.resetAllMocks()
    services.terrain.load.mockImplementation(async (area: GridArea) => ({
        ...area,
        metres: new Float32Array(area.columns * area.rows).fill(437),
    }))
    services.buildings.mesh.mockResolvedValue(gzipSync('mesh'))
    services.trees.grid.mockResolvedValue(gzipSync('grid'))
    services.skyline.boxes.mockResolvedValue(gzipSync('{"palette":[],"boxes":[]}'))
    services.findBuilding.mockResolvedValue(info)
    services.areas.get.mockResolvedValue(model)
})

describe('GET /api/terrain', () => {
    it('serves the heights of a tile, for browsers to keep', async () => {
        const response = await app().inject('/api/terrain/14/10230/6100')
        expect(services.terrain.load).toHaveBeenCalledWith(terrainTileArea(14, 10230, 6100))
        const heights = unpackHeights(new Uint16Array(new Uint8Array(response.rawPayload).buffer))
        expect(heights).toHaveLength(67 * 67)
        expect(heights[0]).toBeCloseTo(437, 1)
        expect(response.headers['cache-control']).toContain('max-age')
    })
})

describe('GET /api/buildings', () => {
    const url = '/api/buildings/14/10230/6100'

    it('serves a tile, compressed when the client can read that', async () => {
        const zipped = await app().inject({ url, headers: { 'accept-encoding': 'gzip, br' } })
        expect(zipped.headers['content-encoding']).toBe('gzip')
        const plain = await app().inject(url)
        expect(plain.headers['content-encoding']).toBeUndefined()
        expect(plain.body).toBe('mesh')
    })

    it('passes on why a tile failed, hiding internals', async () => {
        services.buildings.mesh.mockRejectedValueOnce(new PublicError(503, 'Overloaded.'))
        expect((await app().inject(url)).json()).toEqual({ error: 'Overloaded.' })
        services.buildings.mesh.mockRejectedValueOnce(new Error('secret path /etc'))
        const response = await app().inject(url)
        expect(response.statusCode).toBe(500)
        expect(response.body).not.toContain('secret')
    })
})

describe('GET /api/trees', () => {
    it('serves the trees of a tile', async () => {
        const response = await app().inject('/api/trees/14/10230/6100')
        expect(response.body).toBe('grid')
        expect(response.headers['cache-control']).toContain('max-age')
        expect(services.trees.grid).toHaveBeenCalledWith(10230, 6100, expect.anything())
    })
})

describe('GET /api/skyline', () => {
    it('serves the boxes of a wider tile', async () => {
        const response = await app().inject('/api/skyline/12/2557/1525')
        expect(response.json()).toEqual({ palette: [], boxes: [] })
        expect(services.skyline.boxes).toHaveBeenCalledWith(2557, 1525, expect.anything())
    })
})

describe('GET /api/building', () => {
    it('tells about the building at a position', async () => {
        const url = '/api/building?lat=41.6938&lon=44.8015&reach=25'
        expect((await app().inject(url)).json()).toEqual(info)
        expect(services.findBuilding).toHaveBeenCalledWith(41.6938, 44.8015, 25, expect.any(AbortSignal))
        services.findBuilding.mockResolvedValueOnce(undefined)
        expect((await app().inject(url)).statusCode).toBe(404)
    })
})

describe('GET /api/models/:key', () => {
    it('streams progress and finishes with ready', async () => {
        services.areas.get.mockImplementation(async (_, context) => {
            context.onProgress('Fetching buildings...')
            return model
        })
        const response = await app().inject(`/api/models/${AREA}`)
        expect(response.headers['content-type']).toContain('application/x-ndjson')
        const events = response.body.trim().split('\n').map((line) => JSON.parse(line))
        expect(events).toEqual([
            { type: 'progress', message: 'Fetching buildings...' },
            { type: 'ready', notices: ['note'] },
        ])
    })

    it('reports a failure as the last event, hiding internals', async () => {
        services.areas.get.mockRejectedValueOnce(new PublicError(404, 'No buildings are mapped here yet.'))
        expect((await app().inject(`/api/models/${AREA}`)).body).toContain('No buildings are mapped here yet.')
        services.areas.get.mockRejectedValueOnce(new Error('secret path /etc'))
        expect((await app().inject(`/api/models/${AREA}`)).body).not.toContain('secret')
    })

    it.each(['gltf', 'stl', 'obj'])('exports %s', async (format) => {
        const response = await app().inject(`/api/models/${AREA}/export?format=${format}`)
        expect(response.statusCode).toBe(200)
        expect(response.headers['content-disposition']).toContain(`model.${format}`)
        expect(response.rawPayload.length).toBeGreaterThan(200)
    })

    it('includes the terrain unless told not to', async () => {
        services.areas.get.mockResolvedValue({ ...model, terrain: { chunks: model.chunks, verticalScale: model.verticalScale } })
        const url = `/api/models/${AREA}/export?format=obj`
        expect((await app().inject(url)).body).toContain('o terrain')
        expect((await app().inject(`${url}&terrain=false`)).body).not.toContain('o terrain')
    })
})

describe('validation', () => {
    it.each([
        ['/api/places', 400],
        ['/api/places?q=a', 400],
        ['/api/terrain/14/x/1', 400],
        ['/api/terrain/15/1/1', 404], // more detailed than there is
        ['/api/terrain/3/8/0', 404], // off the map
        ['/api/buildings/13/1/1', 404],
        ['/api/trees/15/1/1', 404],
        ['/api/skyline/14/1/1', 404],
        ['/api/building?lat=41&lon=44', 400],
        ['/api/building?lat=41&lon=44&reach=100000', 400], // a whole city
        ['/api/models/bogus', 404],
        [`/api/models/${AREA}/export?format=exe`, 400],
        ['/api/bogus', 404],
    ])('answers %s with %i', async (url, status) => {
        const response = await app().inject(url)
        expect(response.statusCode).toBe(status)
        expect(response.json().error).toEqual(expect.any(String))
    })
})
