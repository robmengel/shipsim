# Milestone 8 Design: Welland Canal Lock System & Lake Erie ↔ Lake Ontario ENC Corridor

> **Scope:** Implementation-ready architecture for the **43.5 km (27 mi) Fourth Welland Canal**, all **8 locks (11 chambers, including Twinned Flight Locks 4–5–6 and Port Colborne Guard Lock 8)**, and full ENC bathymetry, vector shorelines, breakwaters, and navigation aids covering the entire canal plus both the **Port Weller (Lake Ontario)** and **Port Colborne (Lake Erie)** entrances.
>
> **Core Principle — Zero Reinvention:** Reuse the existing `LockSystem`, `LockPhysics` / `MooringPhysics`, `LockMesh`, `LockHud`, `LakeTransitions`, `PortalHandoffLease`, `Ocean` / `Terrain` pool-split pipeline, and S-57 + raster bathymetry data pipeline already proven for the **Soo Locks** (`soo`) and **Chicago Harbor Lock** (`michigan`), extending them strictly through backward-compatible configuration and generalized multi-chamber frames.

---

## 1. Architectural Invariants & Reuse Matrix

1. **`@shipsim/sim-core` remains 100% headless:** Zero DOM, Three.js, Web Audio, or Node `fs`/`ws` imports (`tests/sim/sim_core_boundary.test.ts`). All geometry, chamber frames, pool elevations, and Seawaymax fit checks live in `packages/sim-core/src/sim/locks/WellandLocksSpec.ts` and execute inside the existing `LockSystem`.
2. **Dedicated 8th Corridor Region (`welland`) + Dual Lake Entrance Insets (`ontario` & `erie`):**
   - Just as `soo` isolates the `6.40 m` (`21 ft`) St. Marys River drop between `superior` and `huron`, a dedicated `'welland'` `LakeId` (`LAKE_ORIGINS.welland = { lat: 43.05, lon: -79.22 }`) isolates the **`99.30 m` (`325.8 ft`)** Niagara Escarpment climb while keeping `ontario` (`74.20 m` IGLD 85) and `erie` (`173.50 m` IGLD 85) untouched on their native flat-lake datums and keeping GPU `float32` ENU coordinates within `±25 km` of origin.
   - Both entrances are built at **`0.5"` (`~15 m × 11 m`)** resolution on **both** sides of each portal (`ontario` ↔ `welland` at Port Weller Harbour; `welland` ↔ `erie` at Port Colborne / Gravelly Bay) with `~1.4 km` spatial hysteresis so transitions never oscillate.
3. **Server-Authoritative Multiplayer Parity & Zero-Breakage Wire Codec:**
   - `@shipsim/server` automatically spawns a 20 Hz `ShardWorker` for `welland` from `LAKE_IDS` and hands off vessels, continuous cargo, hull damage, and active multi-lake contracts across `ontario ↔ welland ↔ erie` via the existing cryptographic `PortalHandoffLease` in `Gateway.ts`.
   - Binary wire frame layouts (`0x02`, `0x10`, `0x13`, `0x15`) keep identical byte lengths and remain 100% backward-compatible on all 7 existing regions.

