import type { Target } from '../models/target.ts'

const TIMEOUT_SECONDS = 180
// Overpass exposes the area enclosed by a relation under this id offset.
const RELATION_AREA_OFFSET = 3_600_000_000

const scopeOf = (target: Exclude<Target, { type: 'sample' }>): { setup: string; filter: string } => {
    switch (target.type) {
        case 'relation':
            return { setup: '', filter: `area:${RELATION_AREA_OFFSET + target.id}` }
        case 'way':
            return { setup: `way(${target.id});map_to_area->.place;`, filter: 'area.place' }
        case 'node':
            // The set must be named: a bare `around:` measures from the result
            // of the previous statement, so each selector would search around
            // the buildings found by the one before it.
            return { setup: `node(${target.id})->.place;`, filter: `around.place:${target.radius}` }
        case 'area': {
            const { south, west, north, east } = target.bounds
            return { setup: '', filter: `${south},${west},${north},${east}` }
        }
    }
}

/**
 * All buildings of a target: outlines, multipolygons, `building:part` detail
 * and point-only buildings. Relations need `body` to list their members; the
 * rest skips the node ids, which nothing here uses.
 */
export const buildingsQuery = (target: Exclude<Target, { type: 'sample' }>): string => {
    const { setup, filter } = scopeOf(target)
    const relations = `(relation['building'](${filter});relation['building:part'](${filter});)`
    const others = `(way['building'](${filter});way['building:part'](${filter});node['building'](${filter});)`
    return `[out:json][timeout:${TIMEOUT_SECONDS}];${setup}${relations};out body geom qt;${others};out tags geom qt;`
}
