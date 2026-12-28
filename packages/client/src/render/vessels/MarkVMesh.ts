// Procedural Three.js 3D model of the US Navy Mark V Special Operations Craft (SOC)
// (82 ft / 25.0 m welded 5086 marine-aluminum deep-V planing hull, VT Halter Marine,
// Gulfport, MS; twin MTU 12V396 TE94 diesels & KaMeWa K50S steerable waterjets).
//
// Modeled directly from real US Navy Wikimedia Commons reference photographs:
//   - 06_c5_load.jpg (dead-ahead bow: deep-V forefoot, twin lifting strakes, reversed
//     chine flat, 6-pane bolted armored windshield, low foredeck rails & stem guard)
//   - 10_moored_snow.jpg (starboard broadside out of water: hull profile, raked stem,
//     knuckle seam, tumblehome facet, sloped stern ramp bevel, canvas canopy, A-frame mast)
//   - 13_bandito_840.jpg (starboard bow 3/4 underway: SWCC splinter camo, 6-pane windshield
//     wipers, bow loudhailer, scupper row, bow draft marks, mast sensors & Furuno radar)
//   - 16_kuwait.jpg & 18_scaneagle.jpg (starboard stern 3/4: tumblehome scuppers & intake
//     louver grate, sloped sponsons, 2 nested Zodiac F470 CRRCs with outboards, lifebuoys)
//   - 11_cockpit_001.jpg & 20_cockpit_004.jpg (cockpit interior: aluminum roof ribs, gray
//     canvas liner, shock-mitigating seats, twin KaMeWa joystick/bucket control pods)
//   - 12_aft_gun.jpg, 01_main.jpg & 08_underway_010.jpg (aft diamond-plate deck, 3-leg
//     tripod weapon stations, twin .50-cal M2HB, inverted-U gunwale hoops)
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 25.0 m LOA on the static waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Split strictly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

export const MARKV_SPECS = {
  loa: 25.0, // 82 ft
  beam: 5.33, // 17.5 ft max outer knuckle beam
  chineBeam: 4.9, // planing chine beam
  depth: 3.05, // moulded keel-to-sheer depth
  draft: 1.3, // static draft
  deadriseDeg: 22, // aft planing deadrise
  waterjetOffsetX: 1.15, // port/starboard KaMeWa K50S centerline offset
} as const;

export interface MarkVPalette {
  hullGray: string;
  camoDark: string;
  camoMid: string;
  bottomDark: string;
  deckCharcoal: string;
  houseGray: string;
  canvasGray: string;
  trimDark: string;
  gunmetal: string;
  aluminumRaw: string;
  glassDark: string;
  radomeWhite: string;
  rubberTube: string;
  safetyOrange: string;
  oliveDrab: string;
  brass: string;
}

export interface MarkVOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  deadriseDeg?: number;
  driveYOffsets?: number[];
  /** Operational aluminum weathering intensity in [0, 1]. Default 0.68. */
  weathering?: number;
  /** Low-visibility SWCC geometric splinter camouflage blend in [0, 1]. Default 1.0. */
  camo?: number;
  /** Initial astern reversing-bucket deflection in [0, 1] (or [port, stbd]). Default 0. */
  reverseBucket?: number | [number, number];
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<MarkVPalette>;
}

export interface MarkVEquipmentAnchors {
  sideSpanM: number;
  sideY: number;
  sideZ: number;
  mastForeY: number;
  mastForeZ: number;
  sternY: number;
  sternZ: number;
  searchlightOrigin: THREE.Vector3;
}

export interface MarkVParts {
  specs: typeof MARKV_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  impellers: THREE.Group[];
  reversingBuckets: THREE.Group[];
  primaryRadar: THREE.Group;
  flirTurret: THREE.Group;
  mastFlag: THREE.Group;
  equipment: MarkVEquipmentAnchors;
  setWeathering: (level?: number) => void;
  setCamo: (level?: number) => void;
  setReverseBucket: (amount: number | [number, number]) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: MarkVPalette = {
  hullGray: '#7e8890',
  camoDark: '#363e45',
  camoMid: '#58626b',
  bottomDark: '#20252a',
  deckCharcoal: '#3c444c',
  houseGray: '#848e96',
  canvasGray: '#9ca1a4',
  trimDark: '#2c3238',
  gunmetal: '#3c444c',
  aluminumRaw: '#b4bcc4',
  glassDark: '#1d3240',
  radomeWhite: '#e2e6ea',
  rubberTube: '#292e33',
  safetyOrange: '#e05220',
  oliveDrab: '#4c5542',
  brass: '#c9a148',
};

interface MarkVShaderUniforms {
  uWeathering: { value: number };
  uCamo: { value: number };
}

interface MarkVPbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array;
  norm: Uint8Array;
  rgh: Uint8Array;
}

interface MarkVPbrBuffers {
  aluminumHull: MarkVPbrBufferSet;
  diamondDeck: MarkVPbrBufferSet;
  tacticalCanvas: MarkVPbrBufferSet;
  rubberTube: MarkVPbrBufferSet;
  gunmetal: MarkVPbrBufferSet;
}

interface MarkVPbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

interface MarkVMaterials {
  hullGray: THREE.MeshStandardMaterial;
  bottomDark: THREE.MeshStandardMaterial;
  deckCharcoal: THREE.MeshStandardMaterial;
  houseGray: THREE.MeshStandardMaterial;
  canvasGray: THREE.MeshStandardMaterial;
  trimDark: THREE.MeshStandardMaterial;
  gunmetal: THREE.MeshStandardMaterial;
  aluminumRaw: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  vinylClear: THREE.MeshStandardMaterial;
  radomeWhite: THREE.MeshStandardMaterial;
  rubberTube: THREE.MeshStandardMaterial;
  safetyOrange: THREE.MeshStandardMaterial;
  oliveDrab: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  chrome: THREE.MeshStandardMaterial;
  strapYellow: THREE.MeshStandardMaterial;
  recessVoid: THREE.MeshBasicMaterial;
  flirLens: THREE.MeshStandardMaterial;
  mfdScreen: THREE.MeshStandardMaterial | null;
  usFlag: THREE.MeshStandardMaterial;
  draftDecal: THREE.MeshStandardMaterial | null;
  bowStencilDecal: THREE.MeshStandardMaterial | null;
  jetWarnDecal: THREE.MeshStandardMaterial | null;
  weatherBeltDecal: THREE.MeshStandardMaterial | null;
}

interface MarkVHullStation {
  z: number;
  s: number;
  halfChineIn: number;
  halfChineOut: number;
  halfKnuckle: number;
  halfDeck: number;
  yKeel: number;
  yChineIn: number;
  yChineOut: number;
  yKnuckle: number;
  yDeck: number;
  yWell: number;
  wellHalfW: number;
  hasTumblehome: boolean;
}

interface MarkVHullScaler {
  L: number;
  B: number;
  D: number;
  T: number;
  halfL: number;
  halfB: number;
  sL: number;
  sB: number;
  sD: number;
  deadriseDeg: number;
  wellStartZ: number;
  rampSlopeStartZ: number;
  evalStation: (z: number) => MarkVHullStation;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

// -----------------------------------------------------------------------------
// Calibrated Hard-Chine Planing Hull Lines (scaled cleanly by L, B, D, T)
// -----------------------------------------------------------------------------

function createHullScaler(
  L: number,
  B: number,
  D: number,
  T: number,
  deadriseDeg: number,
): MarkVHullScaler {
  const sL = L / MARKV_SPECS.loa;
  const sB = B / MARKV_SPECS.beam;
  const sD = D / MARKV_SPECS.depth;
  const halfL = L * 0.5;
  const halfB = B * 0.5;
  const baseDeadrise = Math.tan((clamp(deadriseDeg, 12, 34) * Math.PI) / 180);

  const wellStartZ = 6.6 * sL;
  const rampSlopeStartZ = 8.8 * sL;
  const wellHalfWMax = 1.35 * sB;
  const bowTipY = 2.05 * sD;

  const evalStation = (zRaw: number): MarkVHullStation => {
    const z = clamp(zRaw, -halfL, halfL);
    const s = clamp01((z + halfL) / L); // 0 = bow (-L/2), 1 = stern (+L/2)

    // Sharp stem planform widening to full beam by s = 0.44, gentle transom taper aft.
    let halfKnuckle: number;
    if (s < 0.44) {
      const u = s / 0.44;
      halfKnuckle = halfB * Math.pow(Math.sin(u * Math.PI * 0.5), 1.06);
    } else {
      const aftT = (s - 0.44) / 0.56;
      halfKnuckle = halfB * (1 - 0.045 * aftT * aftT);
    }
    halfKnuckle = Math.max(halfKnuckle, 0.015 * sB);

    // Wide reversed chine flat tapering forward.
    const chineRatio = lerp(0.56, 0.918, smooth01(s / 0.34));
    const halfChineOut = Math.max(halfKnuckle * chineRatio, 0.012 * sB);
    const chineFlatW = Math.min(lerp(0.03, 0.19, smooth01(s / 0.3)) * sB, halfChineOut * 0.45);
    const halfChineIn = Math.max(0, halfChineOut - chineFlatW);

    // Keel: deep straight planing V aft, forefoot curving sharply up to straight ~43-deg stem.
    const forefootZ = -5.6 * sL;
    let yKeel: number;
    if (z >= forefootZ) {
      const aftLift = s > 0.7 ? 0.11 * sD * Math.pow((s - 0.7) / 0.3, 1.25) : 0;
      yKeel = -T + aftLift;
    } else {
      const u = clamp01((forefootZ - z) / Math.max(halfL + forefootZ, 1e-4));
      if (u < 0.46) {
        const uf = u / 0.46;
        yKeel = -T + 0.98 * sD * Math.pow(uf, 1.85);
      } else {
        const us = (u - 0.46) / 0.54;
        yKeel = lerp(-T + 0.98 * sD, bowTipY, us);
      }
    }

    // 22-deg planing deadrise aft steepening to ~46-deg deep-V forward.
    const steepBoost = 1.0 + 1.08 * Math.pow(1 - smooth01(s / 0.54), 1.35);
    const rawChineY = yKeel + halfChineIn * baseDeadrise * steepBoost;

    // Deck sheer line: bold bow sheer dropping gently to aft coaming, then sharp 24-deg stern ramp bevel.
    let yDeck: number;
    if (z <= -5.4 * sL) {
      const u = clamp01((-5.4 * sL - z) / Math.max(halfL - 5.4 * sL, 1e-4));
      yDeck = (1.74 + 0.31 * Math.pow(u, 1.22)) * sD;
    } else if (z <= rampSlopeStartZ) {
      const u = (z + 5.4 * sL) / Math.max(rampSlopeStartZ + 5.4 * sL, 1e-4);
      yDeck = lerp(1.74, 1.58, smooth01(u)) * sD;
    } else {
      const u = clamp01((z - rampSlopeStartZ) / Math.max(halfL - rampSlopeStartZ, 1e-4));
      yDeck = lerp(1.58, 0.30, u) * sD;
    }

    // Outer knuckle elevation & inward tumblehome facet.
    const tumbleBlend = smooth01((z + 6.4 * sL) / (1.8 * sL));
    const knuckleDropFwd = lerp(0.08, 0.52, tumbleBlend) * sD;
    let yKnuckle: number;
    if (z <= rampSlopeStartZ) {
      yKnuckle = yDeck - knuckleDropFwd;
    } else {
      const u = clamp01((z - rampSlopeStartZ) / Math.max(halfL - rampSlopeStartZ, 1e-4));
      // Lower knuckle line slopes gently from 1.06 m at z=8.8 down to meet deck bevel at transom (0.30 m).
      yKnuckle = lerp(1.58 * sD - knuckleDropFwd, 0.30 * sD, u);
    }

    const yChineIn = Math.min(rawChineY, yKnuckle - 0.14 * sD * (1 - 0.72 * clamp01((z - rampSlopeStartZ) / Math.max(halfL - rampSlopeStartZ, 1e-4))));
    const yChineOut = Math.min(yChineIn - 0.028 * sD * smooth01(s / 0.25), yKnuckle - 0.08 * sD * (1 - 0.65 * clamp01((z - rampSlopeStartZ) / Math.max(halfL - rampSlopeStartZ, 1e-4))));

    // Deck half-width: narrow bevel forward, prominent ~32-deg inward tumblehome aft of z = -5.4 m.
    const deckInset = lerp(0.08, 0.40, tumbleBlend) * sB;
    const rampBevelW = z > rampSlopeStartZ
      ? lerp(0.40, 0.22, clamp01((z - rampSlopeStartZ) / Math.max(halfL - rampSlopeStartZ, 1e-4))) * sB
      : deckInset;
    const halfDeck = Math.max(halfKnuckle - rampBevelW, 0.01 * sB);

    // Stern recessed CRRC launch well floor (drops smoothly from deck level at z=6.6 down to +0.18 at transom).
    const wellT = clamp01((z - wellStartZ) / Math.max(halfL - wellStartZ, 1e-4));
    const yWell = lerp(1.52 * sD, 0.18 * sD, Math.pow(wellT, 1.05));
    const wellHalfW = Math.min(wellHalfWMax, Math.max(halfDeck - 0.34 * sB, 0.4 * sB));

    // Near exact bow stem tip, cleanly close cross-section onto centerline.
    if (s < 1e-4) {
      return {
        z,
        s,
        halfChineIn: 0,
        halfChineOut: 0,
        halfKnuckle: 0,
        halfDeck: 0,
        yKeel: bowTipY,
        yChineIn: bowTipY,
        yChineOut: bowTipY,
        yKnuckle: bowTipY,
        yDeck: bowTipY,
        yWell: bowTipY,
        wellHalfW: 0,
        hasTumblehome: false,
      };
    }

    return {
      z,
      s,
      halfChineIn,
      halfChineOut,
      halfKnuckle,
      halfDeck,
      yKeel,
      yChineIn,
      yChineOut,
      yKnuckle,
      yDeck,
      yWell,
      wellHalfW,
      hasTumblehome: yDeck - yKnuckle > 0.03 * sD,
    };
  };

  return {
    L,
    B,
    D,
    T,
    halfL,
    halfB,
    sL,
    sB,
    sD,
    deadriseDeg,
    wellStartZ,
    rampSlopeStartZ,
    evalStation,
  };
}

// -----------------------------------------------------------------------------
// Geometry Helpers & Triplanar Metric UVs
// -----------------------------------------------------------------------------

function triplanarUV(
  vx: number,
  vy: number,
  vz: number,
  nx: number,
  ny: number,
  nz: number,
  tileU: number,
  tileV: number,
): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) return [vx / tileU, vz / tileU];
  if (ax >= az) return [vz / tileU, vy / tileV];
  return [vx / tileU, vy / tileV];
}

function applyWorldTriplanarUVs(
  geo: THREE.BufferGeometry,
  tileU = 3.6,
  tileV = 2.2,
  ox = 0,
  oy = 0,
  oz = 0,
): void {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = triplanarUV(
      pos.getX(i) + ox,
      pos.getY(i) + oy,
      pos.getZ(i) + oz,
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0,
      tileU,
      tileV,
    );
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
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
  tileU = 3.2,
  tileV = 2.0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyWorldTriplanarUVs(geo, tileU, tileV, x, y0 + h * 0.5, z);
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
  segs = 12,
  tileU = 2.4,
  tileV = 2.0,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  applyWorldTriplanarUVs(geo, tileU, tileV, x, y, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function strutBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rBot: number,
  rTop: number,
  mat: THREE.Material,
  segs = 8,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs);
  applyWorldTriplanarUVs(geo, 1.8, 1.8);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return mesh;
}

function buildTube(
  points: THREE.Vector3[],
  radius: number,
  tubularSegs: number,
  radialSegs: number,
  mat: THREE.Material,
  closed = false,
): THREE.Mesh {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'catmullrom', 0.35);
  const geo = new THREE.TubeGeometry(curve, tubularSegs, radius, radialSegs, closed);
  applyWorldTriplanarUVs(geo, 1.2, 1.2);
  return new THREE.Mesh(geo, mat);
}

/**
 * Builds a sharp-faceted lofted strip (separate vertices per strip so hard chines and knuckles
 * stay crisp!) across ordered ascending-Z stations.
 * Profile function returns `[absX, y]` points ordered from keel/bottom upward/outward.
 */
