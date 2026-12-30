// Bathymetry-verified Great Lakes shipping corridors and open-lake deep-water route generation for NPC vessels.

import { clamp, wrap2Pi } from '../core/math';
import type { DepthField } from '../bathymetry/DepthField';
import { CHICAGO_LOCK_CONFIG } from '../locks/ChicagoLockSpec';
import { lockToWorld, worldToLock, worldToLockWithFrame } from '../locks/SooLocksSpec';
import {
  WELLAND_FRAME_1,
  WELLAND_FRAME_2,
  WELLAND_FRAME_3,
  WELLAND_FRAME_4,
  WELLAND_FRAME_5,
  WELLAND_FRAME_6,
  WELLAND_FRAME_7,
  WELLAND_FRAME_8,
} from '../locks/WellandLocksSpec';
import type { Geo, LakeId, LatLon } from '../world/Geo';

const WELLAND_LOCK_FRAMES = [
  WELLAND_FRAME_1,
  WELLAND_FRAME_2,
  WELLAND_FRAME_3,
  WELLAND_FRAME_4,
  WELLAND_FRAME_5,
  WELLAND_FRAME_6,
  WELLAND_FRAME_7,
  WELLAND_FRAME_8,
] as const;

export interface ExistingVesselMotion {
  east: number;
  north: number;
  ve: number;
  vn: number;
}

export interface NpcRoutePlan {
  east: number;
  north: number;
  headingDeg: number;
  speedKn: number;
  waypoints: [number, number][];
  wpIndex: number;
  direction: 1 | -1;
  loopMode: 'pingpong' | 'loop' | 'transit';
  isNarrowChannel?: boolean;
}

/** 130 km Detroit–Lake St. Clair–St. Clair River corridor (>= 8.10 m verified everywhere on stclair tiles). */
export const STCLAIR_CORRIDOR_WAYPOINTS: readonly LatLon[] = [
  { lat: 42.06042, lon: -83.1335 },
  { lat: 42.0924, lon: -83.1293 },
  { lat: 42.1324, lon: -83.1239 },
  { lat: 42.14, lon: -83.1231 },
  { lat: 42.143, lon: -83.1245 },
  { lat: 42.146, lon: -83.1255 },
  { lat: 42.149, lon: -83.1265 },
  { lat: 42.152, lon: -83.1275 },
  { lat: 42.155, lon: -83.1295 },
  { lat: 42.15792, lon: -83.1302 },
  { lat: 42.17042, lon: -83.13708 },
  { lat: 42.18125, lon: -83.13708 },
  { lat: 42.19125, lon: -83.13292 },
  { lat: 42.21375, lon: -83.13292 },
  { lat: 42.22292, lon: -83.12958 },
  { lat: 42.23875, lon: -83.13042 },
  { lat: 42.24542, lon: -83.12375 },
  { lat: 42.24958, lon: -83.12292 },
  { lat: 42.26042, lon: -83.11125 },
  { lat: 42.28875, lon: -83.09792 },
  { lat: 42.31042, lon: -83.07625 },
  { lat: 42.32042, lon: -83.05375 },
  { lat: 42.32125, lon: -83.04458 },
  { lat: 42.32875, lon: -83.02125 },
  { lat: 42.33042, lon: -82.98708 },
  { lat: 42.33458, lon: -82.97375 },
  { lat: 42.33458, lon: -82.96542 },
  { lat: 42.33792, lon: -82.95625 },
  { lat: 42.34277, lon: -82.9492 },
  { lat: 42.34676, lon: -82.94801 },
  { lat: 42.34925, lon: -82.94458 },
  { lat: 42.35125, lon: -82.94042 },
  { lat: 42.35542, lon: -82.92375 },
  { lat: 42.36625, lon: -82.89708 },
  { lat: 42.38663, lon: -82.868 },
  { lat: 42.41433, lon: -82.82679 },
  { lat: 42.44204, lon: -82.78543 },
  { lat: 42.46125, lon: -82.75542 },
  { lat: 42.51208, lon: -82.69542 },
  { lat: 42.5174, lon: -82.684 },
  { lat: 42.5214, lon: -82.672 },
  { lat: 42.5254, lon: -82.66 },
  { lat: 42.53207, lon: -82.64224 },
  { lat: 42.539, lon: -82.62288 },
  { lat: 42.5474, lon: -82.6 },
  { lat: 42.5518, lon: -82.588 },
  { lat: 42.55554, lon: -82.58564 },
  { lat: 42.56375, lon: -82.58125 },
  { lat: 42.57042, lon: -82.57458 },
  { lat: 42.57542, lon: -82.56542 },
  { lat: 42.59125, lon: -82.54792 },
  { lat: 42.60958, lon: -82.52125 },
  { lat: 42.61958, lon: -82.51542 },
  { lat: 42.63042, lon: -82.51208 },
  { lat: 42.63708, lon: -82.51208 },
  { lat: 42.64292, lon: -82.50958 },
  { lat: 42.66792, lon: -82.50958 },
  { lat: 42.67875, lon: -82.50458 },
  { lat: 42.68542, lon: -82.50458 },
  { lat: 42.70125, lon: -82.49625 },
  { lat: 42.70458, lon: -82.49625 },
  { lat: 42.71708, lon: -82.48792 },
  { lat: 42.73708, lon: -82.48292 },
  { lat: 42.75042, lon: -82.47292 },
  { lat: 42.76042, lon: -82.46792 },
  { lat: 42.77292, lon: -82.46792 },
  { lat: 42.78208, lon: -82.47042 },
  { lat: 42.80375, lon: -82.48125 },
  { lat: 42.81208, lon: -82.48292 },
  { lat: 42.82792, lon: -82.48208 },
  { lat: 42.84208, lon: -82.47125 },
  { lat: 42.84958, lon: -82.46875 },
  { lat: 42.85708, lon: -82.46875 },
  { lat: 42.86792, lon: -82.47208 },
  { lat: 42.89125, lon: -82.47208 },
  { lat: 42.90958, lon: -82.46042 },
  { lat: 42.92208, lon: -82.45708 },
  { lat: 42.93208, lon: -82.45208 },
  { lat: 42.94542, lon: -82.43542 },
  { lat: 42.96458, lon: -82.41708 },
  { lat: 42.97875, lon: -82.41542 },
  { lat: 42.99042, lon: -82.42458 },
  { lat: 42.99708, lon: -82.42458 },
  { lat: 43.00458, lon: -82.41958 },
];

