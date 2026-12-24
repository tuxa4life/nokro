import { lonLatToWorld, type GeoBounds } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { areaBetween, fitShape } from './areaShapes.ts'

const from = { lat: 41.7, lng: 44.8 }
const sides = ({ south, west, north, east }: GeoBounds) => {
    const [left, top] = lonLatToWorld(west, north)
    const [right, bottom] = lonLatToWorld(east, south)
    return [right - left, bottom - top]
}

describe('areaBetween', () => {
    it('spans a rectangle between its corners, whichever way it is dragged', () => {
        const to = { lat: 41.69, lng: 44.85 }
        for (const area of [areaBetween('rectangle', from, to), areaBetween('rectangle', to, from)]) {
            expect(area.south).toBeCloseTo(41.69, 9)
            expect(area.north).toBeCloseTo(41.7, 9)
            expect(area.west).toBeCloseTo(44.8, 9)
            expect(area.east).toBeCloseTo(44.85, 9)
        }
    })

    it('grows a square from the first corner towards the pointer', () => {
        const area = areaBetween('square', from, { lat: 41.699, lng: 44.75 })
        const [width, height] = sides(area)
        expect(width / height).toBeCloseTo(1, 6)
        expect(area.east).toBeCloseTo(44.8, 9)
        expect(area.west).toBeCloseTo(44.75, 9)
        expect(area.north).toBeCloseTo(41.7, 9)
    })

    it('draws a circle around the first position, through the pointer', () => {
        const area = areaBetween('circle', from, { lat: 41.7, lng: 44.81 })
        expect(area.west).toBeCloseTo(44.79, 9)
        expect(area.east).toBeCloseTo(44.81, 9)
        const [width, height] = sides(area)
        expect(width / height).toBeCloseTo(1, 6)
    })

    it.each(['rectangle', 'square', 'circle'] as const)('encloses nothing without a drag (%s)', (shape) => {
        const { south, north } = areaBetween(shape, from, from)
        expect(north).toBe(south)
    })
})

describe('fitShape', () => {
    const area = areaBetween('rectangle', from, { lat: 41.69, lng: 44.85 })

    it('leaves a rectangle alone and makes the rest even-sided around the same middle', () => {
        expect(fitShape('rectangle', area)).toBe(area)
        const circle = fitShape('circle', area)
        const [width, height] = sides(circle)
        expect(width / height).toBeCloseTo(1, 6)
        expect(height / sides(area)[1]).toBeCloseTo(1, 6)
        expect((circle.west + circle.east) / 2).toBeCloseTo(44.825, 9)
    })
})
