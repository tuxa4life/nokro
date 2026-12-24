import { PassThrough, Readable } from 'node:stream'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import cors from '@fastify/cors'
import {
    BUILDING_ZOOM,
    EXPORT_FORMATS,
    packHeights,
    SKYLINE_ZOOM,
    TERRAIN_MAX_ZOOM,
    TERRAIN_MIN_ZOOM,
    terrainTileArea,
    type ErrorBody,
    type ExportFormat,
    type ModelEvent,
} from '@nokro/shared'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyServerOptions } from 'fastify'
import { parseAreaKey } from './areas/areaKey.ts'
import type { AreaModels } from './areas/areaModels.ts'
import type { BuildContext } from './cache/buildCache.ts'
import { config } from './config.ts'
import { PublicError, publicMessage } from './errors.ts'
import { EXPORTERS } from './export/index.ts'
import type { findBuilding } from './osm/findBuilding.ts'
import type { TerrainSource } from './providers/elevation.ts'
import { searchPlaces } from './providers/photon.ts'
import type { BuildingTiles } from './tiles/buildingTiles.ts'
import type { SkylineTiles } from './tiles/skylineTiles.ts'
import type { TreeTiles } from './tiles/treeTiles.ts'

const decompress = promisify(gunzip)

// Proxies commonly drop a response that stays silent for 30-60 seconds, which a
// slow Overpass query easily does.
const HEARTBEAT_MS = 15_000

const TERRAIN_CACHE = 'public, max-age=2592000' // 30 days
const MAP_CACHE = 'public, max-age=86400' // 1 day

const TILE_PARAMS = {
    type: 'object',
    properties: Object.fromEntries(['z', 'x', 'y'].map((name) => [name, { type: 'integer', minimum: 0 }])),
}
interface TileParams {
    z: number
    x: number
    y: number
}

/** Aborts when the client goes away before the reply is complete. */
const clientSignal = (reply: FastifyReply): AbortSignal => {
    const controller = new AbortController()
    reply.raw.on('close', () => {
        if (!reply.raw.writableFinished) controller.abort()
    })
    return controller.signal
}

const ignoreProgress = () => {}

const checkTile = ({ z, x, y }: TileParams, minZoom: number, maxZoom: number): void => {
    if (z < minZoom || z > maxZoom || x >= 2 ** z || y >= 2 ** z) throw new PublicError(404, 'No such tile.')
}

export interface Services {
    terrain: Pick<TerrainSource, 'load'>
    buildings: Pick<BuildingTiles, 'mesh'>
    trees: Pick<TreeTiles, 'grid'>
    skyline: Pick<SkylineTiles, 'boxes'>
    areas: Pick<AreaModels, 'get'>
    findBuilding: typeof findBuilding
}