| Subsystem | Existing Soo / Chicago Implementation | How Welland Reuses It (Zero Reinvention) |
| :--- | :--- | :--- |
| **Lock State Machine & Physics** | `LockSystem.ts`, `LockPhysics.ts`, `MooringPhysics.ts` | Same 8-phase state machine (`idle` → `ready_exit`), 20-point hull fender contact, piston blockage drag, and 4-line mooring solver; adds optional per-chamber `frame`, `negPoolM`/`posPoolM`, and contiguous flight-lock gate coupling. |
| **3D Lock Chambers & Gates** | `LockMesh.ts` (`SooLocksVisual`, `ChicagoLockVisual`) | Extracts shared `buildStandardChamberUnit()` (concrete walls, coping, fenders, stop stripes, bollards, 2-leaf miter gates, signals, turbulent chamber water, mooring lines) and instantiates 11 chambers from `WELLAND_LOCK_SPECS`. |
| **Lock Telemetry HUD** | `LockHud.ts`, `ChartOverlay.ts` | Unchanged HUD & 2D diagram driven by `LockComplexSnapshot`; auto-tracks nearest approaching lock along the canal and exposes West/East twin-lane tabs at Flight Locks 4–6. |
| **Stepped Water & Terrain** | `Ocean.ts` (`setPoolSplit`), `Terrain.ts`, `ShorelineMesh.ts` | Generalizes `TerrainPoolSplit` to `{ evalSurfaceY(east, north) }` and adds `Ocean.ts` `mode: 3` multi-step uniform array + chamber cutouts across all 9 pool levels (`0.0 m .. +99.30 m`). |
| **Bathymetry & ENC Pipeline** | `fetch_bathymetry.py`, `build_tiles.py`, `build_shorelines.py` | Same `int16` `t_r_c.bin` / `inset_*.bin` tiles and `shorelines/<lake>.json` schema, ingesting official **CHS `NONNA-10`** (10 m OGC WCS) + **OSM/OpenSeaMap `seamark:*`** + optional drop-in **CHS S-57 (`CA573010`)**. |
| **Bridges & Coastal Detail** | `Bridges.ts` (`bridges.json`), `build_buildings.py`, `build_surfaces.py`, `build_roads.py` | Adds Welland vertical-lift bridges & QEW Garden City Skyway to `bridges.json`, and adds `welland` + `erie-port-colborne` corridors to Overture chunk builders. |
| **Contracts, Logbook & Challenges** | `ContractGenerator.ts`, `shared/logbook.ts`, `challenges.json` | Unlocks full-Seaway `superior/michigan/huron/erie ↔ welland ↔ ontario` contracts, `cleanLockages.welland` career counter, and a Seawaymax Flight Locks challenge. |

---

## 2. ENC & Hydrographic Data Pipeline (`data-pipeline/`)

### 2.1 Why a 2-Tier Canadian Hydrographic Ingest Is Needed

NOAA Office of Coast Survey S-57 coverage (`US4NY2EE`, `US4NY2FE`, `US4NY2GE`) terminates at `-79.20°W` and does not chart the all-Canadian Welland Canal. Official Canadian S-57 coverage is **CHS ENC `CA573010`** (*Chart 2042 — Welland Canal: St. Catharines to Port Colborne*, 1:7,500), which is commercially licensed, whereas the **Canadian Hydrographic Service NONNA-10** (*NON-NAvigational 10 m Bathymetry*) WCS service is freely accessible under the **Open Government Licence – Canada** (`Fees: NONE, AccessConstraints: NONE`) and contains verified 10 m soundings across Port Weller (`-16.99 m`), the canal reaches & Flight Locks (`-12.46 m`), the Welland By-Pass (`-11.69 m`), and Port Colborne (`-11.85 m`), all referenced directly to **local reach Chart Datum (`0.0 m` = local pool surface)**.

To avoid reinventing any runtime loader or file format, `data-pipeline/` compiles Canadian hydrography into the **exact same `public/data/bathymetry/<lake>/` and `public/data/shorelines/<lake>.json` artifacts**:

1. **Tier A — Default Open Pipeline (Automated, Redistributable):**
   - **Bathymetry (`fetch_bathymetry.py` + `build_tiles.py`)**:
     - Query CHS `NONNA-10` GeoTIFF subsets via OGC WCS 2.0.1 (`https://nonna-geoserver.data.chs-shc.ca/geoserver/wcs?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=nonna__NONNA%2010%20Coverage&format=image/tiff`), cached in `data-pipeline/raw/nonna/` alongside NOAA NCEI `ontario_lld` and `erie_lld` outer-lake grids.
     - Blend `NONNA-10` 10 m soundings over upsampled NOAA `ontario_lld` / `erie_lld`, enforce the St. Lawrence Seaway Management Corporation (SLSMC) **`8.23 m` (`27.0 ft`) guaranteed dredged fairway** along the canal centerline via `carve_channel_polyline()`, and stamp clean **`9.14 m` (`30.0 ft`) sill slots** through all 11 lock chambers (`stamp_welland_lock_slots()`, mirroring `stamp_soo_lock_complex` and `stamp_chicago_lock_slot`).
     - Apply 30 m **Copernicus GLO-30 DEM** (`apply_copernicus_dem`) on dry land cells (`elev >= 0`), subtracting the **local stepped IGLD 85 pool datum** (`74.20 m + poolSurfaceY(lat, lon)`) so dry canal banks sit at consistent `2.5–4.0 m` freeboard above each reach while the Niagara Escarpment rises authentically across St. Catharines and Thorold.
   - **Vector Shorelines, Breakwaters & `seamark:*` Navigation Aids (`build_shorelines.py`)**:
     - Extend `_fetch_osm_map_box()` / `_fetch_osm_box()` to extract `waterway=canal` / `natural=water` polygons, `man_made=breakwater|pier|quay` harbor structures (excluding `water_mask_exclude` polygons around the 8 engineered 3D lock complexes, exactly like `soo` lines 236–255), and **OpenStreetMap / OpenSeaMap `seamark:*` nodes** (`seamark:type` ∈ `buoy_lateral`, `beacon_lateral`, `light_minor`, `light_major`, `buoy_safe_water`, `buoy_cardinal`), mapping `seamark:buoy_lateral:colour`, `seamark:light:colour`, `seamark:light:character`, and `seamark:light:period` directly to `EncNavMarker` (`kind`, `color`, `lit`, `lightColor`, `shape`, `rhythm`, `period`).

