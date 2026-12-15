// Procedural, historically accurate 3D model of the Great Lakes bulk freighter
// SS Wilfred Sykes (built 1949/1950, American Ship Building Co., Lorain, OH, Hull #866,
// Inland Steel Company).
//
// As-built 1950 straight-deck ore carrier configuration:
//   - 678 ft LOA (206.65 m) x 70 ft beam (21.34 m) x 37 ft depth (11.28 m)
//   - Raked stem with flared bluff bow, 70 ft parallel midbody, cruiser stern & stern skeg
//   - Inland Steel livery: iron-ore red topsides, crisp white sheer strake, black boot-top,
//     "INLAND ◇ STEEL" midship hull billboard, white/pearl-gray cabins, silver-aluminum
//     streamlined funnel with crimson band & Inland diamond emblem
//   - Streamlined Texas lounge & outward-raked glass pilothouse with bridge wings,
//     bow steering pole, 20 one-piece hatches (44 ft x 11 ft on 24 ft centers),
//     travelling 25 hp electric bridge hatch crane, cruiser-stern aft house,
//     twin lifeboats on gravity davits, 4-blade bronze propeller, and balanced rudder.
//
// Ship-local frame (1 unit = 1 m at scale 1):
//   +X = Starboard, +Y = Up (y = 0 static design waterline), -Z = Bow (North), +Z = Stern.
//   Split cleanly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0) for breakup.

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

interface WilfredSykesPalette {
  hullRed: string;
  bottomRed: string;
  bootBlack: string;
  sheerWhite: string;
  deckRed: string;
  hatchRed: string;
  houseWhite: string;
  trimGray: string;
  roofDark: string;
  darkSteel: string;
  stackSilver: string;
  stackBandRed: string;
  glass: string;
  bronze: string;
  brass: string;
  lifeboatWhite: string;
}

export interface WilfredSykesOptions {
  /** Length overall (m). Default 206.65 (678 ft). */
  length?: number;
  /** Moulded beam (m). Default 21.34 (70 ft). */
  beam?: number;
  /** Moulded depth keel-to-spar-deck at midships (m). Default 11.28 (37 ft). */
  depth?: number;
  /** Active draft (m). Default 7.47 (24.5 ft connecting-channel draft). */
  draft?: number;
  /** Design waterline draft (m) used for paint boot-top datum. Defaults to `draft`. */
  designDraft?: number;
  /** Uniform model scale applied to the root group. Default 1. */
  scale?: number;
  /** Number of main spar-deck cargo hatches. Default 20. */
  hatchCount?: number;
  /** 0-based hatch index over which the travelling hatch crane is parked. Default 6. */
  craneHatchIndex?: number;
  /** Enable 3-tier THREE.LOD wrapping (0 m / 550 m / 1800 m). Default true. */
  lod?: boolean;
  /** Enable emissive navigation, flood, and cabin window lights. Default true. */
  lightsOn?: boolean;
  /** Mesh castShadow flag. Default true. */
  castShadow?: boolean;
  /** Mesh receiveShadow flag. Default true. */
  receiveShadow?: boolean;
  /** Optional partial livery color overrides. */
  colors?: Partial<WilfredSykesPalette>;
}

export interface WilfredSykesParts {
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  foreLod: THREE.LOD | null;
  aftLod: THREE.LOD | null;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propeller: THREE.Group;
  hatchCrane: THREE.Group;
  radarScanner: THREE.Object3D;
  dispose: () => void;
}

interface HullStation {
  z: number;
  halfDeck: number;
  halfWL: number;
  halfBilge: number;
  yKeel: number;
  yBilge: number;
  yBoot: number;
  yStripeBot: number;
  ySheer: number;
}

interface MaterialBank {
  hullVertex: THREE.MeshStandardMaterial;
  hullRed: THREE.MeshStandardMaterial;
  bottomRed: THREE.MeshStandardMaterial;
  deckRed: THREE.MeshStandardMaterial;
  hatchRed: THREE.MeshStandardMaterial;
  houseWhite: THREE.MeshStandardMaterial;
  trimGray: THREE.MeshStandardMaterial;
  roofDark: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  stackSilver: THREE.MeshStandardMaterial;
  stackBandRed: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  orange: THREE.MeshStandardMaterial;
  lifeboatWhite: THREE.MeshStandardMaterial;
  navPort: THREE.MeshBasicMaterial;
  navStbd: THREE.MeshBasicMaterial;
  navWhite: THREE.MeshBasicMaterial;
}

const DEFAULT_PALETTE: WilfredSykesPalette = {
  hullRed: '#78231d',
  bottomRed: '#2b1918',
  bootBlack: '#17191c',
  sheerWhite: '#f2f1ec',
  deckRed: '#7d3529',
  hatchRed: '#6d261f',
  houseWhite: '#f3f2ed',
  trimGray: '#8d959d',
  roofDark: '#3b434b',
  darkSteel: '#2c333a',
  stackSilver: '#c8cfd6',
  stackBandRed: '#b51f1e',
  glass: '#162431',
  bronze: '#b48746',
  brass: '#d8ad3b',
  lifeboatWhite: '#eae8e1',
};

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smooth(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates a cross-sectional hull station at longitudinal coordinate `z`
 * (`-L/2` stem .. `+L/2` cruiser stern).
 *
 * Models the Sykes's distinctive 1949/1950 lines:
 *   - Bluff, flared forward shoulders holding full 70-ft beam to ~34% L ahead of midships
 *   - Raked stem (underwater forefoot set aft of upper stem)
 *   - Flat bottom with 1.45 m bilge radius across the parallel midbody
 *   - Graceful cruiser stern overhang above a narrowed single-screw run and skeg
 */
function evalHullStation(
  z: number,
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
): HullStation {
  const hb = B * 0.5;
  const freeboard = D - T;
  const zFwd = -z; // + forward, - aft
  const bow = L * 0.5;
  const stern = L * 0.5;

  // Longitudinal sheer curve: modest classic laker sheer forward (+0.82 m) and aft (+0.34 m).
  const fwdSheerT = clamp01((zFwd - L * 0.14) / (L * 0.36));
  const aftSheerT = clamp01((-zFwd - L * 0.16) / (L * 0.34));
  const ySheer = freeboard + 0.82 * Math.pow(fwdSheerT, 1.85) + 0.34 * Math.pow(aftSheerT, 1.85);
  const yStripeBot = ySheer - 0.36;

  // Deck half-breadth: parallel midbody from z = -0.34*L to +0.34*L.
  let halfDeck = hb;
  const bowShoulder = L * 0.34;
  const sternShoulder = L * 0.34;

  if (zFwd > bowShoulder) {
    const u = clamp01((zFwd - bowShoulder) / (bow - bowShoulder));
    // Full bluff shoulder tapering smoothly to a crisp stem tip.
    halfDeck = hb * Math.pow(Math.max(0, 1 - Math.pow(u, 2.25)), 0.62);
  } else if (-zFwd > sternShoulder) {
    const u = clamp01((-zFwd - sternShoulder) / (stern - sternShoulder));
    // Elliptical cruiser stern rounding to stern counter.
    halfDeck = hb * Math.pow(Math.max(0, 1 - Math.pow(u, 2.15)), 0.58);
  }
  halfDeck = Math.max(halfDeck, 0.04);

  // Waterline half-breadth: slightly finer than deck forward (bow flare) and markedly finer aft (cruiser run).
  let halfWL = halfDeck;
  if (zFwd > bowShoulder) {
    const u = clamp01((zFwd - bowShoulder) / (bow - bowShoulder));
    const rakeSetback = clamp01((zFwd - L * 0.482) / (L * 0.018));
    halfWL = Math.max(0.03, halfDeck * (1 - 0.14 * Math.sin(u * Math.PI * 0.85)) * (1 - 0.88 * rakeSetback));
  } else if (-zFwd > L * 0.28) {
    const u = clamp01((-zFwd - L * 0.28) / (stern - L * 0.28));
    const aftPinch = 1 - 0.86 * Math.pow(u, 1.55);
    halfWL = Math.max(0.18, halfDeck * aftPinch);
  }

  // Bilge half-breadth & keel rise: flat bottom midbody, rising stern run into centerline skeg, raked forefoot.
  const bilgeR = Math.min(1.45, halfWL * 0.42);
  let halfBilge = Math.max(0.02, halfWL - bilgeR);
  let yKeel = -T;
  let yBilge = -T + bilgeR;

  if (zFwd > L * 0.36) {
    const u = clamp01((zFwd - L * 0.36) / (bow - L * 0.36));
    // Raked forefoot lifts cleanly toward the waterline at the stem without crossing y = 0.
    const forefoot = Math.pow(u, 2.7);
    yKeel = Math.min(-0.15, -T + forefoot * (T - 0.15));
    yBilge = Math.min(-0.04, Math.max(yKeel + 0.06, yKeel + bilgeR * (1 - 0.55 * u)));
    halfBilge = Math.max(0.02, halfWL * (1 - 0.42 * u) - 0.25);
  } else if (-zFwd > L * 0.26) {
    const u = clamp01((-zFwd - L * 0.26) / (stern - L * 0.26));
    // Single-screw stern run: bottom sweeps upward past propeller aperture (z ~ L/2 - 6.5 m) to cruiser overhang.
    const propellerZone = smooth((-zFwd - (stern - 8.5)) / 7.5);
    const runRise = Math.pow(smooth(u), 1.6) * (T * 0.62) + propellerZone * (T * 0.35);
    yKeel = Math.min(-0.22, -T + runRise * 0.72);
    yBilge = Math.min(-0.08, Math.max(yKeel + 0.08, -T + bilgeR + runRise * 0.92));
    halfBilge = Math.max(0.12, halfWL * (1 - 0.52 * u));
  }

  const clampedBoot = Math.min(bootTopY, yStripeBot - 0.15);

  return {
    z,
    halfDeck,
    halfWL,
    halfBilge,
    yKeel,
    yBilge,
    yBoot: clampedBoot,
    yStripeBot,
    ySheer,
  };
}

/**
 * Generates an outward-wound, sharp-strake vertex-colored hull shell
 * over an ascending `z` station sequence.
 */
function buildHullShellGeometry(
  stations: readonly HullStation[],
  cBottom: THREE.Color,
  cBoot: THREE.Color,
  cHull: THREE.Color,
  cStripe: THREE.Color,
): THREE.BufferGeometry {
  // 25 points around section with duplicated boundary vertices at paint strakes
  // so vertex colors produce crisp horizontal/sheer lines without gradient bleeding.
  // Indices of duplicated zero-width seam quads: 1, 4, 6, 17, 19, 22 (skipped in index buffer).
  const seamSkip = new Set([1, 4, 6, 17, 19, 22]);

  const evalRing = (st: HullStation): Array<[number, number, THREE.Color]> => {
    const yMidTop = (st.yBoot + st.yStripeBot) * 0.5;
    const xMid = (st.halfDeck + st.halfWL) * 0.5;
    const xStripeBot = THREE.MathUtils.lerp(st.halfWL, st.halfDeck, 0.88);
    const xUnderWL = st.halfWL * 0.985;
    const bMidX = (st.halfWL + st.halfBilge) * 0.5;
    const bMidY = st.yKeel + (st.yBilge - st.yKeel) * 0.38;

    return [
      [-st.halfDeck, st.ySheer, cStripe], // 0
      [-xStripeBot, st.yStripeBot, cStripe], // 1 -> seam to 2
      [-xStripeBot, st.yStripeBot, cHull], // 2
      [-xMid, yMidTop, cHull], // 3
      [-st.halfWL, st.yBoot, cHull], // 4 -> seam to 5
      [-st.halfWL, st.yBoot, cBoot], // 5
      [-xUnderWL, 0, cBoot], // 6 -> seam to 7
      [-xUnderWL, 0, cBottom], // 7
      [-st.halfWL * 0.97, Math.min(-0.08, st.yBilge), cBottom], // 8
      [-bMidX, bMidY, cBottom], // 9
      [-st.halfBilge, st.yKeel + 0.06, cBottom], // 10
      [-st.halfBilge * 0.5, st.yKeel, cBottom], // 11
      [0, st.yKeel, cBottom], // 12
      [st.halfBilge * 0.5, st.yKeel, cBottom], // 13
      [st.halfBilge, st.yKeel + 0.06, cBottom], // 14
      [bMidX, bMidY, cBottom], // 15
      [st.halfWL * 0.97, Math.min(-0.08, st.yBilge), cBottom], // 16
      [xUnderWL, 0, cBottom], // 17 -> seam to 18
      [xUnderWL, 0, cBoot], // 18
      [st.halfWL, st.yBoot, cBoot], // 19 -> seam to 20
      [st.halfWL, st.yBoot, cHull], // 20
      [xMid, yMidTop, cHull], // 21
      [xStripeBot, st.yStripeBot, cHull], // 22 -> seam to 23
      [xStripeBot, st.yStripeBot, cStripe], // 23
      [st.halfDeck, st.ySheer, cStripe], // 24
    ];
  };

  const m = stations.length;
  const n = 25;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < m; i++) {
    const st = stations[i]!;
    const ring = evalRing(st);
    for (let j = 0; j < n; j++) {
      const [x, y, c] = ring[j]!;
      pos.push(x, y, st.z);
      col.push(c.r, c.g, c.b);
    }
  }

  for (let i = 0; i < m - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      if (seamSkip.has(j)) continue;
      const a = i * n + j;
      const b = i * n + j + 1;
      const c = (i + 1) * n + j;
      const d = (i + 1) * n + j + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a crowned upward-facing spar deck across ascending `z` hull stations. */
function buildDeckMesh(stations: readonly HullStation[], mat: THREE.Material, inset = 0.04): THREE.Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]!;
    const hw = Math.max(st.halfDeck - inset, 0.01);
    const yEdge = st.ySheer - 0.01;
    const yCrown = yEdge + 0.14 * clamp01(hw / 8.0);
    pos.push(-hw, yEdge, st.z, 0, yCrown, st.z, hw, yEdge, st.z);
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const b0 = i * 3;
    const b1 = (i + 1) * 3;
    idx.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
    idx.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds the cruiser-stern closing cap across the aftmost station. */
function buildSternClosure(st: HullStation, mat: THREE.Material): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(-st.halfDeck, st.ySheer);
  shape.lineTo(-st.halfWL, st.yBoot);
  shape.lineTo(-st.halfBilge, st.yKeel);
  shape.lineTo(st.halfBilge, st.yKeel);
  shape.lineTo(st.halfWL, st.yBoot);
  shape.lineTo(st.halfDeck, st.ySheer);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false });
  geo.translate(0, 0, st.z - 0.16);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

