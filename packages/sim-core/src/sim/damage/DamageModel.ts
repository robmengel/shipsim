// Accumulates hull damage from grounding scrapes and wave hull-girder overload,
// triggering hull breach, midship structural breakup, and progressive flooding.

import type { DamageSnapshot } from '../../shared/types';
import { clamp } from '../core/math';
import type { SeaworthinessDef } from '../vessel/VesselDefinition';
import { stepFlooding } from './Flooding';

export interface DamageState extends DamageSnapshot {
  breachArea: number;
  extraBreachArea: number;
  torpedoHits: number;
  lastHitByActorId: string | null;
  sunkCredited: boolean;
  damageListRad: number;
  damageTrimRad: number;
  shockRollRad: number;
  shockRollVel: number;
  shockHeaveM: number;
  shockHeaveVel: number;
}

export function createDamageState(): DamageState {
  return {
    hullIntegrity: 100,
    breachArea: 0,
    extraBreachArea: 0,
    torpedoHits: 0,
    lastHitByActorId: null,
    sunkCredited: false,
    damageListRad: 0,
    damageTrimRad: 0,
    shockRollRad: 0,
    shockRollVel: 0,
    shockHeaveM: 0,
    shockHeaveVel: 0,
    floodFraction: 0,
    girderStress: 0,
    girderHogging: true,
    structuralFatigue: 0,
    isGrounded: false,
    isBroken: false,
    isSunk: false,
  };
}

function stepShockSpring(state: DamageState, dt: number): void {
  if (dt <= 0) return;
  const kRoll = 3.2;
  const cRoll = 1.4;
  const rollAcc = -kRoll * state.shockRollRad - cRoll * state.shockRollVel;
  state.shockRollVel += rollAcc * dt;
  state.shockRollRad = clamp(state.shockRollRad + state.shockRollVel * dt, -0.45, 0.45);
  if (Math.abs(state.shockRollRad) < 1e-4 && Math.abs(state.shockRollVel) < 1e-4) {
    state.shockRollRad = 0;
    state.shockRollVel = 0;
  }

  const kHeave = 4.0;
  const cHeave = 2.2;
  const heaveAcc = -kHeave * state.shockHeaveM - cHeave * state.shockHeaveVel;
  state.shockHeaveVel += heaveAcc * dt;
  state.shockHeaveM = clamp(state.shockHeaveM + state.shockHeaveVel * dt, -3.5, 3.5);
  if (Math.abs(state.shockHeaveM) < 1e-4 && Math.abs(state.shockHeaveVel) < 1e-4) {
    state.shockHeaveM = 0;
    state.shockHeaveVel = 0;
  }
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
  seaworthiness?: SeaworthinessDef,
): void {
  stepShockSpring(state, dt);

  const dmgScale = seaworthiness?.damageScale ?? 1;
  const unsinkable = Boolean(seaworthiness?.unsinkable);

  state.isGrounded = minUkc !== null && minUkc < -0.02;
  state.girderStress = girderStress;
  state.girderHogging = girderHogging;

  // Grounding scrape damage (low-speed touching < ~1.5 kn does not tear plating).
  if (scrapePowerW > 0 && maxLocalSpeedMs > 0.75) {
    const massScale = Math.max(massKg / 1_000_000, 0.5);
    const damageRate = Math.max(0, scrapePowerW - 25_000) / (120_000 * massScale);
    state.hullIntegrity = clamp(state.hullIntegrity - damageRate * dmgScale * dt, 0, 100);
  }

  // Wave hull-girder fatigue & breakup.
  if (!unsinkable && !state.isBroken && girderStress > 0.95) {
    const excess = girderStress - 0.95;
    const fatigueRate = Math.pow(excess, 1.5) * 140;
    state.structuralFatigue = clamp(state.structuralFatigue + (fatigueRate / Math.max(fatigueLimit / 100, 0.2)) * dt, 0, 100);
    state.hullIntegrity = clamp(state.hullIntegrity - excess * 8.0 * dmgScale * dt, 0, 100);
  }

  if (unsinkable) {
    state.structuralFatigue = 0;
    state.isBroken = false;
    state.breachArea = 0;
    state.extraBreachArea = 0;
    state.floodFraction = Math.max(0, state.floodFraction - 0.8 * dt);
    state.isSunk = false;
    return;
  }

  if (!state.isBroken && (state.structuralFatigue >= 100 || (girderStress >= 1.48 && state.structuralFatigue >= 25))) {
    state.isBroken = true;
    state.structuralFatigue = 100;
    state.hullIntegrity = Math.min(state.hullIntegrity, 10);
  }

  const groundingBreach = state.hullIntegrity < 85 ? 0.015 * ((85 - state.hullIntegrity) / 85) ** 1.5 : 0;
  state.breachArea =
    (state.isBroken ? Math.max(groundingBreach, 2.5) : groundingBreach) + state.extraBreachArea;

  if (
    state.breachArea > 0 &&
    (state.isBroken || state.extraBreachArea > 0 || minUkc === null || minUkc < 2 || state.floodFraction > 0)
  ) {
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
