# Architecture

ShipSim is a 3-package TypeScript monorepo (`@shipsim/sim-core`, `@shipsim/server`, `@shipsim/client`) paired with Cloudflare Pages Functions (`functions/api/`). Solo and online modes share the same headless simulation core and transport interface.

```mermaid
flowchart LR
  Input["client/input/Controls & helm/"] --> Bridge["client/app/SimBridge"]
  Bridge --> Solo["net/WorkerSessionTransport (solo 60 Hz Web Worker)"]
  Bridge --> Online["net/WsSessionTransport (binary 0x01..0x15)"]
  Solo --> Core["@shipsim/sim-core (headless World)"]
  Online --> Server["@shipsim/server (20 Hz worker_threads lake shards)"]
  Server --> Core
  Bridge --> Render["client/render/SceneManager (60-144 fps)"]
  Bridge --> Audio["client/audio/AudioEngine & HornSynthesizer"]
  Bridge --> UI["client/ui/* & client/helm/*"]
  Core --> Env["environment, bathymetry & hydro"]
  Core --> Ops["locks, berths, cargo, contracts & challenges"]
  Core --> Nav["nav: Autopilot, RoutePlanner, Arpa, DepthSounderModel, VhfRadioModel"]
  Core --> Phys["vessel, tugbarge, npc, mooring, damage & weapons"]
```

## Principles
1. **Sim is 100% headless.** `@shipsim/sim-core` never imports `three` or touches the DOM (enforced by `tests/sim/sim_core_boundary.test.ts`). It runs in a browser Web Worker for solo play and inside Node 22 `worker_threads` lake shards for authoritative multiplayer.
2. **Unified session transport.** `SimBridge` talks to `WorkerSessionTransport` (solo, `1×–16×` time compression) or `WsSessionTransport` (online, synchronized `2×` global time, Little-Endian binary frames `0x01..0x15` with 12 km Tier-1 AOI & Hermite snapshot interpolation).
3. **One wave & atmosphere field, two consumers.** `sim/environment/Waves` and `Environment` generate spectral components and `AtmosphereState` from deterministic seeds; `render/water/Ocean` and `render/sky/Sky` evaluate the same parameters on the GPU.
4. **SI units internally.** Convert to knots/feet/tonnes only in UI and instrument readouts.
5. **Local coordinates per lake.** Lat/lon → ENU tangent plane per region (`stclair`, `soo`, `erie`, `huron`, `michigan`, `superior`, `ontario`, `welland`) to preserve float32 GPU precision.
6. **Vessels & challenges are data.** Hull/engine/rudder/structural specs live in `public/data/vessels/*.json`; harbors in `public/data/ports/ports.json`; scenarios in `public/data/challenges.json`.
7. **Tug-barge units implement the same control interface as a single vessel**, with pluggable couplings (`itb` rigid notch, `atb` pinned notch, `hawser` towline).

## Package Layout
- **`packages/sim-core/src/`**
  - `shared/` — constants, units, types, events, worker/session messages, and CRDT logbook schema (`logbook.ts`).
  - `protocol/` — `SimSessionTransport.ts` and compact Little-Endian binary codec (`wire.ts`, `0x01..0x15`).
  - `sim/` — `World.ts` plus subsystems: `bathymetry/`, `berths/`, `cargo/`, `challenges/`, `contracts/`, `core/`, `damage/`, `environment/`, `hydro/`, `locks/` (Soo, Chicago & Welland 8-lock / 11-chamber staircase), `mooring/`, `nav/` (`Autopilot.ts`, `RoutePlanner.ts`, `Arpa.ts`, `DepthSounderModel.ts`, `VhfRadioModel.ts`), `npc/`, `tugbarge/`, `vessel/`, `weapons/` (`TorpedoSystem.ts`), and `world/`.
- **`packages/server/src/`** — Authoritative Node 22 multiplayer runtime (`index.ts`, `Gateway.ts` with `PortalHandoffLease`, `ShardWorker.ts`, `InterestManager.ts`, `FsBathymetrySource.ts`).
- **`packages/client/src/`**
  - `app/` — `Game.ts`, `SimBridge.ts`, `SessionStore.ts`, `LogbookStore.ts`, `LogTracker.ts`, `HttpBathymetrySource.ts`, `config.ts`.
  - `net/` & `offline/` — `WorkerSessionTransport.ts`, `WsSessionTransport.ts`, `SnapshotBuffer.ts`, `ClockSync.ts`, `SimWorker.ts`.
  - `input/` & `helm/` — `Controls.ts`, `HelmConsole.ts`, `helmTheme.ts`, `controls/EngineTelegraph.ts`, and `instruments/` (`GyroTape.ts`, `RudderIndicator.ts`, `RadarPpi.ts`, `DepthSounder.ts`, `VhfRadio.ts`).
  - `audio/` — zero-asset Web Audio `AudioEngine.ts` and `HornSynthesizer.ts`.
  - `render/` — `SceneManager.ts`, `Renderer.ts`, `camera/`, `water/` (`Ocean.ts`, `WakeField.ts`, `WaveSpray.ts`), `sky/`, `terrain/`, `landmarks/`, `locks/`, `berths/`, `weapons/`, and `vessels/` (`NavLights.ts`, `SearchlightRig.ts`, fleet meshes).
  - `ui/` — `LandingPage.ts`, `Hud.ts`, `Menu.ts`, `ChartOverlay.ts`, `DockingHud.ts`, `LockHud.ts`, `ContractsModal.ts`, `LogbookModal.ts`, `ChallengeHud.ts`, `ReportCardModal.ts`, `ShipLabels.ts`, `swipeDismiss.ts`.
- **`functions/api/`** — Cloudflare Pages Functions KV endpoints (`logbook.js`, `mailing-list.js`, `mp-server.js`).

## Physics & Navigation Outline
- **Maneuvering:** MMG 3DOF (surge, sway, yaw) with Froude wave-making drag, shallow-water derivatives, Barrass squat, bow-thruster lateral jets, and planing-hull lift/trim.
- **Seakeeping & wakes:** 16-component fetch-limited JONSWAP directional waves with lake/river sheltering, 11-station strip seakeeping (heave/pitch/roll), Kelvin/Mach wakes, interactive `WakeField` pre-pass, and inter-vessel wake wash.
- **Hull girder & grounding:** Buoyancy-minus-weight integration along the hull vs. wave profile for hogging/sagging/slamming bending stress and midship breakup; multi-station keel grounding with impact energy, breach, and flooding.
- **Mooring, locks, cargo & weapons:** Shared 4-line spring/breast mooring and fender contact (`MooringPhysics.ts`) powering berths and locks; continuous 60 Hz cargo hydrostatics (`Vessel.setContinuousLoad`); tug-barge rigid/pinned/hawser couplings; and submarine `KeyV` trim-submergence with Mk 14 torpedoes & sinking physics (`TorpedoSystem.ts`).
- **Bridge navigation (`sim/nav/`):** Headless `HeadingAutopilot` (`STBY`/`HDG`/`TRACK`), `RoutePlanner` (waypoints, XTE/DTW/ETA, LOS steering, channel/contract auto-route), `Arpa` (CPA/TCPA/BCR/BCT & guard-ring tracking), `DepthSounderModel` (180-sample echogram history, bow forecast, UKC shoal alarm FSM), and `VhfRadioModel` (31 Great Lakes Calling-In Points, lock/ARPA/dockmaster/distress calls, dual-watch & PTT).