function buildFacetStrip(
  stations: readonly MarkVHullStation[],
  profileFn: (st: MarkVHullStation) => ReadonlyArray<readonly [number, number]>,
  mat: THREE.Material,
  tileU = 3.6,
  tileV = 2.2,
  sides: readonly (-1 | 1)[] = [-1, 1],
): THREE.Mesh {
  const m = stations.length;
  const n = profileFn(stations[0]!).length;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (const side of sides) {
    const base = pos.length / 3;
    for (let i = 0; i < m; i++) {
      const st = stations[i]!;
      const pts = profileFn(st);
      for (let j = 0; j < n; j++) {
        const [ax, y] = pts[j]!;
        pos.push(side * ax, y, st.z);
        uvs.push((st.z + 12.5) / tileU, (y + 1.5) / tileV);
      }
    }
    for (let i = 0; i < m - 1; i++) {
      for (let j = 0; j < n - 1; j++) {
        const a = base + i * n + j;
        const b = base + (i + 1) * n + j;
        const c = base + i * n + (j + 1);
        const d = base + (i + 1) * n + (j + 1);
        // Starboard (+1): (c-a) x (b-a) = dP x dZ = (+dy, -dx, 0) outward
        // Port (-1): (b-a) x (c-a) = dZ x dP = (-dy, -dx, 0) outward
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Lofts a horizontal/sloped facet where `j` goes from `-X` (port) toward `+X` (stbd), facing `+Y`. */
function buildTopStrip(
  stations: readonly MarkVHullStation[],
  rowFn: (st: MarkVHullStation) => ReadonlyArray<readonly [number, number]>,
  mat: THREE.Material,
  tileU = 1.8,
  tileV = 1.8,
): THREE.Mesh {
  const m = stations.length;
  const n = rowFn(stations[0]!).length;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < m; i++) {
    const st = stations[i]!;
    const pts = rowFn(st);
    for (let j = 0; j < n; j++) {
      const [x, y] = pts[j]!;
      pos.push(x, y, st.z);
      uvs.push(x / tileU, st.z / tileV);
    }
  }
  for (let i = 0; i < m - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      const b = (i + 1) * n + j;
      const c = i * n + (j + 1);
      const d = (i + 1) * n + (j + 1);
      // dZ x dX = +Y upward
      idx.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds a flat 4-corner quad with outward normal facing `(b-a) x (d-a)` and clean [0,1] UVs. */
function makeQuad(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  mat: THREE.Material,
  tileU = 1,
  tileV = 1,
): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z],
      3,
    ),
  );
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, tileU, 0, tileU, tileV, 0, tileV], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Zero-Dependency Procedural PBR DataTexture Suite (Browser + Headless Node)
// -----------------------------------------------------------------------------

let CACHED_MARKV_PBR_BUFFERS: MarkVPbrBuffers | null = null;

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoisePeriodic(u: number, v: number, fu: number, fv: number, seed: number): number {
  const x = u * fu;
  const y = v * fv;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth01(x - ix);
  const fy = smooth01(y - iy);
  const a = hash2Periodic(ix, iy, fu, fv, seed);
  const b = hash2Periodic(ix + 1, iy, fu, fv, seed);
  const c = hash2Periodic(ix, iy + 1, fu, fv, seed);
  const d = hash2Periodic(ix + 1, iy + 1, fu, fv, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function fbmPeriodic(u: number, v: number, fu: number, fv: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let uFreq = fu;
  let vFreq = fv;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoisePeriodic(u, v, uFreq, vFreq, seed + o * 79);
    norm += amp;
    amp *= 0.5;
    uFreq *= 2;
    vFreq *= 2;
  }
  return sum / norm;
}

function heightFieldToNormalRGBA(hField: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (hField[y * w + xp]! - hField[y * w + xm]!) * 0.5 * strength;
      const dy = (hField[yp * w + x]! - hField[ym * w + x]!) * 0.5 * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const p = (y * w + x) * 4;
      out[p] = clamp(Math.round((nx * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[p + 1] = clamp(Math.round((ny * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[p + 2] = clamp(Math.round((nz * invLen * 0.5 + 0.5) * 255), 128, 255);
      out[p + 3] = 255;
    }
  }
  return out;
}

function getMarkVPbrBuffers(): MarkVPbrBuffers {
  if (CACHED_MARKV_PBR_BUFFERS) return CACHED_MARKV_PBR_BUFFERS;

  // 1. WELDED 5086 MARINE ALUMINUM HULL (512x512 -> 3.6 m x 2.2 m tile)
  const HW = 512;
  const hullH = new Float32Array(HW * HW);
  const hullAlb = new Uint8Array(HW * HW * 4);
  const hullRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const row = Math.floor(v * 3);
    const vf = (v * 3) % 1;
    const hWeld = Math.exp(-Math.pow(Math.min(vf, 1 - vf) / 0.012, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const shift = (row & 1) * 0.5;
      const uf = (u * 2 + shift) % 1;
      const col = Math.floor((u * 2 + shift) % 2);
      const vWeld = Math.exp(-Math.pow(Math.min(uf, 1 - uf) / 0.008, 2));
      const weld = Math.max(hWeld, vWeld);

      // ~0.65 m transverse aluminum frame oil-canning ripples visible in low-angle light
      const framePhase = (u * 6) % 1;
      const oilCan = -Math.pow(Math.sin(Math.PI * framePhase), 1.5) * (0.28 + 0.16 * Math.sin(v * Math.PI * 3));
      const panelVar = hash2Periodic(col, row, 2, 3, 1995) - 0.5;
      const grain = fbmPeriodic(u, v, 36, 36, 203, 3) - 0.5;
      const rub = fbmPeriodic(u, v, 4, 34, 411, 3) - 0.5;

      const idx = y * HW + x;
      hullH[idx] = oilCan * 0.5 + weld * 0.68 + grain * 0.12 + rub * 0.14;
      const shade = clamp(242 + panelVar * 12 - weld * 12 + grain * 10 + rub * 8, 202, 255);
      const p = idx * 4;
      hullAlb[p] = hullAlb[p + 1] = hullAlb[p + 2] = Math.round(shade);
      hullAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.56 + weld * 0.18 + Math.abs(rub) * 0.24 + grain * 0.10) * 255), 110, 244);
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightFieldToNormalRGBA(hullH, HW, HW, 3.8);

  // 2. DIAMOND-PLATE NON-SKID ALUMINUM DECK (512x512 -> 1.8 m x 1.8 m tile)
  const deckH = new Float32Array(HW * HW);
  const deckAlb = new Uint8Array(HW * HW * 4);
  const deckRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const py = (v * 2) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(py, 1 - py) / 0.011, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const px = (u * 2) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(px, 1 - px) / 0.011, 2));
      const seam = Math.max(hSeam, vSeam);

      // Raised alternating diagonal diamond-plate lugs
      const gx = (u * 24) % 1;
      const gy = (v * 24) % 1;
      const cell = (Math.floor(u * 24) + Math.floor(v * 24)) & 1;
      const lx = gx - 0.5;
      const ly = gy - 0.5;
      const d1 = cell === 0 ? (lx + ly) * 0.7071 : (lx - ly) * 0.7071;
      const d2 = cell === 0 ? (lx - ly) * 0.7071 : (lx + ly) * 0.7071;
      const lug =
        Math.exp(-Math.pow(d1 / 0.24, 4)) * Math.exp(-Math.pow(d2 / 0.085, 4));

      const grit = (hash2Periodic(x, y, HW, HW, 719) - 0.5) * 0.55;
      const wear = fbmPeriodic(u, v, 5, 5, 811, 3);
      const idx = y * HW + x;
      deckH[idx] = lug * 0.75 + grit * 0.16 - seam * 0.45;
      const shade = clamp(228 + lug * 22 + (wear - 0.5) * 32 - seam * 28 + grit * 14, 158, 255);
      const p = idx * 4;
      deckAlb[p] = deckAlb[p + 1] = deckAlb[p + 2] = Math.round(shade);
      deckAlb[p + 3] = 255;
      // Worn lug tops catch slight metallic sheen; grit troughs stay matte.
      const rVal = clamp(Math.round((0.82 - lug * 0.24 + (wear - 0.5) * 0.18 + grit * 0.12) * 255), 115, 248);
      deckRgh[p] = deckRgh[p + 1] = deckRgh[p + 2] = rVal;
      deckRgh[p + 3] = 255;
    }
  }
  const deckNorm = heightFieldToNormalRGBA(deckH, HW, HW, 4.4);

  // 3. TACTICAL DUCK-CANVAS WEAVE (256x256 -> 1.2 m x 1.2 m tile, organic grain + seams, zero sine moire)
  const CW = 256;
  const canH = new Float32Array(CW * CW);
  const canAlb = new Uint8Array(CW * CW * 4);
  const canRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    const stitchV = Math.exp(-Math.pow(Math.min(v, 1 - v) / 0.016, 2));
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const grain = fbmPeriodic(u, v, 10, 10, 911, 3) - 0.5;
      const fold = fbmPeriodic(u, v, 3, 2, 937, 3) - 0.5;
      const fine = (hash2Periodic(x, y, CW, CW, 991) - 0.5) * 0.25;
      const idx = y * CW + x;
      canH[idx] = fold * 0.36 + grain * 0.14 + fine * 0.05 - stitchV * 0.24;
      const shade = clamp(236 + fold * 18 + grain * 10 + fine * 8 - stitchV * 14, 198, 255);
      const p = idx * 4;
      canAlb[p] = canAlb[p + 1] = canAlb[p + 2] = Math.round(shade);
      canAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.90 + Math.abs(fold) * 0.08 + grain * 0.04) * 255), 205, 252);
      canRgh[p] = canRgh[p + 1] = canRgh[p + 2] = rVal;
      canRgh[p + 3] = 255;
    }
  }
  const canNorm = heightFieldToNormalRGBA(canH, CW, CW, 0.75);

  // 4. PEBBLED HYPALON RUBBER TUBE (256x256 -> 1.0 m x 1.0 m tile)
  const rubH = new Float32Array(CW * CW);
  const rubAlb = new Uint8Array(CW * CW * 4);
  const rubRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    const lap = Math.exp(-Math.pow(Math.min((v * 2) % 1, 1 - ((v * 2) % 1)) / 0.02, 2));
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const pebble = fbmPeriodic(u, v, 32, 32, 601, 3) - 0.5;
      const scuff = fbmPeriodic(u, v, 6, 10, 617, 3) - 0.5;
      const idx = y * CW + x;
      rubH[idx] = pebble * 0.42 + lap * 0.55 + scuff * 0.18;
      const shade = clamp(232 + scuff * 24 - lap * 12 + pebble * 12, 185, 255);
      const p = idx * 4;
      rubAlb[p] = rubAlb[p + 1] = rubAlb[p + 2] = Math.round(shade);
      rubAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.76 + Math.abs(scuff) * 0.22 + pebble * 0.1) * 255), 145, 245);
      rubRgh[p] = rubRgh[p + 1] = rubRgh[p + 2] = rVal;
      rubRgh[p + 3] = 255;
    }
  }
  const rubNorm = heightFieldToNormalRGBA(rubH, CW, CW, 3.2);

  // 5. PARKERIZED GUNMETAL / BRUSHED STEEL (256x256 -> 0.8 m x 0.8 m tile)
  const gmH = new Float32Array(CW * CW);
  const gmAlb = new Uint8Array(CW * CW * 4);
  const gmRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const brush = fbmPeriodic(u, v, 4, 48, 307, 2) - 0.5;
      const pit = (hash2Periodic(x, y, CW, CW, 313) - 0.5) * 0.35;
      const chip = fbmPeriodic(u, v, 10, 10, 331, 3);
      const idx = y * CW + x;
      gmH[idx] = brush * 0.35 + pit * 0.35;
      const shade = clamp(232 + brush * 18 + pit * 14 + (chip > 0.72 ? 20 : 0), 192, 255);
      const p = idx * 4;
      gmAlb[p] = gmAlb[p + 1] = gmAlb[p + 2] = Math.round(shade);
      gmAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.52 + Math.abs(brush) * 0.25 - (chip > 0.72 ? 0.22 : 0)) * 255), 76, 224);
      gmRgh[p] = gmRgh[p + 1] = gmRgh[p + 2] = rVal;
      gmRgh[p + 3] = 255;
    }
  }
  const gmNorm = heightFieldToNormalRGBA(gmH, CW, CW, 2.4);

  CACHED_MARKV_PBR_BUFFERS = {
    aluminumHull: { w: HW, h: HW, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    diamondDeck: { w: HW, h: HW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    tacticalCanvas: { w: CW, h: CW, alb: canAlb, norm: canNorm, rgh: canRgh },
    rubberTube: { w: CW, h: CW, alb: rubAlb, norm: rubNorm, rgh: rubRgh },
    gunmetal: { w: CW, h: CW, alb: gmAlb, norm: gmNorm, rgh: gmRgh },
  };
  return CACHED_MARKV_PBR_BUFFERS;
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

function createMarkVPbrTextureSuite(): Record<keyof MarkVPbrBuffers, MarkVPbrMapSet> {
  const b = getMarkVPbrBuffers();
  const build = (s: MarkVPbrBufferSet): MarkVPbrMapSet => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false),
    roughness: makeTiledDataTex(s.rgh, s.w, s.h, false),
  });
  return {
    aluminumHull: build(b.aluminumHull),
    diamondDeck: build(b.diamondDeck),
    tacticalCanvas: build(b.tacticalCanvas),
    rubberTube: build(b.rubberTube),
    gunmetal: build(b.gunmetal),
  };
}

// -----------------------------------------------------------------------------
// Ship-Local Triplanar Weathering + SWCC Splinter Camo Shader (onBeforeCompile)
// -----------------------------------------------------------------------------

type MarkVWeatherVariant = 'hull' | 'bottom' | 'cabin' | 'deck' | 'canvas';

const GLSL_MARKV_NOISE = /* glsl */ `
float mvHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float mvValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mvHash21(i), mvHash21(i + vec2(1.0, 0.0)), u.x),
    mix(mvHash21(i + vec2(0.0, 1.0)), mvHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float mvFbm3(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float s = 0.0;
  float a = 0.52;
  for (int i = 0; i < 3; i++) {
    s += a * mvValueNoise(p);
    p = rot * p * 2.04 + vec2(7.3, -11.1);
    a *= 0.48;
  }
  return s;
}

vec3 mvTriWeights(vec3 n) {
  vec3 aw = pow(max(abs(n), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}

float mvTriFbm(vec3 p, vec3 w, float freq) {
  return mvFbm3(p.zy * freq) * w.x
       + mvFbm3(p.xz * freq + vec2(9.2, -5.4)) * w.y
       + mvFbm3(p.xy * freq + vec2(-3.7, 14.8)) * w.z;
}

// Crisp US Navy SWCC 3-tone geometric splinter camouflage matching 17_080524.jpg & 18_scaneagle.jpg.
// Returns 0 = light haze gray, 1 = mid slate, 2 = dark charcoal.
float mvSplinterZone(vec3 p) {
  float sideFlip = p.x >= 0.0 ? 0.0 : 2.8;
  float zq = p.z + sideFlip;
  // Crisp angled diagonal polygon cuts across hull & deckhouse
  float d1 = smoothstep(-0.04, 0.04, (zq + 7.2) * 0.72 + p.y * 0.85);
  float d2 = smoothstep(-0.04, 0.04, (zq + 2.4) * 0.82 - p.y * 0.92);
  float d3 = smoothstep(-0.04, 0.04, (zq - 2.6) * 0.65 + p.y * 1.15);
  float d4 = smoothstep(-0.04, 0.04, (zq - 6.8) * 0.78 - p.y * 0.88);
  float d5 = smoothstep(-0.04, 0.04, (zq - 10.6) * 0.70 + p.y * 0.95);
  // Alternate light/mid/dark angular segments (~38% light, ~34% mid, ~28% dark)
  float bandDark = max(d1 * (1.0 - d2), d3 * (1.0 - d4));
  float bandMid = max((1.0 - d1) * 0.9, max(d2 * (1.0 - d3), d4 * (1.0 - d5)));
  return bandDark > 0.5 ? 2.0 : (bandMid > 0.5 ? 1.0 : 0.0);
}
`;

