# Bridge Helm & Electronic Navigation (`v3`, Slices `9A`–`9E`)

Modular bridge helm controls and electronic navigation instruments mounted over the simulation HUD.

## Shipped (`9A`)
- `@shipsim/sim-core` `HeadingAutopilot` (`packages/sim-core/src/sim/nav/Autopilot.ts`): headless PD + bounded-integral `STBY` / `HDG` / `TRACK` autopilot calibrated across all 11 fleet vessels.
- `HelmConsole.ts`: collapsible bridge deck (`KeyN` / `HELM` button), auto-opening in `bridge` view, with automatic red/amber night illumination coupled to M7 `AtmosphereState`.
- `helmTheme.ts`: pure day/night palette blending helper (`auto` / `day` / `night`).
- `controls/EngineTelegraph.ts`: detented Great Lakes Engine Order Telegraph with draggable lever and single/twin-shaft RPM readout.
- `instruments/GyroTape.ts`: high-DPI gyrocompass repeater tape with COG caret, AP heading bug, and ROT bar.
- `instruments/RudderIndicator.ts`: high-DPI semi-circular Rudder Angle Indicator with interactive drag steering and `MID` control.

## Shipped (`9B`)
- `@shipsim/sim-core` `RoutePlanner` (`packages/sim-core/src/sim/nav/RoutePlanner.ts`): headless waypoint list, XTE/DTW/ETA metrics, channel auto-route builder, and LOS steering target.
- `ChartOverlay.ts`: interactive ECDIS-lite route plotting (`Plot` mode, click to add, drag to move, right-click to remove), `Route` sidebar tab, 1-click channel/contract auto-route, XTE corridor & active LOS steering vector.
- `HelmConsole.ts` / `Hud.ts` / `Controls.ts`: `TRACK` autopilot mode (`Shift+O`), live route bar, and `SessionStore.ts` route persistence.

## Shipped (`9C`)
- `@shipsim/sim-core` `Arpa.ts` (`packages/sim-core/src/sim/nav/Arpa.ts`): headless CPA/TCPA/BCR/BCT collision-avoidance math, guard-ring auto-acquisition, and `world.vessels` + `world.aisContacts` deduplication.
- `instruments/RadarPpi.ts`: X-band PPI canvas (`0.5..16 NM`, `N-UP`/`H-UP`/`C-UP`, `TRUE`/`REL` 3/6/12-min vectors, rotating sweep afterglow, EBL/VRM hover cursor, sea clutter & gain controls) with cached offscreen land/structure/bridge/lock/buoy radar returns and day-green / night-amber phosphor modes.
- `HelmConsole.ts` / `Hud.ts` / `AudioEngine.ts`: clickable `HELM` / `RADAR` tabs (`Shift+N`), danger badge & procedural bridge CPA double-pip alarm with `ACK` silencing.

## Shipped (`9D`)
- `@shipsim/sim-core` `DepthSounderModel.ts` (`packages/sim-core/src/sim/nav/DepthSounderModel.ts`): headless 180-sample sim-time ring buffer (`1.0 s` cadence), forward-looking `DepthField` bow profile, auto-ranging scales (`30/60/120/300 ft` with downward hysteresis), and UKC shoal alarm FSM (`clear` / `caution` / `alarm` / `grounded`).
- `instruments/DepthSounder.ts`: high-DPI scrolling echogram canvas (78% seabed history, 22% ahead-of-bow forecast) with static draft, dynamic squat keel, and UKC alarm floor lines, `DEPTH` / `UKC` / `DRAFT` / `SQUAT` / `AHEAD MIN` telemetry, and `RNG` / `ALM ±` / `ACK` / `CLR` controls.
- `HelmConsole.ts` / `Hud.ts` / `AudioEngine.ts`: clickable `DEPTH` tab (`Y`), shoal alarm badge, coupled-barge worst-UKC aggregation, and descending two-tone chime with `ACK` silencing.

## Shipped (`9E`)
- `@shipsim/sim-core` `VhfRadioModel.ts` (`packages/sim-core/src/sim/nav/VhfRadioModel.ts`): headless automated Great Lakes VHF marine radio covering 31 Calling-In Points, bridges, straits, and harbors across all 8 regions, lock phase/fit calls, ARPA Ch 13 passing arrangements, harbor dockmaster calls, grounding Pan-Pan, fog/gale advisories, `SimEvent` integration, dual-watch filtering, and manual PTT transmits.
- `instruments/VhfRadio.ts`: channel LCD with `DW` / `RX` / `TX` indicators, nearest CIP readout, scrollable transcript log, 6-channel keypad (`CH 16/13/14/12/10/WX`), `DW` / `SQL` / `CLR`, and 2×2 quick-transmit PTT buttons.
- `HelmConsole.ts` / `Hud.ts` / `AudioEngine.ts`: clickable `VHF` tab (`Shift+V`), unread/urgent badges, clickable top-center live VHF caption pill, procedural squelch burst with roger/DSC/distress cues, and log preservation across seamless inter-lake transitions.

## Shipped — 3D Pilothouse (`10A`–`10C`)
- `10A` (`pilothouseSpec.ts`, `PilothouseInterior.ts`): vessel-class 3D cabins across 5 archetypes (`classic_laker`, `modern_panoramic`, `tug_360`, `naval_open`, `conning_tower`), bridge wing walkways, pelorus stands, eye-clearance alignment, and red night chart-lamp illumination.
- `10B` (`pilothouseControls.ts`, `PilothouseInteraction.ts`): animated & raycast-interactive helm wheel / tiller, single/twin engine-order telegraph, bow-thruster lever, whistle lanyard, searchlight crank, and autopilot mode switch preserving drag-to-look over open glazing.
- `10C` (`pilothouseWeather.ts`, `PilothouseDisplays.ts`): diegetic 3D M9 `CanvasTexture` MFDs (Radar/ARPA, Depth Sounder, ECDIS chart, VHF LCD), gyrocompass card, overhead rudder repeater, bridge-wing pelorus repeaters, windshield spray/droplets with animated dual wipers or Kent Clear-View Spin Screen (`classic_laker`), wiper switch, horizon pitch stabilization (`STAB`), and bridge acoustics (cabin ambient hum, wiper swish, detent clicks).
