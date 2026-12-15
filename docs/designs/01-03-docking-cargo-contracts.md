# Milestones 1–3 Design: Precision Docking, Cargo Transfers & Cargo Contracts

**Scope:** Detailed implementation design for **Milestone 1** (Precision Docking Zones & Boat Mooring), **Milestone 2** (Cargo Loading & Unloading), and **Milestone 3** (Cargo Contracts).  
**Architectural Invariants:**
1. **`@shipsim/sim-core` stays 100% headless:** Zero DOM, `window`, `localStorage`, Web Audio, Three.js, or Node `fs`/`ws` imports. All internal physics use SI units (`m`, `m/s`, `rad`, `kg`, `N`, `W`); UI layers convert to `ft`, `kt`, `ft/s`, and short/metric tons.
2. **Server-authoritative multiplayer parity:** Every mechanic steps deterministically inside `World.step(dt)` (`1/60 s` physics substep; `20 Hz` shard tick at `DEFAULT_MP_TIME_SCALE = 2` -> `6` substeps/tick in `ShardWorker.ts`) and works identically in offline `WorkerSessionTransport` (`1×..16×`) and online `WsSessionTransport`.
3. **Cross-milestone compatibility:**
   - Exposes pure `sim-core` berth geometries, docking touch-velocity metrics, and lifecycle events consumed by **Milestone 4** (*Persistent Captain's Log*) and **Milestone 5** (*Captain's Challenges*).
   - Coordinates binary wire offsets cleanly with **Milestone 6** (*Audio/Horns*: `stateFlags` bit `0x40`) and **Milestone 7** (*Fog/Night/Searchlight*: `0x02` `kindCode = 3`, `0x10` `stateFlags` bit `0x80` + bytes `off + 38..39`, and `0x13` 4 B trailer), using only `0x02` `kindCode = 4..5`, `0x10` `stateFlags` bits `0x10 | 0x20` + bytes `off + 40..41`, and `0x15 S2C_HARBOR_STATE`.

---

## Milestone 1: Precision Docking Zones & Boat Mooring Mechanism

### 1.1 Berth Catalog Schema (`Ports.ts` & `public/data/ports/ports.json`)

Extend `packages/sim-core/src/sim/world/Ports.ts` (`PortsFile.berths?: PortBerthSpec[]`) so both client and `Gateway.ensureAuthoritativeCatalogLoaded()` read the same authoritative JSON catalog.

```ts
// packages/sim-core/src/sim/world/Ports.ts
import type { LakeId } from './Geo';

export type CommodityId = 'taconite' | 'coal' | 'grain' | 'limestone' | 'salt';
export type BerthFacilityKind = 'ore_dock' | 'shiploader' | 'grain_elevator' | 'bulk_quay' | 'approach_wall';

export interface PortBerthSpec {
  /** Stable globally unique slug; index in PortsFile.berths[] is its u8 wire berthIdx. */
  id: string;
  portName: string;
  berthName: string;
  lake: LakeId;
  /** Center of the quay fender face in WGS84. */
  lat: number;
  lon: number;
  /** True heading (deg, 0..360) looking forward ALONG the quay face (+s axis). */
  headingDeg: number;
  /** Which side of +s faces navigable water (+1 = starboard of +s, -1 = port of +s). */
  waterNormalSide: 1 | -1;
  /** Usable straight quay fender length (m) and lateral mooring capture apron width (m, default 9.0). */
  lengthM: number;
  boxWidthM: number;
  /** Guaranteed dredged slip depth below LWD (m) inside [0, boxWidthM + 22 m] off quay face. */
  dredgedDepthM: number;
  /** Local pool surface elevation above lake datum (m); e.g. +6.40 for Soo West Pier, 0 elsewhere. */
  surfaceYM?: number;
  /** Coping / bollard deck height above local pool datum (m, default 2.60 matching STRUCT_TOP_M). */
  deckHeightM?: number;
  /** Max vessel LOA (m) permitted (allows bow/stern overhang past quay ends on finger piers). */
  maxLoaM: number;
  /** True if vessel may moor either bow-in (+s) or stern-in (-s). */
  bidirectional: boolean;
  facility: BerthFacilityKind;
  loads: CommodityId[];
  unloads: CommodityId[];
  /** Nominal sim-time cargo transfer rate (metric tons / sim-second at 1x). */
  transferRateTps: number;
  /** Distance (m) at which DockingHud auto-reveals (default 900). */
  hudRevealDistM?: number;
  /** Set true on Soo approach piers where SooLocksSpec.buildStaticSooWalls() already provides colliders. */
  omitQuayWallCollider?: boolean;
}
```

#### Launch Great Lakes Berth Catalog (`14` Berths across all `7` Regions)

Coordinates align with existing `ports.json` approaches, `ShorelineMesh.ts` coastlines, and `SooLocksSpec.ts` pier segments (`s = ±183..±603 m, t = +16.765 m`):

