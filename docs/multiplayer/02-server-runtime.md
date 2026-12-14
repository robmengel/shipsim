# 2. Authoritative Loop & Server Runtime

## 2.1 Tick Rate & Sub-Stepping Architecture

Do **not** drop raw RK4 physics integration `dt` to `50–100 ms`. Stiff constraints in `TugBargeUnit.ts` (rigid/pinned notch forces & catenary hawser snap), `LockPhysics.ts` (lock wall penalty springs), and the 50-kt planing craft (`mark-v-soc.json`) are calibrated around `dt = 1/60 s`.

| Loop Layer | Rate / Period | Responsibility |
| :--- | :--- | :--- |
| **Internal Physics Sub-step** | **`60 Hz`** (`dt = 16.667 ms`, 3 substeps/tick) | `Vessel.step` RK4, `TugBargeUnit.step`, `LockSystem.step`, `resolveVesselCollisions`. Preserves 100% behavioral parity with existing Vitest sea-trial benchmarks. |
| **Authoritative Network Tick** | **`20 Hz`** (`50 ms` tick) | Drains latest `ControlInput` per vessel, runs 3× `1/60 s` substeps, updates `WakeSources`, emits Tier-1 `S2C_LOCAL_SNAPSHOT` frames (`1.28 m/tick` at 50 kt; `<0.35 m/tick` for lakers). |
| **NPC AI Guidance Tick** | **`10 Hz`** (`100 ms`, every 2 ticks) | Matches `AI_TICK_INTERVAL_S = 0.1` in `NpcManager.ts`. |
| **Global AIS & Lock/Env Sync** | **`1 Hz`** (`1000 ms`, every 20 ticks) | Emits Tier-2 `S2C_AIS_DIGEST` across the shard; `S2C_ENV_LOCK_STATE` sends at `2 Hz` (or immediately on lock phase transition). |

## 2.2 Determinism Boundaries

| Subsystem | Classification | Networking Consequence |
| :--- | :--- | :--- |
| Gerstner wave components (`Waves.ts`) & sheltering (`computeLocalWaveHsM`) | **Seeded-deterministic** (`mulberry32(seed)` + `simTime`) | Replicate `{ weatherId, seed, waterLevelM, simTime }` once/on-change (~24 B). Client GPU (`Ocean.ts`) and server strip seakeeping (`Seakeeping.ts`) evaluate identical waves without streaming wave heightfields. |
| Single-hull MMG + actuators + `DepthField` bilinear sampling | **Same-engine repeatable** (not cross-ISA IEEE-754 bit-exact for `Math.sin`/`Math.exp`) | Safe for short-horizon (`100–250 ms`) client-side input prediction; **cannot** use lockstep input-only netcode—server state snapshots remain ground truth. |
| `Collision.ts`, `LockSystem.ts`, `WakePhysics` cross-ship forces, `DamageModel`, `CouplingLimits` | **Server-authoritative only** | Never resolved authoritatively on clients; discrete transitions (gate strike, hawser part, hull breakup, bollard moor) broadcast via state flags + reliable events. |
| Water shader (`Ocean.ts`), Kelvin/Mach foam, spray, shoreline tiles (`buildings`/`roads`/`surfaces`) | **100% client cosmetic** | Server never loads `buildings/`, `roads/`, `surfaces/`, or `shorelines/` meshes. |

## 2.3 Server Runtime Recommendation

**Recommendation: `Node.js 22 LTS` (`uWebSockets.js` + `node:worker_threads`, one worker per `LakeId` shard). Defer Rust/WASM.**

| Option | Pros | Cons / Verdict |
| :--- | :--- | :--- |
| **Node.js 22 LTS + `worker_threads`** *(Recommended)* | Zero-port reuse of `sim-core` & Vitest suite; `SharedArrayBuffer` zero-copy bathymetry sharing across shards; mature profiling & container tooling. 100 vessels × 3 substeps costs ~8–11 ms of a `50 ms` budget in V8. | Single-thread GC pauses if allocating in hot loops → mitigate with preallocated snapshot `ArrayBuffer` pools in `ShardWorker`. |
| **Bun** | Fast startup, built-in `Bun.serve` WebSockets. | Subtle `worker_threads` / native addon edge cases under sustained soak; keep `sim-core` runtime-agnostic so Bun remains a drop-in runner. |
| **Rust / WASM** | Predictable latency, zero GC, tight memory. | Rewriting MMG + ATB/ITB notch + lock physics forks the physics truth from TypeScript tests (or forces WASM compilation into the offline browser worker). Only revisit if exceeding ~400 concurrent dynamic hulls per single lake shard. |

## 2.4 Zero-Duplication Bathymetry & Chart Asset Sharing

Measured asset footprint in `public/data/`:
- **`bathymetry/` = `157 MB` total across all 7 lakes** (`superior` 44 MB, `huron` 35 MB, `michigan` 31 MB, `erie` 18 MB, `stclair` 17 MB, `ontario` 9.6 MB, `soo` 1.7 MB) + `ports/` (`16 KB`) + `vessels/` (`28 KB`).
- Render-only shoreline assets (`buildings` 16 MB, `surfaces` 7.5 MB, `shorelines` 7.1 MB, `roads` 5.3 MB) = `36 MB` (ignored by server).

**Sharing Strategy:**
1. Move `public/data/` to a top-level `assets/data/` directory (or `@shipsim/assets` workspace package) content-hashed by build manifest.
2. **Client / CDN:** Vite serves/publishes `assets/data/` to CDN (`Cache-Control: public, max-age=31536000, immutable`). Browser streams `0.28°` windows via `HttpBathymetrySource`.
3. **Server:** `FsBathymetrySource` reads the **exact same `manifest.json`, `t_{r}_{c}.bin`, and river inset `.bin` files** from local disk into `SharedArrayBuffer`-backed `Int16Array`s. Preloading **100% of all 7 lakes simultaneously takes ~`165 MB` of resident RAM**, eliminating async tile-loading stalls and `depth === null` holes on the server.
