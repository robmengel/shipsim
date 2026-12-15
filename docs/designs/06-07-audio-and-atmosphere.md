# Milestones 6 & 7 Design: Procedural Maritime Audio, Fog, Night, Searchlights & Navigation Lights

> **Scope:** Implementation-ready architecture for **Milestone 6 (Procedural Maritime Audio & Multiplayer Ship Horns)** and **Milestone 7 (Fog, Night, Searchlights & Navigation Lights)**.
> **Hard Constraints:**
> 1. `@shipsim/sim-core` remains **100% headless** (zero DOM, `AudioContext`, `window`, `localStorage`, or `three` imports).
> 2. Zero external audio/texture downloads: 100% procedural Web Audio API synthesis and GPU shaders.
> 3. Server remains authoritative in multiplayer (`20 Hz` ticks, `2×` default shard `timeScale`), with backward-compatible Little-Endian binary wire codecs.
> 4. All shaders and lighting paths run cleanly at `60 FPS` on **WebGL2 (`THREE.WebGLRenderer`, logarithmic depth buffer)** today and map 1:1 to **WebGPU (`three/webgpu` + TSL `NodeMaterial`)**.

---

## 1. Cross-Cutting Architecture & Package Boundaries

| Layer / File | Package | Responsibility |
| :--- | :--- | :--- |
| `shared/types.ts`, `sim/environment/Environment.ts` | `@shipsim/sim-core` | Pure TS enums/types (`TimeOfDayId`, `FogVisibilityId`, `AtmosphereState`, `ChallengeSpec` overrides) and deterministic solar/visibility math. |
| `protocol/wire.ts` | `@shipsim/sim-core` | Little-Endian binary encoding for horn & searchlight state (`0x01`, `0x02`, `0x10`) and shard atmosphere sync (`0x13`). |
| `Gateway.ts`, `ShardWorker.ts` | `@shipsim/server` | Authoritative horn duty-cycle enforcement, searchlight pose relay across Tier-1 `12 km` AOI, NPC whistle triggers, and `1 Hz` / edge-triggered `0x13` atmosphere broadcast. |
| `audio/AudioEngine.ts`, `audio/HornSynthesizer.ts` | `@shipsim/client` | Gesture-unlocked Web Audio API graph, `WorldSnapshot`-driven continuous/transient synthesis, salute sequencer, and 3D over-water spatialization. |
| `render/sky/Sky.ts`, `render/water/Ocean.ts`, `render/SceneManager.ts` | `@shipsim/client` | Unified solar elevation, `FogExp2`, sky/water/terrain/building night shaders, instanced ENC light rhythms, COLREGs nav lights, and pilothouse searchlights. |
| `input/Controls.ts`, `ui/Hud.ts`, `ui/Menu.ts`, `app/SessionStore.ts` | `@shipsim/client` | Keybindings (`KeyB` horn, `KeyF` searchlight, `Shift+WASD/Arrows` aim), HUD lanyard/mute/searchlight controls, solo atmosphere selectors, and `localStorage` persistence. |

### `2×` Multiplayer Shard Time & Solo `1×..16×` Time-Scale Invariance

* **Acoustic Pitch & Horn Cadence (`AudioEngine`):** Scheduled strictly against real wall-clock `audioCtx.currentTime`. A 1,000-footer turning `116 rpm` or sounding a `1-long-2-short` salute at `2×` multiplayer shard time (or `16×` solo compression) retains authentic physical pitch (`Hz`) and real-time blast durations (`s`). When `world.paused === true` (solo), `simMasterGain` ramps smoothly to `0` over `80 ms`.
* **Navigation Aid Flash Rhythms (`SceneManager`):** USCG `4 s` / `6 s` rhythms must flash at real human-perceived periods even when `world.timeScale === 2`. All clients evaluate ENC flash shaders against real-rate synchronized clock:
  $$\text{navClockS} = \frac{\text{interpolatedSimTime}}{\max(1, \text{world.timeScale})}$$
  This advances at `1.0 s` per real second while remaining phase-locked across all players on a multiplayer shard via `ClockSync`.

---

## 2. Milestone 6: Procedural Maritime Audio & Multiplayer Ship Horns

### 2.1 `AudioEngine` Lifecycle, Bus Topology & Persistence

**File:** `packages/client/src/audio/AudioEngine.ts`

```ts
export interface AudioPreferences {
  version: 1;
  /** Master linear volume 0.0 .. 1.0 (default 0.75; mapped via x^1.8 perceptual curve). */
  volume: number;
  muted: boolean;
}

export const AUDIO_STORAGE_KEY = 'shipsim.audio.v1';

export interface VesselHornEvent {
  vesselId: string;
  defId: string;
  east: number;
  north: number;
  surfaceY: number;
  active: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private prefs: AudioPreferences;

  /** Unlocks/resumes AudioContext on first pointerdown, keydown, or touchstart. */
  bindGestureUnlock(target: Window): void;
  setVolume(volume01: number): void;
  toggleMute(): boolean;

  /** Called once per RAF in Game.frame() with latest & interpolated state. */
  update(
    world: WorldSnapshot | null,
    vessels: readonly VesselSnapshot[],
    playerId: string,
    camera: { x: number; y: number; z: number; mode: 'orbit' | 'chase' | 'bridge' | 'top' },
    dtRealS: number,
  ): void;

  /** Local immediate horn feedback + salute sequencer tick. */
  setLocalHornManual(held: boolean): void;
  triggerSalute(pattern: 'master_1l_2s' | 'bridge_3l_2s' | 'danger_5s'): void;

  /** Cross-milestone discrete event hooks (Milestones 1–3). */
  playBerthTouch(impactSpeedKt: number): void;
  playMooringSnap(action: 'tie' | 'castOff'): void;
  setCargoTransferActive(active: boolean, kind?: 'pellets' | 'grain' | 'stone'): void;

  dispose(): void;
}
```

#### Signal Graph & Zero-Allocation Policy

