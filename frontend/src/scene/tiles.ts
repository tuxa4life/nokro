/** A slippy-map tile. `x` may lie beyond the edge of the map, on the next turn around the globe. */
export interface Tile {
    z: number
    x: number
    y: number
}

export const tileKey = ({ z, x, y }: Tile): string => `${z}/${x}/${y}`

/** Path of a tile on a server, where each exists only once. */
export const tilePath = ({ z, x, y }: Tile): string => `${z}/${x - Math.floor(x / 2 ** z) * 2 ** z}/${y}`

/** Where map images come from. A busy site should set its own provider. */
export const TILE_URL = import.meta.env.VITE_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

export const tileUrl = (tile: Tile): string => TILE_URL.replace('{z}/{x}/{y}', tilePath(tile))

export const parentAt = ({ z, x, y }: Tile, zoom: number): Tile => {
    const shift = 2 ** (z - zoom)
    return { z: zoom, x: Math.floor(x / shift), y: Math.floor(y / shift) }
}

/** World distance from a point to the nearest edge of a tile; 0 inside it. */
export const distanceToTile = ({ z, x, y }: Tile, wx: number, wy: number): number => {
    const size = 1 / 2 ** z
    const dx = Math.max(x * size - wx, 0, wx - (x + 1) * size)
    const dy = Math.max(y * size - wy, 0, wy - (y + 1) * size)
    return Math.hypot(dx, dy)
}

/** All tiles of one zoom level within `radius` (in world units) of a point. */
export const tilesAround = (z: number, wx: number, wy: number, radius: number): Tile[] => {
    const count = 2 ** z
    const tiles: Tile[] = []
    const yEnd = Math.min(count - 1, Math.floor((wy + radius) * count))
    for (let y = Math.max(0, Math.floor((wy - radius) * count)); y <= yEnd; y++) {
        for (let x = Math.floor((wx - radius) * count); x <= Math.floor((wx + radius) * count); x++) {
            const tile = { z, x, y }
            if (distanceToTile(tile, wx, wy) <= radius) tiles.push(tile)
        }
    }
    return tiles
}

interface SelectOptions {
    isVisible: (tile: Tile) => boolean
    /** Whether a tile is so close that it should be shown as its four children. */
    needsDetail: (tile: Tile) => boolean
    isReady: (tile: Tile) => boolean
}

/**
 * Chooses which tiles to draw so that together they cover the ground without
 * gaps or overlaps. Where detail has not arrived, the nearest coarser tile that
 * has stands in for it. `missing` lists what to load.
 */
export const selectTiles = (roots: Tile[], { isVisible, needsDetail, isReady }: SelectOptions): { draw: Tile[]; missing: Tile[] } => {
    const draw: Tile[] = []
    const missing: Tile[] = []

    /** Returns whether the tile's area is covered. */
    const visit = (tile: Tile): boolean => {
        if (!isVisible(tile)) return true
        if (needsDetail(tile)) {
            const drawnBefore = draw.length
            let covered = true
            for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
                // Visit all four even when one is missing, so that all get loaded.
                covered = visit({ z: tile.z + 1, x: tile.x * 2 + dx, y: tile.y * 2 + dy }) && covered
            }
            if (covered) return true
            if (isReady(tile)) {
                draw.length = drawnBefore
                draw.push(tile)
                return true
            }
            // Worth showing what there is. Coarse tiles load first, so this is brief.
            missing.push(tile)
            return false
        }
        if (isReady(tile)) {
            draw.push(tile)
            return true
        }
        missing.push(tile)
        return false
    }
    for (const root of roots) visit(root)
    return { draw, missing }
}
