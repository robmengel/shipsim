// Headless ECDIS-lite waypoint route planner, XTE/ETA calculator, and LOS guidance.
// Pure TypeScript with zero browser, timer, or rendering dependencies.

import { radToDeg } from '../../shared/units';
import { clamp, wrap2Pi } from '../core/math';
import type { Geo, LatLon } from '../world/Geo';

export const METERS_PER_NM = 1852;

export interface RouteWaypoint {
  id: string;
  lat: number;
  lon: number;
  name?: string;
  arrivalRadiusM?: number;
}

export interface SerializedRouteWaypoint {
  lat: number;
  lon: number;
  name?: string;
}

export interface RouteLegMetrics {
  fromIndex: number;
  toIndex: number;
  bearingDeg: number;
  distanceM: number;
  distanceNm: number;
}

export interface RouteGuidanceInput {
  east: number;
  north: number;
  headingRad: number;
  sogMs: number;
  vesselLengthM: number;
  geo: Geo;
}

export interface RouteGuidanceSnapshot {
  active: boolean;
  completed: boolean;
  waypointCount: number;
  activeIndex: number;
  activeWaypointName: string;
  bearingToWptDeg: number;
  legBearingDeg: number;
  distToWptM: number;
  distToWptNm: number;
  totalRemainingM: number;
  totalRemainingNm: number;
  /** Signed cross-track error (m; + = starboard of active leg, - = port). */
  xteM: number;
  eteWptS: number | null;
  eteTotalS: number | null;
  /** Line-of-sight steering heading (rad in [0, 2pi)) for TRACK autopilot. */
  losHeadingRad: number | null;
  aimEast: number | null;
  aimNorth: number | null;
  advancedThisStep: boolean;
  completedThisStep: boolean;
}

export const EMPTY_ROUTE_GUIDANCE: RouteGuidanceSnapshot = {
  active: false,
  completed: false,
  waypointCount: 0,
  activeIndex: 0,
  activeWaypointName: '',
  bearingToWptDeg: 0,
  legBearingDeg: 0,
  distToWptM: 0,
  distToWptNm: 0,
  totalRemainingM: 0,
  totalRemainingNm: 0,
  xteM: 0,
  eteWptS: null,
  eteTotalS: null,
  losHeadingRad: null,
  aimEast: null,
  aimNorth: null,
  advancedThisStep: false,
  completedThisStep: false,
};

function bearingDegFromDelta(dE: number, dN: number): number {
  if (Math.hypot(dE, dN) < 1e-6) return 0;
  return ((radToDeg(wrap2Pi(Math.atan2(dE, dN))) % 360) + 360) % 360;
}

