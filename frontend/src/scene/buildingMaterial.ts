import * as THREE from 'three'
import { RIDGE, ROOF_COLORS, STYLE_NAMES, STYLES, WALL_COLORS } from './facades.ts'

export interface BuildingUniforms {
    /** 1 stands buildings on the hills, 0 on flat ground. Shared by all. */
    uElevation: THREE.IUniform<number>
    /** 0 plain, 1 with colours, 2 with windows. Shared by all. */
    uDetail: THREE.IUniform<number>
    /** 1 shows the real colours that are known, 0 only imagined ones. Shared by all. */
    uRealColors: THREE.IUniform<number>
    /** How brightly windows are lit, from 0 to 1. Shared by all. */
    uGlow: THREE.IUniform<number>
    /** 0 to 1 as a block rises out of the ground. One per block. */
    uGrown: THREE.IUniform<number>
}

const COLOR = '#dde2e9'
/** Walls darken towards the street, which sets buildings apart from the pale map. */
const SHADE_AT_STREET = 0.62
/** Colours do that too, so they need less of it. */
const COLORED_SHADE_AT_STREET = 0.74
const SHADE_HEIGHT_METRES = 16

const palette = (colors: string[]) => ({ value: colors.map((color) => new THREE.Color(color)) })
const FACADE_UNIFORMS = {
    uWallColors: palette(WALL_COLORS),
    uRoofColors: palette(ROOF_COLORS),
    uStyles: {
        value: STYLE_NAMES.map((name) => {
            const { bay, floor, width, height } = STYLES[name]
            return new THREE.Vector4(bay, floor, width, height)
        }),
    },
    uGlass: { value: new THREE.Color('#61788c') },
    uGlassLight: { value: new THREE.Color('#a9bfce') },
}

// "flat" values come from one corner of a triangle, which for a wall is the one
// where it starts (see facades.ts).
const VERTEX_HEAD = `
    attribute float aElevation;
    attribute vec4 aWall;
    attribute vec4 aLook;
    attribute vec4 aPaint;
    uniform float uDetail;
    uniform float uRealColors;
    uniform float uElevation;
    uniform float uGrown;
    uniform float uShadeScale;
    uniform float uVerticalScale;
    uniform vec3 uWallColors[${WALL_COLORS.length}];
    uniform vec3 uRoofColors[${ROOF_COLORS.length}];
    uniform vec4 uStyles[${STYLE_NAMES.length}];
    varying float vShade;
    varying vec3 vPlace;
    flat varying vec4 vWall;
    flat varying vec4 vGrid;
    flat varying vec4 vWindow;
    flat varying vec3 vWallColor;
    flat varying vec3 vRoofColor;
`
const VERTEX_BODY = `
    vShade = min(1.0, position.y * uShadeScale);

    vec2 metres = vec2(length(modelMatrix[0].xyz), length(modelMatrix[2].xyz));
    vPlace = vec3(position.x * metres.x, position.y * uVerticalScale, position.z * metres.y);
    bool isRidge = aLook.z > ${RIDGE}.0 - 0.5;
    float styleIndex = isRidge ? aLook.z - ${RIDGE}.0 : aLook.z;
    vec4 style = uStyles[int(styleIndex + 0.5)];
    vec2 along = (aWall.xy - position.xz) * metres;
    float wallLength = length(along);
    float wallTop = aWall.z * uVerticalScale;
    // Whole windows and whole floors, on walls long enough for any.
    float bays = isRidge || wallLength < 1.4 ? 0.0 : max(1.0, floor(wallLength / style.x + 0.5));
    float floors = max(1.0, floor(wallTop / style.y + 0.5));
    vWall = vec4(vPlace.xz, along / max(wallLength, 0.001));
    vGrid = vec4(wallLength / max(bays, 1.0), wallTop / floors, bays, wallLength > 0.0 ? 1.0 : 0.0);
    // Shops at street level in some of the town, and none in houses, towers and halls.
    float shops = styleIndex > 0.5 && styleIndex < 3.5 && floors > 2.5 && aWall.w < 0.4 ? 1.0 : 0.0;
    vWindow = vec4(style.zw * (0.9 + 0.2 * fract(aWall.w * 7.0)), shops, aWall.w);
    float tone = 0.9 + 0.14 * aLook.w / 255.0;
    vWallColor = uWallColors[int(aLook.x + 0.5)] * tone;
    vRoofColor = uRoofColors[int(aLook.y + 0.5)] * tone;
    if (uRealColors > 0.5 && aPaint.w > 0.25) {
        vWallColor = pow(aPaint.rgb, vec3(2.2)) * tone;
        if (aPaint.w > 0.75) vRoofColor = vWallColor;
    }

    // The plain model keeps its roofs flat.
    if (isRidge && uDetail > 0.5) transformed.y += aWall.z;
    transformed.y = transformed.y * uGrown + aElevation * uElevation;
`

