# Roadmap

## Shipped Build History (`v1` → `v3.0`)

1. ✅ **Drive a ship** — MMG 3DOF maneuvering model, 200 ft coastal vessel (`MV Clair Runner`), flat water, orbit/chase/bridge/top-down cameras, HUD, and fixed-step 60 Hz Web Worker simulation.
2. ✅ **Lake St. Clair bathymetry** — NOAA NCEI depth tiles (`IGLD 85` Low Water Datum), 3D shoreline & shoal-tinted water, 2D nautical chart minimap, shallow-water derivatives, Barrass squat, multi-station keel grounding, hull damage & flooding.
3. ✅ **Waves, seakeeping & hull breakup** — 500 ft freighter (`MV Huron Carrier`), Froude wave-making ("hull speed") drag, 16-component fetch-limited JONSWAP directional waves (shared CPU/GPU evaluation), 11-station strip seakeeping, windage, hogging/sagging/slamming girder stress & midship structural breakup.
4. ✅ **Tug-barge units** — ITB rigid notch, ATB pinned notch with free pitch & pin load limits, hawser tow with catenary/snap parting, elevated-tower tug & notched barge 3D models, 3D tow wire, and coupling HUD/chart telemetry.
5. ✅ **All 7 Great Lakes regions, 1,000-footer & Soo Locks** — `MV Paul R. Tregurtha` (1,013.5 ft), `SS Edmund Fitzgerald` (729 ft), all 7 navigable regions (`stclair`, `soo`, `erie`, `huron`, `michigan`, `superior`, `ontario`) with seamless inter-lake portal transitions, Poe & MacArthur Locks (21 ft lift/drop, miter gates, mooring), and major Great Lakes 3D bridges.
6. ✅ **Smart weather, wakes & coastal detail** — `Smart Random (Auto)` weather with per-lake fetch/depth wave caps and 0–4 ft sheltered rivers/breakwalls; Kelvin/Mach vessel wakes, prop wash, bow-thruster lateral jets, and planing-hull hydrodynamics; Copernicus GLO-30 DEM terrain, ENC shoreline clipping, 13-class Overture ground surfaces, roads, and buildings; autonomous COLREGs NPC fleet traffic and `localStorage` session persistence.
7. ✅ **Harbor insets, official ENC markers, Chicago River Lock & 50-kt Mark V SOC** — High-resolution `0.5"` harbor bathymetry insets, instanced official NOAA ENC channel buoys & beacons, interactive **Chicago Harbor Lock** (Chicago River ↔ Lake Michigan miter gates, mooring & level transfer), and the **82-ft US Navy Mark V SOC** (`mark-v-soc`, 50 kt twin-MTU / KaMeWa waterjet planing craft).
8. ✅ **Monorepo & Server-Authoritative Multiplayer** — Workspace split (`@shipsim/sim-core` 100% headless physics, `@shipsim/server` Node 22 runtime, `@shipsim/client`), 20 Hz `worker_threads` lake shards running synchronized **2× global time**, compact Little-Endian binary wire protocol (`0x01..0x13`) with 12 km Tier-1 AOI & Hermite snapshot interpolation, shared server NPC traffic & synchronized locks, player usernames/callsigns, **Expanded Full-Lake AIS Chart** (`Tab`) with clickable ship roster, **3D floating ship tooltips**, per-lake online counts & join/leave toasts, 1-command **Tailscale Funnel** self-hosting (with Cloudflare Quick Tunnel fallback in `scripts/host-multiplayer.mjs`), `/api/mp-server` lobby auto-discovery & invite links, and a `$0` Cloudflare Pages KV **lobby mailing list** (`/api/mailing-list`) (see [`docs/multiplayer/`](multiplayer/README.md)).
9. ✅ **Precision docking, continuous cargo, cargo contracts & `SS Wilfred Sykes`** — 14 real Great Lakes berths with dredged slip floors, 4-line spring/breast mooring & fender physics (`MooringPhysics.ts`, `BerthSystem.ts`), 3D quay visuals & `DockingHud.ts`, single-occupant MP berth locking (`0x15`); 5 bulk commodities with continuous 60 Hz hydrostatics (`Vessel.setContinuousLoad`), zero-rebuild 3D hull sinkage, and shore chute/cargo stream visuals; intra-lake & multi-lake cargo contracts (`ContractsModal.ts`) with `S/A/B/C` seamanship payouts and `PortalHandoffLease` inter-lake MP shard handoffs; plus the **678-ft `SS Wilfred Sykes`** (`wilfred-sykes`) classic Great Lakes bulk carrier.
10. ✅ **Persistent Captain's Log & Captain's Challenges** — Unified solo + online career logbook (`LogbookStore.ts`, `LogTracker.ts`, 4-tab `LogbookModal.ts`) with CRDT JSON export/import and opt-in `$0` Cloudflare Pages KV sync (`/api/logbook`); plus 6 deterministic **Captain's Challenges** (`public/data/challenges.json`, `ChallengeEvaluator.ts`, `ChallengeHud.ts`, `ReportCardModal.ts`) with 1,000-pt `S/A/B/C` Seamanship Report Cards and pure-JS Base64URL `"Beat My Run"` share links.
11. ✅ **Procedural Maritime Audio, MP Ship Horns & Night/Fog Atmosphere (M6–M7)** — Zero-asset Web Audio `AudioEngine.ts` (gesture unlock, bridge-camera LPF, propulsion/spray/thruster/lock/girder/impact layers) and `HornSynthesizer.ts` (5 vessel-class timbres, `1L-2S`/`3L-2S`/`5S` salutes, 3D over-water attenuation/delay, MP wire sync); unified headless `AtmosphereState` (`day`/`dusk`/`night`, `clear`/`haze`/`dense_fog`), Koschmieder `FogExp2`, `Sky.ts` solar/moon/1,200-star dome & 3-slot PMREM, `Ocean.ts` night/fog/beam shaders, `NavLights.ts` (COLREGs + Rule 24 tug-barge sector sprites), steerable `SearchlightRig.ts`, GPU flashing USCG ENC buoys, and night emissive skylines/bridges/locks.
12. ✅ **Welland Canal Lock System & Lake Erie ↔ Ontario ENC Corridor (M8)** — 8th `'welland'` region + Port Weller (`ontario`) & Port Colborne (`erie`) `0.5"` harbor insets via CHS `NONNA-10` + OSM `seamark:*`; all 8 locks / 11 chambers (`WellandLocksSpec.ts`, Thorold Twin Flight Locks 4–6, Guard Lock 8, `+99.3 m` climb, `766 × 80 ft` Seawaymax fit checks); 9-pool `Ocean.ts` `mode: 3` & `TerrainPoolSplit`; Welland vertical-lift bridges & QEW Skyway; 2 new berths (`port-colborne-grain`, `welland-wharf-10-thorold`); full-Seaway contracts; `cleanLockages.welland`; and the 7th Captain's Challenge (*Welland Canal: Seawaymax on the Escarpment*).
13. ✅ **Expanded Fleet, Close-Zoom PBR Fidelity, Handcrafted Landmarks, Living Marinas & Submarine Physics (`v2.1`)** — Added **`USS Silversides (SS-236)`** (312 ft Gato submarine with `KeyV` trim-submergence, interactive Mk 14 torpedoes & sinking physics via `TorpedoSystem.ts` / `TorpedoVisuals.ts`), **`SS Badger`** (410.5 ft carferry + sheltered Ludington dock spawn), **`Tug Minnesota`** (64 ft Damen Stan Tug 1907 ICE, replacing `MV Huron Carrier` & `MV Clair Runner`), and **`Viking Octantis`** (672.6 ft Polar Expedition Ship); close-zoom procedural PBR hull weathering & decals across the fleet plus weathered concrete/limestone/chipping-paint bridge steel shaders (`StructureMaterials.ts`) and shoreline grass/seawall/tree/roof detail; interactive boat wake pre-pass (`WakeField.ts`) & pooled 3D bow/chine/breaking-crest spray particles (`WaveSpray.ts`); handcrafted regional landmarks (**Chicago River Main Stem** & raised bascule bridges, **Detroit Riverfront** Water Square/JW Marriott/skybridge/Hart Plaza, **Belle Isle** lagoons & landmarks, **1885 Detroit River Light**); recreational timber docks, moored marina boats (`MarinaBoats.ts`), weather-gated recreational NPCs (`RecreationalBoats.ts`), and swipe-up dismiss / collapsed pills for Docking & Lock HUDs (`swipeDismiss.ts`).
14. ✅ **Bridge Helm & Electronic Navigation Suite (`9A–9D`, `v3.0`)** — Collapsible `HelmConsole.ts` (`KeyN`, auto-opening in `bridge` view with automatic red/amber night illumination via `helmTheme.ts`), `EngineTelegraph.ts`, `GyroTape.ts`, `RudderIndicator.ts`, Port/Center/Starboard bridge wing camera stations (`1`/`2`/`3` + drag-to-look in `CameraRig.ts`), and headless PD + bounded-integral `HeadingAutopilot` (`Autopilot.ts`); ECDIS-lite `RoutePlanner.ts` with interactive chart plotting, channel/contract auto-route, `TRACK` autopilot (`Shift+O`), and `SessionStore.ts` persistence; headless `Arpa.ts` + X-band `RadarPpi.ts` (`Shift+N`, `0.5..16 NM`, `N-UP`/`H-UP`/`C-UP`, `TRUE`/`REL` vectors, EBL/VRM, cached land/structure/bridge/lock/buoy returns, day-green/night-amber phosphor, CPA alarm); and headless `DepthSounderModel.ts` + scrolling `DepthSounder.ts` echogram (`Y`, 180-sample history + bow forecast, auto-ranging `30/60/120/300 ft`, UKC shoal alarm FSM, coupled-barge worst-UKC).

