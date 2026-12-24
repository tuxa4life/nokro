import * as THREE from 'three'
import type { Mood } from './moods.ts'
import type { Origin } from './origin.ts'

// The map image shows rivers, lakes and the sea in one colour that nothing else
// has. The ground's shader looks for it, so water reaches as far as the map does
// and costs no download. Maps in another style simply have no shine.
const MAP_WATER = '#aad3df'
/** How far a pixel's colour may be from that, in linear light: all the water, and none of the water. */
const TOLERANCE = [0.03, 0.12]
/** Seen from straight above, where little of the sky is reflected. */
const DEPTHS = '#7fb6cb'

/** The waves repeat this often around the globe, about every 150 m at the equator. */
const WAVES_AROUND_GLOBE = 2 ** 18
const WAVES_SIZE = 128

/** The same random numbers on every visit. */
const randomFrom = (seed: number) => () => {
    seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5
    return ((seed ^ (seed >>> 13)) >>> 0) / 2 ** 32
}

/**
 * Slopes of a choppy surface, west to east and north to south, around 128. Made
 * of sine waves that fit a whole number of times, so that copies join up.
 */
export const createWaves = (size: number): Uint8Array<ArrayBuffer> => {
    const random = randomFrom(7)
    const waves = Array.from({ length: 28 }, () => {
        const length = 2 + 12 * random()
        const angle = (random() - 0.5) * 2.4 // mostly along the wind
        return { x: Math.round(Math.cos(angle) * length), y: Math.round(Math.sin(angle) * length), phase: random() * 2 * Math.PI }
    })
    const slopes = new Float32Array(size * size * 2)
    let steepest = 0
    for (let row = 0; row < size; row++) {
        for (let column = 0; column < size; column++) {
            const at = (row * size + column) * 2
            for (const { x, y, phase } of waves) {
                const steepness = Math.cos(((x * column + y * row) / size) * 2 * Math.PI + phase) / Math.hypot(x, y, 1)
                slopes[at] += x * steepness
                slopes[at + 1] += y * steepness
            }
            steepest = Math.max(steepest, Math.abs(slopes[at]), Math.abs(slopes[at + 1]))
        }
    }
    const pixels = new Uint8Array(size * size * 4)
    for (let i = 0; i < size * size; i++) {
        pixels[i * 4] = Math.round(128 + (slopes[i * 2] / steepest) * 127)
        pixels[i * 4 + 1] = Math.round(128 + (slopes[i * 2 + 1] / steepest) * 127)
        pixels[i * 4 + 3] = 255
    }
    return pixels
}

const VERTEX_HEAD = `
    varying vec3 vPlace;
`
const FRAGMENT_HEAD = `
    uniform float uShine;
    uniform vec3 uMapWater;
    uniform vec3 uDepths;
    uniform vec3 uZenith;
    uniform vec3 uHorizon;
    uniform vec3 uSunDirection;
    uniform vec3 uSunColor;
    uniform float uHalo;
    uniform sampler2D uWaves;
    uniform vec3 uWavesPlace;
    varying vec3 vPlace;

    vec3 waterColor(vec2 waves, vec2 dx, vec2 dy) {
        // Large waves and small ones, turned and three times as dense. Whole numbers keep both free of seams.
        const mat2 turned = mat2(3.0, 1.0, -1.0, 3.0);
        vec2 slope = textureGrad(uWaves, waves, dx, dy).xy - 0.502;
        slope += textureGrad(uWaves, turned * waves, turned * dx, turned * dy).xy - 0.502;
        vec3 normal = normalize(vec3(slope.x * 0.16, 1.0, slope.y * 0.16));

        vec3 view = normalize(cameraPosition - vPlace);
        float facing = max(0.0, dot(normal, view));
        vec3 mirrored = reflect(-view, normal);
        mirrored.y = abs(mirrored.y);
        vec3 sky = mix(uHorizon, uZenith, pow(mirrored.y, 0.55));
        float near = max(0.0, dot(mirrored, uSunDirection));
        sky = mix(sky, vec3(1.0, 0.5, 0.21), uHalo * 0.6 * pow(near, 8.0));
        // Waves too far away to see still blur the reflection, hence never all of it.
        float reflected = 0.04 + 0.72 * pow(1.0 - facing, 4.0);
        return mix(uDepths, sky, reflected) + uSunColor * (0.5 * pow(near, 220.0) + 0.06 * pow(near, 24.0));
    }
`
const FRAGMENT_WATER = `
    vec2 waves = vPlace.xz * uWavesPlace.z + uWavesPlace.xy;
    vec2 wavesDx = dFdx(waves);
    vec2 wavesDy = dFdy(waves);
    float water = uShine * (1.0 - smoothstep(${TOLERANCE[0]}, ${TOLERANCE[1]}, distance(sampledDiffuseColor.rgb, uMapWater)));
    if (water > 0.0) outgoingLight = mix(outgoingLight, waterColor(waves, wavesDx, wavesDy), water);
`

