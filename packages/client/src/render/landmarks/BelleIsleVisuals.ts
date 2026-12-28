// Handcrafted Belle Isle (Detroit River / Lake St. Clair) non-navigable inland lagoons
// (Blue Heron Lagoon, Lake Okonoka, Lake Muskoday, Lake Tacoma) and iconic architectural landmarks:
// Detroit Yacht Club + marina, Detroit Boat Club + rowing docks, James Scott Memorial Fountain +
// Reflecting Lagoon, Belle Isle Casino, Anna Scripps Whitcomb Conservatory + Aquarium + Peace Carillon,
// Dossin Great Lakes Museum + SS William Clay Ford pilothouse, William Livingstone Memorial Marble
// Lighthouse, U.S. Coast Guard Station Belle Isle, Beach Bathhouse, and scenic lagoon footbridges.
//
// Client-side visuals only: @shipsim/sim-core bathymetry and navigation physics stay untouched.
// Coordinate mapping: sim ENU (east, north, up) -> Three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import type { ShorelineData } from '../terrain/ShorelineMesh';
import { addPart, MeshBuf } from './MeshBuf';
import {
  createLimestoneMasonryMaterial,
  createMarineTimberMaterial,
  createPatinaCopperMaterial,
  createRiverwalkPaverMaterial,
  createWeatheredBridgeSteelMaterial,
  createWeatheredConcreteMaterial,
} from './StructureMaterials';

export interface BelleIsleLagoonSpec {
  id: string;
  name: string;
  ring: readonly [number, number][]; // [lat, lon] strictly inside stclair.json island[236]
  center: { lat: number; lon: number };
}

export interface BelleIsleLandmarkSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

const M_PER_DEG_LAT = 111_195;
const M_PER_DEG_LON = 111_195 * Math.cos((42.342 * Math.PI) / 180);

export const BELLE_ISLE_LAGOONS: readonly BelleIsleLagoonSpec[] = [
  {
    id: 'blue-heron-lagoon',
    name: 'Blue Heron Lagoon',
    center: { lat: 42.34685, lon: -82.95829 },
    ring: [
      [42.34505, -82.95850],
      [42.34520, -82.95810],
      [42.34660, -82.95685],
      [42.34705, -82.95575],
      [42.34740, -82.95520],
      [42.34798, -82.95480],
      [42.34842, -82.95405],
      [42.34872, -82.95430],
      [42.34868, -82.95480],
      [42.34842, -82.95555],
      [42.34848, -82.95710],
      [42.34808, -82.95852],
      [42.34806, -82.95945],
      [42.34785, -82.96005],
      [42.34765, -82.96045],
      [42.34688, -82.96120],
      [42.34655, -82.96132],
      [42.34598, -82.96120],
      [42.34555, -82.96088],
      [42.34510, -82.96028],
    ],
  },
  {
    id: 'lake-okonoka',
    name: 'Lake Okonoka',
    center: { lat: 42.34113, lon: -82.96215 },
    ring: [
      [42.34035, -82.96255],
      [42.34055, -82.96158],
      [42.34082, -82.96088],
      [42.34112, -82.96058],
      [42.34148, -82.96062],
      [42.34180, -82.96022],
      [42.34222, -82.96025],
      [42.34235, -82.96052],
      [42.34202, -82.96115],
      [42.34198, -82.96168],
      [42.34156, -82.96222],
      [42.34118, -82.96305],
      [42.34078, -82.96425],
      [42.34028, -82.96418],
      [42.34018, -82.96340],
    ],
  },
  {
    id: 'lake-muskoday',
    name: 'Lake Muskoday',
    center: { lat: 42.34840, lon: -82.96790 },
    ring: [
      [42.34680, -82.97375],
      [42.34680, -82.97305],
      [42.34696, -82.97225],
      [42.34748, -82.97130],
      [42.34752, -82.96970],
      [42.34776, -82.96920],
      [42.34798, -82.96855],
      [42.34814, -82.96825],
      [42.34814, -82.96585],
      [42.34836, -82.96562],
      [42.34864, -82.96588],
      [42.34878, -82.96645],
      [42.34880, -82.96752],
      [42.34922, -82.96815],
      [42.34942, -82.96880],
      [42.34910, -82.96985],
      [42.34875, -82.97015],
      [42.34835, -82.97028],
      [42.34768, -82.97095],
      [42.34748, -82.97165],
      [42.34752, -82.97295],
      [42.34712, -82.97400],
    ],
  },
  {
    id: 'lake-tacoma',
    name: 'Lake Tacoma',
    center: { lat: 42.33442, lon: -82.98905 },
    ring: [
      [42.33474, -82.98918],
      [42.33484, -82.98945],
      [42.33482, -82.98998],
      [42.33450, -82.99022],
      [42.33418, -82.98988],
      [42.33392, -82.98912],
      [42.33402, -82.98862],
      [42.33430, -82.98785],
      [42.33472, -82.98768],
      [42.33474, -82.98828],
    ],
  },
];

export const BELLE_ISLE_LANDMARKS: readonly BelleIsleLandmarkSpec[] = [
  { id: 'detroit-yacht-club', name: 'Detroit Yacht Club', lat: 42.34893, lon: -82.97360 },
  { id: 'detroit-boat-club', name: 'Detroit Boat Club', lat: 42.34017, lon: -82.99374 },
  { id: 'scott-fountain', name: 'James Scott Memorial Fountain', lat: 42.33506, lon: -82.99931 },
  { id: 'belle-isle-casino', name: 'Belle Isle Casino', lat: 42.33457, lon: -82.99545 },
  { id: 'whitcomb-conservatory', name: 'Anna Scripps Whitcomb Conservatory', lat: 42.33726, lon: -82.98420 },
  { id: 'belle-isle-aquarium', name: 'Belle Isle Aquarium', lat: 42.33670, lon: -82.98436 },
  { id: 'dossin-museum', name: 'Dossin Great Lakes Museum', lat: 42.33486, lon: -82.98326 },
  { id: 'livingstone-lighthouse', name: 'William Livingstone Memorial Lighthouse', lat: 42.34702, lon: -82.95430 },
  { id: 'uscg-belle-isle', name: 'USCG Station Belle Isle', lat: 42.35031, lon: -82.96426 },
];

interface PadSpec {
  lat: number;
  lon: number;
  halfE: number;
  halfN: number;
  capY: number;
}

