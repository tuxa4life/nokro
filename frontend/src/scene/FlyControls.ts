import * as THREE from 'three'
import { belongsToElement } from '../keyboard.ts'
import { MAX_PITCH, MIN_PITCH } from './view.ts'

const LOOK_SPEED = 0.0028 // radians per pixel
const DRAG_THRESHOLD = 5 // pixels before a click becomes a drag
/** Metres per second for each metre above the ground, so any height feels the same. */
const SPEED_PER_HEIGHT = 0.55
const MIN_SPEED = 18
const FAST_FACTOR = 4
/** How quickly movement starts and stops, per second. */
const RESPONSE = 9
/** Part of the distance to the ground covered by one notch of the wheel. */
const ZOOM_STEP = 0.16
const WHEEL_NOTCH = 100

// Physical keys, so that it works with any keyboard layout.
const KEYS: Record<string, [right: number, up: number, forward: number]> = {
    KeyW: [0, 0, 1],
    ArrowUp: [0, 0, 1],
    KeyS: [0, 0, -1],
    ArrowDown: [0, 0, -1],
    KeyA: [-1, 0, 0],
    ArrowLeft: [-1, 0, 0],
    KeyD: [1, 0, 0],
    ArrowRight: [1, 0, 0],
    Space: [0, 1, 0],
    KeyE: [0, 1, 0],
    KeyQ: [0, -1, 0],
    KeyC: [0, -1, 0],
}
const FAST_KEYS = ['ShiftLeft', 'ShiftRight']

interface ControlEvents {
    /** Something moved or will move: draw a frame. */
    onChange: () => void
    onClick: (ray: THREE.Ray) => void
    /** The ground under a ray, or null when it points at the sky. */
    groundHit: (ray: THREE.Ray) => THREE.Vector3 | null
}

/**
 * Keyboard to fly, right mouse button to look around, left to drag the map,
 * wheel to zoom to the pointer. On touch screens one finger drags the map; two
 * fingers zoom and look around.
 */
export class FlyControls {
    /** Radians, clockwise from north and up from the horizon. */
    heading = 0
    pitch = 0

    readonly #camera: THREE.PerspectiveCamera
    readonly #element: HTMLElement
    readonly #events: ControlEvents
    readonly #listeners = new AbortController()

    #enabled = true
    readonly #keys = new Set<string>()
    readonly #velocity = new THREE.Vector3()
    /** Zoom movement still to be made. */
    readonly #glide = new THREE.Vector3()

    readonly #pointers = new Map<number, { x: number; y: number }>()
    #mode: 'none' | 'look' | 'drag' = 'none'
    #travelled = 0
    /** The spot of ground that sticks to the pointer while dragging. */
    #grabbed: THREE.Vector3 | null = null

