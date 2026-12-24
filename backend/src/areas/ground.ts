import { boundsOfCircle, circleWithin, lonLatToWorld, type GeoBounds, type WorldCircle } from '@nokro/shared'
import { boundsOf } from '../geo/frame.ts'
import { pointInRing, type Point, type Ring } from '../geo/polygon.ts'
import type { Building } from '../osm/footprints.ts'

/** What somebody selected: a box, or the circle inside it. */
export interface Area {
    bounds: GeoBounds
    circle: boolean
}

/** Enough for a smooth edge, also when printed. */
const CIRCLE_SIDES = 180

const toWorld = (ring: Ring): Ring => ring.map((p) => lonLatToWorld(...p))

const distanceToSegment = ([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number => {
    const [dx, dy] = [bx - ax, by - ay]
    const along = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)
    const t = Math.min(1, Math.max(0, along))
    return Math.hypot(ax + t * dx - x, ay + t * dy - y)
}

/** Whether any of a [lon, lat] outline lies within the circle. */
export const touchesCircle = (outline: Ring, { wx, wy, radius }: WorldCircle): boolean => {
    const ring = toWorld(outline)
    const middle: Point = [wx, wy]
    return ring.some((p, i) => distanceToSegment(middle, p, ring[(i + 1) % ring.length]) <= radius) || pointInRing(middle, ring)
}

/**
 * The piece of ground for an area. Buildings that cross the edge are kept
 * whole, so it reaches out as far as it takes to hold them. The outline is
 * convex and in world coordinates.
 */
export const groundUnder = ({ bounds, circle }: Area, buildings: Building[]): { bounds: GeoBounds; outline: Ring } => {
    const outlines = buildings.map((b) => b.outline.outer)
    if (!circle) {
        const corners: Ring = [[bounds.west, bounds.south], [bounds.east, bounds.north]]
        const all = boundsOf([corners, ...outlines])
        const { south, west, north, east } = all
        return { bounds: all, outline: toWorld([[west, south], [east, south], [east, north], [west, north]]) }
    }

    const { wx, wy, radius } = circleWithin(bounds)
    let reach = radius
    for (const outline of outlines) {
        for (const [x, y] of toWorld(outline)) reach = Math.max(reach, Math.hypot(x - wx, y - wy))
    }
    reach /= Math.cos(Math.PI / CIRCLE_SIDES) // the sides, not just the corners, stay outside the circle
    const outline = Array.from({ length: CIRCLE_SIDES }, (_, i): Point => {
        const angle = (i / CIRCLE_SIDES) * 2 * Math.PI
        return [wx + reach * Math.cos(angle), wy + reach * Math.sin(angle)]
    })
    return { bounds: boundsOfCircle({ wx, wy, radius: reach }), outline }
}