```
[Propulsion Voices] ──┐
[Hydro/Wake/Spray]  ──┼─► [Interior Bridge LPF*] ─► [simMasterGain] ─┐
[Thruster & Locks]  ──┤                                              ├─► [DynamicsCompressor] ─► [masterGain] ─► destination
[Girder & Impacts]  ──┘                                              │    (-6 dB thresh, 6:1)    (prefs/mute)
[3D AOI Horn Pool (max 8 voices)] ──► [Over-Water Delay + LPF] ──────┘
```

* **Zero Runtime Buffer Allocations:** On first gesture unlock, `AudioEngine` synthesizes two shared `2.0 s` seamless-loop `AudioBuffer`s in memory: **White Noise** (`Rng`-seeded uniform `[-1, 1]`) and **Pink Noise** (Paul Kellet 3-pole Voss-McCartney filter). Every noise layer uses lightweight `AudioBufferSourceNode` (`loop = true`) routed through native `BiquadFilterNode` + `GainNode` chains—zero `ScriptProcessorNode`, zero GC churn, `< 0.3 ms` CPU/frame.
* **Camera Perspective Coupling (`*`):** In `bridge` camera mode, exterior water/spray/lock high frequencies pass through a pilothouse window filter (`lowpass @ 1400 Hz, -4 dB`) while hull-transmitted low-end diesel throb (`< 110 Hz`) and steel girder groans gain `+2.5 dB` cabin resonance. In `top` chart view (`camera.y > 400 m`), exterior layers attenuate smoothly with altitude.
* **Tab Visibility & Pause:** `document.visibilityState === 'hidden'` or solo `world.paused` ramps `simMasterGain` via `setTargetAtTime(0, now, 0.03)` to prevent click artifacts and suspends `ctx` after `400 ms` idle.

---

### 2.2 Procedural Sound Layers (`WorldSnapshot`-Driven)

All continuous parameters slew via `AudioParam.setTargetAtTime(target, ctx.currentTime, 0.04)` to eliminate zipper noise between `20 Hz` / `60 Hz` snapshots.

| Layer | Snapshot Inputs | Synthesis Topology | Calibration Against Shipped Fleet (`public/data/vessels/*.json`) |
| :--- | :--- | :--- | :--- |
| **1a. Heavy Laker / Steam / Tug Propulsion** | `v.rpm[]`, `maxRpm`, `v.input.throttle`, `def.visual.style` | Fundamental cylinder-firing `OscillatorNode` (`sawtooth` → `WaveShaper` soft-clip → `lowpass` `90..380 Hz`) + sub-harmonic shaft-blade throb (`sine` at `rpm/60 * blades`, `4` blades) + exhaust stack rumble (`bandpass` pink noise `@ 75 Hz, Q=2.2`). | • `paul-r-tregurtha` (`116 rpm` twin): deep geared Pielstick diesel pulse (`38..112 Hz`) + twin-shaft beat detune from `\|rpm[0]-rpm[1]\|`.<br>• `edmund-fitzgerald` (`102 rpm` single): smooth steam-turbine Reduction-gear whine (`sine @ 210..420 Hz, -18 dB`) + heavy 4-blade slow prop thump (`1.2..6.8 Hz` AM envelope on `52 Hz` sub).<br>• `huron-carrier` (`140 rpm`) / `clair-runner` (`330 rpm`): medium-speed marine diesel.<br>• `great-lakes-tug` (`195 rpm` twin): aggressive EMD 2-stroke bark (`triangle+saw`, stronger `120–260 Hz` mid-punch under `coupling.loadRatio`). |
| **1b. High-RPM Planing Diesels & Waterjets** | `v.rpm[]` (`0..2265`), `v.u`, `v.rudder[0]` | Dual detuned `sawtooth` banks (`f = 48 + (rpm / 2265) * 195 Hz`) + turbocharger spool `sine` (`950..3400 Hz`, gain `∝ rpmRatio^2.4`) + KaMeWa K50S waterjet nozzle roar (`bandpass` white noise `@ 650..1800 Hz`, Q=`1.1`, boosted `+3 dB` on reverse-bucket astern thrust). | Exclusive to `mark-v-soc` (`style === 'mark-v'`). Smoothly transitions from burbling transom exhaust at idle (`< 400 rpm`) to screaming twin-MTU + jet efflux at `50 kt`. |
| **2. Bow-Wave, Wake & Planing Spray** | `\|v.u\|`, `world.hsM`, `planingFactor`, `v.pitch` | Pink noise → dual `bandpass` (`280 Hz` foam churn + `1600 Hz` spray hiss). Amplitude `∝ clamp(sog / 8, 0, 1)^1.4 * (0.6 + 0.4 * clamp(hsM / 3, 0, 1))`. | For `mark-v-soc` when `sog > 9 m/s` (`~17.5 kt`) and `hsM > 0.35 m`, triggers stochastic wave-crest chine-slap envelopes (`80 ms` bandpass bursts `@ 220 Hz`) synced to pitch zero-crossings. |
| **3. Bow-Thruster Cavitation** | `\|v.thruster\|` (or coupled barge thruster in ITB/ATB) | Low-passed white noise (`160 Hz, Q=3.0`) AM-modulated at `23 Hz` impeller blade-pass + `42 Hz` steel tunnel resonance sine. | Spatialized forward at `x = +0.43 * L` (on `player-barge` bow when coupled in `atb-mackinac` / `itb-mackinac`). |
| **4. Lock Valve & Culvert Turbulence** | `world.locks.locks[]` (`phase`, `progress`, `waterElevationM`) | 3D `PannerNode` at chamber center: pink noise → `lowpass 240 Hz` culvert rumble + `bandpass 900 Hz` aerated boil. | Active during `transferring` or `equalizing_entry`; gain envelope `sin(π * clamp(progress, 0.04, 0.96))` with `350 m` rolloff. Gate miter clunk transient on `westGateOpen`/`eastGateOpen` reaching `0` or `1`. |
| **5. Hull-Girder Steel Groan** | `v.damage.girderStress` (`> 0.75`), `v.damage.girderHogging`, `dpitch/dt` | 3 parallel high-Q metallic formant filters (`Q = 18..28` at `138 Hz`, `274 Hz`, `418 Hz`; shifted `-12%` in sag vs. hog) excited by pitch-rate-enveloped pink noise + slow FM creak sweep. | Silent below `0.75`. Scales quadratically over `0.75 .. 1.15`. On `isBroken` false→true edge: full-scale hull-plate fracture transient (`35 Hz` sub-drop + `400–2400 Hz` tearing metallic burst, `1.8 s` tail). |
| **6. Grounding, Wall Rub & Collision** | `isGrounded`, `ΔhullIntegrity`, `locks.clearance.wallContact` / `gateStrike`, M1 berth touch | • **Impact transient** (`ΔhullIntegrity < -0.1` or `gateStrike` or M1 berth touch): `55→22 Hz` exponential sine thud (`260 ms`) + `700 Hz` plate clang.<br>• **Continuous grounding/wall scrape**: granular amplitude-modulated bandpass noise (`340–1150 Hz`) scaled by `clamp(sog / 2.5, 0, 1)`. | Distinguishes soft rubber fender touch (`< 0.25 kt` M1 berth, low-passed `110 Hz` thump) from hard rock shoal grounding or concrete lock-wall scrape. |