| `berthIdx` | `id` | `lake` | Real Facility & Berth | Center `(lat, lon)` | `hdg°` | `Len × Box` (m) | `Depth` (LWD) | `Loads` → `Unloads` |
| :-: | :--- | :--- | :--- | :--- | :-: | :-: | :-: | :--- |
| `0` | `duluth-cn-ore-dock` | `superior` | CN Duluth Ore Dock #6 (St. Louis Bay) | `46.7528, -92.1314` | `142°` | `340 × 10` | `9.1 m` (30 ft) | `taconite` → `—` |
| `1` | `duluth-chs-grain` | `superior` | CHS Superior Grain / Midwest Coal Slip | `46.7435, -92.0940` | `180°` | `265 × 9` | `8.8 m` (29 ft) | `grain, coal` → `limestone, salt` |
| `2` | `two-harbors-ore-2` | `superior` | CN Two Harbors Ore Dock #2 (Agate Bay) | `47.0138, -91.6695` | `154°` | `350 × 10` | `9.8 m` (32 ft) | `taconite` → `—` |
| `3` | `marquette-presque-isle` | `superior` | LS&I Presque Isle Ore Dock (Marquette) | `46.5786, -87.3822` | `146°` | `345 × 10` | `9.8 m` (32 ft) | `taconite` → `coal, limestone` |
| `4` | `soo-west-pier` | `soo` | Soo Locks West Center Pier (+21 ft Pool) | `46.50284, -84.3541` | `095°` | `350 × 9` | `9.5 m` (31 ft) | `—` → `—` *(tie-up wall, `omitQuayWallCollider`)* |
| `5` | `soo-east-pier` | `soo` | Soo Locks East Center Pier (Lower Pool) | `46.50205, -84.3439` | `275°` | `350 × 9` | `9.1 m` (30 ft) | `—` → `—` *(tie-up wall, `omitQuayWallCollider`)* |
| `6` | `huron-calcite-stone` | `huron` | Carmeuse Calcite / DeTour Stone Dock | `45.9535, -83.8965` | `172°` | `325 × 10` | `9.1 m` (30 ft) | `limestone` → `coal` |
| `7` | `detroit-zug-island` | `stclair` | Zug Island Blast Furnace Ore Dock (River Rouge) | `42.2836, -83.1072` | `032°` | `335 × 9` | `8.8 m` (29 ft) | `salt` → `taconite, coal, limestone` |
| `8` | `toledo-csx-coal` | `erie` | Toledo Presque Isle Coal & Iron Dock | `41.6938, -83.4675` | `223°` | `335 × 9` | `8.7 m` (28.5 ft) | `coal, grain` → `taconite, salt` |
| `9` | `cleveland-cuyahoga-bulk` | `erie` | Cleveland Bulk / Cuyahoga Ore & Stone Quay | `41.4945, -81.7058` | `152°` | `320 × 10` | `9.1 m` (30 ft) | `salt` → `taconite, limestone` |
| `10` | `buffalo-outer-grain` | `erie` | Buffalo Outer Harbor / General Mills Quay | `42.8692, -78.8850` | `162°` | `260 × 9` | `8.6 m` (28.2 ft) | `—` → `grain, coal, salt` |
| `11` | `chicago-calumet-terminal` | `michigan` | Illinois International Port / Calumet Slip | `41.7335, -87.5295` | `090°` | `320 × 9` | `8.8 m` (29 ft) | `grain` → `taconite, coal, limestone, salt` |
| `12` | `chicago-navy-pier-south` | `michigan` | Chicago Inner Harbor / South Guide Quay | `41.8902, -87.6032` | `090°` | `215 × 8` | `7.3 m` (24 ft) | `—` → `salt, grain` |
| `13` | `toronto-redpath-bulk` | `ontario` | Toronto Harbour / East Gap Bulk Berth | `43.6418, -79.3652` | `118°` | `250 × 9` | `8.8 m` (29 ft) | `salt` → `grain, coal, limestone` |

### 1.2 Reusable Mooring & Quay Wall Physics (`sim-core`)

Extract shared contact + mooring math out of `packages/sim-core/src/sim/locks/LockPhysics.ts` and `LockSystem.ts` into **`packages/sim-core/src/sim/mooring/MooringPhysics.ts`**, plus a per-lake **`packages/sim-core/src/sim/berths/BerthSystem.ts`** owned by `World` (`readonly berthSystem: BerthSystem`).

1. **Generalized Fender Wall Contact (`computeQuayWallForces`)**:
   - Reuses `LockFrame` (`originEast, originNorth, axisE, axisN, stbdE, stbdN, headingDeg, boundsS, boundsTMin, boundsTMax`) and the `20`-point normalized `HULL_PERIMETER` from `LockPhysics.ts:32-56`.
   - `LockPhysics.computeLockWallForces` becomes a thin wrapper over `computeQuayWallForces`, preserving identical lock spring/damping (`omegaWall = 0.95`, `zetaWall = 1.75`, rubber fender `mu = 0.05`, scrape damage threshold `vIn > 0.55 m/s`).
   - **Touch-velocity tracking:** `computeQuayWallForces` also returns `normalImpactSpeedMs: number` (peak `vIn > 0` across contacting hull stations at first contact / during docking). `BerthSystem` records `lastTouchSpeedMs` and `maxApproachImpactMs` per actor for Milestone 3 docking bonuses, Milestone 4 logbook stats, and Milestone 5 Seamanship Report Cards.
   - **Dredged Slip Bathymetry Override (`BerthSystem.queryWaterDepth`)**: Inside `s ∈ [-L_berth/2 - 35, +L_berth/2 + 35]` and `t_out ∈ [0, boxWidthM + 22]`, `Vessel.prepareStep()` takes `Math.max(sampledDepthM, berth.dredgedDepthM + waterLevelM)` (matching `LockSystem.queryWater` in `Vessel.ts:162-168, 274-286`) so coarse shoreline DEM/NCEI cells adjacent to vertical seawalls never trigger false groundings 4 m off the fenders, while low seasonal `waterLevelM` (`-1.5 ft` drought) still genuinely reduces slip UKC.

2. **4-Line Spring & Breast Mooring Solver (`computeMooringLineForces`)**:
   - Unlike `LockSystem` (which forces `NEUTRAL_INPUT` while rising/lowering in a chamber), harbor mooring holds the vessel via **4 physical lines** attached between deck fairleads `(xf * L, yf * B)` and shore bollards `(bolS, bolT = -1.2 m, bolY)`:
     - **Fore & Aft Breast Lines (`xf = ±0.38`)**: led nearly perpendicular (`±4 m` longitudinal offset) to resist sway away from fenders (`errOut > 0`; slack when hull rests on fenders `errOut <= 0`).
     - **Fore & Aft Spring Lines (`xf = ±0.28`)**: angled `∓24 m` longitudinally along the quay to arrest surge (`u`) while permitting free heave/draft sinkage during Milestone 2 loading!
   - **Damped asymmetric tension law** (per line $i$ with rest length $L_{0,i}$ set at tie-up + `0.25 m` pretension):
     $$\Delta L_i = \max(0,\, \|\mathbf{p}_{\text{bitt},i} - \mathbf{p}_{\text{bollard},i}\| - L_{0,i}), \quad T_i = \max\!\left(0,\, k_{\text{line}} \Delta L_i + c_{\text{line}} \dot{L}_i\right)$$
     where $k_{\text{line}} = 0.16\, m_{\text{ref}} \omega_m^2$ ($\omega_m = 0.85\text{ rad/s}$) and $c_{\text{line}} = 0.55\, m_{\text{ref}} \omega_m$ ($m_{\text{ref}}$ = vessel displacement mass at tie-up).

