/** A block of terrain points. Point (c, r) lies at world position (c, r) / 2^level. */
export interface GridArea {
    level: number
    /** The north-west point of the block, and how many points it spans. */
    column: number
    row: number
    columns: number
    rows: number
}

export interface TerrainGrid extends GridArea {
    /** Height above sea level, row by row from the north-west. */
    metres: Float32Array
}

/** Cells along each side of a terrain tile. */
export const TERRAIN_SEGMENTS = 64
export const TERRAIN_MIN_ZOOM = 2
/** The most detailed terrain, with a point about every 30 m. Buildings stand on it. */
export const TERRAIN_MAX_ZOOM = 14
export const TERRAIN_MAX_LEVEL = TERRAIN_MAX_ZOOM + Math.log2(TERRAIN_SEGMENTS)

/** The points of a tile, plus one more on every side so that slopes at its edge are known. */
export const terrainTileArea = (z: number, x: number, y: number): GridArea => ({
    level: z + Math.log2(TERRAIN_SEGMENTS),
    column: x * TERRAIN_SEGMENTS - 1,
    row: y * TERRAIN_SEGMENTS - 1,
    columns: TERRAIN_SEGMENTS + 3,
    rows: TERRAIN_SEGMENTS + 3,
})

// Heights travel as 16-bit steps of 20 cm, enough for 13 km.
const HEIGHT_STEP = 0.2

export const packHeights = (metres: Float32Array): Uint16Array<ArrayBuffer> =>
    Uint16Array.from(metres, (m) => Math.round(m / HEIGHT_STEP))
export const unpackHeights = (packed: Uint16Array): Float32Array => Float32Array.from(packed, (h) => h * HEIGHT_STEP)

/**
 * Height at a world position. Interpolates over the same two triangles per cell
 * that the ground is drawn with (split from south-west to north-east), so a
 * building placed at this height sits exactly on it. Clamps outside the block.
 */
export const elevationAt = ({ level, column, row, columns, rows, metres }: TerrainGrid, wx: number, wy: number): number => {
    const gx = Math.min(columns - 1, Math.max(0, wx * 2 ** level - column))
    const gy = Math.min(rows - 1, Math.max(0, wy * 2 ** level - row))
    const c = Math.min(columns - 2, Math.floor(gx))
    const r = Math.min(rows - 2, Math.floor(gy))
    const u = gx - c
    const v = gy - r

    const index = r * columns + c
    const northEast = metres[index + 1]
    const southWest = metres[index + columns]
    if (u + v <= 1) {
        const northWest = metres[index]
        return northWest + u * (northEast - northWest) + v * (southWest - northWest)
    }
    const southEast = metres[index + columns + 1]
    return southEast + (1 - u) * (southWest - southEast) + (1 - v) * (northEast - southEast)
}
