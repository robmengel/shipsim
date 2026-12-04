# ShipSim — Great Lakes

Drive Great Lakes freighters and tug-barge units out of major ports in varying sea conditions,
over real bathymetry, with physics for heavy weather, grounding, and hull failure.

## Run locally
```sh
brew install node        # if needed (Node 20+)
npm install
npm run dev              # http://localhost:5173
```

## Layout
| Path | Purpose |
|---|---|
| `src/sim/` | Pure-TS physics (no DOM/three.js). Runs in a Web Worker at a fixed timestep. |
| `src/render/` | three.js rendering (WebGPU w/ WebGL2 fallback). Interpolates sim snapshots. |
| `src/shared/` | Types + worker message protocol shared by sim and main thread. |
| `src/input/`, `src/ui/` | Controls and v1 HUD/menus. |
| `src/helm/` | v1.5 full bridge controls & instruments (placeholder). |
| `src/missions/` | Future cargo missions (placeholder). |
| `public/data/` | Runtime data: bathymetry tiles, ports, vessel definitions. |
| `data-pipeline/` | Offline Python scripts that fetch & preprocess NOAA data. |
| `docs/` | Architecture, roadmap, data sources. |

See [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
