import { describe, expect, it } from 'vitest'
import { coarser, pixelsPerWorld, pointAt, tileRange, tilesIn, zoomAround, type WorldPoint } from './mapView.ts'

const center: WorldPoint = [0.6245, 0.3724]

describe('tileRange', () => {
    it('covers the whole map, whatever its size', () => {
        for (const [width, height] of [[180, 180], [1000, 690]]) {
            const { left, top, right, bottom } = tileRange(center, 11, width, height)
            const [x, y] = center.map((w) => w * pixelsPerWorld(11))
            expect(left * 256).toBeLessThanOrEqual(x - width / 2)
            expect((right + 1) * 256).toBeGreaterThanOrEqual(x + width / 2)
            expect(top * 256).toBeLessThanOrEqual(y - height / 2)
            expect((bottom + 1) * 256).toBeGreaterThanOrEqual(y + height / 2)
        }
    })

    it('ends at the poles but goes on around the globe', () => {
        const { left, top, right, bottom } = tileRange([0.01, 0.02], 3, 1000, 5000)
        expect([top, bottom]).toEqual([0, 7])
        expect(left).toBeLessThan(0)
        expect(right).toBeGreaterThan(0)
    })
})

describe('coarser', () => {
    it('covers the same ground with fewer images', () => {
        const range = tileRange(center, 11, 1000, 690)
        const rough = coarser(range, 2)!
        expect(rough.zoom).toBe(9)
        expect(rough.left * 4).toBeLessThanOrEqual(range.left)
        expect(rough.right * 4 + 3).toBeGreaterThanOrEqual(range.right)
        expect(tilesIn(rough).length).toBeLessThan(tilesIn(range).length / 4)
        expect(coarser({ ...range, zoom: 1 }, 2)).toBeNull()
    })
})

describe('zoomAround', () => {
    it('keeps what is under the pointer where it is', () => {
        const under = pointAt(center, 11, 200, -120)
        const after = pointAt(zoomAround(center, 11, 13, 200, -120), 13, 200, -120)
        expect(after[0]).toBeCloseTo(under[0], 12)
        expect(after[1]).toBeCloseTo(under[1], 12)
    })
})
