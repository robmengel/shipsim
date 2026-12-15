// Geographic frames, chamber geometry, stepped IGLD 85 elevations, and static/dynamic wall segments
// for the Welland Canal lock system (Port Weller / Lake Ontario <-> Port Colborne / Lake Erie).
//
// Sign convention matches SooLocksSpec:
//   +s = Downbound (Northbound toward Lake Ontario, lower pool)
//   -s = Upbound   (Southbound toward Lake Erie, higher pool)
//   +t = Starboard of downbound (East bank)

import type { LockId, WellandLockId } from '../../shared/types';
import { DEG } from '../../shared/units';
import { Geo, LAKE_ORIGINS } from '../world/Geo';
import {
  type LockChamberSpec,
  type LockComplexConfig,
  type LockFrame,
  makeSegment,
  type WallFrameGroup,
  type WallSegment,
  worldToLockWithFrame,
} from './SooLocksSpec';

const WELLAND_GEO = new Geo(LAKE_ORIGINS.welland);

function makeFrame(
  lat: number,
  lon: number,
  headingDeg: number,
  boundsS: number,
  boundsTMin: number,
  boundsTMax: number,
): LockFrame {
  const [originEast, originNorth] = WELLAND_GEO.toLocal({ lat, lon });
  const rad = headingDeg * DEG;
  return {
    originEast,
    originNorth,
    axisE: Math.sin(rad),
    axisN: Math.cos(rad),
    stbdE: Math.cos(rad),
    stbdN: -Math.sin(rad),
    headingDeg,
    boundsS,
    boundsTMin,
    boundsTMax,
  };
}

export const WELLAND_ONTARIO_POOL_M = 0.0; // 74.20 m IGLD 85
export const WELLAND_ERIE_POOL_M = 99.3; // 173.50 m IGLD 85 (+325.8 ft)

export const WELLAND_LOCK_IDS: readonly WellandLockId[] = [
  'welland-1',
  'welland-2',
  'welland-3',
  'welland-4w',
  'welland-4e',
  'welland-5w',
  'welland-5e',
  'welland-6w',
  'welland-6e',
  'welland-7',
  'welland-8',
];

export interface WellandStepPlane {
  lockNum: number;
  originEast: number;
  originNorth: number;
  axisE: number;
  axisN: number;
  deltaM: number;
}

export const WELLAND_FRAME_1 = makeFrame(43.21743, -79.213444, 344.36, 480, -45, 45);
export const WELLAND_FRAME_2 = makeFrame(43.193037, -79.202451, 337.03, 480, -45, 45);
export const WELLAND_FRAME_3 = makeFrame(43.155354, -79.193649, 354.49, 480, -45, 45);
export const WELLAND_FRAME_4 = makeFrame(43.136367, -79.192313, 3.16, 480, -55, 55);
export const WELLAND_FRAME_5 = makeFrame(43.134015, -79.19249, 3.15, 480, -55, 55);
export const WELLAND_FRAME_6 = makeFrame(43.131556, -79.192675, 3.16, 480, -55, 55);
export const WELLAND_FRAME_7 = makeFrame(43.123029, -79.19387, 10.86, 480, -45, 45);
export const WELLAND_FRAME_8 = makeFrame(42.8989, -79.246013, 9.35, 580, -45, 45);

export const WELLAND_STEP_PLANES: readonly WellandStepPlane[] = [
  { lockNum: 1, originEast: WELLAND_FRAME_1.originEast, originNorth: WELLAND_FRAME_1.originNorth, axisE: WELLAND_FRAME_1.axisE, axisN: WELLAND_FRAME_1.axisN, deltaM: 14.2 },
  { lockNum: 2, originEast: WELLAND_FRAME_2.originEast, originNorth: WELLAND_FRAME_2.originNorth, axisE: WELLAND_FRAME_2.axisE, axisN: WELLAND_FRAME_2.axisN, deltaM: 14.2 },
  { lockNum: 3, originEast: WELLAND_FRAME_3.originEast, originNorth: WELLAND_FRAME_3.originNorth, axisE: WELLAND_FRAME_3.axisE, axisN: WELLAND_FRAME_3.axisN, deltaM: 14.2 },
  { lockNum: 4, originEast: WELLAND_FRAME_4.originEast, originNorth: WELLAND_FRAME_4.originNorth, axisE: WELLAND_FRAME_4.axisE, axisN: WELLAND_FRAME_4.axisN, deltaM: 14.2 },
  { lockNum: 5, originEast: WELLAND_FRAME_5.originEast, originNorth: WELLAND_FRAME_5.originNorth, axisE: WELLAND_FRAME_5.axisE, axisN: WELLAND_FRAME_5.axisN, deltaM: 14.2 },
  { lockNum: 6, originEast: WELLAND_FRAME_6.originEast, originNorth: WELLAND_FRAME_6.originNorth, axisE: WELLAND_FRAME_6.axisE, axisN: WELLAND_FRAME_6.axisN, deltaM: 14.2 },
  { lockNum: 7, originEast: WELLAND_FRAME_7.originEast, originNorth: WELLAND_FRAME_7.originNorth, axisE: WELLAND_FRAME_7.axisE, axisN: WELLAND_FRAME_7.axisN, deltaM: 13.8 },
  { lockNum: 8, originEast: WELLAND_FRAME_8.originEast, originNorth: WELLAND_FRAME_8.originNorth, axisE: WELLAND_FRAME_8.axisE, axisN: WELLAND_FRAME_8.axisN, deltaM: 0.3 },
];

