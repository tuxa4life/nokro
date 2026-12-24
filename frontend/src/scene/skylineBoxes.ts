import { CORNER_STEPS, SKYLINE_SPAN, type Skyline, type SkylineBox } from '@nokro/shared'
import * as THREE from 'three'
import {
    COLORED_SHADE_AT_STREET,
    colorsAfar,
    LAMP_AFAR,
    SHADE_AT_STREET,
    SHADE_HEIGHT_METRES,
} from './buildingMaterial.ts'
import { imagineLook, type Detail, type ImaginedLook } from './facades.ts'
import { readPaint } from './paint.ts'

/** Boxes reach into the ground, which is only roughly known so far away. */
const SINK_METRES = 25
const TILE_STEPS = SKYLINE_SPAN * CORNER_STEPS

/** The boxes that stand in for one block of buildings, until the real ones are there. */
export interface BoxGroup {
    /** The block's place on the globe, counted in blocks. */
    blockX: number
    blockY: number
    start: number
    end: number
}

/** The boxes of a skyline tile, ready to draw. */
export interface Boxes {
    groups: BoxGroup[]
    /** Per box: x and z from the middle of the tile to its edge, elevation, and the angle it is turned by. */
    places: Float32Array
    /** Per box: width, depth, and how high it starts and ends, in metres. */
    sizes: Float32Array
    highest: number
    /** Per box, for `paintBoxes`. */
    looks: { look: ImaginedLook; paint: ReturnType<typeof readPaint>; isPart: boolean }[]
}

/** `x` and `y` are those of the skyline tile, `blocks` how many lie along each of its sides. */
export const arrangeBoxes = ({ palette, boxes }: Skyline, x: number, y: number, blocks: number): Boxes => {
    const sorted = boxes.toSorted((a, b) => a[5] - b[5] || a[4] - b[4])
    const paints = palette.map(readPaint)
    const groups: BoxGroup[] = []
    const places = new Float32Array(boxes.length * 4)
    const sizes = new Float32Array(boxes.length * 4)
    let highest = 0
    const looks = sorted.map((box: SkylineBox, i) => {
        const [cornerX, cornerY, offsetX, offsetY, column, row, elevation, base, top, height, width, depth, angle, color] = box
        const [blockX, blockY] = [x * blocks + column, y * blocks + row]
        const last = groups.at(-1)
        if (last?.blockX === blockX && last.blockY === blockY) last.end = i + 1
        else groups.push({ blockX, blockY, start: i, end: i + 1 })

        // East is -x and south is -z.
        const across = (steps: number) => 1 - (2 * steps) / TILE_STEPS
        places.set([across(cornerX + offsetX), across(cornerY + offsetY), elevation, (angle * Math.PI) / 180], i * 4)
        sizes.set([width, depth, base || -SINK_METRES, top], i * 4)
        highest = Math.max(highest, elevation + top)
        return {
            look: imagineLook(x * SKYLINE_SPAN + cornerX / CORNER_STEPS, y * SKYLINE_SPAN + cornerY / CORNER_STEPS, height, width * depth),
            paint: color > 0 ? paints[color - 1] : null,
            isPart: base > 0 || top < height,
        }
    })
    return { groups, places, sizes, highest, looks }
}

/** Colours of the walls, with how brightly they are lit at night, and of the roofs. */
export const paintBoxes = ({ looks }: Boxes, detail: Detail, realColors: boolean): { walls: Float32Array; roofs: Float32Array } => {
    const walls = new Float32Array(looks.length * 4)
    const roofs = new Float32Array(looks.length * 3)
    for (const [i, { look, paint, isPart }] of looks.entries()) {
        const colors = colorsAfar(look, detail, realColors ? paint : null, isPart)
        walls.set([colors.walls.r, colors.walls.g, colors.walls.b, colors.glow], i * 4)
        roofs.set([colors.roof.r, colors.roof.g, colors.roof.b], i * 3)
    }
    return { walls, roofs }
}

/** One metre each way, standing on the ground, without a floor. */
const BOX = (() => {
    const box = new THREE.BoxGeometry().translate(0, 0.5, 0)
    const index = [...box.index!.array]
    box.setIndex(index.filter((_, i) => box.attributes.normal.getY(index[i]) > -0.5))
    return box
})()

