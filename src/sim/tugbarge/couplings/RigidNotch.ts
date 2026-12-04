// Integrated tug-barge (ITB): rigidly locks tug roll/pitch/heave into the barge stern notch.

import { G, RHO_FRESH } from '../../../shared/units';
import type { Vessel } from '../../vessel/Vessel';
import { COUPLING_LIMITS } from '../CouplingLimits';

export interface NotchGeometry {
  notchDepth: number;
  xBargePin: number;
  xTugPin: number;
  /** Center-to-center distance from tug midship to barge midship along +fwd (m). */
  centerDistM: number;
}

export function notchGeometry(barge: Vessel, tug: Vessel): NotchGeometry {
  const notchDepth = barge.def.visual.notch?.depth ?? 16.5;
  const xBargePin = -barge.L / 2 + notchDepth - 8.0;
  const xTugPin = tug.L / 2 - 7.5;
  return {
    notchDepth,
    xBargePin,
    xTugPin,
    centerDistM: xTugPin - xBargePin,
  };
}

export interface VerticalCouplingLoad {
  loadRatio: number;
  forceN: number;
  relPitchRad: number;
}

/** Constrains tug to barge's vertical rigid plane and computes clamping notch loads. */
export function stepRigidNotchVertical(
  barge: Vessel,
  tug: Vessel,
  tugWaveHeave: number,
  tugWavePitch: number,
  horizPinForceN: number,
): VerticalCouplingLoad {
  const geom = notchGeometry(barge, tug);
  tug.pitch = barge.pitch;
  tug.roll = barge.roll;
  tug.heave = barge.heave - geom.centerDistM * barge.pitch;

  // Resisted hydrostatic heave & pitch mismatch in the notch creates vertical wedge/pad loads.
  const tugAw = 0.78 * tug.L * tug.B;
  const vertBuoyForce = Math.abs(RHO_FRESH * G * tugAw * (tug.heave - tugWaveHeave));
  const gmL = tug.L; // longitudinal metacentric scale approx O(L)
  const pitchMoment = RHO_FRESH * G * ((tugAw * tug.L * tug.L) / 12) * Math.abs(barge.pitch - tugWavePitch);
  const clampShear = pitchMoment / Math.max(geom.xTugPin + 0.25 * gmL, 6);
  const forceN = Math.hypot(horizPinForceN, vertBuoyForce + clampShear);

  return {
    loadRatio: forceN / COUPLING_LIMITS.itb.maxForceN,
    forceN,
    relPitchRad: 0,
  };
}
