# 1. Headless `sim-core` Extraction Plan

## 1.1 Audit of Browser / DOM / Render / Singleton Couplings

`src/sim/` and `src/shared/` are ~98% pure TypeScript today, but **4 direct environment/layer couplings** and **3 single-player `'player'` assumptions** block headless multi-client execution:

| Location | Coupling Found | Resolution |
| :--- | :--- | :--- |
| `src/sim/npc/NpcRoutes.ts` | `import type { LatLon } from '../../render/landmarks/Bridges'` crosses `sim → render`. | Import `LatLon` from `src/sim/world/Geo.ts`. |
| `src/sim/bathymetry/TileLoader.ts` | Hardcoded `fetch()` calls for `manifest.json`, `${inset.file}`, and `t_${tr}_${tc}.bin`. | Replace with injected `BathymetrySource` interface (`HttpBathymetrySource` in `client`, `FsBathymetrySource` in `server`). `DepthField.ts` is already pure `Int16Array`. |
| `src/sim/SimWorker.ts` | `/// <reference lib="webworker" />`, `DedicatedWorkerGlobalScope`, `self.postMessage`, `performance.now()`. | Move out of `sim-core` into `packages/client/src/offline/SimWorker.ts` as the local offline server shim. |
| `src/input/Controls.ts` & `src/app/config.ts` | `import.meta.env.BASE_URL` in `config.ts`; `Window`, `KeyboardEvent`, `HTMLInputElement`, `navigator.getGamepads()` in `Controls.ts`. | Keep `Controls.ts` and asset URL helpers in `packages/client`; extract pure constants (`throttleStep`, `rudderInputRateDeg`, fleet catalog IDs) to `packages/sim-core`. |
| `src/sim/World.ts` | `this.loadId` is world-global; `setLoadCondition()` mutates all non-`npc:` vessels; `snapshot()` computes `hsM` strictly at `vessels.get('player')`. | Move `loadId` onto each `Vessel` / `TugBargeUnit` instance; key player hulls by `vesselId` (`"p:<sessionId>"`) rather than hardcoded `'player'`. |
| `src/sim/World.ts` & `src/sim/locks/LockSystem.ts` | `lockPoses()` feeds all non-NPC hulls into `combinedUnitPose()`; `autoPrepareForSpawn()` teleports gates/water when `isPlayer` spawns. | Track lock occupancy and `LockClearanceSnapshot` **per unit/vessel**; disable `autoPrepareForSpawn()` on live multiplayer shards. |
| `src/render/Renderer.ts`, `SceneManager.ts`, `SessionStore.ts` | `THREE.WebGLRenderer` (planned `three/webgpu`), `window`, `document`, `localStorage`. | Remain strictly in `packages/client`. |

## 1.2 Target Workspace Package Boundaries

```text
packages/
├── sim-core/          # Zero DOM, zero Three.js, zero Node fs/net. Pure ES2022 + TypedArrays.
│   └── src/
│       ├── core/          (FixedStep, Rng, math, units)
│       ├── world/         (Geo, LakeTransitions, Ports)
│       ├── bathymetry/    (DepthField, TileStreamer + BathymetrySource interface)
│       ├── environment/   (Weather, Waves, Wind, Current, Environment)
│       ├── hydro/         (Maneuvering, Seakeeping, ShallowWater, Squat, BankEffect, WakePhysics)
│       ├── vessel/        (VesselDefinition, Vessel, Propulsion, Rudder, Loading)
│       ├── tugbarge/      (TugBargeUnit, CouplingLimits, PinnedNotch, RigidNotch, Hawser)
│       ├── damage/        (Collision, Grounding, HullGirder, DamageModel, Flooding)
│       ├── locks/         (LockSystem, LockPhysics, SooLocksSpec, ChicagoLockSpec)
│       ├── npc/           (NpcManager, NpcRoutes)
│       ├── protocol/      (types, codec/binary wire schemas, SimSessionTransport interface)
│       └── World.ts
├── server/            # Authoritative game server (Node 22 LTS / uWebSockets.js + worker_threads)
│   └── src/
│       ├── ShardWorker.ts (1 thread per LakeId running World @ 20 Hz tick / 60 Hz physics substep)
│       ├── FsBathymetrySource.ts
│       ├── InterestManager.ts
│       ├── PortalRouter.ts (cross-lake border ghosts & shard handoff tokens)
│       └── Gateway.ts     (auth, session leases, WS/WebTransport framing, clock sync)
└── client/            # Vite + WebGPU/WebGL2 + DOM HUD + Offline Worker shim
    └── src/
        ├── net/           (WsSessionTransport, WorkerSessionTransport, ClockSync, SnapshotBuffer)
        ├── offline/       (SimWorker.ts + HttpBathymetrySource.ts)
        ├── render/        (Renderer, SceneManager, Ocean, Terrain, Locks, Vessels, Landmarks)
        ├── input/         (Controls)
        ├── ui/            (Hud, LockHud, ChartOverlay, Menu)
        └── app/           (Game, SimBridge, SessionStore, config)
```

```ts
// packages/sim-core/src/bathymetry/BathymetrySource.ts
export interface BathymetrySource {
  loadManifest(lake: LakeId): Promise<BathymetryManifest>;
  loadTile(lake: LakeId, tr: number, tc: number): Promise<Int16Array>;
  loadInset(lake: LakeId, file: string): Promise<Int16Array>;
}

// packages/sim-core/src/protocol/SimSessionTransport.ts
// Implemented identically by WorkerSessionTransport (offline) and WsSessionTransport (online).
export interface SimSessionTransport {
  readonly mode: 'offline' | 'online';
  connect(req: JoinRequest): Promise<WelcomePayload>;
  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput): void;
  sendCommand(cmd: ReliableClientCommand): void;
  onLocalSnapshot(cb: (frame: LocalSnapshotFrame) => void): void;
  onAisDigest(cb: (digest: AisDigestFrame) => void): void;
  onCatalogDelta(cb: (delta: EntityCatalogDelta) => void): void;
  onEnvLockState(cb: (state: EnvLockStateFrame) => void): void;
  disconnect(): void;
}
```

## 1.3 Phased Migration Order (App Runnable After Every PR)

| PR | Scope | Verification Gate |
| :- | :--- | :--- |
| **PR 1** | Fix `NpcRoutes → Bridges` import; split pure constants from `config.ts`; inject `BathymetrySource` into `TileLoader`. | `tsc --noEmit && vitest run && vite build` |
| **PR 2** | Multi-playerize `World` & `LockSystem`: replace `'player'` singleton with `actorId` map, per-vessel `loadId`, and per-actor lock clearance/occupancy. | All existing Vitest suites + new multi-actor lock & collision tests pass. |
| **PR 3** | Convert repo to npm/pnpm workspaces (`packages/sim-core`, `packages/client`). Enforce `sim-core` `tsconfig.json` with `"lib": ["ES2022"]` (no `"DOM"`, no `"WebWorker"`). | `sim-core` compiles with zero DOM globals; single-player runs unchanged. |
| **PR 4** | Introduce `SimSessionTransport` + binary codec in `sim-core`; refactor `SimBridge.ts` + `SimWorker.ts` onto `WorkerSessionTransport` + Hermite `SnapshotBuffer`. | Offline mode exercises exact multiplayer wire codec & interpolation path in-browser. |
| **PR 5** | Add `packages/server` (`Gateway`, `ShardWorker`, `FsBathymetrySource`, `InterestManager`) and `WsSessionTransport` in `client`. | Multi-tab 2+ client lock transit, wake interaction, and collision tests pass. |
