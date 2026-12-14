import type { Ground, TilePlan } from '@atlas/shared'
import * as THREE from 'three'
import { applyElevation } from './elevation.ts'

const TILE_SIZE = 256
const TILE_TIMEOUT_MS = 15_000
const CONCURRENT_TILES = 4
const LAND_COLOR = '#e8e6e1' // OSM's land tone, shown until and wherever tiles are missing

const loadTile = async (url: string, signal: AbortSignal): Promise<ImageBitmap> => {
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TILE_TIMEOUT_MS)]) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return createImageBitmap(await response.blob())
}

/** Stitches the map tiles into one image. Throws when most of them are missing. */
const stitchTiles = async (plan: TilePlan, signal: AbortSignal): Promise<HTMLCanvasElement> => {
    const { zoom, xMin, yMin, columns, rows } = plan
    const canvas = document.createElement('canvas')
    canvas.width = columns * TILE_SIZE
    canvas.height = rows * TILE_SIZE
    const context = canvas.getContext('2d')!
    context.fillStyle = LAND_COLOR
    context.fillRect(0, 0, canvas.width, canvas.height)

    const total = columns * rows
    let next = 0
    let failed = 0
    const worker = async () => {
        while (next < total) {
            const index = next++
            const column = index % columns
            const row = Math.floor(index / columns)
            const url = `https://tile.openstreetmap.org/${zoom}/${xMin + column}/${yMin + row}.png`
            try {
                const image = await loadTile(url, signal).catch(() => loadTile(url, signal)) // one retry
                context.drawImage(image, column * TILE_SIZE, row * TILE_SIZE)
                image.close()
            } catch {
                signal.throwIfAborted()
                failed++
            }
        }
    }
    await Promise.all(Array.from({ length: CONCURRENT_TILES }, worker))
    if (failed > total / 2) throw new Error(`${failed} of ${total} map tiles failed to load`)
    return canvas
}

/** The terrain surface, plain until `loadMap` puts the map on it. */
export class GroundMesh extends THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
    readonly #tiles: TilePlan

    constructor({ center, size, segments, heights, tiles }: Ground, elevationFactor: THREE.IUniform<number>) {
        const geometry = new THREE.PlaneGeometry(size[0], size[1], segments, segments)
        geometry.deleteAttribute('normal')
        geometry.rotateX(Math.PI / 2) // lay flat, first row (north) towards +Z
        geometry.scale(-1, 1, 1) // east towards -X
        geometry.translate(center[0], 0, center[1])
        // Same order as the plane's own vertices: row by row from the north-west.
        geometry.setAttribute('aElevation', new THREE.BufferAttribute(heights, 1))

        // Unlit, so the map keeps its own colours.
        const material = new THREE.MeshBasicMaterial({ color: LAND_COLOR, side: THREE.DoubleSide })
        applyElevation(material, elevationFactor)
        super(geometry, material)
        this.frustumCulled = false // always spans the whole scene
        this.#tiles = tiles
    }

    async loadMap(maxAnisotropy: number, signal: AbortSignal): Promise<void> {
        const texture = new THREE.CanvasTexture(await stitchTiles(this.#tiles, signal))
        texture.colorSpace = THREE.SRGBColorSpace
        texture.anisotropy = Math.min(8, maxAnisotropy)
        this.material.map = texture
        this.material.color.set('white')
        this.material.needsUpdate = true
    }

    dispose(): void {
        this.geometry.dispose()
        this.material.map?.dispose()
        this.material.dispose()
    }
}