type RingPt = readonly [x: number, fwd: number];

function uHouseRing(
  centerFwd: number,
  halfW: number,
  aftOff: number,
  frontOff: number,
  noseDepth: number,
  arcSteps = 18,
): RingPt[] {
  const aft = centerFwd + aftOff;
  const arcCy = centerFwd + frontOff - noseDepth;
  const pts: RingPt[] = [
    [-halfW, aft],
    [halfW, aft],
  ];
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    pts.push([Math.cos(a) * halfW, arcCy + Math.sin(a) * noseDepth]);
  }
  return pts;
}

function uDodgerShape(
  centerFwd: number,
  halfW: number,
  sideBackOff: number,
  frontOff: number,
  noseDepth: number,
  wall = 0.22,
  arcSteps = 20,
): THREE.Shape {
  const back = centerFwd + sideBackOff;
  const arcCy = centerFwd + frontOff - noseDepth;
  const s = new THREE.Shape();
  s.moveTo(halfW, back);
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    s.lineTo(Math.cos(a) * halfW, arcCy + Math.sin(a) * noseDepth);
  }
  s.lineTo(-halfW, back);
  const hwIn = halfW - wall;
  const ndIn = Math.max(noseDepth - wall, 0.2);
  s.lineTo(-hwIn, back);
  for (let i = arcSteps; i >= 0; i--) {
    const a = (i / arcSteps) * Math.PI;
    s.lineTo(Math.cos(a) * hwIn, arcCy + Math.sin(a) * ndIn);
  }
  s.lineTo(hwIn, back);
  s.closePath();
  return s;
}

function ringToShape(pts: readonly RingPt[]): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i]![0], pts[i]![1]);
  s.closePath();
  return s;
}

function extrudeVertical(shape: THREE.Shape, height: number, y0: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 24 });
  geo.rotateX(-Math.PI / 2); // shape (x, fwd) -> (x, 0, -fwd), extrude +y
  geo.translate(0, y0, 0);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function loftedFrustum(
  lower: readonly RingPt[],
  upper: readonly RingPt[],
  y0: number,
  y1: number,
  mat: THREE.Material,
): THREE.Mesh {
  const n = lower.length;
  const positions = new Float32Array(n * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x00, f00] = lower[i]!;
    const [x10, f10] = lower[j]!;
    const [x01, f01] = upper[i]!;
    const [x11, f11] = upper[j]!;
    const base = i * 4;
    const verts: Array<[number, number, number]> = [
      [x00, y0, -f00],
      [x10, y0, -f10],
      [x01, y1, -f01],
      [x11, y1, -f11],
    ];
    for (let k = 0; k < 4; k++) {
      positions[(base + k) * 3] = verts[k]![0];
      positions[(base + k) * 3 + 1] = verts[k]![1];
      positions[(base + k) * 3 + 2] = verts[k]![2];
    }
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function addBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  yBottom: number,
  z: number,
  parent: THREE.Object3D,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, yBottom + h * 0.5, z);
  parent.add(m);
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
  const len = Math.max(dir.length(), 1e-4);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, segs), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return mesh;
}

/** Planform shape matching hull forecastle stations from `zStart` (aft) to `zBow` (stem). */
function forecastlePlanShape(
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
  zStart: number,
  inset = 0,
): THREE.Shape {
  const steps = 22;
  const zBow = -L * 0.5;
  const rightPts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const z = THREE.MathUtils.lerp(zStart, zBow, i / steps);
    const st = evalHullStation(z, L, B, T, D, bootTopY);
    const hw = Math.max(0.02, st.halfDeck - inset);
    rightPts.push(new THREE.Vector2(hw, -z));
  }
  const s = new THREE.Shape();
  s.moveTo(-rightPts[0]!.x, rightPts[0]!.y);
  for (const p of rightPts) s.lineTo(p.x, p.y);
  for (let i = rightPts.length - 1; i >= 1; i--) s.lineTo(-rightPts[i]!.x, rightPts[i]!.y);
  s.closePath();
  return s;
}

/** Planform shape matching cruiser-stern aft hull stations from `zFront` to `zStern`. */
function cruiserAftHouseShape(
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
  zFront: number,
  zStern: number,
  inset: number,
): THREE.Shape {
  const steps = 24;
  const rightPts: THREE.Vector2[] = [];
  for (let i = 0; i <= steps; i++) {
    const z = THREE.MathUtils.lerp(zFront, zStern, i / steps);
    const st = evalHullStation(z, L, B, T, D, bootTopY);
    const hw = Math.max(0.15, st.halfDeck - inset);
    rightPts.push(new THREE.Vector2(hw, -z));
  }
  const s = new THREE.Shape();
  s.moveTo(-rightPts[0]!.x, rightPts[0]!.y);
  for (const p of rightPts) s.lineTo(p.x, p.y);
  for (let i = rightPts.length - 1; i >= 1; i--) s.lineTo(-rightPts[i]!.x, rightPts[i]!.y);
  s.closePath();
  return s;
}

