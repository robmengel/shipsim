// Bathymetry-verified Great Lakes shipping corridors and open-lake deep-water route generation for NPC vessels.

import { clamp, wrap2Pi } from '../core/math';
import type { DepthField } from '../bathymetry/DepthField';
import { lockToWorld, worldToLock } from '../locks/SooLocksSpec';
import type { Geo, LakeId, LatLon } from '../world/Geo';

export interface NpcRoutePlan {
  east: number;
  north: number;
  headingDeg: number;
  speedKn: number;
  waypoints: [number, number][];
  wpIndex: number;
  direction: 1 | -1;
  loopMode: 'pingpong' | 'loop';
}

/** 130 km Detroit–Lake St. Clair–St. Clair River corridor (>= 8.10 m verified everywhere on stclair tiles). */
export const STCLAIR_CORRIDOR_WAYPOINTS: readonly LatLon[] = [
  { lat: 42.06042, lon: -83.13292 },
  { lat: 42.13708, lon: -83.12292 },
  { lat: 42.14208, lon: -83.12292 },
  { lat: 42.15792, lon: -83.12958 },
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
  { lat: 42.35125, lon: -82.94042 },
  { lat: 42.35542, lon: -82.92375 },
  { lat: 42.36625, lon: -82.89708 },
  { lat: 42.46125, lon: -82.75542 },
  { lat: 42.51208, lon: -82.69542 },
  { lat: 42.55042, lon: -82.58958 },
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
): boolean {
  if (!df) return true;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const steps = Math.max(4, Math.ceil(len / 200));
  const rx = len > 1e-3 ? dy / len : 0;
  const ry = len > 1e-3 ? -dx / len : 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ce = ax + dx * t;
    const cn = ay + dy * t;
    if (!isDepthSafe(df, geo, ce, cn, minDepthM, requireLoaded)) return false;
    if (beamCheckM > 0) {
      if (!isDepthSafe(df, geo, ce + rx * beamCheckM, cn + ry * beamCheckM, minDepthM - 0.8, requireLoaded)) {
        return false;
      }
      if (!isDepthSafe(df, geo, ce - rx * beamCheckM, cn - ry * beamCheckM, minDepthM - 0.8, requireLoaded)) {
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
): NpcRoutePlan | null {
  if (pts.length < 2) return null;
  const cum = polylineCumDist(pts);
  const totalLen = cum[cum.length - 1]!;
  if (totalLen < 400) return null;

  const sPlayer = projectOntoPolyline(pts, cum, playerEast, playerNorth);
  const baseOffset = baseOffsetsM[slotIndex % baseOffsetsM.length]!;
  const jitter = (rng() - 0.5) * 450;
  const shiftTries = [0, 950, -950, 1900, -1900, 3100, -3100, 4600, -4600];

  const margin = Math.min(800, totalLen * 0.15);
  for (const shift of shiftTries) {
    const dir: 1 | -1 = slotIndex % 2 === 0 ? 1 : -1;
    const rawS = sPlayer + baseOffset + jitter + shift;
    const s = clamp(rawS, margin, totalLen - margin);
    const pt = samplePolylineAtS(pts, cum, s, dir);

    // Optional right-hand lane separation if verified deep enough at both spawn and ahead.
    const stbdE = pt.tangentN;
    const stbdN = -pt.tangentE;
    let e = pt.east + stbdE * 30;
    let n = pt.north + stbdN * 30;
    const aheadE = e + pt.tangentE * 220;
    const aheadN = n + pt.tangentN * 220;
    if (
      !isDepthSafe(depthField, geo, e, n, minSafeDepthM, false) ||
      !isDepthSafe(depthField, geo, aheadE, aheadN, minSafeDepthM, false)
    ) {
      e = pt.east;
      n = pt.north;
    }

    if (!isDepthSafe(depthField, geo, e, n, minSafeDepthM - 0.5, false)) continue;
    if (!isClearOfPeers(e, n, playerEast, playerNorth, existingPositions, 850, 700)) continue;

    const headingDeg = (Math.atan2(pt.tangentE, pt.tangentN) * 180) / Math.PI;
    return {
      east: e,
      north: n,
      headingDeg: ((headingDeg % 360) + 360) % 360,
      speedKn,
      waypoints: pts.map(([x, y]) => [x, y]),
      wpIndex: clamp(pt.segIdx, 0, pts.length - 1),
      direction: dir,
      loopMode: 'pingpong',
    };
  }
  return null;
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
): NpcRoutePlan {
  const rng = mulberry32(seed + slotIndex * 7919);
  const minSafeDepthM = Math.max(vesselDraftM + 1.8, 7.8);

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
    const branches = slotIndex % 2 === 0 ? [lowerPts, upperPts] : [upperPts, lowerPts];
    for (const branch of branches) {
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
      );
      if (plan) return plan;
    }
  }

  if (lake === 'welland') {
    const summitBypassPts: [number, number][] = [
      [42.935, -79.2377],
      [42.9658, -79.2257],
      [42.9879, -79.2176],
      [43.0209, -79.2121],
      [43.049, -79.2126],
      [43.082, -79.2096],
      [43.1004, -79.2041],
    ].map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const wellerOuterPts: [number, number][] = [
      [43.2451, -79.2167],
      [43.255, -79.2168],
      [43.268, -79.215],
    ].map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const colborneOuterPts: [number, number][] = [
      [42.845, -79.2575],
      [42.862, -79.2525],
      [42.8763, -79.2488],
    ].map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const branches =
      slotIndex % 3 === 0
        ? [summitBypassPts, wellerOuterPts, colborneOuterPts]
        : slotIndex % 3 === 1
          ? [wellerOuterPts, summitBypassPts, colborneOuterPts]
          : [colborneOuterPts, summitBypassPts, wellerOuterPts];
    for (const branch of branches) {
      const plan = buildPolylineRouteForSlot(
        branch,
        geo,
        depthField,
        playerEast,
        playerNorth,
        Math.max(vesselDraftM + 0.65, 7.6),
        existingPositions,
        [-4200, -1800, 1200, 3600, -6500],
        Math.floor(slotIndex / 3),
        rng,
        7.0,
      );
      if (plan) return plan;
    }
  }

  // Open lakes & large harbor approaches: search verified deep water on expanding polar rings.
  const openDepthM = Math.max(vesselDraftM + 2.5, 8.5);
  const radii = [2400, 3800, 5600, 7800, 10200, 13000, 16500];
  const baseAzimuth = wrap2Pi(playerPsi + ((slotIndex * 2 * Math.PI) / 6) + (rng() - 0.5) * 0.4);
  const legLen = 4000;

  for (const requireLoaded of [true, false]) {
    for (const radius of radii) {
      for (let aStep = 0; aStep < 12; aStep++) {
        const az = baseAzimuth + ((aStep % 2 === 0 ? 1 : -1) * Math.ceil(aStep / 2) * Math.PI) / 6;
        const candE = playerEast + radius * Math.sin(az);
        const candN = playerNorth + radius * Math.cos(az);
        if (!isDepthSafe(depthField, geo, candE, candN, openDepthM, requireLoaded)) continue;
        if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 1000, 800)) continue;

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
          const fe = Math.sin(hdg);
          const fn = Math.cos(hdg);
          const endE = candE + legLen * fe;
          const endN = candN + legLen * fn;
          if (!isCorridorLegClear(depthField, geo, candE, candN, endE, endN, openDepthM, 100, requireLoaded)) {
            continue;
          }

          // Check whether an offshore 1,400 m rectangle circuit stays completely in safe deep water.
          for (const turnSign of [1, -1] as const) {
            const se = fn * turnSign;
            const sn = -fe * turnSign;
            const dOrth = 1400;
            const cE = endE + dOrth * se;
            const cN = endN + dOrth * sn;
            const dE = candE + dOrth * se;
            const dN = candN + dOrth * sn;
            if (
              isCorridorLegClear(depthField, geo, endE, endN, cE, cN, openDepthM, 80, requireLoaded) &&
              isCorridorLegClear(depthField, geo, cE, cN, dE, dN, openDepthM, 80, requireLoaded) &&
              isCorridorLegClear(depthField, geo, dE, dN, candE, candN, openDepthM, 80, requireLoaded)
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
            loopMode: 'pingpong',
          };
        }
      }
    }
  }

  // Last-resort deep water fallback ahead/abeam of player.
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

