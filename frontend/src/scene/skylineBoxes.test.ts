import { CORNER_STEPS, INT16_MAX, type MeshChunk, type SkylineBox } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { colorsAfar } from './buildingMaterial.ts'
import { createFacades, STYLE_NAMES } from './facades.ts'
import { arrangeBoxes, createBoxGeometry, paintBoxes } from './skylineBoxes.ts'

const [X, Y] = [2557, 1525]
/** A tower at a corner of the tile, in steps from its north-west. */
const tower = (cornerX: number, cornerY: number, changes: { block?: [number, number]; height?: number; color?: number; base?: number } = {}): SkylineBox => {
    const { block = [Math.floor(cornerX / 1024), Math.floor(cornerY / 1024)], height = 80, color = 0, base = 0 } = changes
    return [cornerX, cornerY, 20, -10, ...block, 400, base, height, height, 30, 20, 90, color]
}

describe('arrangeBoxes', () => {
    it('puts boxes where they belong', () => {
        const { places, sizes, highest } = arrangeBoxes({ palette: [], boxes: [tower(CORNER_STEPS - 20, 10)] }, X, Y, 16)
        // A quarter of the way from the west, in the very north. West is +x and north is +z.
        expect([...places.slice(0, 3)]).toEqual([0.5, 1, 400])
        expect(places[3]).toBeCloseTo(Math.PI / 2)
        expect([...sizes]).toEqual([30, 20, -25, 80])
        expect(highest).toBe(480)
    })

    it('collects the boxes of each block', () => {
        const boxes = [tower(2100, 50), tower(100, 5000), tower(2200, 80), tower(150, 5100)]
        const { groups } = arrangeBoxes({ palette: [], boxes }, X, Y, 16)
        expect(groups).toEqual([
            { blockX: X * 16 + 2, blockY: Y * 16, start: 0, end: 2 },
            { blockX: X * 16, blockY: Y * 16 + 4, start: 2, end: 4 },
        ])
    })
})

describe('paintBoxes', () => {
    it('uses real colours only when asked to', () => {
        const boxes = arrangeBoxes({ palette: ['red'], boxes: [tower(0, 0, { color: 1 }), tower(5000, 0)] }, X, Y, 16)
        const [real, imagined] = [true, false].map((on) => paintBoxes(boxes, 'colours', on).walls)
        expect(real[0]).toBeGreaterThan(real[1] * 1.5)
        expect(real.slice(0, 3)).not.toEqual(imagined.slice(0, 3))
        expect(real.slice(4)).toEqual(imagined.slice(4))
    })

    it('lights windows only where there are any', () => {
        const boxes = arrangeBoxes({ palette: [], boxes: [tower(0, 0)] }, X, Y, 16)
        const [plain, colours, windows] = (['plain', 'colours', 'windows'] as const).map((detail) => paintBoxes(boxes, detail, true).walls[3])
        expect([plain, colours]).toEqual([0, 0])
        expect(windows).toBeGreaterThan(0.01)
    })
})

describe('createBoxGeometry', () => {
    it('draws four walls and a roof', () => {
        const { geometry } = createBoxGeometry(arrangeBoxes({ palette: [], boxes: [tower(0, 0), tower(9, 9)] }, X, Y, 16))
        expect(geometry.index!.count).toBe(30)
        expect(geometry.instanceCount).toBe(2)
    })
})

describe('a tower', () => {
    it('looks the same as a box and as a real building', () => {
        for (let i = 0; i < 40; i++) {
            const [cornerX, cornerY, height] = [300 + i * 97, 700 + i * 61, 31 + i * 3]
            // As the backend builds it, in a block of 0.2 by 0.3 tiles and with 700 m as the largest height.
            const corner = [0.5 - cornerX / CORNER_STEPS, 0.5 - cornerY / CORNER_STEPS]
            const [center, halfSize] = [[corner[0] + 0.0713, corner[1] - 0.1131], [0.1, 0.15]]
            const ring = [[0, 0], [0.01, 0], [0.01, 0.01], [0, 0.01]].map(([dx, dz]) => [corner[0] + dx, corner[1] + dz])
            const vertices = [0, height / 700].flatMap((top) =>
                ring.flatMap(([x, z]) => [(x - center[0]) / halfSize[0], top, (z - center[1]) / halfSize[1], 0]),
            )
            const walls = [0, 1, 2, 3].flatMap((a) => [a, (a + 1) % 4, ((a + 1) % 4) + 4, a, ((a + 1) % 4) + 4, a + 4])
            const chunk = {
                vertices: Int16Array.from(vertices, (v) => Math.round(v * INT16_MAX)),
                indices: Uint16Array.from([...walls, 4, 5, 6, 0, 2, 1, 4, 6, 7, 0, 3, 2]),
                buildingStarts: Uint32Array.of(0),
                center,
                halfSize,
                palette: [],
                colors: Uint8Array.of(),
            } as unknown as MeshChunk
            const [wall, roof, style, tone] = createFacades(chunk, { x: X * 4, y: Y * 4 }, 1826, 700).looks
            const { look } = arrangeBoxes({ palette: [], boxes: [tower(cornerX, cornerY, { height })] }, X, Y, 16).looks[0]
            expect([look.wall, look.roof, STYLE_NAMES.indexOf(look.style), look.tone]).toEqual([wall, roof, style, tone])
            expect(colorsAfar(look, 'windows', null, false).walls.r).toBeGreaterThan(0.1)
        }
    })
})
