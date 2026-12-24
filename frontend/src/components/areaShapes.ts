import { boundsOfCircle, circleWithin, lonLatToWorld, worldToLonLat, type GeoBounds } from '@nokro/shared'

export const AREA_SHAPES = ['rectangle', 'square', 'circle'] as const
export type AreaShape = (typeof AREA_SHAPES)[number]

interface Position {
    lat: number
    lng: number
}

/** The area dragged from one position to another: from corner to corner, or from the middle of a circle outwards. */
export const areaBetween = (shape: AreaShape, from: Position, to: Position): GeoBounds => {
    const [startX, startY] = lonLatToWorld(from.lng, from.lat)
    const [endX, endY] = lonLatToWorld(to.lng, to.lat)
    let [dx, dy] = [endX - startX, endY - startY]
    if (shape === 'circle') return boundsOfCircle({ wx: startX, wy: startY, radius: Math.hypot(dx, dy) })
    if (shape === 'square') {
        const side = Math.max(Math.abs(dx), Math.abs(dy))
        dx = dx < 0 ? -side : side
        dy = dy < 0 ? -side : side
    }
    const [west, north] = worldToLonLat(startX + Math.min(0, dx), startY + Math.min(0, dy))
    const [east, south] = worldToLonLat(startX + Math.max(0, dx), startY + Math.max(0, dy))
    return { south, west, north, east }
}

/** An area as it is after choosing another shape. Squares and circles need equal sides. */
export const fitShape = (shape: AreaShape, area: GeoBounds): GeoBounds =>
    shape === 'rectangle' ? area : boundsOfCircle(circleWithin(area))
