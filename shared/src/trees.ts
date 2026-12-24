// Trees are planted on a grid over each building tile, at most one per cell. The
// server decides which cells have one, and sends a byte for each. Where exactly
// it stands follows from the cell, so both sides agree without sending it.

/** Raise when the grid or the places change, so that nothing is read from an older cache. */
export const TREES_VERSION = 1
/** Cells along each side of a tile, 5 to 10 m wide. */
export const TREE_CELLS = 256

/** What a cell of the grid holds. */
export const TREE = { none: 0, wood: 1, park: 2, bush: 3 } as const

/** Keeps neighbours from standing right on top of each other. */
const MARGIN = 0.1

/** 32 random bits, always the same for a cell. `salt` gives further, unrelated ones. */
export const treeBits = (x: number, y: number, cell: number, salt = 0): number => {
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(cell + 1, 0xc2b2ae3d) ^ Math.imul(salt, 0x27d4eb2f)
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
    return (h ^ (h >>> 15)) >>> 0
}

/** Where the tree of a cell stands, as fractions of the tile from its north-west corner. */
export const treeSpot = (x: number, y: number, cell: number): [u: number, v: number] => {
    const bits = treeBits(x, y, cell)
    const within = (part: number) => MARGIN + (1 - 2 * MARGIN) * (part / 0xffff)
    const column = cell % TREE_CELLS
    const row = (cell - column) / TREE_CELLS
    return [(column + within(bits & 0xffff)) / TREE_CELLS, (row + within(bits >>> 16)) / TREE_CELLS]
}
