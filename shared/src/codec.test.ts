import { describe, expect, it } from 'vitest'
import { areaKey, decodeModel, encodeModel, type CityModel } from './index.ts'

const model: CityModel = {
    key: 'relation-1',
    buildingCount: 2,
    notices: ['Größe: ok'], // multi-byte text must not shift the arrays
    verticalScale: 12.5,
    chunks: [
        // Odd index counts leave the next array needing padding.
        { center: [1, 2], halfSize: [3, 4], yRange: [0, 9], vertices: Int16Array.of(1, -2, 3, 32767), indices: Uint16Array.of(0, 1, 65535) },
        { center: [5, 6], halfSize: [7, 8], yRange: [-1, 2], vertices: Int16Array.of(-32767, 0, 1, 2), indices: Uint16Array.of(2) },
    ],
    ground: {
        center: [0, 0],
        size: [10, 20],
        segments: 1,
        heights: Float32Array.of(0.5, -1, 2, 3),
        tiles: { zoom: 14, xMin: 1, yMin: 2, columns: 3, rows: 4 },
    },
}

describe('model codec', () => {
    it('returns exactly what was encoded', () => {
        expect(decodeModel(encodeModel(model).buffer)).toEqual(model)
    })

    it('supports a model without ground', () => {
        expect(decodeModel(encodeModel({ ...model, ground: null }).buffer).ground).toBeNull()
    })

    it('rejects anything that is not a model', () => {
        expect(() => decodeModel(new TextEncoder().encode('<html>not a model</html>').buffer)).toThrow(/city model/)
        expect(() => decodeModel(new ArrayBuffer(0))).toThrow(/city model/)
    })

    it('asks for a reload when the format version differs', () => {
        const bytes = encodeModel(model)
        new DataView(bytes.buffer).setUint32(4, 99, true)
        expect(() => decodeModel(bytes.buffer)).toThrow(/reload/)
    })
})

describe('areaKey', () => {
    it('is stable to about a metre', () => {
        const area = { south: 41.685, west: 44.795, north: 41.7, east: 44.815 }
        expect(areaKey(area)).toBe('area-41.68500,44.79500,41.70000,44.81500')
        expect(areaKey({ ...area, south: 41.6850001 })).toBe(areaKey(area))
    })
})
