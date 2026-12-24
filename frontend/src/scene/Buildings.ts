import { BUILDING_BLOCKS, BUILDING_ZOOM, INT16_MAX, metresPerWorldUnit, VERTEX_STRIDE, worldToLonLat, type CityModel, type MeshChunk } from '@nokro/shared'
import * as THREE from 'three'
import { fetchBuildings } from '../api/client.ts'
import { createBuildingMaterial } from './buildingMaterial.ts'
import { createFacades, DETAILS, firstCornersLast, MAX_RISE_METRES, RIDGE, type Detail, type Facades } from './facades.ts'
import { Loader } from './Loader.ts'
import type { Origin } from './origin.ts'
import { locateBuilding, pickBuilding, type BuildingPosition } from './pick.ts'
import { distanceToTile, tileKey, tilesAround, type Tile } from './tiles.ts'

// Browsers open six connections to a server. This leaves four for the terrain,
// which the ground waits for.
const CONCURRENT = 2
const GROW_SECONDS = 0.7
/** Start loading before a tile comes into range. */
const LOAD_AHEAD_METRES = 400
/** Tiles are kept a little longer than needed, so that turning back costs nothing. */
const KEEP_METRES = 2500
/** Blocks leave a bit further out than they enter, or they would flicker at the edge. */
const LEAVE_FACTOR = 1.08
/** A safety net, beyond which the nearest win. Even Tokyo has fewer within the largest distance. */
export const MAX_BUILDINGS = 200_000
const HIGHLIGHT_COLOR = '#ff8a1f'

/** Names a block by its place on the globe, counted in blocks from the west and north. */
export const blockKey = (x: number, y: number): number => y * 2 ** 26 + x

/** About 450 m of city, shown and hidden as a whole. */
interface Block {
    key: number
    /** As downloaded, with flat roofs: what clicks and heights go by. */
    chunk: MeshChunk
    drawn: Facades
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>
    grown: THREE.IUniform<number>
    /** Whether it is in range, and therefore growing or grown. */
    active: boolean
    distance: number
}

interface BuildingTile {
    tile: Tile
    verticalScale: number
    blocks: Block[]
}

export interface PickedBuilding extends BuildingPosition {
    /** Metres from the visitor. */
    distance: number
}

export interface BuildingsView {
    wx: number
    wy: number
    /** Horizontal viewing direction in world space (x grows east, y grows south). */
    direction: [x: number, y: number]
    /** Metres around the camera in which buildings are shown; 0 for none. */
    radius: number
}

/** Streams buildings around the visitor. */
export class Buildings {
    readonly group = new THREE.Group()

    readonly #origin: Origin
    readonly #loader: Loader<CityModel>
    readonly #tiles = new Map<string, BuildingTile>()
    readonly #elevation = { value: 1 }
    readonly #detail = { value: 0 }
    readonly #realColors = { value: 1 }
    readonly #glow = { value: 0 }
    readonly #wallsStartFirst: boolean
    #highlight: { mesh: THREE.Mesh; tile: BuildingTile; block: Block } | null = null

