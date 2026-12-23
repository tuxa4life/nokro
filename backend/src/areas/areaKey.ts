import { areaKey, metresPerWorldUnit, type GeoBounds } from '@atlas/shared'
import { PublicError } from '../errors.ts'

const MAX_AREA_KM2 = 1500
const MAX_MERCATOR_LATITUDE = 85

const areaKm2 = ({ south, west, north, east }: GeoBounds): number => {
    const metresPerDegree = metresPerWorldUnit(0) / 360
    const width = (east - west) * metresPerDegree * Math.cos((((south + north) / 2) * Math.PI) / 180)
    return (width * (north - south) * metresPerDegree) / 1e6
}

/** Reads a key made by `areaKey`. The key it returns is safe to use as a file name. */
export const parseAreaKey = (text: string): { key: string; bounds: GeoBounds } => {
    const match = text.match(/^area-(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)$/)
    if (!match) throw new PublicError(404, 'Unknown model.')

    const [south, west, north, east] = match.slice(1).map(Number)
    const bounds = { south, west, north, east }
    const onMap = south >= -MAX_MERCATOR_LATITUDE && north <= MAX_MERCATOR_LATITUDE && west >= -180 && east <= 180
    if (!onMap || south >= north || west >= east) throw new PublicError(400, 'That is not a valid area.')
    if (areaKm2(bounds) > MAX_AREA_KM2) {
        throw new PublicError(400, `That area is too large. Please select less than ${MAX_AREA_KM2} km².`)
    }
    return { key: areaKey(bounds), bounds }
}
