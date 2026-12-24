import type { ChunkedMesh, CityModel, MeshChunk } from './model.ts'

// Binary layout (little-endian):
//   u32 magic, u32 version, u32 header length, header JSON, then the arrays.
// The header describes everything except the arrays, which it locates by
// offset. Each array starts on a 4-byte boundary, so decoding only creates
// views on the download and copies nothing.

const MAGIC = 0x4d443341 // "A3DM"
export const MODEL_FORMAT_VERSION = 5
const PREFIX_BYTES = 12

const ARRAY_TYPES = {
    vertices: Int16Array,
    indices: Uint16Array,
    buildingStarts: Uint32Array,
    colors: Uint8Array,
}
type ArrayName = keyof typeof ARRAY_TYPES
const ARRAY_NAMES = Object.keys(ARRAY_TYPES) as ArrayName[]

type ChunkHeader = Omit<MeshChunk, ArrayName> & { arrays: Record<ArrayName, [offset: number, length: number]> }
type MeshHeader = Omit<ChunkedMesh, 'chunks'> & { chunks: ChunkHeader[] }
type ModelHeader = Omit<CityModel, 'chunks' | 'terrain'> & MeshHeader & { terrain?: MeshHeader }

const align = (n: number) => (n + 3) & ~3

export const encodeModel = (model: CityModel): Uint8Array<ArrayBuffer> => {
    const placed: { offset: number; data: MeshChunk[ArrayName] }[] = []
    let bodyLength = 0
    const place = ({ center, halfSize, yRange, palette, ...data }: MeshChunk): ChunkHeader => {
        const arrays = {} as ChunkHeader['arrays']
        for (const name of ARRAY_NAMES) {
            placed.push({ offset: bodyLength, data: data[name] })
            arrays[name] = [bodyLength, data[name].length]
            bodyLength = align(bodyLength + data[name].byteLength)
        }
        return { center, halfSize, yRange, palette, arrays }
    }
    const { terrain } = model
    const header: ModelHeader = {
        ...model,
        chunks: model.chunks.map(place),
        terrain: terrain && { ...terrain, chunks: terrain.chunks.map(place) },
    }

    const headerBytes = new TextEncoder().encode(JSON.stringify(header))
    const bodyStart = align(PREFIX_BYTES + headerBytes.length)
    const out = new Uint8Array(bodyStart + bodyLength)
    const view = new DataView(out.buffer)
    view.setUint32(0, MAGIC, true)
    view.setUint32(4, MODEL_FORMAT_VERSION, true)
    view.setUint32(8, headerBytes.length, true)
    out.set(headerBytes, PREFIX_BYTES)
    for (const { offset, data } of placed) {
        out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), bodyStart + offset)
    }
    return out
}

export const decodeModel = (buffer: ArrayBuffer): CityModel => {
    const view = new DataView(buffer)
    if (buffer.byteLength < PREFIX_BYTES || view.getUint32(0, true) !== MAGIC) {
        throw new Error('The server did not return a city model.')
    }
    if (view.getUint32(4, true) !== MODEL_FORMAT_VERSION) {
        throw new Error('The app is out of date. Please reload the page.')
    }
    const headerLength = view.getUint32(8, true)
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, PREFIX_BYTES, headerLength))) as ModelHeader
    const bodyStart = align(PREFIX_BYTES + headerLength)

    const locate = ({ arrays, ...chunk }: ChunkHeader): MeshChunk => {
        const read = (name: ArrayName) => new ARRAY_TYPES[name](buffer, bodyStart + arrays[name][0], arrays[name][1])
        return { ...chunk, ...Object.fromEntries(ARRAY_NAMES.map((name) => [name, read(name)])) } as MeshChunk
    }
    const { terrain, ...city } = header
    return {
        ...city,
        chunks: city.chunks.map(locate),
        ...(terrain && { terrain: { ...terrain, chunks: terrain.chunks.map(locate) } }),
    }
}
