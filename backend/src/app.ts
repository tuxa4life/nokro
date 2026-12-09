import { PassThrough, Readable } from 'node:stream'
import cors from '@fastify/cors'
import { decodeModel, EXPORT_FORMATS, type ErrorBody, type ExportFormat, type ModelEvent } from '@atlas/shared'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyServerOptions } from 'fastify'
import { config } from './config.ts'
import { PublicError, publicMessage } from './errors.ts'
import { EXPORTERS } from './export/index.ts'
import type { ModelStore } from './models/modelStore.ts'
import { parseTarget } from './models/target.ts'
import { nearestPlace, searchPlaces } from './providers/photon.ts'

// Proxies commonly drop a response that stays silent for 30-60 seconds, which a
// slow Overpass query easily does.
const HEARTBEAT_MS = 15_000

/** Aborts when the client goes away before the reply is complete. */
const clientSignal = (reply: FastifyReply): AbortSignal => {
    const controller = new AbortController()
    reply.raw.on('close', () => {
        if (!reply.raw.writableFinished) controller.abort()
    })
    return controller.signal
}

const ignoreProgress = () => {}

export const createApp = (store: ModelStore, logger: FastifyServerOptions['logger'] = false): FastifyInstance => {
    const app = Fastify({ logger })
    if (config.corsOrigins.length > 0) app.register(cors, { origin: config.corsOrigins })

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

    app.get<{ Querystring: { lat: number; lon: number } }>(
        '/api/places/nearest',
        {
            schema: {
                querystring: {
                    type: 'object',
                    required: ['lat', 'lon'],
                    properties: {
                        lat: { type: 'number', minimum: -90, maximum: 90 },
                        lon: { type: 'number', minimum: -180, maximum: 180 },
                    },
                },
            },
        },
        async (request) => {
            const place = await nearestPlace(request.query.lat, request.query.lon)
            if (!place) throw new PublicError(404, 'Could not find a city near your location.')
            return place
        },
    )

    // Prepares a model, reporting progress as one JSON event per line.
    app.get<{ Params: { key: string } }>('/api/models/:key', (request, reply) => {
        const target = parseTarget(request.params.key)
        const stream = new PassThrough()
        let last: ModelEvent = { type: 'progress', message: 'Starting...' }
        const send = (event: ModelEvent) => {
            last = event
            if (stream.writable) stream.write(`${JSON.stringify(event)}\n`)
        }
        const heartbeat = setInterval(() => send(last), HEARTBEAT_MS)
        const onProgress = (message: string) => send({ type: 'progress', message })
        const signal = clientSignal(reply)

        void store
            .get(target, { signal, onProgress })
            .then(
                () => send({ type: 'ready' }),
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

    app.get<{ Params: { key: string } }>('/api/models/:key/mesh', async (request, reply) => {
        const target = parseTarget(request.params.key)
        const stored = await store.get(target, { signal: clientSignal(reply), onProgress: ignoreProgress })
        reply.header('ETag', stored.etag).header('Cache-Control', 'no-cache').header('Vary', 'Accept-Encoding')
        if (request.headers['if-none-match'] === stored.etag) return reply.status(304).send()

        reply.header('Content-Type', 'application/octet-stream')
        if (request.headers['accept-encoding']?.includes('gzip')) {
            return reply.header('Content-Encoding', 'gzip').send(stored.gzipped)
        }
        return reply.send(Buffer.from(stored.encoded.buffer))
    })

    app.get<{ Params: { key: string }; Querystring: { format: ExportFormat; elevation: boolean } }>(
        '/api/models/:key/export',
        {
            schema: {
                querystring: {
                    type: 'object',
                    required: ['format'],
                    properties: {
                        format: { type: 'string', enum: EXPORT_FORMATS },
                        elevation: { type: 'boolean', default: true },
                    },
                },
            },
        },
        async (request, reply) => {
            const { format, elevation } = request.query
            const target = parseTarget(request.params.key)
            const stored = await store.get(target, { signal: clientSignal(reply), onProgress: ignoreProgress })
            const { contentType, write } = EXPORTERS[format]
            return reply
                .header('Content-Type', contentType)
                .header('Content-Disposition', `attachment; filename="model.${format}"`)
                .send(Readable.from(write(decodeModel(stored.encoded.buffer), elevation)))
        },
    )

    return app
}
