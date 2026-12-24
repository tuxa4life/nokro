import { describe, expect, it } from 'vitest'
import { TREE_CELLS, treeBits, treeSpot } from './index.ts'

describe('treeSpot', () => {
    it('stays within its cell, and is the same every time', () => {
        for (const cell of [0, 255, 256, 40_000, TREE_CELLS ** 2 - 1]) {
            const [u, v] = treeSpot(10230, 6100, cell)
            expect(Math.floor(u * TREE_CELLS)).toBe(cell % TREE_CELLS)
            expect(Math.floor(v * TREE_CELLS)).toBe(Math.floor(cell / TREE_CELLS))
            expect(treeSpot(10230, 6100, cell)).toEqual([u, v])
        }
    })

    it('spreads trees evenly, without a pattern from cell to cell or tile to tile', () => {
        const offsets = Array.from({ length: 5000 }, (_, cell) => (treeSpot(10230, 6100, cell)[0] * TREE_CELLS) % 1)
        const mean = offsets.reduce((a, b) => a + b) / offsets.length
        expect(mean).toBeCloseTo(0.5, 1)
        const together = offsets.slice(1).reduce((sum, offset, i) => sum + (offset - mean) * (offsets[i] - mean), 0) / offsets.length
        expect(Math.abs(together)).toBeLessThan(0.005)
        expect(treeBits(10230, 6100, 7)).not.toBe(treeBits(10231, 6100, 7))
        expect(treeBits(10230, 6100, 7)).not.toBe(treeBits(10230, 6100, 7, 1))
    })
})