export function formatEtaShort(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--';
  if (seconds < 60) return '<1m';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function buildChannelRouteWaypoints(
  channelLatLon: readonly LatLon[],
  startLatLon: LatLon,
  targetLatLon: LatLon | null,
  targetName: string | undefined,
  geo: Geo,
  maxPoints = 12,
): SerializedRouteWaypoint[] {
  const cap = Math.max(2, Math.floor(maxPoints));
  if (channelLatLon.length < 2) {
    if (!targetLatLon) return [];
    return [{ lat: targetLatLon.lat, lon: targetLatLon.lon, ...(targetName ? { name: targetName } : {}) }];
  }

  const chLocal = channelLatLon.map((pt) => geo.toLocal(pt));
  const [startE, startN] = geo.toLocal(startLatLon);

  let iStart = 0;
  let bestStartD = Infinity;
  for (let i = 0; i < chLocal.length; i++) {
    const [e, n] = chLocal[i]!;
    const d = Math.hypot(e - startE, n - startN);
    if (d < bestStartD) {
      bestStartD = d;
      iStart = i;
    }
  }

  let iEnd: number;
  if (targetLatLon) {
    const [tE, tN] = geo.toLocal(targetLatLon);
    iEnd = 0;
    let bestEndD = Infinity;
    for (let i = 0; i < chLocal.length; i++) {
      const [e, n] = chLocal[i]!;
      const d = Math.hypot(e - tE, n - tN);
      if (d < bestEndD) {
        bestEndD = d;
        iEnd = i;
      }
    }
  } else {
    const d0 = Math.hypot(chLocal[0]![0] - chLocal[iStart]![0], chLocal[0]![1] - chLocal[iStart]![1]);
    const lastIdx = chLocal.length - 1;
    const dLast = Math.hypot(
      chLocal[lastIdx]![0] - chLocal[iStart]![0],
      chLocal[lastIdx]![1] - chLocal[iStart]![1],
    );
    iEnd = dLast >= d0 ? lastIdx : 0;
  }

  const dir = iEnd >= iStart ? 1 : -1;
  const slicedIdx: number[] = [];
  for (let i = iStart; i !== iEnd + dir; i += dir) {
    slicedIdx.push(i);
  }

  // Skip immediate starting vertex if ship is already on top of it
  if (slicedIdx.length > 1) {
    const first = chLocal[slicedIdx[0]!]!;
    if (Math.hypot(first[0] - startE, first[1] - startN) < 180) {
      slicedIdx.shift();
    }
  }

  const channelCap = targetLatLon ? Math.max(1, cap - 1) : cap;
  let pickedIdx: number[];
  if (slicedIdx.length <= channelCap) {
    pickedIdx = slicedIdx;
  } else if (channelCap === 1) {
    pickedIdx = [slicedIdx[slicedIdx.length - 1]!];
  } else {
    pickedIdx = [];
    for (let k = 0; k < channelCap; k++) {
      const frac = k / (channelCap - 1);
      const rawIdx = slicedIdx[Math.round(frac * (slicedIdx.length - 1))]!;
      if (pickedIdx[pickedIdx.length - 1] !== rawIdx) {
        pickedIdx.push(rawIdx);
      }
    }
  }

  const out: SerializedRouteWaypoint[] = pickedIdx.map((idx, i) => {
    const pt = channelLatLon[idx]!;
    return {
      lat: pt.lat,
      lon: pt.lon,
      name: `CH ${i + 1}`,
    };
  });

  if (targetLatLon) {
    const [tE, tN] = geo.toLocal(targetLatLon);
    const last = out.length > 0 ? geo.toLocal(out[out.length - 1]!) : null;
    if (!last || Math.hypot(tE - last[0], tN - last[1]) > 120) {
      out.push({
        lat: targetLatLon.lat,
        lon: targetLatLon.lon,
        ...(targetName ? { name: targetName } : {}),
      });
    }
  }

  return out;
}

export class RoutePlanner {
  private waypoints: RouteWaypoint[] = [];
  private activeIndex = 0;
  private completed = false;
  private legStartLocal: [number, number] | null = null;
  private nextId = 1;

  getWaypoints(): readonly RouteWaypoint[] {
    return this.waypoints;
  }

  getActiveIndex(): number {
    return this.activeIndex;
  }

  isCompleted(): boolean {
    return this.completed;
  }

  hasActiveRoute(): boolean {
    return this.waypoints.length > 0 && !this.completed;
  }

  resetLegAnchor(): void {
    this.legStartLocal = null;
  }

  setWaypoints(wps: readonly SerializedRouteWaypoint[], startIndex = 0): void {
    this.waypoints = wps
      .filter((w) => Number.isFinite(w.lat) && Number.isFinite(w.lon))
      .slice(0, 64)
      .map((w) => {
        const id = `wpt-${this.nextId++}`;
        const cleanName = typeof w.name === 'string' && w.name.trim() ? w.name.trim().slice(0, 32) : undefined;
        return {
          id,
          lat: w.lat,
          lon: w.lon,
          ...(cleanName ? { name: cleanName } : {}),
        };
      });
    if (this.waypoints.length === 0) {
      this.activeIndex = 0;
      this.completed = false;
      this.legStartLocal = null;
      return;
    }
    this.activeIndex = clamp(Math.floor(startIndex), 0, this.waypoints.length - 1);
    this.completed = false;
    this.legStartLocal = null;
  }

  addWaypoint(lat: number, lon: number, name?: string): RouteWaypoint | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || this.waypoints.length >= 64) return null;
    const id = `wpt-${this.nextId++}`;
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 32) : undefined;
    const wp: RouteWaypoint = {
      id,
      lat,
      lon,
      ...(cleanName ? { name: cleanName } : {}),
    };
    this.waypoints.push(wp);
    if (this.completed) {
      this.activeIndex = this.waypoints.length - 1;
      this.completed = false;
      this.legStartLocal = null;
    }
    return wp;
  }

  moveWaypoint(index: number, lat: number, lon: number): void {
    const wp = this.waypoints[index];
    if (!wp || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    wp.lat = lat;
    wp.lon = lon;
    if (index === this.activeIndex || index === this.activeIndex - 1) {
      if (this.completed && index === this.waypoints.length - 1) {
        this.completed = false;
      }
    }
  }

  removeWaypoint(index: number): void {
    if (index < 0 || index >= this.waypoints.length) return;
    this.waypoints.splice(index, 1);
    if (this.waypoints.length === 0) {
      this.activeIndex = 0;
      this.completed = false;
      this.legStartLocal = null;
      return;
    }
    if (index < this.activeIndex) {
      this.activeIndex -= 1;
    } else if (index === this.activeIndex) {
      if (this.activeIndex >= this.waypoints.length) {
        this.activeIndex = this.waypoints.length - 1;
      }
      this.completed = false;
    }
    if (index === 0 || this.activeIndex === 0) {
      this.legStartLocal = null;
    }
  }

  setActiveIndex(index: number): void {
    if (this.waypoints.length === 0) return;
    const next = clamp(Math.floor(index), 0, this.waypoints.length - 1);
    this.activeIndex = next;
    this.completed = false;
    if (next === 0) {
      this.legStartLocal = null;
    }
  }

  reverse(): void {
    if (this.waypoints.length < 2) return;
    this.waypoints.reverse();
    this.activeIndex = 0;
    this.completed = false;
    this.legStartLocal = null;
  }

  clear(): void {
    this.waypoints = [];
    this.activeIndex = 0;
    this.completed = false;
    this.legStartLocal = null;
  }

  exportSerialized(): SerializedRouteWaypoint[] {
    return this.waypoints.map((w) => ({
      lat: Math.round(w.lat * 1e6) / 1e6,
      lon: Math.round(w.lon * 1e6) / 1e6,
      ...(w.name ? { name: w.name } : {}),
    }));
  }

  getLegMetrics(geo: Geo): RouteLegMetrics[] {
    const out: RouteLegMetrics[] = [];
    for (let i = 1; i < this.waypoints.length; i++) {
      const [ae, an] = geo.toLocal(this.waypoints[i - 1]!);
      const [be, bn] = geo.toLocal(this.waypoints[i]!);
      const dE = be - ae;
      const dN = bn - an;
      const distM = Math.hypot(dE, dN);
      out.push({
        fromIndex: i - 1,
        toIndex: i,
        bearingDeg: bearingDegFromDelta(dE, dN),
        distanceM: distM,
        distanceNm: distM / METERS_PER_NM,
      });
    }
    return out;
  }

  evaluate(input: RouteGuidanceInput): RouteGuidanceSnapshot {
    const count = this.waypoints.length;
    if (count === 0) {
      return EMPTY_ROUTE_GUIDANCE;
    }
    if (this.completed) {
      const lastIdx = count - 1;
      const lastWp = this.waypoints[lastIdx]!;
      return {
        ...EMPTY_ROUTE_GUIDANCE,
        completed: true,
        waypointCount: count,
        activeIndex: lastIdx,
        activeWaypointName: lastWp.name ?? `WPT ${lastIdx + 1}`,
      };
    }

    const { east, north, sogMs, vesselLengthM, geo } = input;
    let advancedThisStep = false;
    let completedThisStep = false;

    const computeLeg = () => {
      const wp = this.waypoints[this.activeIndex]!;
      const [bx, by] = geo.toLocal(wp);
      let ax: number;
      let ay: number;
      if (this.activeIndex > 0) {
        [ax, ay] = geo.toLocal(this.waypoints[this.activeIndex - 1]!);
      } else {
        if (!this.legStartLocal) {
          this.legStartLocal = [east, north];
        }
        [ax, ay] = this.legStartLocal;
      }
      const dx = bx - ax;
      const dy = by - ay;
      const segLen = Math.hypot(dx, dy);
      const tx = segLen > 1e-3 ? dx / segLen : Math.sin(input.headingRad);
      const ty = segLen > 1e-3 ? dy / segLen : Math.cos(input.headingRad);
      const xteM = (east - ax) * ty - (north - ay) * tx;
      const sProj = (east - ax) * tx + (north - ay) * ty;
      const distToWptM = Math.hypot(bx - east, by - north);
      const arrivalRadiusM = wp.arrivalRadiusM ?? clamp(Math.max(120, vesselLengthM * 0.9), 80, 320);
      return { wp, ax, ay, bx, by, dx, dy, segLen, tx, ty, xteM, sProj, distToWptM, arrivalRadiusM };
    };

    let leg = computeLeg();
    const maxAdvances = count;
    for (let step = 0; step < maxAdvances; step++) {
      const reached =
        leg.distToWptM <= leg.arrivalRadiusM ||
        (leg.segLen > leg.arrivalRadiusM &&
          leg.sProj >= leg.segLen &&
          Math.abs(leg.xteM) <= leg.arrivalRadiusM * 2.5);
      if (!reached) break;

      if (this.activeIndex < count - 1) {
        this.activeIndex += 1;
        advancedThisStep = true;
        leg = computeLeg();
      } else {
        this.completed = true;
        completedThisStep = true;
        return {
          ...EMPTY_ROUTE_GUIDANCE,
          completed: true,
          waypointCount: count,
          activeIndex: this.activeIndex,
          activeWaypointName: leg.wp.name ?? `WPT ${this.activeIndex + 1}`,
          advancedThisStep,
          completedThisStep,
        };
      }
    }

    const lookaheadM = clamp(Math.max(180, vesselLengthM * 2.2), 140, 750);
    let aimEast: number;
    let aimNorth: number;
    if (leg.segLen > 1e-3) {
      const aimS = clamp(Math.max(leg.sProj, 0) + lookaheadM, 0, leg.segLen);
      aimEast = leg.ax + leg.tx * aimS;
      aimNorth = leg.ay + leg.ty * aimS;
    } else {
      aimEast = leg.bx;
      aimNorth = leg.by;
    }
    const losHeadingRad = wrap2Pi(Math.atan2(aimEast - east, aimNorth - north));

    let futureLegM = 0;
    for (let i = this.activeIndex; i < count - 1; i++) {
      const [e0, n0] = geo.toLocal(this.waypoints[i]!);
      const [e1, n1] = geo.toLocal(this.waypoints[i + 1]!);
      futureLegM += Math.hypot(e1 - e0, n1 - n0);
    }
    const totalRemainingM = leg.distToWptM + futureLegM;
    const validSog = Number.isFinite(sogMs) && sogMs >= 0.25 ? sogMs : null;

    return {
      active: true,
      completed: false,
      waypointCount: count,
      activeIndex: this.activeIndex,
      activeWaypointName: leg.wp.name ?? `WPT ${this.activeIndex + 1}`,
      bearingToWptDeg: bearingDegFromDelta(leg.bx - east, leg.by - north),
      legBearingDeg: leg.segLen > 1e-3 ? bearingDegFromDelta(leg.dx, leg.dy) : bearingDegFromDelta(leg.bx - east, leg.by - north),
      distToWptM: leg.distToWptM,
      distToWptNm: leg.distToWptM / METERS_PER_NM,
      totalRemainingM,
      totalRemainingNm: totalRemainingM / METERS_PER_NM,
      xteM: leg.xteM,
      eteWptS: validSog !== null ? leg.distToWptM / validSog : null,
      eteTotalS: validSog !== null ? totalRemainingM / validSog : null,
      losHeadingRad,
      aimEast,
      aimNorth,
      advancedThisStep,
      completedThisStep,
    };
  }
}
