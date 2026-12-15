# Milestones 4 & 5 Design: Persistent Captain's Log & Captain's Challenges

> **Scope**: Implementation-ready architecture for **Milestone 4 (Persistent Captain's Log)** and **Milestone 5 (Captain's Challenges + Shareable "Beat My Run" Links)**, building on Milestones 1–3 (`01-03-docking-cargo-contracts.md`) and forward-compatible with Milestones 6–7 (`06-07-audio-and-atmosphere.md`).

---

## 1. Architectural Boundaries & Cross-Milestone Hooks

1. **Headless `@shipsim/sim-core` Invariant**: `packages/sim-core` contains **zero** `window`, `document`, `localStorage`, `fetch`, or Web Crypto imports (`tests/sim/sim_core_boundary.test.ts`). Pure schemas, deterministic `ChallengeEvaluator`, `ChallengeScoring`, and byte-level `ShareCodec` live in `sim-core`; browser persistence (`LogbookStore.ts`), `WorldSnapshot` delta tracking (`LogTracker.ts`), and modals live in `packages/client`.
2. **Unified Solo + Online Career**: `SessionStore.ts` (`shipsim.session.v1`) skips saving active vessel pose in multiplayer because the 20 Hz shard is authoritative. `LogbookStore.ts` (`shipsim.logbook.v1`) runs in **both** `solo` and `online` modes so every nautical mile, lockage, berth mooring, and contract counts toward one persistent career.
3. **Cross-Milestone Integration Matrix**:

| Upstream / Downstream Source | Shared Type / Hook Consumed or Exposed | Used By |
| --- | --- | --- |
| **M1 Precision Docking** | `PortBerthSpec.id` (`berthId`), `BerthMoorEvent { berthId, touchSpeedKn, headingErrDeg, hullScraped }` | M4 (`precisionBerthings`, ledger), M5 (`berth_moor` objective & touch score) |
| **M2 Cargo Transfers** | `CommodityId` (`'taconite' \| 'coal' \| 'grain' \| 'limestone' \| 'salt'`), `CargoTransferEvent { berthId, dir, commodityId, tonnes }` | M4 (`cargoTonnesHauled` total & per-commodity), M5 (fixed initial cargo mass) |
| **M3 Cargo Contracts** | `ContractCompleteEvent { contractId, commodityId, tonnes, originBerthId, destBerthId, distanceNm, payout, zeroScrape }` | M4 (`contractsCompleted`, `contractCredits`, ledger) |
| **Existing `LockSystem`** | `WorldSnapshot.locks` (`phase`, `moored`, `clearance.wallContact`, `clearance.gateStrike`, `complexId`) | M4 (`cleanLockages` per complex), M5 (`lock_moor` / `lock_transit` objective) |
| **Existing `LakeTransitions`** | `Game.transitionToLake(fromLake, toLake)` across `checkLakeTransition()` portals | M4 (`lakePassages` counter + ledger entry) |
| **M6 Procedural Audio** | Optional UI/event stingers (`challenge_gate`, `challenge_complete`, `log_milestone`) via client callback | M4 & M5 client UI |
| **M7 Fog & Night** | `ChallengeAtmosphereSpec { timeOfDay: 'day' \| 'dusk' \| 'night'; visibility: 'clear' \| 'haze' \| 'dense_fog' }` | M5 `ChallengeSpec` locks in M7 atmosphere presets (no-op fallback prior to M7) |

---

## 2. Milestone 4: Persistent Captain's Log

### 2.1 Data Schema (`packages/sim-core/src/shared/logbook.ts`)

Stored in `localStorage` under `LOGBOOK_STORAGE_KEY = 'shipsim.logbook.v1'`. Keep the serialized document bounded (`<= 32 KB`) by capping `ledger` to a 100-entry ring buffer while retaining exact lifetime aggregates.

