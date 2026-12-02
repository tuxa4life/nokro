import { areaKey, SAMPLE_KEY, type GeoBounds } from '@atlas/shared'
import { PublicError } from '../errors.ts'
import { metresPerWorldUnit } from '../geo/mercator.ts'

/** What to build a model of. Its key fully describes it, so any server can (re)build it. */
export type Target =
    | { type: 'sample' }
    | { type: 'relation' | 'way'; id: number }
    | { type: 'node'; id: number; radius: number }
    | { type: 'area'; bounds: GeoBounds }

const MAX_RADIUS_METRES = 15_000
const MAX_AREA_KM2 = 1500
const MAX_MERCATOR_LATITUDE = 85

export const formatTarget = (target: Target): string => {
    switch (target.type) {
        case 'sample':
            return SAMPLE_KEY
        case 'node':
            return `node-${target.id}-${target.radius}`
        case 'area':
            return areaKey(target.bounds)
        default:
            return `${target.type}-${target.id}`
    }
}

const areaKm2 = ({ south, west, north, east }: GeoBounds): number => {
    const metresPerDegree = metresPerWorldUnit(0) / 360
    const width = (east - west) * metresPerDegree * Math.cos((((south + north) / 2) * Math.PI) / 180)
    return (width * (north - south) * metresPerDegree) / 1e6
}

export const parseTarget = (key: string): Target => {
    if (key === SAMPLE_KEY) return { type: 'sample' }

    const shape = key.match(/^(relation|way)-(\d{1,15})$/)
    if (shape) return { type: shape[1] as 'relation' | 'way', id: Number(shape[2]) }

    const node = key.match(/^node-(\d{1,15})-(\d{1,5})$/)
    if (node) return { type: 'node', id: Number(node[1]), radius: Math.min(MAX_RADIUS_METRES, Number(node[2])) }

    const area = key.match(/^area-(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)$/)
    if (area) {
        const [south, west, north, east] = area.slice(1).map(Number)
        const bounds = { south, west, north, east }
        const onMap =
            south >= -MAX_MERCATOR_LATITUDE && north <= MAX_MERCATOR_LATITUDE && west >= -180 && east <= 180
        if (!onMap || south >= north || west >= east) throw new PublicError(400, 'That is not a valid area.')
        if (areaKm2(bounds) > MAX_AREA_KM2) {
            throw new PublicError(400, `That area is too large. Please select less than ${MAX_AREA_KM2} km².`)
        }
        return { type: 'area', bounds }
    }

    throw new PublicError(404, 'Unknown model.')
}