/**
 * Returns true if (east, north) falls inside a lock chamber/approach exclusion zone
 * where autonomous NPCs must not spawn or navigate.
 */
export function isLockExclusionPoint(lake: LakeId, east: number, north: number, whiskerMode = false): boolean {
  if (lake === 'soo') {
    const limit = whiskerMode ? 1300 : 1500;
    return Math.abs(worldToLock(east, north)[0]) < limit;
  }
  if (lake === 'michigan') {
    const [s, t] = worldToLockWithFrame(east, north, CHICAGO_LOCK_CONFIG);
    if (whiskerMode) {
      return s >= -420 && s <= 450 && Math.abs(t) <= 180;
    }
    return s >= -500 && s <= 550 && Math.abs(t) <= 220;
  }
  if (lake === 'welland') {
    for (const frame of WELLAND_LOCK_FRAMES) {
      const [s, t] = worldToLockWithFrame(east, north, frame);
      if (Math.abs(s) <= 460 && Math.abs(t) <= 110) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Validates that a vessel's 9-station hull footprint plus two forward clearance points
 * are safely inside navigable water and clear of lock exclusions.
 */
export function isHullFootprintSafe(
  df: DepthField | null,
  geo: Geo,
  east: number,
  north: number,
  headingRad: number,
  lengthM: number,
  beamM: number,
  minDepthM: number,
  requireLoaded: boolean,
  lake?: LakeId,
): { safe: boolean; minDepth: number } {
  const sinP = Math.sin(headingRad);
  const cosP = Math.cos(headingRad);
  let minDepth = Infinity;

  const checkPt = (se: number, sn: number, reqDepth: number): boolean => {
    if (lake && isLockExclusionPoint(lake, se, sn, false)) {
      minDepth = -5;
      return false;
    }
    if (!df) return true;
    const d = df.sampleDepthLocal(geo, se, sn);
    if (d === null) {
      return !requireLoaded;
    }
    if (d < minDepth) minDepth = d;
    return d >= reqDepth;
  };

  for (const xf of [-0.5, 0, 0.5]) {
    for (const yf of [-0.55, 0, 0.55]) {
      const x = xf * lengthM;
      const y = yf * beamM;
      const se = east + x * sinP + y * cosP;
      const sn = north + x * cosP - y * sinP;
      if (!checkPt(se, sn, minDepthM)) {
        return { safe: false, minDepth: Number.isFinite(minDepth) ? minDepth : -5 };
      }
    }
  }

  for (const fwdFrac of [0.75, 1.15]) {
    const x = fwdFrac * lengthM;
    const se = east + x * sinP;
    const sn = north + x * cosP;
    if (!checkPt(se, sn, minDepthM)) {
      return { safe: false, minDepth: Number.isFinite(minDepth) ? minDepth : -5 };
    }
  }

  return { safe: true, minDepth: Number.isFinite(minDepth) ? minDepth : 999 };
}

/** Checks a center point plus 8-point rings at 0.5R and R for turning-basin clearance. */
export function isTurningDiscSafe(
  df: DepthField | null,
  geo: Geo,
  east: number,
  north: number,
  radiusM: number,
  minDepthM: number,
  requireLoaded: boolean,
  lake?: LakeId,
): boolean {
  if (lake && isLockExclusionPoint(lake, east, north, false)) return false;
  if (!isDepthSafe(df, geo, east, north, minDepthM, requireLoaded)) return false;
  for (const frac of [0.5, 1.0]) {
    const r = radiusM * frac;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const se = east + r * Math.sin(ang);
      const sn = north + r * Math.cos(ang);
      if (lake && isLockExclusionPoint(lake, se, sn, false)) return false;
      if (!isDepthSafe(df, geo, se, sn, minDepthM, requireLoaded)) return false;
    }
  }
  return true;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isClearOfPeers(
  east: number,
  north: number,
  playerEast: number,
  playerNorth: number,
  existingPositions: readonly [number, number][],
  minPlayerDistM: number,
  minPeerDistM: number,
): boolean {
  if (Math.hypot(east - playerEast, north - playerNorth) < minPlayerDistM) return false;
  for (const [oe, on] of existingPositions) {
    if (Math.hypot(east - oe, north - on) < minPeerDistM) return false;
  }
  return true;
}

function isDepthSafe(
  df: DepthField | null,
  geo: Geo,
  east: number,
  north: number,
  minDepthM: number,
  requireLoaded: boolean,
): boolean {
  if (!df) return true;
  const d = df.sampleDepthLocal(geo, east, north);
  if (d === null) return !requireLoaded;
  return d >= minDepthM;
}

function isCorridorLegClear(
  df: DepthField | null,
  geo: Geo,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minDepthM: number,
  beamCheckM: number,
  requireLoaded: boolean,
  stepM = 90,
  lake?: LakeId,
): boolean {
  if (!df && !lake) return true;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(4, Math.ceil(len / Math.max(stepM, 20)));
  const rx = len > 1e-3 ? dy / len : 0;
  const ry = len > 1e-3 ? -dx / len : 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ce = ax + dx * t;
    const cn = ay + dy * t;
    if (lake && isLockExclusionPoint(lake, ce, cn, false)) return false;
    if (!isDepthSafe(df, geo, ce, cn, minDepthM, requireLoaded)) return false;
    if (beamCheckM > 0) {
      const le = ce - rx * beamCheckM;
      const ln = cn - ry * beamCheckM;
      const re = ce + rx * beamCheckM;
      const rn = cn + ry * beamCheckM;
      if (lake && (isLockExclusionPoint(lake, le, ln, false) || isLockExclusionPoint(lake, re, rn, false))) {
        return false;
      }
      if (!isDepthSafe(df, geo, re, rn, minDepthM - 0.8, requireLoaded)) {
        return false;
      }
      if (!isDepthSafe(df, geo, le, ln, minDepthM - 0.8, requireLoaded)) {
        return false;
      }
    }
  }
  return true;
}

function polylineCumDist(pts: readonly [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
    cum.push(cum[i - 1]! + d);
  }
  return cum;
}

function projectOntoPolyline(pts: readonly [number, number][], cum: readonly number[], e: number, n: number): number {
  let bestDist2 = Infinity;
  let bestS = cum[cum.length - 1]! * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[i + 1]!;
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 1e-6 ? clamp(((e - ax) * dx + (n - ay) * dy) / l2, 0, 1) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d2 = (e - px) ** 2 + (n - py) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      bestS = cum[i]! + t * Math.sqrt(l2);
    }
  }
  return bestS;
}

