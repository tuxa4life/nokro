import * as THREE from 'three'

// These colours go to the screen as they are, without colour management.
const COLORS = { top: '#87CEEB', horizon: '#B0E2FF', bottom: '#E0F6FF' }

/** A gradient behind everything. It ignores the camera's position, so it cannot be left or reached. */
export const createSky = (): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> => {
    const material = new THREE.ShaderMaterial({
        uniforms: {
            topColor: { value: new THREE.Color(COLORS.top) },
            horizonColor: { value: new THREE.Color(COLORS.horizon) },
            bottomColor: { value: new THREE.Color(COLORS.bottom) },
        },
        vertexShader: `
            varying vec3 vDirection;
            void main() {
                vDirection = position;
                gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
                gl_Position.z = gl_Position.w; // as far away as possible
            }
        `,
        fragmentShader: `
            uniform vec3 topColor;
            uniform vec3 horizonColor;
            uniform vec3 bottomColor;
            varying vec3 vDirection;
            void main() {
                float height = normalize(vDirection).y;
                vec3 target = height > 0.0 ? topColor : bottomColor;
                gl_FragColor = vec4(mix(horizonColor, target, pow(abs(height), 0.6)), 1.0);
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
