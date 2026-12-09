import { decodeModel, type CityModel } from '@atlas/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.ts'
import { PublicError } from './errors.ts'
import { buildModel, type BuildContext } from './models/buildModel.ts'
import { ModelStore } from './models/modelStore.ts'
import type { Target } from './models/target.ts'

const build = vi.fn<(target: Target, context: BuildContext) => Promise<CityModel>>()
const makeApp = () => createApp(new ModelStore(build, 1e8))

beforeEach(() => {
    build.mockReset().mockImplementation(buildModel)
})

describe('GET /api/models/:key', () => {
    it('streams progress and finishes with ready', async () => {
        build.mockImplementation(async (target, context) => {
            context.onProgress('Fetching buildings...')
            return buildModel(target, context)
        })
        const response = await makeApp().inject('/api/models/sample')
        expect(response.headers['content-type']).toContain('application/x-ndjson')
        const events = response.body.trim().split('\n').map((line) => JSON.parse(line))
        expect(events).toEqual([{ type: 'progress', message: 'Fetching buildings...' }, { type: 'ready' }])
    })

    it('reports a failure as the last event, hiding internals', async () => {
        build.mockRejectedValueOnce(new PublicError(404, 'No buildings are mapped here yet.'))
        expect((await makeApp().inject('/api/models/way-1')).body).toContain('No buildings are mapped here yet.')
        build.mockRejectedValueOnce(new Error('secret path /etc'))
        expect((await makeApp().inject('/api/models/way-1')).body).not.toContain('secret')
    })

    it('rejects a malformed key', async () => {
        const response = await makeApp().inject('/api/models/bogus')
        expect(response.statusCode).toBe(404)
        expect(response.json()).toEqual({ error: 'Unknown model.' })
        expect(build).not.toHaveBeenCalled()
    })
})

describe('GET /api/models/:key/mesh', () => {
    it('serves the model, also when nobody prepared it first', async () => {
        const { rawPayload } = await makeApp().inject('/api/models/sample/mesh')
        expect(decodeModel(new Uint8Array(rawPayload).buffer).buildingCount).toBe(1147)
    })

    it('compresses on request and answers revalidation without a body', async () => {
        const app = makeApp()
        const url = '/api/models/sample/mesh'
        const first = await app.inject({ url, headers: { 'accept-encoding': 'gzip, br' } })
        expect(first.headers['content-encoding']).toBe('gzip')
        const again = await app.inject({ url, headers: { 'if-none-match': String(first.headers.etag) } })
        expect(again.statusCode).toBe(304)
    })
})

describe('GET /api/models/:key/export', () => {
    it.each(['gltf', 'stl', 'obj'])('exports %s', async (format) => {
        const response = await makeApp().inject(`/api/models/sample/export?format=${format}`)
        expect(response.statusCode).toBe(200)
        expect(response.headers['content-disposition']).toContain(`model.${format}`)
        expect(response.rawPayload.length).toBeGreaterThan(10_000)
    })

    it('rejects an unknown format', async () => {
        const response = await makeApp().inject('/api/models/sample/export?format=exe')
        expect(response.statusCode).toBe(400)
        expect(response.json().error).toMatch(/format/)
    })
})

describe('validation', () => {
    it.each(['/api/places', '/api/places?q=a', '/api/places/nearest?lat=100&lon=0'])('rejects %s', async (url) => {
        expect((await makeApp().inject(url)).statusCode).toBe(400)
    })
})