3. **Tie-Up Thresholds & Line Parting Mechanics**:

| Parameter | Threshold / Value | Behavior |
| :--- | :--- | :--- |
| **Quay Distance** | `foreQuayDistM <= boxWidthM` and `aftQuayDistM <= boxWidthM` (default `9.0 m`; `13.0 m` for `hawser` barge) | Both bow shoulder (`+0.36 L`) and stern quarter (`-0.36 L`) must lie inside the berth box. |
| **Longitudinal Fit** | `vessel.L <= berth.maxLoaM` and `\|sCenterM\| <= berth.lengthM * 0.5 + maxOverhangM` | Rejects `1,013 ft` `paul-r-tregurtha` at `250 m` grain quays (`fits: false`). |
| **Heading Alignment** | `\|headingErrorDeg\| <= 10.0°` (vs. `headingDeg`, or `+180°` when `bidirectional`) | Displays `ALIGN HEADING (±10°)` when skewed. |
| **Max Tie-Up Speed** | `hypot(u, v) <= 0.45 m/s` (`0.87 kt`) AND `\|lateralClosingMs\| <= 0.25 m/s` (`0.49 kt` / `0.82 ft/s`) | Matches `LockSystem.ts:725`; sets `input.throttle = 0` on initial tie-up. |
| **Line Breaking Limit** | Per-line $T_{\max} = 0.045\, m_{\text{ballast/design}} g$ (4-line surge capacity $\approx 0.11\, m g$, holding ~`30%` ahead/astern telegraph + `45 kt` gale windage) | Captain retains telegraph control while moored. If any line sustains `loadRatio = T_i / T_max >= 1.0` for `> 1.2 s` or spikes `>= 1.35` (e.g., `>50%` throttle surge or ramming by another vessel), **lines part**: `moored` clears, active Milestone 2 cargo transfer aborts, and `BerthLinesPartedEvent` fires. |

```ts
// packages/sim-core/src/shared/types.ts (additions)
export interface BerthClearanceSnapshot {
  berthId: string;
  berthName: string;
  portName: string;
  fits: boolean;
  fitReason?: string;
  /** Perpendicular clearance from quay fender face to dockside bow shoulder & stern quarter (m). */
  foreQuayDistM: number;
  aftQuayDistM: number;
  /** Longitudinal offset from berth center (m) & margins to fore/aft box ends (m; >= 0 = inside). */
  sCenterM: number;
  fwdMarginM: number;
  aftMarginM: number;
  /** Signed lateral velocity toward quay (+ = closing on quay, - = drifting off, m/s). */
  lateralClosingMs: number;
  surgeMs: number;
  /** Signed heading error relative to nearest valid berth direction (rad, -pi..pi). */
  headingErrorRad: number;
  insideBerthBox: boolean;
  canMoor: boolean;
  canCastOff: boolean;
  isMoored: boolean;
  occupiedByName?: string; // Set in MP when another actor holds this berth
  maxLineLoadRatio: number; // 0..1.35 when moored
  lastTouchSpeedMs: number;
  distToBerthM: number;
}

export interface BerthOccupancySnapshot {
  berthId: string;
  mooredVesselId: string | null;
  occupiedByName?: string;
  mooringLines?: [number, number, number, number, number, number][]; // [shipE,shipN,shipY, bolE,bolN,bolY]
  maxLineLoadRatio?: number;
}
```

### 1.3 3D Visuals, Chart Symbol, `DockingHud` & Multiplayer Occupancy

- **3D Berth Box & Mooring Lines (`packages/client/src/render/berths/BerthVisuals.ts`)**:
  - Instantiated per lake inside `SceneManager.setLake()`.
  - Renders a procedural concrete quay coping + black rubber D-fenders + cast-iron bollards (`y = surfaceYM + 2.60 m`, skipped when `omitQuayWallCollider` is true on Soo piers) and a **water-surface target zone** (`y = surfaceYM + waterLevelM + 0.08 m`, translucent border frame + corner chevrons with `depthWrite: false` and `polygonOffset`):
    - **Cyan (`#3fa7e0`)**: Open berth (`opacity: 0.35`, fades in within `2.5 km`; highlighted gold `#ffd257` when targeted by an active Milestone 3 contract).
    - **Amber (`#ffd257`)**: Player inside box but speed/angle above tie-up threshold.
    - **Green (`#4be38a`)**: `canMoor === true` or `isMoored === true`.
    - **Red (`#ff5b52`)**: Occupied by another player in multiplayer or `!fits`.
  - Renders dynamic 3D mooring lines (`THREE.LineSegments`) for **all** moored vessels in AOI, tinted `#d0d7df` (`<70%` load) → `#ffd257` (`70–90%`) → `#ff5b52` (`>90%`, matching `SceneManager.updateHawserVisual`).
- **2D Chart Symbol (`packages/client/src/ui/ChartOverlay.ts`)**:
  - Draws oriented quay comb symbol + berth label on the compact minimap (`<= 12 km` range) and Expanded Lake View (`Tab`), color-coded green (open), red (`Occupied: <username>`), or gold pulse (contract target).
- **Auto-Appearing `DockingHud` (`packages/client/src/ui/DockingHud.ts`)**:
  - Sibling to `LockHud.ts` (296 px top-center floating panel; yields to `LockHud` when inside a lock chamber, or displays when `clearance.distToBerthM <= hudRevealDistM` and nearest berth is closer than active lock).
  - Top-down 2D canvas diagram showing quay wall, fenders, stop box, live hull footprint, and bow/stern lateral velocity arrows.
  - Telemetry grid:
    - `FORE QUAY`: `14.2 ft` | `AFT QUAY`: `15.8 ft`
    - `CLOSING`: `0.16 kt · 0.27 ft/s` (green `<= 0.35 ft/s`, amber `0.35–0.80 ft/s`, red `> 0.80 ft/s`)
    - `SURGE / HDG`: `+0.3 kt · -1.8°` | `TOUCH / LINES`: `0.14 kt` or `LINE LOAD 42%`
  - **Action Button & Keybinding Resolution (`Controls.ts`)**:
    - Displays `MOOR LINES (M)` / `CAST OFF (M)`.
    - *Keybinding note:* `Controls.ts:41` currently maps `KeyM -> 'chart'` and `KeyL -> 'lockAction'`, while Milestone 6 reserves `KeyB` for the ship horn. To avoid collisions: when `DockingHud` is visible and `insideBerthBox || isMoored`, **`KeyM` (and `KeyL` when no `LockHud` is active) dispatches `berthToggleMoor`**; outside berth boxes, `KeyM` continues to toggle the minimap (`Tab` and the HUD `MAP` pill always toggle the chart anywhere).