2. **Tier B — Optional Drop-In CHS S-57 Override (`ENC_ROOT/CA573010/CA573010.000`):**
   - Widen scale-band detection in `enc_config.py`, `build_tiles.py` (`apply_enc_chart_data`), and `build_shorelines.py` (`_extract_enc_box`, `_extract_enc_markers`) from `"US4"` / `"US5"` to `("US4", "CA4")` / `("US5", "CA5")`.
   - Whenever `CA573010.000` (or `CA4*`/`CA5*` cells for Port Weller / Port Colborne) is present in `data-pipeline/raw/enc/ENC_ROOT/`, `pyogrio` automatically overlays authoritative S-57 `DEPARE`, `DRGARE`, `SOUNDG`, `LNDARE`, `SLCONS`, `BOYLAT`, `BCNLAT`, and `LIGHTS` over Tier A with zero manual conversion.

### 2.2 Spatial Extents: Canal Corridor + Lake Ontario & Lake Erie Entrances

| Target Region | Grid / Inset Spec | Geographic Bounds `(south..north, west..east)` | Coverage & Purpose |
| :--- | :--- | :--- | :--- |
| **`welland`** *(new 8th `LakeId`)* | Base `1.0"` (`~30 × 22 m`) + 3 × `0.5"` (`~15 × 11 m`) insets | `42.830°N .. 43.280°N`, `-79.310°W .. -79.150°W` | Full 43.5 km canal + 4 km offshore into Lake Ontario (Port Weller) & Lake Erie (Port Colborne):<br>• `inset_welland-north` (`43.145°..43.260°N`): Port Weller outer piers & Locks 1–3<br>• `inset_welland-escarpment` (`43.105°..43.148°N`): Twin Flight Locks 4–5–6, Lock 7 & Thorold<br>• `inset_welland-south` (`42.845°..43.040°N`): Welland By-Pass, Ramey's Bend, Lock 8 & Port Colborne |
| **`ontario`** *(entrance update)* | `inset_port-weller` (`factor: 6` → `0.5"`) + `ontario-welland` shoreline box | `43.210°N .. 43.265°N`, `-79.245°W .. -79.195°W` | 2 km Port Weller East & West rubble-mound breakwaters, outer entrance range lights, dredged `8.23–9.14 m` approach fairway up to Lock 1 lower guide wall, overlapping `welland` portal. |
| **`erie`** *(entrance update)* | `inset_port-colborne` (`factor: 6` → `0.5"`) + `erie-port-colborne` shoreline/Overture box | `42.840°N .. 42.900°N`, `-79.280°W .. -79.225°W` | Gravelly Bay outer West & East breakwaters, Port Colborne Harbour inner channel (`8.23–9.14 m`), grain elevator slip, up to Guard Lock 8 south approach, overlapping `welland` portal. |

Update [`docs/DATA_SOURCES.md`](../DATA_SOURCES.md) to document **CHS NONNA-10** (Open Government Licence – Canada attribution) alongside NOAA NCEI, NOAA S-57 ENCs, Copernicus GLO-30, Overture Maps, and OpenStreetMap (ODbL).

