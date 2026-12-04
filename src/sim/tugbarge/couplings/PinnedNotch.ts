// Articulated tug-barge (ATB, e.g. Intercon/Articouple): locks heave/roll at the transverse
// pins while allowing free pitch articulation about the pin axis; enforces pin load & angle limits.

import { DEG, G, RHO_FRESH } from '../../../shared/units';
import { clamp } from '../../core/math';
import type { SeakeepingStepResult } from '../../hydro/Seakeeping';
import type { Vessel } from '../../vessel/Vessel';
import { COUPLING_LIMITS } from '../CouplingLimits';
import { notchGeometry, type VerticalCouplingLoad } from './RigidNotch';

export interface PinnedNotchState {
  pitch: number;
  pitchVel: number;
}

export function createPinnedNotchState(): PinnedNotchState {
  return { pitch: 0, pitchVel: 0 };
}

/**
 * Integrates 1DOF tug pitch about the transverse Intercon pin axis, locks pin vertical coincidence
 * and relative roll, and returns vertical+horizontal pin shear load and relative pitch.
 */
export function stepPinnedNotchVertical(
  state: PinnedNotchState,
  barge: Vessel,
  tug: Vessel,
  tugSea: SeakeepingStepResult | null,
  horizPinForceN: number,
  dt: number,
): VerticalCouplingLoad {
  const geom = notchGeometry(barge, tug);
  const xP = geom.xTugPin;
  const zPin = barge.heave + geom.xBargePin * barge.pitch;

  if (!tugSea || dt <= 0) {
    state.pitch = barge.pitch;
    state.pitchVel = 0;
    tug.pitch = barge.pitch;
    tug.roll = barge.roll;
    tug.heave = zPin - xP * tug.pitch;
    return {
      loadRatio: horizPinForceN / COUPLING_LIMITS.atb.maxForceN,
      forceN: horizPinForceN,
      relPitchRad: 0,
    };
  }

  // Exact waterplane inertia about the pin axis (I_p = I_yy0 + x_p^2 * A_w).
  const tugAw = 0.78 * tug.L * tug.B;
  const iYy0 = (tugAw * tug.L * tug.L) / 12;
  const iPin = iYy0 + xP * xP * tugAw;
  const dEff = Math.max(tug.def.dimensions.draft, 1);

  // Wave equilibrium pitch about the pin due to both local wave slope & pin height discrepancy.
  const pinWaterGap = tugSea.heave + xP * tugSea.pitch - zPin;
  const targetPitch = clamp(tugSea.pitch - ((xP * tugAw) / iPin) * pinWaterGap, -0.35, 0.35);

  // Natural pitch frequency about the pin axis & quadratic + linear hydrodynamic damping.
  const kOverM = (G * (iPin / tugAw)) / (2.0 * dEff * ((tug.L * tug.L) / 16 + xP * xP));
  const wP = Math.sqrt(Math.max(kOverM, 0.25));
  const zP = 0.34;
  const maxRel = COUPLING_LIMITS.atb.maxRelPitchRad;

  const nSub = Math.max(1, Math.ceil(dt / 0.015));
  const subDt = dt / nSub;
  for (let s = 0; s < nSub; s++) {
    const rel = state.pitch - barge.pitch;
    // Progressive mechanical snubber engages near pin travel limits (> 10.5 deg).
    const snubber =
      Math.abs(rel) > maxRel ? -45 * (Math.abs(rel) - maxRel) * Math.sign(rel) - 4 * state.pitchVel : 0;
    const acc = wP * wP * (targetPitch - state.pitch) - 2 * zP * wP * state.pitchVel + snubber;
    state.pitchVel += acc * subDt;
    state.pitch += state.pitchVel * subDt;
  }

  tug.pitch = clamp(state.pitch, -0.35, 0.35);
  tug.roll = barge.roll;
  tug.heave = zPin - xP * tug.pitch;

  // Vertical pin shear from constrained heave imbalance between tug & local wave surface.
  const vertPinShear = Math.abs(RHO_FRESH * G * tugAw * (tug.heave - tugSea.heave));
  const forceN = Math.hypot(horizPinForceN, vertPinShear);
  const relPitchRad = tug.pitch - barge.pitch;
  const loadRatio = Math.max(Math.abs(relPitchRad) / (10.5 * DEG), forceN / COUPLING_LIMITS.atb.maxForceN);

  return { loadRatio, forceN, relPitchRad };
}