function samplePolylineAtS(
  pts: readonly [number, number][],
  cum: readonly number[],
  sTarget: number,
  direction: 1 | -1,
): { east: number; north: number; segIdx: number; tangentE: number; tangentN: number } {
  const total = cum[cum.length - 1]!;
  const s = clamp(sTarget, 0, total);
  let idx = 0;
  while (idx < pts.length - 2 && cum[idx + 1]! < s) idx++;
  const segLen = Math.max(cum[idx + 1]! - cum[idx]!, 1e-3);
  const t = (s - cum[idx]!) / segLen;
  const [ax, ay] = pts[idx]!;
  const [bx, by] = pts[idx + 1]!;
  const tx = ((bx - ax) / segLen) * direction;
  const ty = ((by - ay) / segLen) * direction;
  return {
    east: ax + (bx - ax) * t,
    north: ay + (by - ay) * t,
    segIdx: direction === 1 ? idx + 1 : idx,
    tangentE: tx,
    tangentN: ty,
  };
}

function buildPolylineRouteForSlot(
  pts: readonly [number, number][],
  geo: Geo,
  depthField: DepthField | null,
  playerEast: number,
  playerNorth: number,
  minSafeDepthM: number,
  existingPositions: readonly [number, number][],
  baseOffsetsM: readonly number[],
  slotIndex: number,
  rng: () => number,
  speedKn: number,
  opts: {
    maxLaneOffsetM: number;
    vesselLengthM: number;
    vesselBeamM: number;
    lake: LakeId;
    requireLoaded: boolean;
    fixedDirection?: 1 | -1;
    minPeerDistOverrideM?: number;
  },
): NpcRoutePlan | null {
  if (pts.length < 2) return null;
  const cum = polylineCumDist(pts);
  const totalLen = cum[cum.length - 1]!;
  if (totalLen < 400) return null;

  const sPlayer = projectOntoPolyline(pts, cum, playerEast, playerNorth);
  const baseOffset = baseOffsetsM[slotIndex % baseOffsetsM.length]!;
  const jitter = (rng() - 0.5) * 450;
  const shiftTries = [0, 950, -950, 1900, -1900, 3100, -3100, 4600, -4600];
  const minForwardRem = Math.min(1800, totalLen * 0.3);
  const minPeerDistM = opts.minPeerDistOverrideM ?? Math.max(750, opts.vesselLengthM * 2.4);

  const margin = Math.min(800, totalLen * 0.15);
  for (const shift of shiftTries) {
    let dir: 1 | -1 = opts.fixedDirection ?? (slotIndex % 2 === 0 ? 1 : -1);
    const rawS = sPlayer + baseOffset + jitter + shift;
    const s = clamp(rawS, margin, totalLen - margin);
    const remForward = dir === 1 ? totalLen - s : s;
    if (opts.fixedDirection === undefined && remForward < minForwardRem) {
      dir = dir === 1 ? -1 : 1;
    } else if (opts.fixedDirection !== undefined && remForward < Math.min(600, totalLen * 0.18)) {
      continue;
    }
    const pt = samplePolylineAtS(pts, cum, s, dir);
    const hdgRad = Math.atan2(pt.tangentE, pt.tangentN);

    let e = pt.east;
    let n = pt.north;
    if (opts.maxLaneOffsetM > 0) {
      const stbdE = pt.tangentN;
      const stbdN = -pt.tangentE;
      const offE = pt.east + stbdE * opts.maxLaneOffsetM;
      const offN = pt.north + stbdN * opts.maxLaneOffsetM;
      const aheadE = offE + pt.tangentE * 250;
      const aheadN = offN + pt.tangentN * 250;
      if (
        isHullFootprintSafe(
          depthField,
          geo,
          offE,
          offN,
          hdgRad,
          opts.vesselLengthM,
          opts.vesselBeamM,
          minSafeDepthM,
          opts.requireLoaded,
          opts.lake,
        ).safe &&
        isDepthSafe(depthField, geo, aheadE, aheadN, minSafeDepthM, opts.requireLoaded)
      ) {
        e = offE;
        n = offN;
      }
    }

    if (
      !isHullFootprintSafe(
        depthField,
        geo,
        e,
        n,
        hdgRad,
        opts.vesselLengthM,
        opts.vesselBeamM,
        minSafeDepthM - 0.35,
        opts.requireLoaded,
        opts.lake,
      ).safe
    ) {
      continue;
    }
    if (!isClearOfPeers(e, n, playerEast, playerNorth, existingPositions, 900, minPeerDistM)) continue;

    const headingDeg = (hdgRad * 180) / Math.PI;
    return {
      east: e,
      north: n,
      headingDeg: ((headingDeg % 360) + 360) % 360,
      speedKn,
      waypoints: pts.map(([x, y]) => [x, y]),
      wpIndex: clamp(pt.segIdx, 0, pts.length - 1),
      direction: dir,
      loopMode: 'transit',
      isNarrowChannel: true,
    };
  }
  return null;
}

