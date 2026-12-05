import type { Place } from '@atlas/shared'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import { formatTarget, type Target } from '../models/target.ts'

const PHOTON_URL = 'https://photon.komoot.io'
const REQUEST_TIMEOUT_MS = 10_000

export interface PhotonFeature {
    properties: {
        osm_type?: string
        osm_id: number
        osm_value?: string
        name?: string
        state?: string
        country?: string
    }
}

const PLACE_KINDS = ['city', 'town', 'village']

// A place mapped as a single point has no boundary to search within, so take
// the surroundings, sized by how big such a place usually is.
const NODE_RADIUS_METRES: Record<string, number> = { city: 15000, town: 5000, village: 2000 }

const toTarget = ({ properties }: PhotonFeature): Target | null => {
    const { osm_type: type, osm_id: id, osm_value: kind = '' } = properties
    if (type === 'R') return { type: 'relation', id }
    if (type === 'W') return { type: 'way', id }
    if (type === 'N') return { type: 'node', id, radius: NODE_RADIUS_METRES[kind] ?? NODE_RADIUS_METRES.village }
    return null
}

export const toPlace = (feature: PhotonFeature): Place | null => {
    const target = toTarget(feature)
    const { name, state, country } = feature.properties
    if (!target || !name) return null
    return { key: formatTarget(target), name, label: [name, state, country].filter(Boolean).join(', ') }
}

const request = async (path: string, params: [string, string][]): Promise<PhotonFeature[]> => {
    try {
        const response = await fetch(`${PHOTON_URL}/${path}?${new URLSearchParams(params)}`, {
            headers: { 'User-Agent': config.userAgent },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return ((await response.json()) as { features?: PhotonFeature[] }).features ?? []
    } catch (error) {
        console.warn('Photon failed:', error instanceof Error ? error.message : error)
        throw new PublicError(502, 'Place search is unavailable right now. Please try again.')
    }
}

export const searchPlaces = async (query: string): Promise<Place[]> => {
    const features = await request('api', [
        ['q', query],
        ['limit', '8'],
        ['lang', 'en'],
        ...PLACE_KINDS.map((kind): [string, string] => ['osm_tag', `place:${kind}`]),
    ])
    return features.map(toPlace).filter((place) => place !== null)
}

/** The nearest city, town or village; failing that, the nearest named feature. */
export const nearestPlace = async (lat: number, lon: number): Promise<Place | null> => {
    const features = await request('reverse', [
        ['lat', String(lat)],
        ['lon', String(lon)],
        ['limit', '10'],
        ['lang', 'en'],
    ])
    const isPlace = (f: PhotonFeature) => PLACE_KINDS.includes(f.properties.osm_value ?? '')
    const ranked = [...features.filter(isPlace), ...features.filter((f) => !isPlace(f))]
    return ranked.map(toPlace).find((place) => place !== null) ?? null
}
