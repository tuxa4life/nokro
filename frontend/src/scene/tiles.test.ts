import { elevationAt, lonLatToWorld, terrainTileArea } from '@atlas/shared'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createGroundGeometry } from './groundGeometry.ts'
import { Origin } from './origin.ts'
import { distanceToTile, parentAt, selectTiles, tileKey, tilePath, tilesAround, type Tile } from './tiles.ts'

/** Area covered by a set of tiles, as a fraction of the world; fails on overlaps. */
const coverage = (tiles: Tile[]) => {
    for (const a of tiles) {
        for (const b of tiles) {
            const overlaps = a !== b && a.z <= b.z && tileKey(parentAt(b, a.z)) === tileKey(a)
            expect(overlaps, `${tileKey(a)} overlaps ${tileKey(b)}`).toBe(false)
        }
    }
    return tiles.reduce((sum, { z }) => sum + 1 / 4 ** z, 0)
}

describe('selectTiles', () => {
    const world: Tile = { z: 0, x: 0, y: 0 }
    const near = [0.3, 0.6] as const
    const options = {
        isVisible: () => true,
        needsDetail: (t: Tile) => t.z < 6 && distanceToTile(t, ...near) < 1 / 2 ** t.z,
        isReady: () => true,
    }

    it('covers everything once, finer near the visitor', () => {
        const { draw, missing } = selectTiles([world], options)
        expect(missing).toEqual([])
        expect(coverage(draw)).toBeCloseTo(1, 12)
        const zoomAt = (wx: number, wy: number) => draw.find((t) => distanceToTile(t, wx, wy) === 0)!.z
        expect(zoomAt(...near)).toBe(6)
        expect(zoomAt(0.99, 0.01)).toBeLessThan(3)
    })

    it('shows a coarser tile until all four finer ones have arrived', () => {
        const late = selectTiles([world], options).draw.find((t) => t.z === 6)!
        const { draw, missing } = selectTiles([world], { ...options, isReady: (t) => tileKey(t) !== tileKey(late) })
        expect(missing).toEqual([late])
        expect(coverage(draw)).toBeCloseTo(1, 12)
        expect(draw).toContainEqual(parentAt(late, 5))
    })

    it('asks for everything at the start, the overview included', () => {
        const { draw, missing } = selectTiles([world], { ...options, isReady: () => false })
        expect(draw).toEqual([])
        expect(missing).toContainEqual(world)
        expect(missing.some((t) => t.z === 6)).toBe(true)
    })

    it('ignores what is out of view', () => {
        const { draw, missing } = selectTiles([world], { ...options, isVisible: (t) => t.z === 0 || t.x < 2 ** (t.z - 1), isReady: () => true })
        expect(missing).toEqual([])
        expect(coverage(draw)).toBeCloseTo(0.5, 12)
    })
})

describe('tile arithmetic', () => {
    it('wraps around the date line but not over the poles', () => {
        expect(tilePath({ z: 3, x: -1, y: 2 })).toBe('3/7/2')
        expect(tilePath({ z: 3, x: 8, y: 2 })).toBe('3/0/2')
        const around = tilesAround(3, 0.01, 0.01, 0.05)
        expect(around.map((t) => [t.x, t.y])).toEqual([[-1, 0], [0, 0]])
    })
})

describe('Origin', () => {
    it('measures real metres near itself, wherever it is', () => {
        for (const [lon, lat] of [[44.8, 41.7], [25.27, 60.2], [-70.3, -53.1]]) {
            const origin = new Origin()
            origin.moveTo(...lonLatToWorld(lon, lat))
            const [x, z] = origin.toScene(...lonLatToWorld(lon + 0.01, lat + 0.01))
            expect(z).toBeCloseTo(1113.2, -1)
            expect(-x).toBeCloseTo(1113.2 * Math.cos((lat * Math.PI) / 180), -1)
            const [wx, wy] = origin.toWorld(x, z)
            expect([wx, wy].map((v) => v.toFixed(12))).toEqual(lonLatToWorld(lon + 0.01, lat + 0.01).map((v) => v.toFixed(12)))
        }
    })
})

describe('createGroundGeometry', () => {
    const area = terrainTileArea(14, 100, 200)
    const hills = Float32Array.from({ length: area.columns * area.rows }, (_, i) => 500 + 40 * Math.sin(i * 0.37) + (i % 67) * 2)
    const terrain = { ...area, metres: hills, lowest: 400, highest: 700 }

    /** Drops a ray onto the drawn triangles. */
    const drawnHeight = (geometry: THREE.BufferGeometry, u: number, v: number) => {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
        const [hit] = new THREE.Raycaster(new THREE.Vector3(u, 1e4, v), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)
        return hit.point.y
    }

    it.each([
        ['at the terrain\'s best detail', { z: 15, x: 201, y: 400 }],
        ['zoomed in further', { z: 17, x: 805, y: 1603 }],
    ])('draws exactly the ground buildings stand on, %s', (_, tile) => {
        const geometry = createGroundGeometry(tile, terrain, 10)
        for (const [u, v] of [[0.03, 0.02], [0.51, 0.27], [0.77, 0.93]]) {
            const height = elevationAt(terrain, (tile.x + u) / 2 ** tile.z, (tile.y + v) / 2 ** tile.z)
            expect(drawnHeight(geometry, u, v)).toBeCloseTo(height, 1)
        }
    })

    it('faces up and hangs a skirt from its edges', () => {
        const geometry = createGroundGeometry({ z: 14, x: 100, y: 200 }, terrain, 25)
        geometry.computeBoundingBox()
        expect(geometry.boundingBox!.min.y).toBeLessThan(Math.min(...hills))
        // Seen from above in the scene, where the tile is mirrored in x and z.
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial())
        mesh.scale.set(-1, 1, -1)
        mesh.updateMatrixWorld()
        const ray = new THREE.Raycaster(new THREE.Vector3(-0.51, 1e4, -0.53), new THREE.Vector3(0, -1, 0))
        expect(ray.intersectObject(mesh)).toHaveLength(1)
    })
})
