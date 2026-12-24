import type { CityModel } from '@nokro/shared'
import { exportParts } from './positions.ts'

export function* toObj(model: CityModel, withTerrain: boolean): Generator<string> {
    yield '# nokro. Map data (c) OpenStreetMap contributors (ODbL)\n'
    let firstVertex = 1 // OBJ counts from 1, across the whole file
    for (const { name, pieces } of exportParts(model, withTerrain)) {
        yield `o ${name}\n`
        for (const { positions, indices } of pieces) {
            const lines: string[] = []
            for (let v = 0; v < positions.length; v += 3) {
                lines.push(`v ${positions[v].toFixed(3)} ${positions[v + 1].toFixed(3)} ${positions[v + 2].toFixed(3)}`)
            }
            for (let t = 0; t < indices.length; t += 3) {
                lines.push(`f ${indices[t] + firstVertex} ${indices[t + 1] + firstVertex} ${indices[t + 2] + firstVertex}`)
            }
            firstVertex += positions.length / 3
            yield `${lines.join('\n')}\n`
        }
    }
}
