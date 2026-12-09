import { readFile } from 'node:fs/promises'
import { SAMPLE_KEY, type CityModel, type Ground } from '@atlas/shared'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import { boundsOf, createFrame, worldToScene, type SceneFrame } from '../geo/frame.ts'
import { lonLatToWorld } from '../geo/mercator.ts'
import type { Ring } from '../geo/polygon.ts'
import { elevationAt, type Terrain } from '../geo/terrain.ts'
import { planTiles, tilePlanRect } from '../geo/tilePlan.ts'
import { buildChunks, type SceneBuilding } from '../mesh/buildings.ts'
import {
    DEFAULT_LEVELS,
    keepCentral,
    METRES_PER_LEVEL,
    parseFootprints,
    resolveParts,
    type Footprint,
    type OsmElement,
} from '../osm/footprints.ts'
import { buildingsQuery } from '../osm/query.ts'
import { fetchTerrain } from '../providers/elevation.ts'
import { queryOverpass } from '../providers/overpass.ts'
import { formatTarget, type Target } from './target.ts'

/** Longest side of a model in scene units, whatever its real size. */
const SCENE_SIZE = 3000
/** The demo city was saved without its scale; estimated from its apartment blocks. */
const SAMPLE_UNITS_PER_METRE = 3

export interface BuildContext {
    signal: AbortSignal
    onProgress: (message: string) => void
}

const buildSample = async (): Promise<CityModel> => {
    const file = await readFile(new URL('../../data/sample-city.json', import.meta.url), 'utf8')
    const sample = JSON.parse(file) as { ring: Ring; levels?: number }[]
    const buildings = sample.map(({ ring, levels = DEFAULT_LEVELS }) => ({
        outer: ring,
        holes: [],
        base: 0,
        top: levels * METRES_PER_LEVEL * SAMPLE_UNITS_PER_METRE,
        elevation: 0,
    }))
    return { key: SAMPLE_KEY, buildingCount: buildings.length, notices: [], ...buildChunks(buildings), ground: null }
}

/** Moves the terrain so that the ground at the middle of the model is at height 0. */
const levelTerrain = (terrain: Terrain, footprints: Footprint[], frame: SceneFrame): Terrain => {
    // The data includes the sea floor. Water is no lower than the lowest
    // building beside it, or sea level where the land is higher.
    let floor = 0
    for (const { outer } of footprints) {
        floor = Math.min(floor, elevationAt(terrain, ...lonLatToWorld(...outer[0])))
    }
    const dry = { ...terrain, metres: terrain.metres.map((m) => Math.max(m, floor)) }
    const middle = elevationAt(dry, frame.centerWx, frame.centerWy)
    return { ...dry, metres: dry.metres.map((m) => m - middle) }
}

const placeBuilding = (footprint: Footprint, frame: SceneFrame, terrain: Terrain): SceneBuilding => {
    const toScene = (ring: Ring): Ring => ring.map((p) => worldToScene(frame, ...lonLatToWorld(...p)))
    // OSM heights count from the lowest ground around the building. That also
    // keeps the downhill side from hovering.
    let ground = Infinity
    for (const point of footprint.site ?? footprint.outer) {
        ground = Math.min(ground, elevationAt(terrain, ...lonLatToWorld(...point)))
    }
    return {
        outer: toScene(footprint.outer),
        holes: footprint.holes.map(toScene),
        base: footprint.base * frame.unitsPerMetre,
        top: footprint.top * frame.unitsPerMetre,
        elevation: ground * frame.unitsPerMetre,
    }
}

/** Raw map data in, finished model out. */
export const assembleModel = async (
    key: string,
    elements: OsmElement[],
    { signal, onProgress }: BuildContext,
    loadTerrain = fetchTerrain,
): Promise<CityModel> => {
    const found = resolveParts(parseFootprints(elements))
    if (found.length === 0) throw new PublicError(404, 'No buildings are mapped here yet.')

    const notices: string[] = []
    const footprints = keepCentral(found, config.maxBuildings)
    if (footprints.length < found.length) {
        const [shown, total] = [footprints.length, found.length].map((n) => n.toLocaleString('en'))
        notices.push(`Large area: showing the ${shown} most central of ${total} buildings.`)
    }

    onProgress('Fetching terrain...')
    const bounds = boundsOf(footprints.map((f) => f.outer))
    const frame = createFrame(bounds, SCENE_SIZE)
    const tiles = planTiles(bounds)
    const { terrain: raw, notice } = await loadTerrain(tiles, signal)
    if (notice) notices.push(notice)

    onProgress('Building the 3D model...')
    const terrain = levelTerrain(raw, footprints, frame)
    const rect = tilePlanRect(tiles)
    const ground: Ground = {
        center: worldToScene(frame, (rect.west + rect.east) / 2, (rect.north + rect.south) / 2),
        size: [(rect.east - rect.west) * frame.unitsPerWorld, (rect.south - rect.north) * frame.unitsPerWorld],
        segments: terrain.segments,
        heights: terrain.metres.map((m) => m * frame.unitsPerMetre),
        tiles,
    }
    const buildings = footprints.map((footprint) => placeBuilding(footprint, frame, terrain))
    return { key, buildingCount: buildings.length, notices, ...buildChunks(buildings), ground }
}

export const buildModel = async (target: Target, context: BuildContext): Promise<CityModel> => {
    if (target.type === 'sample') return buildSample()
    context.onProgress('Fetching buildings...')
    const elements = await queryOverpass(buildingsQuery(target), context)
    return assembleModel(formatTarget(target), elements, context)
}
