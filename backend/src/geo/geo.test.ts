import { lonLatToWorld, metresPerWorldUnit } from '@atlas/shared'
import { describe, expect, it } from 'vitest'
import { boundsAround, createFrame, tileFrame, worldToScene } from './frame.ts'
import { assembleRings, cleanRing, signedArea, type Point } from './polygon.ts'

describe('scene frame', () => {
    const bounds = { west: 44.79, south: 41.68, east: 44.82, north: 41.7 }
    const frame = createFrame(bounds, 3000)
    const place = (lon: number, lat: number) => worldToScene(frame, ...lonLatToWorld(lon, lat))

    it('puts east at -X and north at +Z', () => {
        const [x0, z0] = place(44.8, 41.69)
        expect(place(44.81, 41.69)[0]).toBeLessThan(x0)
        expect(place(44.8, 41.695)[1]).toBeGreaterThan(z0)
    })

    it('fits the longer side to the target size, centred', () => {
        const [x1, z1] = place(bounds.west, bounds.south)
        const [x2, z2] = place(bounds.east, bounds.north)
        expect(Math.max(Math.abs(x1 - x2), Math.abs(z1 - z2))).toBeCloseTo(3000, 6)
        expect(x1 + x2).toBeCloseTo(0, 6)
        expect(z1 + z2).toBeCloseTo(0, 6)
    })

    it('uses the same scale for heights as for distances on the ground', () => {
        // One degree of latitude is 111.32 km on the sphere mercator assumes.
        const metres = 0.01 * (metresPerWorldUnit(0) / 360)
        const units = place(44.8, 41.695)[1] - place(44.8, 41.685)[1]
        expect(units / metres / frame.unitsPerMetre).toBeCloseTo(1, 3)
    })
})

describe('building tiles', () => {
    it('span one unit around the middle of the tile', () => {
        const frame = tileFrame(10230, 6100)
        expect(worldToScene(frame, 10230 / 2 ** 14, 6100 / 2 ** 14)).toEqual([0.5, 0.5])
        expect(worldToScene(frame, 10231 / 2 ** 14, 6101 / 2 ** 14)).toEqual([-0.5, -0.5])
    })
})

describe('boundsAround', () => {
    it('reaches equally far in every direction', () => {
        const { south, west, north, east } = boundsAround(60, 25, 500)
        expect((north - south) * 111_320).toBeCloseTo(1000, 0)
        expect((east - west) * 111_320 * Math.cos((60 * Math.PI) / 180)).toBeCloseTo(1000, 0)
        expect((south + north) / 2).toBeCloseTo(60, 9)
    })
})

describe('rings', () => {
    const square: Point[] = [[0, 0], [4, 0], [4, 4], [0, 4]]

    it('measures signed area precisely at real-world coordinates', () => {
        expect(signedArea(square)).toBe(16)
        expect(signedArea(square.toReversed())).toBe(-16)
        const building = square.map(([x, y]): Point => [44.8 + x * 1e-5, 41.7 + y * 1e-5])
        expect(signedArea(building) / 16e-10).toBeCloseTo(1, 6)
    })

    it('drops repeated points and rejects outlines without area', () => {
        expect(cleanRing([[0, 0], [0, 0], [4, 0], [4, 4], [0, 0]])).toEqual([[0, 0], [4, 0], [4, 4]])
        expect(cleanRing([[0, 0], [1, 1]])).toBeNull()
        expect(cleanRing([[0, 0], [1, 1], [2, 2]])).toBeNull()
    })

    it('joins an outline split into segments of any order and direction', () => {
        const rings = assembleRings([
            [[0, 0], [4, 0]],
            [[0, 4], [4, 4]],
            [[4, 0], [4, 4]],
            [[0, 4], [0, 0]],
        ])
        expect(rings).toHaveLength(1)
        expect(rings[0]).toHaveLength(4)
        expect(Math.abs(signedArea(rings[0]))).toBe(16)
    })

    it('keeps closed rings apart and drops segments that never close', () => {
        const closed = [...square, square[0]]
        expect(assembleRings([closed, [[9, 9], [10, 9]]])).toEqual([square])
    })
})
