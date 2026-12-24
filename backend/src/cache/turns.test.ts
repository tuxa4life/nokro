import { describe, expect, it, vi } from 'vitest'
import { Turns } from './turns.ts'

const never = new AbortController().signal
const settle = () => new Promise((resolve) => setTimeout(resolve))

describe('Turns', () => {
    it('runs a few at once and the rest in order, also after a failure', async () => {
        const turns = new Turns(2)
        const started: number[] = []
        const jobs = [0, 1, 2, 3].map(() => Promise.withResolvers<void>())
        const onWait = vi.fn()
        const results = jobs.map((job, i) =>
            turns.take(never, onWait, () => {
                started.push(i)
                return job.promise
            }).catch(() => 'failed'),
        )
        await settle()
        expect(started).toEqual([0, 1])
        expect(onWait).toHaveBeenCalledTimes(2)
        jobs[1].reject(new Error('no'))
        await settle()
        expect(started).toEqual([0, 1, 2])
        jobs[0].resolve()
        await settle()
        expect(started).toEqual([0, 1, 2, 3])
        jobs[2].resolve()
        jobs[3].resolve()
        expect(await Promise.all(results)).toEqual([undefined, 'failed', undefined, undefined])
    })

    it('forgets whoever stops waiting', async () => {
        const turns = new Turns(1)
        const first = Promise.withResolvers<void>()
        const running = turns.take(never, () => {}, () => first.promise)
        const controller = new AbortController()
        const skipped = vi.fn(async () => {})
        const waiting = turns.take(controller.signal, () => {}, skipped)
        const last = turns.take(never, () => {}, async () => 'done')
        controller.abort()
        await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
        first.resolve()
        await running
        expect(await last).toBe('done')
        expect(skipped).not.toHaveBeenCalled()
    })
})