const WELLAND_SUMMIT_BYPASS_COORDS: readonly [number, number][] = [
  [42.91598, -79.24233],
  [42.92895, -79.23943],
  [42.9402, -79.23587],
  [42.96578, -79.22575],
  [42.98789, -79.21764],
  [43.0119, -79.21297],
  [43.02087, -79.21205],
  [43.03519, -79.21255],
  [43.049, -79.21258],
  [43.06646, -79.2118],
  [43.08203, -79.20964],
  [43.09367, -79.20774],
  [43.10043, -79.20414],
];

const WELLAND_WELLER_OUTER_COORDS: readonly [number, number][] = [
  [43.2451, -79.2167],
  [43.255, -79.2168],
  [43.268, -79.215],
];

const WELLAND_COLBORNE_OUTER_COORDS: readonly [number, number][] = [
  [42.845, -79.2575],
  [42.862, -79.2525],
  [42.8763, -79.2488],
];

function minDistToPolyline(pts: readonly [number, number][], e: number, n: number): number {
  let best = Infinity;
  for (const [px, py] of pts) {
    const d = Math.hypot(px - e, py - n);
    if (d < best) best = d;
  }
  return best;
}

function isSpawnCourseClearOfPeers(
  candE: number,
  candN: number,
  hdgRad: number,
  speedMs: number,
  existingVessels: readonly ExistingVesselMotion[] | undefined,
  minCpaM = 700,
  horizonS = 150,
): boolean {
  if (!existingVessels || existingVessels.length === 0) return true;
  const ve = speedMs * Math.sin(hdgRad);
  const vn = speedMs * Math.cos(hdgRad);
  for (const peer of existingVessels) {
    const dE = peer.east - candE;
    const dN = peer.north - candN;
    const rVe = peer.ve - ve;
    const rVn = peer.vn - vn;
    const rV2 = rVe * rVe + rVn * rVn;
    if (rV2 < 1e-4) continue;
    const tCpa = clamp(-(dE * rVe + dN * rVn) / rV2, 0, horizonS);
    if (tCpa <= 0) continue;
    const cpa = Math.hypot(dE + rVe * tCpa, dN + rVn * tCpa);
    if (cpa < minCpaM) return false;
  }
  return true;
}

