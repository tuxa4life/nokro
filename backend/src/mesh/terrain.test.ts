import { elevationAt, INT16_MAX, type ChunkedMesh, type TerrainGrid } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { chunkPositions } from '../export/positions.ts'
import type { SceneFrame } from '../geo/frame.ts'
import type { Point, Ring } from '../geo/polygon.ts'
import { buildTerrain } from './terrain.ts'

// A grid point every 1/64 of the world, and 10 scene units between them.
const LEVEL = 6
const frame: SceneFrame = { centerWx: 0.5, centerWy: 0.5, unitsPerWorld: 640, unitsPerMetre: 1 }
const gridOf = (side: number, height: (c: number, r: number) => number): TerrainGrid => ({
    level: LEVEL,
    column: 32 - side / 2,
    row: 32 - side / 2,
    columns: side + 1,
    rows: side + 1,
    metres: Float32Array.from({ length: (side + 1) ** 2 }, (_, i) => height(i % (side + 1), Math.floor(i / (side + 1)))),
})
/** Corners in scene units from the middle. */
const outlineOf = (corners: [number, number][]): Ring => corners.map(([x, z]): Point => [0.5 + x / 640, 0.5 + z / 640])
const box = (half: number) => outlineOf([[-half, -half], [half, -half], [half, half], [-half, half]])
const circle = (radius: number, sides = 90) =>
    outlineOf(Array.from({ length: sides }, (_, i) => {
        const angle = (i / sides) * 2 * Math.PI
        return [radius * Math.cos(angle), radius * Math.sin(angle)]
    }))
const bumpy = gridOf(20, (c, r) => 100 + 15 * Math.sin(c * 1.3) + 12 * Math.cos(r * 0.9) + ((c * 7 + r * 13) % 5))
const flat = gridOf(20, () => 100)

type Vec = [number, number, number]
const triangles = ({ chunks, verticalScale }: ChunkedMesh): [Vec, Vec, Vec][] =>
    chunks.flatMap((chunk) => {
        const p = chunkPositions(chunk, verticalScale, true)
        const at = (i: number): Vec => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
        return Array.from({ length: chunk.indices.length / 3 }, (_, t): [Vec, Vec, Vec] => [
            at(chunk.indices[t * 3]),
            at(chunk.indices[t * 3 + 1]),
            at(chunk.indices[t * 3 + 2]),
        ])
    })
const volume = (mesh: ChunkedMesh) =>
    triangles(mesh).reduce((sum, [a, b, c]) => {
        const cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]
        return sum + (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]) / 6
    }, 0)
/** Edges that are not matched by exactly one in the other direction, by position as slicers see them. */
const looseEdges = ({ chunks, verticalScale }: ChunkedMesh): number => {
    const positions = new Map<string, number>()
    const balance = new Map<number, number>()
    for (const chunk of chunks) {
        const p = chunkPositions(chunk, verticalScale, true)
        const ids = Array.from({ length: p.length / 3 }, (_, i) => {
            const position = `${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`
            if (!positions.has(position)) positions.set(position, positions.size)
            return positions.get(position)!
        })
        for (let i = 0; i < chunk.indices.length; i++) {
            const from = ids[chunk.indices[i]]
            const to = ids[chunk.indices[i % 3 === 2 ? i - 2 : i + 1]]
            const key = Math.min(from, to) * 2 ** 24 + Math.max(from, to)
            balance.set(key, (balance.get(key) ?? 0) + Math.sign(to - from))
        }
    }
    return [...balance.values()].filter((n) => n !== 0).length
}

describe('buildTerrain', () => {
    it.each([
        ['a box between grid points', box(77), 154 ** 2],
        ['a box on grid lines', box(80), 160 ** 2],
        ['a box given the other way round', box(77).toReversed(), 154 ** 2],
        ['a circle', circle(83), (90 / 2) * 83 ** 2 * Math.sin((2 * Math.PI) / 90)],
        ['a circle through grid points', circle(80, 4), 2 * 80 ** 2],
    ])('cuts %s out of the ground as a closed solid', (_, outline, area) => {
        const slab = buildTerrain(flat, frame, outline, 100, 6)
        expect(looseEdges(slab)).toBe(0)
        expect(volume(slab) / (area * 6)).toBeCloseTo(1, 2)
        const hills = buildTerrain(bumpy, frame, outline, 100, 6)
        expect(looseEdges(hills)).toBe(0)
        expect(volume(hills)).toBeGreaterThan(volume(slab))
    })

    it('has the surface that buildings are placed on', () => {
        const mesh = buildTerrain(bumpy, frame, circle(83), 90, 6)
        const heights = triangles(mesh).flat().map(([, y]) => y)
        const floor = Math.min(...heights)
        const surface = triangles(mesh).filter((corners) => corners.every(([, y]) => y > floor + 1))
        let checked = 0
        for (const [a, b, c] of surface) {
            const [x, y, z] = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3)
            if (Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0])) < 1) continue // a wall
            // East is -X and north is +Z.
            expect(y).toBeCloseTo(elevationAt(bumpy, 0.5 - x / 640, 0.5 - z / 640) - 90, 1)
            checked++
        }
        expect(checked).toBeGreaterThan(200)
    })

    it('is as thick as asked below its lowest point, not below hollows outside the outline', () => {
        const hollow = gridOf(20, (c, r) => (c === 0 && r === 0 ? -500 : 100))
        const heights = triangles(buildTerrain(hollow, frame, circle(60), 100, 6)).flat().map(([, y]) => y)
        expect(Math.min(...heights)).toBeCloseTo(-6, 1)
        expect(Math.max(...heights)).toBeCloseTo(0, 1)
    })

    it('stays closed when split into chunks that 16-bit indices can address', () => {
        const side = 300
        const mesh = buildTerrain(gridOf(side, (c, r) => ((c * 31 + r * 17) % 11) * 2), { ...frame, unitsPerWorld: 64 }, circle(1490), 0, 6)
        expect(mesh.chunks.length).toBeGreaterThan(1)
        for (const { vertices, indices } of mesh.chunks) {
            expect(vertices.length / 4).toBeLessThanOrEqual(65535)
            expect(indices.reduce((a, b) => Math.max(a, b), 0)).toBe(vertices.length / 4 - 1)
            expect(vertices.every((v) => Math.abs(v) <= INT16_MAX)).toBe(true)
        }
        expect(looseEdges(mesh)).toBe(0)
    })
})
