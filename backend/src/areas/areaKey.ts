import { areaKey, metresPerWorldUnit, type GeoBounds } from '@nokro/shared'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import type { Area } from './ground.ts'

const MAX_MERCATOR_LATITUDE = 85

const areaKm2 = ({ south, west, north, east }: GeoBounds): number => {
    const metresPerDegree = metresPerWorldUnit(0) / 360
    const width = (east - west) * metresPerDegree * Math.cos((((south + north) / 2) * Math.PI) / 180)
    return (width * (north - south) * metresPerDegree) / 1e6
}

/** Reads a key made by `areaKey`. The key it returns is safe to use as a file name. */
export const parseAreaKey = (text: string): Area & { key: string } => {
    const match = text.match(/^(area|circle)-(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)$/)
    if (!match) throw new PublicError(404, 'Unknown model.')

    const circle = match[1] === 'circle'
    const [south, west, north, east] = match.slice(2).map(Number)
    const bounds = { south, west, north, east }
    const onMap = south >= -MAX_MERCATOR_LATITUDE && north <= MAX_MERCATOR_LATITUDE && west >= -180 && east <= 180
    if (!onMap || south >= north || west >= east) throw new PublicError(400, 'That is not a valid area.')
    if (areaKm2(bounds) * (circle ? Math.PI / 4 : 1) > config.maxAreaKm2) {
        throw new PublicError(400, `That area is too large. Please select less than ${config.maxAreaKm2} km².`)
    }
    return { key: areaKey(bounds, circle), bounds, circle }
}
