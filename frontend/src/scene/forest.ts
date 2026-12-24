import {
    elevationAt,
    INT16_MAX,
    metresPerWorldUnit,
    TERRAIN_SEGMENTS,
    TREE,
    TREE_CELLS,
    treeBits,
    treeSpot,
    worldToLonLat,
    type TerrainGrid,
} from '@nokro/shared'

/** Blocks along each side of a tile, shown and thinned out one by one. */
export const TREE_BLOCKS = 4
const BLOCK_CELLS = TREE_CELLS / TREE_BLOCKS
/** What a height of 1 stands for in a block's places. Everest fits. */
export const PLACE_METRES = 9000

export const SPECIES = { broadleaf: 0, conifer: 1, bush: 2 } as const

/** Shades of green per species. */
export const TINTS = 4
/** Marks a colour as that of a tree in a wood. */
export const IN_WOOD = 16
const lookOf = (species: number, tint: number, inWood: boolean) => species * TINTS + tint + (inWood ? IN_WOOD : 0)

const RANKS = 256
/** So many trees of a block are never thinned out. City parks would look bare, but a wood has plenty. */
const KEPT = { wood: 150, others: 400 }

export interface TreeBlock {
    column: number
    row: number
    /**
     * Four normalised values per tree: x and z from the middle of the tile to its
     * edge (north and west are positive), the ground's height, and a random number.
     */
    places: Int16Array
    /** Four bytes per tree: colour (see `lookOf`), height in 0.1 m, how wide it is, and rank. */
    looks: Uint8Array
    /**
     * Trees are sorted by rank, 0 to 255: the lowest stay when they are thinned out
     * with distance. For each rank, how many come before it, and at last all.
     */
    before: Uint16Array
    /** Lowest and highest ground, in metres. */
    lowest: number
    highest: number
}

/** The cells of a block in random order, the same for every block. */
const shuffled = (() => {
    const order = Uint16Array.from({ length: BLOCK_CELLS ** 2 }, (_, i) => i)
    for (let i = order.length - 1; i > 0; i--) {
        const j = treeBits(1, 2, i, 3) % (i + 1)
        ;[order[i], order[j]] = [order[j], order[i]]
    }
    return order
})()

/** How many of the trees in a wood are conifers: more towards the poles and up the mountains. */
export const coniferShare = (lat: number, metres: number): number => {
    // Every 100 m up is like going a degree away from the equator.
    const cold = Math.abs(lat) + Math.max(0, metres) / 100
    return Math.min(0.95, Math.max(0.05, (cold - 42) / 24))
}

