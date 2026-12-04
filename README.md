# ShipSim — Great Lakes

Drive Great Lakes freighters and tug-barge units out of major ports in varying sea conditions,
over real bathymetry, with physics for heavy weather, grounding, and hull failure.

## Run locally
```sh
npm install
npm run data:stclair     # download NOAA Erie/St. Clair grid & build Lake St. Clair bathymetry tiles
npm run dev              # http://localhost:5173
npm test -- --run        # headless sea trials + bathymetry/squat/grounding tests
```

## Controls
| Key | Action |
|---|---|
| W/S or ↑/↓ | Engine order ±10% (telegraph steps) |
| X | Engine stop |
| A/D or ←/→ | Wheel — move rudder command while held |
| Space | Rudder midships |
| Q/E | Bow thruster port / starboard (hold) |
| C | Cycle camera: orbit → chase → bridge → top-down |
| M / - / = | Toggle 2D nautical chart / zoom range |
| [ / ] | Time compression 1×–16× |
| P / R / H | Pause / reset / toggle help |

## Current test vessel & Lake St. Clair data
- **MV Clair Runner** — fictional 200 ft × 42 ft, 6 ft draft, twin-screw, bow thruster, mini-laker styling.
- Sea-trial results (deep water): `10.12 kn` full ahead, 35° tactical diameter `3.37 L`,
  10/10 zig-zag overshoot `4.5°`, crash stop `3.0 L`. Physics: MMG 3DOF + shallow-water corrections,
  Barrass squat, multi-station keel grounding, hull breach, and progressive flooding.
- **Bathymetry:** NOAA NCEI Lake Erie & Lake St. Clair 3-arc-second grid (`IGLD 85` Low Water Datum),
  quantized into `public/data/bathymetry/stclair/` tiles with 4 spawn locations (`ports.json`).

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
