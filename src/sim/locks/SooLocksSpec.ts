// Geographic frame, chamber geometry, and static/dynamic wall segments for the Soo Locks
// (Sault Ste. Marie, MI — Poe Lock and MacArthur Lock on the St. Marys River).

import type { LockId } from '../../shared/types';
import { DEG } from '../../shared/units';

/** Downbound axis bearing (West -> East into Lower St. Marys River): 095 deg True. */
export const SOO_HEADING_DEG = 95;
const AX_RAD = SOO_HEADING_DEG * DEG;

/** Unit vector along downbound (+s) in ENU (east, north). */
export const SOO_AXIS_E = Math.sin(AX_RAD);
export const SOO_AXIS_N = Math.cos(AX_RAD);

/** Unit vector perpendicular to starboard of downbound (+t, toward south / mainland) in ENU. */
export const SOO_STBD_E = Math.cos(AX_RAD);
export const SOO_STBD_N = -Math.sin(AX_RAD);

/** Pool water surface elevations relative to Lower St. Marys River LWD (m). */
export const SOO_LOWER_POOL_M = 0.0;
export const SOO_UPPER_POOL_M = 6.40; // ~21.0 ft drop across St. Marys Falls

/** Simulated timing at 1x sim speed (3x faster than 90s; real life takes ~10-12 min). */
export const SOO_TRANSFER_DURATION_S = 30;
export const SOO_EMPTY_EQUALIZE_S = 12;
export const SOO_GATE_DURATION_S = 6;

export interface LockChamberSpec {
  id: LockId;
  name: string;
  lengthM: number;
  widthM: number;
  sillDepthM: number;
  tCenterM: number;
  stopMarginM: number;
  maxVesselLengthM: number;
  maxVesselBeamM: number;
}

export const SOO_LOCK_SPECS: Record<LockId, LockChamberSpec> = {
  poe: {
    id: 'poe',
    name: 'Poe Lock',
    lengthM: 365.76, // 1,200 ft
    widthM: 33.53, // 110 ft
    sillDepthM: 9.75, // 32 ft
    tCenterM: 0,
    stopMarginM: 12,
    maxVesselLengthM: 335,
    maxVesselBeamM: 32.6,
  },
  macarthur: {
    id: 'macarthur',
    name: 'MacArthur Lock',
    lengthM: 243.84, // 800 ft
    widthM: 24.38, // 80 ft
    sillDepthM: 9.0, // 29.5 ft
    tCenterM: 56.96, // 28 m island/pier separating Poe (+16.77) and MacArthur (+44.77)
    stopMarginM: 8,
    maxVesselLengthM: 228,
    maxVesselBeamM: 23.5,
  },
};

export const LOCK_IDS: readonly LockId[] = ['poe', 'macarthur'];

/** Convert ENU (east, north) relative to Soo origin into lock-local [s_downbound, t_south]. */
export function worldToLock(east: number, north: number): [number, number] {
  return [
    east * SOO_AXIS_E + north * SOO_AXIS_N,
    east * SOO_STBD_E + north * SOO_STBD_N,
  ];
}

/** Convert lock-local (s, t) back into ENU [east, north]. */
export function lockToWorld(s: number, t: number): [number, number] {
  return [
    s * SOO_AXIS_E + t * SOO_STBD_E,
    s * SOO_AXIS_N + t * SOO_STBD_N,
  ];
}

export interface WallSegment {
  s0: number;
  t0: number;
  s1: number;
  t1: number;
  /** Outward unit normal pointing INTO navigable water. */
  ns: number;
  nt: number;
  kind: 'fender' | 'concrete' | 'gate';
  lockId?: LockId;
  side?: 'west' | 'east';
}

function makeSegment(
  s0: number,
  t0: number,
  s1: number,
  t1: number,
  waterS: number,
  waterT: number,
  kind: WallSegment['kind'],
  lockId?: LockId,
  side?: 'west' | 'east',
): WallSegment {
  const ds = s1 - s0;
  const dt = t1 - t0;
  const len = Math.hypot(ds, dt) || 1;
  let ns = -dt / len;
  let nt = ds / len;
  const ms = 0.5 * (s0 + s1);
  const mt = 0.5 * (t0 + t1);
  if (ns * (waterS - ms) + nt * (waterT - mt) < 0) {
    ns = -ns;
    nt = -nt;
  }
  return { s0, t0, s1, t1, ns, nt, kind, lockId, side };
}

