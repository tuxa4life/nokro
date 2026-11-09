// Scene frame used by every coordinate below: Y is up, north is +Z and east is
// -X (a right-handed frame, so nothing is mirrored). The model is centred on
// the origin.

/**
 * A spatially compact group of buildings, drawn with one draw call so that
 * groups outside the view can be skipped.
 */
export interface MeshChunk {
    /** Centre and half extents [x, z] that the quantised x/z values map onto. */
    center: [number, number]
    halfSize: [number, number]
    /** Lowest and highest y reached, with or without elevation applied. */
    yRange: [number, number]
    /**
     * Four normalised int16 values per vertex: x, y, z, elevation. As fractions:
     *   x = center[0] + vx * halfSize[0]
     *   y = (vy + elevation) * verticalScale   (drop elevation for flat mode)
     *   z = center[1] + vz * halfSize[1]
     */
    vertices: Int16Array
    indices: Uint16Array
}

/** Slippy-map tiles that cover the ground exactly, edge to edge. */
export interface TilePlan {
    zoom: number
    xMin: number
    yMin: number
    columns: number
    rows: number
}

export interface Ground {
    center: [number, number]
    size: [number, number]
    /** The ground is a grid of segments x segments cells. */
    segments: number
    /** (segments + 1)^2 heights in scene units, row by row from the north-west. */
    heights: Float32Array
    tiles: TilePlan
}

export interface CityModel {
    key: string
    buildingCount: number
    /** Things the user should know, e.g. that buildings were left out. */
    notices: string[]
    verticalScale: number
    chunks: MeshChunk[]
    ground: Ground | null
}

export const VERTEX_STRIDE = 4
export const INT16_MAX = 32767
