/** Where the visitor is and what they look at. */
export interface View {
    lat: number
    lon: number
    /** Metres above the ground. */
    height: number
    /** Degrees clockwise from north. */
    heading: number
    /** Degrees above the horizon; negative looks down. */
    pitch: number
}

export const MIN_PITCH = -89
export const MAX_PITCH = 60
export const MIN_HEIGHT = 2
export const MAX_HEIGHT = 40_000
/** Web maps end shortly before the poles. */
export const MAX_LATITUDE = 84

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** As it appears in the address bar: `#41.69380,44.80150,350m,45,-20`. */
export const formatView = ({ lat, lon, height, heading, pitch }: View): string =>
    `#${lat.toFixed(5)},${lon.toFixed(5)},${Math.round(height)}m,${Math.round(heading) % 360},${Math.round(pitch)}`

export const parseView = (hash: string): View | null => {
    const match = decodeURIComponent(hash).match(
        /^#(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)m,(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?))?$/,
    )
    if (!match) return null
    const [lat, lon, height = 500, heading = 0, pitch = -30] = match
        .slice(1)
        .map((part: string | undefined) => (part === undefined ? undefined : Number(part)))
    if (lat === undefined || lon === undefined || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
    return {
        lat: clamp(lat, -MAX_LATITUDE, MAX_LATITUDE),
        lon,
        height: clamp(height, MIN_HEIGHT, MAX_HEIGHT),
        heading: ((heading % 360) + 360) % 360,
        pitch: clamp(pitch, MIN_PITCH, MAX_PITCH),
    }
}

/** The spot on the ground in the middle of the view, but not too far away. */
export const lookedAt = ({ lat, lon, height, heading, pitch }: View): { lat: number; lon: number } => {
    const away = pitch < 0 ? Math.min(1500, height / Math.tan((-pitch * Math.PI) / 180)) : 0
    const direction = (heading * Math.PI) / 180
    const north = (away * Math.cos(direction)) / 111_320
    const east = (away * Math.sin(direction)) / (111_320 * Math.cos((lat * Math.PI) / 180))
    return { lat: lat + north, lon: lon + east }
}

/** A view of a place from the south, high enough to take in its surroundings. */
export const viewOf = (lat: number, lon: number, height = 450, pitch = -32): View => {
    const away = height / Math.tan((-pitch * Math.PI) / 180)
    return { lat: clamp(lat - away / 111_320, -MAX_LATITUDE, MAX_LATITUDE), lon, height, heading: 0, pitch }
}
