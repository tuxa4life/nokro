import { encodeModel, type CityModel } from '@atlas/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadModel, readEvents, searchPlaces } from './client.ts'

const fetchMock = vi.fn<typeof fetch>()
vi.stubGlobal('fetch', fetchMock)
afterEach(() => fetchMock.mockReset())

const streamOf = (...parts: string[]) =>
    new ReadableStream<Uint8Array>({
        start(controller) {
            for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
            controller.close()
        },
    })
const model: CityModel = { key: 'way-1', buildingCount: 0, notices: [], verticalScale: 1, chunks: [], ground: null }
const load = (onProgress = vi.fn(), signal = new AbortController().signal) => loadModel('way-1', { signal, onProgress })

describe('readEvents', () => {
    it('reassembles lines split across network packets', async () => {
        const events = []
        const stream = streamOf('{"type":"prog', 'ress","message":"a"}\n{"type"', ':"ready"}\n')
        for await (const event of readEvents(stream)) events.push(event)
        expect(events).toEqual([{ type: 'progress', message: 'a' }, { type: 'ready' }])
    })
})

describe('loadModel', () => {
    it('reports progress, then downloads the model', async () => {
        fetchMock
            .mockResolvedValueOnce(new Response(streamOf('{"type":"progress","message":"Working"}\n{"type":"ready"}\n')))
            .mockResolvedValueOnce(new Response(encodeModel(model)))
        const onProgress = vi.fn()
        expect(await load(onProgress)).toEqual(model)
        expect(onProgress).toHaveBeenCalledWith('Working')
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/models/way-1', '/api/models/way-1/mesh'])
    })

    it('passes on the reason the server gives', async () => {
        fetchMock.mockResolvedValueOnce(new Response(streamOf('{"type":"error","message":"No buildings"}\n')))
        await expect(load()).rejects.toThrow('No buildings')
    })

    it('notices when the stream ends early', async () => {
        fetchMock.mockResolvedValueOnce(new Response(streamOf('{"type":"progress","message":"a"}\n')))
        await expect(load()).rejects.toThrow(/connection/)
    })

    it('explains an unreachable server, but stays quiet when cancelled', async () => {
        fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
        await expect(load()).rejects.toThrow(/backend/)
        await expect(load(vi.fn(), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    })
})

describe('searchPlaces', () => {
    it('shows the message from an error response', async () => {
        fetchMock.mockResolvedValueOnce(Response.json({ error: 'Search is down' }, { status: 502 }))
        await expect(searchPlaces('x')).rejects.toThrow('Search is down')
    })
})