const LANDMARK_PADS: readonly PadSpec[] = [
  { lat: 42.34893, lon: -82.97360, halfE: 66, halfN: 66, capY: 2.65 }, // Detroit Yacht Club
  { lat: 42.34017, lon: -82.99374, halfE: 42, halfN: 34, capY: 2.65 }, // Detroit Boat Club
  { lat: 42.33506, lon: -82.99931, halfE: 62, halfN: 62, capY: 2.65 }, // Scott Fountain
  { lat: 42.33539, lon: -82.99633, halfE: 108, halfN: 34, capY: 2.65 }, // Reflecting Lagoon
  { lat: 42.33457, lon: -82.99545, halfE: 40, halfN: 28, capY: 2.65 }, // Belle Isle Casino
  { lat: 42.33726, lon: -82.98435, halfE: 56, halfN: 96, capY: 2.65 }, // Conservatory + Aquarium
  { lat: 42.33883, lon: -82.98529, halfE: 18, halfN: 18, capY: 2.65 }, // Peace Carillon
  { lat: 42.33486, lon: -82.98326, halfE: 34, halfN: 28, capY: 2.65 }, // Dossin Museum
  { lat: 42.34432, lon: -82.97873, halfE: 30, halfN: 26, capY: 2.65 }, // Beach Bathhouse
  { lat: 42.35031, lon: -82.96426, halfE: 34, halfN: 22, capY: 2.65 }, // USCG Station
  { lat: 42.34702, lon: -82.95430, halfE: 22, halfN: 22, capY: 2.65 }, // Livingstone Lighthouse
];

const BI_MIN_LAT = 42.332;
const BI_MAX_LAT = 42.353;
const BI_MIN_LON = -83.006;
const BI_MAX_LON = -82.952;

const LAGOON_AABBS = BELLE_ISLE_LAGOONS.map((l) => {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of l.ring) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  return { ring: l.ring, minLat, maxLat, minLon, maxLon };
});

function inBelleIsleBox(lat: number, lon: number): boolean {
  return lat >= BI_MIN_LAT && lat <= BI_MAX_LAT && lon >= BI_MIN_LON && lon <= BI_MAX_LON;
}

function pointInRingLatLon(lat: number, lon: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latI, lonI] = ring[i]!;
    const [latJ, lonJ] = ring[j]!;
    if ((latI > lat) !== (latJ > lat) && lon < ((lonJ - lonI) * (lat - latI)) / (latJ - latI) + lonI) {
      inside = !inside;
    }
  }
  return inside;
}

function distMToRingEdge(lat: number, lon: number, ring: readonly [number, number][]): number {
  let bestSq = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [lat0, lon0] = ring[j]!;
    const [lat1, lon1] = ring[i]!;
    const ax = (lon0 - lon) * M_PER_DEG_LON;
    const ay = (lat0 - lat) * M_PER_DEG_LAT;
    const bx = (lon1 - lon) * M_PER_DEG_LON;
    const by = (lat1 - lat) * M_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const dSq = cx * cx + cy * cy;
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Non-mutating clone that carves the 4 inland lagoons as holes in Belle Isle & waterMask entries. */
export function augmentStClairShorelineForBelleIsle(data: ShorelineData): ShorelineData {
  if (!data.islands || data.islands.length === 0) return data;
  const targetIdx = data.islands.findIndex((isl) => isl.outer.length >= 20 && pointInRingLatLon(42.342, -82.978, isl.outer));
  if (targetIdx < 0) return data;

  const target = data.islands[targetIdx]!;
  const existingHoles = target.holes ?? [];
  // Idempotent guard if called twice on an already augmented object.
  if (existingHoles.some((h) => h.length > 0 && Math.abs(h[0]![0] - BELLE_ISLE_LAGOONS[0]!.ring[0]![0]) < 1e-5)) {
    return data;
  }

  const nextIslands = data.islands.slice();
  nextIslands[targetIdx] = {
    ...target,
    holes: [...existingHoles, ...BELLE_ISLE_LAGOONS.map((l) => l.ring.map(([la, lo]) => [la, lo] as [number, number]))],
  };

  const nextWaterMask = [
    ...(data.waterMask ?? []),
    ...BELLE_ISLE_LAGOONS.map((l) => ({
      outer: l.ring.map(([la, lo]) => [la, lo] as [number, number]),
    })),
  ];

  return {
    ...data,
    islands: nextIslands,
    waterMask: nextWaterMask,
  };
}

export function isInBelleIsleLagoonWater(lat: number, lon: number): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  for (const lb of LAGOON_AABBS) {
    if (lat < lb.minLat || lat > lb.maxLat || lon < lb.minLon || lon > lb.maxLon) continue;
    if (pointInRingLatLon(lat, lon, lb.ring)) return true;
  }
  return false;
}

export function isInBelleIsleLagoonWaterPadded(lat: number, lon: number, padM = 28): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  const padLat = padM / M_PER_DEG_LAT;
  const padLon = padM / M_PER_DEG_LON;
  for (const lb of LAGOON_AABBS) {
    if (lat < lb.minLat - padLat || lat > lb.maxLat + padLat || lon < lb.minLon - padLon || lon > lb.maxLon + padLon) {
      continue;
    }
    if (pointInRingLatLon(lat, lon, lb.ring)) return true;
    if (distMToRingEdge(lat, lon, lb.ring) <= padM) return true;
  }
  return false;
}

/** Excludes vertical steel/concrete bulkheads along the 4 natural wetland lagoon edges (outer seawalls intact). */
export function isInBelleIsleLagoonWallMask(lat: number, lon: number): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  const padLat = 12 / M_PER_DEG_LAT;
  const padLon = 12 / M_PER_DEG_LON;
  for (const lb of LAGOON_AABBS) {
    if (lat < lb.minLat - padLat || lat > lb.maxLat + padLat || lon < lb.minLon - padLon || lon > lb.maxLon + padLon) {
      continue;
    }
    if (distMToRingEdge(lat, lon, lb.ring) <= 12) return true;
  }
  return false;
}

export function belleIsleTerrainCap(lat: number, lon: number): number | null {
  if (!inBelleIsleBox(lat, lon)) return null;

  // Carve soft natural basins below water inside all 4 lagoons.
  const lagPadLat = 14 / M_PER_DEG_LAT;
  const lagPadLon = 14 / M_PER_DEG_LON;
  let bestCap: number | null = null;
  for (const lb of LAGOON_AABBS) {
    if (lat < lb.minLat - lagPadLat || lat > lb.maxLat + lagPadLat || lon < lb.minLon - lagPadLon || lon > lb.maxLon + lagPadLon) {
      continue;
    }
    if (pointInRingLatLon(lat, lon, lb.ring)) return -1.1;
    const d = distMToRingEdge(lat, lon, lb.ring);
    if (d <= 14) {
      const cap = -1.1 + (2.4 - -1.1) * smoothstep(0, 14, d);
      if (bestCap === null || cap < bestCap) bestCap = cap;
    }
  }
  if (bestCap !== null) return bestCap;

  // Gently flatten LIDAR humps at sculpted landmark pads so plazas & foundations seat cleanly.
  for (const pad of LANDMARK_PADS) {
    const de = Math.abs(lon - pad.lon) * M_PER_DEG_LON;
    const dn = Math.abs(lat - pad.lat) * M_PER_DEG_LAT;
    const ox = de - pad.halfE;
    const oy = dn - pad.halfN;
    if (ox > 18 || oy > 18) continue;
    if (ox <= 0 && oy <= 0) {
      bestCap = bestCap === null ? pad.capY : Math.min(bestCap, pad.capY);
    } else {
      const d = Math.hypot(Math.max(0, ox), Math.max(0, oy));
      if (d <= 18) {
        const cap = pad.capY + (6.8 - pad.capY) * smoothstep(0, 18, d);
        if (bestCap === null || cap < bestCap) bestCap = cap;
      }
    }
  }
  return bestCap;
}

