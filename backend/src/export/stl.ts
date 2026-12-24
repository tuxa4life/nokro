import type { CityModel } from '@nokro/shared'
import { exportParts } from './positions.ts'

const HEADER_BYTES = 84
const TRIANGLE_BYTES = 50

/** Binary STL, about a fifth of the size of the text variant. */
export function* toStl(model: CityModel, withTerrain: boolean): Generator<Buffer> {
    const pieces = exportParts(model, withTerrain).flatMap((part) => part.pieces)
    const header = Buffer.alloc(HEADER_BYTES)
    header.write('nokro. Map data (c) OpenStreetMap contributors (ODbL)')
    header.writeUInt32LE(pieces.reduce((n, piece) => n + piece.indices.length / 3, 0), 80)
    yield header

    for (const { positions: vertices, indices } of pieces) {
        const out = Buffer.alloc((indices.length / 3) * TRIANGLE_BYTES)
        for (let t = 0, offset = 0; t < indices.length; t += 3, offset += TRIANGLE_BYTES) {
            const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3]
            const [ux, uy, uz] = [0, 1, 2].map((k) => vertices[b + k] - vertices[a + k])
            const [vx, vy, vz] = [0, 1, 2].map((k) => vertices[c + k] - vertices[a + k])
            const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
            const length = Math.hypot(...normal) || 1
            for (let k = 0; k < 3; k++) {
                out.writeFloatLE(normal[k] / length, offset + k * 4)
                out.writeFloatLE(vertices[a + k], offset + 12 + k * 4)
                out.writeFloatLE(vertices[b + k], offset + 24 + k * 4)
                out.writeFloatLE(vertices[c + k], offset + 36 + k * 4)
            }
        }
        yield out
    }
}
