import { classifyRings, type VectorTile, type VectorTileFeature } from '@mapbox/vector-tile'
import { BUILDING_ZOOM, metresPerWorldUnit, TREE, TREE_CELLS, treeBits, treeSpot, worldToLonLat } from '@nokro/shared'

type Points = { x: number; y: number }[]
type Kind = (typeof TREE)[keyof typeof TREE]

/** Where trees grow, and square metres of ground for each. By subclass or class of the OpenMapTiles schema. */
const PLANTED: Record<string, [kind: Kind, squareMetres: number]> = {
    wood: [TREE.wood, 45],
    forest: [TREE.wood, 45],
    mangrove: [TREE.wood, 60],
    swamp: [TREE.wood, 90],
    orchard: [TREE.park, 80],
    garden: [TREE.park, 220],
    park: [TREE.park, 260],
    village_green: [TREE.park, 400],
    cemetery: [TREE.park, 450],
    golf_course: [TREE.park, 700],
    scrub: [TREE.bush, 90],
    shrubbery: [TREE.bush, 60],
    allotments: [TREE.bush, 160],
}

/** Uses of land that stay open, even in the middle of a park. */
const OPEN_LAND = new Set(['pitch', 'playground', 'track', 'stadium', 'quarry', 'bus_station'])

/** Width in metres of roads, railways, runways and streams, by class. Others, such as cable cars, are passed over. */
const WIDTHS: Record<string, number> = {
    motorway: 16, trunk: 14, primary: 13, secondary: 11, tertiary: 9, minor: 7, service: 5, busway: 7, raceway: 12,
    track: 4, path: 3, rail: 6, transit: 6, runway: 60, taxiway: 25, river: 12, canal: 10, stream: 3, drain: 3, ditch: 3,
}
/** Kept free between a trunk and a road, a wall or the water. */
const ROOM_METRES = { line: 1.5, building: 2.5, water: 2 }

/** Rings by the rows of the grid they pass through, to tell quickly what is inside. */
const edgesByRow = (rings: Points[], rowHeight: number): Map<number, [Points[number], Points[number]][]> => {
    const rows = new Map<number, [Points[number], Points[number]][]>()
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [a, b] = [ring[j], ring[i]]
            if (a.y === b.y) continue
            const first = Math.max(0, Math.floor(Math.min(a.y, b.y) / rowHeight))
            const last = Math.min(TREE_CELLS - 1, Math.floor(Math.max(a.y, b.y) / rowHeight))
            for (let row = first; row <= last; row++) {
                const edges = rows.get(row)
                if (edges) edges.push([a, b])
                else rows.set(row, [[a, b]])
            }
        }
    }
    return rows
}

const POLYGON = 3

/** One entry per outline, with its holes. A feature may hold thousands, such as all buildings of the same height. */
const outlinesOf = (feature: VectorTileFeature): Points[][] => classifyRings(feature.loadGeometry())

