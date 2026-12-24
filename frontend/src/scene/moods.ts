import * as THREE from 'three'

export const TIMES = ['day', 'sunset', 'night'] as const
export type Time = (typeof TIMES)[number]

/** Everything that makes the time of day. */
export interface Mood {
    zenith: THREE.Color
    /** The ground also fades into this with distance, so the edge of the map is never seen. */
    horizon: THREE.Color
    /** Towards the sun or the moon; east is -x and north is +z. */
    direction: THREE.Vector3
    sun: THREE.Color
    sunIntensity: number
    ambient: THREE.Color
    ambientIntensity: number
    /** Brightness of the sky around the sun, of the stars, and of lit windows, from 0 to 1. */
    halo: number
    stars: number
    windows: number
}

const DAY_SUN = 1.55
const daySun = new THREE.Vector3(0.55, 0.75, -0.4).normalize() // from the south-west

export const MOODS: Record<Time, Mood> = {
    day: {
        zenith: new THREE.Color('#5b9fdc'),
        horizon: new THREE.Color('#d3e6f2'),
        direction: daySun,
        sun: new THREE.Color('#ffffff'),
        sunIntensity: DAY_SUN,
        ambient: new THREE.Color('#ffffff'),
        // Together these leave flat ground exactly as bright as the map image.
        ambientIntensity: Math.PI - daySun.y * DAY_SUN,
        halo: 0,
        stars: 0,
        windows: 0,
    },
    sunset: {
        zenith: new THREE.Color('#5f78b4'),
        horizon: new THREE.Color('#f3c6a5'),
        direction: new THREE.Vector3(0.9, 0.3, 0.3).normalize(),
        sun: new THREE.Color('#ffae70'),
        sunIntensity: 3,
        ambient: new THREE.Color('#ead6d2'),
        ambientIntensity: 2,
        halo: 1,
        stars: 0,
        windows: 0.4,
    },
    night: {
        zenith: new THREE.Color('#080e22'),
        horizon: new THREE.Color('#1f2c48'),
        direction: new THREE.Vector3(-0.5, 0.7, -0.45).normalize(),
        sun: new THREE.Color('#a9bfff'),
        sunIntensity: 0.32,
        ambient: new THREE.Color('#8fa3dc'),
        ambientIntensity: 0.42,
        halo: 0,
        stars: 1,
        windows: 1,
    },
}

const copyOf = (mood: Mood): Mood => ({
    ...mood,
    zenith: mood.zenith.clone(),
    horizon: mood.horizon.clone(),
    direction: mood.direction.clone(),
    sun: mood.sun.clone(),
    ambient: mood.ambient.clone(),
})

/** A mood between two others; `t` runs from 0 to 1. */
export const blendMoods = (from: Mood, to: Mood, t: number): Mood => {
    const mix = (a: number, b: number) => a + (b - a) * t
    const mood = copyOf(from)
    mood.zenith.lerp(to.zenith, t)
    mood.horizon.lerp(to.horizon, t)
    mood.direction.lerp(to.direction, t).normalize()
    mood.sun.lerp(to.sun, t)
    mood.ambient.lerp(to.ambient, t)
    mood.sunIntensity = mix(from.sunIntensity, to.sunIntensity)
    mood.ambientIntensity = mix(from.ambientIntensity, to.ambientIntensity)
    mood.halo = mix(from.halo, to.halo)
    mood.stars = mix(from.stars, to.stars)
    mood.windows = mix(from.windows, to.windows)
    return mood
}