---

## 3. Stepped Elevation Profile & Chamber Catalog (`WellandLocksSpec.ts`)

### 3.1 Downbound (`+s`) Sign Convention — Exact Parity with `SooLocksSpec`

On the St. Lawrence Seaway, **Upbound** means sailing **South** (Lake Ontario → Lake Erie, climbing `+99.30 m`) and **Downbound** means sailing **North** (Lake Erie → Lake Ontario, descending `99.30 m`).

By orienting every Welland lock's `+s` axis **Northbound (Downbound, toward Lake Ontario)** (`headingDeg ∈ [344°, 012°]`):
- **`-s` (South)** is always the **higher water pool (`negPoolM`)**, and **`+s` (North)** is always the **lower water pool (`posPoolM`)**—matching `SooLocksSpec` (`westPoolM = +6.40 m > eastPoolM = 0.0 m`)!
- `direction === 'downbound'` (`-s → +s`) is literally **DOWNBOUND (Erie → Ontario)** (`posDirLabel: 'DOWNBOUND'`).
- `direction === 'upbound'` (`+s → -s`) is literally **UPBOUND (Ontario → Erie)** (`negDirLabel: 'UPBOUND'`).
- Every closed miter gate points upstream toward `-s` (South, higher head), reusing `SooLocksVisual`'s exact miter-gate hinge angles without sign inversions.

### 3.2 All 8 Locks (`11` Interactive Chambers)

Local vertical datum in `welland`: **`0.00 m` = Lake Ontario LWD (`74.20 m` IGLD 85)**; **`+99.30 m` = Lake Erie LWD (`173.50 m` IGLD 85)**. Standard Seawaymax dimensions on Locks 1–7: **`233.48 m × 24.38 m` (`766 × 80 ft`)**, sill depth **`9.14 m` (`30.0 ft`)**, max permitted vessel **`225.55 m × 23.77 m` (`740 × 78 ft`)**.

| `LockId` | Name & Location | Approx. Center `(lat, lon)` | Downbound `hdg°` | `Len × Wid` (m) | Upper `-s` → Lower `+s` Pool (m above Ont. LWD) | Lift | Notes |
| :--- | :--- | :---: | :-: | :-: | :-: | :-: | :--- |
| `welland-1` | **Lock 1** (Port Weller) | `43.2174°N, -79.2134°W` | `344.3°` | `233.5 × 24.38` | `+14.20 → 0.00 m` | `14.2 m` (46.6 ft) | Lake Ontario entrance lock (`28 s` sim transfer). |
| `welland-2` | **Lock 2** (St. Catharines N) | `43.1929°N, -79.2020°W` | `338.5°` | `233.5 × 24.38` | `+28.40 → +14.20 m` | `14.2 m` (46.6 ft) | North of QEW Garden City Skyway. |
| `welland-3` | **Lock 3** (St. Catharines Viewing Ctr) | `43.1551°N, -79.1930°W` | `358.0°` | `233.5 × 24.38` | `+42.60 → +28.40 m` | `14.2 m` (46.6 ft) | Welland Canal Centre observation deck landmark. |
| `welland-4w` / `welland-4e` | **Twin Flight Lock 4 (W / E)** (Thorold) | `43.1342°N, -79.1922°W` | `359.2°` | `233.5 × 24.38` (`t = ∓15.2 m`) | `+56.80 → +42.60 m` | `14.2 m` (46.6 ft) | Lower step of contiguous 3-stage Twin Flight; `W` = upbound, `E` = downbound (`6 m` center pier). |
| `welland-5w` / `welland-5e` | **Twin Flight Lock 5 (W / E)** (Thorold) | `43.1321°N, -79.1922°W` | `359.2°` | `233.5 × 24.38` (`t = ∓15.2 m`) | `+71.00 → +56.80 m` | `14.2 m` (46.6 ft) | Middle step of Twin Flight; shares north gate with Lock 4 & south gate with Lock 6. |
| `welland-6w` / `welland-6e` | **Twin Flight Lock 6 (W / E)** (Thorold) | `43.1300°N, -79.1922°W` | `359.2°` | `233.5 × 24.38` (`t = ∓15.2 m`) | `+85.20 → +71.00 m` | `14.2 m` (46.6 ft) | Upper step of Twin Flight onto short Thorold pool below Lock 7. |
| `welland-7` | **Lock 7** (Thorold Summit) | `43.1224°N, -79.1931°W` | `002.5°` | `233.5 × 24.38` | `+99.00 → +85.20 m` | `13.8 m` (45.3 ft) | Final Niagara Escarpment lift onto the 26 km summit reach / Welland By-Pass. |
| `welland-8` | **Guard Lock 8** (Port Colborne) | `42.8862°N, -79.2488°W` | `011.5°` | **`420.6 × 24.38`** | `+99.30 → +99.00 m` | `0.30 m` (1.0 ft) | `1,380 × 80 ft` Lake Erie control/guard lock (`maxVesselLengthM: 365`, `maxVesselBeamM: 23.77`, `14 s` sim transfer). |

