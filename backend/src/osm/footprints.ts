import type { BuildingInfo } from '@nokro/shared'
import earcut from 'earcut'
import { assembleRings, cleanRing, pointInRing, signedArea, type Point, type Ring } from '../geo/polygon.ts'

interface LatLon {
    lat: number
    lon: number
}

/** The parts of an Overpass element this pipeline reads. */
export interface OsmElement {
    type: 'node' | 'way' | 'relation'
    id: number
    lat?: number
    lon?: number
    tags?: Record<string, string>
    /** Entries are null where Overpass clipped the geometry. */
    geometry?: (LatLon | null)[]
    members?: { type: string; ref: number; role: string; geometry?: (LatLon | null)[] }[]
}

/** One solid to extrude: an outline with optional courtyards, heights in metres. */
export interface Footprint {
    outer: Ring
    holes: Ring[]
    /** Height above ground where the solid starts (0 unless it floats) and ends. */
    base: number
    top: number
    /** Detail of the larger building around it, if there is one. */
    isPart: boolean
    /** Of its walls, as written in OpenStreetMap, if known. */
    color?: string
}

export interface OsmFootprint extends Footprint {
    source: OsmElement
}

export interface Building<F extends Footprint = Footprint> {
    /** The whole building: where it stands and what it is called. */
    outline: F
    /** What to draw: the outline itself, or the parts it was mapped in. */
    solids: F[]
}

/** Assumed when a building has neither a height nor a number of levels. */
export const DEFAULT_LEVELS = 1
export const METRES_PER_LEVEL = 3
const METRES_PER_FOOT = 0.3048
const METRES_PER_DEGREE = 111320
const NODE_HALF_SIZE_METRES = 8

