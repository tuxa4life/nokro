import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

interface Entry {
    bytes: number
    savedAt: number
}

// Trimming a bit below the limit keeps it from running on every write.
const TRIM_TO = 0.9

/** Files that survive a restart. Once over budget, the oldest go first. */
export class DiskCache {
    readonly #directory: string
    readonly #maxBytes: number
    readonly #maxAgeMs: number
    #entries: Promise<Map<string, Entry>> | undefined
    #writes = 0

    constructor(directory: string, maxBytes: number, maxAgeMs: number) {
        this.#directory = directory
        this.#maxBytes = maxBytes
        this.#maxAgeMs = maxAgeMs
    }

    async read(key: string): Promise<{ data: Buffer; fresh: boolean } | null> {
        const entries = await this.#load()
        const entry = entries.get(key)
        if (!entry) return null
        try {
            return { data: await readFile(join(this.#directory, key)), fresh: Date.now() - entry.savedAt < this.#maxAgeMs }
        } catch {
            entries.delete(key) // removed by hand
            return null
        }
    }

    /** Never fails: without a working disk the server is slower, not broken. */
    async write(key: string, data: Uint8Array): Promise<void> {
        const entries = await this.#load()
        const path = join(this.#directory, key)
        // Written aside and then renamed, so a crash cannot leave half a file.
        const temporary = `${path}.${process.pid}-${this.#writes++}.tmp`
        try {
            await mkdir(dirname(path), { recursive: true })
            await writeFile(temporary, data)
            await rename(temporary, path)
        } catch (error) {
            console.warn('Cache: could not save', key, error instanceof Error ? error.message : error)
            await rm(temporary, { force: true }).catch(() => {})
            return
        }
        entries.set(key, { bytes: data.byteLength, savedAt: Date.now() })
        await this.#trim(entries)
    }

    #load(): Promise<Map<string, Entry>> {
        this.#entries ??= (async () => {
            const found = await readdir(this.#directory, { recursive: true, withFileTypes: true }).catch(() => [])
            const entries = new Map<string, Entry>()
            for (const file of found) {
                if (!file.isFile() || file.name.endsWith('.tmp')) continue
                const path = join(file.parentPath, file.name)
                const { size, mtimeMs } = await stat(path)
                const key = path.slice(join(this.#directory, '/').length).replaceAll('\\', '/')
                entries.set(key, { bytes: size, savedAt: mtimeMs })
            }
            return entries
        })()
        return this.#entries
    }

    async #trim(entries: Map<string, Entry>): Promise<void> {
        let total = 0
        for (const { bytes } of entries.values()) total += bytes
        if (total <= this.#maxBytes) return
        for (const [key, { bytes }] of [...entries].sort(([, a], [, b]) => a.savedAt - b.savedAt)) {
            if (total <= this.#maxBytes * TRIM_TO) break
            entries.delete(key)
            total -= bytes
            await rm(join(this.#directory, key), { force: true }).catch(() => {})
        }
    }
}
