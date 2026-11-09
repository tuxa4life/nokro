// HTTP contract between frontend and backend.

/** A search result. `key` identifies the model to load; treat it as opaque. */
export interface Place {
    key: string
    name: string
    label: string
}

/** One line of the NDJSON stream served by `GET /api/models/:key`. */
export type ModelEvent =
    | { type: 'progress'; message: string }
    | { type: 'ready' }
    | { type: 'error'; message: string }

export const EXPORT_FORMATS = ['gltf', 'stl', 'obj'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export interface ErrorBody {
    error: string
}

/** Key of the bundled demo city shown before anything is selected. */
export const SAMPLE_KEY = 'sample'

export interface GeoBounds {
    south: number
    west: number
    north: number
    east: number
}

/** Model key for a hand-drawn area. Five decimals is about 1 m. */
export const areaKey = ({ south, west, north, east }: GeoBounds): string =>
    `area-${[south, west, north, east].map((v) => v.toFixed(5)).join(',')}`
