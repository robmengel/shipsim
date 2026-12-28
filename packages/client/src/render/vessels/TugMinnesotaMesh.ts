// Procedural Three.js 3D model of Great Lakes Towing Company Tug "Minnesota"
// (Hull #GLS6508, built 2023 by Great Lakes Shipyard, Cleveland, OH; USCG Doc #1342246;
// licensed Damen Shipyards Group Stan Tug 1907 ICE design, 8th of 10-vessel series).
//
// Modeled exclusively from:
//   - Official Damen Stan Tug 1907 Product Sheet & General Arrangement Drawings
//     (side profile, aft view, main deck plan, below-deck & wheelhouse roof plans)
//   - 12 real operational photographs of Tug Minnesota (Hull #GLS6508)
//     in standard Great Lakes Towing "G-Tug" livery (forest-green hull, bright white
//     sheer stripe, oxide-red bottom, signal-red house & casings, white Workhorse & G).
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships on design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Strictly split at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

export const MINNESOTA_SPECS = {
  loa: 19.54, // 64.1 ft over fenders
  beamOverall: 7.74, // 25.4 ft overall
  beamMoulded: 7.38, // 24.2 ft moulded steel hull beam
  depthMoulded: 3.39, // 11.1 ft hull side depth
  depthTotal: 3.89, // solepiece (-2.95) to midship main deck (+0.94)
  draft: 2.95, // 9.68 ft draught aft at Kort nozzle solepiece
  keelY: -2.95, // skeg / solepiece bottom
  hullBottomY: -2.42, // flat hull bottom amidships
  propDiameter: 1.78, // 70 in Kaplan 3-bladed fixed-pitch propellers
  nozzleInnerDia: 1.80, // Van de Giessen "Optima" Kort nozzles
  nozzleOffsetX: 1.85,
  nozzleZ: 6.95,
  nozzleY: -1.85,
  rudderZ: 8.08,
  rudderSpan: 1.65,
  rudderChord: 0.88,
  stemZ: -9.45, // moulded steel bow stem
  transomZ: 9.60, // moulded steel stern transom
  mastTopY: 9.25,
} as const;

export interface TugMinnesotaPalette {
  hullGreen: string;
  bulwarkCapGreen: string;
  bottomRed: string;
  bootDark: string;
  sheerWhite: string;
  deckGray: string;
  houseRed: string;
  windowFrameSilver: string;
  glassDark: string;
  rubberBlack: string;
  hardwareGray: string;
  capRed: string;
  ladderBlack: string;
  safetyOrange: string;
  chainSteel: string;
  hvacWhite: string;
  mastGray: string;
  bronze: string;
  darkSteel: string;
}

export interface TugMinnesotaOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  driveYOffsets?: number[];
  /** Operational steel & paint weathering intensity in [0, 1]. Default 0.42. */
  weathering?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<TugMinnesotaPalette>;
}

export interface TugMinnesotaEquipmentAnchors {
  sideSpanM: number;
  sideY: number;
  sideZ: number;
  mastForeY: number;
  mastForeZ: number;
  sternY: number;
  sternZ: number;
  searchlightOrigin: THREE.Vector3;
  whistleOrigin: THREE.Vector3;
}

export interface TugMinnesotaParts {
  specs: typeof MINNESOTA_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propellers: THREE.Group[];
  kortNozzles: THREE.Group[];
  primaryRadar: THREE.Group;
  mastFlags: THREE.Group[];
  equipment: TugMinnesotaEquipmentAnchors;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: TugMinnesotaPalette = {
  hullGreen: '#2b6d4e',
  bulwarkCapGreen: '#21573e',
  bottomRed: '#8f241c',
  bootDark: '#261d1a',
  sheerWhite: '#eef2f0',
  deckGray: '#828b92',
  houseRed: '#c9333d',
  windowFrameSilver: '#dce3e8',
  glassDark: '#192a36',
  rubberBlack: '#1c1e21',
  hardwareGray: '#9ca4ac',
  capRed: '#cf2a30',
  ladderBlack: '#1b1d20',
  safetyOrange: '#e64d19',
  chainSteel: '#b4bcc2',
  hvacWhite: '#e6eaec',
  mastGray: '#b8c0c6',
  bronze: '#c89a3d',
  darkSteel: '#2f353b',
};

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

// -----------------------------------------------------------------------------
// Hull Form Parameterization (from Damen Stan Tug 1907 GA & Real Photos)
// -----------------------------------------------------------------------------

interface MnHullScaler {
  sL: number;
  sB: number;
  sD: number;
  stemZ: number;
  transomZ: number;
  halfB: number;
  /** Main deck sheer elevation at canonical station z. */
  deckYAt: (z: number) => number;
  /** Moulded hull half-breadth at main deck edge for station z. */
  planformHalfB: (z: number) => number;
  /** Hull keel/bottom elevation (excluding centerline skeg) at station z. */
  bottomYAt: (z: number) => number;
  /** Anti-fouling waterline paint top elevation at station z. */
  wlPaintYAt: (z: number) => number;
  /** Moulded hull outer half-breadth at (z, y) for y <= deckYAt(z). */
  hullHalfXAt: (z: number, y: number) => number;
  /** Bulwark height above main deck at station z (includes step-up at z = -4.05..-4.55). */
  bulwarkHAt: (z: number) => number;
  /** Inward tumblehome offset at height above deck. */
  tumblehomeAt: (hAboveDeck: number) => number;
}

function createHullScaler(sL: number, sB: number, sD: number): MnHullScaler {
  const stemZ = MINNESOTA_SPECS.stemZ * sL; // -9.45
  const transomZ = MINNESOTA_SPECS.transomZ * sL; // +9.60
  const halfB = (MINNESOTA_SPECS.beamMoulded * 0.5) * sB; // 3.69

  // Main deck sheer matching Damen GA side profile & Minnesota broadside photo (imgp8666):
  // Stern +1.14 m, low working deck +0.94 m at z=+4.5, midships +1.06 m, bow shoulder +1.38 m, stem +1.68 m.
  const deckYAt = (zRaw: number): number => {
    const z = zRaw / sL;
    let y: number;
    if (z <= -5.0) {
      const u = clamp((-5.0 - z) / (9.45 - 5.0), 0, 1);
      y = lerp(1.38, 1.68, Math.pow(u, 1.25));
    } else if (z <= 0.0) {
      const u = (z + 5.0) / 5.0;
      y = lerp(1.38, 1.06, smooth01(u));
    } else if (z <= 4.5) {
      const u = z / 4.5;
      y = lerp(1.06, 0.94, Math.sin(u * Math.PI * 0.5));
    } else {
      const u = clamp((z - 4.5) / (9.60 - 4.5), 0, 1);
      y = lerp(0.94, 1.14, u * u * (2.2 - 1.2 * u));
    }
    return y * sD;
  };

  // Planform half-breadth from Damen GA main deck & below-deck plans.
  const planformHalfB = (zRaw: number): number => {
    const z = zRaw / sL;
    if (z <= -9.45 || z >= 9.60) return 0;
    if (z < -2.6) {
      const u = clamp((-2.6 - z) / (9.45 - 2.6), 0, 1);
      // Full stout pusher-tug bow rounded nose (superellipse n = 2.38).
      const v = Math.pow(Math.max(0, 1 - Math.pow(u, 2.38)), 1 / 2.38);
      return halfB * v;
    }
    if (z > 1.8) {
      // Gentle taper aft to rounded broad transom quarters.
      const qStart = 8.25;
      const baseTaper = lerp(3.69, 3.16, smooth01(clamp((z - 1.8) / (qStart - 1.8), 0, 1)));
      if (z > qStart) {
        const u = clamp((z - qStart) / (9.60 - qStart), 0, 1);
        const corner = Math.pow(Math.max(0, 1 - Math.pow(u, 3.2)), 1 / 3.2);
        return baseTaper * sB * corner;
      }
      return baseTaper * sB;
    }
    return halfB;
  };

  // Hull bottom profile (skeg built separately): flat amidships, sloped ICE forefoot, stern tunnel rise.
  const bottomYAt = (zRaw: number): number => {
    const z = zRaw / sL;
    if (z < -5.2) {
      const u = clamp((-5.2 - z) / (9.05 - 5.2), 0, 1);
      if (u <= 1.0 && z >= -9.05) {
        return lerp(-2.42, 0.0, Math.pow(u, 1.55)) * sD;
      }
      // Straight raked upper stem above waterline.
      const u2 = clamp((-9.05 - z) / (9.45 - 9.05), 0, 1);
      return lerp(0.0, deckYAt(zRaw) / sD, u2) * sD;
    }
    if (z > 3.2) {
      const u = clamp((z - 3.2) / (9.60 - 3.2), 0, 1);
      return lerp(-2.42, -1.08, Math.pow(u, 1.45)) * sD;
    }
    return -2.42 * sD;
  };

  // Brick-red anti-fouling boot line: +0.12 m midships curving subtly up at bow & stern.
  const wlPaintYAt = (zRaw: number): number => {
    const z = zRaw / sL;
    const endLift = Math.pow(clamp(Math.abs(z) / 9.5, 0, 1), 2.4) * 0.14;
    return (0.12 + endLift) * sD;
  };

  // Hard-chine cross-section matching ga_aft_view.png: flat bottom, angled bilge facet, slightly flared topsides.
  const hullHalfXAt = (zRaw: number, yRaw: number): number => {
    const pb = planformHalfB(zRaw);
    if (pb <= 1e-4) return 0;
    const bot = bottomYAt(zRaw);
    const top = deckYAt(zRaw);
    if (yRaw <= bot) return 0;
    const h = Math.max(top - bot, 0.1);
    const f = clamp01((yRaw - bot) / h);
    const chineF = clamp(0.28, 0.18, 0.36);
    const z = zRaw / sL;
    // Slight narrowing of the flat bottom toward the transom & bow.
    const flatFrac = z > 4.5 ? lerp(0.60, 0.42, clamp((z - 4.5) / 5.0, 0, 1)) : 0.60;
    if (f < 0.04) {
      // Flat bottom transition over small bevel.
      return pb * lerp(0.0, flatFrac, smooth01(f / 0.04));
    }
    if (f < chineF) {
      const cf = (f - 0.04) / (chineF - 0.04);
      return pb * lerp(flatFrac, 0.93, cf);
    }
    // Nearly vertical slightly flaring hull side up to deck knuckle.
    const sf = (f - chineF) / (1 - chineF);
    return pb * lerp(0.93, 1.0, sf);
  };

  // Bulwark height: aft working deck 1.08 m, sharp diagonal step-up at z = -4.05..-4.55 to 1.44 m bow bulwark.
  const bulwarkHAt = (zRaw: number): number => {
    const z = zRaw / sL;
    let h = 1.08;
    if (z <= -4.55) h = 1.44;
    else if (z < -4.05) {
      const u = (-4.05 - z) / 0.50;
      h = lerp(1.08, 1.44, smooth01(u));
    }
    return h * sD;
  };

  // Pronounced inward Damen tumblehome bulwark lean (~17°).
  const tumblehomeAt = (hAboveDeck: number): number => hAboveDeck * 0.305 * (sB / sD);

  return {
    sL,
    sB,
    sD,
    stemZ,
    transomZ,
    halfB,
    deckYAt,
    planformHalfB,
    bottomYAt,
    wlPaintYAt,
    hullHalfXAt,
    bulwarkHAt,
    tumblehomeAt,
  };
}

// -----------------------------------------------------------------------------
// Geometry Helpers & Triplanar UVs
// -----------------------------------------------------------------------------

function applyWorldTriplanarUVs(
  geo: THREE.BufferGeometry,
  tileMeters = 4.0,
  offsetX = 0,
  offsetY = 0,
  offsetZ = 0,
): void {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  let norm = geo.getAttribute('normal');
  if (!norm) {
    geo.computeVertexNormals();
    norm = geo.getAttribute('normal');
  }
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / tileMeters;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i) + offsetX;
    const vy = pos.getY(i) + offsetY;
    const vz = pos.getZ(i) + offsetZ;
    const ax = Math.abs(norm ? norm.getX(i) : 0);
    const ay = Math.abs(norm ? norm.getY(i) : 1);
    const az = Math.abs(norm ? norm.getZ(i) : 0);
    if (ay >= ax && ay >= az) {
      uvs[i * 2] = vx * inv;
      uvs[i * 2 + 1] = vz * inv;
    } else if (ax >= az) {
      uvs[i * 2] = vz * inv;
      uvs[i * 2 + 1] = vy * inv;
    } else {
      uvs[i * 2] = vx * inv;
      uvs[i * 2 + 1] = vy * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y0: number,
  z: number,
  tileMeters = 3.0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyWorldTriplanarUVs(geo, tileMeters, x, y0 + h * 0.5, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y0 + h * 0.5, z);
  return m;
}

function makeCyl(
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  segs = 14,
  tileMeters = 2.0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  applyWorldTriplanarUVs(geo, tileMeters, x, y, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function makeRod(
  a: THREE.Vector3,
  b: THREE.Vector3,
  r: number,
  mat: THREE.Material,
  segs = 8,
): THREE.Mesh {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, Math.max(len, 1e-4), segs);
  applyWorldTriplanarUVs(geo, 1.5, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  if (len > 1e-5) m.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return m;
}

// -----------------------------------------------------------------------------
// Zero-Dependency Procedural PBR DataTexture Suite
// Works identically in WebGL browsers and headless Node.js Vitest
// -----------------------------------------------------------------------------

interface MnPbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array;
  norm: Uint8Array;
  rgh: Uint8Array;
}

interface MnPbrBuffers {
  hullSteel: MnPbrBufferSet;
  deckNonSkid: MnPbrBufferSet;
  houseEnamel: MnPbrBufferSet;
  rubberFender: MnPbrBufferSet;
}

interface MnPbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

let CACHED_MN_PBR_BUFFERS: MnPbrBuffers | null = null;

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoisePeriodic(u: number, v: number, freqU: number, freqV: number, seed: number): number {
  const x = u * freqU;
  const y = v * freqV;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth01(x - ix);
  const fy = smooth01(y - iy);
  const a = hash2Periodic(ix, iy, freqU, freqV, seed);
  const b = hash2Periodic(ix + 1, iy, freqU, freqV, seed);
  const c = hash2Periodic(ix, iy + 1, freqU, freqV, seed);
  const d = hash2Periodic(ix + 1, iy + 1, freqU, freqV, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function fbmPeriodic(u: number, v: number, baseU: number, baseV: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fu = baseU;
  let fv = baseV;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoisePeriodic(u, v, fu, fv, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    fu *= 2;
    fv *= 2;
  }
  return sum / norm;
}

function heightToNormalRGBA(hField: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (hField[y * w + xp]! - hField[y * w + xm]!) * 0.5 * strength;
      const dy = (hField[yp * w + x]! - hField[ym * w + x]!) * 0.5 * strength;
      const invLen = 1 / Math.hypot(-dx, -dy, 1.0);
      const p = (y * w + x) * 4;
      out[p] = clamp(Math.round((-dx * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[p + 1] = clamp(Math.round((-dy * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[p + 2] = clamp(Math.round((invLen * 0.5 + 0.5) * 255), 128, 255);
      out[p + 3] = 255;
    }
  }
  return out;
}

function getMnPbrBuffers(): MnPbrBuffers {
  if (CACHED_MN_PBR_BUFFERS) return CACHED_MN_PBR_BUFFERS;

  // 1. hullSteel (512x512: heavy 10mm ICE-class welded strakes, subtle frame scallops, ice-rub scuffs)
  const HW = 512;
  const HH = 512;
  const hullH = new Float32Array(HW * HH);
  const hullAlb = new Uint8Array(HW * HH * 4);
  const hullRgh = new Uint8Array(HW * HH * 4);
  for (let y = 0; y < HH; y++) {
    const v = y / HH;
    const strakeRow = Math.floor(v * 4);
    const strakeF = (v * 4) % 1;
    const hWeld = Math.exp(-Math.pow(Math.min(strakeF, 1 - strakeF) / 0.014, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const buttShift = (strakeRow & 1) * 0.5;
      const buttU = (u * 2 + buttShift) % 1;
      const vWeld = Math.exp(-Math.pow(Math.min(buttU, 1 - buttU) / 0.010, 2));
      const weld = Math.max(hWeld, vWeld);
      const framePhase = (u * 8) % 1;
      const dish = -Math.pow(Math.sin(Math.PI * framePhase), 1.5) * 0.30;
      const iceRub = fbmPeriodic(u, v, 4, 38, 1907, 3) - 0.5;
      const plateVar = hash2Periodic(Math.floor((u * 2 + buttShift) % 2), strakeRow, 2, 4, 6508) - 0.5;
      const micro = fbmPeriodic(u, v, 24, 24, 2023, 3) - 0.5;
      const idx = y * HW + x;
      hullH[idx] = dish * 0.45 + weld * 0.65 + iceRub * 0.16 + micro * 0.12;
      const shade = clamp(246 + plateVar * 10 + dish * 10 - weld * 9 + iceRub * 10 + micro * 7, 210, 255);
      const p = idx * 4;
      hullAlb[p] = hullAlb[p + 1] = hullAlb[p + 2] = Math.round(shade);
      hullAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.36 + weld * 0.24 + Math.max(0, iceRub) * 0.36 + micro * 0.10) * 255), 75, 225);
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightToNormalRGBA(hullH, HW, HH, 4.2);

  // 2. deckNonSkid (256x256: gritty non-skid tread & welded deck-plate seams)
  const DW = 256;
  const deckH = new Float32Array(DW * DW);
  const deckAlb = new Uint8Array(DW * DW * 4);
  const deckRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const row = Math.floor(v * 4);
    const py = (v * 4) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(py, 1 - py) / 0.018, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const px = (u * 2 + (row & 1) * 0.5) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(px, 1 - px) / 0.014, 2));
      const seam = Math.max(hSeam, vSeam);
      const grit = hash2Periodic(x, y, DW, DW, 311) - 0.5;
      const scuff = fbmPeriodic(u, v, 8, 8, 419, 3) - 0.5;
      const idx = y * DW + x;
      deckH[idx] = seam * 0.45 + grit * 0.42 + scuff * 0.20;
      const shade = clamp(242 - seam * 20 + scuff * 26 + grit * 14, 190, 255);
      const p = idx * 4;
      deckAlb[p] = deckAlb[p + 1] = deckAlb[p + 2] = Math.round(shade);
      deckAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.78 + grit * 0.14 - seam * 0.06) * 255), 165, 248);
      deckRgh[p] = deckRgh[p + 1] = deckRgh[p + 2] = rVal;
      deckRgh[p + 3] = 255;
    }
  }
  const deckNorm = heightToNormalRGBA(deckH, DW, DW, 4.4);

  // 3. houseEnamel (256x256: marine gloss signal-red enamel subtle orange-peel & vertical panel seams)
  const houseH = new Float32Array(DW * DW);
  const houseAlb = new Uint8Array(DW * DW * 4);
  const houseRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const pSeamU = (u * 3) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(pSeamU, 1 - pSeamU) / 0.012, 2));
      const peel = fbmPeriodic(u, v, 32, 32, 911, 2) - 0.5;
      const streak = fbmPeriodic(u, v, 20, 3, 977, 3) - 0.5;
      const idx = y * DW + x;
      houseH[idx] = -vSeam * 0.35 + peel * 0.08;
      const shade = clamp(249 - vSeam * 10 + streak * 8 + peel * 4, 224, 255);
      const p = idx * 4;
      houseAlb[p] = houseAlb[p + 1] = houseAlb[p + 2] = Math.round(shade);
      houseAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.28 + Math.abs(streak) * 0.14 + vSeam * 0.16) * 255), 55, 165);
      houseRgh[p] = houseRgh[p + 1] = houseRgh[p + 2] = rVal;
      houseRgh[p + 3] = 255;
    }
  }
  const houseNorm = heightToNormalRGBA(houseH, DW, DW, 2.2);

  // 4. rubberFender (256x256: vulcanized laminated rubber ribs & tire tread texture)
  const rubH = new Float32Array(DW * DW);
  const rubAlb = new Uint8Array(DW * DW * 4);
  const rubRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const lam = Math.sin(u * Math.PI * 36);
      const tread = Math.sin((u * 14 + Math.sin(v * Math.PI * 6) * 0.2) * Math.PI * 2);
      const grit = hash2Periodic(x, y, DW, DW, 733) - 0.5;
      const idx = y * DW + x;
      rubH[idx] = lam * 0.55 + tread * 0.18 + grit * 0.15;
      const shade = clamp(220 + lam * 24 + tread * 12 + grit * 14, 155, 255);
      const p = idx * 4;
      rubAlb[p] = rubAlb[p + 1] = rubAlb[p + 2] = Math.round(shade);
      rubAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.86 + grit * 0.08) * 255), 195, 248);
      rubRgh[p] = rubRgh[p + 1] = rubRgh[p + 2] = rVal;
      rubRgh[p + 3] = 255;
    }
  }
  const rubNorm = heightToNormalRGBA(rubH, DW, DW, 5.2);

  CACHED_MN_PBR_BUFFERS = {
    hullSteel: { w: HW, h: HH, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    deckNonSkid: { w: DW, h: DW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    houseEnamel: { w: DW, h: DW, alb: houseAlb, norm: houseNorm, rgh: houseRgh },
    rubberFender: { w: DW, h: DW, alb: rubAlb, norm: rubNorm, rgh: rubRgh },
  };
  return CACHED_MN_PBR_BUFFERS;
}

function makeTiledDataTex(buf: Uint8Array, w: number, h: number, isSrgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(buf as unknown as BufferSource, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createMnPbrTextureSuite(): Record<keyof MnPbrBuffers, MnPbrMapSet> {
  const b = getMnPbrBuffers();
  const build = (s: MnPbrBufferSet): MnPbrMapSet => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false),
    roughness: makeTiledDataTex(s.rgh, s.w, s.h, false),
  });
  return {
    hullSteel: build(b.hullSteel),
    deckNonSkid: build(b.deckNonSkid),
    houseEnamel: build(b.houseEnamel),
    rubberFender: build(b.rubberFender),
  };
}