- **Authoritative Multiplayer Occupancy (`ShardWorker.ts` & `Gateway.ts`)**:
  - `BerthSystem` holds authoritative `Map<berthId, BerthRuntime>` per lake shard (`mooredActorId`, `mooredVesselId`, `ownerName`).
  - Only one actor can moor at a `berthId` at a time (`toggleMoor` is atomic on the shard thread). For `TugBargeUnit` (`atb`, `itb`, `hawser`), `BerthSystem` checks the **barge** hull against the quay box and moors the barge (plus coupled notch unit).
  - On WebSocket disconnect, berth occupancy is held during `Gateway`'s `90 s` `DISCONNECT_GRACE_MS` (`Gateway.ts:46, 390-400`) and freed via `shard.world.berthSystem.releaseActor(closed.actorId)` if grace expires or on explicit `handleLeave`.

---

## Milestone 2: Cargo Loading & Unloading

### 2.1 Commodity Catalog & Vessel Capability Rules (`sim-core/src/sim/cargo/`)

Create **`packages/sim-core/src/sim/cargo/Commodities.ts`**:

| `idx` | `CommodityId` | Label | Bulk Density | Max Draft Factor | Mound / Stream Color | Operational Notes |
| :-: | :--- | :--- | :-: | :-: | :---: | :--- |
| `1` | `taconite` | Taconite Iron Ore Pellets | `2.20 t/m³` | `1.08` (`heavy` Summer Marks) | `#5c3f38` | Deadweight-limited; unlocks `1.08×` heavy-draft contracts. |
| `2` | `coal` | Steam & Metallurgical Coal | `0.85 t/m³` | `0.97` | `#232629` | Cubic-hold-limited; slightly lighter full draft than ore. |
| `3` | `grain` | Prairie Wheat & Corn | `0.78 t/m³` | `0.95` | `#cfa649` | Cubic-limited; requires covered bulk holds. |
| `4` | `limestone` | Fluxstone & Aggregate | `1.65 t/m³` | `1.04` | `#b8b6ad` | High-density self-unloader staple. |
| `5` | `salt` | Rock & De-Icing Salt | `1.25 t/m³` | `1.00` | `#e2e7eb` | Standard `1.00×` connecting-channel design draft. |

#### Vessel Cargo Eligibility Matrix (`public/data/vessels/*.json` + `VESSEL_CARGO_SPECS`)

| Vessel / Unit Choice | Cargo Hull `defId` | Eligible? | `1.00×` LWD Capacity | `1.08×` Heavy Capacity | Unload Gear | Allowed Commodities |
| :--- | :--- | :-: | --: | --: | :--- | :--- |
| `paul-r-tregurtha` (1,013.5 ft) | `paul-r-tregurtha` | **Yes** | `62,000 t` (`25.0 ft`) | `68,000 t` (`27.0 ft`) | Self-unloader (`250 ft` boom) | `taconite, coal, limestone, salt` |
| `edmund-fitzgerald` (729 ft) | `edmund-fitzgerald` | **Yes** | `24,000 t` (`24.5 ft`) | `26,000 t` (`26.5 ft`) | Gearless (shore unloader) | `taconite, coal, grain, limestone` |
| `huron-carrier` (500 ft) | `huron-carrier` | **Yes** | `13,200 t` (`18.0 ft`) | `14,500 t` (`19.4 ft`) | Self-unloader | All 5 (`taconite..salt`) |
| `atb-mackinac` / `itb-mackinac` / `hawser-mackinac` | `great-lakes-barge` | **Yes** *(barge)* | `14,800 t` (`18.0 ft`) | `16,000 t` (`19.4 ft`) | Self-unloader | All 5 (`taconite..salt`) |
| `clair-runner` (200 ft mini-laker) | `clair-runner` | **Yes** *(feeder)* | `1,200 t` (`6.0 ft`) | `1,320 t` (`6.5 ft`) | Gearless | All 5 (harbor / Chicago Lock runs) |
| `great-lakes-tug` (solo tug) | `great-lakes-tug` | **No** | `0 t` | `0 t` | — | *Excluded: towing tug (no cargo holds)* |
| `mark-v-soc` (82 ft, 50 kt) | `mark-v-soc` | **No** | `0 t` | `0 t` | — | *Excluded: `hullType: 'planing'` patrol craft* |

```ts
// packages/sim-core/src/sim/cargo/CargoTypes.ts
export type CargoTransferMode = 'idle' | 'loading' | 'unloading';

export interface CargoHoldState {
  eligible: boolean;
  commodityId: CommodityId | null;
  /** Normalized cargo mass fraction: 0 = ballast (0 t), 1.0 = full for active targetDraftFactor. */
  fillFrac: number;
  cargoTons: number;
  capacityTons: number;
  /** 1.00 for standard LWD load (or commodity cubic cap <= 1.0), up to 1.08 for heavy Summer Marks. */
  targetDraftFactor: number;
  transferMode: CargoTransferMode;
  transferBerthId: string | null;
  transferRateTps: number;
  ballastDraftM: number;
  targetDraftM: number;
}
```

### 2.2 Continuous Hydrostatic Update in `Loading.ts` & `Vessel.ts`

Currently, `World.setLoadCondition()` (`World.ts:104-154`) instantiates a `new Vessel(...)` and copies state via `copyVesselRuntime()`. Doing that at `60 Hz` during continuous loading would churn allocations. Instead:

1. **`Loading.ts` (`computeContinuousLoad`)**:
   - Preserve `baseDef` immutably (`designDraft`, `baseCb`, `baseWettedArea`, `baseWindage`).
   - For `fillFrac` $\in [0, 1]$ and `targetDraftFactor` $f_{\text{max}} \in [0.95, 1.08]$:
     $$f_T(u) = 0.64 + (f_{\text{max}} - 0.64)\,u, \qquad f_{Cb}(u) = 0.92 + \left(\min(1.02,\, 0.92 + 0.08\frac{f_{\text{max}}-0.64}{0.36}) - 0.92\right)u$$
     matching `LOAD_PRESETS.ballast` (`0.64, 0.92`) at $u = 0$, `LOAD_PRESETS.loaded` (`1.00, 1.00`) at $u = 1, f_{\text{max}} = 1.0$, and `LOAD_PRESETS.heavy` (`1.08, 1.02`) at $u = 1, f_{\text{max}} = 1.08$.
