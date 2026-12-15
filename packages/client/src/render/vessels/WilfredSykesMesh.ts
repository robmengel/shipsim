// Standalone procedural Three.js (ES module, r160+) 3D model of the Great Lakes self-unloading
// bulk freighter SS Wilfred Sykes (built 1949/1950 at American Ship Building Co., Lorain, OH,
// Hull #866; converted to an aft loop-belt self-unloader in 1975 at Fraser Shipyards, Superior, WI;
// operated by Central Marine Logistics).
//
// Modeled and verified directly against the 1949 Lorain Yard #866 hull/cabin plans and current
// high-resolution photographs of the vessel in active self-unloader service:
//   - Principal dimensions: 678'-0" LOA (206.65 m), 660'-0" LBP (201.17 m),
//     70'-0" beam (21.34 m), 37'-0" moulded depth (11.28 m), 25'-6" summer draft (7.77 m),
//     7'-0" forward sheer (2.13 m), 3'-0" aft sheer (0.91 m), 16" deck camber (0.41 m).
//   - Self-Unloader Apparatus (1975 Fraser Shipyards conversion, photo-verified):
//     - Forward poop / loop-belt lower trunk house (covering original Hatch #19 bay);
//     - Vertical white ribbed steel loop-belt elevator tower ahead of the funnel with exterior
//       side stairways, sloped trapezoidal forward transfer chute, and cantilevered pearl-gray
//       banded upper operator/transfer gallery;
//     - Top-mounted single white hydraulic luffing cylinder with chrome piston rod, 4-sheave
//       equalizer crosshead, and 4 parallel wire-rope luffing pendants;
//     - Articulated 250'-0" (76.20 m) white A-section / trapezoidal steel lattice discharge boom
//       (capable of +/-90 deg slewing) with internal black trough conveyor belt, idler rollers,
//       catwalks, under-boom V-strut deck stowage leg, and exposed head pulley drum.
//   - Spar Deck & Hatches: 18 cargo hatches (44' x 11' on 24' centers) with bright safety-yellow
//     coamings and oxide-red one-piece steel covers; white low-profile travelling bridge hatch
//     crane lettered "WILFRED SYKES" parked ahead of the stowed boom tip at Hatch #8.
//   - Livery & Superstructure: maroon-red hull, white sheer belt with navy-blue upper trim stripe,
//     white bow-thruster propeller emblem, pearl-gray forecastle & poop shells, white/gray-banded
//     bow-tapered Texas house & aft cabin, wingless 15-window turret pilothouse at Frame 16.5 with
//     modern white A-frame dual-radar mast, and silver/navy streamlined funnel with twin angled
//     black exhaust uptakes.
//
// Coordinate frame (1 unit = 1 meter at scale = 1):
//   Origin (0, 0, 0) at midships on the design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

export interface WilfredSykesPalette {
  hullRed: string;
  bottomDark: string;
  bootBlack: string;
  sheerWhite: string;
  trimCrimson: string;
  trimNavy: string;
  forecastleGray: string;
  cabinWhite: string;
  texasGray: string;
  deckOxide: string;
  hatchOxide: string;
  coamingYellow: string;
  steelDeckGray: string;
  roofSlate: string;
  darkIron: string;
  chromeSteel: string;
  beltBlack: string;
  stackSilver: string;
  stackNavy: string;
  stackRed: string;
  glassDark: string;
  bronze: string;
  brass: string;
  safetyOrange: string;
}

export interface WilfredSykesOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  designDraft?: number;
  scale?: number;
  hatchCount?: number;
  cranePosition?: 'stowed' | number;
  craneHatchIndex?: number;
  boomSlewDeg?: number;
  boomLuffDeg?: number | null;
  weathering?: number;
  lod?: boolean;
  lightsOn?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  historicInlandBillboard?: boolean;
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
  funnel: THREE.Group;
  dischargeBoom: THREE.Group;
  setBoomPose: (slewDeg?: number, extraLuffDeg?: number | null) => void;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: WilfredSykesPalette = {
  hullRed: '#74241e',
  bottomDark: '#231515',
  bootBlack: '#15171a',
  sheerWhite: '#f1efe9',
  trimCrimson: '#1b3554',
  trimNavy: '#1b3554',
  forecastleGray: '#8a918e',
  cabinWhite: '#f4f3ee',
  texasGray: '#757f84',
  deckOxide: '#863327',
  hatchOxide: '#8d3629',
  coamingYellow: '#e5b31c',
  steelDeckGray: '#646b70',
  roofSlate: '#363d44',
  darkIron: '#23282e',
  chromeSteel: '#dce3e8',
  beltBlack: '#1d2024',
  stackSilver: '#c8cfd5',
  stackNavy: '#1e3148',
  stackRed: '#c0261f',
  glassDark: '#101f2b',
  bronze: '#b68945',
  brass: '#d8af3e',
  safetyOrange: '#de5222',
};

const UP = new THREE.Vector3(0, 1, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smooth(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Merges an array of `{ geo, matrix }` or `THREE.BufferGeometry` items into a single
 * indexed/non-indexed `BufferGeometry` to keep real-time draw calls low (~130 total).
 */
/** Projects a 3D point & normal to uniform meter-scaled triplanar UVs (`1 UV = tileMeters`). */
function triplanarUV(vx: number, vy: number, vz: number, nx: number, ny: number, nz: number, tileMeters = 8.0): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const inv = 1 / tileMeters;
  if (ay >= ax && ay >= az) return [vx * inv, vz * inv];
  if (ax >= az) return [vz * inv, vy * inv];
  return [vx * inv, vy * inv];
}

/**
 * Merges an array of `{ geo, matrix }` or `THREE.BufferGeometry` items into a single
 * indexed `BufferGeometry` with uniform world-space triplanar UVs (`1 UV = 8 m`) so PBR
 * normal, roughness, and albedo detail maps tile without distortion across every merged part.
 */
function mergeGeometriesStatic(items: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }>, tileMeters = 8.0): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;
  const prepared: any[] = [];
  const normalMat = new THREE.Matrix3();

  for (const item of items) {
    const g = item.geo;
    const mtx = item.matrix || null;
    const pos = g.attributes.position;
    if (!pos) continue;
    if (!g.attributes.normal) g.computeVertexNormals();
    const norm = g.attributes.normal;
    const idx = g.index;
    prepared.push({ pos, norm, idx, mtx, vertOffset: totalVerts });
    totalVerts += pos.count;
    totalIdx += idx ? idx.count : pos.count;
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);
  const outIdx = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  let vCursor = 0;
  let iCursor = 0;

  for (const p of prepared) {
    if (p.mtx) normalMat.getNormalMatrix(p.mtx);
    for (let i = 0; i < p.pos.count; i++) {
      v.fromBufferAttribute(p.pos, i);
      n.fromBufferAttribute(p.norm, i);
      if (p.mtx) {
        v.applyMatrix4(p.mtx);
        n.applyMatrix3(normalMat).normalize();
      }
      outPos[vCursor * 3] = v.x;
      outPos[vCursor * 3 + 1] = v.y;
      outPos[vCursor * 3 + 2] = v.z;
      outNorm[vCursor * 3] = n.x;
      outNorm[vCursor * 3 + 1] = n.y;
      outNorm[vCursor * 3 + 2] = n.z;
      const [uu, vv] = triplanarUV(v.x, v.y, v.z, n.x, n.y, n.z, tileMeters);
      outUv[vCursor * 2] = uu;
      outUv[vCursor * 2 + 1] = vv;
      vCursor++;
    }
    if (p.idx) {
      for (let i = 0; i < p.idx.count; i++) {
        outIdx[iCursor++] = p.idx.getX(i) + p.vertOffset;
      }
    } else {
      for (let i = 0; i < p.pos.count; i++) {
        outIdx[iCursor++] = i + p.vertOffset;
      }
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  merged.setIndex(new THREE.BufferAttribute(outIdx, 1));
  return merged;
}

/** Collects all descendant `THREE.Mesh` geometries under `group` into one merged `THREE.Mesh`. */
function collapseGroupToSingleMesh(group: THREE.Group, mat: THREE.Material, tileMeters = 8.0): THREE.Object3D {
  group.updateMatrixWorld(true);
  const items: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
  const tempGeos: THREE.BufferGeometry[] = [];
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) {
      items.push({ geo: mesh.geometry, matrix: mesh.matrixWorld.clone() });
      tempGeos.push(mesh.geometry);
    }
  });
  if (items.length === 0) return new THREE.Group();
  const merged = mergeGeometriesStatic(items, tileMeters);
  tempGeos.forEach((g) => g.dispose());
  return new THREE.Mesh(merged, mat);
}

/**
 * Evaluates the SS Wilfred Sykes hull cross-section at longitudinal coordinate `z`
 * (`-L/2` forward stem peak .. `+L/2` cruiser stern tip), following Sheet 2, Sheet 4 & Sheet 10.
 */
function evalHullStation(z: number, L: number, B: number, T: number, D: number, bootTopY: number): any {
  const hb = B * 0.5;
  const freeboardMid = D - T;
  const zFwd = -z; // + toward bow, - toward stern
  const halfL = L * 0.5;

  // Sheet 7 Data Sheet: Sheer Forward = 7'-0" (2.134 m), Sheer Aft = 3'-0" (0.914 m)
  const fwdSheerT = clamp01((zFwd - L * 0.08) / (halfL - L * 0.08));
  const aftSheerT = clamp01((-zFwd - L * 0.12) / (halfL - L * 0.12));
  const ySheer =
    freeboardMid +
    2.134 * (L / 206.65) * Math.pow(fwdSheerT, 2.05) +
    0.914 * (L / 206.65) * Math.pow(aftSheerT, 1.95);

  // Sheet 2 & Sheet 4 frame stations:
  //   - Forecastle raised shell runs forward from frame 38 (-0.379*L = -78.3 m), ogee sweep -0.359*L .. -0.381*L
  //   - Aft poop raised shell runs aft from frame 193 (+0.3465*L = +71.6 m), ogee sweep +0.326*L .. +0.348*L
  const fcOgee = smooth((zFwd - L * 0.359) / (L * 0.022));
  const poopOgee = smooth((-zFwd - L * 0.326) / (L * 0.022));
  const fcHeight = 2.82 * (D / 11.28);
  const poopHeight = 2.62 * (D / 11.28);
  const yTopRail = ySheer + fcHeight * fcOgee + poopHeight * poopOgee;

  // Deck half-breadth: full 70-ft parallel midbody from -0.35*L to +0.34*L
  let halfDeck = hb;
  const bowShoulder = L * 0.352;
  const sternShoulder = L * 0.338;
  if (zFwd > bowShoulder) {
    const u = clamp01((zFwd - bowShoulder) / (halfL - bowShoulder));
    halfDeck = hb * Math.pow(Math.max(0, 1 - Math.pow(u, 2.15)), 0.66);
  } else if (-zFwd > sternShoulder) {
    const u = clamp01((-zFwd - sternShoulder) / (halfL - sternShoulder));
    halfDeck = hb * Math.pow(Math.max(0, 1 - Math.pow(u, 2.05)), 0.55);
  }
  halfDeck = Math.max(halfDeck, 0.035);

  // Waterline half-breadth & overhanging spoon cruiser stern counter (Sheet 2 `crop_outboard_stern.jpg`):
  // Aft of z = +L/2 - 5.4 m (frame 231), the cruiser-stern counter lifts cleanly ABOVE the waterline!
  const sternCounterT = smooth((-zFwd - (halfL - 5.6)) / 5.6);

  let halfWL = halfDeck;
  if (zFwd > bowShoulder) {
    const u = clamp01((zFwd - bowShoulder) / (halfL - bowShoulder));
    const stemRakePinch = smooth((zFwd - (halfL - 2.35)) / 2.35);
    halfWL = Math.max(
      0.025,
      halfDeck * (1 - 0.16 * Math.pow(u, 1.15)) * (1 - 0.92 * stemRakePinch),
    );
  } else if (-zFwd > L * 0.25) {
    const u = clamp01((-zFwd - L * 0.25) / (halfL - L * 0.25));
    halfWL = Math.max(
      0.06,
      halfDeck * (1 - 0.72 * Math.pow(u, 1.6)) * (1 - 0.62 * sternCounterT),
    );
  }

  // Bilge & keel profile (Sheet 10: tight ~1.38 m bilge turn amidships, raked forefoot, spoon stern counter)
  const bilgeR = Math.min(1.38, halfWL * 0.45);
  let halfBilge = Math.max(0.02, halfWL - bilgeR);
  let yKeel = -T;
  let yBilge = -T + bilgeR;

  if (zFwd > L * 0.36) {
    const u = clamp01((zFwd - L * 0.36) / (halfL - L * 0.36));
    const forefoot = Math.pow(clamp01((u - 0.35) / 0.65), 2.35);
    yKeel = Math.min(-0.12, -T + forefoot * (T - 0.12));
    yBilge = Math.min(-0.04, Math.max(yKeel + 0.06, yKeel + bilgeR * (1 - 0.65 * u)));
    halfBilge = Math.max(0.02, halfWL * (1 - 0.48 * u) - 0.2);
  } else if (-zFwd > L * 0.24) {
    const u = clamp01((-zFwd - L * 0.24) / (halfL - L * 0.24));
    // Underwater hull sweeps smoothly upward past propeller post (z ~ +L/2 - 7.2 m)
    // and rises ABOVE waterline (up to y = +1.85 m) across the overhanging spoon cruiser stern!
    const postRise = smooth((-zFwd - (halfL - 10.5)) / 5.5);
    const baseLift = Math.pow(smooth(u), 1.7) * (T * 0.48) + postRise * (T * 0.54);
    yKeel = -T + baseLift + sternCounterT * 1.95;
    yBilge = Math.max(yKeel + 0.08, -T + bilgeR + baseLift * 1.05 + sternCounterT * 2.15);
    halfBilge = Math.max(0.04, halfWL * (1 - 0.58 * u));
  }

  const sheerBandBot = ySheer - 0.40;
  const sheerBandTop = ySheer + 0.02;
  const darkBeadTop = Math.min(yTopRail, sheerBandTop + 0.16);
  const clampedBoot = Math.min(bootTopY, sheerBandBot - 0.25);

  return {
    z,
    halfDeck,
    halfWL,
    halfBilge,
    yKeel,
    yBilge: Math.min(yBilge, sheerBandBot - 0.15),
    yBoot: clampedBoot,
    ySheerBot: sheerBandBot,
    ySheerTop: sheerBandTop,
    yBeadTop: darkBeadTop,
    ySheer,
    yTopRail,
    fcOgee,
    poopOgee,
  };
}

/**
 * Lofts the full hull shell including integrated pearl-gray sunken forecastle & aft poop walls
 * and overhanging spoon cruiser-stern counter with crisp vertex-colored paint strakes.
 */
