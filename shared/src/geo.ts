import type { GeoBounds } from './api.ts'

// Web-Mercator (EPSG:3857) helpers in normalised "world" coordinates:
// (wx, wy) in [0, 1] spans the whole globe and is exactly slippy-tile space,
// so tile alignment is true by construction. wx grows east, wy grows SOUTH.

/** Equatorial circumference in metres. */
export const EARTH_CIRCUMFERENCE = 40075016.686

const toRadians = (degrees: number) => (degrees * Math.PI) / 180

export const lonLatToWorld = (lon: number, lat: number): [wx: number, wy: number] => [
    (lon + 180) / 360,
    (1 - Math.asinh(Math.tan(toRadians(lat))) / Math.PI) / 2,
]

export const worldToLonLat = (wx: number, wy: number): [lon: number, lat: number] => [
    wx * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * (1 - 2 * wy))) * 180) / Math.PI,
]

/**
 * Ground metres covered by one world unit. Mercator stretches with latitude,
 * so the same world distance is fewer real metres further from the equator.
 */
export const metresPerWorldUnit = (lat: number): number => EARTH_CIRCUMFERENCE * Math.cos(toRadians(lat))

/** In world coordinates. Mercator keeps shapes, so this is a circle on the ground as well. */
export interface WorldCircle {
    wx: number
    wy: number
    radius: number
}

/** The largest circle in the middle of the bounds. */
export const circleWithin = ({ south, west, north, east }: GeoBounds): WorldCircle => {
    const [left, top] = lonLatToWorld(west, north)
    const [right, bottom] = lonLatToWorld(east, south)
    return { wx: (left + right) / 2, wy: (top + bottom) / 2, radius: Math.min(right - left, bottom - top) / 2 }
}

export const boundsOfCircle = ({ wx, wy, radius }: WorldCircle): GeoBounds => {
    const [west, north] = worldToLonLat(wx - radius, wy - radius)
    const [east, south] = worldToLonLat(wx + radius, wy + radius)
    return { south, west, north, east }
}