function isSooChamberExclusion(lake: LakeId, east: number, north: number): boolean {
  return lake === 'soo' && Math.abs(worldToLock(east, north)[0]) < 1500;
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
  const steps = Math.max(4, Math.ceil(len / 120));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ce = ax + dx * t;
    const cn = ay + dy * t;
    if (isSooChamberExclusion(lake, ce, cn)) return false;
    if (!isDepthSafe(df, geo, ce, cn, minDepthM, requireLoaded)) return false;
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
): NpcRoutePlan | null {
  if (lake === 'welland') return null;
  const rng = mulberry32(seed + slotIndex * 104729 + 551);
  const minSafeDepthM = Math.max(vesselDraftM + 1.5, 3.2);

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
        if (!isDepthSafe(depthField, geo, candE, candN, minSafeDepthM, true)) continue;
        if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 450, 260)) continue;
        const endE = candE + pt.tangentE * 1400;
        const endN = candN + pt.tangentN * 1400;
        if (!isRecLegClear(lake, depthField, geo, candE, candN, endE, endN, minSafeDepthM, true)) continue;
        const hdg = Math.atan2(pt.tangentE, pt.tangentN);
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
          loopMode: 'pingpong',
        };
      }
    }
  }

  const radii =
    lake === 'stclair'
      ? [900, 1400, 2100, 3100, 4400, 6200, 8500]
      : [900, 1500, 2300, 3400, 5000, 7200, 10000];
  const baseAzimuth = wrap2Pi(playerPsi + ((slotIndex * 2 * Math.PI) / 7) + (rng() - 0.5) * 0.45);
  const legLen = 1600 + rng() * 600;
  const dOrth = 750;

  for (const requireLoaded of depthField ? [true, false] : [false]) {
    for (const radius of radii) {
      for (let aStep = 0; aStep < 14; aStep++) {
        const az = baseAzimuth + ((aStep % 2 === 0 ? 1 : -1) * Math.ceil(aStep / 2) * Math.PI) / 7;
        const candE = playerEast + radius * Math.sin(az);
        const candN = playerNorth + radius * Math.cos(az);
        if (isSooChamberExclusion(lake, candE, candN)) continue;
        if (!isDepthSafe(depthField, geo, candE, candN, minSafeDepthM, requireLoaded)) continue;
        if (!isClearOfPeers(candE, candN, playerEast, playerNorth, existingPositions, 450, 260)) continue;

        const hdgCandidates = [
          az + Math.PI * 0.5,
          az - Math.PI * 0.5,
          az + Math.PI * 0.25,
          az - Math.PI * 0.25,
          az,
          az + Math.PI,
        ];
        for (const hdg of hdgCandidates) {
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
              isRecLegClear(lake, depthField, geo, dE, dN, candE, candN, minSafeDepthM, requireLoaded)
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
            loopMode: 'pingpong',
          };
        }
      }
    }
  }

  return null;
}
