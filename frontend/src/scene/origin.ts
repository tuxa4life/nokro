import { metresPerWorldUnit, worldToLonLat } from '@atlas/shared'

/**
 * Where the scene's zero point lies on the globe. One scene unit is one metre,
 * with north at +Z and east at -X (see shared/model.ts).
 *
 * Graphics cards calculate with too few digits to place a building anywhere on
 * Earth, so the zero point follows the visitor and the scene stays small.
 */
export class Origin {
    wx = 0.5
    wy = 0.5
    /** Also changes on the way: the map stretches distances towards the poles. */
    metresPerWorld = 1

    moveTo(wx: number, wy: number): void {
        this.wx = wx - Math.floor(wx) // around the world and back
        this.wy = wy
        this.metresPerWorld = metresPerWorldUnit(worldToLonLat(wx, wy)[1])
    }

    toScene(wx: number, wy: number): [x: number, z: number] {
        return [-(wx - this.wx) * this.metresPerWorld, -(wy - this.wy) * this.metresPerWorld]
    }

    toWorld(x: number, z: number): [wx: number, wy: number] {
        return [this.wx - x / this.metresPerWorld, this.wy - z / this.metresPerWorld]
    }
}