```ts
import type { LakeId } from '../sim/world/Geo';

export const LOGBOOK_STORAGE_KEY = 'shipsim.logbook.v1';
export const MAX_LEDGER_ENTRIES = 100;

export type CommodityId = 'taconite' | 'coal' | 'grain' | 'limestone' | 'salt';
export type ChallengeGrade = 'S' | 'A' | 'B' | 'C';

export interface StormRecord {
  /** Peak open-water significant wave height survived (m). */
  hsM: number;
  windKn: number;
  /** Peak |M_mid| / M_allow ratio experienced during the storm leg. */
  peakGirderStress: number;
  lake: LakeId;
  vesselChoiceId: string;
  recordedAtMs: number;
}

export interface VesselCareerStats {
  vesselChoiceId: string;
  /** Active wall-clock hours at the helm while underway (sog >= 0.25 kn, unpaused) or locking/berthing. */
  helmHours: number;
  /** Simulated nautical miles sailed (solo + online). */
  nmSailed: number;
  tonnesHauled: number;
  contractsCompleted: number;
  cleanLockages: number;
  precisionBerthings: number;
  peakSogKn: number;
  /** Unlocked badge IDs: 'first_watch' | '100_nm' | '500_nm' | 'clean_lock' | 'silk_touch' | 'gale_master'. */
  milestones: string[];
}

export interface ChallengeBestRecord {
  challengeId: string;
  attempts: number;
  completions: number;
  bestGrade: ChallengeGrade;
  bestScore: number;          // 0..1000
  bestElapsedS: number;       // fastest completed simTime
  bestHullIntegrity: number;  // 0..100
  bestPeakStress: number;     // lowest peak girderStress on a completed run
  bestTouchKn: number | null; // lowest docking touch velocity (kn), null if non-docking challenge
  firstCompletedAtMs: number;
  bestUpdatedAtMs: number;
}

export type LogLedgerKind =
  | 'contract_completed'
  | 'cargo_unloaded'
  | 'clean_lockage'
  | 'precision_berth'
  | 'lake_passage'
  | 'storm_survived'
  | 'challenge_completed'
  | 'casualty';

export interface LogLedgerEntry {
  /** Deterministic/unique ID (`${recordedAtMs.toString(36)}-${seq.toString(36)}`) for merge deduplication. */
  id: string;
  recordedAtMs: number;
  mode: 'solo' | 'online';
  kind: LogLedgerKind;
  lake: LakeId;
  vesselChoiceId: string;
  /** Compact human-readable line, e.g. "Delivered 61,400 t Taconite · Duluth → Gary (S-Touch 0.09 kn)". */
  summary: string;
  metrics?: {
    nm?: number;
    tonnes?: number;
    payout?: number;
    touchKn?: number;
    hsM?: number;
    peakStress?: number;
    challengeId?: string;
    grade?: ChallengeGrade;
    score?: number;
  };
}

export interface CaptainsLog {
  version: 1;
  /** Random 128-bit hex profile ID generated once on first boot. */
  profileId: string;
  /** Monotonic revision incremented on every committed mutation. */
  revision: number;
  createdAtMs: number;
  updatedAtMs: number;
  /** Synced with `shipsim:mp-username` when set (1..16 chars). */
  callsign: string;
  sync: {
    enabled: boolean;
    /** Local-only 128-bit recovery secret (`SS-XXXX-XXXX-XXXX-XXXX`); NEVER sent in share links. */
    syncKey?: string;
    lastSyncedAtMs?: number;
    lastSyncedRevision?: number;
  };
  stats: {
    nmSolo: number;
    nmOnline: number;
    /** Subset of nmSolo sailed without >2x time warp (1x..2x real seamanship miles). */
    nmUnwarped: number;
    cargoTonnesHauled: number;
    cargoByCommodity: Record<CommodityId, number>;
    contractsCompleted: number;
    contractCredits: number;
    totalLockages: number;
    cleanLockages: {
      soo: number;
      chicago: number;
    };
    totalBerthings: number;
    /** Moored at M1 berth with touchSpeedKn <= 0.30 kn and zero hull integrity loss on approach. */
    precisionBerthings: number;
    bestBerthTouchKn: number | null;
    lakePassages: number;
    casualties: {
      groundings: number;
      hullBreakups: number;
      sinkings: number;
      partedCouplings: number;
    };
    worstStormSurvived: StormRecord | null;
  };
  vessels: Record<string, VesselCareerStats>;
  challenges: Record<string, ChallengeBestRecord>;
  /** Newest-first ring buffer capped at MAX_LEDGER_ENTRIES (100). */
  ledger: LogLedgerEntry[];
}
```

### 2.2 Event Hooks & `LogTracker` State Flow (`packages/client/src/app/LogTracker.ts`)

`Game.ts` instantiates `LogTracker` and feeds it:
1. **1 Hz Telemetry Sample (`tracker.sampleWorld(world, playerSnap, dtRealS, mode, choiceId, lake)`)**:
   - **Distance & Per-Vessel Hours**: Computes ENU step `dM = Math.hypot(east - prevEast, north - prevNorth)`.
     - *Teleport/Reprojection Guard*: If `dM > 250` m in a single sample (respawn, vessel switch, or `reprojectSavedWorldState` across lakes), reset `(prevEast, prevNorth)` and add `0` nm.
     - *Idle/Mooring Guard*: Only accumulate `dNm = dM / 1852` and `helmHours += dtRealS / 3600` when `!world.paused && !isMoored && playerSnap.sog >= 0.13` m/s (`0.25 kn`). Add to `nmOnline` if `bridge.isOnline`, else `nmSolo` (and `nmUnwarped` when `world.timeScale <= 2`).
   - **Clean Lockage State Machine**: Tracks active `LockChamberSnapshot` (`poe`, `macarthur`, `chicago`) for own ship:
     - `ENTERING`: `clearance.insideChamber && (phase === 'ready_enter' || phase === 'closing_entry')` — latch `enteredDirection = ch.direction`, `dirtyContact = false`.
     - `LOCKING`: While inside chamber, if `clearance.wallContact || clearance.gateStrike` or `hullIntegrity` drops by `> 0.1%`, set `dirtyContact = true`. Must observe `phase === 'transferring'` and `ch.moored === true`.
     - `COMPLETED`: When `phase === 'ready_exit'` and vessel clears chamber (`!clearance.insideChamber && Math.abs(clearance.sCenterM) > ch.lengthM * 0.5 + playerSnap.lengthM * 0.35`), increment `totalLockages`; if `!dirtyContact`, increment `cleanLockages[locks.complexId]` and append a `clean_lockage` ledger entry.
   - **Storm Survival Latch**:
     - When `world.hsM >= 2.0` m (~6.6 ft) and `!isGrounded && !isSunk && !isBroken`, accumulate `stormExposureSimS += dtSimS` (at `timeScale <= 4`), latching `maxHsM`, `maxWindKn`, and `maxGirderStress`.
     - Commit to `worstStormSurvived` (if `maxHsM` exceeds previous record, or ties `hsM` within `0.05 m` at higher `maxGirderStress`) **only when** `stormExposureSimS >= 180` s AND the ship reaches safety (`world.hsM <= 1.25` m sheltered harbor/river, moors at a berth/lock, or finishes a voyage/challenge intact). Reset latch without crediting if `isSunk` or `isBroken` triggers first.
   - **Casualty Latches**: Edge-triggered per voyage/spawn on `isGrounded` (debounced `>= 3 s` continuous), `isBroken`, `isSunk`, and `coupling.status === 'parted'`.
