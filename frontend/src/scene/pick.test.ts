import { INT16_MAX, lonLatToWorld, type MeshChunk } from '@nokro/shared'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildingAt, locateBuilding, pickBuilding } from './pick.ts'

describe('buildingAt', () => {
    it('finds the building a triangle belongs to', () => {
        const starts = Uint32Array.of(0, 36, 108)
        expect([0, 35, 36, 107, 108, 999].map((i) => buildingAt(starts, i))).toEqual([0, 0, 1, 1, 2, 2])
    })
})

describe('pickBuilding', () => {
    // Two upright walls facing the viewer, one behind the other, on a hill half as high as the scale.
    const wall = (z: number) => [[-1, 0, z], [1, 0, z], [0, 0.5, z]]
    const chunk = {
        vertices: Int16Array.from([...wall(0.5), ...wall(-0.5)].flatMap((p) => [...p, 0.5]).map((v) => v * INT16_MAX)),
        indices: Uint16Array.of(0, 1, 2, 3, 4, 5),
        buildingStarts: Uint32Array.of(0, 3),
    } as unknown as MeshChunk
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(1000, 0, 0), new THREE.Quaternion(), new THREE.Vector3(200, 100, 200))
    const from = (z: number, y: number) =>
        new THREE.Ray(new THREE.Vector3(1000, y, z), new THREE.Vector3(0, 0, -Math.sign(z)))

    it('finds the nearest one and its distance in metres', () => {
        const front = pickBuilding(chunk, matrix, from(500, 60), true)!
        expect(front.building).toBe(0)
        expect(front.distance).toBeCloseTo(400, 1)
        expect(pickBuilding(chunk, matrix, from(-500, 60), true)!.building).toBe(1)
    })

    it('knows whether buildings stand on the hills', () => {
        expect(pickBuilding(chunk, matrix, from(500, 20), true)).toBeNull()
        expect(pickBuilding(chunk, matrix, from(500, 20), false)).not.toBeNull()
    })
})

describe('locateBuilding', () => {
    it('finds a point under the roof, and how far the walls are', () => {
        // The second building: an L around the middle of its bounding box, 40 m high.
        const outline = [[0, 0], [1, 0], [1, 0.2], [0.2, 0.2], [0.2, 1], [0, 1]]
        const vertices = [0, 0.5].flatMap((y) => outline.flatMap(([x, z]) => [x, y, z, 0.9]))
        const roof = [0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5].map((i) => i + 6)
        const chunk = {
            vertices: Int16Array.from(vertices, (v) => v * INT16_MAX),
            indices: Uint16Array.from([0, 1, 2, 0, 1, 7, ...roof]),
            buildingStarts: Uint32Array.of(0, 3),
            center: [0.25, -0.25],
            halfSize: [0.05, 0.05],
        } as unknown as MeshChunk
        const { lat, lon, reach, height } = locateBuilding(chunk, 1, { z: 14, x: 10230, y: 6100 }, 80)
        expect(height).toBeCloseTo(40, 1)

        // Back into the building's own coordinates. East is -x and south is -z.
        const [wx, wy] = lonLatToWorld(lon, lat).map((w) => w * 2 ** 14)
        const [x, z] = [(10230.5 - wx - 0.25) / 0.05, (6100.5 - wy + 0.25) / 0.05]
        expect(Math.min(x, z)).toBeGreaterThan(0)
        expect(Math.min(x, z)).toBeLessThan(0.2)
        expect(Math.max(x, z)).toBeLessThan(1)
        // A tile is about 1826 m wide here.
        const furthest = Math.max(...outline.map(([a, b]) => Math.hypot(a - x, b - z)))
        expect(reach).toBeCloseTo(furthest * 0.05 * 1826, -1)
    })
})
