import { describe, expect, it } from 'vitest'
import { createWaves } from './water.ts'

describe('createWaves', () => {
    const size = 64
    const pixels = createWaves(size)
    const slope = (column: number, row: number) => pixels[((row % size) * size + (column % size)) * 4]

    it('is level on average', () => {
        for (const channel of [0, 1]) {
            const values = [...pixels].filter((_, i) => i % 4 === channel)
            expect(values.reduce((sum, value) => sum + value, 0) / values.length).toBeCloseTo(128, 0)
        }
        expect(Math.max(...pixels.filter((_, i) => i % 4 < 2))).toBeGreaterThan(220)
    })

    it('has no seam where copies meet', () => {
        const step = (column: number) =>
            Array.from({ length: size }, (_, row) => Math.abs(slope(column, row) - slope(column + 1, row))).reduce((a, b) => a + b) / size
        const steps = Array.from({ length: size }, (_, column) => step(column))
        expect(steps[size - 1]).toBeLessThanOrEqual(Math.max(...steps.slice(0, -1)) * 1.2)
    })
})
