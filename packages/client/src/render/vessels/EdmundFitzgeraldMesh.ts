// Procedural Three.js 3D model of the Great Lakes bulk ore carrier SS Edmund Fitzgerald
// (built 1957-1958 by Great Lakes Engineering Works, River Rouge, MI, Hull No. 301;
// owned by Northwestern Mutual Life Insurance Co. and operated by the Columbia
// Transportation Division of Oglebay Norton Co., 1958-1975).
//
// Modeled directly from historical photographs and dimensioned engineering drawings:
//   - Great Lakes Engineering Works Hull No. 301 General Arrangement (Apr 21, 1958)
//     & Outboard Profile (May 5, 1958), L. W. Shanteau (Detroit Historical Society).
//   - Great Lakes Maritime Institute / Dossin Great Lakes Museum technical drawing
//     "Great Lakes Ore Carrier S.S. Edmund Fitzgerald" (David A. McDonald, based on
//     H. M. Varian et al. 1958 SNAME paper), including Forebody/Afterbody Half-Breadth
//     Plans, Body Plan, Midship Section, Forward & After Cabin Details, and Color Scheme.
//   - NTSB Marine Accident Report NTSB-MAR-78-3 (May 4, 1978), Vessel Information &
//     Figures 2, 4, 5, 6, 8.
//   - Archival color & B/W photographs (1971 St. Marys River series 1-4, MacArthur Lock
//     stern view, USACE broadside, USCG upbound aerial, and preserved Valley Camp /
//     Great Lakes Shipwreck Museum artifacts).
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 729'-0" LOA on the design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Split cleanly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

const FT = 0.3048;

export const FITZGERALD_SPECS = {
  loa: 729 * FT, // 222.20 m
  lbp: 711 * FT, // 216.71 m
  beam: 75 * FT, // 22.86 m
  mouldedDepth: 39 * FT, // 11.887 m
  designDraft: 24.5 * FT, // 7.468 m connecting-channel draft (summer ~27.3 ft)
  sheerFwd: 6.0 * FT, // 1.829 m forward spar sheer at stem
  sheerAft: 3.5 * FT, // 1.067 m aft spar sheer at cruiser stern
  sheerStrakeH: (15.375 / 12) * FT, // 0.391 m (15 3/8 in above weather deck at side, NTSB p. 10)
  camber: (16 / 12) * FT, // 0.406 m deck camber
  tumblehome: (10 / 12) * FT, // 0.254 m upper topside tumblehome per side
  bilgeRadius: 4.5 * FT, // 1.372 m bilge turn radius
  hatchCount: 21, // 7-6-8 arrangement across Holds 1, 2, 3
  hatchWidth: 48 * FT, // 14.630 m transversely (NTSB p. 10)
  hatchLength: 11 * FT, // 3.353 m longitudinally (NTSB p. 10)
  hatchSpacing: 24 * FT, // 7.3152 m center-to-center
  hatchCoamingH: 2.0 * FT, // 0.610 m (24 in coaming, NTSB p. 10)
  propDiameter: 19.5 * FT, // 5.944 m 4-bladed propeller
} as const;

export interface EdmundFitzgeraldPalette {
  /** Columbia rust red-brown: hull topsides, spar deck fence stanchions, anchors. */
  hullRedBrown: string;
  /** Anti-fouling dark lower hull below waterline. */
  bottomDark: string;
  /** Black waterline boot-topping, masts, cabin pipe railings, rudder, stack soot cap. */
  black: string;
  /** Oxide rust red: spar deck plating, hatch covers, hatch coamings. */
  sparRustRed: string;
  /** Columbia light cream-beige: forecastle & poop above spar deck, cabins, hatch crane, stern lettering. */
  lightBeige: string;
  /** Dark Columbia brown: stack lower/upper bands, after deckhouse roof equipment & ventilators. */
  columbiaBrown: string;
  /** Columbia ochre-yellow stack center band. */
  stackYellow: string;
  /** Columbia crimson-red stack star & pennant lettering. */
  starRed: string;
  /** Royal blue for ship's swallowtail name pennant border. */
  pennantBlue: string;
  /** Medium slate-gray: cabin decks (forecastle, bridge, flying bridge, boat deck). */
  cabinDeckGray: string;
  /** Metallic silver/aluminum: primary & aux radar scanners, flying-bridge instruments, whistle. */
  silver: string;
  /** Dark tinted pilothouse & cabin window glass. */
  glassDark: string;
  /** International orange: lifebuoys & lifeboat interior trim. */
  safetyOrange: string;
  /** Cast manganese bronze propeller & ship's bell. */
  bronze: string;
}

export interface EdmundFitzgeraldOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  hatchCount?: number;
  /** Hatch index (0..20, 0 = Hatch #1 forward) where the travelling hatch crane is parked. Default 18 (Hatch #19, per GLMI Deck Plan). */
  craneHatchIndex?: number;
  /** Hull/deck/cabin weathering intensity in [0, 1]. Default 0.68. */
  weathering?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<EdmundFitzgeraldPalette>;
}

