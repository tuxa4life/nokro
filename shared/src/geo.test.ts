import { describe, expect, it } from 'vitest'
import { boundsOfCircle, circleWithin, elevationAt, lonLatToWorld, packHeights, terrainTileArea, unpackHeights, worldToLonLat, type TerrainGrid } from './index.ts'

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

describe('circles', () => {
    it('survive a trip through their bounds', () => {
        const circle = { wx: 0.62, wy: 0.37, radius: 0.0001 }
        const back = circleWithin(boundsOfCircle(circle))
        for (const key of ['wx', 'wy', 'radius'] as const) expect(back[key]).toBeCloseTo(circle[key], 12)
    })

    it('fit the shorter side', () => {
        const { radius } = circleWithin({ south: -1, north: 1, west: -5, east: 5 })
        expect(radius).toBeCloseTo(1 / 360, 5)
    })
})

describe('elevationAt', () => {
    const grid = (metres: number[], columns = 2): TerrainGrid => ({
        level: 1,
        column: 0,
        row: 0,
        columns,
        rows: metres.length / columns,
        metres: Float32Array.from(metres),
    })

    it('is exact at grid points and linear across a slope', () => {
        const slope = (wx: number, wy: number) => 100 + 30 * wx - 50 * wy
        const area = { level: 3, column: 2, row: 1, columns: 5, rows: 4 }
        const metres = Float32Array.from({ length: 20 }, (_, i) => slope((2 + (i % 5)) / 8, (1 + Math.floor(i / 5)) / 8))
        for (const [x, y] of [[0.25, 0.125], [0.75, 0.5], [0.3, 0.45], [0.61, 0.33]]) {
            expect(elevationAt({ ...area, metres }, x, y)).toBeCloseTo(slope(x, y), 4)
        }
    })

    it('follows the two triangles the ground is drawn with, not a smooth surface', () => {
        // Only the south-east corner is raised; the split runs south-west to north-east.
        const terrain = grid([0, 0, 0, 10])
        expect(elevationAt(terrain, 0.2, 0.2)).toBe(0)
        expect(elevationAt(terrain, 0.25, 0.25)).toBe(0)
        expect(elevationAt(terrain, 0.375, 0.375)).toBeCloseTo(5, 6)
    })

    it('clamps outside the grid', () => {
        expect(elevationAt(grid([1, 2, 3, 4]), -5, -5)).toBe(1)
        expect(elevationAt(grid([1, 2, 3, 4]), 5, 5)).toBe(4)
    })
})

describe('terrain tiles', () => {
    it('have the same points along a shared edge', () => {
        const [west, east] = [terrainTileArea(14, 100, 50), terrainTileArea(14, 101, 50)]
        // The last tile point of one (before its extra point) is the first of the other.
        expect(west.column + west.columns - 2).toBe(east.column + 1)
    })

    it('keep heights to 10 cm', () => {
        const metres = Float32Array.of(0, 437.33, 8848.86)
        const sent = unpackHeights(packHeights(metres))
        for (const [i, m] of metres.entries()) expect(Math.abs(sent[i] - m)).toBeLessThanOrEqual(0.101)
    })
})