/** Turns the grid of a tile (see shared/trees.ts) into trees. Blocks without any are left out. */
export const createForest = (grid: Uint8Array, terrain: TerrainGrid, x: number, y: number): TreeBlock[] => {
    const scale = 2 ** (terrain.level - Math.log2(TERRAIN_SEGMENTS))
    const lat = worldToLonLat(0.5, (y + 0.5) / scale)[1]
    // Where cells are large, wider trees keep a wood closed.
    const cellMetres = metresPerWorldUnit(lat) / scale / TREE_CELLS
    const woodWidth = Math.min(1.35, Math.max(0.9, cellMetres / 7))

    const blocks: TreeBlock[] = []
    for (let block = 0; block < TREE_BLOCKS ** 2; block++) {
        const [column, row] = [block % TREE_BLOCKS, Math.floor(block / TREE_BLOCKS)]
        const [woods, others]: [number[], number[]] = [[], []]
        for (const within of shuffled) {
            const cell = (row * BLOCK_CELLS + Math.floor(within / BLOCK_CELLS)) * TREE_CELLS + column * BLOCK_CELLS + (within % BLOCK_CELLS)
            if (grid[cell] === TREE.wood) woods.push(cell)
            else if (grid[cell] !== TREE.none) others.push(cell)
        }
        const count = woods.length + others.length
        if (count === 0) continue

        // The shuffled order makes those of any rank spread evenly over the block.
        const rankOf = (i: number, total: number, kept: number) => (i < kept ? 0 : Math.floor(((i - kept) / (total - kept)) * RANKS))
        const ranked = [
            ...woods.map((cell, i) => ({ cell, rank: rankOf(i, woods.length, KEPT.wood) })),
            ...others.map((cell, i) => ({ cell, rank: rankOf(i, others.length, KEPT.others) })),
        ]
        const before = new Uint16Array(RANKS + 1)
        for (const { rank } of ranked) before[rank + 1]++
        for (let rank = 1; rank <= RANKS; rank++) before[rank] += before[rank - 1]
        const next = before.slice()

        const places = new Int16Array(count * 4)
        const looks = new Uint8Array(count * 4)
        let [lowest, highest] = [Infinity, -Infinity]
        for (const { cell, rank } of ranked) {
            const [c, r] = [cell % TREE_CELLS, Math.floor(cell / TREE_CELLS)]
            const kind = grid[cell]
            const [u, v] = treeSpot(x, y, cell)
            const ground = elevationAt(terrain, (x + u) / scale, (y + v) / scale)
            lowest = Math.min(lowest, ground)
            highest = Math.max(highest, ground)

            const bits = treeBits(x, y, cell, 2)
            const [a, b, d] = [(bits & 0xff) / 255, ((bits >>> 8) & 0xff) / 255, ((bits >>> 16) & 0xff) / 255]
            // Conifers stand in groups of about 60 m, with a few strays.
            const group = treeBits(x, y, (r >> 3) * TREE_CELLS + (c >> 3), 4) / 2 ** 32
            const share = coniferShare(lat, ground) * (kind === TREE.wood ? 1 : 0.4)
            const isConifer = group * 0.8 + d * 0.2 < share
            const species = kind === TREE.bush ? SPECIES.bush : isConifer ? SPECIES.conifer : SPECIES.broadleaf
            const metres = kind === TREE.bush ? 1.4 + 1.8 * a : isConifer ? 9 + 10 * a : (kind === TREE.wood ? 9 : 6.5) + 6.5 * a
            const width = (0.85 + 0.3 * b) * (kind === TREE.wood ? woodWidth : 1.1)

            const at = next[rank]++ * 4
            places[at] = Math.round((1 - 2 * u) * INT16_MAX)
            places[at + 1] = Math.round((ground / PLACE_METRES) * INT16_MAX)
            places[at + 2] = Math.round((1 - 2 * v) * INT16_MAX)
            places[at + 3] = (bits >>> 17) & INT16_MAX
            looks[at] = lookOf(species, bits >>> 30, kind === TREE.wood)
            looks[at + 1] = Math.round(metres * 10)
            looks[at + 2] = Math.round(width * 100)
            looks[at + 3] = rank
        }
        blocks.push({ column, row, places, looks, before, lowest, highest })
    }
    return blocks
}

/** Distances in metres: every tree is drawn up to one, and none beyond the other. */
export interface TreeRange {
    full: number
    end: number
    /** Share of the trees that is left at the visitor's height above the ground. */
    aloft: number
}
export const THINNING = 1.2
/** Trees shrink away over the last quarter of the range. */
export const FADE_FROM = 0.75
/** Trees start to grow this much before their turn, or the last ones would never be full-grown. */
export const HEADROOM = 1.15
/** From high above, trees are but dots, so they go between these heights. */
const ALOFT_METRES = [550, 1000]

const smoothstep = (from: number, to: number, value: number) => {
    const t = Math.min(1, Math.max(0, (value - from) / (to - from)))
    return t * t * (3 - 2 * t)
}

export const shareAloft = (height: number): number => 1 - smoothstep(ALOFT_METRES[0], ALOFT_METRES[1], height)

/** Up to which rank, as a share, trees are drawn at a distance. The shader calculates the same for each tree. */
export const shareAt = (metres: number, { full, end, aloft }: TreeRange): number =>
    Math.min(1, (full / Math.max(1, metres)) ** THINNING) * (1 - smoothstep(FADE_FROM, 1, metres / end)) * aloft

/** How many of a block's trees, which are sorted, that makes. */
export const countAt = (before: Uint16Array, share: number): number =>
    share > 0 ? before[Math.min(RANKS, Math.ceil(share * HEADROOM * RANKS))] : 0