/** Closed U-shaped forecastle bulwark around the forward stem down to `tFrac` of forecastle length. */
function forecastleBulwarkShape(
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
  zAftEnd: number,
  wall = 0.25,
): THREE.Shape {
  const steps = 18;
  const zBow = -L * 0.5;
  const outer: THREE.Vector2[] = [];
  for (let i = 0; i < steps; i++) {
    const z = THREE.MathUtils.lerp(zAftEnd, zBow, i / steps);
    const st = evalHullStation(z, L, B, T, D, bootTopY);
    outer.push(new THREE.Vector2(st.halfDeck, -z));
  }
  outer.push(new THREE.Vector2(0, -zBow));
  for (let i = steps - 1; i >= 0; i--) {
    const p = outer[i]!;
    outer.push(new THREE.Vector2(-p.x, p.y));
  }
  const inner: THREE.Vector2[] = [];
  const midIdx = steps;
  for (let i = outer.length - 1; i >= 0; i--) {
    const p = outer[i]!;
    const pPrev = outer[Math.max(0, i - 1)]!;
    const pNext = outer[Math.min(outer.length - 1, i + 1)]!;
    const tx = pNext.x - pPrev.x;
    const ty = pNext.y - pPrev.y;
    const len = Math.hypot(tx, ty) || 1;
    let ix = p.x - (ty / len) * wall;
    const iy = p.y + (tx / len) * wall;
    if (i < midIdx) ix = Math.max(0.01, ix);
    else if (i > midIdx) ix = Math.min(-0.01, ix);
    else ix = 0;
    inner.push(new THREE.Vector2(ix, iy));
  }
  const s = new THREE.Shape();
  s.moveTo(outer[0]!.x, outer[0]!.y);
  for (let i = 1; i < outer.length; i++) s.lineTo(outer[i]!.x, outer[i]!.y);
  for (let i = 0; i < inner.length; i++) s.lineTo(inner[i]!.x, inner[i]!.y);
  s.closePath();
  return s;
}

/** Generates a teardrop/airfoil cross-section ring for the Sykes's streamlined funnel. */
function funnelSectionRing(
  centerFwd: number,
  halfW: number,
  halfLen: number,
  steps = 24,
): RingPt[] {
  const pts: RingPt[] = [];
  for (let i = 0; i < steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    // Fuller rounded forward nose (sinT > 0), sleeker tapered trailing edge aft (sinT < 0).
    const taper = sinT < 0 ? 1 - 0.34 * Math.pow(-sinT, 1.35) : 1;
    pts.push([cosT * halfW * taper, centerFwd + sinT * halfLen]);
  }
  return pts;
}

/** Builds a 3D Inland Steel diamond emblem (white outer diamond + crimson inner diamond). */
function buildInlandDiamond3D(whiteMat: THREE.Material, redMat: THREE.Material, size = 1.65): THREE.Group {
  const g = new THREE.Group();
  const makeDiamond = (r: number, depth: number, mat: THREE.Material): THREE.Mesh => {
    const s = new THREE.Shape();
    s.moveTo(0, r * 0.68);
    s.lineTo(r, 0);
    s.lineTo(0, -r * 0.68);
    s.lineTo(-r, 0);
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false });
    return new THREE.Mesh(geo, mat);
  };
  const outer = makeDiamond(size, 0.05, whiteMat);
  const inner = makeDiamond(size * 0.72, 0.07, redMat);
  inner.position.z = 0.01;
  g.add(outer, inner);
  return g;
}

function makeDecalMaterial(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  w = 1024,
  h = 128,
): THREE.MeshBasicMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeHullNameMaterial(text: string, color: string): THREE.MeshBasicMaterial | null {
  return makeDecalMaterial((g, w, h) => {
    g.fillStyle = color;
    g.font = '700 72px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2);
  }, 1024, 128);
}

function makeInlandBillboardMaterial(): THREE.MeshBasicMaterial | null {
  return makeDecalMaterial((g, w, h) => {
    g.fillStyle = '#f4f2ec';
    g.font = '700 94px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('INLAND', w * 0.25, h * 0.52);
    g.fillText('STEEL', w * 0.75, h * 0.52);

    // Central Inland Steel diamond emblem
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = 74;
    const ry = 50;
    g.fillStyle = '#f4f2ec';
    g.beginPath();
    g.moveTo(cx, cy - ry);
    g.lineTo(cx + rx, cy);
    g.lineTo(cx, cy + ry);
    g.lineTo(cx - rx, cy);
    g.closePath();
    g.fill();

    g.fillStyle = '#b51f1e';
    g.beginPath();
    g.moveTo(cx, cy - ry * 0.68);
    g.lineTo(cx + rx * 0.68, cy);
    g.lineTo(cx, cy + ry * 0.68);
    g.lineTo(cx - rx * 0.68, cy);
    g.closePath();
    g.fill();
  }, 1536, 160);
}

function makeInlandFlagMaterial(): THREE.MeshBasicMaterial | null {
  return makeDecalMaterial((g, w, h) => {
    g.fillStyle = '#b51f1e';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f3f2ed';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.14);
    g.lineTo(w * 0.84, h * 0.5);
    g.lineTo(w * 0.5, h * 0.86);
    g.lineTo(w * 0.16, h * 0.5);
    g.closePath();
    g.fill();
    g.fillStyle = '#b51f1e';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.28);
    g.lineTo(w * 0.7, h * 0.5);
    g.lineTo(w * 0.5, h * 0.72);
    g.lineTo(w * 0.3, h * 0.5);
    g.closePath();
    g.fill();
  }, 256, 160);
}

/** Builds a stockless bower anchor nestled at the bow hawse pocket. */
function buildBowerAnchor(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const shank = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 0.22), mat);
  shank.position.y = -0.3;
  const crown = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 1.15), mat);
  crown.position.y = -1.05;
  for (const sz of [-1, 1]) {
    const fluke = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.78, 0.34), mat);
    fluke.position.set(0, -0.72, sz * 0.44);
    fluke.rotation.x = sz * 0.18;
    g.add(fluke);
  }
  g.add(shank, crown);
  return g;
}

/** Builds the 25 hp electric travelling bridge hatch crane spanning the 44-ft hatches. */
function buildHatchCrane(B: number, deckY: number, zCenter: number, m: MaterialBank): THREE.Group {
  const crane = new THREE.Group();
  crane.name = 'HatchCrane';
  const railX = B * 0.365; // ~7.8 m each side on a 21.34 m beam
  const legH = 3.25;
  const girderY = deckY + legH;

  for (const side of [-1, 1]) {
    const lx = side * railX;
    // Bogie wheel truck on deck crane rail
    addBox(0.55, 0.38, 4.4, m.darkSteel, lx, deckY, zCenter, crane);
    // Twin angled A-frame portal legs
    const topPos = new THREE.Vector3(lx, girderY, zCenter);
    const fwdFoot = new THREE.Vector3(lx, deckY + 0.35, zCenter - 1.75);
    const aftFoot = new THREE.Vector3(lx, deckY + 0.35, zCenter + 1.75);
    crane.add(strutBetween(fwdFoot, topPos, 0.14, 0.12, m.trimGray, 6));
    crane.add(strutBetween(aftFoot, topPos, 0.14, 0.12, m.trimGray, 6));
    // Side machinery box
    addBox(0.45, 0.85, 1.3, m.houseWhite, lx + side * 0.12, girderY - 0.55, zCenter, crane);
  }

  // Twin overhead box girders spanning port-to-starboard
  for (const gz of [-0.52, 0.52]) {
    addBox(railX * 2 + 1.1, 0.62, 0.34, m.trimGray, 0, girderY, zCenter + gz, crane);
  }
  // Top catwalk deck & handrailing
  addBox(railX * 2 + 0.8, 0.08, 1.35, m.darkSteel, 0, girderY + 0.62, zCenter, crane);
  addBox(railX * 2 + 0.8, 0.05, 0.05, m.trimGray, 0, girderY + 1.45, zCenter - 0.65, crane);
  addBox(railX * 2 + 0.8, 0.05, 0.05, m.trimGray, 0, girderY + 1.45, zCenter + 0.65, crane);

  // Dual electric hoist trolleys with twin lifting hooks
  for (const hx of [-3.4, 3.4]) {
    addBox(1.15, 0.48, 1.1, m.darkSteel, hx, girderY - 0.35, zCenter, crane);
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.3, 6), m.black);
    cable.position.set(hx, girderY - 0.95, zCenter);
    const hook = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.25, 0.24), m.orange);
    hook.position.set(hx, girderY - 1.65, zCenter);
    crane.add(cable, hook);
  }

  // Operator control cab offset on starboard side
  addBox(1.35, 1.45, 1.5, m.houseWhite, railX - 1.4, girderY - 1.4, zCenter + 0.35, crane);
  addBox(1.38, 0.52, 1.52, m.glass, railX - 1.4, girderY - 0.72, zCenter + 0.35, crane);

  return crane;
}

/** Builds a double-ended Great Lakes lifeboat with thwart seats and gunwale stripe. */
function buildLifeboat(m: MaterialBank): THREE.Group {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.86, 4.6, 5, 12), m.lifeboatWhite);
  hull.rotation.x = Math.PI / 2;
  hull.scale.set(1.0, 0.86, 1.0);
  const gunwale = new THREE.Mesh(new THREE.CapsuleGeometry(0.89, 4.6, 4, 10), m.orange);
  gunwale.rotation.x = Math.PI / 2;
  gunwale.scale.set(1.02, 0.22, 1.01);
  gunwale.position.y = 0.22;
  const cover = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 4.2), m.trimGray);
  cover.position.y = 0.42;
  g.add(hull, gunwale, cover);
  return g;
}