export const createApp = (
    { terrain, buildings, trees, skyline, areas, findBuilding }: Services,
    logger: FastifyServerOptions['logger'] = false,
): FastifyInstance => {
    const app = Fastify({ logger })
    // A single origin is always sent, whoever asks. Otherwise a cache in front of
    // this server could keep a reply without it and break the site.
    const [origin, ...others] = config.corsOrigins
    if (origin) app.register(cors, { origin: others.length > 0 ? config.corsOrigins : origin })

    app.setErrorHandler<Error & { statusCode?: number; validation?: unknown }>((error, request, reply): ErrorBody => {
        if (error instanceof PublicError || error.validation) {
            reply.status(error.statusCode ?? 400)
            return { error: error.message }
        }
        if (reply.raw.destroyed) return { error: 'Client disconnected.' }
        request.log.error(error)
        reply.status(500)
        return { error: publicMessage(error) }
    })
    app.setNotFoundHandler((_, reply): ErrorBody => {
        reply.status(404)
        return { error: 'Not found.' }
    })

    app.get('/api/health', () => ({ status: 'ok' }))

    app.get<{ Querystring: { q: string } }>(
        '/api/places',
        { schema: { querystring: { type: 'object', required: ['q'], properties: { q: { type: 'string', minLength: 2, maxLength: 200 } } } } },
        (request) => searchPlaces(request.query.q),
    )

    app.get<{ Params: TileParams }>('/api/terrain/:z/:x/:y', { schema: { params: TILE_PARAMS } }, async (request, reply) => {
        const { z, x, y } = request.params
        checkTile(request.params, TERRAIN_MIN_ZOOM, TERRAIN_MAX_ZOOM)
        const { metres } = await terrain.load(terrainTileArea(z, x, y))
        return reply
            .header('Content-Type', 'application/octet-stream')
            .header('Cache-Control', TERRAIN_CACHE)
            .send(Buffer.from(packHeights(metres).buffer))
    })

    const mapTiles: Record<string, { zoom: number; load: (x: number, y: number, context: BuildContext) => Promise<Buffer> }> = {
        buildings: { zoom: BUILDING_ZOOM, load: (...tile) => buildings.mesh(...tile) },
        trees: { zoom: BUILDING_ZOOM, load: (...tile) => trees.grid(...tile) },
        skyline: { zoom: SKYLINE_ZOOM, load: (...tile) => skyline.boxes(...tile) },
    }
    for (const [name, { zoom, load }] of Object.entries(mapTiles)) {
        app.get<{ Params: TileParams }>(`/api/${name}/:z/:x/:y`, { schema: { params: TILE_PARAMS } }, async (request, reply) => {
            const { x, y } = request.params
            checkTile(request.params, zoom, zoom)
            const zipped = await load(x, y, { signal: clientSignal(reply), onProgress: ignoreProgress })
            reply
                .header('Content-Type', 'application/octet-stream')
                .header('Cache-Control', MAP_CACHE)
                .header('Vary', 'Accept-Encoding')
            if (request.headers['accept-encoding']?.includes('gzip')) return reply.header('Content-Encoding', 'gzip').send(zipped)
            return reply.send(await decompress(zipped))
        })
    }

    // The building at a position. `reach` is how far it extends from there, in metres.
    app.get<{ Querystring: { lat: number; lon: number; reach: number } }>(
        '/api/building',
        {
            schema: {
                querystring: {
                    type: 'object',
                    required: ['lat', 'lon', 'reach'],
                    properties: {
                        lat: { type: 'number', minimum: -85, maximum: 85 },
                        lon: { type: 'number', minimum: -180, maximum: 180 },
                        reach: { type: 'number', minimum: 1, maximum: 1000 },
                    },
                },
            },
        },
        async (request, reply) => {
            const { lat, lon, reach } = request.query
            const info = await findBuilding(lat, lon, reach, clientSignal(reply))
            if (!info) throw new PublicError(404, 'OpenStreetMap has no details about this building.')
            return reply.header('Cache-Control', MAP_CACHE).send(info)
        },
    )

    // Prepares a model, reporting progress as one JSON event per line.
    app.get<{ Params: { key: string } }>('/api/models/:key', (request, reply) => {
        const { key } = parseAreaKey(request.params.key)
        const stream = new PassThrough()
        let last: ModelEvent = { type: 'progress', message: 'Starting...' }
        const send = (event: ModelEvent) => {
            last = event
            if (stream.writable) stream.write(`${JSON.stringify(event)}\n`)
        }
        const heartbeat = setInterval(() => send(last), HEARTBEAT_MS)
        const onProgress = (message: string) => send({ type: 'progress', message })
        const signal = clientSignal(reply)

        void areas
            .get(key, { signal, onProgress })
            .then(
                ({ notices }) => send({ type: 'ready', notices }),
                (error: unknown) => {
                    if (signal.aborted) return
                    if (!(error instanceof PublicError)) request.log.error(error)
                    send({ type: 'error', message: publicMessage(error) })
                },
            )
            .finally(() => {
                clearInterval(heartbeat)
                stream.end()
            })

        // no-transform and X-Accel-Buffering keep proxies from holding lines back.
        return reply
            .header('Content-Type', 'application/x-ndjson')
            .header('Cache-Control', 'no-cache, no-transform')
            .header('X-Accel-Buffering', 'no')
            .send(stream)
    })

    app.get<{ Params: { key: string }; Querystring: { format: ExportFormat; terrain: boolean } }>(
        '/api/models/:key/export',
        {
            schema: {
                querystring: {
                    type: 'object',
                    required: ['format'],
                    properties: {
                        format: { type: 'string', enum: EXPORT_FORMATS },
                        terrain: { type: 'boolean', default: true },
                    },
                },
            },
        },
        async (request, reply) => {
            const { format, terrain: withTerrain } = request.query
            const model = await areas.get(request.params.key, { signal: clientSignal(reply), onProgress: ignoreProgress })
            const { contentType, write } = EXPORTERS[format]
            return reply
                .header('Content-Type', contentType)
                .header('Content-Disposition', `attachment; filename="model.${format}"`)
                .send(Readable.from(write(model, withTerrain)))
        },
    )

    return app
}
