import { INT16_MAX, terrainTileArea, TREE, TREE_CELLS, treeSpot } from '@nokro/shared'
import { describe, expect, it } from 'vitest'
import { coniferShare, countAt, createForest, PLACE_METRES, shareAloft, shareAt, SPECIES, TINTS } from './forest.ts'

const [X, Y] = [10230, 6100]

/** Rises from 400 m in the west to 500 m in the east. */
const area = terrainTileArea(14, X, Y)
const slope = { ...area, metres: Float32Array.from({ length: area.columns * area.rows }, (_, i) => 400 + (((i % area.columns) - 1) / 64) * 100) }

const gridWith = (kind: number, isPlanted: (column: number, row: number) => boolean) =>
    Uint8Array.from({ length: TREE_CELLS ** 2 }, (_, cell) => (isPlanted(cell % TREE_CELLS, Math.floor(cell / TREE_CELLS)) ? kind : TREE.none))

describe('createForest', () => {
    it('stands each tree where its cell says, on the ground', () => {
        const cell = 100 * TREE_CELLS + 200
        const [block, ...others] = createForest(gridWith(TREE.park, (c, r) => c === 200 && r === 100), slope, X, Y)
        expect(others).toEqual([])
        expect(block).toMatchObject({ column: 3, row: 1 })
        const [x, height, z] = [...block.places].map((value) => value / INT16_MAX)
        const [u, v] = treeSpot(X, Y, cell)
        // East is -x and south is -z, from the middle of the tile.
        expect(x).toBeCloseTo(1 - 2 * u, 3)
        expect(z).toBeCloseTo(1 - 2 * v, 3)
        expect(Math.abs(height * PLACE_METRES - (400 + u * 100))).toBeLessThan(0.3)
        expect(block.places).toHaveLength(4)
        expect(block.lowest).toBeCloseTo(400 + u * 100, 1)
    })

    it('spreads the first few trees of a block as evenly as all of them', () => {
        const blocks = createForest(gridWith(TREE.wood, () => true), slope, X, Y)
        expect(blocks).toHaveLength(16)
        const { places } = blocks[5]
        expect(places).toHaveLength(64 * 64 * 4)
        const quarters = [0, 0, 0, 0]
        for (let i = 0; i < 400; i++) quarters[Number(places[i * 4] > INT16_MAX / 4) + 2 * Number(places[i * 4 + 2] > INT16_MAX / 4)]++
        for (const quarter of quarters) expect(quarter).toBeGreaterThan(70)
    })

    it('makes bushes low and woods high', () => {
        const heights = (kind: number) => {
            const blocks = createForest(gridWith(kind, () => true), slope, X, Y)
            return blocks.flatMap(({ looks }) => [...looks].filter((_, i) => i % 4 === 1).map((h) => h / 10))
        }
        expect(Math.max(...heights(TREE.bush))).toBeLessThan(3.5)
        expect(Math.min(...heights(TREE.wood))).toBeGreaterThan(8)
        const [bushes] = createForest(gridWith(TREE.bush, () => true), slope, X, Y)
        expect(Math.floor(bushes.looks[0] / TINTS)).toBe(SPECIES.bush)
    })
})

describe('coniferShare', () => {
    it('grows towards the poles and up the mountains', () => {
        expect(coniferShare(41, 450)).toBeLessThan(0.3)
        expect(coniferShare(41, 1900)).toBeGreaterThan(0.7)
        expect(coniferShare(-64, 0)).toBeGreaterThan(0.85)
        expect(coniferShare(1, 0)).toBeLessThan(0.1)
    })
})

describe('shareAt', () => {
    const range = { full: 350, end: 2500, aloft: 1 }

    it('thins out woods from all to none', () => {
        const shares = [0, 350, 700, 1500, 2300, 2500, 9000].map((metres) => shareAt(metres, range))
        expect(shares.slice(0, 2)).toEqual([1, 1])
        expect(shares.slice(-2)).toEqual([0, 0])
        for (let i = 2; i < 6; i++) expect(shares[i]).toBeLessThan(shares[i - 1])
    })

    it('keeps the few trees of a park until the end of the range, even beside a wood', () => {
        // The west of the block is a park with 256 trees, the rest a wood with 2048.
        const grid = gridWith(TREE.wood, (c, r) => c >= 32 && c < 64 && r < 64)
        for (let r = 0; r < 64; r++) for (let c = 0; c < 32; c += 8) grid[r * TREE_CELLS + c] = TREE.park
        const [{ before, looks }] = createForest(grid, slope, X, Y)
        const drawn = (metres: number) => {
            const colors = Array.from({ length: countAt(before, shareAt(metres, range)) }, (_, i) => looks[i * 4])
            return { park: colors.filter((color) => color < 16).length, wood: colors.filter((color) => color >= 16).length }
        }
        expect(drawn(100)).toEqual({ park: 256, wood: 2048 })
        expect(drawn(1800).park).toBe(256)
        expect(drawn(1800).wood).toBeGreaterThan(300)
        expect(drawn(1800).wood).toBeLessThan(600)
        expect(drawn(2500)).toEqual({ park: 0, wood: 0 })
    })

    it('sorts trees by rank', () => {
        const [{ before, looks }] = createForest(gridWith(TREE.wood, () => true), slope, X, Y)
        const ranks = [...looks].filter((_, i) => i % 4 === 3)
        expect(ranks).toEqual(ranks.toSorted((a, b) => a - b))
        for (const rank of [0, 1, 100, 256]) expect(before[rank]).toBe(ranks.filter((r) => r < rank).length)
    })

    it('leaves none to be seen from high above', () => {
        expect(shareAloft(450)).toBe(1)
        expect(shareAloft(1200)).toBe(0)
        expect(shareAt(1300, { ...range, aloft: shareAloft(1200) })).toBe(0)
    })
})
