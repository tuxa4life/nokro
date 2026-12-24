import { CORNER_STEPS, INT16_MAX, VERTEX_STRIDE, type MeshChunk } from '@nokro/shared'
import { readPaint } from './paint.ts'
import { pitchedRoof, type Point } from './roofs.ts'

/** How buildings are drawn: today's pale model, with colours, or with windows too. */
export const DETAILS = ['plain', 'colours', 'windows'] as const
export type Detail = (typeof DETAILS)[number]

export interface FacadeStyle {
    /** Metres from window to window, and from floor to floor. Stretched a little to fit each wall. */
    bay: number
    floor: number
    /** Share of a bay and a floor that is window. */
    width: number
    height: number
    walls: readonly number[]
    roofs: readonly number[]
}

export const WALL_COLORS = [
    '#eee6d6', // cream
    '#e2d2b4', // sand
    '#efece6', // warm white
    '#d5d6d5', // light grey
    '#cda490', // brick
    '#d9b49c', // rose plaster
    '#c3c0b8', // concrete
    '#b9c5cf', // blue grey
    '#e6d6ab', // pale ochre
    '#c5cfc0', // sage
]
export const ROOF_COLORS = [
    '#d3a48f', // terracotta
    '#c4988a', // old terracotta
    '#b9bec3', // slate
    '#d8d4cb', // light concrete
    '#c8c1b5', // gravel
    '#e4e4e0', // white membrane
]

// From cool to warm: a neighbourhood decides which end its buildings lean to.
// Repeating an entry makes it more common.
export const STYLES = {
    house: { bay: 3.4, floor: 3.1, width: 0.36, height: 0.46, walls: [9, 3, 2, 2, 0, 0, 8, 1, 5, 4], roofs: [4, 2, 2, 2, 1, 1, 0, 0] },
    townhouse: { bay: 2.8, floor: 3.4, width: 0.4, height: 0.56, walls: [7, 3, 2, 2, 0, 0, 8, 1, 5, 4], roofs: [5, 3, 4, 2, 2, 1, 1, 0] },
    apartments: { bay: 3.6, floor: 3, width: 0.55, height: 0.5, walls: [7, 3, 6, 3, 2, 0, 0, 1, 5], roofs: [2, 5, 3, 3, 4, 4] },
    office: { bay: 4.2, floor: 3.6, width: 0.86, height: 0.5, walls: [7, 7, 3, 3, 6, 2, 0], roofs: [5, 3, 4] },
    tower: { bay: 1.8, floor: 3.8, width: 0.88, height: 0.8, walls: [7, 7, 3, 6], roofs: [2, 3, 4] },
    hall: { bay: 9, floor: 6, width: 0.45, height: 0.2, walls: [7, 3, 3, 2, 6, 0], roofs: [2, 5, 5, 3, 4] },
} satisfies Record<string, FacadeStyle>
/** Roof colours up to here are tiles, which lie on slopes. The others are flat. */
const TILED_ROOFS = 3

export type StyleName = keyof typeof STYLES
export const STYLE_NAMES = Object.keys(STYLES) as StyleName[]

/** Guesses what a building is, as the map tiles do not say. `chance` is from 0 to 1. */
export const guessStyle = (height: number, area: number, chance: number): StyleName => {
    if (height >= 60) return chance < 0.65 ? 'tower' : 'office'
    if (height >= 26) return chance < 0.65 ? 'apartments' : 'office'
    if (area >= 2500 && height <= 14) return 'hall'
    if (area >= 900 && height <= 7) return 'hall'
    if (area < 260 && height <= 12) return 'house'
    return chance < 0.6 ? 'townhouse' : 'apartments'
}

/** The same numbers for the same building on every visit, however often it is loaded. */
const randomFrom = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
}

const pick = (options: readonly number[], place: number) =>
    options[Math.floor(Math.min(0.999, Math.max(0, place)) * options.length)]

const hash = (...values: number[]) => values.reduce((h, v) => Math.imul(h ^ v, 0x5bd1e995) ^ (h >>> 13), 0x2f6b1d)

/** Neighbourhoods per tile, each about half a kilometre wide. */
const NEIGHBOURHOODS = 3

/** From 0, cool and modern, to 1, warm and old. Changes gradually. Positions are in tiles. */
export const warmthAt = (x: number, y: number): number => {
    const [column, row] = [Math.floor(x * NEIGHBOURHOODS), Math.floor(y * NEIGHBOURHOODS)]
    const ease = (t: number) => t * t * (3 - 2 * t)
    const [u, v] = [ease(x * NEIGHBOURHOODS - column), ease(y * NEIGHBOURHOODS - row)]
    const at = (dx: number, dy: number) => randomFrom(hash(column + dx, row + dy))()
    const top = at(0, 0) * (1 - u) + at(1, 0) * u
    const bottom = at(0, 1) * (1 - u) + at(1, 1) * u
    // Averages crowd around the middle, so spread them out again, a bit to the warm side.
    return Math.min(1, Math.max(0, (top * (1 - v) + bottom * v - 0.5) * 1.5 + 0.58))
}

