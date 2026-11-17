import type { TilePlan } from '@atlas/shared'
import type { LonLatBounds } from './frame.ts'
import { lonLatToWorld } from './mercator.ts'

export const TILE_SIZE = 256
const MIN_ZOOM = 3
const MAX_ZOOM = 17
// 64 tiles keep the stitched texture at 16 MB of pixels and are polite to OSM's
// tile servers. The side limit matters for long, thin areas: 64 x 1 tiles would
// be 16384 px wide, more than many GPUs accept.
const MAX_TILES = 64
const MAX_TILES_PER_SIDE = 16

const planAt = (bounds: LonLatBounds, zoom: number): TilePlan => {
    const count = 2 ** zoom
    const tile = (world: number) => Math.min(count - 1, Math.max(0, Math.floor(world * count)))
    const [west, north] = lonLatToWorld(bounds.minLon, bounds.maxLat)
    const [east, south] = lonLatToWorld(bounds.maxLon, bounds.minLat)
    const xMin = tile(west)
    const yMin = tile(north)
    return { zoom, xMin, yMin, columns: tile(east) - xMin + 1, rows: tile(south) - yMin + 1 }
}

/** The most detailed tile grid over the bounds that stays within budget. */
export const planTiles = (bounds: LonLatBounds): TilePlan => {
    for (let zoom = MAX_ZOOM; zoom > MIN_ZOOM; zoom--) {
        const plan = planAt(bounds, zoom)
        const fits = plan.columns * plan.rows <= MAX_TILES && Math.max(plan.columns, plan.rows) <= MAX_TILES_PER_SIDE
        if (fits) return plan
    }
    return planAt(bounds, MIN_ZOOM)
}

export interface WorldRect {
    west: number
    north: number
    east: number
    south: number
}

/** World-space edges of a tile grid. */
export const tilePlanRect = ({ zoom, xMin, yMin, columns, rows }: TilePlan): WorldRect => {
    const count = 2 ** zoom
    return {
        west: xMin / count,
        north: yMin / count,
        east: (xMin + columns) / count,
        south: (yMin + rows) / count,
    }
}
