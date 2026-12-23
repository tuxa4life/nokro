import { encodeModel, packHeights, type CityModel } from '@atlas/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { exportArea, fetchBuildings, fetchTerrain, readEvents, searchPlaces } from './client.ts'

const fetchMock = vi.fn<typeof fetch>()
vi.stubGlobal('fetch', fetchMock)
afterEach(() => void fetchMock.mockReset())

const signal = new AbortController().signal
const urls = () => fetchMock.mock.calls.map(([url]) => url)
const streamOf = (...parts: string[]) =>
    new ReadableStream<Uint8Array>({
        start(controller) {
            for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
            controller.close()
        },
    })

describe('readEvents', () => {
    it('reassembles lines split across network packets', async () => {
        const events = []
        const stream = streamOf('{"type":"prog', 'ress","message":"a"}\n{"type"', ':"ready","notices":[]}\n')
        for await (const event of readEvents(stream)) events.push(event)
        expect(events).toEqual([{ type: 'progress', message: 'a' }, { type: 'ready', notices: [] }])
    })
})

describe('tiles', () => {
    const model: CityModel = { buildingCount: 0, notices: [], verticalScale: 1, chunks: [] }

    it('reads buildings', async () => {
        fetchMock.mockResolvedValueOnce(new Response(encodeModel(model)))
        expect(await fetchBuildings({ z: 14, x: 1, y: 2 }, signal)).toEqual(model)
        expect(urls()).toEqual([expect.stringMatching(/^\/api\/buildings\/14\/1\/2\?v=\d+$/)])
    })

    it('reads heights, also from beyond the edge of the map', async () => {
        fetchMock.mockResolvedValueOnce(new Response(packHeights(Float32Array.of(0, 437.4))))
        const heights = await fetchTerrain({ z: 2, x: -1, y: 1 }, signal)
        expect(heights[1]).toBeCloseTo(437.4, 1)
        expect(urls()).toEqual(['/api/terrain/2/3/1'])
    })
})

describe('exportArea', () => {
    const run = (onProgress = vi.fn(), abort = signal) =>
        exportArea({ key: 'area-1', format: 'stl', elevation: false, signal: abort, onProgress })

    it('reports progress, then downloads the file', async () => {
        fetchMock
            .mockResolvedValueOnce(new Response(streamOf('{"type":"progress","message":"Working"}\n{"type":"ready","notices":["n"]}\n')))
            .mockResolvedValueOnce(new Response('solid'))
        const onProgress = vi.fn()
        const { file, notices } = await run(onProgress)
        expect(await file.text()).toBe('solid')
        expect(notices).toEqual(['n'])
        expect(onProgress).toHaveBeenCalledWith('Working')
        expect(urls()).toEqual(['/api/models/area-1', '/api/models/area-1/export?format=stl&elevation=false'])
    })

    it('passes on the reason the server gives', async () => {
        fetchMock.mockResolvedValueOnce(new Response(streamOf('{"type":"error","message":"No buildings"}\n')))
        await expect(run()).rejects.toThrow('No buildings')
    })

    it('notices when the stream ends early', async () => {
        fetchMock.mockResolvedValueOnce(new Response(streamOf('{"type":"progress","message":"a"}\n')))
        await expect(run()).rejects.toThrow(/connection/)
    })

    it('explains an unreachable server, but stays quiet when cancelled', async () => {
        fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
        await expect(run()).rejects.toThrow(/backend/)
        await expect(run(vi.fn(), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    })
})

describe('searchPlaces', () => {
    it('shows the message from an error response', async () => {
        fetchMock.mockResolvedValueOnce(Response.json({ error: 'Search is down' }, { status: 502 }))
        await expect(searchPlaces('x')).rejects.toThrow('Search is down')
    })
})