export interface EdmundFitzgeraldEquipmentAnchors {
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

export interface EdmundFitzgeraldParts {
  specs: typeof FITZGERALD_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propeller: THREE.Group;
  radarScanner: THREE.Group;
  auxRadarScanner: THREE.Group;
  hatchCrane: THREE.Group;
  funnel: THREE.Group;
  equipment: EdmundFitzgeraldEquipmentAnchors;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: EdmundFitzgeraldPalette = {
  hullRedBrown: '#6d261e',
  bottomDark: '#261816',
  black: '#17191c',
  sparRustRed: '#8b3324',
  lightBeige: '#eee9dd',
  columbiaBrown: '#35201c',
  stackYellow: '#eab432',
  starRed: '#b9251e',
  pennantBlue: '#14469c',
  cabinDeckGray: '#6c7379',
  silver: '#cfd6dc',
  glassDark: '#16212b',
  safetyOrange: '#d84a1b',
  bronze: '#c89b3c',
};

interface FitzMaterials {
  hullRedBrown: THREE.MeshStandardMaterial;
  bottomDark: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  bootBlack: THREE.MeshStandardMaterial;
  sparRustRed: THREE.MeshStandardMaterial;
  hatchCoaming: THREE.MeshStandardMaterial;
  lightBeige: THREE.MeshStandardMaterial;
  columbiaBrown: THREE.MeshStandardMaterial;
  stackBrown: THREE.MeshStandardMaterial;
  stackYellow: THREE.MeshStandardMaterial;
  stackTopBlack: THREE.MeshStandardMaterial;
  starRed: THREE.MeshStandardMaterial;
  starWhite: THREE.MeshStandardMaterial;
  cabinDeckGray: THREE.MeshStandardMaterial;
  silver: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  safetyOrange: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  pocketVoid: THREE.MeshStandardMaterial;
  wireRope: THREE.MeshStandardMaterial;
  bowAnchorRustDecal: THREE.MeshStandardMaterial | null;
  sternAnchorWashDecal: THREE.MeshStandardMaterial | null;
  hullWeatherBeltDecal: THREE.MeshStandardMaterial | null;
  beigeStreakDecal: THREE.MeshStandardMaterial | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

/** Projects a 3D point & normal to uniform meter-scaled triplanar UVs (`1 UV = tileMeters`). */
function triplanarUV(
  vx: number,
  vy: number,
  vz: number,
  nx: number,
  ny: number,
  nz: number,
  tileMeters = 8.0,
): [number, number] {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  const inv = 1 / tileMeters;
  if (ay >= ax && ay >= az) return [vx * inv, vz * inv];
  if (ax >= az) return [vz * inv, vy * inv];
  return [vx * inv, vy * inv];
}

function applyWorldTriplanarUVs(
  geo: THREE.BufferGeometry,
  tileMeters = 8.0,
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
  for (let i = 0; i < pos.count; i++) {
    const [u, v] = triplanarUV(
      pos.getX(i) + offsetX,
      pos.getY(i) + offsetY,
      pos.getZ(i) + offsetZ,
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0,
      tileMeters,
    );
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y0: number,
  z: number,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyWorldTriplanarUVs(geo, 8.0, x, y0 + h * 0.5, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y0 + h * 0.5, z);
  return m;
}

function strut(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rBot: number,
  rTop: number,
  mat: THREE.Material,
  segs = 8,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(1e-4, dir.length());
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, len, segs), mat);
  m.position.copy(a).addScaledVector(dir, 0.5);
  m.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return m;
}

// -----------------------------------------------------------------------------
// Calibrated Hull Lines Functions (scaled cleanly if L, B, D, T vary slightly)
// -----------------------------------------------------------------------------

interface HullScaler {
  L: number;
  halfL: number;
  B: number;
  halfB: number;
  D: number;
  T: number;
  sL: number;
  sB: number;
  sD: number;
  midFreeboard: number;
  fcBreakZ: number;
  poopBreakZ: number;
  /** Spar deck side elevation (y) at longitudinal coordinate z. */
  sparSideY: (z: number) => number;
  /** Forecastle deck side elevation (y) at longitudinal coordinate z (z <= fcBreakZ). */
  fcSideY: (z: number) => number;
  /** Poop / Boat deck side elevation (y) at longitudinal coordinate z (z >= poopBreakZ). */
  poopSideY: (z: number) => number;
  /** Camber crown offset at transverse fraction u = |x| / halfWidth. */
  camberAt: (u: number) => number;
  /** Raked bow stem z-coordinate at elevation y. */
  stemZAtY: (y: number) => number;
  /** Cruiser stern extreme z-coordinate at elevation y. */
  sternZAtY: (y: number) => number;
  /** Hull half-breadth x >= 0 at (z, y). */
  halfBreadthAt: (z: number, y: number) => number;
  /** Deck-level half-breadth x >= 0 at longitudinal coordinate z. */
  deckHalfBreadth: (z: number) => number;
}

function createHullScaler(L: number, B: number, D: number, T: number): HullScaler {
  const sL = L / FITZGERALD_SPECS.loa;
  const sB = B / FITZGERALD_SPECS.beam;
  const sD = D / FITZGERALD_SPECS.mouldedDepth;
  const halfL = L * 0.5;
  const halfB = B * 0.5;
  const midFreeboard = D - T;

  // Measured from GLMI / GLEW Hull 301 Outboard Profile (76.7 ft aft of stem; 143.8 ft fwd of stern):
  const fcBreakZ = -87.72 * sL;
  const poopBreakZ = 67.25 * sL;

  const sparSideY = (z: number): number => {
    if (z < -46.0 * sL) {
      const u = clamp((-z - 46.0 * sL) / (halfL - 46.0 * sL), 0, 1);
      return midFreeboard + FITZGERALD_SPECS.sheerFwd * sD * Math.pow(u, 1.55);
    }
    if (z > 48.0 * sL) {
      const u = clamp((z - 48.0 * sL) / (halfL - 48.0 * sL), 0, 1);
      return midFreeboard + FITZGERALD_SPECS.sheerAft * sD * Math.pow(u, 1.5);
    }
    return midFreeboard;
  };

  const fcSideY = (z: number): number => {
    const u = clamp((-z - -fcBreakZ) / (halfL + fcBreakZ), 0, 1);
    return sparSideY(z) + lerp(2.58, 2.70, u) * sD;
  };

  const poopSideY = (z: number): number => {
    const u = clamp((z - poopBreakZ) / (halfL - poopBreakZ), 0, 1);
    return sparSideY(z) + lerp(2.58, 2.64, u) * sD;
  };

  const camberAt = (u: number): number => {
    const c = clamp(u, 0, 1);
    return FITZGERALD_SPECS.camber * sD * (1 - c * c);
  };

  // Forward raked stem with rounded forefoot (Outboard Profile x = 782..800.5 px):
  const stemTopY = fcSideY(-halfL) + 1.46 * sD;
  const stemZAtY = (y: number): number => {
    const hAboveKeel = clamp(y + T, 0, D + 5.0 * sD);
    // Forefoot rounding from keel (h=0) up to h = 4.2 m (~13.8 ft):
    const footH = 4.2 * sD;
    if (hAboveKeel < footH) {
      const t = hAboveKeel / footH; // 0 at keel -> 1 at lower stem
      const curve = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
      return -lerp(105.6 * sL, 109.15 * sL, curve);
    }
    // Straight raked stem from h = 4.2 m up to stem bulwark cap (-111.10 m at fcTop):
    const rakeFrac = clamp((y - (-T + footH)) / Math.max(0.5, stemTopY - (-T + footH)), 0, 1.08);
    return -lerp(109.15 * sL, 111.10 * sL, rakeFrac);
  };

  // Cruiser stern profile: underwater skeg ends at +104.2 m, overhanging counter sweeps to +111.10 m at poop deck.
  const sternZAtY = (y: number): number => {
    const counterBaseY = -0.35 * sD;
    if (y < counterBaseY) {
      return 104.2 * sL;
    }
    const poopTop = poopSideY(halfL);
    const t = clamp((y - counterBaseY) / Math.max(0.5, poopTop - counterBaseY), 0, 1);
    // Rounded spoon cruiser stern curve:
    const spoon = Math.pow(t, 0.58);
    return lerp(104.2 * sL, 111.10 * sL, spoon);
  };

  const deckHalfBreadth = (z: number): number => {
    if (z <= 0) {
      const bowShoulderZ = -86.2 * sL;
      if (z >= bowShoulderZ) return halfB;
      const u = clamp((bowShoulderZ - z) / (halfL + bowShoulderZ), 0, 1);
      // Bluff Great Lakes forebody half-breadth curve (Stations G -> A -> Stem):
      return halfB * Math.pow(Math.max(0, 1 - Math.pow(u, 1.82)), 0.62);
    }
    const sternShoulderZ = 66.5 * sL;
    if (z <= sternShoulderZ) return halfB;
    const u = clamp((z - sternShoulderZ) / (halfL - sternShoulderZ), 0, 1);
    // Elliptical cruiser stern half-breadth curve (Stations H -> O):
    return halfB * Math.pow(Math.max(0, 1 - Math.pow(u, 1.88)), 0.56);
  };

  const halfBreadthAt = (z: number, y: number): number => {
    const h = clamp(y + T, 0, D + 6.0 * sD);
    const bilgeR = FITZGERALD_SPECS.bilgeRadius * Math.min(sB, sD);

    // Tumblehome above Main Deck (h > 7.8 m up to spar deck):
    const tumbleStart = 7.8 * sD;
    const tumbleEnd = 12.2 * sD;
    const tumbleFrac = smooth01((h - tumbleStart) / Math.max(0.5, tumbleEnd - tumbleStart));
    // Tumblehome applies along midbody and fades at the flared bow stem and stern counter:
    const midMask =
      z < 0
        ? 1 - smooth01((-z - 86.0 * sL) / (16.0 * sL))
        : 1 - smooth01((z - 68.0 * sL) / (26.0 * sL));
    const tumble = FITZGERALD_SPECS.tumblehome * sB * tumbleFrac * midMask;

    if (z <= 0) {
      const zStem = stemZAtY(y);
      if (z <= zStem) return 0;
      const bowShoulderZ = -86.2 * sL;
      let wFrac = 1.0;
      if (z < bowShoulderZ) {
        const span = Math.max(0.25, bowShoulderZ - zStem);
        const u = clamp((bowShoulderZ - z) / span, 0, 1);
        // Finer underwater lines (11', 20' WL) flaring to bluff deck contour above WL (Body Plan right side):
        const wlBlend = smooth01(h / (11.2 * sD));
        const powU = lerp(1.42, 1.84, wlBlend);
        const powW = lerp(0.88, 0.61, wlBlend);
        wFrac = Math.pow(Math.max(0, 1 - Math.pow(u, powU)), powW);
      }
      const localHalfB = Math.max(0, halfB * wFrac - tumble);
      // Bilge turn rounding near keel:
      const localBilge = Math.min(bilgeR, localHalfB * 0.65);
      if (h < localBilge && localBilge > 1e-3) {
        const dy = localBilge - h;
        const inset = localBilge - Math.sqrt(Math.max(0, localBilge * localBilge - dy * dy));
        return Math.max(0, localHalfB - inset);
      }
      return localHalfB;
    }

    // Afterbody (z > 0):
    const zStern = sternZAtY(y);
    if (z >= zStern) return 0;
    const sternShoulderZ = 66.5 * sL;
    let wFrac = 1.0;
    if (z > sternShoulderZ) {
      const span = Math.max(0.35, zStern - sternShoulderZ);
      const u = clamp((z - sternShoulderZ) / span, 0, 1);
      // Underwater run fines smoothly into the propeller skeg (11', 20' WL on Afterbody Half-Breadth Plan):
      const counterBlend = smooth01((y + 1.2 * sD) / (4.8 * sD));
      const powU = lerp(1.25, 1.88, counterBlend);
      const powW = lerp(1.38, 0.56, counterBlend);
      const raw = Math.pow(Math.max(0, 1 - Math.pow(u, powU)), powW);
      // Minimum skeg thickness ahead of propeller post below waterline:
      const skegMin = (1 - counterBlend) * (0.42 / halfB) * (1 - Math.pow(u, 6));
      wFrac = Math.max(raw, skegMin);
    }
    const localHalfB = Math.max(0, halfB * wFrac - tumble);
    const localBilge = Math.min(bilgeR, localHalfB * 0.7);
    if (h < localBilge && localBilge > 1e-3) {
      const dy = localBilge - h;
      const inset = localBilge - Math.sqrt(Math.max(0, localBilge * localBilge - dy * dy));
      return Math.max(0, localHalfB - inset);
    }
    return localHalfB;
  };

  return {
    L,
    halfL,
    B,
    halfB,
    D,
    T,
    sL,
    sB,
    sD,
    midFreeboard,
    fcBreakZ,
    poopBreakZ,
    sparSideY,
    fcSideY,
    poopSideY,
    camberAt,
    stemZAtY,
    sternZAtY,
    halfBreadthAt,
    deckHalfBreadth,
  };
}

// -----------------------------------------------------------------------------
// Watertight Lofted Hull Strip Builder (port + starboard + optional bottom/end caps)
// -----------------------------------------------------------------------------

/**
 * Lofts a hull shell band across ordered `zStations` (increasing z, from bow toward stern)
 * between `yBotFn(z)` and `yTopFn(z)` with `vRows` vertical subdivisions.
 * Clamps each vertex's longitudinal coordinate against `stemZAtY(y)` / `sternZAtY(y)` so
 * the raked bow stem and overhanging cruiser stern close onto x = 0 cleanly without gaps.
 */
function buildHullBandGeometry(
  hs: HullScaler,
  zStations: readonly number[],
  yBotFn: (z: number) => number,
  yTopFn: (z: number) => number,
  vRows: number,
  insetM = 0,
  includeBottomSheet = false,
): THREE.BufferGeometry {
  const nZ = zStations.length;
  const nV = vRows + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const clampZ = (z: number, y: number): number => {
    if (z < 0) return Math.max(z, hs.stemZAtY(y));
    if (z > 0) return Math.min(z, hs.sternZAtY(y));
    return 0;
  };

  // Starboard grid [i * nV + j], then Port grid [nZ * nV + i * nV + j].
  for (const side of [1, -1] as const) {
    for (let i = 0; i < nZ; i++) {
      const zRaw = zStations[i]!;
      const y0 = yBotFn(zRaw);
      const y1 = Math.max(y0 + 1e-3, yTopFn(zRaw));
      for (let j = 0; j < nV; j++) {
        const fv = j / vRows;
        const y = lerp(y0, y1, fv);
        const zc = clampZ(zRaw, y);
        const hb = Math.max(0, hs.halfBreadthAt(zc, y) - insetM);
        positions.push(side * hb, y, zc);
        uvs.push((zc + hs.halfL) / 11.88, (y - hs.sparSideY(zc) * 0.35 + 10.0) / 6.0);
      }
    }
  }

  const stbdBase = 0;
  const portBase = nZ * nV;
  for (let i = 0; i < nZ - 1; i++) {
    for (let j = 0; j < vRows; j++) {
      // Starboard (+X outward normal; z increases with i, y increases with j):
      const a = stbdBase + i * nV + j;
      const b = stbdBase + (i + 1) * nV + j;
      const c = stbdBase + i * nV + (j + 1);
      const d = stbdBase + (i + 1) * nV + (j + 1);
      indices.push(a, c, b, b, c, d);

      // Port (-X outward normal):
      const ap = portBase + i * nV + j;
      const bp = portBase + (i + 1) * nV + j;
      const cp = portBase + i * nV + (j + 1);
      const dp = portBase + (i + 1) * nV + (j + 1);
      indices.push(ap, bp, cp, bp, dp, cp);
    }
  }

  if (includeBottomSheet) {
    // Close flat keel bottom between port (j=0) and starboard (j=0):
    for (let i = 0; i < nZ - 1; i++) {
      const s0 = stbdBase + i * nV;
      const s1 = stbdBase + (i + 1) * nV;
      const p0 = portBase + i * nV;
      const p1 = portBase + (i + 1) * nV;
      indices.push(p0, s0, p1, s0, s1, p1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a cambered & sheered deck surface between `zStations` (increasing z), inset from outer hull skin. */
function buildCamberedDeckGeometry(
  hs: HullScaler,
  zStations: readonly number[],
  sideYFn: (z: number) => number,
  insetM: number,
  uCols = 8,
): THREE.BufferGeometry {
  const nZ = zStations.length;
  const nU = uCols * 2 + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < nZ; i++) {
    const zRaw = zStations[i]!;
    const ySide = sideYFn(zRaw);
    const zc = zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(ySide)) : zRaw > 0 ? Math.min(zRaw, hs.sternZAtY(ySide)) : 0;
    const hw = Math.max(0, hs.deckHalfBreadth(zc) - insetM);
    for (let k = -uCols; k <= uCols; k++) {
      const u = k / uCols; // -1 (port) .. +1 (stbd)
      const x = u * hw;
      const y = ySide + (hw > 0.15 ? hs.camberAt(Math.abs(u)) : 0);
      positions.push(x, y, zc);
      uvs.push(x / 8.0, zc / 8.0);
    }
  }

  for (let i = 0; i < nZ - 1; i++) {
    for (let j = 0; j < nU - 1; j++) {
      const a = i * nU + j;
      const b = (i + 1) * nU + j;
      const c = i * nU + (j + 1);
      const d = (i + 1) * nU + (j + 1);
      // +Y upward normal:
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a vertical bulwark wall (inner + outer + top cap) along a station list following deck sheer. */
function buildDeckEdgeBulwark(
  hs: HullScaler,
  zStations: readonly number[],
  baseYFn: (z: number) => number,
  heightFn: (z: number) => number,
  outerInset: number,
  wallThick: number,
  mat: THREE.Material,
): THREE.Mesh {
  const nZ = zStations.length;
  // 4 vertices per side per station: outerBot(0), outerTop(1), innerTop(2), innerBot(3).
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const side of [1, -1] as const) {
    const baseIdx = positions.length / 3;
    for (let i = 0; i < nZ; i++) {
      const zRaw = zStations[i]!;
      const yb = baseYFn(zRaw);
      const h = Math.max(0.02, heightFn(zRaw));
      const yt = yb + h;
      const zb = zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(yb)) : Math.min(zRaw, hs.sternZAtY(yb));
      const zt = zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(yt)) : Math.min(zRaw, hs.sternZAtY(yt));
      const xOutB = Math.max(0, hs.deckHalfBreadth(zb) - outerInset);
      const xOutT = Math.max(0, hs.deckHalfBreadth(zt) - outerInset);
      const xInB = Math.max(0, xOutB - wallThick);
      const xInT = Math.max(0, xOutT - wallThick);
      positions.push(
        side * xOutB, yb, zb,
        side * xOutT, yt, zt,
        side * xInT, yt, zt,
        side * xInB, yb, zb,
      );
      const uBot = (zb + hs.halfL) / 8.0;
      const uTop = (zt + hs.halfL) / 8.0;
      const vBot = yb / 8.0;
      const vTop = yt / 8.0;
      uvs.push(uBot, vBot, uTop, vTop, uTop, vTop, uBot, vBot);
    }
    for (let i = 0; i < nZ - 1; i++) {
      const r0 = baseIdx + i * 4;
      const r1 = baseIdx + (i + 1) * 4;
      if (side > 0) {
        // Outer face (+X), top cap (+Y), inner face (-X):
        indices.push(r0 + 0, r0 + 1, r1 + 0, r1 + 0, r0 + 1, r1 + 1);
        indices.push(r0 + 1, r0 + 2, r1 + 1, r1 + 1, r0 + 2, r1 + 2);
        indices.push(r0 + 2, r0 + 3, r1 + 2, r1 + 2, r0 + 3, r1 + 3);
      } else {
        indices.push(r0 + 0, r1 + 0, r0 + 1, r1 + 0, r1 + 1, r0 + 1);
        indices.push(r0 + 1, r1 + 1, r0 + 2, r1 + 1, r1 + 2, r0 + 2);
        indices.push(r0 + 2, r1 + 2, r0 + 3, r1 + 2, r1 + 3, r0 + 3);
      }
    }
    // Aft/end cap at i = nZ - 1 (or i = 0 if not on centerline):
    const end = baseIdx + (nZ - 1) * 4;
    if (side > 0) {
      indices.push(end + 0, end + 1, end + 2, end + 0, end + 2, end + 3);
    } else {
      indices.push(end + 0, end + 2, end + 1, end + 0, end + 3, end + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Curved Turret-Front Cabin Helpers (Texas House, Bridge Deck, Pilothouse, Flying Bridge)
// -----------------------------------------------------------------------------

type Pt2 = readonly [x: number, z: number];

/**
 * Builds a CCW planform ring in (x = stbd, fwd = -z) matching the GLEW Hull 301
 * `PILOT HOUSE PLAN` and `TEXAS DECK` blueprint planforms: flat aft wall at `zAft`,
 * straight parallel sides at `±halfW` forward to `zCurveStart`, and a smooth 3-centered
 * turret front reaching `zFront` (`zFront < zCurveStart < zAft`).
 */
function turretHouseRing(
  halfW: number,
  zAft: number,
  zCurveStart: number,
  zFront: number,
  arcSteps = 20,
): Pt2[] {
  const noseD = Math.max(0.2, zCurveStart - zFront);
  const pts: Pt2[] = [
    [-halfW, zAft],
    [halfW, zAft],
  ];
  // Super-ellipse exponent ~2.15 matches the 3-radius Great Lakes turret front on PILOT HOUSE PLAN:
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI; // 0 (stbd) -> pi/2 (bow) -> pi (port)
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const x = Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * halfW;
    const z = zCurveStart - Math.pow(Math.max(0, sa), 0.88) * noseD;
    pts.push([x, z]);
  }
  return pts;
}

function extrudePlanRing(ring: readonly Pt2[], y0: number, height: number, mat: THREE.Material): THREE.Mesh {
  // ExtrudeGeometry uses (x, y_shape), and rotateX(-PI/2) maps y_shape -> -z_world, so y_shape = -z!
  const s = new THREE.Shape();
  s.moveTo(ring[0]![0], -ring[0]![1]);
  for (let i = 1; i < ring.length; i++) {
    s.lineTo(ring[i]![0], -ring[i]![1]);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, 8.0);
  return new THREE.Mesh(geo, mat);
}

/** Open-backed U-shaped curved dodger bulwark wrapping from `zBack` around a turret front to `zFront`. */
function extrudeTurretDodger(
  halfW: number,
  zBack: number,
  zCurveStart: number,
  zFront: number,
  wallThick: number,
  y0: number,
  height: number,
  mat: THREE.Material,
  arcSteps = 22,
): THREE.Mesh {
  const noseD = Math.max(0.2, zCurveStart - zFront);
  const outer: Pt2[] = [[halfW, zBack]];
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    outer.push([
      Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * halfW,
      zCurveStart - Math.pow(Math.max(0, sa), 0.88) * noseD,
    ]);
  }
  outer.push([-halfW, zBack]);

  const hwIn = Math.max(0.2, halfW - wallThick);
  const ndIn = Math.max(0.15, noseD - wallThick);
  const inner: Pt2[] = [[-hwIn, zBack]];
  for (let i = arcSteps; i >= 0; i--) {
    const a = (i / arcSteps) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    inner.push([
      Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * hwIn,
      zCurveStart - Math.pow(Math.max(0, sa), 0.88) * ndIn,
    ]);
  }
  inner.push([hwIn, zBack]);

  const s = new THREE.Shape();
  s.moveTo(outer[0]![0], -outer[0]![1]);
  for (let i = 1; i < outer.length; i++) s.lineTo(outer[i]![0], -outer[i]![1]);
  for (let i = 0; i < inner.length; i++) s.lineTo(inner[i]![0], -inner[i]![1]);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, 8.0);
  return new THREE.Mesh(geo, mat);
}

/** Side-wall frustum lofted between two matching rings (used for outward-raked pilothouse glass). */
function loftRingWall(
  lower: readonly Pt2[],
  upper: readonly Pt2[],
  y0: number,
  y1: number,
  mat: THREE.Material,
): THREE.Mesh {
  const n = lower.length;
  const positions = new Float32Array(n * 4 * 3);
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x00, z00] = lower[i]!;
    const [x10, z10] = lower[j]!;
    const [x01, z01] = upper[i]!;
    const [x11, z11] = upper[j]!;
    const base = i * 4;
    const verts: Array<[number, number, number]> = [
      [x00, y0, z00],
      [x10, y0, z10],
      [x01, y1, z01],
      [x11, y1, z11],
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

// -----------------------------------------------------------------------------
// Guarded Canvas Textures & 3D Columbia Star + "C" Funnel Emblem
// -----------------------------------------------------------------------------

function makeHullTextMaterial(
  lines: readonly string[],
  color: string,
  fontPx = 78,
  letterSpacingPx = 3,
): THREE.MeshBasicMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = lines.length > 1 ? 210 : 120;
  const g = c.getContext('2d');
  if (g) {
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = color;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    lines.forEach((line, idx) => {
      const px = idx === 0 ? fontPx : Math.round(fontPx * 0.56);
      g.font = `700 ${px}px "Helvetica Neue", Arial, sans-serif`;
      const y = lines.length === 1 ? c.height * 0.52 : idx === 0 ? 74 : 156;
      const spaced =
        letterSpacingPx > 0 ? line.split('').join(String.fromCharCode(8202).repeat(2)) : line;
      g.fillText(spaced, c.width * 0.5, y);
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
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

function makeDraftMarksMaterial(color: string): THREE.MeshBasicMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const g = c.getContext('2d');
  if (g) {
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = color;
    g.font = '700 28px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const marks = [28, 26, 24, 22, 20, 18, 16, 14];
    marks.forEach((num, idx) => {
      g.fillText(String(num), 64, 34 + idx * 62);
    });
  }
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

/**
 * Conforms a rectangular decal mesh onto the hull surface `(z0..z1, y0..y1)` on `side` (+1 stbd, -1 port)
 * so hull lettering and weathering decals follow the 3D bow/stern curvature cleanly without clipping or floating.
 */
function buildHullConformedDecal(
  hs: HullScaler,
  side: 1 | -1,
  z0: number,
  z1: number,
  y0: number | ((z: number) => number),
  y1: number | ((z: number) => number),
  outset: number,
  mat: THREE.Material,
  segsZ = 10,
  segsY = 1,
): THREE.Mesh {
  const y0Fn = typeof y0 === 'function' ? y0 : () => y0;
  const y1Fn = typeof y1 === 'function' ? y1 : () => y1;
  const stride = segsY + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segsZ; i++) {
    const f = i / segsZ;
    // Left-to-right reading order:
    // On starboard (+X), bow (-Z) is on the viewer's right, so u=0 is aft (z1) and u=1 is fwd (z0).
    // On port (-X), bow (-Z) is on the viewer's left, so u=0 is fwd (z0) and u=1 is aft (z1).
    const z = side > 0 ? lerp(z1, z0, f) : lerp(z0, z1, f);
    const yb = y0Fn(z);
    const yt = Math.max(yb + 1e-3, y1Fn(z));
    for (let j = 0; j <= segsY; j++) {
      const fv = j / segsY;
      const y = lerp(yb, yt, fv);
      const x = hs.halfBreadthAt(z, y) + outset;
      positions.push(side * x, y, z);
      uvs.push(f, fv);
    }
  }
  for (let i = 0; i < segsZ; i++) {
    for (let j = 0; j < segsY; j++) {
      const a = i * stride + j;
      const b = i * stride + (j + 1);
      const c = (i + 1) * stride + j;
      const d = (i + 1) * stride + (j + 1);
      indices.push(a, c, b, c, d, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Conforms stern lettering and anchor-wash decals cleanly around the curved cruiser stern from `-halfSpanX` to `+halfSpanX`. */
function buildCruiserSternDecal(
  hs: HullScaler,
  halfSpanX: number,
  y0: number,
  y1: number,
  outset: number,
  mat: THREE.Material,
  segsX = 12,
  segsY = 1,
): THREE.Mesh {
  const stride = segsY + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Find z on the cruiser stern hull where halfBreadthAt(z, y) == |x|:
  const findSternZ = (absX: number, y: number): number => {
    const hi0 = hs.sternZAtY(y);
    let lo = Math.min(90.0 * hs.sL, hi0 - 0.5);
    let hi = hi0;
    for (let it = 0; it < 18; it++) {
      const mid = 0.5 * (lo + hi);
      if (hs.halfBreadthAt(mid, y) > absX) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };

  for (let i = 0; i <= segsX; i++) {
    const f = i / segsX;
    // Looking from astern (+Z looking toward -Z): port (-X) is on the left, starboard (+X) is on the right!
    const x = lerp(-halfSpanX, halfSpanX, f);
    for (let j = 0; j <= segsY; j++) {
      const fv = j / segsY;
      const y = lerp(y0, y1, fv);
      const z = findSternZ(Math.abs(x), y) + outset;
      positions.push(x, y, z);
      uvs.push(f, fv);
    }
  }
  for (let i = 0; i < segsX; i++) {
    for (let j = 0; j < segsY; j++) {
      const a = i * stride + j;
      const b = i * stride + (j + 1);
      const c = (i + 1) * stride + j;
      const d = (i + 1) * stride + (j + 1);
      indices.push(a, c, b, c, d, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// -----------------------------------------------------------------------------
// Procedural Zero-Dependency PBR DataTexture Suite & Lit Weathering Decals
// Works identically in WebGL browsers and headless Node.js with safe dispose()
// -----------------------------------------------------------------------------

interface FitzPbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array;
  norm: Uint8Array;
  rgh: Uint8Array;
}

interface FitzPbrBuffers {
  hull: FitzPbrBufferSet;
  deck: FitzPbrBufferSet;
  coaming: FitzPbrBufferSet;
  cabin: FitzPbrBufferSet;
  stack: FitzPbrBufferSet;
}

interface FitzPbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

let CACHED_FITZ_PBR_BUFFERS: FitzPbrBuffers | null = null;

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

function getFitzPbrBuffers(): FitzPbrBuffers {
  if (CACHED_FITZ_PBR_BUFFERS) return CACHED_FITZ_PBR_BUFFERS;

  // 1. HULL PLATING (512x512 -> 11.88 m x 6.0 m: 4 horizontal strakes, 2 staggered butts, 13 x 3-ft frame dish)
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
      const plateCol = Math.floor((u * 2 + buttShift) % 2);
      const vWeld = Math.exp(-Math.pow(Math.min(buttU, 1 - buttU) / 0.009, 2));
      const weldBead = Math.max(hWeld, vWeld);

      const framePhase = (u * 13) % 1;
      const frameDish = -Math.pow(Math.sin(Math.PI * framePhase), 1.45) * (0.38 + 0.25 * Math.sin(v * Math.PI * 4));
      const plateHash = hash2Periodic(plateCol, strakeRow, 2, 4, 58) - 0.5;
      const lockScratch = fbmPeriodic(u, v, 3, 48, 301, 3) - 0.5;
      const rainDrip = fbmPeriodic(u, v, 32, 3, 729, 3) - 0.5;
      const microGrain = fbmPeriodic(u, v, 24, 24, 1958, 3) - 0.5;

      const idx = y * HW + x;
      hullH[idx] = frameDish * 0.42 + weldBead * 0.58 + lockScratch * 0.22 + microGrain * 0.12;

      const scrapeMask = clamp((lockScratch - 0.09) * 3.8, 0, 1);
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

      const rVal = clamp(
        Math.round((0.46 + plateHash * 0.06 + scrapeMask * 0.42 + weldBead * 0.24 + Math.abs(rainDrip) * 0.16 + microGrain * 0.1) * 255),
        117,
        240,
      );
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightFieldToNormalRGBA(hullH, HW, HH, 4.2);

  // 2. NON-SKID SPAR DECK & HATCH COVERS (256x256 -> 8 m x 8 m: staggered 2x4 welded plates, grit & taconite mottling)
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
      const orePatch = fbmPeriodic(u, v, 5, 5, 613, 4);
      const scuff = fbmPeriodic(u, v, 14, 14, 659, 3) - 0.5;
      const idx = y * DW + x;
      deckH[idx] = seam * 0.48 + grit * 0.32 + scuff * 0.22;

      const base = clamp(232 + (orePatch - 0.5) * 44 + scuff * 22 - seam * 18 + grit * 12, 175, 255);
      const rustShift = clamp((orePatch - 0.54) * 3.0, 0, 1);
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

  // 3. RUST-RED HATCH COAMINGS (256x256 -> 8 m x 8 m: Kestner-clamp grease/rust drips & edge chips; neutral-dark warm, NO yellow shift)
  const coamH = new Float32Array(DW * DW);
  const coamAlb = new Uint8Array(DW * DW * 4);
  const coamRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const clampPhase = (u * 14) % 1;
      const clampStreak =
        Math.exp(-Math.pow((clampPhase - 0.5) / 0.11, 2)) * (0.45 + 0.55 * fbmPeriodic(u, v, 14, 4, 719, 3));
      const chip = fbmPeriodic(u, v, 18, 18, 743, 3) - 0.5;
      const idx = y * DW + x;
      coamH[idx] = -clampStreak * 0.25 + chip * 0.28;

      const grime = clamp(clampStreak * 0.58 + Math.max(0, chip) * 0.26, 0, 1);
      const shade = clamp(Math.round(248 - grime * 80 + chip * 12), 155, 255);
      const p = idx * 4;
      coamAlb[p] = clamp(Math.round(shade + grime * 4), 155, 255);
      coamAlb[p + 1] = clamp(Math.round(shade - grime * 2), 155, 255);
      coamAlb[p + 2] = clamp(Math.round(shade - grime * 5), 155, 255);
      coamAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.50 + grime * 0.42 + chip * 0.12) * 255), 96, 248);
      coamRgh[p] = coamRgh[p + 1] = coamRgh[p + 2] = rVal;
      coamRgh[p + 3] = 255;
    }
  }
  const coamNorm = heightFieldToNormalRGBA(coamH, DW, DW, 3.0);

  // 4. LIGHT-BEIGE CABINS, BOOT-TOPPING & DARK STEEL (256x256 -> 8 m x 8 m: vertical bulkhead seams & rainwater drips)
  const cabH = new Float32Array(DW * DW);
  const cabAlb = new Uint8Array(DW * DW * 4);
  const cabRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const panelF = (u * 6) % 1;
      const seam = Math.exp(-Math.pow(Math.min(panelF, 1 - panelF) / 0.016, 2));
      const wave = -Math.pow(Math.sin(Math.PI * panelF), 1.3) * 0.22;
      const drip = fbmPeriodic(u, v, 24, 3, 811, 3) - 0.5;
      const fine = fbmPeriodic(u, v, 20, 20, 829, 2) - 0.5;
      const idx = y * DW + x;
      cabH[idx] = wave + seam * 0.36 + fine * 0.08;

      const shade = clamp(Math.round(249 - seam * 9 + drip * 9 + fine * 5), 226, 255);
      const p = idx * 4;
      cabAlb[p] = cabAlb[p + 1] = cabAlb[p + 2] = shade;
      cabAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.36 + Math.abs(drip) * 0.22 + seam * 0.16 + fine * 0.08) * 255), 68, 195);
      cabRgh[p] = cabRgh[p + 1] = cabRgh[p + 2] = rVal;
      cabRgh[p + 3] = 255;
    }
  }
  const cabNorm = heightFieldToNormalRGBA(cabH, DW, DW, 2.6);

  // 5. STREAMLINED COLUMBIA FUNNEL CASING (256x256 -> full funnel height v in [0..1], soot strictly in v in [0.68..1.0])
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
      const rivF = (u * 48) % 1;
      const rivet = hLap * Math.exp(-Math.pow((rivF - 0.5) / 0.18, 2)) * 0.45;
      const streak = fbmPeriodic(u, v, 8, 48, 911, 3) - 0.5;
      const sootStreak = fbmPeriodic(u, v, 16, 3, 947, 3) - 0.5;
      const idx = y * DW + x;
      stkH[idx] = Math.max(hLap, vLap) * 0.44 + rivet + streak * 0.15;

      const sootTop = smooth01((v - 0.68) / 0.32) * (0.55 + 0.45 * sootStreak);
      const shade = clamp(Math.round(248 - Math.max(hLap, vLap) * 18 + streak * 10 - sootTop * 56), 152, 255);
      const p = idx * 4;
      stkAlb[p] = stkAlb[p + 1] = stkAlb[p + 2] = shade;
      stkAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.32 + Math.abs(streak) * 0.20 + sootTop * 0.50 + hLap * 0.14) * 255), 60, 240);
      stkRgh[p] = stkRgh[p + 1] = stkRgh[p + 2] = rVal;
      stkRgh[p + 3] = 255;
    }
  }
  const stkNorm = heightFieldToNormalRGBA(stkH, DW, DW, 3.2);

