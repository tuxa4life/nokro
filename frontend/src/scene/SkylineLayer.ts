import { BUILDING_BLOCKS, SKYLINE_SPAN, SKYLINE_ZOOM, type Skyline } from '@nokro/shared'
import * as THREE from 'three'
import { fetchSkyline } from '../api/client.ts'
import { blockKey } from './Buildings.ts'
import type { Detail } from './facades.ts'
import { Loader } from './Loader.ts'
import type { Origin } from './origin.ts'
import {
    arrangeBoxes,
    createBoxGeometry,
    createBoxMaterial,
    paintBoxes,
    type BoxGeometry,
    type BoxGroup,
    type Boxes,
} from './skylineBoxes.ts'
import { distanceToTile, tileKey, tilesAround, type Tile } from './tiles.ts'

/** How far tall buildings are shown. */
export const SKYLINE_METRES = 20_000
const CONCURRENT = 2
const GROW_SECONDS = 1.2
/** Tiles are kept longer than needed, as they are small but slow to make. */
const KEEP_METRES = 15_000
/** Blocks of buildings along each side of a skyline tile. */
const BLOCKS = SKYLINE_SPAN * BUILDING_BLOCKS

interface SkylineTile extends BoxGeometry {
    tile: Tile
    boxes: Boxes
    /** Those whose buildings are drawn for real at the moment. */
    replaced: Set<BoxGroup>
    mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>
    grown: THREE.IUniform<number>
    active: boolean
}

export interface SkylineView {
    wx: number
    wy: number
    /** Horizontal viewing direction in world space (x grows east, y grows south). */
    direction: [x: number, y: number]
    /** 0 for none. */
    radius: number
    /** Finds the blocks where the real buildings are, by `blockKey`. */
    findReplaced: () => ReadonlySet<number>
    /** Whether to start loading more. What is nearby goes first. */
    mayLoad: boolean
}

/** Streams the tall buildings beyond those that are drawn in full. */
export class SkylineLayer {
    readonly group = new THREE.Group()

    readonly #origin: Origin
    readonly #loader: Loader<Skyline>
    readonly #tiles = new Map<string, SkylineTile>()
    readonly #elevation = { value: 1 }
    readonly #halfTile = { value: 1 }
    readonly #glow = { value: 0 }
    readonly #plain = { value: 0 }
    #detail: Detail = 'plain'
    #realColors = true