/** Decides which cells of a tile have a tree. Returns the grid, row by row from the north-west. */
export const plantTrees = ({ layers }: Pick<VectorTile, 'layers'>, x: number, y: number): Uint8Array => {
    const cells = TREE_CELLS ** 2
    const grid = new Uint8Array(cells)
    const { landcover, landuse, building, water, waterway, transportation, aeroway } = layers
    if (!landcover && !landuse) return grid

    const tileMetres = metresPerWorldUnit(worldToLonLat(0.5, (y + 0.5) / 2 ** BUILDING_ZOOM)[1]) / 2 ** BUILDING_ZOOM
    // Everything below is in the tile's own units.
    const extent = (landcover ?? landuse).extent
    const cellSize = extent / TREE_CELLS
    const perMetre = extent / tileMetres
    const [us, vs] = [new Float64Array(cells), new Float64Array(cells)]
    for (let cell = 0; cell < cells; cell++) {
        const [u, v] = treeSpot(x, y, cell)
        us[cell] = u * extent
        vs[cell] = v * extent
    }

    const eachInside = (rings: Points[], visit: (cell: number) => void) => {
        let [left, right] = [Infinity, -Infinity]
        for (const ring of rings) for (const p of ring) [left, right] = [Math.min(left, p.x), Math.max(right, p.x)]
        const first = Math.max(0, Math.floor(left / cellSize))
        const last = Math.min(TREE_CELLS - 1, Math.floor(right / cellSize))
        for (const [row, edges] of edgesByRow(rings, cellSize)) {
            for (let cell = row * TREE_CELLS + first; cell <= row * TREE_CELLS + last; cell++) {
                const [u, v] = [us[cell], vs[cell]]
                let inside = false
                for (const [a, b] of edges) {
                    if (a.y > v !== b.y > v && u < ((b.x - a.x) * (v - a.y)) / (b.y - a.y) + a.x) inside = !inside
                }
                if (inside) visit(cell)
            }
        }
    }

    // Square metres per tree, the densest cover winning where several overlap.
    const spacing = new Float32Array(cells).fill(Infinity)
    const kinds = new Uint8Array(cells)
    const eachFeature = (layer: VectorTile['layers'][string] | undefined, visit: (feature: VectorTileFeature) => void) => {
        for (let i = 0; i < (layer?.length ?? 0); i++) visit(layer!.feature(i))
    }
    for (const layer of [landcover, landuse]) {
        eachFeature(layer, (feature) => {
            const { class: name, subclass } = feature.properties as { class?: string; subclass?: string }
            const planted = PLANTED[subclass ?? ''] ?? PLANTED[name ?? '']
            if (!planted || feature.type !== POLYGON) return
            const [kind, squareMetres] = planted
            for (const rings of outlinesOf(feature)) {
                eachInside(rings, (cell) => {
                    if (squareMetres >= spacing[cell]) return
                    spacing[cell] = squareMetres
                    kinds[cell] = kind
                })
            }
        })
    }
    const cellSquareMetres = (tileMetres / TREE_CELLS) ** 2
    let planted = 0
    for (let cell = 0; cell < cells; cell++) {
        if (treeBits(x, y, cell, 1) / 2 ** 32 >= cellSquareMetres / spacing[cell]) continue
        grid[cell] = kinds[cell]
        planted++
    }
    if (planted === 0) return grid

    const cellAt = (value: number) => Math.min(TREE_CELLS - 1, Math.max(0, Math.floor(value / cellSize)))
    const clear = (cell: number) => (grid[cell] = TREE.none)
    const clearAlong = (lines: Points[], metres: number, closed = false) => {
        const reach = metres * perMetre
        for (const line of lines) {
            for (let i = closed ? 0 : 1; i < line.length; i++) {
                const [a, b] = [line[(i || line.length) - 1], line[i]]
                if (Math.max(a.x, b.x) + reach < 0 || Math.min(a.x, b.x) - reach > extent) continue
                if (Math.max(a.y, b.y) + reach < 0 || Math.min(a.y, b.y) - reach > extent) continue
                const [dx, dy] = [b.x - a.x, b.y - a.y]
                const squared = dx * dx + dy * dy || 1
                const [firstColumn, lastColumn] = [cellAt(Math.min(a.x, b.x) - reach), cellAt(Math.max(a.x, b.x) + reach)]
                const lastRow = cellAt(Math.max(a.y, b.y) + reach)
                for (let row = cellAt(Math.min(a.y, b.y) - reach); row <= lastRow; row++) {
                    for (let cell = row * TREE_CELLS + firstColumn; cell <= row * TREE_CELLS + lastColumn; cell++) {
                        if (grid[cell] === TREE.none) continue
                        const [px, py] = [us[cell] - a.x, vs[cell] - a.y]
                        const along = Math.min(1, Math.max(0, (px * dx + py * dy) / squared))
                        if ((px - along * dx) ** 2 + (py - along * dy) ** 2 < reach * reach) clear(cell)
                    }
                }
            }
        }
    }
    /** Most buildings are nowhere near a tree, which is quick to find out. */
    const hasTreesNear = (ring: Points, metres: number): boolean => {
        const reach = metres * perMetre
        let [left, right, top, bottom] = [Infinity, -Infinity, Infinity, -Infinity]
        for (const p of ring) {
            if (p.x < left) left = p.x
            if (p.x > right) right = p.x
            if (p.y < top) top = p.y
            if (p.y > bottom) bottom = p.y
        }
        const [first, last, lastRow] = [cellAt(left - reach), cellAt(right + reach), cellAt(bottom + reach)]
        for (let row = cellAt(top - reach); row <= lastRow; row++) {
            for (let cell = row * TREE_CELLS + first; cell <= row * TREE_CELLS + last; cell++) if (grid[cell] !== TREE.none) return true
        }
        return false
    }
    const clearArea = (feature: VectorTileFeature, room: number) => {
        for (const rings of outlinesOf(feature)) {
            if (!hasTreesNear(rings[0], room)) continue
            eachInside(rings, clear)
            clearAlong(rings, room, true)
        }
    }

    eachFeature(building, (feature) => clearArea(feature, ROOM_METRES.building))
    eachFeature(water, (feature) => clearArea(feature, ROOM_METRES.water))
    eachFeature(landuse, (feature) => {
        if (feature.type === POLYGON && OPEN_LAND.has(String(feature.properties.class))) clearArea(feature, ROOM_METRES.line)
    })
    for (const layer of [transportation, waterway, aeroway]) {
        eachFeature(layer, (feature) => {
            if (feature.properties.brunnel === 'tunnel') return
            if (feature.type === POLYGON) return clearArea(feature, ROOM_METRES.line)
            const width = WIDTHS[String(feature.properties.class)]
            if (width) clearAlong(feature.loadGeometry(), width / 2 + ROOM_METRES.line)
        })
    }
    return grid
}
