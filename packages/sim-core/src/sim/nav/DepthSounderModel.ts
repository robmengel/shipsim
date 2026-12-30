// Headless depth-sounder echogram history, forward seabed look-ahead, and UKC shoal alarm FSM.
// Pure TypeScript with zero browser, timer, or rendering dependencies.

import { FOOT, mToFt } from '../../shared/units';
import { clamp } from '../core/math';
import type { DepthField } from '../bathymetry/DepthField';
import type { Geo } from '../world/Geo';

export const SOUNDER_SCALES_FT = [30, 60, 120, 300] as const;
export type SounderScaleFt = (typeof SOUNDER_SCALES_FT)[number];
export type SounderRangeMode = 'auto' | SounderScaleFt;

export const SOUNDER_ALARM_PRESETS_FT = [1, 2, 3, 5, 8, 12] as const;

export type ShoalAlarmState = 'clear' | 'caution' | 'alarm' | 'grounded';

const RANGE_CYCLE: readonly SounderRangeMode[] = ['auto', 30, 60, 120, 300];
const FORWARD_SAMPLE_COUNT = 8;
const FORWARD_INTERVAL_SIM_S = 0.5;
const AUTO_SCALE_SAMPLE_WINDOW = 60;

export interface DepthSample {
  simTime: number;
  depthM: number | null;
  draftM: number;
  squatM: number;
  ukcM: number | null;
  isGrounded: boolean;
}

export interface ForwardSoundingPoint {
  distAheadM: number;
  depthM: number | null;
}

export interface SounderUpdateInput {
  simTime: number;
  depthM: number | null;
  draftM: number;
  squatM: number;
  ukcM: number | null;
  isGrounded: boolean;
  east?: number;
  north?: number;
  headingRad?: number;
  lengthM?: number;
  waterLevelM?: number;
  depthField?: DepthField | null;
  geo?: Geo | null;
}

export interface SounderSnapshot {
  samples: readonly DepthSample[];
  forwardProfile: readonly ForwardSoundingPoint[];
  currentDepthM: number | null;
  draftM: number;
  squatM: number;
  keelM: number;
  ukcM: number | null;
  minAheadDepthM: number | null;
  isGrounded: boolean;
  rangeMode: SounderRangeMode;
  resolvedScaleFt: SounderScaleFt;
  alarmThresholdFt: number;
  alarmState: ShoalAlarmState;
  alarmAcked: boolean;
  unackedAlarm: boolean;
  alarmJustTriggered: boolean;
  sampleIntervalSimS: number;
  maxSamples: number;
}

export const EMPTY_SOUNDER_SNAPSHOT: SounderSnapshot = {
  samples: [],
  forwardProfile: [],
  currentDepthM: null,
  draftM: 0,
  squatM: 0,
  keelM: 0,
  ukcM: null,
  minAheadDepthM: null,
  isGrounded: false,
  rangeMode: 'auto',
  resolvedScaleFt: 60,
  alarmThresholdFt: 3,
  alarmState: 'clear',
  alarmAcked: false,
  unackedAlarm: false,
  alarmJustTriggered: false,
  sampleIntervalSimS: 1.0,
  maxSamples: 180,
};

export function resolveSounderScaleFt(
  mode: SounderRangeMode,
  maxObservedDepthFt: number,
  prevScaleFt: SounderScaleFt = 60,
): SounderScaleFt {
  if (mode !== 'auto') return mode;
  const observed = Number.isFinite(maxObservedDepthFt) ? Math.max(0, maxObservedDepthFt) : 0;
  const target = Math.max(12, observed) * 1.15;
  let chosen: SounderScaleFt = 300;
  for (const s of SOUNDER_SCALES_FT) {
    if (s >= target) {
      chosen = s;
      break;
    }
  }
  if (chosen < prevScaleFt && observed >= prevScaleFt * 0.72) {
    return prevScaleFt;
  }
  return chosen;
}

export class DepthSounderModel {
  readonly maxSamples: number;
  readonly sampleIntervalSimS: number;
  readonly alarmClearHysteresisM: number;

  private samples: DepthSample[] = [];
  private forwardProfile: ForwardSoundingPoint[] = [];
  private lastSampleSimTime = -Infinity;
  private lastForwardSimTime = -Infinity;
  private rangeMode: SounderRangeMode = 'auto';
  private resolvedScaleFt: SounderScaleFt = 60;
  private alarmThresholdFt = 3;
  private alarmState: ShoalAlarmState = 'clear';
  private alarmAcked = false;

