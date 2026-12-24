import * as THREE from 'three'
import { createGroundGeometry } from './groundGeometry.ts'
import { Loader } from './Loader.ts'
import type { Mood } from './moods.ts'
import type { Origin } from './origin.ts'
import { Terrain } from './Terrain.ts'
import { distanceToTile, selectTiles, tileKey, tilesAround, tileUrl, type Tile } from './tiles.ts'
import { Water } from './water.ts'

const TILE_TIMEOUT_MS = 15_000
const CONCURRENT_IMAGES = 6
const LAND_COLOR = '#e8e6e1' // OSM's land tone, for ground without a map

const MIN_ZOOM = 4
const MAX_ZOOM = 18
/** A tile is replaced by its four children once it would cover more pixels than this. */
const MAX_TILE_PIXELS = 380
/** Images kept, about 350 KB of graphics memory each. */
const MAX_IMAGES = 400

interface GroundTile {
    tile: Tile
    mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>
}

export interface GroundView {
    camera: THREE.PerspectiveCamera
    /** The camera's position on the globe and its height above the ground. */
    wx: number
    wy: number
    height: number
    /** How far to draw, in metres. */
    distance: number
    screenHeight: number
}

/** The endless map on the hills: detailed near the visitor and coarser further away. */
export class Ground {
    readonly group = new THREE.Group()

    readonly #origin: Origin
    readonly #terrain: Terrain
    readonly #anisotropy: number
    readonly #blank: THREE.DataTexture
    readonly #water: Water
    readonly #images: Loader<THREE.Texture | null>
    /** `null` where the map has no image. Least recently used first. */
    readonly #textures = new Map<string, THREE.Texture | null>()
    readonly #tiles = new Map<string, GroundTile>()
    #showMap = true
    #flat = false

    readonly #frustum = new THREE.Frustum()
    readonly #matrix = new THREE.Matrix4()
    readonly #box = new THREE.Box3()

