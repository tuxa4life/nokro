import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { encodeModel, type CityModel } from '@atlas/shared'
import { formatTarget, type Target } from './target.ts'
import type { BuildContext } from './buildModel.ts'

const compress = promisify(gzip)

/** A finished model in the two forms requests need. */
export interface StoredModel {
    encoded: Uint8Array<ArrayBuffer>
    gzipped: Buffer
    etag: string
}

interface Job {
    result: Promise<StoredModel>
    controller: AbortController
    listeners: Set<(message: string) => void>
    lastMessage: string
}

/**
 * Builds models on demand. Finished ones are kept, least recently used dropped
 * first, and simultaneous requests for the same model share one build, which is
 * cancelled once nobody is waiting for it any more.
 */
export class ModelStore {
    readonly #build: (target: Target, context: BuildContext) => Promise<CityModel>
    readonly #maxBytes: number
    readonly #models = new Map<string, StoredModel>()
    readonly #jobs = new Map<string, Job>()
    #bytes = 0

    constructor(build: (target: Target, context: BuildContext) => Promise<CityModel>, maxBytes: number) {
        this.#build = build
        this.#maxBytes = maxBytes
    }

    async get(target: Target, { signal, onProgress }: BuildContext): Promise<StoredModel> {
        signal.throwIfAborted()
        const key = formatTarget(target)
        const stored = this.#models.get(key)
        if (stored) {
            this.#models.delete(key) // re-insert as most recently used
            this.#models.set(key, stored)
            return stored
        }

        const job = this.#jobs.get(key) ?? this.#start(key, target)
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
            if (job.listeners.size === 0 && this.#jobs.get(key) === job) {
                this.#jobs.delete(key)
                job.controller.abort()
            }
        }
    }

    #start(key: string, target: Target): Job {
        const controller = new AbortController()
        const job: Job = { controller, listeners: new Set(), lastMessage: '', result: undefined as never }
        this.#jobs.set(key, job)
        const onProgress = (message: string) => {
            job.lastMessage = message
            for (const listener of job.listeners) listener(message)
        }
        job.result = (async () => {
            try {
                const encoded = encodeModel(await this.#build(target, { signal: controller.signal, onProgress }))
                const stored = { encoded, gzipped: await compress(encoded), etag: `"${key}-${Date.now()}"` }
                this.#keep(key, stored)
                return stored
            } finally {
                if (this.#jobs.get(key) === job) this.#jobs.delete(key)
            }
        })()
        // Whoever is waiting gets the error; without this, an abandoned job's
        // rejection would count as unhandled and stop the process.
        job.result.catch(() => {})
        return job
    }

    #keep(key: string, stored: StoredModel): void {
        const size = (m: StoredModel) => m.encoded.byteLength + m.gzipped.byteLength
        this.#models.set(key, stored)
        this.#bytes += size(stored)
        for (const [oldKey, old] of this.#models) {
            if (this.#bytes <= this.#maxBytes || oldKey === key) break
            this.#models.delete(oldKey)
            this.#bytes -= size(old)
        }
    }
}