/** What a building looks like, as far as nobody mapped it. */
export interface ImaginedLook {
    style: StyleName
    /** Places in `WALL_COLORS` and `ROOF_COLORS`. */
    wall: number
    roof: number
    /** From 0 to 255: how bright it is. */
    tone: number
    /** From 0 to 1, for smaller differences. */
    chance: number
    /** For whatever else depends on luck. */
    random: () => number
}

/**
 * Always the same for a building, whether seen up close or as a box in the
 * skyline. That is why it depends on whole numbers: the corner of its tallest
 * part, exactly as in the vector tiles, and its height in metres. Positions are
 * in building tiles.
 */
export const imagineLook = (x: number, y: number, height: number, area: number): ImaginedLook => {
    const random = randomFrom(hash(Math.round(x * CORNER_STEPS), Math.round(y * CORNER_STEPS)))
    const warmth = warmthAt(x, y)
    const nearby = () => warmth + (random() - 0.5) * 0.75
    const style = guessStyle(Math.round(height), area, random())
    const [wall, roof] = [pick(STYLES[style].walls, nearby()), pick(STYLES[style].roofs, nearby())]
    return { style, wall, roof, tone: Math.floor(random() * 256), chance: random(), random }
}

const MAX_ROOF_AREA = 600
export const MAX_RISE_METRES = 4.5
/** Marks the style of vertices on a ridge. */
export const RIDGE = 8

/** A block ready to draw: the downloaded mesh with roofs, and what it looks like. */
export interface Facades extends Pick<MeshChunk, 'vertices' | 'indices' | 'buildingStarts'> {
    /**
     * Four normalised values per vertex. For the vertex where a wall starts: x and
     * z of the wall's other end, y of its top, and a random number. A roof's
     * vertices repeat their own x and z, which tells roofs from walls. On a ridge,
     * the third is how far it rises above the walls.
     */
    walls: Int16Array
    /** Four bytes per vertex: wall colour, roof colour, style and brightness. */
    looks: Uint8Array
    /** Four bytes per vertex: the wall's real colour, if known, and what to use it for (see `PAINTED`). */
    paints: Uint8Array
}

/** What a building's real colour is used for. The map tiles do not tell the colour of roofs. */
export const PAINTED = { nothing: 0, walls: 128, wallsAndRoof: 255 }

/**
 * Gives every building a look, and small ones a pitched roof. Relies on how the
 * backend builds walls: both triangles begin with the lower corner where the
 * wall starts, their second corner is at the wall's other end and their third is
 * at the top. A solid's vertices are its outline on the ground, then at the top.
 */
