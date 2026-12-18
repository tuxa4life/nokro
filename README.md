# OSM 3D Map Builder

Fetches building data from **OpenStreetMap (OSM)** and turns it into an interactive **3D map**, which you can also **export as glTF, STL or OBJ**. A Node.js backend does the fetching and geometry; a React and **Three.js** frontend draws the result.

### Check out [Demo](https://osm.tuxa.ge)

## Features

-   Search for a city, use your location, or draw an area on a map.
-   Buildings with real heights, courtyards and `building:part` detail where OSM has them.
-   Terrain with the OSM map on top, both of which can be switched off.
-   Export as **glTF**, **STL** or **OBJ**.

## Installation

Requires Node.js 22.18 or newer.

```bash
git clone https://github.com/Tuxa4Life/OSM-City-Builder.git
cd OSM-City-Builder
npm install
npm start
```

This runs the backend on port 3001 and the frontend on http://localhost:3000.

## Usage

1. Open the app in your browser.
2. Search for a city or select an area on the map.
3. Interact with the 3D map using the mouse (rotate, zoom, pan).
4. Click an export format to save the buildings.

## Project structure

```
backend/    API: fetches map data, builds the geometry, writes exports
  src/providers/   outside services (Overpass, elevation, Photon)
  src/osm/         OSM elements -> building footprints
  src/geo/         projection, map tiles, terrain
  src/mesh/        footprints -> triangles
  src/export/      glTF, STL, OBJ
  src/models/      the pipeline as a whole, caching, cancelling
frontend/   React UI (src/components) and the Three.js scene (src/scene)
shared/     types and the binary model format used by both
```

| Command (from the root) | |
| --- | --- |
| `npm start` | run both in development |
| `npm test` | all tests |
| `npm run typecheck` | all type checks |
| `npm run build` | frontend into `frontend/build` |
| `npm start -w backend` | backend in production |

## How a model is made

1. **Overpass** returns the buildings of the place. Overloaded servers are retried with backoff.
2. Outlines split across several ways are joined, courtyards become holes, and buildings mapped in detail use their parts instead of their outline.
3. Everything is projected to Web Mercator, the projection of the map tiles, and scaled so that the longer side is 3000 units.
4. **Terrain tiles** give a height grid. Buildings stand on the same triangles that the ground is drawn with.
5. Walls, roofs and floors are triangulated into chunks of nearby buildings, stored as 16-bit integers.

Heights are true to scale. They come from the `height` tag, or else from the number of levels at 3 m each. A building with neither gets 3 levels.

## API

| Endpoint | Returns |
| --- | --- |
| `GET /api/places?q=delft` | matching places, each with a model `key` |
| `GET /api/places/nearest?lat=..&lon=..` | the nearest place |
| `GET /api/models/:key` | prepares a model; progress as one JSON object per line |
| `GET /api/models/:key/mesh` | the model in the binary format of `shared/src/codec.ts` |
| `GET /api/models/:key/export?format=gltf&elevation=true` | a `gltf`, `stl` or `obj` file |
| `GET /api/health` | `{"status":"ok"}` |

A key describes its model completely: `relation-324269`, `way-55`, `node-17328664-2000` (radius in metres) or `area-41.68500,44.79500,41.70000,44.81500` (south, west, north, east).

```jsonc
// GET /api/places?q=delft
[{ "key": "relation-324269", "name": "Delft", "label": "Delft, South Holland, Netherlands" }]

// GET /api/models/relation-324269
{"type":"progress","message":"Fetching buildings..."}
{"type":"progress","message":"Building the 3D model..."}
{"type":"ready"}   // or {"type":"error","message":"..."}
```

## Deployment

-   **Backend:** `npm start -w backend` on any Node.js host. Options are listed in [`backend/.env.example`](backend/.env.example).
-   **Frontend:** `npm run build`, then serve `frontend/build` as static files. If the backend is on another domain, build with `VITE_API_URL=https://api.example.com` and set `CORS_ORIGINS` on the backend.

All Overpass requests now come from the backend's address and share its rate limit. The public servers are meant for light use, so a busy site should run its own and set `OVERPASS_URLS`.

## Tech stack

-   TypeScript, React, Vite, Three.js, Leaflet
-   Node.js, Fastify, earcut
-   [Overpass API](https://overpass-api.de) for buildings, [Photon](https://photon.komoot.io) for search, OpenStreetMap map tiles
-   [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/) for elevation, with [Open-Elevation](https://open-elevation.com) as a fallback

Map data © OpenStreetMap contributors, available under the [ODbL](https://www.openstreetmap.org/copyright).
