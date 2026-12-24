import { elevationAt, lonLatToWorld, type TerrainGrid } from '@nokro/shared'
import { worldToScene, type SceneFrame } from '../geo/frame.ts'
import type { Ring } from '../geo/polygon.ts'
import type { Building } from '../osm/footprints.ts'
import type { SceneBuilding } from './buildings.ts'

/**
 * Lowest ground around a building, in metres. OSM heights count from there, and
 * it keeps the downhill side from hovering.
 */
export const groundLevel = ({ outline }: Building, terrain: TerrainGrid): number =>
    outline.outer.reduce((low, p) => Math.min(low, elevationAt(terrain, ...lonLatToWorld(...p))), Infinity)

export const placeBuilding = ({ outline, solids }: Building, frame: SceneFrame, ground: number): SceneBuilding => {
    const toScene = (ring: Ring): Ring => ring.map((p) => worldToScene(frame, ...lonLatToWorld(...p)))
    return {
        elevation: ground * frame.unitsPerMetre,
        solids: solids.map(({ outer, holes, base, top, color = outline.color }) => ({
            outer: toScene(outer),
            holes: holes.map(toScene),
            base: base * frame.unitsPerMetre,
            top: top * frame.unitsPerMetre,
            ...(color && { color }),
        })),
    }
}