export function buildNpcRouteForSlot(
  lake: LakeId,
  geo: Geo,
  depthField: DepthField | null,
  playerEast: number,
  playerNorth: number,
  playerPsi: number,
  vesselDraftM: number,
  existingPositions: readonly [number, number][],
  slotIndex: number,
  seed: number,
  channelWaypoints?: readonly LatLon[],
  vesselLengthM = 180,
  vesselBeamM = 22,
  existingVessels?: readonly ExistingVesselMotion[],
): NpcRoutePlan | null {
  const rng = mulberry32(seed + slotIndex * 7919);
  const requireLoaded = depthField !== null;

  if (lake === 'stclair') {
    const pts = STCLAIR_CORRIDOR_WAYPOINTS.map((w) => geo.toLocal(w));
    const offsets = [-6200, -2600, 1800, 4600, -10000, 8800, -13500, 12500, -16800, 15800];
    const stclairMinDepth = Math.max(vesselDraftM + 0.65, 7.8);
    const plan = buildPolylineRouteForSlot(
      pts,
      geo,
      depthField,
      playerEast,
      playerNorth,
      stclairMinDepth,
      existingPositions,
      offsets,
      slotIndex,
      rng,
      8.5,
      {
        maxLaneOffsetM: 28,
        vesselLengthM,
        vesselBeamM,
        lake,
        requireLoaded,
      },
    );
    if (plan) return plan;
  }

  if (lake === 'soo') {
    const rawPts: [number, number][] =
      channelWaypoints && channelWaypoints.length >= 6
        ? channelWaypoints.map((w) => geo.toLocal(w))
        : [-9000, -6500, -4000, -1800, 0, 1800, 4000, 6500, 9000].map((s) => lockToWorld(s, 0));
    const lowerPts = rawPts.filter(([e, n]) => worldToLock(e, n)[0] > 1500);
    const upperPts = rawPts.filter(([e, n]) => worldToLock(e, n)[0] < -1500);
    const branches: [ [number, number][], 1 | -1 ][] =
      slotIndex % 2 === 0
        ? [
            [lowerPts, -1],
            [upperPts, 1],
          ]
        : [
            [upperPts, 1],
            [lowerPts, -1],
          ];
    for (const [branch, fixedDirection] of branches) {
      const offsets = [-3200, -1400, 1500, 3400, -5200, 5200];
      const plan = buildPolylineRouteForSlot(
        branch,
        geo,
        depthField,
        playerEast,
        playerNorth,
        Math.max(vesselDraftM + 1.5, 8.0),
        existingPositions,
        offsets,
        Math.floor(slotIndex / 2),
        rng,
        6.5,
        {
          maxLaneOffsetM: 22,
          vesselLengthM,
          vesselBeamM,
          lake,
          requireLoaded,
          fixedDirection,
          minPeerDistOverrideM: Math.max(850, vesselLengthM * 2.8),
        },
      );
      if (plan) return plan;
    }
  }

  if (lake === 'welland') {
    const summitBypassPts = WELLAND_SUMMIT_BYPASS_COORDS.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const wellerOuterPts = WELLAND_WELLER_OUTER_COORDS.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const colborneOuterPts = WELLAND_COLBORNE_OUTER_COORDS.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const nearBranches = [summitBypassPts, wellerOuterPts, colborneOuterPts]
      .map((pts) => ({ pts, dist: minDistToPolyline(pts, playerEast, playerNorth) }))
      .filter((b) => b.dist <= 16_000)
      .sort((a, b) => a.dist - b.dist)
      .map((b) => b.pts);
    const pool = nearBranches.length > 0 ? nearBranches : [summitBypassPts];
    const startIdx = slotIndex % pool.length;
    const ordered = [...pool.slice(startIdx), ...pool.slice(0, startIdx)];
    for (const branch of ordered) {
      const plan = buildPolylineRouteForSlot(
        branch,
        geo,
        depthField,
        playerEast,
        playerNorth,
        Math.max(vesselDraftM + 0.65, 7.6),
        existingPositions,
        [-4200, -1800, 1200, 3600, -6500],
        Math.floor(slotIndex / pool.length),
        rng,
        6.5,
        {
          maxLaneOffsetM: 0,
          vesselLengthM,
          vesselBeamM,
          lake,
          requireLoaded,
          fixedDirection: 1,
          minPeerDistOverrideM: Math.max(950, vesselLengthM * 3.0),
        },
      );
      if (plan) return plan;
    }
    return null;
  }

  // Open lakes & large harbor approaches: search verified deep water on expanding polar rings.
  const openDepthM = Math.max(vesselDraftM + 2.5, 8.5);
  const radii = [2400, 3800, 5600, 7800, 10200, 13000, 16500];
  const baseAzimuth = wrap2Pi(playerPsi + (slotIndex * 2 * Math.PI) / 6 + (rng() - 0.5) * 0.4);
  const legLen = 4000;
  const stepM = Math.min(90, Math.max(40, vesselLengthM * 0.35));
  const beamCheckM = Math.max(110, vesselLengthM * 0.55);
  const dOrth = Math.max(1600, vesselLengthM * 5.0);
  const loopCornerR = Math.max(220, vesselLengthM * 0.9);
  const pingPongTurnR = Math.max(320, vesselLengthM * 1.3);
  const minPeerDistM = Math.max(800, vesselLengthM * 2.5);

  for (const radius of radii) {
    for (let aStep = 0; aStep < 12; aStep++) {
      const az = baseAzimuth + ((aStep % 2 === 0 ? 1 : -1) * Math.ceil(aStep / 2) * Math.PI) / 6;
      const candE = playerEast + radius * Math.sin(az);
      const candN = playerNorth + radius * Math.cos(az);
      if (isLockExclusionPoint(lake, candE, candN, false)) continue;
      if (!isDepthSafe(depthField, geo, candE, candN, openDepthM, requireLoaded)) continue;
      if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 1000, minPeerDistM)) continue;

      // Candidate cruise headings: tangent either way around approach, inward, outward.
      const hdgCandidates = [
        az + Math.PI * 0.5,
        az - Math.PI * 0.5,
        az + Math.PI * 0.25,
        az - Math.PI * 0.25,
        az,
        az + Math.PI,
      ];
      for (const hdg of hdgCandidates) {
        if (
          !isSpawnCourseClearOfPeers(
            candE,
            candN,
            hdg,
            9.0 * 0.514444,
            existingVessels,
            Math.max(700, vesselLengthM * 2.5),
            150,
          )
        ) {
          continue;
        }
        if (
          !isHullFootprintSafe(
            depthField,
            geo,
            candE,
            candN,
            hdg,
            vesselLengthM,
            vesselBeamM,
            openDepthM,
            requireLoaded,
            lake,
          ).safe
        ) {
          continue;
        }
        const fe = Math.sin(hdg);
        const fn = Math.cos(hdg);
        const endE = candE + legLen * fe;
        const endN = candN + legLen * fn;
        if (!isCorridorLegClear(depthField, geo, candE, candN, endE, endN, openDepthM, beamCheckM, requireLoaded, stepM, lake)) {
          continue;
        }

        // Check whether an offshore rectangle circuit stays completely in safe deep water including corners.
        for (const turnSign of [1, -1] as const) {
          const se = fn * turnSign;
          const sn = -fe * turnSign;
          const cE = endE + dOrth * se;
          const cN = endN + dOrth * sn;
          const dE = candE + dOrth * se;
          const dN = candN + dOrth * sn;
          if (
            isCorridorLegClear(depthField, geo, endE, endN, cE, cN, openDepthM, beamCheckM, requireLoaded, stepM, lake) &&
            isCorridorLegClear(depthField, geo, cE, cN, dE, dN, openDepthM, beamCheckM, requireLoaded, stepM, lake) &&
            isCorridorLegClear(depthField, geo, dE, dN, candE, candN, openDepthM, beamCheckM, requireLoaded, stepM, lake) &&
            isTurningDiscSafe(depthField, geo, candE, candN, loopCornerR, openDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, endE, endN, loopCornerR, openDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, cE, cN, loopCornerR, openDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, dE, dN, loopCornerR, openDepthM, requireLoaded, lake)
          ) {
            return {
              east: candE,
              north: candN,
              headingDeg: ((hdg * 180) / Math.PI + 360) % 360,
              speedKn: 9.0,
              waypoints: [
                [candE, candN],
                [endE, endN],
                [cE, cN],
                [dE, dN],
              ],
              wpIndex: 1,
              direction: 1,
              loopMode: 'loop',
            };
          }
        }

        const canTurnBothEnds =
          isTurningDiscSafe(depthField, geo, candE, candN, pingPongTurnR, openDepthM, requireLoaded, lake) &&
          isTurningDiscSafe(depthField, geo, endE, endN, pingPongTurnR, openDepthM, requireLoaded, lake);
        return {
          east: candE,
          north: candN,
          headingDeg: ((hdg * 180) / Math.PI + 360) % 360,
          speedKn: 9.0,
          waypoints: [
            [candE, candN],
            [endE, endN],
          ],
          wpIndex: 1,
          direction: 1,
          loopMode: canTurnBothEnds ? 'pingpong' : 'transit',
        };
      }
    }
  }

  // Only fall back blindly when running headless without bathymetry tiles.
  if (depthField !== null) return null;
  const fallbackAz = baseAzimuth;
  const fallbackE = playerEast + 3200 * Math.sin(fallbackAz);
  const fallbackN = playerNorth + 3200 * Math.cos(fallbackAz);
  const fallbackHdg = fallbackAz + Math.PI * 0.5;
  return {
    east: fallbackE,
    north: fallbackN,
    headingDeg: ((fallbackHdg * 180) / Math.PI + 360) % 360,
    speedKn: 8.5,
    waypoints: [
      [fallbackE, fallbackN],
      [fallbackE + 3000 * Math.sin(fallbackHdg), fallbackN + 3000 * Math.cos(fallbackHdg)],
    ],
    wpIndex: 1,
    direction: 1,
    loopMode: 'pingpong',
  };
}

