import { terrainTileArea } from '@atlas/shared'
import { PNG } from 'pngjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiskCache } from '../cache/diskCache.ts'
import { TerrainSource } from './elevation.ts'
import { queryOverpass } from './overpass.ts'
import { searchPlaces, type PhotonFeature } from './photon.ts'

const fetchMock = vi.fn<typeof fetch>()
beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
    fetchMock.mockReset()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
const signal = new AbortController().signal

// The retry delays are real timers, so run them instantly.
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }))

describe('queryOverpass', () => {
    const run = (onProgress = vi.fn()) => queryOverpass('query', { signal, onProgress })
    const good = () => Response.json({ elements: [{ type: 'way', id: 1 }] })

    it.each([
        ['a 502', () => new Response('', { status: 502 })],
        ['a 504', () => new Response('', { status: 504 })],
        ['a rate limit', () => new Response('', { status: 429 })],
        ['an error page with status 200', () => new Response('<html>runtime error</html>')],
        ['a query that timed out', () => Response.json({ elements: [], remark: 'runtime error: Query timed out' })],
    ])('retries after %s, on another server', async (_, bad) => {
        fetchMock.mockResolvedValueOnce(bad()).mockResolvedValueOnce(good())
        const onProgress = vi.fn()
        expect(await run(onProgress)).toHaveLength(1)
        expect(fetchMock.mock.calls[0][0]).not.toBe(fetchMock.mock.calls[1][0])
        expect(onProgress).toHaveBeenCalledWith(expect.stringContaining('Retrying'))
    })

    it('retries when the server cannot be reached', async () => {
        fetchMock.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(good())
        expect(await run()).toHaveLength(1)
    })

    it('gives up with a clear message', async () => {
        fetchMock.mockImplementation(async () => new Response('', { status: 502 }))
        await expect(run()).rejects.toMatchObject({ statusCode: 503, message: expect.stringContaining('overloaded') })
        expect(fetchMock).toHaveBeenCalledTimes(5)
    })

    it('does not retry a request the server rejects', async () => {
        fetchMock.mockResolvedValueOnce(new Response('', { status: 400 }))
        await expect(run()).rejects.toMatchObject({ statusCode: 502 })
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('runs at most two queries at once', async () => {
        const replies: ((r: Response) => void)[] = []
        fetchMock.mockImplementation(() => new Promise((resolve) => replies.push(resolve)))
        const all = [run(), run(), run()]
        await vi.waitFor(() => expect(replies).toHaveLength(2))
        replies[0](good())
        await vi.waitFor(() => expect(replies).toHaveLength(3))
        replies[1](good())
        replies[2](good())
        expect(await Promise.all(all)).toHaveLength(3)
    })
})

describe('TerrainSource', () => {
    const png = (height: (x: number, y: number) => number) => {
        const image = new PNG({ width: 256, height: 256 })
        for (let i = 0; i < 256 * 256; i++) {
            const value = height(i % 256, Math.floor(i / 256)) + 32768
            image.data.set([value >> 8, value & 255, (value % 1) * 256, 255], i * 4)
        }
        return PNG.sync.write(image)
    }
    const memory = () => {
        const files = new Map<string, Buffer>()
        const read = async (key: string) => (files.has(key) ? { data: files.get(key)!, fresh: true } : null)
        const write = async (key: string, data: Uint8Array) => void files.set(key, Buffer.from(data))
        return { files, disk: { read, write } as unknown as DiskCache }
    }
    /** Serves a world that rises steadily towards the east and falls towards the south. */
    const serveSlope = () =>
        fetchMock.mockImplementation(async (url) => {
            const [, x, y] = String(url).match(/(\d+)\/(\d+)\.png/)!.map(Number)
            return new Response(new Uint8Array(png((px, py) => (x * 256 + px + 0.5) / 4 - (y * 256 + py + 0.5) / 8 + 100)))
        })

    it('gives the height at each corner between pixels, across tile borders', async () => {
        serveSlope()
        const area = { level: 11, column: 250, row: 252, columns: 12, rows: 9 } // around the corner of four tiles
        const { metres } = await new TerrainSource(memory().disk).load(area)
        expect(fetchMock).toHaveBeenCalledTimes(4)
        for (const [i, m] of metres.entries()) {
            const [column, row] = [250 + (i % 12), 252 + Math.floor(i / 12)]
            expect(Math.abs(m - (column / 4 - row / 8 + 100))).toBeLessThan(0.11)
        }
    })

    it('agrees on the edge shared by two tiles', async () => {
        serveSlope()
        const source = new TerrainSource(memory().disk)
        const [west, east] = await Promise.all([source.load(terrainTileArea(5, 3, 2)), source.load(terrainTileArea(5, 4, 2))])
        for (let row = 0; row < 67; row++) expect(west.metres[row * 67 + 65]).toBe(east.metres[row * 67 + 1])
    })

    it('shows the sea as a surface, not its floor', async () => {
        fetchMock.mockImplementation(async () => new Response(new Uint8Array(png(() => -3000))))
        const { metres } = await new TerrainSource(memory().disk).load(terrainTileArea(5, 3, 2))
        expect(metres.every((m) => m === 0)).toBe(true)
    })

    it('covers the date line and the poles', async () => {
        fetchMock.mockImplementation(async () => new Response(new Uint8Array(png(() => 7))))
        const source = new TerrainSource(memory().disk)
        for (const [x, y] of [[0, 0], [3, 3]]) {
            expect((await source.load(terrainTileArea(2, x, y))).metres.every((m) => Math.abs(m - 7) < 0.11)).toBe(true)
        }
    })

    it('downloads each tile once, also across restarts', async () => {
        serveSlope()
        const { disk } = memory()
        const area = { level: 11, column: 10, row: 10, columns: 5, rows: 5 }
        const source = new TerrainSource(disk)
        await Promise.all([source.load(area), source.load(area)])
        await new TerrainSource(disk).load(area)
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('tries again after a failure, then reports it, and does not remember it', async () => {
        fetchMock.mockImplementation(async () => new Response('', { status: 503 }))
        const source = new TerrainSource(memory().disk)
        const area = { level: 11, column: 10, row: 10, columns: 5, rows: 5 }
        await expect(source.load(area)).rejects.toMatchObject({ statusCode: 502 })
        expect(fetchMock).toHaveBeenCalledTimes(3)
        serveSlope()
        await expect(source.load(area)).resolves.toBeDefined()
    })
})

describe('searchPlaces', () => {
    it('turns results into places with a position', async () => {
        const geometry = { coordinates: [4.36, 52.01] as [number, number] }
        const features: PhotonFeature[] = [
            { geometry, properties: { osm_type: 'R', osm_id: 1, name: 'Delft', state: 'South Holland', country: 'Netherlands' } },
            { geometry, properties: { osm_type: 'W', osm_id: 2, name: 'Museum', city: 'Delft', country: 'Netherlands' } },
            { geometry, properties: { osm_type: 'N', osm_id: 3 } },
        ]
        fetchMock.mockResolvedValueOnce(Response.json({ features }))
        expect(await searchPlaces('delft')).toEqual([
            { id: 'R1', name: 'Delft', label: 'Delft, South Holland, Netherlands', lat: 52.01, lon: 4.36 },
            { id: 'W2', name: 'Museum', label: 'Museum, Delft, Netherlands', lat: 52.01, lon: 4.36 },
        ])
    })

    it('reports an outage as such', async () => {
        fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }))
        await expect(searchPlaces('x')).rejects.toMatchObject({ statusCode: 502 })
    })
})
