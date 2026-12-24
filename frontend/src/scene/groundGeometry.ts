import { TERRAIN_MAX_ZOOM, TERRAIN_SEGMENTS } from '@nokro/shared'
import * as THREE from 'three'
import type { TerrainTile } from './Terrain.ts'
import { parentAt, type Tile } from './tiles.ts'

// Enough for the hills to look right from the distance each tile is seen at.
const MAX_SEGMENTS = 32

/**
 * The surface of one map tile: x and z run from 0 to 1 towards the east and
 * south, y is in metres. Neighbours of different detail do not meet exactly, so
 * a skirt hangs from the edges to hide the cracks.
 */
export const createGroundGeometry = (tile: Tile, terrain: TerrainTile, skirt: number): THREE.BufferGeometry => {
    // Tiles beyond the terrain's most detailed zoom use a part of a terrain tile.
    const zoomedIn = Math.max(0, tile.z - TERRAIN_MAX_ZOOM)
    const available = TERRAIN_SEGMENTS / 2 ** zoomedIn
    const segments = Math.min(MAX_SEGMENTS, available)
    const step = available / segments
    const source = parentAt(tile, tile.z - zoomedIn)
    const firstColumn = (tile.x - source.x * 2 ** zoomedIn) * available + 1 // + 1 skips the extra point
    const firstRow = (tile.y - source.y * 2 ** zoomedIn) * available + 1

    const { metres, columns } = terrain
    const side = segments + 3 // the grid's points plus the skirt around them
    const positions = new Float32Array(side * side * 3)
    const normals = new Float32Array(side * side * 3)
    const uvs = new Float32Array(side * side * 2)
    for (let r = 0, i = 0; r < side; r++) {
        for (let c = 0; c < side; c++, i++) {
            const gridColumn = Math.min(segments, Math.max(0, c - 1))
            const gridRow = Math.min(segments, Math.max(0, r - 1))
            const isSkirt = gridColumn !== c - 1 || gridRow !== r - 1
            const at = (firstRow + gridRow * step) * columns + firstColumn + gridColumn * step
            const u = gridColumn / segments
            const v = gridRow / segments
            positions.set([u, metres[at] - (isSkirt ? skirt : 0), v], i * 3)
            uvs.set([u, v], i * 2)

            // Slope per unit of x and z, over the points on either side.
            const slopeX = ((metres[at + 1] - metres[at - 1]) / 2) * available
            const slopeZ = ((metres[at + columns] - metres[at - columns]) / 2) * available
            const length = Math.hypot(slopeX, 1, slopeZ)
            normals.set([-slopeX / length, 1 / length, -slopeZ / length], i * 3)
        }
    }

    const indices = new Uint16Array((side - 1) ** 2 * 6)
    for (let r = 0, i = 0; r < side - 1; r++) {
        for (let c = 0; c < side - 1; c++, i += 6) {
            const northWest = r * side + c
            const southWest = northWest + side
            // Split from south-west to north-east, as `elevationAt` assumes.
            indices.set([northWest, southWest, northWest + 1, southWest, southWest + 1, northWest + 1], i)
        }
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    return geometry
}