  CACHED_FITZ_PBR_BUFFERS = {
    hull: { w: HW, h: HH, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    deck: { w: DW, h: DW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    coaming: { w: DW, h: DW, alb: coamAlb, norm: coamNorm, rgh: coamRgh },
    cabin: { w: DW, h: DW, alb: cabAlb, norm: cabNorm, rgh: cabRgh },
    stack: { w: DW, h: DW, alb: stkAlb, norm: stkNorm, rgh: stkRgh },
  };
  return CACHED_FITZ_PBR_BUFFERS;
}

function makeTiledDataTex(
  buf: Uint8Array,
  w: number,
  h: number,
  isSrgb: boolean,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping,
): THREE.DataTexture {
  const tex = new THREE.DataTexture(buf as unknown as BufferSource, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = wrapT;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createFitzPbrTextureSuite(): Record<keyof FitzPbrBuffers, FitzPbrMapSet> {
  const b = getFitzPbrBuffers();
  const buildSet = (s: FitzPbrBufferSet, wrapT: THREE.Wrapping = THREE.RepeatWrapping): FitzPbrMapSet => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true, wrapT),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false, wrapT),
    roughness: makeTiledDataTex(s.rgh, s.w, s.h, false, wrapT),
  });
  return {
    hull: buildSet(b.hull),
    deck: buildSet(b.deck),
    coaming: buildSet(b.coaming),
    cabin: buildSet(b.cabin),
    stack: buildSet(b.stack, THREE.ClampToEdgeWrapping),
  };
}

/** Lit PBR CanvasTexture decal for iron-oxide & anchor-mud rust waterfalls beneath both bow anchor pockets. */
function makeBowAnchorRustDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1958;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let p = 0; p < 34; p++) {
    const cx = 256 * (0.18 + 0.64 * rnd());
    const topY = 4 + rnd() * 24;
    const len = 150 + rnd() * 355;
    const w = 5 + rnd() * 20;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    const bright = rnd() > 0.36;
    grad.addColorStop(0.0, bright ? 'rgba(196, 86, 34, 0.76)' : 'rgba(115, 38, 18, 0.72)');
    grad.addColorStop(0.28, bright ? 'rgba(182, 74, 28, 0.58)' : 'rgba(96, 32, 16, 0.50)');
    grad.addColorStop(0.7, 'rgba(138, 52, 22, 0.26)');
    grad.addColorStop(1.0, 'rgba(92, 34, 16, 0.0)');
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, topY + len * 0.45, w * 0.5, len * 0.52, 0, 0, Math.PI * 2);
    g.fill();
  }

  for (let p = 0; p < 10; p++) {
    const cx = 128 + (rnd() - 0.5) * 60;
    const len = 240 + rnd() * 255;
    const grad = g.createLinearGradient(cx, 2, cx, len);
    grad.addColorStop(0.0, 'rgba(218, 104, 38, 0.82)');
    grad.addColorStop(0.45, 'rgba(176, 72, 28, 0.48)');
    grad.addColorStop(1.0, 'rgba(120, 44, 20, 0.0)');
    g.fillStyle = grad;
    g.fillRect(cx - (2 + rnd() * 5), 2, 4 + rnd() * 10, len);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.60,
    roughness: 0.93,
    metalness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** Lit PBR CanvasTexture decal for the chalky lake-mud & rust-brown wash beneath the stern anchor pocket (MacArthur Lock photo). */
function makeSternAnchorWashDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1971;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let p = 0; p < 32; p++) {
    const cx = 256 * (0.20 + 0.60 * rnd());
    const topY = 4 + rnd() * 28;
    const len = 140 + rnd() * 355;
    const w = 6 + rnd() * 22;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    const isMud = rnd() > 0.42;
    if (isMud) {
      grad.addColorStop(0.0, 'rgba(182, 168, 152, 0.72)');
      grad.addColorStop(0.32, 'rgba(164, 148, 132, 0.52)');
      grad.addColorStop(0.72, 'rgba(136, 120, 108, 0.24)');
      grad.addColorStop(1.0, 'rgba(110, 96, 86, 0.0)');
    } else {
      grad.addColorStop(0.0, 'rgba(148, 66, 36, 0.68)');
      grad.addColorStop(0.32, 'rgba(128, 54, 28, 0.46)');
      grad.addColorStop(0.72, 'rgba(104, 42, 22, 0.22)');
      grad.addColorStop(1.0, 'rgba(84, 34, 18, 0.0)');
    }
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, topY + len * 0.46, w * 0.5, len * 0.52, 0, 0, Math.PI * 2);
    g.fill();
  }

  for (let p = 0; p < 8; p++) {
    const cx = 128 + (rnd() - 0.5) * 64;
    const len = 210 + rnd() * 265;
    const grad = g.createLinearGradient(cx, 2, cx, len);
    grad.addColorStop(0.0, 'rgba(196, 182, 166, 0.74)');
    grad.addColorStop(0.45, 'rgba(156, 134, 118, 0.40)');
    grad.addColorStop(1.0, 'rgba(116, 98, 86, 0.0)');
    g.fillStyle = grad;
    g.fillRect(cx - (2 + rnd() * 5), 2, 4 + rnd() * 10, len);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.56,
    roughness: 0.93,
    metalness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** Lit PBR CanvasTexture decal belt for Soo Locks concrete-wall chalk scrapes, fender rubs, scupper drips & waterline haze. */
function makeHullWeatheringBeltMaterial(): THREE.MeshStandardMaterial | null {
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

  for (let s = 0; s < 58; s++) {
    const x = rnd() * 1950;
    const y = 32 + rnd() * 198;
    const len = 70 + rnd() * 380;
    const h = 1.5 + rnd() * 6.5;
    const isChalk = rnd() > 0.42;
    const grad = g.createLinearGradient(x, y, x + len, y);
    const col = isChalk ? '198, 186, 178' : '38, 22, 20';
    const peakA = isChalk ? 0.22 + rnd() * 0.20 : 0.26 + rnd() * 0.22;
    grad.addColorStop(0.0, `rgba(${col}, 0)`);
    grad.addColorStop(0.25, `rgba(${col}, ${peakA.toFixed(3)})`);
    grad.addColorStop(0.75, `rgba(${col}, ${(peakA * 0.8).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(x, y, len, h);
  }

  for (let d = 0; d < 46; d++) {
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
    opacity: 0.50,
    roughness: 0.90,
    metalness: 0.06,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** Subtle rainwater & soot weep streaks for the Columbia light-beige forecastle and poop cabin sides. */
function makeBeigeStreakBeltMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 3011;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let d = 0; d < 64; d++) {
    const cx = 14 + rnd() * 996;
    const topY = rnd() * 14;
    const len = 36 + rnd() * 92;
    const w = 2 + rnd() * 8;
    const isRust = rnd() > 0.65;
    const col = isRust ? '128, 72, 46' : '74, 68, 60';
    const peak = isRust ? 0.38 + rnd() * 0.22 : 0.28 + rnd() * 0.24;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    grad.addColorStop(0.0, `rgba(${col}, ${peak.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(${col}, ${(peak * 0.5).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(cx - w * 0.5, topY, w, len);
  }

  const edgeGrad = g.createLinearGradient(0, 102, 0, 128);
  edgeGrad.addColorStop(0.0, 'rgba(92, 76, 62, 0.0)');
  edgeGrad.addColorStop(1.0, 'rgba(92, 76, 62, 0.24)');
  g.fillStyle = edgeGrad;
  g.fillRect(0, 102, 1024, 26);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.26,
    roughness: 0.84,
    metalness: 0.04,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/**
 * Builds the 3D relief Columbia Transportation Co. funnel emblem:
 * Crimson-Red 5-pointed star with a bold White "C" centered inside (verified from
 * GLEW Hull 301 Outboard Profile & GLMI Color Scheme: "RED STAR, WHITE 'C'").
 */
function buildColumbiaStarEmblem(
  radius: number,
  side: 1 | -1,
  starMat: THREE.Material,
  cMat: THREE.Material,
): THREE.Group {
  const grp = new THREE.Group();

  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? radius : radius * 0.41;
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) starShape.moveTo(px, py);
    else starShape.lineTo(px, py);
  }
  starShape.closePath();

  const starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.04, bevelEnabled: false });
  const starMesh = new THREE.Mesh(starGeo, starMat);
  grp.add(starMesh);

  // White "C" arc inside the red star (opening to the viewer's right on both sides!):
  const cOuter = radius * 0.34;
  const cInner = radius * 0.21;
  const gapRad = 0.62;
  const cShape = new THREE.Shape();
  const N = 20;
  for (let i = 0; i <= N; i++) {
    const a = gapRad + ((Math.PI * 2 - 2 * gapRad) * i) / N;
    const px = Math.cos(a) * cOuter;
    const py = Math.sin(a) * cOuter;
    if (i === 0) cShape.moveTo(px, py);
    else cShape.lineTo(px, py);
  }
  for (let i = N; i >= 0; i--) {
    const a = gapRad + ((Math.PI * 2 - 2 * gapRad) * i) / N;
    cShape.lineTo(Math.cos(a) * cInner, Math.sin(a) * cInner);
  }
  cShape.closePath();

  const cGeo = new THREE.ExtrudeGeometry(cShape, { depth: 0.058, bevelEnabled: false });
  const cMesh = new THREE.Mesh(cGeo, cMat);
  grp.add(cMesh);

  // Orient outward along ±X so "C" always reads right-way-round from port or starboard:
  grp.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
  return grp;
}

/** Builds a swallowtail burgee flag mesh (used for the Edmund Fitzgerald ship's pennant & Columbia house flag). */
function buildSwallowtailFlag(
  widthM: number,
  heightM: number,
  kind: 'fitzgerald-pennant' | 'columbia-house',
  palette: EdmundFitzgeraldPalette,
): THREE.Group {
  const grp = new THREE.Group();
  // Swallowtail polygon in (z_fly = 0..widthM aft of halyard, y = -h/2..+h/2):
  const shape = new THREE.Shape();
  const h2 = heightM * 0.5;
  const taper = heightM * 0.33;
  shape.moveTo(0, h2);
  shape.lineTo(widthM, taper);
  shape.lineTo(widthM * 0.74, 0);
  shape.lineTo(widthM, -taper);
  shape.lineTo(0, -h2);
  shape.closePath();

  let mat: THREE.Material;
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#f8f6f0';
      g.fillRect(0, 0, c.width, c.height);
      if (kind === 'fitzgerald-pennant') {
        // Verified from Flag_of_the_SS_Edmund_Fitzgerald.svg: royal blue top/bottom/fly borders, red lettering
        g.fillStyle = palette.pennantBlue;
        g.fillRect(0, 0, c.width, 38);
        g.fillRect(0, c.height - 38, c.width, 38);
        g.lineWidth = 34;
        g.strokeStyle = palette.pennantBlue;
        g.beginPath();
        g.moveTo(c.width - 8, 16);
        g.lineTo(c.width * 0.74, c.height * 0.5);
        g.lineTo(c.width - 8, c.height - 16);
        g.stroke();
        g.fillStyle = palette.starRed;
        g.font = '700 32px "Helvetica Neue", Arial, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('EDMUND FITZGERALD', c.width * 0.37, c.height * 0.5);
      } else {
        // Columbia Transportation house flag: white field with crimson star & white "C"
        g.fillStyle = palette.starRed;
        g.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? 74 : 30;
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const px = c.width * 0.38 + Math.cos(a) * r;
          const py = c.height * 0.5 + Math.sin(a) * r;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.fill();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 10;
        g.beginPath();
        g.arc(c.width * 0.38, c.height * 0.5, 19, 0.55, Math.PI * 2 - 0.55);
        g.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
  } else {
    mat = new THREE.MeshStandardMaterial({ color: '#f5f3ec', side: THREE.DoubleSide, roughness: 0.7 });
  }

  const geo = new THREE.ShapeGeometry(shape);
  // Compute normalized UVs matching (0..widthM, -h2..+h2):
  const pos = geo.getAttribute('position');
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) / widthM;
    uvs[i * 2 + 1] = (pos.getY(i) + h2) / heightM;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  const mesh = new THREE.Mesh(geo, mat);
  // Shape +X -> +Z (trailing aft in breeze):
  mesh.rotation.y = -Math.PI / 2;
  grp.add(mesh);
  return grp;
}

// -----------------------------------------------------------------------------
// Instanced Fitting Helpers (Portholes, Mooring Chocks, Lifebuoys)
// -----------------------------------------------------------------------------

interface PortholeLoc {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function addInstancedPortholes(
  locs: readonly PortholeLoc[],
  radius: number,
  glassMat: THREE.Material,
  rimMat: THREE.Material,
  parent: THREE.Object3D,
): void {
  if (locs.length === 0) return;
  const glassGeo = new THREE.CylinderGeometry(radius * 0.84, radius * 0.84, 0.08, 12);
  glassGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.TorusGeometry(radius, radius * 0.17, 6, 14);
  rimGeo.rotateY(Math.PI / 2);

  const glasses = new THREE.InstancedMesh(glassGeo, glassMat, locs.length);
  const rims = new THREE.InstancedMesh(rimGeo, rimMat, locs.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < locs.length; i++) {
    const p = locs[i]!;
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.updateMatrix();
    glasses.setMatrixAt(i, dummy.matrix);
    rims.setMatrixAt(i, dummy.matrix);
  }
  parent.add(glasses, rims);
}

/** Builds an authentic orange Edmund Fitzgerald life ring with 4 white canvas straps (recovered artifact photo). */
function buildFitzLifebuoy(orangeMat: THREE.Material, whiteMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.095, 8, 18), orangeMat);
  ring.rotation.y = Math.PI / 2;
  g.add(ring);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.104, 0.104, 0.09, 10), whiteMat);
    strap.position.set(0, Math.sin(a) * 0.32, Math.cos(a) * 0.32);
    strap.rotation.x = a;
    g.add(strap);
  }
  return g;
}

// -----------------------------------------------------------------------------
// Main Standalone Builder: createEdmundFitzgerald
// -----------------------------------------------------------------------------