function buildIntegratedHullGeometry(stations: any[], colors: any, L: number): THREE.BufferGeometry {
  const { cBottom, cBoot, cHull, cWhite, cBead, cGray } = colors;
  const verandaStartZ = L * 0.436; // open fantail verandah begins aft of frame 222
  const seamSkip = new Set([1, 3, 5, 8, 10, 21, 23, 26, 28, 30]);

  const makeRing = (st: any): Array<[number, number, THREE.Color]> => {
    let yUpper = st.yTopRail;
    if (st.z > verandaStartZ) {
      const sillY = st.ySheer + 1.15;
      const tOpen = smooth((st.z - verandaStartZ) / 0.85);
      yUpper = lerp(st.yTopRail, Math.min(st.yTopRail, sillY), tOpen);
    }
    const hasRaised = yUpper > st.yBeadTop + 0.03;
    const cUpper = hasRaised ? cGray : cWhite;
    const cTrim = hasRaised ? cBead : cWhite;

    // When the spoon cruiser stern rises above waterline (yKeel > 0 or yKeel > yBoot),
    // paint the overhanging stern counter hull red instead of bottom anti-fouling!
    const yWL0 = Math.max(0, st.yKeel);
    const yBootLine = Math.max(st.yBoot, st.yKeel);
    const cUnder0 = st.yKeel >= st.yBoot ? cHull : st.yKeel >= 0 ? cBoot : cBottom;
    const cBootZone = st.yKeel >= st.yBoot ? cHull : cBoot;

    const xSheerBot = lerp(st.halfWL, st.halfDeck, 0.88);
    const xSheerTop = lerp(st.halfWL, st.halfDeck, 0.95);
    const xUpper = st.halfDeck;
    const xMidRed = lerp(st.halfWL, xSheerBot, 0.52);
    const yMidRed = (yBootLine + st.ySheerBot) * 0.5;
    const xWL = st.halfWL * 0.99;
    const yBilgeClamped = Math.min(yWL0, Math.max(st.yKeel, st.yBilge));
    const bMidX = (st.halfWL + st.halfBilge) * 0.5;
    const bMidY = st.yKeel + (yBilgeClamped - st.yKeel) * 0.38;

    return [
      [-xUpper, yUpper, cUpper], // 0
      [-xSheerTop, st.yBeadTop, cUpper], // 1 -> seam 2
      [-xSheerTop, st.yBeadTop, cTrim], // 2
      [-xSheerTop, st.ySheerTop, cTrim], // 3 -> seam 4
      [-xSheerTop, st.ySheerTop, cWhite], // 4
      [-xSheerBot, st.ySheerBot, cWhite], // 5 -> seam 6
      [-xSheerBot, st.ySheerBot, cHull], // 6
      [-xMidRed, yMidRed, cHull], // 7
      [-st.halfWL, yBootLine, cHull], // 8 -> seam 9
      [-st.halfWL, yBootLine, cBootZone], // 9
      [-xWL, yWL0, cBootZone], // 10 -> seam 11
      [-xWL, yWL0, cUnder0], // 11
      [-st.halfWL * 0.96, yBilgeClamped, cUnder0], // 12
      [-bMidX, bMidY, cUnder0], // 13
      [-st.halfBilge, st.yKeel + 0.03, cUnder0], // 14
      [-st.halfBilge * 0.45, st.yKeel, cUnder0], // 15
      [0, st.yKeel, cUnder0], // 16
      [st.halfBilge * 0.45, st.yKeel, cUnder0], // 17
      [st.halfBilge, st.yKeel + 0.03, cUnder0], // 18
      [bMidX, bMidY, cUnder0], // 19
      [st.halfWL * 0.96, yBilgeClamped, cUnder0], // 20
      [xWL, yWL0, cUnder0], // 21 -> seam 22
      [xWL, yWL0, cBootZone], // 22
      [st.halfWL, yBootLine, cBootZone], // 23 -> seam 24
      [st.halfWL, yBootLine, cHull], // 24
      [xMidRed, yMidRed, cHull], // 25
      [xSheerBot, st.ySheerBot, cHull], // 26 -> seam 27
      [xSheerBot, st.ySheerBot, cWhite], // 27
      [xSheerTop, st.ySheerTop, cWhite], // 28 -> seam 29
      [xSheerTop, st.ySheerTop, cTrim], // 29
      [xSheerTop, st.yBeadTop, cTrim], // 30 -> seam 31
      [xSheerTop, st.yBeadTop, cUpper], // 31
      [xUpper, yUpper, cUpper], // 32
    ];
  };

  const m = stations.length;
  const n = 33;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const tmpC = new THREE.Color();
  const cChalk = new THREE.Color('#9c837c');
  const cLockRub = new THREE.Color('#51201b');
  const wAmt = colors.weathering ?? 0.68;

  for (let i = 0; i < m; i++) {
    const st = stations[i];
    const ring = makeRing(st);
    // Smooth macro hull patina envelope (fine streaks live in the 512x512 PBR map & decals so coarse triangles never facet!)
    const midRubEnv = smooth((L * 0.42 - Math.abs(st.z)) / (L * 0.14));
    const streakWave = 0.65 + 0.35 * Math.sin(st.z * 0.085 + 0.8);

    // Hull-strake UVs: 11.88 m horizontal tile (= 13 x 3-ft frames, 2 welded plate butts),
    // 6.0 m vertical tile (= 4 welded horizontal strakes following the sheer curve!)
    const uCoord = (st.z + L * 0.5) / 11.88;
    for (let j = 0; j < n; j++) {
      const [x, y, c] = ring[j];
      pos.push(x, y, st.z);
      tmpC.copy(c);

      if (wAmt > 0.001) {
        if (j === 8 || j === 24) {
          tmpC.lerp(cChalk, wAmt * 0.14 * streakWave);
        } else if (j === 7 || j === 25) {
          tmpC.lerp(cLockRub, wAmt * 0.15 * midRubEnv * streakWave);
        }
      }
      col.push(tmpC.r, tmpC.g, tmpC.b);

      // Follow sheer line slightly (`y - st.ySheer * 0.35`) so welded strake seams sweep naturally with hull sheer
      const vCoord = (y - st.ySheer * 0.35 + 10.0) / 6.0;
      uv.push(uCoord, vCoord);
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
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a cambered deck surface across a station slice at `getY(st)` with meter-scaled UVs. */
function buildCamberedDeck(stations: any[], getY: (st: any) => number, camberM: number, inset: number, mat: THREE.Material): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cols = 5;
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const hw = Math.max(0.02, st.halfDeck - inset);
    const yEdge = getY(st);
    const localCamber = camberM * clamp01(hw / 9.5);
    for (let c = 0; c < cols; c++) {
      const u = (c / (cols - 1)) * 2 - 1;
      const x = u * hw;
      const y = yEdge + localCamber * (1 - u * u);
      pos.push(x, y, st.z);
      uv.push(x / 8.0, st.z / 8.0);
    }
  }
  for (let i = 0; i < stations.length - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + 1;
      const c1 = (i + 1) * cols + c;
      const d = c1 + 1;
      idx.push(a, c1, b, b, c1, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/**
 * Builds a smooth-shaded thick 3D bulwark wall along `ptsPortToStbd` (`[{x,y,z}, ...]`),
 * keeping outer wall, inner wall, and top cap rail as separate smooth vertex groups with arc-length UVs.
 */
function buildCurvedBulwarkWall(ptsPortToStbd: Array<{ x: number; y: number; z: number }>, height: number, flareOut: number, thickness: number, mat: THREE.Material): THREE.Mesh {
  const n = ptsPortToStbd.length;
  const outerLo: number[][] = [];
  const outerHi: number[][] = [];
  const innerLo: number[][] = [];
  const innerHi: number[][] = [];
  const arcs = [0];

  for (let i = 0; i < n; i++) {
    const p = ptsPortToStbd[i];
    if (i > 0) {
      const prev = ptsPortToStbd[i - 1];
      arcs.push(arcs[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z));
    }
    const pPrev = ptsPortToStbd[Math.max(0, i - 1)];
    const pNext = ptsPortToStbd[Math.min(n - 1, i + 1)];
    const tx = pNext.x - pPrev.x;
    const tz = pNext.z - pPrev.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = tz / len;
    const nz = -tx / len;

    outerLo.push([p.x, p.y, p.z]);
    outerHi.push([p.x + nx * flareOut, p.y + height, p.z + nz * flareOut]);
    innerLo.push([p.x - nx * thickness, p.y, p.z - nz * thickness]);
    innerHi.push([
      p.x + nx * (flareOut - thickness),
      p.y + height,
      p.z + nz * (flareOut - thickness),
    ]);
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const addSmoothStrip = (rowA: number[][], rowB: number[][], flip: boolean, vSpan: number) => {
    const base = pos.length / 3;
    for (let i = 0; i < n; i++) {
      pos.push(...rowA[i], ...rowB[i]);
      const u = arcs[i] / 8.0;
      uv.push(u, rowA[i][1] / 8.0, u, (rowA[i][1] + vSpan) / 8.0);
    }
    for (let i = 0; i < n - 1; i++) {
      const a0 = base + i * 2;
      const a1 = a0 + 1;
      const b0 = a0 + 2;
      const b1 = a0 + 3;
      if (!flip) idx.push(a0, a1, b1, a0, b1, b0);
      else idx.push(a0, b1, a1, a0, b0, b1);
    }
  };

  addSmoothStrip(outerLo, outerHi, false, height);
  addSmoothStrip(innerLo, innerHi, true, height);
  addSmoothStrip(outerHi, innerHi, false, thickness);

  const pushCap = (a: number[], b: number[], c: number[], d: number[]) => {
    const base = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    uv.push(0, 0, 0, height / 8.0, thickness / 8.0, height / 8.0, thickness / 8.0, 0);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  pushCap(innerLo[0], innerHi[0], outerHi[0], outerLo[0]);
  pushCap(outerLo[n - 1], outerHi[n - 1], innerHi[n - 1], innerLo[n - 1]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/**
 * Builds a hull-conforming curved decal ribbon mesh along `z in [zFore .. zAft]` so painted
 * hull lettering hugs curved bow/stern flare AND follows the 7-ft sheer curve with zero
 * floating letters from any viewing angle (including dead head-on).
 */
function buildConformingHullDecal(evalXAtZY: (z: number, y: number) => number, evalYAtZ: (z: number) => number, zFore: number, zAft: number, height: number, sideSign: number, mat: THREE.Material, segs = 28): THREE.Mesh {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const samplePts: any[] = [];
  let totalArc = 0;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    // Left-to-right reading order from outside the hull:
    //   Port (sideSign = -1): left = bow (zFore), right = aft (zAft)
    //   Starboard (sideSign = +1): left = aft (zAft), right = bow (zFore)
    const z = sideSign < 0 ? lerp(zFore, zAft, t) : lerp(zAft, zFore, t);
    const yc = evalYAtZ(z);
    const xLo = evalXAtZY(z, yc - height * 0.5);
    const xHi = evalXAtZY(z, yc + height * 0.5);
    const xm = (xLo + xHi) * 0.5;
    if (i > 0) {
      const prev = samplePts[i - 1];
      totalArc += Math.hypot(xm - prev.xm, z - prev.z);
    }
    samplePts.push({ z, yc, xLo, xHi, xm, arc: totalArc });
  }

  const standOff = 0.035;
  for (let i = 0; i <= segs; i++) {
    const p = samplePts[i];
    const pPrev = samplePts[Math.max(0, i - 1)];
    const pNext = samplePts[Math.min(segs, i + 1)];
    // Tangent along left-to-right text direction; compute outward hull normal in XZ
    const dz = pNext.z - pPrev.z;
    const dx = sideSign * (pNext.xm - pPrev.xm);
    // Outward normal points toward sideSign * +X
    let nx = sideSign;
    let nz = 0;
    const hLen = Math.hypot(dx, dz);
    if (hLen > 1e-5) {
      // On port (z increases bow->aft, dz > 0) outward is (-dz, dx);
      // On stbd (z decreases aft->bow, dz < 0) outward is (-dz, dx) -> -dz > 0 (+X)!
      nx = -dz / hLen;
      nz = dx / hLen;
      if (nx * sideSign < 0) {
        nx = -nx;
        nz = -nz;
      }
    }

    const u = totalArc > 1e-4 ? p.arc / totalArc : i / segs;
    pos.push(
      sideSign * p.xLo + nx * standOff, p.yc - height * 0.5, p.z + nz * standOff,
      sideSign * p.xHi + nx * standOff, p.yc + height * 0.5, p.z + nz * standOff,
    );
    uv.push(u, 0, u, 1);
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // Left-to-right (+T) crossed with bottom-to-top (+Y): (+T) x (+Y) = outward normal?
    // On stbd (+T = -Z): (-Z) x (+Y) = +X (outward!). So (a, c, b), (c, d, b) faces outward on BOTH sides!
    idx.push(a, c, b, c, d, b);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/**
 * Wraps a text decal smoothly around the rounded cruiser-stern counter (`x` from `-halfSpanX` to `+halfSpanX`)
 * so stern name & homeport lettering hug the curved stern steel without floating corners.
 */
function buildConformingSternDecal(evalSt: (z: number) => any, L: number, halfSpanX: number, yOffsetAboveSheer: number, height: number, mat: THREE.Material, segs = 22): THREE.Mesh {
  // Pre-sample cruiser stern halfDeck(z) curve near the stern tip [0.46*L .. 0.50*L]
  const lookup: any[] = [];
  for (let k = 0; k <= 80; k++) {
    const z = lerp(L * 0.455, L * 0.5, k / 80);
    const st = evalSt(z);
    lookup.push({ z, hd: st.halfDeck, ySheer: st.ySheer });
  }
  const findSternZForAbsX = (absX: number) => {
    if (absX <= lookup[lookup.length - 1].hd) {
      const last = lookup[lookup.length - 1];
      return { z: last.z, ySheer: last.ySheer };
    }
    for (let k = lookup.length - 1; k > 0; k--) {
      const a = lookup[k];
      const b = lookup[k - 1]; // larger hd further forward
      if (absX >= a.hd && absX <= b.hd) {
        const t = (absX - a.hd) / Math.max(1e-5, b.hd - a.hd);
        return { z: lerp(a.z, b.z, t), ySheer: lerp(a.ySheer, b.ySheer, t) };
      }
    }
    return { z: lookup[0].z, ySheer: lookup[0].ySheer };
  };

  const pts: any[] = [];
  let totalArc = 0;
  for (let i = 0; i <= segs; i++) {
    // Looking at the stern from astern (+Z looking toward -Z): left is Port (-X), right is Starboard (+X)
    const x = lerp(-halfSpanX, halfSpanX, i / segs);
    const { z, ySheer } = findSternZForAbsX(Math.abs(x));
    if (i > 0) totalArc += Math.hypot(x - pts[i - 1].x, z - pts[i - 1].z);
    pts.push({ x, z, yc: ySheer + yOffsetAboveSheer, arc: totalArc });
  }

  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const standOff = 0.038;
  for (let i = 0; i <= segs; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(segs, i + 1)];
    const tx = pNext.x - pPrev.x;
    const tz = pNext.z - pPrev.z;
    const len = Math.hypot(tx, tz) || 1;
    // As x moves -X -> +X, outward astern normal (+Z) is (-tz/len, 0, tx/len)
    const nx = -tz / len;
    const nz = tx / len;
    const u = totalArc > 1e-4 ? p.arc / totalArc : i / segs;
    pos.push(
      p.x + nx * standOff, p.yc - height * 0.5, p.z + nz * standOff,
      p.x + nx * standOff, p.yc + height * 0.5, p.z + nz * standOff,
    );
    uv.push(u, 0, u, 1);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    idx.push(a, c, b, c, d, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/**
 * Bow-following shield/parabolic deckhouse planform ring `(x = stbd, fwd = -z)` that insets cleanly
 * inside the tapered forecastle hull contour (`evalSt(-fwd).halfDeck - hullInset`) so the Texas house
 * and Texas dodger nest forward into the bow V without ever bulging wider than the hull!
 */
function bowFollowingHouseRing(evalSt: (z: number) => any, aftFwd: number, noseFwd: number, hullInset: number, maxHalfW: number, noseRoundM = 2.6, sideSteps = 28, noseSteps = 20): Array<[number, number]> {
  const noseJoinFwd = noseFwd - noseRoundM;
  const sideHalfW = (fwd: number) => {
    const st = evalSt(-fwd);
    return Math.min(maxHalfW, Math.max(0.4, st.halfDeck - hullInset));
  };
  const joinHW = sideHalfW(noseJoinFwd);

  const stbdSide: Array<[number, number]> = [];
  for (let i = 0; i <= sideSteps; i++) {
    const fwd = lerp(aftFwd, noseJoinFwd, i / sideSteps);
    stbdSide.push([sideHalfW(fwd), fwd]);
  }

  // Smooth elliptical nose cap from (joinHW, noseJoinFwd) around (0, noseFwd) to (-joinHW, noseJoinFwd)
  const noseArc: Array<[number, number]> = [];
  for (let i = 1; i < noseSteps; i++) {
    const a = (i / noseSteps) * Math.PI; // 0 (stbd) -> PI (port)
    noseArc.push([Math.cos(a) * joinHW, noseJoinFwd + Math.sin(a) * noseRoundM]);
  }

  // CCW ring: port aft -> stbd aft -> stbd side forward -> nose arc -> port side aft
  const pts: Array<[number, number]> = [[-sideHalfW(aftFwd), aftFwd]];
  for (const p of stbdSide) pts.push(p);
  for (const p of noseArc) pts.push(p);
  for (let i = stbdSide.length - 1; i >= 1; i--) {
    pts.push([-stbdSide[i][0], stbdSide[i][1]]);
  }
  return pts;
}

/** Smooth U-shaped turret pilothouse ring in `(x = stbd, fwd = -z)` matching Sheet 5 `PLAN OF PILOT HOUSE`. */
function uHouseRing(centerFwd: number, halfW: number, aftOff: number, frontOff: number, noseDepth: number, shoulderExpand = 0, arcSteps = 36): Array<[number, number]> {
  const aft = centerFwd + aftOff;
  const arcCy = centerFwd + frontOff - noseDepth;
  const pts: Array<[number, number]> = [
    [-(halfW + shoulderExpand), aft],
    [halfW + shoulderExpand, aft],
    [halfW, arcCy],
  ];
  for (let i = 1; i < arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    pts.push([Math.cos(a) * halfW, arcCy + Math.sin(a) * noseDepth]);
  }
  pts.push([-halfW, arcCy]);
  return pts;
}

function ringToShape(pts: Array<[number, number]>): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

function applyWorldTriplanarUVs(geo: THREE.BufferGeometry, tileMeters = 8.0, offsetX = 0, offsetY = 0, offsetZ = 0): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  if (!pos) return geo;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = triplanarUV(
      pos.getX(i) + offsetX,
      pos.getY(i) + offsetY,
      pos.getZ(i) + offsetZ,
      norm.getX(i),
      norm.getY(i),
      norm.getZ(i),
      tileMeters,
    );
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function extrudePlan(shape: THREE.Shape, height: number, y0: number, mat: THREE.Material, curveSegments = 32): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, 8.0);
  return new THREE.Mesh(geo, mat);
}

/**
 * Lofts a closed frustum side wall between two matching CCW rings `(x, fwd)` from `y0` to `y1`,
 * sharing vertices along smooth curved segments while splitting sharp aft corners (> 35 deg),
 * and generating continuous arc-length UVs (`1 UV = 8 m`).
 */
function loftedRingWall(lower: Array<[number, number]>, upper: Array<[number, number]>, y0: number, y1: number, mat: THREE.Material): THREE.Mesh {
  const n = lower.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const v0 = y0 / 8.0;
  const v1 = y1 / 8.0;

  const addQuad = (i: number, j: number) => {
    const base = pos.length / 3;
    const segLen = Math.hypot(lower[j][0] - lower[i][0], lower[j][1] - lower[i][1]);
    const uSpan = segLen / 8.0;
    pos.push(
      lower[i][0], y0, -lower[i][1],
      lower[j][0], y0, -lower[j][1],
      upper[i][0], y1, -upper[i][1],
      upper[j][0], y1, -upper[j][1],
    );
    uv.push(0, v0, uSpan, v0, 0, v1, uSpan, v1);
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };

  addQuad(0, 1);
  addQuad(1, 2);
  addQuad(n - 1, 0);

  const curveBase = pos.length / 3;
  const curveCount = n - 2;
  let arc = 0;
  for (let k = 2; k < n; k++) {
    if (k > 2) arc += Math.hypot(lower[k][0] - lower[k - 1][0], lower[k][1] - lower[k - 1][1]);
    const u = arc / 8.0;
    pos.push(lower[k][0], y0, -lower[k][1], upper[k][0], y1, -upper[k][1]);
    uv.push(u, v0, u, v1);
  }
  for (let k = 0; k < curveCount - 1; k++) {
    const a = curveBase + k * 2;
    const b = a + 2;
    const c = a + 1;
    const d = a + 3;
    idx.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function addBox(w: number, h: number, d: number, mat: THREE.Material, x: number, yBottom: number, z: number, parent: THREE.Object3D): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const yc = yBottom + h * 0.5;
  applyWorldTriplanarUVs(geo, 8.0, x, yc, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, yc, z);
  parent.add(m);
  return m;
}

function strutBetween(a: THREE.Vector3, b: THREE.Vector3, rBot: number, rTop: number, mat: THREE.Material, segs = 8): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(dir.length(), 1e-4);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, segs), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
  return mesh;
}

/** Builds a merged single-draw-call multi-rail pipe railing along a 3D polyline `pts`. */
function buildPipeRailing(pts: THREE.Vector3[], height: number, railBars: number, postSpacing: number, mat: THREE.Material): THREE.Object3D {
  const tmp = new THREE.Group();
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const segLen = a.distanceTo(b);
    for (let r = 1; r <= railBars; r++) {
      const h = (height * r) / railBars;
      const rad = r === railBars ? 0.028 : 0.02;
      tmp.add(strutBetween(new THREE.Vector3(a.x, a.y + h, a.z), new THREE.Vector3(b.x, b.y + h, b.z), rad, rad, mat, 5));
    }
    const nPosts = Math.max(1, Math.round(segLen / postSpacing));
    for (let k = 0; k <= nPosts; k++) {
      if (i > 0 && k === 0) continue;
      const p = a.clone().lerp(b, k / nPosts);
      tmp.add(strutBetween(p, new THREE.Vector3(p.x, p.y + height, p.z), 0.026, 0.024, mat, 5));
    }
  }
  return collapseGroupToSingleMesh(tmp, mat);
}

/** Builds a merged single-draw-call exterior companionway stair flight with treads & handrails. */
function buildStairway(pBot: THREE.Vector3, pTop: THREE.Vector3, width: number, steps: number, mat: THREE.Material): THREE.Object3D {
  const tmp = new THREE.Group();
  const dir = new THREE.Vector3().subVectors(pTop, pBot);
  const horiz = new THREE.Vector3(dir.x, 0, dir.z);
  const side = new THREE.Vector3(-horiz.z, 0, horiz.x);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();

  for (const s of [-1, 1]) {
    const off = side.clone().multiplyScalar(s * width * 0.5);
    const a = pBot.clone().add(off);
    const b = pTop.clone().add(off);
    tmp.add(strutBetween(a, b, 0.045, 0.045, mat, 5));
    const ra = a.clone().add(new THREE.Vector3(0, 0.9, 0));
    const rb = b.clone().add(new THREE.Vector3(0, 0.9, 0));
    tmp.add(strutBetween(ra, rb, 0.025, 0.025, mat, 5));
    for (const f of [0.05, 0.5, 0.95]) {
      const pa = a.clone().lerp(b, f);
      tmp.add(strutBetween(pa, pa.clone().add(new THREE.Vector3(0, 0.9, 0)), 0.02, 0.02, mat, 4));
    }
  }
  const yaw = Math.atan2(horiz.x, horiz.z);
  for (let i = 1; i < steps; i++) {
    const p = pBot.clone().lerp(pTop, i / steps);
    const tr = new THREE.Mesh(new THREE.BoxGeometry(width * 0.94, 0.04, 0.24), mat);
    tr.position.copy(p);
    tr.rotation.y = yaw;
    tmp.add(tr);
  }
  return collapseGroupToSingleMesh(tmp, mat);
}

/**
 * Builds a double-sided framed rectangular cabin window (4 crisp white frame bars around a
 * full-through dark glass pane, so dark glass is visible regardless of outward normal sign!).
 */
function buildFramedWindow(w: number, h: number, frameMat: THREE.Material, glassMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const b = 0.065;
  const d = 0.11;
  const top = new THREE.Mesh(new THREE.BoxGeometry(w + b * 2, b, d), frameMat);
  top.position.y = (h + b) * 0.5;
  const bot = new THREE.Mesh(new THREE.BoxGeometry(w + b * 2, b, d), frameMat);
  bot.position.y = -(h + b) * 0.5;
  const left = new THREE.Mesh(new THREE.BoxGeometry(b, h, d), frameMat);
  left.position.x = -(w + b) * 0.5;
  const right = new THREE.Mesh(new THREE.BoxGeometry(b, h, d), frameMat);
  right.position.x = (w + b) * 0.5;
  const frameMesh = collapseGroupToSingleMesh(new THREE.Group().add(top, bot, left, right), frameMat);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, d * 0.82), glassMat);
  g.add(frameMesh, glass);
  return g;
}

/**
 * Builds a proud/hooded 3D square bow anchor pocket (`photo_bow.jpg` & `photo_full.jpg`)
 * whose dark recessed cavity sits cleanly outside the hull skin so the deep black square pocket,
 * beveled red steel surround, lower bolster shelf, and 12,000-lb stockless anchor read crisply!
 */
function buildBowAnchorPocket(m: any): THREE.Group {
  const g = new THREE.Group();
  const pw = 1.95;
  const ph = 1.85;
  const depth = 0.34;

  // Deep coal-black pocket backplate sitting just proud (+0.03 m) of the hull skin
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.06, ph, pw), m.bootBlack);
  back.position.x = 0.04;
  g.add(back);

  // Beveled red steel coaming walls + heavy protruding bottom bolster lip (`photo_bow.jpg`)
  const coamingTmp = new THREE.Group();
  addBox(depth, 0.16, pw + 0.32, m.hullRed, depth * 0.5 + 0.02, ph * 0.5 - 0.08, 0, coamingTmp);
  addBox(depth + 0.18, 0.24, pw + 0.38, m.hullRed, (depth + 0.18) * 0.5 + 0.02, -ph * 0.5 - 0.18, 0, coamingTmp);
  addBox(depth, ph + 0.26, 0.16, m.hullRed, depth * 0.5 + 0.02, -ph * 0.5 - 0.18, -pw * 0.5 - 0.08, coamingTmp);
  addBox(depth, ph + 0.26, 0.16, m.hullRed, depth * 0.5 + 0.02, -ph * 0.5 - 0.18, pw * 0.5 + 0.08, coamingTmp);
  // Hawsepipe collar at top of pocket
  const hawse = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.3, 12), m.bootBlack);
  hawse.rotation.z = -0.5;
  hawse.position.set(0.16, ph * 0.25, 0);
  g.add(collapseGroupToSingleMesh(coamingTmp, m.hullRed), hawse);

  // 12,000-lb stockless bower anchor crown & twin flukes nestled prominently inside pocket
  const anchor = buildStocklessAnchor(m.darkIron, 1.05);
  anchor.position.set(0.24, -0.14, 0);
  anchor.rotation.z = 0.18;
  g.add(anchor);
  return g;
}

/** Builds a heavy stockless Hall/Baldt anchor (bow pockets & 10,000-lb stern centerline mount). */
function buildStocklessAnchor(mat: THREE.Material, scale = 1.0): THREE.Object3D {
  const tmp = new THREE.Group();
  const shank = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.35, 0.22), mat);
  shank.position.y = 0.24;
  const crown = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 1.32), mat);
  crown.position.y = -0.42;
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.26, 0.62), mat);
  palm.position.y = -0.58;
  tmp.add(shank, crown, palm);

  for (const sz of [-1, 1]) {
    const fluke = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.96, 4), mat);
    fluke.position.set(0.03, 0.04, sz * 0.45);
    fluke.rotation.y = Math.PI * 0.25;
    fluke.rotation.x = -sz * 0.08;
    tmp.add(fluke);
  }
  const mesh = collapseGroupToSingleMesh(tmp, mat);
  mesh.scale.setScalar(scale);
  return mesh;
}

/** Builds one of the 6 deck mooring winches (Sheet 4, 5, 6), merged into 2 material draw calls. */
function buildMooringWinch(m: any): THREE.Group {
  const g = new THREE.Group();
  const ironTmp = new THREE.Group();
  const grayTmp = new THREE.Group();

  addBox(1.85, 0.16, 1.55, m.darkIron, 0, 0, 0, ironTmp);
  addBox(0.18, 0.85, 1.15, m.darkIron, -0.52, 0.16, 0, ironTmp);
  addBox(0.18, 0.85, 1.15, m.darkIron, 0.52, 0.16, 0, ironTmp);
  for (const sx of [-0.82, 0.82]) {
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.34, 12), m.darkIron);
    head.rotation.z = Math.PI / 2;
    head.position.set(sx, 0.62, -0.08);
    ironTmp.add(head);
  }

  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.86, 14), m.forecastleGray);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, 0.62, -0.08);
  const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.72, 12), m.forecastleGray);
  motor.rotation.z = Math.PI / 2;
  motor.position.set(-0.2, 0.52, 0.46);
  grayTmp.add(drum, motor);
  addBox(0.52, 0.68, 0.54, m.forecastleGray, 0.38, 0.16, 0.42, grayTmp);

  g.add(collapseGroupToSingleMesh(ironTmp, m.darkIron), collapseGroupToSingleMesh(grayTmp, m.forecastleGray));
  return g;
}

/** Builds a curved swan-neck spar-deck floodlight pole (Sheet 2 `crop_crane_profile.jpg`). */
function buildSwanNeckFloodlight(inwardSign: number, m: any, lightMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const poleTmp = new THREE.Group();
  const poleH = 2.85;
  poleTmp.add(strutBetween(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, poleH, 0), 0.055, 0.045, m.cabinWhite, 7));

  const curvePts = [
    new THREE.Vector3(0, poleH, 0),
    new THREE.Vector3(inwardSign * 0.12, poleH + 0.32, 0),
    new THREE.Vector3(inwardSign * 0.36, poleH + 0.42, 0),
    new THREE.Vector3(inwardSign * 0.54, poleH + 0.26, 0),
  ];
  for (let i = 0; i < curvePts.length - 1; i++) {
    poleTmp.add(strutBetween(curvePts[i], curvePts[i + 1], 0.038, 0.034, m.cabinWhite, 6));
  }
  const hood = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.28, 12), m.cabinWhite);
  hood.position.set(inwardSign * 0.56, poleH + 0.16, 0);
  hood.rotation.z = inwardSign * 0.42;
  poleTmp.add(hood);

  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), lightMat);
  bulb.position.set(inwardSign * 0.6, poleH + 0.08, 0);
  g.add(collapseGroupToSingleMesh(poleTmp, m.cabinWhite), bulb);
  return g;
}

/**
 * Builds the photo-verified white low-profile 25-hp electric travelling bridge hatch crane
 * parked on the spar-deck rails with bold "WILFRED SYKES" girder lettering (`zoom_3024_boom_crane.jpg`).
 */
function buildTravellingHatchCrane(B: number, deckY: number, zCenter: number, m: any): THREE.Group {
  const crane = new THREE.Group();
  crane.name = 'TravellingHatchCrane';
  const railX = 7.45 * (B / 21.34);

  const ironTmp = new THREE.Group();
  const whiteTmp = new THREE.Group();
  const glassTmp = new THREE.Group();

  for (const side of [-1, 1]) {
    const lx = side * railX;
    addBox(0.58, 0.34, 4.2, m.darkIron, lx, deckY + 0.08, zCenter, ironTmp);
    for (const wz of [-1.55, -0.75, 0.75, 1.55]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.18, 12), m.darkIron);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(lx, deckY + 0.22, zCenter + wz);
      ironTmp.add(wheel);
    }
    addBox(0.96, 1.32, 3.65, m.cabinWhite, lx, deckY + 0.42, zCenter, whiteTmp);
    for (const wz of [-0.88, 0.72]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.4, 0.38), m.glassDark);
      win.position.set(lx, deckY + 1.16, zCenter + wz);
      glassTmp.add(win);
    }
    // Cable reel drum on outboard side of crane leg (`zoom_3024_boom_crane.jpg`)
    const reel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.22, 16), m.cabinWhite);
    reel.rotation.z = Math.PI / 2;
    reel.position.set(lx + side * 0.56, deckY + 0.92, zCenter - 1.15);
    whiteTmp.add(reel);
  }

  // Twin white cambered steel box-girder bridge beams spanning cleanly above all hatches
  const girderSpan = railX * 2 + 0.85;
  for (const gz of [-0.84, 0.84]) {
    addBox(girderSpan, 0.68, 0.4, m.cabinWhite, 0, deckY + 1.54, zCenter + gz, whiteTmp);
  }
  // Perforated open-mesh steel bar grating center walkway, electric hoist motor & twin trolleys
  const craneWalk = new THREE.Mesh(
    applyWorldTriplanarUVs(new THREE.BoxGeometry(girderSpan - 1.2, 0.05, 1.3), 1.6, 0, deckY + 2.14, zCenter),
    m.walkwayGrating || m.darkIron,
  );
  craneWalk.position.set(0, deckY + 2.14, zCenter);
  crane.add(craneWalk);
  addBox(1.75, 0.52, 1.35, m.cabinWhite, 0, deckY + 1.66, zCenter, whiteTmp);
  for (const hx of [-3.6, 3.6]) {
    addBox(0.98, 0.42, 1.85, m.darkIron, hx, deckY + 1.62, zCenter, ironTmp);
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.85, 6), m.darkIron);
    chain.position.set(hx, deckY + 1.18, zCenter);
    ironTmp.add(chain);
    const hook = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.04, 6, 10, Math.PI * 1.4), m.safetyOrange);
    hook.position.set(hx, deckY + 0.76, zCenter);
    crane.add(hook);
  }
  // Top safety handrail across gantry bridge
  addBox(girderSpan - 0.3, 0.04, 0.04, m.cabinWhite, 0, deckY + 2.82, zCenter - 0.9, whiteTmp);
  addBox(girderSpan - 0.3, 0.04, 0.04, m.cabinWhite, 0, deckY + 2.82, zCenter + 0.9, whiteTmp);
  for (let x = -railX; x <= railX + 0.01; x += railX * 0.5) {
    addBox(0.04, 0.62, 0.04, m.cabinWhite, x, deckY + 2.2, zCenter - 0.9, whiteTmp);
    addBox(0.04, 0.62, 0.04, m.cabinWhite, x, deckY + 2.2, zCenter + 0.9, whiteTmp);
  }

  crane.add(
    collapseGroupToSingleMesh(ironTmp, m.darkIron),
    collapseGroupToSingleMesh(whiteTmp, m.cabinWhite),
    collapseGroupToSingleMesh(glassTmp, m.glassDark),
  );

  // Bold black "WILFRED SYKES" painted on forward & aft faces of the white crane girder (`zoom_3024_boom_crane.jpg`)
  const girderNameMat = makeShipNameMaterial('WILFRED   SYKES', '#191c20', 12);
  if (girderNameMat) {
    const fwdSign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.52), girderNameMat);
    fwdSign.position.set(1.8, deckY + 1.88, zCenter - 1.06);
    fwdSign.rotation.y = Math.PI;
    const aftSign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 0.52), girderNameMat);
    aftSign.position.set(-1.8, deckY + 1.88, zCenter + 1.06);
    crane.add(fwdSign, aftSign);
  }
  return crane;
}

/**
 * Builds the modern aft rescue/liferaft station (`zoom_bn_aerial_stern.jpg`):
 * single-arm white slewing davit crane, twin white inflatable liferaft canisters on cradles,
 * and starboard rigid rescue boat (replacing the removed 1949 open oar lifeboats).
 */
function buildModernAftLifesavingStation(sideSign: number, m: any): THREE.Group {
  const g = new THREE.Group();
  const whiteTmp = new THREE.Group();
  const ironTmp = new THREE.Group();

  // Single-arm white slewing davit crane (`zoom_bn_aerial_stern.jpg`)
  const colBot = new THREE.Vector3(-sideSign * 0.25, 0, -1.6);
  const colMid = new THREE.Vector3(-sideSign * 0.25, 2.35, -1.6);
  const jibTip = new THREE.Vector3(sideSign * 0.75, 2.95, -1.6);
  whiteTmp.add(
    strutBetween(colBot, colMid, 0.14, 0.16, m.cabinWhite, 8),
    strutBetween(colMid, jibTip, 0.1, 0.13, m.cabinWhite, 8),
  );
  ironTmp.add(strutBetween(jibTip, new THREE.Vector3(sideSign * 0.75, 1.55, -1.6), 0.02, 0.02, m.darkIron, 5));

  // Twin white cylindrical SOLAS inflatable liferaft canisters on steel deck cradles
  for (const rz of [-2.85, 2.15]) {
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.38, 14), m.cabinWhite);
    can.rotation.x = Math.PI / 2;
    can.position.set(sideSign * 0.2, 0.62, rz);
    whiteTmp.add(can);
    addBox(0.72, 0.24, 1.1, m.darkIron, sideSign * 0.2, 0.04, rz, ironTmp);
  }

  // Rigid rescue skiff stowed in chocks on starboard poop wing (`zoom_bn_aerial_stern.jpg`)
  if (sideSign > 0) {
    const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.62, 4.1, 12), m.forecastleGray);
    hull.rotation.x = Math.PI / 2;
    hull.scale.set(1.0, 0.58, 1.0);
    hull.position.set(0.15, 0.68, 0.15);
    g.add(hull);
    addBox(1.15, 0.35, 0.18, m.cabinWhite, 0.15, 0, -1.05, whiteTmp);
    addBox(1.15, 0.35, 0.18, m.cabinWhite, 0.15, 0, 1.35, whiteTmp);
  }

  g.add(collapseGroupToSingleMesh(whiteTmp, m.cabinWhite), collapseGroupToSingleMesh(ironTmp, m.darkIron));
  return g;
}

/**
 * Builds the photo-verified streamlined funnel in current Central Marine Logistics livery
 * (`zoom_bn_stern_stack_tower.jpg` & `zoom_bn_aerial_stern.jpg`):
 *   - Brushed metallic silver-aluminum streamlined teardrop casing
 *   - Dark navy-blue lower skirt (`0..22%`) and rounded top band (`79..100%`)
 *   - Top black iron safety cage & twin heavy angled black cylindrical exhaust pipes
 */
