// HTTP contract between frontend and backend.

export interface Place {
    id: string
    name: string
    label: string
    lat: number
    lon: number
}

/** What OpenStreetMap knows about a building. */
export interface BuildingInfo {
    /** Page on openstreetmap.org, e.g. "way/123". */
    osm: string
    name?: string
    /** Such as "church" or "apartments". Left out when it is only known to be a building. */
    kind?: string
    address?: string
    /** Metres. */
    height: number
    /** Where the height comes from: surveyed, counted floors, or neither. */
    heightSource: 'measured' | 'levels' | 'assumed'
    levels?: number
    built?: string
}

/** One line of the NDJSON stream served by `GET /api/models/:key`. */
export type ModelEvent =
    | { type: 'progress'; message: string }
    | { type: 'ready'; notices: string[] }
    | { type: 'error'; message: string }

export const EXPORT_FORMATS = ['gltf', 'stl', 'obj'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export interface ErrorBody {
    error: string
}

export interface GeoBounds {
    south: number
    west: number
    north: number
    east: number
}

/** Names the model of a hand-drawn area: a box, or the circle inside it. Five decimals is about 1 m. */
export const areaKey = ({ south, west, north, east }: GeoBounds, circle = false): string =>
    `${circle ? 'circle' : 'area'}-${[south, west, north, east].map((v) => v.toFixed(5)).join(',')}`