2. **In-Place Mass & Added-Mass Mutation in `Vessel.ts`**:
   - Change `mass, Iz, mxA, myA, JzA` on `Vessel` (`Vessel.ts:98-102`) from `readonly` to mutable numeric fields updated by `vessel.setContinuousLoad(fillFrac, targetDraftFactor)`:
     - Updates `def.dimensions.draft`, `def.dimensions.blockCoefficient`, `def.resistance.wettedArea`, and `def.windage` in place.
     - Recomputes `this.mass = RHO_FRESH * L * B * d * Cb`, `this.Iz = this.mass * (gyrationRadiusFrac * L) ** 2`, and MMG added masses `mxA, myA, JzA` (`0.5 * RHO_FRESH * L^2 * d * ...`).
   - **Automatic downstream physics coupling (zero special cases):**
     - `prepareStep()` (`Vessel.ts:188-330`) immediately feeds the rising `draft` into `shallowWaterMultipliers(depth / draft)`, Barrass `computeSquat`, `computeGroundingGeometry` (**live `ukc` drops smoothly as tonnage pours in**), `evaluateHullGirder` bending stress, and `computeVesselWakeSource`.
     - **Shallow-berth auto-cutoff:** If loading at low seasonal water (`drought -1.5 ft`) reduces `vessel.ukc <= 0.08 m` (`0.26 ft`), `CargoTransferSystem` automatically pauses loading with notice `"LOADING PAUSED — MINIMUM UNDERKEEL CLEARANCE REACHED"` before grounding breaches the hull!
3. **`2×` Multiplayer Shard Time Compatibility**:
   - `CargoTransferSystem.step(dt)` runs inside `World.step(dt)` using simulation `dt`:
     `deltaTons = berth.transferRateTps * dt` (e.g., `duluth-cn-ore-dock` at `1,000 t/s` loads `62,000 t` into `paul-r-tregurtha` in `62 sim-s` = **`62 s` at `1×` solo** or **`31 s` wall-clock on `2×` multiplayer shards**).
   - Broadcasts updated `cargoFillQ` + `cargoFlags` every tick in `0x10 S2C_LOCAL_SNAPSHOT` (`off + 40..41`, Section 4), plus `0x12 S2C_CATALOG_DELTA` upsert on transfer start/completion so out-of-AOI chart tooltips reflect the new load state.

### 2.3 Zero-Rebuild 3D Hull Sinkage, Shore Visuals & HUD Progress Bar

- **Eliminate 3D Mesh Rebuild Thrashing in `SceneManager.ts`**:
  - **Current bug/bottleneck:** `SceneManager.ts:587` checks `Math.abs(info.draft - v.draft) > 0.02` and disposes/re-extrudes the entire `VesselMeshInfo` whenever draft changes by `2 cm`!
  - **Fix:** Build `VesselMeshInfo` **once** at `baseDraft = def.dimensions.designDraft ?? def.dimensions.draft` (extending `mBottom` red anti-fouling down to `-baseDraft` and boot-topping to `+0.35 m`). Add an inner `hullShift = info.baseDraft - v.draft` applied to `g.position.y = v.surfaceY + v.heave + (info.baseDraft - v.draft)` (and `hawserLines` attachment height in `SceneManager.ts:673-674`). The hull smoothly sinks into or rises out of the water at `60–144 fps` with **zero geometry allocations**!