export const createFacades = (
    { vertices: downloaded, indices, buildingStarts, center, halfSize, palette, colors }: MeshChunk,
    tile: { x: number; y: number },
    tileMetres: number,
    verticalScale: number,
): Facades => {
    let count = downloaded.length / VERTEX_STRIDE
    // A ridge has two ends, and gables need their own.
    const capacity = count + 4 * buildingStarts.length
    const vertices = new Int16Array(capacity * VERTEX_STRIDE)
    vertices.set(downloaded)
    const walls = new Int16Array(capacity * 4)
    const looks = new Uint8Array(capacity * 4)
    const paints = new Uint8Array(capacity * 4)
    const colorPaints = palette.map(readPaint)
    for (let v = 0; v < count; v++) {
        walls[v * 4] = vertices[v * VERTEX_STRIDE]
        walls[v * 4 + 1] = vertices[v * VERTEX_STRIDE + 2]
    }
    const drawn: number[] = []
    const starts = new Uint32Array(buildingStarts.length)
    const metres = [(halfSize[0] * tileMetres) / INT16_MAX, (halfSize[1] * tileMetres) / INT16_MAX]

    for (let building = 0; building < buildingStarts.length; building++) {
        starts[building] = drawn.length
        const start = buildingStarts[building]
        const end = buildingStarts[building + 1] ?? indices.length
        if (start === end) continue

        let top = 0
        /** The first corner of its tallest part. */
        let peak = indices[start]
        let doubleArea = 0
        for (let i = start; i < end; i += 3) {
            const [a, b, c] = [indices[i] * VERTEX_STRIDE, indices[i + 1] * VERTEX_STRIDE, indices[i + 2] * VERTEX_STRIDE]
            if (vertices[c + 1] > top) {
                top = vertices[c + 1]
                peak = indices[i]
            }
            if (vertices[a + 1] < vertices[c + 1]) {
                const wall = indices[i] * 4
                walls[wall] = vertices[b]
                walls[wall + 1] = vertices[b + 2]
                walls[wall + 2] = vertices[c + 1]
            } else {
                doubleArea += Math.abs(
                    (vertices[b] - vertices[a]) * (vertices[c + 2] - vertices[a + 2]) -
                        (vertices[c] - vertices[a]) * (vertices[b + 2] - vertices[a + 2]),
                )
            }
        }
        // Roof and floor both count, hence a quarter.
        const area = (doubleArea / 4) * metres[0] * metres[1]
        const height = (top / INT16_MAX) * verticalScale

        // Where it stands, in tiles. East is -x and south is -z.
        const corner = peak * VERTEX_STRIDE
        const x = center[0] + (vertices[corner] / INT16_MAX) * halfSize[0]
        const z = center[1] + (vertices[corner + 2] / INT16_MAX) * halfSize[1]
        const imagined = imagineLook(tile.x + 0.5 - x, tile.y + 0.5 - z, height, area)
        const { style, random } = imagined
        const look = [imagined.wall, imagined.roof, STYLE_NAMES.indexOf(style), imagined.tone]
        const chance = Math.floor(imagined.chance * INT16_MAX)
        const first = indices[start]
        const corners = indices[start + 2] - indices[start + 1]
        // Towers and domes are mapped in parts, whose tops look odd in another colour.
        const hasParts = indices[end - 1] >= first + 2 * corners
        const painted = hasParts ? PAINTED.wallsAndRoof : PAINTED.walls
        // Written out one by one, as this runs for every corner while the visitor is flying.
        for (let i = start; i < end; i++) {
            const at = indices[i] * 4
            looks[at] = look[0]
            looks[at + 1] = look[1]
            looks[at + 2] = look[2]
            looks[at + 3] = look[3]
            walls[at + 3] = chance
            const paint = colors.length > 0 ? colorPaints[colors[indices[i]] - 1] : null
            if (!paint) continue
            paints[at] = paint[0]
            paints[at + 1] = paint[1]
            paints[at + 2] = paint[2]
            paints[at + 3] = painted
        }

        // Walls, roof and floor of one solid without courtyards. Others stay flat.
        const isSimple = end - start === 12 * corners - 12
        const isTiled = (style === 'house' || style === 'townhouse') && imagined.roof < TILED_ROOFS
        const [gabled, slope] = [random() < 0.6, 0.45 + 0.3 * random()]
        const roof =
            isSimple && isTiled && area < MAX_ROOF_AREA
                ? pitchedRoof(
                      Array.from({ length: corners }, (_, i): Point => {
                          const at = (first + i) * VERTEX_STRIDE
                          return [vertices[at] * metres[0], vertices[at + 2] * metres[1]]
                      }),
                      gabled,
                  )
                : null
        if (!roof) {
            for (let i = start; i < end; i++) drawn.push(indices[i])
            continue
        }

        const eaves = first + corners
        // Everything but the flat roof.
        for (let i = start; i < end; i += 3) if (indices[i] < eaves) drawn.push(indices[i], indices[i + 1], indices[i + 2])
        const rise = Math.min(MAX_RISE_METRES, (roof.width / 2) * slope, height * 0.5)
        /** `wallEnd`: a corner to mark the vertex as part of the wall below. */
        const addRidge = ([px, pz]: Point, wallEnd?: number): number => {
            const vertex = count++
            const at = vertex * 4
            const position = [Math.round(px / metres[0]), Math.round(pz / metres[1])]
            vertices.set([position[0], vertices[eaves * 4 + 1], position[1], vertices[eaves * 4 + 3]], at)
            walls.set(wallEnd === undefined ? position : [vertices[wallEnd * 4], vertices[wallEnd * 4 + 2]], at)
            walls[at + 2] = Math.round((rise / verticalScale) * INT16_MAX)
            walls[at + 3] = chance
            looks.set(look, at)
            looks[at + 2] += RIDGE
            paints.copyWithin(at, eaves * 4, eaves * 4 + 4)
            return vertex
        }
        const ridge = roof.ridge.map((point) => addRidge(point))
        const vertexOf = (i: number) => (i < corners ? eaves + i : ridge[i - corners])
        for (const slopeCorners of roof.slopes) drawn.push(...slopeCorners.map(vertexOf))
        for (const [a, b, top] of roof.gables) {
            drawn.push(addRidge(roof.ridge[top - corners], eaves + b), eaves + a, eaves + b)
        }
    }
    return {
        vertices: vertices.slice(0, count * VERTEX_STRIDE),
        indices: Uint16Array.from(drawn),
        buildingStarts: starts,
        walls: walls.slice(0, count * 4),
        looks: looks.slice(0, count * 4),
        paints: paints.slice(0, count * 4),
    }
}

/**
 * For browsers that take a triangle's constant values from its last corner:
 * turns every triangle so that its first corner comes last.
 */
export const firstCornersLast = (indices: Uint16Array): Uint16Array => {
    const turned = new Uint16Array(indices.length)
    for (let i = 0; i < indices.length; i += 3) {
        turned[i] = indices[i + 1]
        turned[i + 1] = indices[i + 2]
        turned[i + 2] = indices[i]
    }
    return turned
}
