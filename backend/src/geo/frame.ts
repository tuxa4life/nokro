import { BUILDING_ZOOM, lonLatToWorld, metresPerWorldUnit, type GeoBounds } from '@nokro/shared'
import type { Point } from './polygon.ts'

export const boundsOf = (rings: Iterable<Point[]>): GeoBounds => {
    const bounds = { south: Infinity, west: Infinity, north: -Infinity, east: -Infinity }
    for (const ring of rings) {
        for (const [lon, lat] of ring) {
            if (lon < bounds.west) bounds.west = lon
            if (lon > bounds.east) bounds.east = lon
            if (lat < bounds.south) bounds.south = lat
            if (lat > bounds.north) bounds.north = lat
        }
    }
    return bounds
}

/** The box reaching `metres` from a point in every direction. */
export const boundsAround = (lat: number, lon: number, metres: number): GeoBounds => {
    const metresPerDegree = metresPerWorldUnit(0) / 360
    const north = metres / metresPerDegree
    const east = north / Math.cos((lat * Math.PI) / 180)
    return { south: lat - north, west: lon - east, north: lat + north, east: lon + east }
}

/** Maps world coordinates into a scene (see the frame notes in shared/model.ts). */
export interface SceneFrame {
    centerWx: number
    centerWy: number
    unitsPerWorld: number
    /** Scene units per real metre, for heights and elevations. */
    unitsPerMetre: number
}

/** Fits the bounds into a square of `targetSize` scene units around the origin. */
export const createFrame = (bounds: GeoBounds, targetSize: number): SceneFrame => {
    const [west, north] = lonLatToWorld(bounds.west, bounds.north)
    const [east, south] = lonLatToWorld(bounds.east, bounds.south)
    const unitsPerWorld = targetSize / Math.max(east - west, south - north)
    return {
        centerWx: (west + east) / 2,
        centerWy: (north + south) / 2,
        unitsPerWorld,
        unitsPerMetre: unitsPerWorld / metresPerWorldUnit((bounds.south + bounds.north) / 2),
    }
}

/** Centred on a building tile, with x and z in tile widths and y in metres. */
export const tileFrame = (x: number, y: number): SceneFrame => {
    const unitsPerWorld = 2 ** BUILDING_ZOOM
    return { centerWx: (x + 0.5) / unitsPerWorld, centerWy: (y + 0.5) / unitsPerWorld, unitsPerWorld, unitsPerMetre: 1 }
}

export const worldToScene = (frame: SceneFrame, wx: number, wy: number): [x: number, z: number] => [
    -(wx - frame.centerWx) * frame.unitsPerWorld,
    -(wy - frame.centerWy) * frame.unitsPerWorld,
]