/** Builds a 4-blade bronze propeller (5.64 m diameter) inside the stern aperture. */
function buildPropeller(diameter: number, m: MaterialBank): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Propeller';
  const r = diameter * 0.5;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.58, 1.15, 14), m.bronze);
  hub.rotation.x = Math.PI / 2;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.72, 14), m.bronze);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = 0.92;
  g.add(hub, cone);

  const bladeGeo = new THREE.BoxGeometry(0.78, r - 0.35, 0.14);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI) / 2;
    const blade = new THREE.Mesh(bladeGeo, m.bronze);
    blade.position.y = 0.35 + (r - 0.35) * 0.5;
    blade.rotation.y = 0.42; // propeller pitch
    arm.add(blade);
    g.add(arm);
  }
  return g;
}

/** Populates forward superstructure, hatches, crane, and deck details for a given LOD tier (0, 1, 2). */
function populateForeTier(
  tier: 0 | 1 | 2,
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
  hatchCount: number,
  craneHatchIndex: number,
  m: MaterialBank,
  cBottom: THREE.Color,
  cBoot: THREE.Color,
  cHull: THREE.Color,
  cStripe: THREE.Color,
): { group: THREE.Group; bridgeEye: THREE.Vector3; hatchCrane: THREE.Group | null; radarScanner: THREE.Object3D | null } {
  const fg = new THREE.Group();
  const segCount = tier === 0 ? 34 : tier === 1 ? 18 : 9;
  const stations: HullStation[] = [];
  for (let i = 0; i <= segCount; i++) {
    const u = i / segCount;
    // Concentrate stations near the bow (-L/2) where curvature is highest
    const s = 1 - Math.cos(u * Math.PI * 0.5);
    const z = THREE.MathUtils.lerp(-L * 0.5, 0, s);
    stations.push(evalHullStation(z, L, B, T, D, bootTopY));
  }
  stations[stations.length - 1] = evalHullStation(0, L, B, T, D, bootTopY);

  fg.add(new THREE.Mesh(buildHullShellGeometry(stations, cBottom, cBoot, cHull, cStripe), m.hullVertex));
  fg.add(buildDeckMesh(stations, m.deckRed));

  const deckY = D - T;
  const fcStartZ = -L * 0.378; // ~ -78.1 m
  const fcSt = evalHullStation(fcStartZ, L, B, T, D, bootTopY);
  const fcBaseY = fcSt.ySheer - 0.05;
  const fcH = 3.25;
  const fcTopY = fcBaseY + fcH;

  // 1. Forecastle (white hull extension from ~37.8% L forward to stem)
  fg.add(extrudeVertical(forecastlePlanShape(L, B, T, D, bootTopY, fcStartZ), fcH, fcBaseY, m.houseWhite));
  fg.add(extrudeVertical(forecastlePlanShape(L, B, T, D, bootTopY, fcStartZ, 0.22), 0.1, fcTopY, m.trimGray));

  // Solid white forward windbreak bulwark around stem (tier 0 & 1)
  if (tier <= 1) {
    const bwAftZ = -L * 0.432;
    fg.add(extrudeVertical(forecastleBulwarkShape(L, B, T, D, bootTopY, bwAftZ, 0.24), 1.15, fcTopY + 0.06, m.houseWhite));
  }

  // Anchor pockets, 3D bower anchors, portholes & forecastle side pipe rails (tier 0)
  if (tier === 0) {
    const anchorZ = -L * 0.456;
    const anchorSt = evalHullStation(anchorZ, L, B, T, D, bootTopY);
    const anchorAhead = evalHullStation(anchorZ - 1.5, L, B, T, D, bootTopY);
    const yawA = Math.atan2(anchorSt.halfDeck - anchorAhead.halfDeck, 1.5);

    for (const side of [-1, 1]) {
      // Recessed hawse pocket
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.4, 1.85), m.darkSteel);
      pocket.position.set(side * (anchorSt.halfWL - 0.02), deckY + 1.35, anchorZ);
      pocket.rotation.y = side * yawA;
      fg.add(pocket);

      const anchor = buildBowerAnchor(m.darkSteel);
      anchor.position.set(side * (anchorSt.halfWL + 0.14), deckY + 1.5, anchorZ);
      anchor.rotation.y = side * yawA;
      fg.add(anchor);

      // Forecastle hull portholes
      for (const pz of [-L * 0.392, -L * 0.408, -L * 0.424, -L * 0.44]) {
        const pst = evalHullStation(pz, L, B, T, D, bootTopY);
        const port = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.18, 10), m.glass);
        port.rotation.z = Math.PI / 2;
        port.position.set(side * (pst.halfDeck - 0.02), fcBaseY + 1.65, pz);
        fg.add(port);
      }

      // Forecastle aft side pipe railing
      const r0 = -L * 0.382;
      const r1 = -L * 0.43;
      const xR = side * (B * 0.5 - 0.2);
      addBox(0.08, 0.08, Math.abs(r1 - r0), m.houseWhite, xR, fcTopY + 0.92, 0.5 * (r0 + r1), fg);
      addBox(0.07, 0.07, Math.abs(r1 - r0), m.houseWhite, xR, fcTopY + 0.5, 0.5 * (r0 + r1), fg);
      for (const f of [0.385, 0.40, 0.415, 0.428]) {
        addBox(0.08, 0.98, 0.08, m.houseWhite, xR, fcTopY, -L * f, fg);
      }
    }

    // Forecastle anchor windlass & mooring winches
    addBox(2.8, 0.95, 1.9, m.darkSteel, 0, fcTopY, -L * 0.464, fg);
    addBox(1.5, 0.72, 1.2, m.darkSteel, 0, fcTopY, -L * 0.425, fg);

    // Angled Great Lakes bow steering pole (spear pole) with stays & orange sighting ball
    const poleBase = new THREE.Vector3(0, fcTopY + 1.05, -L * 0.5 + 1.6);
    const poleTip = new THREE.Vector3(0, fcTopY + 5.9, -L * 0.5 - 4.9);
    const poleMid = poleBase.clone().lerp(poleTip, 0.45);
    const poleStayPt = poleBase.clone().lerp(poleTip, 0.58);
    fg.add(strutBetween(poleBase, poleMid, 0.12, 0.1, m.black, 8));
    fg.add(strutBetween(poleMid, poleTip, 0.1, 0.07, m.houseWhite, 8));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), m.orange);
    ball.position.copy(poleTip);
    fg.add(ball);
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.08, 0.08), m.black);
    crossbar.position.copy(poleBase.clone().lerp(poleTip, 0.82));
    fg.add(crossbar);
    const shldSt = evalHullStation(-L * 0.468, L, B, T, D, bootTopY);
    for (const side of [-1, 1]) {
      fg.add(strutBetween(new THREE.Vector3(side * (shldSt.halfDeck - 0.25), fcTopY + 1.15, -L * 0.468), poleStayPt, 0.03, 0.03, m.black, 5));
    }
  }

  // 2. Forward Texas Deckhouse (rounded Streamline-Moderne front, panoramic lounge windows)
  const fwdCenterFwd = L * 0.5 - 23.2; // z ~ -80.1 m
  const txH = 3.05;
  const txHalfW = B * 0.34;
  const txRing = uHouseRing(fwdCenterFwd, txHalfW, -5.6, 5.4, B * 0.17);
  fg.add(extrudeVertical(ringToShape(txRing), txH, fcTopY, m.houseWhite));
  if (tier <= 1) {
    // Pearl-gray lower sill coaming band & Texas panoramic wrap-around observation glass
    const txLowerRing = uHouseRing(fwdCenterFwd, txHalfW + 0.03, -5.62, 5.43, B * 0.172);
    fg.add(extrudeVertical(ringToShape(txLowerRing), 0.34, fcTopY, m.trimGray));
    const txGlassRing = uHouseRing(fwdCenterFwd, txHalfW + 0.035, -3.2, 5.44, B * 0.173);
    fg.add(extrudeVertical(ringToShape(txGlassRing), 0.72, fcTopY + 1.48, m.glass));
  }

  // 3. Bridge Deck walk-around apron, curved front dodger & full-width bridge wings
  const brY = fcTopY + txH;
  const brHalfW = B * 0.375;
  const brRing = uHouseRing(fwdCenterFwd, brHalfW, -6.2, 6.2, B * 0.19);
  fg.add(extrudeVertical(ringToShape(brRing), 0.18, brY - 0.02, m.houseWhite));
  fg.add(extrudeVertical(ringToShape(brRing), 0.06, brY + 0.16, m.trimGray));
  if (tier <= 1) {
    fg.add(extrudeVertical(uDodgerShape(fwdCenterFwd, brHalfW, -1.0, 6.2, B * 0.19, 0.2), 1.0, brY + 0.2, m.houseWhite));
    fg.add(extrudeVertical(uDodgerShape(fwdCenterFwd, brHalfW + 0.03, -1.0, 6.23, B * 0.192, 0.24), 0.1, brY + 1.2, m.roofDark));
    // Open port & starboard bridge wings extending to near beam edge
    const wingZ = -(fwdCenterFwd + 0.2);
    addBox(B * 0.88, 0.16, 2.2, m.houseWhite, 0, brY, wingZ, fg);
    addBox(B * 0.88, 0.92, 0.14, m.houseWhite, 0, brY + 0.16, wingZ - 1.04, fg);
    if (tier === 0) {
      // Port (red) and Starboard (green) navigation sidelights on bridge wings
      const wingX = B * 0.44 - 0.25;
      addBox(0.32, 0.36, 0.42, m.darkSteel, -wingX, brY + 0.95, wingZ - 0.85, fg);
      addBox(0.32, 0.36, 0.42, m.darkSteel, wingX, brY + 0.95, wingZ - 0.85, fg);
      const pLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.navPort);
      pLight.position.set(-wingX, brY + 1.15, wingZ - 1.05);
      const sLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.navStbd);
      sLight.position.set(wingX, brY + 1.15, wingZ - 1.05);
      fg.add(pLight, sLight);

      // Exterior companionway stairs & orange lifebuoys
      for (const side of [-1, 1]) {
        fg.add(boxStair(side * (brHalfW - 0.8), fcTopY + 0.06, -(fwdCenterFwd - 4.4), side * (txHalfW + 0.15), brY, -(fwdCenterFwd - 1.4), m.trimGray));
        const buoy = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.08, 8, 14), m.orange);
        buoy.rotation.y = Math.PI / 2;
        buoy.position.set(side * (brHalfW + 0.08), brY + 0.72, -(fwdCenterFwd - 2.0));
        fg.add(buoy);
      }
    }
  }

  // 4. Streamlined Pilothouse with outward-raked mullioned windows, sunvisor & upper radar room
  const phY = brY + 0.22;
  const phFwd = fwdCenterFwd + 0.4;
  const phHalfW = B * 0.21;
  const phNoseD = B * 0.125;
  const sillH = 1.82;
  const glassH = 1.32;

  const phSillRing = uHouseRing(phFwd, phHalfW, -3.7, 3.55, phNoseD, 16);
  fg.add(extrudeVertical(ringToShape(phSillRing), sillH, phY, m.houseWhite));

  const phTopRing = uHouseRing(phFwd, phHalfW + 0.18, -3.7, 3.88, phNoseD + 0.22, 16);
  fg.add(loftedFrustum(phSillRing, phTopRing, phY + sillH, phY + sillH + glassH, m.glass));

  if (tier === 0) {
    // Slanted white window mullions along the curved outward-raked front
    const arcCyLo = phFwd + 3.55 - phNoseD;
    const arcCyHi = phFwd + 3.88 - (phNoseD + 0.22);
    const pLo = new THREE.Vector3();
    const pHi = new THREE.Vector3();
    for (let i = 0; i <= 10; i++) {
      const a = (i / 10) * Math.PI;
      pLo.set(Math.cos(a) * phHalfW, phY + sillH, -(arcCyLo + Math.sin(a) * phNoseD));
      pHi.set(Math.cos(a) * (phHalfW + 0.18), phY + sillH + glassH, -(arcCyHi + Math.sin(a) * (phNoseD + 0.22)));
      fg.add(strutBetween(pLo, pHi, 0.065, 0.065, m.houseWhite, 4));
    }
  }

  // Curved projecting white sunvisor & dark non-glare pilothouse roof
  const visorY = phY + sillH + glassH;
  const visorRing = uHouseRing(phFwd, phHalfW + 0.44, -3.85, 4.3, phNoseD + 0.42, 16);
  fg.add(extrudeVertical(ringToShape(visorRing), 0.2, visorY, m.houseWhite));
  fg.add(extrudeVertical(ringToShape(phTopRing), 0.08, visorY + 0.2, m.roofDark));

  // Upper compass/radar cabin, bell, air horns, searchlights, and forward radar mast
  const capRing = uHouseRing(phFwd - 0.65, phHalfW * 0.62, -2.4, 2.2, phNoseD * 0.58, 12);
  fg.add(extrudeVertical(ringToShape(capRing), 0.88, visorY + 0.26, m.houseWhite));
  fg.add(extrudeVertical(ringToShape(capRing), 0.08, visorY + 1.14, m.roofDark));

  const roofTopY = visorY + 1.22;
  const mastZ = -(phFwd - 0.85);
  let radarScanner: THREE.Object3D | null = null;

  if (tier <= 1) {
    // Forward tapered radar mast
    const mastH = 6.2;
    fg.add(strutBetween(new THREE.Vector3(0, roofTopY, mastZ), new THREE.Vector3(0, roofTopY + mastH, mastZ + 0.45), 0.16, 0.08, m.houseWhite, 10));
    addBox(2.8, 0.09, 0.1, m.trimGray, 0, roofTopY + 3.9, mastZ + 0.28, fg); // yardarm
    addBox(0.9, 0.1, 0.7, m.houseWhite, 0, roofTopY + 2.45, mastZ - 0.1, fg); // radar pedestal

    const scannerPivot = new THREE.Group();
    scannerPivot.name = 'RadarScanner';
    scannerPivot.position.set(0, roofTopY + 2.85, mastZ - 0.1);
    const scannerBar = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.14, 0.22), m.houseWhite);
    scannerPivot.add(scannerBar);
    fg.add(scannerPivot);
    radarScanner = scannerPivot;

    const mastLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.navWhite);
    mastLight.position.set(0, roofTopY + mastH + 0.12, mastZ + 0.45);
    fg.add(mastLight);
  }

  if (tier === 0) {
    // Brass ship's bell, twin Kahlenberg air horns, port/stbd searchlights & Inland Steel house flag
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.26, 0.34, 12), m.brass);
    bell.position.set(0, visorY + 0.55, -(phFwd + 2.45));
    fg.add(bell);

    for (const sx of [-0.48, 0.48]) {
      const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 0.72, 8), m.brass);
      horn.rotation.x = Math.PI / 2;
      horn.position.set(sx, roofTopY + 0.18, -(phFwd + 0.9));
      fg.add(horn);
    }
    for (const sx of [-phHalfW * 0.85, phHalfW * 0.85]) {
      addBox(0.24, 0.45, 0.24, m.trimGray, sx, visorY + 0.26, -(phFwd + 2.3), fg);
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.42, 10), m.darkSteel);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(sx, visorY + 0.82, -(phFwd + 2.38));
      fg.add(lamp);
    }

    const flagMat = makeInlandFlagMaterial();
    if (flagMat) {
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.95), flagMat);
      flag.rotation.y = Math.PI / 2;
      flag.position.set(0.04, roofTopY + 5.1, mastZ + 1.15);
      fg.add(flag);
    }

    // Bow nameboards: "WILFRED SYKES" on port and starboard white forecastle sides
    const bowNameMat = makeHullNameMaterial('WILFRED SYKES', '#16181c');
    if (bowNameMat) {
      const nameZ = -L * 0.415;
      const nSt = evalHullStation(nameZ, L, B, T, D, bootTopY);
      const nAhead = evalHullStation(nameZ - 2.0, L, B, T, D, bootTopY);
      const yawN = Math.atan2(nSt.halfDeck - nAhead.halfDeck, 2.0);
      for (const side of [-1, 1]) {
        const nm = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.85), bowNameMat);
        nm.position.set(side * (nSt.halfDeck + 0.08), fcBaseY + 2.38, nameZ);
        nm.rotation.y = side > 0 ? Math.PI / 2 - yawN : -Math.PI / 2 + yawN;
        fg.add(nm);
      }
    }

    // Iconic midship hull billboard: "INLAND ◇ STEEL" strictly within foreGroup (z <= -1 m)
    const billboardMat = makeInlandBillboardMaterial();
    const billboardZ = -13.5;
    if (billboardMat) {
      for (const side of [-1, 1]) {
        const bb = new THREE.Mesh(new THREE.PlaneGeometry(21.0, 2.15), billboardMat);
        bb.position.set(side * (B * 0.5 + 0.06), deckY - 1.55, billboardZ);
        bb.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        fg.add(bb);
      }
    } else {
      // Headless fallback: 3D Inland Steel diamond relief on midbody hull sides
      for (const side of [-1, 1]) {
        const d3 = buildInlandDiamond3D(m.houseWhite, m.stackBandRed, 1.05);
        d3.position.set(side * (B * 0.5 + 0.02), deckY - 1.55, billboardZ);
        d3.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
        fg.add(d3);
      }
    }
  }

  // 5. Forward Spar Deck Hatches (i = 0 .. hatchCount - 1 where z < 0)
  // Historical spacing: 20 hatches, 44 ft (13.41 m) wide x 11 ft (3.35 m) long on 24 ft (7.315 m) centers.
  const pitch = 7.315 * (L / 206.65);
  const hatchW = B * 0.628; // 13.40 m (44 ft on 70 ft beam)
  const hatchL = Math.min(3.35 * (L / 206.65), pitch * 0.65);
  const foreIndices: number[] = [];
  for (let i = 0; i < hatchCount; i++) {
    const z = (i - (hatchCount - 1) * 0.5) * pitch;
    if (z < 0) foreIndices.push(i);
  }

  if (tier === 2) {
    // Merged spar-deck hatch strip for distant LOD
    if (foreIndices.length > 0) {
      const zMin = (foreIndices[0]! - (hatchCount - 1) * 0.5) * pitch - hatchL * 0.5;
      const zMax = Math.min(-0.2, (foreIndices[foreIndices.length - 1]! - (hatchCount - 1) * 0.5) * pitch + hatchL * 0.5);
      addBox(hatchW, 0.58, Math.max(0.5, zMax - zMin), m.hatchRed, 0, deckY, 0.5 * (zMin + zMax), fg);
    }
  } else {
    for (const i of foreIndices) {
      const z = (i - (hatchCount - 1) * 0.5) * pitch;
      addBox(hatchW, 0.44, hatchL, m.hatchRed, 0, deckY, z, fg);
      addBox(hatchW + 0.16, 0.16, hatchL + 0.16, m.deckRed, 0, deckY + 0.44, z, fg);
    }
  }

  // Crane rails, deck-edge stanchion rails, Kestner clamps, bollards, floodlights & under-deck tunnel vents
  const railSpanZ = Math.abs(-L * 0.365);
  if (tier <= 1) {
    for (const side of [-1, 1]) {
      // Longitudinal steel hatch-crane rail from -L*0.365 to z = 0
      addBox(0.18, 0.18, railSpanZ, m.darkSteel, side * (B * 0.365), deckY, -railSpanZ * 0.5, fg);
    }
  }

  if (tier === 0) {
    // Instanced Kestner hatch clamps along fore hatches
    const clampGeo = new THREE.BoxGeometry(0.18, 0.36, 0.24);
    const clampsPerHatch = 12; // 6 port + 6 stbd
    const clamps = new THREE.InstancedMesh(clampGeo, m.black, Math.max(1, foreIndices.length * clampsPerHatch));
    const mtx = new THREE.Matrix4();
    let ci = 0;
    for (const i of foreIndices) {
      const z = (i - (hatchCount - 1) * 0.5) * pitch;
      for (const sd of [-1, 1]) {
        for (let k = 0; k < 6; k++) {
          const cz = z - hatchL * 0.42 + hatchL * 0.84 * (k / 5);
          mtx.makeTranslation(sd * (hatchW * 0.5 + 0.1), deckY + 0.26, cz);
          clamps.setMatrixAt(ci++, mtx);
        }
      }
    }
    if (ci > 0) fg.add(clamps);

    // Deck-edge stanchions & 2-wire rails (fore half: -L*0.375 .. 0)
    const rStart = -L * 0.375;
    const postCount = 28;
    const postGeo = new THREE.BoxGeometry(0.06, 0.96, 0.06);
    const posts = new THREE.InstancedMesh(postGeo, m.houseWhite, postCount * 2);
    let pi = 0;
    for (let i = 0; i < postCount; i++) {
      const z = THREE.MathUtils.lerp(rStart, -0.2, i / (postCount - 1));
      const xEdge = evalHullStation(z, L, B, T, D, bootTopY).halfDeck - 0.12;
      for (const sd of [-1, 1]) {
        mtx.makeTranslation(sd * xEdge, deckY + 0.48, z);
        posts.setMatrixAt(pi++, mtx);
      }
    }
    fg.add(posts);
    for (const sd of [-1, 1]) {
      const xEdge = B * 0.5 - 0.12;
      addBox(0.05, 0.05, Math.abs(rStart), m.houseWhite, sd * xEdge, deckY + 0.94, rStart * 0.5, fg);
      addBox(0.04, 0.04, Math.abs(rStart), m.houseWhite, sd * xEdge, deckY + 0.52, rStart * 0.5, fg);
    }

    // Floodlight poles & under-deck crew tunnel mushroom vents (fore half)
    for (const sd of [-1, 1]) {
      for (const i of [1, 4, 7]) {
        if (i < hatchCount) {
          const z = (i - (hatchCount - 1) * 0.5) * pitch;
          if (z < -0.5) {
            addBox(0.11, 3.2, 0.11, m.trimGray, sd * (B * 0.5 - 0.35), deckY, z, fg);
            addBox(0.75, 0.07, 0.07, m.trimGray, sd * (B * 0.5 - 0.72), deckY + 3.16, z, fg);
            addBox(0.24, 0.2, 0.28, m.navWhite, sd * (B * 0.5 - 1.05), deckY + 2.98, z, fg);
          }
        }
      }
      // Under-deck crew tunnel mushroom vents near forward shoulder
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 0.65, 10), m.trimGray);
      vent.position.set(sd * (B * 0.43), deckY + 0.32, -L * 0.36);
      fg.add(vent);
    }
  }

  // Travelling Hatch Crane (if parked on a forward hatch)
  let hatchCrane: THREE.Group | null = null;
  const craneZ = (craneHatchIndex - (hatchCount - 1) * 0.5) * pitch;
  if (craneZ < 0 && tier <= 1) {
    hatchCrane = buildHatchCrane(B, deckY, craneZ, m);
    fg.add(hatchCrane);
  }

  const bridgeEye = new THREE.Vector3(0, phY + sillH + glassH * 0.52, -(phFwd + 4.25));
  return { group: fg, bridgeEye, hatchCrane, radarScanner };
}

