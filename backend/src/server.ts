import { createApp } from './app.ts'
import { config } from './config.ts'
import { buildModel } from './models/buildModel.ts'
import { ModelStore } from './models/modelStore.ts'

const store = new ModelStore(buildModel, config.cacheBytes)
const app = createApp(store, { level: process.env.LOG_LEVEL ?? 'info' })

await app.listen({ host: config.host, port: config.port })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(() => process.exit(0)))
}
