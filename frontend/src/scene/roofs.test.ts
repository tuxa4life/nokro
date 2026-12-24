import { describe, expect, it } from 'vitest'
import { pitchedRoof, type Point } from './roofs.ts'

const turn = (ring: Point[], angle: number): Point[] =>
    ring.map(([x, z]) => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)])
const area = (points: Point[], [a, b, c]: number[]) =>
    ((points[b][0] - points[a][0]) * (points[c][1] - points[a][1]) - (points[c][0] - points[a][0]) * (points[b][1] - points[a][1])) / 2

const house: Point[] = [[0, 0], [0, 8], [14, 8], [14, 0]]

describe('pitchedRoof', () => {
    it('covers a house exactly, whichever way it is turned and drawn', () => {
        for (const angle of [0, 0.4, 1.5, 2.9]) {
            for (const gabled of [true, false]) {
                for (const ring of [turn(house, angle), turn(house, angle).reverse()]) {
                    const roof = pitchedRoof(ring, gabled)!
                    const covered = roof.slopes.reduce((sum, slope) => sum + area([...ring, ...roof.ridge], slope), 0)
                    expect(Math.abs(covered)).toBeCloseTo(112)
                    expect(roof.width).toBeCloseTo(8)
                    expect(roof.gables).toHaveLength(gabled ? 2 : 0)
                    const [a, b] = roof.ridge
                    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(gabled ? 14 : 6)
                }
            }
        }
    })

    it('puts a pyramid on a square', () => {
        const roof = pitchedRoof([[0, 0], [0, 8], [8, 8], [8, 0]], false)!
        expect(roof.slopes).toHaveLength(4)
    })

    it('copes with bay windows, and leaves alone what it cannot cover', () => {
        expect(pitchedRoof([[0, 0], [0, 8], [6, 8], [7, 8.8], [8, 8], [14, 8], [14, 0]], true)).not.toBeNull()
        expect(pitchedRoof([[0, 0], [0, 16], [5, 16], [5, 5], [16, 5], [16, 0]], true)).toBeNull()
        expect(pitchedRoof([[0, 0], [0, 40], [60, 40], [60, 0]], true)).toBeNull()
    })
})
