# 4. Two-Tier Interest Management & Smoothing

## 4.1 Spatial Partitioning & Two-Tier AOI

Each `ShardWorker` maintains a uniform **`2 km × 2 km` spatial hash grid** updated once per `20 Hz` tick.

| Tier | Inclusion Rule | Update Rate | Payload & Purpose |
| :--- | :--- | :---: | :--- |
| **Tier 1: Local Physics & Visual AOI** | `dist <= 12 km` (enter) / `dist > 13.5 km` (exit hysteresis); **always** includes player's own hull(s), coupled `TugBargeUnit` mate, and all occupants within `2.5 km` of an active lock complex. Hard cap `64` nearest hulls (player + lock mates prioritized). | **`20 Hz`** (`0x10`) | Full 6DOF pose, velocities `(u, v, r)`, actuators `(rpm, rudder, thruster)`, damage, `surfaceY`. Drives 3D meshes, `Ocean.ts` wakes (`MAX_WAKE_SOURCES = 8`), audio, and local HUD. |
| **Tier 2: Global AIS / Radar Tier** | All remaining active vessels in the same `LakeId` shard (plus `15 km` cross-portal border ghosts). | **`1 Hz`** (`0x11`) | **16 B/vessel** (`netId`, `eastDm`, `northDm`, `cogU16`, `sogCmS`, `navStatusFlags`). Drives `ChartOverlay.ts` ARPA symbols, lock traffic queues, and vessel directory (`200` ships = `3.2 KB/s`). |

**Tier Transition Rules:**
- **Tier 2 → Tier 1 Promotion:** First `0x10` appearance initializes the client's entity interpolation ring buffer cleanly (no lerp from stale `1 Hz` AIS coordinates).
- **Tier 1 → Tier 2 Demotion:** `SceneManager` disposes/hides the 3D `VesselMeshInfo` once beyond `13.5 km` while `ChartOverlay` seamlessly continues plotting from `0x11`.

## 4.2 Client-Side Snapshot Interpolation (Remote & Non-Predicted Hulls)

Replace the arrival-timestamp linear lerp in `SimBridge.ts` (`at: performance.now()`, which couples render velocity to network packet jitter) with a **Server-Time Cubic Hermite Buffer**:

1. **Render Clock:** `tRender = estServerSimTime - interpDelayS`, where `interpDelayS = 0.100 s` (2 ticks at `20 Hz`), adapting smoothly between `0.090 s` and `0.180 s` (`2 × TickInterval + 2 × JitterEWMA`).
2. **Cubic Hermite Pose Evaluation:** Bracket `tRender` between buffered server snapshots `S0(t0)` and `S1(t1)` with `alpha = (tRender - t0)/(t1 - t0)` in `[0, 1]`, converting body velocities `(u, v)` to world derivatives `(dE/dt, dN/dt) = (u*sin(psi) + v*cos(psi), u*cos(psi) - v*sin(psi))`:
   - Position `(E, N)` and heading `psi` (shortest-arc unwrapped) use cubic Hermite tangents `(dE/dt, dN/dt, r) * (t1 - t0)`, ensuring C1-continuous velocity so `buildWakeSourcesFromSnapshots` and chase camera tracking never stutter across snapshot boundaries.
   - If a packet drops (`tRender > tLatest`), dead-reckon forward using `(u, v, r)` for at most `200 ms`, then freeze velocity decay gracefully.

## 4.3 Local Vessel Prediction & Server Reconciliation

1. **Helm & Actuator Immediate Feedback:** Telegraph commands (`throttle`) and wheel/thruster inputs (`rudder`, `thruster`) update local helm gauges immediately at frame rate (`60–120 Hz`).
2. **Client Kinematic Prediction + Replay Ring (`128` slots):**
   - Client runs `sim-core` `Vessel.step` (or `TugBargeUnit.step`) locally on its own hull only, recording `{ seq, dt, input, predictedState }`.
   - On receiving `0x10` with `lastAckSeq`:
     - Compare authoritative state `S_auth` against stored prediction at `lastAckSeq`.
     - **Soft Drift (`posErr < 0.25 m` and `psiErr < 0.5°`):** Keep smooth continuity—accumulate `renderErrorOffset` and decay exponentially (`offset *= exp(-frameDt / 0.25)`).
     - **Hard Correction (`posErr >= 0.25 m`, collision impulse, grounding, or lock wall/gate contact):** Rewind local hull state to `S_auth`, re-simulate unacknowledged inputs `(lastAckSeq .. currentSeq]`, and decay the visual delta over `120 ms` (hard-snap only if `posErr > 15 m`, e.g., respawn).

## 4.4 Late-Join & Reconnect State Sync

1. **Handshake (`JoinRequest → S2C_WELCOME`):** Client sends `{ sessionToken, preferredLake, vesselChoiceId, spawnId, loadId }`. If `sessionToken` matches an active disconnected lease (`< 90 s` TTL), server rebinds the player to their existing afloat `netId` (even mid-lock-transfer) instead of respawning.
2. **Baseline Hydration (atomic reliable burst before `0x10` stream starts):**
   - `S2C_CATALOG_DELTA` (full active table: all `netId`s, `defId`s, `CouplingType`s, `loadId`s, display names).
   - `S2C_ENV_LOCK_STATE` (`weatherId`, `waveSeed`, `waterLevelM`, `simTime`, all lock chamber elevations/gates/moor owners).
   - Initial `S2C_LOCAL_SNAPSHOT` + `S2C_AIS_DIGEST`.
3. **Disconnect Grace Policy:** On abrupt socket drop, server sets vessel controls to `NEUTRAL_INPUT` (or holds mooring if `moored === true` in a lock) for `90 s`; if unrecovered inside an active lock chamber, despawns/clears the lock reservation so other players are never deadlocked.
