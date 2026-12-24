# nokro

Fly freely over a **3D map of the whole world**, made from **OpenStreetMap (OSM)**. Buildings, hills and the map load around you as you move, and any area can be **exported as glTF, STL or OBJ**. A Node.js backend prepares the geometry; a React and **Three.js** frontend draws it.

### Check out [Demo](https://nokro.tuxa.ge)

## Features

-   Starts at your location, or in Tbilisi if you would rather not share it.
-   An endless map on real hills, with thousands of buildings around you at their real heights.
-   Search for any city, street or landmark and fly there.
-   Click a building for its name, address, height and floors.
-   Minimap and compass. Click the map to open it, drag it around and click a place to go there.
-   The address bar always links to the current view, ready to share.
-   Export the buildings of a rectangle, square or circle as **glTF**, **STL** or **OBJ**, with or without the terrain they stand on. The window can be minimized while the file is made; the export button then shows that it is still working.

## Installation

Requires Node.js 22.18 or newer.

```bash
git clone https://github.com/Tuxa4Life/nokro.git
cd nokro
npm install
npm start
```

This runs the backend on port 3001 and the frontend on http://localhost:3000.

## Controls

| Mouse and keyboard | | Touch | |
| --- | --- | --- | --- |
| `W` `A` `S` `D` or arrows | fly, faster the higher you are | One finger | move the map |
| `Shift` | faster | Two fingers | look around |
| `Space` / `C` (or `E` / `Q`) | up / down | Pinch | zoom |
| Right-drag | look around | Tap | about a building |
| Left-drag | move the map | | |
| Scroll | zoom | | |
| Click | about a building | | |
| `/` | search | | |

The settings have a slider for how far buildings are shown (0.5 to 5 km, the default), the time of day (day, sunset or night with lit windows), a choice of building detail (plain, colours, or colours and windows, the default), and can switch off real building colours, the distant skyline, trees, shiny water, the hills or the map on the ground.

## Project structure

```
backend/    API: fetches map data, builds the geometry, writes exports
  src/providers/   outside services (building tiles, Overpass, elevation, Photon)
  src/tiles/       buildings, trees and the skyline of the map, tile by tile
  src/areas/       models of hand-drawn areas, for export
  src/osm/         OSM elements -> building footprints and details
  src/geo/         projection and polygons
  src/mesh/        footprints and terrain -> triangles
  src/export/      glTF, STL, OBJ
  src/cache/       results on disk, shared and cancelled work
frontend/   React UI (src/components) and the Three.js world (src/scene)
shared/     types, projection, terrain and tree grids, the skyline, and the binary model format used by both
```

| Command (from the root) | |
| --- | --- |
| `npm start` | run both in development |
| `npm test` | all tests |
| `npm run typecheck` | all type checks |
| `npm run build` | frontend into `frontend/build` |
| `npm start -w backend` | backend in production |

## How it works

**Ground.** Map images are laid over a height grid. Tiles near you are detailed and those further away coarser, so the amount on screen stays about the same everywhere, up to a hazy horizon.

**Buildings.** The backend turns vector tiles of about 2 km into meshes: outlines in detail use their parts instead, courtyards become holes, and each building stands on the lowest ground around it. A tile consists of 16 blocks that rise and sink one by one at the edge of your building distance. At most 200,000 buildings are shown, the nearest first, and none from higher than 7 km.

**Skyline.** Beyond your building distance, and up to 20 km away, buildings of 30 m and more, and very large ones from 15 m, stand as plain boxes in the colours that the real ones have from afar. The coarser vector tiles have no heights, so for each area of about 7 km the backend reads 16 tiles and sends only the boxes: a few KB, or up to about 130 KB for the middle of Manhattan. The first visit to a city takes the server a while, so the skyline loads after everything nearby. A box disappears as soon as the real building stands in its place.

**Facades** are made up in the browser: a building's height and floor area decide whether it looks like a house, apartments, an office, a tower or a hall, and its position picks the colours, so it looks the same on every visit. Neighbourhoods lean towards warm or cool colours. Where OpenStreetMap has a building's colour, or a material with a typical one, the walls get that instead, toned down a little. How often it does varies a lot: for most buildings in central Berlin, but for 1 in 100 in central Tbilisi. Colours of roofs are not in the tiles. Small buildings with tiled roofs get a hipped or gabled one on top of their mapped height. A shader draws the windows. Only the real colours are downloaded. Exports do not include them.