### 3.3 Fleet Compatibility (Authentic Seawaymax Rules)

- **Permitted (`fits: true`)**:
  - `SS Edmund Fitzgerald` (`222.2 × 22.86 m` / `729 × 75 ft`) — **true 1958 Seawaymax flagship** with just `0.76 m` (`2.5 ft`) wall clearance per side!
  - `SS Wilfred Sykes` (`206.65 × 21.34 m` / `678 × 70 ft`)
  - `MV Huron Carrier` (`152.4 × 17.1 m` / `500 × 56 ft`)
  - `ITB / ATB / Hawser Tug-Barge` (`~172 × 20.1 m` combined span)
  - `MV Clair Runner` (`61.0 × 12.8 m`), `Great Lakes Tug` (`38.1 × 11.6 m`), `US Navy Mark V SOC` (`25.0 × 5.33 m`)
- **Rejected (`fits: false`)**:
  - `MV Paul R. Tregurtha` (`308.91 × 32.0 m` / `1,013.5 × 105 ft`) — authentically "captive to the Upper Lakes", blocked by `LockSystem.vesselFits()` (`Length 1014 ft > Lock 1 max 766 ft`, `Beam 105 ft > 80 ft`).

---

## 4. Minimal `LockSystem` Extensions (`packages/sim-core/src/sim/locks/`)

Rather than creating a separate `WellandLockSystem`, extend `LockChamberSpec` and `LockComplexConfig` in `SooLocksSpec.ts` + `LockSystem.ts` with backward-compatible optional fields:

```ts
export interface LockChamberSpec {
  id: LockId;
  name: string;
  lengthM: number;
  widthM: number;
  sillDepthM: number;
  tCenterM: number;
  stopMarginM: number;
  maxVesselLengthM: number;
  maxVesselBeamM: number;
  /** Optional per-chamber geographic frame for multi-reach staircases (defaults to LockComplexConfig). */
  frame?: LockFrame;
  /** Optional per-chamber -s (upper/south) and +s (lower/north) pool elevations (m). */
  negPoolM?: number;
  posPoolM?: number;
  /** Optional per-chamber bollard coping elevation Y (m) and transfer timing override (s). */
  bollardY?: number;
  transferDurationS?: number;
  /** Contiguous flight-lock neighbors (-s upper neighbor, +s lower neighbor) sharing intermediate gates. */
  flightUpperId?: LockId;
  flightLowerId?: LockId;
  /** Sibling parallel chamber IDs shown as selectable tabs in LockHud when this chamber is active (e.g. ['welland-4w', 'welland-4e']). */
  parallelGroupIds?: readonly LockId[];
}
```

### Key `LockSystem` Generalizations (Zero Regression on `soo` & `chicago`)

1. **Per-Chamber Coordinate Transforms (`chamberFrame(ch)`)**:
   - `LockSystem` resolves `const frame = ch.spec.frame ?? this.config;` for `worldToLockWithFrame`, `lockToWorldWithFrame`, `buildDynamicGateWallsForConfig` (storing `frame` on `WallSegment` or emitting world-frame wall segments when multi-frame), `computeLockWallForces`, `computeClearance`, and `rebuildMooringLines`.
   - `negPool(ch) = ch.spec.negPoolM ?? this.config.westPoolM` and `posPool(ch) = ch.spec.posPoolM ?? this.config.eastPoolM`.