function isInScottFountainTerrace(lat: number, lon: number, padM = 0): boolean {
  const fDe = (lon - -82.99931) * M_PER_DEG_LON;
  const fDn = (lat - 42.33506) * M_PER_DEG_LAT;
  if (Math.hypot(fDe, fDn) <= 58 + padM) return true;
  const rDe = Math.abs(lon - -82.99633) * M_PER_DEG_LON;
  const rDn = Math.abs(lat - 42.33539) * M_PER_DEG_LAT;
  return rDe <= 104 + padM && rDn <= 32 + padM;
}

export function isInBelleIsleSurfaceMask(lat: number, lon: number, surfaceClass: number): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  if (isInBelleIsleLagoonWaterPadded(lat, lon, 6)) {
    return surfaceClass === 0 || surfaceClass === 4 || surfaceClass === 6 || surfaceClass === 7 || surfaceClass === 8;
  }
  if (isInScottFountainTerrace(lat, lon, 4)) {
    return surfaceClass === 0 || surfaceClass === 7 || surfaceClass === 11 || surfaceClass === 12;
  }
  return false;
}

export function isInBelleIsleRoadMask(lat: number, lon: number, _elevated: boolean): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  if (isInBelleIsleLagoonWater(lat, lon)) return true;
  if (Math.hypot((lon - -82.99931) * M_PER_DEG_LON, (lat - 42.33506) * M_PER_DEG_LAT) <= 46) return true;
  return Math.abs(lon - -82.99633) * M_PER_DEG_LON <= 98 && Math.abs(lat - 42.33539) * M_PER_DEG_LAT <= 24;
}

export function isInBelleIsleGrassMask(lat: number, lon: number): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  if (isInBelleIsleLagoonWaterPadded(lat, lon, 4)) return true;
  if (isInScottFountainTerrace(lat, lon, 2)) return true;
  for (const pad of LANDMARK_PADS) {
    const de = Math.abs(lon - pad.lon) * M_PER_DEG_LON;
    const dn = Math.abs(lat - pad.lat) * M_PER_DEG_LAT;
    if (de <= pad.halfE * 0.85 && dn <= pad.halfN * 0.85) return true;
  }
  return false;
}

/** Suppresses flat grey Overture building boxes strictly at our 9 handcrafted Belle Isle landmarks. */
export function isInBelleIsleBuildingMask(lat: number, lon: number, _heightM: number): boolean {
  if (!inBelleIsleBox(lat, lon)) return false;
  // Detroit Yacht Club + annex
  if (Math.abs(lat - 42.34885) <= 0.00085 && Math.abs(lon - -82.97375) <= 0.00110) return true;
  // Detroit Boat Club + outbuildings
  if (Math.abs(lat - 42.34025) <= 0.00055 && Math.abs(lon - -82.99355) <= 0.00088) return true;
  // Belle Isle Casino
  if (Math.abs(lat - 42.33460) <= 0.00042 && Math.abs(lon - -82.99560) <= 0.00068) return true;
  // Conservatory + Aquarium + Peace Carillon cluster
  if (lat >= 42.3360 && lat <= 42.33905 && lon >= -82.9866 && lon <= -82.9831) return true;
  // Dossin Great Lakes Museum
  if (lat >= 42.3343 && lat <= 42.3351 && lon >= -82.9857 && lon <= -82.9829) return true;
  // Beach Bathhouse
  if (lat >= 42.34385 && lat <= 42.34465 && lon >= -82.9793 && lon <= -82.9783) return true;
  // USCG Station Belle Isle
  if (Math.abs(lat - 42.35031) <= 0.00042 && Math.abs(lon - -82.96426) <= 0.00065) return true;
  // Livingstone Memorial Lighthouse
  if (Math.abs(lat - 42.34702) <= 0.00032 && Math.abs(lon - -82.95430) <= 0.00042) return true;
  return false;
}

