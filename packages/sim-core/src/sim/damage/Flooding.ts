// Compartment flooding -> progressive lost buoyancy (sinkage) until foundering.

import { G } from '../../shared/units';
import { clamp } from '../core/math';

export function stepFlooding(
  floodFraction: number,
  breachAreaM2: number,
  lengthM: number,
  beamM: number,
  depthMouldedM: number,
  draftM: number,
  dt: number,
): number {
  if (breachAreaM2 <= 0 || floodFraction >= 1) return clamp(floodFraction, 0, 1);
  const freeboard = Math.max(depthMouldedM - draftM, 0.5);
  const reserveVol = Math.max(0.35 * lengthM * beamM * freeboard, 1);
  const ingressRateM3s = 0.6 * breachAreaM2 * Math.sqrt(2 * G * Math.max(draftM, 0.2));
  return clamp(floodFraction + (ingressRateM3s * dt) / reserveVol, 0, 1);
}