    constructor(origin: Origin, onChange: () => void) {
        this.#origin = origin
        this.#loader = new Loader({
            concurrency: CONCURRENT,
            cancel: true,
            load: (key, signal) => {
                const [z, x, y] = key.split('/').map(Number)
                return fetchSkyline({ z, x, y }, signal)
            },
            onLoad: (key, skyline) => {
                this.#add(key, skyline)
                onChange()
            },
        })
    }

    setFlat(flat: boolean): void {
        this.#elevation.value = flat ? 0 : 1
        this.place()
    }

    setLook(detail: Detail, realColors: boolean): void {
        if (detail === this.#detail && realColors === this.#realColors) return
        this.#detail = detail
        this.#realColors = realColors
        this.#plain.value = detail === 'plain' ? 1 : 0
        for (const tile of this.#tiles.values()) this.#paint(tile)
    }

    /** Lights the windows, from 0 to 1. */
    setGlow(glow: number): void {
        this.#glow.value = glow
    }

    /** Puts everything where it belongs after the scene's origin moved. */
    place(): void {
        this.#halfTile.value = this.#tileMetres / 2
        for (const tile of this.#tiles.values()) this.#place(tile)
    }

    /** Decides what to load, show and forget for a new position. */
    update({ wx, wy, direction, radius, findReplaced, mayLoad }: SkylineView): void {
        if (radius === 0 && this.#tiles.size === 0) return this.#loader.want([])
        const { metresPerWorld } = this.#origin
        const metresTo = (tile: Tile) => distanceToTile(tile, wx, wy) * metresPerWorld
        const replaced = radius > 0 ? findReplaced() : null
        for (const [key, tile] of this.#tiles) {
            const metres = metresTo(tile.tile)
            tile.active = replaced !== null && metres <= radius
            if (metres > radius + KEEP_METRES) this.#remove(key, tile)
            else if (replaced && tile.active) this.#replace(tile, replaced)
        }

        const ahead = (radius * 0.3) / metresPerWorld
        const urgency = (t: Tile) =>
            Math.hypot((t.x + 0.5) / 2 ** t.z - wx - direction[0] * ahead, (t.y + 0.5) / 2 ** t.z - wy - direction[1] * ahead)
        const missing = radius > 0 ? tilesAround(SKYLINE_ZOOM, wx, wy, radius / metresPerWorld) : []
        const wanted = missing
            .filter((tile) => !this.#tiles.has(tileKey(tile)))
            .sort((a, b) => urgency(a) - urgency(b))
            .map(tileKey)
        // What is under way may finish.
        this.#loader.want(mayLoad ? wanted : wanted.filter((key) => this.#loader.isLoading(key)))
    }

    /** Lets boxes rise and sink. Returns whether any are still moving. */
    animate(seconds: number): boolean {
        let moving = false
        for (const { active, grown, mesh } of this.#tiles.values()) {
            const goal = active ? 1 : 0
            if (grown.value !== goal) {
                const step = seconds / GROW_SECONDS
                grown.value = goal ? Math.min(1, grown.value + step) : Math.max(0, grown.value - step)
                moving = true
            }
            mesh.visible = grown.value > 0
        }
        return moving
    }

    dispose(): void {
        this.#loader.dispose()
        for (const [key, tile] of this.#tiles) this.#remove(key, tile)
    }

    get #tileMetres(): number {
        return this.#origin.metresPerWorld / 2 ** SKYLINE_ZOOM
    }

    /** Hides boxes where the real buildings are, and brings them back where those are gone. */
    #replace({ boxes, hidden, replaced: before }: SkylineTile, replaced: ReadonlySet<number>): void {
        for (const group of boxes.groups) {
            const isReplaced = replaced.has(blockKey(group.blockX, group.blockY))
            if (isReplaced === before.has(group)) continue
            if (isReplaced) before.add(group)
            else before.delete(group)
            hidden.array.fill(isReplaced ? 1 : 0, group.start, group.end)
            hidden.needsUpdate = true
        }
    }

    #add(key: string, skyline: Skyline): void {
        const [z, x, y] = key.split('/').map(Number)
        const boxes = arrangeBoxes(skyline, x, y, BLOCKS)
        const drawn = createBoxGeometry(boxes)
        const grown = { value: 0 }
        const material = createBoxMaterial({
            uElevation: this.#elevation,
            uHalfTile: this.#halfTile,
            uGlow: this.#glow,
            uPlain: this.#plain,
            uGrown: grown,
        })
        const mesh = new THREE.Mesh(drawn.geometry, material)
        mesh.visible = false
        const tile: SkylineTile = { ...drawn, tile: { z, x, y }, boxes, replaced: new Set(), mesh, grown, active: false }
        this.#paint(tile)
        this.#halfTile.value = this.#tileMetres / 2
        this.#place(tile)
        this.#tiles.set(key, tile)
        this.group.add(mesh)
    }

    #paint({ boxes, walls, roofs }: SkylineTile): void {
        const painted = paintBoxes(boxes, this.#detail, this.#realColors)
        walls.array.set(painted.walls)
        roofs.array.set(painted.roofs)
        walls.needsUpdate = roofs.needsUpdate = true
    }

    #place({ tile, boxes, mesh, geometry }: SkylineTile): void {
        const [x, z] = this.#origin.toScene((tile.x + 0.5) / 2 ** tile.z, (tile.y + 0.5) / 2 ** tile.z)
        mesh.position.set(x, 0, z)
        // Three.js cannot see where the shader puts boxes, so state the real bounds.
        const half = this.#tileMetres / 2
        geometry.boundingSphere = new THREE.Sphere(
            new THREE.Vector3(0, boxes.highest / 2, 0),
            Math.hypot(half, half, boxes.highest / 2) * 1.05,
        )
    }

    #remove(key: string, { mesh, geometry }: SkylineTile): void {
        this.group.remove(mesh)
        // The box itself is shared by all, and simply uploaded again if it was the last.
        geometry.dispose()
        mesh.material.dispose()
        this.#tiles.delete(key)
    }
}