/** Lightweight vertex-colored merged BufferGeometry builder for foliage and nav beacons. */
class VColMeshBuf {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  private pushQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    r: number,
    g: number,
    b: number,
  ): void {
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0];
    const e2y = p2[1] - p0[1];
    const e2z = p2[2] - p0[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2, ...p3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  private pushTri(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    r: number,
    g: number,
    b: number,
  ): void {
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0];
    const e2y = p2[1] - p0[1];
    const e2z = p2[2] - p0[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b);
    this.idx.push(base, base + 1, base + 2);
  }

  addBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, rgb: readonly [number, number, number]): void {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const ya = Math.min(y0, y1);
    const yb = Math.max(y0, y1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    if (xb - xa < 1e-4 || yb - ya < 1e-4 || zb - za < 1e-4) return;
    const [r, g, b] = rgb;
    this.pushQuad([xb, ya, zb], [xb, ya, za], [xb, yb, za], [xb, yb, zb], r, g, b);
    this.pushQuad([xa, ya, za], [xa, ya, zb], [xa, yb, zb], [xa, yb, za], r, g, b);
    this.pushQuad([xa, yb, zb], [xb, yb, zb], [xb, yb, za], [xa, yb, za], r, g, b);
    this.pushQuad([xa, ya, za], [xb, ya, za], [xb, ya, zb], [xa, ya, zb], r, g, b);
    this.pushQuad([xa, ya, zb], [xb, ya, zb], [xb, yb, zb], [xa, yb, zb], r, g, b);
    this.pushQuad([xb, ya, za], [xa, ya, za], [xa, yb, za], [xb, yb, za], r, g, b);
  }

  addCylinder(
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    rBot: number,
    rTop: number,
    segs: number,
    rgb: readonly [number, number, number],
  ): void {
    const step = (Math.PI * 2) / segs;
    const [r, g, b] = rgb;
    for (let i = 0; i < segs; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const b0: [number, number, number] = [cx + rBot * c0, y0, cz + rBot * s0];
      const b1: [number, number, number] = [cx + rBot * c1, y0, cz + rBot * s1];
      const t0: [number, number, number] = [cx + rTop * c0, y1, cz + rTop * s0];
      const t1: [number, number, number] = [cx + rTop * c1, y1, cz + rTop * s1];
      this.pushQuad(b1, b0, t0, t1, r, g, b);
      if (rTop > 0.04) this.pushTri([cx, y1, cz], t1, t0, r * 1.06, g * 1.06, b * 1.06);
      if (rBot > 0.04) this.pushTri([cx, y0, cz], b0, b1, r * 0.85, g * 0.85, b * 0.85);
    }
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}

const RGB_TRUNK: readonly [number, number, number] = [0.28, 0.19, 0.13];
const RGB_CANOPY_A: readonly [number, number, number] = [0.16, 0.36, 0.14];
const RGB_CANOPY_B: readonly [number, number, number] = [0.22, 0.44, 0.18];
const RGB_PALM: readonly [number, number, number] = [0.14, 0.42, 0.17];
const RGB_NAV_RED: readonly [number, number, number] = [1.0, 0.22, 0.18];
const RGB_NAV_GREEN: readonly [number, number, number] = [0.24, 1.0, 0.46];

function addHexahedron(
  buf: MeshBuf,
  b0: [number, number, number],
  b1: [number, number, number],
  b2: [number, number, number],
  b3: [number, number, number],
  t0: [number, number, number],
  t1: [number, number, number],
  t2: [number, number, number],
  t3: [number, number, number],
): void {
  buf.addQuad(t0, t1, t2, t3);
  buf.addQuad(b0, b3, b2, b1);
  buf.addQuad(b0, b1, t1, t0);
  buf.addQuad(b1, b2, t2, t1);
  buf.addQuad(b2, b3, t3, t2);
  buf.addQuad(b3, b0, t0, t3);
}

interface LocalFrame {
  ptW: (lx: number, ly: number, lz: number) => [number, number, number];
  box: (buf: MeshBuf, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => void;
  hipRoof: (buf: MeshBuf, x0: number, x1: number, yBase: number, yPeak: number, z0: number, z1: number) => void;
  gableRoof: (buf: MeshBuf, x0: number, x1: number, yBase: number, yPeak: number, z0: number, z1: number) => void;
  cyl: (buf: MeshBuf, lx: number, lz: number, y0: number, y1: number, rBot: number, rTop?: number, segs?: number) => void;
  strut: (buf: MeshBuf, ax: number, ay: number, az: number, bx: number, by: number, bz: number, ru: number, rv?: number) => void;
  vBox: (buf: VColMeshBuf, lx: number, lz: number, y0: number, y1: number, h: number, rgb: readonly [number, number, number]) => void;
  tree: (trees: VColMeshBuf, lx: number, lz: number, yBase: number, scale?: number) => void;
}

function makeFrame(geo: Geo, lat: number, lon: number, headingDeg: number): LocalFrame {
  const [e0, n0] = geo.toLocal({ lat, lon });
  const rad = (headingDeg * Math.PI) / 180;
  const ux = Math.sin(rad);
  const un = Math.cos(rad);
  const rx = Math.cos(rad);
  const rn = -Math.sin(rad);

  const ptW = (lx: number, ly: number, lz: number): [number, number, number] => [
    e0 + lx * ux + lz * rx,
    ly,
    -(n0 + lx * un + lz * rn),
  ];

  const box = (buf: MeshBuf, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void => {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const ya = Math.min(y0, y1);
    const yb = Math.max(y0, y1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    if (xb - xa < 1e-3 || yb - ya < 1e-3 || zb - za < 1e-3) return;
    addHexahedron(
      buf,
      ptW(xa, ya, za),
      ptW(xa, ya, zb),
      ptW(xb, ya, zb),
      ptW(xb, ya, za),
      ptW(xa, yb, za),
      ptW(xa, yb, zb),
      ptW(xb, yb, zb),
      ptW(xb, yb, za),
    );
  };

  const hipRoof = (buf: MeshBuf, x0: number, x1: number, yBase: number, yPeak: number, z0: number, z1: number): void => {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    const wx = xb - xa;
    const wz = zb - za;
    if (wx < 0.2 || wz < 0.2 || yPeak <= yBase + 0.05) return;
    const ridgeInset = Math.min(wx, wz) * 0.42;
    let rxa = xa + ridgeInset;
    let rxb = xb - ridgeInset;
    let rza = 0.5 * (za + zb) - 0.12;
    let rzb = 0.5 * (za + zb) + 0.12;
    if (wz > wx) {
      rxa = 0.5 * (xa + xb) - 0.12;
      rxb = 0.5 * (xa + xb) + 0.12;
      rza = za + ridgeInset;
      rzb = zb - ridgeInset;
    }
    addHexahedron(
      buf,
      ptW(xa, yBase, za),
      ptW(xa, yBase, zb),
      ptW(xb, yBase, zb),
      ptW(xb, yBase, za),
      ptW(rxa, yPeak, rza),
      ptW(rxa, yPeak, rzb),
      ptW(rxb, yPeak, rzb),
      ptW(rxb, yPeak, rza),
    );
  };

  const gableRoof = (buf: MeshBuf, x0: number, x1: number, yBase: number, yPeak: number, z0: number, z1: number): void => {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    const zm = 0.5 * (za + zb);
    addHexahedron(
      buf,
      ptW(xa, yBase, za),
      ptW(xa, yBase, zb),
      ptW(xb, yBase, zb),
      ptW(xb, yBase, za),
      ptW(xa, yPeak, zm - 0.15),
      ptW(xa, yPeak, zm + 0.15),
      ptW(xb, yPeak, zm + 0.15),
      ptW(xb, yPeak, zm - 0.15),
    );
  };

  const cyl = (buf: MeshBuf, lx: number, lz: number, y0: number, y1: number, rBot: number, rTop = rBot, segs = 12): void => {
    const [wx, , wz] = ptW(lx, 0, lz);
    buf.addCylinder(wx, wz, y0, y1, rBot, rTop, segs);
  };

  const strut = (buf: MeshBuf, ax: number, ay: number, az: number, bx: number, by: number, bz: number, ru: number, rv = ru): void => {
    const pA = ptW(ax, ay, az);
    const pB = ptW(bx, by, bz);
    buf.addStrut(pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], ru, rv);
  };

  const vBox = (buf: VColMeshBuf, lx: number, lz: number, y0: number, y1: number, h: number, rgb: readonly [number, number, number]): void => {
    const [wx, , wz] = ptW(lx, 0, lz);
    buf.addBox(wx - h, wx + h, y0, y1, wz - h, wz + h, rgb);
  };

  const tree = (trees: VColMeshBuf, lx: number, lz: number, yBase: number, scale = 1.0): void => {
    const [wx, , wz] = ptW(lx, 0, lz);
    trees.addCylinder(wx, wz, yBase - 0.1, yBase + 3.0 * scale, 0.25 * scale, 0.16 * scale, 5, RGB_TRUNK);
    trees.addCylinder(wx, wz, yBase + 2.4 * scale, yBase + 5.0 * scale, 1.6 * scale, 2.2 * scale, 6, RGB_CANOPY_A);
    trees.addCylinder(wx, wz, yBase + 5.0 * scale, yBase + 6.9 * scale, 2.2 * scale, 0.85 * scale, 6, RGB_CANOPY_B);
  };

  return { ptW, box, hipRoof, gableRoof, cyl, strut, vBox, tree };
}

function createNightGlowMaterial(nightFactorUniform: { value: number }, baseHex = '#ffe2a6', emissiveHex = '#ffb647', baseEmissive = 0.55): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: baseHex,
    emissive: emissiveHex,
    emissiveIntensity: baseEmissive,
    roughness: 0.34,
    metalness: 0.1,
  });
  mat.customProgramCacheKey = () => `shipsim-belle-glow-${baseHex}`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightFactorUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNightFactor;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance *= (0.45 + 1.95 * uNightFactor);`,
      );
  };
  return mat;
}

function createSprayMaterial(nightFactorUniform: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#eef7fa',
    emissive: '#cdeaf5',
    emissiveIntensity: 0.32,
    transparent: true,
    opacity: 0.68,
    roughness: 0.30,
  });
  mat.customProgramCacheKey = () => 'shipsim-belle-spray-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightFactorUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNightFactor;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance *= (0.45 + 1.35 * uNightFactor);`,
      );
  };
  return mat;
}

