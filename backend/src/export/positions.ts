import { INT16_MAX, VERTEX_STRIDE, type ChunkedMesh, type CityModel, type MeshChunk } from '@nokro/shared'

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

/** One object in the file. */
export interface ExportPart {
    name: 'city' | 'terrain'
    pieces: { positions: Float32Array; indices: Uint16Array }[]
}

/**
 * The buildings on their terrain, or the buildings alone on one level. Shifted
 * so that the lowest point is at y = 0.
 */
export const exportParts = (model: CityModel, withTerrain: boolean): ExportPart[] => {
    const partOf = (name: ExportPart['name'], { chunks, verticalScale }: ChunkedMesh): ExportPart => ({
        name,
        pieces: chunks.map((chunk) => ({
            positions: chunkPositions(chunk, verticalScale, withTerrain),
            indices: chunk.indices,
        })),
    })
    const parts = [partOf('city', model)]
    if (withTerrain && model.terrain) parts.push(partOf('terrain', model.terrain))

    const all = parts.flatMap((part) => part.pieces.map((piece) => piece.positions))
    let lowest = Infinity
    for (const positions of all) {
        for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i])
    }
    for (const positions of all) {
        for (let i = 1; i < positions.length; i += 3) positions[i] -= lowest
    }
    return parts
}
