# Architecture

```mermaid
flowchart LR
  Input["input/Controls"] --> Bridge["app/SimBridge"]
  Bridge -- ControlInput --> Worker["sim/SimWorker (fixed 60 Hz)"]
  Worker -- state snapshots --> Bridge
  Bridge --> Render["render/SceneManager (interpolates, 60-144 fps)"]
  Bridge --> UI["ui/Hud"]
  Worker --> Env["environment: wind, waves, current"]
  Worker --> Bathy["bathymetry/DepthField"]
  Worker --> Damage["damage: grounding, hull girder, flooding"]
```

## Principles
1. **Sim is headless.** `src/sim` never imports three.js or touches the DOM. It runs in a Worker,
   can be unit-tested in Node, and could later run server-side for multiplayer.
2. **One wave field, two consumers.** `sim/environment/Waves` generates spectral components from a seed;
   `render/water/Ocean` evaluates the same components on the GPU so what you see is what hits the hull.
3. **SI units internally.** Convert to knots/feet only in UI.
4. **Local coordinates per lake.** Lat/lon → ENU tangent plane to keep float32 precision on the GPU.
5. **Vessels are data.** Hull/engine/rudder/structural parameters live in `public/data/vessels/*.json`.
6. **Tug-barge units implement the same control interface as a single vessel**, with a pluggable coupling
   (rigid notch, pinned notch, hawser).

## Physics outline
- **Maneuvering:** MMG 3DOF (surge, sway, yaw) with shallow-water corrections by depth/draft ratio.
- **Seakeeping:** heave/pitch/roll via RAOs or sampling wave elevation at hull stations.
- **Hull girder:** integrate buoyancy-minus-weight along the hull vs. wave profile → bending moment;
  compare to section-modulus limit. Lakers' high L/D makes this the key heavy-weather failure mode.
- **Grounding:** sample depth at keel points (with squat & heave); contact → friction, impact energy, breach,
  flooding.
- **Couplings:** ATB pins allow relative pitch only, with limits on relative motion/load; hawser modeled as
  nonlinear spring with snap-load and breaking strength.
