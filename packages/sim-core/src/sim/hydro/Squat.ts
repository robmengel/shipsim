// Barrass open-water squat estimate — reduces underkeel clearance at speed in shallow water.
// Convention: trimRad < 0 pitches the bow down, trimRad > 0 pitches the bow up.

import { KNOT } from '../../shared/units';
import { clamp } from '../core/math';

export interface SquatResult {
  /** Mean sinkage of midship (m, positive = deeper). */
  meanSquat: number;
  /** Maximum squat at the bow/stern end (m, positive = deeper). */
  maxBowSquat: number;
  /** Trim angle caused by squat (rad, negative = bow down). */
  trimRad: number;
}

export const ZERO_SQUAT: SquatResult = { meanSquat: 0, maxBowSquat: 0, trimRad: 0 };

export function computeSquat(
  uMs: number,
  depthM: number,
  draftM: number,
  Cb: number,
  lengthM: number,
): SquatResult {
  if (depthM <= 0.2 || draftM <= 0) return ZERO_SQUAT;
  const hOverT = Math.max(depthM / draftM, 1.05);
  if (hOverT >= 6) return ZERO_SQUAT;

  const S = 1 / ((7.7 + 20 * (1 - Cb) ** 2) * hOverT);
  const Vk = Math.min(Math.abs(uMs) / KNOT, 25);
  const fade = clamp((6 - hOverT) / 2, 0, 1);
  const rawMax = (fade * Cb * Math.pow(S, 0.81) * Math.pow(Vk, 2.08)) / 20;
  const maxBowSquat = Math.min(rawMax, 0.6 * draftM);
  const meanSquat = 0.8 * maxBowSquat;
  // Full-form hulls (Cb > 0.7) squat by the head when making way ahead.
  const trimDir = Cb > 0.7 ? (uMs >= 0 ? -1 : 1) : uMs >= 0 ? 1 : -1;
  const trimRad = trimDir * ((0.4 * maxBowSquat) / Math.max(lengthM, 1));
  return { meanSquat, maxBowSquat, trimRad };
}
