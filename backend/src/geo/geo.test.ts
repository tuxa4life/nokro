import { describe, expect, it } from 'vitest'
import { createFrame, worldToScene } from './frame.ts'
import { lonLatToWorld, metresPerWorldUnit, worldToLonLat } from './mercator.ts'
import { assembleRings, cleanRing, signedArea, type Point } from './polygon.ts'
import { elevationAt, gridPoints, type Terrain } from './terrain.ts'
import { planTiles, tilePlanRect } from './tilePlan.ts'

describe('mercator', () => {
    it('puts null island in the middle of the world', () => {
        const [wx, wy] = lonLatToWorld(0, 0)
        expect(wx).toBeCloseTo(0.5, 12)
        expect(wy).toBeCloseTo(0.5, 12)
    })

    it('puts the mercator latitude limit on the top edge', () => {
        expect(lonLatToWorld(0, 85.0511287798)[1]).toBeCloseTo(0, 8)
    })

    it('round-trips', () => {
        const [lon, lat] = worldToLonLat(...lonLatToWorld(44.8271, 41.7151))
        expect(lon).toBeCloseTo(44.8271, 9)
        expect(lat).toBeCloseTo(41.7151, 9)
    })

    it('matches a published slippy-map tile number', () => {
        // OSM wiki example: Tokyo (35.6590699, 139.7006793) at zoom 18.
        const [wx, wy] = lonLatToWorld(139.7006793, 35.6590699)
        expect([Math.floor(wx * 2 ** 18), Math.floor(wy * 2 ** 18)]).toEqual([232798, 103246])
    })
})

describe('scene frame', () => {
    const bounds = { minLon: 44.79, minLat: 41.68, maxLon: 44.82, maxLat: 41.7 }
    const frame = createFrame(bounds, 3000)
    const place = (lon: number, lat: number) => worldToScene(frame, ...lonLatToWorld(lon, lat))

    it('puts east at -X and north at +Z', () => {
        const [x0, z0] = place(44.8, 41.69)
        expect(place(44.81, 41.69)[0]).toBeLessThan(x0)
        expect(place(44.8, 41.695)[1]).toBeGreaterThan(z0)
    })

    it('fits the longer side to the target size, centred', () => {
        const [x1, z1] = place(bounds.minLon, bounds.minLat)
        const [x2, z2] = place(bounds.maxLon, bounds.maxLat)
        expect(Math.max(Math.abs(x1 - x2), Math.abs(z1 - z2))).toBeCloseTo(3000, 6)
        expect(x1 + x2).toBeCloseTo(0, 6)
        expect(z1 + z2).toBeCloseTo(0, 6)
    })

    it('uses the same scale for heights as for distances on the ground', () => {
        // One degree of latitude is 111.32 km on the sphere mercator assumes.
        const metres = 0.01 * (metresPerWorldUnit(0) / 360)
        const units = place(44.8, 41.695)[1] - place(44.8, 41.685)[1]
        expect(units / metres / frame.unitsPerMetre).toBeCloseTo(1, 3)
    })
})

describe('planTiles', () => {
    it('covers the bounds', () => {
        const rect = tilePlanRect(planTiles({ minLon: 7.29, minLat: 46.92, maxLon: 7.5, maxLat: 46.99 }))
        const [west, north] = lonLatToWorld(7.29, 46.99)
        const [east, south] = lonLatToWorld(7.5, 46.92)
        expect(rect.west).toBeLessThanOrEqual(west)
        expect(rect.north).toBeLessThanOrEqual(north)
        expect(rect.east).toBeGreaterThanOrEqual(east)
        expect(rect.south).toBeGreaterThanOrEqual(south)
    })

    it('keeps the texture within GPU limits for long, thin areas', () => {
        const { columns, rows } = planTiles({ minLon: 7, minLat: 46.95, maxLon: 7.6, maxLat: 46.9501 })
        expect(Math.max(columns, rows)).toBeLessThanOrEqual(16)
        expect(columns * rows).toBeLessThanOrEqual(64)
    })
})

describe('rings', () => {
    const square: Point[] = [[0, 0], [4, 0], [4, 4], [0, 4]]

    it('measures signed area precisely at real-world coordinates', () => {
        expect(signedArea(square)).toBe(16)
        expect(signedArea(square.toReversed())).toBe(-16)
        const building = square.map(([x, y]): Point => [44.8 + x * 1e-5, 41.7 + y * 1e-5])
        expect(signedArea(building) / 16e-10).toBeCloseTo(1, 6)
    })

    it('drops repeated points and rejects outlines without area', () => {
        expect(cleanRing([[0, 0], [0, 0], [4, 0], [4, 4], [0, 0]])).toEqual([[0, 0], [4, 0], [4, 4]])
        expect(cleanRing([[0, 0], [1, 1]])).toBeNull()
        expect(cleanRing([[0, 0], [1, 1], [2, 2]])).toBeNull()
    })

    it('joins an outline split into segments of any order and direction', () => {
        const rings = assembleRings([
            [[0, 0], [4, 0]],
            [[0, 4], [4, 4]],
            [[4, 0], [4, 4]],
            [[0, 4], [0, 0]],
        ])
        expect(rings).toHaveLength(1)
        expect(rings[0]).toHaveLength(4)
        expect(Math.abs(signedArea(rings[0]))).toBe(16)
    })

    it('keeps closed rings apart and drops segments that never close', () => {
        const closed = [...square, square[0]]
        expect(assembleRings([closed, [[9, 9], [10, 9]]])).toEqual([square])
    })
})

describe('elevationAt', () => {
    const rect = { west: 0, north: 0, east: 1, south: 1 }

    it('is exact at grid points and linear across a slope', () => {
        const segments = 4
        const slope = (x: number, y: number) => 100 + 30 * x - 50 * y
        const terrain: Terrain = { rect, segments, metres: Float32Array.from(gridPoints(rect, segments), (p) => slope(...p)) }
        for (const [x, y] of [[0, 0], [1, 1], [0.25, 0.75], [0.1, 0.9], [0.61, 0.33]]) {
            expect(elevationAt(terrain, x, y)).toBeCloseTo(slope(x, y), 4)
        }
    })

    it('follows the two triangles the renderer draws, not a smooth surface', () => {
        // Only the south-east corner is raised; the split runs south-west to north-east.
        const terrain: Terrain = { rect, segments: 1, metres: Float32Array.of(0, 0, 0, 10) }
        expect(elevationAt(terrain, 0.4, 0.4)).toBe(0)
        expect(elevationAt(terrain, 0.5, 0.5)).toBe(0)
        expect(elevationAt(terrain, 0.75, 0.75)).toBeCloseTo(5, 6)
    })

    it('clamps outside the grid', () => {
        const terrain: Terrain = { rect, segments: 1, metres: Float32Array.of(1, 2, 3, 4) }
        expect(elevationAt(terrain, -5, -5)).toBe(1)
        expect(elevationAt(terrain, 5, 5)).toBe(4)
    })
})
