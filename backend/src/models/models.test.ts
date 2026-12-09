import type { CityModel } from '@atlas/shared'
import { describe, expect, it, vi } from 'vitest'
import { chunkPositions } from '../export/positions.ts'
import { lonLatToWorld } from '../geo/mercator.ts'
import { flatTerrain, gridPoints, type Terrain } from '../geo/terrain.ts'
import { tilePlanRect } from '../geo/tilePlan.ts'
import type { OsmElement } from '../osm/footprints.ts'
import { assembleModel, buildModel, type BuildContext } from './buildModel.ts'
import { ModelStore } from './modelStore.ts'
import { formatTarget, parseTarget } from './target.ts'

const context = (): BuildContext => ({ signal: new AbortController().signal, onProgress: () => {} })

describe('targets', () => {
    it.each(['sample', 'relation-1996871', 'way-55', 'node-17328664-2000', 'area-41.68500,44.79500,41.70000,44.81500'])(
        'round-trips %s',
        (key) => expect(formatTarget(parseTarget(key))).toBe(key),
    )

    it.each([
        ['nonsense', 404],
        ['relation-1;out', 404],
        ['area-41.7,44.8,41.6,44.9', 400], // south above north
        ['area-40.0,40.0,45.0,45.0', 400], // half a country
    ])('rejects %s', (key, statusCode) => {
        expect(() => parseTarget(key)).toThrow(expect.objectContaining({ statusCode }))
    })

    it('limits the search radius', () => {
        expect(parseTarget('node-1-99999')).toEqual({ type: 'node', id: 1, radius: 15000 })
    })
})

describe('assembleModel', () => {
    const box = (id: number, lon: number, lat: number): OsmElement => ({
        type: 'way',
        id,
        tags: { building: 'yes', height: '10' },
        geometry: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]].map(([x, y]) => ({ lon: lon + x * 1e-4, lat: lat + y * 1e-4 })),
    })
    const elements = [box(1, 44.8, 41.69), box(2, 44.81, 41.7)]
    /** Rises by 100 m per 0.01 degrees of longitude eastwards. */
    const hillside = async (plan: Parameters<typeof tilePlanRect>[0]) => {
        const rect = tilePlanRect(plan)
        const [origin] = lonLatToWorld(44.8, 0)
        const metres = Float32Array.from(gridPoints(rect, 64), ([wx]) => 500 + (wx - origin) * 360 * 1e4)
        return { terrain: { rect, segments: 64, metres } satisfies Terrain }
    }

    it('stands buildings on the same ground the map is drawn on', async () => {
        const model = await assembleModel('k', elements, context(), hillside)
        const positions = chunkPositions(model.chunks[0], model.verticalScale, true)
        const { center, size, segments, heights } = model.ground!
        const groundAt = (x: number) => {
            const column = (0.5 - (x - center[0]) / size[0]) * segments // east is -X
            const i = Math.floor(column)
            return heights[i] + (heights[i + 1] - heights[i]) * (column - i)
        }
        // Each box has 8 vertices, ground ones first; the west side is the low side.
        for (const first of [0, 8]) {
            const xs = [0, 1, 2, 3].map((v) => positions[(first + v) * 3])
            expect(positions[first * 3 + 1]).toBeCloseTo(groundAt(Math.max(...xs)), 1)
        }
        const climb = positions[8 * 3 + 1] - positions[1]
        const horizontal = Math.hypot(positions[8 * 3] - positions[0], positions[8 * 3 + 2] - positions[2])
        // 100 m up over 0.01 degrees each way, at true proportions.
        const metres = Math.hypot(1113.2 * Math.cos((41.695 * Math.PI) / 180), 1113.2)
        expect(Math.abs(climb) / horizontal).toBeCloseTo(100 / metres, 2)
    })

    it('draws heights at the same scale as the ground plan', async () => {
        const flat = (tags: Record<string, string>) =>
            assembleModel('k', [{ ...elements[0], tags: { building: 'yes', ...tags } }, elements[1]], context(), async (plan) => ({
                terrain: flatTerrain(tilePlanRect(plan)),
            }))
        const heightInMetres = async (tags: Record<string, string>) => {
            const { chunks, verticalScale } = await flat(tags)
            const p = chunkPositions(chunks[0], verticalScale, true)
            // Neighbouring ground corners 1 and 2 are 1e-4 degrees of latitude apart.
            const metresPerUnit = 11.132 / Math.hypot(p[3] - p[6], p[5] - p[8])
            return p[4 * 3 + 1] * metresPerUnit
        }
        expect(await heightInMetres({ height: '30' })).toBeCloseTo(30, 0)
        expect(await heightInMetres({ 'building:levels': '5' })).toBeCloseTo(15, 0)
        expect(await heightInMetres({})).toBeCloseTo(9, 0) // unknown: 3 levels
    })

    it('puts the ground in the middle of the model at height 0', async () => {
        const { ground } = await assembleModel('k', elements, context(), hillside)
        const { heights, center, size, segments } = ground!
        const column = Math.round((0.5 + center[0] / size[0]) * segments)
        expect(Math.abs(heights[column])).toBeLessThan(size[0] * 0.01)
    })

    it('does not sink the ground to the sea floor', async () => {
        // The two westernmost columns of the grid are water, clear of any building.
        const coastWithWaterAt = (metres: number) =>
            assembleModel('k', elements, context(), async (plan) => {
                const { terrain } = await hillside(plan)
                return { terrain: { ...terrain, metres: terrain.metres.map((m, i) => (i % 65 < 2 ? metres : m)) } }
            })
        const [deep, seaLevel] = await Promise.all([coastWithWaterAt(-3000), coastWithWaterAt(0)])
        expect(deep.ground!.heights).toEqual(seaLevel.ground!.heights)
    })

    it('says so when there are no buildings instead of showing another city', async () => {
        await expect(assembleModel('k', [], context(), hillside)).rejects.toMatchObject({ statusCode: 404 })
    })
})

