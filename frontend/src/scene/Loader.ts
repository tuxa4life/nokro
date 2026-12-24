const RETRY_MS = 4000
const MAX_RETRY_MS = 60_000
/** After this many failures in a row the server is probably down, so everything pauses. */
const FAILURES_TO_PAUSE = 6

interface LoaderOptions<T> {
    concurrency: number
    load: (key: string, signal: AbortSignal) => Promise<T>
    onLoad: (key: string, value: T) => void
    onError?: (key: string, error: Error) => void
    /** Stop downloads that are no longer wanted. Not worth it for small ones. */
    cancel?: boolean
}

/**
 * Loads whatever is wanted most right now, a few at a time. The list of wishes is
 * replaced as the visitor moves, so nothing queues up behind them. Failures are
 * tried again after a while.
 */
export class Loader<T> {
    readonly #options: LoaderOptions<T>
    readonly #running = new Map<string, AbortController>()
    readonly #failures = new Map<string, { count: number; retryAt: number }>()
    #wanted: string[] = []
    #failuresInARow = 0
    #pausedUntil = 0
    #retryTimer: ReturnType<typeof setTimeout> | undefined

    constructor(options: LoaderOptions<T>) {
        this.#options = options
    }

    /** What is still missing, most urgent first. */
    want(keys: string[]): void {
        this.#wanted = keys
        if (this.#options.cancel) {
            const wanted = new Set(keys)
            for (const [key, controller] of this.#running) if (!wanted.has(key)) controller.abort()
        }
        this.#next()
    }

    get busy(): boolean {
        return this.#running.size > 0
    }

    isLoading(key: string): boolean {
        return this.#running.has(key)
    }

    /** Whether something wanted has failed and is waiting to be tried again. */
    get struggling(): boolean {
        return this.#wanted.some((key) => this.#failures.has(key))
    }

    dispose(): void {
        clearTimeout(this.#retryTimer)
        this.#wanted = []
        for (const controller of this.#running.values()) controller.abort()
    }

    #next(): void {
        const now = Date.now()
        let earliestRetry = Infinity
        for (const key of this.#wanted) {
            if (this.#running.size >= this.#options.concurrency) return
            if (this.#running.has(key)) continue
            const retryAt = Math.max(this.#pausedUntil, this.#failures.get(key)?.retryAt ?? 0)
            if (retryAt > now) earliestRetry = Math.min(earliestRetry, retryAt)
            else void this.#start(key)
        }
        clearTimeout(this.#retryTimer)
        if (earliestRetry < Infinity) this.#retryTimer = setTimeout(() => this.#next(), earliestRetry - now)
    }

    async #start(key: string): Promise<void> {
        const controller = new AbortController()
        this.#running.set(key, controller)
        try {
            const value = await this.#options.load(key, controller.signal)
            this.#running.delete(key)
            if (controller.signal.aborted) return
            this.#failures.delete(key)
            this.#failuresInARow = 0
            this.#wanted = this.#wanted.filter((k) => k !== key)
            this.#options.onLoad(key, value)
        } catch (error) {
            this.#running.delete(key)
            if (controller.signal.aborted) return
            const count = (this.#failures.get(key)?.count ?? 0) + 1
            this.#failures.set(key, { count, retryAt: Date.now() + Math.min(MAX_RETRY_MS, RETRY_MS * 2 ** (count - 1)) })
            if (++this.#failuresInARow >= FAILURES_TO_PAUSE) this.#pausedUntil = Date.now() + RETRY_MS
            this.#options.onError?.(key, error as Error)
        } finally {
            this.#next()
        }
    }
}
