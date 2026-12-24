import { INT16_MAX, type MeshChunk } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { createFacades, firstCornersLast, guessStyle, PAINTED, RIDGE, ROOF_COLORS, STYLE_NAMES, STYLES, WALL_COLORS, warmthAt } from './facades.ts'
import { readPaint } from './paint.ts'

// A box as the backend makes it: walls, then roof and floor. 200 m wide blocks, 100 m scale.
const box = (first: number, x: number, z: number, size: number, top: number) => {
    const ring = [[x, z], [x, z + size], [x + size, z + size], [x + size, z]]
    const vertices = [0, top].flatMap((y) => ring.flatMap(([px, pz]) => [px, y, pz, 0]))
    const walls = [0, 1, 2, 3].flatMap((a) => {
        const b = (a + 1) % 4
        return [a, b, b + 4, a, b + 4, a + 4]
    })
    return { vertices, indices: [...walls, 4, 5, 6, 0, 2, 1, 4, 6, 7, 0, 3, 2].map((i) => i + first) }
}
const boxes = [box(0, -0.9, -0.9, 0.1, 0.09), box(8, 0, 0, 0.4, 0.8)]
const chunk = {
    vertices: Int16Array.from(boxes.flatMap((b) => b.vertices), (v) => Math.round(v * INT16_MAX)),
    indices: Uint16Array.from(boxes.flatMap((b) => b.indices)),
    buildingStarts: Uint32Array.of(0, 36),
    center: [0, 0],
    halfSize: [0.05, 0.05],
    palette: [],
    colors: Uint8Array.of(),
} as unknown as MeshChunk
const create = () => createFacades(chunk, { x: 10230, y: 6100 }, 2000, 100)

describe('guessStyle', () => {
    it('goes by height and floor area', () => {
        expect(guessStyle(9, 120, 0.5)).toBe('house')
        expect(guessStyle(9, 6000, 0.5)).toBe('hall')
        expect(guessStyle(18, 600, 0.1)).toBe('townhouse')
        expect(guessStyle(40, 600, 0.1)).toBe('apartments')
        expect(guessStyle(150, 1500, 0.1)).toBe('tower')
    })

    it('only uses colours that exist', () => {
        for (const { walls, roofs } of Object.values(STYLES)) {
            expect(Math.max(...walls)).toBeLessThan(WALL_COLORS.length)
            expect(Math.max(...roofs)).toBeLessThan(ROOF_COLORS.length)
        }
    })
})

describe('createFacades', () => {
    it('tells each wall where it ends and how high it is', () => {
        const { walls } = create()
        for (const first of [0, 8]) {
            for (let a = 0; a < 4; a++) {
                const next = (first + ((a + 1) % 4)) * 4
                expect([...walls.slice((first + a) * 4, (first + a) * 4 + 3)]).toEqual([
                    chunk.vertices[next],
                    chunk.vertices[next + 2],
                    chunk.vertices[(first + 4) * 4 + 1],
                ])
                const roof = (first + 4 + a) * 4
                expect([walls[roof], walls[roof + 1]]).toEqual([chunk.vertices[roof], chunk.vertices[roof + 2]])
            }
        }
    })

    it('gives a whole building one look that fits its size, the same every time', () => {
        const { looks } = create()
        const lookOf = (vertex: number) => [...looks.slice(vertex * 4, vertex * 4 + 4)]
        for (let v = 0; v < 8; v++) {
            expect(lookOf(v)).toEqual(lookOf(0))
            expect(lookOf(8 + v)).toEqual(lookOf(8))
        }
        expect(STYLE_NAMES[lookOf(0)[2]]).toBe('house') // 10 m wide, 9 m high
        expect(['tower', 'office']).toContain(STYLE_NAMES[lookOf(8)[2]]) // 80 m high
        expect(create().looks).toEqual(looks)
    })
})

