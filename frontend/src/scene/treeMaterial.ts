import * as THREE from 'three'
import { FADE_FROM, HEADROOM, IN_WOOD, PLACE_METRES, SPECIES, THINNING, TINTS } from './forest.ts'

export interface TreeUniforms {
    /** 1 stands trees on the hills, 0 on flat ground. Shared by all. */
    uElevation: THREE.IUniform<number>
    /** Half the width of a tile in metres. Shared by all. */
    uHalfTile: THREE.IUniform<number>
    /** `full`, `end` and `aloft` of the TreeRange. Shared by all. */
    uRange: THREE.IUniform<THREE.Vector3>
    /** 0 to 1 as a block grows out of the ground. One per block. */
    uGrown: THREE.IUniform<number>
}

/** Muted, to go with the pale greens of the map. As many as there are `TINTS`. */
const LEAF_COLORS: Record<keyof typeof SPECIES, string[]> = {
    broadleaf: ['#7f9f63', '#91ad6c', '#6f925c', '#a3b573'],
    conifer: ['#5f8064', '#54755d', '#6b8a69', '#5d7d6b'],
    bush: ['#8fa86f', '#9db078', '#82a06c', '#a8b581'],
}
const TRUNK_COLOR = '#7d6a56'

// A tree is a stack of rings around its axis: 0 to 4 for the crown from below to
// its top, 5 and 6 for the trunk. The shader decides how high and wide each is,
// so all species share one geometry.
const [CROWN_TOP, TRUNK_BOTTOM, TRUNK_TOP] = [4, 5, 6]
const CROWN_RINGS = CROWN_TOP + 1
/** How high and wide the crown's rings are, as shares of the tree's height and the crown's width. */
const CROWNS: Record<keyof typeof SPECIES, [height: number, width: number][]> = {
    broadleaf: [[0.2, 0], [0.36, 0.84], [0.62, 1], [0.86, 0.66], [1, 0]],
    conifer: [[0.12, 0], [0.16, 1], [0.44, 0.66], [0.72, 0.34], [1, 0]],
    bush: [[-0.1, 0], [0.2, 0.84], [0.55, 1], [0.84, 0.66], [1, 0]],
}
const TRUNK_SIDES = 4

/** `rings`: which of the crown's rings between its ends to use. */
const createTreeGeometry = (sides: number, rings: number[], withTrunk: boolean) => {
    const positions: number[] = []
    const indices: number[] = []
    const addRing = (ring: number, count: number, turn = 0): number => {
        const first = positions.length / 3
        for (let i = 0; i < count; i++) {
            const angle = ((i + turn / 2) / count) * Math.PI * 2
            positions.push(Math.cos(angle), ring, Math.sin(angle))
        }
        return first
    }
    const bottom = positions.push(0, 0, 0) / 3 - 1
    // Every other ring is turned by half a side.
    const crown = rings.map((ring, i) => addRing(ring, sides, i % 2))
    const top = positions.push(0, CROWN_TOP, 0) / 3 - 1
    const last = crown[crown.length - 1]
    for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides
        indices.push(bottom, crown[0] + i, crown[0] + j)
        indices.push(last + i, top, last + j)
    }
    const connect = (lower: number, upper: number, count: number, isUpperTurned: boolean) => {
        for (let i = 0; i < count; i++) {
            const j = (i + 1) % count
            if (isUpperTurned) indices.push(lower + i, upper + i, lower + j, lower + j, upper + i, upper + j)
            else indices.push(lower + i, upper + i, upper + j, lower + i, upper + j, lower + j)
        }
    }
    for (let i = 1; i < crown.length; i++) connect(crown[i - 1], crown[i], sides, i % 2 === 1)
    if (withTrunk) connect(addRing(TRUNK_BOTTOM, TRUNK_SIDES), addRing(TRUNK_TOP, TRUNK_SIDES), TRUNK_SIDES, true)
    return { positions: Float32Array.from(positions), indices: Uint16Array.from(indices) }
}

const NEAR = createTreeGeometry(8, [1, 2, 3], true)
/** For trees that are a few pixels high, without a trunk. */
const FAR = createTreeGeometry(4, [1, 3], false)

/** Geometries for a block: one to see from nearby and one from afar. They share the trees. */
export const createTreeGeometries = (places: Int16Array, looks: Uint8Array): [near: THREE.InstancedBufferGeometry, far: THREE.InstancedBufferGeometry] => {
    const place = new THREE.InstancedBufferAttribute(places, 4, true)
    const look = new THREE.InstancedBufferAttribute(looks, 4)
    const create = ({ positions, indices }: typeof NEAR) => {
        const geometry = new THREE.InstancedBufferGeometry()
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
        geometry.setAttribute('aPlace', place)
        geometry.setAttribute('aLook', look)
        geometry.setIndex(new THREE.BufferAttribute(indices, 1))
        return geometry
    }
    return [create(NEAR), create(FAR)]
}