2. **Contiguous Flight-Lock Handoff (`4W ↔ 5W ↔ 6W` & `6E ↔ 5E ↔ 4E`)**:
   - When a vessel moors and begins `transferring` **upbound** (`+s → -s`) in `welland-4w` (rising `+42.6 → +56.8 m`), `LockSystem` automatically pre-equalizes unowned `flightUpperId` (`welland-5w`) to `+56.8 m` with its south gate closed (`westGateOpen = 0`), so when `welland-4w` enters `opening_exit`, **both** `welland-4w.westGateOpen` and `welland-5w.eastGateOpen` (the shared intermediate miter gate) open synchronously into `ready_enter` on `welland-5w`!
   - Symmetrically, **downbound** (`-s → +s`) in `welland-6e` (`+85.2 → +71.0 m`) pre-equalizes `flightLowerId` (`welland-5e`) to `+71.0 m` and opens their shared gate into `welland-5e`, then `welland-4e`.
3. **Automatic Proximity Chamber Selection (`updateAutoActiveChamber`)**:
   - On `complexId === 'welland'`, whenever an actor is not moored in a chamber and holds no non-idle lock reservation, `actorActiveLock` automatically updates to the nearest chamber ahead/adjacent (`distToLockM`), preferring the **West lane (`4W/5W/6W`)** when heading southward (upbound) and the **East lane (`4E/5E/6E`)** when heading northward (downbound).
   - `LockComplexSnapshot` populates `title` (`ch.spec.name`), `originEast/North/HeadingDeg`, `westPoolM: negPool(ch)`, `eastPoolM: posPool(ch)`, and filters `locks` in `LockHud` tabs to `ch.spec.parallelGroupIds` (showing `4W · UPBOUND` / `4E · DOWNBOUND` tabs at the Flight Locks, and single-chamber view at Locks 1, 2, 3, 7, 8), requiring **zero structural rewrite of `LockHud.ts`**.

---

## 5. Binary Wire Protocol & Inter-Lake Portals

### 5.1 Backward-Compatible Wire Extensions (`packages/sim-core/src/protocol/wire.ts`)

1. **`LAKE_IDS`**: Append `'welland'` at index `7` (`0..7` fits inside the existing 4-bit `lakeWeather & 0x0f` nibble in `0x13` and `uint8` in `0x10` / `0x15`).
2. **`WIRE_LOCK_IDS`**: Append the 11 Welland chamber IDs after `'chicago'`:
   ```ts
   export const WIRE_LOCK_IDS: readonly LockId[] = [
     'poe', 'macarthur', 'chicago',
     'welland-1', 'welland-2', 'welland-3',
     'welland-4w', 'welland-4e', 'welland-5w', 'welland-5e', 'welland-6w', 'welland-6e',
     'welland-7', 'welland-8',
   ]; // 14 IDs -> 1-based codes 1..14 fit inside 4-bit activeLockCode (0..15) in 0x13 byte 12!
   ```
3. **`Int16` Elevation Scaling for `99.3 m` Vertical Span (`0x10` & `0x13`)**:
   - Existing `Int16 / 1000` (`±32.767 m`) cannot represent `+99.30 m`. Because both `0x10 OP_LOCAL_SNAPSHOT` (byte 1) and `0x13 OP_ENV_LOCK_STATE` (byte 1 low nibble) carry `lake` in their header before any vessel or chamber records, define:
     ```ts
     const elevScale = lake === 'welland' ? 250 : 1000; // 4 mm precision, ±131.068 m range on welland
     ```
   - All 7 existing regions retain bit-for-bit identical `1 mm` wire encoding (`elevScale = 1000`), while `welland` spans `-131 m .. +131 m` at `4 mm` precision with **zero packet byte-length changes**.

### 5.2 Seamless Inter-Lake Portals (`LakeTransitions.ts`)