// -----------------------------------------------------------------------------
// Ship-Local Triplanar PBR Weathering Shader (onBeforeCompile)
// -----------------------------------------------------------------------------

type MnWeatherVariant = 'hull' | 'bottom' | 'house' | 'deck' | 'rubber';

const GLSL_MN_NOISE = /* glsl */ `
float mnHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float mnValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mnHash21(i), mnHash21(i + vec2(1.0, 0.0)), u.x),
    mix(mnHash21(i + vec2(0.0, 1.0)), mnHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float mnFbm3(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    sum += amp * mnValueNoise(p);
    p = rot * p * 2.03 + vec2(9.1, -6.3);
    amp *= 0.48;
  }
  return sum;
}
vec3 mnTriW(vec3 n) {
  vec3 aw = pow(max(abs(n), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}
float mnTriFbm(vec3 p, vec3 w, float freq) {
  return mnFbm3(p.zy * freq) * w.x
       + mnFbm3(p.xz * freq + vec2(11.3, -5.7)) * w.y
       + mnFbm3(p.xy * freq + vec2(-4.1, 15.6)) * w.z;
}
`;

function applyMnWeatherShader(
  mat: THREE.MeshStandardMaterial,
  variant: MnWeatherVariant,
  uWeathering: { value: number },
): THREE.MeshStandardMaterial {
  mat.userData.minnesotaWeatherShader = true;
  mat.customProgramCacheKey = () => `shipsim-minnesota-weather-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeathering = uWeathering;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aShipPos;
        attribute vec3 aShipNorm;
        varying vec3 vShipPos;
        varying vec3 vShipNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vShipPos = aShipPos;
        vShipNorm = aShipNorm;`,
      );

    const fragBody =
      variant === 'hull'
        ? /* glsl */ `
          float mnRough = 0.0;
          float wAmt = clamp(uWeathering, 0.0, 1.0);
          vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
          vec3 tw = mnTriW(tn);
          float vert = clamp(1.0 - abs(tn.y), 0.0, 1.0);
          vec3 col = diffuseColor.rgb;
          float mottle = mnTriFbm(vShipPos * vec3(0.7, 0.9, 0.45), tw, 0.45);
          col *= mix(0.92, 1.05, mottle * wAmt + 0.5 * (1.0 - wAmt));
          // Subtle river waterline scum & ice-scrape wear along sides
          float wlBand = exp(-pow((vShipPos.y - 0.16) / 0.34, 2.0)) * vert;
          float iceScuff = smoothstep(0.45, 0.85, mnFbm3(vec2(vShipPos.z * 0.9, vShipPos.y * 5.2))) * wlBand * wAmt;
          col = mix(col, vec3(0.32, 0.36, 0.33), iceScuff * 0.42);
          // Subtle dark tire rub patches below sheer line where hanging tires contact hull
          float tireZone = exp(-pow((vShipPos.y - 0.42) / 0.42, 2.0)) * vert;
          float tireWave = smoothstep(0.38, 0.85, abs(sin((vShipPos.z + 0.3) * 1.98)));
          float tireMark = tireZone * tireWave * 0.22 * wAmt;
          col = mix(col, vec3(0.07, 0.08, 0.07), tireMark);
          // Light rainwater & rust weep at scupper height
          float drip = smoothstep(0.62, 0.88, mnValueNoise(vec2(vShipPos.z * 2.8, vShipPos.y * 0.55))) * vert;
          col = mix(col, vec3(0.36, 0.18, 0.10), drip * wlBand * 0.24 * wAmt);
          diffuseColor.rgb = col;
          mnRough = iceScuff * 0.32 + tireMark * 0.38 + drip * 0.12 * wAmt;`
        : variant === 'bottom'
          ? /* glsl */ `
            float mnRough = 0.0;
            float wAmt = clamp(uWeathering, 0.0, 1.0);
            vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, -1.0, 0.0);
            vec3 tw = mnTriW(tn);
            float patchN = mnTriFbm(vShipPos, tw, 0.55);
            vec3 col = diffuseColor.rgb * mix(0.84, 1.06, patchN);
            float wet = (1.0 - smoothstep(-0.2, 0.18, vShipPos.y)) * 0.18;
            col *= (1.0 - wet);
            float iceWear = smoothstep(0.56, 0.86, mnFbm3(vec2(vShipPos.z * 1.1, vShipPos.y * 3.8))) * wAmt;
            col = mix(col, vec3(0.28, 0.16, 0.14), iceWear * 0.28);
            diffuseColor.rgb = col;
            mnRough = -wet * 0.6 + iceWear * 0.25;`
          : variant === 'house'
            ? /* glsl */ `
              float mnRough = 0.0;
              float wAmt = clamp(uWeathering, 0.0, 1.0);
              vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
              vec3 tw = mnTriW(tn);
              float vert = clamp(1.0 - abs(tn.y), 0.0, 1.0);
              vec3 col = diffuseColor.rgb;
              float mottle = mnTriFbm(vShipPos, tw, 0.65);
              col *= mix(0.95, 1.04, mottle);
              float eave = (1.0 - smoothstep(0.0, 0.35, 4.66 - vShipPos.y)) * step(0.0, 4.66 - vShipPos.y) * vert;
              float grime = eave * 0.18 * wAmt;
              col = mix(col, col * vec3(0.68, 0.62, 0.60), grime);
              diffuseColor.rgb = col;
              mnRough = grime * 0.28 + (1.0 - mottle) * 0.08 * wAmt;`
            : variant === 'deck'
              ? /* glsl */ `
                float mnRough = 0.0;
                float wAmt = clamp(uWeathering, 0.0, 1.0);
                vec3 col = diffuseColor.rgb;
                float scuff = mnFbm3(vShipPos.xz * 0.72 + vec2(3.1, -2.7));
                float rust = smoothstep(0.66, 0.88, scuff) * wAmt;
                col *= mix(0.88, 1.06, mnFbm3(vShipPos.xz * 1.4));
                col = mix(col, vec3(0.42, 0.24, 0.17), rust * 0.26);
                diffuseColor.rgb = col;
                mnRough = rust * 0.18;`
              : /* glsl */ `
                float mnRough = 0.0;
                float wAmt = clamp(uWeathering, 0.0, 1.0);
                vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
                vec3 tw = mnTriW(tn);
                float wear = mnTriFbm(vShipPos, tw, 1.4);
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.22, 0.21), smoothstep(0.48, 0.82, wear) * 0.32 * wAmt);
                mnRough = wear * 0.10 * wAmt;`;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShipPos;
        varying vec3 vShipNorm;
        uniform float uWeathering;
        ${GLSL_MN_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${fragBody}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + mnRough, 0.18, 0.96);`,
      );
  };
  return mat;
}

function bakeShipSpaceAttributes(root: THREE.Object3D, hs: MnHullScaler): void {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const invSB = 1 / hs.sB;
  const invSD = 1 / hs.sD;
  const invSL = 1 / hs.sL;
  const seen = new Set<THREE.BufferGeometry>();
  const rel = new THREE.Matrix4();
  const normMat = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!mats.some((mt) => mt && mt.userData?.minnesotaWeatherShader === true)) return;
    if (seen.has(mesh.geometry)) mesh.geometry = mesh.geometry.clone();
    seen.add(mesh.geometry);

    const geo = mesh.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const normAttr = geo.getAttribute('normal');
    rel.multiplyMatrices(invRoot, mesh.matrixWorld);
    normMat.getNormalMatrix(rel);

    const count = posAttr.count;
    const shipPos = new Float32Array(count * 3);
    const shipNorm = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(rel);
      shipPos[i * 3] = v.x * invSB;
      shipPos[i * 3 + 1] = v.y * invSD;
      shipPos[i * 3 + 2] = v.z * invSL;
      if (normAttr) {
        n.fromBufferAttribute(normAttr, i).applyMatrix3(normMat);
        n.x *= hs.sB;
        n.y *= hs.sD;
        n.z *= hs.sL;
        if (n.lengthSq() > 1e-10) n.normalize();
        else n.set(0, 1, 0);
      } else {
        n.set(0, 1, 0);
      }
      shipNorm[i * 3] = n.x;
      shipNorm[i * 3 + 1] = n.y;
      shipNorm[i * 3 + 2] = n.z;
    }
    geo.setAttribute('aShipPos', new THREE.BufferAttribute(shipPos, 3));
    geo.setAttribute('aShipNorm', new THREE.BufferAttribute(shipNorm, 3));
  });
}

// -----------------------------------------------------------------------------
// CanvasTexture Decal Builders (safe in headless Node.js / Vitest)
// -----------------------------------------------------------------------------

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finishDecalMat(canvas: HTMLCanvasElement, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardMaterial {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.08,
    roughness: 0.42,
    metalness: 0.05,
    side,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeTextDecal(
  lines: Array<{ text: string; sizePx: number; yFrac: number; weight?: string; letterSpacing?: string }>,
  w: number,
  h: number,
  color = '#f4f7f5',
  align: CanvasTextAlign = 'center',
): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(w, h);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const tx = align === 'left' ? 16 : align === 'right' ? w - 16 : w * 0.5;
  for (const ln of lines) {
    ctx.font = `${ln.weight ?? '700'} ${ln.sizePx}px "Helvetica Neue", Arial, sans-serif`;
    ctx.fillText(ln.text, tx, ln.yFrac * h);
  }
  return finishDecalMat(c);
}

/** Draws the iconic Great Lakes Towing white galloping "Workhorse" emblem. */
function makeWorkhorseDecal(faceRight: boolean): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(512, 256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 256);
  ctx.save();
  if (!faceRight) {
    ctx.translate(512, 0);
    ctx.scale(-1, 1);
  }
  ctx.fillStyle = '#f3f6f4';
  ctx.beginPath();
  // Iconic outstretched galloping silhouette matching real Minnesota photos (imgp2180, imgp6441, imgp8666).
  ctx.moveTo(426, 70); // nose tip
  ctx.lineTo(444, 82); // muzzle
  ctx.quadraticCurveTo(432, 95, 412, 96); // jaw
  ctx.quadraticCurveTo(384, 106, 355, 118); // throat
  ctx.quadraticCurveTo(334, 128, 326, 146); // chest front
  // Extended front right leg (reaching far forward)
  ctx.quadraticCurveTo(372, 160, 412, 178);
  ctx.lineTo(436, 198);
  ctx.lineTo(425, 206);
  ctx.quadraticCurveTo(395, 186, 366, 177);
  ctx.quadraticCurveTo(332, 167, 304, 160);
  // Second front leg bent down & forward
  ctx.lineTo(328, 195);
  ctx.lineTo(318, 224);
  ctx.lineTo(304, 223);
  ctx.quadraticCurveTo(308, 198, 286, 165);
  // Belly
  ctx.quadraticCurveTo(234, 174, 174, 164);
  // Hind legs kicking sharply backward
  ctx.quadraticCurveTo(150, 184, 122, 210);
  ctx.lineTo(94, 234);
  ctx.lineTo(80, 226);
  ctx.quadraticCurveTo(116, 192, 145, 168);
  ctx.quadraticCurveTo(132, 162, 122, 154);
  ctx.lineTo(86, 182);
  ctx.lineTo(66, 190);
  ctx.lineTo(62, 176);
  ctx.quadraticCurveTo(106, 148, 128, 124);
  // Flowing tail fanning out behind
  ctx.quadraticCurveTo(96, 112, 46, 134);
  ctx.quadraticCurveTo(64, 108, 106, 100);
  ctx.quadraticCurveTo(72, 92, 34, 106);
  ctx.quadraticCurveTo(62, 82, 116, 84);
  // Croup / back / withers
  ctx.quadraticCurveTo(148, 76, 192, 90);
  ctx.quadraticCurveTo(246, 98, 294, 82);
  // Arched neck & windswept mane
  ctx.quadraticCurveTo(322, 64, 348, 56);
  ctx.lineTo(334, 46);
  ctx.quadraticCurveTo(364, 48, 384, 58);
  // Ears & forehead
  ctx.lineTo(395, 44);
  ctx.lineTo(405, 58);
  ctx.lineTo(416, 48);
  ctx.lineTo(415, 62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  return finishDecalMat(c);
}

/** Draws the blocky white Great Lakes Towing "G" emblem seen on both aft red casings. */
function makeGTugLogoDecal(): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(256, 256);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = '#f3f6f4';
  // Chamfered bold geometric "G" matching imgp4736, imgp8666, imgp9024.
  ctx.beginPath();
  ctx.moveTo(222, 34);
  ctx.lineTo(68, 34);
  ctx.lineTo(34, 68);
  ctx.lineTo(34, 188);
  ctx.lineTo(68, 222);
  ctx.lineTo(222, 222);
  ctx.lineTo(222, 114);
  ctx.lineTo(132, 114);
  ctx.lineTo(132, 146);
  ctx.lineTo(186, 146);
  ctx.lineTo(186, 186);
  ctx.lineTo(80, 186);
  ctx.lineTo(70, 176);
  ctx.lineTo(70, 80);
  ctx.lineTo(80, 70);
  ctx.lineTo(222, 70);
  ctx.closePath();
  ctx.fill();
  return finishDecalMat(c);
}

/** Draws the 13-stripe U.S. Ensign flag. */
function makeUsFlagMat(): THREE.MeshStandardMaterial {
  const c = makeCanvas(256, 140);
  if (!c) {
    return new THREE.MeshStandardMaterial({ color: '#b22234', roughness: 0.85, side: THREE.DoubleSide });
  }
  const ctx = c.getContext('2d')!;
  const sh = 140 / 13;
  for (let i = 0; i < 13; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#b22234' : '#f4f4f2';
    ctx.fillRect(0, i * sh, 256, sh + 0.5);
  }
  ctx.fillStyle = '#203668';
  ctx.fillRect(0, 0, 102, sh * 7);
  ctx.fillStyle = '#f4f4f2';
  for (let r = 0; r < 5; r++) {
    for (let k = 0; k < 6; k++) {
      ctx.beginPath();
      ctx.arc(10 + k * 16.2, 8 + r * 14.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, side: THREE.DoubleSide });
}

/** Draws the dark-navy Great Lakes Towing "G" house flag (swallowtail burgee). */
function makeGTugHouseFlagMat(): THREE.MeshStandardMaterial {
  const c = makeCanvas(256, 140);
  if (!c) {
    return new THREE.MeshStandardMaterial({ color: '#1b2b4a', roughness: 0.85, side: THREE.DoubleSide });
  }
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 140);
  ctx.fillStyle = '#1b2a47';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(256, 22);
  ctx.lineTo(192, 70);
  ctx.lineTo(256, 118);
  ctx.lineTo(0, 140);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#eef2f5';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(128, 36);
  ctx.lineTo(44, 36);
  ctx.lineTo(36, 44);
  ctx.lineTo(36, 96);
  ctx.lineTo(44, 104);
  ctx.lineTo(128, 104);
  ctx.lineTo(128, 68);
  ctx.lineTo(86, 68);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.1, roughness: 0.82, side: THREE.DoubleSide });
}

// -----------------------------------------------------------------------------
// Hull, Bulwark, White Sheer Stripe & Deck Builders (Strictly Split at z = 0)
// -----------------------------------------------------------------------------

function buildHullBandMesh(
  hs: MnHullScaler,
  zStart: number,
  zEnd: number,
  yLoFn: (z: number) => number,
  yHiFn: (z: number) => number,
  mat: THREE.Material,
  nZ = 34,
  nV = 8,
  closeBottom = false,
): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const zArr: number[] = [];
  for (let i = 0; i <= nZ; i++) {
    const f = i / nZ;
    // Cluster vertices gently near curved bow/stern ends.
    zArr.push(lerp(zStart, zEnd, f));
  }

  for (const side of [-1, 1] as const) {
    const base = pos.length / 3;
    for (let i = 0; i < zArr.length; i++) {
      const z = zArr[i]!;
      const yLo = yLoFn(z);
      const yHi = Math.max(yLo, yHiFn(z));
      for (let j = 0; j <= nV; j++) {
        const fv = j / nV;
        const y = lerp(yLo, yHi, fv);
        const x = hs.hullHalfXAt(z, y);
        pos.push(side * x, y, z);
        uvs.push((z + 10) / 6.0, (y + 3.0) / 4.0);
      }
    }
    const stride = nV + 1;
    for (let i = 0; i < zArr.length - 1; i++) {
      for (let j = 0; j < nV; j++) {
        const a = base + i * stride + j;
        const b = a + 1;
        const c = base + (i + 1) * stride + j;
        const d = c + 1;
        if (side > 0) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
  }

  if (closeBottom) {
    const base = pos.length / 3;
    for (let i = 0; i < zArr.length; i++) {
      const z = zArr[i]!;
      const yLo = yLoFn(z);
      const x = hs.hullHalfXAt(z, yLo + 0.01);
      pos.push(-x, yLo, z, x, yLo, z);
      uvs.push(-x / 4.0, (z + 10) / 4.0, x / 4.0, (z + 10) / 4.0);
    }
    for (let i = 0; i < zArr.length - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds the crisp white sheer stripe ribbon hugging the hull knuckle just above deckY. */
function buildSheerStripe(
  hs: MnHullScaler,
  zStart: number,
  zEnd: number,
  mat: THREE.Material,
  nZ = 40,
): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const thick = 0.056 * hs.sB;

  for (const side of [-1, 1] as const) {
    const base = pos.length / 3;
    for (let i = 0; i <= nZ; i++) {
      const z = lerp(zStart, zEnd, i / nZ);
      const dy = hs.deckYAt(z);
      const pb = hs.planformHalfB(z);
      const hLo = -0.08 * hs.sD;
      const hHi = 0.16 * hs.sD;
      const xLo = pb + thick;
      const xHi = pb + thick - hs.tumblehomeAt(hHi) * smooth01(pb / 0.6);
      pos.push(side * xLo, dy + hLo, z, side * xHi, dy + hHi, z);
      uvs.push((z + 10) / 6.0, 0, (z + 10) / 6.0, 1);
    }
    for (let i = 0; i < nZ; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = base + (i + 1) * 2;
      const d = c + 1;
      if (side > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds inward-tumblehome green bulwark (outer face, inner face, rounded top cap rail). */
function buildBulwarkSection(
  hs: MnHullScaler,
  zStart: number,
  zEnd: number,
  greenMat: THREE.Material,
  capMat: THREE.Material,
  nZ = 42,
): THREE.Group {
  const g = new THREE.Group();
  const wallThick = 0.16 * hs.sB;

  const buildFace = (inset: number, flip: boolean): THREE.Mesh => {
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (const side of [-1, 1] as const) {
      const base = pos.length / 3;
      for (let i = 0; i <= nZ; i++) {
        const z = lerp(zStart, zEnd, i / nZ);
        const dy = hs.deckYAt(z);
        const bh = hs.bulwarkHAt(z);
        const pb = hs.planformHalfB(z);
        const xBot = Math.max(0, pb - inset);
        const xTop = Math.max(0, pb - hs.tumblehomeAt(bh) - inset);
        pos.push(side * xBot, dy, z, side * xTop, dy + bh, z);
        uvs.push((z + 10) / 5.0, 0, (z + 10) / 5.0, bh / 3.0);
      }
      for (let i = 0; i < nZ; i++) {
        const a = base + i * 2;
        const b = a + 1;
        const c = base + (i + 1) * 2;
        const d = c + 1;
        const out = side > 0 ? !flip : flip;
        if (out) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, greenMat);
  };

  g.add(buildFace(0, false));
  g.add(buildFace(wallThick, true));

  // Thick 3D bulwark cap rail (eliminates coplanar z-fighting against outer/inner wall tops)
  const capH = 0.075 * hs.sD;
  const capOverhang = 0.045 * hs.sB;
  for (const side of [-1, 1] as const) {
    const cPos: number[] = [];
    const cUv: number[] = [];
    const cIdx: number[] = [];
    // 4-point cross-section around top edge: outer-bot, outer-top, inner-top, inner-bot
    for (let i = 0; i <= nZ; i++) {
      const z = lerp(zStart, zEnd, i / nZ);
      const dy = hs.deckYAt(z);
      const bh = hs.bulwarkHAt(z);
      const pb = hs.planformHalfB(z);
      const xOut = Math.max(0, pb - hs.tumblehomeAt(bh) + capOverhang);
      const xIn = Math.max(0, pb - hs.tumblehomeAt(bh) - wallThick - capOverhang * 0.7);
      const yB = dy + bh - 0.02 * hs.sD;
      const yT = dy + bh + capH - 0.02 * hs.sD;
      cPos.push(
        side * xOut, yB, z,
        side * xOut, yT, z,
        side * xIn, yT, z,
        side * xIn, yB, z,
      );
      const u = (z + 10) / 4.0;
      cUv.push(u, 0, u, 0.1, u, 0.25, u, 0.35);
    }
    for (let i = 0; i < nZ; i++) {
      const b0 = i * 4;
      const b1 = (i + 1) * 4;
      for (let k = 0; k < 3; k++) {
        const a = b0 + k;
        const b = b0 + k + 1;
        const c = b1 + k;
        const d = b1 + k + 1;
        if (side > 0) cIdx.push(a, b, c, b, d, c);
        else cIdx.push(a, c, b, b, c, d);
      }
    }
    const capGeo = new THREE.BufferGeometry();
    capGeo.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
    capGeo.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
    capGeo.setIndex(cIdx);
    capGeo.computeVertexNormals();
    g.add(new THREE.Mesh(capGeo, capMat));
  }

  return g;
}

/** Builds flat stern transom bulwark with the signature centerline towing saddle dip. */
function buildSternTransomBulwark(
  hs: MnHullScaler,
  greenMat: THREE.Material,
  capMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const zT = hs.transomZ - 0.08 * hs.sL;
  const dy = hs.deckYAt(zT);
  const fullH = hs.bulwarkHAt(zT);
  const halfW = hs.planformHalfB(zT - 0.35 * hs.sL) * 0.88;
  const nX = 24;
  const wallT = 0.16 * hs.sL;

  const hAtX = (x: number): number => {
    const ax = Math.abs(x) / hs.sB;
    if (ax < 1.65) {
      // Smooth dipped stern towing saddle across center (imgp4736, imgp8767, imgp9024).
      const u = ax / 1.65;
      return fullH - (0.34 * hs.sD) * (1 - u * u * (3 - 2 * u));
    }
    return fullH;
  };

  const buildSheet = (zOff: number, flip: boolean): THREE.Mesh => {
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= nX; i++) {
      const x = lerp(-halfW, halfW, i / nX);
      const h = hAtX(x);
      const zBot = zT + zOff;
      const zTop = zT + zOff - hs.tumblehomeAt(h) * 0.85;
      // Start green transom bulwark flush at top edge of white sheer stripe so zero triangles intersect.
      const yBase = dy + 0.16 * hs.sD;
      pos.push(x, yBase, zBot, x, dy + h, zTop);
      uvsPush(uv, x / 4.0, 0, x / 4.0, h / 3.0);
    }
    for (let i = 0; i < nX; i++) {
      const a = i * 2;
      if (!flip) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, greenMat);
  };
  g.add(buildSheet(0, false));
  g.add(buildSheet(-wallT, true));

  // Heavy cap rail strip following the transom dip
  const cPos: number[] = [];
  const cUv: number[] = [];
  const cIdx: number[] = [];
  for (let i = 0; i <= nX; i++) {
    const x = lerp(-halfW, halfW, i / nX);
    const h = hAtX(x);
    const zTop = zT - hs.tumblehomeAt(h) * 0.85;
    cPos.push(x, dy + h + 0.01, zTop + 0.05 * hs.sL, x, dy + h + 0.01, zTop - wallT - 0.05 * hs.sL);
    cUv.push(x / 3.0, 0, x / 3.0, 0.2);
  }
  for (let i = 0; i < nX; i++) {
    const a = i * 2;
    cIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const cg = new THREE.BufferGeometry();
  cg.setAttribute('position', new THREE.Float32BufferAttribute(cPos, 3));
  cg.setAttribute('uv', new THREE.Float32BufferAttribute(cUv, 2));
  cg.setIndex(cIdx);
  cg.computeVertexNormals();
  g.add(new THREE.Mesh(cg, capMat));
  return g;
}

function uvsPush(arr: number[], u0: number, v0: number, u1: number, v1: number): void {
  arr.push(u0, v0, u1, v1);
}

/** Builds horizontal steel working deck plate over [zStart, zEnd]. */
function buildMainDeckStrip(
  hs: MnHullScaler,
  zStart: number,
  zEnd: number,
  mat: THREE.Material,
  nZ = 34,
): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nZ; i++) {
    const z = lerp(zStart, zEnd, i / nZ);
    const dy = hs.deckYAt(z);
    const pb = Math.max(0, hs.planformHalfB(z) - 0.04 * hs.sB);
    pos.push(-pb, dy, z, pb, dy, z);
    uvs.push(-pb / 3.5, (z + 10) / 3.5, pb / 3.5, (z + 10) / 3.5);
  }
  for (let i = 0; i < nZ; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Fendering: 3-Tier Bow Block Push-Fender, Lower Skirt & 18 Hanging Tires
// -----------------------------------------------------------------------------

function buildBowPushFender(hs: MnHullScaler, rubberMat: THREE.Material, skirtMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const zBack = -4.25 * hs.sL;

  // Dense sample of the bow hull planform contour (starboard -> stem tip -> port),
  // then resample uniformly by TRUE ARC LENGTH so blocks pack tightly with zero nose gaps.
  const finePts: Array<{ x: number; z: number; s: number }> = [];
  const halfFine = 90;
  for (let i = 0; i <= halfFine * 2; i++) {
    let x: number;
    let z: number;
    if (i <= halfFine) {
      const u = i / halfFine; // 0 = stbd shoulder, 1 = stem tip
      // Smooth sine clustering near stem where dx/dz is steep
      const f = Math.sin(u * Math.PI * 0.5);
      z = lerp(zBack, hs.stemZ, f);
      x = hs.planformHalfB(z);
    } else {
      const u = (i - halfFine) / halfFine; // 0 = stem tip, 1 = port shoulder
      const f = Math.cos(u * Math.PI * 0.5);
      z = lerp(zBack, hs.stemZ, f);
      x = -hs.planformHalfB(z);
    }
    const prev = finePts[finePts.length - 1];
    const s = prev ? prev.s + Math.hypot(x - prev.x, z - prev.z) : 0;
    finePts.push({ x, z, s });
  }

  const totalLen = finePts[finePts.length - 1]!.s;
  const nArc = 38;
  const rawPts: Array<{ x: number; z: number }> = [];
  let ptr = 0;
  for (let i = 0; i <= nArc; i++) {
    const targetS = (i / nArc) * totalLen;
    while (ptr < finePts.length - 2 && finePts[ptr + 1]!.s < targetS) ptr++;
    const a = finePts[ptr]!;
    const b = finePts[ptr + 1]!;
    const t = b.s > a.s ? (targetS - a.s) / (b.s - a.s) : 0;
    rawPts.push({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) });
  }

  const arcPts: Array<{ x: number; z: number; nx: number; nz: number; dy: number }> = [];
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i]!;
    const p0 = rawPts[Math.max(0, i - 1)]!;
    const p1 = rawPts[Math.min(rawPts.length - 1, i + 1)]!;
    const tx = p1.x - p0.x;
    const tz = p1.z - p0.z;
    const len = Math.hypot(tx, tz) || 1;
    // Outward normal away from bow interior.
    const nx = -tz / len;
    const nz = tx / len;
    arcPts.push({ x: p.x, z: p.z, nx, nz, dy: hs.deckYAt(p.z) });
  }

  // 1. Lower laminated vertical rubber bow skirt (arc-length-matched so zero side tabs dangle).
  const skPos: number[] = [];
  const skUv: number[] = [];
  const skIdx: number[] = [];
  const skirtStartIdx = 3;
  const skirtEndIdx = arcPts.length - 4;
  for (let i = skirtStartIdx; i <= skirtEndIdx; i++) {
    const p = arcPts[i]!;
    const noseBoost = smooth01(clamp((-p.z - 5.2 * hs.sL) / (4.1 * hs.sL), 0, 1));
    const yBot = (0.10 + 0.03 * noseBoost) * hs.sD;
    const yTop = p.dy - 0.50 * hs.sD;
    const outBot = (0.12 + 0.14 * noseBoost) * hs.sB;
    const outTop = (0.20 + 0.24 * noseBoost) * hs.sB;
    skPos.push(
      p.x + p.nx * outBot, yBot, p.z + p.nz * outBot,
      p.x + p.nx * outTop, yTop, p.z + p.nz * outTop,
    );
    const u = (i - skirtStartIdx) / Math.max(1, skirtEndIdx - skirtStartIdx);
    skUv.push(u * 8.0, 0, u * 8.0, 1.0);
  }
  for (let i = 0; i < skirtEndIdx - skirtStartIdx; i++) {
    const a = i * 2;
    // Outward-facing CCW winding so the full laminated bow rubber skirt renders solid from ahead & sides.
    skIdx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const skGeo = new THREE.BufferGeometry();
  skGeo.setAttribute('position', new THREE.Float32BufferAttribute(skPos, 3));
  skGeo.setAttribute('uv', new THREE.Float32BufferAttribute(skUv, 2));
  skGeo.setIndex(skIdx);
  skGeo.computeVertexNormals();
  const skirtMesh = new THREE.Mesh(skGeo, skirtMat);
  g.add(skirtMesh);

  // 2. Heavy 3-tier stacked segmented rubber block push-fender packed edge-to-edge along arc length.
  const blockH = 0.24 * hs.sD;
  const segLen = totalLen / nArc;
  const blockW = segLen * 1.18; // generous overlap so curve exterior shows zero daylight seams
  const blockD = 0.44 * hs.sB;
  const bGeo = new THREE.BoxGeometry(blockW, blockH, blockD);
  applyWorldTriplanarUVs(bGeo, 0.8);
  const blockCount = (arcPts.length - 1) * 3;
  const blocks = new THREE.InstancedMesh(bGeo, rubberMat, blockCount);
  const dummy = new THREE.Object3D();
  let bi = 0;
  for (let tier = 0; tier < 3; tier++) {
    for (let i = 0; i < arcPts.length - 1; i++) {
      const p0 = arcPts[i]!;
      const p1 = arcPts[i + 1]!;
      const mx = (p0.x + p1.x) * 0.5;
      const mz = (p0.z + p1.z) * 0.5;
      const nx = (p0.nx + p1.nx) * 0.5;
      const nz = (p0.nz + p1.nz) * 0.5;
      const nLen = Math.hypot(nx, nz) || 1;
      const ux = nx / nLen;
      const uz = nz / nLen;
      const noseFactor = smooth01(clamp((-mz - 5.5 * hs.sL) / (3.8 * hs.sL), 0, 1));
      const protrude = lerp(0.10, 0.14, noseFactor) * hs.sB;
      const yBase = ((p0.dy + p1.dy) * 0.5) - 0.64 * hs.sD + tier * (blockH + 0.015 * hs.sD) + noseFactor * 0.04 * hs.sD;
      const fz = Math.min(-0.22 * hs.sL, mz + uz * protrude);
      dummy.position.set(mx + ux * protrude, yBase, fz);
      dummy.rotation.set(0, Math.atan2(ux, uz), 0);
      dummy.scale.set(1.0, 1.0, 1.0 + noseFactor * 0.18);
      dummy.updateMatrix();
      blocks.setMatrixAt(bi++, dummy.matrix);
    }
  }
  blocks.instanceMatrix.needsUpdate = true;
  g.add(blocks);

  return g;
}

/** Adds one hanging rubber torus tire + V-pair of galvanized steel hanger chains. */
function addHangingTire(
  parent: THREE.Group,
  hs: MnHullScaler,
  x: number,
  yCenter: number,
  z: number,
  outDirX: number,
  outDirZ: number,
  rubberMat: THREE.Material,
  chainMat: THREE.Material,
): void {
  const tireR = 0.37 * hs.sD;
  const tubeR = 0.145 * hs.sB;
  const tireGeo = new THREE.TorusGeometry(tireR, tubeR, 10, 18);
  applyWorldTriplanarUVs(tireGeo, 1.0);
  const tire = new THREE.Mesh(tireGeo, rubberMat);
  tire.position.set(x, yCenter, z);
  // Face the flat tire ring outward along (outDirX, 0, outDirZ).
  tire.rotation.y = Math.atan2(outDirX, outDirZ);
  parent.add(tire);

  // V-pair of bright galvanized chains anchored flush on the white sheer stripe.
  const dyTop = hs.deckYAt(z) + 0.04 * hs.sD;
  const tx = -outDirZ;
  const tz = outDirX;
  for (const s of [-1, 1] as const) {
    const pTire = new THREE.Vector3(
      x + tx * s * tireR * 0.54 - outDirX * 0.08 * hs.sB,
      yCenter + tireR * 0.70,
      z + tz * s * tireR * 0.54 - outDirZ * 0.08 * hs.sL,
    );
    const pAnchor = new THREE.Vector3(
      x + tx * s * tireR * 0.90 - outDirX * 0.22 * hs.sB,
      dyTop,
      z + tz * s * tireR * 0.90 - outDirZ * 0.22 * hs.sL,
    );
    parent.add(makeRod(pTire, pAnchor, 0.022 * hs.sB, chainMat, 5));
  }
}

// -----------------------------------------------------------------------------
// Underwater Propulsion: Twin Kort Nozzles, 3-Blade Kaplan Props, 45° Rudders
// -----------------------------------------------------------------------------

function buildKortNozzle(innerR: number, length: number, hullMat: THREE.Material, darkMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const outerR = innerR + 0.18;
  // CCW airfoil profile so LatheGeometry normals point strictly OUTWARD (solid from every angle).
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerR, -length * 0.5),
    new THREE.Vector2(innerR, length * 0.32),
    new THREE.Vector2(innerR + 0.03, length * 0.5),
    new THREE.Vector2(outerR - 0.03, length * 0.30),
    new THREE.Vector2(outerR + 0.02, 0.0),
    new THREE.Vector2(outerR, -length * 0.25),
    new THREE.Vector2(innerR + 0.04, -length * 0.35),
    new THREE.Vector2(innerR, -length * 0.5),
  ];
  const geo = new THREE.LatheGeometry(pts, 32);
  geo.rotateX(Math.PI / 2); // nozzle axis along +Z
  applyWorldTriplanarUVs(geo, 2.0);
  g.add(new THREE.Mesh(geo, hullMat));
  // Dark interior wear ring liner
  const liner = new THREE.Mesh(
    new THREE.CylinderGeometry(innerR - 0.008, innerR - 0.008, length * 0.72, 24, 1, true),
    darkMat,
  );
  liner.rotation.x = Math.PI / 2;
  g.add(liner);
  return g;
}

/** Builds a 3-bladed Kaplan fixed-pitch nozzle propeller (wide rounded tips). */
function buildKaplanPropeller(diameter: number, bronzeMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const r = diameter * 0.5;
  const hubR = r * 0.23;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(hubR * 0.85, hubR, r * 0.55, 16), bronzeMat);
  hub.rotation.x = Math.PI / 2;
  g.add(hub);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(hubR * 0.85, r * 0.36, 14), bronzeMat);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = r * 0.44;
  g.add(cone);

  // Kaplan blade shape: broad square-rounded outer tip matching Kort nozzle clearance.
  const bs = new THREE.Shape();
  bs.moveTo(-r * 0.08, 0);
  bs.quadraticCurveTo(-r * 0.24, r * 0.45, -r * 0.28, r * 0.82);
  bs.quadraticCurveTo(-r * 0.22, r * 0.99, 0, r * 0.99);
  bs.quadraticCurveTo(r * 0.26, r * 0.99, r * 0.30, r * 0.80);
  bs.quadraticCurveTo(r * 0.28, r * 0.42, r * 0.10, 0);
  bs.closePath();
  const bGeo = new THREE.ExtrudeGeometry(bs, { depth: r * 0.045, bevelEnabled: false, curveSegments: 8 });
  bGeo.translate(0, 0, -r * 0.022);

  for (let i = 0; i < 3; i++) {
    const holder = new THREE.Group();
    holder.rotation.z = (i * Math.PI * 2) / 3;
    const b = new THREE.Mesh(bGeo, bronzeMat);
    b.position.y = hubR * 0.42;
    b.rotation.y = 0.52;
    holder.add(b);
    g.add(holder);
  }
  return g;
}

/** Builds a streamlined double-plate rudder blade pivoting at origin (trailing edge +Z). */
function buildStreamlinedRudder(chord: number, span: number, mat: THREE.Material): THREE.Group {
  const pivot = new THREE.Group();
  const t = chord * 0.19;
  const s = new THREE.Shape();
  s.moveTo(-t * 0.35, -chord * 0.26);
  s.quadraticCurveTo(-t * 0.72, 0, -t * 0.16, chord * 0.74);
  s.lineTo(t * 0.16, chord * 0.74);
  s.quadraticCurveTo(t * 0.72, 0, t * 0.35, -chord * 0.26);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 10 });
  geo.rotateX(Math.PI / 2); // extrusion along -Y
  geo.translate(0, span * 0.5, 0);
  applyWorldTriplanarUVs(geo, 2.0);
  pivot.add(new THREE.Mesh(geo, mat));
  return pivot;
}

// -----------------------------------------------------------------------------
// Trapezoidal Superstructure Helper (Lower House & Reverse-Raked Wheelhouse)
// -----------------------------------------------------------------------------

interface WhCorner {
  x: number;
  z: number;
}

function octagonalFootprint(halfW: number, zFwd: number, zAft: number, chamferX: number, chamferZ: number): WhCorner[] {
  return [
    { x: -halfW + chamferX, z: zFwd },
    { x: halfW - chamferX, z: zFwd },
    { x: halfW, z: zFwd + chamferZ },
    { x: halfW, z: zAft },
    { x: -halfW, z: zAft },
    { x: -halfW, z: zFwd + chamferZ },
  ];
}

function buildLoftedRing(bot: WhCorner[], yBot: number, top: WhCorner[], yTop: number, mat: THREE.Material, closed = true): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const n = bot.length;
  for (let i = 0; i < n; i++) {
    const b = bot[i]!;
    const t = top[i]!;
    pos.push(b.x, yBot, b.z, t.x, yTop, t.z);
    uvs.push(i * 0.5, 0, i * 0.5, 1);
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const next = (i + 1) % n;
    const a = i * 2;
    const b = a + 1;
    const c = next * 2;
    const d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, 3.0);
  return new THREE.Mesh(geo, mat);
}

/** Builds a chamfered flat cap polygon from an octagonal footprint (always aligned to z coords). */
function buildCapPoly(pts: WhCorner[], y: number, mat: THREE.Material, faceUp: boolean): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0]!.x, -pts[0]!.z);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i]!.x, -pts[i]!.z);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  // Always rotate -PI/2 so shape +Y (= -z) maps cleanly back to -Z (bow)!
  geo.rotateX(-Math.PI / 2);
  if (!faceUp) {
    const index = geo.getIndex();
    if (index) {
      const arr = index.array as Uint16Array | Uint32Array;
      for (let i = 0; i < arr.length; i += 3) {
        const tmp = arr[i + 1]!;
        arr[i + 1] = arr[i + 2]!;
        arr[i + 2] = tmp;
      }
      index.needsUpdate = true;
    }
    geo.computeVertexNormals();
  }
  geo.translate(0, y, 0);
  applyWorldTriplanarUVs(geo, 3.0, 0, y, 0);
  return new THREE.Mesh(geo, mat);
}

/** Builds a crisp window frame (silver outer frame + inset semi-transparent dark marine glass) on a 3D quad. */
function buildFramedWindow(
  pBL: THREE.Vector3,
  pBR: THREE.Vector3,
  pTR: THREE.Vector3,
  pTL: THREE.Vector3,
  frameMat: THREE.Material,
  glassMat: THREE.Material,
  frameThick = 0.068,
): THREE.Group {
  const g = new THREE.Group();
  const uDir = pBR.clone().sub(pBL);
  const uLen = uDir.length();
  uDir.normalize();
  const vDir = pTL.clone().sub(pBL);
  const vLen = vDir.length();
  vDir.normalize();
  const normal = new THREE.Vector3().crossVectors(uDir, vDir).normalize();

  // Glass quad slightly recessed inward
  const gPts = [
    pBL.clone().addScaledVector(normal, -0.015),
    pBR.clone().addScaledVector(normal, -0.015),
    pTR.clone().addScaledVector(normal, -0.015),
    pTL.clone().addScaledVector(normal, -0.015),
  ];
  const gGeo = new THREE.BufferGeometry();
  const gPos = new Float32Array([
    gPts[0]!.x, gPts[0]!.y, gPts[0]!.z,
    gPts[1]!.x, gPts[1]!.y, gPts[1]!.z,
    gPts[2]!.x, gPts[2]!.y, gPts[2]!.z,
    gPts[3]!.x, gPts[3]!.y, gPts[3]!.z,
  ]);
  gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3));
  gGeo.setIndex([0, 1, 2, 0, 2, 3]);
  gGeo.computeVertexNormals();
  g.add(new THREE.Mesh(gGeo, glassMat));

  // Four crisp anodized silver perimeter frame rails
  const r = frameThick * 0.5;
  const fOff = normal.clone().multiplyScalar(0.022);
  g.add(makeRod(pBL.clone().add(fOff), pBR.clone().add(fOff), r, frameMat, 6));
  g.add(makeRod(pTL.clone().add(fOff), pTR.clone().add(fOff), r, frameMat, 6));
  g.add(makeRod(pBL.clone().add(fOff), pTL.clone().add(fOff), r, frameMat, 6));
  g.add(makeRod(pBR.clone().add(fOff), pTR.clone().add(fOff), r, frameMat, 6));
  // Subtle rounded inner corner gusset accent if big window
  if (uLen > 0.6 && vLen > 0.6) {
    const inner = [
      pBL.clone().addScaledVector(uDir, frameThick * 0.6).addScaledVector(vDir, frameThick * 0.6).add(fOff),
      pBR.clone().addScaledVector(uDir, -frameThick * 0.6).addScaledVector(vDir, frameThick * 0.6).add(fOff),
      pTR.clone().addScaledVector(uDir, -frameThick * 0.6).addScaledVector(vDir, -frameThick * 0.6).add(fOff),
      pTL.clone().addScaledVector(uDir, frameThick * 0.6).addScaledVector(vDir, -frameThick * 0.6).add(fOff),
    ];
    for (let i = 0; i < 4; i++) {
      g.add(makeRod(inner[i]!, inner[(i + 1) % 4]!, r * 0.55, frameMat, 4));
    }
  }
  return g;
}

/** Builds a thick structural wall strut/mullion panel quad between 4 points. */
function makeQuadPanel(
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
  d: THREE.Vector3,
  mat: THREE.Material,
): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    a.x, a.y, a.z,
    b.x, b.y, b.z,
    c.x, c.y, c.z,
    d.x, d.y, d.z,
  ], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, 3.0);
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Main Vessel Factory
// -----------------------------------------------------------------------------

export function createTugMinnesota(options: TugMinnesotaOptions = {}): THREE.Group {
  const L = options.length ?? MINNESOTA_SPECS.loa;
  const B = options.beam ?? MINNESOTA_SPECS.beamOverall;
  const D = options.depth ?? MINNESOTA_SPECS.depthTotal;
  const T = options.draft ?? MINNESOTA_SPECS.draft;
  const sL = L / MINNESOTA_SPECS.loa;
  const sB = B / MINNESOTA_SPECS.beamOverall;
  const sD = (D - T + MINNESOTA_SPECS.draft) / MINNESOTA_SPECS.depthTotal;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const palette: TugMinnesotaPalette = { ...DEFAULT_PALETTE, ...options.colors };
  const initialWeathering = clamp01(options.weathering ?? 0.42);
  const hs = createHullScaler(sL, sB, sD);

  const root = new THREE.Group();
  root.name = 'TugMinnesota';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'TugMinnesotaFore';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'TugMinnesotaAft';
  root.add(foreGroup, aftGroup);

  const uWeathering = { value: initialWeathering };
  const pbr = createMnPbrTextureSuite();

  // Core PBR Materials (weatheredPbrMats tracks materials scaled by setWeathering)
  const weatheredPbrMats: Array<{ mat: THREE.MeshStandardMaterial; rMin: number; rMax: number; nMin: number; nMax: number }> = [];
  const registerWeathered = (mat: THREE.MeshStandardMaterial, rMin: number, rMax: number, nMin: number, nMax: number) => {
    weatheredPbrMats.push({ mat, rMin, rMax, nMin, nMax });
    return mat;
  };

  const mHullGreen = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.hullGreen,
        map: pbr.hullSteel.albedo,
        normalMap: pbr.hullSteel.normal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: pbr.hullSteel.roughness,
        roughness: 0.44,
        metalness: 0.14,
      }),
      'hull',
      uWeathering,
    ),
    0.34,
    0.66,
    0.35,
    0.95,
  );
  const mBulwarkCap = new THREE.MeshStandardMaterial({
    color: palette.bulwarkCapGreen,
    roughness: 0.42,
    metalness: 0.22,
  });
  const mBottomRed = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.bottomRed,
        map: pbr.hullSteel.albedo,
        normalMap: pbr.hullSteel.normal,
        normalScale: new THREE.Vector2(0.60, 0.60),
        roughnessMap: pbr.hullSteel.roughness,
        roughness: 0.58,
        metalness: 0.12,
        side: THREE.DoubleSide,
      }),
      'bottom',
      uWeathering,
    ),
    0.44,
    0.78,
    0.40,
    0.98,
  );
  const mSheerWhite = new THREE.MeshStandardMaterial({
    color: palette.sheerWhite,
    roughness: 0.34,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const mDeckGray = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.deckGray,
        map: pbr.deckNonSkid.albedo,
        normalMap: pbr.deckNonSkid.normal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: pbr.deckNonSkid.roughness,
        roughness: 0.80,
        metalness: 0.12,
      }),
      'deck',
      uWeathering,
    ),
    0.68,
    0.94,
    0.55,
    1.10,
  );
  const mHouseRed = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.houseRed,
        map: pbr.houseEnamel.albedo,
        normalMap: pbr.houseEnamel.normal,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughnessMap: pbr.houseEnamel.roughness,
        roughness: 0.32,
        metalness: 0.16,
      }),
      'house',
      uWeathering,
    ),
    0.22,
    0.54,
    0.18,
    0.55,
  );
  const mRubber = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.rubberBlack,
        map: pbr.rubberFender.albedo,
        normalMap: pbr.rubberFender.normal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.rubberFender.roughness,
        roughness: 0.88,
        metalness: 0.04,
      }),
      'rubber',
      uWeathering,
    ),
    0.78,
    0.96,
    0.60,
    1.15,
  );
  const mRubberSkirt = registerWeathered(
    applyMnWeatherShader(
      new THREE.MeshStandardMaterial({
        color: palette.rubberBlack,
        map: pbr.rubberFender.albedo,
        normalMap: pbr.rubberFender.normal,
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: pbr.rubberFender.roughness,
        roughness: 0.88,
        metalness: 0.04,
        side: THREE.DoubleSide,
      }),
      'rubber',
      uWeathering,
    ),
    0.78,
    0.96,
    0.60,
    1.15,
  );

  const mSilverFrame = new THREE.MeshStandardMaterial({ color: palette.windowFrameSilver, roughness: 0.28, metalness: 0.72 });
  const mGlass = new THREE.MeshStandardMaterial({
    color: palette.glassDark,
    roughness: 0.08,
    metalness: 0.42,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
  });
  const mHardwareGray = new THREE.MeshStandardMaterial({ color: palette.hardwareGray, roughness: 0.42, metalness: 0.38 });
  const mCapRed = new THREE.MeshStandardMaterial({ color: palette.capRed, roughness: 0.32, metalness: 0.12 });
  const mLadderBlack = new THREE.MeshStandardMaterial({ color: palette.ladderBlack, roughness: 0.50, metalness: 0.45 });
  const mSafetyOrange = new THREE.MeshStandardMaterial({ color: palette.safetyOrange, roughness: 0.42, metalness: 0.06 });
  const mChain = new THREE.MeshStandardMaterial({ color: palette.chainSteel, roughness: 0.35, metalness: 0.78 });
  const mHvacWhite = new THREE.MeshStandardMaterial({ color: palette.hvacWhite, roughness: 0.38, metalness: 0.10 });
  const mMastGray = new THREE.MeshStandardMaterial({ color: palette.mastGray, roughness: 0.36, metalness: 0.48 });
  const mBronze = new THREE.MeshStandardMaterial({ color: palette.bronze, roughness: 0.28, metalness: 0.86 });
  const mDarkSteel = new THREE.MeshStandardMaterial({ color: palette.darkSteel, roughness: 0.62, metalness: 0.52 });
  const mScupperVoid = new THREE.MeshBasicMaterial({ color: '#0d1012' });
  const mRopeOrange = new THREE.MeshStandardMaterial({ color: '#de6b2b', roughness: 0.90, metalness: 0.0 });
  const mRopeLight = new THREE.MeshStandardMaterial({ color: '#8ab0a8', roughness: 0.90, metalness: 0.0 });
  const mSconceGlow = new THREE.MeshStandardMaterial({ color: '#fff3d2', emissive: '#ffcf7a', emissiveIntensity: 0.85, roughness: 0.2 });

  // ---------------------------------------------------------------------------
  // 1. Hull, Anti-Fouling Bottom, White Sheer Stripe, Bulwarks & Main Deck
  //    Strictly split at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0)
  // ---------------------------------------------------------------------------
  for (const [grp, z0, z1] of [
    [foreGroup, hs.stemZ, 0],
    [aftGroup, 0, hs.transomZ],
  ] as const) {
    // Brick-red underwater bottom hull
    grp.add(buildHullBandMesh(hs, z0, z1, (z) => hs.bottomYAt(z), (z) => hs.wlPaintYAt(z), mBottomRed, 32, 8, true));
    // Forest-green hull topsides from waterline up to main deck sheer edge
    grp.add(buildHullBandMesh(hs, z0, z1, (z) => hs.wlPaintYAt(z), (z) => hs.deckYAt(z), mHullGreen, 32, 6, false));
    // Working gray steel main deck
    grp.add(buildMainDeckStrip(hs, z0, z1, mDeckGray, 30));
    // Inward-tumblehome green bulwark (outer wall, inner wall, cap rail)
    grp.add(buildBulwarkSection(hs, z0, z1, mHullGreen, mBulwarkCap, 34));
    // Continuous bright white sheer stripe hugging the deck-edge knuckle
    grp.add(buildSheerStripe(hs, z0, z1, mSheerWhite, 34));
  }

  // Close stern transom dipped towing bulwark (hull/bottom/sheer stripe wrap cleanly around curved quarter to x=0)
  {
    aftGroup.add(buildSternTransomBulwark(hs, mHullGreen, mBulwarkCap));

    // Twin round recessed wet-exhaust ports & cooling discharge ports on stern transom
    for (const sx of [-1.45, 1.45]) {
      const exPipe = makeCyl(0.14 * hs.sB, 0.14 * hs.sB, 0.14 * hs.sL, mScupperVoid, sx * hs.sB, 0.12 * hs.sD, hs.transomZ - 0.02 * hs.sL, 12);
      exPipe.rotation.x = Math.PI / 2;
      aftGroup.add(exPipe);
      const exRing = makeCyl(0.175 * hs.sB, 0.175 * hs.sB, 0.05 * hs.sL, mDarkSteel, sx * hs.sB, 0.12 * hs.sD, hs.transomZ + 0.01 * hs.sL, 12);
      exRing.rotation.x = Math.PI / 2;
      aftGroup.add(exRing);
    }
    // Small oval quarter fairlead chock near stern transom corners (imgp4736, imgp9024)
    for (const sx of [-1, 1] as const) {
      const chockZ = 7.65 * hs.sL;
      const chockY = hs.deckYAt(chockZ) + 0.10 * hs.sD;
      const chockX = sx * (hs.planformHalfB(chockZ) + 0.015 * hs.sB);
      aftGroup.add(makeBox(0.08 * hs.sB, 0.22 * hs.sD, 0.42 * hs.sL, mScupperVoid, chockX, chockY - 0.10 * hs.sD, chockZ, 1));
    }
  }

  // Freeing ports (scuppers) recessed neatly along lower green bulwark just above white sheer stripe
  for (const side of [-1, 1] as const) {
    for (const sz of [-3.30, -1.60, 1.25, 3.05, 4.75, 6.45]) {
      const z = sz * hs.sL;
      const dy = hs.deckYAt(z);
      const x = side * (hs.planformHalfB(z) - hs.tumblehomeAt(0.28 * hs.sD) + 0.01 * hs.sB);
      const target = z < 0 ? foreGroup : aftGroup;
      const slot = makeBox(0.04 * hs.sB, 0.13 * hs.sD, 0.48 * hs.sL, mScupperVoid, x, dy + 0.22 * hs.sD, z, 1);
      slot.rotation.z = side * 0.29;
      target.add(slot);
    }
    // Interior bulwark stiffener ribs / knees around working deck
    for (const sz of [-6.8, -5.2, -3.5, -1.8, 0.8, 2.2, 3.6, 5.0, 6.4, 7.8]) {
      const z = sz * hs.sL;
      const dy = hs.deckYAt(z);
      const bh = hs.bulwarkHAt(z);
      const pb = hs.planformHalfB(z);
      const target = z < 0 ? foreGroup : aftGroup;
      const xMid = side * (pb - 0.34 * hs.sB);
      target.add(makeBox(0.24 * hs.sB, bh * 0.90, 0.07 * hs.sL, mHullGreen, xMid, dy, z, 1.5));
    }
  }

  // Flush bolted gray engine-room access hatch plates on aft working deck
  for (const hx of [-1.45, 1.45]) {
    aftGroup.add(makeBox(1.45 * hs.sB, 0.08 * hs.sD, 2.15 * hs.sL, mHardwareGray, hx * hs.sB, hs.deckYAt(4.3 * hs.sL), 4.35 * hs.sL, 2));
  }

  // Recessed Fernstrum Gridcooler keel-cooling grates on underwater hull sides (from GA drawings)
  for (const side of [-1, 1] as const) {
    for (const [grp, gz0, gz1] of [[foreGroup, -3.0, -0.1], [aftGroup, 0.1, 3.4]] as const) {
      const zMid = (gz0 + gz1) * 0.5 * hs.sL;
      const yMid = -1.78 * hs.sD;
      const xSide = side * (hs.hullHalfXAt(zMid, yMid) + 0.02 * hs.sB);
      grp.add(makeBox(0.06 * hs.sB, 0.48 * hs.sD, (gz1 - gz0) * hs.sL, mDarkSteel, xSide, yMid - 0.24 * hs.sD, zMid, 1.5));
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Heavy 3-Tier Bow Push-Fender, Lower Laminated Skirt & 18 Hanging Tires
  // ---------------------------------------------------------------------------
  foreGroup.add(buildBowPushFender(hs, mRubber, mRubberSkirt));

  // 8 side hanging tires per side (exact match to imgp8666 & imgp4736) + 2 stern corner tires.
  const sideTireStations = [-3.55, -2.20, -0.85, 0.55, 2.15, 3.90, 5.75, 7.65];
  for (const side of [-1, 1] as const) {
    for (const sz of sideTireStations) {
      const z = sz * hs.sL;
      const pb = hs.planformHalfB(z);
      const pbPrev = hs.planformHalfB(z - 0.25 * hs.sL);
      const pbNext = hs.planformHalfB(z + 0.25 * hs.sL);
      const slope = (pbNext - pbPrev) / (0.5 * hs.sL);
      const nx = side;
      const nz = -side * slope * side;
      const nLen = Math.hypot(nx, nz) || 1;
      const ox = nx / nLen;
      const oz = nz / nLen;
      const dy = hs.deckYAt(z);
      const target = z < 0 ? foreGroup : aftGroup;
      addHangingTire(
        target,
        hs,
        side * (pb + 0.145 * hs.sB),
        dy - 0.54 * hs.sD,
        z,
        ox,
        oz,
        mRubber,
        mChain,
      );
    }
    // Stern transom corner wrapping tire (imgp4736, imgp8666, imgp9024)
    const cz = 9.28 * hs.sL;
    const cx = side * (hs.planformHalfB(cz) + 0.08 * hs.sB);
    addHangingTire(
      aftGroup,
      hs,
      cx,
      hs.deckYAt(cz) - 0.52 * hs.sD,
      cz + 0.14 * hs.sL,
      side * 0.58,
      0.81,
      mRubber,
      mChain,
    );
  }

  // ---------------------------------------------------------------------------
  // 3. Underwater Propulsion: Skeg, Solepiece, Twin Kort Nozzles, Kaplan Props, 45° Rudders
  // ---------------------------------------------------------------------------
  const propellers: THREE.Group[] = [];
  const kortNozzles: THREE.Group[] = [];
  const rudders: THREE.Object3D[] = [];
  {
    const skegTopY = -1.25 * hs.sD;
    const skegBotY = MINNESOTA_SPECS.keelY * hs.sD; // -2.95 m
    // Heavy welded centerline skeg dropping smoothly aft to solepiece
    aftGroup.add(makeBox(0.32 * hs.sB, skegTopY - skegBotY, 5.45 * hs.sL, mBottomRed, 0, skegBotY, 5.65 * hs.sL, 2.5));
    // Horizontal steel solepiece cross-beam supporting both Kort nozzles & rudder pintles
    aftGroup.add(makeBox(4.35 * hs.sB, 0.16 * hs.sD, 1.95 * hs.sL, mBottomRed, 0, skegBotY, 7.45 * hs.sL, 2.5));

    const yOffsets = options.driveYOffsets && options.driveYOffsets.length === 2
      ? options.driveYOffsets
      : [-MINNESOTA_SPECS.nozzleOffsetX * hs.sB, MINNESOTA_SPECS.nozzleOffsetX * hs.sB];
    const nozzleZ = MINNESOTA_SPECS.nozzleZ * hs.sL;
    const nozzleY = MINNESOTA_SPECS.nozzleY * hs.sD;
    const propDia = MINNESOTA_SPECS.propDiameter * Math.min(hs.sB, hs.sD);
    const innerR = (MINNESOTA_SPECS.nozzleInnerDia * 0.5) * Math.min(hs.sB, hs.sD);

    for (let i = 0; i < yOffsets.length; i++) {
      const px = yOffsets[i]!;
      // Kort nozzle
      const nozzle = buildKortNozzle(innerR, 0.92 * hs.sL, mBottomRed, mDarkSteel);
      nozzle.position.set(px, nozzleY, nozzleZ);
      aftGroup.add(nozzle);
      kortNozzles.push(nozzle);
      // Nozzle top weld headbox anchored to hull bottom
      aftGroup.add(makeBox(0.42 * hs.sB, 0.55 * hs.sD, 0.68 * hs.sL, mBottomRed, px, nozzleY + innerR, nozzleZ, 1.5));

      // Angled propeller shaft + strut from engine room stern tube into Kaplan hub
      const shaftStart = new THREE.Vector3(px * 0.92, -1.60 * hs.sD, 3.8 * hs.sL);
      const shaftEnd = new THREE.Vector3(px, nozzleY, nozzleZ + 0.08 * hs.sL);
      aftGroup.add(makeRod(shaftStart, shaftEnd, 0.095 * hs.sB, mDarkSteel, 12));
      // A-bracket bearing strut
      aftGroup.add(makeRod(
        new THREE.Vector3(px - 0.36 * hs.sB, hs.bottomYAt(5.9 * hs.sL) + 0.08 * hs.sD, 5.95 * hs.sL),
        new THREE.Vector3(px, lerp(shaftStart.y, shaftEnd.y, 0.72), 6.05 * hs.sL),
        0.048 * hs.sB,
        mBottomRed,
        8,
      ));
      aftGroup.add(makeRod(
        new THREE.Vector3(px + 0.36 * hs.sB, hs.bottomYAt(5.9 * hs.sL) + 0.08 * hs.sD, 5.95 * hs.sL),
        new THREE.Vector3(px, lerp(shaftStart.y, shaftEnd.y, 0.72), 6.05 * hs.sL),
        0.048 * hs.sB,
        mBottomRed,
        8,
      ));

      // 3-bladed Kaplan bronze propeller inside nozzle
      const prop = buildKaplanPropeller(propDia, mBronze);
      prop.position.set(px, nozzleY, nozzleZ);
      aftGroup.add(prop);
      propellers.push(prop);

      // Streamlined double-plate rudder directly aft of nozzle
      const rudder = buildStreamlinedRudder(MINNESOTA_SPECS.rudderChord * hs.sL, MINNESOTA_SPECS.rudderSpan * hs.sD, mBottomRed);
      rudder.position.set(px, skegBotY + 0.16 * hs.sD + (MINNESOTA_SPECS.rudderSpan * hs.sD) * 0.5, MINNESOTA_SPECS.rudderZ * hs.sL);
      aftGroup.add(rudder);
      rudders.push(rudder);
      // Rudder stock column entering hull
      aftGroup.add(makeCyl(0.11 * hs.sB, 0.11 * hs.sB, 0.85 * hs.sD, mBottomRed, px, skegBotY + 0.16 * hs.sD + MINNESOTA_SPECS.rudderSpan * hs.sD + 0.32 * hs.sD, MINNESOTA_SPECS.rudderZ * hs.sL, 12));
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Signal-Red Deckhouse, Twin Aft Exhaust Casings & Panoramic Wheelhouse
  // ---------------------------------------------------------------------------
  const houseBaseY = 1.04 * hs.sD; // seated flush into main deck camber
  const sillY = 3.45 * hs.sD; // wheelhouse window sill
  const eaveY = 4.65 * hs.sD; // wheelhouse window eaves
  const roofY = 4.98 * hs.sD; // flat non-skid wheelhouse roof

  // 4a. Lower red deckhouse trunk (strictly in foreGroup: z ∈ [-4.45, -0.02])
  const lowBot = octagonalFootprint(2.30 * hs.sB, -4.45 * hs.sL, -0.02 * hs.sL, 0.62 * hs.sB, 0.62 * hs.sL);
  const lowTop = octagonalFootprint(2.08 * hs.sB, -4.22 * hs.sL, -0.02 * hs.sL, 0.58 * hs.sB, 0.58 * hs.sL);
  const mWhFloor = new THREE.MeshStandardMaterial({ color: '#2c3339', roughness: 0.85, metalness: 0.1 });
  foreGroup.add(buildLoftedRing(lowBot, houseBaseY, lowTop, sillY, mHouseRed, true));
  foreGroup.add(buildCapPoly(lowTop, sillY, mWhFloor, true));

  // Forward low red deckhouse vent/access trunk (imgp4697, imgp6441) + twin gray vents with red caps
  foreGroup.add(makeBox(2.45 * hs.sB, 1.32 * hs.sD, 0.95 * hs.sL, mHouseRed, 0, houseBaseY, -4.88 * hs.sL, 2));
  foreGroup.add(makeBox(2.55 * hs.sB, 0.10 * hs.sD, 1.02 * hs.sL, mHouseRed, 0, houseBaseY + 1.32 * hs.sD, -4.88 * hs.sL, 2));
  for (const side of [-1, 1] as const) {
    // Twin vertical gray deck vent pipes just outboard of forward trunk (imgp4697, imgp2180)
    const vx = side * 1.98 * hs.sB;
    foreGroup.add(makeCyl(0.115 * hs.sB, 0.115 * hs.sB, 1.15 * hs.sD, mHardwareGray, vx, hs.deckYAt(-4.65 * hs.sL) + 0.58 * hs.sD, -4.65 * hs.sL, 12));
    foreGroup.add(makeCyl(0.125 * hs.sB, 0.125 * hs.sB, 0.10 * hs.sD, mCapRed, vx, hs.deckYAt(-4.65 * hs.sL) + 1.18 * hs.sD, -4.65 * hs.sL, 12));
    // Secondary forward bow vent pipes just aft of bow push-bitt
    const vx2 = side * 2.48 * hs.sB;
    foreGroup.add(makeCyl(0.09 * hs.sB, 0.09 * hs.sB, 0.92 * hs.sD, mHardwareGray, vx2, hs.deckYAt(-5.45 * hs.sL) + 0.46 * hs.sD, -5.45 * hs.sL, 10));
    foreGroup.add(makeCyl(0.10 * hs.sB, 0.10 * hs.sB, 0.08 * hs.sD, mCapRed, vx2, hs.deckYAt(-5.45 * hs.sL) + 0.94 * hs.sD, -5.45 * hs.sL, 10));

    // Warm hooded white/black deck sconce lights on lower red deckhouse walls (imgp2180, imgp8666)
    foreGroup.add(makeBox(0.14 * hs.sB, 0.22 * hs.sD, 0.18 * hs.sL, mSconceGlow, side * 2.22 * hs.sB, 2.48 * hs.sD, -1.72 * hs.sL, 1));
    foreGroup.add(makeBox(0.16 * hs.sB, 0.06 * hs.sD, 0.22 * hs.sL, mLadderBlack, side * 2.22 * hs.sB, 2.68 * hs.sD, -1.72 * hs.sL, 1));
  }

  // Black horizontal steel handrail on STARBOARD lower red deckhouse (imgp4697, imgp4736)
  {
    const rx = 2.34 * hs.sB;
    foreGroup.add(makeRod(new THREE.Vector3(rx, 2.15 * hs.sD, -3.95 * hs.sL), new THREE.Vector3(rx, 2.15 * hs.sD, -1.10 * hs.sL), 0.03 * hs.sB, mLadderBlack, 6));
    for (const rz of [-3.95, -2.55, -1.10]) {
      foreGroup.add(makeRod(new THREE.Vector3(2.14 * hs.sB, 2.15 * hs.sD, rz * hs.sL), new THREE.Vector3(rx, 2.15 * hs.sD, rz * hs.sL), 0.025 * hs.sB, mLadderBlack, 6));
    }
  }

  // Black steel vertical roof-access ladder on PORT SIDE ONLY (imgp2180, imgp6441, imgp9024)
  {
    const lx = -2.38 * hs.sB;
    const lz0 = -0.78 * hs.sL;
    const lz1 = -0.34 * hs.sL;
    for (const lz of [lz0, lz1]) {
      foreGroup.add(makeRod(new THREE.Vector3(lx, houseBaseY + 0.1 * hs.sD, lz), new THREE.Vector3(lx + 0.28 * hs.sB, roofY + 0.85 * hs.sD, lz), 0.028 * hs.sB, mLadderBlack, 6));
      // Curved top grab rail loop onto roof
      foreGroup.add(makeRod(new THREE.Vector3(lx + 0.28 * hs.sB, roofY + 0.85 * hs.sD, lz), new THREE.Vector3(lx + 0.68 * hs.sB, roofY + 0.85 * hs.sD, lz), 0.028 * hs.sB, mLadderBlack, 6));
      foreGroup.add(makeRod(new THREE.Vector3(lx + 0.68 * hs.sB, roofY + 0.85 * hs.sD, lz), new THREE.Vector3(lx + 0.68 * hs.sB, roofY, lz), 0.028 * hs.sB, mLadderBlack, 6));
    }
    const nRungs = 11;
    for (let k = 1; k <= nRungs; k++) {
      const f = k / (nRungs + 1);
      const rx = lerp(lx, lx + 0.28 * hs.sB, f);
      const ry = lerp(houseBaseY + 0.15 * hs.sD, roofY + 0.72 * hs.sD, f);
      foreGroup.add(makeRod(new THREE.Vector3(rx, ry, lz0), new THREE.Vector3(rx, ry, lz1), 0.020 * hs.sB, mLadderBlack, 5));
    }
  }

  // 4b. Twin red aft exhaust/intake casings (split cleanly at z = 0!)
  //     Forward collar z ∈ [-0.36, 0.0] in foreGroup; main aft body z ∈ [0.0, 1.02] in aftGroup.
  for (const side of [-1, 1] as const) {
    const cx = side * 1.62 * hs.sB;
    const cw = 1.08 * hs.sB;
    const ch = 2.38 * hs.sD; // deck -> y ≈ 3.42 m
    // Forward slice strictly inside foreGroup
    foreGroup.add(makeBox(cw, ch, 0.36 * hs.sL, mHouseRed, cx, houseBaseY, -0.18 * hs.sL, 2.5));
    // Aft casing strictly inside aftGroup
    aftGroup.add(makeBox(cw, ch, 1.02 * hs.sL, mHouseRed, cx, houseBaseY, 0.51 * hs.sL, 2.5));
    // Gently sloped cap on top of aft casing
    aftGroup.add(makeBox(cw + 0.06 * hs.sB, 0.10 * hs.sD, 1.04 * hs.sL, mHouseRed, cx, houseBaseY + ch, 0.51 * hs.sL, 2.0));
    // Twin dark exhaust pipe stubs tucked cleanly on casing roof
    aftGroup.add(makeCyl(0.14 * hs.sB, 0.14 * hs.sB, 0.35 * hs.sD, mDarkSteel, cx, houseBaseY + ch + 0.24 * hs.sD, 0.60 * hs.sL, 12));

    // Silver anodized horizontal louver intake grille on aft face of each casing (imgp4736, imgp8767, imgp9024)
    const grZ = 1.035 * hs.sL;
    aftGroup.add(makeBox(cw * 0.72, 1.38 * hs.sD, 0.06 * hs.sL, mScupperVoid, cx, houseBaseY + 0.72 * hs.sD, grZ, 1));
    aftGroup.add(makeBox(cw * 0.76, 0.06 * hs.sD, 0.08 * hs.sL, mSilverFrame, cx, houseBaseY + 0.72 * hs.sD, grZ, 1));
    aftGroup.add(makeBox(cw * 0.76, 0.06 * hs.sD, 0.08 * hs.sL, mSilverFrame, cx, houseBaseY + 2.06 * hs.sD, grZ, 1));
    for (let k = 0; k < 10; k++) {
      const ly = houseBaseY + (0.82 + k * 0.125) * hs.sD;
      aftGroup.add(makeBox(cw * 0.70, 0.036 * hs.sD, 0.075 * hs.sL, mSilverFrame, cx, ly, grZ + 0.01 * hs.sL, 1));
    }

    // Bright safety-orange circular lifebuoy with white reflective bands mounted below the white G!
    const buoyGeo = new THREE.TorusGeometry(0.32 * hs.sD, 0.078 * hs.sB, 10, 20);
    const buoy = new THREE.Mesh(buoyGeo, mSafetyOrange);
    buoy.rotation.y = Math.PI / 2;
    buoy.position.set(side * (1.62 + 0.56) * hs.sB, 1.72 * hs.sD, 0.52 * hs.sL);
    aftGroup.add(buoy);
    for (const ang of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.32 * hs.sD, 0.082 * hs.sB, 8, 6, 0.25), mSheerWhite);
      band.rotation.y = Math.PI / 2;
      band.rotation.z = ang;
      band.position.copy(buoy.position);
      aftGroup.add(band);
    }
  }

  // Central aft watertight Dutch doorway tucked between twin casings (facing +Z, inside aftGroup)
  {
    const doorZ = 0.04 * hs.sL;
    aftGroup.add(makeBox(1.12 * hs.sB, 2.05 * hs.sD, 0.12 * hs.sL, mHouseRed, 0, houseBaseY, doorZ, 2));
    aftGroup.add(makeBox(0.84 * hs.sB, 1.82 * hs.sD, 0.09 * hs.sL, mSilverFrame, 0, houseBaseY + 0.12 * hs.sD, doorZ + 0.05 * hs.sL, 1.5));
    aftGroup.add(makeBox(0.36 * hs.sB, 0.36 * hs.sD, 0.11 * hs.sL, mGlass, 0, houseBaseY + 1.32 * hs.sD, doorZ + 0.06 * hs.sL, 1));
    // White cylindrical 6-person liferaft canister cradled behind starboard-center casing (imgp4736)
    const lr = makeCyl(0.30 * hs.sB, 0.30 * hs.sB, 0.92 * hs.sL, mHvacWhite, 1.05 * hs.sB, hs.deckYAt(1.38 * hs.sL) + 0.42 * hs.sD, 1.38 * hs.sL, 14);
    lr.rotation.z = Math.PI / 2;
    aftGroup.add(lr);
    aftGroup.add(makeBox(0.96 * hs.sB, 0.14 * hs.sD, 0.48 * hs.sL, mDarkSteel, 1.05 * hs.sB, hs.deckYAt(1.38 * hs.sL), 1.38 * hs.sL, 1));
  }

  // 4c. Panoramic Reverse-Raked Damen Wheelhouse (strictly foreGroup: z ∈ [-4.48, -0.10])
  const whBot = octagonalFootprint(1.94 * hs.sB, -4.22 * hs.sL, -0.35 * hs.sL, 0.56 * hs.sB, 0.56 * hs.sL);
  const whTop = octagonalFootprint(2.22 * hs.sB, -4.48 * hs.sL, -0.10 * hs.sL, 0.64 * hs.sB, 0.64 * hs.sL);
  const whRoof = octagonalFootprint(1.88 * hs.sB, -4.08 * hs.sL, -0.26 * hs.sL, 0.52 * hs.sB, 0.52 * hs.sL);

  const pB = whBot.map((c) => new THREE.Vector3(c.x, sillY, c.z));
  const pT = whTop.map((c) => new THREE.Vector3(c.x, eaveY, c.z));
  const pR = whRoof.map((c) => new THREE.Vector3(c.x, roofY, c.z));

  // Corner red structural mullions around the panoramic window belt
  for (let i = 0; i < 6; i++) {
    foreGroup.add(makeRod(pB[i]!, pT[i]!, 0.068 * hs.sB, mHouseRed, 8));
  }
  // Upper window eave red drip band & sloped chamfered brow up to flat roof
  foreGroup.add(buildLoftedRing(whTop, eaveY, whRoof, roofY, mHouseRed, true));
  foreGroup.add(buildCapPoly(whRoof, roofY, mDeckGray, true));
  foreGroup.add(buildCapPoly(whTop, eaveY + 0.01, mHardwareGray, false)); // acoustic interior ceiling

  // Helper to linearly interpolate along an edge of the octagonal wheelhouse
  const eLerp = (a: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 => a.clone().lerp(b, t);

  // Forward Windshield: 2 wide windows split by central red structural post + black pantograph wipers
  {
    const midB = eLerp(pB[0]!, pB[1]!, 0.5);
    const midT = eLerp(pT[0]!, pT[1]!, 0.5);
    foreGroup.add(makeRod(midB, midT, 0.072 * hs.sB, mHouseRed, 8));
    // Port forward window
    foreGroup.add(buildFramedWindow(
      eLerp(pB[0]!, midB, 0.08).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(pB[0]!, midB, 0.94).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(pT[0]!, midT, 0.94).add(new THREE.Vector3(0, -0.05, 0)),
      eLerp(pT[0]!, midT, 0.08).add(new THREE.Vector3(0, -0.05, 0)),
      mSilverFrame,
      mGlass,
    ));
    // Starboard forward window
    foreGroup.add(buildFramedWindow(
      eLerp(midB, pB[1]!, 0.06).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(midB, pB[1]!, 0.92).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(midT, pT[1]!, 0.92).add(new THREE.Vector3(0, -0.05, 0)),
      eLerp(midT, pT[1]!, 0.06).add(new THREE.Vector3(0, -0.05, 0)),
      mSilverFrame,
      mGlass,
    ));
    // Black windshield wipers
    for (const f of [0.28, 0.72]) {
      const wb = eLerp(pB[0]!, pB[1]!, f).add(new THREE.Vector3(0, 0.14, -0.06));
      const wt = eLerp(pT[0]!, pT[1]!, f).add(new THREE.Vector3(0.08, -0.22, -0.08));
      foreGroup.add(makeRod(wb, wt, 0.018 * hs.sB, mLadderBlack, 5));
    }
    // 2 angled forward skylight windows set into sloped red roof brow (imgp4697, imgp6441, imgp2711)
    const midTE = eLerp(pT[0]!, pT[1]!, 0.5);
    const midRE = eLerp(pR[0]!, pR[1]!, 0.5);
    for (const [aT, bT, aR, bR] of [
      [pT[0]!, midTE, pR[0]!, midRE],
      [midTE, pT[1]!, midRE, pR[1]!],
    ] as const) {
      foreGroup.add(buildFramedWindow(
        eLerp(eLerp(aT, aR, 0.18), eLerp(bT, bR, 0.18), 0.12),
        eLerp(eLerp(aT, aR, 0.18), eLerp(bT, bR, 0.18), 0.88),
        eLerp(eLerp(aT, aR, 0.84), eLerp(bT, bR, 0.84), 0.88),
        eLerp(eLerp(aT, aR, 0.84), eLerp(bT, bR, 0.84), 0.12),
        mSilverFrame,
        mGlass,
        0.045,
      ));
    }
  }

  // Forward 45° Quarter Windows + Skylights (starboard edge 1->2, port edge 5->0)
  for (const [iA, iB] of [[1, 2], [5, 0]] as const) {
    foreGroup.add(buildFramedWindow(
      eLerp(pB[iA]!, pB[iB]!, 0.12).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(pB[iA]!, pB[iB]!, 0.88).add(new THREE.Vector3(0, 0.06, 0)),
      eLerp(pT[iA]!, pT[iB]!, 0.88).add(new THREE.Vector3(0, -0.05, 0)),
      eLerp(pT[iA]!, pT[iB]!, 0.12).add(new THREE.Vector3(0, -0.05, 0)),
      mSilverFrame,
      mGlass,
    ));
    // Quarter skylight pane
    foreGroup.add(buildFramedWindow(
      eLerp(eLerp(pT[iA]!, pR[iA]!, 0.22), eLerp(pT[iB]!, pR[iB]!, 0.22), 0.18),
      eLerp(eLerp(pT[iA]!, pR[iA]!, 0.22), eLerp(pT[iB]!, pR[iB]!, 0.22), 0.82),
      eLerp(eLerp(pT[iA]!, pR[iA]!, 0.82), eLerp(pT[iB]!, pR[iB]!, 0.82), 0.82),
      eLerp(eLerp(pT[iA]!, pR[iA]!, 0.82), eLerp(pT[iB]!, pR[iB]!, 0.82), 0.18),
      mSilverFrame,
      mGlass,
      0.042,
    ));
  }

  // Side Windows: 2 large framed panes per side (starboard edge 2->3, port edge 4->5)
  for (const [iA, iB] of [[2, 3], [4, 5]] as const) {
    const midB = eLerp(pB[iA]!, pB[iB]!, 0.5);
    const midT = eLerp(pT[iA]!, pT[iB]!, 0.5);
    foreGroup.add(makeRod(midB, midT, 0.072 * hs.sB, mHouseRed, 8));
    // Red aft-quarter solid strip panel behind aftmost window (matching imgp8666 & imgp9024)
    const pSplitB = eLerp(midB, pB[iB]!, 0.88);
    const pSplitT = eLerp(midT, pT[iB]!, 0.88);
    foreGroup.add(makeQuadPanel(pSplitB, pB[iB]!, pT[iB]!, pSplitT, mHouseRed));
    for (const [aB, bB, aT, bT] of [
      [pB[iA]!, midB, pT[iA]!, midT],
      [midB, pSplitB, midT, pSplitT],
    ] as const) {
      foreGroup.add(buildFramedWindow(
        eLerp(aB, bB, 0.07).add(new THREE.Vector3(0, 0.06, 0)),
        eLerp(aB, bB, 0.93).add(new THREE.Vector3(0, 0.06, 0)),
        eLerp(aT, bT, 0.93).add(new THREE.Vector3(0, -0.05, 0)),
        eLerp(aT, bT, 0.07).add(new THREE.Vector3(0, -0.05, 0)),
        mSilverFrame,
        mGlass,
      ));
    }
  }

  // Aft Wheelhouse Windows: 3 tall panes overlooking working deck & H-bitt (edge 3->4)
  {
    const fPts = [0.0, 0.34, 0.66, 1.0];
    for (let k = 1; k < 3; k++) {
      foreGroup.add(makeRod(eLerp(pB[3]!, pB[4]!, fPts[k]!), eLerp(pT[3]!, pT[4]!, fPts[k]!), 0.068 * hs.sB, mHouseRed, 8));
    }
    for (let k = 0; k < 3; k++) {
      const f0 = fPts[k]! + 0.04;
      const f1 = fPts[k + 1]! - 0.04;
      foreGroup.add(buildFramedWindow(
        eLerp(pB[3]!, pB[4]!, f0).add(new THREE.Vector3(0, 0.06, 0)),
        eLerp(pB[3]!, pB[4]!, f1).add(new THREE.Vector3(0, 0.06, 0)),
        eLerp(pT[3]!, pT[4]!, f1).add(new THREE.Vector3(0, -0.05, 0)),
        eLerp(pT[3]!, pT[4]!, f0).add(new THREE.Vector3(0, -0.05, 0)),
        mSilverFrame,
        mGlass,
      ));
    }
  }

  // Visible Wheelhouse Interior: dark deck sole, wrap-around helm console, glowing MFDs & captain's chair
  {
    const mConsole = new THREE.MeshStandardMaterial({ color: '#384048', roughness: 0.72, metalness: 0.25 });
    const mMfd = new THREE.MeshStandardMaterial({ color: '#1b6d5e', emissive: '#2ea890', emissiveIntensity: 0.65, roughness: 0.2 });
    foreGroup.add(makeBox(3.1 * hs.sB, 0.56 * hs.sD, 0.78 * hs.sL, mConsole, 0, sillY - 0.35 * hs.sD, -3.65 * hs.sL, 2));
    // Glowing MFD radar/ECDIS screens
    foreGroup.add(makeBox(0.36 * hs.sB, 0.24 * hs.sD, 0.05 * hs.sL, mMfd, -0.45 * hs.sB, sillY + 0.22 * hs.sD, -3.62 * hs.sL, 1));
    foreGroup.add(makeBox(0.36 * hs.sB, 0.24 * hs.sD, 0.05 * hs.sL, mMfd, 0.45 * hs.sB, sillY + 0.22 * hs.sD, -3.62 * hs.sL, 1));
    // Captain's helm seat
    foreGroup.add(makeCyl(0.10 * hs.sB, 0.14 * hs.sB, 0.52 * hs.sD, mLadderBlack, 0, sillY + 0.04 * hs.sD, -2.55 * hs.sL, 10));
    foreGroup.add(makeBox(0.54 * hs.sB, 0.12 * hs.sD, 0.52 * hs.sL, mLadderBlack, 0, sillY + 0.30 * hs.sD, -2.55 * hs.sL, 1));
    foreGroup.add(makeBox(0.52 * hs.sB, 0.72 * hs.sD, 0.12 * hs.sL, mLadderBlack, 0, sillY + 0.42 * hs.sD, -2.32 * hs.sL, 1));
    // Twin brass/chrome throttle levers
    for (const tx of [-0.14, 0.14]) {
      foreGroup.add(makeRod(new THREE.Vector3(tx * hs.sB, sillY + 0.20 * hs.sD, -3.35 * hs.sL), new THREE.Vector3(tx * hs.sB, sillY + 0.42 * hs.sD, -3.38 * hs.sL), 0.022 * hs.sB, mChain, 6));
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Wheelhouse Roof Equipment: Fujitsu HVAC, Furuno Radar, Searchlight, Folding Mast & Dual Flags
  // ---------------------------------------------------------------------------
  const primaryRadar = new THREE.Group();
  const mastFlags: THREE.Group[] = [];
  let searchlightOrigin = new THREE.Vector3(-0.22 * hs.sB, roofY + 0.52 * hs.sD, -3.45 * hs.sL);
  let whistleOrigin = new THREE.Vector3(0.45 * hs.sB, roofY + 0.28 * hs.sD, -3.82 * hs.sL);
  {
    // White Fujitsu split-system HVAC outdoor condenser box on starboard-aft roof (imgp4697, imgp4736, imgp8666)
    const acX = 0.62 * hs.sB;
    const acZ = -1.92 * hs.sL;
    foreGroup.add(makeBox(0.40 * hs.sB, 1.06 * hs.sD, 0.88 * hs.sL, mHvacWhite, acX, roofY + 0.08 * hs.sD, acZ, 1.5));
    // Dark fan circle facing port with protective steel grille rings + louver grille facing starboard
    const fanMesh = makeCyl(0.32 * hs.sD, 0.32 * hs.sD, 0.04 * hs.sB, mDarkSteel, acX - 0.205 * hs.sB, roofY + 0.62 * hs.sD, acZ, 18);
    fanMesh.rotation.z = Math.PI / 2;
    foreGroup.add(fanMesh);
    for (const rr of [0.11, 0.21, 0.31]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(rr * hs.sD, 0.012 * hs.sB, 6, 18), mHardwareGray);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(acX - 0.23 * hs.sB, roofY + 0.62 * hs.sD, acZ);
      foreGroup.add(ring);
    }
    for (const bar of [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
      const spoke = makeBox(0.016 * hs.sB, 0.62 * hs.sD, 0.018 * hs.sL, mHardwareGray, acX - 0.23 * hs.sB, roofY + 0.31 * hs.sD, acZ, 1);
      spoke.rotation.x = bar;
      foreGroup.add(spoke);
    }
    foreGroup.add(makeBox(0.03 * hs.sB, 0.78 * hs.sD, 0.66 * hs.sL, mHardwareGray, acX + 0.205 * hs.sB, roofY + 0.22 * hs.sD, acZ, 1));
    // Steel roof mounting skid feet
    foreGroup.add(makeBox(0.44 * hs.sB, 0.08 * hs.sD, 0.92 * hs.sL, mDarkSteel, acX, roofY, acZ, 1));

    // White Furuno open-array radar pedestal + rotating scanner bar (forward-center roof)
    const radZ = -2.68 * hs.sL;
    foreGroup.add(makeCyl(0.07 * hs.sB, 0.11 * hs.sB, 0.98 * hs.sD, mHvacWhite, 0, roofY + 0.49 * hs.sD, radZ, 12));
    primaryRadar.position.set(0, roofY + 1.18 * hs.sD, radZ);
    primaryRadar.add(makeBox(0.28 * hs.sB, 0.22 * hs.sD, 0.28 * hs.sL, mHvacWhite, 0, -0.22 * hs.sD, 0, 1));
    const arrayBar = makeBox(1.28 * hs.sB, 0.12 * hs.sD, 0.16 * hs.sL, mHvacWhite, 0, 0, 0, 1);
    primaryRadar.add(arrayBar);
    const furunoMat = makeTextDecal([{ text: 'FURUNO', sizePx: 44, yFrac: 0.54, weight: '700' }], 256, 48, '#164b9a');
    if (furunoMat) {
      for (const fz of [-0.086, 0.086]) {
        const lbl = new THREE.Mesh(new THREE.PlaneGeometry(0.68 * hs.sB, 0.095 * hs.sD), furunoMat);
        lbl.position.set(0, 0.06 * hs.sD, fz * hs.sL);
        if (fz < 0) lbl.rotation.y = Math.PI;
        primaryRadar.add(lbl);
      }
    }
    foreGroup.add(primaryRadar);

    // White roof searchlight (Den Haan / Carlisle & Finch) forward-port of radar (imgp2180, imgp4697, imgp6441)
    searchlightOrigin = new THREE.Vector3(-0.22 * hs.sB, roofY + 0.54 * hs.sD, -3.45 * hs.sL);
    foreGroup.add(makeCyl(0.055 * hs.sB, 0.08 * hs.sB, 0.36 * hs.sD, mHvacWhite, searchlightOrigin.x, roofY + 0.18 * hs.sD, searchlightOrigin.z, 10));
    const slDrum = makeCyl(0.18 * hs.sD, 0.16 * hs.sD, 0.34 * hs.sL, mHvacWhite, searchlightOrigin.x, searchlightOrigin.y, searchlightOrigin.z, 16);
    slDrum.rotation.x = Math.PI / 2;
    foreGroup.add(slDrum);
    const slLens = makeCyl(0.145 * hs.sD, 0.145 * hs.sD, 0.03 * hs.sL, mSconceGlow, searchlightOrigin.x, searchlightOrigin.y, searchlightOrigin.z - 0.175 * hs.sL, 16);
    slLens.rotation.x = Math.PI / 2;
    foreGroup.add(slLens);

    // Dual chrome air horns on forward brow + dual black LED floodlight pods
    whistleOrigin = new THREE.Vector3(0.55 * hs.sB, roofY + 0.18 * hs.sD, -3.86 * hs.sL);
    for (const hx of [0.46, 0.64]) {
      const horn = makeCyl(0.04 * hs.sD, 0.08 * hs.sD, 0.42 * hs.sL, mChain, hx * hs.sB, roofY + 0.16 * hs.sD, -3.88 * hs.sL, 10);
      horn.rotation.x = Math.PI / 2;
      foreGroup.add(horn);
    }
    for (const fx of [-1.20, 1.20]) {
      foreGroup.add(makeBox(0.22 * hs.sB, 0.14 * hs.sD, 0.12 * hs.sL, mLadderBlack, fx * hs.sB, roofY + 0.04 * hs.sD, -3.96 * hs.sL, 1));
    }

    // Port (red) and Starboard (green) black nav-light boards on aft upper roof corners (imgp4697, imgp8666)
    const mNavRed = new THREE.MeshStandardMaterial({ color: '#e03131', emissive: '#ff2b2b', emissiveIntensity: 0.7 });
    const mNavGreen = new THREE.MeshStandardMaterial({ color: '#2b9e4b', emissive: '#2bf26a', emissiveIntensity: 0.7 });
    for (const side of [-1, 1] as const) {
      foreGroup.add(makeBox(0.32 * hs.sB, 0.24 * hs.sD, 0.46 * hs.sL, mLadderBlack, side * 1.72 * hs.sB, roofY + 0.02 * hs.sD, -1.18 * hs.sL, 1));
      foreGroup.add(makeBox(0.08 * hs.sB, 0.12 * hs.sD, 0.14 * hs.sL, side < 0 ? mNavRed : mNavGreen, side * 1.88 * hs.sB, roofY + 0.08 * hs.sD, -1.24 * hs.sL, 1));
    }

    // Aft roof railing hoop behind port ladder
    foreGroup.add(makeRod(new THREE.Vector3(-1.72 * hs.sB, roofY + 0.85 * hs.sD, -0.34 * hs.sL), new THREE.Vector3(-1.72 * hs.sB, roofY + 0.85 * hs.sD, -0.95 * hs.sL), 0.026 * hs.sB, mLadderBlack, 6));
    foreGroup.add(makeRod(new THREE.Vector3(-1.72 * hs.sB, roofY, -0.95 * hs.sL), new THREE.Vector3(-1.72 * hs.sB, roofY + 0.85 * hs.sD, -0.95 * hs.sL), 0.026 * hs.sB, mLadderBlack, 6));

    // Folding tubular mast (z = -1.52 m, black hinged A-frame tabernacle base, light-gray mast -> y = 9.25 m)
    const mastZ = -1.52 * hs.sL;
    for (const sx of [-0.36, 0.36]) {
      foreGroup.add(makeRod(
        new THREE.Vector3(sx * hs.sB, roofY, mastZ - 0.18 * hs.sL),
        new THREE.Vector3(0, roofY + 1.05 * hs.sD, mastZ),
        0.055 * hs.sB,
        mLadderBlack,
        8,
      ));
    }
    const mastTop = MINNESOTA_SPECS.mastTopY * hs.sD;
    foreGroup.add(makeRod(
      new THREE.Vector3(0, roofY + 0.45 * hs.sD, mastZ),
      new THREE.Vector3(0, mastTop, mastZ),
      0.068 * hs.sB,
      mMastGray,
      10,
    ));
    // 3 horizontal crossbars / yardarms + vertical masthead/towing lights
    for (const [yy, hw] of [[6.65, 0.62], [7.65, 0.82], [8.55, 0.96]] as const) {
      foreGroup.add(makeRod(
        new THREE.Vector3(-hw * hs.sB, yy * hs.sD, mastZ),
        new THREE.Vector3(hw * hs.sB, yy * hs.sD, mastZ),
        0.028 * hs.sB,
        mMastGray,
        6,
      ));
      // Small white lantern pods on mast
      foreGroup.add(makeCyl(0.055 * hs.sB, 0.055 * hs.sB, 0.12 * hs.sD, mHvacWhite, 0, (yy + 0.10) * hs.sD, mastZ - 0.10 * hs.sL, 8));
      for (const sx of [-hw * 0.72, hw * 0.72]) {
        foreGroup.add(makeCyl(0.045 * hs.sB, 0.045 * hs.sB, 0.10 * hs.sD, mDarkSteel, sx * hs.sB, (yy + 0.08) * hs.sD, mastZ, 8));
      }
    }
    // Top white GPS/anemometer dome + twin flanking tall white VHF whip antennas
    foreGroup.add(makeCyl(0.11 * hs.sB, 0.07 * hs.sB, 0.10 * hs.sD, mHvacWhite, 0, mastTop + 0.06 * hs.sD, mastZ, 12));
    for (const wx of [-1.62, 1.62]) {
      foreGroup.add(makeRod(
        new THREE.Vector3(wx * hs.sB, roofY, -2.55 * hs.sL),
        new THREE.Vector3(wx * hs.sB, (roofY + 2.85 * hs.sD), -2.55 * hs.sL),
        0.014 * hs.sB,
        mHvacWhite,
        5,
      ));
    }
    // Aft-angled gaff spar carrying U.S. Ensign (upper) + G-Tug Navy Swallowtail House Flag (lower)
    const gaffBase = new THREE.Vector3(0, 8.20 * hs.sD, mastZ);
    const gaffTip = new THREE.Vector3(0, 8.95 * hs.sD, mastZ + 1.15 * hs.sL);
    foreGroup.add(makeRod(gaffBase, gaffTip, 0.022 * hs.sB, mMastGray, 6));
    // Halyard line down to roof
    foreGroup.add(makeRod(gaffTip, new THREE.Vector3(0.18 * hs.sB, roofY + 0.1 * hs.sD, mastZ + 0.85 * hs.sL), 0.008 * hs.sB, mChain, 4));

    // Upper Flag: U.S. Ensign (hoist hung from gaff halyard, strictly inside foreGroup z <= 0)
    const usFlagGrp = new THREE.Group();
    usFlagGrp.position.set(0.02 * hs.sB, 8.42 * hs.sD, mastZ + 0.56 * hs.sL);
    const usMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.86 * hs.sL, 0.46 * hs.sD), makeUsFlagMat());
    usMesh.rotation.y = Math.PI / 2;
    usMesh.position.set(0, 0, 0.43 * hs.sL);
    usFlagGrp.add(usMesh);
    foreGroup.add(usFlagGrp);
    mastFlags.push(usFlagGrp);

    // Lower Flag: Great Lakes Towing Navy "G" House Flag
    const gFlagGrp = new THREE.Group();
    gFlagGrp.position.set(0.02 * hs.sB, 7.82 * hs.sD, mastZ + 0.48 * hs.sL);
    const gMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.68 * hs.sL, 0.36 * hs.sD), makeGTugHouseFlagMat());
    gMesh.rotation.y = Math.PI / 2;
    gMesh.position.set(0, 0, 0.34 * hs.sL);
    gFlagGrp.add(gMesh);
    foreGroup.add(gFlagGrp);
    mastFlags.push(gFlagGrp);
  }

  // ---------------------------------------------------------------------------
  // 6. Deck Towing Hardware (Bow Cruciform Bitt, Aft H-Bitt, Capstan, Locker)
  // ---------------------------------------------------------------------------
  // 6a. Forward Bow Cruciform Push Bitt (gray w/ signal-red caps, imgp2180, imgp4697, imgp8666)
  {
    const bz = -7.35 * hs.sL;
    const by = hs.deckYAt(bz);
    foreGroup.add(makeBox(1.52 * hs.sB, 0.14 * hs.sD, 0.92 * hs.sL, mHardwareGray, 0, by, bz, 1.5));
    const post = makeCyl(0.24 * hs.sB, 0.27 * hs.sB, 2.08 * hs.sD, mHardwareGray, 0, by + 1.08 * hs.sD, bz, 16);
    foreGroup.add(post);
    foreGroup.add(makeCyl(0.26 * hs.sB, 0.26 * hs.sB, 0.08 * hs.sD, mCapRed, 0, by + 2.13 * hs.sD, bz, 16));
    // Twin angled cruciform cross-horns with red end caps
    for (const s of [-1, 1] as const) {
      const horn = makeCyl(0.19 * hs.sB, 0.19 * hs.sB, 1.72 * hs.sB, mHardwareGray, 0, by + 1.66 * hs.sD, bz, 14);
      horn.rotation.z = s * 0.95;
      foreGroup.add(horn);
      const tipX = s * Math.cos(Math.PI * 0.5 - 0.95) * 0.87 * hs.sB;
      const tipY = by + 1.66 * hs.sD + Math.sin(Math.PI * 0.5 - 0.95) * 0.87 * hs.sB;
      const cap = makeCyl(0.205 * hs.sB, 0.205 * hs.sB, 0.07 * hs.sB, mCapRed, tipX, tipY, bz, 14);
      cap.rotation.z = s * 0.95;
      foreGroup.add(cap);
    }
    // Coiled light green-blue harbor line on foredeck behind bitt (imgp4697)
    const fCoil = new THREE.Mesh(new THREE.TorusGeometry(0.42 * hs.sB, 0.11 * hs.sD, 8, 18), mRopeLight);
    fCoil.rotation.x = Math.PI / 2;
    fCoil.position.set(0.35 * hs.sB, by + 0.14 * hs.sD, -6.25 * hs.sL);
    foreGroup.add(fCoil);
  }

  // 6b. Aft Heavy-Duty H-Bitt (gray w/ signal-red caps & orange towline, imgp4736, imgp8767)
  {
    const hz = 2.45 * hs.sL;
    const hy = hs.deckYAt(hz);
    aftGroup.add(makeBox(1.88 * hs.sB, 0.12 * hs.sD, 0.72 * hs.sL, mHardwareGray, 0, hy, hz, 1.5));
    for (const sx of [-0.54, 0.54]) {
      aftGroup.add(makeCyl(0.22 * hs.sB, 0.24 * hs.sB, 1.52 * hs.sD, mHardwareGray, sx * hs.sB, hy + 0.82 * hs.sD, hz, 16));
      aftGroup.add(makeCyl(0.235 * hs.sB, 0.235 * hs.sB, 0.07 * hs.sD, mCapRed, sx * hs.sB, hy + 1.59 * hs.sD, hz, 16));
    }
    const cross = makeCyl(0.18 * hs.sD, 0.18 * hs.sD, 1.76 * hs.sB, mHardwareGray, 0, hy + 1.12 * hs.sD, hz, 14);
    cross.rotation.z = Math.PI / 2;
    aftGroup.add(cross);
    for (const sx of [-0.89, 0.89]) {
      const cap = makeCyl(0.195 * hs.sD, 0.195 * hs.sD, 0.07 * hs.sB, mCapRed, sx * hs.sB, hy + 1.12 * hs.sD, hz, 14);
      cap.rotation.z = Math.PI / 2;
      aftGroup.add(cap);
    }
    // Wrapped high-visibility orange braided towline coil hanging beside/around port H-bitt
    for (let r = 0; r < 3; r++) {
      const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.26 * hs.sB, 0.048 * hs.sD, 8, 16), mRopeOrange);
      wrap.rotation.x = Math.PI / 2;
      wrap.position.set(-0.54 * hs.sB, hy + (0.68 + r * 0.09) * hs.sD, hz);
      aftGroup.add(wrap);
    }
    // Vertical stowed spare coil on port bulwark wall (imgp4736)
    const spareTire = new THREE.Mesh(new THREE.TorusGeometry(0.32 * hs.sD, 0.09 * hs.sB, 8, 16), mRubber);
    spareTire.rotation.y = Math.PI / 2;
    spareTire.position.set(-2.98 * hs.sB, hy + 0.44 * hs.sD, 3.65 * hs.sL);
    aftGroup.add(spareTire);
    const spareRope = new THREE.Mesh(new THREE.TorusGeometry(0.42 * hs.sD, 0.075 * hs.sB, 8, 16), mRopeLight);
    spareRope.rotation.y = Math.PI / 2;
    spareRope.position.set(-2.98 * hs.sB, hy + 0.72 * hs.sD, 3.65 * hs.sL);
    aftGroup.add(spareRope);
  }

  // 6c. Aft Electric Capstan (DMT Marine CE-30KN), Deck Locker Box & Quarter Bollards
  {
    const cz = 6.72 * hs.sL;
    const cy = hs.deckYAt(cz);
    // Gray bolted deck gear cabinet
    aftGroup.add(makeBox(1.22 * hs.sB, 0.94 * hs.sD, 0.68 * hs.sL, mHardwareGray, 0.65 * hs.sB, cy, cz, 1.5));
    aftGroup.add(makeBox(1.28 * hs.sB, 0.07 * hs.sD, 0.74 * hs.sL, mMastGray, 0.65 * hs.sB, cy + 0.94 * hs.sD, cz, 1.5));
    // Warping capstan drum port of locker
    aftGroup.add(makeCyl(0.24 * hs.sB, 0.28 * hs.sB, 0.68 * hs.sD, mHardwareGray, -0.52 * hs.sB, cy + 0.34 * hs.sD, cz + 0.05 * hs.sL, 14));
    aftGroup.add(makeCyl(0.27 * hs.sB, 0.22 * hs.sB, 0.16 * hs.sD, mHardwareGray, -0.52 * hs.sB, cy + 0.72 * hs.sD, cz + 0.05 * hs.sL, 14));
    aftGroup.add(makeCyl(0.275 * hs.sB, 0.275 * hs.sB, 0.05 * hs.sD, mCapRed, -0.52 * hs.sB, cy + 0.81 * hs.sD, cz + 0.05 * hs.sL, 14));

    // Twin quarter deck double-post mooring bollards (red caps) near stern (imgp4736)
    for (const side of [-1, 1] as const) {
      const qz = 7.75 * hs.sL;
      const qy = hs.deckYAt(qz);
      for (const dz of [-0.26, 0.26]) {
        aftGroup.add(makeCyl(0.115 * hs.sB, 0.125 * hs.sB, 0.74 * hs.sD, mHardwareGray, side * 1.98 * hs.sB, qy + 0.37 * hs.sD, qz + dz * hs.sL, 10));
        aftGroup.add(makeCyl(0.125 * hs.sB, 0.125 * hs.sB, 0.055 * hs.sD, mCapRed, side * 1.98 * hs.sB, qy + 0.75 * hs.sD, qz + dz * hs.sL, 10));
      }
      // Coiled deck line beside starboard quarter bollard
      if (side > 0) {
        const sc = new THREE.Mesh(new THREE.TorusGeometry(0.36 * hs.sB, 0.075 * hs.sD, 8, 16), mRopeLight);
        sc.rotation.x = Math.PI / 2;
        sc.position.set(1.38 * hs.sB, qy + 0.08 * hs.sD, 7.65 * hs.sL);
        aftGroup.add(sc);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Crisp CanvasTexture Decals (Nameboards, Workhorse, G, Stern Port, Drafts)
  // ---------------------------------------------------------------------------
  const bowNameMat = makeTextDecal([{ text: 'MINNESOTA', sizePx: 112, yFrac: 0.54, weight: '800' }], 1024, 160, '#f4f7f5');
  const houseNameMat = makeTextDecal([{ text: 'MINNESOTA', sizePx: 92, yFrac: 0.54, weight: '800' }], 768, 128, '#f4f7f5');
  const sternNameMat = makeTextDecal([
    { text: 'MINNESOTA', sizePx: 98, yFrac: 0.36, weight: '800' },
    { text: 'WILMINGTON, DE', sizePx: 54, yFrac: 0.74, weight: '600' },
  ], 768, 224, '#f2f5f3');
  const draftAftMat = makeTextDecal([
    { text: '11', sizePx: 92, yFrac: 0.30, weight: '700' },
    { text: '10', sizePx: 92, yFrac: 0.74, weight: '700' },
  ], 160, 256, '#f0f3f1');
  const draftBowMat = makeTextDecal([
    { text: '10', sizePx: 92, yFrac: 0.30, weight: '700' },
    { text: '9', sizePx: 92, yFrac: 0.74, weight: '700' },
  ], 160, 256, '#f0f3f1');
  const gLogoMat = makeGTugLogoDecal();
  const workhorseStbdMat = makeWorkhorseDecal(true); // starboard: +u points toward -Z (bow!)
  const workhorsePortMat = makeWorkhorseDecal(false); // port: -u points toward -Z (bow!)

  // 7a. Port & Starboard bow bulwark "MINNESOTA" (conformed smoothly aft of bulwark step-up)
  if (bowNameMat) {
    for (const side of [-1, 1] as const) {
      const z0 = -3.88 * hs.sL;
      const z1 = -2.18 * hs.sL;
      const dyM = hs.deckYAt((z0 + z1) * 0.5);
      const yMid = dyM + 0.62 * hs.sD;
      const x0 = side * (hs.planformHalfB(z0) - hs.tumblehomeAt(0.62 * hs.sD) + 0.05 * hs.sB);
      const x1 = side * (hs.planformHalfB(z1) - hs.tumblehomeAt(0.62 * hs.sD) + 0.05 * hs.sB);
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.40 * hs.sD), bowNameMat);
      plane.position.set((x0 + x1) * 0.5, yMid, (z0 + z1) * 0.5);
      const nx = side;
      const nz = -side * (dx / dz);
      plane.rotation.y = Math.atan2(nx, nz);
      // Slight inward tumblehome pitch matching green bulwark face (~17°).
      plane.rotateX(-0.29);
      foreGroup.add(plane);
    }
  }

  // 7b. Small forward red deckhouse "MINNESOTA" beneath port windshield (imgp2180, imgp4697, imgp6441)
  if (houseNameMat) {
    const fLbl = new THREE.Mesh(new THREE.PlaneGeometry(0.92 * hs.sB, 0.16 * hs.sD), houseNameMat);
    fLbl.position.set(-0.88 * hs.sB, 3.22 * hs.sD, -4.31 * hs.sL);
    fLbl.rotation.y = Math.PI;
    fLbl.rotateX(0.09);
    foreGroup.add(fLbl);
  }

  // 7c. White Galloping Workhorse on lower red deckhouse walls (galloping FORWARD on BOTH sides!)
  for (const side of [-1, 1] as const) {
    const mat = side > 0 ? workhorseStbdMat : workhorsePortMat;
    if (!mat) continue;
    const zPos = -2.65 * hs.sL;
    const yPos = 2.74 * hs.sD;
    // Lower deckhouse wall tapers inward from 2.30 (houseBaseY) to 2.08 (sillY)
    const fH = (yPos - houseBaseY) / (sillY - houseBaseY);
    const xWall = side * (lerp(2.30, 2.08, fH) * hs.sB + 0.03 * hs.sB);
    const hMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.16 * hs.sL, 0.58 * hs.sD), mat);
    hMesh.position.set(xWall, yPos, zPos);
    hMesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    hMesh.rotateX(-0.09);
    foreGroup.add(hMesh);
  }

  // 7d. Blocky white "G" logo on Port & Starboard aft red casings (strictly inside aftGroup!)
  if (gLogoMat) {
    for (const side of [-1, 1] as const) {
      const gMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.68 * hs.sL, 0.68 * hs.sD), gLogoMat);
      gMesh.position.set(side * (1.62 + 0.56) * hs.sB, 2.76 * hs.sD, 0.52 * hs.sL);
      gMesh.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      aftGroup.add(gMesh);
    }
  }

  // 7e. Stern transom "MINNESOTA / WILMINGTON, DE" centered below white stripe
  if (sternNameMat) {
    const sLbl = new THREE.Mesh(new THREE.PlaneGeometry(1.86 * hs.sB, 0.54 * hs.sD), sternNameMat);
    sLbl.position.set(0, 0.62 * hs.sD, hs.transomZ + 0.04 * hs.sL);
    aftGroup.add(sLbl);
  }

  // 7f. Draft marks ("11 / 10" aft quarters, "10 / 9" bow forefoot)
  if (draftAftMat) {
    for (const side of [-1, 1] as const) {
      const z = 8.42 * hs.sL;
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.38 * hs.sL, 0.56 * hs.sD), draftAftMat);
      dm.position.set(side * (hs.planformHalfB(z) + 0.03 * hs.sB), 0.36 * hs.sD, z);
      dm.rotation.y = side > 0 ? Math.PI / 2 + 0.24 : -Math.PI / 2 - 0.24;
      aftGroup.add(dm);
    }
  }
  if (draftBowMat) {
    for (const side of [-1, 1] as const) {
      const z = -7.65 * hs.sL;
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.32 * hs.sL, 0.44 * hs.sD), draftBowMat);
      dm.position.set(side * (hs.hullHalfXAt(z, 0.22 * hs.sD) + 0.05 * hs.sB), 0.22 * hs.sD, z);
      dm.rotation.y = side > 0 ? Math.PI / 2 - 0.62 : -Math.PI / 2 + 0.62;
      foreGroup.add(dm);
    }
  }

  // Enable shadows consistently on all solid meshes
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
    }
  });

  // Bake canonical unscaled ship-local aShipPos & aShipNorm attributes before returning
  bakeShipSpaceAttributes(root, hs);

  const setWeathering = (level = 0.42): void => {
    const w = clamp01(level);
    uWeathering.value = w;
    for (const entry of weatheredPbrMats) {
      entry.mat.roughness = lerp(entry.rMin, entry.rMax, w);
      const ns = lerp(entry.nMin, entry.nMax, w);
      entry.mat.normalScale.set(ns, ns);
    }
  };
  setWeathering(initialWeathering);

  const bridgeEye = new THREE.Vector3(0, 4.18 * hs.sD, -3.55 * hs.sL);
  const equipment: TugMinnesotaEquipmentAnchors = {
    sideSpanM: 3.76 * hs.sB,
    sideY: roofY + 0.14 * hs.sD,
    sideZ: -1.24 * hs.sL,
    mastForeY: 8.68 * hs.sD,
    mastForeZ: -1.60 * hs.sL,
    sternY: hs.deckYAt(hs.transomZ) + 0.92 * hs.sD,
    sternZ: hs.transomZ - 0.08 * hs.sL,
    searchlightOrigin,
    whistleOrigin,
  };

  const dispose = (): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) {
        const arr = Array.isArray(m.material) ? m.material : [m.material];
        for (const mt of arr) {
          mats.add(mt);
          const sm = mt as THREE.MeshStandardMaterial;
          if (sm.map) texs.add(sm.map);
          if (sm.normalMap) texs.add(sm.normalMap);
          if (sm.roughnessMap) texs.add(sm.roughnessMap);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    mats.forEach((mt) => mt.dispose());
  };

  const parts: TugMinnesotaParts = {
    specs: MINNESOTA_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders,
    propellers,
    kortNozzles,
    primaryRadar,
    mastFlags,
    equipment,
    setWeathering,
    dispose,
  };

  root.userData.tugMinnesota = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildTugMinnesotaMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createTugMinnesota({
    length,
    beam,
    depth,
    draft,
    driveYOffsets: def.driveUnits.map((d) => d.y),
    weathering: 0.42,
    colors: {
      ...(vis.hullColor ? { hullGreen: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomRed: vis.bottomColor } : {}),
      ...(vis.deckColor ? { deckGray: vis.deckColor } : {}),
      ...(vis.houseColor ? { houseRed: vis.houseColor } : {}),
      ...(vis.trimColor ? { sheerWhite: vis.trimColor } : {}),
      ...(vis.stackBandColor ? { windowFrameSilver: vis.stackBandColor } : {}),
    },
  });

  const parts = group.userData.tugMinnesota as TugMinnesotaParts;
  return {
    defId: def.id,
    length,
    draft,
    group,
    foreGroup: parts.foreGroup,
    aftGroup: parts.aftGroup,
    bridgeEye: parts.bridgeEye,
    rudders: parts.rudders,
  };
}

export default createTugMinnesota;
