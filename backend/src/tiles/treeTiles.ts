import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { VectorTile } from '@mapbox/vector-tile'
import { TREE_CELLS, TREES_VERSION } from '@nokro/shared'
import { PbfReader } from 'pbf'
import type { BuildCache, BuildContext } from '../cache/buildCache.ts'
import { fetchTile } from '../providers/vectorTiles.ts'
import { plantTrees } from './planting.ts'

const compress = promisify(gzip)

/** The trees of a building tile, as a grid (see shared/trees.ts). */
export class TreeTiles {
    readonly #cache: BuildCache
    readonly #fetch: typeof fetchTile

    constructor(cache: BuildCache, fetch = fetchTile) {
        this.#cache = cache
        this.#fetch = fetch
    }

    /** The grid, gzipped, which leaves little of it. */
    grid(x: number, y: number, context: BuildContext): Promise<Buffer> {
        return this.#cache.get(`trees/v${TREES_VERSION}/${x}-${y}`, context, async () => {
            const data = await this.#fetch(x, y)
            return compress(data ? plantTrees(new VectorTile(new PbfReader(data)), x, y) : new Uint8Array(TREE_CELLS ** 2))
        })
    }
}