    constructor(origin: Origin, terrain: Terrain, anisotropy: number, onChange: () => void) {
        this.#origin = origin
        this.#terrain = terrain
        this.#anisotropy = Math.min(8, anisotropy)
        this.#blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
        this.#blank.needsUpdate = true
        this.#water = new Water(this.#anisotropy)
        this.#images = new Loader({
            concurrency: CONCURRENT_IMAGES,
            load: (key, signal) => this.#loadImage(key, signal),
            onLoad: (key, texture) => {
                this.#textures.set(key, texture)
                const waiting = this.#tiles.get(key) // shown without its map so far
                if (waiting) this.#paint(waiting.mesh.material, key)
                onChange()
            },
        })
    }

    get busy(): boolean {
        return this.#images.busy
    }

    setMapVisible(visible: boolean): void {
        this.#showMap = visible
        for (const [key, { mesh }] of this.#tiles) this.#paint(mesh.material, key)
    }

    /** Whether water shines, where the map shows any. */
    setShiny(shiny: boolean): void {
        this.#water.setEnabled(shiny)
    }

    setMood(mood: Mood): void {
        this.#water.setMood(mood)
    }

    setFlat(flat: boolean): void {
        this.#flat = flat
        this.place()
    }

    /** Puts every tile where it belongs after the scene's origin moved. */
    place(): void {
        this.#water.place(this.#origin)
        for (const { tile, mesh } of this.#tiles.values()) this.#place(tile, mesh)
    }

    update(view: GroundView): void {
        const { metresPerWorld } = this.#origin
        const { camera, wx, wy, height } = view
        camera.updateMatrixWorld()
        this.#matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        this.#frustum.setFromProjectionMatrix(this.#matrix)

        const distanceTo = (tile: Tile) => Math.hypot(distanceToTile(tile, wx, wy) * metresPerWorld, height)
        const pixelsPerRadian = view.screenHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
        const pixels = (tile: Tile) => (metresPerWorld / 2 ** tile.z / distanceTo(tile)) * pixelsPerRadian

        const radius = view.distance / metresPerWorld
        const rootZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.floor(Math.log2(1 / radius))))
        const { draw, missing } = selectTiles(tilesAround(rootZoom, wx, wy, radius), {
            isVisible: (tile) => distanceToTile(tile, wx, wy) <= radius && this.#inView(tile),
            needsDetail: (tile) => tile.z < MAX_ZOOM && pixels(tile) > MAX_TILE_PIXELS,
            isReady: (tile) => this.#prepare(tile) !== undefined,
        })

        for (const { mesh } of this.#tiles.values()) mesh.visible = false
        for (const tile of draw) {
            const key = tileKey(tile)
            this.#tiles.get(key)!.mesh.visible = true
            this.#touch(key)
        }

        // Largest on screen first: the coarse overview, then what is nearest.
        missing.sort((a, b) => pixels(b) - pixels(a))
        this.#terrain.want([{ z: 14, x: Math.floor(wx * 2 ** 14), y: Math.floor(wy * 2 ** 14) }, ...missing])
        this.#images.want(this.#showMap ? missing.map(tileKey).filter((key) => !this.#textures.has(key)) : [])
        this.#evict()
    }

    dispose(): void {
        this.#images.dispose()
        for (const key of [...this.#tiles.keys()]) this.#drop(key)
        for (const texture of this.#textures.values()) texture?.dispose()
        this.#blank.dispose()
        this.#water.dispose()
    }

    async #loadImage(key: string, signal: AbortSignal): Promise<THREE.Texture | null> {
        const [z, x, y] = key.split('/').map(Number)
        const response = await fetch(tileUrl({ z, x, y }), {
            signal: AbortSignal.any([signal, AbortSignal.timeout(TILE_TIMEOUT_MS)]),
        })
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        // Decoded off the main thread.
        const texture = new THREE.Texture(await createImageBitmap(await response.blob()))
        texture.flipY = false
        texture.colorSpace = THREE.SRGBColorSpace
        texture.anisotropy = this.#anisotropy
        texture.needsUpdate = true
        return texture
    }

    /** The tile's mesh, made as soon as its hills and its map have arrived. */
    #prepare(tile: Tile): GroundTile | undefined {
        const key = tileKey(tile)
        const existing = this.#tiles.get(key)
        if (existing) return !this.#showMap || this.#textures.has(key) ? existing : undefined

        if (this.#showMap && !this.#textures.has(key)) return undefined
        const terrain = this.#terrain.get(Terrain.sourceOf(tile))
        if (!terrain) return undefined

        const size = this.#origin.metresPerWorld / 2 ** tile.z
        const geometry = createGroundGeometry(tile, terrain, size / 24)
        const mesh = new THREE.Mesh(geometry, this.#water.createMaterial())
        mesh.frustumCulled = false // already decided by #inView
        mesh.visible = false
        this.#paint(mesh.material, key)
        this.#place(tile, mesh)
        this.group.add(mesh)
        const made = { tile, mesh }
        this.#tiles.set(key, made)
        return made
    }

    #paint(material: THREE.MeshLambertMaterial, key: string): void {
        const texture = this.#showMap ? this.#textures.get(key) : null
        // Always some texture: switching between with and without would compile another shader.
        material.map = texture ?? this.#blank
        material.color.set(texture ? 'white' : LAND_COLOR)
    }

    #place({ z, x, y }: Tile, mesh: THREE.Mesh): void {
        const size = this.#origin.metresPerWorld / 2 ** z
        const [sceneX, sceneZ] = this.#origin.toScene(x / 2 ** z, y / 2 ** z)
        mesh.position.set(sceneX, 0, sceneZ)
        mesh.scale.set(-size, this.#flat ? 1e-4 : 1, -size)
    }

    #inView(tile: Tile): boolean {
        const size = this.#origin.metresPerWorld / 2 ** tile.z
        const [x, z] = this.#origin.toScene(tile.x / 2 ** tile.z, tile.y / 2 ** tile.z)
        const terrain = this.#terrain.covering(tile)
        this.#box.min.set(x - size, this.#flat ? 0 : (terrain?.lowest ?? 0), z - size)
        this.#box.max.set(x, this.#flat ? 0 : (terrain?.highest ?? 9000), z)
        return this.#frustum.intersectsBox(this.#box)
    }

    /** Marks a tile as recently used. */
    #touch(key: string): void {
        const tile = this.#tiles.get(key)!
        this.#tiles.delete(key)
        this.#tiles.set(key, tile)
        const texture = this.#textures.get(key)
        if (texture !== undefined) {
            this.#textures.delete(key)
            this.#textures.set(key, texture)
        }
    }

    #evict(): void {
        for (const [key, { mesh }] of this.#tiles) {
            if (this.#tiles.size <= MAX_IMAGES) break
            if (!mesh.visible) this.#drop(key)
        }
        for (const [key, texture] of this.#textures) {
            if (this.#textures.size <= MAX_IMAGES) break
            if (this.#tiles.get(key)?.mesh.visible) continue
            if (this.#tiles.has(key)) this.#drop(key)
            texture?.dispose()
            this.#textures.delete(key)
        }
    }

    #drop(key: string): void {
        const { mesh } = this.#tiles.get(key)!
        this.group.remove(mesh)
        mesh.geometry.dispose()
        mesh.material.dispose()
        this.#tiles.delete(key)
    }
}
