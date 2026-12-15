// Generalized quay fender wall contact physics and 4-line spring/breast mooring solver.

import { G } from '../../shared/units';
import { clamp } from '../core/math';
import {
  type LockFrame,
  SOO_LOCK_CONFIG,
  type WallSegment,
  lockToWorldWithFrame,
  worldToLockWithFrame,
} from '../locks/SooLocksSpec';

export interface QuayWallForceResult {
  X: number;
  Y: number;
  N: number;
  wallContact: boolean;
  gateStrike: boolean;
  /** Impact scrape power (W) for structural damage when striking gates or slamming walls hard. */
  impactPowerW: number;
  /** Peak inward normal speed (m/s) across contacting hull perimeter stations during this step. */
  normalImpactSpeedMs: number;
}

export const ZERO_QUAY_WALL_FORCE: QuayWallForceResult = {
  X: 0,
  Y: 0,
  N: 0,
  wallContact: false,
  gateStrike: false,
  impactPowerW: 0,
  normalImpactSpeedMs: 0,
};

/** 20 waterline hull perimeter sample points normalized to [x/L, y/B]. */
export const HULL_PERIMETER: ReadonlyArray<readonly [xf: number, yf: number]> = [
  [-0.36, -0.5],
  [-0.24, -0.5],
  [-0.12, -0.5],
  [0.0, -0.5],
  [0.12, -0.5],
  [0.24, -0.5],
  [0.36, -0.5],
  [-0.36, 0.5],
  [-0.24, 0.5],
  [-0.12, 0.5],
  [0.0, 0.5],
  [0.12, 0.5],
  [0.24, 0.5],
  [0.36, 0.5],
  [0.43, -0.38],
  [0.43, 0.38],
  [0.495, 0],
  [-0.46, -0.42],
  [-0.46, 0.42],
  [-0.495, 0],
];

const MAX_CAPTURE_DEPTH_M = 4.8;
const MAX_GATE_CAPTURE_DEPTH_M = 18.0;