export const WELLAND_FLIGHT_CHAMBER_T_M = 21.5; // 18.62 m concrete center pier between 24.38 m twin chambers

export const WELLAND_LOCK_SPECS: Record<WellandLockId, LockChamberSpec> = {
  'welland-1': {
    id: 'welland-1',
    name: 'Lock 1 (Port Weller)',
    lengthM: 233.48, // 766 ft usable Seawaymax chamber
    widthM: 24.38, // 80 ft
    sillDepthM: 9.14, // 30 ft
    tCenterM: 0,
    stopMarginM: 3.8, // 225.8 m usable stop box -> fits 222.2 m (729 ft) Edmund Fitzgerald
    maxVesselLengthM: 225.55, // 740 ft Seawaymax
    maxVesselBeamM: 23.77, // 78 ft Seawaymax
    frame: WELLAND_FRAME_1,
    negPoolM: 14.2,
    posPoolM: 0.0,
    bollardY: 16.4,
    transferDurationS: 28,
  },
  'welland-2': {
    id: 'welland-2',
    name: 'Lock 2 (St. Catharines)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: 0,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_2,
    negPoolM: 28.4,
    posPoolM: 14.2,
    bollardY: 30.6,
    transferDurationS: 28,
  },
  'welland-3': {
    id: 'welland-3',
    name: 'Lock 3 (Viewing Centre)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: 0,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_3,
    negPoolM: 42.6,
    posPoolM: 28.4,
    bollardY: 44.8,
    transferDurationS: 28,
  },
  'welland-4w': {
    id: 'welland-4w',
    name: 'Flight Lock 4W (Upbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: -WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_4,
    negPoolM: 56.8,
    posPoolM: 42.6,
    bollardY: 59.0,
    transferDurationS: 28,
    flightUpperId: 'welland-5w',
    parallelGroupIds: ['welland-4w', 'welland-4e'],
  },
  'welland-4e': {
    id: 'welland-4e',
    name: 'Flight Lock 4E (Downbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_4,
    negPoolM: 56.8,
    posPoolM: 42.6,
    bollardY: 59.0,
    transferDurationS: 28,
    flightUpperId: 'welland-5e',
    parallelGroupIds: ['welland-4w', 'welland-4e'],
  },
  'welland-5w': {
    id: 'welland-5w',
    name: 'Flight Lock 5W (Upbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: -WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_5,
    negPoolM: 71.0,
    posPoolM: 56.8,
    bollardY: 73.2,
    transferDurationS: 28,
    flightUpperId: 'welland-6w',
    flightLowerId: 'welland-4w',
    parallelGroupIds: ['welland-5w', 'welland-5e'],
  },
  'welland-5e': {
    id: 'welland-5e',
    name: 'Flight Lock 5E (Downbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_5,
    negPoolM: 71.0,
    posPoolM: 56.8,
    bollardY: 73.2,
    transferDurationS: 28,
    flightUpperId: 'welland-6e',
    flightLowerId: 'welland-4e',
    parallelGroupIds: ['welland-5w', 'welland-5e'],
  },
  'welland-6w': {
    id: 'welland-6w',
    name: 'Flight Lock 6W (Upbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: -WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_6,
    negPoolM: 85.2,
    posPoolM: 71.0,
    bollardY: 87.4,
    transferDurationS: 28,
    flightLowerId: 'welland-5w',
    parallelGroupIds: ['welland-6w', 'welland-6e'],
  },
  'welland-6e': {
    id: 'welland-6e',
    name: 'Flight Lock 6E (Downbound)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: WELLAND_FLIGHT_CHAMBER_T_M,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_6,
    negPoolM: 85.2,
    posPoolM: 71.0,
    bollardY: 87.4,
    transferDurationS: 28,
    flightLowerId: 'welland-5e',
    parallelGroupIds: ['welland-6w', 'welland-6e'],
  },
  'welland-7': {
    id: 'welland-7',
    name: 'Lock 7 (Thorold Summit)',
    lengthM: 233.48,
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: 0,
    stopMarginM: 3.8,
    maxVesselLengthM: 225.55,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_7,
    negPoolM: 99.0,
    posPoolM: 85.2,
    bollardY: 101.2,
    transferDurationS: 28,
  },
  'welland-8': {
    id: 'welland-8',
    name: 'Guard Lock 8 (Port Colborne)',
    lengthM: 420.6, // 1,380 ft Lake Erie control/guard lock
    widthM: 24.38,
    sillDepthM: 9.14,
    tCenterM: 0,
    stopMarginM: 12,
    maxVesselLengthM: 365,
    maxVesselBeamM: 23.77,
    frame: WELLAND_FRAME_8,
    negPoolM: 99.3,
    posPoolM: 99.0,
    bollardY: 101.5,
    transferDurationS: 14,
  },
};