    constructor(camera: THREE.PerspectiveCamera, element: HTMLElement, events: ControlEvents) {
        this.#camera = camera
        this.#element = element
        this.#events = events
        camera.rotation.order = 'YXZ'
        element.style.touchAction = 'none'

        const options = { signal: this.#listeners.signal }
        window.addEventListener('keydown', this.#keyDown, options)
        window.addEventListener('keyup', (e) => this.#keys.delete(e.code), options)
        window.addEventListener('blur', () => this.#keys.clear(), options)
        element.addEventListener('pointerdown', this.#pointerDown, options)
        element.addEventListener('pointermove', this.#pointerMove, options)
        element.addEventListener('pointerup', this.#pointerUp, options)
        element.addEventListener('pointercancel', this.#pointerUp, options)
        element.addEventListener('wheel', this.#wheel, { ...options, passive: false })
        element.addEventListener('contextmenu', (e) => e.preventDefault(), options)
    }

    dispose(): void {
        this.#listeners.abort()
    }

    /** Off while a dialog covers the scene. */
    setEnabled(enabled: boolean): void {
        this.#enabled = enabled
        this.#keys.clear()
    }

    /** Forgets all movement, for example after a jump to another city. */
    stop(): void {
        this.#velocity.set(0, 0, 0)
        this.#glide.set(0, 0, 0)
        this.#grabbed = null
    }

    /** Keeps hold of the grabbed spot after the scene's origin moved. */
    shift(x: number, z: number): void {
        this.#grabbed?.add(new THREE.Vector3(x, 0, z))
    }

    /** Moves the camera. Returns whether there is more movement to come. */
    update(seconds: number, height: number): boolean {
        const wanted = new THREE.Vector3()
        let fast = false
        for (const code of this.#keys) {
            if (FAST_KEYS.includes(code)) fast = true
            if (KEYS[code]) wanted.add(new THREE.Vector3(...KEYS[code]))
        }
        if (wanted.lengthSq() > 0) {
            const speed = Math.max(MIN_SPEED, height * SPEED_PER_HEIGHT) * (fast ? FAST_FACTOR : 1)
            const [right, up, forward] = wanted.normalize().multiplyScalar(speed)
            const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)]
            // North is +Z and east is -X.
            wanted.set(-sin * forward - cos * right, up, cos * forward - sin * right)
        }

        const blend = 1 - Math.exp(-RESPONSE * seconds)
        this.#velocity.lerp(wanted, blend)
        const stopped = wanted.lengthSq() === 0 && this.#velocity.length() < Math.max(0.05, height * 0.002)
        if (stopped) this.#velocity.set(0, 0, 0)
        this.#camera.position.addScaledVector(this.#velocity, seconds)

        const glided = this.#glide.clone().multiplyScalar(blend)
        this.#camera.position.add(glided)
        this.#glide.sub(glided)
        if (this.#glide.length() < Math.max(0.01, height * 0.0005)) this.#glide.set(0, 0, 0)

        this.#aim()
        return !stopped || this.#glide.lengthSq() > 0
    }

    #aim(): void {
        // Unturned, a camera looks along -Z, which is south.
        this.#camera.rotation.set(this.pitch, Math.PI - this.heading, 0)
    }

    #rayAt(x: number, y: number): THREE.Ray {
        const { left, top, width, height } = this.#element.getBoundingClientRect()
        const raycaster = new THREE.Raycaster()
        this.#aim()
        this.#camera.updateMatrixWorld()
        raycaster.setFromCamera(new THREE.Vector2(((x - left) / width) * 2 - 1, 1 - ((y - top) / height) * 2), this.#camera)
        return raycaster.ray
    }

    #look(dx: number, dy: number): void {
        const { degToRad, clamp } = THREE.MathUtils
        this.heading = (this.heading + dx * LOOK_SPEED) % (2 * Math.PI)
        this.pitch = clamp(this.pitch - dy * LOOK_SPEED, degToRad(MIN_PITCH), degToRad(MAX_PITCH))
        this.#events.onChange()
    }

    /** Moves towards the ground under the pointer by a fraction of the distance; negative moves away. */
    #zoom(x: number, y: number, fraction: number): void {
        const ray = this.#rayAt(x, y)
        const { position } = this.#camera
        const hit = this.#events.groundHit(ray)
        const distance = hit ? hit.distanceTo(position) : Math.max(100, position.y)
        // Quick turns of the wheel add up, but must not pass through the ground.
        const left = Math.max(0, distance - Math.max(0, this.#glide.dot(ray.direction)))
        this.#glide.addScaledVector(ray.direction, left * fraction)
        this.#events.onChange()
    }

    /** Moves the map so that the grabbed spot is under the pointer again. */
    #drag(x: number, y: number): void {
        const { position } = this.#camera
        const ray = this.#rayAt(x, y)
        if (!this.#grabbed || ray.direction.y > -0.02) return
        const distance = (this.#grabbed.y - position.y) / ray.direction.y
        if (distance <= 0) return
        const reach = Math.max(200, position.distanceTo(this.#grabbed)) // near the horizon a pixel is miles
        const move = this.#grabbed.clone().sub(ray.at(distance, new THREE.Vector3())).setY(0).clampLength(0, reach)
        position.add(move)
        this.#events.onChange()
    }

    readonly #keyDown = (e: KeyboardEvent): void => {
        if (!this.#enabled || belongsToElement(e) || e.ctrlKey || e.metaKey || e.altKey) return
        if (!KEYS[e.code] && !FAST_KEYS.includes(e.code)) return
        if (KEYS[e.code]) e.preventDefault() // Space would press a button clicked earlier
        this.#keys.add(e.code)
        this.#events.onChange()
    }

    readonly #pointerDown = (e: PointerEvent): void => {
        ;(document.activeElement as HTMLElement | null)?.blur()
        this.#element.setPointerCapture(e.pointerId)
        this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
        this.#travelled = this.#pointers.size > 1 ? Infinity : 0
        this.#mode = e.button === 0 ? 'drag' : 'look'
        this.#glide.set(0, 0, 0)
        this.#grabbed = this.#mode === 'drag' ? this.#events.groundHit(this.#rayAt(e.clientX, e.clientY)) : null
    }

    readonly #pointerMove = (e: PointerEvent): void => {
        const before = this.#pointers.get(e.pointerId)
        if (!before) return
        const now = { x: e.clientX, y: e.clientY }
        const [dx, dy] = [now.x - before.x, now.y - before.y]
        this.#travelled += Math.hypot(dx, dy)

        if (this.#pointers.size === 2) {
            const other = [...this.#pointers].find(([id]) => id !== e.pointerId)![1]
            const spread = (p: { x: number; y: number }) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y))
            this.#zoom((now.x + other.x) / 2, (now.y + other.y) / 2, 1 - spread(before) / spread(now))
            this.#look(dx / 2, dy / 2) // half, because each finger reports its own movement
        } else if (this.#mode === 'look') {
            this.#look(dx, dy)
        } else if (this.#travelled > DRAG_THRESHOLD) {
            this.#drag(now.x, now.y)
        }
        this.#pointers.set(e.pointerId, now)
    }

    readonly #pointerUp = (e: PointerEvent): void => {
        if (!this.#pointers.delete(e.pointerId)) return
        const clicked = e.type === 'pointerup' && this.#mode === 'drag' && this.#travelled <= DRAG_THRESHOLD
        if (clicked) this.#events.onClick(this.#rayAt(e.clientX, e.clientY))
        // The finger that stays down goes on dragging from where it is.
        const [rest] = this.#pointers.values()
        this.#grabbed = rest ? this.#events.groundHit(this.#rayAt(rest.x, rest.y)) : null
        if (!rest) this.#mode = 'none'
    }

    readonly #wheel = (e: WheelEvent): void => {
        e.preventDefault()
        const pixels = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1)
        // Trackpad pinches arrive as small wheel steps with Ctrl.
        const notches = THREE.MathUtils.clamp((pixels / WHEEL_NOTCH) * (e.ctrlKey ? 5 : 1), -3, 3)
        this.#zoom(e.clientX, e.clientY, 1 - (1 - ZOOM_STEP) ** -notches)
    }
}
