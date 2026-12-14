import type { CityModel } from '@atlas/shared'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createBuildings } from './buildings.ts'
import { applyElevation } from './elevation.ts'
import { GroundMesh } from './ground.ts'
import { createSky } from './sky.ts'

const BUILDING_COLOR = '#E8E8E8'
const GROW_SECONDS = 2.5

interface SceneEvents {
    /** The view turned; degrees to rotate a needle so that it points north. */
    onHeading: (degrees: number) => void
    onGroundError: (message: string) => void
}

/**
 * Owns everything Three.js. It draws a frame only when something changed, so an
 * untouched city costs no GPU time.
 */
export class CityScene {
    readonly #renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    readonly #scene = new THREE.Scene()
    readonly #camera = new THREE.PerspectiveCamera(75, 1, 1, 15000)
    readonly #controls: OrbitControls
    readonly #sky = createSky()
    /** Buildings and ground of the current model; scaled vertically as it grows. */
    readonly #city = new THREE.Group()
    readonly #buildingMaterial = new THREE.MeshLambertMaterial({ color: BUILDING_COLOR, flatShading: true })
    readonly #elevationFactor = { value: 1 }
    readonly #events: SceneEvents
    readonly #direction = new THREE.Vector3()

    #buildings: THREE.Mesh[] = []
    #ground: GroundMesh | null = null
    #groundVisible = true
    #groundRequest = new AbortController()
    #growStart = 0
    #frame = 0

    constructor(container: HTMLElement, events: SceneEvents) {
        this.#events = events
        applyElevation(this.#buildingMaterial, this.#elevationFactor)

        const sun = new THREE.DirectionalLight(0xffffff, 1)
        sun.position.set(300, 500, 200)
        this.#scene.add(this.#sky, this.#city, new THREE.AmbientLight(0xffffff, 0.6), sun)
        this.#camera.position.set(0, 100, -200)

        this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
        container.prepend(this.#renderer.domElement)

        this.#controls = new OrbitControls(this.#camera, this.#renderer.domElement)
        this.#controls.enableDamping = true
        this.#controls.dampingFactor = 0.1
        this.#controls.maxPolarAngle = Math.PI / 2
        this.#controls.maxDistance = 8000
        this.#controls.addEventListener('change', this.#invalidate)

        window.addEventListener('resize', this.#resize)
        this.#resize()

        // For inspecting the scene from the browser console.
        if (import.meta.env.DEV) {
            Object.assign(window, { __atlas: { renderer: this.#renderer, scene: this.#scene, camera: this.#camera } })
        }
    }

    setModel(model: CityModel): void {
        this.#clearModel()
        this.#buildings = createBuildings(model, this.#buildingMaterial)
        this.#city.add(...this.#buildings)
        if (model.ground) this.#addGround(model.ground)
        this.#growStart = performance.now()
        this.#invalidate()
    }

    setElevated(elevated: boolean): void {
        this.#elevationFactor.value = elevated ? 1 : 0
        this.#invalidate()
    }

    setGroundVisible(visible: boolean): void {
        this.#groundVisible = visible
        if (this.#ground) this.#ground.visible = visible
        this.#invalidate()
    }

    dispose(): void {
        cancelAnimationFrame(this.#frame)
        window.removeEventListener('resize', this.#resize)
        this.#controls.dispose()
        this.#clearModel()
        this.#buildingMaterial.dispose()
        this.#sky.geometry.dispose()
        this.#sky.material.dispose()
        this.#renderer.dispose()
        this.#renderer.domElement.remove()
    }

    #addGround(data: NonNullable<CityModel['ground']>): void {
        const ground = new GroundMesh(data, this.#elevationFactor)
        ground.visible = this.#groundVisible
        this.#ground = ground
        this.#city.add(ground)

        this.#groundRequest = new AbortController()
        const { signal } = this.#groundRequest
        ground.loadMap(this.#renderer.capabilities.getMaxAnisotropy(), signal).then(this.#invalidate, (error: Error) => {
            if (!signal.aborted) this.#events.onGroundError(`Map ground unavailable: ${error.message}`)
        })
    }

    #clearModel(): void {
        this.#groundRequest.abort()
        this.#city.clear()
        for (const mesh of this.#buildings) mesh.geometry.dispose()
        this.#buildings = []
        this.#ground?.dispose()
        this.#ground = null
    }

    readonly #resize = (): void => {
        const { innerWidth: width, innerHeight: height } = window
        this.#camera.aspect = width / height
        this.#camera.updateProjectionMatrix()
        this.#renderer.setSize(width, height)
        this.#invalidate()
    }

    /** Asks for one new frame, however many changes arrive before it. */
    readonly #invalidate = (): void => {
        this.#frame ||= requestAnimationFrame(this.#render)
    }

    readonly #render = (now: number): void => {
        this.#frame = 0

        const grown = Math.min(1, Math.max(0, (now - this.#growStart) / 1000 / GROW_SECONDS))
        const seconds = grown * GROW_SECONDS
        this.#city.scale.y = grown === 1 ? 1 : Math.max(0.001, 1 - Math.exp(-1.8 * seconds * seconds))

        // Emits 'change', and with it the next frame, while the view still glides.
        this.#controls.update()

        const { x, z } = this.#camera.getWorldDirection(this.#direction)
        this.#events.onHeading(THREE.MathUtils.radToDeg(Math.atan2(x, z)))

        this.#renderer.render(this.#scene, this.#camera)
        if (grown < 1) this.#invalidate()
    }
}