export function createEdmundFitzgerald(options: EdmundFitzgeraldOptions = {}): THREE.Group {
  const L = options.length ?? FITZGERALD_SPECS.loa;
  const B = options.beam ?? FITZGERALD_SPECS.beam;
  const D = options.depth ?? FITZGERALD_SPECS.mouldedDepth;
  const T = options.draft ?? FITZGERALD_SPECS.designDraft;
  const hatchCount = options.hatchCount ?? FITZGERALD_SPECS.hatchCount;
  const craneHatchIndex = clamp(options.craneHatchIndex ?? 18, 0, Math.max(0, hatchCount - 1));
  const initialWeathering = clamp(options.weathering ?? 0.68, 0, 1);
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;

  const pal: EdmundFitzgeraldPalette = { ...DEFAULT_PALETTE, ...(options.colors ?? {}) };
  const pbr = createFitzPbrTextureSuite();
  const std = (
    color: string,
    roughness = 0.65,
    metalness = 0.15,
    maps: FitzPbrMapSet | null = null,
    normalStrength = 0.35,
  ) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness,
      map: maps ? maps.albedo : null,
      normalMap: maps ? maps.normal : null,
      normalScale: new THREE.Vector2(normalStrength, normalStrength),
      roughnessMap: maps ? maps.roughness : null,
    });

  const m: FitzMaterials = {
    hullRedBrown: std(pal.hullRedBrown, 0.74, 0.22, pbr.hull, 0.48),
    bottomDark: std(pal.bottomDark, 0.80, 0.16, pbr.hull, 0.36),
    black: std(pal.black, 0.56, 0.24),
    bootBlack: std(pal.black, 0.64, 0.20, pbr.cabin, 0.22),
    sparRustRed: std(pal.sparRustRed, 0.88, 0.14, pbr.deck, 0.46),
    hatchCoaming: std(pal.sparRustRed, 0.78, 0.18, pbr.coaming, 0.42),
    lightBeige: std(pal.lightBeige, 0.56, 0.08, pbr.cabin, 0.26),
    columbiaBrown: std(pal.columbiaBrown, 0.68, 0.16, pbr.deck, 0.30),
    stackBrown: std(pal.columbiaBrown, 0.56, 0.18, pbr.stack, 0.32),
    stackYellow: std(pal.stackYellow, 0.50, 0.14, pbr.stack, 0.30),
    stackTopBlack: std(pal.black, 0.62, 0.20, pbr.stack, 0.34),
    starRed: std(pal.starRed, 0.46, 0.12),
    starWhite: std('#f8f7f3', 0.42, 0.08),
    cabinDeckGray: std(pal.cabinDeckGray, 0.86, 0.10, pbr.deck, 0.36),
    silver: std(pal.silver, 0.36, 0.62),
    darkSteel: std('#2c3238', 0.56, 0.46, pbr.cabin, 0.24),
    glassDark: std(pal.glassDark, 0.12, 0.72),
    safetyOrange: std(pal.safetyOrange, 0.48, 0.12),
    bronze: std(pal.bronze, 0.30, 0.78),
    pocketVoid: std('#110b0a', 0.9, 0.05),
    wireRope: std('#3a3634', 0.55, 0.45),
    bowAnchorRustDecal: makeBowAnchorRustDecalMaterial(),
    sternAnchorWashDecal: makeSternAnchorWashDecalMaterial(),
    hullWeatherBeltDecal: makeHullWeatheringBeltMaterial(),
    beigeStreakDecal: makeBeigeStreakBeltMaterial(),
  };

  const hs = createHullScaler(L, B, D, T);
  const { sL, sB, sD, halfL, halfB, fcBreakZ, poopBreakZ } = hs;

  const root = new THREE.Group();
  root.name = 'SS_Edmund_Fitzgerald';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'Fitzgerald_ForeGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'Fitzgerald_AftGroup';
  root.add(foreGroup, aftGroup);

  // ===========================================================================
  // 1. LOFTED 3D HULL, BOOT-TOPPING, SHEER STRAKE, FORECASTLE SHELL & DECKS
  // ===========================================================================
  const bootBotY = -0.22 * sD;
  const bootTopY = 0.48 * sD;
  const sheerStrakeH = FITZGERALD_SPECS.sheerStrakeH * sD;

  // Fore stations (z in [-halfL, 0]):
  const foreHullZ = [
    -halfL,
    -110.5 * sL,
    -109.7 * sL,
    -108.6 * sL,
    -107.2 * sL,
    -105.5 * sL,
    -103.5 * sL,
    -101.2 * sL,
    -98.6 * sL,
    -95.8 * sL,
    -92.8 * sL,
    -90.0 * sL,
    fcBreakZ,
    -86.5 * sL,
    -82.0 * sL,
    -72.0 * sL,
    -58.0 * sL,
    -42.0 * sL,
    -22.0 * sL,
    0,
  ];
  // Aft stations (z in [0, +halfL]):
  const aftHullZ = [
    0,
    22.0 * sL,
    44.0 * sL,
    58.0 * sL,
    66.5 * sL,
    poopBreakZ,
    72.0 * sL,
    78.0 * sL,
    84.0 * sL,
    90.0 * sL,
    95.0 * sL,
    99.5 * sL,
    102.5 * sL,
    104.2 * sL,
    105.8 * sL,
    107.4 * sL,
    108.8 * sL,
    110.0 * sL,
    110.7 * sL,
    halfL,
  ];

  // Fore & Aft underwater anti-fouling bottom + black boot-topping + rust red-brown hull topsides:
  const foreTopRedY = (z: number): number =>
    z <= fcBreakZ ? hs.sparSideY(z) + 0.18 * sD : hs.sparSideY(z) + sheerStrakeH;
  const aftTopRedY = (z: number): number =>
    z >= poopBreakZ ? hs.sparSideY(z) + 0.30 * sD : hs.sparSideY(z) + sheerStrakeH;

  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, () => -T, () => bootBotY, 5, 0, true),
      m.bottomDark,
    ),
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, () => bootBotY, () => bootTopY, 2, 0, false),
      m.bootBlack,
    ),
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, () => bootTopY, foreTopRedY, 5, 0, false),
      m.hullRedBrown,
    ),
  );

  aftGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, () => -T, () => bootBotY, 5, 0, true),
      m.bottomDark,
    ),
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, () => bootBotY, () => bootTopY, 2, 0, false),
      m.bootBlack,
    ),
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, () => bootTopY, aftTopRedY, 5, 0, false),
      m.hullRedBrown,
    ),
  );

  // Midbody Soo Locks rub-scrape, scupper-drip & waterline-haze weathering belts (split cleanly at z = 0):
  if (m.hullWeatherBeltDecal) {
    for (const side of [-1, 1] as const) {
      foreGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          -101.5 * sL,
          -0.04 * sL,
          () => bootTopY + 0.04 * sD,
          (z) => foreTopRedY(z) - 0.06 * sD,
          0.032,
          m.hullWeatherBeltDecal,
          48,
          6,
        ),
      );
      aftGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          0.04 * sL,
          96.0 * sL,
          () => bootTopY + 0.04 * sD,
          (z) => aftTopRedY(z) - 0.06 * sD,
          0.032,
          m.hullWeatherBeltDecal,
          48,
          6,
        ),
      );
    }
  }

  // Light-Beige Forecastle hull shell above the maroon hull line (z = -halfL .. fcBreakZ + fashion plate):
  const fcStations = [
    -halfL,
    -110.5 * sL,
    -109.7 * sL,
    -108.6 * sL,
    -107.2 * sL,
    -105.5 * sL,
    -103.5 * sL,
    -101.2 * sL,
    -98.6 * sL,
    -95.8 * sL,
    -92.8 * sL,
    -90.0 * sL,
    fcBreakZ,
  ];
  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(
        hs,
        fcStations,
        (z) => hs.sparSideY(z) + 0.18 * sD,
        (z) => hs.fcSideY(z),
        3,
        0,
        false,
      ),
      m.lightBeige,
    ),
  );
  // Sloped fashion-plate break at aft end of forecastle (z = fcBreakZ .. fcBreakZ + 1.45 m, visible in 1971 photos):
  const fashionZ = [fcBreakZ, fcBreakZ + 0.55 * sL, fcBreakZ + 1.15 * sL, fcBreakZ + 1.55 * sL];
  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(
        hs,
        fashionZ,
        (z) => hs.sparSideY(z) + lerp(0.18 * sD, sheerStrakeH, (z - fcBreakZ) / (1.55 * sL)),
        (z) => {
          const t = clamp((z - fcBreakZ) / (1.55 * sL), 0, 1);
          return lerp(hs.fcSideY(fcBreakZ), hs.sparSideY(z) + sheerStrakeH, smooth01(t));
        },
        2,
        0,
        false,
      ),
      m.lightBeige,
    ),
  );

  // Cambered Spar Deck (Rust-Red, fore & aft halves meeting seamlessly at z = 0) + sheer-strake inner wall:
  const foreSparZ = [fcBreakZ, -84 * sL, -74 * sL, -60 * sL, -44 * sL, -24 * sL, 0];
  const aftSparZ = [0, 24 * sL, 44 * sL, 58 * sL, poopBreakZ];
  foreGroup.add(
    new THREE.Mesh(buildCamberedDeckGeometry(hs, foreSparZ, hs.sparSideY, 0.16 * sB, 8), m.sparRustRed),
    buildDeckEdgeBulwark(hs, foreSparZ, hs.sparSideY, () => sheerStrakeH, 0.01, 0.18 * sB, m.hullRedBrown),
  );
  aftGroup.add(
    new THREE.Mesh(buildCamberedDeckGeometry(hs, aftSparZ, hs.sparSideY, 0.16 * sB, 8), m.sparRustRed),
    buildDeckEdgeBulwark(hs, aftSparZ, hs.sparSideY, () => sheerStrakeH, 0.01, 0.18 * sB, m.hullRedBrown),
  );

  // Forward & Aft Hull Rubbing / Stiffening Strakes (3 forward strakes + 2 aft strakes on Outboard Profile & USACE photo):
  for (const side of [-1, 1] as const) {
    for (let row = 0; row < 3; row++) {
      const zStart = (-96.5 + row * 1.5) * sL;
      const zEnd = (-56.0 + row * 3.0) * sL;
      const segs = 10;
      for (let i = 0; i < segs; i++) {
        const za = lerp(zStart, zEnd, i / segs);
        const zb = lerp(zStart, zEnd, (i + 1) / segs);
        const ya = hs.sparSideY(za) - (2.45 + row * 1.08) * sD;
        const yb = hs.sparSideY(zb) - (2.45 + row * 1.08) * sD;
        const pa = new THREE.Vector3(side * (hs.halfBreadthAt(za, ya) + 0.03), ya, za);
        const pb = new THREE.Vector3(side * (hs.halfBreadthAt(zb, yb) + 0.03), yb, zb);
        foreGroup.add(strut(pa, pb, 0.065, 0.065, m.hullRedBrown, 6));
      }
    }
    for (let row = 0; row < 2; row++) {
      const zStart = (68.0 + row * 1.5) * sL;
      const zEnd = (92.5 - row * 1.5) * sL;
      const segs = 7;
      for (let i = 0; i < segs; i++) {
        const za = lerp(zStart, zEnd, i / segs);
        const zb = lerp(zStart, zEnd, (i + 1) / segs);
        const ya = hs.sparSideY(za) - (2.3 + row * 1.15) * sD;
        const yb = hs.sparSideY(zb) - (2.3 + row * 1.15) * sD;
        const pa = new THREE.Vector3(side * (hs.halfBreadthAt(za, ya) + 0.03), ya, za);
        const pb = new THREE.Vector3(side * (hs.halfBreadthAt(zb, yb) + 0.03), yb, zb);
        aftGroup.add(strut(pa, pb, 0.06, 0.06, m.hullRedBrown, 6));
      }
    }
  }

  // 1969 Bow Thruster Tunnel Opening (Outboard Profile x = 763 px -> 35.7 ft / 10.9 m aft of stem, below WL):
  const btZ = -100.2 * sL;
  const btY = -T + 2.75 * sD;
  const btHalfW = hs.halfBreadthAt(btZ, btY);
  if (btHalfW > 0.6) {
    const btSleeve = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95 * sD, 0.95 * sD, btHalfW * 2 + 0.06, 18, 1, true),
      m.pocketVoid,
    );
    btSleeve.rotation.z = Math.PI / 2;
    btSleeve.position.set(0, btY, btZ);
    foreGroup.add(btSleeve);
    for (const side of [-1, 1] as const) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.95 * sD, 0.07, 8, 18), m.bottomDark);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * (btHalfW + 0.02), btY, btZ);
      foreGroup.add(ring);
      for (const gy of [-0.45, 0, 0.45]) {
        foreGroup.add(
          box(0.08, 0.07, 1.75 * sD, m.bottomDark, side * (btHalfW + 0.01), btY + gy * sD - 0.035, btZ),
        );
      }
    }
  }

  // ===========================================================================
  // 2. BOW ANCHOR POCKETS (IN MAROON HULL), STEM BULLNOSE, FORECASTLE & SPEAR POLE
  // ===========================================================================
  // Recessed rectangular bow anchor pockets IN THE MAROON HULL (1971 photos & Forward Cabin Details):
  const ancZ = -107.55 * sL;
  const ancY = hs.sparSideY(ancZ) - 1.95 * sD;
  const ancX = hs.halfBreadthAt(ancZ, ancY);
  const ancDx = hs.halfBreadthAt(ancZ + 0.8, ancY) - hs.halfBreadthAt(ancZ - 0.8, ancY);
  const ancYaw = Math.atan2(ancDx, 1.6);

  // Pocket size scaled from the 1971 bow photos (~7.5 ft wide x 7 ft tall openings in the maroon shell).
  const pocketH = 2.15 * sD;
  const pocketW = 2.3 * sL;
  for (const side of [-1, 1] as const) {
    const pocket = new THREE.Group();
    pocket.position.set(side * ancX, ancY, ancZ);
    // Align local +Z with the hull waterline tangent so the pocket sits flush on the flaring bow shell.
    pocket.rotation.y = side * ancYaw;

    // Dark pocket cavity panel standing just proud of the shell + maroon peripheral frame lip:
    pocket.add(box(0.10, pocketH, pocketW, m.pocketVoid, side * 0.03, -pocketH * 0.5, 0));
    pocket.add(box(0.16, 0.12, pocketW + 0.24, m.hullRedBrown, side * 0.06, pocketH * 0.5 - 0.06, 0));
    pocket.add(box(0.16, 0.12, pocketW + 0.24, m.hullRedBrown, side * 0.06, -pocketH * 0.5 - 0.06, 0));
    pocket.add(box(0.16, pocketH + 0.12, 0.12, m.hullRedBrown, side * 0.06, -pocketH * 0.5 - 0.06, -pocketW * 0.5 - 0.06));
    pocket.add(box(0.16, pocketH + 0.12, 0.12, m.hullRedBrown, side * 0.06, -pocketH * 0.5 - 0.06, pocketW * 0.5 + 0.06));

    // Stockless anchor crown & flukes housed in the pocket (painted hull Red-Brown per Color Scheme):
    pocket.add(box(0.24, 0.34 * sD, 1.06 * sL, m.hullRedBrown, side * 0.12, -0.60 * pocketH, 0));
    for (const fz of [-0.34, 0.34]) {
      const fluke = new THREE.Mesh(new THREE.ConeGeometry(0.17 * sL, 0.78 * sD, 6), m.hullRedBrown);
      fluke.position.set(side * 0.12, -0.25 * pocketH, fz * sL);
      pocket.add(fluke);
    }
    const hawse = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.55 * sD, 10), m.darkSteel);
    hawse.position.set(side * 0.1, -0.12 * pocketH, 0);
    pocket.add(hawse);

    foreGroup.add(pocket);

    if (m.bowAnchorRustDecal) {
      foreGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          ancZ - 1.45 * sL,
          ancZ + 1.45 * sL,
          bootTopY - 0.06 * sD,
          ancY - pocketH * 0.44,
          0.032,
          m.bowAnchorRustDecal,
          8,
          4,
        ),
      );
    }
  }

  // Stem centerline cast-steel bullnose fairlead bracket (1971 3_of_4 photo, straddling red/beige seam at stem):
  const stemSeamY = hs.sparSideY(-halfL) + 0.18 * sD;
  const stemBullZ = hs.stemZAtY(stemSeamY) - 0.12;
  foreGroup.add(box(0.56 * sB, 1.05 * sD, 0.55 * sL, m.lightBeige, 0, stemSeamY - 0.18 * sD, stemBullZ));
  const bullHole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.62 * sL, 12), m.pocketVoid);
  bullHole.rotation.x = Math.PI / 2;
  bullHole.position.set(0, stemSeamY + 0.34 * sD, stemBullZ);
  foreGroup.add(bullHole);

  // Cambered Gray Forecastle Deck (z = -halfL .. fcBreakZ) + Aft Forecastle Bulkhead facing Hatch #1:
  foreGroup.add(
    new THREE.Mesh(buildCamberedDeckGeometry(hs, fcStations, hs.fcSideY, 0.14 * sB, 8), m.cabinDeckGray),
  );
  // Forecastle aft bulkhead at z = fcBreakZ (Forward Cabin Details aft elevation & NTSB Fig. 6):
  const fcAftSparY = hs.sparSideY(fcBreakZ);
  const fcAftTopY = hs.fcSideY(fcBreakZ);
  const fcAftW = (hs.deckHalfBreadth(fcBreakZ) - 0.18 * sB) * 2;
  foreGroup.add(box(fcAftW, fcAftTopY - fcAftSparY + 0.35 * sD, 0.32, m.lightBeige, 0, fcAftSparY, fcBreakZ - 0.16));
  // Watertight doors & companionway on forecastle aft bulkhead:
  for (const dx of [-5.2, -1.6, 1.6, 5.2]) {
    foreGroup.add(box(0.92 * sB, 1.88 * sD, 0.08, m.darkSteel, dx * sB, fcAftSparY + 0.22 * sD, fcBreakZ + 0.02));
  }

  // Stepped Solid Light-Beige Forecastle Bulwark (runs from stem back to z = -91.8 m, capped with black moulding!):
  const fcBulwarkZ = [
    -halfL,
    -110.5 * sL,
    -109.5 * sL,
    -108.0 * sL,
    -106.2 * sL,
    -105.0 * sL,
    -102.5 * sL,
    -99.5 * sL,
    -96.0 * sL,
    -92.8 * sL,
    -91.6 * sL,
  ];
  const fcBulwarkH = (z: number): number => {
    // Bow dodger steps up +0.34 m forward of z = -105.5 m, and curves down at aft end z = -92.8..-91.6 m:
    const bowStep = smooth01((-z - 105.2 * sL) / (1.4 * sL)) * 0.34 * sD;
    const aftDrop = smooth01((z - -92.8 * sL) / (1.2 * sL)) * 0.55 * sD;
    return (1.12 * sD + bowStep - aftDrop);
  };
  foreGroup.add(
    buildDeckEdgeBulwark(hs, fcBulwarkZ, hs.fcSideY, fcBulwarkH, 0.02, 0.22 * sB, m.lightBeige),
    buildDeckEdgeBulwark(
      hs,
      fcBulwarkZ,
      (z) => hs.fcSideY(z) + fcBulwarkH(z),
      () => 0.09 * sD,
      0.0,
      0.26 * sB,
      m.black,
    ),
  );

  // Open Black 3-Rail Pipe Railings along the aft wing of the Forecastle Deck (z = -91.6 m .. fcBreakZ):
  for (const side of [-1, 1] as const) {
    const zR0 = -91.6 * sL;
    const zR1 = fcBreakZ;
    for (let k = 0; k <= 4; k++) {
      const zp = lerp(zR0, zR1, k / 4);
      const xp = side * (hs.deckHalfBreadth(zp) - 0.14 * sB);
      const yp = hs.fcSideY(zp);
      foreGroup.add(box(0.06, 1.02 * sD, 0.06, m.black, xp, yp, zp));
    }
    for (const rh of [0.34, 0.68, 1.02]) {
      const p0 = new THREE.Vector3(side * (hs.deckHalfBreadth(zR0) - 0.14 * sB), hs.fcSideY(zR0) + rh * sD, zR0);
      const p1 = new THREE.Vector3(side * (hs.deckHalfBreadth(zR1) - 0.14 * sB), hs.fcSideY(zR1) + rh * sD, zR1);
      foreGroup.add(strut(p0, p1, 0.028, 0.028, m.black, 6));
    }
    // Outboard forecastle wing stairway down to Spar Deck:
    const stTop = new THREE.Vector3(side * (halfB - 1.25 * sB), fcAftTopY, fcBreakZ - 0.2);
    const stBot = new THREE.Vector3(side * (halfB - 1.25 * sB), fcAftSparY + 0.1, fcBreakZ + 2.1 * sL);
    foreGroup.add(strut(stTop, stBot, 0.14, 0.14, m.darkSteel, 6));
    foreGroup.add(
      strut(
        stTop.clone().add(new THREE.Vector3(0, 0.9 * sD, 0)),
        stBot.clone().add(new THREE.Vector3(0, 0.9 * sD, 0)),
        0.03,
        0.03,
        m.black,
        6,
      ),
    );
  }

  // Exact Forecastle & Lower Forward Hull Portholes (10 per side in Light Beige + 5 per side in Maroon Hull):
  const foreBeigePortsZ = [-108.4, -105.6, -102.7, -99.8, -97.4, -95.1, -93.0, -91.1, -90.1, -88.7];
  const foreRedPortsZ = [-97.8, -95.4, -93.2, -91.3, -90.3];
  const forePortholes: PortholeLoc[] = [];
  for (const side of [-1, 1] as const) {
    for (const zf of foreBeigePortsZ) {
      const z = zf * sL;
      const y = hs.sparSideY(z) + 1.56 * sD;
      const x = hs.halfBreadthAt(z, y) + 0.015;
      const dx = hs.halfBreadthAt(z + 0.5, y) - hs.halfBreadthAt(z - 0.5, y);
      forePortholes.push({ x: side * x, y, z, yaw: side * Math.atan2(dx, 1.0) });
    }
    for (const zf of foreRedPortsZ) {
      const z = zf * sL;
      const y = hs.sparSideY(z) - 1.18 * sD;
      const x = hs.halfBreadthAt(z, y) + 0.015;
      forePortholes.push({ x: side * x, y, z, yaw: 0 });
    }
  }
  addInstancedPortholes(forePortholes, 0.21 * sD, m.glassDark, m.darkSteel, foreGroup);

  // Twin oval mooring chocks set right into the forecastle break fashion plate (1971 3_of_4 & NTSB Fig. 4):
  for (const side of [-1, 1] as const) {
    for (const cz of [fcBreakZ + 0.35 * sL, fcBreakZ + 1.05 * sL]) {
      const cy = hs.sparSideY(cz) + 0.42 * sD;
      const cx = side * (hs.deckHalfBreadth(cz) + 0.01);
      const chock = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * sD, 0.24 * sD, 0.14, 12), m.pocketVoid);
      chock.scale.set(1, 1.35, 0.75);
      chock.rotation.z = Math.PI / 2;
      chock.position.set(cx, cy, cz);
      foreGroup.add(chock);
    }
  }

  // Forward Hull Lettering ("EDMUND FITZGERALD" in black on Light-Beige forecastle below aft portholes) + Stem Draft Marks:
  if (m.beigeStreakDecal) {
    for (const side of [-1, 1] as const) {
      foreGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          -108.5 * sL,
          fcBreakZ - 0.05 * sL,
          (z) => hs.sparSideY(z) + 0.24 * sD,
          (z) => hs.fcSideY(z) - 0.04 * sD,
          0.016,
          m.beigeStreakDecal,
          14,
          2,
        ),
      );
    }
  }
  const blackNameMat = makeHullTextMaterial(['EDMUND FITZGERALD'], '#15171a', 76, 3);
  if (blackNameMat) {
    for (const side of [-1, 1] as const) {
      const z0 = -99.4 * sL;
      const z1 = -88.5 * sL;
      const yMid = hs.sparSideY(-94.0 * sL) + 0.72 * sD;
      foreGroup.add(buildHullConformedDecal(hs, side, z0, z1, yMid - 0.46 * sD, yMid + 0.46 * sD, 0.035, blackNameMat, 8));
    }
  }
  const draftMat = makeDraftMarksMaterial('#ece8dc');
  if (draftMat) {
    for (const side of [-1, 1] as const) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 3.8 * sD), draftMat);
      const zy = hs.stemZAtY(0.8 * sD) + 0.38 * sL;
      dm.position.set(side * (hs.halfBreadthAt(zy, 0.8 * sD) + 0.04), 0.7 * sD, zy);
      dm.rotation.y = side * 0.42;
      foreGroup.add(dm);
    }
  }

  // Angled Bow Steering Pole (Spear Pole — dark lower socket, light-beige/silver upper spar, wire stays, slim tip finial):
  const fcStemY = hs.fcSideY(-halfL);
  const poleBase = new THREE.Vector3(0, fcStemY + 1.25 * sD, -halfL + 0.75 * sL);
  const poleTip = new THREE.Vector3(0, fcStemY + 6.35 * sD, -halfL - 5.35 * sL);
  const poleMid = poleBase.clone().lerp(poleTip, 0.36);
  const poleStayPt = poleBase.clone().lerp(poleTip, 0.68);
  foreGroup.add(
    strut(poleBase, poleMid, 0.11, 0.095, m.black, 10),
    strut(poleMid, poleTip, 0.095, 0.055, m.lightBeige, 10),
  );
  // Slim silver steering-light finial (verified from 1971 photos — no oversized orange sphere):
  const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.28, 10), m.silver);
  finial.position.copy(poleTip);
  foreGroup.add(finial);
  for (const side of [-1, 1] as const) {
    const zStay = -106.5 * sL;
    const stayFoot = new THREE.Vector3(
      side * (hs.deckHalfBreadth(zStay) - 0.2 * sB),
      hs.fcSideY(zStay) + 1.35 * sD,
      zStay,
    );
    foreGroup.add(strut(stayFoot, poleStayPt, 0.02, 0.02, m.wireRope, 5));
  }

  // ===========================================================================
  // 3. TEXAS DECKHOUSE, BRIDGE DECK, TURRET PILOTHOUSE, FLYING BRIDGE & RADAR MAST
  // ===========================================================================
  // Measured directly from GLEW Hull 301 & GLMI Forward Cabin Details:
  const txBaseY = hs.fcSideY(-95.5 * sL) + 0.22 * sD;
  const txH = 2.62 * sD;
  const txHalfW = 7.25 * sB; // 47.6 ft wide
  const txZAft = -89.6 * sL;
  const txZCurve = -98.4 * sL;
  const txZFront = -102.0 * sL;

  const txRing = turretHouseRing(txHalfW, txZAft, txZCurve, txZFront, 20);
  foreGroup.add(extrudePlanRing(txRing, txBaseY - 0.35 * sD, txH + 0.35 * sD, m.lightBeige));

  // Texas House portholes (4 around curved front + 5 per side + side & aft doors, 1971 3_of_4 & Forward Cabin Details):
  const txPortholes: PortholeLoc[] = [];
  const txPortY = txBaseY + 1.48 * sD;
  const txNoseD = txZCurve - txZFront;
  for (const deg of [24, 62, 118, 156]) {
    const a = (deg * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * (txHalfW + 0.02);
    const pz = txZCurve - Math.pow(sa, 0.88) * (txNoseD + 0.02);
    txPortholes.push({ x: px, y: txPortY, z: pz, yaw: a });
  }
  for (const side of [-1, 1] as const) {
    for (const zf of [-97.5, -95.6, -93.8, -91.4, -90.4]) {
      txPortholes.push({ x: side * (txHalfW + 0.02), y: txPortY, z: zf * sL, yaw: side > 0 ? 0 : Math.PI });
    }
    // Texas side door:
    foreGroup.add(box(0.08, 1.95 * sD, 0.88 * sL, m.darkSteel, side * (txHalfW + 0.01), txBaseY + 0.15 * sD, -92.6 * sL));
  }
  addInstancedPortholes(txPortholes, 0.22 * sD, m.glassDark, m.darkSteel, foreGroup);
  // Texas aft doors & windows under Bridge Deck canopy (NTSB Fig. 6 & Forward Cabin Details aft view):
  for (const wx of [-4.6, -2.8, 0, 2.8, 4.6]) {
    foreGroup.add(box(0.95 * sB, 0.85 * sD, 0.08, m.glassDark, wx * sB, txBaseY + 1.25 * sD, txZAft + 0.02));
  }
  for (const dx of [-1.45, 1.45]) {
    foreGroup.add(box(0.88 * sB, 1.92 * sD, 0.08, m.darkSteel, dx * sB, txBaseY + 0.15 * sD, txZAft + 0.02));
  }

  // Forward 25-person inflatable liferaft on aft Forecastle/Texas deck (labeled "LIFERAFT" on GLMI Forward Cabin Details & NTSB p. 24):
  const fwdRaftY = hs.fcSideY(-88.7 * sL) + 0.35 * sD;
  const fwdRaft = new THREE.Mesh(new THREE.CapsuleGeometry(0.46 * sD, 1.15 * sB, 6, 12), m.lightBeige);
  fwdRaft.rotation.z = Math.PI / 2;
  fwdRaft.position.set(0, fwdRaftY + 0.55 * sD, -88.7 * sL);
  foreGroup.add(
    fwdRaft,
    box(1.55 * sB, 0.35 * sD, 0.72 * sL, m.darkSteel, 0, fwdRaftY - 0.15 * sD, -88.7 * sL),
  );

  // Walk-Around Bridge Deck Apron + Canopy Pillars + Solid Curved Dodger + Aft Wing Black Pipe Rails:
  const brY = txBaseY + txH;
  const brHalfW = 8.15 * sB;
  const brZAft = -88.0 * sL; // overhangs aft of Texas bulkhead on pillars!
  const brZCurve = -98.6 * sL;
  const brZFront = -103.05 * sL;
  const brRing = turretHouseRing(brHalfW, brZAft, brZCurve, brZFront, 22);
  foreGroup.add(
    extrudePlanRing(brRing, brY - 0.14 * sD, 0.16 * sD, m.lightBeige),
    extrudePlanRing(brRing, brY + 0.02 * sD, 0.06 * sD, m.cabinDeckGray),
  );
  // Aft canopy support pillars down to Forecastle Deck:
  for (const px of [-brHalfW + 0.35 * sB, -3.8 * sB, 3.8 * sB, brHalfW - 0.35 * sB]) {
    const py0 = hs.fcSideY(brZAft + 0.25 * sL);
    foreGroup.add(
      strut(
        new THREE.Vector3(px, py0, brZAft + 0.25 * sL),
        new THREE.Vector3(px, brY, brZAft + 0.25 * sL),
        0.075,
        0.075,
        m.lightBeige,
        8,
      ),
    );
  }
  // Solid Light-Beige Bridge Dodger forward of z = -92.8 m, capped with black moulding & angled wind-deflector brackets:
  const brDodgerBackZ = -92.8 * sL;
  const brDodgerH = 1.08 * sD;
  foreGroup.add(
    extrudeTurretDodger(brHalfW, brDodgerBackZ, brZCurve, brZFront, 0.20 * sB, brY + 0.06 * sD, brDodgerH, m.lightBeige, 22),
    extrudeTurretDodger(
      brHalfW + 0.03,
      brDodgerBackZ,
      brZCurve,
      brZFront - 0.03,
      0.25 * sB,
      brY + 0.06 * sD + brDodgerH,
      0.09 * sD,
      m.black,
      22,
    ),
  );
  // Angled upper wind-deflector rail brackets around Bridge Dodger (prominent in 1971 3_of_4 close-up):
  const brNoseD = brZCurve - brZFront;
  const deflPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const a = (i / 14) * Math.PI;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const bx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * brHalfW;
    const bz = brZCurve - Math.pow(Math.max(0, sa), 0.88) * brNoseD;
    const base = new THREE.Vector3(bx, brY + 0.06 * sD + brDodgerH + 0.06 * sD, bz);
    const outX = Math.cos(a) * 0.24 * sB;
    const outZ = -Math.sin(a) * 0.24 * sL;
    const tip = base.clone().add(new THREE.Vector3(outX, 0.34 * sD, outZ));
    foreGroup.add(strut(base, tip, 0.02, 0.02, m.silver, 5));
    deflPts.push(tip);
  }
  for (let i = 0; i < deflPts.length - 1; i++) {
    foreGroup.add(strut(deflPts[i]!, deflPts[i + 1]!, 0.018, 0.018, m.silver, 5));
  }

  // Bridge Deck aft wing Black 3-rail pipe railings + Black Navigation Sidelight Screen Boxes + Wing Stairs + Lifebuoys:
  const sideLightSpan = (brHalfW + 0.14 * sB) * 2;
  const sideLightY = brY + 0.82 * sD;
  const sideLightZ = -89.2 * sL;
  for (const side of [-1, 1] as const) {
    // Side wing pipe rails (z = brDodgerBackZ .. brZAft):
    for (let k = 0; k <= 4; k++) {
      const zp = lerp(brDodgerBackZ, brZAft, k / 4);
      foreGroup.add(box(0.055, 1.04 * sD, 0.055, m.black, side * (brHalfW - 0.10), brY + 0.06 * sD, zp));
    }
    for (const rh of [0.35, 0.70, 1.04]) {
      foreGroup.add(
        box(
          0.045,
          0.045,
          brZAft - brDodgerBackZ,
          m.black,
          side * (brHalfW - 0.10),
          brY + (0.06 + rh) * sD,
          0.5 * (brDodgerBackZ + brZAft),
        ),
      );
    }
    // Black navigation sidelight screen box mounted on the aft bridge wing rail (1971 3_of_4 & USCG aerial photos!):
    foreGroup.add(
      box(0.28 * sB, 0.44 * sD, 0.78 * sL, m.black, side * (brHalfW + 0.06 * sB), sideLightY - 0.22 * sD, sideLightZ),
    );
    // Exterior ladder from Forecastle Deck up to Bridge Deck aft wing:
    foreGroup.add(
      strut(
        new THREE.Vector3(side * (txHalfW + 0.42 * sB), hs.fcSideY(-88.6 * sL) + 0.2 * sD, -88.3 * sL),
        new THREE.Vector3(side * (txHalfW + 0.42 * sB), brY + 0.06 * sD, -90.4 * sL),
        0.11,
        0.11,
        m.darkSteel,
        6,
      ),
    );
    // Authentic orange/white-strapped Edmund Fitzgerald lifebuoys on Bridge Deck wing:
    const buoy = buildFitzLifebuoy(m.safetyOrange, m.starWhite);
    buoy.position.set(side * (brHalfW + 0.06), brY + 0.62 * sD, -91.5 * sL);
    foreGroup.add(buoy);
  }
  // Aft transverse Bridge Deck pipe rails:
  for (const rh of [0.35, 0.70, 1.04]) {
    foreGroup.add(box(brHalfW * 2 - 0.2, 0.045, 0.045, m.black, 0, brY + (0.06 + rh) * sD, brZAft + 0.05));
  }

  // 3b. Turret-Front Pilothouse (modeled directly from GLEW Hull 301 `PILOT HOUSE PLAN` & 1971 close-up):
  const phY = brY + 0.08 * sD;
  const phHalfW = 4.35 * sB; // ~28.5 ft wide
  const phZAft = -93.85 * sL;
  const phZCurve = -97.9 * sL;
  const phZFront = -100.55 * sL;
  const phSillH = 1.38 * sD;
  const phGlassH = 1.18 * sD;

  const phSillRing = turretHouseRing(phHalfW, phZAft, phZCurve, phZFront, 18);
  foreGroup.add(extrudePlanRing(phSillRing, phY, phSillH, m.lightBeige));

  // Outward-raked Pilothouse Window Band + crisp vertical Light-Beige mullions + center storm-visor window + side doors:
  const phTopRing = turretHouseRing(phHalfW + 0.10 * sB, phZAft, phZCurve - 0.05 * sL, phZFront - 0.20 * sL, 18);
  foreGroup.add(loftRingWall(phSillRing, phTopRing, phY + phSillH, phY + phSillH + phGlassH, m.glassDark));

  // Curved front turret mullions (10 mullions framing 9 curved front/quarter windows, wider center pane!):
  const phNoseLo = phZCurve - phZFront;
  const phNoseHi = phZCurve - 0.05 * sL - (phZFront - 0.20 * sL);
  const frontAnglesDeg = [0, 19, 38, 57, 76, 104, 123, 142, 161, 180];
  for (const deg of frontAnglesDeg) {
    const a = (deg * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const pLo = new THREE.Vector3(
      Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * (phHalfW + 0.01),
      phY + phSillH,
      phZCurve - Math.pow(Math.max(0, sa), 0.88) * (phNoseLo + 0.01),
    );
    const pHi = new THREE.Vector3(
      Math.sign(ca) * Math.pow(Math.abs(ca), 0.88) * (phHalfW + 0.11 * sB),
      phY + phSillH + phGlassH,
      phZCurve - 0.05 * sL - Math.pow(Math.max(0, sa), 0.88) * (phNoseHi + 0.01),
    );
    foreGroup.add(strut(pLo, pHi, 0.075, 0.075, m.lightBeige, 4));
  }
  // Side pilothouse mullions, pilothouse doors, aft chartroom wall panels & "EDMUND FITZGERALD" nameboard:
  for (const side of [-1, 1] as const) {
    for (const zm of [-97.0, -96.1, -94.6, -93.88]) {
      const pLo = new THREE.Vector3(side * (phHalfW + 0.01), phY + phSillH, zm * sL);
      const pHi = new THREE.Vector3(side * (phHalfW + 0.11 * sB), phY + phSillH + phGlassH, zm * sL);
      foreGroup.add(strut(pLo, pHi, 0.08, 0.08, m.lightBeige, 4));
    }
    // Pilothouse side door frame at z = -95.35 m (PILOT HOUSE PLAN):
    foreGroup.add(box(0.14, phSillH + phGlassH * 0.92, 0.86 * sL, m.lightBeige, side * (phHalfW + 0.02), phY + 0.1 * sD, -95.35 * sL));
    foreGroup.add(box(0.17, 0.78 * sD, 0.56 * sL, m.glassDark, side * (phHalfW + 0.025), phY + phSillH + 0.18 * sD, -95.35 * sL));

    // Pilothouse side nameboard ("EDMUND FITZGERALD" below windows, visible in 1971 3_of_4):
    if (blackNameMat) {
      const nb = new THREE.Mesh(new THREE.PlaneGeometry(3.2 * sL, 0.34 * sD), blackNameMat);
      nb.position.set(side * (phHalfW + 0.045), phY + phSillH - 0.34 * sD, -97.1 * sL);
      nb.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      foreGroup.add(nb);
    }
  }
  // Aft wall solid corner pilasters + center pilaster + vertical ladder to Flying Bridge (NTSB Fig. 6 & Aft Elevation):
  for (const rx of [-phHalfW + 0.45 * sB, -0.42 * sB, 0.42 * sB, phHalfW - 0.45 * sB]) {
    foreGroup.add(box(0.85 * sB, phGlassH + 0.04, 0.16, m.lightBeige, rx, phY + phSillH, phZAft - 0.02));
  }
  // Vertical ladder climbing center-aft of pilothouse up to Flying Bridge:
  for (const lx of [-0.22, 0.22]) {
    foreGroup.add(box(0.04, phSillH + phGlassH + 1.15 * sD, 0.05, m.black, lx * sB, phY + 0.15 * sD, phZAft + 0.12));
  }
  for (let r = 0; r < 11; r++) {
    foreGroup.add(box(0.44 * sB, 0.03, 0.04, m.black, 0, phY + (0.35 + r * 0.31) * sD, phZAft + 0.12));
  }

  // Overhanging continuous Pilothouse Sunvisor:
  const visorY = phY + phSillH + phGlassH;
  const visorRing = turretHouseRing(phHalfW + 0.44 * sB, phZAft + 0.18 * sL, phZCurve - 0.05 * sL, phZFront - 0.56 * sL, 20);
  foreGroup.add(extrudePlanRing(visorRing, visorY, 0.18 * sD, m.lightBeige));

  // 3c. Full-Width Solid-Walled Flying Bridge (Pilothouse Roof Bulwark — signature feature in 1971 3_of_4 & USCG aerial!):
  const fbDeckY = visorY + 0.18 * sD;
  const fbWallH = 1.04 * sD;
  foreGroup.add(
    extrudePlanRing(phTopRing, fbDeckY - 0.04 * sD, 0.08 * sD, m.cabinDeckGray),
    extrudeTurretDodger(
      phHalfW + 0.10 * sB,
      phZAft - 0.04 * sL,
      phZCurve - 0.05 * sL,
      phZFront - 0.20 * sL,
      0.16 * sB,
      fbDeckY + 0.04 * sD,
      fbWallH,
      m.lightBeige,
      20,
    ),
  );
  // Aft closing rail across Flying Bridge with ladder access gap:
  for (const side of [-1, 1] as const) {
    foreGroup.add(
      box(
        phHalfW - 0.45 * sB,
        fbWallH,
        0.15 * sL,
        m.lightBeige,
        side * (0.45 * sB + (phHalfW - 0.45 * sB) * 0.5),
        fbDeckY + 0.04 * sD,
        phZAft - 0.08 * sL,
      ),
    );
  }

  // Silver & Brass Flying Bridge Instruments (verified from 1971 3_of_4 close-up & Color Scheme "SILVER"):
  // 1) Center pelorus / gyro-compass repeater stand:
  const pelZ = phZFront + 0.45 * sL;
  const pelStand = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 1.32 * sD, 10), m.silver);
  pelStand.position.set(0, fbDeckY + 0.66 * sD, pelZ);
  foreGroup.add(pelStand);
  // 2) Drum searchlight (starboard-forward of center on Flying Bridge, clearly visible in 1971 3_of_4 & USCG aerial!):
  const slX = 1.25 * sB;
  const slZ = phZFront + 0.95 * sL;
  const slPedH = 1.38 * sD;
  foreGroup.add(
    strut(
      new THREE.Vector3(slX, fbDeckY, slZ),
      new THREE.Vector3(slX, fbDeckY + slPedH, slZ),
      0.08,
      0.06,
      m.silver,
      8,
    ),
  );
  const slDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.28 * sD, 0.28 * sD, 0.46 * sL, 14), m.silver);
  slDrum.rotation.x = Math.PI / 2;
  slDrum.position.set(slX, fbDeckY + slPedH + 0.22 * sD, slZ);
  foreGroup.add(slDrum);
  const searchlightOrigin = new THREE.Vector3(slX, fbDeckY + slPedH + 0.22 * sD, slZ - 0.25 * sL);

  // 3) Crossed-loop Radio Direction Finder (RDF) antenna (port-forward on Flying Bridge, 1971 3_of_4!):
  const rdfX = -1.65 * sB;
  const rdfZ = phZFront + 1.05 * sL;
  foreGroup.add(
    strut(
      new THREE.Vector3(rdfX, fbDeckY, rdfZ),
      new THREE.Vector3(rdfX, fbDeckY + 1.48 * sD, rdfZ),
      0.05,
      0.04,
      m.silver,
      8,
    ),
  );
  for (const ry of [0, Math.PI / 2]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.32 * sD, 0.025, 6, 18), m.silver);
    loop.position.set(rdfX, fbDeckY + 1.80 * sD, rdfZ);
    loop.rotation.y = ry;
    foreGroup.add(loop);
  }
  // 4) Starboard anemometer / wind-vane mast (1971 3_of_4):
  const wxX = 3.15 * sB;
  const wxZ = phZFront + 1.75 * sL;
  foreGroup.add(
    strut(
      new THREE.Vector3(wxX, fbDeckY, wxZ),
      new THREE.Vector3(wxX, fbDeckY + 2.35 * sD, wxZ),
      0.04,
      0.03,
      m.silver,
      6,
    ),
    box(0.55 * sB, 0.04, 0.04, m.silver, wxX, fbDeckY + 2.32 * sD, wxZ),
  );
  // 5) Ship's 200-lb Bronze Bell in black twin-post yoke on pilothouse roof (recovered bell photo Fall_777.jpg):
  const bellZ = -96.6 * sL;
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * sD, 0.23 * sD, 0.34 * sD, 14), m.bronze);
  bell.position.set(0, fbDeckY + fbWallH + 0.18 * sD, bellZ);
  foreGroup.add(
    bell,
    strut(new THREE.Vector3(-0.22, fbDeckY, bellZ), new THREE.Vector3(-0.10, fbDeckY + fbWallH + 0.40 * sD, bellZ), 0.03, 0.025, m.black, 6),
    strut(new THREE.Vector3(0.22, fbDeckY, bellZ), new THREE.Vector3(0.10, fbDeckY + fbWallH + 0.40 * sD, bellZ), 0.03, 0.025, m.black, 6),
  );

  // 3d. Black 4-Leg Tapered Lattice Radar Mast, D-Hoop Platform, Yardarm/Flags & Dual Radar Scanners:
  const mastZ = -95.4 * sL;
  const mastH = 5.35 * sD;
  const mastTopY = fbDeckY + mastH;
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      const foot = new THREE.Vector3(sx * 0.92 * sB, fbDeckY, mastZ + sz * 0.78 * sL);
      const head = new THREE.Vector3(sx * 0.32 * sB, mastTopY, mastZ + sz * 0.28 * sL);
      foreGroup.add(strut(foot, head, 0.068, 0.048, m.black, 7));
    }
  }
  for (const frac of [0.24, 0.48, 0.72, 0.92]) {
    const hy = fbDeckY + mastH * frac;
    const hw = lerp(0.92, 0.32, frac) * sB;
    const hd = lerp(0.78, 0.28, frac) * sL;
    foreGroup.add(
      box(hw * 2, 0.045, 0.045, m.black, 0, hy, mastZ - hd),
      box(hw * 2, 0.045, 0.045, m.black, 0, hy, mastZ + hd),
      box(0.045, 0.045, hd * 2, m.black, -hw, hy, mastZ),
      box(0.045, 0.045, hd * 2, m.black, hw, hy, mastZ),
    );
  }
  // Signal yardarm & aft gaff + ship's swallowtail flags:
  const yardY = fbDeckY + mastH * 0.70;
  foreGroup.add(
    box(3.4 * sB, 0.05, 0.05, m.black, 0, yardY, mastZ),
    strut(
      new THREE.Vector3(0, yardY - 0.15 * sD, mastZ + 0.3 * sL),
      new THREE.Vector3(0, yardY + 0.85 * sD, mastZ + 2.3 * sL),
      0.038,
      0.025,
      m.black,
      6,
    ),
  );
  const fitzPennant = buildSwallowtailFlag(1.65 * sL, 0.72 * sD, 'fitzgerald-pennant', pal);
  fitzPennant.position.set(-1.05 * sB, yardY - 0.42 * sD, mastZ + 0.05);
  const columbiaFlag = buildSwallowtailFlag(1.45 * sL, 0.78 * sD, 'columbia-house', pal);
  columbiaFlag.position.set(1.05 * sB, yardY - 0.44 * sD, mastZ + 0.05);
  foreGroup.add(fitzPennant, columbiaFlag);

  // Railed radar maintenance hoop platform near top of lattice mast (1971 3_of_4 & USCG aerial):
  foreGroup.add(box(1.55 * sB, 0.08, 1.35 * sL, m.black, 0, mastTopY, mastZ));
  const hoopRail = new THREE.Mesh(new THREE.TorusGeometry(0.88 * sB, 0.028, 6, 20), m.black);
  hoopRail.rotation.x = Math.PI / 2;
  hoopRail.position.set(0, mastTopY + 0.78 * sD, mastZ);
  foreGroup.add(hoopRail);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    foreGroup.add(
      box(0.035, 0.78 * sD, 0.035, m.black, Math.cos(a) * 0.86 * sB, mastTopY, mastZ + Math.sin(a) * 0.86 * sL),
    );
  }

  // Primary wide silver marine radar scanner bar on mast peak + secondary auxiliary radar scanner (NTSB p. 12 & 1971 photos):
  const scannerPedY = mastTopY + 0.95 * sD;
  foreGroup.add(
    strut(new THREE.Vector3(0, mastTopY, mastZ), new THREE.Vector3(0, scannerPedY, mastZ), 0.14, 0.11, m.silver, 10),
  );
  const radarScanner = new THREE.Group();
  radarScanner.name = 'PrimaryRadarScanner';
  radarScanner.position.set(0, scannerPedY + 0.18 * sD, mastZ);
  // Slotted-waveguide flared scanner bar (~11 ft / 3.35 m span, rounded tips — NOT a circular disc!):
  const scanW = 3.35 * sB;
  const scanH = 0.44 * sD;
  radarScanner.add(
    box(0.55 * sB, 0.28 * sD, 0.48 * sL, m.silver, 0, -0.14 * sD, 0),
    box(scanW * 0.82, scanH, 0.18 * sL, m.silver, 0, 0.12 * sD, 0),
  );
  for (const sx of [-1, 1] as const) {
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(scanH * 0.48, scanH * 0.36, 0.34 * sB, 10), m.silver);
    tip.rotation.z = sx * (Math.PI / 2);
    tip.scale.set(1, 1, 0.42);
    tip.position.set(sx * (scanW * 0.41 + 0.16 * sB), 0.12 * sD + scanH * 0.48, 0);
    radarScanner.add(tip);
  }
  foreGroup.add(radarScanner);

  const auxRadarScanner = new THREE.Group();
  auxRadarScanner.name = 'AuxRadarScanner';
  const auxY = mastTopY + 0.22 * sD;
  const auxZ = mastZ - 0.82 * sL;
  foreGroup.add(box(0.14, 0.12, 0.72 * sL, m.black, 0, auxY - 0.12, mastZ - 0.42 * sL));
  auxRadarScanner.position.set(0, auxY, auxZ);
  auxRadarScanner.add(
    box(0.32 * sB, 0.22 * sD, 0.30 * sL, m.silver, 0, 0, 0),
    box(1.85 * sB, 0.22 * sD, 0.12 * sL, m.silver, 0, 0.20 * sD, 0),
  );
  foreGroup.add(auxRadarScanner);

  const mastForeY = mastTopY + 0.42 * sD;
  const mastForeZ = mastZ - 0.65 * sL;

  // ===========================================================================
  // 4. SPAR DECK: 21 CARGO HATCHES (7-6-8), BOOBY HATCHES, CRANE, VENTS & RAILS
  // ===========================================================================
  // Verified NTSB p. 10 & GLMI Deck Plan: 21 hatches, 48' x 11' on 24' centers, 24" coamings, 68 Kestner clamps each.
  const hatchPitch = FITZGERALD_SPECS.hatchSpacing * sL; // 7.3152 m
  const hatchSpanZ = (hatchCount - 1) * hatchPitch;
  // Centered between fcBreakZ (-87.72 m) and poopBreakZ (+67.25 m) -> Hatch #1 at -83.67 m, Hatch #21 at +62.63 m:
  const hatch1Z = -83.67 * sL * (hatchCount === 21 ? 1 : hatchSpanZ / (20 * hatchPitch));
  const hatchW = FITZGERALD_SPECS.hatchWidth * sB; // 14.63 m (48 ft)
  const hatchL = FITZGERALD_SPECS.hatchLength * sL; // 3.353 m (11 ft)
  const coamingH = FITZGERALD_SPECS.hatchCoamingH * sD; // 0.610 m (24 in)

  // Separate clamp instanced meshes for foreGroup and aftGroup so z=0 split is 100% pure!
  const clampGeo = new THREE.BoxGeometry(0.11, 0.34 * sD, 0.11);
  const foreClampMatrices: THREE.Matrix4[] = [];
  const aftClampMatrices: THREE.Matrix4[] = [];
  const tmpMtx = new THREE.Matrix4();

  for (let i = 0; i < hatchCount; i++) {
    const hz = hatch1Z + i * hatchPitch;
    const targetGrp = hz < 0 ? foreGroup : aftGroup;
    const clampList = hz < 0 ? foreClampMatrices : aftClampMatrices;
    const baseY = hs.sparSideY(hz) + hs.camberAt(0.35);

    // Coaming + slightly overhanging single-piece 5/16" steel hatch cover + lifting pads:
    targetGrp.add(
      box(hatchW, coamingH, hatchL, m.hatchCoaming, 0, baseY - 0.14 * sD, hz),
      box(hatchW + 0.18 * sB, 0.10 * sD, hatchL + 0.18 * sL, m.sparRustRed, 0, baseY + coamingH - 0.14 * sD, hz),
      box(0.35 * sB, 0.06 * sD, 0.55 * sL, m.darkSteel, -hatchW * 0.28, baseY + coamingH - 0.04 * sD, hz),
      box(0.35 * sB, 0.06 * sD, 0.55 * sL, m.darkSteel, hatchW * 0.28, baseY + coamingH - 0.04 * sD, hz),
    );

    // Kestner clamps around all 4 sides on ~2-ft centers (24 across fwd, 24 across aft, 10 port, 10 stbd = 68 clamps!):
    const clampY = baseY + coamingH * 0.52 - 0.14 * sD;
    for (let k = 0; k < 12; k++) {
      const cx = lerp(-hatchW * 0.47, hatchW * 0.47, k / 11);
      tmpMtx.makeTranslation(cx, clampY, hz - hatchL * 0.5 - 0.07);
      clampList.push(tmpMtx.clone());
      tmpMtx.makeTranslation(cx, clampY, hz + hatchL * 0.5 + 0.07);
      clampList.push(tmpMtx.clone());
    }
    for (let k = 0; k < 5; k++) {
      const cz = lerp(hz - hatchL * 0.40, hz + hatchL * 0.40, k / 4);
      tmpMtx.makeTranslation(-hatchW * 0.5 - 0.07, clampY, cz);
      clampList.push(tmpMtx.clone());
      tmpMtx.makeTranslation(hatchW * 0.5 + 0.07, clampY, cz);
      clampList.push(tmpMtx.clone());
    }
  }

  if (foreClampMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(clampGeo, m.darkSteel, foreClampMatrices.length);
    foreClampMatrices.forEach((mt, idx) => inst.setMatrixAt(idx, mt));
    foreGroup.add(inst);
  }
  if (aftClampMatrices.length > 0) {
    const inst = new THREE.InstancedMesh(clampGeo, m.darkSteel, aftClampMatrices.length);
    aftClampMatrices.forEach((mt, idx) => inst.setMatrixAt(idx, mt));
    aftGroup.add(inst);
  }

  // Two 30-inch Screen-Bulkhead Hold Access Booby Hatches on 24-inch coamings (NTSB p. 10 & GLMI Deck Plan!):
  // Hold 1/2 bulkhead (between Hatch #7 & #8, starboard) and Hold 2/3 bulkhead (between Hatch #13 & #14, port):
  if (hatchCount >= 14) {
    const boobySpecs: Array<[number, number]> = [
      [6.85 * sB, hatch1Z + 6.5 * hatchPitch], // between Hatch 7 (idx 6) & Hatch 8 (idx 7), starboard
      [-6.85 * sB, hatch1Z + 12.5 * hatchPitch], // between Hatch 13 (idx 12) & Hatch 14 (idx 13), port
    ];
    for (const [bx, bz] of boobySpecs) {
      const grp = bz < 0 ? foreGroup : aftGroup;
      const by = hs.sparSideY(bz) + hs.camberAt(Math.abs(bx) / halfB);
      grp.add(
        box(0.78 * sB, 0.61 * sD, 0.78 * sL, m.hatchCoaming, bx, by - 0.06, bz),
        box(0.86 * sB, 0.08 * sD, 0.86 * sL, m.sparRustRed, bx, by + 0.55 * sD, bz),
      );
    }
  }

  // Longitudinal Hatch Cover Crane Rails (x = ±8.25 m, split cleanly at z = 0):
  const railX = 8.25 * sB;
  const railFwdZ = fcBreakZ + 2.2 * sL;
  const railAftZ = poopBreakZ - 2.2 * sL;
  for (const side of [-1, 1] as const) {
    foreGroup.add(box(0.14, 0.12, -railFwdZ, m.darkSteel, side * railX, hs.sparSideY(-40 * sL) + 0.16, railFwdZ * 0.5));
    aftGroup.add(box(0.14, 0.12, railAftZ, m.darkSteel, side * railX, hs.sparSideY(32 * sL) + 0.16, railAftZ * 0.5));
  }

  // Light-Beige Travelling Bridge Hatch Cover Crane (modeled from GLMI Deck Plan, Midship Section & USCG aerial):
  const hatchCrane = new THREE.Group();
  hatchCrane.name = 'TravellingHatchCrane';
  const craneZ = hatch1Z + craneHatchIndex * hatchPitch;
  // Ensure crane doesn't straddle z = 0 if parked near midships:
  const safeCraneZ = Math.abs(craneZ) < 2.5 * sL ? 4.11 * sL : craneZ;
  const craneY = hs.sparSideY(safeCraneZ) + 0.18;
  hatchCrane.position.set(0, craneY, safeCraneZ);

  const craneSpan = railX * 2;
  const craneBridgeY = 2.05 * sD;
  const craneGirdH = 0.78 * sD;
  const craneD = 2.35 * sL;
  for (const side of [-1, 1] as const) {
    // Wheeled end-truck sill beam + vertical portal legs + drive/operator housing:
    hatchCrane.add(
      box(0.46 * sB, 0.34 * sD, craneD + 1.3 * sL, m.lightBeige, side * railX, 0, 0),
      box(0.36 * sB, craneBridgeY, 0.38 * sL, m.lightBeige, side * railX, 0.30 * sD, -craneD * 0.46),
      box(0.36 * sB, craneBridgeY, 0.38 * sL, m.lightBeige, side * railX, 0.30 * sD, craneD * 0.46),
      box(0.85 * sB, 1.25 * sD, 1.35 * sL, m.lightBeige, side * (railX + 0.25 * sB), 0.45 * sD, 0),
    );
    for (const wz of [-1.45, 1.45]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.20 * sD, 0.20 * sD, 0.22, 10), m.darkSteel);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(side * railX, 0.16 * sD, wz * sL);
      hatchCrane.add(wheel);
    }
  }
  // Twin cross-deck open lattice bridge girders + X-bracing + top catwalk & rails + twin hatch-lifting trolleys:
  for (const gz of [-craneD * 0.44, craneD * 0.44]) {
    hatchCrane.add(
      box(craneSpan + 0.5 * sB, 0.18 * sD, 0.24 * sL, m.lightBeige, 0, craneBridgeY, gz),
      box(craneSpan + 0.5 * sB, 0.18 * sD, 0.24 * sL, m.lightBeige, 0, craneBridgeY + craneGirdH, gz),
    );
    const nPanels = 8;
    for (let p = 0; p <= nPanels; p++) {
      const px = lerp(-railX, railX, p / nPanels);
      hatchCrane.add(box(0.12, craneGirdH, 0.14, m.lightBeige, px, craneBridgeY + 0.12 * sD, gz));
      if (p < nPanels) {
        const nx = lerp(-railX, railX, (p + 1) / nPanels);
        hatchCrane.add(
          strut(
            new THREE.Vector3(px, craneBridgeY + 0.14 * sD, gz),
            new THREE.Vector3(nx, craneBridgeY + craneGirdH, gz),
            0.04,
            0.04,
            m.lightBeige,
            4,
          ),
        );
      }
    }
  }
  // Cross ties, catwalk grating & twin hoist winches:
  for (let p = 0; p <= 6; p++) {
    const px = lerp(-railX, railX, p / 6);
    hatchCrane.add(box(0.14, 0.14, craneD * 0.92, m.lightBeige, px, craneBridgeY + craneGirdH, 0));
  }
  for (const tx of [-hatchW * 0.28, hatchW * 0.28]) {
    hatchCrane.add(box(0.95 * sB, 0.36 * sD, craneD * 0.85, m.darkSteel, tx, craneBridgeY + 0.14 * sD, 0));
  }
  (safeCraneZ < 0 ? foreGroup : aftGroup).add(hatchCrane);

  // 16 Pairs of 8-inch Ballast Tank Vents (18" high, NTSB p. 10) + 30-inch Tunnel Vents + 4 Spar-Deck Mooring Winches:
  const ventX = 9.65 * sB;
  for (let tank = 0; tank < 8; tank++) {
    const zTankBase = lerp(-78.0 * sL, 56.0 * sL, tank / 7);
    for (const pairOff of [-1.4 * sL, 1.4 * sL]) {
      const vz = zTankBase + pairOff;
      if (Math.abs(vz) < 0.8) continue;
      const grp = vz < 0 ? foreGroup : aftGroup;
      const vy = hs.sparSideY(vz) + 0.12;
      for (const side of [-1, 1] as const) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.46 * sD, 8), m.sparRustRed);
        pipe.position.set(side * ventX, vy + 0.23 * sD, vz);
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.16, 0.11 * sD, 8), m.sparRustRed);
        cap.position.set(side * ventX, vy + 0.47 * sD, vz);
        grp.add(pipe, cap);
      }
    }
  }
  // 30-inch forward & aft access tunnel vents (NTSB p. 12: 30 in = 0.76 m high):
  for (const tvZ of [fcBreakZ + 2.6 * sL, poopBreakZ - 2.6 * sL]) {
    const grp = tvZ < 0 ? foreGroup : aftGroup;
    const vy = hs.sparSideY(tvZ) + 0.14;
    for (const side of [-1, 1] as const) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.76 * sD, 10), m.sparRustRed);
      pipe.position.set(side * (9.2 * sB), vy + 0.38 * sD, tvZ);
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), m.sparRustRed);
      hood.position.set(side * (9.2 * sB), vy + 0.78 * sD, tvZ);
      grp.add(pipe, hood);
    }
  }
  // Forward & Aft Spar-Deck Constant-Tension Mooring Winches (labeled "WINCHES" on Forward & After Cabin Details):
  for (const wz of [fcBreakZ + 1.85 * sL, poopBreakZ - 1.95 * sL]) {
    const grp = wz < 0 ? foreGroup : aftGroup;
    const wy = hs.sparSideY(wz) + 0.24;
    for (const side of [-1, 1] as const) {
      const wx = side * 5.6 * sB;
      grp.add(box(1.55 * sB, 0.85 * sD, 1.35 * sL, m.darkSteel, wx, wy, wz));
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.38 * sD, 0.38 * sD, 1.15 * sB, 12), m.black);
      drum.rotation.z = Math.PI / 2;
      drum.position.set(wx, wy + 0.56 * sD, wz);
      grp.add(drum);
    }
  }

  // Spar-Deck Fence Railings (Rust Red-Brown stanchions + 3-strand 5/8" wire ropes, Color Scheme & NTSB p. 52!)
  // + Light-Beige Gooseneck Deck Floodlight Poles (Outboard Profile & 1971 photos):
  const fenceStartZ = fcBreakZ + 1.7 * sL;
  const fenceEndZ = poopBreakZ - 1.2 * sL;
  const postGeo = new THREE.BoxGeometry(0.055, 1.02 * sD, 0.055);
  const forePostMtx: THREE.Matrix4[] = [];
  const aftPostMtx: THREE.Matrix4[] = [];
  const postCount = Math.max(20, Math.round((fenceEndZ - fenceStartZ) / (2.75 * sL)));
  for (let i = 0; i <= postCount; i++) {
    const pz = lerp(fenceStartZ, fenceEndZ, i / postCount);
    if (Math.abs(pz) < 0.15) continue;
    const py = hs.sparSideY(pz) + sheerStrakeH;
    const list = pz < 0 ? forePostMtx : aftPostMtx;
    for (const side of [-1, 1] as const) {
      tmpMtx.makeTranslation(side * (halfB - 0.10 * sB), py + 0.51 * sD, pz);
      list.push(tmpMtx.clone());
    }
  }
  if (forePostMtx.length > 0) {
    const inst = new THREE.InstancedMesh(postGeo, m.hullRedBrown, forePostMtx.length);
    forePostMtx.forEach((mt, idx) => inst.setMatrixAt(idx, mt));
    foreGroup.add(inst);
  }
  if (aftPostMtx.length > 0) {
    const inst = new THREE.InstancedMesh(postGeo, m.hullRedBrown, aftPostMtx.length);
    aftPostMtx.forEach((mt, idx) => inst.setMatrixAt(idx, mt));
    aftGroup.add(inst);
  }
  // 3-tier 5/8" wire-rope fence strands split cleanly at z = 0:
  for (const side of [-1, 1] as const) {
    const xWire = side * (halfB - 0.10 * sB);
    for (const tierH of [0.34, 0.68, 1.00]) {
      const fSegs = 6;
      for (let s = 0; s < fSegs; s++) {
        const za = lerp(fenceStartZ, -0.02, s / fSegs);
        const zb = lerp(fenceStartZ, -0.02, (s + 1) / fSegs);
        foreGroup.add(
          strut(
            new THREE.Vector3(xWire, hs.sparSideY(za) + sheerStrakeH + tierH * sD, za),
            new THREE.Vector3(xWire, hs.sparSideY(zb) + sheerStrakeH + tierH * sD, zb),
            0.016,
            0.016,
            m.wireRope,
            4,
          ),
        );
      }
      const aSegs = 6;
      for (let s = 0; s < aSegs; s++) {
        const za = lerp(0.02, fenceEndZ, s / aSegs);
        const zb = lerp(0.02, fenceEndZ, (s + 1) / aSegs);
        aftGroup.add(
          strut(
            new THREE.Vector3(xWire, hs.sparSideY(za) + sheerStrakeH + tierH * sD, za),
            new THREE.Vector3(xWire, hs.sparSideY(zb) + sheerStrakeH + tierH * sD, zb),
            0.016,
            0.016,
            m.wireRope,
            4,
          ),
        );
      }
    }
    // Gooseneck light poles spaced every 2 hatches along port & starboard gunwale (11 poles per side on Outboard Profile!):
    for (let i = 0; i < hatchCount; i += 2) {
      const lz = hatch1Z + (i + 0.5) * hatchPitch;
      if (lz > poopBreakZ - 1.5 * sL || Math.abs(lz) < 0.4) continue;
      const grp = lz < 0 ? foreGroup : aftGroup;
      const ly = hs.sparSideY(lz) + sheerStrakeH;
      const lx = side * (halfB - 0.22 * sB);
      grp.add(
        strut(new THREE.Vector3(lx, ly, lz), new THREE.Vector3(lx, ly + 2.95 * sD, lz), 0.045, 0.038, m.lightBeige, 6),
        strut(
          new THREE.Vector3(lx, ly + 2.95 * sD, lz),
          new THREE.Vector3(lx - side * 0.55 * sB, ly + 3.12 * sD, lz),
          0.035,
          0.03,
          m.lightBeige,
          6,
        ),
        box(0.20, 0.16, 0.22, m.silver, lx - side * 0.58 * sB, ly + 2.96 * sD, lz),
      );
    }
  }

  // ===========================================================================
  // 5. AFTER SUPERSTRUCTURE: POOP CABIN, 6-PILLAR OPEN FANTAIL VERANDA,
  //    STERN ANCHOR POCKET, BOAT DECK CABIN, GRAVITY DAVITS, STACK & AFT MAST
  // ===========================================================================
  // 5a. Cruiser Stern Anchor Pocket + Stern Bullnose + "EDMUND FITZGERALD / MILWAUKEE" Lettering
  //     (verified directly from 1971 4_of_4, MacArthur Lock stern photo & After Cabin Details):
  const stAncY = 2.05 * sD;
  const stAncZ = hs.sternZAtY(stAncY) - 0.05;
  aftGroup.add(
    box(1.75 * sB, 1.48 * sD, 0.55 * sL, m.pocketVoid, 0, stAncY - 0.74 * sD, stAncZ - 0.22 * sL),
    box(1.92 * sB, 0.12 * sD, 0.16 * sL, m.hullRedBrown, 0, stAncY + 0.70 * sD, stAncZ - 0.02),
    box(1.92 * sB, 0.12 * sD, 0.16 * sL, m.hullRedBrown, 0, stAncY - 0.82 * sD, stAncZ - 0.18),
    // Stern stockless anchor crown & twin flukes recessed inside:
    box(1.18 * sB, 0.34 * sD, 0.28 * sL, m.hullRedBrown, 0, stAncY - 0.32 * sD, stAncZ - 0.12 * sL),
  );
  for (const fx of [-0.38, 0.38]) {
    const flk = new THREE.Mesh(new THREE.ConeGeometry(0.18 * sB, 0.72 * sD, 6), m.hullRedBrown);
    flk.position.set(fx * sB, stAncY + 0.08 * sD, stAncZ - 0.12 * sL);
    aftGroup.add(flk);
  }
  // Round cast-steel centerline stern mooring bullnose chock above the name (1971 4_of_4 & MacArthur Lock!):
  const stBullY = hs.sparSideY(halfL) - 0.55 * sD;
  const stBullZ = hs.sternZAtY(stBullY) + 0.02;
  const stBull = new THREE.Mesh(new THREE.TorusGeometry(0.36 * sD, 0.11 * sD, 8, 18), m.black);
  stBull.position.set(0, stBullY, stBullZ);
  const stBullHole = new THREE.Mesh(new THREE.CylinderGeometry(0.32 * sD, 0.32 * sD, 0.22, 14), m.pocketVoid);
  stBullHole.rotation.x = Math.PI / 2;
  stBullHole.position.set(0, stBullY, stBullZ - 0.04);
  aftGroup.add(stBull, stBullHole);

  // Light-Beige "EDMUND FITZGERALD / MILWAUKEE" conformed around the cruiser stern:
  if (m.sternAnchorWashDecal) {
    aftGroup.add(
      buildCruiserSternDecal(
        hs,
        1.2 * sB,
        bootTopY - 0.12 * sD,
        stAncY - 0.68 * sD,
        0.032,
        m.sternAnchorWashDecal,
        10,
        4,
      ),
    );
  }
  const sternNameMat = makeHullTextMaterial(['EDMUND  FITZGERALD', 'MILWAUKEE'], pal.lightBeige, 72, 2);
  if (sternNameMat) {
    aftGroup.add(
      buildCruiserSternDecal(hs, 3.6 * sB, stAncY + 0.92 * sD, stBullY - 0.45 * sD, 0.035, sternNameMat, 14),
    );
  }

  // Lower Aft Hull Portholes (7 per side + side gangway door in maroon hull, After Cabin Details & 1971 4_of_4):
  const aftHullPorts: PortholeLoc[] = [];
  for (const side of [-1, 1] as const) {
    for (const zf of [87.5, 90.2, 93.0, 95.8, 98.4, 101.0, 103.5]) {
      const z = zf * sL;
      const y = hs.sparSideY(z) - 1.35 * sD;
      const x = hs.halfBreadthAt(z, y) + 0.015;
      const dx = hs.halfBreadthAt(z + 0.6, y) - hs.halfBreadthAt(z - 0.6, y);
      aftHullPorts.push({ x: side * x, y, z, yaw: side * Math.atan2(dx, 1.2) });
    }
    // Side hull gangway / stores loading door at z = +85.0 m:
    const dz = 85.0 * sL;
    const dy = hs.sparSideY(dz) - 1.95 * sD;
    aftGroup.add(box(0.08, 1.55 * sD, 1.05 * sL, m.hullRedBrown, side * (hs.halfBreadthAt(dz, dy) + 0.02), dy, dz));
  }
  addInstancedPortholes(aftHullPorts, 0.19 * sD, m.glassDark, m.darkSteel, aftGroup);

  // 5b. Light-Beige Poop Deckhouse (z = poopBreakZ .. +102.6 m) + 6-Pillar Open Stern Fantail Veranda (+102.6 m .. +halfL):
  const verandaBreakZ = 102.6 * sL;
  const poopWallStations = [
    poopBreakZ,
    71.5 * sL,
    76.5 * sL,
    82.0 * sL,
    87.5 * sL,
    92.5 * sL,
    97.0 * sL,
    100.5 * sL,
    verandaBreakZ,
  ];
  aftGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(
        hs,
        poopWallStations,
        (z) => hs.sparSideY(z) + 0.28 * sD,
        (z) => hs.poopSideY(z),
        3,
        0.04 * sB,
        false,
      ),
      m.lightBeige,
    ),
  );
  // Poop forward bulkhead at z = poopBreakZ + wing stairways from Spar Deck + forward poop bulwark & Bunker Hatch:
  const poopFwdSparY = hs.sparSideY(poopBreakZ);
  const poopFwdTopY = hs.poopSideY(poopBreakZ);
  const poopFwdW = (hs.deckHalfBreadth(poopBreakZ) - 0.12 * sB) * 2;
  aftGroup.add(
    box(poopFwdW, poopFwdTopY - poopFwdSparY, 0.34, m.lightBeige, 0, poopFwdSparY, poopBreakZ + 0.17),
  );
  for (const side of [-1, 1] as const) {
    // Wing stairway climbing from Spar Deck up to Poop Deck (After Cabin Details forward view):
    const sx = side * (halfB - 1.45 * sB);
    aftGroup.add(
      strut(
        new THREE.Vector3(sx, poopFwdSparY + 0.15, poopBreakZ - 1.9 * sL),
        new THREE.Vector3(sx, poopFwdTopY, poopBreakZ + 0.25 * sL),
        0.14,
        0.14,
        m.darkSteel,
        6,
      ),
    );
  }

  // Poop / Boat Deck gray deck surface (poopBreakZ .. halfL) & Fantail floor deck at spar level (+102.0 .. +halfL):
  const allPoopStations = [
    ...poopWallStations,
    104.5 * sL,
    106.5 * sL,
    108.2 * sL,
    109.6 * sL,
    110.5 * sL,
    halfL,
  ];
  const fantailStations = [101.8 * sL, 104.0 * sL, 106.2 * sL, 108.0 * sL, 109.5 * sL, 110.5 * sL, halfL];
  aftGroup.add(
    // Boat deck overhead fascia band wrapping all the way around the cruiser stern (1971 4_of_4 & MacArthur Lock!):
    new THREE.Mesh(
      buildHullBandGeometry(
        hs,
        allPoopStations,
        (z) => hs.poopSideY(z) - 0.42 * sD,
        (z) => hs.poopSideY(z) + 0.08 * sD,
        1,
        0.02 * sB,
        false,
      ),
      m.lightBeige,
    ),
    new THREE.Mesh(buildCamberedDeckGeometry(hs, allPoopStations, hs.poopSideY, 0.12 * sB, 8), m.cabinDeckGray),
    // Shaded open fantail promenade deck floor + maroon stern bulwark lip:
    new THREE.Mesh(
      buildCamberedDeckGeometry(hs, fantailStations, (z) => hs.sparSideY(z) + 0.28 * sD, 0.18 * sB, 7),
      m.cabinDeckGray,
    ),
    buildDeckEdgeBulwark(
      hs,
      fantailStations,
      (z) => hs.sparSideY(z) + 0.28 * sD,
      () => 0.42 * sD,
      0.03,
      0.22 * sB,
      m.hullRedBrown,
    ),
  );

  // 6 White/Light-Beige Fantail Veranda Stanchion Pillars around the cruiser stern + inner curved cabin wall & stern winch
  // (directly verified from 1971 4_of_4, MacArthur Lock stern photo, and After Cabin Details!):
  const pillarAnglesDeg = [-64, -39, -13, 13, 39, 64];
  for (const deg of pillarAnglesDeg) {
    const rad = (deg * Math.PI) / 180;
    // Parameterize along cruiser-stern perimeter between verandaBreakZ (+102.6 m) and stern tip (+111.05 m):
    const pz = lerp(halfL - 0.18 * sL, verandaBreakZ + 0.7 * sL, Math.pow(Math.abs(deg) / 76, 1.55));
    const pyBot = hs.sparSideY(pz) + 0.65 * sD;
    const pyTop = hs.poopSideY(pz) - 0.38 * sD;
    const px = Math.sign(rad) * Math.max(0, hs.deckHalfBreadth(pz) - 0.16 * sB);
    aftGroup.add(
      strut(new THREE.Vector3(px, pyBot, pz), new THREE.Vector3(px, pyTop, pz), 0.13 * sB, 0.12 * sB, m.lightBeige, 8),
    );
  }
  // Recessed inner aft cabin wall inside the covered fantail veranda + stern mooring winch ("WINCH" on After Cabin Details):
  const innerVerandaY0 = hs.sparSideY(103.0 * sL) + 0.28 * sD;
  const innerVerandaH = hs.poopSideY(103.0 * sL) - innerVerandaY0;
  aftGroup.add(
    box(9.8 * sB, innerVerandaH, 2.2 * sL, m.lightBeige, 0, innerVerandaY0, 103.2 * sL),
    box(1.95 * sB, 0.92 * sD, 1.35 * sL, m.darkSteel, 0, innerVerandaY0 + 0.08, 106.4 * sL),
  );

  // Poop Side Portholes (13 per side grouped in pairs per After Cabin Details!) + "EDMUND FITZGERALD" side lettering + Lifebuoys:
  const poopSidePortsZ = [73.8, 75.1, 77.4, 79.8, 81.0, 83.6, 84.8, 87.4, 88.6, 91.2, 93.8, 95.0, 98.4, 99.6];
  const poopPorts: PortholeLoc[] = [];
  for (const side of [-1, 1] as const) {
    for (const zf of poopSidePortsZ) {
      const z = zf * sL;
      const y = hs.poopSideY(z) - 1.18 * sD;
      const x = hs.halfBreadthAt(z, y) - 0.02 * sB;
      const dx = hs.halfBreadthAt(z + 0.6, y) - hs.halfBreadthAt(z - 0.6, y);
      poopPorts.push({ x: side * x, y, z, yaw: side * Math.atan2(dx, 1.2) });
    }
    if (m.beigeStreakDecal) {
      aftGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          poopBreakZ + 0.4 * sL,
          verandaBreakZ - 0.1 * sL,
          (z) => hs.sparSideY(z) + 0.34 * sD,
          (z) => hs.poopSideY(z) - 0.04 * sD,
          -0.024,
          m.beigeStreakDecal,
          14,
          2,
        ),
      );
    }
    if (blackNameMat) {
      const z0 = 75.0 * sL;
      const z1 = 86.2 * sL;
      const ym = hs.poopSideY(80.6 * sL) - 1.92 * sD;
      aftGroup.add(buildHullConformedDecal(hs, side, z0, z1, ym - 0.42 * sD, ym + 0.42 * sD, -0.01, blackNameMat, 8));
    }
    for (const bz of [71.2, 96.6]) {
      const buoy = buildFitzLifebuoy(m.safetyOrange, m.starWhite);
      const by = hs.poopSideY(bz * sL) - 1.25 * sD;
      buoy.position.set(side * (hs.halfBreadthAt(bz * sL, by) + 0.04), by, bz * sL);
      aftGroup.add(buoy);
    }
  }
  addInstancedPortholes(poopPorts, 0.21 * sD, m.glassDark, m.darkSteel, aftGroup);

  // Forward Poop Deck Dodger Bulwark (z = poopBreakZ .. +73.8 m) + Athwartships Bunker Hatch ("COAL HATCH" on Deck Plan):
  const poopDodgerZ = [poopBreakZ, 69.5 * sL, 71.8 * sL, 73.8 * sL];
  aftGroup.add(
    buildDeckEdgeBulwark(hs, poopDodgerZ, hs.poopSideY, () => 0.98 * sD, 0.08 * sB, 0.20 * sB, m.lightBeige),
    box(poopFwdW - 3.6 * sB, 0.98 * sD, 0.20 * sL, m.lightBeige, 0, poopFwdTopY, poopBreakZ + 0.18),
  );
  // Large forward fascia nameboard "EDMUND FITZGERALD" facing forward over the hatches (prominent in 1971 3_of_4 & After Cabin Details!):
  if (blackNameMat) {
    const fwdAftName = new THREE.Mesh(new THREE.PlaneGeometry(11.8 * sB, 0.88 * sD), blackNameMat);
    fwdAftName.position.set(0, poopFwdTopY + 0.48 * sD, poopBreakZ + 0.04);
    fwdAftName.rotation.y = Math.PI;
    aftGroup.add(fwdAftName);
  }
  // Athwartships bunker hatch trunk at z = +70.6 m ("COAL HATCH" on GLMI Deck Plan):
  const bunkY = hs.poopSideY(70.6 * sL) + 0.22 * sD;
  aftGroup.add(box(13.2 * sB, 0.58 * sD, 2.85 * sL, m.columbiaBrown, 0, bunkY, 70.6 * sL));

  // 5c. Upper After Deckhouse on Boat Deck (z = +73.8 m .. +101.8 m, width = 14.0 m / 46 ft):
  const uHouseZ0 = 73.8 * sL;
  const uHouseZ1 = 101.8 * sL;
  const uHouseL = uHouseZ1 - uHouseZ0;
  const uHouseMidZ = 0.5 * (uHouseZ0 + uHouseZ1);
  const uHouseHalfW = 7.0 * sB;
  const uHouseY0 = hs.poopSideY(86.0 * sL) + 0.10 * sD;
  const uHouseH = 2.68 * sD;

  aftGroup.add(
    box(uHouseHalfW * 2, uHouseH, uHouseL, m.lightBeige, 0, uHouseY0, uHouseMidZ),
    // Overhanging After Deckhouse Roof cornice + Gray/Brown roof deck ("COLOR SCHEME: BROWN — AFTER DECKHOUSE ROOF & EQUIPMENT"):
    box(uHouseHalfW * 2 + 0.82 * sB, 0.20 * sD, uHouseL + 0.85 * sL, m.lightBeige, 0, uHouseY0 + uHouseH, uHouseMidZ),
    box(uHouseHalfW * 2 + 0.72 * sB, 0.07 * sD, uHouseL + 0.75 * sL, m.columbiaBrown, 0, uHouseY0 + uHouseH + 0.20 * sD, uHouseMidZ),
  );
  // 4 Forward portholes on Upper After Deckhouse facing forward (1971 3_of_4 & After Cabin Details forward elevation!):
  const uFwdPorts: PortholeLoc[] = [-4.6, -2.0, 2.0, 4.6].map((px) => ({
    x: px * sB,
    y: uHouseY0 + 1.56 * sD,
    z: uHouseZ0 - 0.02,
    yaw: Math.PI / 2,
  }));
  addInstancedPortholes(uFwdPorts, 0.22 * sD, m.glassDark, m.darkSteel, aftGroup);

  // Side engine-room intake louvers (forward bay), cabin windows & doors, and 6 tall aft lounge windows (1971 4_of_4!):
  for (const side of [-1, 1] as const) {
    // Engine-room air intake louver grille at z = +76.4 m (After Cabin Details side view):
    aftGroup.add(box(0.08, 1.15 * sD, 2.1 * sL, m.darkSteel, side * (uHouseHalfW + 0.02), uHouseY0 + 1.1 * sD, 76.4 * sL));
    // Cabin doors at z = +86.5 m and +94.8 m:
    for (const dz of [86.5, 94.8]) {
      aftGroup.add(box(0.08, 1.95 * sD, 0.88 * sL, m.darkSteel, side * (uHouseHalfW + 0.02), uHouseY0 + 0.18 * sD, dz * sL));
    }
    // Multi-pane cabin windows along sides:
    for (const wz of [81.6, 83.4, 89.2, 91.0, 92.8, 97.4, 99.4]) {
      aftGroup.add(box(0.08, 0.88 * sD, 0.82 * sL, m.glassDark, side * (uHouseHalfW + 0.02), uHouseY0 + 1.25 * sD, wz * sL));
    }
  }
  // 6 tall multi-pane lounge/dining windows across the aft face of the Upper After Deckhouse (1971 4_of_4 close-up!):
  for (const wx of [-5.2, -3.5, -1.8, 1.8, 3.5, 5.2]) {
    aftGroup.add(box(1.05 * sB, 1.08 * sD, 0.08, m.glassDark, wx * sB, uHouseY0 + 1.12 * sD, uHouseZ1 + 0.02));
  }
  aftGroup.add(box(0.92 * sB, 1.96 * sD, 0.08, m.darkSteel, 0, uHouseY0 + 0.18 * sD, uHouseZ1 + 0.02));

  // Black 3-Rail Open Pipe Railings around the Boat Deck perimeter & around the After Deckhouse Roof
  // ("COLOR SCHEME: BLACK — MASTS, CABIN RAILINGS, RUDDER, BOOTS" & 1971 4_of_4 / MacArthur Lock!):
  const boatRailPts: THREE.Vector3[] = [];
  const boatRailSegs = 26;
  for (let i = 0; i <= boatRailSegs; i++) {
    // Run from starboard z = +73.8 m around cruiser stern to port z = +73.8 m:
    const a = (i / boatRailSegs) * Math.PI - Math.PI / 2; // -pi/2 (stbd) -> 0 (stern) -> +pi/2 (port)
    const z = lerp(73.8 * sL, halfL - 0.16 * sL, Math.cos(a));
    const side = a < 0 ? 1 : -1;
    const x = i === boatRailSegs / 2 ? 0 : side * Math.max(0, hs.deckHalfBreadth(z) - 0.16 * sB);
    const y = hs.poopSideY(z);
    boatRailPts.push(new THREE.Vector3(x, y, z));
    aftGroup.add(box(0.055, 1.04 * sD, 0.055, m.black, x, y, z));
  }
  for (let i = 0; i < boatRailPts.length - 1; i++) {
    for (const rh of [0.35, 0.70, 1.04]) {
      const p0 = boatRailPts[i]!.clone().add(new THREE.Vector3(0, rh * sD, 0));
      const p1 = boatRailPts[i + 1]!.clone().add(new THREE.Vector3(0, rh * sD, 0));
      aftGroup.add(strut(p0, p1, 0.026, 0.026, m.black, 5));
    }
  }
  // After Deckhouse Roof Black Pipe Railings:
  const roofY = uHouseY0 + uHouseH + 0.27 * sD;
  const rHW = uHouseHalfW + 0.28 * sB;
  const rZ0 = uHouseZ0 - 0.30 * sL;
  const rZ1 = uHouseZ1 + 0.30 * sL;
  for (const side of [-1, 1] as const) {
    for (let k = 0; k <= 8; k++) {
      aftGroup.add(box(0.05, 0.98 * sD, 0.05, m.black, side * rHW, roofY, lerp(rZ0, rZ1, k / 8)));
    }
    for (const rh of [0.48, 0.96]) {
      aftGroup.add(box(0.04, 0.04, rZ1 - rZ0, m.black, side * rHW, roofY + rh * sD, uHouseMidZ));
    }
  }
  for (const ez of [rZ0, rZ1]) {
    for (let k = -3; k <= 3; k++) {
      aftGroup.add(box(0.05, 0.98 * sD, 0.05, m.black, (k / 3) * rHW, roofY, ez));
    }
    for (const rh of [0.48, 0.96]) {
      aftGroup.add(box(rHW * 2, 0.04, 0.04, m.black, 0, roofY + rh * sD, ez));
    }
  }

  // Angled Stern Ensign Flagstaff & Taffrail Stern Light Post + Two Spare Propeller Blades on Aft Boat Deck
  // (labeled "SPARE PROPELLER BLADES" on GLMI Deck Plan at x = 63 px -> z = +103.8 m!):
  const sternRailY = hs.poopSideY(halfL - 0.25 * sL);
  const sternZAnchor = halfL - 0.25 * sL;
  aftGroup.add(
    strut(
      new THREE.Vector3(0, sternRailY, sternZAnchor),
      new THREE.Vector3(0, sternRailY + 3.6 * sD, sternZAnchor + 1.05 * sL),
      0.045,
      0.03,
      m.black,
      6,
    ),
  );
  for (const side of [-1, 1] as const) {
    const blade = new THREE.Mesh(new THREE.SphereGeometry(0.95 * sB, 10, 8), m.bronze);
    blade.scale.set(0.52, 0.11, 1.18);
    blade.rotation.y = side * 0.42;
    blade.position.set(side * 3.1 * sB, hs.poopSideY(104.2 * sL) + 0.34 * sD, 104.2 * sL);
    aftGroup.add(blade);
  }

  // 5d. Port & Starboard 24-ft 50-Person Steel Lifeboats on Curved Black J-Arm Overhead Gravity Davits
  //     (verified from Valley Camp preserved Lifeboat No. 2, 1971 3_of_4 & 4_of_4, and GLMI Deck Plan):
  const boatZ = 78.2 * sL;
  const boatX = 9.05 * sB;
  const boatBaseY = hs.poopSideY(boatZ);
  const boatLen = 7.32 * sL; // 24 ft
  for (const side of [-1, 1] as const) {
    // Double-ended two-tone lifeboat (maroon lower hull + light-beige upper strake + dark weather cover):
    const boatGrp = new THREE.Group();
    boatGrp.position.set(side * boatX, boatBaseY + 1.55 * sD, boatZ);

    const lowerHull = new THREE.Mesh(new THREE.CapsuleGeometry(0.76 * sB, boatLen * 0.56, 6, 14), m.hullRedBrown);
    lowerHull.rotation.x = Math.PI / 2;
    lowerHull.scale.set(1.0, 0.62, 1.0);
    const upperStrake = new THREE.Mesh(new THREE.CapsuleGeometry(0.79 * sB, boatLen * 0.58, 6, 14), m.lightBeige);
    upperStrake.rotation.x = Math.PI / 2;
    upperStrake.scale.set(1.0, 0.38, 1.0);
    upperStrake.position.y = 0.24 * sD;
    const cover = new THREE.Mesh(new THREE.CapsuleGeometry(0.74 * sB, boatLen * 0.56, 5, 12), m.columbiaBrown);
    cover.rotation.x = Math.PI / 2;
    cover.scale.set(0.95, 0.20, 0.98);
    cover.position.y = 0.44 * sD;
    boatGrp.add(lowerHull, upperStrake, cover);
    aftGroup.add(boatGrp);

    // Pair of tall curved black J-arm overhead-track gravity davits (prominent in 1971 4_of_4 & 3_of_4!):
    for (const dzOff of [-boatLen * 0.36, boatLen * 0.36]) {
      const dz = boatZ + dzOff;
      const xIn = side * (uHouseHalfW + 0.35 * sB);
      const xMid = side * (boatX - 0.15 * sB);
      const xOut = side * (boatX + 0.65 * sB);
      const pFoot = new THREE.Vector3(xIn, boatBaseY, dz);
      const pKnee = new THREE.Vector3(xMid, boatBaseY + 2.55 * sD, dz);
      const pHead = new THREE.Vector3(xOut, boatBaseY + 2.85 * sD, dz);
      const pTip = new THREE.Vector3(xOut, boatBaseY + 2.35 * sD, dz);
      aftGroup.add(
        strut(pFoot, pKnee, 0.11, 0.10, m.black, 6),
        strut(pKnee, pHead, 0.10, 0.09, m.black, 6),
        strut(pHead, pTip, 0.08, 0.07, m.black, 6),
        // Outboard brace leg to Boat Deck edge:
        strut(new THREE.Vector3(side * (boatX + 0.35 * sB), boatBaseY, dz), pKnee, 0.08, 0.07, m.black, 6),
      );
    }
  }
  // Aft 25-person inflatable liferaft in cradle (NTSB p. 24: one 25-person liferaft located aft):
  const aftRaft = new THREE.Mesh(new THREE.CapsuleGeometry(0.46 * sD, 1.15 * sB, 6, 12), m.lightBeige);
  aftRaft.rotation.z = Math.PI / 2;
  aftRaft.position.set(-8.7 * sB, boatBaseY + 0.65 * sD, 85.2 * sL);
  aftGroup.add(aftRaft);

  // 5e. Tall Raked Black Aft Mast Stepped AHEAD of the Stack (Outboard Profile x = 163 px -> z = +74.2 m, 1971 3_of_4 & 4_of_4!):
  const aftMastZ = 74.3 * sL;
  const aftMastH = 12.2 * sD;
  const aftMastRakeZ = 1.05 * sL;
  const aftMastFoot = new THREE.Vector3(0, roofY, aftMastZ);
  const aftMastTop = new THREE.Vector3(0, roofY + aftMastH, aftMastZ + aftMastRakeZ);
  const aftMastLightPt = aftMastFoot.clone().lerp(aftMastTop, 0.88);
  aftGroup.add(
    strut(aftMastFoot, aftMastTop, 0.17 * sB, 0.08 * sB, m.black, 10),
    // Crosstree / aft range-light hoop platform near masthead (visible in 1971 4_of_4 & 3_of_4!):
    box(1.45 * sB, 0.07, 0.07, m.black, 0, aftMastLightPt.y, aftMastLightPt.z),
    box(0.68 * sB, 0.06, 0.58 * sL, m.black, 0, aftMastLightPt.y - 0.45 * sD, aftMastLightPt.z),
  );
  // Mast stays forward to poop breastwork and outboard to roof corners:
  const stayAnchor = aftMastFoot.clone().lerp(aftMastTop, 0.80);
  const aftStays: Array<THREE.Vector3> = [
    new THREE.Vector3(0, poopFwdTopY + 0.95 * sD, poopBreakZ + 0.25 * sL),
    new THREE.Vector3(-rHW, roofY, uHouseZ0),
    new THREE.Vector3(rHW, roofY, uHouseZ0),
    new THREE.Vector3(-rHW, roofY, 84.5 * sL),
    new THREE.Vector3(rHW, roofY, 84.5 * sL),
  ];
  for (const st of aftStays) {
    aftGroup.add(strut(st, stayAnchor, 0.018, 0.018, m.wireRope, 4));
  }

  // 5f. Streamlined Oval Raked Smokestack with Twin Side-by-Side Hooded Boiler Uptakes & 3D Columbia Star + "C"
  //     (verified directly from 1971 4_of_4, 1971 3_of_4, GLEW Hull 301 Profile, GLMI Deck Plan & Color Scheme!):
  const funnel = new THREE.Group();
  funnel.name = 'ColumbiaFunnel';
  const stackZ = 79.2 * sL;
  funnel.position.set(0, roofY, stackZ);
  funnel.rotation.x = 0.095; // ~5.5 deg aft rake

  // Elliptical streamlined casing: 6.25 m fore-and-aft (scaleZ = 1.52) x 4.10 m athwartships (radiusX = 2.05 m), height 6.85 m:
  const stkRx = 2.05 * sB;
  const stkScaleZ = 1.52 * (sL / sB);
  const stkH = 6.85 * sD;
  const hLow = stkH * 0.33; // Dark Columbia Brown lower band
  const hMid = stkH * 0.38; // Wide Columbia Yellow-Gold center band
  const hTop = stkH * 0.29; // Dark Columbia Brown / Black upper band

  const mkStackSeg = (
    rBot: number,
    rTop: number,
    h: number,
    y0: number,
    mat: THREE.Material,
    totalH: number,
  ): THREE.Mesh => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, 32);
    const uv = geo.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 2.0, (y0 + uv.getY(i) * h) / totalH);
    }
    uv.needsUpdate = true;
    const seg = new THREE.Mesh(geo, mat);
    seg.scale.set(1, 1, stkScaleZ);
    seg.position.y = y0 + h * 0.5;
    return seg;
  };

  funnel.add(
    mkStackSeg(stkRx * 1.02, stkRx * 0.99, hLow, 0, m.stackBrown, stkH),
    mkStackSeg(stkRx * 0.99, stkRx * 0.96, hMid, hLow, m.stackYellow, stkH),
    mkStackSeg(stkRx * 0.96, stkRx * 0.93, hTop, hLow + hMid, m.stackTopBlack, stkH),
  );
  // Top casing deck plate + TWIN SIDE-BY-SIDE (port & starboard) domed/hooded black boiler exhaust uptakes
  // (clearly photographed in 1971 4_of_4 stern view & drawn on GLMI Deck Plan / After Cabin Details!):
  const topCapGeo = new THREE.CylinderGeometry(stkRx * 0.92, stkRx * 0.93, 0.14 * sD, 32);
  const topCapUv = topCapGeo.getAttribute('uv');
  for (let i = 0; i < topCapUv.count; i++) {
    topCapUv.setXY(i, topCapUv.getX(i) * 2.0, 0.96);
  }
  topCapUv.needsUpdate = true;
  const topCap = new THREE.Mesh(topCapGeo, m.stackTopBlack);
  topCap.scale.set(1, 1, stkScaleZ);
  topCap.position.y = stkH;
  funnel.add(topCap);

  for (const side of [-1, 1] as const) {
    const uptake = new THREE.Mesh(new THREE.CylinderGeometry(0.74 * sB, 0.80 * sB, 0.72 * sD, 20), m.black);
    uptake.scale.set(1.0, 1.0, 1.35);
    uptake.position.set(side * 0.86 * sB, stkH + 0.30 * sD, 0.12 * sL);
    const hood = new THREE.Mesh(new THREE.SphereGeometry(0.76 * sB, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.48), m.black);
    hood.scale.set(1.0, 0.52, 1.35);
    hood.position.set(side * 0.86 * sB, stkH + 0.58 * sD, 0.12 * sL);
    funnel.add(uptake, hood);
  }

  // Forward centerline steam whistle & pipe on front of stack (1971 3_of_4):
  const whistleFwdZ = -(stkRx * stkScaleZ + 0.14 * sL);
  funnel.add(
    strut(
      new THREE.Vector3(0, 0.4 * sD, whistleFwdZ),
      new THREE.Vector3(0, hLow + hMid * 0.78, whistleFwdZ + 0.08 * sL),
      0.065,
      0.055,
      m.silver,
      8,
    ),
  );
  const whistleOrigin = new THREE.Vector3(0, roofY + hLow + hMid * 0.78, stackZ + whistleFwdZ + 0.4 * sL);

  // Port & Starboard 3D relief Crimson-Red 5-Pointed Star + White "C" centered on the yellow stack band:
  for (const side of [-1, 1] as const) {
    const emblem = buildColumbiaStarEmblem(1.16 * sD, side, m.starRed, m.starWhite);
    emblem.position.set(side * (stkRx * 0.975), hLow + hMid * 0.5, 0);
    funnel.add(emblem);
  }
  aftGroup.add(funnel);

  // 5g. Dark Columbia Brown After-Deckhouse Roof Equipment (GLMI Deck Plan & 1971 3_of_4 / 4_of_4 photos!):
  // 1) Pair of large hooded/drum engine-room cowl ventilators outboard/abaft the stack (1971 3_of_4 & 4_of_4!):
  for (const side of [-1, 1] as const) {
    const vx = side * 4.55 * sB;
    const vz = 81.8 * sL;
    const ventTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.72 * sB, 0.76 * sB, 1.45 * sD, 16), m.columbiaBrown);
    ventTrunk.position.set(vx, roofY + 0.72 * sD, vz);
    const ventCowl = new THREE.Mesh(new THREE.CylinderGeometry(0.88 * sB, 0.88 * sB, 1.35 * sL, 16), m.columbiaBrown);
    ventCowl.rotation.x = Math.PI / 2;
    ventCowl.position.set(vx, roofY + 1.55 * sD, vz);
    aftGroup.add(ventTrunk, ventCowl);
  }
  // 2) Raised rectangular Engine-Room Skylight / Hatch Trunk + Twin Horizontal Cylindrical Diesel Oil Tanks ("DIESEL OIL TANKS" on Deck Plan):
  aftGroup.add(box(3.4 * sB, 0.92 * sD, 4.4 * sL, m.columbiaBrown, 0, roofY, 88.2 * sL));
  for (const side of [-1, 1] as const) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.58 * sD, 0.58 * sD, 3.8 * sL, 14), m.columbiaBrown);
    tank.rotation.x = Math.PI / 2;
    tank.position.set(side * 3.8 * sB, roofY + 0.68 * sD, 87.8 * sL);
    aftGroup.add(
      tank,
      box(0.85 * sB, 0.35 * sD, 3.4 * sL, m.columbiaBrown, side * 3.8 * sB, roofY, 87.8 * sL),
    );
    // Smaller brown mushroom vents forward & aft on roof (labeled "VENTS" on GLMI Deck Plan):
    for (const mz of [75.8, 94.6]) {
      const mp = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * sB, 0.26 * sB, 1.15 * sD, 10), m.columbiaBrown);
      mp.position.set(side * 4.2 * sB, roofY + 0.57 * sD, mz * sL);
      aftGroup.add(mp);
    }
    // Port & Starboard TV / Radio dipole antenna masts on aft roof corners (clearly visible in 1971 4_of_4 & 3_of_4!):
    const antX = side * 5.8 * sB;
    const antZ = 98.5 * sL;
    aftGroup.add(
      strut(new THREE.Vector3(antX, roofY, antZ), new THREE.Vector3(antX, roofY + 4.2 * sD, antZ), 0.035, 0.025, m.silver, 6),
      box(2.1 * sB, 0.035, 0.035, m.silver, antX, roofY + 4.15 * sD, antZ),
      box(1.3 * sB, 0.03, 0.03, m.silver, antX, roofY + 4.15 * sD, antZ - 0.45 * sL),
    );
  }

  // ===========================================================================
  // 6. STERNFRAME SHOE, 4-BLADED 19.5-FT PROPELLER & BALANCED STREAMLINED RUDDER
  // ===========================================================================
  // Measured directly from Outboard Profile (x = 46..56 px -> z = +101.5..108.6 m) & NTSB Fig. 8:
  const propZ = 105.4 * sL;
  const rudderPivotZ = 107.4 * sL;
  const propShaftY = -T + 3.25 * sD;

  // Lower sternframe rudder-skeg sole piece & shaft bossing:
  aftGroup.add(
    box(0.54 * sB, 0.42 * sD, 4.4 * sL, m.black, 0, -T, 105.5 * sL),
    strut(
      new THREE.Vector3(0, propShaftY, 102.2 * sL),
      new THREE.Vector3(0, propShaftY, propZ - 0.35 * sL),
      0.56 * sD,
      0.46 * sD,
      m.bottomDark,
      14,
    ),
  );

  // 4-bladed manganese-bronze propeller (5.95 m / 19.5 ft diameter, edmund-fitzgerald.json & NTSB Fig. 8):
  const propeller = new THREE.Group();
  propeller.name = 'Propeller';
  propeller.position.set(0, propShaftY, propZ);
  const propR = (FITZGERALD_SPECS.propDiameter * 0.5) * Math.min(sB, sD);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42 * sD, 0.48 * sD, 0.95 * sL, 14), m.bronze);
  hub.rotation.x = Math.PI / 2;
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.42 * sD, 0.62 * sL, 14), m.bronze);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = 0.78 * sL;
  propeller.add(hub, cone);
  for (let b = 0; b < 4; b++) {
    const bladePivot = new THREE.Group();
    bladePivot.rotation.z = (b * Math.PI) / 2;
    const blade = new THREE.Mesh(new THREE.SphereGeometry(propR * 0.52, 10, 8), m.bronze);
    blade.scale.set(0.50, 0.96, 0.11);
    blade.position.y = propR * 0.52;
    blade.rotation.y = 0.42; // pitch angle
    bladePivot.add(blade);
    propeller.add(bladePivot);
  }
  aftGroup.add(propeller);

  // Balanced streamlined black rudder (span = 6.2 m, area = 22.0 m^2 -> chord = 3.55 m):
  const rudSpan = 6.2 * sD;
  const rudChord = 3.55 * sL;
  const rudderPivot = new THREE.Group();
  rudderPivot.name = 'BalancedRudder';
  rudderPivot.position.set(0, -T + 0.42 * sD + rudSpan * 0.5, rudderPivotZ);
  // Streamlined airfoil cross-section extruded along rudder span:
  const airfoil = new THREE.Shape();
  const cFwd = -rudChord * 0.26; // balanced leading portion forward of stock
  const cAft = rudChord * 0.74;
  const halfT = 0.24 * sB;
  airfoil.moveTo(0, -cFwd);
  airfoil.quadraticCurveTo(halfT, -cFwd * 0.2, halfT * 0.75, cAft * 0.35);
  airfoil.lineTo(0.03, cAft);
  airfoil.lineTo(-0.03, cAft);
  airfoil.lineTo(-halfT * 0.75, cAft * 0.35);
  airfoil.quadraticCurveTo(-halfT, -cFwd * 0.2, 0, -cFwd);
  airfoil.closePath();
  const rudGeo = new THREE.ExtrudeGeometry(airfoil, { depth: rudSpan, bevelEnabled: false });
  rudGeo.rotateX(-Math.PI / 2); // shape +y -> -z, so flip Z to point trailing edge +Z (aft):
  rudGeo.scale(1, 1, -1);
  // Flip winding after negative Z scale:
  const rIdx = rudGeo.getIndex();
  if (rIdx) {
    const arr = rIdx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1]!;
      arr[i + 1] = arr[i + 2]!;
      arr[i + 2] = tmp;
    }
  }
  rudGeo.translate(0, -rudSpan * 0.5, 0);
  rudGeo.computeVertexNormals();
  const rudderBlade = new THREE.Mesh(rudGeo, m.black);
  const rudderStock = new THREE.Mesh(new THREE.CylinderGeometry(0.18 * sB, 0.18 * sB, rudSpan + 1.4 * sD, 10), m.black);
  rudderStock.position.y = 0.5 * sD;
  rudderPivot.add(rudderBlade, rudderStock);
  aftGroup.add(rudderPivot);

  // ===========================================================================
  // 7. SHADOW FLAGS, BRIDGE EYE, EQUIPMENT ANCHORS & DISPOSE
  // ===========================================================================
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = castShadow;
      obj.receiveShadow = receiveShadow;
    }
  });

  // Bridge eye cleanly centered in front of the curved pilothouse windows under the sunvisor:
  const bridgeEye = new THREE.Vector3(
    0,
    phY + phSillH + phGlassH * 0.52,
    phZFront - 0.65 * sL,
  );

  const equipment: EdmundFitzgeraldEquipmentAnchors = {
    sideSpanM: sideLightSpan,
    sideY: sideLightY,
    sideZ: sideLightZ,
    mastForeY,
    mastForeZ,
    mastAftY: aftMastLightPt.y,
    mastAftZ: aftMastLightPt.z,
    sternY: sternRailY + 1.25 * sD,
    sternZ: sternZAnchor + 0.15 * sL,
    searchlightOrigin,
    whistleOrigin,
  };

  const setWeathering = (level = 0.68): void => {
    const w = clamp(level, 0, 1);
    const hullNormS = 0.24 + w * 0.42;
    m.hullRedBrown.normalScale.set(hullNormS, hullNormS);
    m.hullRedBrown.roughness = lerp(0.54, 0.86, w);
    m.bottomDark.normalScale.set(hullNormS * 0.78, hullNormS * 0.78);
    m.bottomDark.roughness = lerp(0.64, 0.90, w);

    const bootNormS = 0.14 + w * 0.22;
    m.bootBlack.normalScale.set(bootNormS, bootNormS);
    m.bootBlack.roughness = lerp(0.48, 0.76, w);

    const deckNormS = 0.22 + w * 0.36;
    m.sparRustRed.normalScale.set(deckNormS, deckNormS);
    m.sparRustRed.roughness = lerp(0.68, 0.96, w);
    m.cabinDeckGray.normalScale.set(deckNormS * 0.82, deckNormS * 0.82);
    m.cabinDeckGray.roughness = lerp(0.70, 0.94, w);
    m.columbiaBrown.normalScale.set(deckNormS * 0.70, deckNormS * 0.70);
    m.columbiaBrown.roughness = lerp(0.52, 0.78, w);

    const coamNormS = 0.20 + w * 0.36;
    m.hatchCoaming.normalScale.set(coamNormS, coamNormS);
    m.hatchCoaming.roughness = lerp(0.58, 0.88, w);

    const cabNormS = 0.14 + w * 0.20;
    m.lightBeige.normalScale.set(cabNormS, cabNormS);
    m.lightBeige.roughness = lerp(0.44, 0.64, w);
    m.darkSteel.normalScale.set(cabNormS * 0.9, cabNormS * 0.9);
    m.darkSteel.roughness = lerp(0.46, 0.66, w);

    const stkNormS = 0.18 + w * 0.26;
    m.stackBrown.normalScale.set(stkNormS, stkNormS);
    m.stackBrown.roughness = lerp(0.46, 0.68, w);
    m.stackYellow.normalScale.set(stkNormS, stkNormS);
    m.stackYellow.roughness = lerp(0.42, 0.62, w);
    m.stackTopBlack.normalScale.set(stkNormS * 1.05, stkNormS * 1.05);
    m.stackTopBlack.roughness = lerp(0.48, 0.78, w);

    if (m.bowAnchorRustDecal) {
      m.bowAnchorRustDecal.opacity = w * 0.85;
      m.bowAnchorRustDecal.visible = w > 0.01;
    }
    if (m.sternAnchorWashDecal) {
      m.sternAnchorWashDecal.opacity = w * 0.82;
      m.sternAnchorWashDecal.visible = w > 0.01;
    }
    if (m.hullWeatherBeltDecal) {
      m.hullWeatherBeltDecal.opacity = w * 0.72;
      m.hullWeatherBeltDecal.visible = w > 0.01;
    }
    if (m.beigeStreakDecal) {
      m.beigeStreakDecal.opacity = w * 0.38;
      m.beigeStreakDecal.visible = w > 0.01;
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

  const parts: EdmundFitzgeraldParts = {
    specs: FITZGERALD_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders: [rudderPivot],
    propeller,
    radarScanner,
    auxRadarScanner,
    hatchCrane,
    funnel,
    equipment,
    setWeathering,
    dispose,
  };

  root.userData.edmundFitzgerald = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildEdmundFitzgeraldMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createEdmundFitzgerald({
    length,
    beam,
    depth,
    draft,
    hatchCount: vis.hatchCount ?? 21,
    weathering: 0.68,
    colors: {
      ...(vis.hullColor ? { hullRedBrown: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomDark: vis.bottomColor } : {}),
      ...(vis.deckColor ? { sparRustRed: vis.deckColor } : {}),
      ...(vis.houseColor ? { lightBeige: vis.houseColor } : {}),
      ...(vis.stackColor ? { stackYellow: vis.stackColor } : {}),
    },
  });

  const parts = group.userData.edmundFitzgerald as EdmundFitzgeraldParts;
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

export default createEdmundFitzgerald;
