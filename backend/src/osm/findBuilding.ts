import type { BuildingInfo } from '@atlas/shared'
import { PublicError } from '../errors.ts'
import { boundsAround } from '../geo/frame.ts'
import { pointInRing, signedArea } from '../geo/polygon.ts'
import { queryOverpass } from '../providers/overpass.ts'
import { describeBuilding, groupBuildings, parseFootprints } from './footprints.ts'
import { buildingsQuery } from './query.ts'

// Somebody is waiting with a finger on the building. Better say so than retry for a minute.
const PATIENCE_MS = 15_000

/** Details of the building at a position that extends up to `reach` metres from there. */
export const findBuilding = async (
    lat: number,
    lon: number,
    reach: number,
    client: AbortSignal,
): Promise<BuildingInfo | undefined> => {
    const patience = AbortSignal.timeout(PATIENCE_MS)
    // Overpass finds outlines that touch the box, so it has to reach the walls.
    const query = buildingsQuery(boundsAround(lat, lon, reach), PATIENCE_MS / 1000)
    const signal = AbortSignal.any([client, patience])
    const elements = await queryOverpass(query, { signal, onProgress: () => {} }).catch((error: unknown) => {
        if (!patience.aborted) throw error
        throw new PublicError(503, 'The server with the details is overloaded right now.')
    })
    const [smallest] = groupBuildings(parseFootprints(elements))
        .filter(({ outline }) => pointInRing([lon, lat], outline.outer))
        .sort((a, b) => Math.abs(signedArea(a.outline.outer)) - Math.abs(signedArea(b.outline.outer)))
    return smallest && describeBuilding(smallest)
}