function buildStreamlinedFunnelModern(m: any): THREE.Group {
  const stack = new THREE.Group();
  stack.name = 'StreamlinedFunnel';

  const H = 4.55;
  const segs = 40;
  const seamBaseEnd = 0.23;
  const seamTopStart = 0.79;

  const bands = [
    { u: 0, zone: 'navy' },
    { u: seamBaseEnd, zone: 'navy' },
    { u: seamBaseEnd, zone: 'silver' },
    { u: 0.45, zone: 'silver' },
    { u: 0.62, zone: 'silver' },
    { u: seamTopStart, zone: 'silver' },
    { u: seamTopStart, zone: 'navy' },
    { u: 0.92, zone: 'navy' },
    { u: 1.0, zone: 'navy' },
  ];

  const cSilver = new THREE.Color(m.stackSilver.color);
  const cNavy = new THREE.Color(m.stackNavy.color);
  const cSoot = new THREE.Color('#1d2024');

  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const stride = segs + 1;
  const tmpStackC = new THREE.Color();

  const evalStackPt = (u: number, theta: number): [number, number, number] => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta); // +1 = forward (-Z), -1 = aft (+Z)
    const halfW = lerp(2.12, 1.72, u);
    const zFore = -3.45 + u * 1.32;
    const zAft = 3.35 + u * 0.48;
    const zMid = (zFore + zAft) * 0.5;
    const halfL = (zAft - zFore) * 0.5;
    const widthTaper = sinT < 0 ? 1 - 0.28 * Math.pow(-sinT, 1.35) : 1 - 0.04 * Math.pow(sinT, 2);
    const x = cosT * halfW * widthTaper;
    const z = zMid - sinT * halfL;
    const browBump = 0.26 * smooth((sinT - 0.15) / 0.72) * smooth((u - 0.62) / 0.38);
    const y = u * H + browBump;
    return [x, y, z];
  };

  const wStack = m._weathering ?? 0.72;
  for (let r = 0; r < bands.length; r++) {
    const { u, zone } = bands[r];
    const c = zone === 'silver' ? cSilver : cNavy;
    for (let j = 0; j <= segs; j++) {
      const uWrap = j / segs;
      const theta = uWrap * Math.PI * 2;
      const [x, y, z] = evalStackPt(u, theta);
      pos.push(x, y, z);
      tmpStackC.copy(c);
      // Authentic diesel exhaust soot shading drifting aft near upper casing (`zoom_bn_stern_stack_tower.jpg`)
      const aftBias = 0.65 + 0.35 * clamp01(-Math.sin(theta));
      const sootT = smooth((u - 0.58) / 0.42) * aftBias * wStack * 0.34;
      tmpStackC.lerp(cSoot, sootT);
      col.push(tmpStackC.r, tmpStackC.g, tmpStackC.b);
      uv.push(uWrap * 2.0, u);
    }
  }

  for (let r = 0; r < bands.length - 1; r++) {
    if (Math.abs(bands[r].u - bands[r + 1].u) < 1e-5) continue;
    for (let j = 0; j < segs; j++) {
      const a = r * stride + j;
      const b = a + 1;
      const c = (r + 1) * stride + j;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }

  const stackMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.48,
    map: m._pbr ? m._pbr.stack.albedo : null,
    normalMap: m._pbr ? m._pbr.stack.normal : null,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: m._pbr ? m._pbr.stack.roughness : null,
  });
  const stackGeo = new THREE.BufferGeometry();
  stackGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  stackGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  stackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  stackGeo.setIndex(idx);
  stackGeo.computeVertexNormals();
  stack.add(new THREE.Mesh(stackGeo, stackMat));

  const topPts: Array<[number, number]> = [];
  for (let j = 0; j < segs; j++) {
    const theta = (j / segs) * Math.PI * 2;
    const [x, , z] = evalStackPt(0.98, theta);
    topPts.push([x * 0.96, -z * 0.96]);
  }
  stack.add(extrudePlan(ringToShape(topPts), 0.16, H - 0.06, m.bootBlack, 16));

  // Twin thick black cylindrical exhaust pipes angled aft + top black pipe cage (`zoom_bn_stern_stack_tower.jpg`)
  const ironTmp = new THREE.Group();
  for (const sx of [-0.72, 0.72]) {
    const p0 = new THREE.Vector3(sx, H - 0.15, 0.25);
    const p1 = new THREE.Vector3(sx, H + 1.05, 0.52);
    const p2 = new THREE.Vector3(sx * 1.04, H + 1.62, 0.88);
    ironTmp.add(
      strutBetween(p0, p1, 0.4, 0.42, m.bootBlack, 16),
      strutBetween(p1, p2, 0.39, 0.4, m.bootBlack, 16),
    );
  }
  // Top black safety rail cage around the twin exhaust uptakes
  const cagePts = [
    new THREE.Vector3(-1.32, H + 0.05, -1.05),
    new THREE.Vector3(1.32, H + 0.05, -1.05),
    new THREE.Vector3(1.32, H + 0.05, 1.45),
    new THREE.Vector3(-1.32, H + 0.05, 1.45),
    new THREE.Vector3(-1.32, H + 0.05, -1.05),
  ];
  stack.add(collapseGroupToSingleMesh(ironTmp, m.bootBlack));
  stack.add(buildPipeRailing(cagePts, 0.78, 2, 1.3, m.bootBlack));

  return stack;
}

/**
 * Builds the complete photo-verified 1975 Fraser Shipyards aft self-unloader system
 * (`zoom_3024_aft_tower.jpg`, `zoom_3024_boom_crane.jpg`, `zoom_bn_broadside_profile.jpg`,
 * `zoom_bn_boom_full.jpg`, `zoom_bn_stern_stack_tower.jpg`, `zoom_bn_aerial_stern.jpg`):
 *   1. Forward 1-story white poop/loop-belt lower trunk house (`z = +57.8 m .. +71.6 m`)
 *   2. Vertical white ribbed steel loop-belt elevator tower (`z = +65.4 m .. +73.1 m`) with
 *      exterior inclined stairways, sloped trapezoidal forward hopper enclosure, pearl-gray
 *      banded cantilevered operator/transfer gallery, and upper machinery penthouse
 *   3. Top-mounted articulated single white hydraulic luffing cylinder + chrome piston rod +
 *      4-sheave crosshead + 4 parallel wire-rope luffing pendants
 *   4. Articulated 250'-0" (`76.20 m`) white A-section / trapezoidal steel lattice discharge boom
 *      with 18 structural truss bays, internal black trough conveyor belt, idler rollers, catwalks,
 *      under-boom V-strut deck stowage leg, spar-deck saddle cradle, and exposed head pulley drum
 */
function buildSelfUnloaderSystem(L: number, B: number, poopDeckY: number, boatDeckY: number, evalSt: (z: number) => any, camberM: number, detailTier: number, m: any): any {
  const scaleL = L / 206.65;
  const scaleB = B / 21.34;

  const root = new THREE.Group();
  root.name = 'SelfUnloaderSystem';

  const whiteTmp = new THREE.Group();
  const grayTmp = new THREE.Group();
  const ironTmp = new THREE.Group();
  const deckTmp = new THREE.Group();
  const navyTmp = new THREE.Group();

  // --------------------------------------------------------------------------
  // A. Forward 1-Story White Poop / Loop-Belt Lower Trunk House (+57.8 m .. +71.6 m)
  // --------------------------------------------------------------------------
  const trunkFrontZ = 57.8 * scaleL;
  const trunkAftZ = 71.65 * scaleL;
  const trunkLen = trunkAftZ - trunkFrontZ;
  const trunkMidZ = (trunkFrontZ + trunkAftZ) * 0.5;
  const trunkW = 15.2 * scaleB;
  const stTrunkFront = evalSt(trunkFrontZ);
  const trunkBotY = stTrunkFront.ySheer - 0.16;
  const trunkH = poopDeckY - trunkBotY;

  addBox(trunkW, trunkH, trunkLen, m.cabinWhite, 0, trunkBotY, trunkMidZ, whiteTmp);
  addBox(trunkW + 0.24, 0.12, trunkLen + 0.16, m.cabinWhite, 0, poopDeckY - 0.08, trunkMidZ, whiteTmp);
  addBox(trunkW + 0.12, 0.05, trunkLen + 0.08, m.deckOxide, 0, poopDeckY + 0.04, trunkMidZ, deckTmp);

  if (detailTier === 0) {
    // Vertical exterior stiffener ribs along white trunk walls (`zoom_3024_aft_tower.jpg`)
    for (let k = 0; k <= 8; k++) {
      const rz = lerp(trunkFrontZ + 0.5, trunkAftZ - 0.8, k / 8);
      for (const sd of [-1, 1]) {
        addBox(0.1, trunkH - 0.12, 0.12, m.cabinWhite, sd * (trunkW * 0.5 + 0.04), trunkBotY + 0.06, rz, whiteTmp);
      }
    }
    // Front bulkhead dark access hatches & twin orange life rings (`zoom_bn_boom_full.jpg`)
    for (const sd of [-1, 1]) {
      addBox(0.95, 0.68, 0.08, m.darkIron, sd * 4.4 * scaleB, trunkBotY + 1.45, trunkFrontZ - 0.03, ironTmp);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 8, 16), m.safetyOrange);
      ring.position.set(sd * 3.15 * scaleB, trunkBotY + 1.62, trunkFrontZ - 0.07);
      root.add(ring);

      // Side life rings (`zoom_3024_aft_tower.jpg`)
      const sRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 8, 16), m.safetyOrange);
      sRing.rotation.y = Math.PI / 2;
      sRing.position.set(sd * (trunkW * 0.5 + 0.08), trunkBotY + 1.65, trunkMidZ - 1.2);
      root.add(sRing);

      // Companionway stairs from spar deck up to forward corners of loop-belt trunk roof
      const sBot = new THREE.Vector3(sd * (trunkW * 0.5 - 0.65), stTrunkFront.ySheer - 0.02, trunkFrontZ - 1.85);
      const sTop = new THREE.Vector3(sd * (trunkW * 0.5 - 0.65), poopDeckY + 0.06, trunkFrontZ + 0.08);
      root.add(buildStairway(sBot, sTop, 0.72, 9, m.cabinWhite));
    }

    // 3-bar white pipe railing around forward loop-belt trunk roof (`zoom_3024_aft_tower.jpg` & `zoom_bn_boom_full.jpg`)
    const hwT = trunkW * 0.5 - 0.1;
    const ryT = poopDeckY + 0.08;
    root.add(
      buildPipeRailing(
        [
          new THREE.Vector3(-hwT, ryT, trunkAftZ - 0.2),
          new THREE.Vector3(-hwT, ryT, trunkFrontZ + 0.1),
          new THREE.Vector3(-(hwT - 1.25), ryT, trunkFrontZ + 0.1),
        ],
        1.02,
        3,
        2.1,
        m.cabinWhite,
      ),
      buildPipeRailing(
        [
          new THREE.Vector3(hwT - 1.25, ryT, trunkFrontZ + 0.1),
          new THREE.Vector3(hwT, ryT, trunkFrontZ + 0.1),
          new THREE.Vector3(hwT, ryT, trunkAftZ - 0.2),
        ],
        1.02,
        3,
        2.1,
        m.cabinWhite,
      ),
      buildPipeRailing(
        [
          new THREE.Vector3(-(hwT - 1.45), ryT, trunkFrontZ + 0.1),
          new THREE.Vector3(-2.35, ryT, trunkFrontZ + 0.1),
        ],
        1.02,
        3,
        1.9,
        m.cabinWhite,
      ),
      buildPipeRailing(
        [
          new THREE.Vector3(2.35, ryT, trunkFrontZ + 0.1),
          new THREE.Vector3(hwT - 1.45, ryT, trunkFrontZ + 0.1),
        ],
        1.02,
        3,
        1.9,
        m.cabinWhite,
      ),
    );
  }

  // --------------------------------------------------------------------------
  // B. Vertical White Loop-Belt Elevator Casing & Cantilevered Gray-Banded Tower
  //    Height calibrated directly to `zoom_bn_stern_stack_tower.jpg` & `zoom_bn_broadside_profile.jpg`:
  //    gray cantilevered gallery band sits dead level with the top of the streamlined funnel!
  // --------------------------------------------------------------------------
  const twFrontZ = 65.4 * scaleL;
  const twAftZ = 71.9 * scaleL;
  const twMidZ = (twFrontZ + twAftZ) * 0.5;
  const twLen = twAftZ - twFrontZ;
  const twW = 4.95 * scaleB;
  const galBotY = poopDeckY + 6.72;

  // Main vertical ribbed loop-belt elevator shaft (narrower core so gallery overhangs port & stbd!)
  addBox(twW, galBotY - poopDeckY, twLen, m.cabinWhite, 0, poopDeckY, twMidZ, whiteTmp);

  // Sloped white trapezoidal forward transfer-chute enclosure under cantilevered gallery (`zoom_3024_aft_tower.jpg`)
  const chuteShape = new THREE.Shape();
  const chTopZ = 61.65 * scaleL;
  const chBotFrontZ = 63.05 * scaleL;
  const chBackZ = twFrontZ + 0.35;
  const chBotY = poopDeckY + 3.95;
  chuteShape.moveTo(chTopZ, galBotY);
  chuteShape.lineTo(chBackZ, galBotY);
  chuteShape.lineTo(chBackZ, chBotY);
  chuteShape.lineTo(chBotFrontZ, chBotY);
  chuteShape.closePath();
  const chuteGeo = new THREE.ExtrudeGeometry(chuteShape, { depth: twW * 0.96, bevelEnabled: false });
  chuteGeo.rotateY(-Math.PI / 2);
  chuteGeo.translate(twW * 0.48, 0, 0);
  chuteGeo.computeVertexNormals();
  whiteTmp.add(new THREE.Mesh(chuteGeo, m.cabinWhite));

  // Lower transfer hopper, slewing turntable pedestal & machinery housing at boom heel (`z = +63.8 m`)
  const pivotZ = 63.8 * scaleL;
  const pivotY = poopDeckY + 0.78;
  const slewRing = new THREE.Mesh(new THREE.CylinderGeometry(1.95, 2.15, 0.68, 20), m.forecastleGray);
  slewRing.position.set(0, poopDeckY + 0.36, pivotZ);
  grayTmp.add(slewRing);
  // Framed transfer chute & side machinery boxes (`zoom_3024_aft_tower.jpg`)
  grayTmp.add(
    strutBetween(
      new THREE.Vector3(0, chBotY + 0.15, 64.0 * scaleL),
      new THREE.Vector3(0, pivotY + 0.75, pivotZ),
      0.88,
      1.05,
      m.texasGray,
      10,
    ),
  );
  for (const sd of [-1, 1]) {
    addBox(0.85, 1.15, 1.85, m.forecastleGray, sd * 1.65 * scaleB, poopDeckY + 0.55, pivotZ + 0.35, grayTmp);
  }

  // Cantilevered Upper Operator / Transfer Gallery (`zoom_bn_stern_stack_tower.jpg`: overhangs port, stbd & forward!)
  const galFrontZ = 61.35 * scaleL;
  const galAftZ = 72.65 * scaleL;
  const galMidZ = (galFrontZ + galAftZ) * 0.5;
  const galLen = galAftZ - galFrontZ;
  const galW = 8.05 * scaleB;
  addBox(galW - 0.16, 0.2, galLen - 0.16, m.cabinWhite, 0, galBotY, galMidZ, whiteTmp);
  addBox(galW, 0.98, galLen, m.texasGray, 0, galBotY + 0.2, galMidZ, grayTmp);
  addBox(galW + 0.16, 0.24, galLen + 0.16, m.cabinWhite, 0, galBotY + 1.18, galMidZ, whiteTmp);
  addBox(galW + 0.06, 0.06, galLen + 0.06, m.trimNavy, 0, galBotY + 0.16, galMidZ, navyTmp);

  // Upper stepped white ribbed machinery penthouse (`y = galBotY + 1.42 .. + 2.92`)
  const pentY = galBotY + 1.42;
  const pentFrontZ = 63.35 * scaleL;
  const pentAftZ = 71.85 * scaleL;
  const pentMidZ = (pentFrontZ + pentAftZ) * 0.5;
  const pentLen = pentAftZ - pentFrontZ;
  const pentW = 5.15 * scaleB;
  const pentH = 1.48;
  addBox(pentW, pentH, pentLen, m.cabinWhite, 0, pentY, pentMidZ, whiteTmp);

  // Sloped pyramidal white peak house & hydraulic luffing trunnion pedestal (`zoom_3024_aft_tower.jpg`)
  const peakBaseY = pentY + pentH;
  const peakZ = 66.35 * scaleL;
  const pyrGeo = new THREE.ConeGeometry(2.75 * scaleB, 1.15, 4);
  pyrGeo.rotateY(Math.PI * 0.25);
  pyrGeo.scale(1.0, 1.0, 1.25);
  pyrGeo.translate(0, peakBaseY + 0.57, peakZ + 0.55);
  whiteTmp.add(new THREE.Mesh(pyrGeo, m.cabinWhite));

  const trunnionY = peakBaseY + 1.32;
  const trunnionZ = 66.15 * scaleL;
  addBox(1.32, 0.85, 1.5, m.cabinWhite, 0, peakBaseY + 0.72, trunnionZ, whiteTmp);

  if (detailTier === 0) {
    // Diagonal white structural knee-braces supporting the overhanging port & stbd gallery wings (`zoom_bn_stern_stack_tower.jpg`!)
    for (const sd of [-1, 1]) {
      for (const kz of [twFrontZ + 0.6, twMidZ, twAftZ - 0.5]) {
        whiteTmp.add(
          strutBetween(
            new THREE.Vector3(sd * (twW * 0.5), galBotY - 1.85, kz),
            new THREE.Vector3(sd * (galW * 0.5 - 0.25), galBotY + 0.04, kz),
            0.095,
            0.11,
            m.cabinWhite,
            5,
          ),
        );
      }
    }

    // Vertical I-beam stiffening ribs on tower walls, sloped chute, and penthouse (`zoom_3024_aft_tower.jpg`)
    for (let k = 0; k <= 5; k++) {
      const rz = lerp(twFrontZ + 0.4, twAftZ - 0.4, k / 5);
      for (const sd of [-1, 1]) {
        addBox(0.12, galBotY - poopDeckY - 0.2, 0.12, m.cabinWhite, sd * (twW * 0.5 + 0.05), poopDeckY + 0.1, rz, whiteTmp);
      }
    }
    for (const rx of [-1.75, -0.88, 0, 0.88, 1.75]) {
      addBox(0.12, galBotY - poopDeckY - 0.2, 0.12, m.cabinWhite, rx * scaleB, poopDeckY + 0.1, twAftZ + 0.05, whiteTmp);
      whiteTmp.add(
        strutBetween(
          new THREE.Vector3(rx * scaleB, chBotY + 0.04, chBotFrontZ - 0.04),
          new THREE.Vector3(rx * scaleB, galBotY - 0.02, chTopZ - 0.04),
          0.065,
          0.065,
          m.cabinWhite,
          4,
        ),
      );
    }
    for (let k = 0; k <= 6; k++) {
      const rz = lerp(pentFrontZ + 0.35, pentAftZ - 0.35, k / 6);
      for (const sd of [-1, 1]) {
        addBox(0.09, pentH - 0.1, 0.09, m.cabinWhite, sd * (pentW * 0.5 + 0.04), pentY + 0.05, rz, whiteTmp);
      }
    }

    // Exterior inclined white stairways climbing port & starboard aft tower flanks from boat deck (`zoom_bn_aerial_stern.jpg`)
    for (const sd of [-1, 1]) {
      const st1Bot = new THREE.Vector3(sd * (twW * 0.5 + 0.52), boatDeckY + 0.2, twAftZ + 2.25);
      const st1Mid = new THREE.Vector3(sd * (twW * 0.5 + 0.52), poopDeckY + 4.85, twMidZ + 0.45);
      const st2Top = new THREE.Vector3(sd * (twW * 0.5 + 0.52), galBotY + 0.08, twAftZ - 0.25);
      root.add(
        buildStairway(st1Bot, st1Mid, 0.62, 9, m.cabinWhite),
        buildStairway(st1Mid, st2Top, 0.62, 7, m.cabinWhite),
      );
      addBox(0.78, 0.1, 1.05, m.cabinWhite, st1Mid.x, st1Mid.y - 0.08, st1Mid.z, whiteTmp);

      // Twin floodlight pods on forward corners of cantilevered gallery (`zoom_3024_aft_tower.jpg`)
      addBox(0.44, 0.26, 0.34, m.darkIron, sd * (galW * 0.5 - 0.45), galBotY + 1.44, galFrontZ - 0.12, ironTmp);
    }

    // Tall vertical dark-iron auxiliary exhaust riser on starboard-aft corner of tower (`zoom_bn_stern_stack_tower.jpg`)
    const auxX = twW * 0.5 + 0.28;
    const auxZ = twAftZ + 0.24;
    ironTmp.add(
      strutBetween(
        new THREE.Vector3(auxX, boatDeckY + 0.15, auxZ),
        new THREE.Vector3(auxX, pentY + pentH + 0.85, auxZ),
        0.16,
        0.17,
        m.darkIron,
        10,
      ),
      strutBetween(
        new THREE.Vector3(auxX, pentY + pentH + 0.82, auxZ),
        new THREE.Vector3(auxX + 0.14, pentY + pentH + 1.25, auxZ + 0.32),
        0.15,
        0.16,
        m.darkIron,
        10,
      ),
    );

    // Upper penthouse & peak safety railings, anemometer T-mast & white satcom dome (`zoom_3024_aft_tower.jpg`)
    const rTopY = peakBaseY + 0.04;
    const hwP = pentW * 0.5 - 0.08;
    root.add(
      buildPipeRailing(
        [
          new THREE.Vector3(-hwP, rTopY, pentFrontZ + 0.1),
          new THREE.Vector3(-hwP, rTopY, pentAftZ - 0.1),
          new THREE.Vector3(hwP, rTopY, pentAftZ - 0.1),
          new THREE.Vector3(hwP, rTopY, pentFrontZ + 0.1),
          new THREE.Vector3(-hwP, rTopY, pentFrontZ + 0.1),
        ],
        0.95,
        2,
        1.85,
        m.cabinWhite,
      ),
    );
    whiteTmp.add(
      strutBetween(
        new THREE.Vector3(0.45, peakBaseY + 1.2, peakZ + 1.35),
        new THREE.Vector3(0.45, peakBaseY + 3.35, peakZ + 1.35),
        0.04,
        0.05,
        m.cabinWhite,
        6,
      ),
      strutBetween(
        new THREE.Vector3(-0.35, peakBaseY + 1.2, trunnionZ),
        new THREE.Vector3(-0.35, peakBaseY + 2.55, trunnionZ),
        0.045,
        0.055,
        m.cabinWhite,
        6,
      ),
    );
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), m.cabinWhite);
    dome.position.set(-0.35, peakBaseY + 2.68, trunnionZ);
    whiteTmp.add(dome);
  }

  // --------------------------------------------------------------------------
  // C. Spar-Deck Boom Stowage Cradle Saddle (Aisle between Hatch #14 & Hatch #15, z = +27.47 m)
  // --------------------------------------------------------------------------
  const bailDist = 36.33 * scaleL; // 47.7% out from boom heel pivot (world z = 63.80 - 36.33 = +27.47 m)
  const restWorldZ = pivotZ - bailDist;
  const stRest = evalSt(restWorldZ);
  const ySparRest = stRest.ySheer - 0.04 + camberM * 0.88;
  const cradleTopH = 0.86;
  const vLegDrop = 2.12;

  if (detailTier <= 1) {
    // Sturdy white steel deck boom-rest pedestal in open aisle between Hatch #14 & Hatch #15
    for (const sd of [-1, 1]) {
      whiteTmp.add(
        strutBetween(
          new THREE.Vector3(sd * 1.45, ySparRest, restWorldZ),
          new THREE.Vector3(sd * 0.62, ySparRest + cradleTopH, restWorldZ),
          0.14,
          0.17,
          m.cabinWhite,
          6,
        ),
      );
    }
    addBox(1.55, 0.16, 0.62, m.cabinWhite, 0, ySparRest + cradleTopH - 0.08, restWorldZ, whiteTmp);
    addBox(1.42, 0.08, 0.48, m.darkIron, 0, ySparRest + cradleTopH + 0.08, restWorldZ, ironTmp);
  }

  root.add(
    collapseGroupToSingleMesh(whiteTmp, m.cabinWhite),
    collapseGroupToSingleMesh(grayTmp, m.texasGray),
    collapseGroupToSingleMesh(ironTmp, m.darkIron),
    collapseGroupToSingleMesh(deckTmp, m.deckOxide),
    collapseGroupToSingleMesh(navyTmp, m.trimNavy),
  );

  // --------------------------------------------------------------------------
  // D. Articulated 250'-0" (76.20 m) White Lattice Discharge Boom (`boomPivot`)
  // --------------------------------------------------------------------------
  const boomPivot = new THREE.Group();
  boomPivot.name = 'DischargeBoomPivot';
  boomPivot.position.set(0, pivotY, pivotZ);
  boomPivot.rotation.order = 'YXZ';
  root.add(boomPivot);

  const boomLen = 76.2 * scaleL; // Exact 250'-0" self-unloading discharge boom!
  const trussLen = 74.55 * scaleL;
  const nBays = detailTier === 2 ? 9 : 18;
  const bayLen = trussLen / nBays;
  const botHW = 1.82 * scaleB;
  const topHW = 0.54 * scaleB;

  const boomWhiteTmp = new THREE.Group();
  const boomIronTmp = new THREE.Group();
  const boomBeltTmp = new THREE.Group();

  const evalTrussTopH = (u: number): number => {
    // u in [0 .. 1] from heel (0) to head nose (1): matches `zoom_3024_boom_crane.jpg` & `zoom_bn_boom_full.jpg`
    if (u < 0.095) return lerp(0.88, 3.86, u / 0.095);
    if (u <= 0.84) return lerp(3.86, 3.46, (u - 0.095) / 0.745);
    return lerp(3.46, 0.62, (u - 0.84) / 0.16);
  };

  // Longitudinal lower chords, upper spine chords, sloped side posts, N-truss diagonals & cross frames
  for (let i = 0; i < nBays; i++) {
    const u0 = i / nBays;
    const u1 = (i + 1) / nBays;
    const z0 = -i * bayLen;
    const z1 = -(i + 1) * bayLen;
    const h0 = evalTrussTopH(u0);
    const h1 = evalTrussTopH(u1);

    for (const sd of [-1, 1]) {
      const b0 = new THREE.Vector3(sd * botHW, 0, z0);
      const b1 = new THREE.Vector3(sd * botHW, 0, z1);
      const t0 = new THREE.Vector3(sd * topHW, h0, z0);
      const t1 = new THREE.Vector3(sd * topHW, h1, z1);

      // Heavy bottom & top chords
      boomWhiteTmp.add(
        strutBetween(b0, b1, 0.125, 0.125, m.cabinWhite, 6),
        strutBetween(t0, t1, 0.115, 0.115, m.cabinWhite, 6),
        strutBetween(b0, t0, 0.088, 0.088, m.cabinWhite, 5),
      );
      // Double-panel Warren/N-truss diagonal web members (`zoom_3024_boom_crane.jpg`)
      const bMid = b0.clone().lerp(b1, 0.5);
      boomWhiteTmp.add(
        strutBetween(t0, bMid, 0.072, 0.072, m.cabinWhite, 5),
        strutBetween(bMid, t1, 0.072, 0.072, m.cabinWhite, 5),
      );
      if (detailTier === 0) {
        const tMid = t0.clone().lerp(t1, 0.5);
        boomWhiteTmp.add(strutBetween(bMid, tMid, 0.055, 0.055, m.cabinWhite, 4));
      }
    }

    // Transverse floor cross-beam & top-chord tie strut
    boomWhiteTmp.add(
      strutBetween(new THREE.Vector3(-botHW, 0, z0), new THREE.Vector3(botHW, 0, z0), 0.09, 0.09, m.cabinWhite, 5),
      strutBetween(new THREE.Vector3(-topHW, h0, z0), new THREE.Vector3(topHW, h0, z0), 0.075, 0.075, m.cabinWhite, 5),
    );
    if (detailTier === 0) {
      // Top-plan diagonal X-wind-bracing
      boomWhiteTmp.add(
        strutBetween(
          new THREE.Vector3(-topHW, h0, z0),
          new THREE.Vector3(topHW, h1, z1),
          0.048,
          0.048,
          m.cabinWhite,
          4,
        ),
      );
    }
  }
  // Closing head portal frame at z = -trussLen
  const hEnd = evalTrussTopH(1.0);
  for (const sd of [-1, 1]) {
    boomWhiteTmp.add(
      strutBetween(
        new THREE.Vector3(sd * botHW, 0, -trussLen),
        new THREE.Vector3(sd * topHW, hEnd, -trussLen),
        0.09,
        0.09,
        m.cabinWhite,
        5,
      ),
    );
  }
  boomWhiteTmp.add(
    strutBetween(new THREE.Vector3(-botHW, 0, -trussLen), new THREE.Vector3(botHW, 0, -trussLen), 0.1, 0.1, m.cabinWhite, 5),
    strutBetween(new THREE.Vector3(-topHW, hEnd, -trussLen), new THREE.Vector3(topHW, hEnd, -trussLen), 0.085, 0.085, m.cabinWhite, 5),
  );

  // Under-boom white V-strut stowage leg attached permanently beneath mid-boom (`zoom_bn_boom_full.jpg`!)
  const zBailLocal = -bailDist;
  for (const sd of [-1, 1]) {
    boomWhiteTmp.add(
      strutBetween(
        new THREE.Vector3(sd * botHW, -0.02, zBailLocal),
        new THREE.Vector3(sd * 0.56, -vLegDrop, zBailLocal),
        0.13,
        0.15,
        m.cabinWhite,
        6,
      ),
      strutBetween(
        new THREE.Vector3(sd * botHW, -0.02, zBailLocal + 2.6),
        new THREE.Vector3(sd * 0.56, -vLegDrop + 0.12, zBailLocal),
        0.085,
        0.085,
        m.cabinWhite,
        5,
      ),
      strutBetween(
        new THREE.Vector3(sd * botHW, -0.02, zBailLocal - 2.6),
        new THREE.Vector3(sd * 0.56, -vLegDrop + 0.12, zBailLocal),
        0.085,
        0.085,
        m.cabinWhite,
        5,
      ),
    );
  }
  addBox(1.32, 0.14, 0.52, m.cabinWhite, 0, -vLegDrop, zBailLocal, boomWhiteTmp);

  // Top-chord white triangular rocker bail / luffing lug (`zoom_3024_boom_crane.jpg` & `zoom_bn_boom_full.jpg`)
  const hAtBail = evalTrussTopH(bailDist / trussLen);
  const bailLocalY = hAtBail + 0.68;
  for (const sd of [-1, 1]) {
    const lugShape = new THREE.Shape();
    lugShape.moveTo(zBailLocal + 2.1, hAtBail - 0.06);
    lugShape.lineTo(zBailLocal - 1.9, hAtBail - 0.06);
    lugShape.lineTo(zBailLocal + 0.15, bailLocalY + 0.22);
    lugShape.closePath();
    const lugGeo = new THREE.ExtrudeGeometry(lugShape, { depth: 0.12, bevelEnabled: false });
    lugGeo.rotateY(-Math.PI / 2);
    lugGeo.translate(sd * (topHW + 0.06) + 0.06, 0, 0);
    lugGeo.computeVertexNormals();
    boomWhiteTmp.add(new THREE.Mesh(lugGeo, m.cabinWhite));
  }
  addBox(topHW * 2 + 0.65, 0.22, 0.34, m.cabinWhite, 0, bailLocalY - 0.1, zBailLocal + 0.15, boomWhiteTmp);

  // Head pulley carriage, perforated bar-grating side catwalks & exposed black rubber conveyor belt
  const headDrumZ = -boomLen + 0.65;
  const boomGratingTmp = new THREE.Group();
  for (const sd of [-1, 1]) {
    addBox(0.24, 0.42, 2.35, m.cabinWhite, sd * (botHW * 0.78), 0.1, -boomLen + 1.45, boomWhiteTmp);
    // Open-mesh perforated steel bar grating catwalks along port & stbd sides of boom
    addBox(0.48, 0.04, trussLen - 1.5, m.walkwayGrating || m.darkIron, sd * (botHW - 0.26), 0.09, -trussLen * 0.5, boomGratingTmp);
  }
  boomPivot.add(collapseGroupToSingleMesh(boomGratingTmp, m.walkwayGrating || m.darkIron, 1.6));

  // Continuous black rubber trough conveyor belt + exposed head drum (`zoom_3024_boom_crane.jpg`)
  const beltW = 1.96 * scaleB;
  const beltLen = boomLen - 1.1;
  // Center bottom belt + port/starboard angled trough wings + lower return belt
  addBox(beltW * 0.52, 0.07, beltLen, m.beltBlack, 0, 0.48, -beltLen * 0.5 - 0.45, boomBeltTmp);
  addBox(beltW * 0.84, 0.05, beltLen - 0.8, m.beltBlack, 0, 0.18, -beltLen * 0.5 - 0.45, boomBeltTmp);
  for (const sd of [-1, 1]) {
    const wingGeo = applyWorldTriplanarUVs(new THREE.BoxGeometry(beltW * 0.28, 0.06, beltLen), 4.0);
    const wing = new THREE.Mesh(wingGeo, m.beltBlack);
    wing.position.set(sd * beltW * 0.36, 0.58, -beltLen * 0.5 - 0.45);
    wing.rotation.z = sd * 0.36;
    boomBeltTmp.add(wing);
  }
  const headDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, beltW * 0.96, 18), m.beltBlack);
  headDrum.rotation.z = Math.PI / 2;
  headDrum.position.set(0, 0.48, headDrumZ);
  boomBeltTmp.add(headDrum);

  // Heel receiving hopper skirtboards (`z = -0.5 .. -4.8 m`)
  addBox(beltW * 0.95, 0.92, 4.2, m.darkIron, 0, 0.55, -2.5, boomIronTmp);

  if (detailTier === 0) {
    // Visible troughing idler roller sets every 1.45 m along the belt (`zoom_3024_boom_crane.jpg`)
    const nRollers = 48;
    for (let k = 0; k < nRollers; k++) {
      const rz = lerp(-3.5, headDrumZ + 1.1, k / (nRollers - 1));
      const rMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, beltW * 0.96, 8), m.darkIron);
      rMesh.rotation.z = Math.PI / 2;
      rMesh.position.set(0, 0.41, rz);
      boomIronTmp.add(rMesh);
    }

    // Orange safety guard bar across front of exposed head drum + tip work platform railings (`zoom_3024_boom_crane.jpg`)
    const guardBar = new THREE.Mesh(new THREE.BoxGeometry(beltW * 0.92, 0.16, 0.1), m.safetyOrange);
    guardBar.position.set(0, 0.36, headDrumZ - 0.55);
    boomPivot.add(guardBar);

    for (const sd of [-1, 1]) {
      // Side catwalk handrails + cantilevered tip maintenance cages
      boomPivot.add(
        buildPipeRailing(
          [
            new THREE.Vector3(sd * (botHW + 0.04), 0.1, -1.8),
            new THREE.Vector3(sd * (botHW + 0.04), 0.1, -boomLen + 0.25),
            new THREE.Vector3(sd * (botHW - 0.58), 0.1, -boomLen + 0.25),
          ],
          0.96,
          2,
          3.1,
          m.cabinWhite,
        ),
      );
      // Tip underslung floodlight pods
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 0.22, 10), m.cabinWhite);
      pod.position.set(sd * (botHW + 0.22), 0.05, -boomLen + 0.55);
      boomWhiteTmp.add(pod);
    }

    // Red obstruction beacon at boom tip truss peak (`zoom_3024_boom_crane.jpg`)
    const tipPeakZ = -trussLen * 0.84;
    const tipPeakY = evalTrussTopH(0.84);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), m.navPort);
    beacon.position.set(0, tipPeakY + 0.28, tipPeakZ);
    boomPivot.add(beacon);
    boomWhiteTmp.add(
      strutBetween(
        new THREE.Vector3(0, tipPeakY, tipPeakZ),
        new THREE.Vector3(0, tipPeakY + 0.22, tipPeakZ),
        0.035,
        0.04,
        m.cabinWhite,
        5,
      ),
    );
  }

  boomPivot.add(
    collapseGroupToSingleMesh(boomWhiteTmp, m.cabinWhite),
    collapseGroupToSingleMesh(boomIronTmp, m.darkIron),
    collapseGroupToSingleMesh(boomBeltTmp, m.beltBlack),
  );

  // --------------------------------------------------------------------------
  // E. Dynamically Articulated Hydraulic Luffing Ram + Chrome Rod + 4 Pendant Cables
  // --------------------------------------------------------------------------
  const trunnionPos = new THREE.Vector3(0, trunnionY, trunnionZ);
  const stowedPitchRad = -Math.atan2(pivotY - (ySparRest + cradleTopH + vLegDrop), bailDist);

  const luffingGroup = new THREE.Group();
  luffingGroup.name = 'HydraulicLuffingRig';
  root.add(luffingGroup);

  const barrelLen = 5.65 * scaleL;
  const barrelMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.30, 0.34, barrelLen, 16), m.cabinWhite);
  const collarMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.36, 16), m.darkIron);
  const pistonMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.0, 14), m.chromeSteel);
  const crossheadGroup = new THREE.Group();
  addBox(2.05 * scaleB, 0.24, 0.42, m.cabinWhite, 0, 0, 0, crossheadGroup);
  addBox(1.85 * scaleB, 0.30, 0.26, m.darkIron, 0, 0, 0, crossheadGroup);

  const pendantMeshes: THREE.Mesh[] = [];
  const cableOffsets = [-0.78, -0.26, 0.26, 0.78].map((x) => x * scaleB);
  for (let i = 0; i < 4; i++) {
    const cMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 1.0, 6), m.bootBlack);
    pendantMeshes.push(cMesh);
    luffingGroup.add(cMesh);
  }
  luffingGroup.add(barrelMesh, collarMesh, pistonMesh, crossheadGroup);

  const bailLocalVec = new THREE.Vector3(0, bailLocalY, zBailLocal + 0.15);

  const setBoomPose = (slewDeg = 0, extraLuffDeg: number | null = null) => {
    const slewRad = (slewDeg * Math.PI) / 180;
    // Automatically lift boom slightly off deck cradle when swung outboard if extraLuffDeg omitted
    const autoLiftDeg = extraLuffDeg !== null ? extraLuffDeg : Math.min(1, Math.abs(slewDeg) / 6) * 6.5;
    const luffRad = (autoLiftDeg * Math.PI) / 180;

    boomPivot.rotation.set(stowedPitchRad + luffRad, -slewRad, 0, 'YXZ');

    // Compute exact ship-space position of the boom's top-chord luffing bail
    const bailShipPos = bailLocalVec.clone().applyEuler(boomPivot.rotation).add(boomPivot.position);
    const spanVec = bailShipPos.clone().sub(trunnionPos);
    const totalDist = Math.max(barrelLen + 1.5, spanVec.length());
    const dir = spanVec.clone().normalize();
    const qAim = new THREE.Quaternion().setFromUnitVectors(UP, dir);

    // Barrel extends from trunnionPos to trunnionPos + dir * barrelLen
    barrelMesh.position.copy(trunnionPos).addScaledVector(dir, barrelLen * 0.5);
    barrelMesh.quaternion.copy(qAim);

    collarMesh.position.copy(trunnionPos).addScaledVector(dir, barrelLen - 0.12);
    collarMesh.quaternion.copy(qAim);

    // Piston rod extension changes realistically as boom luffs up/down (`zoom_bn_boom_full.jpg` vs `zoom_3024_aft_tower.jpg`)
    const cableFixedLen = Math.max(4.0, (trunnionPos.distanceTo(
      bailLocalVec.clone().applyEuler(new THREE.Euler(stowedPitchRad, 0, 0, 'YXZ')).add(boomPivot.position),
    )) - (barrelLen + 2.75 * scaleL));
    const crossheadDist = clamp(totalDist - cableFixedLen, barrelLen + 0.65, barrelLen + 4.8 * scaleL);
    const pistonExposed = Math.max(0.4, crossheadDist - barrelLen + 0.6);

    pistonMesh.scale.set(1, pistonExposed, 1);
    pistonMesh.position.copy(trunnionPos).addScaledVector(dir, barrelLen - 0.6 + pistonExposed * 0.5);
    pistonMesh.quaternion.copy(qAim);

    const crossheadPos = trunnionPos.clone().addScaledVector(dir, crossheadDist);
    crossheadGroup.position.copy(crossheadPos);
    // Align crosshead horizontal bar perpendicular to `dir` and level with horizon
    const rightAxis = new THREE.Vector3().crossVectors(dir, UP);
    if (rightAxis.lengthSq() < 1e-5) rightAxis.set(1, 0, 0);
    rightAxis.normalize();
    const upPerp = new THREE.Vector3().crossVectors(rightAxis, dir).normalize();
    const rotMtx = new THREE.Matrix4().makeBasis(rightAxis, upPerp, dir);
    crossheadGroup.quaternion.setFromRotationMatrix(rotMtx);

    // Stretch all 4 parallel wire-rope pendants cleanly from crosshead sheaves to boom bail lug
    for (let i = 0; i < 4; i++) {
      const pStart = crossheadPos.clone().addScaledVector(rightAxis, cableOffsets[i]);
      const pEnd = bailShipPos.clone().addScaledVector(rightAxis, cableOffsets[i] * 0.42);
      const cVec = pEnd.clone().sub(pStart);
      const cLen = Math.max(0.1, cVec.length());
      const cm = pendantMeshes[i];
      cm.scale.set(1, cLen, 1);
      cm.position.copy(pStart).addScaledVector(cVec, 0.5);
      cm.quaternion.setFromUnitVectors(UP, cVec.normalize());
    }
  };

  setBoomPose(0, 0);

  return { group: root, boomPivot, setBoomPose };
}