---

### 2.3 Playable Great Lakes Ship Horn & Master Salutes

**File:** `packages/client/src/audio/HornSynthesizer.ts`

#### Class-Distinct Horn Timbres

Each horn voice sums 3 detuned brass-diaphragm oscillators (`sawtooth` + `0.35 * square`) into a saturating `WaveShaperNode` (`tanh(2.2 * x)`), a `25 ms` pneumatic air-valve attack chuff (high-passed noise burst `@ 1.8 kHz`), a class body low-pass filter, and a lightweight `DelayNode` feedback slapback (`185 ms`, `22%` feedback, low-passed `@ 900 Hz`) simulating reflection off riverbanks and ore docks.

| Acoustic Profile | Applied `defId`s | Fundamental Triad (`Hz`) | Body LPF (`Hz`) | Character |
| :--- | :--- | :--- | :---: | :--- |
| **`laker_1000ft`** | `paul-r-tregurtha` | `73.4 / 92.5 / 110.0` (`D2–F#2–A2`) | `1,350` | Chest-rattling Kahlenberg Q-Chime air horn; audible `7 km`. |
| **`laker_steam`** | `edmund-fitzgerald` | `82.4 / 103.8 / 123.5` (`E2–G#2–B2`) | `1,150` | Warm Leslie Tyfon steam/diaphragm chime with `+0.8%` pressure pitch sag on release + steam hiss layer. |
| **`laker_mid`** | `huron-carrier`, `clair-runner` | `123.5 / 155.6 / 185.0` (`B2–D#3–F#3`) | `1,700` | Classic river/Seaway carrier triad. |
| **`tug_workboat`** | `great-lakes-tug` (incl. ITB/ATB/Hawser) | `146.8 / 185.0 / 220.0` (`D3–F#3–A3`) | `2,100` | Punchy twin-trumpet workboat air horn. |
| **`patrol_craft`** | `mark-v-soc` | `311.1 / 370.0` (`D#4–F#4` dyad) | `2,900` | Crisp, fast-attack (`10 ms`) naval electric/air signal horn. |

#### Controls, HUD Lanyard & Salute Sequencer

* **Keyboard (`Controls.ts`):** **`KeyB` (hold-to-blast)**. Note: `KeyH` is preserved as `toggleHelp` (`Controls.ts:40`), avoiding breaking muscle memory; `Slash` (`?`) is added as a secondary help alias. Holding `KeyB` sets `controls.hornHeld = true` and marks `Controls` dirty immediately on both `keydown` and `keyup` (and clears on `window.blur`).
* **HUD Lanyard & Salute Pill (`Hud.ts`):**
  * Top-right action bar receives a **`🔊` / `🔇` Audio Mute + Volume Popover** button (`localStorage` persisted) and a **`HORN (B)`** momentary lanyard button wired with existing `bindHoldButton()` (`Hud.ts:164`) for mouse & mobile touch hold-to-blast.
  * Small **`▾` Salute Menu** attached to the `HORN` pill triggers authentic automated Great Lakes sequences (cancelled immediately if manual `KeyB`/lanyard is pressed):
    * **Master Salute (`1L-2S`):** `3.2s ON · 0.9s OFF · 0.75s ON · 0.65s OFF · 0.75s ON` (traditional Great Lakes ship-to-ship & lock greeting).
    * **Bridge / Duluth Salute (`3L-2S`):** `3× (2.8s ON · 0.8s OFF) + 2× (0.75s ON · 0.65s OFF)` (classic Duluth Aerial Lift Bridge captain-and-shore exchange).
    * **Danger / Doubt (`5S`):** `5× (0.55s ON · 0.45s OFF)` (COLREGs Rule 34(d)).

---

### 2.4 Multiplayer Horn Sync & 3D Over-Water Propagation

#### Zero-Overhead Binary Wire Sync (`@shipsim/sim-core/protocol/wire.ts`)

Instead of introducing a separate unreliable event opcode that could drop a `hornStop` edge and leave a remote horn stuck on, horn state piggybacks on existing fixed-size control and snapshot frames:

1. **Client → Server (`0x01 C2S_CONTROL_INTENT`, 12 B):**
   * `flags` (`byte 1`) adds **`FLAG_HORN_ACTIVE = 0x04` (Bit 2)**.
   * `Controls.update()` triggers an immediate `sendControls()` on any `hornHeld` or salute-sequencer state transition.
2. **Server Validation (`ShardWorker.ts`):**
   * Tracks `hornContinuousS` per actor. Caps any continuous blast at **`12.0 s` real time** (`2.0 s` mandatory cooldown after cap) to prevent griefing, and clears `hornActive = false` immediately inside `neutralizeActorControls()` on WebSocket disconnect.
   * **NPC Automated Signals:** When an NPC approaches within `500 m` of a player head-on/port-to-port (`1-short` or `1L-2S` salute, 30% probability cooldown `180 s`) or exits a lock, `World` / `NpcManager` sets transient `npc.hornActive` on `VesselSnapshot`.
