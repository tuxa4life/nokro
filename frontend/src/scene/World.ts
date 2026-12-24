import { lonLatToWorld, worldToLonLat } from '@nokro/shared'
import * as THREE from 'three'
import { Buildings, type PickedBuilding } from './Buildings.ts'
import type { Detail } from './facades.ts'
import { FlyControls } from './FlyControls.ts'
import { Ground } from './Ground.ts'
import { blendMoods, MOODS, type Mood, type Time } from './moods.ts'
import { Origin } from './origin.ts'
import { Sky } from './sky.ts'
import { SKYLINE_METRES, SkylineLayer } from './SkylineLayer.ts'
import { Terrain } from './Terrain.ts'
import { Trees } from './Trees.ts'
import { MAX_HEIGHT, MAX_LATITUDE, MIN_HEIGHT, type View } from './view.ts'

/** The scene's zero point is moved to the camera once it is this far away. */
const RECENTRE_METRES = 3000
/** Seen from higher up, single buildings are smaller than a pixel. */
const MAX_BUILDING_HEIGHT = 7000
/** Flying low follows the hills; above this the height above sea level stays the same. */
const FOLLOW_HILLS_BELOW = 1500
/** How far the ground reaches from low down. Haze hides its end, and must leave the skyline visible. */
const HAZY_METRES = 20_000
const CLEAR_METRES = 30_000
const MAX_FRAME_SECONDS = 0.1
/** How long it takes the light to change to another time of day. */
const MOOD_SECONDS = 1.2

const MIN_WY = lonLatToWorld(0, MAX_LATITUDE)[1]
const { clamp, degToRad, radToDeg, euclideanModulo } = THREE.MathUtils

export interface WorldSettings {
    /** Metres around the camera in which buildings are shown. */
    radius: number
    flat: boolean
    showMap: boolean
    /** In woods and parks. */
    trees: boolean
    /** Lets water on the map reflect the sky. */
    water: boolean
    /** Gives buildings the colours they have in OpenStreetMap, where it has any. */
    realColors: boolean
    /** Shows tall buildings much further than the others. */
    skyline: boolean
    /** How much of the buildings' facades is drawn. */
    detail: Detail
    time: Time
}

export interface WorldStatus {
    loading: boolean
    /** A map service keeps failing. Loading goes on by itself. */
    struggling: boolean
    /** Buildings on display. */
    buildings: number
}

interface WorldEvents {
    onStatus: (status: WorldStatus) => void
    onPick: (building: PickedBuilding | null) => void
}

/**
 * Owns everything Three.js: a globe-sized map that loads around the camera. It
 * draws a frame only when something changed, so standing still costs nothing.
 */
export class World {
    readonly #events: WorldEvents
    readonly #renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    readonly #scene = new THREE.Scene()
    readonly #camera = new THREE.PerspectiveCamera(60, 1, 1, 10_000)
    readonly #fog = new THREE.Fog('#ffffff')
    readonly #sky = new Sky()
    readonly #sun = new THREE.DirectionalLight()
    readonly #ambient = new THREE.AmbientLight()
    /** The light at the moment, and the change it is going through. */
    #mood: Mood
    #moodChange: { from: Mood; to: Mood; progress: number } | null = null

    readonly #origin = new Origin()
    readonly #terrain: Terrain
    readonly #ground: Ground
    readonly #buildings: Buildings
    readonly #trees: Trees
    readonly #skyline: SkylineLayer
    readonly #controls: FlyControls
    readonly #resizeObserver: ResizeObserver

    #settings: WorldSettings
    /** Height above ground to keep until the ground's height is known. */
    #landing: number | null = null
    /** Whether the visitor has moved since the last jump. */
    #moved = false
    #frame = 0
    #lastFrame = 0
    #status: WorldStatus = { loading: false, struggling: false, buildings: 0 }
    readonly #viewListeners = new Set<(view: View) => void>()

