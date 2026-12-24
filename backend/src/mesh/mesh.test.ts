import type { CityModel } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { EXPORTERS } from '../export/index.ts'
import { chunkPositions, exportParts } from '../export/positions.ts'
import type { Ring } from '../geo/polygon.ts'
import { buildChunks, type SceneBuilding, type Solid } from './buildings.ts'

const box = (x: number, z: number, size: number): Ring => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]]
const solid = (overrides: Partial<Solid> = {}): Solid => ({ outer: box(0, 0, 10), holes: [], base: 0, top: 5, ...overrides })
const building = ({ elevation = 0, ...overrides }: Partial<Solid> & { elevation?: number } = {}): SceneBuilding => ({
    elevation,
    solids: [solid(overrides)],
})
const modelOf = (...buildings: SceneBuilding[]): CityModel => ({ notices: [], ...buildChunks([buildings]) })

type Vec = [number, number, number]
const triangles = (model: CityModel, elevated = false): [Vec, Vec, Vec][] =>
    model.chunks.flatMap((chunk) => {
        const p = chunkPositions(chunk, model.verticalScale, elevated)
        const at = (i: number): Vec => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
        return Array.from({ length: chunk.indices.length / 3 }, (_, t): [Vec, Vec, Vec] => [
            at(chunk.indices[t * 3]),
            at(chunk.indices[t * 3 + 1]),
            at(chunk.indices[t * 3 + 2]),
        ])
    })
/** Positive only when the faces point outwards, and exact only when the solid is closed. */
const volume = (model: CityModel): number =>
    triangles(model).reduce((sum, [a, b, c]) => {
        const cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]]
        return sum + (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]) / 6
    }, 0)

describe('buildChunks', () => {
    it.each([
        ['either winding', building({ outer: box(0, 0, 10) }), 500],
        ['either winding, reversed', building({ outer: box(0, 0, 10).toReversed() }), 500],
        ['a concave outline', building({ outer: [[0, 0], [10, 0], [10, 10], [5, 10], [5, 5], [0, 5]] }), 375],
        ['a courtyard', building({ holes: [box(4, 4, 2)] }), 480],
        ['a courtyard, reversed', building({ holes: [box(4, 4, 2).toReversed()] }), 480],
        ['a raised part', building({ base: 2 }), 300],
    ])('makes a closed, outward-facing solid from %s', (_, input, expected) => {
        expect(volume(modelOf(input))).toBeCloseTo(expected, 1)
    })

    it('says which colour each vertex has, if any do', () => {
        const tower: SceneBuilding = { elevation: 0, solids: [solid({ color: 'beige' }), solid({ base: 5, top: 9, color: '#bd8161' })] }
        const [chunk] = modelOf(building(), tower, building({ color: 'beige' })).chunks
        expect(chunk.palette).toEqual(['beige', '#bd8161'])
        expect([...chunk.colors]).toEqual([0, 1, 2, 1].flatMap((color) => Array(8).fill(color)))
        const [plain] = modelOf(building()).chunks
        expect([plain.palette, plain.colors.length]).toEqual([[], 0])
    })

    it('leaves out the colours that no longer fit in a byte', () => {
        const [{ palette, colors }] = modelOf(...Array.from({ length: 300 }, (_, i) => building({ color: `#${1000 + i}00` }))).chunks
        expect(palette).toHaveLength(255)
        expect([colors[0], colors[254 * 8], colors[255 * 8], colors[299 * 8]]).toEqual([1, 255, 0, 0])
    })

    it('raises a building by its elevation only when asked to', () => {
        const heights = (elevated: boolean) =>
            triangles(modelOf(building({ elevation: 7 })), elevated).flat().map(([, y]) => y)
        expect(Math.min(...heights(false))).toBeCloseTo(0, 2)
        expect(Math.min(...heights(true))).toBeCloseTo(7, 2)
        expect(Math.max(...heights(true))).toBeCloseTo(12, 2)
    })

    it('splits large cities into compact chunks that 16-bit indices can address', () => {
        const city = Array.from({ length: 10_000 }, (_, i) => building({ outer: box((i % 100) * 20, Math.floor(i / 100) * 20, 10) }))
        const { chunks } = buildChunks([city])
        expect(chunks.length).toBeGreaterThan(1)
        expect(chunks.reduce((n, c) => n + c.vertices.length / 4, 0)).toBe(80_000)
        for (const { vertices, indices, halfSize } of chunks) {
            expect(vertices.length / 4).toBeLessThanOrEqual(65535)
            expect(indices.reduce((a, b) => Math.max(a, b), 0)).toBe(vertices.length / 4 - 1)
            expect(Math.max(...halfSize)).toBeLessThan(1000)
        }
    })

    it('keeps groups apart', () => {
        const { chunks, buildingCount } = buildChunks([[building(), building()], [], [building()]])
        expect(chunks.map((c) => c.buildingStarts.length)).toEqual([2, 1])
        expect(buildingCount).toBe(3)
    })

    it('records which triangles belong to which building', () => {
        const tower: SceneBuilding = { elevation: 0, solids: [solid(), solid({ base: 5, top: 30 })] }
        const [chunk] = buildChunks([[building(), tower, building()]]).chunks
        // A box has 12 triangles, so 36 indices; the tower is two boxes.
        expect([...chunk.buildingStarts]).toEqual([0, 36, 108])
        expect(chunk.indices).toHaveLength(144)
    })

    it('handles an empty city', () => {
        expect(buildChunks([])).toEqual({ buildingCount: 0, chunks: [], verticalScale: 1 })
    })
})

