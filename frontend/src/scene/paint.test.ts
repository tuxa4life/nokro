import { describe, expect, it } from 'vitest'
import { readPaint } from './paint.ts'

describe('readPaint', () => {
    it('knows names and codes, however they are written', () => {
        expect(readPaint('LightGrey')).toEqual(readPaint('#d3d3d3'))
        expect(readPaint('light_grey')).toEqual(readPaint('light grey'))
        expect(readPaint('#FA0')).toEqual(readPaint('#ffaa00'))
        expect(readPaint('sand')).not.toBeNull()
    })

    it('keeps the hue but tones everything down', () => {
        const [r, g, b] = readPaint('yellow')!
        expect(r).toBe(g)
        expect(r - b).toBeGreaterThan(50)
        expect(b).toBeGreaterThan(100)
        const [black, white] = [readPaint('black')!, readPaint('white')!]
        expect(black[0]).toBeGreaterThan(80)
        expect(white[0]).toBeLessThan(240)
        expect(white[0]).toBeGreaterThan(220)
    })

    it('ignores what is no colour', () => {
        for (const text of ['', 'multicolour', '#12', '#ggg', 'red;white', 'constructor']) expect(readPaint(text)).toBeNull()
    })
})
