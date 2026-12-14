// Sea-state and mechanical limits per tug-barge coupling type; warning & disconnect/parting logic.

import type { CouplingStatus, CouplingType } from '../../shared/types';
import { DEG } from '../../shared/units';
import { clamp } from '../core/math';

export interface CouplingLimitSpec {
  maxForceN: number;
  maxRelPitchRad: number;
  warnRatio: number;
  instantFailRatio: number;
  fatigueStartRatio: number;
  fatigueGain: number;
  failStatus: 'disconnected' | 'parted';
}

export const COUPLING_LIMITS: Record<CouplingType, CouplingLimitSpec> = {
  itb: {
    maxForceN: 5_200_000,
    maxRelPitchRad: 99 * DEG,
    warnRatio: 0.78,
    instantFailRatio: 1.9,
    fatigueStartRatio: 0.92,
    fatigueGain: 120,
    failStatus: 'disconnected',
  },
  atb: {
    maxForceN: 3_600_000,
    maxRelPitchRad: 10.5 * DEG,
    warnRatio: 0.72,
    instantFailRatio: 1.65,
    fatigueStartRatio: 0.85,
    fatigueGain: 180,
    failStatus: 'disconnected',
  },
  hawser: {
    maxForceN: 2_200_000,
    maxRelPitchRad: 99 * DEG,
    warnRatio: 0.72,
    instantFailRatio: 1.0,
    fatigueStartRatio: 0.78,
    fatigueGain: 240,
    failStatus: 'parted',
  },
};

export interface CouplingRuntimeState {
  status: CouplingStatus;
  loadRatio: number;
  forceN: number;
  relPitchRad: number;
  fatigue: number;
  hawserSpanM?: number;
}

export function createCouplingState(): CouplingRuntimeState {
  return {
    status: 'coupled',
    loadRatio: 0,
    forceN: 0,
    relPitchRad: 0,
    fatigue: 0,
  };
}

export function isCouplingActive(status: CouplingStatus): boolean {
  return status === 'coupled' || status === 'warning';
}

/** Updates coupling load telemetry and overload fatigue/failure state; returns resulting status. */
export function stepCouplingLimits(
  state: CouplingRuntimeState,
  type: CouplingType,
  loadRatio: number,
  forceN: number,
  relPitchRad: number,
  dt: number,
  hawserSpanM?: number,
): CouplingStatus {
  state.loadRatio = loadRatio;
  state.forceN = forceN;
  state.relPitchRad = relPitchRad;
  state.hawserSpanM = hawserSpanM;

  if (!isCouplingActive(state.status)) return state.status;

  const spec = COUPLING_LIMITS[type];
  const relPitchExceedsHard = type === 'atb' && Math.abs(relPitchRad) > 15 * DEG;

  if (loadRatio >= spec.instantFailRatio || relPitchExceedsHard) {
    state.fatigue = 100;
    state.status = spec.failStatus;
    return state.status;
  }

  if (dt > 0) {
    if (loadRatio > spec.fatigueStartRatio) {
      const ex = loadRatio - spec.fatigueStartRatio;
      state.fatigue = clamp(state.fatigue + spec.fatigueGain * ex * ex * dt, 0, 100);
    } else if (loadRatio < spec.warnRatio * 0.85) {
      state.fatigue = Math.max(0, state.fatigue - 2.5 * dt);
    }
  }

  if (state.fatigue >= 100) {
    state.status = spec.failStatus;
  } else if (loadRatio >= spec.warnRatio || state.fatigue >= 45) {
    state.status = 'warning';
  } else {
    state.status = 'coupled';
  }
  return state.status;
}