/** Static concrete lock walls, guide/center piers, flared wing walls, and rapids barrier. */
export function buildStaticSooWalls(): WallSegment[] {
  const poe = SOO_LOCK_SPECS.poe;
  const mac = SOO_LOCK_SPECS.macarthur;
  const poeHs = poe.lengthM / 2; // 182.88
  const poeHt = poe.widthM / 2; // 16.765
  const macHs = mac.lengthM / 2; // 121.92
  const macN = mac.tCenterM - mac.widthM / 2; // 44.77
  const macS = mac.tCenterM + mac.widthM / 2; // 69.15

  const walls: WallSegment[] = [
    // Poe Lock chamber walls
    makeSegment(-poeHs, -poeHt, poeHs, -poeHt, 0, 0, 'concrete', 'poe'),
    makeSegment(-poeHs, poeHt, poeHs, poeHt, 0, 0, 'concrete', 'poe'),

    // MacArthur Lock chamber walls
    makeSegment(-macHs, macN, macHs, macN, 0, mac.tCenterM, 'concrete', 'macarthur'),
    makeSegment(-macHs, macS, macHs, macS, 0, mac.tCenterM, 'concrete', 'macarthur'),

    // Center Approach Piers (Poe south approach face & MacArthur north approach face)
    makeSegment(-603, poeHt, -poeHs, poeHt, -350, 0, 'fender'),
    makeSegment(poeHs, poeHt, 603, poeHt, 350, 0, 'fender'),
    makeSegment(-603, macN, -macHs, macN, -350, mac.tCenterM, 'fender'),
    makeSegment(macHs, macN, 603, macN, 350, mac.tCenterM, 'fender'),

    // Bullnose ends on West & East Center Piers
    makeSegment(-603, poeHt, -603, macN, -700, 30, 'fender'),
    makeSegment(603, poeHt, 603, macN, 700, 30, 'fender'),

    // Flared North Wing Walls (Sabin / Poe North Canal)
    makeSegment(-360, -65, -poeHs, -poeHt, -260, 0, 'fender'),
    makeSegment(poeHs, -poeHt, 360, -65, 260, 0, 'fender'),

    // South Guide Pier (MacArthur South) + outer Michigan seawall banks
    makeSegment(-460, macS, -macHs, macS, -300, mac.tCenterM, 'fender'),
    makeSegment(macHs, macS, 460, macS, 300, mac.tCenterM, 'fender'),
    makeSegment(-580, macS + 5, -460, macS, -520, mac.tCenterM, 'fender'),
    makeSegment(460, macS, 560, macS + 5, 510, mac.tCenterM, 'fender'),

    // Compensating Works / St. Marys Rapids dam north of Poe Lock (blocks sailing over the 21-ft waterfall)
    makeSegment(-1, -450, -1, -poeHt - 7, -100, -120, 'concrete'),
    makeSegment(1, -450, 1, -poeHt - 7, 100, -120, 'concrete'),
  ];

  return walls;
}

/** Closed/partially open miter gates act as double-sided barriers at +/- halfLen. */
export function buildDynamicGateWalls(
  gateOpenings: Record<LockId, { westGateOpen: number; eastGateOpen: number }>,
): WallSegment[] {
  const walls: WallSegment[] = [];
  for (const id of LOCK_IDS) {
    const spec = SOO_LOCK_SPECS[id];
    const hs = spec.lengthM / 2;
    const tA = spec.tCenterM - spec.widthM / 2;
    const tB = spec.tCenterM + spec.widthM / 2;
    const tc = spec.tCenterM;
    const st = gateOpenings[id];

    if (st.westGateOpen < 0.85) {
      walls.push(
        makeSegment(-hs - 0.8, tA, -hs - 0.8, tB, -hs - 50, tc, 'gate', id, 'west'),
        makeSegment(-hs + 0.8, tA, -hs + 0.8, tB, 0, tc, 'gate', id, 'west'),
      );
    }
    if (st.eastGateOpen < 0.85) {
      walls.push(
        makeSegment(hs - 0.8, tA, hs - 0.8, tB, 0, tc, 'gate', id, 'east'),
        makeSegment(hs + 0.8, tA, hs + 0.8, tB, hs + 50, tc, 'gate', id, 'east'),
      );
    }
  }
  return walls;
}
