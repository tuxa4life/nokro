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
