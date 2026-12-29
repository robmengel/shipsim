// Procedural Three.js 3D model of the Polar Class 6 expedition cruise ship
// "Viking Octantis" (IMO 9863194, built 2021-2022 by VARD / Fincantieri;
// identical sister ship "Viking Polaris", IMO 9863209).
//
// Modeled exclusively from 22 real Wikimedia Commons photographs (zero synthetic/AI imagery):
//   - Pixel-calibrated starboard broadside panorama (Detroit, Aug 2025):
//       pol_detroit_full.jpg (15000x5108 orig -> 1920x654 calibration master, 0.12312 m/px)
//   - Close-up bow & forward superstructure (Detroit, Aug 2025):
//       pol_detroit_bow.jpg (straight ~8.8 deg reverse-raked ice stem, NOT curved X-bow,
//       3 bow thruster icons, anchor pocket, 5-pane mooring louver, bridge wings, radar mast)
//   - Close-up midsection, lifeboats, funnel & radomes (Detroit, Aug 2025; Milwaukee, May 2025):
//       pol_detroit_mid.jpg, oct_milw_2025_lifeboat.jpg (2-deck boat alcove, tender #1/#2 with
//       black D-fender, enclosed lifeboat #3/#4, fast rescue boat, Global Davit, 6 exhaust pipes,
//       white aft funnel slats, red/navy Viking longship emblem)
//   - Port bow 3/4, open Hangar side door & interior, Port Colborne, Toronto departures:
//       oct_ship.jpg, oct_hangar.jpg, oct_port_colborne.jpg, oct_milw_2025_01.jpg,
//       oct_milw_2022.jpg, pol_main.jpg, pol_tor_dep_1..9.jpg, pol_tor_moor_1..3.jpg
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 205.0 m LOA on design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Strictly split at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0) for midship breakup.

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

export const VIKING_OCTANTIS_SPECS = {
  loa: 205.0, // 672.6 ft overall
  beamMoulded: 23.5, // 77.1 ft Seawaymax hull beam
  bridgeWingSpan: 28.4, // cantilevered bridge wing outer span (~2.45 m overhang each side)
  depth: 14.2, // moulded hull girder depth
  draft: 6.0, // 19.7 ft design draft
  keelY: -6.0, // baseline keel
  stemWlZ: -102.5, // straight reverse-raked stem at waterline
  stemTopZ: -100.7, // bow deck knuckle tip at y = +11.45 m (~8.8 deg negative rake)
  stemTopY: 11.45, // forward deck knuckle height above WL
  transomZ: 102.5, // stern transom at waterline / Hangar
  transomTopY: 8.65, // Finse Terrace deck height above WL
  azipodX: 4.6, // twin ABB Azipod lateral offset
  azipodZ: 88.5, // twin ABB Azipod longitudinal station
  azipodY: -4.0, // pod centerline elevation
  propDiameter: 4.2, // 4-blade pulling ice-class propeller diameter
  funnelTopY: 32.45, // top of 6 black exhaust stacks
  mastTopY: 34.45, // radar mast apex above waterline
} as const;

export interface VikingOctantisPalette {
  hullWhite: string;
  bootBlue: string;
  bottomDark: string;
  superWhite: string;
  bandSlate: string;
  glassDark: string;
  glassBridge: string;
  teakDeck: string;
  workDeckGray: string;
  stackBlack: string;
  vikingRed: string;
  vikingNavy: string;
  safetyOrange: string;
  rubberBlack: string;
  hardwareGray: string;
  darkSteel: string;
  bronze: string;
  warmGlow: string;
  recessDark: string;
}

export interface VikingOctantisOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  driveYOffsets?: number[];
  /** Operational weathering intensity in [0, 1]. Default 0.22 (clean modern expedition vessel). */
  weathering?: number;
  /** Initial stern Hangar door opening [0 = closed, 1 = open]. Default 0. */
  hangarDoorOpen?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<VikingOctantisPalette>;
}

export interface VikingOctantisEquipmentAnchors {
  sideSpanM: number;
  sideY: number;
  sideZ: number;
  mastForeY: number;
  mastForeZ: number;
  mastAftY: number;
  mastAftZ: number;
  sternY: number;
  sternZ: number;
  searchlightOrigin: THREE.Vector3;
  whistleOrigin: THREE.Vector3;
}

export interface VikingOctantisParts {
  specs: typeof VIKING_OCTANTIS_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propellers: THREE.Group[];
  primaryRadar: THREE.Group;
  auxRadar: THREE.Group;
  hangarDoorPivot: THREE.Group;
  setHangarDoorOpen: (openFrac: number) => void;
  mastFlags: THREE.Group[];
  equipment: VikingOctantisEquipmentAnchors;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: VikingOctantisPalette = {
  hullWhite: '#eef1f3',
  bootBlue: '#164285',
  bottomDark: '#1e3145',
  superWhite: '#f2f4f6',
  bandSlate: '#5c6670',
  glassDark: '#2b4357',
  glassBridge: '#1c3042',
  teakDeck: '#9c754d',
  workDeckGray: '#8a929a',
  stackBlack: '#181e26',
  vikingRed: '#8f1c2e',
  vikingNavy: '#1a2740',
  safetyOrange: '#de5322',
  rubberBlack: '#191b1e',
  hardwareGray: '#aeb6be',
  darkSteel: '#313942',
  bronze: '#c09854',
  warmGlow: '#ffe2aa',
  recessDark: '#0f161f',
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
// Hull Form Parameterization (from Detroit Broadside + Toronto Bow Photos)
// -----------------------------------------------------------------------------

interface VoHullScaler {
  sL: number;
  sB: number;
  sD: number;
  sT: number;
  halfB: number;
  /** Straight reverse-raked stem z-coordinate at canonical elevation y (m). */
  stemZAt: (y: number) => number;
  /** Outer hull sheer / deck edge top elevation at canonical z (m). */
  hullTopYAt: (z: number) => number;
  /** Underwater hull baseline / keel rise at canonical z (m). */
  bottomYAt: (z: number) => number;
  /** Moulded outer half-breadth at canonical (z, y). */
  halfXAt: (z: number, y: number) => number;
}

function createHullScaler(sL: number, sB: number, sD: number, sT: number): VoHullScaler {
  const halfB = VIKING_OCTANTIS_SPECS.beamMoulded * 0.5 * sB; // 11.75 m

  // Straight reverse-raked stem matching pol_detroit_bow.jpg & oct_ship.jpg:
  // WL (y=0) -> z=-102.5 m; deck knuckle (y=11.45 m) -> z=-100.7 m; bulbous ice forefoot tucks aft below y=-1.0 m.
  const stemZAt = (yRaw: number): number => {
    const y = yRaw / (yRaw >= 0 ? sD : sT);
    if (y >= 0) {
      return lerp(-102.5, -100.7, clamp(y / 11.45, 0, 1)) * sL;
    }
    // Underwater ice-cutting forefoot sweeps smoothly aft from -102.5 at WL to -96.5 at keel
    const u = clamp(-y / 6.0, 0, 1);
    const tuck = Math.pow(u, 1.55) * 6.0;
    return (-102.5 + tuck) * sL;
  };

  // Hull white wall top profile:
  // Bow knuckle at +11.45 m (z=-100.7..-88.5), stepping cleanly along the sheer down to +7.80 m at z=-68,
  // main white hull top +4.72 m midships (-60..+64), rising cleanly at stern quarters to +8.65 m (Finse Terrace transom!).
  const hullTopYAt = (zRaw: number): number => {
    const z = zRaw / sL;
    let y: number;
    if (z <= -88.0) {
      const u = clamp((-88.0 - z) / (100.7 - 88.0), 0, 1);
      y = lerp(10.85, 11.45, smooth01(u));
    } else if (z <= -66.0) {
      // Sweeping diagonal bow knuckle transition (pol_detroit_bow.jpg)
      const u = (z + 88.0) / 22.0;
      y = lerp(10.85, 4.72, smooth01(u));
    } else if (z <= 66.0) {
      y = 4.72;
    } else if (z <= 86.0) {
      // Sweeping white stern quarter rise up to Finse Terrace deck (+8.65 m)
      const u = (z - 66.0) / 20.0;
      y = lerp(4.72, 8.65, smooth01(u));
    } else {
      y = 8.65;
    }
    return y * sD;
  };

  // Underwater keel baseline: flat -6.0 m amidships, ice forefoot rise forward, clean twin-Azipod stern skeg/buttock aft.
  const bottomYAt = (zRaw: number): number => {
    const z = zRaw / sL;
    if (z < -78.0) {
      const u = clamp((-78.0 - z) / (98.5 - 78.0), 0, 1);
      return lerp(-6.0, -3.2, Math.pow(u, 2.0)) * sT;
    }
    if (z > 54.0) {
      const u = clamp((z - 54.0) / (102.5 - 54.0), 0, 1);
      // Rises gently to clear twin ABB Azipod pods (-0.08 m flush with transom boot sill!)
      return lerp(-6.0, -0.08, smooth01(u)) * sT;
    }
    return -6.0 * sT;
  };

  // Moulded half-breadth cross-section:
  // Midbody full 11.75 m beam; crisp fine bow entry with slight upper flare (pol_tor_moor_1.jpg);
  // broad modern stern transom (9.8 m half-beam at z=+102.5 m).
  const halfXAt = (zRaw: number, yRaw: number): number => {
    const z = zRaw / sL;
    const y = yRaw / (yRaw >= 0 ? sD : sT);

    let bx = 11.75;
    if (z < -42.0) {
      const sZ = stemZAt(yRaw) / sL;
      const denom = Math.max(1.0, -42.0 - sZ);
      const u = clamp((-42.0 - z) / denom, 0, 1);
      // Sleeker fine bow near WL, fuller V-flare upper deck at y = +11.45 m
      const flare = smooth01(clamp((y + 1.5) / 13.0, 0, 1));
      const expP = lerp(1.72, 2.28, flare);
      const widthFrac = Math.pow(Math.max(0, 1 - Math.pow(u, expP)), 1 / 1.48);
      bx = 11.75 * widthFrac;
    } else if (z > 54.0) {
      const u = clamp((z - 54.0) / (102.5 - 54.0), 0, 1);
      // Gentle taper to rounded stern corners (9.5 m half-beam at transom waterline/terrace)
      const q = smooth01(u);
      bx = lerp(11.75, 9.65, q * 0.85);
      if (z > 98.5) {
        const c = clamp((z - 98.5) / 4.0, 0, 1);
        bx *= lerp(1.0, 0.90, c * c);
      }
    }

    // Underwater bilge turn & stern buttock fullness
    if (y < 0) {
      const botY = bottomYAt(zRaw) / sT;
      if (y <= botY) return 0;
      const hFrac = clamp((y - botY) / Math.max(0.5, -botY), 0, 1);
      const bilge = Math.pow(hFrac, z > 58 ? 0.55 : z < -55 ? 0.62 : 0.34);
      bx *= bilge;
      // Add slight sleek bow bulb breadth around y = -3.8..-1.5, z = -102..-88
      if (z < -86 && y < -0.5 && y > -5.5) {
        const bz = Math.sin(clamp((z + 102.8) / 16.0, 0, 1) * Math.PI);
        const by = Math.sin(clamp((y + 5.5) / 5.0, 0, 1) * Math.PI);
        bx = Math.max(bx, 1.55 * bz * by);
      }
    } else {
      // Gentle topside flare forward of z = -42 m for dry bow deck
      if (z < -42.0) {
        const fz = smooth01(clamp((-42.0 - z) / 50.0, 0, 1));
        const fy = smooth01(clamp(y / 11.45, 0, 1));
        bx *= 1.0 + 0.08 * fz * fy;
      }
      // Cap at moulded hull beam in parallel midbody
      if (z >= -42.0 && z <= 54.0) bx = Math.min(bx, 11.75);
    }

    return bx * sB;
  };

  return { sL, sB, sD, sT, halfB, stemZAt, hullTopYAt, bottomYAt, halfXAt };
}

// -----------------------------------------------------------------------------
// Geometry Helpers
// -----------------------------------------------------------------------------

function applyWorldTriplanarUVs(
  geo: THREE.BufferGeometry,
  tileMeters = 4.0,
  ox = 0,
  oy = 0,
  oz = 0,
): THREE.BufferGeometry {
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  if (!pos || !norm) return geo;
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.25, tileMeters);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) + ox;
    const py = pos.getY(i) + oy;
    const pz = pos.getZ(i) + oz;
    const ax = Math.abs(norm.getX(i));
    const ay = Math.abs(norm.getY(i));
    const az = Math.abs(norm.getZ(i));
    if (ax >= ay && ax >= az) {
      uvs[i * 2] = pz * inv;
      uvs[i * 2 + 1] = py * inv;
    } else if (ay >= az) {
      uvs[i * 2] = px * inv;
      uvs[i * 2 + 1] = pz * inv;
    } else {
      uvs[i * 2] = px * inv;
      uvs[i * 2 + 1] = py * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  tileM = 4.0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyWorldTriplanarUVs(geo, tileM, x, y, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function makeCyl(
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  segs = 14,
  tileM = 3.0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  applyWorldTriplanarUVs(geo, tileM, x, y, z);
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
  applyWorldTriplanarUVs(geo, 2.5, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  if (len > 1e-5) m.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return m;
}

function makeExtrudeZ(
  pts: Array<[number, number]>,
  widthX: number,
  mat: THREE.Material,
  xCenter = 0,
  tileM = 4.0,
): THREE.Mesh {
  // Shape lies in (z, y) plane; extrude along +X then rotateY(-PI/2) so shape X -> +Z, shape Y -> +Y, depth -> -X.
  const s = new THREE.Shape();
  s.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i]![0], pts[i]![1]);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: widthX, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2);
  // After rotateY(-PI/2): original X->Z, Y->Y, Z (0..widthX) -> -X (0..-widthX). Shift +widthX/2 in X.
  geo.translate(xCenter + widthX * 0.5, 0, 0);
  // Wait: verify sign: rotateY(-PI/2) maps (x, y, z) -> (-z, y, x).
  // So shape point (zTarget, yTarget) with extrude depth d goes to (-d, yTarget, zTarget).
  applyWorldTriplanarUVs(geo, tileM, xCenter, 0, 0);
  return new THREE.Mesh(geo, mat);
}

/** Builds a symmetric horizontal slab extruded vertically between yLo and yHi from half-breadth profile. */
function makeLoftedDeckSlab(
  zStart: number,
  zEnd: number,
  yLo: number,
  yHi: number,
  halfWidthFn: (z: number) => number,
  mat: THREE.Material,
  nZ = 20,
  xInset = 0,
): THREE.Mesh {
  const s = new THREE.Shape();
  // Shape in (x, -z) plane -> rotateX(-PI/2) maps (x, y, z) -> (x, z, -y) so shape y = -z becomes +z!
  const zs: number[] = [];
  for (let i = 0; i <= nZ; i++) zs.push(lerp(zStart, zEnd, i / nZ));
  s.moveTo(-Math.max(0.05, halfWidthFn(zs[0]!) - xInset), -zs[0]!);
  for (let i = 1; i < zs.length; i++) {
    s.lineTo(-Math.max(0.05, halfWidthFn(zs[i]!) - xInset), -zs[i]!);
  }
  for (let i = zs.length - 1; i >= 0; i--) {
    s.lineTo(Math.max(0.05, halfWidthFn(zs[i]!) - xInset), -zs[i]!);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: yHi - yLo, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yLo, 0);
  applyWorldTriplanarUVs(geo, 5.0, 0, yLo, 0);
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Zero-Dependency Procedural PBR DataTexture Suite (5 Core Materials)
// Works identically in WebGL browsers and headless Node.js Vitest
// -----------------------------------------------------------------------------

interface VoPbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array;
  norm: Uint8Array;
  rgh: Uint8Array;
}

interface VoPbrBuffers {
  hullSteel: VoPbrBufferSet;
  superEnamel: VoPbrBufferSet;
  teakDeck: VoPbrBufferSet;
  workDeck: VoPbrBufferSet;
  glassCurtain: VoPbrBufferSet;
}

interface VoPbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

let CACHED_VO_PBR_BUFFERS: VoPbrBuffers | null = null;

function hash2P(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoiseP(u: number, v: number, freqU: number, freqV: number, seed: number): number {
  const x = u * freqU;
  const y = v * freqV;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth01(x - ix);
  const fy = smooth01(y - iy);
  const a = hash2P(ix, iy, freqU, freqV, seed);
  const b = hash2P(ix + 1, iy, freqU, freqV, seed);
  const c = hash2P(ix, iy + 1, freqU, freqV, seed);
  const d = hash2P(ix + 1, iy + 1, freqU, freqV, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function fbmP(u: number, v: number, baseU: number, baseV: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fu = baseU;
  let fv = baseV;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoiseP(u, v, fu, fv, seed + o * 73);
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

function getVoPbrBuffers(): VoPbrBuffers {
  if (CACHED_VO_PBR_BUFFERS) return CACHED_VO_PBR_BUFFERS;

  // 1. hullSteel (512x512: smooth modern PC6 welded plate strakes, subtle frame scallops)
  const HW = 512;
  const hullH = new Float32Array(HW * HW);
  const hullAlb = new Uint8Array(HW * HW * 4);
  const hullRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const row = Math.floor(v * 6);
    const vf = (v * 6) % 1;
    const hWeld = Math.exp(-Math.pow(Math.min(vf, 1 - vf) / 0.011, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const shift = (row & 1) * 0.5;
      const uf = (u * 3 + shift) % 1;
      const vWeld = Math.exp(-Math.pow(Math.min(uf, 1 - uf) / 0.008, 2));
      const weld = Math.max(hWeld, vWeld);
      const dish = -Math.pow(Math.sin(Math.PI * ((u * 9) % 1)), 1.6) * 0.14;
      const micro = fbmP(u, v, 24, 24, 2022, 3) - 0.5;
      const pVar = hash2P(Math.floor((u * 3 + shift) % 3), row, 3, 6, 9863) - 0.5;
      const idx = y * HW + x;
      hullH[idx] = dish * 0.35 + weld * 0.42 + micro * 0.08;
      const shade = clamp(248 + pVar * 6 - weld * 6 + micro * 5 + dish * 4, 224, 255);
      const p = idx * 4;
      hullAlb[p] = hullAlb[p + 1] = hullAlb[p + 2] = Math.round(shade);
      hullAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.30 + weld * 0.18 + micro * 0.07) * 255), 58, 175);
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightToNormalRGBA(hullH, HW, HW, 2.8);

  // 2. superEnamel (256x256: crisp satin-white Scandinavian architectural cladding seams)
  const DW = 256;
  const supH = new Float32Array(DW * DW);
  const supAlb = new Uint8Array(DW * DW * 4);
  const supRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const hf = (v * 2) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(hf, 1 - hf) / 0.010, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const uf = (u * 4) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(uf, 1 - uf) / 0.010, 2));
      const seam = Math.max(hSeam, vSeam);
      const peel = fbmP(u, v, 28, 28, 412, 2) - 0.5;
      const idx = y * DW + x;
      supH[idx] = -seam * 0.30 + peel * 0.05;
      const shade = clamp(250 - seam * 10 + peel * 4, 232, 255);
      const p = idx * 4;
      supAlb[p] = supAlb[p + 1] = supAlb[p + 2] = Math.round(shade);
      supAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.26 + seam * 0.14 + Math.abs(peel) * 0.08) * 255), 52, 155);
      supRgh[p] = supRgh[p + 1] = supRgh[p + 2] = rVal;
      supRgh[p + 3] = 255;
    }
  }
  const supNorm = heightToNormalRGBA(supH, DW, DW, 2.0);

  // 3. teakDeck (256x256: laid Scandinavian teak planking with dark Sikaflex caulking)
  const teakH = new Float32Array(DW * DW);
  const teakAlb = new Uint8Array(DW * DW * 4);
  const teakRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const plank = Math.floor(v * 16);
    const pf = (v * 16) % 1;
    const caulk = pf < 0.11 || pf > 0.94 ? 1 : 0;
    const pTone = hash2P(plank, 1, 16, 2, 771) - 0.5;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const butt = ((u * 2 + (plank * 0.37)) % 1) < 0.015 ? 1 : 0;
      const seam = Math.max(caulk, butt);
      const grain = fbmP(u, v, 4, 48, 309, 3) - 0.5;
      const idx = y * DW + x;
      teakH[idx] = seam > 0 ? -0.45 : grain * 0.16;
      const p = idx * 4;
      if (seam > 0) {
        teakAlb[p] = 52;
        teakAlb[p + 1] = 46;
        teakAlb[p + 2] = 42;
        teakRgh[p] = teakRgh[p + 1] = teakRgh[p + 2] = 225;
      } else {
        const s = clamp(238 + pTone * 24 + grain * 22, 185, 255);
        teakAlb[p] = Math.round(s);
        teakAlb[p + 1] = Math.round(s * 0.94);
        teakAlb[p + 2] = Math.round(s * 0.86);
        const rVal = clamp(Math.round((0.74 + grain * 0.14) * 255), 160, 232);
        teakRgh[p] = teakRgh[p + 1] = teakRgh[p + 2] = rVal;
      }
      teakAlb[p + 3] = 255;
      teakRgh[p + 3] = 255;
    }
  }
  const teakNorm = heightToNormalRGBA(teakH, DW, DW, 3.6);

  // 4. workDeck (256x256: fine non-skid operational gray mooring deck)
  const wkH = new Float32Array(DW * DW);
  const wkAlb = new Uint8Array(DW * DW * 4);
  const wkRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const grit = hash2P(x, y, DW, DW, 521) - 0.5;
      const scuff = fbmP(u, v, 8, 8, 631, 3) - 0.5;
      const idx = y * DW + x;
      wkH[idx] = grit * 0.35 + scuff * 0.16;
      const shade = clamp(242 + scuff * 20 + grit * 10, 200, 255);
      const p = idx * 4;
      wkAlb[p] = wkAlb[p + 1] = wkAlb[p + 2] = Math.round(shade);
      wkAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.76 + grit * 0.12) * 255), 165, 244);
      wkRgh[p] = wkRgh[p + 1] = wkRgh[p + 2] = rVal;
      wkRgh[p + 3] = 255;
    }
  }
  const wkNorm = heightToNormalRGBA(wkH, DW, DW, 3.2);

  // 5. glassCurtain (256x256: subtle architectural tint ripples & mullion sheen variation)
  const glH = new Float32Array(DW * DW);
  const glAlb = new Uint8Array(DW * DW * 4);
  const glRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const wave = fbmP(u, v, 6, 6, 881, 2) - 0.5;
      const pane = (u * 4) % 1;
      const edge = Math.exp(-Math.pow(Math.min(pane, 1 - pane) / 0.025, 2));
      const idx = y * DW + x;
      glH[idx] = wave * 0.08 - edge * 0.35;
      const shade = clamp(238 + wave * 18 - edge * 36, 175, 255);
      const p = idx * 4;
      glAlb[p] = glAlb[p + 1] = glAlb[p + 2] = Math.round(shade);
      glAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.12 + edge * 0.35 + Math.abs(wave) * 0.06) * 255), 22, 165);
      glRgh[p] = glRgh[p + 1] = glRgh[p + 2] = rVal;
      glRgh[p + 3] = 255;
    }
  }
  const glNorm = heightToNormalRGBA(glH, DW, DW, 1.8);

  CACHED_VO_PBR_BUFFERS = {
    hullSteel: { w: HW, h: HW, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    superEnamel: { w: DW, h: DW, alb: supAlb, norm: supNorm, rgh: supRgh },
    teakDeck: { w: DW, h: DW, alb: teakAlb, norm: teakNorm, rgh: teakRgh },
    workDeck: { w: DW, h: DW, alb: wkAlb, norm: wkNorm, rgh: wkRgh },
    glassCurtain: { w: DW, h: DW, alb: glAlb, norm: glNorm, rgh: glRgh },
  };
  return CACHED_VO_PBR_BUFFERS;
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

function createVoPbrSuite(): Record<keyof VoPbrBuffers, VoPbrMapSet> {
  const b = getVoPbrBuffers();
  const build = (s: VoPbrBufferSet): VoPbrMapSet => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false),
    roughness: makeTiledDataTex(s.rgh, s.w, s.h, false),
  });
  return {
    hullSteel: build(b.hullSteel),
    superEnamel: build(b.superEnamel),
    teakDeck: build(b.teakDeck),
    workDeck: build(b.workDeck),
    glassCurtain: build(b.glassCurtain),
  };
}

