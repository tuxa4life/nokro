import {
    decodeModel,
    MODEL_FORMAT_VERSION,
    SKYLINE_VERSION,
    TREE_CELLS,
    TREES_VERSION,
    unpackHeights,
    type BuildingInfo,
    type CityModel,
    type ErrorBody,
    type ExportFormat,
    type ModelEvent,
    type Place,
    type Skyline,
} from '@nokro/shared'
import type { BuildingPosition } from '../scene/pick.ts'
import { tilePath, type Tile } from '../scene/tiles.ts'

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

export const fetchTerrain = async (tile: Tile, signal: AbortSignal): Promise<Float32Array> => {
    const response = await request(`/terrain/${tilePath(tile)}`, signal)
    return unpackHeights(new Uint16Array(await response.arrayBuffer()))
}

export const fetchBuildings = async (tile: Tile, signal: AbortSignal): Promise<CityModel> => {
    // The version keeps browsers from reading an old format out of their cache.
    const response = await request(`/buildings/${tilePath(tile)}?v=${MODEL_FORMAT_VERSION}`, signal)
    return decodeModel(await response.arrayBuffer())
}

/** The tree grid of a building tile (see shared/trees.ts). */
export const fetchTrees = async (tile: Tile, signal: AbortSignal): Promise<Uint8Array> => {
    const response = await request(`/trees/${tilePath(tile)}?v=${TREES_VERSION}`, signal)
    const grid = new Uint8Array(await response.arrayBuffer())
    if (grid.length !== TREE_CELLS ** 2) throw new Error('The server did not return a grid of trees.')
    return grid
}

/** The tall buildings of a wider tile (see shared/skyline.ts). */
export const fetchSkyline = async (tile: Tile, signal: AbortSignal): Promise<Skyline> =>
    (await request(`/skyline/${tilePath(tile)}?v=${SKYLINE_VERSION}`, signal)).json()

export const fetchBuildingInfo = async ({ lat, lon, reach }: BuildingPosition, signal: AbortSignal): Promise<BuildingInfo> => {
    // A metre more, because the drawn corners are rounded.
    const params = { lat: lat.toFixed(6), lon: lon.toFixed(6), reach: String(Math.ceil(reach) + 1) }
    return (await request(`/building?${new URLSearchParams(params)}`, signal)).json()
}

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

interface ExportOptions {
    key: string
    format: ExportFormat
    /** Include the ground. Without it, all buildings stand on one level. */
    terrain: boolean
    signal: AbortSignal
    onProgress: (message: string) => void
}

/** Has the server prepare a model, then downloads it as a file. */
export const exportArea = async ({
    key,
    format,
    terrain,
    signal,
    onProgress,
}: ExportOptions): Promise<{ file: Blob; notices: string[] }> => {
    const path = `/models/${encodeURIComponent(key)}`
    let notices: string[] | null = null
    for await (const event of readEvents((await request(path, signal)).body!)) {
        if (event.type === 'progress') onProgress(event.message)
        if (event.type === 'error') throw new Error(event.message)
        if (event.type === 'ready') notices = event.notices
    }
    if (!notices) throw new Error('The connection to the server was lost. Please try again.')

    onProgress('Downloading the file...')
    const params = new URLSearchParams({ format, terrain: String(terrain) })
    return { file: await (await request(`${path}/export?${params}`, signal)).blob(), notices }
}