  constructor(opts?: {
    maxSamples?: number;
    sampleIntervalSimS?: number;
    alarmClearHysteresisM?: number;
  }) {
    this.maxSamples = opts?.maxSamples ?? 180;
    this.sampleIntervalSimS = opts?.sampleIntervalSimS ?? 1.0;
    this.alarmClearHysteresisM = opts?.alarmClearHysteresisM ?? 0.35;
  }

  getRangeMode(): SounderRangeMode {
    return this.rangeMode;
  }

  getResolvedScaleFt(): SounderScaleFt {
    return this.resolvedScaleFt;
  }

  getAlarmThresholdFt(): number {
    return this.alarmThresholdFt;
  }

  setRangeMode(mode: SounderRangeMode): void {
    this.rangeMode = mode;
    if (mode !== 'auto') {
      this.resolvedScaleFt = mode;
    }
  }

  cycleRangeMode(): SounderRangeMode {
    const idx = RANGE_CYCLE.indexOf(this.rangeMode);
    const next = RANGE_CYCLE[(idx + 1) % RANGE_CYCLE.length] ?? 'auto';
    this.setRangeMode(next);
    return next;
  }

  setAlarmThresholdFt(ft: number): void {
    if (!Number.isFinite(ft)) return;
    const min = SOUNDER_ALARM_PRESETS_FT[0];
    const max = SOUNDER_ALARM_PRESETS_FT[SOUNDER_ALARM_PRESETS_FT.length - 1];
    this.alarmThresholdFt = clamp(ft, min, max);
  }

