import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { SKYLINE_SPAN, SKYLINE_VERSION, SKYLINE_ZOOM, TERRAIN_SEGMENTS } from '@nokro/shared'
import type { BuildCache, BuildContext } from '../cache/buildCache.ts'
import { Turns } from '../cache/turns.ts'
import type { TerrainSource } from '../providers/elevation.ts'
import { fetchTile, readBuildings } from '../providers/vectorTiles.ts'
import { createSkyline, LOWEST_TOP, type SkylineSource } from './skyline.ts'

const compress = promisify(gzip)

/**
 * Each reads 16 building tiles, as coarser ones do not tell heights. A visitor to
 * a new city needs about 35, so they line up behind each other and leave the
 * server and the map service time for what is nearby.
 */
const AT_ONCE = 2
const FETCHES_AT_ONCE = 4
/** Terrain needed beyond the edges, for buildings that reach across. */
const MARGIN_CELLS = 2

/** The tall buildings of a wide area, as boxes (see shared/skyline.ts). */
export class SkylineTiles {
    readonly #cache: BuildCache
    readonly #terrain: Pick<TerrainSource, 'load'>
    readonly #fetch: typeof fetchTile
    readonly #turns = new Turns(AT_ONCE)

    constructor(cache: BuildCache, terrain: Pick<TerrainSource, 'load'>, fetch = fetchTile) {
        this.#cache = cache
        this.#terrain = terrain
        this.#fetch = fetch
    }

    /** The tile as gzipped JSON. */
    boxes(x: number, y: number, context: BuildContext): Promise<Buffer> {
        return this.#cache.get(`skyline/v${SKYLINE_VERSION}/${x}-${y}`, context, ({ signal }) =>
            this.#turns.take(signal, () => {}, async () => {
                const [sources, terrain] = await Promise.all([
                    this.#read(x, y, signal),
                    this.#terrain.load({
                        level: SKYLINE_ZOOM + Math.log2(TERRAIN_SEGMENTS),
                        column: x * TERRAIN_SEGMENTS - MARGIN_CELLS,
                        row: y * TERRAIN_SEGMENTS - MARGIN_CELLS,
                        columns: TERRAIN_SEGMENTS + 2 * MARGIN_CELLS + 1,
                        rows: TERRAIN_SEGMENTS + 2 * MARGIN_CELLS + 1,
                    }),
                ])
                return compress(JSON.stringify(await createSkyline(sources, terrain)))
            }),
        )
    }

    async #read(x: number, y: number, signal: AbortSignal): Promise<SkylineSource[]> {
        const tiles = Array.from({ length: SKYLINE_SPAN ** 2 }, (_, i) => ({
            x: x * SKYLINE_SPAN + (i % SKYLINE_SPAN),
            y: y * SKYLINE_SPAN + Math.floor(i / SKYLINE_SPAN),
        }))
        const sources: SkylineSource[] = []
        for (let i = 0; i < tiles.length; i += FETCHES_AT_ONCE) {
            signal.throwIfAborted()
            sources.push(
                ...(await Promise.all(
                    tiles.slice(i, i + FETCHES_AT_ONCE).map(async (tile) => {
                        const data = await this.#fetch(tile.x, tile.y)
                        return { ...tile, footprints: data ? readBuildings(data, tile.x, tile.y, LOWEST_TOP) : [] }
                    }),
                )),
            )
        }
        return sources
    }
}