---

## Current Shipped Capabilities

- **Ports, locks & channels**: **8 navigable regions** (including `welland`), **42 spawns**, and **16 precision docking berths** across Duluth-Superior, Two Harbors, Thunder Bay, Marquette, Sault Ste. Marie (**Soo Poe & MacArthur Locks**), Mackinac/Straits, Ludington, Chicago (**Chicago Harbor Lock** & River Main Stem), Calumet, Gary/Indiana Harbor, Milwaukee, Detroit/Windsor, Toledo, Cleveland/Cuyahoga, Buffalo, Port Colborne, **Welland Canal (8 locks / 11 chambers)**, Thorold, Port Weller, Toronto, and Kingston—backed by official NOAA ENC / CHS channel markers, high-res harbor bathymetry insets, handcrafted landmarks (Chicago River, Detroit Riverfront, Belle Isle, 1885 Detroit River Light), and living marinas.
- **Fleet**: 11 playable vessel presets (`config.ts`) — 1,000-ft laker (`MV Paul R. Tregurtha`), 729-ft classic laker (`SS Edmund Fitzgerald`), 678-ft classic bulk carrier (`SS Wilfred Sykes`), 672.6-ft Polar Expedition Ship (`Viking Octantis`), 410.5-ft Lake Michigan carferry (`SS Badger`), 312-ft Gato submarine (`USS Silversides SS-236`, with `KeyV` trim-submergence, interactive Mk 14 torpedoes & sinking physics), 82-ft 50-kt naval planing craft (`US Navy Mark V SOC`), 64-ft ice-class tug (`Tug Minnesota`, Damen Stan Tug 1907 ICE), plus ATB, ITB, and 90 m hawser tug-barge units (`MV Mackinac Tug` + `Barge Superior`); close-zoom procedural PBR hull weathering & decals, commercial COLREGs NPC traffic with vessel-to-vessel collisions, and weather-gated recreational boat traffic.
- **Bridge helm & electronic navigation**: Collapsible `HelmConsole` (`KeyN`) with red/amber night mode, Port/Center/Starboard bridge wing stations (`1`/`2`/`3` + drag-to-look), `STBY`/`HDG`/`TRACK` autopilot (`Autopilot.ts`), ECDIS-lite route planner & channel/contract auto-route (`RoutePlanner.ts`, `ChartOverlay.ts`), X-band Radar PPI + ARPA collision tracking (`RadarPpi.ts`, `Arpa.ts`, `Shift+N`), and scrolling Depth-Sounder echogram + UKC shoal alarm (`DepthSounder.ts`, `DepthSounderModel.ts`, `Y`).
- **Docking, cargo & contracts**: 4-line spring/breast mooring with fender restitution and physical line parting, continuous 60 Hz cargo loading/unloading across 5 bulk commodities (`taconite`, `coal`, `grain`, `limestone`, `salt`) with live draft/UKC sinkage, and intra-lake / multi-lake cargo contracts (including `1.08×` Summer Marks heavy-draft runs and full-Seaway voyages) with `PortalHandoffLease` multiplayer shard handoffs.
- **Captain's Log & Challenges**: Persistent solo + online career stats (nautical miles, tonnage, contracts, clean lockages across Soo, Chicago & Welland, best docking touch, worst storm survived) with CRDT backup & optional KV sync, plus **7 deterministic Captain's Challenges** with 3D gate buoys, live ghost splits, 1,000-pt Seamanship Report Cards, and zero-backend `?challenge=&target=` share links.
- **Hydrodynamics, wakes & water visuals**: MMG 3DOF maneuvering, shallow-water derivatives, Barrass squat, 11-station strip seakeeping, hull-girder fatigue/breakup, cargo load presets (`ballast`/`half`/`loaded`/`heavy`) plus continuous cargo fill, seasonal water-level offsets (`LWD`), Kelvin/Mach wakes, interactive `WakeField` pre-pass, pooled 3D `WaveSpray` bow/chine/breaking-crest spray particles, bow-thruster lateral jets, inter-vessel wake wash, and planing-hull lift/trim.
- **Weather, audio & atmosphere**: `Smart Random (Auto)` + 5 selectable presets (`Calm` → `Extreme Storm`) with lake-specific fetch/depth caps and 0–4 ft river/breakwall sheltering; zero-asset Web Audio synthesizer & 5-class ship horns with MP sync and 3D over-water attenuation/delay; unified diurnal/visibility `AtmosphereState` (`day`/`dusk`/`night`, `clear`/`haze`/`dense_fog`), `FogExp2`, starfield/PMREM, COLREGs + Rule 24 nav lights, steerable pilothouse searchlights, GPU flashing USCG ENC buoys, and night emissive skylines/bridges/locks.
- **Multiplayer, lobby & UI**: Solo (`1×–16×` time compression) and Online (`20 Hz` authoritative lake shards at `2×` global time) modes from a unified lobby with mailing list signup, Captain's Log pill, live server discovery, **Tailscale Funnel** self-hosting (with Cloudflare Quick Tunnel fallback), invite links, usernames, 3D floating ship labels, Expanded Full-Lake AIS Chart with clickable vessel roster, swipe-up dismissable / collapsible lock & docking HUDs, keyboard/touch controls, and solo `localStorage` session persistence.

