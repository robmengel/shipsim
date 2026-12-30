Required Notice: Copyright (c) 2026 Robert Mengel.
If this software is hosted or provided as a web service, this copyright notice and a link to the original repository (https://github.com/robmengel/shipsim) must be prominently displayed in the user interface.

# ShipSim — Great Lakes

Drive Great Lakes freighters, tug-barge units, ferries, tugs, expedition ships, planing craft, and a Gato-class submarine across all 8 navigable Great Lakes regions—with real NOAA/CHS bathymetry, locks, cargo contracts, Captain's Challenges, full bridge helm & electronic navigation (`9A–9E`), procedural audio, night/fog atmosphere, and authoritative multiplayer.

## Run locally
```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r data-pipeline/requirements.txt
npm install
npm run data:all         # download NOAA/CHS bathymetry + ENC charts and build tiles
# or: npm run data:stclair  # St. Clair + Port Huron river connector charts (faster)
npm run dev              # http://localhost:5173
npm run typecheck        # typecheck sim-core, client & root
npm run build            # typecheck + production vite build
npm test -- --run        # headless sea trials, nav, bathymetry, wire & UI tests
npm run server           # run authoritative @shipsim/server multiplayer runtime
npm run host:mp          # self-host MP via Tailscale Funnel (Quick Tunnel fallback)
```

## Deploy (Cloudflare Pages)
Pushes to `master` (and same-repo pull requests) generate/cache bathymetry tiles across all **8 navigable regions** (`stclair`, `soo`, `erie`, `huron`, `michigan`, `superior`, `ontario`, `welland`), run the test suite, build `dist/`, and publish to Cloudflare Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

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
| `W`/`S` or `↑`/`↓` | Engine order ±10% (telegraph steps) |
| `X` | Engine stop |
| `A`/`D` or `←`/`→` | Wheel — move rudder command while held |
| `Space` | Rudder midships |
| `Q`/`E` | Bow thruster port / starboard (hold) |
| `C` | Cycle camera: orbit → chase → bridge → top-down |
| `1` / `2` / `3` | Bridge station: port wing / center / starboard wing |
| `B` | Ship horn lanyard (hold to blast) |
| `F` / `Shift+WASD` or `Arrows` / `Shift+Space` | Toggle pilothouse searchlight / aim / center |
| `L` | Lock action (moor / gate / transfer when in lock) |
| `U` | Toggle tug-barge coupling |
| `V` | Toggle trim-submergence (`USS Silversides`) |
| `T` / `Shift+T` or `G` | Fire bow / stern Mk 14 torpedo (`USS Silversides`) |
| `M` / `Tab` / `-` / `=` | Toggle 2D nautical chart / expanded AIS & ECDIS chart / zoom |
| `N` / `Shift+N` | Toggle Bridge Helm Console / X-band Radar PPI tab |
| `Y` | Toggle Depth-Sounder echogram tab |
| `Shift+V` | Toggle VHF marine radio tab |
| `O` / `Shift+O` | Toggle Heading-Hold (`HDG`) / `TRACK` autopilot |
| `,` / `.` (`Shift+,` / `Shift+.`) | Adjust autopilot heading bug ±1° (±10°) |
| `K` / `J` | Open Cargo Contracts / Captain's Log |
| `[` / `]` | Time compression `1×–16×` (solo) |
| `P` / `R` / `H` (or `?`) | Pause / reset / toggle help |

## Shipped Fleet & Highlights
- **11 playable vessel presets** (`packages/client/src/app/config.ts`): `SS Edmund Fitzgerald` (729 ft), `SS Wilfred Sykes` (678 ft), `MV Paul R. Tregurtha` (1,013.5 ft), `ATB` / `ITB` / `90 m Hawser` Mackinac–Superior tug-barge units, `US Navy Mark V SOC` (82 ft, 50-kt planing craft), `USS Silversides (SS-236)` (312 ft Gato submarine with `KeyV` trim-submergence, Mk 14 torpedoes & sinking physics), `SS Badger` (410.5 ft carferry), `Tug Minnesota` (64 ft Damen Stan Tug 1907 ICE), and `Viking Octantis` (672.6 ft Polar Expedition Ship).
- **8 regions, 42 spawns, 16 berths & 3 lock complexes**: Lake St. Clair, St. Marys/Soo (**Poe & MacArthur Locks**), Huron, Michigan (**Chicago Harbor Lock** & River Main Stem), Superior, Erie, **Welland Canal (8 locks / 11 chambers)**, and Ontario—backed by NOAA NCEI / CHS `NONNA-10` bathymetry, ENC / OSM `seamark:*` markers, handcrafted landmarks, and living marinas.
- **Bridge Helm & Electronic Navigation (`9A–9E`)**: Collapsible `HelmConsole` with red/amber night mode, `EngineTelegraph`, `GyroTape`, `RudderIndicator`, Port/Center/Starboard wing stations, `STBY`/`HDG`/`TRACK` autopilot, interactive ECDIS-lite route planner & auto-route, X-band Radar PPI + ARPA collision tracking, scrolling Depth-Sounder echogram + UKC shoal alarm, and automated VHF marine radio covering 31 Great Lakes Calling-In Points.
- **Gameplay, audio, atmosphere & multiplayer**: Precision 4-line mooring & continuous 60 Hz bulk cargo transfers across 5 commodities, multi-lake cargo contracts with `PortalHandoffLease` shard handoffs, persistent Captain's Log with optional KV sync, 7 deterministic Captain's Challenges with share links, zero-asset Web Audio & 5-class MP ship horns, unified day/dusk/night & fog lighting with COLREGs nav lights & searchlights, and authoritative 20 Hz multiplayer (`@shipsim/server`).

## Layout
| Path | Purpose |
|---|---|
| `packages/sim-core/` | 100% headless TypeScript physics, locks, berths, cargo, contracts, challenges, `nav/` (9A–9E), weapons & binary wire protocol (`0x01..0x15`). |
| `packages/server/` | Node 22 authoritative multiplayer runtime (`Gateway`, `ShardWorker`, `InterestManager`, `FsBathymetrySource`). |
| `packages/client/src/render/` | three.js renderer (WebGPU w/ WebGL2 fallback), ocean/wakes/spray, sky/fog, landmarks, locks, berths & fleet PBR meshes. |
| `packages/client/src/helm/` | Shipped Bridge Helm Console & nav suite (`9A–9E`): telegraph, gyro, rudder, Radar PPI, Depth Sounder & VHF radio. |
| `packages/client/src/audio/` | Procedural Web Audio `AudioEngine` & 5-class `HornSynthesizer`. |
| `packages/client/src/ui/`, `input/`, `net/`, `app/`, `offline/` | Lobby, HUDs, ECDIS chart overlay, modals, controls, transports & solo Web Worker. |
| `packages/client/src/missions/` | Pointer to shipped cargo, contract, lock & challenge modules. |
| `functions/api/` | Cloudflare Pages KV endpoints (`/api/logbook`, `/api/mailing-list`, `/api/mp-server`). |
| `public/data/` | Runtime bathymetry tiles, shorelines, surfaces, roads, buildings, ports, challenges & vessel specs. |
| `data-pipeline/` | Offline Python scripts fetching & preprocessing NOAA / CHS / OSM hydrographic & terrain data. |
| `scripts/` | Self-hosting multiplayer supervisor (`host-multiplayer.mjs`, Tailscale Funnel + Quick Tunnel fallback). |
| `tests/` | Headless sea trials, nav suite, bathymetry, locks, wire codec & UI tests. |
| `docs/` | Architecture, roadmap, data sources, engineering designs (`designs/`) & multiplayer RFCs (`multiplayer/`). |

See [docs/ROADMAP.md](docs/ROADMAP.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
