import type { CityModel, ExportFormat } from '@atlas/shared'
import { toGltf } from './gltf.ts'
import { toObj } from './obj.ts'
import { toStl } from './stl.ts'

/** Writes the buildings of a model, piece by piece, in one of the export formats. */
export const EXPORTERS: Record<
    ExportFormat,
    { contentType: string; write: (model: CityModel, elevated: boolean) => Iterable<Buffer | string> }
> = {
    gltf: { contentType: 'model/gltf+json', write: toGltf },
    stl: { contentType: 'model/stl', write: toStl },
    obj: { contentType: 'model/obj', write: toObj },
}
