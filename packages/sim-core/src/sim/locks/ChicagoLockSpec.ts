// Geographic frame, chamber geometry, and static wall segments for the Chicago Harbor Lock
// (Chicago River <-> Lake Michigan, 41.888428°N, 87.606418°W).

import { DEG } from '../../shared/units';
import { Geo, LAKE_ORIGINS } from '../world/Geo';
import {
  type LockChamberSpec,
  type LockComplexConfig,
  lockToWorldWithFrame,
  makeSegment,
  type WallSegment,
  worldToLockWithFrame,
} from './SooLocksSpec';

const [ORIGIN_E, ORIGIN_N] = new Geo(LAKE_ORIGINS.michigan).toLocal({
  lat: 41.888428,
  lon: -87.606418,
});

/** Lock origin in Lake Michigan local ENU (m). */
export const CHICAGO_LOCK_ORIGIN_E = ORIGIN_E;
export const CHICAGO_LOCK_ORIGIN_N = ORIGIN_N;

/** Lakebound axis bearing (West Chicago River -> East Lake Michigan): 088.68 deg True. */
export const CHICAGO_HEADING_DEG = 88.68;
const AX_RAD = CHICAGO_HEADING_DEG * DEG;

/** Unit vector along lakebound (+s) in ENU (east, north). */
export const CHICAGO_AXIS_E = Math.sin(AX_RAD);
export const CHICAGO_AXIS_N = Math.cos(AX_RAD);

/** Unit vector perpendicular to starboard of lakebound (+t, south) in ENU. */
export const CHICAGO_STBD_E = Math.cos(AX_RAD);
export const CHICAGO_STBD_N = -Math.sin(AX_RAD);

/** Water elevations relative to Lake Michigan datum (m). */
export const CHICAGO_LAKE_POOL_M = 0.0;
export const CHICAGO_RIVER_POOL_M = -0.9; // ~3.0 ft lower Chicago River reversed pool
export const CHICAGO_WALL_TOP_M = 2.95; // Clears DECK_TOP_M (2.55 m) of vector shoreline aprons

export const CHICAGO_TRANSFER_DURATION_S = 18;
export const CHICAGO_EMPTY_EQUALIZE_S = 8;
export const CHICAGO_GATE_DURATION_S = 5;

export const CHICAGO_LOCK_SPEC: LockChamberSpec = {
  id: 'chicago',
  name: 'Chicago Harbor Lock',
  lengthM: 207.0, // 679 ft gate-to-gate matching NOAA US5CHIJL GATCON
  widthM: 24.38, // 80 ft clear width
  sillDepthM: 6.7, // 22.0 ft at river level; ~25 ft at Lake Michigan level
  tCenterM: 0,
  stopMarginM: 12, // 183 m (600 ft) usable stop box
  maxVesselLengthM: 182.0, // 597 ft (fits SS Badger, USS Silversides, Tug+Barge, Mark V; excludes 678+ ft bulkers)
  maxVesselBeamM: 23.5, // 77 ft
};

/** Localized mask separating Chicago River (-0.90 m pool) from Lake Michigan, Navy Pier, and lakefront harbors (0.0 m). */
export function isChicagoRiverPool(s: number, t: number): boolean {
  const inMouth = s < 0 && s >= -320 && t > -95 && t < 38;
  const inStem = s < -320 && s >= -2200 && t > -150 && t < 120;
  const inBranches = s < -1800 + Math.min(0, t) * 0.55 && s > -12000 && t > -5000 && t < 5000;
  return inMouth || inStem || inBranches;
}

