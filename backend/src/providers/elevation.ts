import { PNG } from 'pngjs'
import { config } from '../config.ts'
import { worldToLonLat } from '../geo/mercator.ts'
import { flatTerrain, gridPoints, type Terrain } from '../geo/terrain.ts'
import { TILE_SIZE, tilePlanRect } from '../geo/tilePlan.ts'
import type { TilePlan } from '@atlas/shared'

// Elevation comes from map tiles whose pixels encode metres ("terrarium"), so
// the cost depends on the area and not on the number of buildings.
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
const TERRARIUM_MAX_ZOOM = 15
const GRID_SEGMENTS = 128
// Two zoom levels below the map needs at most a handful of tiles and still has
// more pixels than the grid has points.
const ZOOM_OFFSET = 2

const OPEN_ELEVATION_URL = 'https://api.open-elevation.com/api/v1/lookup'
const FALLBACK_SEGMENTS = 30 // 31 x 31 points fit in a single request
const REQUEST_TIMEOUT_MS = 20_000

const get = async (url: string, signal: AbortSignal, init: RequestInit = {}): Promise<Response> => {
    const response = await fetch(url, {
        ...init,
        headers: { 'User-Agent': config.userAgent, ...init.headers },
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`)
    return response
}

export const decodeTerrarium = (rgba: Uint8Array): Float32Array => {
    const metres = new Float32Array(rgba.length / 4)
    for (let i = 0; i < metres.length; i++) {
        metres[i] = rgba[i * 4] * 256 + rgba[i * 4 + 1] + rgba[i * 4 + 2] / 256 - 32768
    }
    return metres
}

const fromTerrarium = async (plan: TilePlan, signal: AbortSignal): Promise<Terrain> => {
    const rect = tilePlanRect(plan)
    const zoom = Math.max(0, Math.min(TERRARIUM_MAX_ZOOM, plan.zoom - ZOOM_OFFSET))
    const count = 2 ** zoom
    const xMin = Math.floor(rect.west * count)
    const yMin = Math.floor(rect.north * count)
    const columns = Math.ceil(rect.east * count) - xMin
    const rows = Math.ceil(rect.south * count) - yMin

    const width = columns * TILE_SIZE
    const height = rows * TILE_SIZE
    const mosaic = new Float32Array(width * height)
    await Promise.all(
        Array.from({ length: columns * rows }, async (_, i) => {
            const column = i % columns
            const row = Math.floor(i / columns)
            const response = await get(`${TERRARIUM_URL}/${zoom}/${xMin + column}/${yMin + row}.png`, signal)
            const tile = decodeTerrarium(PNG.sync.read(Buffer.from(await response.arrayBuffer())).data)
            for (let y = 0; y < TILE_SIZE; y++) {
                const line = tile.subarray(y * TILE_SIZE, (y + 1) * TILE_SIZE)
                mosaic.set(line, (row * TILE_SIZE + y) * width + column * TILE_SIZE)
            }
        }),
    )

    // Bilinear between pixel centres, which sit half a pixel in from the edge.
    const sample = (wx: number, wy: number) => {
        const px = Math.min(width - 1, Math.max(0, (wx * count - xMin) * TILE_SIZE - 0.5))
        const py = Math.min(height - 1, Math.max(0, (wy * count - yMin) * TILE_SIZE - 0.5))
        const x0 = Math.floor(px)
        const y0 = Math.floor(py)
        const x1 = Math.min(width - 1, x0 + 1)
        const y1 = Math.min(height - 1, y0 + 1)
        const between = (a: number, b: number, t: number) => a + (b - a) * t
        const north = between(mosaic[y0 * width + x0], mosaic[y0 * width + x1], px - x0)
        const south = between(mosaic[y1 * width + x0], mosaic[y1 * width + x1], px - x0)
        return between(north, south, py - y0)
    }
    const metres = Float32Array.from(gridPoints(rect, GRID_SEGMENTS), ([wx, wy]) => sample(wx, wy))
    return { rect, segments: GRID_SEGMENTS, metres }
}

const fromOpenElevation = async (plan: TilePlan, signal: AbortSignal): Promise<Terrain> => {
    const rect = tilePlanRect(plan)
    const locations = gridPoints(rect, FALLBACK_SEGMENTS).map(([wx, wy]) => {
        const [longitude, latitude] = worldToLonLat(wx, wy)
        return { latitude, longitude }
    })
    const response = await get(OPEN_ELEVATION_URL, signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locations }),
    })
    const { results } = (await response.json()) as { results: { elevation: number }[] }
    if (results?.length !== locations.length) throw new Error('Incomplete reply from open-elevation')
    return { rect, segments: FALLBACK_SEGMENTS, metres: Float32Array.from(results, (r) => r.elevation) }
}

/** Terrain under a tile plan. Falls back to a second provider, then to flat ground. */
export const fetchTerrain = async (
    plan: TilePlan,
    signal: AbortSignal,
): Promise<{ terrain: Terrain; notice?: string }> => {
    for (const provider of [fromTerrarium, fromOpenElevation]) {
        try {
            return { terrain: await provider(plan, signal) }
        } catch (error) {
            signal.throwIfAborted()
            console.warn(`Elevation: ${provider.name} failed:`, error instanceof Error ? error.message : error)
        }
    }
    return {
        terrain: flatTerrain(tilePlanRect(plan)),
        notice: 'Elevation data is unavailable, so the ground is shown flat.',
    }
}