---

## v2 — Gameplay, Immersion & Marketability Roadmap (Shipped)

Detailed implementation designs live in [`docs/designs/`](designs/):
- **Milestones 1–3**: [`docs/designs/01-03-docking-cargo-contracts.md`](designs/01-03-docking-cargo-contracts.md)
- **Milestones 4–5**: [`docs/designs/04-05-logbook-and-challenges.md`](designs/04-05-logbook-and-challenges.md)
- **Milestones 6–7**: [`docs/designs/06-07-audio-and-atmosphere.md`](designs/06-07-audio-and-atmosphere.md)
- **Milestone 8**: [`docs/designs/08-welland-canal.md`](designs/08-welland-canal.md)

### Why This `1 → 8` Implementation Order Works Best

```mermaid
flowchart LR
  M1["1. Precision Docking & Mooring"] --> M2["2. Continuous Cargo Transfers"]
  M2 --> M3["3. Cargo Contracts & Portal Handoffs"]
  M1 --> M4["4. Persistent Captain's Log"]
  M2 --> M4
  M3 --> M4
  M1 --> M5["5. Captain's Challenges & Share Links"]
  M5 --> M4
  M1 --> M6["6. Procedural Audio & MP Horns"]
  M5 --> M7["7. Fog, Night, Searchlights & Nav Lights"]
  M3 --> M8["8. Welland Canal & Erie-Ontario ENCs"]
  M4 --> M8
  M5 --> M8
```

1. **Physics & spatial primitives first (`1 → 2`)**: Extracting generalized fender-wall contact and 4-line spring/breast mooring (`MooringPhysics.ts` + `BerthSystem.ts`) gives harbors physical stopping targets and touch-velocity telemetry. Continuous cargo loading (`Vessel.setContinuousLoad`) immediately builds on moored berth state so ships visibly sink into the water and lose UKC in real time without mesh rebuilds.
2. **Core economic voyage loop (`2 → 3`)**: Cargo contracts connect origin and destination berths (Milestone 1) via physical loading/unloading (Milestone 2) across multi-lake locks and channels—including authoritative multiplayer `PortalHandoffLease` transfers so cargo, damage, and contract progress carry seamlessly across lake shards.
3. **Persistent progression & viral replayability (`3 → 4 → 5`)**: Once berthing (`berth_moored`), tonnage (`cargo_transfer_completed`), and contract receipts (`contract_completed`) emit stable `SimEvent` hooks alongside existing locks and storms, Milestone 4's **Captain's Log** captures a complete solo + online career without schema churn. Milestone 5's **Captain's Challenges** then reuse Milestone 1's `berth_moor` targets and record `S/A/B/C` Seamanship Report Cards directly into Milestone 4 while adding zero-backend shareable "Beat My Run" deep links.
4. **Zero-asset sensory immersion & atmosphere (`5 → 6 → 7`)**: Layering Web Audio synthesis (Milestone 6) and unified `FogExp2` / diurnal night / COLREGs nav lights / steerable searchlights (Milestone 7) on top of the completed gameplay loop lets audio react to every physical event (propulsion, girder groan, lock valves, berth fender thuds, cargo streams, multiplayer horns) and lets Milestone 5 challenges lock in dramatic `night` and `dense_fog` presets via `ChallengeAtmosphereSpec`—all while preserving a **100% headless `@shipsim/sim-core`**, **2× multiplayer shard compatibility**, and **zero binary wire collisions** across `0x01`, `0x02`, `0x10`, `0x13`, and `0x15`.
5. **Full Great Lakes–St. Lawrence corridor completion without reinvention (`3..7 → 8`)**: Adding the **Welland Canal (`welland`)** and high-res **Port Colborne (`erie`) / Port Weller (`ontario`)** entrances reuses `LockSystem`, `MooringPhysics`, `LockMesh`, `LockHud`, `PortalHandoffLease`, and the `int16` bathymetry/shoreline pipeline directly—connecting Lake Erie (`173.5 m` IGLD 85) to Lake Ontario (`74.2 m` IGLD 85) across all 8 locks (`+99.3 m` climb) and unlocking end-to-end Duluth-to-Kingston Seawaymax voyages.

