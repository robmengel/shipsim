# Bridge Helm & Electronic Navigation (`v3`, Slices `9A`–`9B`)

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

## Planned (`9C`–`9E`)
- `9C`: Marine Radar & ARPA PPI display (land returns, sea clutter, CPA/TCPA).
- `9D`: Depth-sounder echogram & UKC shoal alarm.
- `9E`: Automated VHF marine radio & Great Lakes security calls.