2. **Discrete Gameplay Hooks (`tracker.recordEvent(ev)`)**:
   - `onBerthMoored({ berthId, berthName, touchSpeedKn, headingErrDeg, hullScraped })` (from M1): increments `totalBerthings`; if `touchSpeedKn <= 0.30 && !hullScraped`, increments `precisionBerthings`, updates `bestBerthTouchKn`, and logs `precision_berth` when `touchSpeedKn <= 0.15` kn ("Silk Touch").
   - `onCargoTransferred({ berthId, direction: 'unload', commodityId, tonnes })` (from M2): increments `cargoTonnesHauled`, `cargoByCommodity[commodityId]`, and `vessels[id].tonnesHauled` on **unload** (or prorated on M3 delivery) so loading and immediately resetting at the origin dock cannot farm tonnage.
   - `onContractCompleted(ev)` (from M3): increments `contractsCompleted`, `contractCredits += ev.payout`, and writes a `contract_completed` ledger entry.
   - `onLakeTransition(fromLake, toLake)` (from `Game.transitionToLake`): increments `lakePassages` and logs `lake_passage`.
   - `onChallengeFinished(reportCard)` (from M5): updates `challenges[id]` bests and logs `challenge_completed` on pass.

> **Challenge Isolation Rule**: During an active Milestone 5 Challenge, `nmSolo`, `helmHours`, `worstStormSurvived`, and `challenges[id]` are recorded, while M3 sandbox contract state and `shipsim.session.v1` auto-saves are suspended so playing a challenge never overwrites the player's paused free-roam voyage.

### 2.3 Local Persistence, JSON Backup & `$0` Cloudflare KV Sync

1. **`LogbookStore.ts` (`packages/client/src/app/LogbookStore.ts`)**:
   - Follows `SessionStore.ts` conventions: `loadCaptainsLog()`, `saveCaptainsLog()`, `exportCaptainsLogJson()`, `importCaptainsLogJson(raw, strategy: 'merge' | 'replace')`.
   - Write-throttled to `localStorage` every `15 s` while dirty, plus immediate flush on discrete ledger events (`recordEvent`), `visibilitychange` (`hidden`), and `pagehide`.
2. **Deterministic Merge Algorithm (used by both JSON Import `'merge'` and Cloud Sync)**:
   - Scalar maxima: `bestBerthTouchKn` (`min`), `peakSogKn` (`max`), `worstStormSurvived` (max `hsM`, tie-break `peakGirderStress`).
   - Challenge records: per `challengeId`, `attempts = max(a, b)`, `completions = max(a, b)`, `bestScore = max`, `bestElapsedS = min`, `bestGrade = maxGrade`.
   - Counters (`nmSolo`, `nmOnline`, `cargoTonnesHauled`, etc.): if merging **same `profileId`**, take `Math.max(local, remote)` per counter (monotonic CRDT max-register; never double-counts repeated imports/syncs!). If importing a **different `profileId`** backup explicitly via "Merge Backup File", prompt user to confirm additive vs. max-register merge.
   - Ledger: union by `entry.id`, sort descending by `recordedAtMs`, slice to `100`.