- **Shore-Side & Deck Transfer Visual (`BerthVisuals.ts`)**:
  - Each non-approach `PortBerthSpec` renders a low-poly procedural shore facility (` MeshBuf` merged static geometry): elevated pocket ore dock chutes (`ore_dock`), traveling quadrant shiploader spout (`shiploader`), corrugated silos + marine leg (`grain_elevator`), or receiving hopper (`bulk_quay`).
  - While any vessel in AOI has `transferMode === 'loading' | 'unloading'`, an animated cargo stream (`THREE.CylinderGeometry` + scrolling vertex dash / dust puff sprite tinted to `commodity.colorHex`) connects the shore chute (or the vessel's swung-out self-unloader boom at `35°` toward the quay hopper when unloading a self-unloader!) to the vessel's midship hatches.
- **HUD Progress Bar (`DockingHud.ts` & `Hud.ts`)**:
  - When moored at a cargo berth, `DockingHud` expands a cargo transfer drawer:
    - Live header: **`Loading 62,000 t Taconite · Draft 22.4 → 27.5 ft`** (or `Unloading 38,400 / 62,000 t Taconite · Draft 25.1 → 16.0 ft`).
    - Smooth progress bar (`0..100%`), live `UKC` readout (`UKC 3.4 ft`), commodity selector + `LOAD CARGO` / `UNLOAD CARGO` / `STOP` buttons (auto-selected when fulfilling an active Milestone 3 contract).

---

## Milestone 3: Cargo Contracts

### 3.1 Contract Schema & Seeded Route Generator (`sim-core/src/sim/contracts/`)

```ts
// packages/sim-core/src/sim/contracts/ContractTypes.ts
import type { LakeId } from '../world/Geo';
import type { CommodityId } from '../world/Ports';

export type ContractDraftTier = 'standard' | 'heavy_draft';
export type ContractStatus =
  | 'available'
  | 'accepted'
  | 'loading'
  | 'in_transit'
  | 'unloading'
  | 'completed'
  | 'failed'
  | 'abandoned';

export interface CargoContractSpec {
  id: string;                 // e.g. "ctr-20261215-03"
  title: string;              // e.g. "Mesabi Taconite Run: Two Harbors → Zug Island"
  commodityId: CommodityId;
  originBerthId: string;
  originLake: LakeId;
  destBerthId: string;
  destLake: LakeId;
  /** Route lakes in traversal order across LakeTransitions.ts portals (length 1 = intra-lake). */
  routeLakes: LakeId[];
  requiresLockage: ('soo' | 'chicago')[];
  distanceNm: number;
  draftTier: ContractDraftTier;
  /** 1.00 (or commodity cap) for 'standard'; 1.04..1.08 Summer Marks for 'heavy_draft'. */
  targetDraftFactor: number;
  /** Base rate ($/metric ton) before seamanship bonuses; scaled to player's active vessel capacity. */
  ratePerTonUsd: number;
  /** Recommended minimum water level offset (ft LWD) for safe UKC without heavy squat throttling. */
  advisoryMinWaterFt: number;
}

export interface ActiveContractState {
  spec: CargoContractSpec;
  status: ContractStatus;
  assignedVesselDefId: string;
  contractedTons: number;     // Computed from vessel capacity at spec.targetDraftFactor on accept
  loadedTons: number;
  deliveredTons: number;
  acceptedAtSimS: number;
  distanceSailedNm: number;
  locksTransited: string[];
  groundingScrapeCount: number;
  wallScrapeCount: number;
  partedLineCount: number;
  hullIntegrityAtAccept: number;
  minUkcM: number;
  peakGirderStress: number;
  originTouchSpeedMs: number;
  destTouchSpeedMs: number;
}

export interface ContractSettlementReceipt {
  contractId: string;
  title: string;
  commodityId: CommodityId;
  originBerthId: string;
  destBerthId: string;
  deliveredTons: number;
  distanceNm: number;
  elapsedSimS: number;
  basePayoutUsd: number;
  heavyDraftBonusUsd: number;   // +45% baked into heavy_draft rate or itemized
  zeroScrapeBonusUsd: number;   // +20% if 0 groundings, 0 wall damage, 0% hull integrity lost
  dockingBonusUsd: number;      // +15% if maxTouch <= 0.10 m/s (0.20 kt); +8% if <= 0.22 m/s (0.43 kt)
  damagePenaltyUsd: number;     // -2% per 1% hullIntegrity lost
  totalPayoutUsd: number;
  maxDockTouchSpeedMs: number;
  minUkcM: number;
  peakGirderStress: number;
  grade: 'S' | 'A' | 'B' | 'C'; // Shared grading scale with Milestone 5 Seamanship Report Card
}
```

#### Curated + Seeded Contract Templates (`ContractGenerator.ts`)

Generated deterministically from `(epochRotationSeed, vesselCargoSpec)` so every eligible vessel (`clair-runner` up to `paul-r-tregurtha` & ATBs) always sees **3 Intra-Lake Runs** + **4 Multi-Lake Lock/Channel Voyages** (including at least **2 `heavy_draft` Summer Marks contracts**):

| Archetype | Origin → Destination | Lakes Crossed (`LakeTransitions.ts`) | Commodity | Draft Tier & UKC Challenge |
| :--- | :--- | :--- | :--- | :--- |
| **Lakehead Shuttle** | `two-harbors-ore-2` → `marquette-presque-isle` / `duluth-chs-grain` | `superior` (`32–145 nm`, 0 locks) | `taconite` / `coal` | `standard` (`1.00×`), open-lake wave girder stress test. |
| **River Rouge Steel** | `duluth-cn-ore-dock` → `detroit-zug-island` | `superior → soo (Poe Lock) → huron → stclair` (`630 nm`) | `taconite` | **`heavy_draft` (`1.08×`, `27.0 ft`)** — `1.3 ft` static UKC in `27 ft` Lake St. Clair Cutoff at `+1.0 ft` Spring LWD; **grounds if speed > 9.5 kt due to Barrass squat!** |
| **Lake Erie Blast Furnace** | `marquette-presque-isle` → `cleveland-cuyahoga-bulk` | `superior → soo → huron → stclair → erie` (`535 nm`) | `taconite` | **`heavy_draft` (`1.08×`)** — Poe Lock sill + Lower Detroit River `28 ft` channel + Cuyahoga approach. |
| **Erie Coal & Stone Shuttle** | `toledo-csx-coal` → `detroit-zug-island` or `buffalo-outer-grain` | `erie → stclair` (`48 nm`) or `erie` (`215 nm`) | `coal` | `standard` (`0.97×`), tight Maumee & River Rouge approaches. |
| **Calcite Fluxstone Run** | `huron-calcite-stone` → `chicago-calumet-terminal` | `huron → michigan` (Straits of Mackinac, `285 nm`) | `limestone` | `heavy_draft` (`1.04×`), Mackinac bridge transit + Calumet slip docking. |
| **Prairie Grain Export** | `duluth-chs-grain` → `buffalo-outer-grain` | `superior → soo → huron → stclair → erie` (`855 nm`) | `grain` | `standard` (`0.95×`), full upper-to-lower lakes flagship voyage (`edmund-fitzgerald` / `huron-carrier` / ATB). |
| **Chicago Lock Feeder** | `chicago-calumet-terminal` → `chicago-navy-pier-south` (or inner river) | `michigan` (`14 nm`, Chicago Lock compatible for `clair-runner` / `huron-carrier` `< 600×80 ft`) | `salt` / `grain` | `standard` (`1.00×`), short precision harbor & breakwall run. |

### 3.2 Contract Lifecycle & Seamanship Payout Formula

```mermaid
stateDiagram-v2
  [*] --> available
  available --> accepted : Accept (Pre-Voyage Dispatch or at Origin Berth)
  accepted --> loading : Moored at originBerthId + Start Load
  loading --> in_transit : fillFrac >= 0.99 & Cast Off
  in_transit --> unloading : Moored at destBerthId + Start Unload
  unloading --> completed : fillFrac <= 0.01 (Settle Payout & Emit Log Event)
  accepted --> abandoned : Cancel / Switch Vessel
  loading --> failed : Sunk / Broken
  in_transit --> failed : Sunk / Broken / Barge Lost
```

- **Pre-Voyage Dispatch vs. Live Harbor Accept**:
  - *Pre-Voyage Dispatch (Solo & MP Lobby / HUD Contract Modal):* Selecting **"Accept & Dispatch to Origin"** in solo spawns the vessel in `ballast` (`fillFrac = 0`) `450 m` off `originBerthId` (or moored at `originBerthId`); in multiplayer, contracts can be accepted anytime while `fillFrac === 0` (ballast) and must physically sail to and moor at `originBerthId`.
  - *Manual Load Lockout:* While an `ActiveContractState` is in `'accepted' | 'loading' | 'in_transit' | 'unloading'`, the `Menu.ts` manual Load dropdown (`ballast / half / loaded / heavy`) is disabled so tonnage cannot be spoofed mid-voyage.
- **Payout Formula**:
  $$\text{Base} = \text{deliveredTons} \times \left(2.40 + 0.032 \times \text{distanceNm}\right) \times \begin{cases} 1.45 & \text{heavy\_draft} \\ 1.00 & \text{standard} \end{cases}$$
  $$\text{Total} = \max\!\Big(0,\; \text{Base} \times \left(1 + B_{\text{clean}} + B_{\text{dock}} - P_{\text{dmg}}\right)\Big)$$
  - $B_{\text{clean}} = +0.20$ if `groundingScrapeCount === 0 && wallScrapeCount === 0 && hullLossPct < 0.1`.
  - $B_{\text{dock}} = +0.15$ if $\max(\text{originTouch}, \text{destTouch}) \le 0.10\text{ m/s}$ (`0.20 kt` / `0.33 ft/s` *Eggshell Berth*), $+0.08$ if $\le 0.22\text{ m/s}$ (`0.43 kt`), $0$ otherwise (or if `partedLineCount > 0`).
  - $P_{\text{dmg}} = 0.02 \times \max(0, \text{hullIntegrityAtAccept} - \text{hullIntegrityEnd})$.
  - **Grade:** `'S'` ($B_{\text{clean}} = 0.20$ and $B_{\text{dock}} = 0.15$), `'A'` ($B_{\text{clean}} = 0.20$ and $B_{\text{dock}} \ge 0.08$), `'B'` (hull loss `< 5%`), `'C'` (completed with hull loss `>= 5%`).

### 3.3 Solo Persistence (`SessionStore.ts`) & Multiplayer Inter-Lake Shard Handoffs

1. **Solo Persistence (`SessionStore.ts` & `LakeTransitions.ts`)**:
   - Extend `SavedWorldState` (`packages/sim-core/src/shared/types.ts`) with optional backward-compatible fields (`PersistedSession.version` stays `1`):
     ```ts
     export interface SavedCargoState {
       commodityId: CommodityId | null;
       fillFrac: number;
       cargoTons: number;
       targetDraftFactor: number;
     }
     // Added to SavedVesselState:
     //   cargo?: SavedCargoState;
     // Added to SavedWorldState:
     //   mooredBerthId?: string;
     //   activeContract?: ActiveContractState;
     ```
   - In `reprojectSavedWorldState(saved, fromLake, toLake)` (`LakeTransitions.ts:44-64`), strip `mooredBerthId` alongside `locks` when crossing lakes, while **preserving `vessels[i].cargo` and `saved.activeContract`** (appending `toLake` to `activeContract` progress).

2. **Multiplayer Authoritative Contract State & Inter-Lake Portal Handoff (`Gateway.ts`, `ShardWorker.ts`, `SimBridge.ts`)**:
   - **Current gap identified in codebase:** In `Game.ts:645` (`transitionToLake`), crossing `checkLakeTransition` calls `SimBridge.init(targetLake, ...)`, which in online mode (`SimBridge.ts:334, 405`) disconnects from `fromLake` and sends a fresh `join` to `targetLake`—losing `actorId`, exact portal position/velocity, damage, cargo, and contract state!
   - **Authoritative `PortalHandoffLease` solution in `Gateway.ts`**:
     1. Client sends `{ type: 'command', command: 'requestPortalHandoff', toLake }` when `checkLakeTransition(currentLake, lat, lon) === toLake`.
     2. `Gateway` verifies on `fromShard` that the actor's authoritative `(lat, lon)` satisfies `checkLakeTransition(fromLake, lat, lon) === toLake` (within a `1.5 km` hysteresis margin; rejects spoofed cross-map teleports!).
     3. `Gateway` extracts the actor's authoritative `SavedWorldState` (including `vessels[i].cargo`, `damage`, `coupling`, and `activeContract`), runs `reprojectSavedWorldState(..., fromLake, toLake)`, despawns the actor cleanly from `fromShard`, stores a `30 s` single-use `PortalHandoffLease` in `Gateway.handoffsByToken` keyed by a cryptographic `handoffToken`, and replies `{ type: 'portalHandoffReady', toLake, handoffToken }`.
     4. `SimBridge` connects to `toLake` with `{ type: 'join', lake: toLake, handoffToken }`. `Gateway.handleJoin` consumes the lease, spawns the vessel/unit on `toShard` at its **exact reprojected ENU position, heading, velocity, damage, continuous `CargoHoldState`, and `ActiveContractState`**, and broadcasts `0x12 S2C_CATALOG_DELTA` to `toLake` peers!
   - **90s Disconnect Grace Preservation:** While a disconnected player is in `Gateway.graceByToken` (`90_000 ms`), their `Vessel`, `CargoHoldState`, berth mooring, and `ActiveContractState` remain live on `ShardWorker`; reconnecting with `sessionToken` re-hydrates `S2C_HARBOR_STATE` and `{ type: 'contractState' }` immediately.

---

## 4. Wire Protocol Delta (`packages/sim-core/src/protocol/wire.ts`)

Zero breaking changes to existing frame sizes; coordinates cleanly with Milestones 6–7 (`06-07-audio-and-atmosphere.md` uses `0x02` `kindCode = 3`, `0x10` `stateFlags` `0x40 | 0x80` + `off + 38..39`, and `0x13` 4 B trailer), using only `off + 40..41` of `0x10 S2C_LOCAL_SNAPSHOT`:

| Frame / Message | Change | Exact Byte Layout / Encoding |
| :--- | :--- | :--- |
| **`0x02 C2S_COMMAND`** (`4 B` fixed) | Add `kindCode` `4`, `5` | `kindCode = 4` (`berthAction`): `byte[2]` = `0` (`toggleMoor`) \| `1` (`selectBerth`), `byte[3]` = `u8 berthIdx` (`0..254`, `255 = auto-nearest`).<br>`kindCode = 5` (`cargoAction`): `byte[2]` = `0` (`startLoad`) \| `1` (`startUnload`) \| `2` (`stop`), `byte[3]` = `u8 commodityIdx` (`1..5`). *(Leaves `kindCode = 3` dedicated to Milestone 7 `setSearchlightAim`).* |
| **`0x10 S2C_LOCAL_SNAPSHOT`** (`42 B/vessel` unchanged!) | Populate reserved `off + 40..41` + `stateFlags` bits `0x10 \| 0x20` | `off + 35` `stateFlags`: bit `0x10` (`isMoored` = `lockMoored \|\| berthMoored`), bit `0x20` (`mooredAtBerth`). *(Bits `0x40` horn & `0x80` searchlight + bytes `off + 38..39` searchlight aim stay reserved for Milestones 6–7!)*.<br>`off + 40` (`u8`): `cargoFillQ` (`round(fillFrac * 255)` -> `< 0.4%` step).<br>`off + 41` (`u8`): `cargoFlags` — bits `0..2`: `commodityIdx` (`0..5`), bits `3..4`: `transferMode` (`0=idle, 1=loading, 2=unloading`), bits `5..7`: `draftTierCode` (`0..7` -> `targetDraftFactor = 0.94 + code * 0.02`, allowing client `computeContinuousLoad` to reconstruct live `v.draft` to `< 4 mm` precision). |
| **`0x12 S2C_CATALOG_DELTA`** | Existing fields reused | Emit catalog upsert on cargo transfer start/end updating `draftM` and nearest `loadId` (`ballast`/`half`/`loaded`/`heavy`) for distant AIS/roster viewers. |
| **`0x13 S2C_ENV_LOCK_STATE`** | **Unchanged by M1–M3** | Left clean for Milestone 7's 4 B atmosphere trailer (`timeOfDay`, `fog`). |
| **`0x15 S2C_HARBOR_STATE`** *(New, `2 Hz` + on moor edge)* | Authoritative lake berth occupancy & line tension | `8 B` header (`u8 op=0x15`, `u8 lakeIdx`, `u8 occupiedCount`, `u8 viewerBerthIdx`, `u32 serverTick`) + `8 B × occupiedCount` (`u8 berthIdx`, `u8 lineLoadQ`, `u16 mooredNetId`, `u16 touchMmS`, `u16 reserved`). |
| **JSON WS Control** (`Gateway.ts`) | Contract lifecycle & portal handoff (`<1 Hz`) | C→S: `{ type: 'command', command: 'acceptContract' \| 'abandonContract' \| 'requestBoard' \| 'requestPortalHandoff', contractId?, toLake? }`.<br>S→C: `{ type: 'contractState', board: CargoContractSpec[], active: ActiveContractState \| null, receipt?: ContractSettlementReceipt }` and `{ type: 'portalHandoffReady', toLake, handoffToken }`. |

---

## 5. Cross-Milestone Hooks (Feeding Milestones 4 & 5)

`World` emits typed, pure-data `SimEvent` records into an optional `world.onSimEvent?: (ev: SimEvent) => void` sink (drained by `SimWorker` / `WsSessionTransport` on the client for **Milestone 4's Captain's Log** and **Milestone 5's Challenge Evaluator**):

```ts
// packages/sim-core/src/shared/events.ts
export type SimEvent =
  | {
      type: 'berth_moored';
      actorId: string;
      berthId: string;
      berthName: string;
      lake: LakeId;
      touchSpeedMs: number;
      touchSpeedKn: number;
      headingErrDeg: number;
      hullScraped: boolean;
    }
  | { type: 'berth_lines_parted'; actorId: string; berthId: string; peakLoadRatio: number }
  | {
      type: 'cargo_transfer_completed';
      actorId: string;
      berthId: string;
      direction: 'load' | 'unload';
      commodityId: CommodityId;
      tonnes: number;
      finalDraftM: number;
    }
  | { type: 'contract_completed'; actorId: string; payout: number; receipt: ContractSettlementReceipt };
```

- **Milestone 4 & 5 Alignment:** `SimEvent` fields map 1:1 onto `LogTracker.recordEvent` (`onBerthMoored`, `onCargoTransferred`, `onContractCompleted` in `04-05-logbook-and-challenges.md`), and `PortsFile.berths` includes `duluth-cn-ore-dock` and `cleveland-cuyahoga-bulk` referenced directly by Milestone 5's `berth_moor` challenge objectives.

---

## 6. Key Edge Cases & Mitigations

1. **Tug-Barge Units (`atb`, `itb`, `hawser`) at Berths & Loaders**:
   - `BerthSystem` evaluates `unit.barge` for quay clearance and moors `unit.barge`; `CargoTransferSystem` updates `unit.barge.setContinuousLoad(...)` while `unit.tug` stays at constant service draft. On `atb` pinned-notch units, relative pitch articulation (`PinnedNotch.ts`) naturally accommodates the barge sinking `2.0 m` deeper than the tug without pin bind! For `hawser` units, `canMoor` requires barge speed `<= 0.45 m/s` inside the berth box (`boxWidthM + 4 m`).
2. **RAM / Collision into a Moored Multiplayer Ship**:
   - `Collision.ts` applies vessel-to-vessel impulse to the moored ship; `computeMooringLineForces` absorbs moderate bumps via spring-damper stretch, while a high-energy ram spikes `loadRatio >= 1.35`, parting the mooring lines and aborting any active cargo transfer cleanly rather than causing infinite constraint forces.
3. **Loading into Shallow Bottom at Drought Water Level (`-1.5 ft LWD`)**:
   - Because `Vessel.prepareStep()` recomputes `ukc` every substep from live `draft`, loading pauses automatically at `ukc <= 0.08 m` (`0.26 ft`) so the ship never self-destructs against the harbor floor while stationary at a dock.
4. **Mid-Transfer Vessel Switch, Reset, or Contract Abandonment**:
   - `World.switchPlayerVessel`, `reset`, and `despawnVesselOrUnit` invoke `berthSystem.releaseActor(actorId)` and `cargoSystem.clearActor(actorId)`, immediately freeing multiplayer berth locks and emitting a clean `abandoned` contract state.
5. **Soo Approach Pier Double-Wall Prevention**:
   - `soo-west-pier` and `soo-east-pier` set `omitQuayWallCollider: true` so `BerthSystem` uses `SooLocksSpec`'s existing fender walls (`t = +16.765 m`) for contact forces and adds only the berth target box, mooring lines, and `DockingHud`.