export interface BoxGeometry {
    geometry: THREE.InstancedBufferGeometry
    walls: THREE.InstancedBufferAttribute
    roofs: THREE.InstancedBufferAttribute
    /** 1 for boxes that real buildings have taken the place of. */
    hidden: THREE.InstancedBufferAttribute
}

export const createBoxGeometry = ({ places, sizes, looks }: Boxes): BoxGeometry => {
    const count = looks.length
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute('position', BOX.attributes.position)
    geometry.setAttribute('normal', BOX.attributes.normal)
    geometry.setIndex(BOX.index)
    const add = (name: string, data: Float32Array | Uint8Array, size: number) => {
        const attribute = new THREE.InstancedBufferAttribute(data, size)
        geometry.setAttribute(name, attribute)
        return attribute
    }
    add('aPlace', places, 4)
    add('aSize', sizes, 4)
    const walls = add('aWalls', new Float32Array(count * 4), 4)
    const roofs = add('aRoof', new Float32Array(count * 3), 3)
    const hidden = add('aHidden', new Uint8Array(count), 1)
    geometry.instanceCount = count
    return { geometry, walls, roofs, hidden }
}

export interface BoxUniforms {
    /** 1 stands boxes on the hills, 0 on flat ground. Shared by all. */
    uElevation: THREE.IUniform<number>
    /** From the middle of a tile to its edge, in metres. Shared by all. */
    uHalfTile: THREE.IUniform<number>
    /** How brightly windows are lit, from 0 to 1. Shared by all. */
    uGlow: THREE.IUniform<number>
    /** 1 for the plain model, whose walls are darker towards the street. Shared by all. */
    uPlain: THREE.IUniform<number>
    /** 0 to 1 as the boxes of a tile rise out of the ground. One per tile. */
    uGrown: THREE.IUniform<number>
}

const VERTEX_HEAD = `
    attribute vec4 aPlace;
    attribute vec4 aSize;
    attribute vec4 aWalls;
    attribute vec3 aRoof;
    attribute float aHidden;
    uniform float uElevation;
    uniform float uHalfTile;
    uniform float uGrown;
    varying vec3 vBoxColor;
    varying float vBoxGlow;
    varying float vBoxHeight;
`
const VERTEX_NORMAL = `
    mat2 turned = mat2(cos(aPlace.w), sin(aPlace.w), -sin(aPlace.w), cos(aPlace.w));
    objectNormal.xz = turned * objectNormal.xz;
`
const VERTEX_BODY = `
    bool isRoof = normal.y > 0.5;
    vBoxColor = isRoof ? aRoof : aWalls.rgb;
    vBoxGlow = isRoof ? 0.0 : aWalls.w;
    vBoxHeight = mix(aSize.z, aSize.w, position.y);
    transformed = vec3(aPlace.x * uHalfTile, vBoxHeight * uGrown + aPlace.z * uElevation, aPlace.y * uHalfTile);
    transformed.xz += turned * (position.xz * aSize.xy);
    // All corners in one place make nothing to draw.
    transformed *= 1.0 - aHidden;
`
const FRAGMENT_HEAD = `
    uniform float uGlow;
    uniform float uPlain;
    uniform vec3 uLamp;
    varying vec3 vBoxColor;
    varying float vBoxGlow;
    varying float vBoxHeight;
`
const FRAGMENT_COLOR = `
    float shade = mix(${COLORED_SHADE_AT_STREET}, ${SHADE_AT_STREET}, uPlain);
    diffuseColor.rgb = vBoxColor * mix(shade, 1.0, clamp(vBoxHeight / ${SHADE_HEIGHT_METRES}.0, 0.0, 1.0));
`

/** Each tile has its own, because each grows at its own time. They share one shader. */
export const createBoxMaterial = (uniforms: BoxUniforms): THREE.MeshLambertMaterial => {
    const material = new THREE.MeshLambertMaterial()
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, { uLamp: { value: LAMP_AFAR } })
        shader.vertexShader =
            VERTEX_HEAD +
            shader.vertexShader
                .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERTEX_NORMAL}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`)
        shader.fragmentShader =
            FRAGMENT_HEAD +
            shader.fragmentShader
                .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
                .replace(
                    '#include <emissivemap_fragment>',
                    '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uLamp * (vBoxGlow * uGlow);',
                )
    }
    return material
}
