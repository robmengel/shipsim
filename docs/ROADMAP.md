# Roadmap

## v1 build order
1. ✅ **Drive a ship** — MMG 3DOF model, 200 ft test boat, flat water, cameras, HUD, worker sim.
2. ⏳ **Lake St. Clair bathymetry** — depth tiles, underkeel clearance, shallow-water effects, squat, grounding.
   (St. Clair first: small dataset, and its dredged channel is a great test for a 6 ft-draft boat.)
3. Waves + seakeeping → hull girder stress → breakup.
4. Tug-barge units (ITB, ATB, hawser tow).
5. Scale up: 1000-footer + upper-lakes bathymetry and ports.

## v1 — Driving ships
- Spawn at major ports: Duluth-Superior, Two Harbors, Thunder Bay, Marquette, Sault Ste. Marie,
  Chicago, Gary/Indiana Harbor, Milwaukee, Detroit, Toledo, Cleveland, Buffalo.
- Vessels: 1000-ft laker, ~730-ft "classic" laker, ITB (rigid notch), ATB (pinned notch), tug on hawser.
- 3DOF maneuvering (MMG-style) + heave/pitch/roll response to waves.
- Shallow-water effects + squat; real bathymetry; grounding with damage.
- Weather presets: calm → November gale. Fetch-limited short, steep Great Lakes seas.
- Hull girder stress (hogging/sagging) → fatigue → breakup if pushed too hard.
- Tug-barge coupling limits (ATB pins, hawser snap loads/parting).
- Simple keyboard/gamepad controls, HUD, minimap, chase/bridge cameras.

## v1.5 — Helm & instruments
- Wheel, engine order telegraph, thrusters, rudder angle indicator, RPM, gyro.
- Depth sounder, radar/ARPA, ECDIS-lite, AIS targets, VHF.

## Future
- Better graphics: spray/green water, ice, night lighting, detailed ship models.
- Cargo missions (taconite, coal, grain, stone, salt), loading/draft management, Soo Locks.
- Live weather from NOAA buoys / GLCFS. Optional desktop build via Tauri.