**Trees** grow in the woods, parks, gardens and cemeteries of the same vector tiles, away from buildings, roads, water and pitches. OpenStreetMap says where the green is, but not where each tree is, so those places are made up. The backend sends a grid with one byte per cell of about 7 m, a few KB per tile, and the browser derives everything else from it. Conifers take over towards the poles and up the mountains. Trees thin out with distance, end after 2.5 km (1.2 km on phones) and are gone from 1 km up. Exports do not include them.

**Water** reflects the sky and the sun. The map image paints rivers, lakes and the sea in one colour, which the ground's shader looks for, so this costs no download and reaches to the horizon. The waves stand still, as nothing is drawn while nothing changes. It only works with maps in the style of openstreetmap.org.

**Heights** are true to scale. They come from the `height` tag, or else from the number of floors. A building with neither gets 1 floor.

**Performance.** Vertices are 16-bit integers from the server to the graphics card, nothing is drawn while nothing changes, and finished tiles are kept on disk (`backend/.cache`), so a second visit is instant.

**Building details and exports** come from Overpass, which knows every tag. Its public servers are often overloaded. The map does not depend on them.

**Exported terrain** is a closed solid with walls and a flat underside, ready for 3D printing. Buildings that cross the edge of the area are kept whole, and the terrain reaches out to hold them. Without terrain, all buildings stand on one level.

## API

| Endpoint | Returns |
| --- | --- |
| `GET /api/places?q=delft` | matching places with their position |
| `GET /api/terrain/:z/:x/:y` | heights of a map tile, zoom 2 to 14 |
| `GET /api/buildings/14/:x/:y` | buildings of a map tile in the binary format of `shared/src/codec.ts` |
| `GET /api/trees/14/:x/:y` | trees of a map tile as the grid of `shared/src/trees.ts` |
| `GET /api/skyline/12/:x/:y` | tall buildings of a wider tile as the boxes of `shared/src/skyline.ts` |
| `GET /api/building?lat=..&lon=..&reach=..` | details of the building there, which extends `reach` metres from that point |
| `GET /api/models/:area` | prepares an export; progress as one JSON object per line |
| `GET /api/models/:area/export?format=gltf&terrain=true` | a `gltf`, `stl` or `obj` file |
| `GET /api/health` | `{"status":"ok"}` |

An area is written as `area-41.68500,44.79500,41.70000,44.81500` (south, west, north, east). With `circle-` instead of `area-`, it is the circle inside that box.

## Deployment

-   **Backend:** `npm start -w backend` on any Node.js host. Options are listed in [`backend/.env.example`](backend/.env.example).
-   **Frontend:** `npm run build`, then serve `frontend/build` as static files. If the backend is on another domain, build with `VITE_API_URL=https://api.example.com` and set `CORS_ORIGINS` on the backend.
-   Browsers only share a location with sites on HTTPS (and localhost).

`nokro.tuxa.ge` runs on Vercel ([`vercel.json`](vercel.json), with `VITE_API_URL` set there), which deploys every push to `main`. Its backend is a systemd service behind a Cloudflare Tunnel; `sh deploy/backend.sh user@server` updates it to `main`.

The public map services are meant for light use. A busy site should use its own: `VITE_TILE_URL` (such as `https://tiles.example.com/{z}/{x}/{y}.png`) when building the frontend (water only shines if it is `#aad3df` there, see `water.ts`), and `BUILDING_TILES_URL` and `OVERPASS_URLS` on the backend.

## Tech stack

-   TypeScript, React, Vite, Three.js, Leaflet
-   Node.js, Fastify, earcut
-   [OpenFreeMap](https://openfreemap.org) for buildings, in the [OpenMapTiles](https://openmaptiles.org) schema
-   [Overpass API](https://overpass-api.de) for details and exports, [Photon](https://photon.komoot.io) for search, OpenStreetMap map tiles
-   [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) for elevation

Map data © OpenStreetMap contributors, available under the [ODbL](https://www.openstreetmap.org/copyright).
