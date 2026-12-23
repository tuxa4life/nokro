import { describe, expect, it } from 'vitest'
import { formatView, lookedAt, parseView, viewOf } from './view.ts'

describe('shared links', () => {
    it('round-trip', () => {
        const view = { lat: 41.6938, lon: 44.8015, height: 350, heading: 45, pitch: -20 }
        expect(formatView(view)).toBe('#41.69380,44.80150,350m,45,-20')
        expect(parseView(formatView(view))).toEqual(view)
    })

    it('work with just a position, and south and west of zero', () => {
        expect(parseView('#-33.86,-151.2')).toMatchObject({ lat: -33.86, lon: -151.2, height: 500 })
    })

    it('are kept within the possible', () => {
        expect(parseView('#89,10,9999999m,-90,-300')).toMatchObject({ lat: 84, height: 40_000, heading: 270, pitch: -89 })
        expect(formatView({ lat: 0, lon: 0, height: 5, heading: 359.9, pitch: 0 })).toContain('5m,0,0')
    })

    it.each(['', '#', '#about', '#91,0', '#1,181', '#1,2,3', '#1;2'])('ignore %j', (hash) => {
        expect(parseView(hash)).toBeNull()
    })
})

describe('viewOf', () => {
    it('puts the place in the middle of the view', () => {
        const target = lookedAt(viewOf(41.6934, 44.8015))
        expect(target.lat).toBeCloseTo(41.6934, 5)
        expect(target.lon).toBeCloseTo(44.8015, 5)
    })
})
