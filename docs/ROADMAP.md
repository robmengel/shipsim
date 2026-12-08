# Roadmap

## v1 build order
1. ✅ **Drive a ship** — MMG 3DOF model, 200 ft test boat, flat water, cameras, HUD, worker sim.
2. ✅ **Lake St. Clair bathymetry** — NOAA NCEI depth tiles, 3D shoreline & shoal-tinted water, 2D nautical chart minimap, shallow-water derivatives, Barrass squat, grounding, hull damage & flooding.
3. ✅ **Waves, seakeeping & hull breakup** — 500 ft freighter (`MV Huron Carrier`), Froude hull-speed drag, 16-component JONSWAP waves (CPU + GPU whitecaps), 11-station strip seakeeping, windage, hogging/sagging/slamming stress & midship breakup.
4. ✅ **Tug-barge units** — ITB rigid notch, ATB pinned notch with free pitch & pin limits, hawser tow with catenary/snap parting, elevated-tower tug & notched barge 3D models, 3D tow wire, and coupling HUD/chart.
5. ✅ **All 7 Great Lakes, 1,000-footer & Soo Locks** — `MV Paul R. Tregurtha` (1,013.5 ft), `SS Edmund Fitzgerald` (729 ft), all 7 regions (`stclair`, `soo`, `erie`, `huron`, `michigan`, `superior`, `ontario`) with seamless inter-lake transitions, Poe & MacArthur Locks (21 ft lift/drop, miter gates, mooring), and major bridges.
6. ✅ **Smart weather, wakes & coastal detail** — `Smart Random (Auto)` with per-lake fetch/depth wave caps and 0–4 ft sheltered rivers/breakwalls; Kelvin/Mach vessel wakes, prop wash, bow-thruster lateral jets, and planing-hull hydrodynamics; Copernicus DEM terrain, ENC shoreline clipping, 13-class Overture ground surfaces, roads, and buildings; autonomous NPC fleet traffic and session persistence.

## v1 — Driving ships (Implemented)
- **Ports & channels**: 30+ spawns across Duluth-Superior, Two Harbors, Thunder Bay, Marquette, Sault Ste. Marie (Soo Locks), Mackinac/Straits, Chicago, Calumet, Gary/Indiana Harbor, Milwaukee, Detroit/Windsor, Toledo, Cleveland, Buffalo, Toronto, Port Weller, and Kingston.
- **Fleet**: 1,000-ft laker (`MV Paul R. Tregurtha`), 729-ft classic laker (`SS Edmund Fitzgerald`), 500-ft self-unloader (`MV Huron Carrier`), 200-ft coastal boat (`MV Clair Runner`), plus ITB, ATB, and hawser tug-barge units; autonomous NPC traffic with COLREGs CPA and vessel-to-vessel collisions.
- **Hydrodynamics & wakes**: MMG 3DOF maneuvering, shallow-water effects, Barrass squat, 11-station strip seakeeping, hull-girder fatigue/breakup, cargo load conditions (`ballast`/`loaded`/`heavy`), seasonal water-level offsets (`LWD`), Kelvin/Mach wakes, bow-thruster lateral jets, inter-vessel wake wash, and planing-hull support.
- **Weather**: `Smart Random (Auto)` + 5 selectable presets (`Calm` → `Extreme Storm`) with lake-specific fetch/depth caps (e.g., Lake St. Clair ≤ 6 ft) and 0–4 ft river/breakwall sheltering.
- **Controls & UI**: Keyboard/touch controls, HUD, 2D nautical chart minimap, lock clearance HUD, chase/bridge cameras, and `localStorage` session persistence.

## v1.5 — Helm & instruments
- Depth sounder, radar/ARPA, ECDIS-lite, AIS targets, VHF.
- Dedicated fast planing-hull craft definitions (patrol boat, pilot boat, runabout).

## Future
- Better graphics: bow spray / green water, icebreaking / winter season, night lighting & navigation lights.
- Cargo missions (taconite, coal, grain, stone, salt) and port docking/unloading objectives.
- Live weather from NOAA buoys / GLCFS. Optional desktop build via Tauri.
