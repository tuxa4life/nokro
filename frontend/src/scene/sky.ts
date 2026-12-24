import * as THREE from 'three'
import type { Mood } from './moods.ts'

/** Straight to the screen, without colour management, to match the fog exactly. */
const toScreen = (target: THREE.Vector3, color: THREE.Color) => {
    const { r, g, b } = color.getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace)
    target.set(r, g, b)
}

/** A gradient behind everything. It ignores the camera's position, so it cannot be left or reached. */
export class Sky {
    readonly #uniforms = {
        zenith: { value: new THREE.Vector3() },
        horizon: { value: new THREE.Vector3() },
        sun: { value: new THREE.Vector3() },
        halo: { value: 0 },
        stars: { value: 0 },
    }
    readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>

    constructor() {
        const material = new THREE.ShaderMaterial({
            uniforms: this.#uniforms,
            vertexShader: `
                varying vec3 vDirection;
                void main() {
                    vDirection = position;
                    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
                    gl_Position.z = gl_Position.w; // as far away as possible
                }
            `,
            fragmentShader: `
                uniform vec3 zenith;
                uniform vec3 horizon;
                uniform vec3 sun;
                uniform float halo;
                uniform float stars;
                varying vec3 vDirection;

                float star(vec3 direction) {
                    vec3 place = direction * 90.0;
                    vec3 cell = floor(place);
                    vec3 p = fract(cell * vec3(0.1031, 0.103, 0.0973));
                    p += dot(p, p.yxz + 33.33);
                    vec3 random = fract((p.xxy + p.yxx) * p.zyx);
                    float size = 0.06 + 0.1 * random.y;
                    float away = length(place - cell - 0.3 - 0.4 * random);
                    return step(0.985, random.x) * smoothstep(size, size * 0.3, away) * (0.4 + 0.6 * random.z);
                }

                void main() {
                    vec3 direction = normalize(vDirection);
                    float height = max(0.0, direction.y);
                    vec3 color = mix(horizon, zenith, pow(height, 0.55));
                    // None at the horizon itself, where the sky must match the fog.
                    float above = smoothstep(0.0, 0.12, height);
                    if (halo > 0.0) {
                        float near = max(0.0, dot(direction, sun));
                        color = mix(color, vec3(1.0, 0.74, 0.5), halo * above * 0.6 * pow(near, 8.0));
                        color = mix(color, vec3(1.0, 0.88, 0.66), halo * above * 0.75 * pow(near, 250.0));
                        color = mix(color, vec3(1.0, 0.97, 0.88), halo * smoothstep(0.9992, 0.9996, near));
                    }
                    if (stars > 0.0) color += stars * above * star(direction);
                    gl_FragColor = vec4(color, 1.0);
                }
            `,
            side: THREE.BackSide,
            depthWrite: false,
        })
        this.mesh = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), material)
        this.mesh.frustumCulled = false
        this.mesh.renderOrder = 1 // last, so only pixels nothing else covers are shaded
    }

    setMood({ zenith, horizon, direction, halo, stars }: Mood): void {
        toScreen(this.#uniforms.zenith.value, zenith)
        toScreen(this.#uniforms.horizon.value, horizon)
        this.#uniforms.sun.value.copy(direction)
        this.#uniforms.halo.value = halo
        this.#uniforms.stars.value = stars
    }

    dispose(): void {
        this.mesh.geometry.dispose()
        this.mesh.material.dispose()
    }
}