/** Compute damped spring-fender normal forces and smooth sliding friction against quay/lock walls & gates. */
export function computeQuayWallForces(
  east: number,
  north: number,
  psi: number,
  u: number,
  v: number,
  r: number,
  massKg: number,
  L: number,
  B: number,
  walls: readonly WallSegment[],
  frame: LockFrame = SOO_LOCK_CONFIG,
): QuayWallForceResult {
  const [cs, ct] = worldToLockWithFrame(east, north, frame);
  const maxReach = 0.5 * L + 60;
  if (
    Math.abs(cs) > frame.boundsS + maxReach ||
    ct < frame.boundsTMin - maxReach ||
    ct > frame.boundsTMax + maxReach
  ) {
    return ZERO_QUAY_WALL_FORCE;
  }

  const { axisE, axisN, stbdE, stbdN } = frame;
  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);

  let wallHits = 0;
  let wallFx = 0;
  let wallFy = 0;
  let wallN = 0;
  let maxWallImpactW = 0;

  let gateHits = 0;
  let gateFx = 0;
  let gateFy = 0;
  let gateN = 0;
  let maxGateImpactW = 0;

  let wallContact = false;
  let gateStrike = false;
  let normalImpactSpeedMs = 0;

  const omegaWall = 0.95;
  const zetaWall = 1.75;
  const omegaGate = 1.8;
  const zetaGate = 1.4;

  for (const [xf, yf] of HULL_PERIMETER) {
    const px = xf * L;
    const py = yf * B;
    const pe = east + px * sinP + py * cosP;
    const pn = north + px * cosP - py * sinP;
    const [ps, pt] = worldToLockWithFrame(pe, pn, frame);

    const vxBody = u - r * py;
    const vyBody = v + r * px;
    const ve = vxBody * sinP + vyBody * cosP;
    const vn = vxBody * cosP - vyBody * sinP;
    const vs = ve * axisE + vn * axisN;
    const vt = ve * stbdE + vn * stbdN;

    for (const seg of walls) {
      const ds = seg.s1 - seg.s0;
      const dtSeg = seg.t1 - seg.t0;
      const segLenSq = ds * ds + dtSeg * dtSeg;
      if (segLenSq < 1e-4) continue;

      const segLen = Math.hypot(ds, dtSeg);
      const along = (ps - seg.s0) * ds + (pt - seg.t0) * dtSeg;
      if (along < -0.2 * segLen || along > segLenSq + 0.2 * segLen) continue;
      const pc = clamp(along / segLenSq, 0, 1);
      const qS = seg.s0 + ds * pc;
      const qT = seg.t0 + dtSeg * pc;

      const centerDistOut = (cs - qS) * seg.ns + (ct - qT) * seg.nt;
      if (centerDistOut <= 0) continue;

      const isGate = seg.kind === 'gate';
      const maxCapture = isGate ? MAX_GATE_CAPTURE_DEPTH_M : MAX_CAPTURE_DEPTH_M;
      const distOut = (ps - qS) * seg.ns + (pt - qT) * seg.nt;
      if (distOut >= 0 || distOut < -maxCapture) continue;

      const pen = -distOut;
      const vIn = -(vs * seg.ns + vt * seg.nt);
      const w = isGate ? omegaGate : omegaWall;
      const z = isGate ? zetaGate : zetaWall;
      const kBase = massKg * w * w;
      const cBase = 2 * z * massKg * w;

      const spring = kBase * pen;
      const damp = vIn > 0 ? cBase * vIn : 0.15 * cBase * vIn;
      const rawFn = Math.max(0, spring + damp);
      if (rawFn <= 0) continue;

      wallContact = true;
      if (vIn > normalImpactSpeedMs) normalImpactSpeedMs = vIn;
      if (isGate) {
        gateStrike = true;
      }

      const ts = -seg.nt;
      const tt = seg.ns;
      const vTan = vs * ts + vt * tt;
      const mu = seg.kind === 'fender' ? 0.05 : seg.kind === 'concrete' ? 0.07 : 0.15;
      let ftMag = -mu * rawFn * Math.tanh(vTan / 0.15);
      if (!isGate) {
        const maxFriction = 0.0005 * massKg * G;
        ftMag = clamp(ftMag, -maxFriction, maxFriction);
      }

      const fs = rawFn * seg.ns + ftMag * ts;
      const ft = rawFn * seg.nt + ftMag * tt;

      const fe = fs * axisE + ft * stbdE;
      const fn = fs * axisN + ft * stbdN;
      const fx = fe * sinP + fn * cosP;
      const fy = fe * cosP - fn * sinP;
      const nTorque = px * fy - py * fx;

      let pW = 0;
      if ((isGate && vIn > 0.18) || vIn > 0.55) {
        const excessSpeed = Math.max(vIn - (isGate ? 0.15 : 0.5), 0);
        pW = rawFn * excessSpeed;
      }

      if (isGate) {
        gateHits++;
        gateFx += fx;
        gateFy += fy;
        gateN += nTorque;
        if (pW > maxGateImpactW) maxGateImpactW = pW;
      } else {
        wallHits++;
        wallFx += fx;
        wallFy += fy;
        wallN += nTorque;
        if (pW > maxWallImpactW) maxWallImpactW = pW;
      }
    }
  }

  if (wallHits === 0 && gateHits === 0) return ZERO_QUAY_WALL_FORCE;

  let totalFx = 0;
  let totalFy = 0;
  let totalN = 0;
  let totalImpactW = 0;

  if (wallHits > 0) {
    const wScale = 1 / wallHits;
    const wFx = wallFx * wScale;
    const wFy = wallFy * wScale;
    const maxWallF = 0.14 * massKg * G;
    const wMag = Math.hypot(wFx, wFy);
    const wCap = wMag > maxWallF ? maxWallF / wMag : 1;
    totalFx += wFx * wCap;
    totalFy += wFy * wCap;
    totalN += wallN * wScale * wCap;
    totalImpactW += maxWallImpactW * wScale;
  }

  if (gateHits > 0) {
    const gScale = 1 / gateHits;
    const gFx = gateFx * gScale;
    const gFy = gateFy * gScale;
    const maxGateF = 0.35 * massKg * G;
    const gMag = Math.hypot(gFx, gFy);
    const gCap = gMag > maxGateF ? maxGateF / gMag : 1;
    totalFx += gFx * gCap;
    totalFy += gFy * gCap;
    totalN += gateN * gScale * gCap;
    totalImpactW += maxGateImpactW * gScale;
  }

  return {
    X: totalFx,
    Y: totalFy,
    N: totalN,
    wallContact,
    gateStrike,
    impactPowerW: totalImpactW,
    normalImpactSpeedMs,
  };
}

export interface MooringLineSpec {
  /** Fairlead longitudinal/transverse coordinates normalized by [L, B]. */
  shipXf: number;
  shipYf: number;
  /** Shore bollard coordinates in the berth LockFrame (s, t, and local pool elevation Y). */
  bolS: number;
  bolT: number;
  bolY: number;
  restLengthM: number;
}

export interface MooringForceResult {
  X: number;
  Y: number;
  N: number;
  maxLoadRatio: number;
  lineSegments: [number, number, number, number, number, number, number][];
}

const MOORING_OMEGA = 0.85;

