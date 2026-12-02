import type { CityModel } from '@atlas/shared'
import { exportPositions } from './positions.ts'

const ARRAY_BUFFER = 34962
const ELEMENT_ARRAY_BUFFER = 34963
const FLOAT = 5126
const UNSIGNED_SHORT = 5123
// #E8E8E8, which glTF stores as a linear value.
const BUILDING_COLOR = [0.807, 0.807, 0.807, 1]

/** Self-contained glTF 2.0. Normals are left out, which means flat shading. */
export function* toGltf(model: CityModel, elevated: boolean): Generator<string> {
    const buffers: Buffer[] = []
    const bufferViews: object[] = []
    const accessors: object[] = []
    let byteOffset = 0
    const addView = (data: Float32Array | Uint16Array, target: number): number => {
        const padding = (4 - (data.byteLength % 4)) % 4
        buffers.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength), Buffer.alloc(padding))
        bufferViews.push({ buffer: 0, byteOffset, byteLength: data.byteLength, target })
        byteOffset += data.byteLength + padding
        return bufferViews.length - 1
    }

    const primitives = exportPositions(model, elevated).map((positions, i) => {
        const { indices } = model.chunks[i]
        const min = [Infinity, Infinity, Infinity]
        const max = [-Infinity, -Infinity, -Infinity]
        for (let j = 0; j < positions.length; j++) {
            min[j % 3] = Math.min(min[j % 3], positions[j])
            max[j % 3] = Math.max(max[j % 3], positions[j])
        }
        accessors.push(
            { bufferView: addView(positions, ARRAY_BUFFER), componentType: FLOAT, count: positions.length / 3, type: 'VEC3', min, max },
            { bufferView: addView(indices, ELEMENT_ARRAY_BUFFER), componentType: UNSIGNED_SHORT, count: indices.length, type: 'SCALAR' },
        )
        return { attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, material: 0 }
    })

    const document = {
        asset: { version: '2.0', generator: 'Atlas3D', copyright: 'Map data © OpenStreetMap contributors (ODbL)' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0, name: 'city' }],
        meshes: [{ primitives }],
        materials: [{ pbrMetallicRoughness: { baseColorFactor: BUILDING_COLOR, metallicFactor: 0, roughnessFactor: 1 } }],
        accessors,
        bufferViews,
    }
    yield `${JSON.stringify(document).slice(0, -1)},"buffers":[{"byteLength":${byteOffset},"uri":"data:application/octet-stream;base64,`
    yield Buffer.concat(buffers).toString('base64')
    yield '"}]}'
}
