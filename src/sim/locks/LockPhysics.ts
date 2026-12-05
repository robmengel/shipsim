// Damped sliding-wall & miter-gate contact physics plus confined-chamber piston blockage drag.

import { G } from '../../shared/units';
import { clamp } from '../core/math';
import {
  SOO_AXIS_E,
  SOO_AXIS_N,
  SOO_STBD_E,
  SOO_STBD_N,
  type WallSegment,
  worldToLock,
} from './SooLocksSpec';

export interface LockWallForceResult {
  X: number;
  Y: number;
  N: number;
  wallContact: boolean;
  gateStrike: boolean;
  /** Impact scrape power (W) for structural damage when striking gates or slamming walls hard. */
  impactPowerW: number;
}

const ZERO_WALL_FORCE: LockWallForceResult = {
  X: 0,
  Y: 0,
  N: 0,
  wallContact: false,
  gateStrike: false,
  impactPowerW: 0,
};

/** 20 waterline hull perimeter sample points normalized to [x/L, y/B]. */
const HULL_PERIMETER: ReadonlyArray<readonly [xf: number, yf: number]> = [
  // Parallel midbody port & starboard (7 pairs)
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
  // Bow shoulders & stem
  [0.43, -0.38],
  [0.43, 0.38],
  [0.495, 0],
  // Stern quarters & transom
  [-0.46, -0.42],
  [-0.46, 0.42],
  [-0.495, 0],
];

const MAX_CAPTURE_DEPTH_M = 4.8;

/** Compute damped spring-fender normal forces and smooth sliding friction against lock walls/gates. */
export function computeLockWallForces(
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
): LockWallForceResult {
  const [cs, ct] = worldToLock(east, north);
  const maxReach = 0.5 * L + 60;
  if (Math.abs(cs) > 650 + maxReach || ct < -480 - maxReach || ct > 180 + maxReach) {
    return ZERO_WALL_FORCE;
  }

  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);

  // First pass: collect active contact impulses, then normalize cluster stiffness by hit count
  // so 10 simultaneous midbody contact stations never exceed RK4 stability.
  let hits = 0;
  let sumFs = 0;
  let sumFt = 0;
  let sumN = 0;
  let wallContact = false;
  let gateStrike = false;
  let maxImpactW = 0;

  const omegaWall = 0.95;
  const zetaWall = 1.75;
  const omegaGate = 1.8;
  const zetaGate = 1.4;
  let hasGateHit = false;

  for (const [xf, yf] of HULL_PERIMETER) {
    const px = xf * L;
    const py = yf * B;
    const pe = east + px * sinP + py * cosP;
    const pn = north + px * cosP - py * sinP;
    const [ps, pt] = worldToLock(pe, pn);

    // Body velocity at perimeter station in ENU -> lock (vs, vt)
    const vxBody = u - r * py;
    const vyBody = v + r * px;
    const ve = vxBody * sinP + vyBody * cosP;
    const vn = vxBody * cosP - vyBody * sinP;
    const vs = ve * SOO_AXIS_E + vn * SOO_AXIS_N;
    const vt = ve * SOO_STBD_E + vn * SOO_STBD_N;

    for (const seg of walls) {
      const ds = seg.s1 - seg.s0;
      const dtSeg = seg.t1 - seg.t0;
      const segLenSq = ds * ds + dtSeg * dtSeg;
      if (segLenSq < 1e-4) continue;

      const segLen = Math.hypot(ds, dtSeg);
      const along = (ps - seg.s0) * ds + (pt - seg.t0) * dtSeg;
      // Strict bounded projection (+/- 0.2 m) so long walls never protrude across lock doorways
      if (along < -0.2 * segLen || along > segLenSq + 0.2 * segLen) continue;
      const pc = clamp(along / segLenSq, 0, 1);
      const qS = seg.s0 + ds * pc;
      const qT = seg.t0 + dtSeg * pc;

      const distOut = (ps - qS) * seg.ns + (pt - qT) * seg.nt;
      if (distOut >= 0 || distOut < -MAX_CAPTURE_DEPTH_M) continue;

      const pen = -distOut;
      const vIn = -(vs * seg.ns + vt * seg.nt);
      const isGate = seg.kind === 'gate';
      const w = isGate ? omegaGate : omegaWall;
      const z = isGate ? zetaGate : zetaWall;
      const kBase = massKg * w * w;
      const cBase = 2 * z * massKg * w;

      // Damped spring-fender force; zero pull/stickiness when pulling away from wall.
      const spring = kBase * pen;
      const damp = vIn > 0 ? cBase * vIn : 0.15 * cBase * vIn;
      const rawFn = Math.max(0, spring + damp);
      if (rawFn <= 0) continue;

      wallContact = true;
      if (isGate) {
        gateStrike = true;
        hasGateHit = true;
      }
      hits++;

      // Tangent direction along wall (ts, tt)
      const ts = -seg.nt;
      const tt = seg.ns;
      const vTan = vs * ts + vt * tt;
      const mu = seg.kind === 'fender' ? 0.14 : seg.kind === 'concrete' ? 0.24 : 0.30;
      const ftMag = -mu * rawFn * Math.tanh(vTan / 0.15);

      const fs = rawFn * seg.ns + ftMag * ts;
      const ft = rawFn * seg.nt + ftMag * tt;

      // Convert lock force (fs, ft) -> ENU -> vessel body (Fx, Fy)
      const fe = fs * SOO_AXIS_E + ft * SOO_STBD_E;
      const fn = fs * SOO_AXIS_N + ft * SOO_STBD_N;
      const fx = fe * sinP + fn * cosP;
      const fy = fe * cosP - fn * sinP;
      const nTorque = px * fy - py * fx;

      sumFs += fx;
      sumFt += fy;
      sumN += nTorque;

      if ((isGate && vIn > 0.18) || vIn > 0.55) {
        const excessSpeed = Math.max(vIn - (isGate ? 0.15 : 0.50), 0);
        const pW = rawFn * excessSpeed;
        if (pW > maxImpactW) maxImpactW = pW;
      }
    }
  }

  if (hits === 0) return ZERO_WALL_FORCE;

  const scale = 1 / Math.max(hits, 1);
  const fX = sumFs * scale;
  const fY = sumFt * scale;
  const maxFnTotal = (hasGateHit ? 0.35 : 0.14) * massKg * G;
  const mag = Math.hypot(fX, fY);
  const cap = mag > maxFnTotal ? maxFnTotal / mag : 1;

  return {
    X: fX * cap,
    Y: fY * cap,
    N: sumN * scale * cap,
    wallContact,
    gateStrike,
    impactPowerW: maxImpactW * scale,
  };
}

/** Confined-chamber hydraulic blockage multiplier (piston effect inside a lock). */
export function computePistonDragMultiplier(
  beamM: number,
  draftM: number,
  lockWidthM: number,
  waterDepthM: number,
): number {
  const crossHull = Math.max(beamM * draftM, 0);
  const crossLock = Math.max(lockWidthM * Math.max(waterDepthM, draftM + 0.5), 1);
  const blockage = clamp(crossHull / crossLock, 0, 0.85);
  return 1 + 4.5 * blockage * blockage;
}