/** Build 4 fairlead/bollard line specs (2 breast + 2 spring lines) at a vessel's tied-up pose. */
export function createFourPointMooringLines(
  east: number,
  north: number,
  psi: number,
  surfaceY: number,
  L: number,
  B: number,
  docksideYSign: -1 | 1,
  waterNormalSide: -1 | 1,
  deckHeightM: number,
  frame: LockFrame,
): MooringLineSpec[] {
  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);
  const bolT = -1.2 * waterNormalSide;
  const bolY = surfaceY + deckHeightM;
  const deckY = surfaceY + clamp(L * 0.032, 2.2, 5.2);

  // Align bow/stern longitudinal bollard spread along vessel direction (+1 if psi aligns with +s, else -1).
  const dirDot = sinP * frame.axisE + cosP * frame.axisN;
  const signAlongQuay = dirDot >= 0 ? 1 : -1;

  // Fore/aft breast lines (xf = ±0.38, ±4 m lead) + fore/aft spring lines (xf = ±0.28, ∓24 m lead).
  const layout: readonly [xf: number, sLeadAlongShip: number][] = [
    [0.38, 4],
    [-0.38, -4],
    [0.28, -24],
    [-0.28, 24],
  ];

  const lines: MooringLineSpec[] = [];
  for (const [xf, sLead] of layout) {
    const px = xf * L;
    const py = docksideYSign * 0.45 * B;
    const se = east + px * sinP + py * cosP;
    const sn = north + px * cosP - py * sinP;
    const [ss] = worldToLockWithFrame(se, sn, frame);
    const bolS = clamp(ss + signAlongQuay * sLead, -frame.boundsS + 6, frame.boundsS - 6);
    const [be, bn] = lockToWorldWithFrame(bolS, bolT, frame);
    const dist = Math.hypot(be - se, bn - sn, bolY - deckY);
    lines.push({
      shipXf: xf,
      shipYf: docksideYSign * 0.45,
      bolS,
      bolT,
      bolY,
      restLengthM: Math.max(dist - 0.15, 0.5),
    });
  }
  return lines;
}

/**
 * Evaluate 4-line damped asymmetric spring/breast mooring tension forces in body frame,
 * returning horizontal forces (X, Y, N), peak line loadRatio, and world 3D segments.
 */
export function computeMooringLineForces(
  east: number,
  north: number,
  psi: number,
  u: number,
  v: number,
  r: number,
  surfaceY: number,
  heave: number,
  L: number,
  B: number,
  refMassKg: number,
  frame: LockFrame,
  lines: readonly MooringLineSpec[],
): MooringForceResult {
  if (lines.length === 0) {
    return { X: 0, Y: 0, N: 0, maxLoadRatio: 0, lineSegments: [] };
  }

  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);
  const deckY = surfaceY + heave + clamp(L * 0.032, 2.2, 5.2);

  const kLine = 0.16 * refMassKg * MOORING_OMEGA * MOORING_OMEGA;
  const cLine = 0.55 * refMassKg * MOORING_OMEGA;
  const tMax = Math.max(0.0022 * refMassKg * G, 40_000);

  let X = 0;
  let Y = 0;
  let N = 0;
  let maxLoadRatio = 0;
  const lineSegments: [number, number, number, number, number, number, number][] = [];

  for (const line of lines) {
    const px = line.shipXf * L;
    const py = line.shipYf * B;
    const se = east + px * sinP + py * cosP;
    const sn = north + px * cosP - py * sinP;
    const [be, bn] = lockToWorldWithFrame(line.bolS, line.bolT, frame);

    const de = be - se;
    const dn = bn - sn;
    const dy = line.bolY - deckY;
    const dist = Math.hypot(de, dn, dy);
    const stretch = Math.max(0, dist - line.restLengthM);

    const vxBody = u - r * py;
    const vyBody = v + r * px;
    const ve = vxBody * sinP + vyBody * cosP;
    const vn = vxBody * cosP - vyBody * sinP;

    let tension = 0;
    if (dist > 1e-4) {
      const ue = de / dist;
      const un = dn / dist;
      // Line lengthens when fairlead velocity moves away from bollard (negative dot product with unit vector to bollard).
      const dLdt = -(ve * ue + vn * un);
      if (stretch > 0 || (dist > line.restLengthM - 0.15 && dLdt > 0)) {
        tension = Math.max(0, kLine * stretch + cLine * Math.max(0, dLdt));
      }
      // Cap restoring force at 1.45 * Tmax before line parts.
      tension = Math.min(tension, 1.45 * tMax);

      if (tension > 0) {
        const horizFrac = Math.hypot(de, dn) / dist;
        const fHoriz = tension * horizFrac;
        const fe = ue * tension;
        const fn = un * tension;
        const fx = fe * sinP + fn * cosP;
        const fy = fe * cosP - fn * sinP;
        X += fx;
        Y += fy;
        N += px * fy - py * fx;
        void fHoriz;
      }
    }

    const loadRatio = tension / tMax;
    if (loadRatio > maxLoadRatio) maxLoadRatio = loadRatio;
    lineSegments.push([se, sn, deckY, be, bn, line.bolY, loadRatio]);
  }

  return { X, Y, N, maxLoadRatio, lineSegments };
}