describe('sample city', () => {
    it('builds without any network access', async () => {
        const model = await buildModel({ type: 'sample' }, context())
        expect(model.buildingCount).toBe(1147)
        expect(model.ground).toBeNull()
    })
})

describe('ModelStore', () => {
    const target = parseTarget('relation-1')
    const model = (key: string): CityModel => ({ key, buildingCount: 0, notices: [], verticalScale: 1, chunks: [], ground: null })

    it('shares one build between simultaneous requests and remembers the result', async () => {
        const build = vi.fn(async () => model('relation-1'))
        const store = new ModelStore(build, 1e6)
        const [a, b] = await Promise.all([store.get(target, context()), store.get(target, context())])
        expect(a).toBe(b)
        expect(await store.get(target, context())).toBe(a)
        expect(build).toHaveBeenCalledTimes(1)
    })

    it('tells late joiners what is going on', async () => {
        const gate = Promise.withResolvers<void>()
        const store = new ModelStore(async (_, { onProgress }) => {
            onProgress('working')
            await gate.promise
            return model('relation-1')
        }, 1e6)
        const first = store.get(target, context())
        const onProgress = vi.fn()
        const second = store.get(target, { ...context(), onProgress })
        expect(onProgress).toHaveBeenCalledWith('working')
        gate.resolve()
        await Promise.all([first, second])
    })

    it('cancels a build only when the last request for it leaves', async () => {
        let building: AbortSignal | undefined
        const store = new ModelStore((_, { signal }) => {
            building = signal
            return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        }, 1e6)
        const [one, two] = [new AbortController(), new AbortController()]
        const first = store.get(target, { ...context(), signal: one.signal })
        const second = store.get(target, { ...context(), signal: two.signal })
        one.abort()
        await expect(first).rejects.toThrow()
        expect(building!.aborted).toBe(false)
        two.abort()
        await expect(second).rejects.toThrow()
        expect(building!.aborted).toBe(true)
    })

    it('does not remember failures', async () => {
        const build = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(model('relation-1'))
        const store = new ModelStore(build, 1e6)
        await expect(store.get(target, context())).rejects.toThrow('busy')
        await expect(store.get(target, context())).resolves.toBeDefined()
    })

    it('drops the least recently used model when full', async () => {
        const build = vi.fn(async (t: ReturnType<typeof parseTarget>) => model(formatTarget(t)))
        const probe = await new ModelStore(build, 1e6).get(target, context())
        const size = probe.encoded.byteLength + probe.gzipped.byteLength
        build.mockClear()

        const store = new ModelStore(build, size * 2.5)
        const get = (key: string) => store.get(parseTarget(key), context())
        await get('way-1')
        await get('way-2')
        await get('way-1') // now way-2 is the oldest
        await get('way-3')
        expect(build).toHaveBeenCalledTimes(3)
        await get('way-1')
        expect(build).toHaveBeenCalledTimes(3)
        await get('way-2')
        expect(build).toHaveBeenCalledTimes(4)
    })
})
