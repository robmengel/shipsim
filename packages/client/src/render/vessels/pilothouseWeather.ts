export type WiperMode = 'off' | 'intermittent' | 'on';

export interface WindshieldWeatherInput {
  /** Significant wave height (m). */
  hsM: number;
  /** Wind speed (knots). */
  windKn: number;
  /** Speed over ground (m/s). */
  sogMs: number;
  /** Atmospheric visibility (m). */
  visibilityM: number;
  /** Vessel pitch angle (rad, negative = bow down). */
  pitchRad: number;
  /** True when the vessel is a high-speed planing craft. */
  isPlaning: boolean;
  /** True when the vessel is submerged (submarine). */
  isSubmerged: boolean;
  /** Real wall-clock delta time (s). */
  realDt: number;
  /** Selected wiper / spin-screen mode. */
  wiperMode: WiperMode;
}

export interface WindshieldWeatherState {
  /** Instantaneous spray / mist / rain loading in [0, 1]. */
  sprayIntensity: number;
  /** Accumulated glass wetness in [0, 1]. */
  wetness: number;
  /** Active wiper / spin-screen mode. */
  wiperMode: WiperMode;
  /** True while the wiper blade is sweeping or the spin screen is spinning. */
  wiperActive: boolean;
  /** Pendulum wiper angle in radians, parked at -0.68 rad. */
  wiperAngleRad: number;
  /** Continuous rotation angle in radians for a Kent Clear-View Spin Screen. */
  spinScreenRad: number;
  /** Edge trigger emitted when a wet wiper crosses sweep midpoint. */
  wiperSwishEdge: boolean;
}

const WIPER_PARK_RAD = -0.68;
const WIPER_AMPLITUDE_RAD = 0.68;
const WIPER_FREQ_RAD_S = 2.6;
const WIPER_RETURN_RAD_S = 2.2;
const SPIN_SCREEN_RAD_S = 16.0;
const INTERMITTENT_INTERVAL_S = 4.5;
const INTERMITTENT_WETNESS_TRIGGER = 0.24;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Cycle wiper / spin-screen switch mode: off -> intermittent -> on -> off. */
export function cycleWiperMode(mode: WiperMode): WiperMode {
  if (mode === 'off') return 'intermittent';
  if (mode === 'intermittent') return 'on';
  return 'off';
}

/** Compute instantaneous windshield spray / mist intensity in [0, 1]. */
export function computeSprayRate(input: WindshieldWeatherInput): number {
  if (input.isSubmerged) return 0.95;

  const waveFactor = clamp((input.hsM - 0.35) / 3.0, 0, 1);
  const windFactor = clamp((input.windKn - 8) / 38, 0, 1);
  const speedScale = input.isPlaning ? 1.55 : 1.0;
  const speedFactor = clamp((Math.max(0, input.sogMs) / 14) * speedScale, 0, 1.35);

  // Dynamic bow spray rises with wave height, wind, and forward speed.
  const bowSpray = waveFactor * (0.28 + 0.45 * windFactor + 0.45 * speedFactor);
  // Strong wind + waves still drive mist across a stationary pilothouse.
  const windDrift = windFactor * (0.14 + 0.22 * waveFactor);
  // Dense fog or precipitation leaves fine mist on glass.
  const fogMist = input.visibilityM < 1200
    ? clamp((1200 - input.visibilityM) / 1200, 0, 1) * 0.22
    : 0;
  // Bow-slamming pitch into steep waves pushes green-water spray up onto the glass.
  const slamSpray = input.pitchRad < -0.025 && input.hsM > 1.0
    ? clamp((-input.pitchRad - 0.025) / 0.08, 0, 1) * clamp((input.hsM - 1.0) / 2.2, 0, 1) * 0.45
    : 0;

  return clamp(bowSpray + windDrift + fogMist + slamSpray, 0, 1);
}

/**
 * Pure simulation model for windshield wetness, pendulum wiper kinematics,
 * Kent Clear-View Spin Screen rotation, and wiper swish audio edge triggers.
 */
export class WindshieldWeatherModel {
  private wetness = 0;
  private wiperPhase = -Math.PI * 0.5;
  private wiperAngleRad = WIPER_PARK_RAD;
  private intermittentTimerS = INTERMITTENT_INTERVAL_S * 0.5;
  private sweepActive = false;
  private prevSweepSign = -1;
  private spinScreenRad = 0;

  reset(): void {
    this.wetness = 0;
    this.wiperPhase = -Math.PI * 0.5;
    this.wiperAngleRad = WIPER_PARK_RAD;
    this.intermittentTimerS = INTERMITTENT_INTERVAL_S * 0.5;
    this.sweepActive = false;
    this.prevSweepSign = -1;
    this.spinScreenRad = 0;
  }

