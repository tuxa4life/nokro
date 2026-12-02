import { INT16_MAX, VERTEX_STRIDE, type CityModel, type MeshChunk } from '@atlas/shared'

/** Real x, y, z positions of a chunk in scene units. */
export const chunkPositions = (
    { center, halfSize, vertices }: MeshChunk,
    verticalScale: number,
    elevated: boolean,
): Float32Array => {
    const positions = new Float32Array((vertices.length / VERTEX_STRIDE) * 3)
    for (let from = 0, to = 0; from < vertices.length; from += VERTEX_STRIDE, to += 3) {
        const y = vertices[from + 1] + (elevated ? vertices[from + 3] : 0)
        positions[to] = center[0] + (vertices[from] / INT16_MAX) * halfSize[0]
        positions[to + 1] = (y / INT16_MAX) * verticalScale
        positions[to + 2] = center[1] + (vertices[from + 2] / INT16_MAX) * halfSize[1]
    }
    return positions
}

/** Every chunk's positions, shifted so that the lowest point of the model is at y = 0. */
export const exportPositions = (model: CityModel, elevated: boolean): Float32Array[] => {
    const all = model.chunks.map((chunk) => chunkPositions(chunk, model.verticalScale, elevated))
    let lowest = Infinity
    for (const positions of all) {
        for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i])
    }
    for (const positions of all) {
        for (let i = 1; i < positions.length; i += 3) positions[i] -= lowest
    }
    return all
}
