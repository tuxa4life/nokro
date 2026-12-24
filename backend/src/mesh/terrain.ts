import { INT16_MAX, VERTEX_STRIDE, type ChunkedMesh, type MeshChunk, type TerrainGrid } from '@nokro/shared'
import { worldToScene, type SceneFrame } from '../geo/frame.ts'
import { wound, type Ring } from '../geo/polygon.ts'

type Vertex = readonly [x: number, y: number, z: number]

const MAX_VERTICES = 65535
/** Packs an edge into one number: more than there are vertices, and its square is still exact. */
const EDGE = 2 ** 24

/** Cuts shapes to a convex, clockwise outline. */
class Cutter {
    readonly #count: number
    /** Four numbers per side: where it starts, and how far it goes in x and z. */
    readonly #sides: Float64Array

    constructor(outline: Ring) {
        this.#count = outline.length
        this.#sides = Float64Array.from(
            outline.flatMap(([x, z], i) => {
                const [nextX, nextZ] = outline[(i + 1) % outline.length]
                return [x, z, nextX - x, nextZ - z]
            }),
        )
    }

    /** Grows with the distance from a side. Negative outside. */
    #depth(side: number, p: Vertex): number {
        const s = this.#sides
        const i = side * 4
        return s[i + 3] * (p[0] - s[i]) - s[i + 2] * (p[2] - s[i + 1])
    }

    contains(p: Vertex): boolean {
        for (let side = 0; side < this.#count; side++) if (this.#depth(side, p) < 0) return false
        return true
    }

    /** Whether a triangle is entirely beyond one of the sides. */
    misses([a, b, c]: Vertex[]): boolean {
        for (let side = 0; side < this.#count; side++) {
            if (this.#depth(side, a) < 0 && this.#depth(side, b) < 0 && this.#depth(side, c) < 0) return true
        }
        return false
    }

    cut(shape: Vertex[]): Vertex[] {
        for (let side = 0; side < this.#count; side++) {
            const depths = shape.map((p) => this.#depth(side, p))
            if (depths.every((d) => d >= 0)) continue
            shape = shape.flatMap((from, i) => {
                const next = (i + 1) % shape.length
                const kept = depths[i] >= 0 ? [from] : []
                const crosses = depths[i] * depths[next] < 0
                return crosses ? [...kept, crossing(from, shape[next], depths[i], depths[next])] : kept
            })
        }
        return shape
    }
}

/** Where an edge meets a side. The same whichever way the edge runs, so that neighbours keep sharing it. */
const crossing = (a: Vertex, b: Vertex, depthA: number, depthB: number): Vertex => {
    if (a[0] > b[0] || (a[0] === b[0] && a[2] > b[2])) return crossing(b, a, depthB, depthA)
    const t = depthA / (depthA - depthB)
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])]
}

/**
 * The ground within a convex outline (in world coordinates) as a closed solid:
 * the surface `elevationAt` describes, walls around it, and a flat underside
 * `thickness` below its lowest point. `zero` is the height in metres that ends up at y = 0.
 */