    constructor(container: HTMLElement, view: View, settings: WorldSettings, events: WorldEvents) {
        this.#events = events
        this.#settings = settings

        this.#terrain = new Terrain(this.#invalidate)
        this.#ground = new Ground(this.#origin, this.#terrain, this.#renderer.capabilities.getMaxAnisotropy(), this.#invalidate)
        const wallsStartFirst = this.#useFirstCorners()
        this.#renderer.domElement.addEventListener('webglcontextrestored', this.#useFirstCorners)
        this.#buildings = new Buildings(this.#origin, wallsStartFirst, this.#invalidate)
        this.#trees = new Trees(this.#origin, this.#terrain, this.#invalidate)
        this.#skyline = new SkylineLayer(this.#origin, this.#invalidate)
        this.#controls = new FlyControls(this.#camera, this.#renderer.domElement, {
            onChange: () => {
                this.#moved = true
                this.#invalidate()
            },
            onClick: this.#pick,
            groundHit: this.#groundHit,
        })

        const layers = [this.#ground, this.#buildings, this.#trees, this.#skyline]
        this.#scene.add(...layers.map(({ group }) => group), this.#sky.mesh, this.#sun, this.#ambient)
        this.#mood = MOODS[settings.time]
        this.#showMood(this.#mood)
        this.#scene.fog = this.#fog

        this.#renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
        container.prepend(this.#renderer.domElement)
        this.#resizeObserver = new ResizeObserver(() => this.#resize(container))
        this.#resizeObserver.observe(container)
        this.#resize(container)

        this.#buildings.setFlat(settings.flat)
        this.#trees.setFlat(settings.flat)
        this.#skyline.setFlat(settings.flat)
        this.applySettings(settings)
        this.jumpTo(view)

        // For inspecting the scene from the browser console.
        if (import.meta.env.DEV) {
            Object.assign(window, { __nokro: { renderer: this.#renderer, scene: this.#scene, camera: this.#camera, world: this } })
        }
    }

    get moved(): boolean {
        return this.#moved
    }

    get view(): View {
        const [wx, wy] = this.#position()
        const [lon, lat] = worldToLonLat(wx - Math.floor(wx), wy)
        return {
            lat,
            lon,
            height: this.#landing ?? this.#heightAboveGround(),
            heading: euclideanModulo(radToDeg(this.#controls.heading), 360),
            pitch: radToDeg(this.#controls.pitch),
        }
    }

    /** Calls back now and whenever the view changes, up to once per frame. Returns how to stop. */
    onView(listener: (view: View) => void): () => void {
        this.#viewListeners.add(listener)
        listener(this.view)
        return () => this.#viewListeners.delete(listener)
    }

    jumpTo({ lat, lon, height, heading, pitch }: View): void {
        this.#origin.moveTo(...lonLatToWorld(lon, lat))
        this.#ground.place()
        this.#buildings.place()
        this.#trees.place()
        this.#skyline.place()
        this.#buildings.clearHighlight()
        this.#events.onPick(null)

        this.#camera.position.set(0, height, 0)
        this.#landing = height
        this.#controls.stop()
        this.#controls.heading = degToRad(heading)
        this.#controls.pitch = degToRad(pitch)
        this.#moved = false
        this.#invalidate()
    }

    faceNorth(): void {
        this.#controls.heading = 0
        this.#invalidate()
    }

    applySettings(settings: WorldSettings): void {
        const height = this.#heightAboveGround()
        const { flat, detail, time } = this.#settings
        const flatChanged = settings.flat !== flat
        this.#settings = settings
        this.#ground.setMapVisible(settings.showMap)
        this.#ground.setFlat(settings.flat)
        this.#ground.setShiny(settings.water)
        this.#buildings.setDetail(settings.detail)
        this.#buildings.setRealColors(settings.realColors)
        this.#skyline.setLook(settings.detail, settings.realColors)
        this.#trees.setEnabled(settings.trees)
        if (settings.detail !== detail) this.#events.onPick(null)
        if (settings.time !== time) this.#moodChange = { from: this.#mood, to: MOODS[settings.time], progress: 0 }
        if (flatChanged) {
            this.#buildings.setFlat(settings.flat)
            this.#trees.setFlat(settings.flat)
            this.#skyline.setFlat(settings.flat)
            this.#events.onPick(null)
            // Stay as high above the ground as before.
            this.#camera.position.y = height + this.#groundAt(...this.#position())
        }
        this.#invalidate()
    }

    clearPick(): void {
        this.#buildings.clearHighlight()
        this.#invalidate()
    }

    setEnabled(enabled: boolean): void {
        this.#controls.setEnabled(enabled)
    }

    dispose(): void {
        cancelAnimationFrame(this.#frame)
        this.#resizeObserver.disconnect()
        this.#controls.dispose()
        this.#terrain.dispose()
        this.#ground.dispose()
        this.#buildings.dispose()
        this.#trees.dispose()
        this.#skyline.dispose()
        this.#sky.dispose()
        this.#renderer.dispose()
        this.#renderer.domElement.remove()
    }

    /**
     * Lets triangles take constant values from their first corner. Most graphics
     * cards work that way, and WebGL's own rule, the last one, slows them down.
     * Returns whether the browser can.
     */
    readonly #useFirstCorners = (): boolean => {
        const extension = this.#renderer.getContext().getExtension('WEBGL_provoking_vertex')
        extension?.provokingVertexWEBGL(extension.FIRST_VERTEX_CONVENTION_WEBGL)
        return extension !== null
    }

    #position(): [wx: number, wy: number] {
        return this.#origin.toWorld(this.#camera.position.x, this.#camera.position.z)
    }

    #groundAt(wx: number, wy: number): number {
        return this.#settings.flat ? 0 : (this.#terrain.heightAt(wx, wy) ?? 0)
    }

    #heightAboveGround(): number {
        return Math.max(MIN_HEIGHT, this.#camera.position.y - this.#groundAt(...this.#position()))
    }

    #resize(container: HTMLElement): void {
        const { clientWidth: width, clientHeight: height } = container
        if (width === 0 || height === 0) return
        this.#camera.aspect = width / height
        this.#renderer.setSize(width, height)
        this.#invalidate()
    }

    /** Asks for one new frame, however many changes arrive before it. */
    readonly #invalidate = (): void => {
        this.#frame ||= requestAnimationFrame(this.#render)
    }

    readonly #render = (now: number): void => {
        this.#frame = 0
        const seconds = clamp((now - this.#lastFrame) / 1000, 0.001, MAX_FRAME_SECONDS)
        this.#lastFrame = now

        const moving = this.#move(seconds)
        const [wx, wy] = this.#position()
        const height = this.#heightAboveGround()
        const distance = this.#setRange(height)

        const { heading } = this.#controls
        const direction: [number, number] = [Math.sin(heading), -Math.cos(heading)]
        const { radius, skyline } = this.#settings
        const canSeeBuildings = height < MAX_BUILDING_HEIGHT
        this.#buildings.update({ wx, wy, direction, radius: canSeeBuildings ? radius : 0 })
        this.#trees.update({ wx, wy, y: this.#camera.position.y, height, direction, radius })
        const growing = [this.#buildings.animate(seconds), this.#trees.animate(seconds)]
        this.#skyline.update({
            wx,
            wy,
            direction,
            radius: canSeeBuildings && skyline ? SKYLINE_METRES : 0,
            findReplaced: () => this.#buildings.complete,
            mayLoad: !this.#buildings.busy,
        })
        growing.push(this.#skyline.animate(seconds))
        const dawning = this.#changeMood(seconds)
        this.#ground.update({
            camera: this.#camera,
            wx,
            wy,
            height,
            distance,
            screenHeight: Math.min(1200, this.#renderer.domElement.clientHeight),
        })
        this.#renderer.render(this.#scene, this.#camera)

        this.#report()
        if (moving || growing.includes(true) || dawning) this.#invalidate()
        else this.#lastFrame = 0
    }

    /** Moves the light towards the chosen time of day. Returns whether it is still changing. */
    #changeMood(seconds: number): boolean {
        const change = this.#moodChange
        if (!change) return false
        change.progress = Math.min(1, change.progress + seconds / MOOD_SECONDS)
        this.#showMood(blendMoods(change.from, change.to, THREE.MathUtils.smoothstep(change.progress, 0, 1)))
        if (change.progress === 1) this.#moodChange = null
        return this.#moodChange !== null
    }

    #showMood(mood: Mood): void {
        this.#mood = mood
        this.#sky.setMood(mood)
        this.#fog.color.copy(mood.horizon)
        this.#sun.position.copy(mood.direction)
        this.#sun.color.copy(mood.sun)
        this.#sun.intensity = mood.sunIntensity
        this.#ambient.color.copy(mood.ambient)
        this.#ambient.intensity = mood.ambientIntensity
        this.#ground.setMood(mood)
        this.#buildings.setGlow(mood.windows)
        this.#skyline.setGlow(mood.windows)
    }

    /** Flies, lands and keeps the camera above ground. Returns whether it is still moving. */
    #move(seconds: number): boolean {
        const { position } = this.#camera
        const before = this.#position()
        const heightBefore = this.#landing ?? this.#heightAboveGround()
        const yBefore = position.y
        const flying = this.#controls.update(seconds, heightBefore)

        let [wx, wy] = this.#position()
        if (wy < MIN_WY || wy > 1 - MIN_WY) {
            wy = clamp(wy, MIN_WY, 1 - MIN_WY)
            position.z = this.#origin.toScene(wx, wy)[1]
        }
        const ground = this.#groundAt(wx, wy)
        if (this.#landing !== null) {
            // Arriving somewhere new: the height counts from ground that is still loading.
            this.#landing = Math.max(MIN_HEIGHT, this.#landing + position.y - yBefore)
            position.y = ground + this.#landing
            if (this.#settings.flat || this.#terrain.isDetailedAt(wx, wy)) this.#landing = null
        } else {
            const follow = clamp(1 - heightBefore / FOLLOW_HILLS_BELOW, 0, 1)
            position.y += (ground - this.#groundAt(...before)) * follow
        }
        position.y = clamp(position.y, ground + MIN_HEIGHT, ground + MAX_HEIGHT)

        if (Math.hypot(position.x, position.z) > RECENTRE_METRES) {
            this.#origin.moveTo(wx, wy)
            this.#controls.shift(-position.x, -position.z)
            position.setX(0).setZ(0)
            this.#ground.place()
            this.#buildings.place()
            this.#trees.place()
            this.#skyline.place()
        }
        return flying
    }

    /** Sees further from higher up. Returns how far, in metres. */
    #setRange(height: number): number {
        const distance = Math.min(500_000, (this.#settings.skyline ? CLEAR_METRES : HAZY_METRES) + height * 14)
        this.#fog.near = distance * 0.25
        this.#fog.far = distance * 0.95
        this.#camera.far = distance * 1.3
        // As far out as possible: it decides how finely depth is told apart.
        this.#camera.near = clamp(height * 0.08, 0.5, 400)
        this.#camera.updateProjectionMatrix()
        return distance
    }

    #report(): void {
        const status: WorldStatus = {
            loading: this.#buildings.busy,
            struggling: this.#buildings.struggling || this.#terrain.struggling,
            buildings: this.#buildings.shown,
        }
        const { loading, struggling, buildings } = this.#status
        if (status.loading !== loading || status.struggling !== struggling || status.buildings !== buildings) {
            this.#status = status
            this.#events.onStatus(status)
        }
        const { view } = this
        for (const listener of this.#viewListeners) listener(view)
    }

    readonly #pick = (ray: THREE.Ray): void => {
        const picked = this.#buildings.pick(ray)
        const ground = this.#groundHit(ray)
        // A hill may be in front of the building.
        const hidden = picked && ground && ground.distanceTo(ray.origin) < picked.distance - 15
        if (hidden) this.#buildings.clearHighlight()
        this.#events.onPick(hidden ? null : picked)
        this.#invalidate()
    }

    /** Follows a ray until it is below the ground, then closes in on the spot. */
    readonly #groundHit = (ray: THREE.Ray): THREE.Vector3 | null => {
        const point = new THREE.Vector3()
        const above = (t: number) => {
            ray.at(t, point)
            return point.y - this.#groundAt(...this.#origin.toWorld(point.x, point.z))
        }
        let near = 0
        let step = Math.max(2, this.#heightAboveGround() * 0.1)
        for (let far = step; far < this.#camera.far; far += step) {
            if (above(far) <= 0) {
                for (let i = 0; i < 16; i++) {
                    const middle = (near + far) / 2
                    if (above(middle) <= 0) far = middle
                    else near = middle
                }
                return ray.at(far, new THREE.Vector3())
            }
            near = far
            step *= 1.04
        }
        return null
    }
}