describe('real colours', () => {
    const paintsOf = (changes: Partial<MeshChunk>, x = 10230) => {
        const { paints } = createFacades({ ...chunk, ...changes }, { x, y: 7 }, 2000, 100)
        return Array.from({ length: paints.length / 4 }, (_, v) => [...paints.slice(v * 4, v * 4 + 4)])
    }
    const second = Uint8Array.from({ length: 16 }, (_, v) => (v < 8 ? 0 : 2))

    it('paint only the walls of the buildings that have one', () => {
        const paints = paintsOf({ palette: ['red', 'beige'], colors: second })
        const beige = [...readPaint('beige')!, PAINTED.walls]
        for (let v = 0; v < 8; v++) expect(paints[v]).toEqual([0, 0, 0, PAINTED.nothing])
        for (let v = 8; v < 16; v++) expect(paints[v]).toEqual(beige)
        expect(paintsOf({ palette: ['red', 'two-tone'], colors: second }).flat().every((byte) => byte === 0)).toBe(true)
    })

    it('reach up the gables', () => {
        const first = Uint8Array.from(second, (_, v) => (v < 8 ? 1 : 0))
        const red = [...readPaint('red')!, PAINTED.walls]
        const added = Array.from({ length: 40 }, (_, x) => paintsOf({ palette: ['red'], colors: first }, x).slice(16)).flat()
        expect(added.length).toBeGreaterThan(5)
        for (const paint of added) expect(paint).toEqual(red)
    })

    it('cover the tops of buildings made of parts', () => {
        const paints = paintsOf({ buildingStarts: Uint32Array.of(0), palette: ['red', 'beige'], colors: second })
        expect(paints[15]).toEqual([...readPaint('beige')!, PAINTED.wallsAndRoof])
    })
})

describe('pitched roofs', () => {
    // The same small house in many places, some of which get tiles.
    const houses = Array.from({ length: 40 }, (_, x) => createFacades(chunk, { x, y: 7 }, 2000, 100))
    const isRidge = ({ looks }: (typeof houses)[number], vertex: number) => looks[vertex * 4 + 2] >= RIDGE

    it('are given to some houses, never to towers', () => {
        const pitched = houses.filter(({ vertices }) => vertices.length > chunk.vertices.length)
        expect(pitched.length).toBeGreaterThan(5)
        expect(pitched.length).toBeLessThan(40)
        for (const facades of houses) {
            const { indices, buildingStarts } = facades
            expect([...indices.slice(buildingStarts[1])]).toEqual([...chunk.indices.slice(36)])
            expect([...indices].every((v) => v < facades.vertices.length / 4)).toBe(true)
        }
    })

    it('cover the walls completely, a bit higher in the middle', () => {
        for (const facades of houses) {
            const { vertices, indices, buildingStarts, walls } = facades
            let area = 0
            for (let i = 0; i < buildingStarts[1]; i += 3) {
                const corners = [...indices.slice(i, i + 3)]
                if (corners.some((v) => v < 4)) continue // walls and floor
                const [a, b, c] = corners.map((v) => [vertices[v * 4], vertices[v * 4 + 2]])
                area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2
            }
            expect(area / (0.1 * INT16_MAX) ** 2).toBeCloseTo(1, 2)
            for (let v = 16; v < vertices.length / 4; v++) {
                expect(isRidge(facades, v)).toBe(true)
                const rise = (walls[v * 4 + 2] / INT16_MAX) * 100
                expect(rise).toBeGreaterThan(1)
                expect(rise).toBeLessThan(4.6)
            }
        }
    })
})

describe('warmthAt', () => {
    it('changes from one neighbourhood to another, but not from door to door or at the edge of a tile', () => {
        const values = Array.from({ length: 200 }, (_, i) => warmthAt(10230 + i * 0.37, 6100 + i * 0.21))
        expect(Math.min(...values)).toBeLessThan(0.15)
        expect(Math.max(...values)).toBeGreaterThan(0.85)
        expect(warmthAt(10230.9999, 6100.4)).toBeCloseTo(warmthAt(10231.0001, 6100.4), 2)
        expect(warmthAt(10230.5, 6100.4)).toBeCloseTo(warmthAt(10230.51, 6100.4), 1)
    })
})

describe('firstCornersLast', () => {
    it('turns triangles without flipping them', () => {
        expect([...firstCornersLast(Uint16Array.of(0, 1, 5, 0, 5, 4))]).toEqual([1, 5, 0, 5, 4, 0])
    })
})