describe('exports', () => {
    const city = modelOf(building({ elevation: 7 }), building({ outer: box(50, 0, 10), elevation: 3 }))
    // Stands in for the ground: any mesh will do.
    const { chunks, verticalScale } = modelOf(building({ outer: box(0, 0, 60), base: 0, top: 2 }))
    const model: CityModel = { ...city, terrain: { chunks, verticalScale } }
    const text = (format: 'gltf' | 'obj', withTerrain = true) => [...EXPORTERS[format].write(model, withTerrain)].join('')

    it('puts the lowest point at zero, with the buildings raised only when there is terrain', () => {
        const heights = (withTerrain: boolean) =>
            exportParts(model, withTerrain).map(({ name, pieces }) => {
                const ys = pieces.flatMap(({ positions }) => [...positions].filter((_, i) => i % 3 === 1))
                return [name, Math.round(Math.min(...ys)), Math.round(Math.max(...ys))]
            })
        expect(heights(true)).toEqual([['city', 3, 12], ['terrain', 0, 2]])
        expect(heights(false)).toEqual([['city', 0, 5]])
    })

    it('keeps the terrain apart as an object of its own', () => {
        const names = (withTerrain: boolean) => JSON.parse(text('gltf', withTerrain)).nodes.map((n: { name: string }) => n.name)
        expect(names(true)).toEqual(['city', 'terrain'])
        expect(names(false)).toEqual(['city'])
        expect(text('obj').match(/^o .*$/gm)).toEqual(['o city', 'o terrain'])
        expect(text('obj', false).match(/^o .*$/gm)).toEqual(['o city'])
    })

    it('writes a valid glTF whose accessors fit their buffer', () => {
        const gltf = JSON.parse(text('gltf'))
        const buffer = Buffer.from(gltf.buffers[0].uri.split(',')[1], 'base64')
        expect(buffer.length).toBe(gltf.buffers[0].byteLength)
        for (const [i, chunk] of [city.chunks[0], chunks[0]].entries()) {
            const { attributes, indices } = gltf.meshes[i].primitives[0]
            const view = gltf.bufferViews[gltf.accessors[attributes.POSITION].bufferView]
            expect(view.byteLength).toBe(gltf.accessors[attributes.POSITION].count * 12)
            expect(gltf.accessors[indices].count).toBe(chunk.indices.length)
        }
        expect(gltf.accessors[gltf.meshes[1].primitives[0].attributes.POSITION].min[1]).toBe(0)
    })

    it('writes a binary STL with unit normals', () => {
        const stl = Buffer.concat([...EXPORTERS.stl.write(model, true)] as Buffer[])
        const count = stl.readUInt32LE(80)
        expect(count).toBe(triangles(city).length + chunks[0].indices.length / 3)
        expect(stl.length).toBe(84 + 50 * count)
        for (let i = 0; i < count; i++) {
            const normal = [0, 4, 8].map((k) => stl.readFloatLE(84 + i * 50 + k))
            expect(Math.hypot(...normal)).toBeCloseTo(1, 4)
        }
    })

    it('writes OBJ faces that refer to existing vertices', () => {
        const lines = text('obj').split('\n')
        const vertices = lines.filter((l) => l.startsWith('v ')).length
        const used = lines.filter((l) => l.startsWith('f ')).flatMap((l) => l.split(' ').slice(1).map(Number))
        expect(Math.min(...used)).toBe(1)
        expect(Math.max(...used)).toBe(vertices)
    })
})
