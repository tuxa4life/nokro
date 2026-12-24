import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import {
    BUILDING_ZOOM,
    encodeModel,
    lonLatToWorld,
    MODEL_FORMAT_VERSION,
    TERRAIN_MAX_LEVEL,
    TERRAIN_SEGMENTS,
    type CityModel,
} from '@nokro/shared'
import type { BuildCache, BuildContext } from '../cache/buildCache.ts'
import { boundsOf, tileFrame } from '../geo/frame.ts'
import { buildChunks, type SceneBuilding } from '../mesh/buildings.ts'
import { groundLevel, placeBuilding } from '../mesh/place.ts'
import { groupBuildings, type Building } from '../osm/footprints.ts'
import type { TerrainSource } from '../providers/elevation.ts'
import { fetchBuildings, TILE_OVERLAP } from '../providers/vectorTiles.ts'

const compress = promisify(gzip)

/** Blocks per side. The frontend shows and hides them one by one as the visitor moves. */
const BLOCKS = 4
/** Terrain needed beyond the edges, for buildings that reach across. */
const MARGIN_CELLS = 2

/** Extent of a building as fractions of the tile, from its north-west corner. */
const extentIn = (x: number, y: number, { outline }: Building) => {
    const bounds = boundsOf([outline.outer])
    const [west, north] = lonLatToWorld(bounds.west, bounds.north)
    const [east, south] = lonLatToWorld(bounds.east, bounds.south)
    const count = 2 ** BUILDING_ZOOM
    return { west: west * count - x, north: north * count - y, east: east * count - x, south: south * count - y }
}

/**
 * Neighbouring tiles both contain the buildings along their border, as far as
 * the overlap goes. Decides whether this tile draws one, in one direction.
 */
const belongsHere = (low: number, high: number): boolean => {
    const reach = TILE_OVERLAP * 0.999
    // Cut off here. The neighbour has all of it, unless it also reaches far into
    // this tile: then neither has, and both draw what they have.
    if (low <= -reach) return high > reach
    if (high >= 1 + reach) return low < 1 - reach
    const middle = (low + high) / 2
    return middle >= 0 && middle < 1
}

const blockOf = ({ west, north, east, south }: ReturnType<typeof extentIn>): number => {
    const index = (a: number, b: number) => Math.min(BLOCKS - 1, Math.max(0, Math.floor(((a + b) / 2) * BLOCKS)))
    return index(north, south) * BLOCKS + index(west, east)
}

export class BuildingTiles {
    readonly #cache: BuildCache
    readonly #terrain: Pick<TerrainSource, 'load'>
    readonly #fetch: typeof fetchBuildings

    constructor(cache: BuildCache, terrain: Pick<TerrainSource, 'load'>, fetch = fetchBuildings) {
        this.#cache = cache
        this.#terrain = terrain
        this.#fetch = fetch
    }

    /** The tile's model, encoded and gzipped. */
    mesh(x: number, y: number, context: BuildContext): Promise<Buffer> {
        return this.#cache.get(`buildings/v${MODEL_FORMAT_VERSION}/${x}-${y}`, context, async () =>
            compress(encodeModel(await this.build(x, y))),
        )
    }

    async build(x: number, y: number): Promise<CityModel> {
        const [footprints, terrain] = await Promise.all([
            this.#fetch(x, y),
            this.#terrain.load({
                level: TERRAIN_MAX_LEVEL,
                column: x * TERRAIN_SEGMENTS - MARGIN_CELLS,
                row: y * TERRAIN_SEGMENTS - MARGIN_CELLS,
                columns: TERRAIN_SEGMENTS + 2 * MARGIN_CELLS + 1,
                rows: TERRAIN_SEGMENTS + 2 * MARGIN_CELLS + 1,
            }),
        ])

        const frame = tileFrame(x, y)
        const blocks = new Map<number, SceneBuilding[]>()
        for (const building of groupBuildings(footprints)) {
            const extent = extentIn(x, y, building)
            if (!belongsHere(extent.west, extent.east) || !belongsHere(extent.north, extent.south)) continue
            const placed = placeBuilding(building, frame, groundLevel(building, terrain))
            const block = blockOf(extent)
            const found = blocks.get(block)
            if (found) found.push(placed)
            else blocks.set(block, [placed])
        }
        return { notices: [], ...buildChunks([...blocks.values()]) }
    }
}
