import { elevationAt, TERRAIN_MAX_ZOOM, terrainTileArea, type TerrainGrid } from '@atlas/shared'
import { fetchTerrain } from '../api/client.ts'
import { Loader } from './Loader.ts'
import { parentAt, tileKey, type Tile } from './tiles.ts'

const CONCURRENT = 4
const MAX_TILES = 600
const LOWEST_ZOOM = 2

export interface TerrainTile extends TerrainGrid {
    lowest: number
    highest: number
}

const parse = (key: string): Tile => {
    const [z, x, y] = key.split('/').map(Number)
    return { z, x, y }
}

/** The hills: which heights are loaded, and how high the ground is anywhere. */
export class Terrain {
    /** Least recently used first. */
    readonly #tiles = new Map<string, TerrainTile>()
    readonly #loader: Loader<Float32Array>

    constructor(onChange: () => void) {
        this.#loader = new Loader({
            concurrency: CONCURRENT,
            load: (key, signal) => fetchTerrain(parse(key), signal),
            onLoad: (key, metres) => {
                const { z, x, y } = parse(key)
                let [lowest, highest] = [Infinity, -Infinity]
                for (const m of metres) {
                    if (m < lowest) lowest = m
                    if (m > highest) highest = m
                }
                this.#tiles.set(key, { ...terrainTileArea(z, x, y), metres, lowest, highest })
                for (const oldest of this.#tiles.keys()) {
                    if (this.#tiles.size <= MAX_TILES) break
                    this.#tiles.delete(oldest)
                }
                onChange()
            },
        })
    }

    /** The terrain tile that holds the heights for a map tile. Several detailed ones share it. */
    static sourceOf(tile: Tile): Tile {
        return tile.z > TERRAIN_MAX_ZOOM ? parentAt(tile, TERRAIN_MAX_ZOOM) : tile
    }

    get(tile: Tile): TerrainTile | undefined {
        const key = tileKey(tile)
        const found = this.#tiles.get(key)
        if (found) {
            this.#tiles.delete(key)
            this.#tiles.set(key, found)
        }
        return found
    }

    /** Loads the terrain under these map tiles, in the given order of urgency. */
    want(tiles: Tile[]): void {
        const keys = new Set(tiles.map((tile) => tileKey(Terrain.sourceOf(tile))))
        this.#loader.want([...keys].filter((key) => !this.#tiles.has(key)))
    }

    get busy(): boolean {
        return this.#loader.busy
    }

    get struggling(): boolean {
        return this.#loader.struggling
    }

    /** The best heights loaded so far that cover a map tile. */
    covering(tile: Tile): TerrainTile | undefined {
        for (let source = Terrain.sourceOf(tile); source.z >= LOWEST_ZOOM; source = parentAt(source, source.z - 1)) {
            const found = this.#tiles.get(tileKey(source))
            if (found) return found
        }
        return undefined
    }

    /** Ground height in metres, from the best data so far; undefined before any arrived. */
    heightAt(wx: number, wy: number): number | undefined {
        const count = 2 ** TERRAIN_MAX_ZOOM
        const found = this.covering({ z: TERRAIN_MAX_ZOOM, x: Math.floor(wx * count), y: Math.floor(wy * count) })
        return found && elevationAt(found, wx, wy)
    }

    /** Whether the ground here is known as precisely as it gets. */
    isDetailedAt(wx: number, wy: number): boolean {
        const count = 2 ** TERRAIN_MAX_ZOOM
        return this.#tiles.has(tileKey({ z: TERRAIN_MAX_ZOOM, x: Math.floor(wx * count), y: Math.floor(wy * count) }))
    }

    dispose(): void {
        this.#loader.dispose()
    }
}
