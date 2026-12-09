import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PNG } from 'pngjs'
import { fetchTerrain } from './elevation.ts'
import { queryOverpass } from './overpass.ts'
import { nearestPlace, searchPlaces, type PhotonFeature } from './photon.ts'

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

describe('fetchTerrain', () => {
    const plan = { zoom: 14, xMin: 10212, yMin: 6100, columns: 4, rows: 4 }
    const tile = (metres: number) => {
        const png = new PNG({ width: 256, height: 256 })
        const value = metres + 32768
        for (let i = 0; i < png.data.length; i += 4) png.data.set([value >> 8, value & 255, 0, 255], i)
        return new Response(new Uint8Array(PNG.sync.write(png)))
    }

    it('decodes elevation tiles', async () => {
        fetchMock.mockImplementation(async () => tile(437))
        const { terrain, notice } = await fetchTerrain(plan, signal)
        expect(notice).toBeUndefined()
        expect(terrain.metres).toHaveLength(129 * 129)
        expect(terrain.metres.every((m) => m === 437)).toBe(true)
    })

    it('uses the second provider when the first fails', async () => {
        fetchMock.mockImplementation(async (url, init) => {
            if (String(url).includes('terrarium')) return new Response('', { status: 503 })
            const { locations } = JSON.parse(String(init?.body))
            return Response.json({ results: locations.map(() => ({ elevation: 12 })) })
        })
        const { terrain, notice } = await fetchTerrain(plan, signal)
        expect(notice).toBeUndefined()
        expect(terrain.metres).toHaveLength(31 * 31)
    })

    it('falls back to flat ground and says so', async () => {
        fetchMock.mockImplementation(async () => new Response('', { status: 503 }))
        const { terrain, notice } = await fetchTerrain(plan, signal)
        expect(terrain.metres.every((m) => m === 0)).toBe(true)
        expect(notice).toMatch(/flat/)
    })
})

describe('photon', () => {
    const reply = (...properties: PhotonFeature['properties'][]) =>
        fetchMock.mockResolvedValueOnce(Response.json({ features: properties.map((p) => ({ properties: p })) }))

    it('turns results into places, sizing points by their kind', async () => {
        reply(
            { osm_type: 'R', osm_id: 1, name: 'Delft', state: 'South Holland', country: 'Netherlands' },
            { osm_type: 'N', osm_id: 2, name: 'Hallstatt', osm_value: 'village', country: 'Austria' },
            { osm_type: 'X', osm_id: 3, name: 'Unknown' },
        )
        expect(await searchPlaces('x')).toEqual([
            { key: 'relation-1', name: 'Delft', label: 'Delft, South Holland, Netherlands' },
            { key: 'node-2-2000', name: 'Hallstatt', label: 'Hallstatt, Austria' },
        ])
    })

    it('prefers a real settlement over whatever is closest', async () => {
        reply(
            { osm_type: 'N', osm_id: 10, osm_value: 'house', name: 'A House' },
            { osm_type: 'R', osm_id: 11, osm_value: 'city', name: 'Metropolis' },
        )
        expect(await nearestPlace(1, 2)).toMatchObject({ key: 'relation-11' })
    })

    it('returns null when nothing usable is near', async () => {
        reply({ osm_type: 'X', osm_id: 1 })
        expect(await nearestPlace(1, 2)).toBeNull()
    })

    it('reports an outage as such', async () => {
        fetchMock.mockResolvedValueOnce(new Response('', { status: 500 }))
        await expect(searchPlaces('x')).rejects.toMatchObject({ statusCode: 502 })
    })
})