/** Makes the water on the map reflect the sky and the sun. */
export class Water {
    readonly #waves: THREE.DataTexture
    readonly #uniforms

    constructor(anisotropy: number) {
        this.#waves = new THREE.DataTexture(createWaves(WAVES_SIZE), WAVES_SIZE, WAVES_SIZE)
        this.#waves.wrapS = this.#waves.wrapT = THREE.RepeatWrapping
        this.#waves.magFilter = THREE.LinearFilter
        // Averages waves that are too small to see, so that they do not flicker.
        this.#waves.minFilter = THREE.LinearMipmapLinearFilter
        this.#waves.generateMipmaps = true
        this.#waves.anisotropy = anisotropy
        this.#waves.needsUpdate = true
        this.#uniforms = {
            uShine: { value: 1 },
            uMapWater: { value: new THREE.Color(MAP_WATER) },
            uDepths: { value: new THREE.Color() },
            uZenith: { value: new THREE.Color() },
            uHorizon: { value: new THREE.Color() },
            uSunDirection: { value: new THREE.Vector3() },
            uSunColor: { value: new THREE.Color() },
            uHalo: { value: 0 },
            uWaves: { value: this.#waves },
            /** Where the scene's zero point lies in the waves, and waves per metre. */
            uWavesPlace: { value: new THREE.Vector3() },
        }
    }

    setEnabled(enabled: boolean): void {
        this.#uniforms.uShine.value = enabled ? 1 : 0
    }

    setMood({ zenith, horizon, direction, sun, sunIntensity, ambient, ambientIntensity, halo }: Mood): void {
        const { uDepths, uZenith, uHorizon, uSunDirection, uSunColor, uHalo } = this.#uniforms
        uZenith.value.copy(zenith)
        uHorizon.value.copy(horizon)
        uSunDirection.value.copy(direction)
        uSunColor.value.copy(sun).multiplyScalar(sunIntensity)
        uHalo.value = halo
        // As bright as level ground of that colour.
        const daylight = ambient.clone().multiplyScalar(ambientIntensity)
        daylight.add(sun.clone().multiplyScalar(sunIntensity * Math.max(0, direction.y))).multiplyScalar(1 / Math.PI)
        uDepths.value.set(DEPTHS).multiply(daylight)
    }

    /** Keeps the waves where they are after the scene's origin moved. */
    place({ wx, wy, metresPerWorld }: Origin): void {
        const within = (world: number) => (world * WAVES_AROUND_GLOBE) % 1
        // East is -x and south is -z.
        this.#uniforms.uWavesPlace.value.set(-within(wx), -within(wy), WAVES_AROUND_GLOBE / metresPerWorld)
    }

    /** For the ground: a map that shines where there is water. All share one shader. */
    createMaterial(): THREE.MeshLambertMaterial {
        const material = new THREE.MeshLambertMaterial()
        material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, this.#uniforms)
            shader.vertexShader =
                VERTEX_HEAD +
                shader.vertexShader.replace(
                    '#include <begin_vertex>',
                    '#include <begin_vertex>\nvPlace = (modelMatrix * vec4(transformed, 1.0)).xyz;',
                )
            shader.fragmentShader =
                FRAGMENT_HEAD +
                shader.fragmentShader.replace('#include <opaque_fragment>', `${FRAGMENT_WATER}\n#include <opaque_fragment>`)
        }
        return material
    }

    dispose(): void {
        this.#waves.dispose()
    }
}
