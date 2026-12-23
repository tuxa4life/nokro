import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findBuilding } from './findBuilding.ts'
import type { OsmElement } from './footprints.ts'

const fetchMock = vi.fn<typeof fetch>()
beforeEach(() => vi.stubGlobal('fetch', fetchMock))
afterEach(() => {
    fetchMock.mockReset()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
const signal = new AbortController().signal

const E = 1e-4 // about 10 m
const box = (id: number, x: number, y: number, size: number, tags: Record<string, string> = { building: 'yes' }): OsmElement => ({
    type: 'way',
    id,
    tags,
    geometry: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(([dx, dy]) => ({ lon: (x + dx * size) * E, lat: (y + dy * size) * E })),
})
const serve = (...elements: OsmElement[]) => fetchMock.mockImplementation(async () => Response.json({ elements }))

describe('findBuilding', () => {
    it('picks the building around the position, not its neighbours', async () => {
        serve(box(1, 0, 0, 5), box(2, 6, 0, 5, { building: 'church', name: 'Sioni' }))
        expect(await findBuilding(2 * E, 8 * E, 40, signal)).toMatchObject({ osm: 'way/2', name: 'Sioni', kind: 'church' })
        expect(await findBuilding(2 * E, 5.5 * E, 40, signal)).toBeUndefined()
    })

    it('prefers the smaller of two around the position', async () => {
        serve(box(1, 0, 0, 20), box(2, 5, 5, 5))
        expect(await findBuilding(7 * E, 7 * E, 40, signal)).toMatchObject({ osm: 'way/2' })
    })

    it('names the whole building when a part of it was clicked', async () => {
        serve(box(1, 0, 0, 10, { building: 'retail', name: 'Mall' }), box(2, 1, 1, 3, { 'building:part': 'yes', height: '54' }))
        expect(await findBuilding(2 * E, 2 * E, 40, signal)).toMatchObject({ osm: 'way/1', name: 'Mall', height: 54 })
    })

    it('does not leave anyone waiting for an overloaded server', async () => {
        vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort(new DOMException('', 'TimeoutError')))
        fetchMock.mockImplementation(() => new Promise(() => {}))
        await expect(findBuilding(0, 0, 40, signal)).rejects.toMatchObject({ statusCode: 503 })
    })
})