export const buildTerrain = (
    { level, column, row, columns, rows, metres }: TerrainGrid,
    frame: SceneFrame,
    outline: Ring,
    zero: number,
    thickness: number,
): ChunkedMesh => {
    const edge = wound(outline.map((p) => worldToScene(frame, ...p)), true)
    const cutter = new Cutter(edge)
    const grid = Array.from(metres, (height, i): Vertex => {
        const [x, z] = worldToScene(frame, (column + (i % columns)) / 2 ** level, (row + Math.floor(i / columns)) / 2 ** level)
        return [x, (height - zero) * frame.unitsPerMetre, z]
    })
    const inside = grid.map((p) => cutter.contains(p))
    // Nothing is cut around these points, so every edge there has its two triangles.
    const deep = grid.map((_, i) => {
        const [c, r] = [i % columns, Math.floor(i / columns)]
        if (c === 0 || r === 0 || c === columns - 1 || r === rows - 1) return false
        for (const row of [i - columns, i, i + columns]) if (!inside[row - 1] || !inside[row] || !inside[row + 1]) return false
        return true
    })

    const extent = (axis: 0 | 1) => {
        const values = edge.map((p) => p[axis])
        const [min, max] = [Math.min(...values), Math.max(...values)]
        return { center: (min + max) / 2, half: (max - min) / 2 }
    }
    const [x, z] = [extent(0), extent(1)]
    const verticalScale = grid.reduce((max, p) => Math.max(max, Math.abs(p[1])), 0) + thickness
    const quantise = (value: number, scale: number) => Math.round((value / scale) * INT16_MAX)

    // Vertices are numbered by their rounded position, and all chunks round
    // alike. Whatever shares a corner here therefore shares it in the file too.
    const points: [x: number, y: number, z: number][] = []
    const numbers = new Map<number, number>()
    const numberOf = (p: Vertex): number => {
        const [px, pz] = [quantise(p[0] - x.center, x.half), quantise(p[2] - z.center, z.half)]
        const key = px * EDGE + pz
        const known = numbers.get(key)
        if (known !== undefined) return known
        numbers.set(key, points.length)
        return points.push([px, quantise(p[1], verticalScale), pz]) - 1
    }

    const triangles: number[] = []
    /** Edges with a triangle on one side only. In the end, those around the outside. */
    const open = new Set<number>()
    const addEdge = (from: number, to: number) => {
        if (!open.delete(to * EDGE + from)) open.add(from * EDGE + to)
    }
    /** The numbers of grid points, counted from 1. */
    const gridNumbers = new Uint32Array(grid.length)
    const gridNumber = (i: number) => (gridNumbers[i] ||= numberOf(grid[i]) + 1) - 1
    const addWhole = (corners: number[]) => {
        const [a, b, c] = corners.map(gridNumber)
        triangles.push(a, b, c)
        if (!deep[corners[0]] && !deep[corners[1]]) addEdge(a, b)
        if (!deep[corners[1]] && !deep[corners[2]]) addEdge(b, c)
        if (!deep[corners[2]] && !deep[corners[0]]) addEdge(c, a)
    }
    const addCut = (corners: Vertex[]) => {
        const [a, ...rest] = cutter.cut(corners).map(numberOf)
        for (let i = 1; i < rest.length; i++) {
            const [b, c] = [rest[i - 1], rest[i]]
            if (a === b || b === c || c === a) continue // too thin to notice
            triangles.push(a, b, c)
            addEdge(a, b)
            addEdge(b, c)
            addEdge(c, a)
        }
    }
    for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < columns - 1; c++) {
            const northWest = r * columns + c
            const southWest = northWest + columns
            // Split from south-west to north-east, as `elevationAt` assumes.
            for (const corners of [[northWest, southWest, northWest + 1], [southWest, southWest + 1, northWest + 1]]) {
                if (corners.every((i) => inside[i])) {
                    addWhole(corners)
                    continue
                }
                const triangle = corners.map((i) => grid[i])
                if (!cutter.misses(triangle)) addCut(triangle)
            }
        }
    }

    const floor = points.reduce((min, p) => Math.min(min, p[1]), INT16_MAX) - quantise(thickness, verticalScale)
    const middle = points.push([0, floor, 0]) - 1
    const lowered = new Map<number, number>()
    const below = (number: number): number => {
        const known = lowered.get(number)
        if (known !== undefined) return known
        lowered.set(number, points.length)
        return points.push([points[number][0], floor, points[number][2]]) - 1
    }
    for (const pair of open) {
        const to = pair % EDGE
        const from = (pair - to) / EDGE
        triangles.push(to, from, below(from), to, below(from), below(to)) // wall
        triangles.push(below(to), below(from), middle) // underside
    }

    const chunks = split(points, triangles).map(({ vertices, indices }): MeshChunk => {
        let [low, high] = [INT16_MAX, -INT16_MAX]
        for (let i = 1; i < vertices.length; i += VERTEX_STRIDE) {
            low = Math.min(low, vertices[i])
            high = Math.max(high, vertices[i])
        }
        return {
            center: [x.center, z.center],
            halfSize: [x.half, z.half],
            yRange: [(low / INT16_MAX) * verticalScale, (high / INT16_MAX) * verticalScale],
            vertices,
            indices,
            buildingStarts: new Uint32Array(),
            palette: [],
            colors: new Uint8Array(),
        }
    })
    return { verticalScale, chunks }
}

/** Divides triangles into pieces that 16-bit indices can address. */
const split = (points: [number, number, number][], triangles: number[]): Pick<MeshChunk, 'vertices' | 'indices'>[] => {
    const pieces: Pick<MeshChunk, 'vertices' | 'indices'>[] = []
    for (let next = 0; next < triangles.length; ) {
        /** Where each point is in this piece, counted from 1. */
        const places = new Uint32Array(points.length)
        let count = 0
        const vertices: number[] = []
        const indices: number[] = []
        while (next < triangles.length && count <= MAX_VERTICES - 3) {
            for (const end = next + 3; next < end; next++) {
                const number = triangles[next]
                if (places[number] === 0) {
                    places[number] = ++count
                    const [x, y, z] = points[number]
                    vertices.push(x, y, z, 0)
                }
                indices.push(places[number] - 1)
            }
        }
        pieces.push({ vertices: Int16Array.from(vertices), indices: Uint16Array.from(indices) })
    }
    return pieces
}