function buildSingleChamberWalls(spec: LockChamberSpec, approachLenM = 210): WallSegment[] {
  const hs = spec.lengthM / 2;
  const ht = spec.widthM / 2;
  const tc = spec.tCenterM;
  return [
    makeSegment(-hs, tc - ht, hs, tc - ht, 0, tc, 'concrete', spec.id),
    makeSegment(-hs, tc + ht, hs, tc + ht, 0, tc, 'concrete', spec.id),
    // South (-s) & North (+s) approach guide walls & flared wings
    makeSegment(-hs - approachLenM, tc - ht, -hs, tc - ht, -hs - 80, tc, 'fender'),
    makeSegment(hs, tc + ht, hs + approachLenM, tc + ht, hs + 80, tc, 'fender'),
    makeSegment(-hs - 110, tc + ht + 16, -hs, tc + ht, -hs - 50, tc, 'fender'),
    makeSegment(hs, tc - ht, hs + 110, tc - ht - 16, hs + 50, tc, 'fender'),
  ];
}

function buildTwinFlightWalls(
  westSpec: LockChamberSpec,
  eastSpec: LockChamberSpec,
  withNorthApproach: boolean,
  withSouthApproach: boolean,
): WallSegment[] {
  const hs = westSpec.lengthM / 2;
  const hw = westSpec.widthM / 2;
  const tw = westSpec.tCenterM;
  const te = eastSpec.tCenterM;
  const sMin = withSouthApproach ? -hs : -hs - 16;
  const sMax = withNorthApproach ? hs : hs + 22;
  const walls: WallSegment[] = [
    makeSegment(sMin, tw - hw, sMax, tw - hw, 0, tw, 'concrete', westSpec.id),
    makeSegment(sMin, tw + hw, sMax, tw + hw, 0, tw, 'concrete', westSpec.id),
    makeSegment(sMin, te - hw, sMax, te - hw, 0, te, 'concrete', eastSpec.id),
    makeSegment(sMin, te + hw, sMax, te + hw, 0, te, 'concrete', eastSpec.id),
  ];
  if (withNorthApproach) {
    walls.push(
      makeSegment(hs, tw + hw, hs + 200, tw + hw, hs + 100, tw, 'fender'),
      makeSegment(hs, te - hw, hs + 200, te - hw, hs + 100, te, 'fender'),
      makeSegment(hs + 200, tw + hw, hs + 200, te - hw, hs + 240, 0, 'fender'),
      makeSegment(hs, tw - hw, hs + 110, tw - hw - 14, hs + 50, tw, 'fender'),
      makeSegment(hs, te + hw, hs + 110, te + hw + 14, hs + 50, te, 'fender'),
    );
  }
  if (withSouthApproach) {
    walls.push(
      makeSegment(-hs - 200, tw + hw, -hs, tw + hw, -hs - 100, tw, 'fender'),
      makeSegment(-hs - 200, te - hw, -hs, te - hw, -hs - 100, te, 'fender'),
      makeSegment(-hs - 200, tw + hw, -hs - 200, te - hw, -hs - 240, 0, 'fender'),
      makeSegment(-hs - 110, tw - hw - 14, -hs, tw - hw, -hs - 50, tw, 'fender'),
      makeSegment(-hs - 110, te + hw + 14, -hs, te + hw, -hs - 50, te, 'fender'),
    );
  }
  return walls;
}

