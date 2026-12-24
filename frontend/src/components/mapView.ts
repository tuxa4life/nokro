/** Pixels along each side of a map image. */
export const TILE = 256
/** Images are loaded this far beyond the edge, so that they are there when they come into view. */
const MARGIN = 64

/** A position in world coordinates: x grows east, y grows south. */
export type WorldPoint = [wx: number, wy: number]

/** The images that cover a map: the first and last column and row at a zoom level. */
export interface TileRange {
    zoom: number
    left: number
    top: number
    right: number
    bottom: number
}

export const pixelsPerWorld = (zoom: number): number => 2 ** zoom * TILE

export const tileRange = ([wx, wy]: WorldPoint, zoom: number, width: number, height: number): TileRange => {
    const [x, y] = [wx * pixelsPerWorld(zoom), wy * pixelsPerWorld(zoom)]
    const tile = (pixels: number) => Math.floor(pixels / TILE)
    return {
        zoom,
        left: tile(x - width / 2 - MARGIN),
        top: Math.max(0, tile(y - height / 2 - MARGIN)),
        right: tile(x + width / 2 + MARGIN),
        bottom: Math.min(2 ** zoom - 1, tile(y + height / 2 + MARGIN)),
    }
}

export const sameRange = (a: TileRange, b: TileRange): boolean =>
    a.zoom === b.zoom && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom

/** What lies some pixels away from the middle of the map. Stays between the poles. */
export const pointAt = ([wx, wy]: WorldPoint, zoom: number, dx: number, dy: number): WorldPoint => [
    wx + dx / pixelsPerWorld(zoom),
    Math.min(1, Math.max(0, wy + dy / pixelsPerWorld(zoom))),
]

/** The new middle that keeps whatever is `dx`, `dy` pixels from it in the same place. */
export const zoomAround = (center: WorldPoint, from: number, to: number, dx: number, dy: number): WorldPoint =>
    pointAt(pointAt(center, from, dx, dy), to, -dx, -dy)

/** Images `levels` coarser that cover the same range. They fill in while the sharp ones load. */
export const coarser = ({ zoom, left, top, right, bottom }: TileRange, levels: number): TileRange | null => {
    if (zoom < levels) return null
    const up = (n: number) => Math.floor(n / 2 ** levels)
    return { zoom: zoom - levels, left: up(left), top: up(top), right: up(right), bottom: up(bottom) }
}

export const tilesIn = ({ zoom, left, top, right, bottom }: TileRange): { z: number; x: number; y: number }[] => {
    const tiles = []
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) tiles.push({ z: zoom, x, y })
    return tiles
}
