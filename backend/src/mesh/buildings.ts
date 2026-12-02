import earcut from 'earcut'
import { INT16_MAX, VERTEX_STRIDE, type MeshChunk } from '@atlas/shared'
import { signedArea, type Ring } from '../geo/polygon.ts'

/** A building in scene units, ready to extrude. Ring points are [x, z]. */
export interface SceneBuilding {
    outer: Ring
    holes: Ring[]
    base: number
    top: number
    elevation: number
}

// Small enough for 16-bit indices, and a city becomes a few dozen chunks: few
// draw calls, yet most of them can be skipped when zoomed in.
const MAX_CHUNK_VERTICES = 32768
const MAX_VERTICES = 65535

const vertexCount = (b: SceneBuilding) => 2 * b.holes.reduce((n, hole) => n + hole.length, b.outer.length)

/** Splits buildings into spatially compact groups by halving the longer side. */
const partition = (buildings: SceneBuilding[]): SceneBuilding[][] => {
    const vertices = buildings.reduce((n, b) => n + vertexCount(b), 0)
    if (vertices <= MAX_CHUNK_VERTICES || buildings.length === 1) return [buildings]

    const span = (axis: 0 | 1) => {
        let min = Infinity
        let max = -Infinity
        for (const { outer } of buildings) {
            min = Math.min(min, outer[0][axis])
            max = Math.max(max, outer[0][axis])
        }
        return max - min
    }
    const axis = span(0) >= span(1) ? 0 : 1
    const sorted = buildings.toSorted((a, b) => a.outer[0][axis] - b.outer[0][axis])
    const middle = sorted.length >> 1
    return [...partition(sorted.slice(0, middle)), ...partition(sorted.slice(middle))]
}

/** Returns the ring running clockwise (negative area in x/z) or the reverse. */
const wound = (ring: Ring, clockwise: boolean): Ring => (signedArea(ring) < 0 === clockwise ? ring : ring.toReversed())

const buildChunk = (buildings: SceneBuilding[], verticalScale: number): MeshChunk => {
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity]
    let [minY, maxY] = [Infinity, -Infinity]
    for (const { outer, base, top, elevation } of buildings) {
        for (const [x, z] of outer) {
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (z < minZ) minZ = z
            if (z > maxZ) maxZ = z
        }
        minY = Math.min(minY, base, base + elevation)
        maxY = Math.max(maxY, top, top + elevation)
    }
    const center: [number, number] = [(minX + maxX) / 2, (minZ + maxZ) / 2]
    const halfSize: [number, number] = [(maxX - minX) / 2, (maxZ - minZ) / 2]

    const vertices = new Int16Array(buildings.reduce((n, b) => n + vertexCount(b), 0) * VERTEX_STRIDE)
    const indices: number[] = []
    const quantise = (value: number, scale: number) => Math.round((value / scale) * INT16_MAX)
    let next = 0

    for (const { outer, holes, base, top, elevation } of buildings) {
        // Clockwise outlines and counter-clockwise courtyards make every wall
        // built below face away from the solid.
        const rings = [wound(outer, true), ...holes.map((hole) => wound(hole, false))]
        const points = rings.flat()
        const count = points.length
        const first = next

        // Vertices: the ground ring(s), then the same points at roof height.
        // Faces share them; the renderer shades per face, so no normals needed.
        for (const y of [base, top]) {
            for (const [x, z] of points) {
                vertices[next * VERTEX_STRIDE] = quantise(x - center[0], halfSize[0])
                vertices[next * VERTEX_STRIDE + 1] = quantise(y, verticalScale)
                vertices[next * VERTEX_STRIDE + 2] = quantise(z - center[1], halfSize[1])
                vertices[next * VERTEX_STRIDE + 3] = quantise(elevation, verticalScale)
                next++
            }
        }

        let ringStart = first
        for (const ring of rings) {
            for (let i = 0; i < ring.length; i++) {
                const a = ringStart + i
                const b = ringStart + ((i + 1) % ring.length)
                indices.push(a, b, b + count, a, b + count, a + count)
            }
            ringStart += ring.length
        }

        const holeStarts: number[] = []
        let start = rings[0].length
        for (const hole of rings.slice(1)) {
            holeStarts.push(start)
            start += hole.length
        }
        const triangles = earcut(points.flat(), holeStarts)
        for (let i = 0; i < triangles.length; i += 3) {
            let [a, b, c] = [triangles[i], triangles[i + 1], triangles[i + 2]]
            // Clockwise in x/z is what faces up (+Y).
            if (signedArea([points[a], points[b], points[c]]) > 0) [b, c] = [c, b]
            indices.push(first + count + a, first + count + b, first + count + c) // roof
            indices.push(first + a, first + c, first + b) // floor, facing down
        }
    }

    return { center, halfSize, yRange: [minY, maxY], vertices, indices: Uint16Array.from(indices) }
}

export const buildChunks = (input: SceneBuilding[]): { chunks: MeshChunk[]; verticalScale: number } => {
    const buildings = input.filter((b) => vertexCount(b) <= MAX_VERTICES)
    if (buildings.length === 0) return { chunks: [], verticalScale: 1 }

    let verticalScale = 0
    for (const { top, elevation } of buildings) verticalScale = Math.max(verticalScale, top, Math.abs(elevation))
    return {
        chunks: partition(buildings).map((group) => buildChunk(group, verticalScale)),
        verticalScale,
    }
}