/** Builds the 18'-6" (5.64 m) 4-bladed manganese-bronze propeller with skewed hydrofoil blades. */
function buildFourBladeBronzePropeller(diameter: number, m: any): THREE.Group {
  const g = new THREE.Group();
  g.name = 'Propeller';
  const R = diameter * 0.5;

  const tmp = new THREE.Group();
  const boss = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.56, 1.25, 18), m.bronze);
  boss.rotation.x = Math.PI / 2;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.85, 18), m.bronze);
  cap.rotation.x = Math.PI / 2;
  cap.position.z = 1.05;
  tmp.add(boss, cap);

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.22, 0.36);
  bladeShape.bezierCurveTo(-0.68, R * 0.45, -0.76, R * 0.86, -0.14, R);
  bladeShape.bezierCurveTo(0.32, R * 1.02, 0.68, R * 0.74, 0.48, R * 0.36);
  bladeShape.quadraticCurveTo(0.28, 0.32, -0.22, 0.36);

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 16,
  });
  bladeGeo.translate(0, 0, -0.0375);

  for (let i = 0; i < 4; i++) {
    const holder = new THREE.Group();
    holder.rotation.z = (i * Math.PI) / 2;
    const blade = new THREE.Mesh(bladeGeo, m.bronze);
    blade.rotation.y = 0.46;
    holder.add(blade);
    tmp.add(holder);
  }
  g.add(collapseGroupToSingleMesh(tmp, m.bronze));
  return g;
}

/** Builds the streamlined Goldschmidt Contraguide rudder (Sheet 7 & Sheet 10). */
function buildContraguideRudder(span: number, chord: number, m: any): THREE.Group {
  const pivot = new THREE.Group();
  pivot.name = 'ContraguideRudder';

  const foil = new THREE.Shape();
  const halfT = 0.24;
  foil.moveTo(0, -chord * 0.28);
  foil.bezierCurveTo(halfT, -chord * 0.24, halfT * 0.92, chord * 0.18, 0, chord * 0.72);
  foil.bezierCurveTo(-halfT * 0.92, chord * 0.18, -halfT, -chord * 0.24, 0, -chord * 0.28);

  const tmp = new THREE.Group();
  tmp.add(extrudePlan(foil, span, -span * 0.5, m.hullRed, 16));
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 10), m.hullRed);
  bulb.scale.set(0.85, 0.75, 2.6);
  bulb.position.set(0, 0.05, 0.15);
  const stock = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, span + 2.4, 12), m.hullRed);
  stock.position.y = 1.05;
  tmp.add(bulb, stock);
  pivot.add(collapseGroupToSingleMesh(tmp, m.hullRed));

  const draftMat = makeDraftMarksMaterial(['26', '25', '24']);
  if (draftMat) {
    for (const side of [-1, 1]) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 1.05), draftMat);
      dm.position.set(side * 0.23, span * 0.36, -chord * 0.42);
      dm.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      pivot.add(dm);
    }
  }
  return pivot;
}

// ============================================================================
// Canvas2D Typography & Insignia Helpers (Headless-Safe for Node / Browser)
// ============================================================================

function makeCanvasDecal(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 1024, h = 160): THREE.MeshBasicMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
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

function makeShipNameMaterial(text: string, fill = '#1e2022', letterSpacingPx = 10): THREE.MeshBasicMaterial | null {
  return makeCanvasDecal((g, w, h) => {
    g.fillStyle = fill;
    g.font = '700 80px "Helvetica Neue", Arial, sans-serif';
    g.textBaseline = 'middle';
    const chars = [...text];
    const widths = chars.map((ch) => g.measureText(ch).width);
    const total = widths.reduce((a, b) => a + b, 0) + letterSpacingPx * Math.max(0, chars.length - 1);
    let x = (w - total) * 0.5;
    for (let i = 0; i < chars.length; i++) {
      g.fillText(chars[i], x, h * 0.52);
      x += widths[i] + letterSpacingPx;
    }
  }, 1400, 140);
}

function makePilothouseBoardMaterial(text: string): THREE.MeshBasicMaterial | null {
  return makeCanvasDecal((g, w, h) => {
    g.fillStyle = '#e8ecee';
    g.strokeStyle = '#333a40';
    g.lineWidth = 8;
    g.fillRect(10, 14, w - 20, h - 28);
    g.strokeRect(10, 14, w - 20, h - 28);
    g.fillStyle = '#181c20';
    g.font = '700 66px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w * 0.5, h * 0.53);
  }, 1024, 140);
}

function makeInlandHullBillboardMaterial() {
  return makeCanvasDecal((g, w, h) => {
    g.fillStyle = '#f3f1eb';
    g.font = '700 104px "Helvetica Neue", Arial, sans-serif';
    g.textBaseline = 'middle';

    const drawSpaced = (word: string, centerX: number, spacing: number) => {
      const chars = [...word];
      const ws = chars.map((c) => g.measureText(c).width);
      const tot = ws.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
      let x = centerX - tot * 0.5;
      for (let i = 0; i < chars.length; i++) {
        g.fillText(chars[i], x, h * 0.52);
        x += ws[i] + spacing;
      }
    };

    drawSpaced('INLAND', w * 0.25, 34);
    drawSpaced('STEEL', w * 0.76, 36);

    const cx = w * 0.515;
    const cy = h * 0.5;
    const rx = 105;
    const ry = 66;
    g.lineWidth = 13;
    g.strokeStyle = '#f3f1eb';
    g.beginPath();
    g.moveTo(cx, cy - ry);
    g.lineTo(cx + rx, cy);
    g.lineTo(cx, cy + ry);
    g.lineTo(cx - rx, cy);
    g.closePath();
    g.stroke();

    g.font = '800 76px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.fillText('I', cx, cy + 3);
  }, 2048, 200);
}

function makeStackDiamondMaterial() {
  return makeCanvasDecal((g, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const rx = w * 0.46;
    const ry = h * 0.44;
    g.fillStyle = '#c0261f';
    g.beginPath();
    g.moveTo(cx, cy - ry);
    g.lineTo(cx + rx, cy);
    g.lineTo(cx, cy + ry);
    g.lineTo(cx - rx, cy);
    g.closePath();
    g.fill();

    g.fillStyle = '#f4f3ee';
    g.beginPath();
    g.moveTo(cx, cy - ry * 0.84);
    g.lineTo(cx + rx * 0.86, cy);
    g.lineTo(cx, cy + ry * 0.84);
    g.lineTo(cx - rx * 0.86, cy);
    g.closePath();
    g.fill();

    g.fillStyle = '#181a1d';
    g.font = '800 72px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('INLAND', cx, cy + 3);
  }, 560, 290);
}

function makeDraftMarksMaterial(nums: string[]) {
  return makeCanvasDecal((g, w, h) => {
    g.fillStyle = '#f2f0ea';
    g.font = '700 34px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (let i = 0; i < nums.length; i++) {
      const y = ((i + 0.5) / nums.length) * h;
      g.fillText(nums[i], w * 0.5, y);
    }
  }, 128, 320);
}

function makeHouseFlagMaterial() {
  return makeCanvasDecal((g, w, h) => {
    g.fillStyle = '#c0261f';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f4f3ee';
    g.beginPath();
    g.moveTo(w * 0.5, h * 0.12);
    g.lineTo(w * 0.88, h * 0.5);
    g.lineTo(w * 0.5, h * 0.88);
    g.lineTo(w * 0.12, h * 0.5);
    g.closePath();
    g.fill();
    g.fillStyle = '#181a1d';
    g.font = '800 38px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('INLAND', w * 0.5, h * 0.52);
  }, 256, 160);
}

function makeUsEnsignMaterial() {
  return makeCanvasDecal((g, w, h) => {
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 2 === 0 ? '#b22234' : '#f4f3ee';
      g.fillRect(0, (i * h) / 13, w, h / 13 + 1);
    }
    g.fillStyle = '#233567';
    g.fillRect(0, 0, w * 0.42, (h * 7) / 13);
  }, 256, 144);
}

/** White circular 4-blade bow-thruster hull emblem (`zoom_full_bow_mast.jpg` & `zoom_bn_aerial_bow_deck.jpg`). */
function makeBowThrusterMaterial() {
  return makeCanvasDecal((g, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(w, h) * 0.42;
    g.strokeStyle = '#f2f1ec';
    g.fillStyle = '#f2f1ec';
    g.lineWidth = r * 0.14;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();

    // 4 Maltese/propeller blades inside ring
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI * 0.25;
      g.save();
      g.translate(cx, cy);
      g.rotate(a);
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(-r * 0.24, -r * 0.78);
      g.arc(0, 0, r * 0.81, -Math.PI * 0.5 - 0.3, -Math.PI * 0.5 + 0.3);
      g.closePath();
      g.fill();
      g.restore();
    }
    g.beginPath();
    g.arc(cx, cy, r * 0.18, 0, Math.PI * 2);
    g.fill();
  }, 256, 256);
}

/**
 * Lit PBR CanvasTexture decal for the vivid iron-oxide & anchor-mud rust waterfalls weeping
 * beneath both bow anchor pockets (`photo_full.jpg`, `bn_mazzella_11.jpg` & user aerial photo).
 */