export function buildWellandWallFrameGroups(): WallFrameGroup[] {
  return [
    { frame: WELLAND_FRAME_1, staticWalls: buildSingleChamberWalls(WELLAND_LOCK_SPECS['welland-1']) },
    { frame: WELLAND_FRAME_2, staticWalls: buildSingleChamberWalls(WELLAND_LOCK_SPECS['welland-2']) },
    { frame: WELLAND_FRAME_3, staticWalls: buildSingleChamberWalls(WELLAND_LOCK_SPECS['welland-3']) },
    {
      frame: WELLAND_FRAME_4,
      staticWalls: buildTwinFlightWalls(WELLAND_LOCK_SPECS['welland-4w'], WELLAND_LOCK_SPECS['welland-4e'], true, false),
    },
    {
      frame: WELLAND_FRAME_5,
      staticWalls: buildTwinFlightWalls(WELLAND_LOCK_SPECS['welland-5w'], WELLAND_LOCK_SPECS['welland-5e'], false, false),
    },
    {
      frame: WELLAND_FRAME_6,
      staticWalls: buildTwinFlightWalls(WELLAND_LOCK_SPECS['welland-6w'], WELLAND_LOCK_SPECS['welland-6e'], false, true),
    },
    { frame: WELLAND_FRAME_7, staticWalls: buildSingleChamberWalls(WELLAND_LOCK_SPECS['welland-7']) },
    { frame: WELLAND_FRAME_8, staticWalls: buildSingleChamberWalls(WELLAND_LOCK_SPECS['welland-8'], 240) },
  ];
}

/** Local reach water elevation above Lake Ontario LWD (0.0 m .. +99.30 m) at ENU (east, north). */
export function queryWellandWorldPoolSurfaceY(east: number, north: number): number {
  let elev = 0;
  for (const step of WELLAND_STEP_PLANES) {
    const s = (east - step.originEast) * step.axisE + (north - step.originNorth) * step.axisN;
    if (s < 0) elev += step.deltaM;
  }
  return elev;
}

export const WELLAND_LOCK_CONFIG: LockComplexConfig = {
  complexId: 'welland',
  title: 'Welland Canal Control',
  irlNote: '28s sim · ~12–15 min IRL',
  originEast: WELLAND_FRAME_1.originEast,
  originNorth: WELLAND_FRAME_1.originNorth,
  axisE: WELLAND_FRAME_1.axisE,
  axisN: WELLAND_FRAME_1.axisN,
  stbdE: WELLAND_FRAME_1.stbdE,
  stbdN: WELLAND_FRAME_1.stbdN,
  headingDeg: WELLAND_FRAME_1.headingDeg,
  boundsS: 500,
  boundsTMin: -60,
  boundsTMax: 60,
  westPoolM: WELLAND_ERIE_POOL_M,
  eastPoolM: WELLAND_ONTARIO_POOL_M,
  bollardY: 16.4,
  transferDurationS: 28,
  emptyEqualizeS: 10,
  gateDurationS: 6,
  hudRevealDistM: 2500,
  posDirLabel: 'DOWNBOUND',
  negDirLabel: 'UPBOUND',
  lockIds: WELLAND_LOCK_IDS,
  defaultLockId: 'welland-1',
  specs: WELLAND_LOCK_SPECS,
  buildStaticWalls: () => [],
  buildWallFrameGroups: buildWellandWallFrameGroups,
  queryPoolSurfaceY: () => 0,
  queryWorldPoolSurfaceY: queryWellandWorldPoolSurfaceY,
  queryWorldApproachWater: (east, north, fallbackDepthM, waterLevelM) => {
    for (const id of WELLAND_LOCK_IDS) {
      const spec = WELLAND_LOCK_SPECS[id];
      const frame = spec.frame!;
      const [s, t] = worldToLockWithFrame(east, north, frame);
      const tRel = t - spec.tCenterM;
      const hs = spec.lengthM / 2;
      if (Math.abs(s) <= hs + 260 && Math.abs(tRel) <= spec.widthM / 2 + 8) {
        const baseDepth = 9.14;
        const waterDepthM =
          Math.abs(s) <= hs + 45 || fallbackDepthM === null
            ? baseDepth + waterLevelM
            : Math.max(fallbackDepthM, baseDepth + waterLevelM);
        return { waterDepthM, waveAtten: 0.08 };
      }
    }
    return null;
  },
};
