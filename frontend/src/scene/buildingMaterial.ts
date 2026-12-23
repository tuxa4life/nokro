import * as THREE from 'three'

export interface BuildingUniforms {
    /** 1 stands buildings on the hills, 0 on flat ground. Shared by all. */
    uElevation: THREE.IUniform<number>
    /** 0 to 1 as a block rises out of the ground. One per block. */
    uGrown: THREE.IUniform<number>
}

const COLOR = '#dde2e9'
/** Walls darken towards the street, which sets buildings apart from the pale map. */
const SHADE_AT_STREET = 0.62
const SHADE_HEIGHT_METRES = 16

/** Each block has its own, because each grows at its own time. They share one shader. */
export const createBuildingMaterial = (uniforms: BuildingUniforms, verticalScale: number): THREE.MeshLambertMaterial => {
    const material = new THREE.MeshLambertMaterial({ color: COLOR, flatShading: true })
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, { uShadeScale: { value: verticalScale / SHADE_HEIGHT_METRES } })
        shader.vertexShader = `
            attribute float aElevation;
            uniform float uElevation;
            uniform float uGrown;
            uniform float uShadeScale;
            varying float vShade;
            ${shader.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
                vShade = min(1.0, position.y * uShadeScale);
                transformed.y = transformed.y * uGrown + aElevation * uElevation;`,
            )}`
        shader.fragmentShader = `
            varying float vShade;
            ${shader.fragmentShader.replace(
                '#include <color_fragment>',
                `#include <color_fragment>
                diffuseColor.rgb *= mix(${SHADE_AT_STREET}, 1.0, vShade);`,
            )}`
    }
    return material
}
