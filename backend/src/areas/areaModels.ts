import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import {
    circleWithin,
    decodeModel,
    encodeModel,
    lonLatToWorld,
    MODEL_FORMAT_VERSION,
    TERRAIN_MAX_LEVEL,
    type CityModel,
    type GeoBounds,
    type GridArea,
} from '@nokro/shared'
import type { BuildCache, BuildContext } from '../cache/buildCache.ts'
import { Turns } from '../cache/turns.ts'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import { createFrame } from '../geo/frame.ts'
import { buildChunks } from '../mesh/buildings.ts'
import { groundLevel, placeBuilding } from '../mesh/place.ts'
import { buildTerrain } from '../mesh/terrain.ts'
import { groupBuildings, keepCentral, parseFootprints } from '../osm/footprints.ts'
import { buildingsQuery } from '../osm/query.ts'
import type { TerrainSource } from '../providers/elevation.ts'
import { queryOverpass } from '../providers/overpass.ts'
import { parseAreaKey } from './areaKey.ts'
import { groundUnder, touchesCircle, type Area } from './ground.ts'

const compress = promisify(gzip)
const decompress = promisify(gunzip)

/** Raise when models of the same format get different contents, so that none are read from an older cache. */
const CONTENT_VERSION = 2
/** Longest side of an exported model in its own units, whatever its real size. */
const EXPORT_SIZE = 3000
/** Ground below the lowest point of the terrain: 3 mm when printed 15 cm wide. */
const TERRAIN_THICKNESS = EXPORT_SIZE / 50
const QUERY_TIMEOUT_SECONDS = 180
const MAX_TERRAIN_POINTS = 512

/** Terrain over the bounds, as detailed as it gets within the limit. */
const terrainArea = (bounds: GeoBounds): GridArea => {
    const [west, north] = lonLatToWorld(bounds.west, bounds.north)
    const [east, south] = lonLatToWorld(bounds.east, bounds.south)
    const detail = Math.floor(Math.log2((MAX_TERRAIN_POINTS - 3) / Math.max(east - west, south - north)))
    const level = Math.min(TERRAIN_MAX_LEVEL, detail)
    const column = Math.floor(west * 2 ** level)
    const row = Math.floor(north * 2 ** level)
    return {
        level,
        column,
        row,
        columns: Math.ceil(east * 2 ** level) - column + 1,
        rows: Math.ceil(south * 2 ** level) - row + 1,
    }
}

/** Models of hand-drawn areas, for export. */
export class AreaModels {
    readonly #cache: BuildCache
    readonly #terrain: TerrainSource
    readonly #turns = new Turns(config.maxExports)

    constructor(cache: BuildCache, terrain: TerrainSource) {
        this.#cache = cache
        this.#terrain = terrain
    }

    async get(name: string, context: BuildContext): Promise<CityModel> {
        const { key, ...area } = parseAreaKey(name)
        const path = `areas/v${MODEL_FORMAT_VERSION}.${CONTENT_VERSION}/${key}`
        const file = await this.#cache.get(path, context, (buildContext) =>
            this.#turns.take(
                buildContext.signal,
                () => buildContext.onProgress('Waiting for other exports to finish...'),
                async () => compress(encodeModel(await this.build(area, buildContext))),
            ),
        )
        return decodeModel(new Uint8Array(await decompress(file)).buffer)
    }

    async build(area: Area, context: BuildContext): Promise<CityModel> {
        context.onProgress('Fetching buildings...')
        const elements = await queryOverpass(buildingsQuery(area.bounds, QUERY_TIMEOUT_SECONDS), context)
        const inBox = groupBuildings(parseFootprints(elements))
        const circle = circleWithin(area.bounds)
        const found = area.circle ? inBox.filter((b) => touchesCircle(b.outline.outer, circle)) : inBox
        if (found.length === 0) throw new PublicError(404, 'No buildings are mapped here yet.')

        const notices: string[] = []
        const buildings = keepCentral(found, config.maxBuildings)
        if (buildings.length < found.length) {
            const [kept, total] = [buildings.length, found.length].map((n) => n.toLocaleString('en'))
            notices.push(`Large area: the file has the ${kept} most central of ${total} buildings.`)
        }

        context.onProgress('Fetching terrain...')
        const ground = groundUnder(area, buildings)
        const terrain = await this.#terrain.load(terrainArea(ground.bounds)).catch(() => {
            notices.push('Elevation data is unavailable, so the file has no terrain and all buildings stand level.')
            return null
        })

        context.onProgress('Building the 3D model...')
        const levels = buildings.map((b) => (terrain ? groundLevel(b, terrain) : 0))
        const lowest = levels.reduce((a, b) => Math.min(a, b))
        const frame = createFrame(ground.bounds, EXPORT_SIZE)
        return {
            notices,
            ...buildChunks([buildings.map((b, i) => placeBuilding(b, frame, levels[i] - lowest))]),
            ...(terrain && { terrain: buildTerrain(terrain, frame, ground.outline, lowest, TERRAIN_THICKNESS) }),
        }
    }
}
