import { decodeModel, type CityModel, type ErrorBody, type ExportFormat, type ModelEvent, type Place } from '@atlas/shared'

// Empty when the API is served from the same origin (or through Vite's proxy).
const BASE_URL = import.meta.env.VITE_API_URL ?? ''

const request = async (path: string, signal?: AbortSignal): Promise<Response> => {
    let response: Response
    try {
        response = await fetch(`${BASE_URL}/api${path}`, { signal })
    } catch (error) {
        signal?.throwIfAborted()
        throw new Error('Cannot reach the server. Is the backend running?', { cause: error })
    }
    if (!response.ok) {
        const body = (await response.json().catch(() => null)) as ErrorBody | null
        throw new Error(body?.error ?? `The server is not responding properly (${response.status}).`)
    }
    return response
}

export const searchPlaces = async (query: string, signal?: AbortSignal): Promise<Place[]> =>
    (await request(`/places?${new URLSearchParams({ q: query })}`, signal)).json()

export const nearestPlace = async (lat: number, lon: number): Promise<Place> =>
    (await request(`/places/nearest?${new URLSearchParams({ lat: String(lat), lon: String(lon) })}`)).json()

/** Yields each JSON line of a streamed response as it arrives. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ModelEvent> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    try {
        for (;;) {
            const { done, value } = await reader.read()
            pending += decoder.decode(value, { stream: !done })
            const lines = pending.split('\n')
            pending = lines.pop()!
            for (const line of lines) if (line) yield JSON.parse(line) as ModelEvent
            if (done) return
        }
    } finally {
        void reader.cancel().catch(() => {})
    }
}

/** Has the server prepare a model, then downloads it. */
export const loadModel = async (
    key: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (message: string) => void },
): Promise<CityModel> => {
    const path = `/models/${encodeURIComponent(key)}`
    const events = await request(path, signal)
    let ready = false
    for await (const event of readEvents(events.body!)) {
        if (event.type === 'progress') onProgress(event.message)
        if (event.type === 'error') throw new Error(event.message)
        if (event.type === 'ready') ready = true
    }
    if (!ready) throw new Error('The connection to the server was lost. Please try again.')

    onProgress('Downloading the 3D model...')
    const mesh = await request(`${path}/mesh`, signal)
    return decodeModel(await mesh.arrayBuffer())
}

export const exportModel = async (key: string, format: ExportFormat, elevation: boolean): Promise<Blob> => {
    const params = new URLSearchParams({ format, elevation: String(elevation) })
    return (await request(`/models/${encodeURIComponent(key)}/export?${params}`)).blob()
}
