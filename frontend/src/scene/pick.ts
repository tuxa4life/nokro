import { INT16_MAX, metresPerWorldUnit, VERTEX_STRIDE, worldToLonLat, type MeshChunk } from '@atlas/shared'
import * as THREE from 'three'
import type { Tile } from './tiles.ts'

export interface ChunkHit {
    /** Index of the building within its chunk. */
    building: number
    distance: number
}

/** Which building a triangle belongs to: the last one that starts at or before it. */
export const buildingAt = (starts: Uint32Array, index: number): number => {
    let [low, high] = [0, starts.length - 1]
    while (low < high) {
        const middle = Math.ceil((low + high) / 2)
        if (starts[middle] <= index) low = middle
        else high = middle - 1
    }
    return low
}

const local = new THREE.Ray()
const inverse = new THREE.Matrix4()
const [a, b, c, hit] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]

/**
 * Finds the building a ray hits first. Works on the downloaded integers, by
 * bringing the ray into their space, so nothing has to be prepared or kept for
 * it. It runs once per click and takes a few milliseconds.
 */
export const pickBuilding = (chunk: MeshChunk, matrixWorld: THREE.Matrix4, ray: THREE.Ray, elevated: boolean): ChunkHit | null => {
    const { vertices, indices, buildingStarts } = chunk
    local.copy(ray).applyMatrix4(inverse.copy(matrixWorld).invert())
    local.origin.multiplyScalar(INT16_MAX)

    const read = (target: THREE.Vector3, vertex: number) => {
        const i = vertex * VERTEX_STRIDE
        return target.set(vertices[i], vertices[i + 1] + (elevated ? vertices[i + 3] : 0), vertices[i + 2])
    }
    let nearest = Infinity
    let index = -1
    for (let i = 0; i < indices.length; i += 3) {
        const found = local.intersectTriangle(read(a, indices[i]), read(b, indices[i + 1]), read(c, indices[i + 2]), false, hit)
        if (!found) continue
        const distance = hit.divideScalar(INT16_MAX).applyMatrix4(matrixWorld).distanceTo(ray.origin)
        if (distance < nearest) {
            nearest = distance
            index = i
        }
    }
    return index < 0 ? null : { building: buildingAt(buildingStarts, index), distance: nearest }
}

export interface BuildingPosition {
    /** A point inside its walls. */
    lat: number
    lon: number
    /** Metres from there to its furthest corner. */
    reach: number
    /** Metres from the ground to its top, as drawn. */
    height: number
}

/** Where a building stands, from its triangles. */
export const locateBuilding = (chunk: MeshChunk, building: number, tile: Tile, verticalScale: number): BuildingPosition => {
    const { vertices, indices, buildingStarts, center, halfSize } = chunk
    const corners = indices.subarray(buildingStarts[building], buildingStarts[building + 1] ?? indices.length)
    // In tile widths from the middle of the tile, west and north being positive.
    const at = (vertex: number): [x: number, z: number] => [
        center[0] + (vertices[vertex * VERTEX_STRIDE] / INT16_MAX) * halfSize[0],
        center[1] + (vertices[vertex * VERTEX_STRIDE + 2] / INT16_MAX) * halfSize[1],
    ]

    // The middle of a building may lie in a courtyard; that of a roof triangle does
    // not. Walls have no area when seen from above, so the largest is on a roof.
    let largest = -1
    let [x, z] = [0, 0]
    let top = 0
    for (let i = 0; i < corners.length; i += 3) {
        const [p, q, r] = [at(corners[i]), at(corners[i + 1]), at(corners[i + 2])]
        const area = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]))
        if (area > largest) {
            largest = area
            ;[x, z] = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3]
        }
    }
    let reach = 0
    for (const vertex of corners) {
        const [cornerX, cornerZ] = at(vertex)
        reach = Math.max(reach, Math.hypot(cornerX - x, cornerZ - z))
        top = Math.max(top, vertices[vertex * VERTEX_STRIDE + 1])
    }
    const [lon, lat] = worldToLonLat((tile.x + 0.5 - x) / 2 ** tile.z, (tile.y + 0.5 - z) / 2 ** tile.z)
    return { lat, lon, reach: (reach * metresPerWorldUnit(lat)) / 2 ** tile.z, height: (top / INT16_MAX) * verticalScale }
}