3. **Opt-In Cloudflare Pages Function (`functions/api/logbook.js`) on `$0` Free Tier**:
   - **Free-Tier Budget Constraints**: Cloudflare Workers KV Free Plan allows **100,000 reads/day**, **1,000 writes/day**, and **1 GB storage** (no `kv.list()` needed).
   - **Binding Reuse**: `getKv(env)` resolves `env.LOGBOOK_KV ?? env.MP_REGISTRY ?? env.MAILING_LIST` (matching `functions/api/mailing-list.js` and `mp-server.js`, zero paid add-ons).
   - **Auth & Privacy Without Accounts**:
     - Opting in generates a 128-bit random `syncKey` (`crypto.getRandomValues`, formatted `SS-XXXX-XXXX-XXXX-XXXX`) saved inside `localStorage`.
     - Client derives `syncId = hex(SHA-256("shipsim-log-v1:" + syncKey))` (or server hashes `Authorization: Bearer <syncKey>` via Web Crypto `crypto.subtle.digest('SHA-256', ...)` available natively in Cloudflare Workers) and stores KV key `logbook:<syncId>`.
     - Public `callsign` is stored *inside* the JSON payload only—never as the KV key—so knowing another player's multiplayer username grants zero read/write access to their logbook.
   - **Endpoints & Write Coalescing**:
     - `GET /api/logbook` (`Authorization: Bearer <syncKey>`): `1` KV read -> returns `{ ok: true, log: CaptainsLog | null }`.
     - `PUT /api/logbook` (`Authorization: Bearer <syncKey>`): validates `Content-Length <= 32768`, schema `version === 1`, finite non-negative numbers, `ledger.length <= 100`. Reads existing record (`1` KV read); if `incoming.revision <= existing.revision`, returns `200 { ok: true, skipped: true, log: existing }` (**0 KV writes**). Otherwise writes `kv.put('logbook:' + syncId, serialized)` (**1 KV write**).
     - **Client Quota Guard**: Automatic background cloud `PUT` runs **at most once per 10 minutes** and only after a discrete milestone event (contract/challenge/lock completion) when `sync.enabled === true`, plus manual **"Sync Now"** button with a 30 s client cooldown. On HTTP `429`/`503` (daily KV write cap reached), client keeps local `localStorage` intact and marks `Sync queued (offline-safe)`.

### 2.4 UI/UX (`packages/client/src/ui/LogbookModal.ts`)

- **Entry Points**:
  1. `LandingPage.ts`: Compact pill button in `.lp-head` (`LOGBOOK · <N> nm · <M>★`) right next to the title header.
  2. `Hud.ts` + `Controls.ts`: `LOG` button in top-right `.actions` strip (`J` hotkey). Opening in solo mode does not force-pause (or optionally pauses in solo only); in online mode, helm remains live or neutralizes pointer capture cleanly while modal is open (`Esc` closes).
- **4 Compact Tabs** (matching `.lp-shell` dark glass monospace theme):
  1. **Career**: KPI grid (Total nm `[Solo / Online]`, Cargo Tonnes + commodity mini-bar, Contracts & Credits, Clean Lockages `[Soo / Chicago]`, Precision Berthings + Best Touch `kn`, Worst Storm Survived card).
  2. **Fleet**: Sortable compact table across all 8 `CONFIG.vessels` (`Helm hrs`, `nm`, `Tonnes`, `Peak kt`, earned milestone pills).
  3. **Challenges**: Grid of Milestone 5 challenges showing best Grade badge (`S`/`A`/`B`/`C` or `—`), best score/time, **Launch** button, and **Share Beat-My-Run** button.
  4. **Ledger & Sync**: Scrollable 100-entry chronological log + `Export JSON`, `Import JSON`, and opt-in `Cloud Sync` drawer (masked `SS-••••` recovery key with `Copy Key` / `Restore From Key` / `Sync Now`).

### 2.5 Validation Boundaries & Edge Cases

- **Corrupt / Private Storage**: Like `SessionStore.ts`, every `localStorage` access is `try/catch`-guarded; invalid fields fall back to sanitized defaults rather than nuking the entire career log (unlike ephemeral session state, partial recovery preserves valid counters and backs up unparseable raw JSON under `shipsim.logbook.corrupt.bak`).
- **Time-Warp Inflation**: `16×` solo warp still records `nmSolo` (so long open-lake crossings feel rewarding) while `nmUnwarped` tracks `1×–2×` miles separately and `helmHours` strictly measures real wall-clock time actively steering (`dtRealS` capped at `0.1 s`/frame), making hours immune to `16×` warp.

---

## 3. Milestone 5: Captain's Challenges & Shareable "Beat My Run" Links

### 3.1 Deterministic `ChallengeSpec` Schema (`packages/sim-core/src/sim/challenges/ChallengeTypes.ts`)

Catalog lives in `public/data/challenges.json` (loaded alongside `ports.json`) and is validated/stepped headlessly inside `sim-core` at `FixedStep(1 / 60)`.