/** Static concrete chamber walls, guide piers, wing walls, and river-control dams from NOAA US5CHIJL SLCONS. */
export function buildStaticChicagoWalls(): WallSegment[] {
  const hs = CHICAGO_LOCK_SPEC.lengthM / 2; // 103.5
  const ht = CHICAGO_LOCK_SPEC.widthM / 2; // 12.19

  return [
    // Chamber inner concrete walls
    makeSegment(-hs, -ht, hs, -ht, 0, 0, 'concrete', 'chicago'),
    makeSegment(-hs, ht, hs, ht, 0, 0, 'concrete', 'chicago'),

    // North Lock Pier & Controlling Works dam wall (separates Chicago River from Navy Pier slip)
    makeSegment(hs, -ht, 139, -ht, 120, 0, 'fender'),
    makeSegment(139, -24.6, 139, -ht, 160, -18, 'fender'),
    makeSegment(-112, -ht, -hs, -ht, -108, 0, 'fender'),
    makeSegment(-99, -24.6, 139, -24.6, 20, -45, 'concrete'),
    // North Controlling Works double-sided dam wall (s ~ -112..-99, t = -92..-24.6)
    makeSegment(-112, -92, -112, -24.6, -150, -55, 'concrete'),
    makeSegment(-99, -92, -99, -24.6, -50, -55, 'concrete'),

    // South Lock Pier & long East Lake Guide Pier (s = 103.5..314 m)
    makeSegment(hs, ht, 314, ht, 210, 0, 'fender'),
    makeSegment(314, ht, 314, 24.4, 340, 18, 'fender'),
    makeSegment(hs, 24.4, 314, 24.4, 210, 45, 'concrete'),

    // South West River stub + flared South Wing Wall
    makeSegment(-112, ht, -hs, ht, -108, 0, 'fender'),
    makeSegment(-275, 32.0, -112, ht, -190, 0, 'fender'),

    // South Controlling Works double-sided seawall (separates Chicago River from DuSable Harbor)
    makeSegment(-258, 110, -248, 32.0, -290, 70, 'concrete'),
    makeSegment(-246, 110, -236, 32.0, -190, 70, 'concrete'),
  ];
}

export const CHICAGO_LOCK_CONFIG: LockComplexConfig = {
  complexId: 'chicago',
  title: 'Chicago Harbor Lock',
  irlNote: '18s sim · ~8–15 min IRL',
  originEast: CHICAGO_LOCK_ORIGIN_E,
  originNorth: CHICAGO_LOCK_ORIGIN_N,
  axisE: CHICAGO_AXIS_E,
  axisN: CHICAGO_AXIS_N,
  stbdE: CHICAGO_STBD_E,
  stbdN: CHICAGO_STBD_N,
  headingDeg: CHICAGO_HEADING_DEG,
  boundsS: 380,
  boundsTMin: -140,
  boundsTMax: 150,
  westPoolM: CHICAGO_RIVER_POOL_M,
  eastPoolM: CHICAGO_LAKE_POOL_M,
  bollardY: CHICAGO_WALL_TOP_M,
  transferDurationS: CHICAGO_TRANSFER_DURATION_S,
  emptyEqualizeS: CHICAGO_EMPTY_EQUALIZE_S,
  gateDurationS: CHICAGO_GATE_DURATION_S,
  hudRevealDistM: 2500,
  posDirLabel: 'LAKEBOUND',
  negDirLabel: 'RIVERBOUND',
  lockIds: ['chicago'],
  defaultLockId: 'chicago',
  specs: { chicago: CHICAGO_LOCK_SPEC },
  buildStaticWalls: buildStaticChicagoWalls,
  queryPoolSurfaceY: (s: number, t: number) =>
    isChicagoRiverPool(s, t) ? CHICAGO_RIVER_POOL_M : CHICAGO_LAKE_POOL_M,
  queryApproachWater: (s, t, fallbackDepthM, waterLevelM) => {
    if (s < -450 || s > 450) return null;
    const inCorridor =
      s >= -112 && s <= 140
        ? Math.abs(t) <= 13.5
        : s > 140
          ? t >= -40 && t <= 13.5
          : t >= -45 && t <= 13.5 + (-s - 112) * 0.12;
    if (!inCorridor) return null;
    const waterDepthM = Math.max(fallbackDepthM ?? 0, 6.7 + waterLevelM);
    const waveAtten = Math.abs(s) <= 260 ? 0.1 : 0.3;
    return { waterDepthM, waveAtten };
  },
};

/** Convert Lake Michigan ENU (east, north) into Chicago Lock-local [s_lakebound, t_south]. */
export function worldToChicagoLock(east: number, north: number): [number, number] {
  return worldToLockWithFrame(east, north, CHICAGO_LOCK_CONFIG);
}

/** Convert Chicago Lock-local (s, t) into Lake Michigan ENU [east, north]. */
export function chicagoLockToWorld(s: number, t: number): [number, number] {
  return lockToWorldWithFrame(s, t, CHICAGO_LOCK_CONFIG);
}
