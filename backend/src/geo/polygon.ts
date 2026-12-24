/** [lon, lat] in degrees, or any other planar pair. */
export type Point = readonly [number, number]

/** A closed outline. The first point is not repeated at the end. */
export type Ring = Point[]

export const samePoint = (a: Point, b: Point): boolean => a[0] === b[0] && a[1] === b[1]

/** Signed shoelace area: positive when the ring runs counter-clockwise. */
export const signedArea = (ring: Ring): number => {
    // Relative to the first point: degrees around 45 squared would otherwise
    // swamp the tiny differences between a building's corners.
    const [ox, oy] = ring[0]
    let doubled = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        doubled += (ring[j][0] - ox) * (ring[i][1] - oy) - (ring[i][0] - ox) * (ring[j][1] - oy)
    }
    return doubled / 2
}

/** Returns the ring running clockwise (negative area) or the reverse. */
export const wound = (ring: Ring, clockwise: boolean): Ring => (signedArea(ring) < 0 === clockwise ? ring : ring.toReversed())

export const pointInRing = ([x, y]: Point, ring: Ring): boolean => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]
        const [xj, yj] = ring[j]
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
}

/** Drops repeated points; null when what is left cannot enclose an area. */
export const cleanRing = (points: Point[]): Ring | null => {
    const ring = points.filter((p, i) => i === 0 || !samePoint(p, points[i - 1]))
    while (ring.length > 1 && samePoint(ring[0], ring[ring.length - 1])) ring.pop()
    return ring.length >= 3 && signedArea(ring) !== 0 ? ring : null
}

/**
 * Joins line segments end to end into closed rings. OSM often splits one
 * outline across several ways, in any order and direction. Leftovers that never
 * close are dropped: they are not outlines.
 */
export const assembleRings = (segments: Point[][]): Ring[] => {
    const isClosed = (s: Point[]) => s.length > 3 && samePoint(s[0], s[s.length - 1])
    const chains = segments.filter(isClosed)
    const open = segments.filter((s) => s.length > 1 && !isClosed(s))

    while (open.length > 0) {
        const chain = [...open.pop()!]
        while (!isClosed(chain)) {
            const end = chain[chain.length - 1]
            const next = open.findIndex((s) => samePoint(s[0], end) || samePoint(s[s.length - 1], end))
            if (next === -1) break
            const [segment] = open.splice(next, 1)
            chain.push(...(samePoint(segment[0], end) ? segment : segment.toReversed()).slice(1))
        }
        if (isClosed(chain)) chains.push(chain)
    }

    return chains.map(cleanRing).filter((ring) => ring !== null)
}