| Transition | Trigger Threshold in `checkLakeTransition()` | Hysteresis Margin | Datum Reprojection |
| :--- | :--- | :---: | :--- |
| **`ontario` → `welland`** | `lat <= 43.242 && lon >= -79.235 && lon <= -79.200` *(entering Port Weller outer piers)* | `~1.45 km` | Both on Lake Ontario LWD (`0.0 m = 74.20 m` IGLD 85) → `surfaceY = 0.0 m`. |
| **`welland` → `ontario`** | `lat >= 43.255 && lon >= -79.245 && lon <= -79.195` *(clearing Port Weller breakwaters)* | `~1.45 km` | Both on Lake Ontario LWD (`0.0 m`). |
| **`erie` → `welland`** | `lat >= 42.868 && lon >= -79.270 && lon <= -79.235` *(entering Port Colborne breakwaters)* | `~1.45 km` | Erie `0.0 m` (`173.50 m` IGLD 85) maps automatically to `welland` upper pool `surfaceY = +99.30 m` via `LockSystem.queryWater()`. |
| **`welland` → `erie`** | `lat <= 42.855 && lon >= -79.275 && lon <= -79.230` *(clearing Gravelly Bay outer breakwaters)* | `~1.45 km` | `welland` `+99.30 m` returns cleanly to Erie `surfaceY = 0.0 m`. |

This completes the **entire Great Lakes–St. Lawrence navigation graph**:
`superior ↔ soo ↔ huron (↔ michigan) ↔ stclair ↔ erie ↔ welland ↔ ontario`.

---

## 6. 3D Rendering: Stepped Water, Escarpment Terrain, Chambers & Bridges (`@shipsim/client`)

