import type { CityModel } from '@atlas/shared'
import { exportPositions } from './positions.ts'

export function* toObj(model: CityModel, elevated: boolean): Generator<string> {
    yield '# Atlas3D. Map data (c) OpenStreetMap contributors (ODbL)\no city\n'
    const positions = exportPositions(model, elevated)
    let firstVertex = 1 // OBJ counts from 1, across the whole file
    for (const [i, { indices }] of model.chunks.entries()) {
        const vertices = positions[i]
        const lines: string[] = []
        for (let v = 0; v < vertices.length; v += 3) {
            lines.push(`v ${vertices[v].toFixed(3)} ${vertices[v + 1].toFixed(3)} ${vertices[v + 2].toFixed(3)}`)
        }
        for (let t = 0; t < indices.length; t += 3) {
            lines.push(`f ${indices[t] + firstVertex} ${indices[t + 1] + firstVertex} ${indices[t + 2] + firstVertex}`)
        }
        firstVertex += vertices.length / 3
        yield `${lines.join('\n')}\n`
    }
}
