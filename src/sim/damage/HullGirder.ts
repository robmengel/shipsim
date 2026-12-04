// Hogging/sagging hull girder bending moment across 11 stations vs. Great Lakes L/D structural limit.

import { G, RHO_FRESH } from '../../shared/units';
import { clamp } from '../core/math';
import { SEAKEEPING_STATIONS, STATION_BEAM_FACTORS, STATION_FRACS } from '../hydro/Seakeeping';
import type { VesselDefinition } from '../vessel/VesselDefinition';

export interface HullGirderResult {
  /** Midship wave bending moment (N*m, > 0 hogging, < 0 sagging). */
  bendingMomentNm: number;
  /** Design allowable bending moment (N*m). */
  allowableMomentNm: number;
  /** |M_mid| / M_allow (1.0 = 100% design limit). */
  stressRatio: number;
  isHogging: boolean;
}

export function evaluateHullGirder(
  def: VesselDefinition,
  effectiveDraft: number,
  waveHeave: number,
  wavePitch: number,
  stationEta: readonly number[],
  bowSlamSpeed: number,
  uMs: number,
): HullGirderResult {
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const n = SEAKEEPING_STATIONS;
  const dx = L / n;

  const xs = new Array<number>(n);
  const dq = new Array<number>(n);
  let sumQ = 0;
  let sumXQ = 0;
  let sumB = 0;
  let sumX2B = 0;

  for (let i = 0; i < n; i++) {
    const x = STATION_FRACS[i]! * L;
    const b = STATION_BEAM_FACTORS[i]! * B;
    const eta = stationEta[i] ?? 0;
    // Bow (+x) lifted by pitch > 0 reduces local submergence.
    const submergence = clamp(effectiveDraft - waveHeave - x * wavePitch + eta, 0, D);
    const deltaD = submergence - effectiveDraft;
    const q = RHO_FRESH * G * b * deltaD;
    xs[i] = x;
    dq[i] = q;
    sumQ += q * dx;
    sumXQ += x * q * dx;
    sumB += b * dx;
    sumX2B += x * x * b * dx;
  }

  // Project out rigid-body heave/trim buoyancy imbalance so only self-equilibrating bending remains.
  const c0 = sumQ / Math.max(sumB, 1);
  const c1 = sumXQ / Math.max(sumX2B, 1);

  let mMid = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    if (x >= 0) continue; // integrate stern half (x < 0) about midships
    const b = STATION_BEAM_FACTORS[i]! * B;
    const qNet = dq[i]! - (c0 + c1 * x) * b;
    // Downward net load at stern (qNet < 0, x < 0) gives positive hogging moment.
    mMid += x * qNet * dx;
  }

  // Forefoot / bow-flare slamming adds dynamic whipping moment aligned with peak bending.
  if (bowSlamSpeed > 1.8) {
    const slamFactor = Math.max(bowSlamSpeed - 1.8, 0) * (1 + Math.max(uMs, 0) / 3.2);
    const mSlam = 0.022 * RHO_FRESH * G * B * L * L * Math.min(slamFactor, 3.6);
    mMid += (mMid >= 0 ? 1 : -1) * mSlam;
  }

  const ld = Math.max(L / Math.max(D, 1), 10);
  const mAllow =
    def.structural?.designBendingMomentMNm !== undefined
      ? def.structural.designBendingMomentMNm * 1e6
      : 0.0205 * RHO_FRESH * G * L * L * B * T * (12 / ld);

  const stressRatio = Math.abs(mMid) / Math.max(mAllow, 1);
  return {
    bendingMomentNm: mMid,
    allowableMomentNm: mAllow,
    stressRatio,
    isHogging: mMid >= 0,
  };
}