// -----------------------------------------------------------------------------
// Ship-Local Triplanar PBR Weathering Shader (onBeforeCompile)
// -----------------------------------------------------------------------------

type VoWeatherVariant = 'hull' | 'bottom' | 'super' | 'slate' | 'teak' | 'deck' | 'stack';

const GLSL_VO_NOISE = /* glsl */ `
float voHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float voValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(voHash21(i), voHash21(i + vec2(1.0, 0.0)), u.x),
    mix(voHash21(i + vec2(0.0, 1.0)), voHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float voFbm3(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    sum += amp * voValueNoise(p);
    p = rot * p * 2.03 + vec2(7.3, -4.9);
    amp *= 0.48;
  }
  return sum;
}
vec3 voTriW(vec3 n) {
  vec3 aw = pow(max(abs(n), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}
float voTriFbm(vec3 p, vec3 w, float freq) {
  return voFbm3(p.zy * freq) * w.x
       + voFbm3(p.xz * freq + vec2(13.1, -6.7)) * w.y
       + voFbm3(p.xy * freq + vec2(-3.7, 17.2)) * w.z;
}
`;

function applyVoWeatherShader(
  mat: THREE.MeshStandardMaterial,
  variant: VoWeatherVariant,
  uWeathering: { value: number },
): THREE.MeshStandardMaterial {
  mat.userData.vikingOctantisWeatherShader = true;
  mat.customProgramCacheKey = () => `shipsim-viking-octantis-weather-${variant}-v1`;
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
          float voRough = 0.0;
          float wAmt = clamp(uWeathering, 0.0, 1.0);
          vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
          vec3 tw = voTriW(tn);
          float vert = clamp(1.0 - abs(tn.y), 0.0, 1.0);
          vec3 col = diffuseColor.rgb;
          float mottle = voTriFbm(vShipPos * vec3(0.18, 0.35, 0.08), tw, 0.85);
          col *= mix(0.95, 1.03, mottle * wAmt + 0.5 * (1.0 - wAmt));
          // Subtle waterline mineral / ice-belt scuff band
          float wlBand = exp(-pow((vShipPos.y - 0.55) / 0.85, 2.0)) * vert;
          float iceScuff = smoothstep(0.46, 0.88, voFbm3(vec2(vShipPos.z * 0.22, vShipPos.y * 1.9))) * wlBand * wAmt;
          col = mix(col, vec3(0.56, 0.58, 0.57), iceScuff * 0.38);
          // Subtle anchor pocket rust streak around z = -92..-88
          float ancZone = exp(-pow((vShipPos.z + 92.0) / 4.2, 2.0)) * smoothstep(3.6, 0.2, vShipPos.y) * vert;
          float streak = smoothstep(0.52, 0.86, voValueNoise(vec2(vShipPos.z * 1.4, vShipPos.y * 0.22)));
          float rust = ancZone * streak * 0.45 * wAmt;
          col = mix(col, vec3(0.42, 0.23, 0.14), rust);
          diffuseColor.rgb = col;
          voRough = iceScuff * 0.26 + rust * 0.20;`
        : variant === 'bottom'
          ? /* glsl */ `
            float voRough = 0.0;
            float wAmt = clamp(uWeathering, 0.0, 1.0);
            vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, -1.0, 0.0);
            vec3 tw = voTriW(tn);
            float patchN = voTriFbm(vShipPos, tw, 0.16);
            vec3 col = diffuseColor.rgb * mix(0.88, 1.08, patchN);
            float wet = (1.0 - smoothstep(-0.5, 0.2, vShipPos.y)) * 0.18;
            col *= (1.0 - wet);
            float iceWear = smoothstep(0.58, 0.90, voFbm3(vec2(vShipPos.z * 0.24, vShipPos.y * 1.1))) * wAmt;
            col = mix(col, vec3(0.24, 0.29, 0.34), iceWear * 0.28);
            diffuseColor.rgb = col;
            voRough = -wet * 0.4 + iceWear * 0.20;`
          : variant === 'super'
            ? /* glsl */ `
              float voRough = 0.0;
              float wAmt = clamp(uWeathering, 0.0, 1.0);
              vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
              vec3 tw = voTriW(tn);
              float vert = clamp(1.0 - abs(tn.y), 0.0, 1.0);
              vec3 col = diffuseColor.rgb;
              float mottle = voTriFbm(vShipPos, tw, 0.20);
              col *= mix(0.96, 1.03, mottle);
              float drip = smoothstep(0.68, 0.92, voValueNoise(vec2(vShipPos.z * 0.9, vShipPos.y * 0.22))) * vert * wAmt;
              col = mix(col, vec3(0.76, 0.77, 0.76), drip * 0.22);
              // Faint exhaust soot aft of funnel
              float sootZ = smoothstep(26.0, 38.0, vShipPos.z) * (1.0 - smoothstep(48.0, 68.0, vShipPos.z));
              float sootY = smoothstep(21.0, 29.0, vShipPos.y);
              float soot = sootZ * sootY * 0.22 * wAmt;
              col = mix(col, vec3(0.28, 0.29, 0.30), soot);
              diffuseColor.rgb = col;
              voRough = drip * 0.14 + soot * 0.24;`
            : variant === 'slate'
              ? /* glsl */ `
                float voRough = 0.0;
                float wAmt = clamp(uWeathering, 0.0, 1.0);
                vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
                vec3 tw = voTriW(tn);
                float mottle = voTriFbm(vShipPos, tw, 0.26);
                diffuseColor.rgb *= mix(0.92, 1.06, mottle * (0.4 + 0.6 * wAmt));
                voRough = (1.0 - mottle) * 0.10 * wAmt;`
              : variant === 'teak'
                ? /* glsl */ `
                  float voRough = 0.0;
                  float wAmt = clamp(uWeathering, 0.0, 1.0);
                  float salt = voFbm3(vShipPos.xz * 0.25 + vec2(3.1, -2.7));
                  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.58, 0.56, 0.52), smoothstep(0.42, 0.85, salt) * 0.28 * wAmt);
                  voRough = salt * 0.10 * wAmt;`
                : variant === 'stack'
                  ? /* glsl */ `
                    float voRough = 0.0;
                    float wAmt = clamp(uWeathering, 0.0, 1.0);
                    float soot = smoothstep(26.5, 32.2, vShipPos.y) * wAmt;
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.05, 0.06), soot * 0.45);
                    voRough = soot * 0.22;`
                  : /* glsl */ `
                    float voRough = 0.0;
                    float wAmt = clamp(uWeathering, 0.0, 1.0);
                    float scuff = voFbm3(vShipPos.xz * 0.32 + vec2(1.4, -5.2));
                    diffuseColor.rgb *= mix(0.92, 1.05, scuff);
                    voRough = (1.0 - scuff) * 0.10 * wAmt;`;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShipPos;
        varying vec3 vShipNorm;
        uniform float uWeathering;
        ${GLSL_VO_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${fragBody}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + voRough, 0.10, 0.96);`,
      );
  };
  return mat;
}

