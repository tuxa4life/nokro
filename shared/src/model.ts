// Scene frame used by every coordinate below: Y is up, north is +Z and east is
// -X (a right-handed frame, so nothing is mirrored).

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
    /** Where each building begins in `indices`; it ends where the next one begins. */
    buildingStarts: Uint32Array
}

export interface CityModel {
    buildingCount: number
    /** Things the user should know, e.g. that buildings were left out. */
    notices: string[]
    verticalScale: number
    chunks: MeshChunk[]
}

export const VERTEX_STRIDE = 4
export const INT16_MAX = 32767

/**
 * Buildings are streamed as slippy-map tiles of this zoom, 1-2.4 km wide. Their
 * models are centred on the tile, with x and z in tile widths and y in metres.
 */
export const BUILDING_ZOOM = 14
