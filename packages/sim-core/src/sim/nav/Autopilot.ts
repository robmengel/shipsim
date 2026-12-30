// Headless PD + bounded-integral heading-hold autopilot (STBY / HDG / TRACK).
// Pure TypeScript with zero browser, timer, or rendering dependencies.

import { DEG, radToDeg } from '../../shared/units';
import { approach, clamp, wrap2Pi, wrapPi } from '../core/math';

export type AutopilotMode = 'stby' | 'hdg' | 'track';
export type AutopilotStatus = 'standby' | 'engaged' | 'low_speed' | 'astern' | 'unavailable';

export interface AutopilotVesselProfile {
  lengthM: number;
  maxRudderRad: number;
  isPlaning: boolean;
}

export interface AutopilotInput {
  /** Current vessel true heading (rad, clockwise from north). */
  headingRad: number;
  /** Current yaw rate (rad/s, + turning starboard). */
  yawRateRadS: number;
  /** Longitudinal surge speed through water (m/s). */
  surgeMs: number;
  /** Current commanded engine order (-1..1). */
  throttle: number;
  /** True when vessel cannot accept automatic steering (grounded, broken, sunk, moored). */
  inhibited?: boolean;
  /** External desired heading (rad) supplied by route guidance when mode === 'track'. */
  trackTargetHeadingRad?: number | null;
}

export interface AutopilotSnapshot {
  mode: AutopilotMode;
  status: AutopilotStatus;
  targetHeadingDeg: number;
  targetHeadingRad: number;
  headingErrorRad: number;
  rudderCmdRad: number;
  trimRad: number;
}

function wrapDeg360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

function roundHeadingRad(rad: number): number {
  const deg = wrapDeg360(Math.round(radToDeg(wrap2Pi(rad))));
  return wrap2Pi(deg * DEG);
}

export class HeadingAutopilot {
  private profile: AutopilotVesselProfile;
  private mode: AutopilotMode = 'stby';
  private targetHeadingRad = 0;
  private integralRad = 0;
  private lastRudderCmdRad = 0;

  constructor(profile: AutopilotVesselProfile) {
    this.profile = {
      lengthM: Math.max(15, profile.lengthM),
      maxRudderRad: Math.max(0.05, profile.maxRudderRad),
      isPlaning: Boolean(profile.isPlaning),
    };
  }

  setVesselProfile(profile: AutopilotVesselProfile): void {
    const nextLen = Math.max(15, profile.lengthM);
    const nextMaxRud = Math.max(0.05, profile.maxRudderRad);
    const nextPlaning = Boolean(profile.isPlaning);
    const changed =
      Math.abs(nextLen - this.profile.lengthM) > 1e-3 ||
      Math.abs(nextMaxRud - this.profile.maxRudderRad) > 1e-4 ||
      nextPlaning !== this.profile.isPlaning;
    if (!changed) return;
    this.profile = {
      lengthM: nextLen,
      maxRudderRad: nextMaxRud,
      isPlaning: nextPlaning,
    };
    const rudCap = nextMaxRud * 0.88;
    const trimCap = rudCap * 0.3;
    this.integralRad = clamp(this.integralRad, -trimCap, trimCap);
    this.lastRudderCmdRad = clamp(this.lastRudderCmdRad, -rudCap, rudCap);
  }

  getMode(): AutopilotMode {
    return this.mode;
  }

  getTargetHeadingRad(): number {
    return this.targetHeadingRad;
  }

  getTargetHeadingDeg(): number {
    return wrapDeg360(radToDeg(this.targetHeadingRad));
  }

  engageHeading(headingRad: number): void {
    this.mode = 'hdg';
    this.targetHeadingRad = wrap2Pi(Number.isFinite(headingRad) ? headingRad : 0);
    this.integralRad = 0;
    this.lastRudderCmdRad = 0;
  }

  engageTrack(fallbackHeadingRad: number): void {
    this.mode = 'track';
    this.targetHeadingRad = wrap2Pi(Number.isFinite(fallbackHeadingRad) ? fallbackHeadingRad : 0);
    this.integralRad = 0;
    this.lastRudderCmdRad = 0;
  }

  disengage(): void {
    this.mode = 'stby';
    this.integralRad = 0;
    this.lastRudderCmdRad = 0;
  }

  toggleHeadingHold(currentHeadingRad: number): AutopilotMode {
    if (this.mode === 'stby') {
      this.engageHeading(roundHeadingRad(Number.isFinite(currentHeadingRad) ? currentHeadingRad : 0));
    } else {
      this.disengage();
    }
    return this.mode;
  }

  setTargetHeadingDeg(deg: number): void {
    if (!Number.isFinite(deg)) return;
    const nextRad = wrap2Pi(wrapDeg360(deg) * DEG);
    if (Math.abs(wrapPi(nextRad - this.targetHeadingRad)) > 10 * DEG) {
      this.integralRad *= 0.5;
    }
    this.targetHeadingRad = nextRad;
  }

  nudgeTargetHeadingDeg(deltaDeg: number): void {
    if (!Number.isFinite(deltaDeg)) return;
    const curDeg = this.getTargetHeadingDeg();
    const raw = curDeg + deltaDeg;
    const nextDeg = Math.abs(deltaDeg) >= 1 ? wrapDeg360(Math.round(raw)) : wrapDeg360(raw);
    this.setTargetHeadingDeg(nextDeg);
  }

