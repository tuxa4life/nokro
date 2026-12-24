import { BUILDING_ZOOM, terrainTileArea } from '@nokro/shared'
import * as THREE from 'three'
import { fetchTerrain, fetchTrees } from '../api/client.ts'
import { countAt, createForest, shareAloft, shareAt, TREE_BLOCKS, type TreeBlock, type TreeRange } from './forest.ts'
import { Loader } from './Loader.ts'
import type { Origin } from './origin.ts'
import type { Terrain } from './Terrain.ts'
import { createTreeGeometries, createTreeMaterial } from './treeMaterial.ts'
import { distanceToTile, tileKey, tilesAround, type Tile } from './tiles.ts'

const CONCURRENT = 2
const GROW_SECONDS = 0.9
const LOAD_AHEAD_METRES = 300
/** Tiles are kept a little longer than needed, so that turning back costs nothing. */
const KEEP_METRES = 1500
/** Beyond this, trees are drawn without trunks and with fewer sides. */
const SIMPLE_METRES = 350
/** The tallest trees, and a bit. */
const TALLEST_METRES = 25

/** Phones have less memory and slower graphics. */
const isHandheld = window.matchMedia('(pointer: coarse)').matches
const RANGE = isHandheld ? { full: 180, end: 1200 } : { full: 350, end: 2500 }

interface Block extends TreeBlock {
    mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>
    geometries: [near: THREE.InstancedBufferGeometry, far: THREE.InstancedBufferGeometry]
    grown: THREE.IUniform<number>
}

interface TreeTile {
    tile: Tile
    blocks: Block[]
}

export interface TreesView {
    wx: number
    wy: number
    /** The camera's height in the scene and above the ground, in metres. */
    y: number
    height: number
    /** Horizontal viewing direction in world space (x grows east, y grows south). */
    direction: [x: number, y: number]
    /** Metres around the camera in which buildings are shown. Trees do not go further. */
    radius: number
}

/** Streams the trees of woods and parks around the visitor. */
export class Trees {
    readonly group = new THREE.Group()

    readonly #origin: Origin
    readonly #loader: Loader<TreeBlock[]>
    readonly #tiles = new Map<string, TreeTile>()
    readonly #elevation = { value: 1 }
    readonly #halfTile = { value: 1 }
    readonly #range = { value: new THREE.Vector3(RANGE.full, RANGE.end, 1) }
    #enabled = true

