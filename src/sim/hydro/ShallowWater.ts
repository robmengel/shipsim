// Shallow-water corrections to MMG hydrodynamic derivatives and added masses as h/T -> 1.

import { clamp } from '../core/math';

export interface ShallowMultipliers {
  yvMult: number;
  nvMult: number;
  nrMult: number;
  myMult: number;
  jzMult: number;
  resistanceMult: number;
}

export const DEEP_WATER_MULTIPLIERS: ShallowMultipliers = {
  yvMult: 1,
  nvMult: 1,
  nrMult: 1,
  myMult: 1,
  jzMult: 1,
  resistanceMult: 1,
};

export function shallowWaterMultipliers(hOverT: number): ShallowMultipliers {
  if (!Number.isFinite(hOverT) || hOverT <= 0 || hOverT >= 6) {
    return DEEP_WATER_MULTIPLIERS;
  }
  const q = clamp(1 / Math.max(hOverT, 1.08), 0, 0.926);
  const q2 = q * q;
  const q3 = q2 * q;
  return {
    yvMult: 1 + 2.2 * q2,
    nvMult: 1 + 0.8 * q3,
    nrMult: 1 + 2.6 * q2,
    myMult: 1 + 1.2 * q2,
    jzMult: 1 + 1.1 * q2,
    resistanceMult: 1 + 0.65 * q2,
  };
}
