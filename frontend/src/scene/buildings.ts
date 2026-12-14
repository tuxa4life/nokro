import { VERTEX_STRIDE, type CityModel } from '@atlas/shared'
import * as THREE from 'three'

/**
 * One mesh per chunk, straight from the downloaded arrays. The coordinates stay
 * 16-bit on the GPU (8 bytes per vertex) and the mesh's scale and position turn
 * them back into scene units.
 */
export const createBuildings = (model: CityModel, material: THREE.Material): THREE.Mesh[] =>
    model.chunks.map(({ center, halfSize, yRange, vertices, indices }) => {
        const buffer = new THREE.InterleavedBuffer(vertices, VERTEX_STRIDE)
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0, true))
        geometry.setAttribute('aElevation', new THREE.InterleavedBufferAttribute(buffer, 1, 3, true))
        geometry.setIndex(new THREE.BufferAttribute(indices, 1))

        const mesh = new THREE.Mesh(geometry, material)
        mesh.position.set(center[0], 0, center[1])
        mesh.scale.set(halfSize[0], model.verticalScale, halfSize[1])

        // Three.js cannot see the shader's elevation, so state the real bounds,
        // used to skip chunks outside the view. It multiplies the radius by the
        // largest scale, hence the division.
        const [low, high] = yRange
        geometry.boundingSphere = new THREE.Sphere(
            new THREE.Vector3(0, (low + high) / 2 / model.verticalScale, 0),
            Math.hypot(halfSize[0], halfSize[1], (high - low) / 2) / Math.max(...mesh.scale.toArray()),
        )
        return mesh
    })