function makeAnchorRustDecalMaterial() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  // Deterministic pseudo-random helper for organic vertical rust plumes
  let seed = 1866;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let p = 0; p < 34; p++) {
    // Cluster plumes beneath the 1.95 m wide pocket bolster lip (centered in [0.18 .. 0.82])
    const cx = 256 * (0.2 + 0.6 * rnd());
    const topY = 6 + rnd() * 26;
    const len = 140 + rnd() * 360;
    const w = 5 + rnd() * 20;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    const bright = rnd() > 0.35;
    grad.addColorStop(0.0, bright ? 'rgba(196, 86, 34, 0.75)' : 'rgba(115, 38, 18, 0.72)');
    grad.addColorStop(0.28, bright ? 'rgba(182, 74, 28, 0.58)' : 'rgba(96, 32, 16, 0.5)');
    grad.addColorStop(0.7, 'rgba(138, 52, 22, 0.26)');
    grad.addColorStop(1.0, 'rgba(92, 34, 16, 0.0)');
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, topY + len * 0.45, w * 0.5, len * 0.52, 0, 0, Math.PI * 2);
    g.fill();
  }

  // Concentrated bright ochre-orange hawsewash center drip directly under anchor crown
  for (let p = 0; p < 10; p++) {
    const cx = 128 + (rnd() - 0.5) * 58;
    const len = 240 + rnd() * 250;
    const grad = g.createLinearGradient(cx, 4, cx, len);
    grad.addColorStop(0.0, 'rgba(218, 104, 38, 0.82)');
    grad.addColorStop(0.45, 'rgba(176, 72, 28, 0.48)');
    grad.addColorStop(1.0, 'rgba(120, 44, 20, 0.0)');
    g.fillStyle = grad;
    g.fillRect(cx - (2 + rnd() * 5), 4, 4 + rnd() * 10, len);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.82,
    roughness: 0.93,
    metalness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/**
 * Lit PBR CanvasTexture decal belt for Soo Locks concrete-wall chalk scrapes, tug fender rubs,
 * and vertical scupper rust drips along the red midbody (`photo_full.jpg` & `bn_mazzella_11.jpg`).
 */
function makeHullWeatheringBeltMaterial() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1975;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Horizontal Soo Locks wall-scrape chalk & dark rubber fender streaks
  for (let s = 0; s < 55; s++) {
    const x = rnd() * 1950;
    const y = 35 + rnd() * 195;
    const len = 70 + rnd() * 380;
    const h = 1.5 + rnd() * 6.5;
    const isChalk = rnd() > 0.42;
    const grad = g.createLinearGradient(x, y, x + len, y);
    const col = isChalk ? '198, 186, 178' : '38, 22, 20';
    const peakA = isChalk ? 0.22 + rnd() * 0.2 : 0.26 + rnd() * 0.22;
    grad.addColorStop(0.0, `rgba(${col}, 0)`);
    grad.addColorStop(0.25, `rgba(${col}, ${peakA.toFixed(3)})`);
    grad.addColorStop(0.75, `rgba(${col}, ${(peakA * 0.8).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(x, y, len, h);
  }

  // Vertical scupper drain & hull-frame rust/mineral streaks dropping from sheer line
  for (let d = 0; d < 42; d++) {
    const cx = 30 + rnd() * 1988;
    const len = 55 + rnd() * 195;
    const w = 3 + rnd() * 11;
    const isRust = rnd() > 0.35;
    const col = isRust ? '175, 72, 30' : '185, 176, 170';
    const grad = g.createLinearGradient(cx, 0, cx, len);
    grad.addColorStop(0.0, `rgba(${col}, 0.46)`);
    grad.addColorStop(0.5, `rgba(${col}, 0.22)`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(cx - w * 0.5, 0, w, len);
  }

  // Lower waterline wave-mineral chalk haze
  const wlGrad = g.createLinearGradient(0, 195, 0, 256);
  wlGrad.addColorStop(0.0, 'rgba(186, 174, 168, 0.0)');
  wlGrad.addColorStop(0.7, 'rgba(186, 174, 168, 0.26)');
  wlGrad.addColorStop(1.0, 'rgba(165, 152, 145, 0.38)');
  g.fillStyle = wlGrad;
  g.fillRect(0, 195, 2048, 61);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.65,
    roughness: 0.9,
    metalness: 0.06,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

// ============================================================================
// Procedural Zero-Dependency PBR DataTexture Suite (Cached Raw Byte Buffers)
// Works identically in WebGL browsers and headless Node.js with safe dispose()
// ============================================================================

let CACHED_PBR_BUFFERS: any = null;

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
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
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

function heightFieldToNormalRGBA(hField: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (hField[y * w + xp] - hField[y * w + xm]) * 0.5 * strength;
      const dy = (hField[yp * w + x] - hField[ym * w + x]) * 0.5 * strength;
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

function getProceduralPbrBuffers() {
  if (CACHED_PBR_BUFFERS) return CACHED_PBR_BUFFERS;

  // 1. HULL PLATING (512x512 -> 11.88 m x 6.0 m world tile: 4 horizontal strakes, 13 x 3-ft frames, 2 plate butts)
  const HW = 512;
  const HH = 512;
  const hullH = new Float32Array(HW * HH);
  const hullAlb = new Uint8Array(HW * HH * 4);
  const hullRgh = new Uint8Array(HW * HH * 4);
  for (let y = 0; y < HH; y++) {
    const v = y / HH;
    const strakeRow = Math.floor(v * 4);
    const strakeF = (v * 4) % 1;
    const hSeamDist = Math.min(strakeF, 1 - strakeF);
    const hWeld = Math.exp(-Math.pow(hSeamDist / 0.014, 2));

    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      // Staggered vertical plate butt welds (2 plates per 11.88 m tile)
      const buttShift = (strakeRow & 1) * 0.5;
      const buttU = (u * 2 + buttShift) % 1;
      const plateCol = Math.floor((u * 2 + buttShift) % 2);
      const vSeamDist = Math.min(buttU, 1 - buttU);
      const vWeld = Math.exp(-Math.pow(vSeamDist / 0.009, 2));
      const weldBead = Math.max(hWeld, vWeld);

      // 13 vertical Lorain shipyard frames per 11.88 m (3'-0" spacing) -> subtle "hungry-horse" oil-canning dish!
      const framePhase = (u * 13) % 1;
      const frameDish = -Math.pow(Math.sin(Math.PI * framePhase), 1.45) * (0.38 + 0.25 * Math.sin(v * Math.PI * 4));

      // Per-plate slight reflectance/tint shift + anisotropic horizontal lock-wall rub scratches + micro paint grain
      const plateHash = hash2Periodic(plateCol, strakeRow, 2, 4, 41) - 0.5;
      const lockScratch = fbmPeriodic(u, v, 3, 48, 105, 3) - 0.5;
      const rainDrip = fbmPeriodic(u, v, 32, 3, 211, 3) - 0.5;
      const microGrain = fbmPeriodic(u, v, 24, 24, 307, 3) - 0.5;

      const idx = y * HW + x;
      hullH[idx] = frameDish * 0.42 + weldBead * 0.58 + lockScratch * 0.22 + microGrain * 0.12;

      // Neutral white-based multiply albedo so red hull, white sheer & gray forecastle all gain steel patina cleanly
      const scrapeMask = clamp01((lockScratch - 0.09) * 3.8);
      const shade = clamp(
        244 + plateHash * 13 - weldBead * 16 - scrapeMask * 22 + rainDrip * 10 + microGrain * 9,
        196,
        255,
      );
      const p = idx * 4;
      hullAlb[p] = Math.round(shade);
      hullAlb[p + 1] = Math.round(shade * (1 - scrapeMask * 0.02));
      hullAlb[p + 2] = Math.round(shade * (1 - scrapeMask * 0.03));
      hullAlb[p + 3] = 255;

      // Semi-gloss marine enamel on clean plate centers (0.44), matte on lock scrapes & weld seams (0.94)
      const rVal = clamp(
        Math.round((0.46 + plateHash * 0.06 + scrapeMask * 0.42 + weldBead * 0.24 + Math.abs(rainDrip) * 0.16 + microGrain * 0.1) * 255),
        76,
        250,
      );
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightFieldToNormalRGBA(hullH, HW, HH, 4.2);

  // 2. NON-SKID SPAR DECK & HATCH COVERS (256x256 -> 8 m x 8 m tile: welded deck plates, grit & taconite dust)
  const DW = 256;
  const deckH = new Float32Array(DW * DW);
  const deckAlb = new Uint8Array(DW * DW * 4);
  const deckRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const pRow = Math.floor(v * 4);
    const py = (v * 4) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(py, 1 - py) / 0.018, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const px = (u * 2 + (pRow & 1) * 0.5) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(px, 1 - px) / 0.014, 2));
      const seam = Math.max(hSeam, vSeam);
      const grit = hash2Periodic(x, y, DW, DW, 503) - 0.5;
      const orePatch = fbmPeriodic(u, v, 5, 5, 601, 4);
      const scuff = fbmPeriodic(u, v, 14, 14, 653, 3) - 0.5;
      const idx = y * DW + x;
      deckH[idx] = seam * 0.48 + grit * 0.32 + scuff * 0.22;

      // Subtle iron-ore ochre/charcoal mottling
      const base = clamp(232 + (orePatch - 0.5) * 44 + scuff * 22 - seam * 18 + grit * 12, 175, 255);
      const rustShift = clamp01((orePatch - 0.54) * 3.0);
      const p = idx * 4;
      deckAlb[p] = clamp(Math.round(base + rustShift * 18), 0, 255);
      deckAlb[p + 1] = clamp(Math.round(base - rustShift * 8), 0, 255);
      deckAlb[p + 2] = clamp(Math.round(base - rustShift * 16), 0, 255);
      deckAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.72 + (orePatch - 0.5) * 0.24 + grit * 0.14 - seam * 0.12) * 255), 120, 252);
      deckRgh[p] = deckRgh[p + 1] = deckRgh[p + 2] = rVal;
      deckRgh[p + 3] = 255;
    }
  }
  const deckNorm = heightFieldToNormalRGBA(deckH, DW, DW, 3.6);

  // 3. SAFETY-YELLOW HATCH COAMINGS (256x256: vertical Kestner-clamp grease/rust streaks & top-edge chips)
  const coamH = new Float32Array(DW * DW);
  const coamAlb = new Uint8Array(DW * DW * 4);
  const coamRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      // Periodic vertical clamp-dog grease/rust streaks every ~0.55 m (14 per 8 m tile)
      const clampPhase = (u * 14) % 1;
      const clampStreak = Math.exp(-Math.pow((clampPhase - 0.5) / 0.11, 2)) * (0.45 + 0.55 * fbmPeriodic(u, v, 14, 4, 709, 3));
      const chip = fbmPeriodic(u, v, 18, 18, 733, 3) - 0.5;
      const idx = y * DW + x;
      coamH[idx] = -clampStreak * 0.25 + chip * 0.28;

      const grime = clamp01(clampStreak * 0.55 + Math.max(0, chip) * 0.25);
      const p = idx * 4;
      coamAlb[p] = clamp(Math.round(250 - grime * 72), 150, 255);
      coamAlb[p + 1] = clamp(Math.round(248 - grime * 105), 120, 255);
      coamAlb[p + 2] = clamp(Math.round(244 - grime * 125), 100, 255);
      coamAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.46 + grime * 0.44 + chip * 0.12) * 255), 88, 248);
      coamRgh[p] = coamRgh[p + 1] = coamRgh[p + 2] = rVal;
      coamRgh[p + 3] = 255;
    }
  }
  const coamNorm = heightFieldToNormalRGBA(coamH, DW, DW, 3.0);

  // 4. PAINTED CABIN, PILOTHOUSE & LOOP-BELT TOWER STEEL (256x256 -> 8 m tile: vertical bulkhead seams & subtle waviness)
  const cabH = new Float32Array(DW * DW);
  const cabAlb = new Uint8Array(DW * DW * 4);
  const cabRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const panelF = (u * 6) % 1; // 1.33 m vertical cabin plate spacing
      const seam = Math.exp(-Math.pow(Math.min(panelF, 1 - panelF) / 0.016, 2));
      const wave = -Math.pow(Math.sin(Math.PI * panelF), 1.3) * 0.22;
      const drip = fbmPeriodic(u, v, 24, 3, 811, 3) - 0.5;
      const fine = fbmPeriodic(u, v, 20, 20, 829, 2) - 0.5;
      const idx = y * DW + x;
      cabH[idx] = wave + seam * 0.36 + fine * 0.08;

      const shade = clamp(Math.round(249 - seam * 9 + drip * 9 + fine * 5), 224, 255);
      const p = idx * 4;
      cabAlb[p] = cabAlb[p + 1] = cabAlb[p + 2] = shade;
      cabAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.36 + Math.abs(drip) * 0.22 + seam * 0.16 + fine * 0.08) * 255), 68, 195);
      cabRgh[p] = cabRgh[p + 1] = cabRgh[p + 2] = rVal;
      cabRgh[p + 3] = 255;
    }
  }
  const cabNorm = heightFieldToNormalRGBA(cabH, DW, DW, 2.6);

  // 5. BRUSHED ALUMINUM & NAVY STREAMLINED FUNNEL CASING (256x256: circumferential lap seams, rivets & brushed grain)
  const stkH = new Float32Array(DW * DW);
  const stkAlb = new Uint8Array(DW * DW * 4);
  const stkRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const hLapF = (v * 4) % 1;
    const hLap = Math.exp(-Math.pow(Math.min(hLapF, 1 - hLapF) / 0.018, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const vSeamF = (u * 6) % 1;
      const vLap = Math.exp(-Math.pow(Math.min(vSeamF, 1 - vSeamF) / 0.014, 2));
      // Rivet dimples along horizontal lap seams (`zoom_bn_stern_stack_tower.jpg`)
      const rivF = (u * 48) % 1;
      const rivet = hLap * Math.exp(-Math.pow((rivF - 0.5) / 0.18, 2)) * 0.45;
      const brush = fbmPeriodic(u, v, 6, 64, 907, 3) - 0.5;
      const sootStreak = fbmPeriodic(u, v, 16, 3, 941, 3) - 0.5;
      const idx = y * DW + x;
      stkH[idx] = Math.max(hLap, vLap) * 0.44 + rivet + brush * 0.16;

      const sootTop = smooth((v - 0.62) / 0.38) * (0.55 + 0.45 * sootStreak);
      const shade = clamp(Math.round(248 - Math.max(hLap, vLap) * 18 + brush * 12 - sootTop * 46), 155, 255);
      const p = idx * 4;
      stkAlb[p] = stkAlb[p + 1] = stkAlb[p + 2] = shade;
      stkAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.30 + Math.abs(brush) * 0.22 + sootTop * 0.48 + hLap * 0.15) * 255), 56, 238);
      stkRgh[p] = stkRgh[p + 1] = stkRgh[p + 2] = rVal;
      stkRgh[p + 3] = 255;
    }
  }
  const stkNorm = heightFieldToNormalRGBA(stkH, DW, DW, 3.4);

  // 6. VULCANIZED RUBBER CONVEYOR BELT (256x256: taconite carryback dust center track & splice bars)
  const bltH = new Float32Array(DW * DW);
  const bltAlb = new Uint8Array(DW * DW * 4);
  const bltRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const splice = Math.exp(-Math.pow(Math.min(v, 1 - v) / 0.015, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const wearTrack = fbmPeriodic(u, v, 24, 3, 1009, 3);
      const grit = hash2Periodic(x, y, DW, DW, 1031) - 0.5;
      const idx = y * DW + x;
      bltH[idx] = splice * 0.55 + (wearTrack - 0.5) * 0.25 + grit * 0.18;

      const dust = clamp01((wearTrack - 0.42) * 1.8);
      const p = idx * 4;
      bltAlb[p] = clamp(Math.round(215 + dust * 40), 180, 255);
      bltAlb[p + 1] = clamp(Math.round(212 + dust * 24), 180, 255);
      bltAlb[p + 2] = clamp(Math.round(210 + dust * 16), 180, 255);
      bltAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.78 + dust * 0.16 + grit * 0.08) * 255), 165, 252);
      bltRgh[p] = bltRgh[p + 1] = bltRgh[p + 2] = rVal;
      bltRgh[p + 3] = 255;
    }
  }
  const bltNorm = heightFieldToNormalRGBA(bltH, DW, DW, 3.2);

  // 7. OPEN-MESH INDUSTRIAL STEEL BAR GRATING (128x128 RGBA with alpha cutouts for boom & crane walkways)
  const GW = 128;
  const grtH = new Float32Array(GW * GW);
  const grtAlb = new Uint8Array(GW * GW * 4);
  for (let y = 0; y < GW; y++) {
    const v = y / GW;
    const crossBar = Math.min((v * 8) % 1, 1 - ((v * 8) % 1)) < 0.13;
    for (let x = 0; x < GW; x++) {
      const u = x / GW;
      const bearingBar = Math.min((u * 24) % 1, 1 - ((u * 24) % 1)) < 0.19;
      const solid = bearingBar || crossBar;
      const idx = y * GW + x;
      grtH[idx] = bearingBar ? 1.0 : crossBar ? 0.72 : 0.0;
      const p = idx * 4;
      const shade = bearingBar ? 198 : crossBar ? 168 : 40;
      grtAlb[p] = grtAlb[p + 1] = grtAlb[p + 2] = shade;
      grtAlb[p + 3] = solid ? 255 : 0;
    }
  }
  const grtNorm = heightFieldToNormalRGBA(grtH, GW, GW, 2.8);

  CACHED_PBR_BUFFERS = {
    hull: { w: HW, h: HH, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    deck: { w: DW, h: DW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    coaming: { w: DW, h: DW, alb: coamAlb, norm: coamNorm, rgh: coamRgh },
    cabin: { w: DW, h: DW, alb: cabAlb, norm: cabNorm, rgh: cabRgh },
    stack: { w: DW, h: DW, alb: stkAlb, norm: stkNorm, rgh: stkRgh },
    belt: { w: DW, h: DW, alb: bltAlb, norm: bltNorm, rgh: bltRgh },
    grating: { w: GW, h: GW, alb: grtAlb, norm: grtNorm },
  };
  return CACHED_PBR_BUFFERS;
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

function createShipPbrTextureSuite() {
  const b = getProceduralPbrBuffers();
  const buildSet = (s: { alb: Uint8Array; norm: Uint8Array; rgh?: Uint8Array; w: number; h: number }) => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false),
    roughness: s.rgh ? makeTiledDataTex(s.rgh, s.w, s.h, false) : null,
  });
  return {
    hull: buildSet(b.hull),
    deck: buildSet(b.deck),
    coaming: buildSet(b.coaming),
    cabin: buildSet(b.cabin),
    stack: buildSet(b.stack),
    belt: buildSet(b.belt),
    grating: buildSet(b.grating),
  };
}

// ============================================================================
// Primary Factory Function: createWilfredSykes(options = {})
// ============================================================================

export function createWilfredSykes(options: WilfredSykesOptions = {}): THREE.Group {
  const L = options.length ?? 206.65;
  const B = options.beam ?? 21.34;
  const D = options.depth ?? 11.28;
  const T = options.draft ?? 7.47;
  const scale = options.scale ?? 1;
  const hatchCount = options.hatchCount ?? 18;
  const cranePos = options.cranePosition ?? (options.craneHatchIndex !== undefined ? options.craneHatchIndex : 'stowed');
  const boomSlewDeg = options.boomSlewDeg ?? 0;
  const boomLuffDeg = options.boomLuffDeg ?? null;
  const initialWeathering = clamp01(options.weathering ?? 0.72);
  const useLodRoot = options.lod ?? true;
  const designDraft = options.designDraft ?? T;
  const lightsOn = options.lightsOn ?? true;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const pal = { ...DEFAULT_PALETTE, ...(options.colors ?? {}) };

  const pbr = createShipPbrTextureSuite();

  const std = (color: string, roughness = 0.6, metalness = 0.16, maps: any = null, normalStrength = 0.35) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      map: maps ? maps.albedo : null,
      normalMap: maps ? maps.normal : null,
      normalScale: new THREE.Vector2(normalStrength, normalStrength),
      roughnessMap: maps && maps.roughness ? maps.roughness : null,
    });

  const m: Record<string, any> = {
    _pbr: pbr,
    _weathering: initialWeathering,
    hullVertex: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.24,
      map: pbr.hull.albedo,
      normalMap: pbr.hull.normal,
      normalScale: new THREE.Vector2(0.56, 0.56),
      roughnessMap: pbr.hull.roughness,
    }),
    hullRed: std(pal.hullRed, 0.76, 0.22, pbr.hull, 0.45),
    bottomDark: std(pal.bottomDark, 0.82, 0.15, pbr.hull, 0.35),
    bootBlack: std(pal.bootBlack, 0.64, 0.2, pbr.cabin, 0.22),
    sheerWhite: std(pal.sheerWhite, 0.54, 0.08, pbr.cabin, 0.22),
    trimNavy: std(pal.trimNavy, 0.56, 0.14, pbr.cabin, 0.24),
    forecastleGray: std(pal.forecastleGray, 0.64, 0.16, pbr.cabin, 0.3),
    texasGray: std(pal.texasGray, 0.62, 0.14, pbr.cabin, 0.28),
    cabinWhite: std(pal.cabinWhite, 0.56, 0.09, pbr.cabin, 0.28),
    deckOxide: std(pal.deckOxide, 0.92, 0.12, pbr.deck, 0.48),
    hatchOxide: std(pal.hatchOxide, 0.86, 0.18, pbr.deck, 0.44),
    coamingYellow: std(pal.coamingYellow, 0.68, 0.14, pbr.coaming, 0.42),
    steelDeckGray: std(pal.steelDeckGray, 0.86, 0.18, pbr.deck, 0.36),
    roofSlate: std(pal.roofSlate, 0.88, 0.12, pbr.deck, 0.28),
    darkIron: std(pal.darkIron, 0.64, 0.42, pbr.cabin, 0.24),
    walkwayGrating: new THREE.MeshStandardMaterial({
      color: '#5a636b',
      roughness: 0.68,
      metalness: 0.55,
      map: pbr.grating.albedo,
      normalMap: pbr.grating.normal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    }),
    chromeSteel: std(pal.chromeSteel, 0.14, 0.92),
    beltBlack: std(pal.beltBlack, 0.92, 0.06, pbr.belt, 0.52),
    stackSilver: std(pal.stackSilver, 0.34, 0.46),
    stackNavy: std(pal.stackNavy, 0.46, 0.18),
    stackRed: std(pal.stackRed, 0.46, 0.18),
    anchorRustDecal: makeAnchorRustDecalMaterial(),
    hullWeatherBeltDecal: makeHullWeatheringBeltMaterial(),
    glassDark: new THREE.MeshStandardMaterial({
      color: pal.glassDark,
      roughness: 0.09,
      metalness: 0.72,
      emissive: lightsOn ? new THREE.Color('#221b0d') : new THREE.Color('#000000'),
      emissiveIntensity: lightsOn ? 0.25 : 0,
    }),
    wheelhouseGlass: new THREE.MeshPhysicalMaterial({
      color: '#162936',
      roughness: 0.08,
      metalness: 0.1,
      transmission: 0.52,
      transparent: true,
      opacity: 0.78,
    }),
    bronze: std(pal.bronze, 0.3, 0.82),
    brass: std(pal.brass, 0.26, 0.85),
    safetyOrange: std(pal.safetyOrange, 0.48, 0.15),
    woodTeak: std('#7d5233', 0.65, 0.05),
    navPort: new THREE.MeshBasicMaterial({ color: lightsOn ? '#ff3636' : '#4a1919' }),
    navStbd: new THREE.MeshBasicMaterial({ color: lightsOn ? '#2ce874' : '#184026' }),
    navWhite: new THREE.MeshBasicMaterial({ color: lightsOn ? '#fff6d8' : '#747064' }),
  };

  const hullColors = {
    cBottom: new THREE.Color(pal.bottomDark),
    cBoot: new THREE.Color(pal.bootBlack),
    cHull: new THREE.Color(pal.hullRed),
    cWhite: new THREE.Color(pal.sheerWhite),
    cBead: new THREE.Color(pal.trimCrimson),
    cGray: new THREE.Color(pal.forecastleGray),
    weathering: initialWeathering,
  };

  const bootTopY = designDraft - T + 0.46;
  const camberM = 0.406 * (B / 21.34);

  const buildDetailLevel = (detailTier: number) => {
    const ship = new THREE.Group();
    ship.name = `SS_Wilfred_Sykes_LOD${detailTier}`;

    const foreGroup = new THREE.Group();
    foreGroup.name = 'ForeGroup';
    const aftGroup = new THREE.Group();
    aftGroup.name = 'AftGroup';
    ship.add(foreGroup, aftGroup);

    const evalSt = (z: number) => evalHullStation(z, L, B, T, D, bootTopY);

    // ------------------------------------------------------------------------
    // 1. INTEGRATED LOFTED HULL + SUNKEN FORECASTLE & AFT POOP SHELLS
    // ------------------------------------------------------------------------
    const halfSegs = detailTier === 0 ? 52 : detailTier === 1 ? 26 : 12;
    const foreStations: any[] = [];
    const aftStations: any[] = [];
    for (let i = 0; i <= halfSegs; i++) {
      const u = i / halfSegs;
      const sFore = 1 - Math.cos(u * Math.PI * 0.5);
      foreStations.push(evalSt(lerp(-L * 0.5, 0, sFore)));
      const sAft = Math.sin(u * Math.PI * 0.5);
      aftStations.push(evalSt(lerp(0, L * 0.5, sAft)));
    }
    if (detailTier === 0) {
      for (const f of [0.357, 0.362, 0.368, 0.374, 0.379, 0.384]) {
        foreStations.push(evalSt(-L * f));
      }
      for (const f of [0.324, 0.330, 0.336, 0.342, 0.347, 0.434, 0.438, 0.472, 0.485]) {
        aftStations.push(evalSt(L * f));
      }
      foreStations.sort((a, b) => a.z - b.z);
      aftStations.sort((a, b) => a.z - b.z);
    }
    foreStations[foreStations.length - 1] = evalSt(0);
    aftStations[0] = evalSt(0);

    foreGroup.add(new THREE.Mesh(buildIntegratedHullGeometry(foreStations, hullColors, L), m.hullVertex));
    aftGroup.add(new THREE.Mesh(buildIntegratedHullGeometry(aftStations, hullColors, L), m.hullVertex));

    // Cambered main spar deck (runs cleanly from forecastle bulkhead -0.379*L to poop bulkhead +0.3465*L)
    const sparForeStations = foreStations.filter((st) => st.z >= -L * 0.379);
    const sparAftStations = aftStations.filter((st) => st.z <= L * 0.3465);
    foreGroup.add(buildCamberedDeck(sparForeStations, (st) => st.ySheer - 0.04, camberM, 0.08, m.deckOxide));
    aftGroup.add(buildCamberedDeck(sparAftStations, (st) => st.ySheer - 0.04, camberM, 0.08, m.deckOxide));

    // Forecastle cambered gray steel deck (-L/2 .. -0.376*L)
    const fcStations = foreStations.filter((st) => st.z <= -L * 0.374);
    foreGroup.add(buildCamberedDeck(fcStations, (st) => st.yTopRail - 0.03, camberM * 0.65, 0.05, m.steelDeckGray));

    // Aft internal fantail mooring deck (under open stern verandah, z = +0.432*L .. +L/2)
    const fantailStations = aftStations.filter((st) => st.z >= L * 0.428);
    aftGroup.add(
      buildCamberedDeck(fantailStations, (st) => st.ySheer + 1.12, camberM * 0.4, 0.08, m.steelDeckGray),
    );
    // Poop canopy roof deck (+0.344*L .. +L/2)
    const poopRoofStations = aftStations.filter((st) => st.z >= L * 0.344);
    aftGroup.add(
      buildCamberedDeck(
        poopRoofStations,
        (st) => st.ySheer + 2.62 * (D / 11.28),
        camberM * 0.55,
        0.04,
        m.steelDeckGray,
      ),
    );

    if (detailTier <= 1) {
      // White overhanging cruiser-stern fascia beam & vertical verandah pillars (`photo_stern.jpg`)
      const fasciaPts: Array<{ x: number; y: number; z: number }> = [];
      const stepsF = 24;
      for (let i = 0; i <= stepsF; i++) {
        const z = lerp(L * 0.436, L * 0.499, i / stepsF);
        const st = evalSt(z);
        fasciaPts.push({ x: -st.halfDeck, y: st.ySheer + 2.34, z });
      }
      for (let i = stepsF - 1; i >= 0; i--) {
        const p = fasciaPts[i];
        fasciaPts.push({ x: -p.x, y: p.y, z: p.z });
      }
      aftGroup.add(buildCurvedBulwarkWall(fasciaPts, 0.34, 0, 0.24, m.cabinWhite));

      const pillarTmp = new THREE.Group();
      for (const f of [0.439, 0.457, 0.474, 0.489, 0.497]) {
        const st = evalSt(L * f);
        for (const sd of [-1, 1]) {
          const px = sd * Math.max(0.45, st.halfDeck - 0.14);
          pillarTmp.add(
            strutBetween(
              new THREE.Vector3(px, st.ySheer + 1.12, st.z),
              new THREE.Vector3(px, st.ySheer + 2.58, st.z),
              0.11,
              0.11,
              m.cabinWhite,
              6,
            ),
          );
        }
      }
      aftGroup.add(collapseGroupToSingleMesh(pillarTmp, m.cabinWhite));

      // Aft bulkhead & stern anchor windlass inside the open fantail verandah (Sheet 6)
      const stBhd = evalSt(L * 0.438);
      addBox((stBhd.halfDeck - 0.4) * 2, 1.5, 0.24, m.forecastleGray, 0, stBhd.ySheer + 1.1, L * 0.438, aftGroup);
      if (detailTier === 0) {
        const sternWindlass = buildMooringWinch(m);
        sternWindlass.position.set(0, evalSt(L * 0.468).ySheer + 1.14, L * 0.468);
        aftGroup.add(sternWindlass);
      }
    }

    // Cambered Forecastle aft bulkhead (-0.379*L) & Aft poop forward bulkhead (+0.3465*L) meeting cambered decks flush
    const buildCamberedBulkhead = (stB: any, baseH: number, camScale: number, zPos: number, mat: THREE.Material) => {
      const hw = stB.halfDeck - 0.04;
      const sh = new THREE.Shape();
      sh.moveTo(-hw, stB.ySheer - 0.08);
      sh.lineTo(hw, stB.ySheer - 0.08);
      const segN = 12;
      for (let i = 0; i <= segN; i++) {
        const u = 1 - (i / segN) * 2; // +1 .. -1
        const topY = stB.ySheer + baseH + camberM * camScale * (1 - u * u);
        sh.lineTo(u * hw, topY);
      }
      sh.closePath();
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.32, bevelEnabled: false });
      g.translate(0, 0, zPos - 0.16);
      g.computeVertexNormals();
      return new THREE.Mesh(g, mat);
    };
    const stFcBhd = evalSt(-L * 0.379);
    foreGroup.add(buildCamberedBulkhead(stFcBhd, 2.80 * (D / 11.28), 0.65, -L * 0.379, m.forecastleGray));
    const stPoopBhd = evalSt(L * 0.3465);
    aftGroup.add(buildCamberedBulkhead(stPoopBhd, 2.62 * (D / 11.28), 0.55, L * 0.3465, m.forecastleGray));
    if (detailTier === 0) {
      for (const sd of [-1, 1]) {
        addBox(0.92, 1.95, 0.1, m.cabinWhite, sd * 6.6, stFcBhd.ySheer + 0.18, -L * 0.379 + 0.16, foreGroup);
        addBox(0.92, 1.95, 0.1, m.cabinWhite, sd * 6.4, stPoopBhd.ySheer + 0.18, L * 0.3465 - 0.16, aftGroup);
      }
    }

    // Raked steel stem bar — stops cleanly at `ySheerBot` so gray forecastle & white bow bulwark stay crisp!
    const stBowTip = evalSt(-L * 0.5);
    const stForefoot = evalSt(-L * 0.482);
    foreGroup.add(
      strutBetween(
        new THREE.Vector3(0, stForefoot.yKeel + 0.15, -L * 0.486),
        new THREE.Vector3(0, stBowTip.ySheerBot, -L * 0.496),
        0.13,
        0.1,
        m.hullRed,
        6,
      ),
    );

    // Sculpted single-screw sternframe skeg, curved propeller aperture arch & rudder solepiece shoe (`Sheet 2 & 10`)
    const propZ = L * 0.5 - 7.15;
    const rudderZ = L * 0.5 - 4.55;
    const skegTmp = new THREE.Group();
    // Tapered deadwood skeg fairing forward into keel
    const skegShape = new THREE.Shape();
    skegShape.moveTo(propZ - 11.5, -T + 0.08);
    skegShape.lineTo(propZ - 1.5, -T + 0.08);
    skegShape.lineTo(propZ - 1.5, -T + 5.75);
    skegShape.lineTo(propZ - 11.5, -T + 3.2);
    skegShape.closePath();
    const skegGeo = new THREE.ExtrudeGeometry(skegShape, { depth: 0.56, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.1, bevelSegments: 2 });
    skegGeo.rotateY(-Math.PI / 2);
    skegGeo.translate(0.28, 0, 0);
    skegTmp.add(new THREE.Mesh(skegGeo, m.bottomDark));
    // Lower sternframe solepiece shoe extending aft under propeller to support lower rudder pintle
    addBox(0.52, 0.36, rudderZ - (propZ - 1.6) + 0.35, m.bottomDark, 0, -T, (rudderZ + propZ - 1.4) * 0.5, skegTmp);
    // Upper sternframe arch bridging from propeller post back to rudder stock horn
    skegTmp.add(
      strutBetween(
        new THREE.Vector3(0, -T + 5.75, propZ - 1.45),
        new THREE.Vector3(0, -T + 6.45, rudderZ + 0.1),
        0.34,
        0.28,
        m.bottomDark,
        8,
      ),
    );
    // Propeller shaft bossing cone
    const bossTube = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.78, 3.4, 14), m.bottomDark);
    bossTube.rotation.x = Math.PI / 2;
    bossTube.position.set(0, -T + 3.05, propZ - 1.65);
    skegTmp.add(bossTube);
    aftGroup.add(collapseGroupToSingleMesh(skegTmp, m.bottomDark));

    // ------------------------------------------------------------------------
    // 2. BOW & HULL DETAILS: RECESSED ANCHOR POCKETS, RUBBING STRAKES, PORTHOLES & DECALS
    // ------------------------------------------------------------------------
    if (detailTier <= 1) {
      // Smooth bright-white solid forecastle bulwark wrapping from -0.416*L (Frame 28.5) around the stem peak
      const fcBwPts: Array<{ x: number; y: number; z: number }> = [];
      const bwSteps = 28;
      const bwAftZ = -L * 0.416;
      for (let i = 0; i <= bwSteps; i++) {
        const z = lerp(bwAftZ, -L * 0.5, i / bwSteps);
        const st = evalSt(z);
        fcBwPts.push({ x: -st.halfDeck, y: st.yTopRail - 0.04, z });
      }
      for (let i = bwSteps - 1; i >= 0; i--) {
        const p = fcBwPts[i];
        fcBwPts.push({ x: -p.x, y: p.y, z: p.z });
      }
      foreGroup.add(buildCurvedBulwarkWall(fcBwPts, 1.12, 0.16, 0.22, m.cabinWhite));

      // Centerline 10,000-lb stockless stern anchor mounted on cruiser stern counter (`photo_stern.jpg`)
      const stStern = evalSt(L * 0.498);
      const sternAnchor = buildStocklessAnchor(m.hullRed, 0.94);
      sternAnchor.position.set(0, stStern.ySheer - 0.52, L * 0.5 + 0.14);
      sternAnchor.rotation.y = Math.PI * 0.5;
      sternAnchor.rotation.z = 0.22;
      aftGroup.add(sternAnchor);
    }

    if (detailTier === 0) {
      // Deep 3D hooded square bow anchor pockets (`photo_bow.jpg` & `photo_full.jpg`)
      const pocketZ = -L * 0.472;
      const evalSkinX = (zz: number, yy: number) => {
        const s = evalSt(zz);
        const t = clamp01((yy - s.yBoot) / (s.ySheerBot - s.yBoot));
        return lerp(s.halfWL, lerp(s.halfWL, s.halfDeck, 0.88), t);
      };
      const stP = evalSt(pocketZ);
      const yP = stP.ySheer - 1.92;
      const xSkin = evalSkinX(pocketZ, yP);
      const xSkinAft = evalSkinX(pocketZ + 1.0, yP);
      const xSkinFwd = evalSkinX(pocketZ - 1.0, yP);
      const yawPocket = Math.atan2(xSkinAft - xSkinFwd, 2.0);
      for (const sd of [-1, 1]) {
        const pocket = buildBowAnchorPocket(m);
        // Offset slightly outward along hull normal so curved bow skin never clips the 1.95 m pocket cavity
        const nx = sd * Math.cos(yawPocket);
        const nz = -Math.sin(yawPocket);
        pocket.position.set(sd * xSkin + nx * 0.06, yP, pocketZ + nz * 0.06);
        pocket.scale.x = sd;
        pocket.rotation.y = sd * yawPocket;
        foreGroup.add(pocket);
      }

      // Twin raised horizontal steel rubbing strakes / fender bars along bow & stern topsides (`photo_bow.jpg`)
      const foreStrakeTmp = new THREE.Group();
      const aftStrakeTmp = new THREE.Group();
      for (const sd of [-1, 1]) {
        for (const dy of [-1.95, -3.35]) {
          const bowBarPts = [];
          for (let i = 0; i <= 10; i++) {
            const z = lerp(-L * 0.375, -L * 0.460, i / 10);
            const st = evalSt(z);
            const y = st.ySheer + dy;
            if (y > 0.55) {
              const tH = clamp01((y - st.yBoot) / (st.ySheer - st.yBoot));
              const x = sd * (lerp(st.halfWL, st.halfDeck, tH * 0.9) + 0.055);
              bowBarPts.push(new THREE.Vector3(x, y, z));
            }
          }
          for (let i = 0; i < bowBarPts.length - 1; i++) {
            foreStrakeTmp.add(strutBetween(bowBarPts[i], bowBarPts[i + 1], 0.085, 0.085, m.hullRed, 6));
          }
        }
        const aftBarPts = [];
        for (let i = 0; i <= 10; i++) {
          const z = lerp(L * 0.35, L * 0.455, i / 10);
          const st = evalSt(z);
          const y = st.ySheer - 2.1;
          const tH = clamp01((y - st.yBoot) / (st.ySheer - st.yBoot));
          aftBarPts.push(new THREE.Vector3(sd * (lerp(st.halfWL, st.halfDeck, tH * 0.88) + 0.055), y, z));
        }
        for (let i = 0; i < aftBarPts.length - 1; i++) {
          aftStrakeTmp.add(strutBetween(aftBarPts[i], aftBarPts[i + 1], 0.085, 0.085, m.hullRed, 6));
        }

        // Forecastle open 3-bar white pipe railing aft of solid white bow bulwark (-0.416*L .. -0.380*L)
        const fcRailPts = [];
        for (let i = 0; i <= 6; i++) {
          const z = lerp(-L * 0.416, -L * 0.380, i / 6);
          const st = evalSt(z);
          fcRailPts.push(new THREE.Vector3(sd * (st.halfDeck - 0.14), st.yTopRail - 0.02, z));
        }
        foreGroup.add(buildPipeRailing(fcRailPts, 1.04, 3, 2.1, m.cabinWhite));

        // Twin Panama mooring chocks beneath forward & aft ogee sweeps (Sheet 2)
        for (const cz of [-L * 0.362, -L * 0.350]) {
          const st = evalSt(cz);
          const chock = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.07, 8, 14), m.sheerWhite);
          chock.rotation.y = Math.PI / 2;
          chock.position.set(sd * (st.halfDeck + 0.02), st.ySheer - 0.2, cz);
          foreGroup.add(chock);
        }
        for (const cz of [L * 0.328, L * 0.340]) {
          const st = evalSt(cz);
          const chock = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.07, 8, 14), m.sheerWhite);
          chock.rotation.y = Math.PI / 2;
          chock.position.set(sd * (st.halfDeck + 0.02), st.ySheer - 0.2, cz);
          aftGroup.add(chock);
        }
      }
      foreGroup.add(collapseGroupToSingleMesh(foreStrakeTmp, m.hullRed));
      aftGroup.add(collapseGroupToSingleMesh(aftStrakeTmp, m.hullRed));

      // Instanced Portholes (forecastle, bow hull, poop quarters, aft engine hull)
      const portGlassGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.12, 12);
      portGlassGeo.rotateZ(Math.PI / 2);
      const portRimGeo = new THREE.TorusGeometry(0.2, 0.032, 6, 14);
      portRimGeo.rotateY(Math.PI / 2);

      const forePortLocs: Array<{ x: number; y: number; z: number; yaw: number }> = [];
      const upperFcFracs = [0.388, 0.398, 0.408, 0.418, 0.424, 0.438, 0.450, 0.464, 0.478, 0.490];
      const lowerBowFracs = [0.378, 0.391, 0.397, 0.412, 0.418, 0.434, 0.440];
      for (const sd of [-1, 1]) {
        for (const f of upperFcFracs) {
          const z = -L * f;
          const st = evalSt(z);
          const stA = evalSt(z - 1.2);
          const yaw = -sd * Math.atan2(st.halfDeck - stA.halfDeck, 1.2);
          forePortLocs.push({ x: sd * (st.halfDeck - 0.01), y: st.ySheer + 1.85, z, yaw });
        }
        for (const f of lowerBowFracs) {
          const z = -L * f;
          const st = evalSt(z);
          const stA = evalSt(z - 1.2);
          const yaw = -sd * Math.atan2(st.halfDeck - stA.halfDeck, 1.2);
          forePortLocs.push({ x: sd * (lerp(st.halfWL, st.halfDeck, 0.78) - 0.01), y: st.ySheer - 1.28, z, yaw });
        }
      }
      addInstancedPortholes(forePortLocs, portGlassGeo, portRimGeo, m.glassDark, m.darkIron, foreGroup);

      const evalGrayShellX = (zz: number, yy: number) => {
        const s = evalSt(zz);
        const t = clamp01((yy - s.yBeadTop) / Math.max(0.1, s.yTopRail - s.yBeadTop));
        return lerp(lerp(s.halfWL, s.halfDeck, 0.95), s.halfDeck, t);
      };
      const evalRedHullX = (zz: number, yy: number) => {
        const s = evalSt(zz);
        const t = clamp01((yy - s.yBoot) / Math.max(0.1, s.ySheerBot - s.yBoot));
        return lerp(s.halfWL, lerp(s.halfWL, s.halfDeck, 0.88), t);
      };

      const aftPortLocs: Array<{ x: number; y: number; z: number; yaw: number }> = [];
      for (const sd of [-1, 1]) {
        for (let k = 0; k < 12; k++) {
          const z = L * (0.354 + k * 0.0068);
          const st = evalSt(z);
          const stB = evalSt(z + 1.2);
          const yaw = sd * Math.atan2(st.halfDeck - stB.halfDeck, 1.2);
          aftPortLocs.push({ x: sd * (st.halfDeck - 0.01), y: st.ySheer + 1.68, z, yaw });
        }
        for (const f of [0.352, 0.364, 0.371, 0.392, 0.404, 0.424, 0.434]) {
          const z = L * f;
          const st = evalSt(z);
          const yPort = st.ySheer - 1.35;
          const xPort = evalRedHullX(z, yPort);
          const xPortB = evalRedHullX(z + 1.2, yPort);
          const yaw = sd * Math.atan2(xPort - xPortB, 1.2);
          aftPortLocs.push({ x: sd * (xPort - 0.03), y: yPort, z, yaw });
        }
        const zDoor = L * 0.415;
        const stDoor = evalSt(zDoor);
        const yDoor = stDoor.ySheer - 1.45;
        const xDoor = evalRedHullX(zDoor, yDoor);
        const xDoorF = evalRedHullX(zDoor - 0.6, yDoor);
        const xDoorA = evalRedHullX(zDoor + 0.6, yDoor);
        const xDoorTop = evalRedHullX(zDoor, yDoor + 0.6);
        const xDoorBot = evalRedHullX(zDoor, yDoor - 0.6);
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.38, 0.92), m.sheerWhite);
        door.rotation.order = 'YXZ';
        door.position.set(sd * (xDoor + 0.045), yDoor, zDoor);
        door.rotation.y = -sd * Math.atan2(xDoorF - xDoorA, 1.2);
        door.rotation.z = -sd * Math.atan2(xDoorTop - xDoorBot, 1.2);
        aftGroup.add(door);
      }
      addInstancedPortholes(aftPortLocs, portGlassGeo, portRimGeo, m.glassDark, m.darkIron, aftGroup);

      // Hull-Conforming Curved Typography & Draft Marks (follows hull curvature & 7-ft sheer vertex-by-vertex)

      const darkNameMat = makeShipNameMaterial('WILFRED   SYKES', '#222426', 14);
      if (darkNameMat) {
        for (const sd of [-1, 1]) {
          // Bow gray forecastle sides (Frames 14..31, -95.6 m .. -82.4 m, conforming tightly to bow curve & sheer)
          foreGroup.add(
            buildConformingHullDecal(
              evalGrayShellX,
              (zz) => evalSt(zz).ySheer + 0.98,
              -L * 0.463,
              -L * 0.399,
              0.94,
              sd,
              darkNameMat,
              30,
            ),
          );
          // Aft gray poop sides
          aftGroup.add(
            buildConformingHullDecal(
              evalGrayShellX,
              (zz) => evalSt(zz).ySheer + 0.85,
              L * 0.358,
              L * 0.422,
              0.9,
              sd,
              darkNameMat,
              24,
            ),
          );
        }

        // Rounded cruiser-stern counter lettering (`zoom_bn_stern_stack_tower.jpg`)
        aftGroup.add(buildConformingSternDecal(evalSt, L, 2.75, 0.78, 0.54, darkNameMat, 22));
        const portMat = makeShipNameMaterial('INDIANA   HARBOR IN', '#222426', 9);
        if (portMat) {
          aftGroup.add(buildConformingSternDecal(evalSt, L, 2.25, 0.32, 0.36, portMat, 18));
        }
      }

      // White circular 4-blade Bow-Thruster Emblem below white sheer stripe under "W" of WILFRED (`zoom_full_bow_mast.jpg`)
      const btMat = makeBowThrusterMaterial();
      const btZ = -L * 0.436;
      const stBt = evalSt(btZ);
      const btY = stBt.ySheer - 1.48;
      for (const sd of [-1, 1]) {
        if (btMat) {
          foreGroup.add(
            buildConformingHullDecal(
              evalRedHullX,
              (zz) => evalSt(zz).ySheer - 1.48,
              btZ - 0.44,
              btZ + 0.44,
              0.88,
              sd,
              btMat,
              6,
            ),
          );
        } else {
          // Headless fallback 3D white thruster ring so headless software renders also show the emblem
          const xBt = evalRedHullX(btZ, btY);
          const xBtF = evalRedHullX(btZ - 0.5, btY);
          const xBtA = evalRedHullX(btZ + 0.5, btY);
          const btRing = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.055, 6, 16), m.sheerWhite);
          btRing.position.set(sd * (xBt + 0.03), btY, btZ);
          btRing.rotation.y = Math.PI / 2 + sd * Math.atan2(xBtF - xBtA, 1.0);
          foreGroup.add(btRing);
        }
      }

      // Bow anchor-pocket iron-oxide rust waterfalls & midbody Soo Locks wall-rub / scupper-drip belts
      if (m.anchorRustDecal) {
        const pZ = -L * 0.472;
        const stAnchor = evalSt(pZ);
        const topRustY = stAnchor.ySheer - 2.96;
        const botRustY = 0.48;
        const rustH = Math.max(0.8, topRustY - botRustY);
        const rustMidY = (topRustY + botRustY) * 0.5;
        for (const sd of [-1, 1]) {
          foreGroup.add(
            buildConformingHullDecal(
              evalRedHullX,
              () => rustMidY,
              pZ - 1.35,
              pZ + 1.35,
              rustH,
              sd,
              m.anchorRustDecal,
              10,
            ),
          );
        }
      }

      if (m.hullWeatherBeltDecal) {
        for (const sd of [-1, 1]) {
          const beltH = Math.max(1.2, D - T - 1.05);
          foreGroup.add(
            buildConformingHullDecal(
              evalRedHullX,
              (zz) => (evalSt(zz).ySheerBot + bootTopY) * 0.5,
              -L * 0.345,
              -0.4,
              beltH,
              sd,
              m.hullWeatherBeltDecal,
              22,
            ),
          );
          aftGroup.add(
            buildConformingHullDecal(
              evalRedHullX,
              (zz) => (evalSt(zz).ySheerBot + bootTopY) * 0.5,
              0.4,
              L * 0.315,
              beltH,
              sd,
              m.hullWeatherBeltDecal,
              22,
            ),
          );
        }
      }

      if (options.historicInlandBillboard) {
        const inlandMat = makeInlandHullBillboardMaterial();
        if (inlandMat) {
          for (const sd of [-1, 1]) {
            ship.add(
              buildConformingHullDecal(
                evalRedHullX,
                (zz) => evalSt(zz).ySheer - 2.05,
                -24.0 * (L / 206.65),
                22.0 * (L / 206.65),
                3.05,
                sd,
                inlandMat,
                24,
              ),
            );
          }
        }
      }

      const bowDraftMat = makeDraftMarksMaterial(['28', '26', '24', '22', '20']);
      if (bowDraftMat) {
        for (const sd of [-1, 1]) {
          foreGroup.add(
            buildConformingHullDecal(
              evalRedHullX,
              () => 1.05,
              -L * 0.4865,
              -L * 0.4842,
              2.0,
              sd,
              bowDraftMat,
              6,
            ),
          );
        }
      }
    }

    // ------------------------------------------------------------------------
    // 3. WINGLESS FORWARD SUPERSTRUCTURE (EXACT LORAIN SHEET 2 & SHEET 5 FRAMES):
    //    - Bow-following pearl-gray Texas House: Frame 13 (-96.4 m) to Frame 34.5 (-79.4 m)
    //    - Bow-following Texas Deck & forward-flared white dodger: Frame 12 (-97.45 m) to Frame 36 (-78.3 m)
    //    - 15-window Turret Pilothouse nested forward into the bow V: Frame 16.5 (-95.1 m) to Frame 27.5 (-86.85 m)
    //    - Stepped-down Aft Chart/Ventilating House: Frame 27.5 (-86.85 m) to Frame 33.8 (-80.95 m)
    // ------------------------------------------------------------------------
    const scaleL = L / 206.65;
    const scaleB = B / 21.34;
    const stTxMid = evalSt(-88.0 * scaleL);
    const fcDeckY = stTxMid.yTopRail + camberM * 0.35;

    if (detailTier <= 1) {
      // Angled White Bow Steering Pole with Red-Orange Tip (`zoom_bn_aerial_bow_deck.jpg`)
      const stStem = evalSt(-L * 0.498);
      const poleFoot = new THREE.Vector3(0, stStem.yTopRail + 1.08, -L * 0.5 + 0.45);
      const poleTip = new THREE.Vector3(0, stStem.yTopRail + 5.85, -L * 0.5 - 7.5);
      const poleRedJoin = poleFoot.clone().lerp(poleTip, 0.9);
      foreGroup.add(
        strutBetween(poleFoot, poleRedJoin, 0.105, 0.056, m.cabinWhite, 8),
        strutBetween(poleRedJoin, poleTip, 0.056, 0.045, m.safetyOrange, 8),
      );

      if (detailTier === 0) {
        const stayPt = poleFoot.clone().lerp(poleTip, 0.62);
        const stStay = evalSt(-L * 0.482);
        for (const sd of [-1, 1]) {
          foreGroup.add(
            strutBetween(
              new THREE.Vector3(sd * (stStay.halfDeck - 0.2), stStay.yTopRail + 1.05, -L * 0.482),
              stayPt,
              0.018,
              0.018,
              m.darkIron,
              4,
            ),
          );
        }

        // Compact forecastle peak escape scuttle & twin vents ahead of -97.45 m Texas dodger
        const stPeak = evalSt(-100.1 * scaleL);
        addBox(0.76, 0.34, 0.76, m.cabinWhite, 0, stPeak.yTopRail + 0.08, -100.2 * scaleL, foreGroup);
        for (const sx of [-1.15 * scaleB, 1.15 * scaleB]) {
          const mv = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.17, 0.62, 10), m.cabinWhite);
          mv.position.set(sx, stPeak.yTopRail + 0.32, -98.85 * scaleL);
          foreGroup.add(mv);
        }
      }
    }

    // 3b. Concentric Round-Front White & Gray-Banded Texas Stateroom House (`PLAN OF FORECASTLE DECK` Sheet 5)
    //     Measured at 29.94 px/m off `grid_fwd_3plans.jpg`: full R ~ 7.15 m semicircular front centered at Frame 25!
    const txH = 2.68;
    const txAftFwd = 79.4 * scaleL;
    const txNoseFwd = 95.1 * scaleL;
    const txMaxHalfW = 7.42 * scaleB;
    const txNoseRound = 6.95 * scaleL;
    const txRing = bowFollowingHouseRing(evalSt, txAftFwd, txNoseFwd, 1.62 * scaleB, txMaxHalfW, txNoseRound, 24, 36);
    foreGroup.add(
      loftedRingWall(txRing, txRing, fcDeckY - 0.22, fcDeckY + 0.9, m.cabinWhite),
      loftedRingWall(txRing, txRing, fcDeckY + 0.9, fcDeckY + 1.98, m.texasGray),
      loftedRingWall(txRing, txRing, fcDeckY + 1.98, fcDeckY + 2.46, m.cabinWhite),
      loftedRingWall(txRing, txRing, fcDeckY + 2.46, fcDeckY + txH - 0.08, m.trimNavy),
    );

    if (detailTier === 0) {
      // Sample exact `(x, z, yaw)` at any stbd point `(targetX, targetFwd)` or `targetFwd` along `txRing`
      const placeOnTxSide = (targetFwd: number, sideSign: number) => {
        let best = { x: txMaxHalfW, fwd: targetFwd, dx: 0, df: 1 };
        let bestD = Infinity;
        for (let k = 1; k < txRing.length - 1; k++) {
          const [x0, f0] = txRing[k];
          const [x1, f1] = txRing[k + 1];
          if (x0 < -0.01 && x1 < -0.01) continue;
          const t = clamp01((targetFwd - f0) / (f1 - f0 || 1e-5));
          const xf = lerp(x0, x1, t);
          const ff = lerp(f0, f1, t);
          const d = Math.abs(ff - targetFwd);
          if (xf >= 0 && d < bestD) {
            bestD = d;
            best = { x: xf, fwd: ff, dx: x1 - x0, df: f1 - f0 };
          }
        }
        const slopeYaw = Math.atan2(-best.dx, Math.max(1e-4, best.df));
        const yaw = sideSign > 0 ? Math.PI / 2 - slopeYaw : -Math.PI / 2 + slopeYaw;
        return { x: sideSign * best.x, z: -best.fwd, yaw };
      };

      // Stateroom windows distributed smoothly around the R ~ 7.15 m semicircular front + aft lounge sides (`PLAN OF FORECASTLE DECK`)
      const txJoinFwd = txNoseFwd - txNoseRound;
      const txJoinHW = Math.min(txMaxHalfW, evalSt(-txJoinFwd).halfDeck - 1.62 * scaleB);
      for (const sd of [-1, 1]) {
        // Curved front semicircle stateroom windows (Staterooms No. 1, 2, 5, 6)
        for (const aDeg of [14, 34, 56, 74]) {
          const a = (aDeg * Math.PI) / 180;
          const wx = sd * Math.cos(a) * txJoinHW;
          const wf = txJoinFwd + Math.sin(a) * txNoseRound;
          // Outward normal of ellipse (txJoinHW*cos a, txNoseRound*sin a) in (x, z=-fwd)
          const nx = sd * Math.cos(a) / txJoinHW;
          const nz = -Math.sin(a) / txNoseRound;
          const yaw = Math.atan2(nx, nz);
          const win = buildFramedWindow(0.74, 0.92, m.cabinWhite, m.glassDark);
          win.position.set(wx, fcDeckY + 1.44, -wf);
          win.rotation.y = yaw;
          foreGroup.add(win);
        }
        // Aft observation-lounge paired side windows
        for (const wf of [86.8, 85.7, 83.4, 82.3].map((f) => f * scaleL)) {
          const p = placeOnTxSide(wf, sd);
          const win = buildFramedWindow(0.74, 0.92, m.cabinWhite, m.glassDark);
          win.position.set(p.x, fcDeckY + 1.44, p.z);
          win.rotation.y = p.yaw;
          foreGroup.add(win);
        }
        const dp = placeOnTxSide(80.6 * scaleL, sd);
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.9, 0.1), m.cabinWhite);
        door.position.set(dp.x, fcDeckY + 1.02, dp.z);
        door.rotation.y = dp.yaw;
        foreGroup.add(door);

        // Exterior inclined companionway stairs up to Texas Deck (`PLAN OF TEXAS DECK` Frames 27..31)
        const stB = evalSt(-81.8 * scaleL);
        const stT = evalSt(-85.5 * scaleL);
        const stairBot = new THREE.Vector3(sd * (stB.halfDeck - 0.82), fcDeckY, -81.5 * scaleL);
        const stairTop = new THREE.Vector3(sd * (stT.halfDeck - 0.98), fcDeckY + txH - 0.05, -85.4 * scaleL);
        foreGroup.add(buildStairway(stairBot, stairTop, 0.76, 11, m.cabinWhite));

        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 8, 16), m.safetyOrange);
        ring.rotation.y = Math.PI / 2;
        ring.position.set(sd * (evalSt(-L * 0.386).halfDeck - 0.08), fcDeckY + 0.58, -L * 0.386);
        foreGroup.add(ring);
      }
    }

    // 3c. Concentric Round-Front Texas Deck & Forward-Flared White Dodger (`PLAN OF TEXAS DECK` Sheet 5)
    //     Full R ~ 7.85 m circular front centered at Frame 25 (-88.2 m), wrapping symmetrically around the round pilothouse!
    const txDeckY = fcDeckY + txH - 0.08;
    const brAftFwd = 78.4 * scaleL;
    const brNoseFwd = 96.05 * scaleL;
    const brMaxHalfW = 8.22 * scaleB;
    const brNoseRound = 7.85 * scaleL;
    const brRing = bowFollowingHouseRing(evalSt, brAftFwd, brNoseFwd, 1.05 * scaleB, brMaxHalfW, brNoseRound, 24, 40);
    foreGroup.add(extrudePlan(ringToShape(brRing), 0.18, txDeckY, m.cabinWhite, 38));
    foreGroup.add(extrudePlan(ringToShape(brRing), 0.05, txDeckY + 0.18, m.steelDeckGray, 38));

    if (detailTier <= 1) {
      // Solid white forward-flared windbreak dodger runs symmetrically Port-Aft -> Round Nose -> Stbd-Aft
      const dodgerSideStopFwd = 86.25 * scaleL;
      const stbdHalf: Array<{ x: number; z: number }> = [];
      for (let k = 1; k < brRing.length; k++) {
        const [rx, rf] = brRing[k];
        if (rx < 0.02) break;
        if (rf >= dodgerSideStopFwd) stbdHalf.push({ x: rx * 0.992, z: -rf });
      }
      const dodgerPts: Array<{ x: number; y: number; z: number }> = [];
      for (let i = 0; i < stbdHalf.length; i++) {
        dodgerPts.push({ x: -stbdHalf[i].x, y: txDeckY + 0.18, z: stbdHalf[i].z });
      }
      dodgerPts.push({ x: 0, y: txDeckY + 0.18, z: -brNoseFwd });
      for (let i = stbdHalf.length - 1; i >= 0; i--) {
        dodgerPts.push({ x: stbdHalf[i].x, y: txDeckY + 0.18, z: stbdHalf[i].z });
      }
      foreGroup.add(buildCurvedBulwarkWall(dodgerPts, 1.16, 0.28, 0.2, m.cabinWhite));
      const capPts = dodgerPts.map((p) => ({ x: p.x, y: p.y + 1.16, z: p.z }));
      foreGroup.add(buildCurvedBulwarkWall(capPts, 0.07, 0.02, 0.22, m.trimNavy));

      if (detailTier === 0) {
        const aftBackZ = -brAftFwd + 0.12;
        const xDodgerEnd = stbdHalf[0] ? stbdHalf[0].x : brMaxHalfW;
        const xAftCorner = Math.min(brMaxHalfW, evalSt(-brAftFwd).halfDeck - 1.05 * scaleB) - 0.08;
        for (const sd of [-1, 1]) {
          const sideRailPts = [
            new THREE.Vector3(sd * xDodgerEnd, txDeckY + 0.22, -dodgerSideStopFwd),
            new THREE.Vector3(
              sd * lerp(xDodgerEnd, xAftCorner, 0.5),
              txDeckY + 0.22,
              lerp(-dodgerSideStopFwd, aftBackZ, 0.5),
            ),
            new THREE.Vector3(sd * xAftCorner, txDeckY + 0.22, aftBackZ),
            new THREE.Vector3(sd * 1.2, txDeckY + 0.22, aftBackZ),
          ];
          foreGroup.add(buildPipeRailing(sideRailPts, 1.05, 3, 1.85, m.cabinWhite));

          // Navigation sidelight boxes & gyro peloruses at aft corners of Texas Deck (`Sheet 5` — no bridge wings!)
          const slX = sd * (xAftCorner - 0.12);
          const slZ = aftBackZ - 0.45;
          addBox(0.36, 0.38, 0.52, m.darkIron, slX, txDeckY + 0.85, slZ, foreGroup);
          const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), sd < 0 ? m.navPort : m.navStbd);
          lamp.position.set(slX + sd * 0.14, txDeckY + 1.04, slZ - 0.16);
          foreGroup.add(lamp);

          const pelX = sd * (xAftCorner - 1.15);
          foreGroup.add(
            strutBetween(
              new THREE.Vector3(pelX, txDeckY + 0.22, slZ - 0.35),
              new THREE.Vector3(pelX, txDeckY + 1.32, slZ - 0.35),
              0.1,
              0.08,
              m.cabinWhite,
              8,
            ),
          );
          const pelDial = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 12), m.brass);
          pelDial.position.set(pelX, txDeckY + 1.38, slZ - 0.35);
          foreGroup.add(pelDial);
        }
      }
    }

    // 3d. Stepped-Out Wider Captain's Cabin Aft of Round Pilothouse (`PLAN OF TEXAS DECK` Frames 28..33.5 & aerial photo!)
    //     Steps outward 0.90 m wider than the round pilothouse on both sides (`11.72 m` wide vs `9.92 m` pilothouse)!
    const phBaseY = txDeckY + 0.22;
    const phNoseFwd = 93.05 * scaleL; // Frame 17
    const phAftFwd = 86.25 * scaleL; // Frame 28
    const phCenterFwd = (phNoseFwd + phAftFwd) * 0.5; // 89.65 m
    const phHalfLen = (phNoseFwd - phAftFwd) * 0.5; // 3.40 m (total fore-aft = 6.80 m)
    const phAftBhdZ = -phAftFwd;

    const aftFanLen = 4.65 * scaleL;
    const aftFanW = 11.72 * scaleB; // 38'-5" blueprint width — wider than pilothouse!
    const aftFanH = 2.38;
    const aftFanCenterZ = phAftBhdZ + aftFanLen * 0.5;

    // Rounded-corner Captain's house block with white lower/upper walls, gray window band & dark slate roof (`media_1797338084257_29ad61af.jpg`)
    const capHW = aftFanW * 0.5;
    const capF0 = phAftFwd - aftFanLen;
    const capF1 = phAftFwd + 0.05;
    const capR = 0.55 * scaleB;
    const capShape = new THREE.Shape();
    capShape.moveTo(-capHW + capR, capF0);
    capShape.lineTo(capHW - capR, capF0);
    capShape.quadraticCurveTo(capHW, capF0, capHW, capF0 + capR);
    capShape.lineTo(capHW, capF1 - capR);
    capShape.quadraticCurveTo(capHW, capF1, capHW - capR, capF1);
    capShape.lineTo(-capHW + capR, capF1);
    capShape.quadraticCurveTo(-capHW, capF1, -capHW, capF1 - capR);
    capShape.lineTo(-capHW, capF0 + capR);
    capShape.quadraticCurveTo(-capHW, capF0, -capHW + capR, capF0);
    capShape.closePath();

    foreGroup.add(
      extrudePlan(capShape, 0.92, phBaseY, m.cabinWhite, 12),
      extrudePlan(capShape, 1.02, phBaseY + 0.92, m.texasGray, 12),
      extrudePlan(capShape, aftFanH - 1.94, phBaseY + 1.94, m.cabinWhite, 12),
      extrudePlan(capShape, 0.12, phBaseY + aftFanH, m.trimNavy, 12),
      extrudePlan(capShape, 0.06, phBaseY + aftFanH + 0.12, m.roofSlate, 12),
    );

    if (detailTier === 0) {
      for (const sd of [-1, 1]) {
        // Side windows + forward-facing window on the stepped-out cheek (`media_1797338084257_29ad61af.jpg`!)
        for (const wz of [phAftBhdZ + 1.25 * scaleL, phAftBhdZ + 2.45 * scaleL, phAftBhdZ + 3.65 * scaleL]) {
          const win = buildFramedWindow(0.76, 0.88, m.cabinWhite, m.glassDark);
          win.position.set(sd * (capHW + 0.01), phBaseY + 1.43, wz);
          win.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
          foreGroup.add(win);
        }
        const cheekWin = buildFramedWindow(0.56, 0.88, m.cabinWhite, m.glassDark);
        cheekWin.position.set(sd * (capHW - 0.46), phBaseY + 1.43, phAftBhdZ - 0.06);
        cheekWin.rotation.y = Math.PI;
        foreGroup.add(cheekWin);
      }
      const vpZ = phAftBhdZ + aftFanLen + 0.14;
      foreGroup.add(
        strutBetween(
          new THREE.Vector3(0, phBaseY + 0.4, vpZ),
          new THREE.Vector3(0, phBaseY + aftFanH + 1.35, vpZ),
          0.14,
          0.14,
          m.cabinWhite,
          10,
        ),
      );
      const hoodHook = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.13, 8, 12, Math.PI), m.cabinWhite);
      hoodHook.rotation.y = Math.PI / 2;
      hoodHook.position.set(0, phBaseY + aftFanH + 1.35, vpZ - 0.24);
      foreGroup.add(hoodHook);

      const rY = phBaseY + aftFanH + 0.18;
      foreGroup.add(
        buildPipeRailing(
          [
            new THREE.Vector3(-capHW + 0.18, rY, phAftBhdZ + 0.25),
            new THREE.Vector3(-capHW + 0.18, rY, phAftBhdZ + aftFanLen - 0.18),
            new THREE.Vector3(capHW - 0.18, rY, phAftBhdZ + aftFanLen - 0.18),
            new THREE.Vector3(capHW - 0.18, rY, phAftBhdZ + 0.25),
          ],
          0.84,
          2,
          1.8,
          m.cabinWhite,
        ),
      );
    }

    // 3e. True Round-Front Cylindrical Turret Pilothouse (`PLAN OF PILOT HOUSE` Sheet 5 & `media_1797338084257_29ad61af.jpg`)
    //     Width = 9.92 m (phHalfW = 4.96 m), Semicircular Drum Radius = 5.18 m (76% of total 6.80 m length is pure circular drum,
    //     with only 1.62 m aft door jambs — concentric with the round Texas Dodger & round Texas House!)
    const phHalfW = 4.96 * scaleB;
    const phNoseD = 5.18 * scaleL;
    const phSillH = 1.94;
    const phGlassH = 1.18;
    const phInwardRake = 0.2;

    const phBaseRing = uHouseRing(phCenterFwd, phHalfW, -phHalfLen, phHalfLen, phNoseD, 0, 52);
    const phSillRing = uHouseRing(phCenterFwd, phHalfW - 0.04, -phHalfLen, phHalfLen - 0.04, phNoseD - 0.04, 0, 52);
    foreGroup.add(loftedRingWall(phBaseRing, phSillRing, phBaseY, phBaseY + phSillH, m.cabinWhite));

    const phGlassBotRing = uHouseRing(phCenterFwd, phHalfW - 0.1, -phHalfLen + 0.04, phHalfLen - 0.1, phNoseD - 0.1, 0, 52);
    const phGlassTopRing = uHouseRing(
      phCenterFwd,
      phHalfW - 0.1 - phInwardRake * 0.85,
      -phHalfLen + 0.04,
      phHalfLen - 0.1 - phInwardRake,
      phNoseD - 0.1 - phInwardRake,
      0,
      52,
    );
    foreGroup.add(
      loftedRingWall(
        phGlassBotRing,
        phGlassTopRing,
        phBaseY + phSillH,
        phBaseY + phSillH + phGlassH,
        detailTier === 0 ? m.wheelhouseGlass : m.glassDark,
      ),
    );

    if (detailTier === 0) {
      // 3D Wheelhouse Interior (visible through the round panoramic wheelhouse windows!)
      const floorRing = uHouseRing(phCenterFwd, phHalfW - 0.18, -phHalfLen + 0.1, phHalfLen - 0.18, phNoseD - 0.18, 0, 24);
      foreGroup.add(extrudePlan(ringToShape(floorRing), 0.12, phBaseY + phSillH - 0.85, m.roofSlate, 22));
      addBox((phHalfW - 0.35) * 2, 2.05, 0.14, m.forecastleGray, 0, phBaseY + phSillH - 0.8, -(phAftFwd + 1.55 * scaleL), foreGroup);
      const helmZ = -(phNoseFwd - 2.15 * scaleL);
      addBox(1.6, 0.14, 1.35, m.woodTeak, 0, phBaseY + phSillH - 0.74, helmZ, foreGroup);
      addBox(0.32, 0.92, 0.32, m.cabinWhite, 0, phBaseY + phSillH - 0.6, helmZ - 0.2, foreGroup);
      const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.03, 8, 18), m.woodTeak);
      wheelRim.position.set(0, phBaseY + phSillH + 0.34, helmZ - 0.02);
      const binn = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 1.05, 10), m.brass);
      binn.position.set(0, phBaseY + phSillH - 0.12, helmZ - 0.72);
      const chad = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.08, 10), m.brass);
      chad.position.set(0.95, phBaseY + phSillH - 0.1, helmZ - 0.45);
      const radarHood = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.15, 10), m.darkIron);
      radarHood.position.set(-0.95, phBaseY + phSillH - 0.1, helmZ - 0.42);
      foreGroup.add(wheelRim, binn, chad, radarHood);

      // Navy-blue sill pin-stripe & merged window mullions framing 13 continuous curved drum panes + 2 aft door-side panes (15 total!)
      const sillTrimLo = uHouseRing(phCenterFwd, phHalfW + 0.02, -phHalfLen - 0.02, phHalfLen + 0.02, phNoseD + 0.02, 0, 48);
      foreGroup.add(extrudePlan(ringToShape(sillTrimLo), 0.1, phBaseY + phSillH - 0.09, m.trimNavy, 44));

      const arcCyLo = phCenterFwd + (phHalfLen - 0.04) - (phNoseD - 0.04);
      const arcCyHi = phCenterFwd + (phHalfLen - 0.1 - phInwardRake) - (phNoseD - 0.1 - phInwardRake);
      const rLoX = phHalfW - 0.03;
      const rLoZ = phNoseD - 0.03;
      const rHiX = phHalfW - 0.04 - phInwardRake * 0.85;
      const rHiZ = phNoseD - 0.04 - phInwardRake;

      const mulTmp = new THREE.Group();
      // 14 mullions (0..13) dividing the full 180 deg circular front drum into 13 panoramic curved windows (`PLAN OF PILOT HOUSE`)
      for (let i = 0; i <= 13; i++) {
        const a = (i / 13) * Math.PI;
        const pLo = new THREE.Vector3(Math.cos(a) * rLoX, phBaseY + phSillH - 0.02, -(arcCyLo + Math.sin(a) * rLoZ));
        const pHi = new THREE.Vector3(
          Math.cos(a) * rHiX,
          phBaseY + phSillH + phGlassH + 0.04,
          -(arcCyHi + Math.sin(a) * rHiZ),
        );
        const mul = strutBetween(pLo, pHi, 0.082, 0.082, m.cabinWhite, 4);
        mul.rotation.y = a;
        mulTmp.add(mul);
      }
      for (const sd of [-1, 1]) {
        // Single aft jamb mullion framing the window pane immediately forward of the Frame 26.5 exterior door
        const aftJambFwd = phAftFwd + 1.05 * scaleL;
        const pLo = new THREE.Vector3(sd * rLoX, phBaseY + phSillH - 0.02, -aftJambFwd);
        const pHi = new THREE.Vector3(sd * rHiX, phBaseY + phSillH + phGlassH + 0.04, -aftJambFwd);
        mulTmp.add(strutBetween(pLo, pHi, 0.082, 0.082, m.cabinWhite, 4));

        // Wheelhouse exterior side doors at aft corners (`PLAN OF PILOT HOUSE` Frame 26.5)
        const phDoor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.05, 0.76), m.forecastleGray);
        phDoor.position.set(sd * (phHalfW - 0.01), phBaseY + 1.05, -(phAftFwd + 0.56 * scaleL));
        foreGroup.add(phDoor);

        // Curved pilothouse quarter nameboards conforming smoothly around the circular drum shoulder (`zoom_full_bow_mast.jpg`)
        const phBoardMat = makePilothouseBoardMaterial('WILFRED SYKES');
        if (phBoardMat) {
          const evalDrumX = (zz: number) => {
            const fwd = -zz;
            if (fwd <= arcCyLo) return phHalfW - 0.01;
            const sinA = clamp01((fwd - arcCyLo) / Math.max(0.1, phNoseD - 0.02));
            return (phHalfW - 0.01) * Math.sqrt(Math.max(0, 1 - sinA * sinA));
          };
          foreGroup.add(
            buildConformingHullDecal(
              evalDrumX,
              () => phBaseY + phSillH - 0.36,
              -(arcCyLo + 1.65 * scaleL),
              -(arcCyLo - 0.55 * scaleL),
              0.34,
              sd,
              phBoardMat,
              12,
            ),
          );
        }
      }
      foreGroup.add(collapseGroupToSingleMesh(mulTmp, m.cabinWhite));
    }

    // Horizontal Projecting Round White Sunvisor Roof + Aft Side-Door Visor Shelters (`PLAN OF PILOT HOUSE` & aerial photo!)
    const visorY = phBaseY + phSillH + phGlassH;
    const visorDarkRing = uHouseRing(phCenterFwd, phHalfW + 0.26, -phHalfLen - 0.08, phHalfLen + 0.46, phNoseD + 0.36, 0, 52);
    const visorWhiteRing = uHouseRing(phCenterFwd, phHalfW + 0.32, -phHalfLen - 0.12, phHalfLen + 0.52, phNoseD + 0.42, 0, 52);
    foreGroup.add(extrudePlan(ringToShape(visorDarkRing), 0.07, visorY - 0.03, m.bootBlack, 44));
    foreGroup.add(extrudePlan(ringToShape(visorWhiteRing), 0.2, visorY + 0.04, m.cabinWhite, 44));
    foreGroup.add(extrudePlan(ringToShape(visorDarkRing), 0.05, visorY + 0.24, m.roofSlate, 44));

    // Rounded aft side-door visor ears aligning over the stepped-out Captain's cabin (`PLAN OF PILOT HOUSE` Frame 27)
    if (detailTier <= 1) {
      const earShape = new THREE.Shape();
      const earW = capHW + 0.08;
      const f0 = phAftFwd - 0.12;
      const f1 = phAftFwd + 1.38 * scaleL;
      earShape.moveTo(-earW + 0.35, f0);
      earShape.lineTo(earW - 0.35, f0);
      earShape.quadraticCurveTo(earW, f0, earW, f0 + 0.45);
      earShape.lineTo(earW, f1 - 0.55);
      earShape.quadraticCurveTo(earW, f1, earW - 0.65, f1);
      earShape.lineTo(-earW + 0.65, f1);
      earShape.quadraticCurveTo(-earW, f1, -earW, f1 - 0.55);
      earShape.lineTo(-earW, f0 + 0.45);
      earShape.quadraticCurveTo(-earW, f0, -earW + 0.35, f0);
      earShape.closePath();
      foreGroup.add(extrudePlan(earShape, 0.07, visorY - 0.03, m.bootBlack, 12));
      foreGroup.add(extrudePlan(earShape, 0.2, visorY + 0.04, m.cabinWhite, 12));
      foreGroup.add(extrudePlan(earShape, 0.05, visorY + 0.24, m.roofSlate, 12));
    }

    // Low Raised Round Pilothouse Roof Monitor + Modern White A-Frame Dual-Radar Mast
    const monY = visorY + 0.28;
    const monRing = uHouseRing(phCenterFwd, phHalfW * 0.54, -1.65, 1.85, phNoseD * 0.52, 0, 32);
    foreGroup.add(extrudePlan(ringToShape(monRing), 0.3, monY, m.cabinWhite, 26));
    foreGroup.add(extrudePlan(ringToShape(monRing), 0.05, monY + 0.3, m.roofSlate, 26));

    // Modern Tripod / A-Frame Dual-Radar Mast stepped on pilothouse roof (`zoom_full_bow_mast.jpg`)
    const fwdMastZ = phAftBhdZ + 0.65;
    const fwdMastBase = new THREE.Vector3(0, visorY + 0.28, fwdMastZ);
    const fwdMastMid = new THREE.Vector3(0, visorY + 4.95, fwdMastZ + 0.22);
    const fwdMastTop = new THREE.Vector3(0, visorY + 8.15, fwdMastZ + 0.36);
    const radarScanner = new THREE.Group();
    radarScanner.name = 'RadarScanner';

    if (detailTier <= 1) {
      const mastTmp = new THREE.Group();
      // Sturdy central column + port & starboard angled A-frame tubular legs + aft ladder struts
      mastTmp.add(
        strutBetween(fwdMastBase, fwdMastMid, 0.21, 0.16, m.cabinWhite, 10),
        strutBetween(fwdMastMid, fwdMastTop, 0.11, 0.06, m.cabinWhite, 8),
      );
      for (const sd of [-1, 1]) {
        mastTmp.add(
          strutBetween(
            new THREE.Vector3(sd * 1.45 * scaleB, visorY + 0.28, fwdMastZ + 0.35),
            new THREE.Vector3(sd * 0.2, visorY + 3.85, fwdMastZ + 0.2),
            0.085,
            0.075,
            m.cabinWhite,
            7,
          ),
          // Aft-angled white V-antenna/guy booms visible on chart-house corners in `zoom_bn_aerial_bow_deck.jpg`
          strutBetween(
            new THREE.Vector3(sd * (aftFanW * 0.44), phBaseY + aftFanH + 0.16, phAftBhdZ + aftFanLen - 0.55),
            new THREE.Vector3(sd * (aftFanW * 0.44 + 1.55), phBaseY + aftFanH + 2.35, phAftBhdZ + aftFanLen - 1.35),
            0.055,
            0.04,
            m.cabinWhite,
            6,
          ),
        );
      }
      // Lower & upper radar scanner platforms + wide signal cross-yardarms (`zoom_full_bow_mast.jpg`)
      const rad1Y = visorY + 3.45;
      const rad2Y = visorY + 5.15;
      addBox(0.95, 0.12, 0.85, m.cabinWhite, 0, rad1Y, fwdMastZ - 0.35, mastTmp);
      addBox(0.85, 0.12, 0.78, m.cabinWhite, 0, rad2Y, fwdMastZ + 0.18, mastTmp);
      addBox(4.35 * scaleB, 0.09, 0.09, m.cabinWhite, 0, visorY + 4.45, fwdMastZ + 0.2, mastTmp);
      addBox(2.45 * scaleB, 0.07, 0.07, m.cabinWhite, 0, visorY + 6.55, fwdMastZ + 0.3, mastTmp);
      // Top T-bar anemometer/VHF crosshead
      addBox(1.15, 0.05, 0.05, m.cabinWhite, 0, visorY + 8.12, fwdMastZ + 0.36, mastTmp);
      // Upper static S-band wide T-bar radar array (`zoom_bn_aerial_bow_deck.jpg`)
      addBox(2.65 * scaleB, 0.16, 0.24, m.cabinWhite, 0, rad2Y + 0.24, fwdMastZ + 0.18, mastTmp);

      for (const fL of [0.56, 0.88]) {
        const lp = fwdMastBase.clone().lerp(fwdMastTop, fL);
        addBox(0.1, 0.08, 0.35, m.cabinWhite, 0, lp.y, lp.z - 0.2, mastTmp);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), m.navWhite);
        bulb.position.set(0, lp.y + 0.08, lp.z - 0.38);
        foreGroup.add(bulb);
      }
      foreGroup.add(collapseGroupToSingleMesh(mastTmp, m.cabinWhite));

      // Lower spinning X-band marine radar scanner (`radarScanner`)
      radarScanner.position.set(0, rad1Y + 0.26, fwdMastZ - 0.35);
      addBox(2.15, 0.16, 0.24, m.cabinWhite, 0, 0, 0, radarScanner);
      foreGroup.add(radarScanner);
    }

    if (detailTier === 0) {
      // Mast aft ladder rungs, signal halyards, pilothouse roof searchlights, satcom dome & Kahlenberg airhorn
      const wireTmp = new THREE.Group();
      for (let k = 1; k <= 12; k++) {
        const ry = lerp(visorY + 0.55, visorY + 4.75, k / 12);
        addBox(0.42, 0.03, 0.04, m.cabinWhite, 0, ry, fwdMastZ + 0.42, foreGroup);
      }
      for (const sd of [-1, 1]) {
        const yardPt = new THREE.Vector3(sd * 2.05 * scaleB, visorY + 4.45, fwdMastZ + 0.2);
        wireTmp.add(
          strutBetween(yardPt, new THREE.Vector3(sd * aftFanW * 0.46, phBaseY + aftFanH + 0.2, phAftBhdZ + 2.6), 0.014, 0.014, m.darkIron, 4),
          // Vertical VHF whip antennas on pilothouse roof corners (`zoom_full_bow_mast.jpg`)
          strutBetween(
            new THREE.Vector3(sd * (phHalfW * 0.86), visorY + 0.28, -(phCenterFwd - 0.2)),
            new THREE.Vector3(sd * (phHalfW * 0.86), visorY + 3.65, -(phCenterFwd - 0.2)),
            0.022,
            0.012,
            m.cabinWhite,
            5,
          ),
        );
      }
      foreGroup.add(collapseGroupToSingleMesh(wireTmp, m.darkIron));

      // White satcom/GPS dome on pilothouse brow (`zoom_full_bow_mast.jpg`)
      const gpsZ = -(phNoseFwd - 1.05 * scaleL);
      foreGroup.add(
        strutBetween(new THREE.Vector3(0.75, visorY + 0.28, gpsZ), new THREE.Vector3(0.75, visorY + 1.05, gpsZ), 0.06, 0.05, m.cabinWhite, 6),
      );
      const gpsDome = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), m.cabinWhite);
      gpsDome.position.set(0.75, visorY + 1.22, gpsZ);
      foreGroup.add(gpsDome);

      // Port & starboard forward pilothouse roof searchlights on pedestals (`zoom_full_bow_mast.jpg`)
      for (const sd of [-1, 1]) {
        const cx = sd * (phHalfW * 0.52);
        const cz = -(phNoseFwd - 1.25 * scaleL);
        foreGroup.add(strutBetween(new THREE.Vector3(cx, visorY + 0.28, cz), new THREE.Vector3(cx, visorY + 1.02, cz), 0.07, 0.055, m.cabinWhite, 6));
        const cLamp = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.38, 10), m.darkIron);
        cLamp.rotation.x = Math.PI / 2;
        cLamp.position.set(cx, visorY + 1.14, cz - 0.04);
        const cLens = new THREE.Mesh(new THREE.CircleGeometry(0.17, 10), m.navWhite);
        cLens.rotation.y = Math.PI;
        cLens.position.set(cx, visorY + 1.14, cz - 0.24);
        foreGroup.add(cLamp, cLens);
      }

      // Centerline Kahlenberg multi-trumpet airhorn (`zoom_bn_aerial_bow_deck.jpg`)
      for (const sx of [-0.18, 0, 0.18]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.68, 10), m.darkIron);
        horn.rotation.x = -Math.PI / 2;
        horn.position.set(sx, monY + 0.52, -(phNoseFwd - 1.95 * scaleL));
        foreGroup.add(horn);
      }

      // Circular perimeter safety handrail around pilothouse roof (`zoom_full_bow_mast.jpg`)
      const phRoofRail = [];
      const railCy = phNoseFwd - phNoseD;
      for (let i = 0; i <= 16; i++) {
        const a = (i / 16) * Math.PI;
        phRoofRail.push(
          new THREE.Vector3(
            Math.cos(a) * (phHalfW - 0.24),
            visorY + 0.28,
            -(railCy + Math.sin(a) * (phNoseD - 0.24)),
          ),
        );
      }
      foreGroup.add(buildPipeRailing(phRoofRail, 0.72, 2, 1.55, m.darkIron));
    }

    // ------------------------------------------------------------------------
    // 4. SPAR DECK: 18 PHOTO-VERIFIED CARGO HATCHES (44' x 11' ON 24' CENTERS)
    //    WITH BRIGHT SAFETY-YELLOW COAMINGS & OXIDE-RED COVERS,
    //    WHITE TRAVELLING HATCH CRANE ("WILFRED SYKES") AT HATCH #8
    // ------------------------------------------------------------------------
    const deckMidY = D - T;
    // Post-1975 self-unloader spar-deck layout (`zoom_bn_aerial_bow_deck.jpg` & `zoom_bn_broadside_profile.jpg`):
    //   Forecastle bulkhead: -78.3 m | Fwd winches: -75.2 m | Hatch #1..#18: -71.285 m .. +53.07 m
    //   White loop-belt trunk front bulkhead: +57.80 m | Stowed 250-ft boom tip: -12.40 m (over Hatch #9)
    //   White travelling hatch crane parked ahead of stowed boom tip at Hatch #8 (-20.08 m)!
    const pitch = 7.315 * (L / 206.65);
    const firstHatchZ = -71.285 * (L / 206.65);
    const hatchW = 13.41 * (B / 21.34);
    const hatchL = 3.35 * (L / 206.65);

    const foreCoamingTmp = new THREE.Group();
    const aftCoamingTmp = new THREE.Group();
    const foreLidTmp = new THREE.Group();
    const aftLidTmp = new THREE.Group();
    const foreLugTmp = new THREE.Group();
    const aftLugTmp = new THREE.Group();
    const foreClampLocs: Array<[number, number, number]> = [];
    const aftClampLocs: Array<[number, number, number]> = [];

    for (let i = 0; i < hatchCount; i++) {
      const z = firstHatchZ + i * pitch;
      const stH = evalSt(z);
      const yDeck = stH.ySheer - 0.04 + camberM * 0.55;
      const isFore = z < 0;
      const coamGrp = isFore ? foreCoamingTmp : aftCoamingTmp;
      const lidGrp = isFore ? foreLidTmp : aftLidTmp;
      const lugGrp = isFore ? foreLugTmp : aftLugTmp;

      if (detailTier === 2) {
        addBox(hatchW, 0.46, hatchL, m.coamingYellow, 0, yDeck, z, coamGrp);
        addBox(hatchW + 0.2, 0.14, hatchL + 0.2, m.hatchOxide, 0, yDeck + 0.46, z, lidGrp);
      } else {
        // Safety-yellow vertical hatch coaming walls + oxide-red one-piece steel cover (`zoom_bn_aerial_bow_deck.jpg`)
        addBox(hatchW, 0.48, hatchL, m.coamingYellow, 0, yDeck, z, coamGrp);
        addBox(hatchW + 0.24, 0.14, hatchL + 0.22, m.hatchOxide, 0, yDeck + 0.48, z, lidGrp);
        if (detailTier === 0) {
          for (const rx of [-hatchW * 0.34, -hatchW * 0.17, 0, hatchW * 0.17, hatchW * 0.34]) {
            addBox(0.18, 0.08, hatchL + 0.16, m.hatchOxide, rx, yDeck + 0.62, z, lidGrp);
          }
          for (const sd of [-1, 1]) {
            addBox(0.22, 0.22, 0.32, m.darkIron, sd * 3.6, yDeck + 0.6, z, lugGrp);
          }
          const clampTarget = isFore ? foreClampLocs : aftClampLocs;
          for (const sd of [-1, 1]) {
            for (let k = 0; k < 7; k++) {
              const cz = z - hatchL * 0.44 + hatchL * 0.88 * (k / 6);
              clampTarget.push([sd * (hatchW * 0.5 + 0.08), yDeck + 0.32, cz]);
            }
          }
          for (let k = 0; k < 9; k++) {
            const cx = -hatchW * 0.44 + hatchW * 0.88 * (k / 8);
            clampTarget.push([cx, yDeck + 0.32, z - hatchL * 0.5 - 0.08]);
            clampTarget.push([cx, yDeck + 0.32, z + hatchL * 0.5 + 0.08]);
          }
        }
      }
    }

    if (foreCoamingTmp.children.length > 0) foreGroup.add(collapseGroupToSingleMesh(foreCoamingTmp, m.coamingYellow));
    if (aftCoamingTmp.children.length > 0) aftGroup.add(collapseGroupToSingleMesh(aftCoamingTmp, m.coamingYellow));
    if (foreLidTmp.children.length > 0) foreGroup.add(collapseGroupToSingleMesh(foreLidTmp, m.hatchOxide));
    if (aftLidTmp.children.length > 0) aftGroup.add(collapseGroupToSingleMesh(aftLidTmp, m.hatchOxide));
    if (foreLugTmp.children.length > 0) foreGroup.add(collapseGroupToSingleMesh(foreLugTmp, m.darkIron));
    if (aftLugTmp.children.length > 0) aftGroup.add(collapseGroupToSingleMesh(aftLugTmp, m.darkIron));

    if (detailTier === 0) {
      const clampGeo = new THREE.BoxGeometry(0.14, 0.32, 0.14);
      addInstancedBoxes(foreClampLocs, clampGeo, m.darkIron, foreGroup);
      addInstancedBoxes(aftClampLocs, clampGeo, m.darkIron, aftGroup);
    }

    // Longitudinal hatch-crane rails (-75.0 m .. +56.8 m ahead of white loop-belt trunk, split at z = 0)
    const railForeStart = -L * 0.365;
    const railAftEnd = 56.8 * scaleL;
    const craneRailX = 7.45 * (B / 21.34);
    if (detailTier <= 1) {
      for (const sd of [-1, 1]) {
        addBox(0.16, 0.16, Math.abs(railForeStart), m.darkIron, sd * craneRailX, deckMidY + 0.2, railForeStart * 0.5, foreGroup);
        addBox(0.16, 0.16, railAftEnd, m.darkIron, sd * craneRailX, deckMidY + 0.2, railAftEnd * 0.5, aftGroup);
      }
    }

    let craneZ;
    if (cranePos === 'stowed') {
      // Parked right in the aisle ahead of Hatch #9 (z = -15.4 m), snug ~3 m ahead of the stowed 250-ft boom tip (-12.4 m)
      // matching `media_1797312499414_7d87da55.jpg`, `zoom_3024_boom_crane.jpg` & `zoom_bn_aerial_bow_deck.jpg`!
      craneZ = firstHatchZ + 7.64 * pitch;
    } else {
      const idxC = clamp(Number(cranePos) || 0, 0, hatchCount - 1);
      craneZ = firstHatchZ + idxC * pitch;
    }
    const craneDeckY = evalSt(craneZ).ySheer - 0.04 + camberM * 0.28;
    const hatchCrane =
      detailTier <= 1 ? buildTravellingHatchCrane(B, craneDeckY, craneZ, m) : new THREE.Group();
    if (detailTier <= 1) {
      (craneZ < 0 ? foreGroup : aftGroup).add(hatchCrane);
    }

    if (detailTier === 0) {
      // 6 Mooring Winches in clear deck bays (aft pair outboard along gunwales clear of +57.8 m loop-belt trunk)
      const winchPlacements = [
        { x: -2.4, z: -L * 0.364, rot: 0 },
        { x: 2.4, z: -L * 0.364, rot: Math.PI },
        { x: -8.35 * scaleB, z: -8.5 * scaleL, rot: Math.PI / 2 },
        { x: 8.35 * scaleB, z: 8.2 * scaleL, rot: -Math.PI / 2 },
        { x: -8.35 * scaleB, z: 49.4 * scaleL, rot: Math.PI / 2 },
        { x: 8.35 * scaleB, z: 49.4 * scaleL, rot: -Math.PI / 2 },
      ];
      for (const wp of winchPlacements) {
        const wMesh = buildMooringWinch(m);
        const stW = evalSt(wp.z);
        const uW = wp.x / stW.halfDeck;
        wMesh.position.set(wp.x, stW.ySheer - 0.02 + camberM * (1 - uW * uW), wp.z);
        wMesh.rotation.y = wp.rot;
        (wp.z < 0 ? foreGroup : aftGroup).add(wMesh);
      }

      // 7 pairs of curved swan-neck floodlight poles along port & stbd gunwales (-69 m .. +54 m)
      for (let k = 0; k < 7; k++) {
        const z = lerp(-L * 0.335, 53.5 * scaleL, k / 6);
        if (Math.abs(z) < 0.8) continue;
        const stL = evalSt(z);
        const grp = z < 0 ? foreGroup : aftGroup;
        for (const sd of [-1, 1]) {
          const pole = buildSwanNeckFloodlight(-sd, m, m.navWhite);
          pole.position.set(sd * (stL.halfDeck - 0.45), stL.ySheer, z);
          grp.add(pole);
        }
      }

      // 3-wire gunwale railings & paired mooring bitts along the spar deck
      const foreBittTmp = new THREE.Group();
      const aftBittTmp = new THREE.Group();
      for (const sd of [-1, 1]) {
        const foreEdgePts = [];
        for (let i = 0; i <= 14; i++) {
          const z = lerp(-L * 0.358, -0.05, i / 14);
          const st = evalSt(z);
          foreEdgePts.push(new THREE.Vector3(sd * (st.halfDeck - 0.14), st.ySheer - 0.02, z));
        }
        foreGroup.add(buildPipeRailing(foreEdgePts, 1.02, 3, 2.8, m.cabinWhite));

        const aftEdgePts = [];
        for (let i = 0; i <= 14; i++) {
          const z = lerp(0.05, L * 0.326, i / 14);
          const st = evalSt(z);
          aftEdgePts.push(new THREE.Vector3(sd * (st.halfDeck - 0.14), st.ySheer - 0.02, z));
        }
        aftGroup.add(buildPipeRailing(aftEdgePts, 1.02, 3, 2.8, m.cabinWhite));

        for (const bz of [-L * 0.34, -L * 0.22, -L * 0.11, L * 0.10, L * 0.21, L * 0.315]) {
          const stB = evalSt(bz);
          const bTmp = bz < 0 ? foreBittTmp : aftBittTmp;
          const bx = sd * (stB.halfDeck - 0.62);
          addBox(0.36, 0.1, 0.96, m.darkIron, bx, stB.ySheer, bz, bTmp);
          for (const dz of [-0.26, 0.26]) {
            const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.56, 10), m.darkIron);
            post.position.set(bx, stB.ySheer + 0.32, bz + dz);
            bTmp.add(post);
          }
        }
      }
      foreGroup.add(collapseGroupToSingleMesh(foreBittTmp, m.darkIron));
      aftGroup.add(collapseGroupToSingleMesh(aftBittTmp, m.darkIron));
    }

    // ------------------------------------------------------------------------
    // 5. AFT SUPERSTRUCTURE & 1975 FRASER SHIPYARDS SELF-UNLOADER SYSTEM:
    //    LOOP-BELT ELEVATOR TOWER, HYDRAULIC LUFFING RAM, 250-FT DISCHARGE BOOM,
    //    WHITE/GRAY-BANDED POOP CABIN, ELLIPTICAL BOAT DECK & MODERN SILVER/NAVY STACK
    // ------------------------------------------------------------------------
    const stPoopMid = evalSt(L * 0.40);
    const poopDeckY = stPoopMid.ySheer + 2.62 * (D / 11.28) + 0.12;

    const aftCabFrontZ = 71.8 * scaleL;
    const aftCabEndZ = L * 0.442;
    const aftCabLen = aftCabEndZ - aftCabFrontZ;
    const aftCabMidZ = (aftCabFrontZ + aftCabEndZ) * 0.5;
    const aftCabW = 11.4 * (B / 21.34);
    const aftCabH = 2.68;

    // 3-band white / gray-window-band / white aft poop deckhouse (`zoom_bn_stern_stack_tower.jpg` & `zoom_bn_aerial_stern.jpg`)
    addBox(aftCabW, 0.98, aftCabLen, m.cabinWhite, 0, poopDeckY - 0.1, aftCabMidZ, aftGroup);
    addBox(aftCabW + 0.02, 1.08, aftCabLen + 0.02, m.texasGray, 0, poopDeckY + 0.88, aftCabMidZ, aftGroup);
    addBox(aftCabW, aftCabH - 2.06, aftCabLen, m.cabinWhite, 0, poopDeckY + 1.96, aftCabMidZ, aftGroup);

    // Overhanging Elliptical Boat-Deck Promenade Canopy with Navy-Blue Fascia & Oxide-Red Non-Skid Deck (`zoom_bn_aerial_stern.jpg`)
    const canopyFrontZ = 71.8 * scaleL;
    const canopyAftZ = L * 0.472;
    const canopyHalfW = 7.45 * (B / 21.34);
    const canopyShape = new THREE.Shape();
    const canSteps = 28;
    canopyShape.moveTo(-canopyHalfW, -canopyFrontZ);
    canopyShape.lineTo(canopyHalfW, -canopyFrontZ);
    const ellStartZ = L * 0.422;
    canopyShape.lineTo(canopyHalfW, -ellStartZ);
    for (let i = 1; i <= canSteps; i++) {
      const a = (i / canSteps) * Math.PI;
      const x = Math.cos(a) * canopyHalfW;
      const z = ellStartZ + Math.sin(a) * (canopyAftZ - ellStartZ);
      canopyShape.lineTo(x, -z);
    }
    canopyShape.lineTo(-canopyHalfW, -canopyFrontZ);
    canopyShape.closePath();

    const boatDeckY = poopDeckY + aftCabH - 0.1;
    aftGroup.add(extrudePlan(canopyShape, 0.2, boatDeckY, m.trimNavy, 24));
    aftGroup.add(extrudePlan(canopyShape, 0.05, boatDeckY + 0.2, m.deckOxide, 24));

    // Complete 1975 Fraser Shipyards Self-Unloader System (Trunk + Loop-Belt Tower + Hydraulic Ram + 250-ft Boom)
    const selfUnloader = buildSelfUnloaderSystem(L, B, poopDeckY, boatDeckY, evalSt, camberM, detailTier, m);
    if (boomSlewDeg !== 0 || boomLuffDeg !== null) {
      selfUnloader.setBoomPose(boomSlewDeg, boomLuffDeg);
    }
    aftGroup.add(selfUnloader.group);

    // Streamlined Silver/Navy Funnel + Twin Angled Black Exhaust Pipes (`zoom_bn_stern_stack_tower.jpg`, aft of loop-belt tower!)
    const fidleyZ = 80.6 * scaleL;
    addBox(4.8, 0.24, 7.2, m.trimNavy, 0, boatDeckY + 0.2, fidleyZ, aftGroup);

    const funnel = buildStreamlinedFunnelModern(m);
    funnel.position.set(0, boatDeckY + 0.42, fidleyZ + 0.1);
    aftGroup.add(funnel);

    if (detailTier <= 1) {
      // Modern single-arm davit cranes, SOLAS liferaft canisters & starboard rescue skiff (`zoom_bn_aerial_stern.jpg`)
      for (const sd of [-1, 1]) {
        const ls = buildModernAftLifesavingStation(sd, m);
        ls.position.set(sd * (B * 0.5 - 1.55), poopDeckY, 76.2 * scaleL);
        aftGroup.add(ls);
      }
    }

    if (detailTier === 0) {
      const stanchionTmp = new THREE.Group();
      for (const sd of [-1, 1]) {
        for (let k = 0; k < 7; k++) {
          const wz = 76.8 * scaleL + k * 2.15 * scaleL;
          if (wz < aftCabEndZ - 0.6) {
            const win = buildFramedWindow(0.74, 0.92, m.cabinWhite, m.glassDark);
            win.position.set(sd * (aftCabW * 0.5 + 0.02), poopDeckY + 1.42, wz);
            win.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
            aftGroup.add(win);
          }
        }
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.9, 0.84), m.cabinWhite);
        door.position.set(sd * (aftCabW * 0.5 + 0.02), poopDeckY + 0.98, 74.8 * scaleL);
        aftGroup.add(door);

        for (const aDeg of [18, 46, 74]) {
          const a = (aDeg * Math.PI) / 180;
          const px = sd * Math.cos(a) * (canopyHalfW - 0.25);
          const pz = ellStartZ + Math.sin(a) * (canopyAftZ - ellStartZ - 0.25);
          stanchionTmp.add(
            strutBetween(
              new THREE.Vector3(px, poopDeckY - 0.05, pz),
              new THREE.Vector3(px, boatDeckY + 0.05, pz),
              0.075,
              0.075,
              m.cabinWhite,
              6,
            ),
          );
        }

        // Orange life rings on aft boat deck rail (`zoom_bn_stern_stack_tower.jpg`)
        const lRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 8, 16), m.safetyOrange);
        lRing.rotation.y = Math.PI / 2;
        lRing.position.set(sd * (canopyHalfW - 0.08), boatDeckY + 0.72, L * 0.428);
        aftGroup.add(lRing);
      }
      aftGroup.add(collapseGroupToSingleMesh(stanchionTmp, m.cabinWhite));

      // 3-bar white pipe railing around Poop Deck perimeter & Boat-Deck Roof
      const poopPerimPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 14; i++) {
        const z = lerp(L * 0.348, L * 0.498, i / 14);
        const st = evalSt(z);
        poopPerimPts.push(new THREE.Vector3(-(st.halfDeck - 0.16), st.ySheer + 2.62 * (D / 11.28), z));
      }
      for (let i = 13; i >= 0; i--) {
        const p = poopPerimPts[i];
        poopPerimPts.push(new THREE.Vector3(-p.x, p.y, p.z));
      }
      aftGroup.add(buildPipeRailing(poopPerimPts, 1.02, 3, 2.4, m.cabinWhite));

      const roofRailPts = [new THREE.Vector3(-(canopyHalfW - 0.15), boatDeckY + 0.22, canopyFrontZ + 0.15)];
      roofRailPts.push(new THREE.Vector3(-(canopyHalfW - 0.15), boatDeckY + 0.22, ellStartZ));
      for (let i = 1; i <= 16; i++) {
        const a = Math.PI - (i / 16) * Math.PI;
        roofRailPts.push(
          new THREE.Vector3(
            Math.cos(a) * (canopyHalfW - 0.15),
            boatDeckY + 0.22,
            ellStartZ + Math.sin(a) * (canopyAftZ - ellStartZ - 0.15),
          ),
        );
      }
      roofRailPts.push(new THREE.Vector3(canopyHalfW - 0.15, boatDeckY + 0.22, canopyFrontZ + 0.15));
      aftGroup.add(buildPipeRailing(roofRailPts, 1.0, 3, 2.3, m.cabinWhite));

      // Twin gray HVAC units between loop-belt tower & funnel (`zoom_bn_aerial_stern.jpg`)
      for (const hx of [-2.15 * scaleB, 2.15 * scaleB]) {
        addBox(1.55, 1.15, 1.75, m.forecastleGray, hx, boatDeckY + 0.24, 75.5 * scaleL, aftGroup);
      }

      // Black horizontal cylindrical auxiliary fuel tank on legs & stove exhaust stack aft of funnel (`zoom_bn_stern_stack_tower.jpg`)
      const auxTank = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.85, 14), m.bootBlack);
      auxTank.rotation.z = Math.PI / 2;
      auxTank.position.set(0.35, boatDeckY + 1.05, 89.2 * scaleL);
      aftGroup.add(auxTank);
      addBox(1.35, 0.58, 0.65, m.darkIron, 0.35, boatDeckY + 0.24, 89.2 * scaleL, aftGroup);
      aftGroup.add(
        strutBetween(
          new THREE.Vector3(-0.95, boatDeckY + 0.24, 89.6 * scaleL),
          new THREE.Vector3(-0.95, boatDeckY + 2.75, 89.6 * scaleL),
          0.14,
          0.15,
          m.bootBlack,
          10,
        ),
      );
      addBox(0.46, 0.08, 0.46, m.bootBlack, -0.95, boatDeckY + 2.85, 89.6 * scaleL, aftGroup);

      // White satcom dome on aft boat deck & angled stern flagpole with U.S. ensign (`zoom_bn_stern_stack_tower.jpg`)
      aftGroup.add(
        strutBetween(
          new THREE.Vector3(0, boatDeckY + 0.24, 85.4 * scaleL),
          new THREE.Vector3(0, boatDeckY + 1.45, 85.4 * scaleL),
          0.05,
          0.06,
          m.darkIron,
          6,
        ),
      );
      const aftDome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), m.cabinWhite);
      aftDome.position.set(0, boatDeckY + 1.62, 85.4 * scaleL);
      aftGroup.add(aftDome);

      const stFlag = evalSt(L * 0.498);
      const fpBase = new THREE.Vector3(0, stFlag.ySheer + 2.65, L * 0.498);
      const fpTip = new THREE.Vector3(0, stFlag.ySheer + 7.2, L * 0.5 + 1.65);
      aftGroup.add(strutBetween(fpBase, fpTip, 0.055, 0.03, m.cabinWhite, 6));
      const usFlagMat = makeUsEnsignMaterial();
      if (usFlagMat) {
        const ensign = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.15), usFlagMat);
        ensign.rotation.y = Math.PI / 2;
        ensign.position.set(0.02, stFlag.ySheer + 6.35, L * 0.5 + 2.35);
        aftGroup.add(ensign);
      }
    }

    // ------------------------------------------------------------------------
    // 6. 18'-6" 4-BLADE BRONZE PROPELLER & GOLDSCHMIDT CONTRAGUIDE RUDDER
    // ------------------------------------------------------------------------
    const propeller =
      detailTier <= 1 ? buildFourBladeBronzePropeller(5.64 * (D / 11.28), m) : new THREE.Group();
    propeller.position.set(0, -T + 3.05, propZ);
    if (detailTier <= 1) aftGroup.add(propeller);

    // Articulated rudder is mounted directly on root aftGroup so helm angle updates all LOD tiers.

    ship.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const mat = mesh.material;
        const isOverlay = Array.isArray(mat)
          ? mat.some((mt) => mt.polygonOffset)
          : Boolean(mat && mat.polygonOffset);
        if (!isOverlay) {
          obj.castShadow = castShadow;
          obj.receiveShadow = receiveShadow;
        }
      }
    });

    const bridgeEye = new THREE.Vector3(0, phBaseY + phSillH + phGlassH * 0.52, -(phNoseFwd - 0.85 * scaleL));

    return {
      ship,
      foreGroup,
      aftGroup,
      bridgeEye,
      rudders: [] as THREE.Object3D[],
      propeller,
      hatchCrane,
      radarScanner,
      funnel,
      dischargeBoom: selfUnloader.boomPivot,
      setBoomPose: selfUnloader.setBoomPose,
    };
  };

  const hero = buildDetailLevel(0);
  let med: ReturnType<typeof buildDetailLevel> | null = null;
  let low: ReturnType<typeof buildDetailLevel> | null = null;

  const root = new THREE.Group();
  root.name = 'SS_Wilfred_Sykes';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'ForeGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'AftGroup';
  root.add(foreGroup, aftGroup);

  let foreLod: THREE.LOD | null = null;
  let aftLod: THREE.LOD | null = null;

  if (useLodRoot) {
    med = buildDetailLevel(1);
    low = buildDetailLevel(2);

    foreLod = new THREE.LOD();
    foreLod.name = 'ForeLOD';
    foreLod.addLevel(hero.foreGroup, 0);
    foreLod.addLevel(med.foreGroup, 550);
    foreLod.addLevel(low.foreGroup, 1800);
    foreGroup.add(foreLod);

    aftLod = new THREE.LOD();
    aftLod.name = 'AftLOD';
    aftLod.addLevel(hero.aftGroup, 0);
    aftLod.addLevel(med.aftGroup, 550);
    aftLod.addLevel(low.aftGroup, 1800);
    aftGroup.add(aftLod);
  } else {
    foreGroup.add(hero.foreGroup);
    aftGroup.add(hero.aftGroup);
  }

  // Single articulated Goldschmidt Contraguide rudder directly on aftGroup
  const rudderZ = L * 0.5 - 4.55;
  const rudderSpan = 6.15 * (D / 11.28);
  const rudderChord = 3.55 * (L / 206.65);
  const rudder = buildContraguideRudder(rudderSpan, rudderChord, m);
  rudder.position.set(0, -T + rudderSpan * 0.5 + 0.35, rudderZ);
  rudder.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
    }
  });
  aftGroup.add(rudder);

  if (scale !== 1) root.scale.setScalar(scale);

  const setBoomPose = (slewDeg = 0, extraLuffDeg: number | null = null): void => {
    hero.setBoomPose(slewDeg, extraLuffDeg);
    if (med) med.setBoomPose(slewDeg, extraLuffDeg);
    if (low) low.setBoomPose(slewDeg, extraLuffDeg);
  };

  const setWeathering = (level = 0.72): void => {
    const w = clamp01(level);
    m._weathering = w;
    const hullNormS = 0.34 + w * 0.34;
    m.hullVertex.normalScale.set(hullNormS, hullNormS);
    m.hullVertex.roughness = lerp(0.58, 0.88, w);
    m.hullRed.normalScale.set(hullNormS * 0.85, hullNormS * 0.85);
    m.hullRed.roughness = lerp(0.58, 0.86, w);

    const deckNormS = 0.3 + w * 0.28;
    m.deckOxide.normalScale.set(deckNormS, deckNormS);
    m.deckOxide.roughness = lerp(0.76, 0.98, w);
    m.hatchOxide.normalScale.set(deckNormS, deckNormS);
    m.hatchOxide.roughness = lerp(0.7, 0.94, w);

    const coamNormS = 0.24 + w * 0.32;
    m.coamingYellow.normalScale.set(coamNormS, coamNormS);
    m.coamingYellow.roughness = lerp(0.5, 0.78, w);

    const cabNormS = 0.2 + w * 0.16;
    m.cabinWhite.normalScale.set(cabNormS, cabNormS);
    m.cabinWhite.roughness = lerp(0.46, 0.62, w);
    m.forecastleGray.normalScale.set(cabNormS, cabNormS);
    m.forecastleGray.roughness = lerp(0.52, 0.7, w);
    m.texasGray.normalScale.set(cabNormS, cabNormS);
    m.texasGray.roughness = lerp(0.5, 0.68, w);

    if (m.anchorRustDecal) {
      m.anchorRustDecal.opacity = w * 0.9;
      m.anchorRustDecal.visible = w > 0.01;
    }
    if (m.hullWeatherBeltDecal) {
      m.hullWeatherBeltDecal.opacity = w * 0.75;
      m.hullWeatherBeltDecal.visible = w > 0.01;
    }
  };
  setWeathering(initialWeathering);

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
          if (stdMt.metalnessMap) texs.add(stdMt.metalnessMap);
          if (stdMt.alphaMap) texs.add(stdMt.alphaMap);
          if (stdMt.bumpMap) texs.add(stdMt.bumpMap);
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
    bridgeEye: hero.bridgeEye,
    rudders: [rudder],
    propeller: hero.propeller,
    hatchCrane: hero.hatchCrane,
    radarScanner: hero.radarScanner,
    funnel: hero.funnel,
    dischargeBoom: hero.dischargeBoom,
    setBoomPose,
    setWeathering,
    dispose,
  };

  root.userData.wilfredSykes = parts;
  Object.assign(root.userData, parts);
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
    hatchCount: vis.hatchCount ?? 18,
    colors: {
      ...(vis.hullColor ? { hullRed: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomDark: vis.bottomColor } : {}),
      ...(vis.deckColor ? { deckOxide: vis.deckColor } : {}),
      ...(vis.houseColor ? { cabinWhite: vis.houseColor } : {}),
      ...(vis.trimColor ? { trimGray: vis.trimColor } : {}),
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

function addInstancedPortholes(locs: Array<{ x: number; y: number; z: number; yaw: number }>, glassGeo: THREE.BufferGeometry, rimGeo: THREE.BufferGeometry, glassMat: THREE.Material, rimMat: THREE.Material, parent: THREE.Object3D): void {
  if (locs.length === 0) return;
  const glasses = new THREE.InstancedMesh(glassGeo, glassMat, locs.length);
  const rims = new THREE.InstancedMesh(rimGeo, rimMat, locs.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < locs.length; i++) {
    const { x, y, z, yaw } = locs[i];
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    glasses.setMatrixAt(i, dummy.matrix);
    rims.setMatrixAt(i, dummy.matrix);
  }
  parent.add(glasses, rims);
}

function addInstancedBoxes(coords: Array<[number, number, number]>, geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D): void {
  if (coords.length === 0) return;
  const inst = new THREE.InstancedMesh(geo, mat, coords.length);
  const mtx = new THREE.Matrix4();
  for (let i = 0; i < coords.length; i++) {
    mtx.makeTranslation(coords[i][0], coords[i][1], coords[i][2]);
    inst.setMatrixAt(i, mtx);
  }
  parent.add(inst);
}

export default createWilfredSykes;
