import { setImmediate } from 'node:timers/promises'
import {
    BUILDING_BLOCKS,
    BUILDING_ZOOM,
    CORNER_STEPS,
    lonLatToWorld,
    metresPerWorldUnit,
    SKYLINE_SPAN,
    worldToLonLat,
    type Skyline,
    type SkylineBox,
    type TerrainGrid,
} from '@nokro/shared'
import { signedArea, wound, type Point, type Ring } from '../geo/polygon.ts'
import { groundLevel } from '../mesh/place.ts'
import { groupBuildings, type Footprint } from '../osm/footprints.ts'

const TALL_METRES = 30
/** Lower ones are seen from afar only if they are very large. */
export const LOWEST_TOP = 15
const LARGE_SQUARE_METRES = 4000
/** What shows less than this from the side is smaller than a pixel. */
const MIN_FACE_SQUARE_METRES = 200
/** Sides to try when fitting a box around an outline. */
const MAX_SIDES = 40

const STEPS_AROUND_GLOBE = 2 ** BUILDING_ZOOM * CORNER_STEPS

/** The range of points along a direction. */
const spanAlong = (ring: Ring, [dx, dy]: Point): [low: number, high: number] => {
    let [low, high] = [Infinity, -Infinity]
    for (const [x, y] of ring) {
        const along = x * dx + y * dy
        if (along < low) low = along
        if (along > high) high = along
    }
    return [low, high]
}

/** The tightest box around an outline, made smaller until it covers as much ground as the outline does. */
export const boxAround = (ring: Ring): { middle: Point; width: number; depth: number; angle: number } => {
    const sides = ring
        .map((a, i): Point => {
            const b = ring[(i + 1) % ring.length]
            return [b[0] - a[0], b[1] - a[1]]
        })
        .sort((a, b) => Math.hypot(...b) - Math.hypot(...a))
        .slice(0, MAX_SIDES)
    let best = { middle: ring[0], width: Infinity, depth: Infinity, angle: 0 }
    for (const [x, y] of sides) {
        const length = Math.hypot(x, y)
        if (length === 0) continue
        const [cos, sin] = [x / length, y / length]
        const [left, right] = spanAlong(ring, [cos, sin])
        const [near, far] = spanAlong(ring, [-sin, cos])
        const [width, depth] = [right - left, far - near]
        if (width * depth >= best.width * best.depth) continue
        const [along, across] = [(left + right) / 2, (near + far) / 2]
        best = { middle: [along * cos - across * sin, along * sin + across * cos], width, depth, angle: Math.atan2(y, x) }
    }
    const filled = Math.sqrt(Math.abs(signedArea(ring)) / (best.width * best.depth))
    return { ...best, width: best.width * filled, depth: best.depth * filled }
}

/** The buildings of one building tile that can be seen from afar. */
export interface SkylineSource {
    x: number
    y: number
    footprints: Footprint[]
}

/** Picks out what can be seen from afar in the building tiles that make up a skyline tile. */
export const createSkyline = async (sources: SkylineSource[], terrain: TerrainGrid): Promise<Skyline> => {
    const palette: string[] = []
    const colorOf = (color: string | undefined): number => {
        if (!color) return 0
        const known = palette.indexOf(color)
        return known === -1 ? palette.push(color) : known + 1
    }

    const boxes: SkylineBox[] = []
    for (const { x, y, footprints } of sources) {
        await setImmediate() // a big city takes a second, and other visitors are waiting
        const metresPerStep = metresPerWorldUnit(worldToLonLat(0.5, (y + 0.5) / 2 ** BUILDING_ZOOM)[1]) / STEPS_AROUND_GLOBE
        const toSteps = (ring: Ring): Ring =>
            ring.map(([lon, lat]) => {
                const [wx, wy] = lonLatToWorld(lon, lat)
                return [wx * STEPS_AROUND_GLOBE - x * CORNER_STEPS, wy * STEPS_AROUND_GLOBE - y * CORNER_STEPS]
            })
        const [column, row] = [x % SKYLINE_SPAN, y % SKYLINE_SPAN]

        for (const building of groupBuildings(footprints)) {
            const { outline, solids } = building
            const whole = toSteps(outline.outer)
            const middle = ([low, high]: [number, number]) => (low + high) / 2 / CORNER_STEPS
            const [u, v] = [middle(spanAlong(whole, [1, 0])), middle(spanAlong(whole, [0, 1]))]
            // Tiles overlap, so a neighbour has this one too.
            if (u < 0 || u >= 1 || v < 0 || v >= 1) continue

            // An outline is as high as its highest part, so as a box it would hide the shape of a tower.
            const parts = solids.length > 1 ? solids.filter((solid) => solid !== outline) : solids
            const tallest = parts.reduce((a, b) => (b.top > a.top ? b : a))
            // The same corner that the browser goes by once it has the real building (see facades.ts).
            const corner = wound(toSteps(tallest.outer), true)[0].map(Math.round)
            let elevation: number | undefined
            for (const { outer, base, top, color = outline.color } of parts) {
                if (top < LOWEST_TOP) continue
                const ring = toSteps(outer)
                if (top < TALL_METRES && Math.abs(signedArea(ring)) * metresPerStep ** 2 < LARGE_SQUARE_METRES) continue
                const box = boxAround(ring)
                const [width, depth] = [box.width * metresPerStep, box.depth * metresPerStep]
                if (Math.max(width, depth) * (top - base) < MIN_FACE_SQUARE_METRES) continue
                elevation ??= groundLevel(building, terrain)
                boxes.push([
                    column * CORNER_STEPS + corner[0],
                    row * CORNER_STEPS + corner[1],
                    Math.round(box.middle[0]) - corner[0],
                    Math.round(box.middle[1]) - corner[1],
                    column * BUILDING_BLOCKS + Math.floor(u * BUILDING_BLOCKS),
                    row * BUILDING_BLOCKS + Math.floor(v * BUILDING_BLOCKS),
                    Math.round(elevation),
                    Math.round(base),
                    Math.round(top),
                    Math.round(tallest.top),
                    Math.max(1, Math.round(width)),
                    Math.max(1, Math.round(depth)),
                    (Math.round((box.angle * 180) / Math.PI) + 360) % 180,
                    colorOf(color),
                ])
            }
        }
    }
    return { palette, boxes }
}