/** Reads an OSM length: "12", "12.5 m", "12,5" or feet as "40'" / "40 ft". */
export const parseMetres = (value: string | undefined): number | undefined => {
    const match = value?.trim().match(/^(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|'|ft|feet)?$/i)
    if (!match) return undefined
    const amount = Number(match[1].replace(',', '.'))
    return /^('|ft|feet)$/i.test(match[2] ?? '') ? amount * METRES_PER_FOOT : amount
}

const parseLevels = (value: string | undefined): number | undefined => {
    const levels = Number.parseFloat(value ?? '')
    return levels > 0 ? levels : undefined
}

const heightsOf = (tags: Record<string, string>): { base: number; top: number } => {
    const base = parseMetres(tags.min_height) ?? (parseLevels(tags['building:min_level']) ?? 0) * METRES_PER_LEVEL
    const top = parseMetres(tags.height) || (parseLevels(tags['building:levels']) ?? DEFAULT_LEVELS) * METRES_PER_LEVEL
    return { base, top: top > base ? top : base + METRES_PER_LEVEL }
}

const toPoints = (geometry: (LatLon | null)[] | undefined): Point[] =>
    (geometry ?? []).filter((p) => p !== null).map((p) => [p.lon, p.lat])

/** Outlines and their courtyards from a multipolygon relation. */
const relationShapes = (element: OsmElement): { outer: Ring; holes: Ring[] }[] => {
    const ringsFor = (...roles: string[]) =>
        assembleRings(
            (element.members ?? [])
                .filter((m) => m.type === 'way' && roles.includes(m.role))
                .map((m) => toPoints(m.geometry)),
        )
    // An empty role means "outer" by convention.
    const shapes = ringsFor('outer', '').map((outer) => ({ outer, holes: [] as Ring[] }))
    for (const hole of ringsFor('inner')) {
        const owner = shapes.length === 1 ? shapes[0] : shapes.find((s) => hole.some((p) => pointInRing(p, s.outer)))
        owner?.holes.push(hole)
    }
    return shapes
}

/** A building mapped only as a point has no outline: stand in a small square. */
const squareAround = (lon: number, lat: number): Ring => {
    const dLat = NODE_HALF_SIZE_METRES / METRES_PER_DEGREE
    const dLon = dLat / Math.cos((lat * Math.PI) / 180)
    return [
        [lon - dLon, lat - dLat],
        [lon + dLon, lat - dLat],
        [lon + dLon, lat + dLat],
        [lon - dLon, lat + dLat],
    ]
}

const isBuilding = (value: string | undefined) => value !== undefined && value !== 'no'

export const parseFootprints = (elements: OsmElement[]): OsmFootprint[] => {
    // Older mapping tags both a multipolygon and its outline as the building.
    // Keep the relation, which knows about the courtyards.
    const coveredWays = new Set<number>()
    for (const { type, tags, members } of elements) {
        if (type !== 'relation' || tags?.type !== 'multipolygon' || !isBuilding(tags.building)) continue
        for (const member of members ?? []) if (member.role !== 'inner') coveredWays.add(member.ref)
    }

    const footprints: OsmFootprint[] = []
    for (const element of elements) {
        const tags = element.tags ?? {}
        const isWhole = isBuilding(tags.building)
        const isPart = !isWhole && isBuilding(tags['building:part'])
        if (!isWhole && !isPart) continue

        const add = (outer: Ring, holes: Ring[] = []) =>
            footprints.push({ outer, holes, ...heightsOf(tags), isPart, source: element })

        if (element.type === 'relation') {
            for (const { outer, holes } of relationShapes(element)) add(outer, holes)
        } else if (element.type === 'node') {
            const isEntrance = tags.building === 'entrance' // a door, not a building
            if (element.lon !== undefined && element.lat !== undefined && !isEntrance) {
                add(squareAround(element.lon, element.lat))
            }
        } else if (!(isWhole && coveredWays.has(element.id))) {
            const ring = cleanRing(toPoints(element.geometry))
            if (ring) add(ring)
        }
    }
    return footprints
}

/** A point guaranteed to be inside, even for L- or U-shaped outlines. */
const interiorPoint = (ring: Ring): Point => {
    const [a, b, c] = earcut(ring.flat())
    if (c === undefined) return ring[0]
    return [(ring[a][0] + ring[b][0] + ring[c][0]) / 3, (ring[a][1] + ring[b][1] + ring[c][1]) / 3]
}

const GRID_CELL_DEGREES = 0.005
const PART_COVERAGE_TO_REPLACE = 0.75

/**
 * Collects each building with its parts. Where they map it in detail,
 * they replace its outline (Simple 3D Buildings): drawing both would bury the
 * detail inside a plain box. The outline stays when the parts cover only some of
 * it, for example a church where just the tower was mapped.
 */
export const groupBuildings = <F extends Footprint>(footprints: F[]): Building<F>[] => {
    const buildings = footprints.filter((f) => !f.isPart).map((outline): Building<F> => ({ outline, solids: [] }))

    const cell = (degrees: number) => Math.floor(degrees / GRID_CELL_DEGREES)
    const partCells = new Set<string>()
    const parts = footprints
        .filter((f) => f.isPart)
        .map((part) => {
            const point = interiorPoint(part.outer)
            const key = `${cell(point[0])},${cell(point[1])}`
            partCells.add(key)
            return { part, point, key }
        })
    const byCell = new Map<string, Building<F>[]>()
    for (const building of partCells.size > 0 ? buildings : []) {
        const lons = building.outline.outer.map((p) => cell(p[0]))
        const lats = building.outline.outer.map((p) => cell(p[1]))
        for (let x = Math.min(...lons); x <= Math.max(...lons); x++) {
            for (let y = Math.min(...lats); y <= Math.max(...lats); y++) {
                const key = `${x},${y}`
                if (!partCells.has(key)) continue
                const found = byCell.get(key)
                if (found) found.push(building)
                else byCell.set(key, [building])
            }
        }
    }

    const alone: Building<F>[] = []
    for (const { part, point, key } of parts) {
        const whole = byCell.get(key)?.find(({ outline }) => pointInRing(point, outline.outer))
        if (whole) whole.solids.push(part)
        else alone.push({ outline: part, solids: [part] })
    }
    for (const { outline, solids } of buildings) {
        // Raised parts sit on top of others, so counting them would overstate
        // how much of the ground plan is covered.
        const covered = solids.reduce((sum, p) => sum + (p.base === 0 ? Math.abs(signedArea(p.outer)) : 0), 0)
        if (covered < PART_COVERAGE_TO_REPLACE * Math.abs(signedArea(outline.outer))) solids.push(outline)
    }
    return [...buildings, ...alone]
}

/** Keeps the `limit` buildings nearest the middle, so a cut leaves a compact city. */
export const keepCentral = (buildings: Building[], limit: number): Building[] => {
    if (buildings.length <= limit) return buildings
    const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]
    const lon = median(buildings.map((b) => b.outline.outer[0][0]))
    const lat = median(buildings.map((b) => b.outline.outer[0][1]))
    const lonScale = Math.cos((lat * Math.PI) / 180)
    return buildings
        .map((building) => {
            const [x, y] = building.outline.outer[0]
            return { building, distance: Math.hypot((x - lon) * lonScale, y - lat) }
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, limit)
        .map(({ building }) => building)
}

/** What a visitor may want to know about a building. */
export const describeBuilding = ({ outline, solids }: Building<OsmFootprint>): BuildingInfo => {
    const { type, id, tags = {} } = outline.source
    const kind = tags.building ?? tags['building:part']
    const street = tags['addr:street'] ?? tags['addr:place']
    // The tallest part decides the height, so it also says where that comes from.
    const tallest = solids.reduce((a, b) => (b.top > a.top ? b : a))
    const levels = parseLevels(tags['building:levels'] ?? tallest.source.tags?.['building:levels'])
    const measured = parseMetres(tallest.source.tags?.height) !== undefined
    return {
        osm: `${type}/${id}`,
        name: tags['name:en'] ?? tags.name,
        kind: kind === 'yes' ? undefined : kind?.replaceAll('_', ' '),
        address: street && [street, tags['addr:housenumber']].filter(Boolean).join(' '),
        height: Math.round(tallest.top * 10) / 10,
        heightSource: measured ? 'measured' : levels ? 'levels' : 'assumed',
        levels,
        built: tags.start_date,
    }
}