```ts
import type { CouplingType, LoadConditionId, LockId } from '../../shared/types';
import type { CoreWeatherId } from '../environment/Weather';
import type { WaterLevelId } from '../vessel/Loading';
import type { LakeId, LatLon } from '../world/Geo';

export type ChallengeAtmosphereSpec = {
  /** Consumed by Milestone 7 (`day` default prior to M7). */
  timeOfDay: 'day' | 'dusk' | 'night';
  /** Consumed by Milestone 7 (`clear` default prior to M7). */
  visibility: 'clear' | 'haze' | 'dense_fog';
};

export interface ChallengeWeatherSpec {
  /** Must be a fixed CoreWeatherId ('auto' prohibited for determinism). */
  weatherId: CoreWeatherId;
  /** Fixed uint32 seed passed into `Environment` / `Rng` -> identical 16-component JONSWAP wave phases. */
  waveSeed: number;
  /** Optional exact overrides applied after `resolveLakeWeather()` (e.g. exact beam crosswind at Poe Lock). */
  override?: {
    hsM?: number;
    tpS?: number;
    windKn?: number;
    windFromDeg?: number;
    gustFactor?: number;
  };
}

export interface ScriptedNpcSpec {
  id: string;
  defId: string;
  spawn: { lat: number; lon: number; headingDeg: number; speedKn: number };
  waypoints?: LatLon[];
}

export type ChallengeObjective =
  | {
      id: string;
      label: string;
      kind: 'waypoint_gate';
      lat: number;
      lon: number;
      /** Gate normal orientation (deg true); crossing plane within +/- halfWidthM clears stage. */
      headingDeg: number;
      halfWidthM: number;
      maxSpeedKn?: number;
      minSpeedKn?: number;
    }
  | {
      id: string;
      label: string;
      /** Reuses Milestone 1 PortBerthSpec mooring box, fender physics, and Docking HUD. */
      kind: 'berth_moor';
      berthId: string;
      maxTouchKn: number;
      maxHeadingErrDeg: number;
      /** Seconds moored with engines stopped (`|throttle| === 0`) to confirm tie-up. */
      holdMooredS: number;
    }
  | {
      id: string;
      label: string;
      /** Reuses LockSystem stop-box & mooring (`L` / `MOOR`). */
      kind: 'lock_moor';
      lockId: LockId;
      holdMooredS: number;
    }
  | {
      id: string;
      label: string;
      /** Survive open-water sea state for `minSimTimeS` AND cross sheltered haven gate intact. */
      kind: 'storm_haven';
      minSimTimeS: number;
      havenGate: { lat: number; lon: number; headingDeg: number; halfWidthM: number };
    }
  | {
      id: string;
      label: string;
      /** Deliver coupled barge into harbor haven zone with coupling intact (`coupled` | `warning`). */
      kind: 'hawser_deliver';
      requiredCoupling: CouplingType;
      havenGate: { lat: number; lon: number; headingDeg: number; halfWidthM: number };
      maxArrivalSpeedKn: number;
    };

export interface ChallengeFailConditions {
  onSunk: true;
  onBroken: true;
  onCouplingParted?: boolean;
  /** Maximum cumulative seconds uncoupled/disconnected during a tow rescue. */
  maxDisconnectedS?: number;
  onLockGateStrike?: boolean;
  /** Cumulative grounded duration (`damage.isGrounded`) before disqualification (s). */
  maxGroundedS: number;
  /** Instant fail if `damage.hullIntegrity < minHullIntegrity` (0..100). */
  minHullIntegrity: number;
  /** Hard sim-time ceiling (s). */
  maxSimTimeS: number;
}

export interface ChallengeSpec {
  id: string;
  title: string;
  subtitle: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  lake: LakeId;
  /** Matches `CONFIG.vessels[i].id`. */
  vesselChoiceId: string;
  loadId: LoadConditionId;
  /** Optional M2 exact cargo fill override (`0..1`). */
  cargoFill?: number;
  waterLevelId: WaterLevelId;
  weather: ChallengeWeatherSpec;
  atmosphere?: ChallengeAtmosphereSpec;
  spawn: {
    lat: number;
    lon: number;
    headingDeg: number;
    speedKn: number;
    initialThrottle?: number;
  };
  /** Disables random `NpcManager` fleet; spawns only `scriptedTraffic` if provided. */
  scriptedTraffic?: ScriptedNpcSpec[];
  scoringProfile: 'docking' | 'transit' | 'storm' | 'tow';
  goldTimeS: number;
  parTimeS: number;
  objectives: ChallengeObjective[];
  fail: ChallengeFailConditions;
}
```

### 3.2 Six Flagship Launch Challenges (`public/data/challenges.json`)

All 6 launch scenarios target existing `CONFIG.vessels`, high-resolution `0.5"` NOAA bathymetry insets (`duluth-superior`, `cleveland-cuyahoga`), existing 3D bridges (`duluth-aerial-lift`, `gordie-howe-bridge`, `ambassador-bridge`), and `LockSystem` (`poe`):

