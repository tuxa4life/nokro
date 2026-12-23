import { packHeights, unpackHeights, type GridArea, type TerrainGrid } from '@atlas/shared'
import { PNG } from 'pngjs'
import type { DiskCache } from '../cache/diskCache.ts'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'

// Elevation comes from map tiles whose pixels encode metres ("terrarium").
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
const TILE_SIZE = 256
// A 256-pixel tile of zoom z has exactly one pixel per cell of the grid at this level.
const LEVEL_OFFSET = Math.log2(TILE_SIZE)
const ATTEMPTS = 3
const REQUEST_TIMEOUT_MS = 15_000
/** Decoded tiles take 256 KB each. */
const TILES_IN_MEMORY = 64

const decode = (png: Buffer): Float32Array => {
    const { data } = PNG.sync.read(png)
    const metres = new Float32Array(data.length / 4)
    for (let i = 0; i < metres.length; i++) {
        const height = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768
        // The data includes the sea floor, but the map shows water as a surface.
        metres[i] = Math.max(0, height)
    }
    return metres
}

const download = async (path: string): Promise<Buffer> => {
    for (let attempt = 1; ; attempt++) {
        try {
            const response = await fetch(`${TERRARIUM_URL}/${path}`, {
                headers: { 'User-Agent': config.userAgent },
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            })
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            return Buffer.from(await response.arrayBuffer())
        } catch (error) {
            if (attempt < ATTEMPTS) continue
            console.warn('Elevation failed:', path, error instanceof Error ? error.message : error)
            throw new PublicError(502, 'Terrain data is unavailable right now.')
        }
    }
}

export class TerrainSource {
    readonly #disk: DiskCache
    /** Least recently used first. Promises, so that simultaneous requests share one download. */
    readonly #tiles = new Map<string, Promise<Float32Array>>()

    constructor(disk: DiskCache) {
        this.#disk = disk
    }

    async load(area: GridArea): Promise<TerrainGrid> {
        const { level, column, row, columns, rows } = area
        const zoom = level - LEVEL_OFFSET
        const count = 2 ** zoom
        const size = count * TILE_SIZE

        // A grid point is a corner between four pixels, so it needs one more
        // pixel to the north and west. Longitude wraps around, latitude ends.
        const xMin = Math.floor((column - 1) / TILE_SIZE)
        const xMax = Math.floor((column + columns - 1) / TILE_SIZE)
        const clampY = (y: number) => Math.min(size - 1, Math.max(0, y))
        const yMin = Math.floor(clampY(row - 1) / TILE_SIZE)
        const yMax = Math.floor(clampY(row + rows - 1) / TILE_SIZE)
        const across = xMax - xMin + 1
        const tiles = await Promise.all(
            Array.from({ length: across * (yMax - yMin + 1) }, (_, i) => {
                const x = xMin + (i % across)
                return this.#tile(zoom, ((x % count) + count) % count, yMin + Math.floor(i / across))
            }),
        )
        const pixel = (x: number, y: number) => {
            const py = clampY(y)
            const tx = Math.floor(x / TILE_SIZE)
            const ty = Math.floor(py / TILE_SIZE)
            return tiles[(ty - yMin) * across + tx - xMin][(py - ty * TILE_SIZE) * TILE_SIZE + x - tx * TILE_SIZE]
        }

        const metres = new Float32Array(columns * rows)
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < columns; c++) {
                const x = column + c
                const y = row + r
                metres[r * columns + c] = (pixel(x - 1, y - 1) + pixel(x, y - 1) + pixel(x - 1, y) + pixel(x, y)) / 4
            }
        }
        // Rounded the way the frontend receives them, so that buildings are
        // placed on exactly the ground that is drawn.
        return { ...area, metres: unpackHeights(packHeights(metres)) }
    }

    #tile(zoom: number, x: number, y: number): Promise<Float32Array> {
        const path = `${zoom}/${x}/${y}.png`
        const tile = this.#tiles.get(path) ?? this.#fetch(path)
        this.#tiles.delete(path)
        this.#tiles.set(path, tile)
        for (const oldest of this.#tiles.keys()) {
            if (this.#tiles.size <= TILES_IN_MEMORY) break
            this.#tiles.delete(oldest)
        }
        return tile
    }

    #fetch(path: string): Promise<Float32Array> {
        const tile = (async () => {
            const key = `terrain/${path}`
            const saved = await this.#disk.read(key)
            if (saved) return decode(saved.data) // mountains do not go out of date
            const png = await download(path)
            const metres = decode(png)
            await this.#disk.write(key, png)
            return metres
        })()
        tile.catch(() => {
            if (this.#tiles.get(path) === tile) this.#tiles.delete(path)
        })
        return tile
    }
}
