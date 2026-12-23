import { BUILDING_ZOOM, lonLatToWorld } from '@atlas/shared'
import { PbfWriter } from 'pbf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchBuildings, readBuildings } from './vectorTiles.ts'

type Outline = [x: number, y: number][]
interface Feature {
    properties: Record<string, number | boolean>
    /** In tile units. Outlines run clockwise as seen on the map, courtyards the other way. */
    rings: Outline[]
}

const EXTENT = 4096
const square = (x: number, y: number, size: number): Outline => [[x, y], [x + size, y], [x + size, y + size], [x, y + size]]

/** A vector tile with one `building` layer, after the Mapbox specification. */
const tileOf = (...features: Feature[]): Uint8Array => {
    const keys = [...new Set(features.flatMap((f) => Object.keys(f.properties)))]
    const values = features.flatMap((f) => Object.values(f.properties))
    const tile = new PbfWriter()
    tile.writeMessage(3, (_, layer) => {
        layer.writeVarintField(15, 2)
        layer.writeStringField(1, 'building')
        for (const { properties, rings } of features) {
            const tags = Object.entries(properties).flatMap(([key, value]) => [keys.indexOf(key), values.indexOf(value)])
            const geometry: number[] = []
            const zigzag = (n: number) => (n << 1) ^ (n >> 31)
            let [px, py] = [0, 0]
            for (const ring of rings) {
                for (const [i, [x, y]] of ring.entries()) {
                    if (i === 0) geometry.push((1 << 3) | 1) // move to
                    if (i === 1) geometry.push(((ring.length - 1) << 3) | 2) // lines to
                    geometry.push(zigzag(x - px), zigzag(y - py))
                    ;[px, py] = [x, y]
                }
                geometry.push((1 << 3) | 7) // close
            }
            layer.writeMessage(2, (__, feature) => {
                feature.writePackedVarint(2, tags)
                feature.writeVarintField(3, 3) // polygon
                feature.writePackedVarint(4, geometry)
            }, null)
        }
        for (const key of keys) layer.writeStringField(3, key)
        for (const value of values) {
            layer.writeMessage(4, (__, v) => {
                if (typeof value === 'boolean') v.writeBooleanField(7, value)
                else v.writeVarintField(5, value)
            }, null)
        }
        layer.writeVarintField(5, EXTENT)
    }, null)
    return tile.finish()
}

const [X, Y] = [10230, 6100]

describe('readBuildings', () => {
    it('finds every outline of a feature, with its courtyards, where it belongs', () => {
        const courtyard = square(1010, 1010, 20).toReversed() as Outline
        const buildings = readBuildings(
            tileOf({ properties: { render_height: 22, render_min_height: 0 }, rings: [square(1000, 1000, 60), courtyard, square(3000, 0, 50)] }),
            X,
            Y,
        )
        expect(buildings.map((b) => [b.top, b.base, b.holes.length])).toEqual([[22, 0, 1], [22, 0, 0]])
        const corners = buildings[1].outer.map(([lon, lat]) => {
            const [wx, wy] = lonLatToWorld(lon, lat).map((w) => w * 2 ** BUILDING_ZOOM)
            return [Math.round((wx - X) * EXTENT), Math.round((wy - Y) * EXTENT)]
        })
        expect(corners).toHaveLength(4)
        expect(corners).toEqual(expect.arrayContaining(square(3000, 0, 50)))
    })

    it('gives buildings of unknown height three floors, like those counted to have three', () => {
        const heights = [5, 11].map((render_height) => readBuildings(tileOf({ properties: { render_height }, rings: [square(0, 0, 50)] }), X, Y)[0].top)
        expect(heights).toEqual([11, 11])
        expect(readBuildings(tileOf({ properties: {}, rings: [square(0, 0, 50)] }), X, Y)[0].top).toBe(11)
    })

    it('knows which outlines are drawn by their parts instead', () => {
        const [whole, part] = readBuildings(
            tileOf(
                { properties: { render_height: 30, hide_3d: true }, rings: [square(0, 0, 100)] },
                { properties: { render_height: 30, render_min_height: 12 }, rings: [square(0, 0, 50)] },
            ),
            X,
            Y,
        )
        expect(whole.isPart).toBe(false)
        expect(part).toMatchObject({ isPart: true, base: 12, top: 30 })
    })

    it('manages without a building layer', () => {
        expect(readBuildings(new Uint8Array(), X, Y)).toEqual([])
    })
})

describe('fetchBuildings', () => {
    const fetchMock = vi.fn<typeof fetch>()
    beforeEach(() => {
        vi.stubGlobal('fetch', fetchMock)
        vi.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
        fetchMock.mockReset()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })
    const tile = () => new Response(new Uint8Array(tileOf({ properties: { render_height: 9 }, rings: [square(0, 0, 50)] })))
    const serve = (answer: () => Response) =>
        fetchMock.mockImplementation(async (url) =>
            String(url).endsWith('.pbf') ? answer() : Response.json({ tiles: [`https://tiles.test/${Date.now()}/{z}/{x}/{y}.pbf`] }),
        )
    const tileRequests = () => fetchMock.mock.calls.map(([url]) => String(url)).filter((url) => url.endsWith('.pbf'))

    it('looks up where the tiles are, and again once that may have changed', async () => {
        vi.useFakeTimers({ now: Date.now() + 1e9, toFake: ['Date'] })
        serve(tile)
        expect(await fetchBuildings(1, 2)).toHaveLength(1)
        await fetchBuildings(1, 3)
        expect(fetchMock).toHaveBeenCalledTimes(3)
        vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000)
        await fetchBuildings(1, 2)
        const [first, second, later] = tileRequests()
        expect(first).toMatch(/\/14\/1\/2\.pbf$/)
        expect(second.replace('/3.pbf', '/2.pbf')).toBe(first)
        expect(later).not.toBe(first)
    })

    it('takes a missing tile for open sea', async () => {
        serve(() => new Response('', { status: 404 }))
        expect(await fetchBuildings(1, 2)).toEqual([])
    })

    it('tries again after a failure, then says so', async () => {
        serve(() => new Response('', { status: 503 }))
        await expect(fetchBuildings(1, 2)).rejects.toMatchObject({ statusCode: 502 })
        expect(tileRequests()).toHaveLength(3)
    })
})