/** Populates aft hull, hatches, crane, streamlined aft house, funnel, lifeboats & prop for a given LOD tier. */
function populateAftTier(
  tier: 0 | 1 | 2,
  L: number,
  B: number,
  T: number,
  D: number,
  bootTopY: number,
  hatchCount: number,
  craneHatchIndex: number,
  m: MaterialBank,
  cBottom: THREE.Color,
  cBoot: THREE.Color,
  cHull: THREE.Color,
  cStripe: THREE.Color,
): { group: THREE.Group; propeller: THREE.Group | null; hatchCrane: THREE.Group | null } {
  const ag = new THREE.Group();
  const segCount = tier === 0 ? 34 : tier === 1 ? 18 : 9;
  const stations: HullStation[] = [];
  for (let i = 0; i <= segCount; i++) {
    const u = i / segCount;
    const s = Math.sin(u * Math.PI * 0.5);
    const z = THREE.MathUtils.lerp(0, L * 0.5, s);
    stations.push(evalHullStation(z, L, B, T, D, bootTopY));
  }
  stations[0] = evalHullStation(0, L, B, T, D, bootTopY);

  ag.add(new THREE.Mesh(buildHullShellGeometry(stations, cBottom, cBoot, cHull, cStripe), m.hullVertex));
  ag.add(buildDeckMesh(stations, m.deckRed));
  ag.add(buildSternClosure(stations[stations.length - 1]!, m.hullRed));

  // Centerline stern skeg & propeller bossing ahead of rudder aperture
  const skegZ = L * 0.5 - 8.2;
  addBox(0.55, T * 0.72, 7.6, m.bottomRed, 0, -T * 0.85, skegZ, ag);

  const deckY = D - T;
  const pitch = 7.315 * (L / 206.65);
  const hatchW = B * 0.628;
  const hatchL = Math.min(3.35 * (L / 206.65), pitch * 0.65);
  const aftIndices: number[] = [];
  for (let i = 0; i < hatchCount; i++) {
    const z = (i - (hatchCount - 1) * 0.5) * pitch;
    if (z >= 0) aftIndices.push(i);
  }

  // 1. Aft Spar Deck Hatches
  if (tier === 2) {
    if (aftIndices.length > 0) {
      const zMin = Math.max(0.2, (aftIndices[0]! - (hatchCount - 1) * 0.5) * pitch - hatchL * 0.5);
      const zMax = (aftIndices[aftIndices.length - 1]! - (hatchCount - 1) * 0.5) * pitch + hatchL * 0.5;
      addBox(hatchW, 0.58, Math.max(0.5, zMax - zMin), m.hatchRed, 0, deckY, 0.5 * (zMin + zMax), ag);
    }
  } else {
    for (const i of aftIndices) {
      const z = (i - (hatchCount - 1) * 0.5) * pitch;
      addBox(hatchW, 0.44, hatchL, m.hatchRed, 0, deckY, z, ag);
      addBox(hatchW + 0.16, 0.16, hatchL + 0.16, m.deckRed, 0, deckY + 0.44, z, ag);
    }
  }

  const railSpanZ = L * 0.355;
  if (tier <= 1) {
    for (const side of [-1, 1]) {
      addBox(0.18, 0.18, railSpanZ, m.darkSteel, side * (B * 0.365), deckY, railSpanZ * 0.5, ag);
    }
  }

  if (tier === 0) {
    const clampGeo = new THREE.BoxGeometry(0.18, 0.36, 0.24);
    const clamps = new THREE.InstancedMesh(clampGeo, m.black, Math.max(1, aftIndices.length * 12));
    const mtx = new THREE.Matrix4();
    let ci = 0;
    for (const i of aftIndices) {
      const z = (i - (hatchCount - 1) * 0.5) * pitch;
      for (const sd of [-1, 1]) {
        for (let k = 0; k < 6; k++) {
          const cz = z - hatchL * 0.42 + hatchL * 0.84 * (k / 5);
          mtx.makeTranslation(sd * (hatchW * 0.5 + 0.1), deckY + 0.26, cz);
          clamps.setMatrixAt(ci++, mtx);
        }
      }
    }
    if (ci > 0) ag.add(clamps);

    const rEnd = L * 0.36;
    const postCount = 27;
    const postGeo = new THREE.BoxGeometry(0.06, 0.96, 0.06);
    const posts = new THREE.InstancedMesh(postGeo, m.houseWhite, postCount * 2);
    let pi = 0;
    for (let i = 0; i < postCount; i++) {
      const z = THREE.MathUtils.lerp(0.2, rEnd, i / (postCount - 1));
      const xEdge = evalHullStation(z, L, B, T, D, bootTopY).halfDeck - 0.12;
      for (const sd of [-1, 1]) {
        mtx.makeTranslation(sd * xEdge, deckY + 0.48, z);
        posts.setMatrixAt(pi++, mtx);
      }
    }
    ag.add(posts);
    for (const sd of [-1, 1]) {
      const xEdge = B * 0.5 - 0.12;
      addBox(0.05, 0.05, rEnd, m.houseWhite, sd * xEdge, deckY + 0.94, rEnd * 0.5, ag);
      addBox(0.04, 0.04, rEnd, m.houseWhite, sd * xEdge, deckY + 0.52, rEnd * 0.5, ag);
      for (const i of [10, 13, 16, 19]) {
        if (i < hatchCount) {
          const z = (i - (hatchCount - 1) * 0.5) * pitch;
          if (z > 0.5) {
            addBox(0.11, 3.2, 0.11, m.trimGray, sd * (B * 0.5 - 0.35), deckY, z, ag);
            addBox(0.75, 0.07, 0.07, m.trimGray, sd * (B * 0.5 - 0.72), deckY + 3.16, z, ag);
            addBox(0.24, 0.2, 0.28, m.navWhite, sd * (B * 0.5 - 1.05), deckY + 2.98, z, ag);
          }
        }
      }
      // Aft tunnel exit mushroom vent
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.22, 0.65, 10), m.trimGray);
      vent.position.set(sd * (B * 0.43), deckY + 0.32, L * 0.355);
      ag.add(vent);
    }
  }

  let hatchCrane: THREE.Group | null = null;
  const craneZ = (craneHatchIndex - (hatchCount - 1) * 0.5) * pitch;
  if (craneZ >= 0 && tier <= 1) {
    hatchCrane = buildHatchCrane(B, deckY, craneZ, m);
    ag.add(hatchCrane);
  }

  // 2. Cruiser-Stern Aft Deckhouse (poop deckhouse + boat deck + boiler casing)
  const aftFrontZ = L * 0.362; // ~ +74.8 m
  const aftHouseEndZ = L * 0.478; // ~ +98.8 m (leaving fantail mooring deck aft)
  const aftHouseMidZ = (aftFrontZ + aftHouseEndZ) * 0.5;
  const poopBaseY = evalHullStation(aftFrontZ, L, B, T, D, bootTopY).ySheer - 0.04;

  // Lower poop cabin following the cruiser-stern hull (red coaming + crisp white cabin)
  ag.add(extrudeVertical(cruiserAftHouseShape(L, B, T, D, bootTopY, aftFrontZ, aftHouseEndZ, 1.1), 0.72, poopBaseY, m.hullRed));
  ag.add(extrudeVertical(cruiserAftHouseShape(L, B, T, D, bootTopY, aftFrontZ, aftHouseEndZ, 1.1), 2.38, poopBaseY + 0.72, m.houseWhite));
  ag.add(extrudeVertical(cruiserAftHouseShape(L, B, T, D, bootTopY, aftFrontZ - 0.2, aftHouseEndZ + 0.2, 0.72), 0.18, poopBaseY + 3.1, m.trimGray));

  const boatDeckY = poopBaseY + 3.28;
  // Upper boat-deck officers'/galley/boiler house
  const upperL = 16.5;
  const upperW = B * 0.54;
  const upperZ = aftHouseMidZ - 0.6;
  addBox(upperW, 2.75, upperL, m.houseWhite, 0, boatDeckY, upperZ, ag);
  addBox(upperW + 0.5, 0.16, upperL + 0.6, m.trimGray, 0, boatDeckY + 2.75, upperZ, ag);

  // Raised boiler casing / skylight aft of upper house
  const fidleyY = boatDeckY + 2.91;
  addBox(upperW * 0.68, 1.25, 8.8, m.houseWhite, 0, fidleyY, upperZ + 3.1, ag);
  addBox(upperW * 0.7, 0.12, 9.0, m.trimGray, 0, fidleyY + 1.25, upperZ + 3.1, ag);

  if (tier <= 1) {
    // Boat deck side windows & aft cabin portholes
    addBox(upperW + 0.06, 0.65, upperL - 1.2, m.glass, 0, boatDeckY + 1.25, upperZ, ag);
    // Twin lifeboats on gravity davits
    for (const side of [-1, 1]) {
      const lb = buildLifeboat(m);
      lb.position.set(side * (B * 0.345), boatDeckY + 1.35, upperZ - 1.8);
      ag.add(lb);
      if (tier === 0) {
        for (const dz of [-2.2, 2.2]) {
          const dBase = new THREE.Vector3(side * (B * 0.28), boatDeckY, upperZ - 1.8 + dz);
          const dTop = new THREE.Vector3(side * (B * 0.365), boatDeckY + 2.25, upperZ - 1.8 + dz);
          ag.add(strutBetween(dBase, dTop, 0.08, 0.06, m.trimGray, 6));
        }
      }
    }
    // Aft mainmast (raked slightly aft)
    const aftMastZ = aftFrontZ + 2.4;
    const mBase = new THREE.Vector3(0, boatDeckY + 2.9, aftMastZ);
    const mTop = new THREE.Vector3(0, boatDeckY + 14.5, aftMastZ + 1.1);
    ag.add(strutBetween(mBase, mTop, 0.16, 0.07, m.houseWhite, 8));
    addBox(2.5, 0.08, 0.08, m.trimGray, 0, boatDeckY + 12.6, aftMastZ + 0.9, ag);
    const sternLight = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.navWhite);
    sternLight.position.set(0, boatDeckY + 14.65, aftMastZ + 1.1);
    ag.add(sternLight);
  }

  if (tier === 0) {
    // Poop-house portholes + fantail winches/bollards + boat-deck rails + cowl ventilators
    const portGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.12, 10);
    portGeo.rotateZ(Math.PI / 2);
    const portRows = 10;
    const ports = new THREE.InstancedMesh(portGeo, m.glass, portRows * 2);
    const mtx = new THREE.Matrix4();
    let pIdx = 0;
    for (const sd of [-1, 1]) {
      for (let k = 0; k < portRows; k++) {
        const pz = aftFrontZ + 1.6 + k * 2.1;
        const st = evalHullStation(pz, L, B, T, D, bootTopY);
        mtx.makeTranslation(sd * (st.halfDeck - 1.07), poopBaseY + 2.05, pz);
        ports.setMatrixAt(pIdx++, mtx);
      }
      // Pair of classic red/white cowl vents beside the funnel casing
      for (const vz of [upperZ - 2.6, upperZ + 6.4]) {
        const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 1.35, 10), m.houseWhite);
        vent.position.set(sd * (upperW * 0.42), boatDeckY + 3.55, vz);
        ag.add(vent);
      }
      // Boat-deck safety rails
      addBox(0.05, 0.05, upperL + 0.4, m.houseWhite, sd * (upperW * 0.5 + 0.2), boatDeckY + 3.7, upperZ, ag);
      addBox(0.04, 0.04, upperL + 0.4, m.houseWhite, sd * (upperW * 0.5 + 0.2), boatDeckY + 3.3, upperZ, ag);
      // Fantail mooring bollards
      addBox(0.45, 0.55, 0.9, m.darkSteel, sd * (B * 0.22), deckY, L * 0.5 - 2.4, ag);
    }
    ag.add(ports);
    addBox(2.8, 0.9, 1.8, m.darkSteel, 0, deckY, L * 0.5 - 3.6, ag); // stern mooring capstan/winch

    // Cruiser-stern name & homeport lettering
    const sternName = makeHullNameMaterial('WILFRED SYKES', '#f3f2ed');
    const portName = makeHullNameMaterial('INDIANA HARBOR', '#f3f2ed');
    if (sternName && portName) {
      const sSt = evalHullStation(L * 0.5 - 0.1, L, B, T, D, bootTopY);
      const sn = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.58), sternName);
      sn.position.set(0, sSt.ySheer - 0.95, L * 0.5 + 0.06);
      const pn = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 0.46), portName);
      pn.position.set(0, sSt.ySheer - 1.55, L * 0.5 + 0.06);
      ag.add(sn, pn);
    }
  }

  // 3. Iconic Streamlined Elliptical Inland Steel Funnel (Silver + Crimson Band + 3D Diamond)
  const stackBaseY = fidleyY + 1.32;
  const stackFwd = -(upperZ + 3.5);
  const sHW = 1.92;
  const sHL = 3.55;
  const rakePerM = -0.125; // rakes aft (+Z) as height increases

  const r0 = funnelSectionRing(stackFwd, sHW, sHL, tier === 2 ? 14 : 24);
  const r1 = funnelSectionRing(stackFwd + 3.2 * rakePerM, sHW * 0.93, sHL * 0.94, tier === 2 ? 14 : 24);
  const r2 = funnelSectionRing(stackFwd + 3.45 * rakePerM, sHW * 0.925, sHL * 0.935, tier === 2 ? 14 : 24);
  const r3 = funnelSectionRing(stackFwd + 5.55 * rakePerM, sHW * 0.88, sHL * 0.89, tier === 2 ? 14 : 24);
  const r4 = funnelSectionRing(stackFwd + 5.8 * rakePerM, sHW * 0.875, sHL * 0.885, tier === 2 ? 14 : 24);
  const r5 = funnelSectionRing(stackFwd + 7.1 * rakePerM, sHW * 0.84, sHL * 0.85, tier === 2 ? 14 : 24);

  ag.add(loftedFrustum(r0, r1, stackBaseY, stackBaseY + 3.2, m.stackSilver));
  ag.add(loftedFrustum(r1, r2, stackBaseY + 3.2, stackBaseY + 3.45, m.houseWhite));
  ag.add(loftedFrustum(r2, r3, stackBaseY + 3.45, stackBaseY + 5.55, m.stackBandRed));
  ag.add(loftedFrustum(r3, r4, stackBaseY + 5.55, stackBaseY + 5.8, m.houseWhite));
  ag.add(loftedFrustum(r4, r5, stackBaseY + 5.8, stackBaseY + 7.1, m.stackSilver));
  ag.add(extrudeVertical(ringToShape(r5), 0.36, stackBaseY + 7.1, m.black));

  if (tier <= 1) {
    // Inland Steel 3D Diamond emblem on port & starboard funnel flanks
    for (const side of [-1, 1]) {
      const diamond = buildInlandDiamond3D(m.houseWhite, m.stackBandRed, 1.48);
      diamond.position.set(side * (sHW * 0.9 + 0.04), stackBaseY + 4.5, -stackFwd - 4.5 * rakePerM);
      diamond.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      ag.add(diamond);
    }
    if (tier === 0) {
      // Twin inner boiler exhaust pipes + aft steam whistle pipe
      for (const ez of [-0.9, 0.9]) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.65, 12), m.black);
        pipe.position.set(0, stackBaseY + 7.55, -stackFwd - 7.1 * rakePerM + ez);
        ag.add(pipe);
      }
      const whistlePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 5.2, 6), m.brass);
      whistlePipe.position.set(0, stackBaseY + 4.8, -stackFwd - sHL - 0.1);
      whistlePipe.rotation.x = 0.12;
      ag.add(whistlePipe);
    }
  }

  // 4. 4-Blade Bronze Propeller (tier 0 & 1)
  let propeller: THREE.Group | null = null;
  if (tier <= 1) {
    propeller = buildPropeller(5.64 * (D / 11.28), m);
    propeller.position.set(0, -T + 3.05, L * 0.5 - 6.6);
    ag.add(propeller);
  }

  return { group: ag, propeller, hatchCrane };
}