export function buildBelleIsleVisuals(
  geo: Geo,
  nightFactorUniform: { value: number } = { value: 0 },
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'belle-isle-landmarks';

  // Exactly 17 merged buffers -> <= 17 draw calls.
  const limestoneCream = new MeshBuf();
  const brickRed = new MeshBuf();
  const marbleWhite = new MeshBuf();
  const concreteMarine = new MeshBuf();
  const terracottaRoof = new MeshBuf();
  const copperPatina = new MeshBuf();
  const timberDeck = new MeshBuf();
  const glassDome = new MeshBuf();
  const ironDark = new MeshBuf();
  const bronze = new MeshBuf();
  const poolWater = new MeshBuf();
  const foliage = new VColMeshBuf();
  const whiteHull = new MeshBuf();
  const redAccent = new MeshBuf();
  const warmGlow = new MeshBuf();
  const fountainSpray = new MeshBuf();
  const navLights = new VColMeshBuf();

  // ── 1. Detroit Yacht Club (1923 George D. Mason Mediterranean Revival villa on Belle Isle's private island) ──
  // Docks are rendered from the accurately positioned stclair.json structures[180..186] as weathered timber.
  {
    const f = makeFrame(geo, 42.348932, -82.973603, 45);
    const padY = 2.65;

    // Harbor Patio & low marble balustrade tucked strictly inside island[249] (7 m lawn margin to seawall)
    f.box(marbleWhite, -58, 42, -0.5, padY + 0.15, -26, -18);
    f.box(marbleWhite, -58, 42, padY + 0.15, padY + 0.95, -26, -25.3);

    // Main waterfront clubhouse spine (97 x 23.5 m; dark red brick lower story, cream stucco upper, ~11.2 m ridge)
    f.box(brickRed, -58, 39, padY - 1.5, padY + 3.0, -18, 5.5);
    f.box(limestoneCream, -58, 39, padY + 3.0, padY + 7.8, -18, 5.5);
    f.hipRoof(terracottaRoof, -59.3, 40.3, padY + 7.8, padY + 11.2, -19.3, 6.8);

    // Harbor-side arched loggia, covered veranda, & evening window glow bands
    f.box(warmGlow, -54, 38, padY + 0.9, padY + 2.9, -18.3, -17.8);
    f.box(warmGlow, -54, 38, padY + 4.1, padY + 6.5, -18.3, -17.8);
    f.box(limestoneCream, -54, 38, padY + 7.2, padY + 7.8, -21.4, -18.0);
    for (let px = -52; px <= 36; px += 8.0) {
      f.box(brickRed, px - 0.65, px + 0.65, padY, padY + 3.0, -21.2, -18.0);
      f.box(limestoneCream, px - 0.55, px + 0.55, padY + 3.0, padY + 7.6, -21.0, -18.0);
    }

    // NE waterfront projection (matches Overture v[3]..v[5] bump-out)
    f.box(brickRed, 17, 39, padY - 1.5, padY + 3.0, -22, -18);
    f.box(limestoneCream, 17, 39, padY + 3.0, padY + 7.4, -22, -18);
    f.box(warmGlow, 20, 36, padY + 4.0, padY + 6.4, -22.3, -21.8);
    f.hipRoof(terracottaRoof, 16.0, 40.0, padY + 7.4, padY + 10.2, -23.0, -17.0);

    // SW courtyard wing (Overture v[8]..v[14]) + entry porte-cochère pavilion
    f.box(brickRed, -58, -20, padY - 1.5, padY + 2.8, 5.5, 16);
    f.box(limestoneCream, -58, -20, padY + 2.8, padY + 6.8, 5.5, 16);
    f.hipRoof(terracottaRoof, -59.0, -19.0, padY + 6.8, padY + 9.6, 4.5, 17.0);
    f.box(brickRed, -47, -33, padY - 1.5, padY + 2.8, 16, 22);
    f.box(limestoneCream, -47, -33, padY + 2.8, padY + 6.4, 16, 22);
    f.hipRoof(terracottaRoof, -48.0, -32.0, padY + 6.4, padY + 8.8, 15.0, 23.0);

    // NE ballroom / pool wing (Overture v[0]..v[2], v[15]..v[16])
    f.box(brickRed, 8.5, 59, padY - 1.5, padY + 2.8, 3, 16.6);
    f.box(limestoneCream, 8.5, 59, padY + 2.8, padY + 6.8, 3, 16.6);
    f.hipRoof(terracottaRoof, 7.5, 60.0, padY + 6.8, padY + 9.8, 2.0, 17.6);

    // Olympic outdoor swimming pool tucked inside sunny NE notch
    f.box(marbleWhite, 41.5, 57.5, -0.5, padY + 0.16, -16, 1.5);
    f.box(poolWater, 43, 56, padY + 0.10, padY + 0.22, -14.5, 0);

    // Single central square hip-roofed belvedere tower (~1 story above main ridge)
    f.box(limestoneCream, -11, 1, padY + 7.6, padY + 12.2, -12, 0);
    f.box(warmGlow, -11.2, 1.2, padY + 9.2, padY + 11.4, -12.2, 0.2);
    f.hipRoof(terracottaRoof, -11.9, 1.9, padY + 12.2, padY + 15.2, -12.9, 0.9);

    // Waterfront flagpole on Harbor Patio
    f.cyl(ironDark, -6, -24.5, padY, padY + 14.5, 0.22, 0.08, 6);

    // DYC Access Bridge connecting island[249] SE shore to Belle Isle island[236]
    const br = makeFrame(geo, 42.34824, -82.97264, 155);
    br.box(concreteMarine, -36, -22, -3.5, 3.8, -6.5, 6.5);
    br.box(concreteMarine, 22, 36, -3.5, 3.8, -6.5, 6.5);
    br.box(limestoneCream, -26, 26, 3.5, 4.7, -5.8, 5.8);
    br.box(marbleWhite, -26, 26, 4.7, 5.7, -5.8, -5.1);
    br.box(marbleWhite, -26, 26, 4.7, 5.7, 5.1, 5.8);
    br.cyl(ironDark, 0, -5.4, 5.7, 8.9, 0.12, 0.08, 6);
    br.cyl(ironDark, 0, 5.4, 5.7, 8.9, 0.12, 0.08, 6);
    br.box(warmGlow, -0.35, 0.35, 8.9, 9.5, -5.75, -5.05);
    br.box(warmGlow, -0.35, 0.35, 8.9, 9.5, 5.05, 5.75);
  }

  // ── 2. Detroit Boat Club / Belle Isle Boathouse (1902 Beaux-Arts on river pilings) ──
  // Rowing/marina docks are rendered from stclair.json structures[150..151] as weathered timber.
  {
    const f = makeFrame(geo, 42.34017, -82.99374, 68);
    const deckY = 2.75;
    // Pile-supported concrete/timber platform extending over the Detroit River
    f.box(concreteMarine, -30, 30, -3.5, deckY, -18, 16);
    for (let px = -26; px <= 26; px += 8.6) {
      f.cyl(timberDeck, px, -18.5, -3.5, 2.5, 0.36, 0.32, 6);
    }
    // Main cream stucco Beaux-Arts clubhouse (56 x 28 m)
    f.box(limestoneCream, -26, 26, deckY, deckY + 9.8, -13, 13);
    f.hipRoof(terracottaRoof, -27.6, 27.6, deckY + 9.8, deckY + 14.5, -14.6, 14.6);
    // Central roof cupola / belvedere (y = ~19.6 m)
    f.box(limestoneCream, -5.5, 5.5, deckY + 13.8, deckY + 17.0, -5.5, 5.5);
    f.box(warmGlow, -4.8, 4.8, deckY + 14.4, deckY + 16.4, -5.8, 5.8);
    f.hipRoof(copperPatina, -6.2, 6.2, deckY + 17.0, deckY + 19.6, -6.2, 6.2);
    // Waterfront colonnade veranda & evening windows
    f.box(warmGlow, -21, 21, deckY + 1.4, deckY + 4.4, -13.4, -12.4);
    f.box(warmGlow, -21, 21, deckY + 5.6, deckY + 8.4, -13.4, -12.4);
    for (let px = -22; px <= 22; px += 7.3) {
      f.box(marbleWhite, px - 0.55, px + 0.55, deckY, deckY + 9.6, -15.6, -13.2);
    }
    // Approach causeway bridge linking boathouse back to The Strand (south)
    f.box(limestoneCream, -6.5, 6.5, -2.5, deckY, 15, 52);
    f.box(marbleWhite, -6.5, -5.8, deckY, deckY + 1.1, 15, 52);
    f.box(marbleWhite, 5.8, 6.5, deckY, deckY + 1.1, 15, 52);
  }

  // ── 3. James Scott Memorial Fountain & 200 m Beaux-Arts Reflecting Lagoon ──
  {
    const f = makeFrame(geo, 42.33506, -82.99931, 75);
    const padY = 2.65;
    // Stepped white Vermont marble plaza (108 m diameter) & octagonal lower basin (70 m)
    f.cyl(marbleWhite, 0, 0, -2.5, padY, 54, 53, 24);
    f.cyl(marbleWhite, 0, 0, padY, padY + 0.95, 36.5, 36.0, 20);
    f.cyl(poolWater, 0, 0, padY + 0.45, padY + 0.80, 33.8, 33.8, 20);
    // 3 concentric tiered marble fountain bowls rising to ~11.5 m
    f.cyl(marbleWhite, 0, 0, padY + 0.5, padY + 3.2, 16.0, 14.5, 16);
    f.cyl(poolWater, 0, 0, padY + 3.0, padY + 3.25, 13.6, 13.6, 16);
    f.cyl(marbleWhite, 0, 0, padY + 3.2, padY + 6.4, 8.8, 7.6, 16);
    f.cyl(marbleWhite, 0, 0, padY + 6.4, padY + 8.9, 4.4, 3.2, 12);
    // Bronze central sculpture & perimeter accent plinths
    f.cyl(bronze, 0, 0, padY + 8.9, padY + 11.4, 1.45, 0.85, 8);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const sx = Math.cos(a) * 26.5;
      const sz = Math.sin(a) * 26.5;
      f.cyl(marbleWhite, sx, sz, padY + 0.8, padY + 1.9, 1.4, 1.2, 8);
      f.cyl(bronze, sx, sz, padY + 1.9, padY + 2.8, 0.75, 0.55, 6);
      // Translucent arching white water-jet spray plumes
      f.strut(fountainSpray, sx, padY + 2.7, sz, sx * 0.48, padY + 7.2, sz * 0.48, 0.42);
    }
    // Central main geyser plume
    f.cyl(fountainSpray, 0, 0, padY + 10.6, padY + 19.5, 1.15, 0.45, 10);
    // Courtyard accent trees framing western sunset approach
    for (const [tx, tz] of [[-42, -32], [-42, 32], [38, -36], [38, 36]] as const) {
      f.tree(foliage, tx, tz, padY, 0.95);
    }

    // 200 x 56 m Beaux-Arts Reflecting Lagoon stretching east toward the Casino
    const lag = makeFrame(geo, 42.33539, -82.99633, 75);
    lag.box(marbleWhite, -100, 100, -2.5, 3.08, -29.5, 29.5);
    lag.box(poolWater, -96.5, 96.5, 2.85, 3.16, -26.0, 26.0);
    // Low marble coping lip slightly raised above water
    lag.box(marbleWhite, -99, 99, 3.08, 3.45, -29.2, -26.0);
    lag.box(marbleWhite, -99, 99, 3.08, 3.45, 26.0, 29.2);
    lag.box(marbleWhite, -99, -96.5, 3.08, 3.45, -26.0, 26.0);
    lag.box(marbleWhite, 96.5, 99, 3.08, 3.45, -26.0, 26.0);
  }

  // ── 4. Belle Isle Casino (Albert Kahn Italian Renaissance pavilion) ──
  {
    const f = makeFrame(geo, 42.33460, -82.99549, 77);
    const padY = 2.65;
    f.box(concreteMarine, -32, 32, -2.5, padY, -21, 21);
    f.box(limestoneCream, -28.5, 28.5, padY, padY + 9.6, -16, 16);
    f.hipRoof(terracottaRoof, -30.2, 30.2, padY + 9.6, padY + 14.4, -17.6, 17.6);
    // Raised clerestory monitor
    f.box(limestoneCream, -11, 11, padY + 13.6, padY + 15.8, -5.5, 5.5);
    f.hipRoof(terracottaRoof, -12, 12, padY + 15.8, padY + 17.8, -6.5, 6.5);
    // Grand arched portico overlooking the Reflecting Lagoon
    f.box(warmGlow, -23, 23, padY + 1.5, padY + 5.8, -16.4, -15.4);
    for (let px = -24; px <= 24; px += 8) {
      f.box(marbleWhite, px - 0.65, px + 0.65, padY, padY + 9.2, -19.2, -16.2);
    }
    f.box(marbleWhite, -25.5, 25.5, padY + 9.2, padY + 10.1, -19.6, -16.0);
  }

  // ── 5. Anna Scripps Whitcomb Conservatory, Aquarium & Nancy Brown Peace Carillon ──
  {
    const f = makeFrame(geo, 42.33726, -82.98420, 67);
    const padY = 2.65;
    // Conservatory stone plinth & formal front lily pond
    f.box(concreteMarine, -38, 38, -2.5, padY, -22, 22);
    f.box(marbleWhite, -26, 26, padY, padY + 0.45, -36, -24);
    f.box(poolWater, -24, 24, padY + 0.30, padY + 0.50, -34, -26);

    // Iconic 85 ft (26 m) translucent glass-and-iron central palm-house dome
    f.box(limestoneCream, -13, 13, padY, padY + 3.2, -13, 13);
    f.cyl(glassDome, 0, 0, padY + 3.2, padY + 13.8, 12.2, 11.4, 16);
    f.cyl(glassDome, 0, 0, padY + 13.8, padY + 19.6, 11.4, 6.2, 16);
    f.cyl(glassDome, 0, 0, padY + 19.6, padY + 23.2, 6.2, 2.2, 12);
    f.cyl(copperPatina, 0, 0, padY + 23.0, padY + 25.2, 2.4, 0.35, 10);
    // Dark structural iron ribs framing dome
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      f.strut(ironDark, dx * 12.3, padY + 3.2, dz * 12.3, dx * 11.5, padY + 13.8, dz * 11.5, 0.22);
      f.strut(ironDark, dx * 11.5, padY + 13.8, dz * 11.5, dx * 6.3, padY + 19.6, dz * 6.3, 0.20);
      f.strut(ironDark, dx * 6.3, padY + 19.6, dz * 6.3, dx * 2.2, padY + 23.2, dz * 2.2, 0.16);
    }
    // Lush emerald palm canopy clearly visible inside the glass palm house
    const [pcx, , pcz] = f.ptW(0, 0, 0);
    foliage.addCylinder(pcx, pcz, padY + 3.0, padY + 14.5, 7.2, 8.8, 8, RGB_PALM);
    foliage.addCylinder(pcx, pcz, padY + 14.5, padY + 17.8, 8.8, 3.2, 8, RGB_CANOPY_B);

    // Symmetric glass-roofed show-house wings (68 m total span)
    for (const sx of [-1, 1] as const) {
      f.box(limestoneCream, sx * 24 - 11, sx * 24 + 11, padY, padY + 2.2, -9, 9);
      f.box(glassDome, sx * 24 - 10.6, sx * 24 + 10.6, padY + 2.2, padY + 7.2, -8.6, 8.6);
      f.gableRoof(glassDome, sx * 24 - 10.8, sx * 24 + 10.8, padY + 7.2, padY + 10.4, -8.8, 8.8);
    }

    // Belle Isle Aquarium (immediately south of Conservatory)
    const aq = makeFrame(geo, 42.33670, -82.98436, 67);
    aq.box(limestoneCream, -22, 22, -2.5, padY + 7.6, -15, 15);
    aq.hipRoof(copperPatina, -23.5, 23.5, padY + 7.6, padY + 11.6, -16.5, 16.5);
    aq.box(marbleWhite, -6.5, 6.5, padY, padY + 6.8, -18.2, -14.8);
    aq.box(warmGlow, -3.5, 3.5, padY + 0.8, padY + 4.8, -18.5, -17.6);

    // Nancy Brown Peace Carillon (26 m fluted Art Deco limestone tower)
    const pc = makeFrame(geo, 42.33883, -82.98529, 67);
    pc.cyl(marbleWhite, 0, 0, -2.5, padY + 2.2, 5.2, 4.4, 8);
    pc.cyl(limestoneCream, 0, 0, padY + 2.2, padY + 21.0, 2.8, 2.1, 8);
    pc.cyl(bronze, 0, 0, padY + 21.0, padY + 24.4, 2.2, 2.0, 8);
    pc.cyl(warmGlow, 0, 0, padY + 24.4, padY + 25.8, 1.5, 1.3, 8);
    pc.cyl(copperPatina, 0, 0, padY + 25.8, padY + 27.6, 1.8, 0.3, 8);
  }

  // ── 6. Dossin Great Lakes Museum & waterside SS William Clay Ford pilothouse ──
  {
    const f = makeFrame(geo, 42.33486, -82.98325, 70);
    const padY = 2.65;
    f.box(concreteMarine, -28, 28, -2.5, padY, -18, 20);
    f.box(limestoneCream, -22, 22, padY, padY + 7.2, -12, 12);
    f.box(glassDome, -18, 18, padY + 1.4, padY + 5.8, 11.8, 12.6);
    f.box(marbleWhite, -23.5, 23.5, padY + 7.2, padY + 8.0, -13.5, 13.5);
    // Iconic waterside SS William Clay Ford Great Lakes freighter pilothouse
    f.box(concreteMarine, -6.5, 6.5, padY, padY + 2.6, 13.5, 22.5);
    f.box(whiteHull, -5.2, 5.2, padY + 2.6, padY + 7.2, 14.5, 21.5);
    // Open bridge wings & wrap-around glass windows
    f.box(whiteHull, -8.5, 8.5, padY + 4.4, padY + 5.4, 15.6, 19.6);
    f.box(glassDome, -5.3, 5.3, padY + 5.4, padY + 6.7, 14.4, 21.6);
    f.box(whiteHull, -5.6, 5.6, padY + 7.2, padY + 7.9, 14.2, 21.8);
    f.cyl(ironDark, 0, 17.5, padY + 7.9, padY + 13.8, 0.22, 0.12, 6);
    f.vBox(navLights, -8.2, 17.6, padY + 5.4, padY + 6.0, 0.35, RGB_NAV_RED);
    f.vBox(navLights, 8.2, 17.6, padY + 5.4, padY + 6.0, 0.35, RGB_NAV_GREEN);
  }

  // ── 7. William Livingstone Memorial Lighthouse (only all-marble Art Deco lighthouse in the US) ──
  {
    const f = makeFrame(geo, 42.34702, -82.95430, 0);
    const padY = 2.75;
    f.cyl(concreteMarine, 0, 0, -3.5, padY, 10.5, 9.8, 12);
    // Stepped octagonal white Georgia marble Art Deco plinth & fluted 58 ft shaft
    f.cyl(marbleWhite, 0, 0, padY, padY + 2.6, 5.8, 4.9, 8);
    f.cyl(marbleWhite, 0, 0, padY + 2.6, padY + 14.2, 3.2, 2.35, 8);
    // Bronze Art Deco eagles/finial collar + lantern room + glowing beacon (total ~21 m above water)
    f.cyl(bronze, 0, 0, padY + 14.2, padY + 15.1, 2.75, 2.6, 8);
    f.cyl(warmGlow, 0, 0, padY + 15.1, padY + 17.2, 1.85, 1.85, 10);
    f.cyl(bronze, 0, 0, padY + 17.2, padY + 18.6, 2.1, 0.45, 8);
    // Vertical flutes accentuating the octagonal shaft
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      f.strut(marbleWhite, Math.cos(a) * 3.1, padY + 2.6, Math.sin(a) * 3.1, Math.cos(a) * 2.3, padY + 14.2, Math.sin(a) * 2.3, 0.28);
    }
  }

  // ── 8. U.S. Coast Guard Station Belle Isle (on north barrier peninsula island[250]) ──
  {
    const f = makeFrame(geo, 42.35032, -82.96431, 92);
    const padY = 2.65;
    f.box(concreteMarine, -20, 20, -3.5, padY, -9, 9);
    // Signature white Coast Guard boathouse with bright red pitched roof
    f.box(marbleWhite, -19, 19, padY, padY + 7.2, -8, 8);
    f.gableRoof(redAccent, -20.2, 20.2, padY + 7.2, padY + 11.4, -9.2, 9.2);
    f.box(glassDome, -14, 14, padY + 4.4, padY + 6.2, -8.3, -7.8);
    // Lookout / communications tower with red aviation warning beacon
    f.cyl(ironDark, 21, -8, padY, padY + 19.5, 0.55, 0.28, 6);
    f.box(marbleWhite, 19, 23, padY + 13.5, padY + 16.2, -10, -6);
    f.vBox(navLights, 21, -8, padY + 19.5, padY + 20.3, 0.45, RGB_NAV_RED);
  }

  // ── 9. Belle Isle Beach Bathhouse & Scenic Lagoon Pedestrian Footbridges ──
  {
    const bh = makeFrame(geo, 42.34432, -82.97873, 83);
    const padY = 2.65;
    bh.box(concreteMarine, -24, 24, -2.5, padY, -18, 18);
    bh.box(limestoneCream, -20, 20, padY, padY + 7.0, -11, 11);
    bh.hipRoof(terracottaRoof, -21.5, 21.5, padY + 7.0, padY + 10.6, -12.5, 12.5);
    bh.box(warmGlow, -15, 15, padY + 1.8, padY + 4.6, -11.4, -10.8);

    // Scenic stone-and-timber arched footbridges across lagoon inlets & channels
    const footbridges: Array<[number, number, number, number]> = [
      [42.34868, -82.95405, 32, 34], // Blue Heron Lagoon east inlet berm
      [42.34350, -82.96070, 82, 26], // Blue Heron Lagoon <-> Lake Okonoka channel
      [42.34770, -82.97180, 12, 24], // Lake Muskoday west bridge
    ];
    for (const [lat, lon, hdg, span] of footbridges) {
      const fb = makeFrame(geo, lat, lon, hdg);
      const hs = span * 0.5;
      fb.box(limestoneCream, -hs - 3, -hs + 1, -2.5, 2.8, -2.8, 2.8);
      fb.box(limestoneCream, hs - 1, hs + 3, -2.5, 2.8, -2.8, 2.8);
      fb.strut(timberDeck, -hs, 2.8, 0, 0, 4.2, 0, 2.2, 0.35);
      fb.strut(timberDeck, 0, 4.2, 0, hs, 2.8, 0, 2.2, 0.35);
      for (const sz of [-2.0, 2.0] as const) {
        fb.strut(ironDark, -hs, 3.8, sz, 0, 5.2, sz, 0.12);
        fb.strut(ironDark, 0, 5.2, sz, hs, 3.8, sz, 0.12);
      }
    }
  }

  // ── Assemble merged meshes (17 draw calls total) ──
  addPart(
    group,
    limestoneCream,
    createLimestoneMasonryMaterial({ color: '#e6dcc8', roughness: 0.80, waterlineY: 0, sootAmount: 0.42 }),
  );
  addPart(
    group,
    brickRed,
    createLimestoneMasonryMaterial({ color: '#7a3b2e', roughness: 0.86, waterlineY: 0, sootAmount: 0.36 }),
  );
  addPart(
    group,
    marbleWhite,
    createLimestoneMasonryMaterial({ color: '#f2f0ea', roughness: 0.72, waterlineY: 0, sootAmount: 0.16 }),
  );
  addPart(
    group,
    concreteMarine,
    createWeatheredConcreteMaterial({ color: '#7b8082', variant: 'marine', roughness: 0.88, waterlineY: 0, weathering: 0.85 }),
  );
  addPart(group, terracottaRoof, createRiverwalkPaverMaterial({ color: '#b45435', roughness: 0.78 }));
  addPart(group, copperPatina, createPatinaCopperMaterial({ color: '#587f70', roughness: 0.54, metalness: 0.34 }));
  addPart(group, timberDeck, createMarineTimberMaterial({ color: '#75563b', roughness: 0.86, waterlineY: 0 }));
  addPart(
    group,
    glassDome,
    new THREE.MeshStandardMaterial({
      color: '#b6d8df',
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.58,
    }),
  );
  addPart(
    group,
    ironDark,
    createWeatheredBridgeSteelMaterial({
      color: '#2b3238',
      roughness: 0.58,
      metalness: 0.45,
      rustAmount: 0.42,
      chipAmount: 0.38,
      waterlineY: 0,
    }),
  );
  addPart(
    group,
    bronze,
    createWeatheredBridgeSteelMaterial({
      color: '#6b5333',
      roughness: 0.44,
      metalness: 0.68,
      rustAmount: 0.15,
      chipAmount: 0.12,
      waterlineY: -999,
    }),
  );
  addPart(group, poolWater, new THREE.MeshStandardMaterial({ color: '#2f8a96', roughness: 0.14, metalness: 0.20 }));
  const foliageMesh = foliage.toMesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
  if (foliageMesh) group.add(foliageMesh);
  addPart(group, whiteHull, new THREE.MeshStandardMaterial({ color: '#edece8', roughness: 0.38, metalness: 0.12 }));
  addPart(group, redAccent, new THREE.MeshStandardMaterial({ color: '#b6342a', roughness: 0.62, metalness: 0.15 }));
  addPart(group, warmGlow, createNightGlowMaterial(nightFactorUniform));
  addPart(group, fountainSpray, createSprayMaterial(nightFactorUniform));
  const navMesh = navLights.toMesh(new THREE.MeshBasicMaterial({ vertexColors: true }));
  if (navMesh) group.add(navMesh);

  return group;
}
