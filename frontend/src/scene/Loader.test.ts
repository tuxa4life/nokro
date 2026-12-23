import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Loader } from './Loader.ts'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** A loader whose downloads finish when told to. */
const setup = (options: { concurrency?: number; cancel?: boolean } = {}) => {
    const open = new Map<string, PromiseWithResolvers<string> & { signal: AbortSignal }>()
    const started: string[] = []
    const loaded: string[] = []
    const loader = new Loader<string>({
        concurrency: 2,
        ...options,
        load: (key, signal) => {
            started.push(key)
            const download = { ...Promise.withResolvers<string>(), signal }
            open.set(key, download)
            return download.promise
        },
        onLoad: (key) => loaded.push(key),
    })
    const finish = async (key: string) => {
        open.get(key)!.resolve(key)
        await vi.advanceTimersByTimeAsync(0)
    }
    const fail = async (key: string) => {
        open.get(key)!.reject(new Error('busy'))
        await vi.advanceTimersByTimeAsync(0)
    }
    return { loader, open, started, loaded, finish, fail }
}

describe('Loader', () => {
    it('loads the most urgent first, a few at a time', async () => {
        const { loader, started, loaded, finish } = setup()
        loader.want(['a', 'b', 'c'])
        expect(started).toEqual(['a', 'b'])
        await finish('b')
        expect(started).toEqual(['a', 'b', 'c'])
        expect(loaded).toEqual(['b'])
    })

    it('follows new wishes instead of working through old ones', async () => {
        const { loader, started, finish } = setup()
        loader.want(['a', 'b', 'c', 'd'])
        loader.want(['x', 'a'])
        await finish('a')
        expect(started).toEqual(['a', 'b', 'x'])
    })

    it('cancels what is no longer wanted when asked to', () => {
        const { loader, open } = setup({ cancel: true })
        loader.want(['a', 'b'])
        loader.want(['b'])
        expect(open.get('a')!.signal.aborted).toBe(true)
        expect(open.get('b')!.signal.aborted).toBe(false)
    })

    it('tries again after a pause, without holding up the rest', async () => {
        const { loader, started, loaded, finish, fail } = setup({ concurrency: 1 })
        loader.want(['a', 'b'])
        await fail('a')
        expect(loader.struggling).toBe(true)
        expect(started).toEqual(['a', 'b'])
        await finish('b')
        expect(started).toEqual(['a', 'b'])
        await vi.advanceTimersByTimeAsync(4000)
        expect(started).toEqual(['a', 'b', 'a'])
        await finish('a')
        expect(loaded).toEqual(['b', 'a'])
        expect(loader.struggling).toBe(false)
    })

    it('does not run through everything while the server is down', async () => {
        const { loader, started, loaded, finish, fail } = setup()
        const keys = Array.from({ length: 50 }, (_, i) => `k${i}`)
        loader.want(keys)
        for (let i = 0; i < 6; i++) await fail(`k${i}`)
        expect(started.length).toBeLessThan(9)
        await fail('k6')
        const before = started.length
        await vi.advanceTimersByTimeAsync(3900)
        expect(started).toHaveLength(before)
        await vi.advanceTimersByTimeAsync(200)
        expect(started.length).toBeGreaterThan(before)
        const next = started.at(-1)!
        await finish(next)
        expect(loaded).toEqual([next])
    })
})