---

### Milestone Summaries (`1 → 8`)

#### 1. ✅ Precision Docking Zones & Boat Mooring Mechanism
> Design spec: [`docs/designs/01-03-docking-cargo-contracts.md` (§1)](designs/01-03-docking-cargo-contracts.md#milestone-1-precision-docking-zones--boat-mooring-mechanism)

- **14 real Great Lakes berths** in `ports.json` across all 7 regions (CN Duluth Ore Dock #6, CHS Superior Grain, Two Harbors Ore #2, Marquette Presque Isle, Soo West & East Center Piers, Calcite Stone, Detroit Zug Island, Toledo CSX Coal, Cleveland Cuyahoga Bulk, Buffalo Outer Grain, Chicago Calumet & Navy Pier, Toronto Redpath) with dredged slip depth floors (`dredgedDepthM`).
- **Headless mooring & fender physics** (`MooringPhysics.ts`, `BerthSystem.ts`): generalized quay wall restitution + 4-line spring/breast damping, strict tie-up envelope (`<= 0.45 m/s` speed, `<= 0.25 m/s` closing, `±10°` heading), touch-velocity tracking, and physical **line parting** under excessive throttle surge or vessel collision.
- **3D & HUD UX + multiplayer authority**: water-surface berth box & load-tinted 3D mooring lines (`BerthVisuals.ts`), chart quay symbols (`ChartOverlay.ts`), auto-revealing `DockingHud.ts` (fore/aft quay ft, lateral closing kt & ft/s, heading error, context-aware `M` / `MOOR` control), and single-occupant multiplayer berth locking (`0x15 S2C_HARBOR_STATE` with 90 s disconnect grace).

#### 2. ✅ Cargo Loading & Unloading
> Design spec: [`docs/designs/01-03-docking-cargo-contracts.md` (§2)](designs/01-03-docking-cargo-contracts.md#milestone-2-cargo-loading--unloading)

- **5 bulk commodities & fleet rules** (`Commodities.ts`): `taconite`, `coal`, `grain`, `limestone`, and `salt` with bulk density/draft caps (`0.95×..1.08×`). Lakers and tug-barge units (`great-lakes-barge`) are eligible; planing craft (`mark-v-soc`) and solo `great-lakes-tug` are excluded.
- **Continuous 60 Hz hydrostatics** (`Loading.ts`, `Vessel.setContinuousLoad`): in-place mutation of `draft`, `Cb`, `wettedArea`, `windage`, `mass`, `Iz`, and MMG added masses (`dt`-scaled for `2×` multiplayer shards) driving live squat, girder bending, and UKC—with automatic `ukc <= 0.08 m` shallow-bottom loading pause.
- **Zero-rebuild 3D hull sinkage & transfer UX**: smooth waterline sinkage in `SceneManager.ts` without geometry re-extrusion, procedural shore chutes/hoppers & animated cargo stream (`BerthVisuals.ts`), `0x10` wire sync (`off + 40..41`), and `DockingHud` transfer progress bar (`Loading 62,000 t Taconite · Draft 22.4 → 27.5 ft`).

#### 3. ✅ Cargo Contracts
> Design spec: [`docs/designs/01-03-docking-cargo-contracts.md` (§3)](designs/01-03-docking-cargo-contracts.md#milestone-3-cargo-contracts)

- **Seeded intra-lake & multi-lake contract board** (`ContractGenerator.ts`): deterministic harbor shuttles and multi-lake lock voyages across `LakeTransitions.ts` (e.g., *Two Harbors → Zug Island*, *Duluth → Buffalo*, *Chicago Lock Feeder*), featuring both `standard` (`1.00×`) and high-payout **`heavy_draft` (`1.08×` Summer Marks)** runs where seasonal LWD offsets and Barrass squat govern safe channel speed.
- **End-to-end lifecycle & seamanship payout**: accept/dispatch in ballast → moor & load at origin (M1–M2) → transit locks/lakes → moor & unload at destination → `ContractSettlementReceipt` (`S/A/B/C` grade, tonnage × distance base, `+45%` heavy-draft tier, `+20%` zero-scrape bonus, `+15%` gentle docking touch bonus).
- **Solo save & authoritative MP shard handoffs**: backward-compatible `SessionStore.ts` persistence plus cryptographic `PortalHandoffLease` in `Gateway.ts` carrying exact pose, velocity, hull damage, continuous `CargoHoldState`, and `ActiveContractState` across lake shards.

#### 4. ✅ Persistent Captain's Log
> Design spec: [`docs/designs/04-05-logbook-and-challenges.md` (§2)](designs/04-05-logbook-and-challenges.md#2-milestone-4-persistent-captains-log)

- **Unified Solo + Online career schema** (`shared/logbook.ts`, `LogbookStore.ts`): `localStorage`-first (`shipsim.logbook.v1`, `<= 32 KB` with 100-entry ledger ring buffer) tracking solo/online/unwarped nautical miles, cargo tonnage by commodity, contracts & credits, clean lockages (`soo` & `chicago` state machine), precision berthings & best touch velocity (`kn`), worst storm survived (`hsM` & peak girder stress), and per-vessel hours/badges.
- **CRDT backup & opt-in `$0` Cloudflare KV sync**: deterministic max-register JSON export/import merge plus privacy-preserving `functions/api/logbook.js` sync keyed by `SHA-256` of a local 128-bit `syncKey` (`SS-XXXX-...`, never exposed by public multiplayer username) with 10-minute write coalescing inside the 1,000 writes/day Workers KV free tier.
- **4-tab `LogbookModal.ts`**: accessible from both `LandingPage.ts` header pill and in-game HUD (`LOG` / `KeyJ`) covering *Career*, *Fleet*, *Challenges*, and *Ledger & Sync*.

#### 5. ✅ Captain's Challenges & Shareable "Beat My Run" Links
> Design spec: [`docs/designs/04-05-logbook-and-challenges.md` (§3)](designs/04-05-logbook-and-challenges.md#3-milestone-5-captains-challenges--shareable-beat-my-run-links)

- **Deterministic `ChallengeSpec` engine** (`sim-core/src/sim/challenges/`, `public/data/challenges.json`): fixed vessel, load/cargo fill, `waterLevelId`, deterministic weather + `waveSeed` (`1×` locked 60 Hz step, scripted NPC traffic, optional M7 `ChallengeAtmosphereSpec`), waypoint gates, `lock_moor` & M1 `berth_moor` objectives, gold/par times, and strict fail rules.
- **6 flagship launch challenges**: *Gales of November 1975* (`edmund-fitzgerald`), *1,000-Footer Duluth Canal & Ore Berth* (`paul-r-tregurtha`), *Cuyahoga River S-Curve* (`atb-mackinac`), *Poe Lock Crosswind Approach* (`paul-r-tregurtha`), *Hawser Tow Rough-Water Rescue* (`hawser-mackinac`), and *Mark V High-Speed Detroit Sprint* (`mark-v-soc`).
- **1,000-pt Seamanship Report Card & 1-click share codec**: 4-pillar `S / A / B / C` grading (time, hull integrity, girder/line stress, docking touch / gate accuracy) recorded into Milestone 4's Captain's Log, plus a pure-JS 14–30 B binary Base64URL `ShareCodec` (`?challenge=<id>&target=<b64>`) rendering a live ghost split delta and "Beat Capt. `<Callsign>`" briefing banner with zero backend cost.

#### 6. ✅ Procedural Maritime Audio & Multiplayer Ship Horns
> Design spec: [`docs/designs/06-07-audio-and-atmosphere.md` (§2)](designs/06-07-audio-and-atmosphere.md#2-milestone-6-procedural-maritime-audio--multiplayer-ship-horns)

- **Zero-asset Web Audio `AudioEngine.ts`**: gesture-unlocked procedural synthesizer with pre-generated loop buffers (zero GC churn), interior pilothouse LPF coupling in `bridge` view, real wall-clock `audioCtx.currentTime` pitch/cadence invariance across `2×..16×` time scales, and `localStorage` volume/mute (`shipsim.audio.v1`).
- **`WorldSnapshot`-driven sound layers**: class-calibrated propulsion (116 RPM geared Pielstick twin diesels on `paul-r-tregurtha`, steam-turbine reduction gear + 4-blade thump on `edmund-fitzgerald`, 2-stroke EMD tug bark under tow load, and 2,265 RPM twin-MTU + KaMeWa waterjet roar on `mark-v-soc`), bow-wave & planing chine-slap spray, bow-thruster cavitation, 3D lock culvert boil, hull-girder steel groan (`>75%` stress) & breakup transient, and shoal/lock/M1-fender impacts.
- **Playable Great Lakes ship horns & MP sync** (`HornSynthesizer.ts`): `KeyB` / HUD `HORN` lanyard hold-to-blast + `1L-2S` Master, `3L-2S` Duluth Bridge, and `5S` Danger salutes across 5 ship-class timbres; synced via `0x01` bit `0x04` → `ShardWorker` 12 s anti-spam cap + NPC meeting whistles → `0x10` `stateFlags` bit `0x40` with 3D over-water attenuation, distance LPF muffle, steam puff visual, and `343 m/s` acoustic delay.

#### 7. ✅ Fog, Night, Searchlights & Navigation Lights
> Design spec: [`docs/designs/06-07-audio-and-atmosphere.md` (§3)](designs/06-07-audio-and-atmosphere.md#3-milestone-7-fog-night-searchlights--navigation-lights)

- **Unified diurnal & visibility system** (`Environment.ts`, `Sky.ts`, `Ocean.ts`): headless `AtmosphereState` (`timeOfDayId`: `auto|day|dusk|night`, `fogId`: `auto|clear|haze|dense_fog`) driving Koschmieder `FogExp2`, 3 pre-baked `64×64` PMREMs + 1,200-star dome, water reflections/specular, solo `Menu.ts` controls, M5 `ChallengeAtmosphereSpec` locks, and a backward-compatible 4-byte trailer on `0x13 S2C_ENV_LOCK_STATE`.
- **COLREGs navigation lights & steerable pilothouse searchlight** (`NavLights.ts`, `SearchlightRig.ts`): single-draw-call GPU sector-cutout sprites (`112.5°` red/green sidelights, `225°` masthead/range white, `135°` stern white, plus Tug-Barge Rule 24 vertical masthead & yellow towing stacks, auto-lit at night and in Rule 19 restricted visibility); toggleable/steerable **pilothouse searchlight** (`KeyF`, `Shift+WASD/Arrows`, pooled max-3 shadowless `SpotLight`s + `Ocean.ts` beam-scatter uniforms + volumetric Tyndall cone, synced via `0x01` bit `0x08`, `0x02` `kindCode = 3`, and `0x10` bit `0x80` + bytes `38..39`).
- **Flashing NOAA ENC aids & night skyline**: single-draw-call GPU USCG rhythms (`Fl 4s`, `Q 1s`, `Iso 6s`, `Oc 4s`) on existing instanced ENC buoys/beacons at real-rate `simTime / timeScale` (zero data re-bake), plus `uNightFactor` emissive windows, aviation beacons, bridge deck necklaces, and lock/berth sodium aprons across WebGL2 and WebGPU/TSL.

#### 8. ✅ Welland Canal Lock System & Lake Erie ↔ Ontario ENC Corridor
> Design spec: [`docs/designs/08-welland-canal.md`](designs/08-welland-canal.md)

- **Full-canal & dual-entrance Canadian ENC / hydrographic pipeline**: 2-tier ingest in `data-pipeline/` combining automated **CHS `NONNA-10`** (`10 m` OGC WCS bathymetry, Open Government Licence – Canada) + **OSM/OpenSeaMap `seamark:*`** buoys/beacons/canal walls + optional drop-in **CHS S-57 (`CA573010`)** into the existing `int16` tile & `shorelines/<lake>.json` format across a new 8th `'welland'` corridor region (`1.0"` base + 3 × `0.5"` insets) plus `0.5"` **Port Weller (`ontario`)** and **Port Colborne (`erie`)** harbor entrance insets and `ports.json` spawns.
- **Zero-reinvention 8-lock / 11-chamber staircase (`WellandLocksSpec.ts`, `LockSystem.ts`)**: generalizes `LockSystem` with optional per-chamber frames/pool elevations and contiguous intermediate gate coupling for **Locks 1–3**, **Thorold Twin Flight Locks 4W/4E, 5W/5E, 6W/6E**, **Lock 7**, and `1,380 ft` **Port Colborne Guard Lock 8** (`+99.30 m` / `325.8 ft` climb, `766 × 80 ft` Seawaymax fit checks admitting `edmund-fitzgerald` with `2.5 ft` side clearance while rejecting 1,000-footer `paul-r-tregurtha`), proximity active-lock tracking in `LockHud`, and backward-compatible `wire.ts` `Int16 / 250` elevation scaling.
- **9-pool 3D water/terrain, bridges & end-to-end Seaway gameplay**: shared `buildStandardChamberUnit()` + `WellandLocksVisual` in `LockMesh.ts`, generalized `TerrainPoolSplit` + `Ocean.ts` `mode: 3` 9-pool shader & chamber cutouts, Welland vertical-lift bridges & QEW Garden City Skyway (`bridges.json`), `ontario ↔ welland ↔ erie` portals in `LakeTransitions.ts`, Port Colborne/Thorold berths, full-Seaway multi-lake contracts, `cleanLockages.welland` career tracking, and a *Seawaymax on the Escarpment* Flight Locks Captain's Challenge.

---

### v2 PR Sizing & Implementation Sequence

Each milestone splits into **focused, independently testable PRs** (`17` clean PR slices total), keeping `@shipsim/sim-core` headless (`tests/sim/sim_core_boundary.test.ts`) and multiplayer wire frames backward-compatible at every step:

| PR | Status | Milestone | Packages | Deliverable Summary |
| :-: | :-: | :--- | :--- | :--- |
| **1A** | ✅ | M1 Docking | `sim-core`, `server`, `public` | `PortBerthSpec` (14 berths in `Ports.ts`), `MooringPhysics.ts` (shared with `LockPhysics`), `BerthSystem.ts` (4-line solver, dredged depth floor, line parting), `0x02` `kindCode=4`, `0x15 S2C_HARBOR_STATE`, `ShardWorker` berth occupancy + 90 s grace release & unit tests. |
| **1B** | ✅ | M1 Docking | `client` | `BerthVisuals.ts` (3D quay coping, fenders, status berth box, load-tinted mooring lines), `ChartOverlay.ts` quay symbols, `DockingHud.ts`, and context-aware `KeyM`/`MOOR` controls. |
| **2A** | ✅ | M2 Cargo | `sim-core`, `server` | `Commodities.ts`, `CargoTransferSystem.ts`, `CargoHoldState` & fleet eligibility rules, in-place `Loading.ts` / `Vessel.setContinuousLoad` (`dt`-scaled 60 Hz hydrostatics + shallow UKC auto-pause), `0x02` `kindCode=5`, `0x10` bytes `40..41` + `0x12` draft sync & tests. |
| **2B** | ✅ | M2 Cargo | `client` | Zero-rebuild 3D hull sinkage in `SceneManager.ts`, procedural shore loaders & animated cargo streams in `BerthVisuals.ts`, and `DockingHud` transfer controls/progress bar. |
| **3A** | ✅ | M3 Contracts | `sim-core`, `server` | `ContractTypes.ts`, `ContractManager.ts`, deterministic `ContractGenerator.ts` (intra-lake + multi-lake + `1.08×` `heavy_draft` templates), contract state machine & payout/grade calculator, `Gateway.ts` `PortalHandoffLease` inter-lake shard handoff & tests. |
| **3B** | ✅ | M3 Contracts | `client` | Contract dispatch/board UI (`ContractsModal.ts`) in Lobby & HUD, `ChartOverlay` gold target highlights, `SessionStore.ts` + `reprojectSavedWorldState` solo contract/cargo persistence, and settlement receipt modal. |
| **4A** | ✅ | M4 Captain's Log | `sim-core`, `client`, `functions` | `shared/logbook.ts` schema & CRDT max-register merge, `LogbookStore.ts` (`localStorage` + JSON export/import), `LogTracker.ts` (1 Hz telemetry, clean-lockage FSM, storm latch, `SimEvent` consumers), and `$0` `functions/api/logbook.js` KV sync + tests. |
| **4B** | ✅ | M4 Captain's Log | `client` | 4-tab `LogbookModal.ts` (*Career*, *Fleet*, *Challenges*, *Ledger & Sync*), `LandingPage.ts` logbook pill, and `Hud.ts` / `Controls.ts` (`LOG` / `KeyJ`) wiring. |
| **5A** | ✅ | M5 Challenges | `sim-core`, `public` | `ChallengeTypes.ts`, 60 Hz deterministic `ChallengeEvaluator.ts`, 1,000-pt `ChallengeScoring.ts`, pure-JS binary Base64URL `ShareCodec.ts`, and 6 flagship scenarios in `public/data/challenges.json` + headless replay/codec tests. |
| **5B** | ✅ | M5 Challenges | `client` | `SimWorker` `initChallenge` runner, `?challenge=&target=` deep-link briefing on `LandingPage.ts`, 3D gate spar buoys in `SceneManager.ts`, live split/ghost `ChallengeHud.ts`, and `ReportCardModal.ts` with 1-click share link copy. |
| **6A** | ✅ | M6 Audio | `client` | Zero-asset Web Audio `AudioEngine.ts`, gesture unlock, `localStorage` mute/volume HUD popover, bridge-camera LPF, and `WorldSnapshot`-driven propulsion, spray, thruster, lock, girder groan, and berth/grounding impact layers. |
| **6B** | ✅ | M6 Audio | `sim-core`, `server`, `client` | `HornSynthesizer.ts` (5 vessel-class timbres + `1L-2S` / `3L-2S` / `5S` salutes), `KeyB` & HUD `HORN` lanyard, `0x01`/`0x10` horn bit sync, `ShardWorker` 12 s cap + NPC whistles, and 3D over-water attenuation/LPF/speed-of-sound delay + wire tests (`wire_horn_env.test.ts`). |
| **7A** | ✅ | M7 Atmosphere | `sim-core`, `server`, `client` | Headless `AtmosphereState` in `Environment.ts`, `FogExp2`, `Sky.ts` solar/moon/starfield/3-slot PMREM, `Ocean.ts` night/fog uniforms, backward-compatible 4 B `0x13` trailer, solo `Menu.ts` selectors, and M5 `ChallengeAtmosphereSpec` override hook. |
| **7B** | ✅ | M7 Atmosphere | `sim-core`, `server`, `client` | `NavLights.ts` (COLREGs + Rule 24 tug-barge sector sprites), `SearchlightRig.ts` (`SpotLight` pool + `Ocean` beam scatter + Tyndall cone + `KeyF`/`Shift+WASD` + `0x02`/`0x10` bytes `38..39` sync), GPU USCG rhythms on instanced ENC markers, and night emissive buildings/bridges/locks. |
| **8A** | ✅ | M8 Welland Canal | `data-pipeline`, `public`, `docs` | CHS `NONNA-10` 10 m WCS fetcher + optional `CA4*`/`CA5*` S-57 ingest, OSM `seamark:*` markers, `welland` (`1.0"` + 3 × `0.5"` insets) tiles & shorelines, `ontario` (`inset_port-weller`) & `erie` (`inset_port-colborne`) entrance insets/shorelines, `ports.json` spawns, and `DATA_SOURCES.md` attribution. |
| **8B** | ✅ | M8 Welland Canal | `sim-core`, `server` | `'welland'` `LakeId`, `WellandLocksSpec.ts` (Locks 1–8 / 11 chambers), per-chamber `LockSystem` frames + contiguous Flight Lock 4–5–6 gate coupling + proximity active-lock selection, `wire.ts` `welland` `Int16 / 250` elevation scaling, `ontario ↔ welland ↔ erie` portals, berths/contracts, `cleanLockages.welland` & unit tests. |
| **8C** | ✅ | M8 Welland Canal | `client`, `public` | Shared `buildStandardChamberUnit()` + `WellandLocksVisual` in `LockMesh.ts`, generalized `TerrainPoolSplit` + `Ocean.ts` `mode: 3` 9-pool stepped water & chamber cutouts, `LockHud` twin-flight tabs, Welland lift bridges & QEW Skyway in `bridges.json`, and *Seawaymax on the Escarpment* Captain's Challenge. |

---

## v3 — Bridge Immersion, Living Waters & Expanded Fleet Roadmap

```mermaid
flowchart LR
  M9["9. Bridge Helm & Nav Suite (9A-9D)"] --> M10["10. Interactive 3D Pilothouse & Drive-from-the-Helm (10A-10C)"]
  M10 --> CUR["River & Channel Currents"]
  M10 --> ICE["Winter Great Lakes & Icebreaking"]
  M9 --> FLEET["Expanded Fleet Loops (Ferry, Expedition, Tug, Sub)"]
  M10 --> BRG["Interactive Drawbridges & Waterfronts"]
  M9 --> MP["MP Social, Co-op & Leaderboards"]
  M10 --> CTL["Gamepad, Deck Wash & Live Telemetry"]
```

### Milestone Summaries (`9 → 10`)

#### 9. ✅ Bridge Helm & Electronic Navigation Suite (`9A–9D`)
> Module guide: [`packages/client/src/helm/README.md`](../packages/client/src/helm/README.md)

- **Bridge helm console, wing cameras & autopilot (`9A`)**: Headless PD + bounded-integral `HeadingAutopilot` (`packages/sim-core/src/sim/nav/Autopilot.ts`) calibrated across all 11 vessels; collapsible `HelmConsole.ts` (`KeyN`, auto-opening in `bridge` view with automatic red/amber night illumination via `helmTheme.ts`); detented `EngineTelegraph.ts`, `GyroTape.ts`, and interactive `RudderIndicator.ts`; plus Port/Center/Starboard bridge wing camera stations (`1`/`2`/`3` + drag-to-look in `CameraRig.ts`).
- **ECDIS-lite route planner & `TRACK` mode (`9B`)**: Headless `RoutePlanner.ts` (waypoints, XTE/DTW/ETA, channel/contract auto-route, LOS steering), interactive chart route plotting (`ChartOverlay.ts`), `TRACK` autopilot (`Shift+O`), and `SessionStore.ts` route persistence.
- **Marine Radar PPI & ARPA (`9C`)**: Headless `Arpa.ts` (CPA/TCPA/BCR/BCT, guard-ring auto-acquisition) and X-band `RadarPpi.ts` (`Shift+N`, `0.5..16 NM`, `N-UP`/`H-UP`/`C-UP`, `TRUE`/`REL` 3/6/12-min vectors, rotating sweep afterglow, EBL/VRM, sea clutter & gain, cached land/structure/bridge/lock/buoy radar returns, day-green/night-amber phosphor) with procedural bridge CPA double-pip alarm & `ACK`.
- **Depth-sounder echogram & shoal alarm (`9D`)**: Headless `DepthSounderModel.ts` (180-sample `1.0 s` ring buffer, forward-looking `DepthField` bow profile, auto-ranging `30/60/120/300 ft`, UKC shoal alarm FSM) and high-DPI scrolling `DepthSounder.ts` (`Y`) with static draft, dynamic squat keel, alarm floor lines, coupled-barge worst-UKC aggregation, and descending two-tone chime with `ACK`.

#### 10. ⬜ Interactive 3D Pilothouse & Drive-from-the-Helm View (`10A–10C`) — *Next Up*

- **3D pilothouse interiors & vessel-class cabins (`10A`)**: First-person `PilothouseInterior.ts` mounted at `bridgeEye` in `bridge` view (hidden in exterior views to avoid z-fighting and draw cost), panoramic wrap-around window mullions & slanted anti-glare glass, red night chart-lamp / instrument backlight synced to `AtmosphereState.nightFactor`, exterior bridge-wing walkways on Port/Starboard wing stations (`1`/`2`/`3`), and fleet-calibrated cabin archetypes: classic brass-and-oak octagonal laker pilothouse (`SS Edmund Fitzgerald`, `SS Wilfred Sykes`, `SS Badger`), modern panoramic bridge (`MV Paul R. Tregurtha`, `Viking Octantis`), 360°-glass wheelhouse (`Tug Minnesota`, `MV Mackinac Tug`), open bolstered naval helm (`US Navy Mark V SOC`), and conning tower / control-room helm (`USS Silversides`).
- **Animated & raycast-interactive 3D helm controls (`10B`)**: Live-animated 3D spoked/modern helm wheel (or tiller/joystick on tugs & Mark V), detented Engine Order Telegraph / Chadburn (twin-lever split on twin-shaft vessels), bow-thruster lever, overhead horn lanyard, searchlight crank, and autopilot mode switch; direct pointer/touch 3D raycast interaction (`PilothouseInteraction.ts`) to steer, work the telegraph, pull the whistle, and toggle switches directly inside the 3D bridge while preserving drag-to-look on open glass and full keyboard/gamepad parity.
- **Diegetic 3D M9 instruments, wing repeaters & windshield weather (`10C`)**: Live `THREE.CanvasTexture` MFD bridge monitors rendering Milestone 9's `RadarPpi`, `DepthSounder`, and ECDIS mini-chart directly in the 3D console bezel (click-to-focus/popout, zero duplicate sim logic), backlit physical gyrocompass & overhead rudder-angle repeaters, Port/Starboard bridge-wing pelorus & thruster repeater stands, rain/bow-spray droplets on the glass coupled to `WaveSpray`, animated windshield wipers / clear-view spin screen, optional horizon-stabilized head feel, and interior bridge acoustics in `AudioEngine.ts`.

---

### v3 PR Sizing & Implementation Sequence

| PR | Status | Milestone | Packages | Deliverable Summary |
| :-: | :-: | :--- | :--- | :--- |
| **9A** | ✅ | M9 Bridge Helm | `sim-core`, `client` | `Autopilot.ts` (`HeadingAutopilot`, `STBY`/`HDG`/`TRACK`), `HelmConsole.ts` (`KeyN`), `helmTheme.ts`, `EngineTelegraph.ts`, `GyroTape.ts`, `RudderIndicator.ts`, bridge wing camera stations (`1`/`2`/`3` in `CameraRig.ts`), `autopilot.test.ts` & `helm_format.test.ts`. |
| **9B** | ✅ | M9 Bridge Helm | `sim-core`, `client` | `RoutePlanner.ts` (waypoints, XTE/DTW/ETA, channel/contract auto-route, LOS steering), interactive ECDIS-lite route plotting in `ChartOverlay.ts`, `TRACK` autopilot (`Shift+O`), `SessionStore.ts` route persistence & `route_planner.test.ts`. |
| **9C** | ✅ | M9 Bridge Helm | `sim-core`, `client` | `Arpa.ts` (CPA/TCPA/BCR/BCT, guard-ring auto-acquisition), `RadarPpi.ts` (`Shift+N`, `0.5..16 NM`, `N-UP`/`H-UP`/`C-UP`, `TRUE`/`REL` vectors, EBL/VRM, cached radar returns, phosphor modes), CPA double-pip alarm & `arpa.test.ts`. |
| **9D** | ✅ | M9 Bridge Helm | `sim-core`, `client` | `DepthSounderModel.ts` (180-sample ring buffer, bow forecast, auto-ranging `30/60/120/300 ft`, UKC shoal alarm FSM), scrolling `DepthSounder.ts` echogram (`Y`), coupled-barge worst-UKC, descending shoal alarm & `depth_sounder.test.ts`. |
| **10A** | ⬜ | M10 3D Pilothouse | `client` | *Next Up*: `PilothouseInterior.ts` mounted at `bridgeEye` (bridge-only visibility), wrap-around mullions & anti-glare glass, `AtmosphereState.nightFactor` chart/instrument lighting, Port/Starboard wing walkways, and 5 vessel-class cabin archetypes. |
| **10B** | ⬜ | M10 3D Pilothouse | `client` | Animated 3D helm wheel/joystick, detented telegraph (twin-lever split on twin-shaft vessels), thruster lever, horn lanyard, searchlight crank & AP switch; `PilothouseInteraction.ts` raycast controls preserving drag-to-look & keyboard/gamepad parity. |
| **10C** | ⬜ | M10 3D Pilothouse | `client` | Live `THREE.CanvasTexture` MFD screens reusing M9 `RadarPpi`/`DepthSounder`/ECDIS, backlit gyro & overhead rudder repeaters, wing pelorus stands, glass rain/spray droplets, animated wipers / clear-view spin screen, optional horizon stabilization & bridge acoustics. |

---

### Upcoming `v3` Horizon (Post-M10)

- **River & channel currents**: Realistic flow vectors in the Detroit, St. Clair, St. Marys, and Chicago Rivers (and Welland Canal approaches) influencing docking approaches, bridge transits, and tug handling.
- **Winter Great Lakes & icebreaking**: Seasonal brash-ice and cut-track channels (St. Marys River, Whitefish Bay, Straits of Mackinac), ice-resistance hydrodynamics, and icebreaker convoy escort gameplay leveraging **`Tug Minnesota`** (Damen Stan Tug 1907 ICE) and **`Viking Octantis`** (Polar Class 6).
- **Expanded fleet gameplay loops**:
  - **Ferry & expedition schedules**: **`SS Badger`** Ludington ↔ Manitowoc carferry runs (adding a Manitowoc harbor/dock spawn) and **`Viking Octantis`** scenic multi-port expedition itineraries scored on timetable adherence and passenger ride comfort.
  - **Harbor-assist & ship-handling tug jobs**: **`Tug Minnesota`** contracts to put a line on or push a 1,000-footer into tight river berths and turning basins.
  - **Submarine depth & scenarios**: Periscope optics and target/convoy training scenarios for **`USS Silversides (SS-236)`** built around the shipped `KeyV` trim-submergence and Mk 14 torpedo systems.
- **Interactive drawbridges & handcrafted waterfronts**: Horn-triggered bridge openings (`3L-2S` Duluth Aerial Lift Bridge salute, Chicago River bascule bridges, Welland vertical-lift bridges) plus continued handcrafted waterfront detail (Duluth Canal Park & Lift Bridge, Mackinac Island & Straits, Manitowoc, Cleveland, Milwaukee, and Toronto).
- **Multiplayer social & competitive layer**: Shared text chat and bridge-to-bridge callouts, multiplayer tug-assist or co-op convoy contracts, and optional Cloudflare KV-backed Captain's Challenge leaderboards extending `ShareCodec`.
- **Controls, heavy-weather polish & distribution**: Gamepad API / flight-stick / dual-lever throttle-quadrant helm support, green-water deck wash, optional live Great Lakes weather & water-level ingestion from NOAA NDBC buoys & GLCFS, and an optional Tauri desktop wrapper.