  step(input: WindshieldWeatherInput): WindshieldWeatherState {
    const dt = clamp(input.realDt, 0, 0.2);
    const sprayIntensity = computeSprayRate(input);

    let wiperActive = false;
    let wiperSwishEdge = false;

    if (input.wiperMode === 'on') {
      wiperActive = true;
      this.sweepActive = true;
      this.intermittentTimerS = 0;
      const prevAngle = this.wiperAngleRad;
      this.wiperPhase += WIPER_FREQ_RAD_S * dt;
      this.wiperAngleRad = Math.sin(this.wiperPhase) * WIPER_AMPLITUDE_RAD;
      this.spinScreenRad = (this.spinScreenRad + SPIN_SCREEN_RAD_S * dt) % (Math.PI * 2);

      const sign = this.wiperAngleRad >= 0 ? 1 : -1;
      if (sign !== this.prevSweepSign && Math.abs(prevAngle - this.wiperAngleRad) > 1e-4) {
        if (this.wetness > 0.12) wiperSwishEdge = true;
        this.prevSweepSign = sign;
      }
    } else if (input.wiperMode === 'intermittent') {
      if (!this.sweepActive) {
        this.intermittentTimerS += dt;
        if (
          this.intermittentTimerS >= INTERMITTENT_INTERVAL_S ||
          this.wetness > INTERMITTENT_WETNESS_TRIGGER
        ) {
          this.sweepActive = true;
          this.intermittentTimerS = 0;
          this.wiperPhase = -Math.PI * 0.5;
          this.prevSweepSign = -1;
        }
      }

      if (this.sweepActive) {
        wiperActive = true;
        const prevAngle = this.wiperAngleRad;
        this.wiperPhase += WIPER_FREQ_RAD_S * dt;
        this.spinScreenRad = (this.spinScreenRad + SPIN_SCREEN_RAD_S * dt) % (Math.PI * 2);

        // One full out-and-back cycle spans 2π radians starting from -π/2.
        if (this.wiperPhase >= Math.PI * 1.5) {
          this.wiperPhase = -Math.PI * 0.5;
          this.wiperAngleRad = WIPER_PARK_RAD;
          this.sweepActive = false;
          this.prevSweepSign = -1;
        } else {
          this.wiperAngleRad = Math.sin(this.wiperPhase) * WIPER_AMPLITUDE_RAD;
          const sign = this.wiperAngleRad >= 0 ? 1 : -1;
          if (sign !== this.prevSweepSign && Math.abs(prevAngle - this.wiperAngleRad) > 1e-4) {
            if (this.wetness > 0.12) wiperSwishEdge = true;
            this.prevSweepSign = sign;
          }
        }
      } else {
        this.wiperAngleRad = this.returnTowardPark(dt);
      }
    } else {
      this.sweepActive = false;
      this.intermittentTimerS = 0;
      this.wiperPhase = -Math.PI * 0.5;
      this.prevSweepSign = -1;
      this.wiperAngleRad = this.returnTowardPark(dt);
    }

    const dryRate = wiperActive ? 0.55 : 0.055;
    this.wetness = clamp(this.wetness + (sprayIntensity * 0.38 - dryRate) * dt, 0, 1);

    return {
      sprayIntensity,
      wetness: this.wetness,
      wiperMode: input.wiperMode,
      wiperActive,
      wiperAngleRad: this.wiperAngleRad,
      spinScreenRad: this.spinScreenRad,
      wiperSwishEdge,
    };
  }

  private returnTowardPark(dt: number): number {
    const diff = WIPER_PARK_RAD - this.wiperAngleRad;
    const maxStep = WIPER_RETURN_RAD_S * dt;
    if (Math.abs(diff) <= maxStep) return WIPER_PARK_RAD;
    return this.wiperAngleRad + Math.sign(diff) * maxStep;
  }
}

/**
 * Compute gentle eye-stabilizing counter-pitch and counter-roll offsets
 * for bridge view when horizon stabilization is enabled.
 */
export function computeHorizonStabilizedCompensation(
  shipPitch: number,
  shipRoll: number,
  enabled: boolean,
): { pitchCompRad: number; rollCompRad: number } {
  if (!enabled) {
    return { pitchCompRad: 0, rollCompRad: 0 };
  }
  return {
    pitchCompRad: clamp(-shipPitch * 0.55, -0.16, 0.16),
    rollCompRad: clamp(-shipRoll * 0.72, -0.28, 0.28),
  };
}
