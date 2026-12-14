// Damped sliding-wall & miter-gate contact physics plus confined-chamber piston blockage drag.

import { G } from '../../shared/units';
import { clamp } from '../core/math';
import {
  type LockFrame,
  SOO_LOCK_CONFIG,
  type WallSegment,
  worldToLockWithFrame,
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
const MAX_GATE_CAPTURE_DEPTH_M = 18.0;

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
  frame: LockFrame = SOO_LOCK_CONFIG,
): LockWallForceResult {
  const [cs, ct] = worldToLockWithFrame(east, north, frame);
  const maxReach = 0.5 * L + 60;
  if (
    Math.abs(cs) > frame.boundsS + maxReach ||
    ct < frame.boundsTMin - maxReach ||
    ct > frame.boundsTMax + maxReach
  ) {
    return ZERO_WALL_FORCE;
  }

  const { axisE, axisN, stbdE, stbdN } = frame;

  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);

  // Accumulate wall/fender contacts separately from miter gates so side rubbing never dilutes
  // gate stopping power, and ignore back faces relative to the vessel center to prevent traps.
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

    // Body velocity at perimeter station in ENU -> lock (vs, vt)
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
      // Strict bounded projection (+/- 0.2 m) so long walls never protrude across lock doorways
      if (along < -0.2 * segLen || along > segLenSq + 0.2 * segLen) continue;
      const pc = clamp(along / segLenSq, 0, 1);
      const qS = seg.s0 + ds * pc;
      const qT = seg.t0 + dtSeg * pc;

      // Ignore back faces (ship center on opposite side of gate, pier, or barrier)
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

      // Damped spring-fender force; zero pull/stickiness when pulling away from wall.
      const spring = kBase * pen;
      const damp = vIn > 0 ? cBase * vIn : 0.15 * cBase * vIn;
      const rawFn = Math.max(0, spring + damp);
      if (rawFn <= 0) continue;

      wallContact = true;
      if (isGate) {
        gateStrike = true;
      }

      // Tangent direction along wall (ts, tt)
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

      // Convert lock force (fs, ft) -> ENU -> vessel body (Fx, Fy)
      const fe = fs * axisE + ft * stbdE;
      const fn = fs * axisN + ft * stbdN;
      const fx = fe * sinP + fn * cosP;
      const fy = fe * cosP - fn * sinP;
      const nTorque = px * fy - py * fx;

      let pW = 0;
      if ((isGate && vIn > 0.18) || vIn > 0.55) {
        const excessSpeed = Math.max(vIn - (isGate ? 0.15 : 0.50), 0);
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

  if (wallHits === 0 && gateHits === 0) return ZERO_WALL_FORCE;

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