function isRecLegClear(
  lake: LakeId,
  df: DepthField | null,
  geo: Geo,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minDepthM: number,
  requireLoaded: boolean,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(4, Math.ceil(len / 45));
  const rx = len > 1e-3 ? dy / len : 0;
  const ry = len > 1e-3 ? -dx / len : 0;
  const beamCheckM = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ce = ax + dx * t;
    const cn = ay + dy * t;
    if (isLockExclusionPoint(lake, ce, cn, false)) return false;
    if (!isDepthSafe(df, geo, ce, cn, minDepthM, requireLoaded)) return false;
    if (
      !isDepthSafe(df, geo, ce + rx * beamCheckM, cn + ry * beamCheckM, minDepthM - 0.5, requireLoaded) ||
      !isDepthSafe(df, geo, ce - rx * beamCheckM, cn - ry * beamCheckM, minDepthM - 0.5, requireLoaded)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Generates shallow-draft scenic cruising routes for recreational boat NPCs.
 * Returns null if no verified safe water route exists inside loaded bathymetry tiles.
 */
export function buildRecreationalNpcRouteForSlot(
  lake: LakeId,
  geo: Geo,
  depthField: DepthField | null,
  playerEast: number,
  playerNorth: number,
  playerPsi: number,
  vesselDraftM: number,
  existingPositions: readonly [number, number][],
  slotIndex: number,
  seed: number,
  vesselLengthM = 12,
  vesselBeamM = 3.8,
  existingVessels?: readonly ExistingVesselMotion[],
): NpcRoutePlan | null {
  if (lake === 'welland') return null;
  const rng = mulberry32(seed + slotIndex * 104729 + 551);
  const minSafeDepthM = Math.max(vesselDraftM + 1.5, 3.2);
  const requireLoaded = depthField !== null;

  // On Lake St. Clair, first try parallel off-centerline legs near the Detroit River/Lake St. Clair corridor
  // so recreational boats appear near Belle Isle and along the edges of the freighter lane.
  if (lake === 'stclair' && slotIndex % 2 === 0) {
    const pts = STCLAIR_CORRIDOR_WAYPOINTS.map((w) => geo.toLocal(w));
    const cum = polylineCumDist(pts);
    const totalLen = cum[cum.length - 1]!;
    const sPlayer = projectOntoPolyline(pts, cum, playerEast, playerNorth);
    const offsets = [650, -850, 1450, -1750, 2600, -3100, 4200, -4800];
    for (const sOff of offsets) {
      const dir: 1 | -1 = (slotIndex + Math.round(rng())) % 2 === 0 ? 1 : -1;
      const s = clamp(sPlayer + sOff + (rng() - 0.5) * 300, 600, totalLen - 600);
      const pt = samplePolylineAtS(pts, cum, s, dir);
      const stbdE = pt.tangentN;
      const stbdN = -pt.tangentE;
      for (const latOff of [260, -260, 420, -420, 620, -620, 180, -180]) {
        const candE = pt.east + stbdE * latOff;
        const candN = pt.north + stbdN * latOff;
        const hdg = Math.atan2(pt.tangentE, pt.tangentN);
        if (
          !isHullFootprintSafe(
            depthField,
            geo,
            candE,
            candN,
            hdg,
            vesselLengthM,
            vesselBeamM,
            minSafeDepthM,
            requireLoaded,
            lake,
          ).safe
        ) {
          continue;
        }
        if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 550, 550)) continue;
        const endE = candE + pt.tangentE * 1400;
        const endN = candN + pt.tangentN * 1400;
        if (!isRecLegClear(lake, depthField, geo, candE, candN, endE, endN, minSafeDepthM, requireLoaded)) continue;
        const canTurn =
          isTurningDiscSafe(depthField, geo, candE, candN, 65, minSafeDepthM, requireLoaded, lake) &&
          isTurningDiscSafe(depthField, geo, endE, endN, 65, minSafeDepthM, requireLoaded, lake);
        return {
          east: candE,
          north: candN,
          headingDeg: ((hdg * 180) / Math.PI + 360) % 360,
          speedKn: 7.5 + rng() * 2.5,
          waypoints: [
            [candE, candN],
            [endE, endN],
          ],
          wpIndex: 1,
          direction: 1,
          loopMode: canTurn ? 'pingpong' : 'transit',
        };
      }
    }
  }

  const radii =
    lake === 'stclair'
      ? [900, 1400, 2100, 3100, 4400, 6200, 8500]
      : [900, 1500, 2300, 3400, 5000, 7200, 10000];
  const baseAzimuth = wrap2Pi(playerPsi + (slotIndex * 2 * Math.PI) / 7 + (rng() - 0.5) * 0.45);
  const legLen = 1600 + rng() * 600;
  const dOrth = 750;

  for (const radius of radii) {
    for (let aStep = 0; aStep < 14; aStep++) {
      const az = baseAzimuth + ((aStep % 2 === 0 ? 1 : -1) * Math.ceil(aStep / 2) * Math.PI) / 7;
      const candE = playerEast + radius * Math.sin(az);
      const candN = playerNorth + radius * Math.cos(az);
      if (isLockExclusionPoint(lake, candE, candN, false)) continue;
      if (!isDepthSafe(depthField, geo, candE, candN, minSafeDepthM, requireLoaded)) continue;
      if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 550, 550)) continue;

      const hdgCandidates = [
        az + Math.PI * 0.5,
        az - Math.PI * 0.5,
        az + Math.PI * 0.25,
        az - Math.PI * 0.25,
        az,
        az + Math.PI,
      ];
      for (const hdg of hdgCandidates) {
        if (!isSpawnCourseClearOfPeers(candE, candN, hdg, 8.0 * 0.514444, existingVessels, 450, 90)) {
          continue;
        }
        if (
          !isHullFootprintSafe(
            depthField,
            geo,
            candE,
            candN,
            hdg,
            vesselLengthM,
            vesselBeamM,
            minSafeDepthM,
            requireLoaded,
            lake,
          ).safe
        ) {
          continue;
        }
        const fe = Math.sin(hdg);
        const fn = Math.cos(hdg);
        const endE = candE + legLen * fe;
        const endN = candN + legLen * fn;
        if (!isRecLegClear(lake, depthField, geo, candE, candN, endE, endN, minSafeDepthM, requireLoaded)) {
          continue;
        }

        for (const turnSign of [1, -1] as const) {
          const se = fn * turnSign;
          const sn = -fe * turnSign;
          const cE = endE + dOrth * se;
          const cN = endN + dOrth * sn;
          const dE = candE + dOrth * se;
          const dN = candN + dOrth * sn;
          if (
            isRecLegClear(lake, depthField, geo, endE, endN, cE, cN, minSafeDepthM, requireLoaded) &&
            isRecLegClear(lake, depthField, geo, cE, cN, dE, dN, minSafeDepthM, requireLoaded) &&
            isRecLegClear(lake, depthField, geo, dE, dN, candE, candN, minSafeDepthM, requireLoaded) &&
            isTurningDiscSafe(depthField, geo, candE, candN, 65, minSafeDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, endE, endN, 65, minSafeDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, cE, cN, 65, minSafeDepthM, requireLoaded, lake) &&
            isTurningDiscSafe(depthField, geo, dE, dN, 65, minSafeDepthM, requireLoaded, lake)
          ) {
            return {
              east: candE,
              north: candN,
              headingDeg: ((hdg * 180) / Math.PI + 360) % 360,
              speedKn: 7.0 + rng() * 3.0,
              waypoints: [
                [candE, candN],
                [endE, endN],
                [cE, cN],
                [dE, dN],
              ],
              wpIndex: 1,
              direction: 1,
              loopMode: 'loop',
            };
          }
        }

        const canTurn =
          isTurningDiscSafe(depthField, geo, candE, candN, 65, minSafeDepthM, requireLoaded, lake) &&
          isTurningDiscSafe(depthField, geo, endE, endN, 65, minSafeDepthM, requireLoaded, lake);
        return {
          east: candE,
          north: candN,
          headingDeg: ((hdg * 180) / Math.PI + 360) % 360,
          speedKn: 7.0 + rng() * 3.0,
          waypoints: [
            [candE, candN],
            [endE, endN],
          ],
          wpIndex: 1,
          direction: 1,
          loopMode: canTurn ? 'pingpong' : 'transit',
        };
      }
    }
  }

  return null;
}