3. **Server → Client (`0x10 S2C_LOCAL_SNAPSHOT`, `VesselLocalRecord` 42 B):**
   * `stateFlags` (`off + 35`) adds **`STATE_HORN_ACTIVE = 0x40` (Bit 6)** (bits `0..4` are `grounded | broken | sunk | hogging | moored`). Zero byte-length increase! Every vessel inside the `12 km` (`13.5 km` exit) Tier-1 AOI receives authoritative horn edges at `20 Hz`.

#### 3D Distance Attenuation, Low-Pass Air/Water Muffle & Acoustic Delay

For every remote AOI vessel `v` (`v.id !== 'player'`) with `hornActive` (pooled up to `8` concurrent remote voices sorted by distance):

* **3D Position:** World ENU `(v.east, v.surfaceY + 12, -v.north)` fed to `PannerNode` (`panningModel = 'equalpower'`, `distanceModel = 'custom'`).
* **Over-Water Gain Curve (`d` = camera-to-stack distance in metres):**
  $$G(d) = \text{clamp}\!\left(\left(\frac{120}{\max(120, d)}\right)^{0.82} \cdot \left(1 - \text{smoothstep}(5500, 9000, d)\right),\, 0,\, 1\right)$$
  (`laker_1000ft` uses `9,000 m` cutoff; `tug_workboat` `5,500 m`; `patrol_craft` `3,500 m`).
* **Atmospheric Low-Pass Muffle (`BiquadFilterNode` `lowpass`):** High harmonics absorb rapidly across humid lake air, leaving only the haunting deep fundamental at distance:
  $$f_c(d) = 320 + 7680 \cdot e^{-d / 2100}\ \text{Hz}$$
* **Speed-of-Sound Propagation Delay (`DelayNode`, `maxDelayTime = 5.0`):**
  $$\tau(d) = \text{clamp}\!\left(\frac{d}{343.0},\, 0,\, 4.8\right)\ \text{s}$$
  Paired with a subtle white steam/air puff billboard at the remote ship's stack/mast when `STATE_HORN_ACTIVE` goes high, players `1.7 km` away see the whistle puff first and hear the muffled low chord roll across the water `5.0 s` later.

---

## 3. Milestone 7: Fog, Night, Searchlights & Navigation Lights

### 3.1 Unified Time-of-Day & Fog Atmosphere System

#### Headless Types in `@shipsim/sim-core`

```ts
// packages/sim-core/src/sim/environment/Environment.ts
export const TIME_OF_DAY_IDS = ['auto', 'day', 'dusk', 'night'] as const;
export type TimeOfDayId = (typeof TIME_OF_DAY_IDS)[number];

export const FOG_VISIBILITY_IDS = ['auto', 'clear', 'haze', 'dense_fog'] as const;
export type FogVisibilityId = (typeof FOG_VISIBILITY_IDS)[number];

export interface AtmosphereState {
  timeOfDayId: TimeOfDayId;
  fogId: FogVisibilityId;
  /** Continuous 0..24 local solar hours (14.5 = afternoon day, 19.6 = dusk, 1.0 = deep night). */
  solarHour: number;
  /** Derived sun altitude (-35° .. +62°). Night lights & ENC beacons activate when <= +4°. */
  solarElevationDeg: number;
  /** Meteorological visibility range (m). */
  visibilityM: number;
}
```

* **`auto` Modes:**
  * `timeOfDayId === 'auto'`: Advances `solarHour` smoothly (`1` full `24 h` diurnal cycle per `48` real minutes = `0.5` solar hr / real min, computed from `simTime / timeScale` so solo compression `[ ]` visibly sweeps sun/stars when desired in solo, while multiplayer `2×` shards enjoy a balanced `48 min` real-time day/night cycle).
  * `fogId === 'auto'`: Deterministically derived from `(weatherId, waveSeed, lake)`: `72% clear`, `20% haze`, `8% dense_fog` (boosted to `25% haze / 15% dense_fog` in `superior` and `soo` river corridors).

#### Synchronized Visual Preset Matrix (`Sky.ts`, `Ocean.ts`, `SceneManager.ts`, `Renderer.ts`)

Koschmieder's law relates meteorological visibility $V$ (`2%` contrast threshold) to `THREE.FogExp2` density $\rho$: $\rho \approx \frac{\sqrt{-\ln(0.02)}}{V} \approx \frac{1.978}{V}$.