| ID & Title | Vessel (`loadId`) | Lake & Environment (`waveSeed`) | Spawn (`speedKn`) & Objectives | Gold / Par & Fail Rules |
| --- | --- | --- | --- | --- |
| **`gales-of-november-1975`**<br>*Gales of November 1975* | `edmund-fitzgerald`<br>(`heavy` · 26.5 ft) | `superior` · `storm` (`hsM: 6.0 m`, `58 kn @ 315°`, `+3.0 ft` `high`, seed `19751110`, M7: `night` + `haze`) | `46.818°N, -85.015°W`, hdg `132°` (`11.0 kn`)<br>1. Quarter NW seas (`stress < 0.85`) past Whitefish Pt Light gate (`46.778°N, -84.940°W`)<br>2. `storm_haven` (`minSimTimeS: 240`) into Whitefish Bay lee (`46.715°N, -84.875°W`) | Gold `360 s` / Par `450 s`<br>Fail: sunk, broken, hull `< 82%`, grounded `> 3 s`, `maxSimTimeS: 900` |
| **`duluth-thousand-footer-berth`**<br>*1,000-Footer Duluth Canal & Ore Berth* | `paul-r-tregurtha`<br>(`ballast` · 16.3 ft) | `superior` (`duluth-superior` inset) · `moderate` (`20 kn @ 055°` NE beam gust, `+1.0 ft` `spring`, seed `20260502`) | `46.7855°N, -92.0805°W`, hdg `238°` (`6.5 kn`)<br>1. Thread Duluth Ship Canal piers under `duluth-aerial-lift` (`halfWidthM: 38`, `maxSpeedKn: 7.5`)<br>2. Harbor basin turn & brake gate<br>3. `berth_moor` at `duluth-cn-ore-dock` (M1 berth, `maxTouchKn: 0.45`, `holdMooredS: 5`) | Gold `310 s` / Par `420 s`<br>Fail: hull `< 90%`, grounded `> 5 s`, `maxSimTimeS: 840` |
| **`cuyahoga-river-s-curve`**<br>*Cuyahoga River S-Curve* | `huron-carrier`<br>(`loaded` · 18.0 ft) | `erie` (`cleveland-cuyahoga` inset) · `moderate` (`16 kn @ 295°`, `+2.0 ft` `summer`, seed `20260503`) | `41.5065°N, -81.7165°W`, hdg `145°` (`5.0 kn`)<br>1. Cleveland River Mouth gate<br>2. Irishtown Bend S-Curve North & South gates (`halfWidthM: 28`)<br>3. `berth_moor` at `cleveland-cuyahoga-bulk` (M1 berth, `maxTouchKn: 0.50`, `holdMooredS: 5`) | Gold `330 s` / Par `450 s`<br>Fail: hull `< 88%`, grounded `> 8 s`, `maxSimTimeS: 900` |
| **`poe-lock-crosswind-approach`**<br>*Poe Lock Crosswind Approach* | `paul-r-tregurtha`<br>(`loaded` · 25.0 ft · 2.5 ft wall margin) | `soo` · `rough` (`windKn: 28 @ 185°` S beam crosswind, `0.0 ft` `datum`, seed `20260504`) | `46.5032°N, -84.3665°W`, hdg `095°` (`5.2 kn`)<br>1. West Center Pier alignment gate (`halfWidthM: 24`, `maxSpeedKn: 3.8`)<br>2. `lock_moor` inside `poe` stop-box (`holdMooredS: 4`, zero gate strike) | Gold `230 s` / Par `310 s`<br>Fail: `onLockGateStrike: true`, hull `< 92%`, grounded `> 4 s`, `maxSimTimeS: 660` |
| **`hawser-tow-rough-water-rescue`**<br>*Hawser Tow Rough-Water Rescue* | `hawser-mackinac`<br>(`loaded` · 90 m wire) | `michigan` · `gale` (`hsM: 3.4 m`, `40 kn @ 030°` NNE gale, `+1.0 ft` `spring`, seed `20260505`, M7: `dusk`) | `41.8940°N, -87.5720°W`, hdg `268°` (`4.5 kn`)<br>1. Chicago Outer Breakwall Gap gate (`41.8905°N, -87.5905°W`, `halfWidthM: 55`)<br>2. `hawser_deliver` (`requiredCoupling: 'hawser'`, `maxArrivalSpeedKn: 3.0`) at Chicago Inner Harbor haven (`41.8888°N, -87.6015°W`) | Gold `280 s` / Par `380 s`<br>Fail: `onCouplingParted: true`, `maxDisconnectedS: 10`, hull `< 85%`, grounded `> 6 s`, `maxSimTimeS: 780` |
| **`mark-v-channel-sprint`**<br>*Mark V High-Speed Detroit Sprint* | `mark-v-soc`<br>(`loaded` · 50 kt planing) | `stclair` · `moderate` (`hsM: 0.9 m`, `18 kn @ 230°`, `+2.0 ft` `summer`, seed `20260506`) + 3 scripted downbound freighters | `42.2790°N, -83.1045°W`, hdg `036°` (`18.0 kn`)<br>1. Gordie Howe Span gate (`minSpeedKn: 35`)<br>2. Ambassador Bridge gate<br>3. Belle Isle South Channel gate<br>4. Peche Island / Windmill Pt finish gate (`42.3555°N, -82.9285°W`) | Gold `470 s` / Par `560 s`<br>Fail: hull `< 88%`, grounded `> 2 s`, `maxSimTimeS: 900` |

### 3.3 Seamanship Report Card & `S / A / B / C` Scoring (`ChallengeScoring.ts`)

`ChallengeEvaluator` tracks `elapsedS`, `minHullIntegrity`, `peakGirderStress`, `peakCouplingLoad`, `minUkcM`, `groundedS`, `wallScrapeCount`, `gateCenterOffsetsNorm`, and `touchSpeedKn` (lateral/closing hull velocity at the instant `moored` transitions `false -> true`, or lock wall touch peak).

Composite integer `score` (`0..1000` pts) = `timePts + hullPts + stressPts + seamanshipPts`:

