// Accumulates hull damage from grounding scrapes and updates flooding / sunk state.

import type { DamageSnapshot } from '../../shared/types';
import { clamp } from '../core/math';
import { stepFlooding } from './Flooding';

export interface DamageState extends DamageSnapshot {
  breachArea: number;
}

export function createDamageState(): DamageState {
  return {
    hullIntegrity: 100,
    breachArea: 0,
    floodFraction: 0,
    isGrounded: false,
    isSunk: false,
  };
}

export function stepDamageModel(
  state: DamageState,
  scrapePowerW: number,
  maxLocalSpeedMs: number,
  minUkc: number | null,
  massKg: number,
  lengthM: number,
  beamM: number,
  depthMouldedM: number,
  draftM: number,
  dt: number,
): void {
  state.isGrounded = minUkc !== null && minUkc < -0.02;

  // Low-speed kissing/settling (< ~1.5 kn) does not tear plating.
  if (scrapePowerW > 0 && maxLocalSpeedMs > 0.75) {
    const massScale = Math.max(massKg / 1_000_000, 0.5);
    const damageRate = Math.max(0, scrapePowerW - 25_000) / (120_000 * massScale);
    state.hullIntegrity = clamp(state.hullIntegrity - damageRate * dt, 0, 100);
  }

  if (state.hullIntegrity < 85) {
    state.breachArea = 0.015 * ((85 - state.hullIntegrity) / 85) ** 1.5;
  } else {
    state.breachArea = 0;
  }

  if (state.breachArea > 0 && (minUkc === null || minUkc < 2 || state.floodFraction > 0)) {
    state.floodFraction = stepFlooding(
      state.floodFraction,
      state.breachArea,
      lengthM,
      beamM,
      depthMouldedM,
      draftM,
      dt,
    );
  }

  if (state.floodFraction >= 1) {
    state.isSunk = true;
  }
}