1. **9-Pool Water & Terrain Generalization (`Ocean.ts`, `Terrain.ts`, `ShorelineMesh.ts`)**:
   - Replace `TerrainPoolSplit { axisE, axisN, upperElevM }` with `TerrainPoolSplit { evalSurfaceY: (east: number, north: number) => number }`, backed directly by `WELLAND_LOCK_CONFIG.queryWorldPoolSurfaceY` on `welland` and `SOO_LOCK_CONFIG` on `soo`. `ShorelineSurfaces`, `ShorelineBuildings`, and `ShorelineRoads` drape automatically via `TerrainDraper` + `canal_pool_lift` in `data-pipeline`.
   - In `Ocean.ts`, add `mode: 3` with compact uniform arrays `uWellandSteps[8]` (`originE, originN, axisE, axisN` + `upperDeltaM` smoothstep across each lock center) and `uChamberCutouts[11]` (discarding ocean fragments inside the 11 chamber boxes so `WellandLocksVisual`'s animated chamber water planes render without Z-fighting).
2. **Shared Procedural Chamber Builder (`LockMesh.ts`)**:
   - Factor common chamber geometry (concrete walls, coping slabs, rubber fenders, yellow stop stripes, cast-iron bollards, 2-leaf miter gates, signal posts, and world-space mooring lines) out of `SooLocksVisual` / `ChicagoLockVisual` into `buildStandardChamberUnit()`.
   - `WellandLocksVisual` loops over `WELLAND_LOCK_SPECS` to build Locks 1, 2, 3, 7, and 8 (including stepped approach guide walls & bullnose beacons), builds the monumental **3-step Twin Flight Locks 4–5–6 concrete staircase & center promenade at Thorold**, and adds the **Lock 3 St. Catharines Viewing Deck** landmark.
3. **Welland Canal Bridges (`render/landmarks/bridges.json`)**:
   - Reuse existing `Bridges.ts` `'vertical-lift'` and `'concrete-arch'` builders (offset by local reach `poolSurfaceY` so bridge piers and `36.6 m / 120 ft` Seaway air-draft clearances sit above each stepped reach):
     - **Bridge 1 (Lakeshore Rd, Port Weller)** — bascule/lift bridge north of Lock 1
     - **Garden City Skyway (QEW High-Level Viaduct, St. Catharines)** — `36.6 m` fixed highway viaduct between Locks 2 & 3
     - **Bridge 4 (Queenston St / Homer)** & **Bridge 11 (Allanburg Hwy 20 Vertical-Lift Bridge)**
     - **Bridge 19 (Main St) & Bridge 21 (Clarence St, Port Colborne)** — iconic counterweighted vertical-lift towers flanking Guard Lock 8 *(Thorold & Townline road/rail tunnels run beneath the canal bed)*.

---

## 7. Gameplay Loop Integration (Berths, Contracts, Logbook, Challenges & NPCs)

- **New Berths & Spawns (`Ports.ts`, `build_ports.py`)**:
  - Spawns: `ontario-port-weller-outer`, `welland-port-weller-approach` (North / Lock 1), `welland-flight-locks-thorold` (below Lock 4), `welland-bypass-allanburg`, `welland-port-colborne-lock8`, and `erie-port-colborne-outer`.
  - Berths: **`port-colborne-grain`** (*Port Colborne Grain / Maple Leaf Elevator Quay*, `230 × 9 m`, `8.6 m` depth, loads/unloads `grain`, `surfaceYM: 99.30` in `welland` / `0.0` in `erie`) and **`welland-wharf-10-thorold`** (*Thorold Industrial Dock above Lock 7*, `230 × 9 m`, `8.5 m` depth, `surfaceYM: 99.00`, unloads `coal, limestone, salt`).
- **Full-Seaway Multi-Lake Contracts (`ContractGenerator.ts`)**:
  - Extend `requiresLockage` union to `('soo' | 'chicago' | 'welland')[]` (restricted to Seawaymax-eligible vessels `maxLoaM <= 225.5` so `paul-r-tregurtha` is never offered Welland contracts) and add templates such as *Duluth / Superior Grain → Toronto Harbour* (`['soo', 'welland']`), *Toledo Coal → Toronto Redpath* (`['welland']`), and *Port Colborne Grain Shuttle → Kingston / Toronto*.
- **Captain's Log (`shared/logbook.ts`, `LogTracker.ts`, `LogbookModal.ts`)**:
  - Add `welland: number` to `cleanLockages` (with backward-compatible `nonNegInt(cl.welland)` default `0` and CRDT max-register merge).
- **Captain's Challenge (`public/data/challenges.json`)**:
  - Add **`welland-fitzgerald-flight-descent`** (*"Seawaymax on the Escarpment"* — `SS Edmund Fitzgerald` downbound through Twin Flight Locks `6E → 5E → 4E` in brisk Niagara crosswinds with `2.5 ft` side clearance).
- **NPC Canal Traffic (`NpcRoutes.ts`)**:
  - Seawaymax-sized NPC freighters (`wilfred-sykes`, `huron-carrier`, `clair-runner`) patrol the Port Weller approach, summit Welland By-Pass, and Port Colborne approach while keeping clear of active lock sills.

---

## 8. Focused PR Implementation Plan (`8A → 8C`)

| PR | Packages | Deliverable Summary |
| :-: | :--- | :--- |
| **8A** | `data-pipeline`, `public`, `docs` | CHS `NONNA-10` WCS fetcher + optional `CA4*`/`CA5*` S-57 ingest, OSM `seamark:*` buoy/beacon extractor, `welland` `1.0"` + 3 × `0.5"` bathymetry tiles & shorelines, `ontario` (`inset_port-weller`) and `erie` (`inset_port-colborne`) entrance insets/shorelines, Overture `welland` + `erie-port-colborne` surfaces/buildings/roads, and `DATA_SOURCES.md` attribution. |
| **8B** | `sim-core`, `server` | `'welland'` `LakeId` & `LAKE_ORIGINS`, `WellandLocksSpec.ts` (11 chambers across Locks 1–8), generalized per-chamber `LockSystem` frames + contiguous Flight Lock 4–5–6 gate coupling + proximity active-lock tracking, `wire.ts` (`LAKE_IDS`, `WIRE_LOCK_IDS`, `welland` `Int16 / 250` elevation scaling), `LakeTransitions.ts` (`ontario ↔ welland ↔ erie`), new spawns/berths, Seawaymax multi-lake contracts, `cleanLockages.welland`, and `tests/sim/welland_locks.test.ts`. |
| **8C** | `client`, `public` | Shared `buildStandardChamberUnit()` + `WellandLocksVisual` (Locks 1–8, Thorold Twin Flight staircase, Lock 3 Viewing Centre) in `LockMesh.ts`, generalized `TerrainPoolSplit` & `Ocean.ts` `mode: 3` 9-pool water shader + chamber cutouts, `LockHud` twin-flight tab support, Welland lift bridges & QEW Skyway in `bridges.json`, `ChartOverlay` multi-lock rendering, and the *Seawaymax on the Escarpment* Captain's Challenge. |
