// Accumulates hull damage from grounding scrapes and wave hull-girder overload,
// triggering hull breach, midship structural breakup, and progressive flooding.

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
    girderStress: 0,
    girderHogging: true,
    structuralFatigue: 0,
    isGrounded: false,
    isBroken: false,
    isSunk: false,
  };
}

export function stepDamageModel(
  state: DamageState,
  scrapePowerW: number,
  maxLocalSpeedMs: number,
  minUkc: number | null,
  girderStress: number,
  girderHogging: boolean,
  fatigueLimit: number,
  massKg: number,
  lengthM: number,
  beamM: number,
  depthMouldedM: number,
  draftM: number,
  dt: number,
): void {
  state.isGrounded = minUkc !== null && minUkc < -0.02;
  state.girderStress = girderStress;
  state.girderHogging = girderHogging;

  // Grounding scrape damage (low-speed touching < ~1.5 kn does not tear plating).
  if (scrapePowerW > 0 && maxLocalSpeedMs > 0.75) {
    const massScale = Math.max(massKg / 1_000_000, 0.5);
    const damageRate = Math.max(0, scrapePowerW - 25_000) / (120_000 * massScale);
    state.hullIntegrity = clamp(state.hullIntegrity - damageRate * dt, 0, 100);
  }

  // Wave hull-girder fatigue & breakup.
  if (!state.isBroken && girderStress > 0.95) {
    const excess = girderStress - 0.95;
    const fatigueRate = Math.pow(excess, 1.5) * 140;
    state.structuralFatigue = clamp(state.structuralFatigue + (fatigueRate / Math.max(fatigueLimit / 100, 0.2)) * dt, 0, 100);
    state.hullIntegrity = clamp(state.hullIntegrity - excess * 8.0 * dt, 0, 100);
  }

  if (!state.isBroken && (state.structuralFatigue >= 100 || (girderStress >= 1.48 && state.structuralFatigue >= 25))) {
    state.isBroken = true;
    state.structuralFatigue = 100;
    state.hullIntegrity = Math.min(state.hullIntegrity, 10);
  }

  if (state.isBroken) {
    state.breachArea = Math.max(state.breachArea, 2.5);
  } else if (state.hullIntegrity < 85) {
    state.breachArea = 0.015 * ((85 - state.hullIntegrity) / 85) ** 1.5;
  } else {
    state.breachArea = 0;
  }

  if (state.breachArea > 0 && (state.isBroken || minUkc === null || minUkc < 2 || state.floodFraction > 0)) {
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
