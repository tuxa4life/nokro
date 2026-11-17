import type { WorldRect } from './tilePlan.ts'

/** Elevations in metres on a regular grid over a world-space rectangle. */
export interface Terrain {
    rect: WorldRect
    /** The grid is segments x segments cells. */
    segments: number
    /** (segments + 1)^2 values, row by row from the north-west corner. */
    metres: Float32Array
}

export const flatTerrain = (rect: WorldRect): Terrain => ({ rect, segments: 1, metres: new Float32Array(4) })

/** World position of every grid point, in storage order. */
export const gridPoints = (rect: WorldRect, segments: number): [wx: number, wy: number][] => {
    const points: [number, number][] = []
    for (let row = 0; row <= segments; row++) {
        for (let column = 0; column <= segments; column++) {
            points.push([
                rect.west + ((rect.east - rect.west) * column) / segments,
                rect.north + ((rect.south - rect.north) * row) / segments,
            ])
        }
    }
    return points
}

/**
 * Elevation at a world position. Interpolates over the same two triangles per
 * cell that THREE.PlaneGeometry draws (split from south-west to north-east), so
 * a building placed at this height sits exactly on the rendered ground.
 */
export const elevationAt = ({ rect, segments, metres }: Terrain, wx: number, wy: number): number => {
    const gx = Math.min(segments, Math.max(0, ((wx - rect.west) / (rect.east - rect.west)) * segments))
    const gy = Math.min(segments, Math.max(0, ((wy - rect.north) / (rect.south - rect.north)) * segments))
    const column = Math.min(segments - 1, Math.floor(gx))
    const row = Math.min(segments - 1, Math.floor(gy))
    const u = gx - column
    const v = gy - row

    const index = row * (segments + 1) + column
    const northEast = metres[index + 1]
    const southWest = metres[index + segments + 1]
    if (u + v <= 1) {
        const northWest = metres[index]
        return northWest + u * (northEast - northWest) + v * (southWest - northWest)
    }
    const southEast = metres[index + segments + 2]
    return southEast + (1 - u) * (southWest - southEast) + (1 - v) * (northEast - southEast)
}