    /** `wallsStartFirst`: whether triangles take their constant values from their first corner, not their last. */
    constructor(origin: Origin, wallsStartFirst: boolean, onChange: () => void) {
        this.#origin = origin
        this.#wallsStartFirst = wallsStartFirst
        this.#loader = new Loader({
            concurrency: CONCURRENT,
            cancel: true,
            load: (key, signal) => {
                const [z, x, y] = key.split('/').map(Number)
                return fetchBuildings({ z, x, y }, signal)
            },
            onLoad: (key, model) => {
                this.#add(key, model)
                onChange()
            },
            onError: onChange,
        })
    }

    get busy(): boolean {
        return this.#loader.busy
    }

    get struggling(): boolean {
        return this.#loader.struggling
    }

    get shown(): number {
        let count = 0
        for (const { blocks } of this.#tiles.values()) {
            for (const { active, chunk } of blocks) if (active) count += chunk.buildingStarts.length
        }
        return count
    }

    /** The blocks that stand at full height, by `blockKey`. */
    get complete(): ReadonlySet<number> {
        const complete = new Set<number>()
        const missing = new Set<number>()
        for (const { blocks } of this.#tiles.values()) {
            for (const { key, active, grown } of blocks) (active && grown.value === 1 ? complete : missing).add(key)
        }
        // Very dense ones come in several pieces.
        for (const key of missing) complete.delete(key)
        return complete
    }

    setFlat(flat: boolean): void {
        this.#elevation.value = flat ? 0 : 1
        this.clearHighlight()
    }

    setDetail(detail: Detail): void {
        const value = DETAILS.indexOf(detail)
        if (value === this.#detail.value) return
        this.#detail.value = value
        this.clearHighlight() // its roof may have changed
    }

    /** Whether to show colours from OpenStreetMap where it has any. */
    setRealColors(real: boolean): void {
        this.#realColors.value = real ? 1 : 0
    }

    /** Lights the windows, from 0 to 1. */
    setGlow(glow: number): void {
        this.#glow.value = glow
    }

    /** Puts everything where it belongs after the scene's origin moved. */
    place(): void {
        for (const tile of this.#tiles.values()) for (const block of tile.blocks) this.#place(tile, block, block.mesh)
        if (this.#highlight) this.#place(this.#highlight.tile, this.#highlight.block, this.#highlight.mesh)
    }

    /** Decides what to load, show and forget for a new position. */
    update({ wx, wy, direction, radius }: BuildingsView): void {
        const { metresPerWorld } = this.#origin
        const metresTo = (tile: Tile) => distanceToTile(tile, wx, wy) * metresPerWorld

        for (const [key, tile] of this.#tiles) {
            if (metresTo(tile.tile) > radius + KEEP_METRES) this.#remove(key, tile)
        }

        // Measured from a point a little ahead, so that what you look at comes first.
        const ahead = (radius * 0.3) / metresPerWorld
        const urgency = (t: Tile) =>
            Math.hypot((t.x + 0.5) / 2 ** t.z - wx - direction[0] * ahead, (t.y + 0.5) / 2 ** t.z - wy - direction[1] * ahead)
        const missing = radius > 0 ? tilesAround(BUILDING_ZOOM, wx, wy, (radius + LOAD_AHEAD_METRES) / metresPerWorld) : []
        this.#loader.want(
            missing
                .filter((tile) => !this.#tiles.has(tileKey(tile)))
                .sort((a, b) => urgency(a) - urgency(b))
                .map(tileKey),
        )

        const [x, z] = this.#origin.toScene(wx, wy)
        const blocks = [...this.#tiles.values()].flatMap((tile) => tile.blocks)
        for (const block of blocks) {
            const { position, scale } = block.mesh
            const dx = Math.max(0, Math.abs(position.x - x) - scale.x)
            const dz = Math.max(0, Math.abs(position.z - z) - scale.z)
            block.distance = Math.hypot(dx, dz)
        }
        blocks.sort((a, b) => a.distance - b.distance)
        let count = 0
        for (const block of blocks) {
            count += block.chunk.buildingStarts.length
            const limit = radius * (block.active ? LEAVE_FACTOR : 1)
            block.active = block.distance <= limit && radius > 0 && count <= MAX_BUILDINGS
        }
    }

    /** Lets blocks rise and sink. Returns whether any is still moving. */
    animate(seconds: number): boolean {
        let moving = false
        for (const { blocks } of this.#tiles.values()) {
            for (const block of blocks) {
                const goal = block.active ? 1 : 0
                const { grown, mesh } = block
                if (grown.value !== goal) {
                    const step = seconds / GROW_SECONDS
                    grown.value = goal ? Math.min(1, grown.value + step) : Math.max(0, grown.value - step)
                    moving = true
                }
                mesh.visible = grown.value > 0
                if (!mesh.visible && this.#highlight?.block === block) this.clearHighlight()
            }
        }
        return moving
    }

    pick(ray: THREE.Ray): PickedBuilding | null {
        const elevated = this.#elevation.value === 1
        const sphere = new THREE.Sphere()
        let best: { distance: number; tile: BuildingTile; block: Block; building: number } | null = null
        for (const tile of this.#tiles.values()) {
            for (const block of tile.blocks) {
                if (!block.mesh.visible) continue
                block.mesh.updateMatrixWorld()
                sphere.copy(block.mesh.geometry.boundingSphere!).applyMatrix4(block.mesh.matrixWorld)
                if (!ray.intersectsSphere(sphere)) continue
                const hit = pickBuilding(block.chunk, block.mesh.matrixWorld, ray, elevated)
                if (!hit || (best && hit.distance >= best.distance)) continue
                best = { ...hit, tile, block }
            }
        }
        this.clearHighlight()
        if (!best) return null
        const { distance, tile, block, building } = best
        this.#setHighlight(tile, block, building)
        return { ...locateBuilding(block.chunk, building, tile.tile, tile.verticalScale), distance }
    }

    clearHighlight(): void {
        if (!this.#highlight) return
        const { mesh } = this.#highlight
        this.group.remove(mesh)
        mesh.geometry.dispose()
        ;(mesh.material as THREE.Material).dispose()
        this.#highlight = null
    }

    dispose(): void {
        this.#loader.dispose()
        for (const [key, tile] of this.#tiles) this.#remove(key, tile)
    }

    /** One mesh per block, straight from the downloaded arrays, which stay 16-bit on the graphics card. */
    #add(key: string, { chunks, verticalScale }: CityModel): void {
        const [z, x, y] = key.split('/').map(Number)
        const tile: BuildingTile = { tile: { z, x, y }, verticalScale, blocks: [] }
        const tileMetres = metresPerWorldUnit(worldToLonLat((x + 0.5) / 2 ** z, (y + 0.5) / 2 ** z)[1]) / 2 ** z
        for (const chunk of chunks) {
            const drawn = createFacades(chunk, tile.tile, tileMetres, verticalScale)
            const buffer = new THREE.InterleavedBuffer(drawn.vertices, VERTEX_STRIDE)
            const geometry = new THREE.BufferGeometry()
            geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0, true))
            geometry.setAttribute('aElevation', new THREE.InterleavedBufferAttribute(buffer, 1, 3, true))
            geometry.setAttribute('aWall', new THREE.BufferAttribute(drawn.walls, 4, true))
            geometry.setAttribute('aLook', new THREE.BufferAttribute(drawn.looks, 4))
            geometry.setAttribute('aPaint', new THREE.BufferAttribute(drawn.paints, 4, true))
            geometry.setIndex(new THREE.BufferAttribute(this.#wallsStartFirst ? drawn.indices : firstCornersLast(drawn.indices), 1))

            const grown = { value: 0 }
            const uniforms = {
                uElevation: this.#elevation,
                uDetail: this.#detail,
                uRealColors: this.#realColors,
                uGlow: this.#glow,
                uGrown: grown,
            }
            const mesh = new THREE.Mesh(geometry, createBuildingMaterial(uniforms, verticalScale))
            // The middle of a piece lies in its block. East is -x and south is -z.
            const [column, row] = chunk.center.map((middle) => Math.floor((0.5 - middle) * BUILDING_BLOCKS))
            const blockAt = blockKey(x * BUILDING_BLOCKS + column, y * BUILDING_BLOCKS + row)
            const block: Block = { key: blockAt, chunk, drawn, mesh, grown, active: false, distance: Infinity }
            this.#place(tile, block, mesh)
            geometry.boundingSphere = this.#boundsOf(chunk, mesh.scale)
            mesh.visible = false
            tile.blocks.push(block)
            this.group.add(mesh)
        }
        this.#tiles.set(key, tile)
    }

    /**
     * Three.js cannot see the shader's elevation, so state the real bounds, used
     * to skip blocks outside the view. It multiplies the radius by the largest
     * scale, hence the division.
     */
    #boundsOf({ yRange: [low, high] }: MeshChunk, scale: THREE.Vector3): THREE.Sphere {
        const radius = Math.hypot(scale.x, scale.z, (high - low) / 2 + MAX_RISE_METRES) / Math.max(scale.x, scale.y, scale.z)
        return new THREE.Sphere(new THREE.Vector3(0, (low + high) / 2 / scale.y, 0), radius * 1.05)
    }

    #place({ tile, verticalScale }: BuildingTile, { chunk }: Block, mesh: THREE.Mesh): void {
        const size = this.#origin.metresPerWorld / 2 ** tile.z
        const [x, z] = this.#origin.toScene((tile.x + 0.5) / 2 ** tile.z, (tile.y + 0.5) / 2 ** tile.z)
        mesh.position.set(x + chunk.center[0] * size, 0, z + chunk.center[1] * size)
        mesh.scale.set(chunk.halfSize[0] * size, verticalScale, chunk.halfSize[1] * size)
    }

    /** Draws a coloured copy of one building over the original. */
    #setHighlight(tile: BuildingTile, block: Block, building: number): void {
        const { vertices, indices, buildingStarts, walls, looks } = block.drawn
        const pitched = this.#detail.value > 0
        const elevated = this.#elevation.value === 1
        const corners = indices.subarray(buildingStarts[building], buildingStarts[building + 1] ?? indices.length)
        const positions = new Float32Array(corners.length * 3)
        for (const [i, vertex] of corners.entries()) {
            const at = vertex * VERTEX_STRIDE
            positions[i * 3] = vertices[at] / INT16_MAX
            const rise = pitched && looks[vertex * 4 + 2] >= RIDGE ? walls[vertex * 4 + 2] : 0
            positions[i * 3 + 1] = (vertices[at + 1] + rise + (elevated ? vertices[at + 3] : 0)) / INT16_MAX
            positions[i * 3 + 2] = vertices[at + 2] / INT16_MAX
        }
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
        const material = new THREE.MeshLambertMaterial({
            color: HIGHLIGHT_COLOR,
            emissive: HIGHLIGHT_COLOR,
            emissiveIntensity: this.#glow.value * 0.4, // seen at night too
            flatShading: true,
            polygonOffset: true, // wins over the original in the same place
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
        })
        const mesh = new THREE.Mesh(geometry, material)
        this.#place(tile, block, mesh)
        this.group.add(mesh)
        this.#highlight = { mesh, tile, block }
    }

    #remove(key: string, tile: BuildingTile): void {
        if (this.#highlight?.tile === tile) this.clearHighlight()
        for (const { mesh } of tile.blocks) {
            this.group.remove(mesh)
            mesh.geometry.dispose()
            mesh.material.dispose()
        }
        this.#tiles.delete(key)
    }
}