| Pillar | Max Pts | Deterministic Formula (`clamp` per term, rounded at end) |
| --- | --- | --- |
| **1. Time** | `300` | `elapsedS <= goldTimeS` → `300`; `goldTimeS..parTimeS` → `lerp(300, 240)`; `parTimeS..2*parTimeS` → `lerp(240, 60)`; `> 2*parTimeS` → `60`. |
| **2. Hull Integrity** | `300` | `hullLost = 100 - finalHullIntegrity`. If `hullLost < 0.05 && wallScrapeCount === 0` → `300` (includes `+40` zero-scrape bonus). Else `clamp(260 - hullLost * 22, 0, 260)`. |
| **3. Structural & Line Stress** | `200` | `loadMetric = max(peakGirderStress, scoringProfile === 'tow' ? peakCouplingLoad : 0)`. `<= 0.65` → `200`; `0.65..1.15` → `lerp(200, 0)`. |
| **4. Execution / Touch** | `200` | **`docking`**: `touchSpeedKn <= 0.12` → `200`; `0.12..0.30` → `lerp(200, 150)`; `0.30..0.75` → `lerp(150, 20)`; `> 0.75` → `0` (minus `30` if `headingErrDeg > 3°`).<br>**`transit` / `storm` / `tow`**: `120 * (1 - meanGateOffsetNorm) + 80 * clamp(minUkcM / 1.2, 0, 1)` (for `tow`, `80 * (1 - couplingFatigue / 100)`). |

**Grade Thresholds**:
- **`S` (Master Mariner)**: `score >= 900` AND `finalHullIntegrity >= 99.5` AND `groundedS === 0` AND (`touchSpeedKn === null || touchSpeedKn <= 0.20`).
- **`A` (First-Class Pilot)**: `score >= 760` AND `finalHullIntegrity >= 95.0`.
- **`B` (Watch Officer)**: `score >= 580`.
- **`C` (Qualified Pass)**: All objectives completed without triggering `fail` (`score < 580`).

### 3.4 Shareable "Beat My Run" URL Codec (`packages/sim-core/src/sim/challenges/ShareCodec.ts`)

1-click share link format:
```text
https://shipsim.pages.dev/?challenge=poe-lock-crosswind-approach&target=<base64url>
```
`target` encodes a compact Little-Endian binary payload (`14 B` header + `0..16 B` UTF-8 callsign = `14..30 B` → **19–40 Base64URL chars**, zero backend required):

| Byte Offset | Type | Field | Encoding / Validation |
| --- | --- | --- | --- |
| `0` | `uint8` | `version` | `0x01` |
| `1..2` | `uint16` | `challengeHash16` | FNV-1a 16-bit hash of `challengeId` (rejects targets pasted onto a different `?challenge=`) |
| `3` | `uint8` | `gradeAndFlags` | Bits `0..1`: `C=0, B=1, A=2, S=3`; Bit `2`: `zeroScrape`; Bit `3`: `hasTouchKn`; Bits `4..7`: `callsignByteLen (0..15)` (or `0..16` via byte 11) |
| `4..5` | `uint16` | `score` | `0..1000` (reject if `> 1000`) |
| `6..7` | `uint16` | `elapsedDeciS` | `Math.round(elapsedS * 10)` (`0.1 s` precision up to `6553.5 s`; reject if `< 300` = `30.0 s`) |
| `8..9` | `uint16` | `hullX10` | `Math.round(finalHullIntegrity * 10)` (`0..1000` → `0.0..100.0%`) |
| `10` | `uint8` | `peakStressX100` | `clamp(Math.round(loadMetric * 100), 0, 250)` |
| `11` | `uint8` | `touchKnX100` | `0..254` (`0.00..2.54 kn`), `255` = N/A (`null`) |
| `12` | `uint8` | `callsignLen` | `0..16` UTF-8 bytes |
| `13..(13+L-1)` | `utf8` | `callsign` | Stripped of control chars & `<>&"'`, trimmed, max 16 chars |
| `13+L..14+L` | `uint16` | `checksum16` | FNV-1a 16-bit over bytes `0..(12+L)` salted with `'shipsim-challenge-v1'` + `challengeId` |

Pure JS Base64URL encoder/decoder in `ShareCodec.ts` uses `Uint8Array` lookup tables (no Node `Buffer` or DOM `btoa`), keeping `sim-core` 100% runtime-agnostic.

### 3.5 State Flow, Deep-Link Boot & HUD UX

1. **Boot & Deep-Link Flow (`main.ts`, `LandingPage.ts`, `Game.ts`)**:
   - `hasDirectLaunchParams()` checks `params.has('challenge')`.
   - When `?challenge=<id>` (with optional `&target=<b64>`) is present in `window.location.search`:
     - `main.ts` loads `challenges.json`. If `<id>` is unknown, clears query and opens `LandingPage` with warning toast.
     - If valid, decodes `target` via `decodeShareTarget(id, rawTarget)`. An invalid/tampered `target` is discarded (`target = null`) with a subtle notice while still launching the challenge cleanly.
     - Displays a compact **Challenge Briefing Card** overlay on `LandingPage` (vessel, weather, objectives, Par/Gold time, personal best from `LogbookStore`, and **Target to Beat** banner if `target` is present: *"Beat Capt. Rob: Grade S (942) · 03:48.2 · Touch 0.11 kn"*) with a single primary **`Launch Challenge`** button (or launches directly when re-triggered in-game).