const TREE_UNIFORMS = {
    uLeafColors: { value: Object.values(LEAF_COLORS).flat().map((color) => new THREE.Color(color)) },
    uTrunkColor: { value: new THREE.Color(TRUNK_COLOR) },
    uCrowns: { value: Object.values(CROWNS).flat().map(([height, width]) => new THREE.Vector2(height, width)) },
}

const VERTEX_HEAD = `
    attribute vec4 aPlace;
    attribute vec4 aLook;
    uniform float uElevation;
    uniform float uHalfTile;
    uniform vec3 uRange;
    uniform float uGrown;
    uniform vec3 uLeafColors[${Object.keys(LEAF_COLORS).length * TINTS}];
    uniform vec3 uTrunkColor;
    uniform vec2 uCrowns[${Object.keys(CROWNS).length * CROWN_RINGS}];
    varying vec3 vRound;
    varying float vSoft;
    varying vec3 vTreeColor;

    float treeNoise(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }
`
const VERTEX_BODY = `
    vec3 foot = vec3(aPlace.x * uHalfTile, aPlace.y * ${PLACE_METRES}.0 * uElevation, aPlace.z * uHalfTile);
    float away = max(1.0, length((modelViewMatrix * vec4(foot, 1.0)).xyz));
    float density = min(1.0, pow(uRange.x / away, ${THINNING}));
    float share = density * (1.0 - smoothstep(${FADE_FROM}, 1.0, away / uRange.y)) * uRange.z;
    // Trees come and go by their rank, growing and shrinking on the way.
    float grown = uGrown * clamp((share * ${HEADROOM} - aLook.w / 256.0) * 7.0, 0.0, 1.0);

    int color = int(aLook.x + 0.5);
    bool isInWood = color >= ${IN_WOOD};
    if (isInWood) color -= ${IN_WOOD};
    int species = color / ${TINTS};
    float height = aLook.y * 0.1 * grown;
    // Those that remain of a wood far away are wider, to make up for the others.
    float width = height * (species == 0 ? 0.36 : species == 1 ? 0.23 : 0.62) * aLook.z * 0.01 * (isInWood ? min(1.7, pow(density, -0.3)) : 1.0);

    int ring = int(position.y + 0.5);
    float yaw = aPlace.w * 6.2832;
    vec2 around = mat2(cos(yaw), sin(yaw), -sin(yaw), cos(yaw)) * position.xz;
    bool isCrown = ring <= ${CROWN_TOP};
    vec2 crown = uCrowns[species * ${CROWN_RINGS} + (isCrown ? ring : 0)];
    if (isCrown) {
        float bump = 0.86 + 0.28 * treeNoise(vec2(position.x * 3.0 + position.y, position.z * 5.0 + aPlace.w * 91.0));
        transformed = vec3(around.x, crown.x * height, around.y);
        transformed.xz *= crown.y * width * bump;
        // Darker below, where leaves are in the shade of others.
        vTreeColor = uLeafColors[color] * (0.94 + 0.12 * aPlace.w);
        vTreeColor *= mix(0.62, 1.08, crown.x);
    } else {
        // Starts below the ground, which is not level around the tree.
        float thickness = species == 2 ? 0.0 : 0.02 * height + 0.06 * grown;
        transformed = vec3(around.x * thickness, ring == ${TRUNK_BOTTOM} ? -1.5 * grown : (crown.x + 0.15) * height, around.y * thickness);
        vTreeColor = uTrunkColor;
    }
    vRound = normalMatrix * vec3(around.x, isCrown ? (crown.x - 0.45) * 1.8 : 0.0, around.y);
    // The facets of small trees would glitter, so they are smoothed out with distance.
    vSoft = mix(0.35, 1.0, smoothstep(80.0, 500.0, away));
    transformed += foot;
`

/** Each block has its own, because each grows at its own time. They share one shader. */
export const createTreeMaterial = (uniforms: TreeUniforms): THREE.MeshLambertMaterial => {
    const material = new THREE.MeshLambertMaterial({ flatShading: true })
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms, TREE_UNIFORMS)
        shader.vertexShader =
            VERTEX_HEAD + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_BODY}`)
        shader.fragmentShader = `
            varying vec3 vRound;
            varying float vSoft;
            varying vec3 vTreeColor;
            ${shader.fragmentShader
                .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTreeColor;')
                .replace(
                    '#include <normal_fragment_begin>',
                    `#include <normal_fragment_begin>
                    normal = normalize(mix(normal, normalize(vRound + vec3(0.0, 0.0001, 0.0)), vSoft));`,
                )}`
    }
    return material
}
