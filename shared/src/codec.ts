import type { CityModel, Ground, MeshChunk } from './model.ts'

// Binary layout (little-endian):
//   u32 magic, u32 version, u32 header length, header JSON, then the arrays.
// The header describes everything except the arrays, which it locates by
// offset. Each array starts on a 4-byte boundary, so decoding only creates
// views on the download and copies nothing.

const MAGIC = 0x4d443341 // "A3DM"
export const MODEL_FORMAT_VERSION = 1
const PREFIX_BYTES = 12

type ChunkHeader = Omit<MeshChunk, 'vertices' | 'indices'> & {
    vertices: [offset: number, length: number]
    indices: [offset: number, length: number]
}
type GroundHeader = Omit<Ground, 'heights'> & { heights: [offset: number, length: number] }
type ModelHeader = Omit<CityModel, 'chunks' | 'ground'> & {
    chunks: ChunkHeader[]
    ground: GroundHeader | null
}

const align4 = (n: number) => (n + 3) & ~3

export const encodeModel = (model: CityModel): Uint8Array<ArrayBuffer> => {
    const arrays: { offset: number; data: Int16Array | Uint16Array | Float32Array }[] = []
    let bodyLength = 0
    const place = (data: Int16Array | Uint16Array | Float32Array): [number, number] => {
        const offset = bodyLength
        arrays.push({ offset, data })
        bodyLength = align4(offset + data.byteLength)
        return [offset, data.length]
    }

    const header: ModelHeader = {
        ...model,
        chunks: model.chunks.map((chunk) => ({
            ...chunk,
            vertices: place(chunk.vertices),
            indices: place(chunk.indices),
        })),
        ground: model.ground && { ...model.ground, heights: place(model.ground.heights) },
    }

    const headerBytes = new TextEncoder().encode(JSON.stringify(header))
    const bodyStart = align4(PREFIX_BYTES + headerBytes.length)
    const out = new Uint8Array(bodyStart + bodyLength)
    const view = new DataView(out.buffer)
    view.setUint32(0, MAGIC, true)
    view.setUint32(4, MODEL_FORMAT_VERSION, true)
    view.setUint32(8, headerBytes.length, true)
    out.set(headerBytes, PREFIX_BYTES)
    for (const { offset, data } of arrays) {
        out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), bodyStart + offset)
    }
    return out
}

export const decodeModel = (buffer: ArrayBuffer): CityModel => {
    const view = new DataView(buffer)
    if (buffer.byteLength < PREFIX_BYTES || view.getUint32(0, true) !== MAGIC) {
        throw new Error('The server did not return a city model.')
    }
    const version = view.getUint32(4, true)
    if (version !== MODEL_FORMAT_VERSION) {
        throw new Error('The app is out of date. Please reload the page.')
    }

    const headerLength = view.getUint32(8, true)
    const headerBytes = new Uint8Array(buffer, PREFIX_BYTES, headerLength)
    const header = JSON.parse(new TextDecoder().decode(headerBytes)) as ModelHeader
    const bodyStart = align4(PREFIX_BYTES + headerLength)

    return {
        ...header,
        chunks: header.chunks.map((chunk) => ({
            ...chunk,
            vertices: new Int16Array(buffer, bodyStart + chunk.vertices[0], chunk.vertices[1]),
            indices: new Uint16Array(buffer, bodyStart + chunk.indices[0], chunk.indices[1]),
        })),
        ground: header.ground && {
            ...header.ground,
            heights: new Float32Array(buffer, bodyStart + header.ground.heights[0], header.ground.heights[1]),
        },
    }
}