function bakeShipSpaceAttributes(root: THREE.Object3D, hs: VoHullScaler): void {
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
    if (!mats.some((mt) => mt && mt.userData?.vikingOctantisWeatherShader === true)) return;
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
// CanvasTexture Decal Builders (guarded for headless Node.js / Vitest)
// -----------------------------------------------------------------------------

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finishDecalMat(c: HTMLCanvasElement, roughness = 0.42): THREE.MeshStandardMaterial {
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.08,
    roughness,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeTextDecal(
  lines: Array<{ text: string; sizePx: number; yFrac: number; weight?: string; family?: string; letterSpacing?: number }>,
  w: number,
  h: number,
  color: string,
): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(w, h);
  if (!c) return null;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const ln of lines) {
    ctx.font = `${ln.weight ?? '700'} ${ln.sizePx}px ${ln.family ?? '"Times New Roman", Georgia, serif'}`;
    ctx.fillText(ln.text, w * 0.5, h * ln.yFrac);
  }
  return finishDecalMat(c);
}

/** Draws the signature Viking funnel emblem: red/white striped longship sail over dark navy Viking ship hull + "VIKING". */
function makeVikingFunnelDecal(mirror = false): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(1024, 768);
  if (!c) return null;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 768);
  ctx.save();
  if (mirror) {
    ctx.translate(1024, 0);
    ctx.scale(-1, 1);
  }

  // Stylized billowing Viking sail (red #8f1c2e stripes on crisp white)
  const sail = new Path2D();
  sail.moveTo(310, 128);
  sail.bezierCurveTo(475, 118, 635, 148, 692, 260);
  sail.bezierCurveTo(665, 360, 565, 425, 415, 428);
  sail.bezierCurveTo(500, 355, 515, 225, 310, 128);
  sail.closePath();

  ctx.save();
  ctx.clip(sail);
  ctx.fillStyle = '#f4f6f7';
  ctx.fillRect(280, 100, 440, 360);
  ctx.strokeStyle = '#8f1c2e';
  ctx.lineWidth = 22;
  for (let i = 0; i < 6; i++) {
    const sx = 335 + i * 58;
    ctx.beginPath();
    ctx.moveTo(sx - 18, 105);
    ctx.bezierCurveTo(sx + 62, 220, sx + 48, 325, sx - 28, 448);
    ctx.stroke();
  }
  ctx.restore();

  ctx.strokeStyle = '#1c2638';
  ctx.lineWidth = 7;
  ctx.stroke(sail);

  // Curved Viking longship hull sweeping underneath sail (dark navy #1a2740)
  ctx.fillStyle = '#1a2740';
  ctx.beginPath();
  ctx.moveTo(268, 378);
  ctx.bezierCurveTo(278, 446, 365, 488, 520, 486);
  ctx.bezierCurveTo(670, 484, 755, 434, 774, 344);
  ctx.bezierCurveTo(790, 275, 766, 212, 728, 186);
  ctx.bezierCurveTo(738, 226, 738, 282, 712, 336);
  ctx.bezierCurveTo(668, 422, 590, 444, 488, 444);
  ctx.bezierCurveTo(372, 444, 306, 418, 268, 378);
  ctx.closePath();
  ctx.fill();

  // Red dragon-prow highlight edge along hull inner curve
  ctx.strokeStyle = '#8f1c2e';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(298, 408);
  ctx.bezierCurveTo(375, 466, 610, 470, 718, 362);
  ctx.stroke();
  ctx.restore();

  // Crisp serif "VIKING" wordmark (always left-to-right on both sides!)
  ctx.fillStyle = '#1a2740';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 132px Georgia, "Times New Roman", serif';
  ctx.fillText('VIKING', 512, 608);

  return finishDecalMat(c, 0.36);
}

/** Draws the 3 bow-thruster circles and 2 bulbous-bow triangle markings seen in pol_detroit_bow.jpg. */
function makeBowSymbolDecal(isPort: boolean): THREE.MeshStandardMaterial | null {
  const c = makeCanvas(1024, 160);
  if (!c) return null;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 1024, 160);
  ctx.strokeStyle = '#16202b';
  ctx.fillStyle = '#16202b';
  ctx.lineWidth = 7;

  // 3 bow thruster icons (circle + X) and 2 bulbous bow triangles
  const cxList = isPort ? [250, 420, 590] : [434, 604, 774];
  for (const cx of cxList) {
    ctx.beginPath();
    ctx.arc(cx, 88, 36, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 25, 63);
    ctx.lineTo(cx + 25, 113);
    ctx.moveTo(cx + 25, 63);
    ctx.lineTo(cx - 25, 113);
    ctx.stroke();
  }
  const tList = isPort ? [130, 735] : [290, 895];
  for (const tx of tList) {
    ctx.beginPath();
    ctx.moveTo(tx - 16, 68);
    ctx.lineTo(tx + 16, 68);
    ctx.lineTo(tx, 96);
    ctx.closePath();
    ctx.fill();
  }
  return finishDecalMat(c, 0.45);
}

/** Draws Norwegian Civil Ensign flag (red field, white-fimbriated royal-blue Nordic cross). */
function makeNorwegianFlagMat(): THREE.MeshStandardMaterial {
  const c = makeCanvas(256, 176);
  if (!c) {
    return new THREE.MeshStandardMaterial({ color: '#ba0c2f', roughness: 0.82, side: THREE.DoubleSide });
  }
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ba0c2f';
  ctx.fillRect(0, 0, 256, 176);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(70, 0, 44, 176);
  ctx.fillRect(0, 66, 256, 44);
  ctx.fillStyle = '#00205b';
  ctx.fillRect(81, 0, 22, 176);
  ctx.fillRect(0, 77, 256, 22);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.80, side: THREE.DoubleSide });
}

// -----------------------------------------------------------------------------
// Lofted Hull Builder (strictly bounded within zStart..zEnd for clean z=0 split)
// -----------------------------------------------------------------------------

