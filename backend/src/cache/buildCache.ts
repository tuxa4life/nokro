import type { DiskCache } from './diskCache.ts'

export interface BuildContext {
    signal: AbortSignal
    onProgress: (message: string) => void
}

interface Job {
    result: Promise<Buffer>
    controller: AbortController
    listeners: Set<(message: string) => void>
    lastMessage: string
    abandoned?: ReturnType<typeof setTimeout>
}

/**
 * Results that are slow to make. Finished ones come from disk, simultaneous
 * requests for the same one share the work, and work nobody waits for any more
 * is cancelled.
 */
export class BuildCache {
    readonly #disk: DiskCache
    readonly #graceMs: number
    readonly #jobs = new Map<string, Job>()

    /** `graceMs`: how long abandoned work continues in case somebody asks again. */
    constructor(disk: DiskCache, graceMs = 10_000) {
        this.#disk = disk
        this.#graceMs = graceMs
    }

    async get(key: string, context: BuildContext, build: (context: BuildContext) => Promise<Uint8Array>): Promise<Buffer> {
        context.signal.throwIfAborted()
        const saved = await this.#disk.read(key)
        if (saved?.fresh) return saved.data
        try {
            return await this.#join(this.#jobs.get(key) ?? this.#start(key, build), context)
        } catch (error) {
            if (!saved || context.signal.aborted) throw error
            return saved.data // out of date beats nothing at all
        }
    }

    async #join(job: Job, { signal, onProgress }: BuildContext): Promise<Buffer> {
        signal.throwIfAborted()
        clearTimeout(job.abandoned)
        const listener = (message: string) => onProgress(message)
        job.listeners.add(listener)
        if (job.lastMessage) onProgress(job.lastMessage)

        const left = Promise.withResolvers<never>()
        const leave = () => left.reject(signal.reason)
        signal.addEventListener('abort', leave, { once: true })
        try {
            return await Promise.race([job.result, left.promise])
        } finally {
            signal.removeEventListener('abort', leave)
            job.listeners.delete(listener)
            if (job.listeners.size === 0) job.abandoned = setTimeout(() => job.controller.abort(), this.#graceMs).unref()
        }
    }

    #start(key: string, build: (context: BuildContext) => Promise<Uint8Array>): Job {
        const controller = new AbortController()
        const job: Job = { controller, listeners: new Set(), lastMessage: '', result: undefined as never }
        this.#jobs.set(key, job)
        controller.signal.addEventListener('abort', () => this.#forget(key, job))
        const onProgress = (message: string) => {
            job.lastMessage = message
            for (const listener of job.listeners) listener(message)
        }
        job.result = (async () => {
            try {
                const data = Buffer.from(await build({ signal: controller.signal, onProgress }))
                await this.#disk.write(key, data)
                return data
            } finally {
                this.#forget(key, job)
            }
        })()
        // Whoever is waiting gets the error; without this, an abandoned job's
        // rejection would count as unhandled and stop the process.
        job.result.catch(() => {})
        return job
    }

    #forget(key: string, job: Job): void {
        clearTimeout(job.abandoned)
        if (this.#jobs.get(key) === job) this.#jobs.delete(key)
    }
}