function applyMarkVWeatherShader(
  mat: THREE.MeshStandardMaterial,
  variant: MarkVWeatherVariant,
  uniforms: MarkVShaderUniforms,
  pal: MarkVPalette,
): THREE.MeshStandardMaterial {
  const cDark = new THREE.Color(pal.camoDark);
  const cMid = new THREE.Color(pal.camoMid);
  const cAlum = new THREE.Color(pal.aluminumRaw);
  const isBottom = variant === 'bottom';
  const isHull = variant === 'hull';
  const isCabin = variant === 'cabin';
  const isDeck = variant === 'deck';
  const isCanvas = variant === 'canvas';

  mat.userData.markVWeatherShader = true;
  mat.customProgramCacheKey = () => `shipsim-markv-weather-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeathering = uniforms.uWeathering;
    shader.uniforms.uCamo = uniforms.uCamo;
    shader.uniforms.uCamoDark = { value: cDark };
    shader.uniforms.uCamoMid = { value: cMid };
    shader.uniforms.uAlumRaw = { value: cAlum };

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

    let fragBody: string;
    if (isHull || isCabin) {
      fragBody = /* glsl */ `
        float mvRoughMod = 0.0;
        float mvBumpH = 0.0;
        float mvDetail = 1.0 - smoothstep(0.06, 0.85, length(fwidth(vShipPos)));
        vec3 mn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
        vec3 mw = mvTriWeights(mn);
        float vertMask = clamp(1.0 - abs(mn.y) * 0.85, 0.0, 1.0);
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        float camoAmt = clamp(uCamo, 0.0, 1.0);

        vec3 baseCol = diffuseColor.rgb * 1.24;
        // Authentic 3-tone US Navy SWCC splinter camouflage across hull, tumblehome, pilothouse & mast.
        float zone = mvSplinterZone(vShipPos);
        float isMid = smoothstep(0.5, 1.0, zone) * (1.0 - smoothstep(1.5, 2.0, zone));
        float isDark = smoothstep(1.5, 2.0, zone);
        vec3 camoCol = mix(baseCol, uCamoMid * 1.18, isMid * 0.88);
        camoCol = mix(camoCol, uCamoDark * 1.16, isDark * 0.90);
        baseCol = mix(baseCol, camoCol, camoAmt * (1.0 - smoothstep(-0.35, -0.05, -vShipPos.y) * 0.40));

        // Macro UV fade / chalking on top surfaces and welded panel edges.
        float chalkN = mvTriFbm(vShipPos, mw, 0.65);
        float topFade = smoothstep(0.55, 0.95, mn.y) * 0.14 * wAmt;
        baseCol = mix(baseCol, baseCol * 1.18 + vec3(0.025, 0.028, 0.032), (smoothstep(0.4, 0.82, chalkN) * 0.10 + topFade) * wAmt);

        // Chalky salt-spray mineral crust along bow chine, spray strakes & cabin brow.
        float bowZone = 1.0 - smoothstep(-12.5, -2.5, vShipPos.z);
        float saltNoise = mvTriFbm(vShipPos * vec3(1.2, 2.0, 0.8), mw, 1.45);
        float saltCrust = bowZone * smoothstep(0.48, 0.86, saltNoise) * (0.28 + vertMask * 0.25) * wAmt * mvDetail;
        baseCol = mix(baseCol, vec3(0.76, 0.79, 0.82), saltCrust * 0.34);

        // Dark vertical bilge/scupper/exhaust drain runnels beneath tumblehome ports & gunwale.
        float sc = mw.x > mw.z ? vShipPos.z : vShipPos.x;
        float dripA = mvValueNoise(vec2(sc * 2.8, vShipPos.y * 0.85 + 3.1));
        float dripB = mvValueNoise(vec2(sc * 7.6 + 6.7, vShipPos.y * 1.4));
        float belowEdge = ${isHull ? '(1.0 - smoothstep(0.0, 0.65, 1.18 - vShipPos.y)) * step(-0.2, 1.18 - vShipPos.y)' : '0.45'};
        float dripMask = smoothstep(0.58, 0.88, dripA * 0.55 + dripB * 0.45) * vertMask * belowEdge;
        baseCol = mix(baseCol, vec3(0.08, 0.09, 0.09), dripMask * 0.34 * wAmt * mvDetail);

        // Subtle pier-fender scuffs and bare 5086 aluminum edge-chip glints along outer knuckle.
        float knZone = exp(-pow((vShipPos.y - 1.14) / 0.22, 2.0)) * vertMask * ${isHull ? '1.0' : '0.0'};
        float rubN = mvFbm3(vec2(vShipPos.z * 0.9, vShipPos.y * 7.5 + 4.0));
        float rubMask = smoothstep(0.52, 0.86, rubN) * knZone * wAmt;
        float chipMask = smoothstep(0.79, 0.92, rubN) * knZone * wAmt * mvDetail;
        baseCol = mix(baseCol, vec3(0.11, 0.12, 0.13), rubMask * 0.40);
        baseCol = mix(baseCol, uAlumRaw, chipMask * 0.62);

        // Wet waterline zone darkening & slight clearcoat sheen (y in [-0.25, +0.42]).
        float wetZone = (1.0 - smoothstep(-0.18, 0.42, vShipPos.y)) * ${isHull ? '1.0' : '0.0'};
        float wlScum = exp(-pow((vShipPos.y - 0.08) / 0.22, 2.0)) * smoothstep(0.45, 0.80, mvFbm3(vec2(vShipPos.z * 1.1, vShipPos.y * 6.0))) * wAmt * ${isHull ? '1.0' : '0.0'};
        baseCol *= (1.0 - wetZone * 0.18);
        baseCol = mix(baseCol, vec3(0.32, 0.34, 0.30), wlScum * 0.28);

        diffuseColor.rgb = baseCol;
        mvRoughMod = -wetZone * 0.26 - chipMask * 0.34 + saltCrust * 0.24 + rubMask * 0.22 + dripMask * 0.18 + wlScum * 0.20;
        mvBumpH = (saltCrust * 0.002 - dripMask * 0.002 + rubMask * 0.003) * mvDetail;`;
    } else if (isBottom) {
      fragBody = /* glsl */ `
        float mvRoughMod = 0.0;
        float mvBumpH = 0.0;
        float mvDetail = 1.0 - smoothstep(0.08, 1.0, length(fwidth(vShipPos)));
        vec3 mn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
        vec3 mw = mvTriWeights(mn);
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        float bio = mvTriFbm(vShipPos * vec3(1.0, 1.8, 0.7), mw, 0.9);
        float slime = smoothstep(0.46, 0.82, bio) * wAmt;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.14, 0.10), slime * 0.35);
        diffuseColor.rgb *= (1.0 - 0.10 * (1.0 - smoothstep(-0.35, 0.12, vShipPos.y)));
        mvRoughMod = -0.14 + slime * 0.26;
        mvBumpH = slime * 0.0025 * mvDetail;`;
    } else if (isDeck) {
      fragBody = /* glsl */ `
        float mvRoughMod = 0.0;
        float mvBumpH = 0.0;
        float mvDetail = 1.0 - smoothstep(0.06, 0.85, length(fwidth(vShipPos)));
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        // Boot-traffic paths along centerline & gunwale stations wear slightly brighter metallic gray.
        float lane = exp(-pow(vShipPos.x / 0.85, 2.0)) + exp(-pow((abs(vShipPos.x) - 1.55) / 0.45, 2.0)) * 0.7;
        float wearN = mvFbm3(vShipPos.xz * 1.1 + vec2(4.2, -3.1));
        float wear = clamp(lane * smoothstep(0.35, 0.78, wearN) * 0.45 * wAmt, 0.0, 0.55);
        float salt = smoothstep(0.62, 0.90, mvFbm3(vShipPos.xz * 1.8 + vec2(-2.4, 8.8))) * wAmt * mvDetail;
        diffuseColor.rgb = mix(diffuseColor.rgb, uAlumRaw * 0.65, wear * 0.42);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.65, 0.68), salt * 0.16);
        mvRoughMod = -wear * 0.22 + salt * 0.20;
        mvBumpH = salt * 0.002 * mvDetail;`;
    } else {
      // Tactical weather canvas soft-top & curtains
      fragBody = /* glsl */ `
        float mvRoughMod = 0.0;
        float mvBumpH = 0.0;
        float mvDetail = 1.0 - smoothstep(0.06, 0.85, length(fwidth(vShipPos)));
        vec3 mn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
        vec3 mw = mvTriWeights(mn);
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        float fade = mvTriFbm(vShipPos, mw, 1.15);
        float topSun = smoothstep(0.5, 0.95, mn.y) * 0.14 * wAmt;
        float edgeGrime = (1.0 - smoothstep(0.0, 0.35, abs(vShipPos.y - 2.25))) * smoothstep(0.45, 0.8, fade) * 0.16 * wAmt;
        diffuseColor.rgb *= (1.0 + topSun + (fade - 0.5) * 0.14 * wAmt - edgeGrime);
        mvRoughMod = 0.06 * wAmt + edgeGrime * 0.2;
        mvBumpH = (fade - 0.5) * 0.002 * mvDetail;`;
    }

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShipPos;
        varying vec3 vShipNorm;
        uniform float uWeathering;
        uniform float uCamo;
        uniform vec3 uCamoDark;
        uniform vec3 uCamoMid;
        uniform vec3 uAlumRaw;
        ${GLSL_MARKV_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${fragBody}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + mvRoughMod, 0.22, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (mvDetail > 0.01) {
          vec3 vp = -vViewPosition;
          vec3 dPdx = dFdx(vp);
          vec3 dPdy = dFdy(vp);
          vec3 r1 = cross(dPdy, normal);
          vec3 r2 = cross(normal, dPdx);
          float fDet = dot(dPdx, r1);
          if (abs(fDet) > 1e-8) {
            float dhdx = dFdx(mvBumpH);
            float dhdy = dFdy(mvBumpH);
            vec3 sg = sign(fDet) * (dhdx * r1 + dhdy * r2) / max(abs(fDet), 1e-6);
            float sgLen = length(sg);
            if (sgLen > 0.22) sg *= 0.22 / sgLen;
            normal = normalize(normal - sg);
          }
        }`,
      );
  };
  return mat;
}

/** Bake canonical unscaled ship-local aShipPos / aShipNorm so camo & weathering stay locked across resizing. */
function bakeMarkVShipSpaceAttributes(root: THREE.Object3D, hs: MarkVHullScaler): void {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const invSB = 1 / hs.sB;
  const invSD = 1 / hs.sD;
  const invSL = 1 / hs.sL;
  const seen = new Set<THREE.BufferGeometry>();
  const rel = new THREE.Matrix4();
  const nMat = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!mats.some((mt) => mt && mt.userData?.markVWeatherShader === true)) return;

    if (seen.has(mesh.geometry)) mesh.geometry = mesh.geometry.clone();
    seen.add(mesh.geometry);

    const geo = mesh.geometry;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const norm = geo.getAttribute('normal');

    rel.multiplyMatrices(invRoot, mesh.matrixWorld);
    nMat.getNormalMatrix(rel);

    const count = pos.count;
    const shipPos = new Float32Array(count * 3);
    const shipNorm = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(rel);
      shipPos[i * 3] = v.x * invSB;
      shipPos[i * 3 + 1] = v.y * invSD;
      shipPos[i * 3 + 2] = v.z * invSL;

      if (norm) {
        n.fromBufferAttribute(norm, i).applyMatrix3(nMat);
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
// Canvas Textures & Hull-Conformed Decals (Node.js / Vitest Safe)
// -----------------------------------------------------------------------------

function makeDraftMarksMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = 'rgba(232, 236, 240, 0.88)';
  g.font = '700 26px "Helvetica Neue", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  ['6', '5', '4', '3', '2', '1'].forEach((lbl, idx) => {
    const y = 26 + idx * 38;
    g.fillText(lbl, 34, y);
    g.fillRect(6, y - 2, 12, 4);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.78,
    metalness: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeHullStencilMaterial(
  lines: ReadonlyArray<{ text: string; sizePx: number; yFrac: number }>,
  w: number,
  h: number,
  color: string,
): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const ln of lines) {
    g.font = `700 ${ln.sizePx}px "Helvetica Neue", Arial, sans-serif`;
    g.fillText(ln.text, w * 0.5, h * ln.yFrac);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.80,
    metalness: 0.06,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeWeatherBeltDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 192;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;
  let seed = 5086;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Scupper drainage & soot streaks below tumblehome ports
  for (let i = 0; i < 42; i++) {
    const cx = 18 + rnd() * 988;
    const len = 48 + rnd() * 130;
    const w = 2 + rnd() * 6;
    const isRust = rnd() > 0.68;
    const col = isRust ? '122, 68, 38' : '24, 28, 30';
    const grad = g.createLinearGradient(cx, 0, cx, len);
    grad.addColorStop(0, `rgba(${col}, 0.42)`);
    grad.addColorStop(0.55, `rgba(${col}, 0.18)`);
    grad.addColorStop(1, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(cx - w * 0.5, 0, w, len);
  }
  // Pier/fender horizontal rubs
  for (let i = 0; i < 20; i++) {
    const x = rnd() * 940;
    const y = 10 + rnd() * 65;
    const len = 36 + rnd() * 140;
    const grad = g.createLinearGradient(x, y, x + len, y);
    grad.addColorStop(0, 'rgba(18, 22, 24, 0)');
    grad.addColorStop(0.3, 'rgba(18, 22, 24, 0.25)');
    grad.addColorStop(0.8, 'rgba(18, 22, 24, 0.18)');
    grad.addColorStop(1, 'rgba(18, 22, 24, 0)');
    g.fillStyle = grad;
    g.fillRect(x, y, len, 2 + rnd() * 4);
  }
  // Waterline salt/calcium haze
  const wl = g.createLinearGradient(0, 140, 0, 192);
  wl.addColorStop(0, 'rgba(186, 192, 196, 0)');
  wl.addColorStop(0.7, 'rgba(186, 192, 196, 0.24)');
  wl.addColorStop(1, 'rgba(160, 168, 174, 0.36)');
  g.fillStyle = wl;
  g.fillRect(0, 140, 1024, 52);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.55,
    roughness: 0.90,
    metalness: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

function makeMfdConsoleMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#091014';
  g.fillRect(0, 0, 512, 192);

  // Left: Radar PPI scope
  g.strokeStyle = '#1f5e3b';
  g.lineWidth = 2;
  g.strokeRect(10, 16, 148, 160);
  g.beginPath();
  g.arc(84, 96, 56, 0, Math.PI * 2);
  g.stroke();
  g.strokeStyle = '#33e67a';
  g.beginPath();
  g.arc(84, 96, 36, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(84, 96);
  g.lineTo(122, 54);
  g.stroke();
  g.fillStyle = '#55ff9a';
  g.beginPath();
  g.arc(105, 76, 3, 0, Math.PI * 2);
  g.fill();

  // Center: Tactical ECDIS chart display
  g.strokeStyle = '#255a7c';
  g.strokeRect(182, 16, 148, 160);
  g.fillStyle = '#0b1c2c';
  g.fillRect(184, 18, 144, 156);
  g.strokeStyle = '#3ea8df';
  g.beginPath();
  g.moveTo(205, 160);
  g.lineTo(240, 110);
  g.lineTo(268, 86);
  g.lineTo(306, 34);
  g.stroke();
  g.fillStyle = '#ffd14c';
  g.beginPath();
  g.arc(240, 110, 4, 0, Math.PI * 2);
  g.fill();

  // Right: Twin MTU diesel & KaMeWa jet gauge bars
  g.strokeStyle = '#4e482c';
  g.strokeRect(354, 16, 148, 160);
  const bars = [0.78, 0.76, 0.64, 0.66, 0.85, 0.42];
  bars.forEach((b, idx) => {
    const bx = 368 + idx * 21;
    const bh = Math.round(b * 110);
    g.fillStyle = '#1b262c';
    g.fillRect(bx, 42, 13, 110);
    g.fillStyle = idx >= 4 ? '#f2a43a' : '#40d998';
    g.fillRect(bx, 152 - bh, 13, bh);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({
    map: tex,
    emissive: new THREE.Color('#80d4e8'),
    emissiveMap: tex,
    emissiveIntensity: 1.55,
    roughness: 0.25,
    metalness: 0.2,
  });
}

function makeUsFlagMaterial(): THREE.MeshStandardMaterial {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({ color: '#9c262a', roughness: 0.82, side: THREE.DoubleSide });
  }
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 144;
  const g = c.getContext('2d');
  if (g) {
    const stripeH = 144 / 13;
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 2 === 0 ? '#a8222a' : '#e6e8ea';
      g.fillRect(0, i * stripeH, 256, Math.ceil(stripeH));
    }
    g.fillStyle = '#1b2f5c';
    g.fillRect(0, 0, 108, stripeH * 7);
    g.fillStyle = '#eef0f2';
    for (let r = 0; r < 5; r++) {
      for (let k = 0; k < 6; k++) {
        g.beginPath();
        g.arc(10 + k * 17.5, 9 + r * 14.5, 1.9, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.86,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
}

/** Builds a hull-conformed decal ribbon mapped along the flared topside panel between `z0` and `z1`. */
function buildTopsideDecalStrip(
  hs: MarkVHullScaler,
  side: -1 | 1,
  z0: number,
  z1: number,
  vLo: number,
  vHi: number,
  outset: number,
  mat: THREE.Material,
  segsZ = 14,
): THREE.Mesh {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segsZ; i++) {
    const fz = i / segsZ;
    const z = lerp(z0, z1, fz);
    const st = hs.evalStation(z);
    // Outward normal approximation along topside panel for clean normal outset
    const tx = st.halfKnuckle - st.halfChineOut;
    const ty = st.yKnuckle - st.yChineOut;
    const tLen = Math.hypot(tx, ty) || 1;
    const nx = ty / tLen;
    const ny = -tx / tLen;
    const u = side < 0 ? fz : 1 - fz;
    for (let j = 0; j <= 1; j++) {
      const f = lerp(vLo, vHi, j);
      const ax = lerp(st.halfChineOut, st.halfKnuckle, f) + nx * outset;
      const y = lerp(st.yChineOut, st.yKnuckle, f) + ny * outset;
      pos.push(side * ax, y, st.z);
      uvs.push(u, j);
    }
  }
  for (let i = 0; i < segsZ; i++) {
    const a = i * 2;
    const b = a + 2;
    const c = a + 1;
    const d = b + 1;
    if (side > 0) idx.push(a, c, b, b, c, d);
    else idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Sub-Assembly Builders
// -----------------------------------------------------------------------------

/** Builds a detailed shock-mitigating seat (olive-drab suspension pedestal, black bolster, armrests). */
function addShockSeat(
  x: number,
  yFloor: number,
  z: number,
  facingSign: -1 | 1,
  m: MarkVMaterials,
  parent: THREE.Group,
  isHelm = false,
): void {
  const g = new THREE.Group();
  g.position.set(x, yFloor, z);
  if (facingSign > 0) g.rotation.y = Math.PI;

  // Base flange + tubular scissor shock suspension + damper cylinder
  g.add(makeBox(0.32, 0.03, 0.34, m.gunmetal, 0, 0, 0));
  g.add(strutBetween(new THREE.Vector3(-0.1, 0.03, 0.1), new THREE.Vector3(-0.1, 0.42, -0.06), 0.02, 0.02, m.oliveDrab, 6));
  g.add(strutBetween(new THREE.Vector3(0.1, 0.03, 0.1), new THREE.Vector3(0.1, 0.42, -0.06), 0.02, 0.02, m.oliveDrab, 6));
  g.add(strutBetween(new THREE.Vector3(-0.1, 0.03, -0.1), new THREE.Vector3(-0.1, 0.42, 0.1), 0.018, 0.018, m.oliveDrab, 6));
  g.add(strutBetween(new THREE.Vector3(0.1, 0.03, -0.1), new THREE.Vector3(0.1, 0.42, 0.1), 0.018, 0.018, m.oliveDrab, 6));
  g.add(strutBetween(new THREE.Vector3(0, 0.06, 0.08), new THREE.Vector3(0, 0.41, -0.06), 0.026, 0.022, m.gunmetal, 8));

  // Seat pan & side bolsters (black padded neoprene)
  g.add(makeBox(0.42, 0.09, 0.40, m.rubberTube, 0, 0.40, 0));
  g.add(makeBox(0.06, 0.07, 0.38, m.rubberTube, -0.20, 0.45, 0.01));
  g.add(makeBox(0.06, 0.07, 0.38, m.rubberTube, 0.20, 0.45, 0.01));

  // Reclined backrest + winged headrest
  const back = makeBox(0.40, isHelm ? 0.56 : 0.48, 0.09, m.rubberTube, 0, 0.46, 0.17);
  back.rotation.x = 0.12;
  g.add(back);
  g.add(makeBox(0.28, 0.18, 0.09, m.rubberTube, 0, isHelm ? 1.02 : 0.94, 0.21));
  // Armrest / grab bars
  for (const s of [-1, 1]) {
    g.add(makeBox(0.045, 0.045, 0.32, m.gunmetal, s * 0.23, 0.62, 0.02));
    g.add(strutBetween(new THREE.Vector3(s * 0.23, 0.46, 0.14), new THREE.Vector3(s * 0.23, 0.63, 0.14), 0.014, 0.014, m.oliveDrab, 6));
  }
  parent.add(g);
}

/** Builds a detailed 3-leg splayed welded tripod weapon station (Twin M2HB .50-cal OR M2HB + Mk 19). */
function addWeaponStation(
  x: number,
  yDeck: number,
  z: number,
  outwardSign: -1 | 1,
  variant: 'twin-m2' | 'm2-mk19',
  m: MarkVMaterials,
  parent: THREE.Group,
): void {
  const g = new THREE.Group();
  g.position.set(x, yDeck, z);
  // Angle guns slightly outboard & aft as seen in 01_main.jpg & 12_aft_gun.jpg.
  g.rotation.y = outwardSign * 0.38;

  // Welded 3-leg steel tripod + base plates + brace ring
  const hubY = 0.86;
  const footR = 0.34;
  for (let k = 0; k < 3; k++) {
    const ang = (k * Math.PI * 2) / 3 + 0.4;
    const fx = Math.cos(ang) * footR;
    const fz = Math.sin(ang) * footR;
    g.add(strutBetween(new THREE.Vector3(fx, 0, fz), new THREE.Vector3(0, hubY, 0), 0.026, 0.022, m.gunmetal, 8));
    g.add(makeCyl(0.055, 0.06, 0.022, m.gunmetal, fx, 0.011, fz, 8));
    const nAng = ((k + 1) * Math.PI * 2) / 3 + 0.4;
    g.add(
      strutBetween(
        new THREE.Vector3(fx * 0.62, hubY * 0.38, fz * 0.62),
        new THREE.Vector3(Math.cos(nAng) * footR * 0.62, hubY * 0.38, Math.sin(nAng) * footR * 0.62),
        0.014,
        0.014,
        m.gunmetal,
        6,
      ),
    );
  }
  // Pintle socket & elevation yoke
  g.add(makeCyl(0.062, 0.072, 0.24, m.gunmetal, 0, hubY + 0.06, 0, 10));
  g.add(makeBox(0.32, 0.04, 0.14, m.gunmetal, 0, hubY + 0.18, 0));

  const weaponGroup = new THREE.Group();
  weaponGroup.position.set(0, hubY + 0.28, 0);
  weaponGroup.rotation.x = -0.36; // elevate +Z barrels ~21 deg upward/aft like 01_main.jpg

  const addM2hb = (wx: number): void => {
    // M2HB receiver + spade grips
    weaponGroup.add(makeBox(0.11, 0.15, 0.48, m.gunmetal, wx, -0.04, 0.08));
    weaponGroup.add(makeBox(0.12, 0.13, 0.06, m.trimDark, wx, -0.03, -0.18));
    // Perforated barrel cooling jacket (slightly thicker cylinder)
    const jacket = makeCyl(0.034, 0.034, 0.36, m.gunmetal, wx, 0.03, 0.46, 10);
    jacket.rotation.x = Math.PI * 0.5;
    weaponGroup.add(jacket);
    // Heavy barrel + muzzle flash hider
    const barrel = makeCyl(0.018, 0.022, 0.92, m.gunmetal, wx, 0.03, 0.86, 8);
    barrel.rotation.x = Math.PI * 0.5;
    weaponGroup.add(barrel);
    const flash = makeCyl(0.028, 0.023, 0.085, m.trimDark, wx, 0.03, 1.32, 8);
    flash.rotation.x = Math.PI * 0.5;
    weaponGroup.add(flash);
    // Steel .50-cal ammo can + ribbed lid + brass ammo belt feed stub
    const sideDir = wx >= 0 ? 1 : -1;
    weaponGroup.add(makeBox(0.11, 0.20, 0.24, m.oliveDrab, wx + sideDir * 0.14, -0.10, 0.10));
    weaponGroup.add(makeBox(0.118, 0.025, 0.252, m.trimDark, wx + sideDir * 0.14, 0.095, 0.10));
    weaponGroup.add(makeBox(0.08, 0.03, 0.09, m.brass, wx + sideDir * 0.08, 0.04, 0.10));
  };

  if (variant === 'twin-m2') {
    addM2hb(-0.14);
    addM2hb(0.14);
    // Twin cradle crossbars & small lower armored cheek plate
    weaponGroup.add(makeBox(0.38, 0.05, 0.22, m.gunmetal, 0, -0.09, 0.06));
    weaponGroup.add(makeBox(0.44, 0.18, 0.03, m.houseGray, 0, -0.06, 0.26));
  } else {
    // M2HB .50-cal paired with Mk 19 40mm Automatic Grenade Launcher
    addM2hb(-0.14);
    // Mk 19 chunky box receiver + heavy ribbed barrel + big 40mm ammo drum can
    weaponGroup.add(makeBox(0.15, 0.20, 0.50, m.gunmetal, 0.16, -0.06, 0.08));
    const mkBarrel = makeCyl(0.038, 0.042, 0.44, m.gunmetal, 0.16, 0.03, 0.52, 10);
    mkBarrel.rotation.x = Math.PI * 0.5;
    weaponGroup.add(mkBarrel);
    const mkMuz = makeCyl(0.048, 0.044, 0.09, m.trimDark, 0.16, 0.03, 0.76, 10);
    mkMuz.rotation.x = Math.PI * 0.5;
    weaponGroup.add(mkMuz);
    weaponGroup.add(makeBox(0.20, 0.30, 0.34, m.oliveDrab, 0.36, -0.14, 0.10));
    weaponGroup.add(makeBox(0.46, 0.22, 0.03, m.houseGray, 0, -0.08, 0.26));
  }
  g.add(weaponGroup);
  parent.add(g);
}

/** Builds a detailed Zodiac F470 CRRC using continuous horseshoe TubeGeometry, slats, outboard & straps. */
function buildCrrcBoat(m: MarkVMaterials): THREE.Group {
  const g = new THREE.Group();
  const tubeR = 0.24;
  const hw = 0.70;
  const lenFwd = -1.62;
  const lenAft = 1.62;

  // Continuous U-shaped inflatable sponson curve (port stern -> port bow -> rounded nose -> stbd bow -> stbd stern)
  const pts = [
    new THREE.Vector3(-hw, tubeR, lenAft - 0.14),
    new THREE.Vector3(-hw, tubeR, 0.2),
    new THREE.Vector3(-hw * 0.96, tubeR, -0.78),
    new THREE.Vector3(-hw * 0.60, tubeR + 0.04, -1.36),
    new THREE.Vector3(0, tubeR + 0.08, lenFwd),
    new THREE.Vector3(hw * 0.60, tubeR + 0.04, -1.36),
    new THREE.Vector3(hw * 0.96, tubeR, -0.78),
    new THREE.Vector3(hw, tubeR, 0.2),
    new THREE.Vector3(hw, tubeR, lenAft - 0.14),
  ];
  g.add(buildTube(pts, tubeR, 36, 12, m.rubberTube, false));

  // Outer horizontal rubber rub-strake molding along sponsons
  const rubPts = pts.map((p) => new THREE.Vector3(p.x * (p.z > -1.1 ? 1.16 : 1.07), p.y, p.z * (p.z < -1.0 ? 1.05 : 1.0)));
  g.add(buildTube(rubPts, 0.036, 30, 6, m.trimDark, false));

  // Tapered stern conical tube endcaps + grab-lines
  for (const s of [-1, 1]) {
    const cone = makeCyl(0.06, tubeR, 0.42, m.rubberTube, s * hw, tubeR, lenAft + 0.07, 12);
    cone.rotation.x = Math.PI * 0.5;
    g.add(cone);
    // Grab lifeline loops along upper tube shoulder
    g.add(
      buildTube(
        [
          new THREE.Vector3(s * hw, tubeR * 1.98, 1.0),
          new THREE.Vector3(s * hw, tubeR * 2.02, 0.0),
          new THREE.Vector3(s * (hw * 0.85), tubeR * 2.0, -0.92),
        ],
        0.012,
        12,
        5,
        m.trimDark,
      ),
    );
  }

  // Dark slatted aluminum floor deck + inflatable bow keel + composite transom board
  g.add(makeBox(hw * 1.72, 0.06, 2.35, m.deckCharcoal, 0, 0.04, 0.22));
  for (let i = 0; i < 6; i++) {
    g.add(makeBox(hw * 1.56, 0.02, 0.04, m.trimDark, 0, 0.10, -0.78 + i * 0.4));
  }
  g.add(makeBox(hw * 1.62, 0.42, 0.07, m.trimDark, 0, 0.06, lenAft - 0.18));

  // Stowed 55 hp black tactical outboard motor tilted slightly on transom
  const ob = new THREE.Group();
  ob.position.set(0, 0.36, lenAft - 0.10);
  ob.rotation.x = -0.35;
  ob.add(makeBox(0.28, 0.34, 0.44, m.trimDark, 0, 0.16, 0.06));
  ob.add(makeBox(0.24, 0.08, 0.38, m.gunmetal, 0, 0.49, 0.05));
  ob.add(makeBox(0.09, 0.56, 0.18, m.gunmetal, 0, -0.36, 0.12));
  ob.add(makeBox(0.18, 0.025, 0.24, m.gunmetal, 0, -0.34, 0.14)); // cavitation plate
  const gear = makeCyl(0.048, 0.036, 0.26, m.gunmetal, 0, -0.46, 0.14, 8);
  gear.rotation.x = Math.PI * 0.5;
  ob.add(gear);
  g.add(ob);

  // Stowed orange dry-bag / fuel bladder & aluminum paddle (seen clearly in 18_scaneagle.jpg)
  const dryBag = makeCyl(0.12, 0.12, 0.54, m.safetyOrange, -0.26, 0.20, 0.42, 10);
  dryBag.rotation.x = Math.PI * 0.5;
  g.add(dryBag);
  g.add(strutBetween(new THREE.Vector3(0.46, 0.20, -0.75), new THREE.Vector3(0.48, 0.20, 1.15), 0.014, 0.014, m.aluminumRaw, 6));
  g.add(makeBox(0.14, 0.018, 0.38, m.trimDark, 0.48, 0.19, 1.12));

  return g;
}

/** Builds a detailed cylindrical SOLAS liferaft canister inside a bolted angled deck cradle. */
function addLiferaftCanister(
  x: number,
  yDeck: number,
  z: number,
  m: MarkVMaterials,
  parent: THREE.Group,
): void {
  const g = new THREE.Group();
  g.position.set(x, yDeck, z);
  const can = makeCyl(0.24, 0.24, 0.86, m.radomeWhite, 0, 0.28, 0, 14);
  can.rotation.z = Math.PI * 0.5;
  g.add(can);
  for (const s of [-1, 1]) {
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8), m.radomeWhite);
    cap.scale.set(0.45, 1, 1);
    cap.position.set(s * 0.43, 0.28, 0);
    g.add(cap);
    // Bolted steel saddle cradle + black lashing strap
    g.add(makeBox(0.06, 0.22, 0.38, m.gunmetal, s * 0.24, 0, 0));
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.246, 0.014, 6, 16), m.trimDark);
    strap.rotation.y = Math.PI * 0.5;
    strap.position.set(s * 0.24, 0.28, 0);
    g.add(strap);
  }
  parent.add(g);
}

/** Builds a bright international-orange SOLAS lifebuoy ring hung vertically on a rail. */
function addLifebuoy(
  x: number,
  yCenter: number,
  z: number,
  rotY: number,
  m: MarkVMaterials,
  parent: THREE.Group,
): void {
  const g = new THREE.Group();
  g.position.set(x, yCenter, z);
  g.rotation.y = rotY;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.068, 10, 20), m.safetyOrange);
  g.add(ring);
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2;
    const band = makeBox(0.075, 0.142, 0.142, m.radomeWhite, Math.cos(ang) * 0.28, Math.sin(ang) * 0.28 - 0.071, 0);
    band.rotation.z = ang;
    g.add(band);
  }
  parent.add(g);
}

