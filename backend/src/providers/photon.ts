import type { Place } from '@atlas/shared'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'

const PHOTON_URL = 'https://photon.komoot.io/api'
const REQUEST_TIMEOUT_MS = 10_000

export interface PhotonFeature {
    geometry: { coordinates: [lon: number, lat: number] }
    properties: {
        osm_type?: string
        osm_id: number
        name?: string
        city?: string
        state?: string
        country?: string
    }
}

export const toPlace = ({ geometry, properties }: PhotonFeature): Place | null => {
    const { osm_type: type, osm_id: id, name, city, state, country } = properties
    if (!name) return null
    const [lon, lat] = geometry.coordinates
    const label = [...new Set([name, city, state, country])].filter(Boolean).join(', ')
    return { id: `${type}${id}`, name, label, lat, lon }
}

export const searchPlaces = async (query: string): Promise<Place[]> => {
    const params = new URLSearchParams({ q: query, limit: '8', lang: 'en' })
    try {
        const response = await fetch(`${PHOTON_URL}?${params}`, {
            headers: { 'User-Agent': config.userAgent },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { features = [] } = (await response.json()) as { features?: PhotonFeature[] }
        return features.map(toPlace).filter((place) => place !== null)
    } catch (error) {
        console.warn('Photon failed:', error instanceof Error ? error.message : error)
        throw new PublicError(502, 'Place search is unavailable right now. Please try again.')
    }
}