function boxStair(
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  mat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const a = new THREE.Vector3(x0, y0, z0);
  const b = new THREE.Vector3(x1, y1, z1);
  g.add(strutBetween(a, b, 0.08, 0.08, mat, 6));
  const up = new THREE.Vector3(0, 0.92, 0);
  g.add(strutBetween(a.clone().add(up), b.clone().add(up), 0.035, 0.035, mat, 5));
  return g;
}

/**
 * Creates a historically accurate, real-time procedural 3D model of the
 * Great Lakes bulk freighter SS Wilfred Sykes (built 1949/1950, Inland Steel Co.).
 *
 * Compatible with Three.js r160+ ES modules. Returns a root `THREE.Group`
 * containing `foreGroup` (`z <= 0`) and `aftGroup` (`z >= 0`), optional 3-tier
 * `THREE.LOD` meshes (`0 m`, `550 m`, `1800 m`), and typed references under
 * `root.userData.wilfredSykes`.
 */
export function createWilfredSykes(options: WilfredSykesOptions = {}): THREE.Group {
  const L = options.length ?? 206.65;
  const B = options.beam ?? 21.34;
  const D = options.depth ?? 11.28;
  const T = options.draft ?? 7.47;
  const designT = options.designDraft ?? T;
  const scale = options.scale ?? 1;
  const hatchCount = options.hatchCount ?? 20;
  const craneHatchIndex = THREE.MathUtils.clamp(options.craneHatchIndex ?? 6, 0, Math.max(0, hatchCount - 1));
  const useLod = options.lod ?? true;
  const lightsOn = options.lightsOn ?? true;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const pal: WilfredSykesPalette = { ...DEFAULT_PALETTE, ...options.colors };

  const std = (color: THREE.ColorRepresentation, roughness = 0.65, metalness = 0.2) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });

  const m: MaterialBank = {
    hullVertex: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.24 }),
    hullRed: std(pal.hullRed, 0.62, 0.24),
    bottomRed: std(pal.bottomRed, 0.72, 0.18),
    deckRed: std(pal.deckRed, 0.85, 0.1),
    hatchRed: std(pal.hatchRed, 0.76, 0.18),
    houseWhite: std(pal.houseWhite, 0.48, 0.08),
    trimGray: std(pal.trimGray, 0.5, 0.15),
    roofDark: std(pal.roofDark, 0.78, 0.12),
    darkSteel: std(pal.darkSteel, 0.65, 0.35),
    black: std('#16181c', 0.65, 0.25),
    stackSilver: std(pal.stackSilver, 0.38, 0.52),
    stackBandRed: std(pal.stackBandRed, 0.5, 0.2),
    glass: new THREE.MeshStandardMaterial({
      color: pal.glass,
      roughness: 0.12,
      metalness: 0.68,
      emissive: lightsOn ? new THREE.Color('#2a2210') : new THREE.Color('#000000'),
      emissiveIntensity: lightsOn ? 0.35 : 0,
    }),
    bronze: std(pal.bronze, 0.34, 0.78),
    brass: std(pal.brass, 0.28, 0.82),
    orange: std('#d65624', 0.5, 0.2),
    lifeboatWhite: std(pal.lifeboatWhite, 0.52, 0.08),
    navPort: new THREE.MeshBasicMaterial({ color: lightsOn ? '#ff3a3a' : '#4a1b1b' }),
    navStbd: new THREE.MeshBasicMaterial({ color: lightsOn ? '#30ee76' : '#184226' }),
    navWhite: new THREE.MeshBasicMaterial({ color: lightsOn ? '#fff7d6' : '#7a7568' }),
  };

  const cBottom = new THREE.Color(pal.bottomRed);
  const cBoot = new THREE.Color(pal.bootBlack);
  const cHull = new THREE.Color(pal.hullRed);
  const cStripe = new THREE.Color(pal.sheerWhite);

  const freeboard = D - T;
  const bootTopY = THREE.MathUtils.clamp(designT - T + 0.42, 0.35, Math.max(0.45, freeboard - 0.55));

  const root = new THREE.Group();
  root.name = 'SS_Wilfred_Sykes';
  if (scale !== 1) root.scale.setScalar(scale);

  const foreGroup = new THREE.Group();
  foreGroup.name = 'ForeGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'AftGroup';
  root.add(foreGroup, aftGroup);

  const foreHero = populateForeTier(
    0,
    L,
    B,
    T,
    D,
    bootTopY,
    hatchCount,
    craneHatchIndex,
    m,
    cBottom,
    cBoot,
    cHull,
    cStripe,
  );
  const aftHero = populateAftTier(
    0,
    L,
    B,
    T,
    D,
    bootTopY,
    hatchCount,
    craneHatchIndex,
    m,
    cBottom,
    cBoot,
    cHull,
    cStripe,
  );

  let foreLod: THREE.LOD | null = null;
  let aftLod: THREE.LOD | null = null;

  if (useLod) {
    foreLod = new THREE.LOD();
    foreLod.name = 'ForeLOD';
    const foreMed = populateForeTier(
      1,
      L,
      B,
      T,
      D,
      bootTopY,
      hatchCount,
      craneHatchIndex,
      m,
      cBottom,
      cBoot,
      cHull,
      cStripe,
    );
    const foreLow = populateForeTier(
      2,
      L,
      B,
      T,
      D,
      bootTopY,
      hatchCount,
      craneHatchIndex,
      m,
      cBottom,
      cBoot,
      cHull,
      cStripe,
    );
    foreLod.addLevel(foreHero.group, 0);
    foreLod.addLevel(foreMed.group, 550);
    foreLod.addLevel(foreLow.group, 1800);
    foreGroup.add(foreLod);

    aftLod = new THREE.LOD();
    aftLod.name = 'AftLOD';
    const aftMed = populateAftTier(
      1,
      L,
      B,
      T,
      D,
      bootTopY,
      hatchCount,
      craneHatchIndex,
      m,
      cBottom,
      cBoot,
      cHull,
      cStripe,
    );
    const aftLow = populateAftTier(
      2,
      L,
      B,
      T,
      D,
      bootTopY,
      hatchCount,
      craneHatchIndex,
      m,
      cBottom,
      cBoot,
      cHull,
      cStripe,
    );
    aftLod.addLevel(aftHero.group, 0);
    aftLod.addLevel(aftMed.group, 550);
    aftLod.addLevel(aftLow.group, 1800);
    aftGroup.add(aftLod);
  } else {
    foreGroup.add(foreHero.group);
    aftGroup.add(aftHero.group);
  }

  // Articulated single balanced rudder directly on aftGroup so rudder angle updates across all LOD levels.
  const rudderSpan = 6.0 * (T / 7.47);
  const rudderArea = 20.5 * (T / 7.47);
  const rudderChord = rudderArea / Math.max(rudderSpan, 0.5);
  const rudderPivot = new THREE.Object3D();
  rudderPivot.name = 'RudderPivot';
  rudderPivot.position.set(0, -T + rudderSpan * 0.5, L * 0.5 - 4.4);
  const rudderBlade = new THREE.Mesh(new THREE.BoxGeometry(0.24, rudderSpan, rudderChord), m.bottomRed);
  rudderBlade.position.z = rudderChord * 0.35;
  rudderPivot.add(rudderBlade);
  aftGroup.add(rudderPivot);
  const rudders: THREE.Object3D[] = [rudderPivot];

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const mat = mesh.material;
      const isTransparent = Array.isArray(mat) ? mat.some((mt) => mt.transparent) : mat.transparent;
      if (!isTransparent) {
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
      }
    }
  });

  const dispose = (): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) geos.add(mesh.geometry);
      if (mesh.material) {
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mt of list) {
          mats.add(mt);
          const map = (mt as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial).map;
          if (map) texs.add(map);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    mats.forEach((mt) => mt.dispose());
  };

  const parts: WilfredSykesParts = {
    foreGroup,
    aftGroup,
    foreLod,
    aftLod,
    bridgeEye: foreHero.bridgeEye,
    rudders,
    propeller: aftHero.propeller ?? new THREE.Group(),
    hatchCrane: foreHero.hatchCrane ?? aftHero.hatchCrane ?? new THREE.Group(),
    radarScanner: foreHero.radarScanner ?? new THREE.Object3D(),
    dispose,
  };

  root.userData.wilfredSykes = parts;
  root.userData.foreGroup = foreGroup;
  root.userData.aftGroup = aftGroup;
  root.userData.bridgeEye = parts.bridgeEye;
  root.userData.rudders = rudders;
  root.userData.propeller = parts.propeller;
  root.userData.hatchCrane = parts.hatchCrane;
  root.userData.radarScanner = parts.radarScanner;
  root.userData.dispose = dispose;

  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildWilfredSykesMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth, designDraft } = def.dimensions;
  const vis = def.visual;

  const group = createWilfredSykes({
    length,
    beam,
    depth,
    draft,
    designDraft,
    hatchCount: vis.hatchCount ?? 20,
    colors: {
      hullRed: vis.hullColor,
      bottomRed: vis.bottomColor,
      deckRed: vis.deckColor,
      houseWhite: vis.houseColor,
      ...(vis.trimColor ? { trimGray: vis.trimColor } : {}),
      ...(vis.stackColor ? { stackSilver: vis.stackColor } : {}),
      ...(vis.stackBandColor ? { stackBandRed: vis.stackBandColor } : {}),
    },
  });

  const parts = group.userData.wilfredSykes as WilfredSykesParts;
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