const FRAGMENT_HEAD = `
    uniform float uDetail;
    uniform float uGlow;
    uniform vec3 uGlass;
    uniform vec3 uGlassLight;
    varying float vShade;
    varying vec3 vPlace;
    flat varying vec4 vWall;
    flat varying vec4 vGrid;
    flat varying vec4 vWindow;
    flat varying vec3 vWallColor;
    flat varying vec3 vRoofColor;

    float windowNoise(vec2 cell) {
        vec3 p = fract(vec3(cell.xyx) * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
    }
`
const FRAGMENT_BODY = `
    vec3 windowGlow = vec3(0.0);
    // Bays along the wall and floors above the street.
    vec2 facade = vec2(dot(vPlace.xz - vWall.xy, vWall.zw) / vGrid.x, vPlace.y / vGrid.y);
    vec2 pixel = max(fwidth(facade), vec2(0.0001));
    if (uDetail > 0.5) {
        diffuseColor.rgb = vGrid.w > 0.5 ? vWallColor : vRoofColor;
        if (uDetail > 1.5 && vGrid.w > 0.5 && vGrid.z > 0.5) {
            vec2 cell = floor(facade);
            vec2 size = vWindow.xy;
            if (vWindow.z > 0.5 && cell.y < 0.5) size = vec2(0.84, 0.7);
            size = min(size, vec2(0.92));
            vec2 inside = (size * 0.5 - abs(facade - cell - 0.5)) / pixel + 0.5;
            vec2 cover = clamp(inside, 0.0, 1.0);
            // Windows smaller than a few pixels would flicker, so they blend into
            // their average, which keeps a wall equally bright at any distance.
            float near = 1.0 - smoothstep(0.25, 0.7, max(pixel.x, pixel.y));
            float glass = mix(size.x * size.y, cover.x * cover.y, near);
            float light = mix(0.4, windowNoise(cell + floor(vWindow.w * 997.0) + floor(vWall.xy)), near);
            if (uGlow > 0.0) {
                // Some homes are up later than others, and shops stay lit.
                float share = size.y > 0.69 && vWindow.z > 0.5 ? 0.9 : 0.12 + 0.4 * fract(vWindow.w * 13.0);
                float chance = windowNoise(cell + 71.0 + floor(vWindow.w * 613.0) + floor(vWall.xy));
                float lit = mix(share, step(chance, share), near);
                // Spread over a whole wall, the same light looks brighter than in single windows.
                vec3 lamp = mix(vec3(1.0, 0.56, 0.2), vec3(1.0, 0.8, 0.52), light);
                windowGlow = lamp * (glass * lit * uGlow * (0.55 + 0.45 * light) * mix(0.4, 1.0, near));
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(uGlass, uGlassLight, light * light), glass * 0.85);
        }
    }
    // Coloured roofs stay bright however low they are.
    float shade = uDetail < 0.5 ? ${SHADE_AT_STREET} : vGrid.w > 0.5 ? ${COLORED_SHADE_AT_STREET} : 1.0;
    diffuseColor.rgb *= mix(shade, 1.0, vShade);
`

/** Each block has its own, because each grows at its own time. They share one shader. */
export const createBuildingMaterial = (uniforms: BuildingUniforms, verticalScale: number): THREE.MeshLambertMaterial => {
    const material = new THREE.MeshLambertMaterial({ color: COLOR, flatShading: true })
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, FACADE_UNIFORMS, {
            uShadeScale: { value: verticalScale / SHADE_HEIGHT_METRES },
            uVerticalScale: { value: verticalScale },
        })
        shader.vertexShader =
            VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`)
        shader.fragmentShader =
            FRAGMENT_HEAD +
            shader.fragmentShader
                .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_BODY}`)
                .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += windowGlow;')
    }
    return material
}