| Parameter | `day` (`14:30`) | `dusk` (`19:40`) | `night` (`01:00`) | `clear` (`30 km`) | `haze` (`5.2 km`) | `dense_fog` (`850 m`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`solarElevationDeg`** | `+28.0°` | `+1.8°` | `-22.0°` | — | — | — |
| **`FogExp2.density` (`uFogDensity`)** | — | — | — | `0.000065` | `0.00038` | `0.00232` |
| **Fog / Haze Base Color** | `#aebfcc` | `#8c6d6e` | `#09111c` | `1.0×` tint | Desaturated `+12%` | Cool grey-slate veil |
| **`Sky` (`turbidity / rayleigh / mieG`)** | `4.0 / 1.6 / 0.80` | `8.5 / 2.8 / 0.88` | `2.0 / 0.18 / 0.65` + starfield | Base | `turbidity +4`, dome fog-blend | Sky dome fades `92%` into `uFogColor` |
| **`DirectionalLight` (Sun → Moon)** | `#fff3e0 @ 2.20` | `#ff9a52 @ 0.95` | `#7aa4d6 @ 0.14` (moon `@ +32° el`) | `1.0×` | `0.65×` direct | `0.22×` diffused |
| **`HemisphereLight` (Sky / Ground)** | `#bcd4ea / #2a3a44 @ 0.60` | `#8c7fa6 / #24222c @ 0.42` | `#16263a / #090e14 @ 0.20` | `1.0×` | `1.05×` ambient scatter | `1.15×` flat ambient |
| **`ACESFilmic` `toneMappingExposure`** | `0.60` | `0.74` | `0.92` | `1.0×` | `0.96×` | `0.92×` |
| **`Ocean` `uDeep` / `uHorizon` / Specular** | `#0d2d3b` / `#b8c8d4` / `6.0` | `#091c28` / `#c97e63` / `4.2` | `#030910` / `#0a1524` / `0.45` (moon) | Sharp `pow 350` | Broad `pow 140 × 0.4` | Specular `× 0.05` |
| **`uNightFactor` (`0..1` emissive drive)** | `0.0` | `0.55` | `1.0` | `+0.0` | `+0.15` (lights on early) | `max(uNightFactor, 0.85)` (COLREGs Rule 19: nav lights ON in restricted visibility!) |

* **Zero-Stutter PMREM Environment Map:** Instead of regenerating `PMREMGenerator.fromScene()` every frame during continuous `auto` solar sweep, `Sky` pre-bakes **3 small `64×64` PMREM textures at startup** (`day`, `dusk`, `night`) and sets `scene.environmentIntensity` (`0.85` day → `0.45` dusk → `0.14` night), switching texture thresholds cleanly when crossing `+10°` and `-4°` solar elevation.
* **Procedural Starfield (`Sky.ts`):** Lightweight 1,200-vertex `THREE.Points` dome (`renderOrder = -999`, `depthWrite = false`) faded by `smoothstep(0.0, -9.0, solarElevationDeg) * (1.0 - smoothstep(0.00012, 0.00045, fogDensity))`.

#### Wire Sync (`0x13 S2C_ENV_LOCK_STATE`), Solo UI & Milestone 5 Overrides

* **Backward-Compatible `0x13` 4-Byte Atmosphere Trailer (`wire.ts`):**
  Existing `0x13` frames are `16 + 22 * cCount` bytes. Appending `4` bytes (`20 + 22 * cCount` total) preserves 100% compatibility with existing `16 + 22 * cCount` decoders (`if (dv.byteLength >= off + 4)`):
  * `off + 0` (`u8`): `timeOfDayIdx (bits 0..2)` | `(fogIdx << 3) (bits 3..5)`
  * `off + 1` (`u8`): `envFlags` (Bit 0: `challengeLocked`)
  * `off + 2..3` (`u16`): `solarHourQ = round((solarHour / 24) * 65535)` (`1.3 s` solar precision)
  * `ShardWorker` broadcasts `0x13` once per second (`serverTick % 20 === 0`) and immediately on any lock phase or weather/fog transition (`~20–64 B/s` per client).
* **Solo Controls (`Menu.ts` & `SessionStore.ts`) & Milestone 5 `ChallengeAtmosphereSpec` Hook:** Adds a compact `.select-pair` row in `Menu.ts` (`Time: Auto / Day / Dusk / Night` + `Vis: Auto / Clear / Haze / Dense Fog`), hidden when `onlineMode === true` or when locked by a **Milestone 5 `ChallengeSpec.atmosphere` (`ChallengeAtmosphereSpec`: `{ timeOfDay: 'day' | 'dusk' | 'night', visibility: 'clear' | 'haze' | 'dense_fog' }`)**, which maps directly onto `(timeOfDayId = atmosphere.timeOfDay, fogId = atmosphere.visibility)`. Persisted as optional `timeOfDayId` and `fogId` in `PersistedSession` (`SessionStore.ts`).

---

### 3.2 COLREGs & Great Lakes Vessel Navigation Lights

**File:** `packages/client/src/render/vessels/NavLights.ts`

Every player and NPC vessel mesh (`VesselMesh.ts`, `TregurthaMesh.ts`, `MarkVMesh.ts`) attaches a `NavLightRig` mounted cleanly onto `foreGroup` and `aftGroup` (so lights track pitch, roll, heave, and even midship structural breakup!). Note: the static placeholder spheres in `MarkVMesh.ts:565-571` are replaced by `NavLightRig`.

#### Exact COLREGs Rules 21–24 & Rule 19 Sector Table

Ship-local horizontal azimuth $\alpha = \text{atan2}(\Delta x_{\text{cam}}, -\Delta z_{\text{cam}})$ where $0^\circ$ is dead ahead (`-Z`), $+90^\circ$ is starboard (`+X`), $-90^\circ$ is port (`-X`), and $\pm 180^\circ$ is dead astern (`+Z`).

| Light | Color (`sRGB`) | Sector ($\alpha$) | Visibility Range | Vessel Placement & Tug-Barge (`CouplingSnapshot`) Logic |
| :--- | :---: | :--- | :---: | :--- |
| **Port Sidelight** | `#ff261b` (Red) | $[-112.5^\circ,\, 0^\circ]$ | `3 nm` (`2 nm` `<50m`) | Pilothouse port bridge wing (`foreGroup`; `aftGroup` on `tregurtha` stern-ender; **barge bow shoulders** when ITB/ATB `coupled`/`warning`). |
| **Starboard Sidelight** | `#22ff72` (Green) | $[0^\circ,\, +112.5^\circ]$ | `3 nm` (`2 nm` `<50m`) | Mirror of port sidelight on starboard wing / barge starboard shoulder. |
| **Fwd Masthead** | `#fff6dc` (White) | $[-112.5^\circ,\, +112.5^\circ]$ | `6 nm` (`5 nm` `<50m`) | Forward mast (`foreGroup`). **Omitted on `great-lakes-barge`** (dumb/unmanned barge). |
| **Aft Range Light** | `#fff6dc` (White) | $[-112.5^\circ,\, +112.5^\circ]$ | `6 nm` | Elevated `≥ 4.5 m` above fwd masthead on `aftGroup` for all vessels `L ≥ 50 m` (`tregurtha`, `fitzgerald`, `huron-carrier`, `clair-runner`). |
| **Sternlight** | `#fff0c8` (White) | $[+112.5^\circ,\, +180^\circ] \cup [-180^\circ,\, -112.5^\circ]$ (`135°` aft) | `3 nm` | Centerline stern rail (`aftGroup`). Suppressed on tug when nested inside ITB/ATB barge notch (`coupled`/`warning`); shown on barge stern. |
| **Towing Masthead Stack (Rule 24)** | `#fff6dc` (White) | $[-112.5^\circ,\, +112.5^\circ]$ | `5 nm` | `great-lakes-tug` vertical masthead stack (`2.0 m` vertical spacing): **2 lights** when `atb`/`itb` coupled or `hawser` (`span ≤ 200 m`); **3 lights** if `hawserSpanM > 200 m`; reverts to **1 light** when `disconnected`/`parted`. |
| **Towing Stern Yellow (Rule 24(a))** | `#ffcc29` (Yellow) | `135°` aft (same as stern) | `3 nm` | `great-lakes-tug` mounted `1.8 m` vertically above white sternlight **only** when `coupling.type === 'hawser'` and `coupled`/`warning`. |

#### GPU Sector-Cutout Sprite Implementation (Zero Dynamic `PointLight` Cost)

* Each light in `NavLightRig` renders as a camera-facing billboard quad (`4` verts/light, merged into **1 draw call per vessel**) with per-vertex attributes `(aLocalAnchor, aSectorMinRad, aSectorMaxRad, aColor, aRangeM)`.
* **Vertex/Fragment Shader:**
  1. Computes ship-local camera direction $\alpha = \text{atan2}(v_{\text{local}}.x, -v_{\text{local}}.z)$ and applies a realistic **`2.2°` lantern fresnel screen cutoff** (`smoothstep`) at sector boundaries—allowing captains to judge an oncoming freighter's aspect (seeing red-over-white vs. both red & green range lights open/closed) at `5 km` in the dark!
  2. Applies **screen-space minimum angular size clamping** (`max(worldRadius, dist * 0.0016)`) so `3–6 nm` navigation lights remain crisp `2–4 px` pinpoints at `6 km` instead of sub-pixel aliasing out, attenuated physically by `exp(-uFogDensity * dist * 0.72)` (emissive point sources pierce fog slightly further than 2%-contrast unlit silhouettes).
  3. Includes `#include <logdepthbuf_vertex>` / `#include <logdepthbuf_fragment>` with a `0.35 m` camera-ward depth bias to eliminate Z-fighting against mast struts.

---

### 3.3 Toggleable & Steerable Pilothouse Searchlight

**File:** `packages/client/src/render/vessels/SearchlightRig.ts`

Great Lakes freighters and tugs use high-intensity carbon-arc / xenon pilothouse roof searchlights to pick up unlit spar buoys, lock bullnoses, and dock bollards in snow squalls, fog, and night river transits.

#### Three-Part Hybrid Rendering (60 FPS on Both WebGL2 & WebGPU)

```ts
export interface SearchlightState {
  on: boolean;
  /** Ship-relative yaw in rad (-2.88 .. +2.88, 0 = dead ahead -Z). */
  yawRad: number;
  /** Ship-relative pitch in rad (-0.52 .. +0.26, default -0.055 slightly down toward water/buoys). */
  pitchRad: number;
}
```

1. **Solid Geometry Illumination (`THREE.SpotLight`, Pooled Max `3`):**
   * Allocated **only** for the local player (`intensity = 220` candela-scaled / `decay = 1.3`, `distance = 1,450 m`, `angle = 6.5°` (`0.113 rad`), `penumbra = 0.45`, `color = '#eef6ff'`, `castShadow = false`) plus up to the **2 closest remote AOI vessels** within `3.5 km` whose `searchlightOn === true`.
   * Keeping `castShadow = false` and capping active `SpotLight`s at `3` guarantees zero shadow-atlas passes and uniform shader compilation across `Terrain`, `ShorelineMesh`, `ShorelineBuildings`, `Bridges`, `LockMesh`, and `VesselMesh` (`MeshStandardMaterial`).
2. **Water Surface Beam Scatter (`Ocean.ts` Uniform Extension):**
   * Because `Ocean.ts` uses a custom unlit `THREE.ShaderMaterial` (which ignores scene `SpotLight`s), `Ocean` adds `uniform int uSpotCount; uniform vec4 uSpotPos[3]; uniform vec4 uSpotDir[3];` (`xyz = dir, w = cosHalfAngle`).
   * In `Ocean.ts` `frag` (lines `520–536`), each active spot evaluates cone alignment `dot(normalize(vWorld - spotPos), spotDir)` and distance falloff, adding forward-scattered teal subsurface water glow + bright specular/foam reflection on wave crests and wakes inside the beam footprint!
3. **Volumetric Tyndall Beam Cone (`Mesh` on `SearchlightRig`):**
   * Open-ended truncated cone (`CylinderGeometry(0.24, 92, 820, 24, 1, true)` oriented along `-Z` from searchlight housing) rendered for **all** visible AOI vessels with `searchlightOn` (`depthWrite = false`, `blending = THREE.AdditiveBlending`, `side = THREE.DoubleSide`).
   * Fragment alpha combines limb-softened Fresnel (`pow(abs(dot(vViewNormal, V)), 1.7)` so cone edges never look hard-polygonal), near-camera soft fade (`smoothstep(2.0, 14.0, camDist)` so looking out from `bridge` camera never whites out the windshield), axial exponential decay (`exp(-alongM / 290.0)`), and **atmospheric scatter coupling**:
     $$\alpha_{\text{beam}} = \alpha_{\text{geom}} \cdot \left(0.06 + 0.34 \cdot u_{\text{NightFactor}} + 0.75 \cdot \text{clamp}\!\left(\frac{u_{\text{FogDensity}}}{0.0020},\, 0,\, 1\right)\right)$$
     In clear daytime air the beam cone is barely perceptible (`0.06`); in night dense fog it cuts a dramatic volumetric shaft across the river.

#### Controls, HUD & Wire Sync

* **Controls (`Controls.ts` & `Hud.ts`):**
  * **`KeyF`**: Toggle searchlight `ON / OFF`.
  * **`Shift + A / D` or `Shift + ← / →`**: Slew searchlight yaw (`45°/s`).
  * **`Shift + W / S` or `Shift + ↑ / ↓`**: Tilt searchlight pitch (`25°/s`).
  * **`Shift + Space`**: Snap searchlight back to dead-ahead horizon (`yaw = 0, pitch = -3.2°`).
  * **HUD (`Hud.ts`):** Compact **`SPOT`** button in top-right actions (`warn-btn` highlight when active). When active on touch/mouse devices, displays a tiny `64×44 px` thumb-drag aim pad (or `◄ ▲ ▼ ►` mini-Cross) above the rudder gauge.
* **Multiplayer Wire Sync (`wire.ts`):**
  * **Client → Server:**
    * Toggle bit: `0x01 C2S_CONTROL_INTENT.flags` **`FLAG_SEARCHLIGHT_ON = 0x08` (Bit 3)**.
    * Aim updates (throttled to `≤ 10 Hz` while slewing): `0x02 C2S_COMMAND` (`4 B` fixed frame) adds `kindCode = 3` (`setSearchlightAim`):
      * `byte 2` (`i8`): `yawQ = round((yawRad / Math.PI) * 127)` (`1.42°` precision across `±180°`).
      * `byte 3` (`i8`): `pitchQ = round(clamp(pitchRad / 0.6, -1, 1) * 127)` (`0.27°` precision).
  * **Server → Client (`0x10 S2C_LOCAL_SNAPSHOT`, `VesselLocalRecord` 42 B):**
    * `off + 35` (`stateFlags`): **`STATE_SEARCHLIGHT_ON = 0x80` (Bit 7)**.
    * `off + 38` (`i8`): `searchlightYawQ` and `off + 39` (`i8`): `searchlightPitchQ` (utilizing `2` of the `4` existing zeroed reserved bytes `off + 38..41` in `wire.ts:403`, leaving `off + 40..41` untouched for Milestones 1–3!).

---

### 3.4 Flashing NOAA ENC Buoys/Beacons & Night Emissive Landmarks

#### Instanced USCG Flashing Rhythms (`ShorelineMesh.ts` & `SceneManager.ts`)

1. **Schema Extension (`ShorelineMesh.ts`):**
   ```ts
   export type EncLightRhythm = 'fl' | 'q' | 'iso' | 'oc' | 'lfl' | 'fl_2' | 'fixed';

   export interface EncNavMarker {
     lat: number;
     lon: number;
     kind: EncMarkerKind;
     color: EncMarkerColor;
     lit?: boolean;
     lightColor?: EncMarkerColor;
     shape?: 'can' | 'nun' | 'spar' | 'tower' | 'pole';
     /** Optional S-57 LITCHR + SIGPER; deterministically inferred when omitted. */
     rhythm?: EncLightRhythm;
     periodS?: number;
   }
   ```
2. **Deterministic Great Lakes Fallback Classifier (Zero Data Re-Bake Required):**
   For existing `public/data/shorelines/*.json` (`841` markers in St. Clair, `734` in Huron, `640` in Erie) where `rhythm` is omitted, `SceneManager.rebuildMarkers()` hashes `(lat, lon)` into $h \in [0, 1)$ (`phase01 = fract(h * 17.31)`):
   * `kind === 'beacon' && shape === 'tower'`: Major crib/breakwater lighthouse → `white`: `Oc W 4s` (`3.0s ON, 1.0s eclipse`) or `Fl W 5s` (`0.5s` high-range flash, `rangeScale = 2.4`); `red`/`green`: pierhead `Oc 4s` (`rangeScale = 1.8`).
   * `kind === 'beacon' && lCol === 'white'`: Leading range light → `50%` `Iso W 6s` (`3s ON / 3s OFF` front range), `50%` `Fixed W` (rear range), `rangeScale = 2.0`.
   * `lCol === 'yellow'`: Special purpose / anchorage → `Fl Y 4s` (`0.4s` flash).
   * Lateral `red` / `green` buoys & poles (plus procedural `fallbackChannel` buoys): `80%` standard channel `Fl 4s` (`0.4s` flash), `12%` turn/junction `Q 1s` (`0.28s` flash), `8%` `Fl 2.5s` (`0.35s` flash).
3. **Single-Draw-Call GPU Rhythm & Halo Pass (`SceneManager.ts`):**
   * Replaces the 7 separate unlit `MeshBasicMaterial` sphere `InstancedMesh`es (`SceneManager.ts:419-498`) with a **single instanced lantern + camera-facing additive halo geometry** carrying `instanceColor` and `InstancedBufferAttribute` `aLightParams` (`vec4(rhythmCode, periodS, phase01, rangeScale)`).
   * Updated by **two uniforms per frame** (`uNavClockS`, `uNightFactor`)—**0 CPU loops over 841 markers**:
     ```glsl
     float evalRhythm(int code, float u) { // u = fract(uNavClockS / periodS + phase01)
       if (code == 0) return smoothstep(0.0, 0.02, u) * (1.0 - smoothstep(0.09, 0.12, u)); // Fl (10% duty)
       if (code == 1) return smoothstep(0.0, 0.04, u) * (1.0 - smoothstep(0.24, 0.30, u)); // Q 1s
       if (code == 2) return smoothstep(0.0, 0.02, u) * (1.0 - smoothstep(0.48, 0.51, u)); // Iso (50%)
       if (code == 3) return 1.0 - smoothstep(0.73, 0.76, u) * (1.0 - smoothstep(0.97, 1.0, u)); // Oc (75% ON)
       if (code == 4) return smoothstep(0.0, 0.02, u) * (1.0 - smoothstep(0.20, 0.23, u)); // LFl 10s (2s ON)
       return 1.0; // Fixed
     }
     ```
   * Buoy floating heave: adds light `sin(uNavClockS * 1.7 + phase01 * 6.28) * min(uHs * 0.22, 0.45)` vertical bobbing to floating `buoy` instances in the vertex shader so channel buoys ride storm swells alive at zero CPU cost.

#### Night Emissive Lighting on `ShorelineBuildings`, `Buildings`, `Bridges` & `LockMesh`

* **`ShorelineBuildings.ts` (`createBuildingMaterial`):**
  * Injects `uniform float uNightFactor;` into `createBuildingMaterial()`. Every building class (`0..4` in `ShorelineBuildings.ts:141-198`) **already computes** per-window pane masks (`pane` / `win` / `clere`) and deterministic per-room hashes `rnd = sbHash12(cell + seed)`!
  * At `#include <emissivemap_fragment>`, adds warm interior window glow without a single extra vertex or texture:
    ```glsl
    float occ = step(0.48 + 0.22 * fract(seed * 31.7), rnd); // 30..52% occupied lit rooms
    vec3 warmWin = mix(vec3(1.0, 0.78, 0.44), vec3(0.76, 0.89, 1.0), step(0.72, rnd));
    totalEmissiveRadiance += warmWin * (winMask * occ * uNightFactor * detailFade * 1.45);
    ```
  * Tall buildings (`v > 45.0 m`) also pulse faint red FAA roof obstruction corners.
* **Detroit Landmarks (`Buildings.ts`):** Scales Renaissance Center `crownGlow.emissiveIntensity` (`0.7 → 2.2` at night), adds warm emissive glow to RenCen Wintergarden & Cobo Hall Grand Concourse `atriumGlass`, and pulses rooftop `redLights` (`1.5 s` FAA aviation beacon cycle).
* **Great Lakes Bridges (`Bridges.ts`):**
  * Existing `redLights` (tower aviation & bascule leaf tips) and `greenLights` (mid-channel clearance) boost brightness & halo visibility with `uNightFactor`.
  * Suspension, cable-stayed, and arch bridges (`Mackinac`, `Ambassador`, `Blue Water`, `Gordie Howe`, `Belle Isle`, `Veterans Glass City Skyway`) activate warm roadway deck necklace lamp dots along deck struts and subtle architectural pylon/spire uplight emissive (`glassSpire.emissiveIntensity` `0.65 → 2.0`).
* **Locks & Berths (`LockMesh.ts` & Milestone 1 Berths):**
  * Soo Locks (`Poe` / `MacArthur`), Chicago Lock, and Milestone 1 cargo berths illuminate warm high-mast sodium apron pools (baked vertex/emissive coping strips + yellow stop-stripe retroreflection under searchlights) and glowing lockmaster control-cab windows (`towerCabMat.emissive = '#ffdfa8'`).

---

## 4. WebGL2 Today vs. WebGPU (`three/webgpu` + TSL) Parity Matrix

| Subsystem | WebGL2 (`THREE.WebGLRenderer`, Active) | WebGPU (`WebGPURenderer` + TSL Upgrade Path) |
| :--- | :--- | :--- |
| **Logarithmic Depth** | `#include <logdepthbuf_*>` in custom `ShaderMaterial`s (`Ocean`, `NavLights`, `Searchlight` cone, `ENC` lights). | Handled natively by `NodeMaterial` depth pipeline when expressed as TSL `Fn()` position/color nodes. |
| **`ShorelineBuildings` & `Terrain` Mods** | `MeshStandardMaterial.onBeforeCompile` (`customProgramCacheKey` versioned `v2` with `uNightFactor`). | Isolate window-emissive & organic-grain formulas in pure helper functions so they port 1:1 to `MeshStandardNodeMaterial.emissiveNode` / `colorNode` (since `WebGPURenderer` ignores `onBeforeCompile`). |
| **Searchlight Lighting** | Max `3` shadowless `THREE.SpotLight`s + `3`-slot uniform array in `Ocean.ts` + additive Fresnel cone mesh. | Identical `SpotLight` analytical evaluation (no shadow-map descriptor churn) + TSL uniform array in `OceanNodeMaterial` + `MeshBasicNodeMaterial` cone. |
| **Instanced ENC & COLREGs Lights** | Single `InstancedMesh` / merged billboard `BufferGeometry` + `ShaderMaterial` (`1` draw call each). | `InstancedBufferAttribute` → `instancedBufferAttribute('aLightParams')` in TSL; zero compute-shader dependency required, guaranteeing mobile Safari/Android WebGL2 & desktop WebGPU parity. |

---

## 5. Implementation Slice & Verification Checklist

1. **PR 6A — Core `AudioEngine` & Ship Propulsion/Hydro/Damage Synthesis:** `AudioEngine.ts`, gesture unlock, `localStorage` mute/volume HUD pill, propulsion/wake/thruster/lock/girder/impact layers wired into `Game.frame()`.
2. **PR 6B — Playable Horns, Salutes & Multiplayer `0x01`/`0x10` Sync:** `HornSynthesizer.ts`, `KeyB` + HUD lanyard/salute menu, `wire.ts` bit flags (`FLAG_HORN_ACTIVE`, `STATE_HORN_ACTIVE`), `ShardWorker` anti-spam cap + NPC whistles, 3D delay/LPF spatializer, unit tests in `tests/sim/wire_horn_env.test.ts`.
3. **PR 7A — Time-of-Day, Fog & `0x13` Multiplayer Sync:** `Environment.ts` `AtmosphereState`, `Sky.ts` solar/moon/starfield/3-slot PMREM, `Ocean.ts` night/fog uniform sync, `wire.ts` 4-byte `0x13` trailer, `ShardWorker` `1 Hz` env broadcast, `Menu.ts` selectors + Milestone 5 `ChallengeSpec` lock hook.
4. **PR 7B — COLREGs Nav Lights, Steerable Searchlight & Night Landmarks:** `NavLights.ts` (including Tug-Barge Rule 24 states), `SearchlightRig.ts` (`SpotLight` pool + `Ocean` beam scatter + Tyndall cone + `KeyF`/`Shift+Arrows` + `0x02`/`0x10` sync), instanced ENC light rhythms in `SceneManager.ts`, and `uNightFactor` emissive lighting on `ShorelineBuildings`, `Buildings`, `Bridges`, and `LockMesh`.