  step(input: AutopilotInput, dtSimS: number): AutopilotSnapshot {
    const desiredRad =
      this.mode === 'track' &&
      input.trackTargetHeadingRad !== null &&
      input.trackTargetHeadingRad !== undefined &&
      Number.isFinite(input.trackTargetHeadingRad)
        ? wrap2Pi(input.trackTargetHeadingRad)
        : this.targetHeadingRad;

    const headingRad = Number.isFinite(input.headingRad) ? input.headingRad : 0;
    const yawRate = Number.isFinite(input.yawRateRadS) ? input.yawRateRadS : 0;
    const surgeMs = Number.isFinite(input.surgeMs) ? input.surgeMs : 0;
    const throttle = Number.isFinite(input.throttle) ? input.throttle : 0;
    const headingErrorRad = wrapPi(desiredRad - headingRad);
    const targetHeadingDeg = wrapDeg360(radToDeg(desiredRad));

    if (this.mode === 'stby') {
      return {
        mode: 'stby',
        status: 'standby',
        targetHeadingDeg,
        targetHeadingRad: desiredRad,
        headingErrorRad,
        rudderCmdRad: 0,
        trimRad: 0,
      };
    }

    if (input.inhibited) {
      this.disengage();
      return {
        mode: 'stby',
        status: 'unavailable',
        targetHeadingDeg,
        targetHeadingRad: desiredRad,
        headingErrorRad,
        rudderCmdRad: 0,
        trimRad: 0,
      };
    }

    const dt = clamp(Number.isFinite(dtSimS) ? dtSimS : 0, 0, 0.5);

    if (surgeMs < -0.35 || (throttle < -0.05 && surgeMs < 0.25)) {
      if (dt > 0) {
        this.integralRad *= Math.exp(-0.8 * dt);
        this.lastRudderCmdRad = approach(this.lastRudderCmdRad, 0, 20 * DEG * dt);
      } else {
        this.lastRudderCmdRad = 0;
      }
      return {
        mode: this.mode,
        status: 'astern',
        targetHeadingDeg,
        targetHeadingRad: desiredRad,
        headingErrorRad,
        rudderCmdRad: 0,
        trimRad: this.integralRad,
      };
    }

    if (surgeMs < 0.35 && throttle <= 0.02) {
      if (dt > 0) {
        this.integralRad *= Math.exp(-0.5 * dt);
      }
      this.lastRudderCmdRad = 0;
      return {
        mode: this.mode,
        status: 'low_speed',
        targetHeadingDeg,
        targetHeadingRad: desiredRad,
        headingErrorRad,
        rudderCmdRad: 0,
        trimRad: this.integralRad,
      };
    }

    const maxRud = Math.max(0.05, this.profile.maxRudderRad);
    const L = Math.max(15, this.profile.lengthM);
    const speed = Math.max(surgeMs, 2.5);
    const tau = clamp(L / speed, 2.5, 65);

    let kp: number;
    let kd: number;
    let ki: number;
    let rudLimit: number;
    if (this.profile.isPlaning) {
      const speedScale = clamp(7.5 / Math.max(surgeMs, 7.5), 0.22, 1.0);
      kp = 1.25 * speedScale;
      kd = clamp(0.32 * tau, 1.2, 6.0) * speedScale;
      ki = 0.04 * speedScale;
      rudLimit = maxRud * (surgeMs > 10 ? 0.5 : 0.8);
    } else {
      kp = 1.65;
      kd = clamp(0.55 * tau, 2.0, 32.0);
      ki = clamp(0.42 / tau, 0.007, 0.05);
      rudLimit = maxRud * 0.88;
    }

    const effectiveErr =
      Math.abs(headingErrorRad) < 0.25 * DEG && Math.abs(yawRate) < 0.0006 ? 0 : headingErrorRad;
    const pd = kp * effectiveErr - kd * yawRate;
    const maxTrim = rudLimit * 0.3;
    const maxTrimYawRate = clamp(0.08 / tau, 0.0012, 0.02);

    if (dt > 0) {
      if (
        Math.abs(headingErrorRad) < 12 * DEG &&
        Math.abs(yawRate) < maxTrimYawRate &&
        (Math.abs(pd + this.integralRad) < rudLimit * 0.95 ||
          Math.sign(effectiveErr) !== Math.sign(this.integralRad))
      ) {
        this.integralRad = clamp(this.integralRad + ki * effectiveErr * dt, -maxTrim, maxTrim);
      } else if (Math.abs(headingErrorRad) >= 15 * DEG) {
        this.integralRad *= Math.exp(-0.4 * dt);
      }
    }

    const rawCmd = clamp(pd + this.integralRad, -rudLimit, rudLimit);
    const slewRate = this.profile.isPlaning ? 35 * DEG : 18 * DEG;
    const cmd = dt > 0 ? approach(this.lastRudderCmdRad, rawCmd, slewRate * dt) : rawCmd;
    this.lastRudderCmdRad = cmd;

    return {
      mode: this.mode,
      status: 'engaged',
      targetHeadingDeg,
      targetHeadingRad: desiredRad,
      headingErrorRad,
      rudderCmdRad: cmd,
      trimRad: this.integralRad,
    };
  }
}
