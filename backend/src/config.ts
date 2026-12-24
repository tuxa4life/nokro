import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const { values: args } = parseArgs({ options: { port: { type: 'string' } }, strict: false })
const { env } = process

const list = (value: string | undefined): string[] =>
    (value ?? '').split(',').map((item) => item.trim()).filter(Boolean)

const number = (name: string, fallback: number): number => {
    const value = env[name] ? Number(env[name]) : fallback
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive number, got "${env[name]}".`)
    return value
}

const overpassUrls = list(env.OVERPASS_URLS)

export const config = {
    /** Only this machine by default. Set HOST=0.0.0.0 to accept outside connections. */
    host: env.HOST ?? '127.0.0.1',
    port: Number(args.port ?? env.PORT ?? 3001),
    /** Origins allowed to call the API from another domain. Empty: same origin only. */
    corsOrigins: list(env.CORS_ORIGINS),
    /** TileJSON of a vector tile service in the OpenMapTiles schema, for buildings on the map. */
    buildingTilesUrl: env.BUILDING_TILES_URL || 'https://tiles.openfreemap.org/planet',
    /** For exports and details. Tried in turn when one is overloaded. */
    overpassUrls: overpassUrls.length > 0
        ? overpassUrls
        : ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'],
    /** Overpass rejects generic clients (HTTP 406), so requests must name the app. */
    userAgent: env.USER_AGENT ?? 'osm-buildings-3d/1.0',
    /** Limits for one export, and how many are made at the same time. */
    maxBuildings: number('MAX_BUILDINGS', 60_000),
    maxAreaKm2: number('MAX_AREA_KM2', 100),
    maxExports: number('MAX_EXPORTS', 2),
    /** Where finished map areas are kept, how much of them, and until when they count as up to date. */
    cacheDir: env.CACHE_DIR || fileURLToPath(new URL('../.cache', import.meta.url)),
    cacheBytes: number('CACHE_MB', 2000) * 1024 * 1024,
    cacheMs: number('CACHE_DAYS', 30) * 24 * 60 * 60 * 1000,
}
