export type Point = [x: number, z: number]

export interface PitchedRoof {
    /** The two ends of the ridge. They coincide on a pyramid. */
    ridge: [Point, Point]
    /** Triangles of the slopes. Corners count through the outline, then the ridge's ends. */
    slopes: [number, number, number][]
    /** Upright triangles above a wall, given as its two corners and the ridge's end. */
    gables: [number, number, number][]
    /** Across the ridge. */
    width: number
}

const MIN_WIDTH = 3
const MAX_WIDTH = 18
const MAX_CORNERS = 12

const doubleArea = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])

/**
 * Lays a ridge along the middle of an outline (in metres) and slopes from it to
 * every wall. Returns null for shapes this does not cover cleanly, such as a
 * deep L. Only four-cornered buildings can have gables; others get hips.
 */
export const pitchedRoof = (ring: Point[], gabled: boolean): PitchedRoof | null => {
    const n = ring.length
    if (n < 3 || n > MAX_CORNERS) return null

    // Along the longest wall is u, across it is v.
    let [ax, az, longest, total] = [1, 0, 0, 0]
    for (const [i, a] of ring.entries()) {
        const b = ring[(i + 1) % n]
        const length = Math.hypot(b[0] - a[0], b[1] - a[1])
        if (length > longest) [ax, az, longest] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length, length]
        total += doubleArea(ring[0], a, b)
    }
    const range = (values: number[]) => [Math.min(...values), Math.max(...values)]
    let us = ring.map(([x, z]) => x * ax + z * az)
    let vs = ring.map(([x, z]) => z * ax - x * az)
    let [uMin, uMax] = range(us)
    let [vMin, vMax] = range(vs)
    if (vMax - vMin > uMax - uMin) {
        // The ridge follows the longer side of the whole, whichever wall is longest.
        ;[us, vs] = [vs, us.map((u) => -u)]
        ;[uMin, uMax, vMin, vMax] = [vMin, vMax, -uMax, -uMin]
        ;[ax, az] = [-az, ax]
    }
    const width = vMax - vMin
    if (width < MIN_WIDTH || width > MAX_WIDTH) return null

    const middle = (i: number) => (us[i] + us[(i + 1) % n]) / 2
    let first = 0
    for (let i = 1; i < n; i++) if (middle(i) < middle(first)) first = i
    const opposite = (first + 2) % 4
    const hasGables = gabled && n === 4 && [0, 1, 2, 3].every((i) => middle(i) <= middle(opposite))

    const back = (u: number, v: number): Point => [u * ax - v * az, u * az + v * ax]
    const between = (i: number): Point => {
        const [a, b] = [ring[i], ring[(i + 1) % n]]
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    }
    const across = (vMin + vMax) / 2
    const ridge: [Point, Point] = hasGables
        ? [between(first), between(opposite)]
        : [back(uMin + width / 2, across), back(uMax - width / 2, across)]
    const endOf = (i: number) =>
        hasGables ? Number(i !== first && i !== (first + 1) % 4) : Number(us[i] > (uMin + uMax) / 2)

    const points = [...ring, ...ridge]
    const slopes: PitchedRoof['slopes'] = []
    const gables: PitchedRoof['gables'] = []
    const isPyramid = Math.hypot(ridge[0][0] - ridge[1][0], ridge[0][1] - ridge[1][1]) < 0.1
    for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const [from, to] = [n + endOf(i), n + endOf(j)]
        if (hasGables && from === to) {
            gables.push([i, j, from])
            continue
        }
        slopes.push([i, j, to])
        if (from !== to && !isPyramid) slopes.push([i, to, from])
    }
    // Slopes that all face up fit together without gaps or overlaps.
    const faceUp = slopes.every(([a, b, c]) => doubleArea(points[a], points[b], points[c]) * Math.sign(total) > 0.02)
    return faceUp ? { ridge, slopes, gables, width } : null
}
