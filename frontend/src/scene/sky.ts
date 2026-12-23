import * as THREE from 'three'

/** The ground fades into this colour with distance, so the edge of the map is never seen. */
export const HORIZON_COLOR = '#d3e6f2'
const ZENITH_COLOR = '#5b9fdc'

/** Straight to the screen, without colour management, to match the fog exactly. */
const screenColor = (hex: string) => {
    const { r, g, b } = new THREE.Color(hex).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace)
    return new THREE.Vector3(r, g, b)
}

/** A gradient behind everything. It ignores the camera's position, so it cannot be left or reached. */
export const createSky = (): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> => {
    const material = new THREE.ShaderMaterial({
        uniforms: { zenith: { value: screenColor(ZENITH_COLOR) }, horizon: { value: screenColor(HORIZON_COLOR) } },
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
            varying vec3 vDirection;
            void main() {
                float height = max(0.0, normalize(vDirection).y);
                gl_FragColor = vec4(mix(horizon, zenith, pow(height, 0.55)), 1.0);
            }
        `,
        side: THREE.BackSide,
        depthWrite: false,
    })
    const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), material)
    sky.frustumCulled = false
    sky.renderOrder = 1 // last, so only pixels nothing else covers are shaded
    return sky
}