    constructor(origin: Origin, terrain: Terrain, onChange: () => void) {
        this.#origin = origin
        this.#loader = new Loader({
            concurrency: CONCURRENT,
            cancel: true,
            load: async (key, signal) => {
                const [z, x, y] = key.split('/').map(Number)
                const tile = { z, x, y }
                // The ground usually has the heights already.
                const [grid, metres] = await Promise.all([
                    fetchTrees(tile, signal),
                    terrain.get(tile)?.metres ?? fetchTerrain(tile, signal),
                ])
                // The map repeats around the globe, but each tree has one address.
                const column = x - Math.floor(x / 2 ** z) * 2 ** z
                return createForest(grid, { ...terrainTileArea(z, column, y), metres }, column, y)
            },
            onLoad: (key, forest) => {
                this.#add(key, forest)
                onChange()
            },
        })
    }

    setEnabled(enabled: boolean): void {
        this.#enabled = enabled
    }

    setFlat(flat: boolean): void {
        this.#elevation.value = flat ? 0 : 1
        this.place()
    }

    /** Puts everything where it belongs after the scene's origin moved. */
    place(): void {
        this.#halfTile.value = this.#tileMetres / 2
        for (const tile of this.#tiles.values()) this.#place(tile)
    }

    /** Decides what to load, show and forget for a new position. */
    update({ wx, wy, y, height, direction, radius }: TreesView): void {
        const { metresPerWorld } = this.#origin
        const range: TreeRange = { full: RANGE.full, end: Math.min(RANGE.end, radius), aloft: shareAloft(height) }
        this.#range.value.set(range.full, range.end, range.aloft)
        // Distance counts upwards too: from high above, none are near.
        const reach = this.#enabled && range.aloft > 0 ? Math.sqrt(Math.max(0, range.end ** 2 - height ** 2)) : 0

        for (const [key, tile] of this.#tiles) {
            if (!this.#enabled || distanceToTile(tile.tile, wx, wy) * metresPerWorld > range.end + KEEP_METRES) this.#remove(key, tile)
        }
        const ahead = (reach * 0.3) / metresPerWorld
        const urgency = (t: Tile) =>
            Math.hypot((t.x + 0.5) / 2 ** t.z - wx - direction[0] * ahead, (t.y + 0.5) / 2 ** t.z - wy - direction[1] * ahead)
        const missing = reach > 0 ? tilesAround(BUILDING_ZOOM, wx, wy, (reach + LOAD_AHEAD_METRES) / metresPerWorld) : []
        this.#loader.want(
            missing
                .filter((tile) => !this.#tiles.has(tileKey(tile)))
                .sort((a, b) => urgency(a) - urgency(b))
                .map(tileKey),
        )

        const blockWorld = 1 / 2 ** BUILDING_ZOOM / TREE_BLOCKS
        for (const { tile, blocks } of this.#tiles.values()) {
            for (const { column, row, before, highest, mesh, geometries } of blocks) {
                const [west, north] = [tile.x / 2 ** tile.z + column * blockWorld, tile.y / 2 ** tile.z + row * blockWorld]
                const dx = Math.max(0, west - wx, wx - west - blockWorld) * metresPerWorld
                const dz = Math.max(0, north - wy, wy - north - blockWorld) * metresPerWorld
                const dy = Math.max(0, y - highest * this.#elevation.value - TALLEST_METRES)
                const distance = Math.hypot(dx, dy, dz)
                const shown = reach > 0 ? countAt(before, shareAt(distance, range)) : 0
                mesh.visible = shown > 0
                mesh.geometry = geometries[distance < SIMPLE_METRES ? 0 : 1]
                mesh.geometry.instanceCount = shown
            }
        }
    }

    /** Lets new trees grow. Returns whether any still are. */
    animate(seconds: number): boolean {
        let growing = false
        for (const { blocks } of this.#tiles.values()) {
            for (const { mesh, grown } of blocks) {
                if (!mesh.visible || grown.value === 1) continue
                grown.value = Math.min(1, grown.value + seconds / GROW_SECONDS)
                growing = true
            }
        }
        return growing
    }

    dispose(): void {
        this.#loader.dispose()
        for (const [key, tile] of this.#tiles) this.#remove(key, tile)
    }

    get #tileMetres(): number {
        return this.#origin.metresPerWorld / 2 ** BUILDING_ZOOM
    }

    #add(key: string, forest: TreeBlock[]): void {
        const [z, x, y] = key.split('/').map(Number)
        const blocks = forest.map((block): Block => {
            const geometries = createTreeGeometries(block.places, block.looks)
            const grown = { value: 0 }
            const uniforms = { uElevation: this.#elevation, uHalfTile: this.#halfTile, uRange: this.#range, uGrown: grown }
            const mesh = new THREE.Mesh(geometries[1], createTreeMaterial(uniforms))
            mesh.visible = false
            this.group.add(mesh)
            return { ...block, mesh, geometries, grown }
        })
        const tile = { tile: { z, x, y }, blocks }
        this.#tiles.set(key, tile)
        this.#halfTile.value = this.#tileMetres / 2
        this.#place(tile)
    }

    #place({ tile, blocks }: TreeTile): void {
        const [x, z] = this.#origin.toScene((tile.x + 0.5) / 2 ** tile.z, (tile.y + 0.5) / 2 ** tile.z)
        const size = this.#tileMetres / TREE_BLOCKS
        for (const { mesh, geometries, column, row, lowest, highest } of blocks) {
            mesh.position.set(x, 0, z)
            // Three.js cannot see where the shader puts trees, so state the real bounds.
            const fromMiddle = (index: number) => ((TREE_BLOCKS - 1) / 2 - index) * size
            const [low, high] = [lowest * this.#elevation.value, highest * this.#elevation.value + TALLEST_METRES]
            const sphere = new THREE.Sphere(
                new THREE.Vector3(fromMiddle(column), (low + high) / 2, fromMiddle(row)),
                Math.hypot(size / 2, size / 2, (high - low) / 2) + TALLEST_METRES / 2,
            )
            for (const geometry of geometries) geometry.boundingSphere = sphere
        }
    }

    #remove(key: string, { blocks }: TreeTile): void {
        for (const { mesh, geometries } of blocks) {
            this.group.remove(mesh)
            for (const geometry of geometries) geometry.dispose()
            mesh.material.dispose()
        }
        this.#tiles.delete(key)
    }
}