function buildHullBandMesh(
  hs: VoHullScaler,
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
  const zs: number[] = [];
  for (let i = 0; i <= nZ; i++) zs.push(lerp(zStart, zEnd, i / nZ));

  for (const side of [-1, 1] as const) {
    const base = pos.length / 3;
    for (let i = 0; i < zs.length; i++) {
      const zRaw = zs[i]!;
      const yLo = yLoFn(zRaw);
      const yHi = Math.max(yLo, yHiFn(zRaw));
      for (let j = 0; j <= nV; j++) {
        const fv = j / nV;
        const y = lerp(yLo, yHi, fv);
        let z = zRaw;
        if (zStart < -50 * hs.sL && zRaw < -82 * hs.sL) {
          const zLim = hs.stemZAt(y);
          if (z < zLim) z = zLim;
        }
        const x = side * hs.halfXAt(z, y);
        pos.push(x, y, z);
        uvs.push(z / (12.0 * hs.sL), y / (8.0 * hs.sD));
      }
    }
    const stride = nV + 1;
    for (let i = 0; i < zs.length - 1; i++) {
      for (let j = 0; j < nV; j++) {
        const a = base + i * stride + j;
        const b = base + (i + 1) * stride + j;
        const c = base + (i + 1) * stride + (j + 1);
        const d = base + i * stride + (j + 1);
        if (side > 0) {
          idx.push(a, c, b, a, d, c);
        } else {
          idx.push(a, b, c, a, c, d);
        }
      }
    }
  }

  if (closeBottom) {
    const base = pos.length / 3;
    for (let i = 0; i < zs.length; i++) {
      const z = zs[i]!;
      const yLo = yLoFn(z);
      const xb = hs.halfXAt(z, yLo + 0.02 * hs.sT);
      pos.push(-xb, yLo, z, xb, yLo, z);
      uvs.push(-xb / 10, z / 12, xb / 10, z / 12);
    }
    for (let i = 0; i < zs.length - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 3;
      const d = a + 2;
      idx.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds a curved hull-hugging decal or flush hull feature ribbon between zStart and zEnd. */
function buildCurvedHullRibbon(
  hs: VoHullScaler,
  side: -1 | 1,
  zStart: number,
  zEnd: number,
  yBot: number,
  yTop: number,
  offsetX: number,
  mat: THREE.Material,
  nZ = 16,
  nV = 3,
): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nZ; i++) {
    const fu = i / nZ;
    // Starboard (+1): left-to-right text reads from stern (zEnd) toward bow (zStart) -> u: 0->1 = stern->bow?
    // Wait: looking from +X toward -X: screen RIGHT is -Z (bow), screen LEFT is +Z (stern)!
    // So starboard u=0 must be at zEnd (stern, larger z) and u=1 at zStart (bow, smaller z)!
    // Port (-1): looking from -X toward +X: screen RIGHT is +Z (stern), screen LEFT is -Z (bow)!
    // So port u=0 must be at zStart (bow) and u=1 at zEnd (stern)!
    const z = side > 0 ? lerp(zEnd, zStart, fu) : lerp(zStart, zEnd, fu);
    for (let j = 0; j <= nV; j++) {
      const fv = j / nV;
      const y = lerp(yBot, yTop, fv);
      const x = side * (hs.halfXAt(z, y) + offsetX);
      pos.push(x, y, z);
      uvs.push(fu, fv);
    }
  }
  const stride = nV + 1;
  for (let i = 0; i < nZ; i++) {
    for (let j = 0; j < nV; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      // Verify outward normal:
      // For side=+1: i increases toward -Z, j increases toward +Y -> (b-a)x(d-a) = (-Z)x(+Y) = +X (outward!).
      // For side=-1: i increases toward +Z, j increases toward +Y -> (b-a)x(d-a) = (+Z)x(+Y) = -X (outward!).
      idx.push(a, b, c, a, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds the crisp straight prow front plate connecting port and starboard at the stem. */
function buildBowStemCap(hs: VoHullScaler, yLo: number, yHi: number, mat: THREE.Material, nV = 12): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= nV; j++) {
    const fv = j / nV;
    const y = lerp(yLo, yHi, fv);
    const zS = hs.stemZAt(y);
    const xTip = y < 0 ? hs.halfXAt(zS + 0.08 * hs.sL, y) : Math.max(0.06 * hs.sB, hs.halfXAt(zS + 0.12 * hs.sL, y));
    pos.push(-xTip, y, zS, xTip, y, zS);
    uvs.push(0, fv, 1, fv);
  }
  for (let j = 0; j < nV; j++) {
    const a = j * 2;
    idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Lifeboats, Tender-Lifeboat #1/#2 & Fast Rescue Boat Builders
// (Matches pol_detroit_mid.jpg & oct_milw_2025_lifeboat.jpg)
// -----------------------------------------------------------------------------

function buildTenderLifeboat(
  len: number,
  beam: number,
  h: number,
  mWhite: THREE.Material,
  mOrange: THREE.Material,
  mRubber: THREE.Material,
  mGlass: THREE.Material,
): THREE.Group {
  const grp = new THREE.Group();
  // White lower hull
  const hull = makeBox(beam, h * 0.44, len * 0.88, mWhite, 0, -h * 0.24, 0, 2.0);
  grp.add(hull);
  // Tapered bow & stern nose cones blended smoothly inside hull beam
  for (const sgn of [-1, 1] as const) {
    const nose = makeCyl(beam * 0.24, beam * 0.44, len * 0.11, mWhite, 0, -h * 0.22, sgn * (len * 0.46), 10);
    nose.rotation.x = sgn * (Math.PI / 2);
    nose.scale.set(1, 1, 0.78);
    grp.add(nose);
  }
  // Safety-orange enclosed upper cabin
  grp.add(makeBox(beam * 0.94, h * 0.48, len * 0.84, mOrange, 0, h * 0.18, 0, 2.0));
  grp.add(makeBox(beam * 0.74, h * 0.18, len * 0.72, mOrange, 0, h * 0.46, 0, 2.0));
  // Tapered orange bow & stern caps blended cleanly to cabin ends
  for (const sgn of [-1, 1] as const) {
    const cap = makeCyl(beam * 0.18, beam * 0.42, len * 0.11, mOrange, 0, h * 0.16, sgn * (len * 0.44), 10);
    cap.rotation.x = sgn * (Math.PI / 2);
    cap.scale.set(1, 1, 0.68);
    grp.add(cap);
  }
  // Signature thick black rubber D-fendering along hull sides (oct_milw_2025_lifeboat.jpg!)
  for (const side of [-1, 1] as const) {
    const fdr = makeBox(0.28, h * 0.24, len * 0.56, mRubber, side * (beam * 0.50), -h * 0.12, -len * 0.04, 1.5);
    grp.add(fdr);
    // 6 dark tinted side windows + central boarding door with crisp thin white frames
    for (let i = 0; i < 7; i++) {
      const wz = lerp(-len * 0.34, len * 0.32, i / 6);
      const isDoor = i === 3;
      const wh = isDoor ? h * 0.46 : h * 0.22;
      const wy = isDoor ? h * 0.07 : h * 0.18;
      const wd = isDoor ? len * 0.095 : len * 0.078;
      grp.add(makeBox(0.06, wh + 0.07, wd + 0.08, mWhite, side * (beam * 0.475), wy, wz, 1.0));
      grp.add(makeBox(0.08, wh, wd, mGlass, side * (beam * 0.488), wy, wz, 1.0));
    }
    // Slight upper coxswain window dome on bow end
    grp.add(makeBox(0.08, h * 0.11, len * 0.10, mGlass, side * (beam * 0.36), h * 0.46, -len * 0.22, 1.0));
  }
  return grp;
}

function buildEnclosedLifeboat(
  len: number,
  beam: number,
  h: number,
  mWhite: THREE.Material,
  mOrange: THREE.Material,
  mGlass: THREE.Material,
): THREE.Group {
  const grp = new THREE.Group();
  grp.add(makeBox(beam, h * 0.42, len * 0.80, mWhite, 0, -h * 0.22, 0, 1.8));
  grp.add(makeBox(beam * 0.90, h * 0.48, len * 0.72, mOrange, 0, h * 0.16, 0, 1.8));
  grp.add(makeBox(beam * 0.65, h * 0.18, len * 0.56, mOrange, 0, h * 0.44, 0, 1.8));
  for (const sgn of [-1, 1] as const) {
    const endW = makeCyl(beam * 0.18, beam * 0.44, len * 0.13, mWhite, 0, -h * 0.20, sgn * (len * 0.42), 10);
    endW.rotation.x = sgn * (Math.PI / 2);
    endW.scale.set(1, 1, 0.78);
    grp.add(endW);
    const endO = makeCyl(beam * 0.15, beam * 0.40, len * 0.12, mOrange, 0, h * 0.14, sgn * (len * 0.39), 10);
    endO.rotation.x = sgn * (Math.PI / 2);
    endO.scale.set(1, 1, 0.70);
    grp.add(endO);
  }
  for (const side of [-1, 1] as const) {
    grp.add(makeBox(0.08, h * 0.18, len * 0.14, mGlass, side * (beam * 0.45), h * 0.18, 0, 1.0));
  }
  return grp;
}

function buildRescueBoat(
  len: number,
  beam: number,
  h: number,
  mOrange: THREE.Material,
  mDark: THREE.Material,
): THREE.Group {
  const grp = new THREE.Group();
  grp.add(makeBox(beam, h * 0.55, len * 0.80, mOrange, 0, -h * 0.12, 0, 1.2));
  const nose = makeCyl(beam * 0.18, beam * 0.50, len * 0.25, mOrange, 0, -h * 0.08, -len * 0.45, 10);
  nose.rotation.x = -Math.PI / 2;
  grp.add(nose);
  // Inflatable sponson collar & aft steering console
  for (const side of [-1, 1] as const) {
    const tub = makeCyl(h * 0.22, h * 0.22, len * 0.82, mOrange, side * (beam * 0.44), h * 0.08, 0, 8);
    tub.rotation.x = Math.PI / 2;
    grp.add(tub);
  }
  grp.add(makeBox(beam * 0.36, h * 0.65, len * 0.22, mOrange, 0, h * 0.38, len * 0.10, 1.0));
  grp.add(makeBox(0.14, h * 0.52, 0.32, mDark, 0, h * 0.35, len * 0.44, 0.8)); // outboard
  return grp;
}

// -----------------------------------------------------------------------------
// ABB Azipod Propulsion Pod Builder (slews inside parts.rudders!)
// -----------------------------------------------------------------------------

function buildAzipodUnit(
  propDia: number,
  mPod: THREE.Material,
  mBlade: THREE.Material,
  mHub: THREE.Material,
): { pivot: THREE.Group; propGroup: THREE.Group } {
  const pivot = new THREE.Group();
  // Slewing strut descending from stern hull blister (y=0 in pivot = pod centerline!)
  const strut = makeBox(0.72, 2.35, 3.05, mPod, 0, 1.48, 0.15, 2.0);
  pivot.add(strut);
  // Hydrodynamic leading/trailing fairing caps on strut
  const strutFore = makeCyl(0.36, 0.36, 2.35, mPod, 0, 1.48, -1.38, 12);
  const strutAft = makeCyl(0.28, 0.28, 2.35, mPod, 0, 1.48, 1.65, 12);
  pivot.add(strutFore, strutAft);

  // Torpedo motor nacelle (horizontal cylinder aligned along Z axis)
  const podLen = 4.6;
  const podR = 0.88;
  const nacelle = makeCyl(podR, podR, podLen, mPod, 0, 0, 0.1, 20);
  nacelle.rotation.x = Math.PI / 2;
  pivot.add(nacelle);
  // Aft tapered tail cone
  const tail = makeCyl(0.18, podR, 1.85, mPod, 0, 0, podLen * 0.5 + 1.02, 18);
  tail.rotation.x = Math.PI / 2;
  pivot.add(tail);
  // Lower directional stabilizing fin
  pivot.add(makeBox(0.20, 1.05, 2.55, mPod, 0, -podR - 0.35, 0.55, 1.5));

  // Forward-facing PULLING propeller at z = -2.45 (rotates around local Z!)
  const propGroup = new THREE.Group();
  propGroup.position.set(0, 0, -podLen * 0.5 - 0.32);
  const hub = makeCyl(0.24, 0.58, 0.92, mHub, 0, 0, -0.22, 16);
  hub.rotation.x = -Math.PI / 2;
  propGroup.add(hub);

  const bladeR = propDia * 0.5;
  for (let b = 0; b < 4; b++) {
    const holder = new THREE.Group();
    holder.rotation.z = (b * Math.PI) / 2;
    const blade = makeBox(bladeR * 0.34, bladeR * 0.86, 0.12, mBlade, 0.08, bladeR * 0.52, 0, 1.0);
    blade.rotation.y = 0.42; // ice-class pitch angle
    blade.rotation.z = -0.14; // gentle skew
    holder.add(blade);
    propGroup.add(holder);
  }
  pivot.add(propGroup);

  return { pivot, propGroup };
}

// -----------------------------------------------------------------------------
// Main Procedural Vessel Builder
// -----------------------------------------------------------------------------

export function createVikingOctantis(options: VikingOctantisOptions = {}): THREE.Group {
  const L = options.length ?? VIKING_OCTANTIS_SPECS.loa;
  const B = options.beam ?? VIKING_OCTANTIS_SPECS.beamMoulded;
  const D = options.depth ?? VIKING_OCTANTIS_SPECS.depth;
  const T = options.draft ?? VIKING_OCTANTIS_SPECS.draft;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const initialWeathering = clamp01(options.weathering ?? 0.22);
  const initialHangarOpen = clamp01(options.hangarDoorOpen ?? 0);

  const sL = L / VIKING_OCTANTIS_SPECS.loa;
  const sB = B / VIKING_OCTANTIS_SPECS.beamMoulded;
  const sD = D / VIKING_OCTANTIS_SPECS.depth;
  const sT = T / VIKING_OCTANTIS_SPECS.draft;
  const hs = createHullScaler(sL, sB, sD, sT);

  const pal: VikingOctantisPalette = { ...DEFAULT_PALETTE, ...(options.colors ?? {}) };
  const root = new THREE.Group();
  root.name = 'VikingOctantis';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'foreGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'aftGroup';
  root.add(foreGroup, aftGroup);

  // Paired PBR maps + shader weathering controller
  const pbr = createVoPbrSuite();
  const uWeathering = { value: initialWeathering };
  const weatheredMats: Array<{ mat: THREE.MeshStandardMaterial; rMin: number; rMax: number; nMin: number; nMax: number }> = [];

  const registerPbr = (
    mat: THREE.MeshStandardMaterial,
    maps: VoPbrMapSet,
    rMin: number,
    rMax: number,
    nMin: number,
    nMax: number,
    variant?: VoWeatherVariant,
  ): THREE.MeshStandardMaterial => {
    mat.map = maps.albedo;
    mat.normalMap = maps.normal;
    mat.roughnessMap = maps.roughness;
    mat.normalScale.set(nMin, nMin);
    mat.roughness = rMin;
    if (variant) applyVoWeatherShader(mat, variant, uWeathering);
    weatheredMats.push({ mat, rMin, rMax, nMin, nMax });
    return mat;
  };

  const mHullWhite = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.hullWhite, metalness: 0.14 }),
    pbr.hullSteel, 0.36, 0.62, 0.42, 0.85, 'hull',
  );
  const mBootBlue = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.bootBlue, metalness: 0.12 }),
    pbr.hullSteel, 0.34, 0.56, 0.35, 0.72, 'bottom',
  );
  const mBottomDark = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.bottomDark, metalness: 0.10 }),
    pbr.hullSteel, 0.48, 0.74, 0.45, 0.90, 'bottom',
  );
  const mSuperWhite = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.superWhite, metalness: 0.10 }),
    pbr.superEnamel, 0.30, 0.52, 0.30, 0.66, 'super',
  );
  const mBandSlate = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.bandSlate, metalness: 0.18 }),
    pbr.superEnamel, 0.42, 0.64, 0.35, 0.70, 'slate',
  );
  const mTeak = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.teakDeck, metalness: 0.04 }),
    pbr.teakDeck, 0.68, 0.86, 0.55, 1.0, 'teak',
  );
  const mWorkDeck = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.workDeckGray, metalness: 0.08 }),
    pbr.workDeck, 0.66, 0.86, 0.48, 0.92, 'deck',
  );
  const mStackBlack = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.stackBlack, metalness: 0.24 }),
    pbr.superEnamel, 0.44, 0.68, 0.40, 0.82, 'stack',
  );
  const mGlassDark = registerPbr(
    new THREE.MeshStandardMaterial({ color: pal.glassDark, metalness: 0.28 }),
    pbr.glassCurtain, 0.16, 0.26, 0.12, 0.24,
  );
  const mGlassBridge = new THREE.MeshStandardMaterial({
    color: pal.glassBridge, roughness: 0.14, metalness: 0.36, transparent: true, opacity: 0.88,
  });
  const mGlassRail = new THREE.MeshStandardMaterial({
    color: '#7da2ba', roughness: 0.14, metalness: 0.25, transparent: true, opacity: 0.42, side: THREE.DoubleSide,
  });
  const mSafetyOrange = new THREE.MeshStandardMaterial({ color: pal.safetyOrange, roughness: 0.36, metalness: 0.08 });
  const mRubberBlack = new THREE.MeshStandardMaterial({ color: pal.rubberBlack, roughness: 0.88, metalness: 0.05 });
  const mHardwareGray = new THREE.MeshStandardMaterial({ color: pal.hardwareGray, roughness: 0.48, metalness: 0.45 });
  const mDarkSteel = new THREE.MeshStandardMaterial({ color: pal.darkSteel, roughness: 0.52, metalness: 0.55 });
  const mBronze = new THREE.MeshStandardMaterial({ color: pal.bronze, roughness: 0.28, metalness: 0.86 });
  const mWarmGlow = new THREE.MeshStandardMaterial({
    color: pal.warmGlow, emissive: pal.warmGlow, emissiveIntensity: 0.48, roughness: 0.4,
  });
  const mRecessDark = new THREE.MeshStandardMaterial({ color: pal.recessDark, roughness: 0.92, metalness: 0.05 });
  const mRadomeWhite = new THREE.MeshStandardMaterial({ color: '#f3f5f6', roughness: 0.28, metalness: 0.05 });

  // Helper to add a symmetric box into foreGroup (if z1 <= 0) or aftGroup (if z0 >= 0)
  const addBoxSplit = (
    w: number, h: number, z0: number, z1: number,
    mat: THREE.Material, x: number, y: number, tileM = 4.0,
  ) => {
    const zMin = Math.min(z0, z1);
    const zMax = Math.max(z0, z1);
    if (zMin < -0.001) {
      const fEnd = Math.min(0, zMax);
      const len = fEnd - zMin;
      if (len > 0.02) foreGroup.add(makeBox(w, h, len, mat, x, y, (zMin + fEnd) * 0.5, tileM));
    }
    if (zMax > 0.001) {
      const aStart = Math.max(0, zMin);
      const len = zMax - aStart;
      if (len > 0.02) aftGroup.add(makeBox(w, h, len, mat, x, y, (aStart + zMax) * 0.5, tileM));
    }
  };

  // ---------------------------------------------------------------------------
  // 1. LOFTED POLAR CLASS 6 HULL (strictly split at z = 0!)
  // ---------------------------------------------------------------------------
  const zStem = -102.5 * sL;
  const zTrans = VIKING_OCTANTIS_SPECS.transomZ * sL;
  const bootY = 0.42 * sD;

  // Fore hull (z = -102.5 .. 0)
  foreGroup.add(buildHullBandMesh(hs, zStem, 0, (z) => hs.bottomYAt(z), () => 0, mBottomDark, 48, 12, true));
  foreGroup.add(buildHullBandMesh(hs, zStem, 0, () => 0, () => bootY, mBootBlue, 48, 3));
  foreGroup.add(buildHullBandMesh(hs, zStem, 0, () => bootY, (z) => hs.hullTopYAt(z), mHullWhite, 48, 12));
  // Straight reverse-raked bow stem cap (bottom + boot + white topside!)
  foreGroup.add(buildBowStemCap(hs, -3.2 * sT, 0, mBottomDark, 10));
  foreGroup.add(buildBowStemCap(hs, 0, bootY, mBootBlue, 3));
  foreGroup.add(buildBowStemCap(hs, bootY, VIKING_OCTANTIS_SPECS.stemTopY * sD, mHullWhite, 12));
  // Fore main deck top cap closing top of white hull bow ("The Bow" mooring deck!)
  foreGroup.add(
    makeLoftedDeckSlab(-100.3 * sL, -65.0 * sL, 10.65 * sD, 11.40 * sD, (z) => hs.halfXAt(z, 10.8 * sD) * 0.96, mWorkDeck, 20, 0.25 * sB),
  );
  foreGroup.add(
    makeLoftedDeckSlab(-100.0 * sL, -72.0 * sL, 11.38 * sD, 11.52 * sD, (z) => hs.halfXAt(z, 11.3 * sD) * 0.94, mTeak, 16, 0.65 * sB),
  );
  // Subtle midship deck closure capping white hull inside foreGroup
  foreGroup.add(
    makeLoftedDeckSlab(-66.0 * sL, 0, 4.55 * sD, 4.74 * sD, (z) => hs.halfXAt(z, 4.7 * sD) * 0.995, mHullWhite, 16),
  );

  // Aft hull (z = 0 .. +102.5)
  aftGroup.add(buildHullBandMesh(hs, 0, zTrans, (z) => hs.bottomYAt(z), () => 0, mBottomDark, 48, 12, true));
  aftGroup.add(buildHullBandMesh(hs, 0, zTrans, () => 0, () => bootY, mBootBlue, 48, 3));
  aftGroup.add(buildHullBandMesh(hs, 0, zTrans, () => bootY, (z) => hs.hullTopYAt(z), mHullWhite, 48, 12));
  aftGroup.add(
    makeLoftedDeckSlab(0, 68.0 * sL, 4.55 * sD, 4.74 * sD, (z) => hs.halfXAt(z, 4.7 * sD) * 0.995, mHullWhite, 16),
  );
  // Solid aft transom bottom closure plate sealing stern buttock strictly inside rounded transom corners
  const sternBotHalf = hs.halfXAt(zTrans - 0.6 * sL, -0.10 * sT);
  aftGroup.add(makeBox(sternBotHalf * 1.88, 0.56 * sD, 0.72 * sL, mBottomDark, 0, -0.26 * sD, zTrans - 0.42 * sL, 3.0));
  // Aft transom face (with cutout recess framing the articulated stern Hangar Door!)
  const transHalfB = hs.halfXAt(zTrans - 0.1 * sL, 2.5 * sD);
  const doorW = 8.4 * sB;
  const doorH = 4.9 * sD;
  const doorBot = 0.48 * sD;
  // Left & right white transom cheeks beside Hangar opening
  const cheekW = transHalfB - doorW * 0.5;
  aftGroup.add(makeBox(cheekW, 8.23 * sD, 0.65 * sL, mHullWhite, -(doorW * 0.5 + cheekW * 0.5), 4.53 * sD, zTrans - 0.25 * sL, 4.0));
  aftGroup.add(makeBox(cheekW, 8.23 * sD, 0.65 * sL, mHullWhite, doorW * 0.5 + cheekW * 0.5, 4.53 * sD, zTrans - 0.25 * sL, 4.0));
  // Lower threshold sill & upper transom lintel above Hangar door
  aftGroup.add(makeBox(doorW + 0.1, 0.50 * sD, 0.65 * sL, mBootBlue, 0, 0.25 * sD, zTrans - 0.25 * sL, 3.0));
  aftGroup.add(makeBox(doorW + 0.1, (8.65 - (doorBot / sD + doorH / sD)) * sD, 0.65 * sL, mHullWhite, 0, 7.02 * sD, zTrans - 0.25 * sL, 4.0));
  // Deep Hangar bay cavity interior (lit deck/walls visible when Hangar door opens!)
  const innerHangarWall = new THREE.MeshStandardMaterial({ color: '#5c6670', roughness: 0.75, side: THREE.BackSide });
  aftGroup.add(makeBox(doorW + 0.6 * sB, doorH + 0.4 * sD, 10.5 * sL, innerHangarWall, 0, doorBot + doorH * 0.5, zTrans - 5.6 * sL, 3.0));
  // Slipway concrete ramp visible inside Hangar + warm interior light strips & rescue boat silhouette
  const ramp = makeBox(doorW * 0.62, 0.24 * sD, 10.0 * sL, mWorkDeck, 0, 0.68 * sD, zTrans - 5.2 * sL, 2.5);
  ramp.rotation.x = 0.08;
  aftGroup.add(ramp);
  aftGroup.add(makeBox(doorW * 0.56, 0.18 * sD, 6.2 * sL, mWarmGlow, 0, doorBot + doorH - 0.45 * sD, zTrans - 3.6 * sL, 2.0));
  aftGroup.add(makeBox(doorW * 0.78, 2.8 * sD, 0.35 * sL, mWorkDeck, 0, 2.2 * sD, zTrans - 8.6 * sL, 2.0));
  aftGroup.add(makeBox(doorW * 0.62, 0.28 * sD, 0.38 * sL, mSafetyOrange, 0, 1.55 * sD, zTrans - 8.4 * sL, 1.5));

  // Articulated Stern Hangar Door (swings upward/open around top hinge!)
  const hangarDoorPivot = new THREE.Group();
  hangarDoorPivot.position.set(0, doorBot + doorH, zTrans + 0.06 * sL);
  const hangarDoorLeaf = makeBox(doorW - 0.08, doorH - 0.06, 0.28 * sL, mHullWhite, 0, -(doorH * 0.5), 0, 3.0);
  hangarDoorPivot.add(hangarDoorLeaf);
  // Subtle recessed dark panel frame & seam on Hangar door
  hangarDoorPivot.add(makeBox(doorW * 0.92, doorH * 0.06, 0.34 * sL, mDarkSteel, 0, -(doorH - 0.18 * sD), 0, 2.0));
  hangarDoorPivot.add(makeBox(0.09 * sB, doorH * 0.94, 0.34 * sL, mDarkSteel, -doorW * 0.46, -doorH * 0.5, 0, 2.0));
  hangarDoorPivot.add(makeBox(0.09 * sB, doorH * 0.94, 0.34 * sL, mDarkSteel, doorW * 0.46, -doorH * 0.5, 0, 2.0));
  aftGroup.add(hangarDoorPivot);

  const setHangarDoorOpen = (openFrac: number): void => {
    const f = clamp01(openFrac);
    // Swings outward & upward toward horizontal (~95 deg open)
    hangarDoorPivot.rotation.x = -f * 1.66;
  };
  setHangarDoorOpen(initialHangarOpen);

  // 3 recessed Bow Thruster tunnels (matching the 3 circle icons on pol_detroit_bow.jpg!)
  for (const tz of [-87.5, -83.5, -79.5]) {
    const zPos = tz * sL;
    const ty = -2.25 * sT;
    const bx = hs.halfXAt(zPos, ty);
    if (bx > 0.8) {
      const tunnel = makeCyl(0.88 * sD, 0.88 * sD, bx * 2.02, mRecessDark, 0, ty, zPos, 16);
      tunnel.rotation.z = Math.PI / 2;
      foreGroup.add(tunnel);
      for (const side of [-1, 1] as const) {
        // Horizontal protective thruster grid bars
        for (const dy of [-0.36, 0.0, 0.36]) {
          foreGroup.add(makeBox(0.18 * sB, 0.09 * sD, 1.55 * sL, mHardwareGray, side * (bx + 0.02), ty + dy * sD, zPos, 1.0));
        }
      }
    }
  }

  // Forward hull features (port & starboard: FLUSH curved anchor pockets, 5-pane mooring louvers, hawseholes, portholes)
  for (const side of [-1, 1] as const) {
    // Anchor pocket (flush curved dark cavity hugging hull curvature + crisp steel anchor!)
    const az0 = -95.2 * sL;
    const az1 = -90.4 * sL;
    foreGroup.add(buildCurvedHullRibbon(hs, side, az0, az1, 1.35 * sD, 3.05 * sD, 0.04 * sB, mRecessDark, 8, 2));
    foreGroup.add(buildCurvedHullRibbon(hs, side, az0 - 0.12 * sL, az1 + 0.12 * sL, 3.05 * sD, 3.22 * sD, 0.07 * sB, mHardwareGray, 8, 1));
    // Steel anchor shank & fluke resting inside pocket
    const azMid = -92.8 * sL;
    const axMid = hs.halfXAt(azMid, 2.1 * sD);
    const tangentYaw = Math.atan2(hs.halfXAt(az1, 2.1 * sD) - hs.halfXAt(az0, 2.1 * sD), az1 - az0);
    const ancGrp = new THREE.Group();
    ancGrp.position.set(side * (axMid + 0.08 * sB), 2.1 * sD, azMid);
    ancGrp.rotation.y = side * tangentYaw;
    ancGrp.add(makeBox(0.14 * sB, 1.15 * sD, 0.36 * sL, mHardwareGray, 0, 0.05 * sD, 0, 1.0));
    ancGrp.add(makeBox(0.16 * sB, 0.28 * sD, 1.25 * sL, mDarkSteel, 0, -0.40 * sD, 0, 1.0));
    foreGroup.add(ancGrp);

    // 5-pane dark mooring window cutout right above anchor pocket (flush curved ribbon + 4 steel mullions!)
    const mz0 = -95.0 * sL;
    const mz1 = -88.2 * sL;
    foreGroup.add(buildCurvedHullRibbon(hs, side, mz0, mz1, 4.45 * sD, 6.20 * sD, 0.05 * sB, mGlassDark, 10, 2));
    for (let k = 0; k <= 5; k++) {
      const mzm = lerp(mz0, mz1, k / 5);
      foreGroup.add(buildCurvedHullRibbon(hs, side, mzm - 0.11 * sL, mzm + 0.11 * sL, 4.42 * sD, 6.24 * sD, 0.09 * sB, mDarkSteel, 2, 1));
    }
    foreGroup.add(buildCurvedHullRibbon(hs, side, mz0, mz1, 6.18 * sD, 6.32 * sD, 0.08 * sB, mDarkSteel, 10, 1));
    foreGroup.add(buildCurvedHullRibbon(hs, side, mz0, mz1, 4.34 * sD, 4.48 * sD, 0.08 * sB, mDarkSteel, 10, 1));

    // Pair of small flush recessed bow hawseholes aft of stem
    for (const hz of [-97.8, -95.8]) {
      foreGroup.add(buildCurvedHullRibbon(hs, side, (hz - 0.38) * sL, (hz + 0.38) * sL, 7.18 * sD, 7.72 * sD, 0.06 * sB, mRecessDark, 2, 1));
    }

    // Hull rub/knuckle molding strake (subtle shadow line along white hull y=2.6 m)
    addBoxSplit(0.18 * sB, 0.14 * sD, -70.0 * sL, 62.0 * sL, mHullWhite, side * (hs.halfB + 0.04 * sB), 2.55 * sD, 6.0);

    // Row of small round portholes along white hull (fore & aft)
    for (let pz = -74; pz <= 38; pz += 4.6) {
      if (Math.abs(pz) < 1.2) continue;
      if (pz > 13 && pz < 21) continue; // shell door gap
      const px = hs.halfXAt(pz * sL, 3.45 * sD);
      const hole = makeCyl(0.24 * sD, 0.24 * sD, 0.18 * sB, mGlassDark, side * (px - 0.01), 3.45 * sD, pz * sL, 10);
      hole.rotation.z = Math.PI / 2;
      if (pz < 0) foreGroup.add(hole);
      else aftGroup.add(hole);
    }

    // 4 iconic vertical narrow stern hull windows (oct_ship.jpg, pol_main.jpg, oct_port_colborne.jpg!)
    for (const wz of [72.0, 74.2, 76.4, 78.6]) {
      const wx = hs.halfXAt(wz * sL, 3.75 * sD);
      aftGroup.add(makeBox(0.28 * sB, 2.25 * sD, 0.92 * sL, mGlassDark, side * (wx - 0.04 * sB), 3.75 * sD, wz * sL, 1.5));
    }

    // Port & Starboard side Hangar / Tender shell doors (oct_ship.jpg open black bay!)
    const sdz = 85.4 * sL;
    const sdx = hs.halfXAt(sdz, 2.8 * sD);
    aftGroup.add(makeBox(0.45 * sB, 4.45 * sD, 4.2 * sL, mRecessDark, side * (sdx - 0.06 * sB), 2.75 * sD, sdz, 2.0));
    // Overhang lip over side shell door
    aftGroup.add(makeBox(0.75 * sB, 0.24 * sD, 4.8 * sL, mHullWhite, side * (sdx + 0.10 * sB), 5.05 * sD, sdz, 2.0));
  }

  // ---------------------------------------------------------------------------
  // 2. MULTI-DECK SUPERSTRUCTURE, BALCONIES & NORDIC GLAZING (strictly split!)
  // ---------------------------------------------------------------------------
  const addWindowBand = (
    z0: number,
    z1: number,
    yBot: number,
    yTop: number,
    halfX: number,
    mullionStep: number,
    bandMat: THREE.Material,
    glassMat: THREE.Material,
    slabMat: THREE.Material,
    withSlabTop = true,
    withWarmDots = false,
  ) => {
    const h = yTop - yBot;
    const yMid = (yBot + yTop) * 0.5;
    const slabH = 0.42 * sD;

    // Continuous dark-gray slate fascia backing + solid core
    addBoxSplit(halfX * 2.0 - 0.6 * sB, h, z0, z1, bandMat, 0, yMid, 5.0);
    // White overhanging floor/ceiling deck slab above
    if (withSlabTop) {
      addBoxSplit(halfX * 2.0 + 0.12 * sB, slabH, z0 - 0.35 * sL, z1 + 0.35 * sL, slabMat, 0, yTop + slabH * 0.5, 5.0);
    }

    // Individual Nordic balcony / cabin recessed glass windows + crisp mullion frames!
    for (const side of [-1, 1] as const) {
      const zMin = Math.min(z0, z1);
      const zMax = Math.max(z0, z1);
      const winStart = zMin + mullionStep * 0.65;
      const winEnd = zMax - mullionStep * 0.65;
      for (let zc = winStart; zc <= winEnd; zc += mullionStep) {
        if (Math.abs(zc) < mullionStep * 0.52) continue; // strict z=0 clearance!
        const grp = zc < 0 ? foreGroup : aftGroup;
        const winW = mullionStep * 0.72;
        grp.add(makeBox(0.24 * sB, h * 0.76, winW, glassMat, side * (halfX - 0.25 * sB), yMid + h * 0.02, zc, 2.5));
        // Subtle vertical center divider
        grp.add(makeBox(0.28 * sB, h * 0.78, 0.16 * sL, mDarkSteel, side * (halfX - 0.23 * sB), yMid + h * 0.02, zc, 1.0));
        // Subtle warm cabin glow on occasional cabins
        if (withWarmDots && Math.abs(Math.sin(zc * 0.37 + yBot * 1.13)) > 0.76) {
          grp.add(makeBox(0.10 * sB, h * 0.44, winW * 0.48, mWarmGlow, side * (halfX - 0.31 * sB), yMid + h * 0.04, zc + winW * 0.12, 1.0));
        }
      }
    }
  };

  // Row 1 (Lower midship gray cabin band under lifeboats: y = 4.70 .. 7.30, z = -24 .. +42)
  addWindowBand(-24.0 * sL, 42.0 * sL, 4.72 * sD, 7.30 * sD, 11.72 * sB, 3.8 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);
  // Crisp 45-deg chamfered trapezoid slate ends on Row 1 (matches pol_detroit_mid.jpg bottom!)
  for (const side of [-1, 1] as const) {
    const r1ForePts: Array<[number, number]> = [
      [-26.6 * sL, 7.30 * sD],
      [-23.8 * sL, 7.30 * sD],
      [-23.8 * sL, 4.72 * sD],
      [-24.0 * sL, 4.72 * sD],
    ];
    const r1AftPts: Array<[number, number]> = [
      [41.8 * sL, 7.30 * sD],
      [44.6 * sL, 7.30 * sD],
      [42.0 * sL, 4.72 * sD],
      [41.8 * sL, 4.72 * sD],
    ];
    foreGroup.add(makeExtrudeZ(r1ForePts, 0.65 * sB, mBandSlate, side * (11.38 * sB), 3.0));
    aftGroup.add(makeExtrudeZ(r1AftPts, 0.65 * sB, mBandSlate, side * (11.38 * sB), 3.0));
  }
  // Crisp solid white hull filler cheeks closing seamless transition forward (-86..-24) & aft (+42..+86) with ZERO dark gaps!
  foreGroup.add(
    makeLoftedDeckSlab(-84.5 * sL, -24.0 * sL, 4.65 * sD, 7.72 * sD, (z) => hs.halfXAt(z, 6.2 * sD) * 0.992, mHullWhite, 22, 0.06 * sB),
  );
  aftGroup.add(
    makeLoftedDeckSlab(42.0 * sL, 86.0 * sL, 4.65 * sD, 7.72 * sD, (z) => hs.halfXAt(z, 6.2 * sD) * 0.992, mHullWhite, 18, 0.06 * sB),
  );

  // Row 2 (Deck 3 continuous slate band: y = 7.72 .. 10.30, interrupted for lifeboat recess z = -11.0 .. +29.5!)
  addWindowBand(-72.0 * sL, -11.0 * sL, 7.72 * sD, 10.30 * sD, 11.70 * sB, 4.4 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);
  // Forward swept-angled slate bow cheek extension (Deck 3, flush with curved hull — pol_detroit_bow.jpg!)
  foreGroup.add(makeLoftedDeckSlab(-84.5 * sL, -72.0 * sL, 7.72 * sD, 10.30 * sD, (z) => hs.halfXAt(z, 9.0 * sD) * 0.96, mBandSlate, 10));
  foreGroup.add(makeLoftedDeckSlab(-84.5 * sL, -72.0 * sL, 10.30 * sD, 10.72 * sD, (z) => hs.halfXAt(z, 10.3 * sD) * 0.98, mSuperWhite, 10));
  // Aft Row 2 beyond lifeboat recess (z = +29.5 .. +82.0)
  addWindowBand(29.5 * sL, 82.0 * sL, 7.72 * sD, 10.30 * sD, 11.48 * sB, 4.4 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);

  // Row 3 (Deck 4 continuous slate band: y = 10.72 .. 13.45, interrupted for lifeboat recess z = -11.0 .. +29.5!)
  addWindowBand(-70.0 * sL, -11.0 * sL, 10.72 * sD, 13.45 * sD, 11.68 * sB, 4.4 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);
  addWindowBand(29.5 * sL, 77.5 * sL, 10.72 * sD, 13.45 * sD, 11.42 * sB, 4.4 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);

  // Forward "The Bow" & "Explorers' Lounge" lower glass step (z = -80.5 .. -70.0, y = 10.72 .. 13.45)
  foreGroup.add(makeLoftedDeckSlab(-80.0 * sL, -70.0 * sL, 10.72 * sD, 13.45 * sD, (z) => hs.halfXAt(z, 11.8 * sD) * 0.90, mGlassDark, 8));
  foreGroup.add(makeLoftedDeckSlab(-80.8 * sL, -70.0 * sL, 13.45 * sD, 13.90 * sD, (z) => hs.halfXAt(z, 13.5 * sD) * 0.93, mSuperWhite, 8));

  // White structural recessed core behind the 2-deck Lifeboat & Tender alcove (z = -11.0 .. +29.5, y = 7.72 .. 13.85!)
  addBoxSplit(15.6 * sB, 6.15 * sD, -11.0 * sL, 29.5 * sL, mSuperWhite, 0, 10.78 * sD, 4.5);
  // Crisp white overhead soffit canopy framing lifeboat alcove
  addBoxSplit(23.5 * sB, 0.45 * sD, -11.2 * sL, 29.8 * sL, mSuperWhite, 0, 13.68 * sD, 4.5);
  // Floor ledge of lifeboat alcove
  addBoxSplit(23.5 * sB, 0.38 * sD, -11.2 * sL, 29.8 * sL, mWorkDeck, 0, 7.62 * sD, 4.5);
  // Structural white vertical bulkhead pillars framing the boat bays (matching pol_detroit_mid.jpg!)
  for (const pillarZ of [-10.9, -0.35, 14.3, 23.6, 29.4]) {
    const grp = pillarZ < 0 ? foreGroup : aftGroup;
    for (const side of [-1, 1] as const) {
      grp.add(makeBox(3.8 * sB, 6.0 * sD, 0.65 * sL, mSuperWhite, side * (9.75 * sB), 10.72 * sD, pillarZ * sL, 3.0));
    }
  }

  // Row 4 (Deck 5 continuous slate band right OVER the lifeboat alcove: y = 13.90 .. 16.40!)
  addWindowBand(-68.0 * sL, 74.5 * sL, 13.90 * sD, 16.40 * sD, 11.65 * sB, 4.4 * sL, mBandSlate, mGlassDark, mSuperWhite, true, true);
  // Forward Deck 5 panoramic glass tier (z = -76.0 .. -68.0) with crisp white mullions
  foreGroup.add(makeLoftedDeckSlab(-75.5 * sL, -68.0 * sL, 13.90 * sD, 16.40 * sD, (z) => hs.halfXAt(z, 14.5 * sD) * 0.90, mGlassDark, 8));
  for (let mx = -7.5; mx <= 7.5; mx += 3.0) {
    foreGroup.add(makeBox(0.18 * sB, 2.48 * sD, 0.24 * sL, mSuperWhite, mx * sB, 15.15 * sD, -75.5 * sL, 1.0));
  }
  foreGroup.add(makeLoftedDeckSlab(-76.5 * sL, -68.0 * sL, 16.40 * sD, 16.86 * sD, (z) => hs.halfXAt(z, 16.5 * sD) * 0.93, mSuperWhite, 8));

  // Row 5 (Deck 6 — continuous dark panoramic lounge/promenade glazing: y = 16.86 .. 19.60!)
  addWindowBand(-65.0 * sL, 67.0 * sL, 16.86 * sD, 19.60 * sD, 11.35 * sB, 4.2 * sL, mGlassDark, mGlassDark, mSuperWhite, true, true);
  // Crisp warm teak promenade handrail wrapping Deck 6 (signature horizontal line on pol_detroit_bow.jpg!)
  for (const side of [-1, 1] as const) {
    addBoxSplit(0.18 * sB, 0.16 * sD, -72.0 * sL, 68.0 * sL, mTeak, side * (11.55 * sB), 17.85 * sD, 3.0);
  }
  // Forward raked Explorers' Lounge dark glazing wrapping bow (z = -72.0 .. -65.0)
  foreGroup.add(makeLoftedDeckSlab(-71.8 * sL, -64.5 * sL, 16.86 * sD, 19.55 * sD, (z) => 10.6 * sB * lerp(0.84, 1.0, clamp((z + 71.8 * sL) / (7.3 * sL), 0, 1)), mGlassDark, 8));
  for (let mx = -7.2; mx <= 7.2; mx += 2.4) {
    foreGroup.add(makeBox(0.18 * sB, 2.66 * sD, 0.24 * sL, mSuperWhite, mx * sB, 18.22 * sD, -71.82 * sL, 1.0));
  }
  foreGroup.add(makeLoftedDeckSlab(-72.8 * sL, -64.5 * sL, 19.55 * sD, 20.02 * sD, (z) => 10.9 * sB * lerp(0.84, 1.0, clamp((z + 72.8 * sL) / (8.3 * sL), 0, 1)), mSuperWhite, 8));

  // ---------------------------------------------------------------------------
  // 3. NAVIGATION BRIDGE, CANTILEVERED WINGS & FORWARD CROWN (Deck 7 & 8)
  // ---------------------------------------------------------------------------
  // Deck 7 bridge house block (z = -69.5 .. -52.0, y = 20.02 .. 22.85)
  foreGroup.add(makeBox(20.6 * sB, 2.75 * sD, 16.5 * sL, mSuperWhite, 0, 21.40 * sD, -60.2 * sL, 4.5));
  // Dark angled forward panoramic bridge windshield band + crisp white vertical mullions
  const brGlass = makeBox(19.8 * sB, 2.15 * sD, 5.2 * sL, mGlassBridge, 0, 21.55 * sD, -67.8 * sL, 3.0);
  brGlass.rotation.x = 0.22; // authentic outward-top marine anti-glare rake!
  foreGroup.add(brGlass);
  for (let mx = -8.4; mx <= 8.4; mx += 2.8) {
    const mul = makeBox(0.18 * sB, 2.22 * sD, 0.34 * sL, mSuperWhite, mx * sB, 21.55 * sD, -70.35 * sL, 1.0);
    mul.rotation.x = 0.22;
    foreGroup.add(mul);
  }
  // Subtle interior helm console silhouette visible behind glass
  foreGroup.add(makeBox(14.5 * sB, 0.95 * sD, 1.4 * sL, mDarkSteel, 0, 20.85 * sD, -68.2 * sL, 2.0));
  // Sleek white overhanging bridge roof eyebrow
  foreGroup.add(makeBox(22.2 * sB, 0.56 * sD, 19.8 * sL, mSuperWhite, 0, 22.92 * sD, -60.8 * sL, 4.5));

  // Wide cantilevered BRIDGE WINGS overhanging past hull beam (outer span 28.4 m!)
  const wingHalfSpan = VIKING_OCTANTIS_SPECS.bridgeWingSpan * 0.5 * sB; // 14.2 m
  for (const side of [-1, 1] as const) {
    const wingLen = 5.4 * sL;
    const wingW = wingHalfSpan - 10.2 * sB;
    const wx = side * (10.2 * sB + wingW * 0.5);
    const wz = -66.0 * sL;
    foreGroup.add(makeBox(wingW, 0.42 * sD, wingLen, mSuperWhite, wx, 20.22 * sD, wz, 2.5));
    // Curved white wing cab wall + panoramic wing glass + open observation tip
    foreGroup.add(makeBox(wingW * 0.72, 2.05 * sD, wingLen * 0.74, mGlassBridge, side * (10.2 * sB + wingW * 0.36), 21.45 * sD, wz, 2.5));
    foreGroup.add(makeBox(wingW, 0.38 * sD, wingLen, mSuperWhite, wx, 22.72 * sD, wz, 2.5));
    // Wing bottom support diagonal bracket strut anchored cleanly inside Deck 5 fascia slab
    foreGroup.add(
      makeRod(
        new THREE.Vector3(side * (10.45 * sB), 18.85 * sD, wz),
        new THREE.Vector3(side * (wingHalfSpan - 0.7 * sB), 20.1 * sD, wz),
        0.22 * sD,
        mSuperWhite,
        8,
      ),
    );
    // Wing-tip white handrail, vertical stanchions & glass windbreak
    foreGroup.add(makeBox(0.14 * sB, 1.05 * sD, wingLen * 0.92, mGlassRail, side * (wingHalfSpan - 0.08 * sB), 20.95 * sD, wz, 1.5));
    foreGroup.add(makeBox(0.16 * sB, 0.09 * sD, wingLen * 0.94, mTeak, side * (wingHalfSpan - 0.08 * sB), 21.50 * sD, wz, 1.5));
    for (const sz of [-wingLen * 0.42, 0, wingLen * 0.42]) {
      foreGroup.add(makeBox(0.08 * sB, 1.08 * sD, 0.08 * sL, mSuperWhite, side * (wingHalfSpan - 0.08 * sB), 20.96 * sD, wz + sz, 1.0));
    }
    // Exterior forward angled side stairs descending from Deck 5 to "The Bow" (pol_detroit_bow.jpg!)
    const stair = makeBox(1.1 * sB, 0.24 * sD, 5.2 * sL, mSuperWhite, side * (8.4 * sB), 12.65 * sD, -79.2 * sL, 2.0);
    stair.rotation.x = -0.52;
    foreGroup.add(stair);
  }

  // Mid-Deck 7 open teak Sun / Pool deck spanning aft of bridge (-52 .. +66 m)
  addBoxSplit(22.2 * sB, 0.42 * sD, -52.0 * sL, 66.0 * sL, mTeak, 0, 20.18 * sD, 5.0);
  // Side glass windbreak railings along upper sun deck
  for (const side of [-1, 1] as const) {
    addBoxSplit(0.12 * sB, 1.25 * sD, -52.0 * sL, 64.0 * sL, mGlassRail, side * (10.95 * sB), 21.02 * sD, 4.0);
    addBoxSplit(0.18 * sB, 0.12 * sD, -52.0 * sL, 64.0 * sL, mSuperWhite, side * (10.95 * sB), 21.68 * sD, 4.0);
  }
  // Upper Deck 7 aft-of-bridge lounge house blocks (forward of funnel!)
  addBoxSplit(17.8 * sB, 2.55 * sD, -52.0 * sL, -22.0 * sL, mSuperWhite, 0, 21.65 * sD, 5.0);
  addBoxSplit(18.2 * sB, 1.85 * sD, -51.0 * sL, -24.0 * sL, mGlassDark, 0, 21.75 * sD, 4.0);
  // Upper Deck 8 Observation Crown dome above bridge (sleek lower profile matching pol_detroit_bow.jpg!)
  const crownPts: Array<[number, number]> = [
    [-58.4 * sL, 23.15 * sD],
    [-30.5 * sL, 23.15 * sD],
    [-30.5 * sL, 25.35 * sD],
    [-55.6 * sL, 25.35 * sD],
  ];
  foreGroup.add(makeExtrudeZ(crownPts, 15.6 * sB, mSuperWhite, 0, 4.5));
  const crownGlassPts: Array<[number, number]> = [
    [-58.1 * sL, 23.48 * sD],
    [-55.9 * sL, 25.08 * sD],
    [-55.3 * sL, 25.08 * sD],
    [-57.5 * sL, 23.48 * sD],
  ];
  foreGroup.add(makeExtrudeZ(crownGlassPts, 14.6 * sB, mGlassBridge, 0, 3.0));
  for (let cmx = -6.0; cmx <= 6.0; cmx += 3.0) {
    const cm = makeBox(0.22 * sB, 2.05 * sD, 0.36 * sL, mSuperWhite, cmx * sB, 24.30 * sD, -57.1 * sL, 1.0);
    cm.rotation.x = 0.88;
    foreGroup.add(cm);
  }
  foreGroup.add(makeBox(16.0 * sB, 0.34 * sD, 26.2 * sL, mSuperWhite, 0, 25.42 * sD, -43.0 * sL, 4.5));
  // Side glass along crown with white mullions
  for (const side of [-1, 1] as const) {
    foreGroup.add(makeBox(0.24 * sB, 1.45 * sD, 22.0 * sL, mGlassDark, side * (7.82 * sB), 24.25 * sD, -43.2 * sL, 3.5));
    for (let mz = -52.0; mz <= -34.0; mz += 4.5) {
      foreGroup.add(makeBox(0.28 * sB, 1.50 * sD, 0.24 * sL, mSuperWhite, side * (7.84 * sB), 24.25 * sD, mz * sL, 1.5));
    }
  }

  // Forward Pool / Sun deck area (-22 .. +22) with white deck cabanas & teak loungers
  addBoxSplit(15.0 * sB, 2.25 * sD, -21.0 * sL, -4.0 * sL, mSuperWhite, 0, 21.48 * sD, 4.5);
  addBoxSplit(15.6 * sB, 0.40 * sD, -21.5 * sL, -3.5 * sL, mSuperWhite, 0, 22.80 * sD, 4.5);
  // Retractable glass pool conservatory skylight (just forward & aft of funnel!)
  addBoxSplit(10.8 * sB, 1.95 * sD, 5.0 * sL, 21.5 * sL, mGlassRail, 0, 21.35 * sD, 3.0);
  for (let rz = 6.0; rz <= 21.0; rz += 3.0) {
    aftGroup.add(makeBox(11.1 * sB, 0.22 * sD, 0.28 * sL, mSuperWhite, 0, 22.35 * sD, rz * sL, 2.0));
  }
  // Aft white arched Aquavit conservatory dome behind funnel (z = +48 .. +59 m, visible in pol_detroit_full.jpg!)
  const dome = makeCyl(5.6 * sB, 5.6 * sB, 10.5 * sL, mGlassRail, 0, 21.4 * sD, 53.5 * sL, 18);
  dome.rotation.x = Math.PI / 2;
  dome.scale.set(1, 1, 0.56);
  aftGroup.add(dome);
  for (let dz = 49.0; dz <= 58.0; dz += 2.25) {
    const rib = makeCyl(5.72 * sB, 5.72 * sB, 0.22 * sL, mSuperWhite, 0, 21.4 * sD, dz * sL, 18);
    rib.rotation.x = Math.PI / 2;
    rib.scale.set(1, 1, 0.56);
    aftGroup.add(rib);
  }

  // Sun deck white loungers (instanced)
  for (const side of [-1, 1] as const) {
    for (let lz = -34; lz <= 18; lz += 5.2) {
      if (Math.abs(lz) < 1.2) continue;
      if (lz > -22 && lz < -3) continue;
      const grp = lz < 0 ? foreGroup : aftGroup;
      grp.add(makeBox(0.85 * sB, 0.36 * sD, 1.95 * sL, mSuperWhite, side * (8.4 * sB), 20.56 * sD, lz * sL, 1.5));
    }
  }

  // 4 LARGE WHITE SPHERICAL VSAT RADOMES (exact stations from pol_detroit_full.jpg!)
  const addRadome = (grp: THREE.Group, x: number, yDeck: number, z: number, radius: number) => {
    grp.add(makeCyl(radius * 0.58, radius * 0.72, 1.45 * sD, mSuperWhite, x, yDeck + 0.72 * sD, z, 14));
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 14), mRadomeWhite);
    sphere.position.set(x, yDeck + 1.45 * sD + radius * 0.88, z);
    grp.add(sphere);
  };
  // Forward twin domes (-17.4 & -12.8 m)
  addRadome(foreGroup, -4.1 * sB, 22.85 * sD, -17.4 * sL, 2.08 * sB);
  addRadome(foreGroup, 4.1 * sB, 22.85 * sD, -12.8 * sL, 2.08 * sB);
  // Aft twin domes (+62.2 & +66.8 m)
  addRadome(aftGroup, -4.0 * sB, 20.42 * sD, 62.2 * sL, 1.92 * sB);
  addRadome(aftGroup, 4.0 * sB, 20.42 * sD, 66.8 * sL, 1.92 * sB);

  // ---------------------------------------------------------------------------
  // 4. LIFEBOATS, TENDER #1/#2 & FAST RESCUE BOAT (inside 2-deck recess!)
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    const xBoat = side * (9.82 * sB);
    // Global Davit sculpted white crane + 6 cylindrical liferaft canisters in FORE recess bay (z = -10.2 .. -1.2)
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      for (const rowY of [8.55, 9.65]) {
        const canister = makeCyl(0.42 * sD, 0.42 * sD, 1.32 * sL, mRadomeWhite, side * (9.35 * sB), rowY * sD, (-9.4 + rIdx * 1.45) * sL, 12);
        canister.rotation.x = Math.PI / 2;
        foreGroup.add(canister);
      }
    }
    // Global Davit pedestal + hydraulic slewing boom
    foreGroup.add(makeCyl(0.32 * sB, 0.42 * sB, 2.2 * sD, mSuperWhite, side * (9.55 * sB), 10.6 * sD, -3.2 * sL, 10));
    const boom = makeBox(0.55 * sB, 0.48 * sD, 4.4 * sL, mSuperWhite, side * (9.55 * sB), 11.75 * sD, -5.2 * sL, 1.5);
    boom.rotation.x = -0.14;
    foreGroup.add(boom);

    // Large Tender-Lifeboat #1 (stbd) / #2 (port) (z = +0.55 .. +13.65, strictly inside aftGroup!)
    const tender = buildTenderLifeboat(12.2 * sL, 3.20 * sB, 3.15 * sD, mSuperWhite, mSafetyOrange, mRubberBlack, mGlassDark);
    tender.position.set(xBoat, 10.35 * sD, 7.1 * sL);
    aftGroup.add(tender);
    // Twin overhead white Global Davit arms + lower cradle chocks
    for (const dz of [2.1, 12.1]) {
      aftGroup.add(makeBox(3.4 * sB, 0.48 * sD, 0.58 * sL, mSuperWhite, side * (9.4 * sB), 13.05 * sD, dz * sL, 1.5));
      aftGroup.add(makeBox(0.36 * sB, 1.65 * sD, 0.42 * sL, mHardwareGray, side * (10.55 * sB), 12.2 * sD, dz * sL, 1.2));
      aftGroup.add(makeBox(1.8 * sB, 0.95 * sD, 0.45 * sL, mHardwareGray, side * (9.5 * sB), 8.28 * sD, dz * sL, 1.2));
    }

    // Medium Enclosed Lifeboat #3 (stbd) / #4 (port) (z = +15.0 .. +23.0)
    const lb = buildEnclosedLifeboat(7.5 * sL, 2.95 * sB, 2.85 * sD, mSuperWhite, mSafetyOrange, mGlassDark);
    lb.position.set(xBoat, 10.45 * sD, 19.0 * sL);
    aftGroup.add(lb);
    for (const dz of [16.0, 22.0]) {
      aftGroup.add(makeBox(3.1 * sB, 0.42 * sD, 0.50 * sL, mSuperWhite, side * (9.4 * sB), 12.95 * sD, dz * sL, 1.5));
      aftGroup.add(makeBox(1.6 * sB, 0.92 * sD, 0.42 * sL, mHardwareGray, side * (9.5 * sB), 8.26 * sD, dz * sL, 1.2));
    }

    // Small Fast Rescue / MOB Boat (z = +24.3 .. +28.9)
    const mob = buildRescueBoat(4.2 * sL, 1.95 * sB, 1.60 * sD, mSafetyOrange, mDarkSteel);
    mob.position.set(xBoat, 9.75 * sD, 26.6 * sL);
    aftGroup.add(mob);
    aftGroup.add(makeBox(2.4 * sB, 0.34 * sD, 0.42 * sL, mSuperWhite, side * (9.5 * sB), 11.45 * sD, 26.6 * sL, 1.2));
  }

  // ---------------------------------------------------------------------------
  // 5. ICONIC VIKING FUNNEL (strictly inside aftGroup: z = +23.5 .. +48.5 m)
  // ---------------------------------------------------------------------------
  const funnelHalfW = 4.65 * sB;
  // Base deckhouse plinth supporting funnel
  aftGroup.add(makeBox(13.8 * sB, 3.0 * sD, 24.5 * sL, mSuperWhite, 0, 21.72 * sD, 35.8 * sL, 4.5));
  // Lower sculpted white funnel body (rounded shield base matching pol_detroit_mid.jpg!)
  const fWhitePts: Array<[number, number]> = [
    [28.2 * sL, 23.15 * sD],
    [41.5 * sL, 23.15 * sD],
    [39.2 * sL, 29.85 * sD],
    [28.8 * sL, 29.85 * sD],
  ];
  aftGroup.add(makeExtrudeZ(fWhitePts, funnelHalfW * 2.0, mSuperWhite, 0, 4.5));
  // Forward jet-black louvered intake slope extending down to Deck 8 plinth (matches pol_detroit_mid.jpg!)
  const fBlackForePts: Array<[number, number]> = [
    [23.5 * sL, 23.15 * sD],
    [28.8 * sL, 23.15 * sD],
    [29.2 * sL, 31.35 * sD],
    [26.2 * sL, 31.35 * sD],
  ];
  aftGroup.add(makeExtrudeZ(fBlackForePts, funnelHalfW * 1.72, mStackBlack, 0, 3.5));
  // Jet-black horizontally louvered exhaust stack upper box
  const fBlackPts: Array<[number, number]> = [
    [26.0 * sL, 27.6 * sD],
    [41.2 * sL, 27.6 * sD],
    [39.0 * sL, 31.35 * sD],
    [28.4 * sL, 31.35 * sD],
  ];
  aftGroup.add(makeExtrudeZ(fBlackPts, funnelHalfW * 1.66, mStackBlack, 0, 3.5));
  // 3D horizontal louver ribs across black stack sides & forward intake slope
  for (let ly = 23.7; ly <= 31.0; ly += 0.50) {
    if (ly < 27.6) {
      const fH = (ly - 23.15) / (31.35 - 23.15);
      const zFore = lerp(23.5, 26.2, fH) * sL;
      const zAft = lerp(28.8, 29.2, fH) * sL;
      aftGroup.add(makeBox(funnelHalfW * 1.76, 0.14 * sD, zAft - zFore, mDarkSteel, 0, ly * sD, (zFore + zAft) * 0.5, 2.0));
    } else {
      const fH = (ly - 27.6) / (31.35 - 27.6);
      const lLen = lerp(15.2, 10.6, fH) * sL;
      const lZ = lerp(33.6, 33.7, fH) * sL;
      aftGroup.add(makeBox(funnelHalfW * 1.72, 0.14 * sD, lLen, mDarkSteel, 0, ly * sD, lZ, 2.0));
    }
  }
  // 6 vertical black exhaust pipes poking from funnel top (2 rows of 3 — exact match to pol_detroit_mid.jpg!)
  for (const side of [-1, 1] as const) {
    for (const pz of [30.2, 33.4, 36.6]) {
      aftGroup.add(makeCyl(0.58 * sB, 0.64 * sB, 1.35 * sD, mStackBlack, side * (1.85 * sB), 31.82 * sD, pz * sL, 12));
    }
  }
  // Slender black vertical antenna spike on forward top edge of black funnel casing (pol_detroit_mid.jpg)
  aftGroup.add(makeCyl(0.06 * sB, 0.12 * sB, 2.85 * sD, mStackBlack, 0, 32.75 * sD, 28.4 * sL, 8));
  // Iconic aft sweeping WHITE horizontal slatted fairing with solid dark louvered backing wedge!
  const aftWedgePts: Array<[number, number]> = [
    [40.6 * sL, 23.15 * sD],
    [48.2 * sL, 23.15 * sD],
    [40.6 * sL, 29.85 * sD],
  ];
  aftGroup.add(makeExtrudeZ(aftWedgePts, funnelHalfW * 1.44, mDarkSteel, 0, 3.5));
  for (let i = 0; i < 11; i++) {
    const f = i / 10;
    const sy = lerp(23.5, 29.6, f) * sD;
    const sz = lerp(47.8, 40.6, f) * sL;
    aftGroup.add(makeBox(funnelHalfW * 1.56, 0.28 * sD, 1.55 * sL, mSuperWhite, 0, sy, sz, 2.5));
  }
  // Crisp CanvasTexture Viking Longship Emblem + "VIKING" decals (~15% larger & higher on white shield!)
  const vLogoStbd = makeVikingFunnelDecal(false);
  const vLogoPort = makeVikingFunnelDecal(true);
  if (vLogoStbd) {
    const pS = new THREE.Mesh(new THREE.PlaneGeometry(11.6 * sL, 6.9 * sD), vLogoStbd);
    pS.position.set(funnelHalfW + 0.08 * sB, 26.6 * sD, 34.6 * sL);
    pS.rotation.y = Math.PI / 2;
    aftGroup.add(pS);
  }
  if (vLogoPort) {
    const pP = new THREE.Mesh(new THREE.PlaneGeometry(11.6 * sL, 6.9 * sD), vLogoPort);
    pP.position.set(-(funnelHalfW + 0.08 * sB), 26.6 * sD, 34.6 * sL);
    pP.rotation.y = -Math.PI / 2;
    aftGroup.add(pP);
  }

  // ---------------------------------------------------------------------------
  // 6. FORWARD RADAR MAST, DUAL ROTATING SCANNERS & FLAGS
  // ---------------------------------------------------------------------------
  const mastBaseZ = -53.2 * sL;
  const mastBaseY = 25.8 * sD;
  // Sleek swept white A-frame radar mast matching pol_detroit_bow.jpg
  const mastPts: Array<[number, number]> = [
    [-55.2 * sL, mastBaseY],
    [-49.5 * sL, mastBaseY],
    [-52.2 * sL, 30.8 * sD],
    [-54.4 * sL, 30.8 * sD],
  ];
  foreGroup.add(makeExtrudeZ(mastPts, 2.8 * sB, mSuperWhite, 0, 2.5));
  // Lower forward radar platform & auxiliary spinning S-band scanner
  foreGroup.add(makeBox(5.8 * sB, 0.28 * sD, 2.4 * sL, mSuperWhite, 0, 28.6 * sD, -56.2 * sL, 2.0));
  const auxRadar = new THREE.Group();
  auxRadar.position.set(0, 29.35 * sD, -56.8 * sL);
  auxRadar.add(makeCyl(0.28 * sB, 0.34 * sB, 0.9 * sD, mRadomeWhite, 0, -0.35 * sD, 0, 10));
  auxRadar.add(makeBox(3.4 * sB, 0.22 * sD, 0.32 * sL, mRadomeWhite, 0, 0.15 * sD, 0, 1.5));
  foreGroup.add(auxRadar);

  // Upper mast pole + crossbar + primary spinning X-band radar scanner
  foreGroup.add(makeBox(6.8 * sB, 0.26 * sD, 1.8 * sL, mSuperWhite, 0, 30.85 * sD, -53.2 * sL, 2.0));
  foreGroup.add(makeCyl(0.20 * sB, 0.34 * sB, 3.6 * sD, mSuperWhite, 0, 32.65 * sD, -53.2 * sL, 12));
  foreGroup.add(makeBox(4.8 * sB, 0.16 * sD, 0.16 * sL, mSuperWhite, 0, 32.9 * sD, -53.2 * sL, 1.5));
  const primaryRadar = new THREE.Group();
  primaryRadar.position.set(0, 31.65 * sD, -53.9 * sL);
  primaryRadar.add(makeCyl(0.26 * sB, 0.30 * sB, 0.72 * sD, mRadomeWhite, 0, -0.32 * sD, 0, 10));
  primaryRadar.add(makeBox(4.2 * sB, 0.24 * sD, 0.34 * sL, mRadomeWhite, 0, 0.10 * sD, 0, 1.5));
  foreGroup.add(primaryRadar);

  // Bow jackstaff & stern Norwegian Ensign flagstaff
  foreGroup.add(makeCyl(0.06 * sB, 0.09 * sB, 4.8 * sD, mSuperWhite, 0, 13.8 * sD, -99.8 * sL, 8));
  const mastFlags: THREE.Group[] = [];
  const flagMat = makeNorwegianFlagMat();
  // Aft stern flagstaff on Finse Terrace
  aftGroup.add(makeCyl(0.07 * sB, 0.11 * sB, 5.4 * sD, mSuperWhite, 0, 11.4 * sD, 100.2 * sL, 8));
  const sternFlagPivot = new THREE.Group();
  sternFlagPivot.position.set(0, 13.3 * sD, 100.2 * sL);
  const sternFlagMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.6 * sL, 2.3 * sD), flagMat);
  sternFlagMesh.position.set(0, 0, 1.8 * sL);
  sternFlagMesh.rotation.y = Math.PI / 2;
  sternFlagPivot.add(sternFlagMesh);
  aftGroup.add(sternFlagPivot);
  mastFlags.push(sternFlagPivot);

  // ---------------------------------------------------------------------------
  // 7. AFT CASCADES — THE AULA & FINSE TERRACE (z = +65 .. +102.5 m)
  // ---------------------------------------------------------------------------
  // Iconic diagonal sweeping white side cheek wings descending from Deck 6 down to Finse Terrace
  for (const side of [-1, 1] as const) {
    const cheekPts: Array<[number, number]> = [
      [66.5 * sL, 19.6 * sD],
      [71.5 * sL, 19.6 * sD],
      [89.5 * sL, 8.65 * sD],
      [84.5 * sL, 8.65 * sD],
    ];
    aftGroup.add(makeExtrudeZ(cheekPts, 0.85 * sB, mSuperWhite, side * (11.12 * sB), 4.0));
  }
  // The Aula curved wraparound panoramic dark glass stern arc (matches pol_tor_dep_6.jpg & pol_detroit_full.jpg!)
  const aulaHalfW = (z: number) => {
    const u = clamp((z - 76.0 * sL) / (15.2 * sL), 0, 1);
    return 9.8 * sB * Math.pow(Math.max(0.08, 1 - Math.pow(u, 2.3)), 0.42);
  };
  aftGroup.add(makeLoftedDeckSlab(75.5 * sL, 90.8 * sL, 8.70 * sD, 13.05 * sD, aulaHalfW, mGlassDark, 14));
  aftGroup.add(makeLoftedDeckSlab(75.2 * sL, 91.2 * sL, 13.05 * sD, 13.52 * sD, (z) => aulaHalfW(z) + 0.52 * sB, mSuperWhite, 14));
  // Recessed white aft terrace railings above Aula (Decks 5 & 6 aft balconies!)
  aftGroup.add(makeBox(19.0 * sB, 1.05 * sD, 0.14 * sL, mGlassRail, 0, 14.05 * sD, 84.8 * sL, 2.5));
  aftGroup.add(makeBox(19.0 * sB, 0.10 * sD, 0.16 * sL, mSuperWhite, 0, 14.58 * sD, 84.8 * sL, 2.5));
  aftGroup.add(makeBox(19.6 * sB, 1.05 * sD, 0.14 * sL, mGlassRail, 0, 17.42 * sD, 76.0 * sL, 2.5));
  aftGroup.add(makeBox(19.6 * sB, 0.10 * sD, 0.16 * sL, mSuperWhite, 0, 17.95 * sD, 76.0 * sL, 2.5));
  // Open Finse Terrace aft deck (z = +86 .. +102.2 m, y = +8.65 m) with teak planking & glass railing
  aftGroup.add(
    makeLoftedDeckSlab(86.0 * sL, 102.2 * sL, 8.48 * sD, 8.70 * sD, (z) => hs.halfXAt(z, 8.6 * sD) * 0.99, mTeak, 12, 0.35 * sB),
  );
  // Square recessed mooring hawseholes along upper stern hull quarters (pol_detroit_full.jpg!)
  for (const side of [-1, 1] as const) {
    for (const hz of [92.5, 95.8, 99.1]) {
      aftGroup.add(buildCurvedHullRibbon(hs, side, (hz - 0.55) * sL, (hz + 0.55) * sL, 7.38 * sD, 7.98 * sD, 0.06 * sB, mRecessDark, 2, 1));
    }
    aftGroup.add(makeBox(0.14 * sB, 1.15 * sD, 12.2 * sL, mGlassRail, side * (9.2 * sB), 9.28 * sD, 95.8 * sL, 3.0));
  }
  aftGroup.add(makeBox(17.6 * sB, 1.15 * sD, 0.14 * sL, mGlassRail, 0, 9.28 * sD, 101.9 * sL, 3.0));
  // Recessed warm lava-rock firepit accents on Finse Terrace
  for (const fx of [-4.2, 4.2]) {
    aftGroup.add(makeCyl(1.15 * sB, 1.25 * sB, 0.55 * sD, mDarkSteel, fx * sB, 8.95 * sD, 95.2 * sL, 14));
    aftGroup.add(makeCyl(0.65 * sB, 0.65 * sB, 0.12 * sD, mWarmGlow, fx * sB, 9.24 * sD, 95.2 * sL, 12));
  }

  // Mooring bollards, crisp white bow bulwark rim & fairleads on bow deck
  for (const side of [-1, 1] as const) {
    for (const bz of [-95.5, -91.5, -87.5]) {
      const bx = hs.halfXAt(bz * sL, 11.4 * sD) * 0.72;
      foreGroup.add(makeCyl(0.22 * sB, 0.24 * sB, 0.78 * sD, mDarkSteel, side * bx, 11.9 * sD, bz * sL, 10));
    }
    // Bow glass windbreak railing
    foreGroup.add(makeBox(0.14 * sB, 1.1 * sD, 11.5 * sL, mGlassRail, side * (7.2 * sB), 12.1 * sD, -86.0 * sL, 2.5));
    // Crisp low white bow bulwark lip hugging curved bow sheer (avoids Z-fighting against teak bow deck!)
    foreGroup.add(buildCurvedHullRibbon(hs, side, -100.6 * sL, -85.0 * sL, 11.42 * sD, 11.88 * sD, 0.04 * sB, mHullWhite, 12, 1));
  }

  // ---------------------------------------------------------------------------
  // 8. TWIN SLEWING ABB AZIPODS UNDER STERN (strictly in aftGroup!)
  // ---------------------------------------------------------------------------
  const driveYs = options.driveYOffsets && options.driveYOffsets.length >= 2
    ? options.driveYOffsets
    : [-VIKING_OCTANTIS_SPECS.azipodX, VIKING_OCTANTIS_SPECS.azipodX];
  const rudders: THREE.Object3D[] = [];
  const propellers: THREE.Group[] = [];
  for (let i = 0; i < 2; i++) {
    const px = driveYs[i]! * sB;
    const pz = VIKING_OCTANTIS_SPECS.azipodZ * sL;
    const py = VIKING_OCTANTIS_SPECS.azipodY * sT;
    // Hull-mounted slewing ring blister
    aftGroup.add(makeCyl(1.42 * sB, 1.65 * sB, 1.1 * sD, mBottomDark, px, py + 2.35 * sD, pz, 18));
    const { pivot, propGroup } = buildAzipodUnit(VIKING_OCTANTIS_SPECS.propDiameter * sD, mBottomDark, mBronze, mDarkSteel);
    pivot.position.set(px, py, pz);
    aftGroup.add(pivot);
    rudders.push(pivot);
    propellers.push(propGroup);
  }

  // ---------------------------------------------------------------------------
  // 9. CRISP CANVASTEXTURE HULL DECALS ("VIKING OCTANTIS", "BERGEN", Symbols)
  // ---------------------------------------------------------------------------
  const bowNameMat = makeTextDecal(
    [{ text: 'VIKING OCTANTIS', sizePx: 88, yFrac: 0.54, weight: '600', family: 'Georgia, "Times New Roman", serif' }],
    1024, 144, '#1a2740',
  );
  const sternNameMat = makeTextDecal(
    [
      { text: 'VIKING OCTANTIS', sizePx: 84, yFrac: 0.36, weight: '600', family: 'Georgia, "Times New Roman", serif' },
      { text: 'BERGEN', sizePx: 54, yFrac: 0.74, weight: '600', family: 'Georgia, "Times New Roman", serif' },
    ],
    1024, 224, '#1a2740',
  );
  const symPort = makeBowSymbolDecal(true);
  const symStbd = makeBowSymbolDecal(false);

  if (bowNameMat) {
    for (const side of [-1, 1] as const) {
      foreGroup.add(buildCurvedHullRibbon(hs, side, -96.5 * sL, -85.0 * sL, 8.35 * sD, 9.85 * sD, 0.09 * sB, bowNameMat, 14, 2));
    }
  }
  if (sternNameMat) {
    const sLbl = new THREE.Mesh(new THREE.PlaneGeometry(8.2 * sB, 1.85 * sD), sternNameMat);
    sLbl.position.set(0, 7.05 * sD, zTrans + 0.12 * sL);
    aftGroup.add(sLbl);
  }
  for (const side of [-1, 1] as const) {
    const sm = side < 0 ? symPort : symStbd;
    if (!sm) continue;
    foreGroup.add(buildCurvedHullRibbon(hs, side, -89.8 * sL, -77.5 * sL, 0.45 * sD, 1.65 * sD, 0.08 * sB, sm, 12, 2));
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

  const setWeathering = (level = 0.22): void => {
    const w = clamp01(level);
    uWeathering.value = w;
    for (const entry of weatheredMats) {
      entry.mat.roughness = lerp(entry.rMin, entry.rMax, w);
      const ns = lerp(entry.nMin, entry.nMax, w);
      entry.mat.normalScale.set(ns, ns);
    }
  };
  setWeathering(initialWeathering);

  const bridgeEye = new THREE.Vector3(0, 21.65 * sD, -67.0 * sL);
  const equipment: VikingOctantisEquipmentAnchors = {
    sideSpanM: VIKING_OCTANTIS_SPECS.bridgeWingSpan * sB,
    sideY: 22.0 * sD,
    sideZ: -66.0 * sL,
    mastForeY: 33.8 * sD,
    mastForeZ: -53.2 * sL,
    mastAftY: 31.8 * sD,
    mastAftZ: 38.6 * sL,
    sternY: 9.8 * sD,
    sternZ: zTrans - 0.1 * sL,
    searchlightOrigin: new THREE.Vector3(0, 23.15 * sD, -68.8 * sL),
    whistleOrigin: new THREE.Vector3(0, 32.1 * sD, 33.4 * sL),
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

  const parts: VikingOctantisParts = {
    specs: VIKING_OCTANTIS_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders,
    propellers,
    primaryRadar,
    auxRadar,
    hangarDoorPivot,
    setHangarDoorOpen,
    mastFlags,
    equipment,
    setWeathering,
    dispose,
  };

  root.userData.vikingOctantis = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildVikingOctantisMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createVikingOctantis({
    length,
    beam,
    depth,
    draft,
    driveYOffsets: def.driveUnits.map((d) => d.y),
    weathering: 0.22,
    colors: {
      ...(vis.hullColor ? { hullWhite: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomDark: vis.bottomColor } : {}),
      ...(vis.deckColor ? { teakDeck: vis.deckColor } : {}),
      ...(vis.houseColor ? { superWhite: vis.houseColor } : {}),
      ...(vis.stackColor ? { stackBlack: vis.stackColor } : {}),
      ...(vis.trimColor ? { bandSlate: vis.trimColor } : {}),
      ...(vis.stackBandColor ? { vikingRed: vis.stackBandColor } : {}),
    },
  });

  const parts = group.userData.vikingOctantis as VikingOctantisParts;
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

export default createVikingOctantis;
