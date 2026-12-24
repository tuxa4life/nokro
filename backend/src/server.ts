import { createApp } from './app.ts'
import { AreaModels } from './areas/areaModels.ts'
import { BuildCache } from './cache/buildCache.ts'
import { DiskCache } from './cache/diskCache.ts'
import { config } from './config.ts'
import { findBuilding } from './osm/findBuilding.ts'
import { TerrainSource } from './providers/elevation.ts'
import { fetchBuildings, rememberTiles } from './providers/vectorTiles.ts'
import { BuildingTiles } from './tiles/buildingTiles.ts'
import { SkylineTiles } from './tiles/skylineTiles.ts'
import { TreeTiles } from './tiles/treeTiles.ts'

const disk = new DiskCache(config.cacheDir, config.cacheBytes, config.cacheMs)
const builds = new BuildCache(disk)
const terrain = new TerrainSource(disk)
const fetchTile = rememberTiles()
const app = createApp(
    {
        terrain,
        buildings: new BuildingTiles(builds, terrain, (x, y) => fetchBuildings(x, y, fetchTile)),
        trees: new TreeTiles(builds, fetchTile),
        skyline: new SkylineTiles(builds, terrain),
        areas: new AreaModels(builds, terrain),
        findBuilding,
    },
    // Flying around makes hundreds of requests, so by default only problems are logged.
    { level: process.env.LOG_LEVEL ?? 'warn' },
)

console.log(`API listening on ${await app.listen({ host: config.host, port: config.port })}`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void app.close().then(() => process.exit(0)))
}
