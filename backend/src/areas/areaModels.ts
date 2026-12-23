import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import {
    decodeModel,
    encodeModel,
    lonLatToWorld,
    MODEL_FORMAT_VERSION,
    TERRAIN_MAX_LEVEL,
    type CityModel,
    type GeoBounds,
    type GridArea,
} from '@atlas/shared'
import type { BuildCache, BuildContext } from '../cache/buildCache.ts'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import { boundsOf, createFrame } from '../geo/frame.ts'
import { buildChunks } from '../mesh/buildings.ts'
import { groundLevel, placeBuilding } from '../mesh/place.ts'
import { groupBuildings, keepCentral, parseFootprints } from '../osm/footprints.ts'
import { buildingsQuery } from '../osm/query.ts'
import type { TerrainSource } from '../providers/elevation.ts'
import { queryOverpass } from '../providers/overpass.ts'
import { parseAreaKey } from './areaKey.ts'

const compress = promisify(gzip)
const decompress = promisify(gunzip)

/** Longest side of an exported model in its own units, whatever its real size. */
const EXPORT_SIZE = 3000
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
        columns: Math.ceil(east * 2 ** level) - column + 2,
        rows: Math.ceil(south * 2 ** level) - row + 2,
    }
}

/** Models of hand-drawn areas, for export. */
export class AreaModels {
    readonly #cache: BuildCache
    readonly #terrain: TerrainSource

    constructor(cache: BuildCache, terrain: TerrainSource) {
        this.#cache = cache
        this.#terrain = terrain
    }

    async get(name: string, context: BuildContext): Promise<CityModel> {
        const { key, bounds } = parseAreaKey(name)
        const file = await this.#cache.get(`areas/v${MODEL_FORMAT_VERSION}/${key}`, context, async (buildContext) =>
            compress(encodeModel(await this.build(bounds, buildContext))),
        )
        return decodeModel(new Uint8Array(await decompress(file)).buffer)
    }

    async build(area: GeoBounds, context: BuildContext): Promise<CityModel> {
        context.onProgress('Fetching buildings...')
        const elements = await queryOverpass(buildingsQuery(area, QUERY_TIMEOUT_SECONDS), context)
        const found = groupBuildings(parseFootprints(elements))
        if (found.length === 0) throw new PublicError(404, 'No buildings are mapped here yet.')

        const notices: string[] = []
        const buildings = keepCentral(found, config.maxBuildings)
        if (buildings.length < found.length) {
            const [kept, total] = [buildings.length, found.length].map((n) => n.toLocaleString('en'))
            notices.push(`Large area: the file has the ${kept} most central of ${total} buildings.`)
        }

        context.onProgress('Fetching terrain...')
        const bounds = boundsOf(buildings.map((b) => b.outline.outer))
        const terrain = await this.#terrain.load(terrainArea(bounds)).catch(() => {
            notices.push('Elevation data is unavailable, so the ground is flat.')
            return null
        })

        context.onProgress('Building the 3D model...')
        const levels = buildings.map((b) => (terrain ? groundLevel(b, terrain) : 0))
        const lowest = levels.reduce((a, b) => Math.min(a, b))
        const frame = createFrame(bounds, EXPORT_SIZE)
        return { notices, ...buildChunks([buildings.map((b, i) => placeBuilding(b, frame, levels[i] - lowest))]) }
    }
}
