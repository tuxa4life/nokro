import type * as THREE from 'three'

/**
 * Lets a material raise each vertex by its `aElevation` attribute times a shared
 * factor. Switching elevation on or off then only changes one number, and the
 * buildings and the ground can never disagree.
 */
export const applyElevation = (material: THREE.Material, factor: THREE.IUniform<number>): void => {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uElevationFactor = factor
        shader.vertexShader = `attribute float aElevation;\nuniform float uElevationFactor;\n${shader.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\n    transformed.y += aElevation * uElevationFactor;',
        )}`
    }
}
