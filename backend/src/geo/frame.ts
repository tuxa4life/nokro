import type { Point } from './polygon.ts'
import { lonLatToWorld, metresPerWorldUnit } from './mercator.ts'

export interface LonLatBounds {
    minLon: number
    minLat: number
    maxLon: number
    maxLat: number
}

export const boundsOf = (rings: Iterable<Point[]>): LonLatBounds => {
    const bounds = { minLon: Infinity, minLat: Infinity, maxLon: -Infinity, maxLat: -Infinity }
    for (const ring of rings) {
        for (const [lon, lat] of ring) {
            if (lon < bounds.minLon) bounds.minLon = lon
            if (lon > bounds.maxLon) bounds.maxLon = lon
            if (lat < bounds.minLat) bounds.minLat = lat
            if (lat > bounds.maxLat) bounds.maxLat = lat
        }
    }
    return bounds
}

/** Maps world coordinates into the scene (see the frame notes in shared/model.ts). */
export interface SceneFrame {
    centerWx: number
    centerWy: number
    unitsPerWorld: number
    /** Scene units per real metre, for heights and elevations. */
    unitsPerMetre: number
}

/** Fits the bounds into a square of `targetSize` scene units around the origin. */
export const createFrame = (bounds: LonLatBounds, targetSize: number): SceneFrame => {
    const [west, north] = lonLatToWorld(bounds.minLon, bounds.maxLat)
    const [east, south] = lonLatToWorld(bounds.maxLon, bounds.minLat)
    const unitsPerWorld = targetSize / Math.max(east - west, south - north)
    const centerLat = (bounds.minLat + bounds.maxLat) / 2
    return {
        centerWx: (west + east) / 2,
        centerWy: (north + south) / 2,
        unitsPerWorld,
        unitsPerMetre: unitsPerWorld / metresPerWorldUnit(centerLat),
    }
}

export const worldToScene = (frame: SceneFrame, wx: number, wy: number): [x: number, z: number] => [
    -(wx - frame.centerWx) * frame.unitsPerWorld,
    -(wy - frame.centerWy) * frame.unitsPerWorld,
]
