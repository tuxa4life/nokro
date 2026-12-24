import { BUILDING_ZOOM } from './model.ts'

// Far away, only tall and very large buildings can be made out. They are sent as
// plain boxes, in tiles that each cover several building tiles.

/** Raise when the boxes or the choice of buildings change, so that nothing is read from an older cache. */
export const SKYLINE_VERSION = 1
export const SKYLINE_ZOOM = 12
/** Building tiles along each side of a skyline tile. */
export const SKYLINE_SPAN = 2 ** (BUILDING_ZOOM - SKYLINE_ZOOM)

/** Vector tiles round the corners of buildings to this many steps along a building tile. */
export const CORNER_STEPS = 4096

/** Along each side of a building tile. The map shows and hides buildings block by block. */
export const BUILDING_BLOCKS = 4

/** All whole numbers. Positions are in corner steps, east and south, and sizes in metres. */
export type SkylineBox = [
    /** A corner of the building, from the tile's north-west corner. Its imagined look depends on it. */
    cornerX: number,
    cornerY: number,
    /** From there to the middle of the box. */
    offsetX: number,
    offsetY: number,
    /** Which block of buildings it belongs to: blocks from the west and north edge of the tile. */
    blockX: number,
    blockY: number,
    elevation: number,
    base: number,
    top: number,
    /** Of the whole building, of which this may be a part. */
    height: number,
    width: number,
    depth: number,
    /** Degrees from east towards south in which the width runs. */
    angle: number,
    /** 1 + the place of its colour in the palette, or 0 where unknown. */
    color: number,
]

export interface Skyline {
    /** Colours as written in OpenStreetMap. */
    palette: string[]
    boxes: SkylineBox[]
}
