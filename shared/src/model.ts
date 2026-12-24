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
    /** Colours that buildings here have in OpenStreetMap, as written there: "beige" or "#bd8161". */
    palette: string[]
    /** One per vertex: 1 + its place in `palette`, or 0 where unknown. Empty when nothing here has a colour. */
    colors: Uint8Array
}

export interface ChunkedMesh {
    verticalScale: number
    chunks: MeshChunk[]
}

/** The mesh of the buildings, and what belongs with it. */
export interface CityModel extends ChunkedMesh {
    buildingCount: number
    /** Things the user should know, e.g. that buildings were left out. */
    notices: string[]
    /** The ground of an exported area, as a closed solid. Building tiles have none. */
    terrain?: ChunkedMesh
}

export const VERTEX_STRIDE = 4
export const INT16_MAX = 32767

/**
 * Buildings are streamed as slippy-map tiles of this zoom, 1-2.4 km wide. Their
 * models are centred on the tile, with x and z in tile widths and y in metres.
 */
export const BUILDING_ZOOM = 14
