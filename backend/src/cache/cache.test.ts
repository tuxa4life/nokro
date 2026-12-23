import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BuildCache, type BuildContext } from './buildCache.ts'
import { DiskCache } from './diskCache.ts'

const DAY = 24 * 60 * 60 * 1000
let directory = ''
beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'cache-test-'))
})
afterEach(() => rm(directory, { recursive: true, force: true }))

const text = async (cache: DiskCache, key: string) => (await cache.read(key))?.data.toString()

describe('DiskCache', () => {
    it('still has its files after a restart', async () => {
        await new DiskCache(directory, 1e6, DAY).write('area/one', Buffer.from('hello'))
        const restarted = new DiskCache(directory, 1e6, DAY)
        expect(await restarted.read('area/one')).toEqual({ data: Buffer.from('hello'), fresh: true })
        expect(await restarted.read('area/two')).toBeNull()
    })

    it('says when a file is out of date', async () => {
        await new DiskCache(directory, 1e6, DAY).write('old', Buffer.from('x'))
        const longAgo = new Date(Date.now() - 2 * DAY)
        await utimes(join(directory, 'old'), longAgo, longAgo)
        expect((await new DiskCache(directory, 1e6, DAY).read('old'))?.fresh).toBe(false)
    })

    it('drops the oldest files once over budget', async () => {
        const cache = new DiskCache(directory, 25, DAY)
        for (const key of ['a', 'b', 'c']) {
            await cache.write(key, Buffer.alloc(10))
            await new Promise((resolve) => setTimeout(resolve, 5))
        }
        expect(await cache.read('a')).toBeNull()
        expect(await cache.read('c')).not.toBeNull()
        expect((await readdir(directory)).sort()).toEqual(['b', 'c'])
    })

    it('carries on when the disk cannot be written', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        await writeFile(join(directory, 'file'), '')
        await expect(new DiskCache(join(directory, 'file'), 1e6, DAY).write('a', Buffer.from('x'))).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalled()
        warn.mockRestore()
    })
})

describe('BuildCache', () => {
    const context = (overrides: Partial<BuildContext> = {}): BuildContext => ({
        signal: new AbortController().signal,
        onProgress: () => {},
        ...overrides,
    })
    const create = (maxAgeMs = DAY, graceMs = 0) => {
        const disk = new DiskCache(directory, 1e6, maxAgeMs)
        return { disk, cache: new BuildCache(disk, graceMs) }
    }

    it('shares one build between simultaneous requests and remembers the result', async () => {
        const { disk, cache } = create()
        const build = vi.fn(async () => Buffer.from('result'))
        const [a, b] = await Promise.all([cache.get('k', context(), build), cache.get('k', context(), build)])
        expect(a).toEqual(Buffer.from('result'))
        expect(b).toEqual(a)
        await cache.get('k', context(), build)
        expect(build).toHaveBeenCalledTimes(1)
        expect(await text(disk, 'k')).toBe('result')
    })

    it('tells late joiners what is going on', async () => {
        const { cache } = create()
        const gate = Promise.withResolvers<void>()
        const build = async ({ onProgress }: BuildContext) => {
            onProgress('working')
            await gate.promise
            return Buffer.from('x')
        }
        const early = vi.fn()
        const first = cache.get('k', context({ onProgress: early }), build)
        await vi.waitFor(() => expect(early).toHaveBeenCalled())
        const late = vi.fn()
        const second = cache.get('k', context({ onProgress: late }), build)
        await vi.waitFor(() => expect(late).toHaveBeenCalledWith('working'))
        gate.resolve()
        await Promise.all([first, second])
    })

    const untilAborted = () => {
        const seen: { signal?: AbortSignal } = {}
        const build = vi.fn(({ signal }: BuildContext) => {
            seen.signal = signal
            return new Promise<Buffer>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
        })
        return { seen, build }
    }

    it('cancels a build only when the last request for it leaves', async () => {
        const { cache } = create()
        const { seen, build } = untilAborted()
        const [one, two] = [new AbortController(), new AbortController()]
        const first = cache.get('k', context({ signal: one.signal }), build)
        const second = cache.get('k', context({ signal: two.signal }), build)
        await vi.waitFor(() => expect(seen.signal).toBeDefined())
        one.abort()
        await expect(first).rejects.toThrow()
        await new Promise((resolve) => setTimeout(resolve, 10))
        expect(seen.signal!.aborted).toBe(false)
        two.abort()
        await expect(second).rejects.toThrow()
        await vi.waitFor(() => expect(seen.signal!.aborted).toBe(true))
    })

    it('keeps abandoned work going for a moment, for whoever comes back', async () => {
        const { cache } = create(DAY, 60_000)
        const gate = Promise.withResolvers<Buffer>()
        const build = vi.fn(() => gate.promise)
        const visitor = new AbortController()
        const first = cache.get('k', context({ signal: visitor.signal }), build)
        await vi.waitFor(() => expect(build).toHaveBeenCalled())
        visitor.abort()
        await expect(first).rejects.toThrow()
        const second = cache.get('k', context(), build)
        gate.resolve(Buffer.from('done'))
        expect(await second).toEqual(Buffer.from('done'))
        expect(build).toHaveBeenCalledTimes(1)
    })

    it('does not remember failures', async () => {
        const { cache } = create()
        const build = vi.fn().mockRejectedValueOnce(new Error('busy')).mockResolvedValue(Buffer.from('x'))
        await expect(cache.get('k', context(), build)).rejects.toThrow('busy')
        await expect(cache.get('k', context(), build)).resolves.toBeDefined()
    })

    it('refreshes what is out of date, but falls back on it when that fails', async () => {
        const { disk, cache } = create(0) // everything is out of date at once
        await disk.write('k', Buffer.from('old'))
        const failing = async () => Promise.reject(new Error('busy'))
        expect((await cache.get('k', context(), failing)).toString()).toBe('old')
        expect((await cache.get('k', context(), async () => Buffer.from('new'))).toString()).toBe('new')
    })
})
