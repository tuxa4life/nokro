/** Lets only a few jobs run at a time. The rest wait in line. */
export class Turns {
    #free: number
    readonly #waiting: (() => void)[] = []

    constructor(atOnce: number) {
        this.#free = atOnce
    }

    /** `onWait` is called when there is a line. Aborting leaves it. */
    async take<T>(signal: AbortSignal, onWait: () => void, job: () => Promise<T>): Promise<T> {
        signal.throwIfAborted()
        if (this.#free > 0) this.#free--
        else {
            onWait()
            await this.#wait(signal)
        }
        try {
            return await job()
        } finally {
            // The place goes straight to the next in line, if there is one.
            const next = this.#waiting.shift()
            if (next) next()
            else this.#free++
        }
    }

    async #wait(signal: AbortSignal): Promise<void> {
        const { promise, resolve, reject } = Promise.withResolvers<void>()
        const leave = () => {
            const place = this.#waiting.indexOf(resolve)
            if (place === -1) return // it is already this one's turn
            this.#waiting.splice(place, 1)
            reject(signal.reason)
        }
        this.#waiting.push(resolve)
        signal.addEventListener('abort', leave, { once: true })
        try {
            await promise
        } finally {
            signal.removeEventListener('abort', leave)
        }
    }
}
