import { Color } from 'three'

const NAMES = new Map<string, string | number>([
    ...Object.entries(Color.NAMES),
    // People use these in OpenStreetMap, but the web does not know them.
    ['brick', '#b5694d'],
    ['cream', '#f3e7c9'],
    ['ochre', '#cc9a4a'],
    ['sand', '#d9c39a'],
    ['terracotta', '#c8714f'],
])

/**
 * Turns a colour from OpenStreetMap into paint: red, green and blue from 0 to
 * 255. Returns null for what is no colour. Most are plain "yellow" or "black",
 * hardly what the wall looks like in daylight, so all are toned down to go with
 * the imagined ones.
 */
export const readPaint = (text: string): [r: number, g: number, b: number] | null => {
    const name = text.toLowerCase().replace(/[\s_-]/g, '')
    const known = NAMES.get(name)
    if (known === undefined && !/^#([\da-f]{3}|[\da-f]{6})$/.test(name)) return null

    const color = new Color(known ?? name)
    const { h, s, l } = color.getHSL({ h: 0, s: 0, l: 0 }, 'srgb')
    color.setHSL(h, Math.min(0.42, s * 0.8), 0.34 + 0.56 * l, 'srgb')
    const { r, g, b } = color.getRGB({ r: 0, g: 0, b: 0 }, 'srgb')
    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)]
}