/** Builds a heavy twin-horn marine mooring cleat. */
function addCleat(x: number, yDeck: number, z: number, rotY: number, m: MarkVMaterials, parent: THREE.Group): void {
  const g = new THREE.Group();
  g.position.set(x, yDeck, z);
  g.rotation.y = rotY;
  g.add(makeBox(0.11, 0.025, 0.28, m.gunmetal, 0, 0, 0));
  g.add(makeBox(0.045, 0.075, 0.055, m.gunmetal, 0, 0.025, -0.07));
  g.add(makeBox(0.045, 0.075, 0.055, m.gunmetal, 0, 0.025, 0.07));
  const horn = makeCyl(0.026, 0.026, 0.42, m.gunmetal, 0, 0.105, 0, 8);
  horn.rotation.x = Math.PI * 0.5;
  g.add(horn);
  parent.add(g);
}

// -----------------------------------------------------------------------------
// Main Procedural Builder: createMarkV
// -----------------------------------------------------------------------------

export function createMarkV(options: MarkVOptions = {}): THREE.Group {
  const L = options.length ?? MARKV_SPECS.loa;
  const B = options.beam ?? MARKV_SPECS.beam;
  const D = options.depth ?? MARKV_SPECS.depth;
  const T = options.draft ?? MARKV_SPECS.draft;
  const deadriseDeg = options.deadriseDeg ?? MARKV_SPECS.deadriseDeg;
  const initialWeathering = clamp(options.weathering ?? 0.68, 0, 1);
  const initialCamo = clamp(options.camo ?? 1.0, 0, 1);
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const pal: MarkVPalette = { ...DEFAULT_PALETTE, ...options.colors };

  const hs = createHullScaler(L, B, D, T, deadriseDeg);
  const { sL, sB, sD, halfL } = hs;
  const driveYOffsets =
    options.driveYOffsets && options.driveYOffsets.length >= 2
      ? options.driveYOffsets
      : [-MARKV_SPECS.waterjetOffsetX * sB, MARKV_SPECS.waterjetOffsetX * sB];

  const uniforms: MarkVShaderUniforms = {
    uWeathering: { value: initialWeathering },
    uCamo: { value: initialCamo },
  };
  const pbr = createMarkVPbrTextureSuite();

  const std = (
    color: string,
    roughness: number,
    metalness: number,
    maps: MarkVPbrMapSet | null = null,
    normalStrength = 0.35,
    side: THREE.Side = THREE.FrontSide,
  ): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      map: maps ? maps.albedo : null,
      normalMap: maps ? maps.normal : null,
      normalScale: new THREE.Vector2(normalStrength, normalStrength),
      roughnessMap: maps ? maps.roughness : null,
      side,
    });

  const m: MarkVMaterials = {
    hullGray: applyMarkVWeatherShader(std(pal.hullGray, 0.58, 0.12, pbr.aluminumHull, 0.36, THREE.DoubleSide), 'hull', uniforms, pal),
    bottomDark: applyMarkVWeatherShader(std(pal.bottomDark, 0.62, 0.12, pbr.aluminumHull, 0.30, THREE.DoubleSide), 'bottom', uniforms, pal),
    deckCharcoal: applyMarkVWeatherShader(std(pal.deckCharcoal, 0.78, 0.14, pbr.diamondDeck, 0.42), 'deck', uniforms, pal),
    houseGray: applyMarkVWeatherShader(std(pal.houseGray, 0.54, 0.12, pbr.aluminumHull, 0.30, THREE.DoubleSide), 'cabin', uniforms, pal),
    canvasGray: applyMarkVWeatherShader(std(pal.canvasGray, 0.88, 0.02, pbr.tacticalCanvas, 0.18, THREE.DoubleSide), 'canvas', uniforms, pal),
    trimDark: std(pal.trimDark, 0.60, 0.22, pbr.gunmetal, 0.24),
    gunmetal: std(pal.gunmetal, 0.50, 0.34, pbr.gunmetal, 0.26),
    aluminumRaw: std(pal.aluminumRaw, 0.36, 0.68),
    glassDark: new THREE.MeshStandardMaterial({
      color: pal.glassDark,
      roughness: 0.08,
      metalness: 0.28,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    vinylClear: new THREE.MeshStandardMaterial({
      color: '#2a3d48',
      roughness: 0.14,
      metalness: 0.12,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    radomeWhite: std(pal.radomeWhite, 0.34, 0.10),
    rubberTube: std(pal.rubberTube, 0.76, 0.08, pbr.rubberTube, 0.38),
    safetyOrange: std(pal.safetyOrange, 0.48, 0.08),
    oliveDrab: std(pal.oliveDrab, 0.74, 0.18),
    brass: std(pal.brass, 0.32, 0.80),
    chrome: std('#d4dbe2', 0.14, 0.94),
    strapYellow: std('#d4a826', 0.78, 0.04),
    recessVoid: new THREE.MeshBasicMaterial({ color: '#080b0d' }),
    flirLens: new THREE.MeshStandardMaterial({ color: '#18384e', roughness: 0.04, metalness: 0.88 }),
    mfdScreen: makeMfdConsoleMaterial(),
    usFlag: makeUsFlagMaterial(),
    draftDecal: makeDraftMarksMaterial(),
    bowStencilDecal: makeHullStencilMaterial([{ text: 'MK V  SOC-12', sizePx: 54, yFrac: 0.52 }], 512, 128, '#dce2e8'),
    jetWarnDecal: makeHullStencilMaterial([{ text: 'DANGER', sizePx: 44, yFrac: 0.34 }, { text: 'JET BLAST', sizePx: 36, yFrac: 0.70 }], 384, 128, '#e8ecf0'),
    weatherBeltDecal: makeWeatherBeltDecalMaterial(),
  };

  const root = new THREE.Group();
  root.name = 'US_Navy_Mark_V_SOC';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'foreGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'aftGroup';
  root.add(foreGroup, aftGroup);

  // Sample hull stations densely at bow, forefoot, ramp transition, and exact z = 0 split.
  const zSet = new Set<number>([-halfL, 0, halfL, hs.wellStartZ, hs.rampSlopeStartZ, -5.6 * sL, -5.4 * sL, -6.4 * sL]);
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const z = -halfL + L * (0.5 - 0.5 * Math.cos(Math.PI * t));
    if (Math.abs(z) > 0.02) zSet.add(z);
  }
  const zSorted = Array.from(zSet).sort((a, b) => a - b);
  const foreStations = zSorted.filter((z) => z <= 0).map((z) => hs.evalStation(z));
  const aftStations = zSorted.filter((z) => z >= 0).map((z) => hs.evalStation(z));

  const bootY = 0.12 * sD;

  const buildHullHalf = (stations: readonly MarkVHullStation[], target: THREE.Group, isFore: boolean): void => {
    // 1. Deep-V planing bottom panel (keel -> inner chine)
    target.add(
      buildFacetStrip(
        stations,
        (st) => [
          [0, st.yKeel],
          [st.halfChineIn, st.yChineIn],
        ],
        m.bottomDark,
        3.6,
        2.2,
      ),
    );
    // 2. Crisp spray-deflecting reversed horizontal chine flat
    target.add(
      buildFacetStrip(
        stations,
        (st) => [
          [st.halfChineIn, st.yChineIn],
          [st.halfChineOut, st.yChineOut],
        ],
        m.bottomDark,
        3.6,
        1.2,
      ),
    );
    // 3. Twin longitudinal triangular lifting strakes per side (seen clearly in 06_c5_load.jpg)
    for (const frac of [0.38, 0.72]) {
      const strakeH = 0.068 * sD;
      const strakeW = 0.095 * sB;
      target.add(
        buildFacetStrip(
          stations.filter((st) => st.halfChineIn > 0.35 * sB),
          (st) => {
            const bx = st.halfChineIn * frac;
            const by = lerp(st.yKeel, st.yChineIn, frac);
            const drop = strakeH * smooth01(st.s / 0.25);
            return [
              [Math.max(0.02, bx - strakeW * 0.45), by - 0.01],
              [bx + strakeW * 0.55, by - drop],
              [bx + strakeW * 0.55, by + drop * 0.75],
            ];
          },
          m.bottomDark,
          3.6,
          0.8,
        ),
      );
    }

    // 4. Lower flared topside panel split cleanly at waterline boot-top (`y = bootY`).
    target.add(
      buildFacetStrip(
        stations,
        (st) => {
          const tBoot = clamp01((bootY - st.yChineOut) / Math.max(st.yKnuckle - st.yChineOut, 1e-4));
          return [
            [st.halfChineOut, st.yChineOut],
            [lerp(st.halfChineOut, st.halfKnuckle, tBoot), Math.max(st.yChineOut, Math.min(bootY, st.yKnuckle))],
          ];
        },
        m.bottomDark,
        3.6,
        2.2,
      ),
    );
    target.add(
      buildFacetStrip(
        stations,
        (st) => {
          const tBoot = clamp01((bootY - st.yChineOut) / Math.max(st.yKnuckle - st.yChineOut, 1e-4));
          const yLow = Math.max(st.yChineOut, Math.min(bootY, st.yKnuckle));
          return [
            [lerp(st.halfChineOut, st.halfKnuckle, tBoot), yLow],
            [st.halfKnuckle, Math.max(st.yKnuckle, yLow)],
          ];
        },
        m.hullGray,
        3.6,
        2.2,
      ),
    );

    // 5. Upper stealth inward-sloping tumblehome panel (outer knuckle -> gunwale deck edge)
    target.add(
      buildFacetStrip(
        stations,
        (st) => [
          [st.halfKnuckle, st.yKnuckle],
          [st.halfDeck, Math.max(st.yDeck, st.yKnuckle)],
        ],
        m.hullGray,
        3.6,
        2.0,
      ),
    );

    // 6. Thin welded half-round aluminum rub-strake along main outer knuckle seam
    for (const side of [-1, 1] as const) {
      const rubPts = stations
        .filter((st) => st.halfKnuckle > 0.08 * sB && st.z < hs.rampSlopeStartZ + 1.2 * sL)
        .map((st) => new THREE.Vector3(side * (st.halfKnuckle + 0.015 * sB), st.yKnuckle, st.z));
      if (rubPts.length >= 2) target.add(buildTube(rubPts, 0.032 * sD, 24, 6, m.trimDark));
    }

    // 7. Recessed row of dark scupper / tie-down ports along tumblehome facet (`z = -5.0 .. +8.4`)
    for (const side of [-1, 1] as const) {
      const scupZStart = isFore ? -4.8 * sL : 0.45 * sL;
      const scupZEnd = isFore ? -0.45 * sL : 8.2 * sL;
      for (let z = scupZStart; z <= scupZEnd; z += 0.92 * sL) {
        const st = hs.evalStation(z);
        if (!st.hasTumblehome) continue;
        const ax = lerp(st.halfKnuckle, st.halfDeck, 0.48) + 0.018;
        const ay = lerp(st.yKnuckle, st.yDeck, 0.48);
        const slopeAng = Math.atan2(st.halfKnuckle - st.halfDeck, st.yDeck - st.yKnuckle);
        const port = makeBox(0.035, 0.075, 0.16, m.recessVoid, side * ax, ay - 0.037, z);
        port.rotation.z = side * slopeAng;
        target.add(port);
        // Tiny vertical rain bezel lip above scupper
        const lip = makeBox(0.045, 0.022, 0.18, m.trimDark, side * (ax + 0.008), ay + 0.032, z);
        lip.rotation.z = side * slopeAng;
        target.add(lip);
      }
    }

    // 8. Hull-conformed weathering belt decal along flared topside
    if (m.weatherBeltDecal) {
      const z0 = isFore ? -11.4 * sL : 0.0;
      const z1 = isFore ? 0.0 : 12.2 * sL;
      for (const side of [-1, 1] as const) {
        target.add(buildTopsideDecalStrip(hs, side, z0, z1, 0.08, 0.96, 0.012, m.weatherBeltDecal, 18));
      }
    }
  };

  buildHullHalf(foreStations, foreGroup, true);
  buildHullHalf(aftStations, aftGroup, false);

  // Subtle welded aluminum stem guard bar curving flush along bow stem + welded bow towing eye
  const stemPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const z = lerp(-halfL, -9.6 * sL, i / 10);
    const st = hs.evalStation(z);
    stemPts.push(new THREE.Vector3(0, st.yKeel + 0.01, st.z));
  }
  foreGroup.add(buildTube(stemPts, 0.03 * sB, 14, 6, m.aluminumRaw));
  const stTow = hs.evalStation(-11.7 * sL);
  const towRing = new THREE.Mesh(new THREE.TorusGeometry(0.10 * sD, 0.022 * sD, 8, 14), m.gunmetal);
  towRing.position.set(0, stTow.yKeel - 0.02, stTow.z);
  towRing.rotation.y = Math.PI * 0.5;
  foreGroup.add(towRing);

  // Hull-conformed tactical bow markings + bow & aft white draft marks (13_bandito_840.jpg & 18_scaneagle.jpg)
  for (const side of [-1, 1] as const) {
    if (m.bowStencilDecal) {
      foreGroup.add(buildTopsideDecalStrip(hs, side, -10.4 * sL, -6.9 * sL, 0.45, 0.85, 0.016, m.bowStencilDecal, 10));
    }
    if (m.draftDecal) {
      foreGroup.add(buildTopsideDecalStrip(hs, side, -10.8 * sL, -10.35 * sL, 0.14, 0.82, 0.015, m.draftDecal, 4));
      aftGroup.add(buildTopsideDecalStrip(hs, side, 9.8 * sL, 10.28 * sL, 0.12, 0.82, 0.015, m.draftDecal, 4));
    }
    if (m.jetWarnDecal) {
      aftGroup.add(buildTopsideDecalStrip(hs, side, 10.7 * sL, 12.1 * sL, 0.36, 0.82, 0.016, m.jetWarnDecal, 6));
    }
  }

  // Forward midship rectangular engine/cabin intake vents beneath pilothouse flank (13_bandito_840.jpg)
  for (const side of [-1, 1] as const) {
    for (const vz of [-3.5 * sL, -2.5 * sL, -1.5 * sL]) {
      const st = hs.evalStation(vz);
      const slopeAng = Math.atan2(st.halfKnuckle - st.halfDeck, st.yDeck - st.yKnuckle);
      const ax = lerp(st.halfKnuckle, st.halfDeck, 0.56) + 0.025;
      const ay = lerp(st.yKnuckle, st.yDeck, 0.56);
      const vent = makeBox(0.05, 0.18 * sD, 0.42 * sL, m.recessVoid, side * ax, ay - 0.09 * sD, vz);
      vent.rotation.z = side * slopeAng;
      foreGroup.add(vent);
    }

    // Large flush aft louvered engine-room intake/exhaust grate on tumblehome (18_scaneagle.jpg & 16_kuwait.jpg)
    const lvZ = 6.5 * sL;
    const stLv = hs.evalStation(lvZ);
    const lvSlope = Math.atan2(stLv.halfKnuckle - stLv.halfDeck, stLv.yDeck - stLv.yKnuckle);
    const lvG = new THREE.Group();
    lvG.position.set(side * (lerp(stLv.halfKnuckle, stLv.halfDeck, 0.52) + 0.022), lerp(stLv.yKnuckle, stLv.yDeck, 0.52), lvZ);
    lvG.rotation.z = side * lvSlope;
    lvG.add(makeBox(0.04, 0.34 * sD, 1.32 * sL, m.recessVoid, 0, -0.17 * sD, 0));
    lvG.add(makeBox(0.055, 0.38 * sD, 0.05, m.trimDark, 0, -0.19 * sD, -0.66 * sL));
    lvG.add(makeBox(0.055, 0.38 * sD, 0.05, m.trimDark, 0, -0.19 * sD, 0.66 * sL));
    for (let k = -3; k <= 3; k++) {
      const slat = makeBox(0.06, 0.02, 1.28 * sL, m.gunmetal, side * 0.01, k * 0.046 * sD - 0.01, 0);
      slat.rotation.z = side * 0.45;
      lvG.add(slat);
    }
    aftGroup.add(lvG);
  }

  // ---------------------------------------------------------------------------
  // 2. Foredeck, Aft Mission Deck, Inclined CRRC Launch Well & Transom
  // ---------------------------------------------------------------------------

  // Cambered foredeck from bow (-12.50) to cockpit front bulkhead (-5.10)
  const foreDeckStations = foreStations.filter((st) => st.z <= -4.9 * sL);
  if (foreDeckStations.length >= 2) {
    foreGroup.add(
      buildTopStrip(
        foreDeckStations,
        (st) => {
          const hw = Math.max(st.halfDeck - 0.02, 0.005);
          const crown = 0.06 * sD * clamp01(hw / 2.0);
          return [
            [-hw, st.yDeck],
            [-hw * 0.5, st.yDeck + crown * 0.72],
            [0, st.yDeck + crown],
            [hw * 0.5, st.yDeck + crown * 0.72],
            [hw, st.yDeck],
          ];
        },
        m.deckCharcoal,
        1.8,
        1.8,
      ),
    );
  }

  // Side gunwale walkways alongside cockpit & cabin (foreGroup: -5.1 .. 0; aftGroup: 0 .. +6.6)
  const walkFore = foreStations.filter((st) => st.z >= -5.2 * sL);
  const walkAft = aftStations.filter((st) => st.z <= hs.wellStartZ + 0.05);
  for (const [sts, grp] of [
    [walkFore, foreGroup],
    [walkAft, aftGroup],
  ] as const) {
    if (sts.length < 2) continue;
    grp.add(
      buildTopStrip(
        sts,
        (st) => [
          [-st.halfDeck, st.yDeck],
          [0, st.yDeck + 0.02 * sD],
          [st.halfDeck, st.yDeck],
        ],
        m.deckCharcoal,
        1.8,
        1.8,
      ),
    );
  }

  // Aft recessed CRRC launch well + side sponsons + vertical inner well walls (`z = +6.6 .. +12.50`)
  const wellSts = aftStations.filter((st) => st.z >= hs.wellStartZ - 0.02);
  if (wellSts.length >= 2) {
    for (const side of [-1, 1] as const) {
      // Top flat/beveled sponson walkway
      aftGroup.add(
        buildTopStrip(
          wellSts,
          (st) => {
            const xIn = Math.min(st.wellHalfW, st.halfDeck - 0.16 * sB);
            const xOut = st.halfDeck;
            return side < 0
              ? [
                  [-xOut, st.yDeck],
                  [-xIn, st.yDeck + 0.025 * sD],
                ]
              : [
                  [xIn, st.yDeck + 0.025 * sD],
                  [xOut, st.yDeck],
                ];
          },
          m.deckCharcoal,
          1.8,
          1.8,
        ),
      );
      // Inner vertical side coaming wall down into the CRRC launch well
      const pos: number[] = [];
      const uvs: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i < wellSts.length; i++) {
        const st = wellSts[i]!;
        const xIn = Math.min(st.wellHalfW, st.halfDeck - 0.16 * sB);
        pos.push(side * xIn, st.yWell, st.z, side * xIn, st.yDeck + 0.025 * sD, st.z);
        uvs.push(st.z / 2.2, st.yWell / 2.2, st.z / 2.2, st.yDeck / 2.2);
      }
      for (let i = 0; i < wellSts.length - 1; i++) {
        const a = i * 2;
        const b = a + 2;
        const c = a + 1;
        const d = b + 1;
        // Normal points inward toward x = 0 (-side)
        if (side > 0) idx.push(a, b, c, b, d, c);
        else idx.push(a, c, b, b, c, d);
      }
      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      wGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      wGeo.setIndex(idx);
      wGeo.computeVertexNormals();
      aftGroup.add(new THREE.Mesh(wGeo, m.hullGray));
    }

    // Inclined well floor + longitudinal polyethylene CRRC slide skids
    aftGroup.add(
      buildTopStrip(
        wellSts,
        (st) => [
          [-st.wellHalfW, st.yWell],
          [0, st.yWell],
          [st.wellHalfW, st.yWell],
        ],
        m.deckCharcoal,
        1.8,
        1.8,
      ),
    );
    // Forward vertical wall closing front of well at z = +6.6 m
    const w0 = wellSts[0]!;
    aftGroup.add(makeBox(w0.wellHalfW * 2, Math.max(0.08, w0.yDeck - w0.yWell), 0.12, m.hullGray, 0, w0.yWell, w0.z));

    // Low-friction black CRRC slide skids hugging curved inclined launch ramp
    for (const sx of [-0.95, -0.35, 0.35, 0.95]) {
      const skidPts: THREE.Vector3[] = [];
      for (let k = 0; k <= 6; k++) {
        const z = lerp(6.85 * sL, 12.25 * sL, k / 6);
        skidPts.push(new THREE.Vector3(sx * sB, hs.evalStation(z).yWell + 0.022, z));
      }
      aftGroup.add(buildTube(skidPts, 0.028, 10, 6, m.rubberTube));
    }
  }

  // Watertight closed transom bulkhead (+Z face) matching exact hull cross-section
  const stern = hs.evalStation(halfL);
  const trShape = new THREE.Shape();
  trShape.moveTo(-stern.halfDeck, stern.yDeck);
  trShape.lineTo(-stern.wellHalfW, stern.yDeck + 0.025 * sD);
  trShape.lineTo(-stern.wellHalfW, stern.yWell);
  trShape.lineTo(stern.wellHalfW, stern.yWell);
  trShape.lineTo(stern.wellHalfW, stern.yDeck + 0.025 * sD);
  trShape.lineTo(stern.halfDeck, stern.yDeck);
  trShape.lineTo(stern.halfKnuckle, stern.yKnuckle);
  trShape.lineTo(stern.halfChineOut, stern.yChineOut);
  trShape.lineTo(stern.halfChineIn, stern.yChineIn);
  trShape.lineTo(0, stern.yKeel);
  trShape.lineTo(-stern.halfChineIn, stern.yChineIn);
  trShape.lineTo(-stern.halfChineOut, stern.yChineOut);
  trShape.lineTo(-stern.halfKnuckle, stern.yKnuckle);
  trShape.closePath();

  const trGeo = new THREE.ExtrudeGeometry(trShape, { depth: 0.16 * sL, bevelEnabled: false });
  trGeo.translate(0, 0, halfL - 0.16 * sL);
  trGeo.computeVertexNormals();
  applyWorldTriplanarUVs(trGeo, 3.2, 2.0);
  aftGroup.add(new THREE.Mesh(trGeo, m.bottomDark));

  // Bottom-hull recessed KaMeWa waterjet intake trash-rack grille frames (visible in drydock!)
  const deadRad = (hs.deadriseDeg * Math.PI) / 180;
  for (const xJet of driveYOffsets) {
    const sign = xJet >= 0 ? 1 : -1;
    const zMid = 10.15 * sL;
    const stJ = hs.evalStation(zMid);
    const yHull = lerp(stJ.yKeel, stJ.yChineIn, Math.abs(xJet) / Math.max(stJ.halfChineIn, 0.1));
    const intake = new THREE.Group();
    intake.position.set(xJet, yHull - 0.015, zMid);
    intake.rotation.z = sign * deadRad;
    intake.add(makeBox(0.56 * sB, 0.04, 1.48 * sL, m.recessVoid, 0, -0.01, 0));
    for (const s of [-1, 1]) {
      intake.add(makeBox(0.055 * sB, 0.06, 1.56 * sL, m.trimDark, s * 0.29 * sB, -0.025, 0));
    }
    for (let k = -2; k <= 2; k++) {
      intake.add(makeBox(0.026 * sB, 0.045, 1.46 * sL, m.chrome, k * 0.095 * sB, -0.022, 0));
    }
    aftGroup.add(intake);
  }

  // ---------------------------------------------------------------------------
  // 3. Foredeck Hardware (`foreGroup`: low rails, hatches, cleats, brow horn)
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    // Low-profile dark-gray tubular foredeck grab rails (~0.26 m tall, per 13_bandito_840.jpg)
    const railZs = [-11.3, -9.8, -8.3, -6.8, -5.6];
    const topPts = railZs.map((rz) => {
      const st = hs.evalStation(rz * sL);
      return new THREE.Vector3(side * Math.max(st.halfDeck - 0.14 * sB, 0.12), st.yDeck + 0.26 * sD, rz * sL);
    });
    foreGroup.add(buildTube(topPts, 0.022, 18, 6, m.trimDark));
    for (const pt of topPts) {
      const st = hs.evalStation(pt.z);
      foreGroup.add(strutBetween(new THREE.Vector3(pt.x, st.yDeck, pt.z), pt, 0.018, 0.018, m.trimDark, 6));
    }

    // Mooring cleats & bow fairleads
    const stC1 = hs.evalStation(-10.8 * sL);
    addCleat(side * Math.max(stC1.halfDeck - 0.22 * sB, 0.18), stC1.yDeck + 0.02, -10.8 * sL, side * 0.22, m, foreGroup);
    const stC2 = hs.evalStation(-7.4 * sL);
    addCleat(side * (stC2.halfDeck - 0.28 * sB), stC2.yDeck + 0.04, -7.4 * sL, side * 0.08, m, foreGroup);
  }

  // Forward watertight anchor/equipment hatch + flush inspection hatch + coiled mooring line
  const stH1 = hs.evalStation(-9.5 * sL);
  const h1 = makeBox(1.02 * sB, 0.11 * sD, 0.96 * sL, m.houseGray, 0, stH1.yDeck + 0.02, -9.5 * sL);
  foreGroup.add(h1);
  foreGroup.add(makeBox(1.08 * sB, 0.03 * sD, 1.02 * sL, m.trimDark, 0, stH1.yDeck + 0.01, -9.5 * sL));
  // Corner hatch dogs & lift handle
  for (const sx of [-0.42, 0.42]) {
    for (const sz of [-0.38, 0.38]) {
      foreGroup.add(makeBox(0.06, 0.04, 0.06, m.gunmetal, sx * sB, stH1.yDeck + 0.125 * sD, -9.5 * sL + sz * sL));
    }
  }
  const stH2 = hs.evalStation(-7.2 * sL);
  foreGroup.add(makeBox(0.82 * sB, 0.035 * sD, 0.74 * sL, m.trimDark, 0, stH2.yDeck + 0.03, -7.2 * sL));
  foreGroup.add(makeBox(0.72 * sB, 0.055 * sD, 0.64 * sL, m.houseGray, 0, stH2.yDeck + 0.04, -7.2 * sL));
  foreGroup.add(makeBox(0.14 * sB, 0.02, 0.04, m.aluminumRaw, 0, stH2.yDeck + 0.095 * sD, -7.02 * sL));
  const coil = new THREE.Mesh(new THREE.TorusGeometry(0.24 * sB, 0.042 * sD, 8, 18), m.oliveDrab);
  coil.rotation.x = Math.PI * 0.5;
  coil.position.set(0.32 * sB, stH1.yDeck + 0.07, -10.5 * sL);
  foreGroup.add(coil);

  // ---------------------------------------------------------------------------
  // 4. Faceted 6-Pane Armored Pilothouse, Canvas Canopy & Full Cockpit Interior
  // ---------------------------------------------------------------------------
  const floorY = 1.62 * sD;
  const roofY = 3.36 * sD;
  const baseHW = 1.88 * sB;
  const topHW = 1.48 * sB;
  const zNoseBot = -5.22 * sL;
  const zNoseTop = -3.88 * sL;
  const zPilotAft = -1.45 * sL;
  const zCanopyAft = 1.65 * sL;

  // Cockpit interior deck floor split cleanly at z = 0
  foreGroup.add(makeBox(baseHW * 1.92, 0.16 * sD, Math.abs(zNoseBot) - 0.1, m.deckCharcoal, 0, floorY - 0.08 * sD, zNoseBot * 0.5 + 0.05));
  aftGroup.add(makeBox(baseHW * 1.92, 0.16 * sD, zCanopyAft, m.deckCharcoal, 0, floorY - 0.08 * sD, zCanopyAft * 0.5));

  // Forward armored solid lower cabin brow (below windshield sill `y = 2.38 m`)
  const sillY = 2.38 * sD;
  const browT = (sillY - floorY) / (roofY - floorY);
  const zSill = lerp(zNoseBot, zNoseTop, browT);
  const sillHW = lerp(baseHW, topHW, browT);

  // Lower sloped front plate + curved stealth cheek cowlings + centerline brow fairing
  foreGroup.add(
    makeQuad(
      new THREE.Vector3(-baseHW * 0.92, floorY, zNoseBot),
      new THREE.Vector3(baseHW * 0.92, floorY, zNoseBot),
      new THREE.Vector3(sillHW * 0.88, sillY, zSill),
      new THREE.Vector3(-sillHW * 0.88, sillY, zSill),
      m.houseGray,
    ),
  );
  // Sloped bow fairing wedge directly ahead of windshield base (13_bandito_840.jpg)
  foreGroup.add(
    makeQuad(
      new THREE.Vector3(-1.35 * sB, floorY + 0.04, -5.85 * sL),
      new THREE.Vector3(1.35 * sB, floorY + 0.04, -5.85 * sL),
      new THREE.Vector3(baseHW * 0.90, floorY + 0.34 * sD, zNoseBot + 0.15 * sL),
      new THREE.Vector3(-baseHW * 0.90, floorY + 0.34 * sD, zNoseBot + 0.15 * sL),
      m.houseGray,
    ),
  );
  // Tactical loudhailer horn / forward IR spot centered on brow (13_bandito_840.jpg)
  foreGroup.add(makeBox(0.18 * sB, 0.12 * sD, 0.16 * sL, m.gunmetal, 0, floorY + 0.24 * sD, -5.52 * sL));
  const hail = makeCyl(0.08 * sD, 0.04 * sD, 0.18 * sL, m.trimDark, 0, floorY + 0.38 * sD, -5.54 * sL, 10);
  hail.rotation.x = Math.PI * 0.5;
  foreGroup.add(hail);

  // Lower solid armored cabin sidewalls (pilothouse `z = -5.22 .. -1.45`)
  for (const side of [-1, 1] as const) {
    const pB0 = new THREE.Vector3(side * baseHW, floorY, zNoseBot + 0.22 * sL);
    const pB1 = new THREE.Vector3(side * baseHW, floorY, zPilotAft);
    const pS1 = new THREE.Vector3(side * sillHW, sillY, zPilotAft);
    const pS0 = new THREE.Vector3(side * sillHW, sillY, zSill + 0.22 * sL);
    foreGroup.add(side > 0 ? makeQuad(pB1, pB0, pS0, pS1, m.houseGray) : makeQuad(pB0, pB1, pS1, pS0, m.houseGray));

    // Canted cheek lower hull-to-windshield transition
    const cB0 = new THREE.Vector3(side * baseHW * 0.92, floorY, zNoseBot);
    const cS0 = new THREE.Vector3(side * sillHW * 0.88, sillY, zSill);
    foreGroup.add(side > 0 ? makeQuad(pB0, cB0, cS0, pS0, m.houseGray) : makeQuad(cB0, pB0, pS0, cS0, m.houseGray));

    // Pilothouse aft side solid vertical aluminum corner pillar (`z = -1.78 .. -1.45`)
    const pTop1 = new THREE.Vector3(side * topHW, roofY, zPilotAft);
    const pTop0 = new THREE.Vector3(side * topHW, roofY, zPilotAft - 0.34 * sL);
    const pMid0 = new THREE.Vector3(side * sillHW, sillY, zPilotAft - 0.34 * sL);
    foreGroup.add(side > 0 ? makeQuad(pS1, pMid0, pTop0, pTop1, m.houseGray) : makeQuad(pMid0, pS1, pTop1, pTop0, m.houseGray));

    // Upper armored windshield header lintel above panes
    const pRoofNose = new THREE.Vector3(side * topHW * 0.88, roofY, zNoseTop);
    const pRoofCheek = new THREE.Vector3(side * topHW, roofY, zNoseTop + 0.22 * sL);
    const hdrBotY = roofY - 0.14 * sD;
    const hdrZ = lerp(zNoseBot, zNoseTop, (hdrBotY - floorY) / (roofY - floorY));
    const hdrHW = lerp(baseHW, topHW, (hdrBotY - floorY) / (roofY - floorY));
    foreGroup.add(
      side > 0
        ? makeQuad(new THREE.Vector3(side * hdrHW, hdrBotY, hdrZ + 0.22 * sL), new THREE.Vector3(side * hdrHW * 0.88, hdrBotY, hdrZ), pRoofNose, pRoofCheek, m.houseGray)
        : makeQuad(new THREE.Vector3(side * hdrHW * 0.88, hdrBotY, hdrZ), new THREE.Vector3(side * hdrHW, hdrBotY, hdrZ + 0.22 * sL), pRoofCheek, pRoofNose, m.houseGray),
    );
  }

  // Forward armored windshield header across brow
  const hdrBotY = roofY - 0.14 * sD;
  const hdrZ = lerp(zNoseBot, zNoseTop, (hdrBotY - floorY) / (roofY - floorY));
  const hdrHW = lerp(baseHW, topHW, (hdrBotY - floorY) / (roofY - floorY));
  foreGroup.add(
    makeQuad(
      new THREE.Vector3(-hdrHW * 0.88, hdrBotY, hdrZ),
      new THREE.Vector3(hdrHW * 0.88, hdrBotY, hdrZ),
      new THREE.Vector3(topHW * 0.88, roofY, zNoseTop),
      new THREE.Vector3(-topHW * 0.88, roofY, zNoseTop),
      m.houseGray,
    ),
  );

  // Hard armored pilothouse roof + beveled perimeter coaming + grab rails + GPS domes + nav light housings
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-topHW * 0.88, -zNoseTop);
  roofShape.lineTo(topHW * 0.88, -zNoseTop);
  roofShape.lineTo(topHW, -(zNoseTop + 0.22 * sL));
  roofShape.lineTo(topHW, -zPilotAft);
  roofShape.lineTo(-topHW, -zPilotAft);
  roofShape.lineTo(-topHW, -(zNoseTop + 0.22 * sL));
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 0.12 * sD, bevelEnabled: false });
  roofGeo.rotateX(-Math.PI * 0.5);
  roofGeo.translate(0, roofY - 0.04 * sD, 0);
  roofGeo.computeVertexNormals();
  applyWorldTriplanarUVs(roofGeo, 3.0, 2.0);
  foreGroup.add(new THREE.Mesh(roofGeo, m.houseGray));

  // Interior overhead aluminum ribs visible from cockpit & open side curtains (11_cockpit_001.jpg)
  for (const rz of [-3.3, -2.5, -1.7]) {
    foreGroup.add(makeBox(topHW * 1.9, 0.065 * sD, 0.075 * sL, m.aluminumRaw, 0, roofY - 0.10 * sD, rz * sL));
  }

  // Roof grab-rails, mushroom vent cowl, GPS domes & port/stbd armored sidelight boxes
  const sideLightY = roofY + 0.08 * sD;
  const sideLightZ = -2.25 * sL;
  const sideLightSpan = topHW * 2.12;
  for (const side of [-1, 1] as const) {
    foreGroup.add(
      buildTube(
        [
          new THREE.Vector3(side * (topHW - 0.14), roofY + 0.14 * sD, -3.55 * sL),
          new THREE.Vector3(side * (topHW - 0.14), roofY + 0.14 * sD, -1.60 * sL),
        ],
        0.02,
        6,
        6,
        m.trimDark,
      ),
    );
    // Armored nav sidelight bracket box mounted neatly along upper roof edge rail
    foreGroup.add(makeBox(0.16 * sB, 0.12 * sD, 0.24 * sL, m.trimDark, side * (topHW + 0.03), roofY + 0.02 * sD, sideLightZ));
    // Slender aft-swept fiberglass HF/VHF whip antennas strictly inside foreGroup (z < -0.15)
    foreGroup.add(
      strutBetween(
        new THREE.Vector3(side * (topHW - 0.20), roofY + 0.08 * sD, -3.15 * sL),
        new THREE.Vector3(side * (topHW - 0.10), roofY + 2.35 * sD, -2.35 * sL),
        0.015,
        0.005,
        m.trimDark,
        6,
      ),
    );
  }
  foreGroup.add(makeCyl(0.11 * sB, 0.12 * sB, 0.09 * sD, m.radomeWhite, -0.52 * sB, roofY + 0.12 * sD, -2.8 * sL, 12));
  foreGroup.add(makeCyl(0.08 * sB, 0.09 * sB, 0.12 * sD, m.radomeWhite, 0.65 * sB, roofY + 0.13 * sD, -3.2 * sL, 12));

  // 6-pane wraparound bolted armored windshield + 2 trapezoidal side windows (06_c5_load.jpg & 13_bandito_840.jpg)
  const addFlatBar = (a: THREE.Vector3, b: THREE.Vector3, width: number, thick: number, mat: THREE.Material, parent: THREE.Group): void => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = Math.max(1e-4, dir.length());
    const bar = new THREE.Mesh(new THREE.BoxGeometry(width, len, thick), mat);
    bar.position.copy(a).addScaledVector(dir, 0.5);
    bar.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
    parent.add(bar);
  };
  const addWindowPane = (
    bl: THREE.Vector3,
    br: THREE.Vector3,
    tr: THREE.Vector3,
    tl: THREE.Vector3,
    matGlass: THREE.Material,
    parent: THREE.Group,
    withBezel = true,
  ): void => {
    parent.add(makeQuad(bl, br, tr, tl, matGlass));
    if (withBezel) {
      for (const [a, b] of [
        [bl, br],
        [br, tr],
        [tr, tl],
        [tl, bl],
      ] as const) {
        addFlatBar(a, b, 0.055, 0.045, m.trimDark, parent);
      }
    }
  };

  // 4 forward windshield panes
  const wsFracs = [-0.88, -0.44, 0.0, 0.44, 0.88];
  for (let i = 0; i < 4; i++) {
    const f0 = wsFracs[i]!;
    const f1 = wsFracs[i + 1]!;
    const bl = new THREE.Vector3(sillHW * f0, sillY, zSill);
    const br = new THREE.Vector3(sillHW * f1, sillY, zSill);
    const tr = new THREE.Vector3(hdrHW * f1, hdrBotY, hdrZ);
    const tl = new THREE.Vector3(hdrHW * f0, hdrBotY, hdrZ);
    addWindowPane(bl, br, tr, tl, m.glassDark, foreGroup, true);
  }
  // 3 pantograph windshield wipers on lower windshield brow
  for (const wf of [-0.62, 0.0, 0.62]) {
    const pBase = new THREE.Vector3(sillHW * wf, sillY + 0.04, zSill - 0.04);
    const pTip = new THREE.Vector3(hdrHW * (wf - 0.06), hdrBotY - 0.14 * sD, hdrZ - 0.04);
    foreGroup.add(strutBetween(pBase, pTip, 0.014, 0.011, m.trimDark, 6));
    foreGroup.add(strutBetween(pTip.clone().add(new THREE.Vector3(0, -0.14, -0.01)), pTip.clone().add(new THREE.Vector3(0, 0.10, -0.01)), 0.010, 0.010, m.trimDark, 5));
  }

  // 2 canted cheek panes + 2 trapezoidal forward side windows
  for (const side of [-1, 1] as const) {
    const cBL = new THREE.Vector3(side * sillHW * 0.88, sillY, zSill);
    const cBR = new THREE.Vector3(side * sillHW, sillY, zSill + 0.22 * sL);
    const cTR = new THREE.Vector3(side * hdrHW, hdrBotY, hdrZ + 0.22 * sL);
    const cTL = new THREE.Vector3(side * hdrHW * 0.88, hdrBotY, hdrZ);
    if (side > 0) addWindowPane(cBL, cBR, cTR, cTL, m.glassDark, foreGroup, true);
    else addWindowPane(cBR, cBL, cTL, cTR, m.glassDark, foreGroup, true);

    const sBL = new THREE.Vector3(side * sillHW, sillY, zSill + 0.22 * sL);
    const sBR = new THREE.Vector3(side * sillHW, sillY, zPilotAft - 0.34 * sL);
    const sTR = new THREE.Vector3(side * topHW, roofY - 0.06 * sD, zPilotAft - 0.34 * sL);
    const sTL = new THREE.Vector3(side * hdrHW, hdrBotY, hdrZ + 0.22 * sL);
    if (side > 0) addWindowPane(sBL, sBR, sTR, sTL, m.glassDark, foreGroup, true);
    else addWindowPane(sBR, sBL, sTL, sTR, m.glassDark, foreGroup, true);
  }

  // Semi-open tactical weather-canvas troop canopy (`z = -1.45 .. 0.0` foreGroup, `0.0 .. +1.65` aftGroup)
  const buildCanopyHalf = (z0: number, z1: number, grp: THREE.Group, isAftHalf: boolean): void => {
    // Tubular aluminum roll-cage side frame posts & roof hoops
    const postZs = isAftHalf ? [0.05 * sL, z1] : [z0 + 0.04 * sL, -0.05 * sL];
    for (const side of [-1, 1] as const) {
      for (const pz of postZs) {
        grp.add(strutBetween(new THREE.Vector3(side * (baseHW - 0.04), floorY, pz), new THREE.Vector3(side * (topHW - 0.03), roofY - 0.04, pz), 0.032, 0.032, m.aluminumRaw, 8));
      }
      grp.add(strutBetween(new THREE.Vector3(side * (topHW - 0.03), roofY - 0.04, z0), new THREE.Vector3(side * (topHW - 0.03), roofY - 0.04, z1), 0.032, 0.032, m.aluminumRaw, 8));
      grp.add(strutBetween(new THREE.Vector3(side * (baseHW - 0.04), sillY, z0), new THREE.Vector3(side * (baseHW - 0.04), sillY, z1), 0.028, 0.028, m.aluminumRaw, 8));
    }
    for (const pz of postZs) {
      grp.add(strutBetween(new THREE.Vector3(-(topHW - 0.03), roofY - 0.04, pz), new THREE.Vector3(topHW - 0.03, roofY - 0.04, pz), 0.03, 0.03, m.aluminumRaw, 8));
    }

    // Taut gray duck-canvas roof cap
    grp.add(
      makeQuad(
        new THREE.Vector3(-topHW, roofY, z1),
        new THREE.Vector3(topHW, roofY, z1),
        new THREE.Vector3(topHW, roofY, z0),
        new THREE.Vector3(-topHW, roofY, z0),
        m.canvasGray,
      ),
    );
    // Side weather-canvas skirts & clear vinyl window openings (forward closed curtain, aft rolled partially open!)
    for (const side of [-1, 1] as const) {
      // Lower half-wall canvas coaming (knee height)
      const lb0 = new THREE.Vector3(side * baseHW, floorY, z0);
      const lb1 = new THREE.Vector3(side * baseHW, floorY, z1);
      const ls1 = new THREE.Vector3(side * sillHW, sillY, z1);
      const ls0 = new THREE.Vector3(side * sillHW, sillY, z0);
      grp.add(side > 0 ? makeQuad(lb1, lb0, ls0, ls1, m.canvasGray) : makeQuad(lb0, lb1, ls1, ls0, m.canvasGray));

      if (!isAftHalf) {
        // Fitted canvas side curtain with rectangular cutout borders around clear vinyl window
        const wZ0 = z0 + 0.18 * sL;
        const wZ1 = z1 - 0.18 * sL;
        const wy0 = sillY + 0.10 * sD;
        const wy1 = roofY - 0.16 * sD;
        const xAtY = (y: number) => side * lerp(baseHW, topHW, (y - floorY) / (roofY - floorY));
        const wx0 = xAtY(wy0);
        const wx1 = xAtY(wy1);
        const bl = new THREE.Vector3(wx0, wy0, wZ0);
        const br = new THREE.Vector3(wx0, wy0, wZ1);
        const tr = new THREE.Vector3(wx1, wy1, wZ1);
        const tl = new THREE.Vector3(wx1, wy1, wZ0);
        grp.add(side > 0 ? makeQuad(br, bl, tl, tr, m.vinylClear) : makeQuad(bl, br, tr, tl, m.vinylClear));
        for (const [a, b] of [[bl, br], [br, tr], [tr, tl], [tl, bl]] as const) {
          addFlatBar(a, b, 0.038, 0.025, m.trimDark, grp);
        }
        // Surrounding taut gray canvas curtain borders (top, bottom, front, rear) so vinyl never floats!
        const xBot = xAtY(sillY);
        const xTop = xAtY(roofY);
        const q = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) =>
          grp.add(side > 0 ? makeQuad(b, a, d, c, m.canvasGray) : makeQuad(a, b, c, d, m.canvasGray));
        // Top header band
        q(new THREE.Vector3(wx1, wy1, z0), new THREE.Vector3(wx1, wy1, z1), new THREE.Vector3(xTop, roofY, z1), new THREE.Vector3(xTop, roofY, z0));
        // Bottom sill band
        q(new THREE.Vector3(xBot, sillY, z0), new THREE.Vector3(xBot, sillY, z1), new THREE.Vector3(wx0, wy0, z1), new THREE.Vector3(wx0, wy0, z0));
        // Forward strip
        q(new THREE.Vector3(xBot, sillY, z0), new THREE.Vector3(xBot, sillY, wZ0), new THREE.Vector3(xTop, roofY, wZ0), new THREE.Vector3(xTop, roofY, z0));
        // Aft strip
        q(new THREE.Vector3(xBot, sillY, wZ1), new THREE.Vector3(xBot, sillY, z1), new THREE.Vector3(xTop, roofY, z1), new THREE.Vector3(xTop, roofY, wZ1));
      } else {
        // Aft side bay: rolled canvas valance tucked under roof rail so troop bay interior shows clearly!
        const roll = makeCyl(0.085, 0.085, Math.abs(z1 - z0), m.canvasGray, side * (topHW - 0.02), roofY - 0.10 * sD, (z0 + z1) * 0.5, 10);
        roll.rotation.x = Math.PI * 0.5;
        grp.add(roll);
        // Diagonal rear structural aluminum gusset brace
        grp.add(
          strutBetween(
            new THREE.Vector3(side * (baseHW - 0.05), floorY + 0.04, z1 - 0.52 * sL),
            new THREE.Vector3(side * (topHW - 0.05), roofY - 0.08, z1 - 0.04),
            0.028,
            0.028,
            m.houseGray,
            6,
          ),
        );
      }
    }
  };

  buildCanopyHalf(zPilotAft, 0.0, foreGroup, false);
  buildCanopyHalf(0.0, zCanopyAft, aftGroup, true);

  // Sculpted cockpit helm console + illuminated tactical MFDs + steering wheel + twin KaMeWa joystick pods
  const consZ = -3.72 * sL;
  foreGroup.add(makeBox(2.95 * sB, 0.72 * sD, 0.68 * sL, m.trimDark, 0, floorY + 0.08 * sD, consZ));
  foreGroup.add(makeBox(2.98 * sB, 0.14 * sD, 0.54 * sL, m.gunmetal, 0, floorY + 0.74 * sD, consZ + 0.06 * sL));
  if (m.mfdScreen) {
    const scr = makeQuad(
      new THREE.Vector3(-0.95 * sB, floorY + 0.58 * sD, consZ + 0.36 * sL),
      new THREE.Vector3(0.95 * sB, floorY + 0.58 * sD, consZ + 0.36 * sL),
      new THREE.Vector3(0.95 * sB, floorY + 0.88 * sD, consZ + 0.16 * sL),
      new THREE.Vector3(-0.95 * sB, floorY + 0.88 * sD, consZ + 0.16 * sL),
      m.mfdScreen,
    );
    // Double-sided screen facing aft toward helmsman
    scr.material = m.mfdScreen;
    foreGroup.add(scr);
    const scrBack = makeQuad(
      new THREE.Vector3(0.95 * sB, floorY + 0.58 * sD, consZ + 0.37 * sL),
      new THREE.Vector3(-0.95 * sB, floorY + 0.58 * sD, consZ + 0.37 * sL),
      new THREE.Vector3(-0.95 * sB, floorY + 0.88 * sD, consZ + 0.17 * sL),
      new THREE.Vector3(0.95 * sB, floorY + 0.88 * sD, consZ + 0.17 * sL),
      m.mfdScreen,
    );
    foreGroup.add(scrBack);
  }
  // Compact helm steering wheel + twin KaMeWa waterjet joystick pods (20_cockpit_004.jpg)
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18 * sD, 0.022 * sD, 8, 16), m.rubberTube);
  wheel.position.set(0.68 * sB, floorY + 0.72 * sD, consZ + 0.48 * sL);
  wheel.rotation.x = 0.48;
  foreGroup.add(wheel);
  for (const jx of [0.18, 0.32]) {
    foreGroup.add(makeBox(0.09, 0.14, 0.18, m.oliveDrab, jx * sB, floorY + 0.66 * sD, consZ + 0.52 * sL));
    foreGroup.add(makeCyl(0.022, 0.018, 0.14, m.trimDark, jx * sB, floorY + 0.86 * sD, consZ + 0.52 * sL, 8));
  }

  // Overhead tactical radio / IFF box
  foreGroup.add(makeBox(0.85 * sB, 0.18 * sD, 0.32 * sL, m.gunmetal, 0, roofY - 0.24 * sD, -3.2 * sL));

  // Shock-mitigating suspension seats: 2 helm + 4 front troop (foreGroup), 4 mid + 4 aft troop (aftGroup)
  addShockSeat(-0.68 * sB, floorY + 0.08 * sD, -2.68 * sL, -1, m, foreGroup, true);
  addShockSeat(0.68 * sB, floorY + 0.08 * sD, -2.68 * sL, -1, m, foreGroup, true);
  for (const sx of [-1.25, -0.45, 0.45, 1.25]) {
    addShockSeat(sx * sB, floorY + 0.08 * sD, -1.02 * sL, -1, m, foreGroup, false);
    addShockSeat(sx * sB, floorY + 0.08 * sD, 0.44 * sL, -1, m, aftGroup, false);
    addShockSeat(sx * sB, floorY + 0.08 * sD, 1.26 * sL, -1, m, aftGroup, false);
  }
  // Low engine-bulkhead kickplate across cockpit aft floor edge
  aftGroup.add(makeBox(baseHW * 1.9, 0.38 * sD, 0.12 * sL, m.gunmetal, 0, floorY + 0.08 * sD, zCanopyAft + 0.04));

  // ---------------------------------------------------------------------------
  // 5. Aft-Raked A-Frame Aluminum Mast & Tactical Sensor Suite (`aftGroup`)
  //    Matched to 13_bandito_840.jpg, 18_scaneagle.jpg & 10_moored_snow.jpg
  // ---------------------------------------------------------------------------
  const mastBaseZ = 0.96 * sL;
  const mastTopZ = 2.02 * sL;
  const mastTopY = roofY + 2.38 * sD;
  const mastBaseX = 1.18 * sB;
  const mastTopX = 0.42 * sB;

  for (const side of [-1, 1] as const) {
    // Deep tapered plate-aluminum A-frame leg (modeled as oriented box beam!)
    const foot = new THREE.Vector3(side * mastBaseX, roofY - 0.02, mastBaseZ);
    const top = new THREE.Vector3(side * mastTopX, mastTopY, mastTopZ);
    const dir = new THREE.Vector3().subVectors(top, foot);
    const len = dir.length();
    const legGeo = new THREE.BoxGeometry(0.11 * sB, len, 0.24 * sL);
    applyWorldTriplanarUVs(legGeo, 2.2, 2.0);
    const leg = new THREE.Mesh(legGeo, m.houseGray);
    leg.position.copy(foot).addScaledVector(dir, 0.5);
    leg.quaternion.setFromUnitVectors(UP_AXIS, dir.clone().normalize());
    aftGroup.add(leg);

    // Bolted deck mounting plate & coaxial cable conduit clipped down aft edge
    aftGroup.add(makeBox(0.24 * sB, 0.06 * sD, 0.38 * sL, m.trimDark, side * mastBaseX, roofY - 0.02, mastBaseZ));
    aftGroup.add(
      strutBetween(
        foot.clone().add(new THREE.Vector3(side * 0.06, 0.05, 0.14)),
        top.clone().add(new THREE.Vector3(side * 0.04, -0.1, 0.11)),
        0.016,
        0.016,
        m.trimDark,
        6,
      ),
    );
  }

  // 3 structural horizontal crossbars + arched top cap
  const mastLerp = (t: number) => ({
    y: lerp(roofY, mastTopY, t),
    z: lerp(mastBaseZ, mastTopZ, t),
    hw: lerp(mastBaseX, mastTopX, t),
  });
  const bar1 = mastLerp(0.32);
  const bar2 = mastLerp(0.66);
  const bar3 = mastLerp(1.0);
  aftGroup.add(makeBox(bar1.hw * 2.04, 0.08 * sD, 0.24 * sL, m.houseGray, 0, bar1.y - 0.04, bar1.z));
  aftGroup.add(makeBox(bar2.hw * 2.04, 0.08 * sD, 0.24 * sL, m.houseGray, 0, bar2.y - 0.04, bar2.z));
  aftGroup.add(makeBox(bar3.hw * 2.18, 0.10 * sD, 0.34 * sL, m.houseGray, 0, bar3.y - 0.05, bar3.z));

  // Forward mast radar shelf (`z = +0.78`, scanner radius `0.62` -> min `z = +0.16 > 0`, strictly aftGroup!)
  const radarZ = 0.78 * sL;
  const radarY = roofY + 0.18 * sD;
  aftGroup.add(makeBox(0.54 * sB, 0.14 * sD, 0.50 * sL, m.houseGray, 0, roofY, radarZ + 0.14));
  const primaryRadar = new THREE.Group();
  primaryRadar.name = 'PrimaryRadarScanner';
  primaryRadar.position.set(0, radarY, radarZ);
  primaryRadar.add(makeBox(0.32 * sB, 0.16 * sD, 0.26 * sL, m.radomeWhite, 0, 0, 0));
  primaryRadar.add(makeBox(0.34 * sB, 0.03 * sD, 0.28 * sL, m.trimDark, 0, 0.14 * sD, 0));
  primaryRadar.add(makeBox(1.24 * sB, 0.11 * sD, 0.12 * sL, m.radomeWhite, 0, 0.17 * sD, 0));
  primaryRadar.add(makeBox(1.16 * sB, 0.026 * sD, 0.132 * sL, m.trimDark, 0, 0.21 * sD, 0));
  aftGroup.add(primaryRadar);

  // Lower crossbar gear: GPS/IFF box + tactical searchlight bracket
  aftGroup.add(makeBox(0.32 * sB, 0.16 * sD, 0.24 * sL, m.gunmetal, -0.34 * sB, bar1.y + 0.04, bar1.z));
  aftGroup.add(makeBox(0.28 * sB, 0.18 * sD, 0.22 * sL, m.trimDark, 0.34 * sB, bar1.y + 0.04, bar1.z));
  const searchlightOrigin = new THREE.Vector3(0, bar1.y + 0.18 * sD, bar1.z - 0.18 * sL);

  // Middle crossbar: Detailed Electro-Optical / FLIR Gimbal Turret (13_bandito_840.jpg)
  const flirTurret = new THREE.Group();
  flirTurret.name = 'FLIRTurret';
  flirTurret.position.set(0, bar2.y + 0.24 * sD, bar2.z - 0.04);
  flirTurret.add(makeBox(0.42 * sB, 0.04, 0.22 * sL, m.trimDark, 0, -0.20 * sD, 0));
  flirTurret.add(makeBox(0.05, 0.24 * sD, 0.14 * sL, m.trimDark, -0.18 * sB, -0.18 * sD, 0));
  flirTurret.add(makeBox(0.05, 0.24 * sD, 0.14 * sL, m.trimDark, 0.18 * sB, -0.18 * sD, 0));
  flirTurret.add(new THREE.Mesh(new THREE.SphereGeometry(0.165 * sD, 14, 12), m.gunmetal));
  // Recessed dual IR/optical objective rings facing forward (-Z)
  for (const lx of [-0.055, 0.055]) {
    const bezel = makeCyl(0.052 * sD, 0.052 * sD, 0.06, m.trimDark, lx * sB, 0.01, -0.145 * sD, 10);
    bezel.rotation.x = Math.PI * 0.5;
    flirTurret.add(bezel);
    const lens = makeCyl(0.038 * sD, 0.038 * sD, 0.02, m.flirLens, lx * sB, 0.01, -0.172 * sD, 10);
    lens.rotation.x = Math.PI * 0.5;
    flirTurret.add(lens);
  }
  aftGroup.add(flirTurret);

  // Top mast cap: ESM/SATCOM drum, corner stubby antennas, and masthead nav light housing
  aftGroup.add(makeCyl(0.24 * sB, 0.26 * sB, 0.22 * sD, m.radomeWhite, 0, bar3.y + 0.16 * sD, bar3.z, 16));
  aftGroup.add(makeBox(0.12 * sB, 0.14 * sD, 0.12 * sL, m.gunmetal, 0, bar3.y + 0.27 * sD, bar3.z - 0.10));
  for (const s of [-1, 1]) {
    aftGroup.add(makeCyl(0.018, 0.022, 0.24 * sD, m.trimDark, s * bar3.hw * 0.9, bar3.y + 0.16 * sD, bar3.z, 6));
  }
  // Tall white cylindrical UHF/SATCOM canister pod on starboard mast wing (18_scaneagle.jpg)
  aftGroup.add(makeBox(0.32 * sB, 0.05, 0.16 * sL, m.houseGray, bar1.hw + 0.12, bar1.y - 0.02, bar1.z));
  aftGroup.add(makeCyl(0.095 * sB, 0.095 * sB, 0.64 * sD, m.radomeWhite, bar1.hw + 0.24, bar1.y + 0.32 * sD, bar1.z, 12));
  const podCap = new THREE.Mesh(new THREE.SphereGeometry(0.095 * sB, 12, 8), m.radomeWhite);
  podCap.scale.set(1, 0.65, 1);
  podCap.position.set(bar1.hw + 0.24, bar1.y + 0.64 * sD, bar1.z);
  aftGroup.add(podCap);

  // Rippled 50-star U.S. Ensign flag streaming aft from upper A-frame halyard (canton anchored to mast hoist)
  const mastFlag = new THREE.Group();
  mastFlag.name = 'MastFlag';
  mastFlag.position.set(bar2.hw * 0.94, bar2.y + 0.12 * sD, bar2.z + 0.12);
  // Thin halyard stay line from mast wing down to aft canopy rail
  aftGroup.add(
    strutBetween(
      new THREE.Vector3(bar2.hw * 0.94, bar3.y - 0.02, bar3.z + 0.08),
      new THREE.Vector3(bar2.hw * 0.94, roofY + 0.02, zCanopyAft - 0.05),
      0.008,
      0.008,
      m.trimDark,
      5,
    ),
  );
  const fGeo = new THREE.PlaneGeometry(0.84 * sL, 0.46 * sD, 10, 4);
  fGeo.rotateY(-Math.PI * 0.5);
  const fPos = fGeo.getAttribute('position');
  for (let i = 0; i < fPos.count; i++) {
    const fz = fPos.getZ(i) + 0.42 * sL; // 0 at halyard hoist -> +0.84 at fly edge
    fPos.setZ(i, fz);
    fPos.setX(i, Math.sin(fz * 9.5) * 0.045 * (fz / (0.84 * sL)));
  }
  fGeo.computeVertexNormals();
  mastFlag.add(new THREE.Mesh(fGeo, m.usFlag));
  aftGroup.add(mastFlag);

  // ---------------------------------------------------------------------------
  // 6. Aft Mission Deck, MTU Hatches, Safety Rails, 4 Tripod Guns & Gear
  // ---------------------------------------------------------------------------
  const stAftMid = hs.evalStation(4.1 * sL);
  // Twin flush bolted MTU 12V396 engine-room service hatches on aft working deck
  for (const side of [-1, 1] as const) {
    aftGroup.add(makeBox(1.18 * sB, 0.06 * sD, 2.35 * sL, m.gunmetal, side * 0.72 * sB, stAftMid.yDeck + 0.015, 3.85 * sL));
    aftGroup.add(makeBox(1.10 * sB, 0.04 * sD, 2.25 * sL, m.deckCharcoal, side * 0.72 * sB, stAftMid.yDeck + 0.045, 3.85 * sL));
    // Recessed hatch lift handle rings
    aftGroup.add(makeBox(0.14 * sB, 0.02, 0.04, m.aluminumRaw, side * 0.72 * sB, stAftMid.yDeck + 0.085, 2.9 * sL));
    aftGroup.add(makeBox(0.14 * sB, 0.02, 0.04, m.aluminumRaw, side * 0.72 * sB, stAftMid.yDeck + 0.085, 4.8 * sL));
  }

  // Tubular black gunwale safety rails + inverted-U gunwale guard hoops (12_aft_gun.jpg)
  for (const side of [-1, 1] as const) {
    const rZs = [1.85, 3.25, 4.65, 6.05, 7.6, 8.8];
    const topR = rZs.map((rz) => {
      const st = hs.evalStation(rz * sL);
      return new THREE.Vector3(side * (st.halfDeck - 0.12 * sB), st.yDeck + 0.84 * sD, rz * sL);
    });
    const midR = rZs.map((rz) => {
      const st = hs.evalStation(rz * sL);
      return new THREE.Vector3(side * (st.halfDeck - 0.12 * sB), st.yDeck + 0.44 * sD, rz * sL);
    });
    aftGroup.add(buildTube(topR, 0.022, 18, 6, m.trimDark));
    aftGroup.add(buildTube(midR, 0.018, 18, 6, m.trimDark));
    for (const pt of topR) {
      const st = hs.evalStation(pt.z);
      aftGroup.add(strutBetween(new THREE.Vector3(pt.x, st.yDeck, pt.z), pt, 0.018, 0.018, m.trimDark, 6));
    }

    // Inverted-U tactical gunwale guard hoops beside aft weapons (12_aft_gun.jpg)
    for (const hz of [3.95, 5.45]) {
      const st = hs.evalStation(hz * sL);
      const hx = side * (st.halfDeck - 0.24 * sB);
      aftGroup.add(
        buildTube(
          [
            new THREE.Vector3(hx, st.yDeck, (hz - 0.26) * sL),
            new THREE.Vector3(hx, st.yDeck + 0.96 * sD, (hz - 0.18) * sL),
            new THREE.Vector3(hx, st.yDeck + 0.96 * sD, (hz + 0.18) * sL),
            new THREE.Vector3(hx, st.yDeck, (hz + 0.26) * sL),
          ],
          0.022,
          12,
          6,
          m.gunmetal,
        ),
      );
    }

    // Stern heavy twin-post mooring bitts on aft sloped sponson shoulders
    const stBitt = hs.evalStation(9.3 * sL);
    addCleat(side * (stBitt.halfDeck - 0.26 * sB), stBitt.yDeck - 0.02, 9.3 * sL, 0, m, aftGroup);
  }

  // 4 Heavy 3-Leg Tripod Tactical Weapon Stations
  const stGunF = hs.evalStation(3.35 * sL);
  const stGunA = hs.evalStation(6.35 * sL);
  for (const side of [-1, 1] as const) {
    addWeaponStation(side * (stGunF.halfDeck - 0.56 * sB), stGunF.yDeck + 0.02, 3.35 * sL, side, 'twin-m2', m, aftGroup);
    addWeaponStation(side * (stGunA.halfDeck - 0.56 * sB), stGunA.yDeck + 0.02, 6.35 * sL, side, 'm2-mk19', m, aftGroup);
  }

  // Aft Mission Gear: Twin SOLAS Lifebuoys, Twin Liferaft Canisters, Dive/Fuel Tanks & Pelican Cases
  addLifebuoy(-1.62 * sB, roofY - 0.62 * sD, 1.56 * sL, 0.35, m, aftGroup);
  addLifebuoy(1.62 * sB, roofY - 0.62 * sD, 1.56 * sL, -0.35, m, aftGroup);
  addLiferaftCanister(-0.68 * sB, stAftMid.yDeck + 0.06, 5.45 * sL, m, aftGroup);
  addLiferaftCanister(0.68 * sB, stAftMid.yDeck + 0.06, 5.45 * sL, m, aftGroup);
  for (const tx of [-0.95, -0.68, 0.68, 0.95]) {
    aftGroup.add(makeCyl(0.11 * sB, 0.11 * sB, 0.68 * sD, m.oliveDrab, tx * sB, stAftMid.yDeck + 0.38 * sD, 2.25 * sL, 10));
  }
  aftGroup.add(makeBox(0.76 * sB, 0.34 * sD, 0.52 * sL, m.rubberTube, 0, stAftMid.yDeck + 0.04, 2.28 * sL));

  // Twin nested Zodiac F470 CRRCs tilted cleanly down the sloped stern launch ramp (16_kuwait.jpg & 18_scaneagle.jpg)
  const rampStart = hs.evalStation(7.35 * sL);
  const rampEnd = hs.evalStation(11.95 * sL);
  const rampPitch = Math.atan2(rampStart.yWell - rampEnd.yWell, rampEnd.z - rampStart.z);
  const rampMidZ = (rampStart.z + rampEnd.z) * 0.5;
  const rampMidY = (rampStart.yWell + rampEnd.yWell) * 0.5;
  const crrcStack = new THREE.Group();
  crrcStack.position.set(0, rampMidY + 0.04, rampMidZ);
  crrcStack.rotation.x = rampPitch;
  const crrc1 = buildCrrcBoat(m);
  crrcStack.add(crrc1);
  const crrc2 = buildCrrcBoat(m);
  crrc2.position.set(0, 0.44 * sD, -0.18 * sL);
  crrc2.rotation.x = 0.06;
  crrcStack.add(crrc2);
  // Yellow/black nylon cargo tie-down straps tucked tightly across both CRRCs into well floor
  for (const sz of [-0.85, 0.45]) {
    crrcStack.add(
      buildTube(
        [
          new THREE.Vector3(-0.98 * sB, 0.02, sz * sL),
          new THREE.Vector3(-0.88 * sB, 0.88 * sD, sz * sL),
          new THREE.Vector3(0.88 * sB, 0.88 * sD, sz * sL),
          new THREE.Vector3(0.98 * sB, 0.02, sz * sL),
        ],
        0.018,
        16,
        6,
        m.strapYellow,
      ),
    );
  }
  aftGroup.add(crrcStack);

  // Stern nav light mast post on port aft sponson corner (keeps stern light clear of CRRCs)
  const stSternPost = hs.evalStation(8.85 * sL);
  const sternY = stSternPost.yDeck + 1.02 * sD;
  const sternZ = 8.85 * sL;
  aftGroup.add(
    strutBetween(
      new THREE.Vector3(-(stSternPost.halfDeck - 0.16 * sB), stSternPost.yDeck, sternZ),
      new THREE.Vector3(-(stSternPost.halfDeck - 0.16 * sB), sternY, sternZ),
      0.024,
      0.02,
      m.gunmetal,
      6,
    ),
  );

  // ---------------------------------------------------------------------------
  // 7. Twin High-Detail KaMeWa K50S Waterjets, Impellers, Reversing Buckets,
  //    Trim Tabs & Wet Exhausts (`aftGroup`)
  // ---------------------------------------------------------------------------
  const jetY = -0.22 * sD;
  const jetZ = halfL + 0.02 * sL;
  const rudders: THREE.Object3D[] = [];
  const impellers: THREE.Group[] = [];
  const reversingBuckets: THREE.Group[] = [];

  for (let i = 0; i < driveYOffsets.length; i++) {
    const xJet = driveYOffsets[i]!;
    // Heavy bolted cast-aluminum transom intake flange (12 bolt heads around collar)
    const flange = makeCyl(0.36 * sD, 0.38 * sD, 0.24 * sL, m.gunmetal, xJet, jetY, halfL - 0.05 * sL, 18);
    flange.rotation.x = Math.PI * 0.5;
    aftGroup.add(flange);
    for (let b = 0; b < 12; b++) {
      const a = (b / 12) * Math.PI * 2;
      const bolt = makeCyl(0.018, 0.018, 0.05, m.chrome, xJet + Math.cos(a) * 0.33 * sD, jetY + Math.sin(a) * 0.33 * sD, halfL + 0.06 * sL, 6);
      bolt.rotation.x = Math.PI * 0.5;
      aftGroup.add(bolt);
    }

    // Internal dark bore + 6-blade stainless axial-flow impeller (`parts.impellers[]`)
    const bore = makeCyl(0.24 * sD, 0.24 * sD, 0.14 * sL, m.recessVoid, xJet, jetY, halfL + 0.06 * sL, 16);
    bore.rotation.x = Math.PI * 0.5;
    aftGroup.add(bore);

    const impeller = new THREE.Group();
    impeller.name = i === 0 ? 'PortImpeller' : 'StarboardImpeller';
    impeller.position.set(xJet, jetY, halfL + 0.12 * sL);
    const hub = makeCyl(0.055 * sD, 0.095 * sD, 0.22 * sL, m.chrome, 0, 0, 0.04, 10);
    hub.rotation.x = Math.PI * 0.5;
    impeller.add(hub);
    for (let k = 0; k < 6; k++) {
      const bp = new THREE.Group();
      bp.rotation.z = (k * Math.PI * 2) / 6;
      const blade = makeBox(0.055 * sD, 0.17 * sD, 0.018, m.chrome, 0, 0.04 * sD, 0);
      blade.rotation.y = i === 0 ? 0.52 : -0.52;
      bp.add(blade);
      impeller.add(bp);
    }
    aftGroup.add(impeller);
    impellers.push(impeller);

    // Articulated steering nozzle pivot (`rudders[]`)
    const pivot = new THREE.Object3D();
    pivot.position.set(xJet, jetY, jetZ);

    // Tapered open-ended steering nozzle shell + reinforcement ring + forged clevis trunnions
    const nozGeo = new THREE.CylinderGeometry(0.185 * sD, 0.285 * sD, 0.62 * sL, 18, 1, true);
    nozGeo.rotateX(Math.PI * 0.5);
    applyWorldTriplanarUVs(nozGeo, 1.8, 1.8);
    const nozzle = new THREE.Mesh(nozGeo, m.houseGray);
    nozzle.position.z = 0.31 * sL;
    pivot.add(nozzle);

    const nozLip = new THREE.Mesh(new THREE.TorusGeometry(0.185 * sD, 0.022 * sD, 8, 18), m.aluminumRaw);
    nozLip.position.z = 0.61 * sL;
    pivot.add(nozLip);

    // Steering horns + upper/lower forged clevis hinge mounts
    pivot.add(makeBox(0.08, 0.12 * sD, 0.22 * sL, m.gunmetal, 0, 0.24 * sD, 0.22 * sL));
    pivot.add(makeBox(0.08, 0.12 * sD, 0.22 * sL, m.gunmetal, 0, -0.34 * sD, 0.22 * sL));
    // Twin hydraulic steering cylinders (dark barrel + chrome rod)
    for (const s of [-1, 1]) {
      const pT = new THREE.Vector3(s * 0.42 * sB, 0.02, -0.02);
      const pN = new THREE.Vector3(s * 0.28 * sB, 0.02, 0.34 * sL);
      const pM = pT.clone().lerp(pN, 0.55);
      pivot.add(strutBetween(pT, pM, 0.036, 0.036, m.gunmetal, 8));
      pivot.add(strutBetween(pM, pN, 0.019, 0.019, m.chrome, 8));
    }

    // Clamshell reversing deflector bucket (`reversingBuckets[]`) child of steering pivot!
    const bucketPivot = new THREE.Group();
    bucketPivot.name = i === 0 ? 'PortReverseBucket' : 'StarboardReverseBucket';
    bucketPivot.position.set(0, 0.02, 0.44 * sL);
    const hoodGeo = new THREE.CylinderGeometry(0.25 * sD, 0.27 * sD, 0.46 * sB, 14, 1, false, 0, Math.PI);
    hoodGeo.rotateZ(Math.PI * 0.5);
    hoodGeo.translate(0, 0.21 * sD, 0.18 * sL);
    const hood = new THREE.Mesh(hoodGeo, m.gunmetal);
    bucketPivot.add(hood);
    bucketPivot.add(makeBox(0.48 * sB, 0.16 * sD, 0.30 * sL, m.trimDark, 0, 0.20 * sD, 0.22 * sL));
    for (const s of [-1, 1]) {
      bucketPivot.add(strutBetween(new THREE.Vector3(s * 0.25 * sB, 0, 0), new THREE.Vector3(s * 0.24 * sB, 0.24 * sD, 0.18 * sL), 0.024, 0.022, m.gunmetal, 6));
    }
    pivot.add(bucketPivot);
    reversingBuckets.push(bucketPivot);

    // Upper bucket-lift hydraulic actuator ram on transom collar (clear of swim-step rail)
    aftGroup.add(strutBetween(new THREE.Vector3(xJet, jetY + 0.30 * sD, halfL - 0.04), new THREE.Vector3(xJet, jetY + 0.30 * sD, halfL + 0.28 * sL), 0.026, 0.026, m.gunmetal, 8));
    aftGroup.add(strutBetween(new THREE.Vector3(xJet, jetY + 0.30 * sD, halfL + 0.26 * sL), new THREE.Vector3(xJet, jetY + 0.26 * sD, halfL + 0.52 * sL), 0.015, 0.015, m.chrome, 8));

    aftGroup.add(pivot);
    rudders.push(pivot);
  }

  // Twin outboard stainless transom trim tabs, flush zinc anodes, wet diesel exhausts & waterjet guard frame
  for (const side of [-1, 1] as const) {
    const tabX = side * 1.92 * sB;
    const tab = makeBox(0.56 * sB, 0.036 * sD, 0.44 * sL, m.chrome, tabX, -0.52 * sD, halfL + 0.22 * sL);
    tab.rotation.x = 0.14;
    aftGroup.add(tab);
    for (const rx of [-0.16, 0.16]) {
      aftGroup.add(
        strutBetween(
          new THREE.Vector3(tabX + rx * sB, -0.18 * sD, halfL - 0.01),
          new THREE.Vector3(tabX + rx * sB, -0.50 * sD, halfL + 0.34 * sL),
          0.02,
          0.014,
          m.chrome,
          6,
        ),
      );
    }
    // Sacrificial zinc anode block flush on vertical transom above hull bottom deadrise
    aftGroup.add(makeBox(0.16 * sB, 0.065 * sD, 0.045, m.aluminumRaw, side * 1.56 * sB, -0.34 * sD, halfL - 0.005));
    // Shrouded wet diesel exhaust outlet
    const exh = makeCyl(0.11 * sD, 0.12 * sD, 0.16 * sL, m.trimDark, side * 1.72 * sB, -0.02 * sD, halfL + 0.02 * sL, 12);
    exh.rotation.x = Math.PI * 0.5;
    aftGroup.add(exh);
    const exhHole = makeCyl(0.085 * sD, 0.085 * sD, 0.04 * sL, m.recessVoid, side * 1.72 * sB, -0.02 * sD, halfL + 0.095 * sL, 10);
    exhHole.rotation.x = Math.PI * 0.5;
    aftGroup.add(exhHole);
  }
  // Protective tubular stainless stern waterjet guard frame (10_moored_snow.jpg)
  aftGroup.add(
    buildTube(
      [
        new THREE.Vector3(-1.58 * sB, 0.18 * sD, halfL - 0.02),
        new THREE.Vector3(-1.58 * sB, 0.18 * sD, halfL + 0.72 * sL),
        new THREE.Vector3(1.58 * sB, 0.18 * sD, halfL + 0.72 * sL),
        new THREE.Vector3(1.58 * sB, 0.18 * sD, halfL - 0.02),
      ],
      0.024,
      16,
      6,
      m.aluminumRaw,
    ),
  );

  // ---------------------------------------------------------------------------
  // 8. Shadows, Ship-Space Attribute Bake, State Mutators & Cleanup
  // ---------------------------------------------------------------------------
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = castShadow;
      obj.receiveShadow = receiveShadow;
    }
  });

  bakeMarkVShipSpaceAttributes(root, hs);

  const weatheredPbrMats: Array<{ mat: THREE.MeshStandardMaterial; rMin: number; rMax: number; nMin: number; nMax: number }> = [
    { mat: m.hullGray, rMin: 0.46, rMax: 0.74, nMin: 0.18, nMax: 0.44 },
    { mat: m.bottomDark, rMin: 0.50, rMax: 0.76, nMin: 0.16, nMax: 0.38 },
    { mat: m.deckCharcoal, rMin: 0.66, rMax: 0.92, nMin: 0.24, nMax: 0.52 },
    { mat: m.houseGray, rMin: 0.44, rMax: 0.70, nMin: 0.16, nMax: 0.38 },
    { mat: m.canvasGray, rMin: 0.78, rMax: 0.96, nMin: 0.10, nMax: 0.24 },
    { mat: m.rubberTube, rMin: 0.64, rMax: 0.88, nMin: 0.18, nMax: 0.40 },
    { mat: m.gunmetal, rMin: 0.44, rMax: 0.68, nMin: 0.16, nMax: 0.36 },
    { mat: m.trimDark, rMin: 0.50, rMax: 0.74, nMin: 0.14, nMax: 0.32 },
  ];

  const setWeathering = (level = 0.68): void => {
    const w = clamp01(level);
    uniforms.uWeathering.value = w;
    for (const entry of weatheredPbrMats) {
      entry.mat.roughness = lerp(entry.rMin, entry.rMax, w);
      const ns = lerp(entry.nMin, entry.nMax, w);
      entry.mat.normalScale.set(ns, ns);
    }
    if (m.weatherBeltDecal) {
      m.weatherBeltDecal.opacity = w * 0.65;
      m.weatherBeltDecal.visible = w > 0.01;
    }
  };

  const setCamo = (level = 1.0): void => {
    uniforms.uCamo.value = clamp01(level);
  };

  const setReverseBucket = (amount: number | [number, number]): void => {
    const [p, s] = Array.isArray(amount) ? amount : [amount, amount];
    if (reversingBuckets[0]) reversingBuckets[0].rotation.x = lerp(0, 1.05, clamp01(p));
    if (reversingBuckets[1]) reversingBuckets[1].rotation.x = lerp(0, 1.05, clamp01(s));
  };

  setWeathering(initialWeathering);
  setCamo(initialCamo);
  setReverseBucket(options.reverseBucket ?? 0);

  // Unobstructed panoramic bridge eye directly forward of the armored windshield apex
  const wsMidZ = lerp(zNoseBot, zNoseTop, 0.62);
  const bridgeEye = new THREE.Vector3(0, sillY + (hdrBotY - sillY) * 0.52, wsMidZ - 0.16 * sL);

  const equipment: MarkVEquipmentAnchors = {
    sideSpanM: sideLightSpan,
    sideY: sideLightY,
    sideZ: sideLightZ,
    mastForeY: bar3.y + 0.34 * sD,
    mastForeZ: bar3.z - 0.10,
    sternY,
    sternZ,
    searchlightOrigin,
  };

  const dispose = (): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      if (mesh.material) {
        const arr = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mt of arr) {
          mats.add(mt);
          const stdMt = mt as THREE.MeshStandardMaterial;
          if (stdMt.map) texs.add(stdMt.map);
          if (stdMt.normalMap) texs.add(stdMt.normalMap);
          if (stdMt.roughnessMap) texs.add(stdMt.roughnessMap);
          if (stdMt.emissiveMap) texs.add(stdMt.emissiveMap);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    mats.forEach((mt) => mt.dispose());
  };

  const parts: MarkVParts = {
    specs: MARKV_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders,
    impellers,
    reversingBuckets,
    primaryRadar,
    flirTurret,
    mastFlag,
    equipment,
    setWeathering,
    setCamo,
    setReverseBucket,
    dispose,
  };

  root.userData.markV = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildMarkVMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createMarkV({
    length,
    beam,
    depth,
    draft,
    deadriseDeg: def.planing?.deadriseDeg ?? 22,
    driveYOffsets: def.driveUnits.map((d) => d.y),
    weathering: 0.68,
    camo: 1.0,
    colors: {
      ...(vis.hullColor ? { hullGray: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomDark: vis.bottomColor } : {}),
      ...(vis.deckColor ? { deckCharcoal: vis.deckColor } : {}),
      ...(vis.houseColor ? { houseGray: vis.houseColor } : {}),
      ...(vis.trimColor ? { trimDark: vis.trimColor } : {}),
    },
  });

  const parts = group.userData.markV as MarkVParts;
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

export default createMarkV;
