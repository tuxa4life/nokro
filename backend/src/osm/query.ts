import type { GeoBounds } from '@nokro/shared'

/**
 * All buildings touching an area: outlines, multipolygons, `building:part`
 * detail and point-only buildings. Relations need `body` to list their members;
 * the rest skips the node ids, which nothing here uses.
 */
export const buildingsQuery = ({ south, west, north, east }: GeoBounds, timeoutSeconds: number): string => {
    const box = [south, west, north, east].map((v) => v.toFixed(6)).join(',')
    const relations = `(relation['building'](${box});relation['building:part'](${box});)`
    const others = `(way['building'](${box});way['building:part'](${box});node['building'](${box});)`
    return `[out:json][timeout:${timeoutSeconds}];${relations};out body geom qt;${others};out tags geom qt;`
}