2. **Authoritative Worker Execution (`SimWorker.ts` & `World.ts`)**:
   - `MainToWorker` gains `{ type: 'initChallenge'; spec: ChallengeSpec; ... }`.
   - `SimWorker` locks `timeScale = 1`, disables `World.spawnNpcFleet`, spawns `spec.scriptedTraffic` (deterministic waypoint followers), applies `spec.weather` (`waveSeed` + optional `override`), and steps `ChallengeEvaluator.step(dt, world)` inside the 60 Hz `FixedStep` loop.
   - `WorldSnapshot` carries optional `challenge?: ChallengeSnapshot` (`stageIndex`, `stageCount`, `objectiveLabel`, `distToNextM`, `splitTimesS: number[]`, `status: 'running' | 'passed' | 'failed'`, `failReason?: string`, `reportCard?: ChallengeReportCard`).
   - While `Game.activeChallenge` is set: `Menu` locks vessel/spawn/weather/load/water-level selects (showing a `CHALLENGE LOCKED · [Exit Challenge]` pill); pressing `R` restarts the challenge at `t = 0` with the exact same `waveSeed`.
3. **In-Game HUD & 3D Gate Visuals (`ChallengeHud.ts` & `SceneManager.ts`)**:
   - Top-center compact pill: `STAGE 2/3 · Irishtown Bend South · 410 m | 02:14.6 (Par 07:30)` + live ghost delta pill (`▼ -00:06.4 vs ROB` in `#66efb0` green or `▲ +00:03.1` in `#ffd257` amber) when racing a `?target=` or personal best.
   - 3D world markers: pair of emissive orange/white spar buoys + translucent water surface gate line for active `waypoint_gate` / `havenGate`, or M1's 3D berth box when active stage is `berth_moor`.
   - **Seamanship Report Card Modal**: Pops on `passed` or `failed` with 4-pillar score breakdown, `S/A/B/C` stamp, side-by-side comparison against `?target=` / Personal Best, **`Retry (R)`**, **`Copy "Beat My Run" Link`** (copies `https://shipsim.pages.dev/?challenge=...&target=...` via `navigator.clipboard.writeText`), and **`View Captain's Log`**.

### 3.6 Validation, Determinism & Edge Cases

- **Physics Determinism**: `FixedStep(1 / 60)` in `SimWorker.ts` + fixed `waveSeed` in `Environment` + `auto` weather ban guarantees identical wave trains, gusts (`sampleWind(simTime)` is a pure deterministic function of `simTime`), and scripted NPC trajectories across every browser/OS and retry.
- **Anti-Tamper Scope**: `ShareCodec` enforces structural bounds (`score <= 1000`, `hullX10 <= 1000`, `elapsedS >= minPossibleTimeS` per challenge based on straight-line distance ÷ vessel max speed, grade consistency check `recomputeGradeFloor(payload) === payload.grade`, and salted `checksum16`). Because ShipSim runs `$0` static/client-side for solo challenges, determined JS source tampering cannot be cryptographically prevented without server replay verification; the codec prevents URL hand-editing, cross-challenge link splicing, and XSS (`textContent`-only callsign rendering).
- **Bathymetry Tile Readiness**: `SimWorker` awaits `tileLoader.init(spawn.lat, spawn.lon, TILE_RADIUS_DEG)` **before** starting `ChallengeEvaluator` at `simTime = 0`, preventing false `isGrounded` frames while initial high-res harbor insets load.

---

## 4. Implementation File Map (PR Sizing)

| PR Slice | Package | New / Modified Files |
| --- | --- | --- |
| **PR 4A — Captain's Log Core & KV Sync** | `sim-core`, `client`, `functions` | `packages/sim-core/src/shared/logbook.ts`, `packages/client/src/app/LogbookStore.ts`, `packages/client/src/app/LogTracker.ts`, `functions/api/logbook.js`, `tests/sim/logbook_store.test.ts` |
| **PR 4B — Logbook Modal & Hooks** | `client` | `packages/client/src/ui/LogbookModal.ts`, wire hooks in `Game.ts`, `Hud.ts` (`LOG` btn), `Controls.ts` (`J` key), `LandingPage.ts` (`LOGBOOK` header pill) |
| **PR 5A — Challenge Engine & Share Codec** | `sim-core`, `public` | `packages/sim-core/src/sim/challenges/{ChallengeTypes,ChallengeEvaluator,ChallengeScoring,ShareCodec}.ts`, `public/data/challenges.json`, `tests/sim/challenges.test.ts` |
| **PR 5B — Challenge Runner, 3D Gates & Report Card** | `client` | `packages/client/src/ui/{ChallengeHud,ReportCardModal}.ts`, `SimWorker.ts` (`initChallenge`), `main.ts` & `LandingPage.ts` (`?challenge=&target=` briefing), `Game.ts`, `SceneManager.ts` (gate buoys) |