  stepAlarmThreshold(dir: -1 | 1): number {
    let idx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < SOUNDER_ALARM_PRESETS_FT.length; i++) {
      const dist = Math.abs(SOUNDER_ALARM_PRESETS_FT[i]! - this.alarmThresholdFt);
      if (dist < bestDist) {
        bestDist = dist;
        idx = i;
      }
    }
    const nextIdx = clamp(idx + dir, 0, SOUNDER_ALARM_PRESETS_FT.length - 1);
    this.alarmThresholdFt = SOUNDER_ALARM_PRESETS_FT[nextIdx]!;
    return this.alarmThresholdFt;
  }

  ackAlarm(): void {
    if (this.alarmState === 'alarm' || this.alarmState === 'grounded') {
      this.alarmAcked = true;
    }
  }

  clear(): void {
    this.samples = [];
    this.forwardProfile = [];
    this.lastSampleSimTime = -Infinity;
    this.lastForwardSimTime = -Infinity;
    this.alarmState = 'clear';
    this.alarmAcked = false;
    if (this.rangeMode === 'auto') {
      this.resolvedScaleFt = 60;
    }
  }

  update(input: SounderUpdateInput): SounderSnapshot {
    const simTime = Number.isFinite(input.simTime) ? input.simTime : 0;
    const draftM = Number.isFinite(input.draftM) ? Math.max(0, input.draftM) : 0;
    const squatM = Number.isFinite(input.squatM) ? Math.max(0, input.squatM) : 0;
    const keelM = draftM + squatM;
    const currentDepthM =
      input.depthM !== null && Number.isFinite(input.depthM) ? Math.max(0, input.depthM) : null;
    const ukcM = input.ukcM !== null && Number.isFinite(input.ukcM) ? input.ukcM : null;

    if (this.samples.length > 0 && simTime < this.lastSampleSimTime - 0.5) {
      this.clear();
    }

    if (this.samples.length === 0 || simTime - this.lastSampleSimTime >= this.sampleIntervalSimS) {
      this.samples.push({
        simTime,
        depthM: currentDepthM,
        draftM,
        squatM,
        ukcM,
        isGrounded: input.isGrounded,
      });
      this.lastSampleSimTime = simTime;
      if (this.samples.length > this.maxSamples) {
        this.samples.splice(0, this.samples.length - this.maxSamples);
      }
    }

    const canSampleForward =
      Boolean(input.depthField) &&
      Boolean(input.geo) &&
      Number.isFinite(input.east) &&
      Number.isFinite(input.north) &&
      Number.isFinite(input.headingRad);

    if (canSampleForward) {
      if (this.forwardProfile.length === 0 || Math.abs(simTime - this.lastForwardSimTime) >= FORWARD_INTERVAL_SIM_S) {
        const lengthM =
          Number.isFinite(input.lengthM) && (input.lengthM as number) > 0 ? (input.lengthM as number) : 100;
        const sinH = Math.sin(input.headingRad!);
        const cosH = Math.cos(input.headingRad!);
        const bowE = input.east! + 0.5 * lengthM * sinH;
        const bowN = input.north! + 0.5 * lengthM * cosH;
        const totalAheadM = clamp(Math.max(200, lengthM * 1.6), 200, 560);
        const hasWaterLevel = Number.isFinite(input.waterLevelM);
        const pts: ForwardSoundingPoint[] = [];
        for (let k = 1; k <= FORWARD_SAMPLE_COUNT; k++) {
          const distAheadM = (totalAheadM * k) / FORWARD_SAMPLE_COUNT;
          const e = bowE + distAheadM * sinH;
          const n = bowN + distAheadM * cosH;
          const raw = hasWaterLevel
            ? input.depthField!.sampleDepthLocal(input.geo!, e, n, input.waterLevelM!)
            : input.depthField!.sampleDepthLocal(input.geo!, e, n);
          const depthM = raw !== null && Number.isFinite(raw) ? Math.max(0, raw) : null;
          pts.push({ distAheadM, depthM });
        }
        this.forwardProfile = pts;
        this.lastForwardSimTime = simTime;
      }
    } else if (this.forwardProfile.length > 0) {
      this.forwardProfile = [];
      this.lastForwardSimTime = -Infinity;
    }

    let minAheadDepthM: number | null = null;
    let maxObservedM = Math.max(keelM, currentDepthM ?? 0);
    for (const pt of this.forwardProfile) {
      if (pt.depthM !== null) {
        if (minAheadDepthM === null || pt.depthM < minAheadDepthM) {
          minAheadDepthM = pt.depthM;
        }
        if (pt.depthM > maxObservedM) maxObservedM = pt.depthM;
      }
    }

    const winStart = Math.max(0, this.samples.length - AUTO_SCALE_SAMPLE_WINDOW);
    for (let i = winStart; i < this.samples.length; i++) {
      const s = this.samples[i]!;
      const sampleKeel = s.draftM + s.squatM;
      if (sampleKeel > maxObservedM) maxObservedM = sampleKeel;
      if (s.depthM !== null && s.depthM > maxObservedM) maxObservedM = s.depthM;
    }

    this.resolvedScaleFt = resolveSounderScaleFt(
      this.rangeMode,
      mToFt(maxObservedM),
      this.resolvedScaleFt,
    );

    const threshM = this.alarmThresholdFt * FOOT;
    const prevAlert = this.alarmState === 'alarm' || this.alarmState === 'grounded';
    const aheadShoal = minAheadDepthM !== null && minAheadDepthM - keelM <= threshM;

    let nextState: ShoalAlarmState;
    if (input.isGrounded) {
      nextState = 'grounded';
    } else if (ukcM !== null) {
      if (ukcM <= threshM || (prevAlert && ukcM <= threshM + this.alarmClearHysteresisM)) {
        nextState = 'alarm';
      } else if (ukcM <= threshM * 1.75 || aheadShoal) {
        nextState = 'caution';
      } else {
        nextState = 'clear';
      }
    } else if (aheadShoal) {
      nextState = 'caution';
    } else {
      nextState = 'clear';
    }

    if (nextState === 'clear' || nextState === 'caution') {
      this.alarmAcked = false;
    }
    const isAlert = nextState === 'alarm' || nextState === 'grounded';
    const alarmJustTriggered = isAlert && !prevAlert && !this.alarmAcked;
    this.alarmState = nextState;

    return {
      samples: this.samples.slice(),
      forwardProfile: this.forwardProfile.slice(),
      currentDepthM,
      draftM,
      squatM,
      keelM,
      ukcM,
      minAheadDepthM,
      isGrounded: input.isGrounded,
      rangeMode: this.rangeMode,
      resolvedScaleFt: this.resolvedScaleFt,
      alarmThresholdFt: this.alarmThresholdFt,
      alarmState: this.alarmState,
      alarmAcked: this.alarmAcked,
      unackedAlarm: isAlert && !this.alarmAcked,
      alarmJustTriggered,
      sampleIntervalSimS: this.sampleIntervalSimS,
      maxSamples: this.maxSamples,
    };
  }
}
