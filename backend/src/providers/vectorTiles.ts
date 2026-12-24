import { classifyRings, VectorTile } from '@mapbox/vector-tile'
import { BUILDING_ZOOM, worldToLonLat } from '@nokro/shared'
import { PbfReader } from 'pbf'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import { cleanRing, type Ring } from '../geo/polygon.ts'
import { DEFAULT_LEVELS, type Footprint } from '../osm/footprints.ts'

const ATTEMPTS = 3
const REQUEST_TIMEOUT_MS = 15_000
/** The address of the tiles changes with every update of the data. */
const ADDRESS_LIFETIME_MS = 60 * 60 * 1000

// The OpenMapTiles schema turns floors into metres, rounds up, and gives a
// building of unknown height 5 m. No number of floors results in that, so only
// the rare building measured at exactly 5 m is mistaken for one.
const METRES_PER_LEVEL = 3.66
const UNKNOWN_HEIGHT = 5
const DEFAULT_HEIGHT = Math.ceil(DEFAULT_LEVELS * METRES_PER_LEVEL)

/** How far the data continues beyond the edges of a tile, as a fraction of its size. */
export const TILE_OVERLAP = 64 / 4096

const get = async (url: string): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(url, {
                headers: { 'User-Agent': config.userAgent },
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
            // Open sea has no tiles, which is an answer too.
            if (response.ok || response.status === 404) return response
            throw new Error(`HTTP ${response.status}`)
        } catch (error) {
            if (attempt < ATTEMPTS) continue
            console.warn('Building tiles failed:', url, error instanceof Error ? error.message : error)
            throw new PublicError(502, 'Building data is unavailable right now.')
        }
    }
}

let address: { template: string; until: number } | undefined
const tileTemplate = async (): Promise<string> => {
    if (!address || address.until < Date.now()) {
        const response = await get(config.buildingTilesUrl)
        const { tiles } = (await response.json()) as { tiles: string[] }
        address = { template: tiles[0], until: Date.now() + ADDRESS_LIFETIME_MS }
    }
    return address.template
}

/** Buildings of a tile from its vector data. */
export const readBuildings = (data: Uint8Array, x: number, y: number): Footprint[] => {
    const layer = new VectorTile(new PbfReader(data)).layers.building
    const footprints: Footprint[] = []
    for (let i = 0; i < (layer?.length ?? 0); i++) {
        const feature = layer.feature(i)
        const { render_height: height, render_min_height: base = 0, hide_3d: hasParts } = feature.properties as {
            render_height?: number
            render_min_height?: number
            hide_3d?: boolean
        }
        const top = height === undefined || height === UNKNOWN_HEIGHT ? DEFAULT_HEIGHT : height

        const toRing = (points: { x: number; y: number }[]): Ring | null =>
            cleanRing(
                points.map((p) =>
                    worldToLonLat((x + p.x / layer.extent) / 2 ** BUILDING_ZOOM, (y + p.y / layer.extent) / 2 ** BUILDING_ZOOM),
                ),
            )
        // Buildings of the same height come as one feature with many outlines.
        for (const [outline, ...courtyards] of classifyRings(feature.loadGeometry())) {
            const outer = toRing(outline)
            if (!outer) continue
            footprints.push({
                outer,
                holes: courtyards.map(toRing).filter((ring) => ring !== null),
                base,
                top: Math.max(top, base + 1),
                // Parts are not marked as such, only the outlines around them are.
                isPart: !hasParts,
            })
        }
    }
    return footprints
}

export const fetchBuildings = async (x: number, y: number): Promise<Footprint[]> => {
    const template = await tileTemplate()
    const url = template.replace('{z}', String(BUILDING_ZOOM)).replace('{x}', String(x)).replace('{y}', String(y))
    const response = await get(url)
    if (response.status === 404) return []
    return readBuildings(new Uint8Array(await response.arrayBuffer()), x, y)
}
