Required Notice: Copyright (c) 2026 Robert Mengel.
If this software is hosted or provided as a web service, this copyright notice and a link to the original repository (https://github.com/robmengel/shipsim) must be prominently displayed in the user interface.

# ShipSim — Great Lakes

Drive Great Lakes freighters and tug-barge units out of major ports in varying sea conditions,
over real bathymetry, with physics for heavy weather, grounding, and hull failure.

## Run locally
```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r data-pipeline/requirements.txt
npm install
npm run data:all         # download NOAA bathymetry + ENC charts and build tiles
# or: npm run data:stclair  # St. Clair + Port Huron river connector charts (faster)
npm run dev              # http://localhost:5173
npm test -- --run        # headless sea trials + bathymetry/squat/grounding tests
```

## Deploy (Cloudflare Pages)
Pushes to `master` (and same-repo pull requests) automatically generate and cache bathymetry tiles for all 6 Great Lakes (`stclair`, `erie`, `huron`, `michigan`, `superior`, `ontario`), run the test suite, build `dist/`, and publish to Cloudflare Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

Configure these in **GitHub Repository Settings → Secrets and variables → Actions**:
- **Secrets (required):**
  - `CLOUDFLARE_API_TOKEN` — Cloudflare API token with **Account → Cloudflare Pages → Edit**
  - `CLOUDFLARE_ACCOUNT_ID` — Account ID from the Cloudflare dashboard sidebar
- **Variables (optional):**
  - `CLOUDFLARE_PAGES_PROJECT` — Pages project name (defaults to `shipsim`)
  - `VITE_BASE_PATH` — URL base prefix (defaults to `/`; e.g., `/shipsim/` for subpath hosting; also works locally via `VITE_BASE_PATH=/shipsim/ npm run build`)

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

## Current vessels, environment & Lake St. Clair data
- **MV Huron Carrier** (default) — 500 ft × 56 ft, 18 ft draft river-class bulk freighter (`15.08 kn` calm-water full ahead).
- **MV Clair Runner** — 200 ft × 42 ft, 6 ft draft shallow-draft twin-screw mini-laker (`9.71 kn` calm-water full ahead).
- **SS Edmund Fitzgerald** — 729 ft × 75 ft, 24.5 ft draft Columbia Transportation Co. ore carrier (`14.16 kn` calm-water full ahead), with cruiser stern, raised forecastle, octagonal pilothouse + bridge wings, 21 hatches + gantry crane, lifeboats, and raked Columbia funnel.
- **Physics:** MMG 3DOF maneuvering with Froude wave-making ("hull speed") drag, shallow-water derivatives, Barrass squat, multi-station keel grounding, fetch-limited 16-component JONSWAP directional waves, 11-station strip seakeeping (heave/pitch/resonant roll), windage, and hull-girder hogging/sagging + slamming breakup.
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
