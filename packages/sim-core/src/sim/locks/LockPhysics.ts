// Damped sliding-wall & miter-gate contact physics plus confined-chamber piston blockage drag.

import { clamp } from '../core/math';
import { computeQuayWallForces, type QuayWallForceResult } from '../mooring/MooringPhysics';
import { type LockFrame, SOO_LOCK_CONFIG, type WallSegment } from './SooLocksSpec';

export type LockWallForceResult = QuayWallForceResult;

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
  return computeQuayWallForces(east, north, psi, u, v, r, massKg, L, B, walls, frame);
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
