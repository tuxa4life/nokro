import { setTimeout as sleep } from 'node:timers/promises'
import { config } from '../config.ts'
import { PublicError } from '../errors.ts'
import type { OsmElement } from '../osm/footprints.ts'

const MAX_ATTEMPTS = 5
const BASE_DELAY_MS = 2000
const REQUEST_TIMEOUT_MS = 200_000
// Overpass allows about two running queries per IP address, and every visitor
// now shares the server's address.
const MAX_CONCURRENT = 2
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])

class OverpassBusyError extends Error {}

let running = 0
const waiting: (() => void)[] = []

const withSlot = async <T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> => {
    while (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve))
    running++
    try {
        signal.throwIfAborted()
        return await task()
    } finally {
        running--
        waiting.shift()?.()
    }
}

const queryOnce = async (url: string, query: string, signal: AbortSignal): Promise<OsmElement[]> => {
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'User-Agent': config.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    })
    if (RETRYABLE_STATUS.has(response.status)) throw new OverpassBusyError(`HTTP ${response.status}`)
    if (!response.ok) throw new PublicError(502, `The map data server refused the request (HTTP ${response.status}).`)

    const text = await response.text()
    // Overload and database errors also arrive as an HTML page with status 200...
    if (!text.trimStart().startsWith('{')) throw new OverpassBusyError('unexpected reply')
    const body = JSON.parse(text) as { elements: OsmElement[]; remark?: string }
    // ...and a query that ran out of time as valid JSON with partial results.
    if (body.remark?.includes('error')) throw new OverpassBusyError(body.remark)
    return body.elements
}

/** Runs an Overpass query, retrying with backoff and rotating servers while they are busy. */
export const queryOverpass = (
    query: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: (message: string) => void },
): Promise<OsmElement[]> =>
    withSlot(signal, async () => {
        for (let attempt = 0; ; attempt++) {
            try {
                return await queryOnce(config.overpassUrls[attempt % config.overpassUrls.length], query, signal)
            } catch (error) {
                signal.throwIfAborted()
                // fetch() reports network failures as TypeError and our timeout as TimeoutError.
                const retryable =
                    error instanceof OverpassBusyError ||
                    error instanceof TypeError ||
                    (error instanceof DOMException && error.name === 'TimeoutError')
                if (!retryable) throw error
                if (attempt + 1 >= MAX_ATTEMPTS) {
                    throw new PublicError(503, 'The map data servers are overloaded. Please try again in a few minutes.')
                }
                const delay = BASE_DELAY_MS * 2 ** attempt
                onProgress(`Map data server is busy. Retrying in ${delay / 1000}s...`)
                await sleep(delay, undefined, { signal })
                onProgress('Fetching buildings...')
            }
        }
    })
