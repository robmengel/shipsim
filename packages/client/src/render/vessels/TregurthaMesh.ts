// Procedural Three.js 3D model of the Great Lakes thousand-footer M/V Paul R. Tregurtha
// (built 1981 by American Ship Building Co., Lorain, OH, as William J. De Lancey;
// flagship of The Interlake Steamship Company, "Queen of the Lakes").
//
// Modeled directly from 22 Wikimedia Commons reference photographs:
//   - Principal hull & layup stern underside (01_main.jpg, 21_treg_miner.jpg)
//   - Flared forecastle bulwark, knuckle seam, bow lettering, thruster emblem,
//     recessed anchor pockets, Interlake mast band & rub-strakes (02_detroit_01.jpg,
//     03_detroit_02.jpg, 04_canal_1.jpg, 08_soo.jpg, 20_freighters_soo.jpg, 22_leaves_port.jpg)
//   - Centerline loop-belt elevator turret, 260-ft upward-angled boom, white gantry crane,
//     and orange-over-white enclosed lifeboats (05_canal_2.jpg, 07_boom.jpg, 09_tight_fit.jpg,
//     15_alongside.jpg, 17_duluth2014.jpg, 19_freed.jpg)
//   - Flat transom stern, centerline anchor channel, twin side-by-side black/orange funnels,
//     aft deckhouse staircases, and twin derrick stanchions (06_canal_3.jpg, 11_outbound.jpg,
//     18_delivery.jpg)
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 308.91 m (1,013.5 ft) LOA on design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Strictly split at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

const FT = 0.3048;

export const TREGURTHA_SPECS = {
  loa: 308.91, // 1,013.5 ft
  beam: 32.0, // 105.0 ft
  depth: 17.07, // 56.0 ft moulded depth
  draft: 7.62, // 25.0 ft connecting-channel draft datum
  sparY: 17.07 - 7.62, // 9.45 m spar deck above waterline
  keelY: -7.62, // -7.62 m baseline
  bilgeRadius: 2.6, // 8.5 ft bilge turn radius
  hatchCount: 36, // 36 one-piece hatch covers across 5 cargo holds
  boomLength: 260 * FT, // 79.25 m stern-mounted self-unloading boom
  propDiameter: 5.33, // 17.5 ft twin 4-bladed controllable-pitch propellers
  fcTopHeight: 3.25, // forecastle bulwark height above sparY at aft break
  fcSheerAtStem: 0.55, // extra sheer rise toward stem
  fcFlareMax: 0.9, // outward flare at stem top above knuckle seam
} as const;

export interface TregurthaPalette {
  /** Interlake deep iron-oxide russet brown-maroon hull topsides. */
  hullRedBrown: string;
  /** Brighter brick-red anti-fouling lower hull visible in ballast/winter layup. */
  bottomRed: string;
  /** Dark waterline boot-top scum / mineral band. */
  bootDark: string;
  /** Weathered iron-oxide spar deck plating. */
  deckColor: string;
  /** Slightly lighter oxide maroon hatch covers. */
  hatchRed: string;
  /** Darker industrial maroon for loop-belt elevator turret & stowed boom. */
  boomRed: string;
  /** Working-laker off-white superstructure, pilothouse, crane, mast house. */
  houseWhite: string;
  /** Interlake international orange stack band & mast collar. */
  stackOrange: string;
  /** Jet black funnel casings, uptakes, masts, dark steel hardware. */
  stackBlack: string;
  /** Slate-gray cabin roofs & non-skid walking decks. */
  roofGray: string;
  /** Dark tinted pilothouse & cabin glazing. */
  glassDark: string;
  /** Safety orange enclosed lifeboat canopy & lifebuoys. */
  safetyOrange: string;
  /** Cast bronze propellers. */
  bronze: string;
  /** Galvanized / bare steel trim, radars, crane bogies, winches. */
  steel: string;
}

export interface TregurthaOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  hatchCount?: number;
  /** Fore-half hatch index (0..17, 0 = Hatch #1 forward) where the white travelling hatch crane sits. Default 14. */
  craneHatchIndex?: number;
  /** Optional drive-unit transverse offsets (meters, +X starboard) for twin screws & rudders. */
  driveYOffsets?: number[];
  /** Hull, superstructure & decal weathering intensity in [0, 1]. Default 0.72. */
  weathering?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<TregurthaPalette>;
}

export interface TregurthaEquipmentAnchors {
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

export interface TregurthaParts {
  specs: typeof TREGURTHA_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propellers: THREE.Group[];
  primaryRadar: THREE.Group;
  auxRadar: THREE.Group;
  fwdRadar: THREE.Group;
  hatchCrane: THREE.Group;
  boom: THREE.Group;
  funnels: THREE.Group;
  equipment: TregurthaEquipmentAnchors;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: TregurthaPalette = {
  hullRedBrown: '#7d4b3f',
  bottomRed: '#9d4436',
  bootDark: '#3f2c26',
  deckColor: '#6e382e',
  hatchRed: '#844235',
  boomRed: '#6d392f',
  houseWhite: '#deddd6',
  stackOrange: '#ea641e',
  stackBlack: '#181a1d',
  roofGray: '#9da3a8',
  glassDark: '#1e3040',
  safetyOrange: '#e4581e',
  bronze: '#c79a3f',
  steel: '#7d858c',
};

interface TregHullScaler {
  L: number;
  B: number;
  D: number;
  T: number;
  halfL: number;
  halfB: number;
  sparY: number;
  keelY: number;
  sL: number;
  sB: number;
  sD: number;
  bilgeR: number;
  /** Half-breadth at canonical station z and waterline y (handles blunt spoon bow, flat transom, aft tunnel rise). */
  halfBreadthAt: (z: number, y: number) => number;
  /** Keel elevation y at station z (rises at aft stern tunnel from z=+122 to y=-2.2 at transom). */
  keelYAt: (z: number) => number;
  /** Outward forecastle bulwark flare offset at station z and height y above sparY. */
  fcFlareAt: (z: number, y: number) => number;
  /** Forecastle bulwark top elevation y at station z (for z <= -119.8 * sL). */
  fcTopYAt: (z: number) => number;
  /** Aft edge z of the forecastle bulwark top for a given height y >= sparY. */
  fcAftBreakZ: (y: number) => number;
  /** Outermost hull X offset at (z, y), including flared forecastle bulwark above sparY. */
  outerHalfXAt: (z: number, y: number) => number;
}

interface TregShaderUniforms {
  uWeathering: { value: number };
}

interface TregMaterials {
  hullRedBrown: THREE.MeshStandardMaterial;
  bottomRed: THREE.MeshStandardMaterial;
  bootDark: THREE.MeshStandardMaterial;
  deckColor: THREE.MeshStandardMaterial;
  hatchRed: THREE.MeshStandardMaterial;
  hatchCoaming: THREE.MeshStandardMaterial;
  boomRed: THREE.MeshStandardMaterial;
  houseWhite: THREE.MeshStandardMaterial;
  craneWhite: THREE.MeshStandardMaterial;
  stackOrange: THREE.MeshStandardMaterial;
  stackBlack: THREE.MeshStandardMaterial;
  stackBaseBlack: THREE.MeshStandardMaterial;
  roofGray: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  safetyOrange: THREE.MeshStandardMaterial;
  bronze: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  pocketVoid: THREE.MeshStandardMaterial;
  beltBlack: THREE.MeshStandardMaterial;
  winchRed: THREE.MeshStandardMaterial;
  winchBlue: THREE.MeshStandardMaterial;
  safetyYellow: THREE.MeshStandardMaterial;
  railMaroon: THREE.MeshStandardMaterial;
  railWhite: THREE.MeshStandardMaterial;
  flagBlue: THREE.MeshStandardMaterial;
  flagRed: THREE.MeshStandardMaterial;
  bowAnchorRustDecal: THREE.MeshStandardMaterial | null;
  sternAnchorWashDecal: THREE.MeshStandardMaterial | null;
  hullWeatherBeltDecal: THREE.MeshStandardMaterial | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

// -----------------------------------------------------------------------------
// Hull Geometry Math (Native ShipSim Meters: -Z Bow, +Z Stern, +X Stbd, +Y Up)
// -----------------------------------------------------------------------------

function createHullScaler(L: number, B: number, D: number, T: number): TregHullScaler {
  const sL = L / TREGURTHA_SPECS.loa;
  const sB = B / TREGURTHA_SPECS.beam;
  const sD = D / TREGURTHA_SPECS.depth;
  const halfL = L * 0.5;
  const halfB = B * 0.5;
  const sparY = D - T;
  const keelY = -T;
  const bilgeR = TREGURTHA_SPECS.bilgeRadius * Math.min(sB, sD);

  const bowStartZ = -123.5 * sL; // parallel midbody ends here forward
  const sternStartZ = 134.0 * sL; // parallel midbody ends here aft
  const sternEndHalfB = 14.2 * sB; // wide flat transom half-beam
  const tunnelStartZ = 122.0 * sL; // twin-screw stern tunnel rises aft of here
  const fcTopAftZ = -121.8 * sL; // top corner of raked fashion plate
  const fcBaseAftZ = -119.8 * sL; // deck foot of raked fashion plate

  const keelYAt = (z: number): number => {
    if (z <= tunnelStartZ) {
      // Very slight forefoot lift only in final 2.5 m of stem
      const stemTip = -halfL + 4.0 * sL;
      if (z < stemTip) {
        const u = clamp((stemTip - z) / (4.0 * sL), 0, 1);
        return keelY + 1.15 * sD * u * u;
      }
      return keelY;
    }
    const u = clamp((z - tunnelStartZ) / Math.max(halfL - tunnelStartZ, 1e-4), 0, 1);
    return keelY + (5.42 * sD) * Math.pow(u, 1.55); // rises from -7.62 to ~-2.20 m at transom
  };

  const planformHalfB = (z: number): number => {
    if (z < bowStartZ) {
      const u = clamp((bowStartZ - z) / Math.max(bowStartZ + halfL, 1e-4), 0, 1);
      // Blunt spoon bow superellipse matching 20_freighters_soo & 22_leaves_port
      const v = Math.pow(Math.max(0, 1 - Math.pow(u, 2.85)), 1 / 2.85);
      return halfB * v;
    }
    if (z > sternStartZ) {
      const u = clamp((z - sternStartZ) / Math.max(halfL - sternStartZ, 1e-4), 0, 1);
      // Gently narrows from 16.0 to 14.2 m with softly rounded quarter corners at final 2.5 m
      const mainTaper = lerp(halfB, sternEndHalfB, smooth01(u));
      if (u > 0.87) {
        const cu = (u - 0.87) / 0.13;
        return mainTaper - 0.9 * sB * cu * cu;
      }
      return mainTaper;
    }
    return halfB;
  };

  const halfBreadthAt = (z: number, y: number): number => {
    const pb = planformHalfB(z);
    if (pb <= 1e-4) return 0;
    const k = keelYAt(z);
    if (y <= k) return 0;
    const r = Math.min(bilgeR, pb * 0.65);
    if (y < k + r) {
      const dy = k + r - y;
      const dx = Math.sqrt(Math.max(0, r * r - dy * dy));
      return Math.max(0, pb - r + dx);
    }
    return pb;
  };

  const fcTopYAt = (z: number): number => {
    const base = sparY + TREGURTHA_SPECS.fcTopHeight * sD;
    const u = clamp((-126.0 * sL - z) / Math.max(halfL - 126.0 * sL, 1e-4), 0, 1);
    return base + TREGURTHA_SPECS.fcSheerAtStem * sD * Math.pow(u, 1.5);
  };

  const fcAftBreakZ = (y: number): number => {
    const t = clamp((y - sparY) / Math.max(TREGURTHA_SPECS.fcTopHeight * sD, 1e-4), 0, 1);
    return lerp(fcBaseAftZ, fcTopAftZ, t);
  };

  const fcFlareAt = (z: number, y: number): number => {
    if (y <= sparY) return 0;
    const hFrac = smooth01((y - sparY) / Math.max(TREGURTHA_SPECS.fcTopHeight * sD, 1e-4));
    // Strong outward flare at the blunt bow stem tapering smoothly aft to ~0.08 m near break
    const zFrac = smooth01((fcBaseAftZ - z) / Math.max(halfL + fcBaseAftZ, 1e-4));
    const stemBias = 0.14 + 0.86 * Math.pow(zFrac, 1.15);
    return TREGURTHA_SPECS.fcFlareMax * sB * hFrac * stemBias;
  };

  const outerHalfXAt = (z: number, y: number): number => {
    const hb = halfBreadthAt(z, Math.min(y, sparY));
    if (y > sparY && z <= fcAftBreakZ(y) + 0.05) {
      // Smoothly taper flare to 0 at the stem centerline so port & starboard shells meet seamlessly
      const stemJoin = smooth01(hb / (2.6 * sB));
      return hb + fcFlareAt(z, y) * stemJoin;
    }
    return hb;
  };

  return {
    L,
    B,
    D,
    T,
    halfL,
    halfB,
    sparY,
    keelY,
    sL,
    sB,
    sD,
    bilgeR,
    halfBreadthAt,
    keelYAt,
    fcFlareAt,
    fcTopYAt,
    fcAftBreakZ,
    outerHalfXAt,
  };
}

// -----------------------------------------------------------------------------
// Geometry Helpers & Triplanar UVs
// -----------------------------------------------------------------------------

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

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material | THREE.Material[],
  x: number,
  y0: number,
  z: number,
  tileMeters = 8.0,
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
  segs = 12,
  tileMeters = 6.0,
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
  segs = 6,
): THREE.Mesh {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(r, r, Math.max(len, 1e-4), segs);
  const m = new THREE.Mesh(geo, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  if (len > 1e-5) m.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return m;
}

function makeLineSegments(pts: number[], color: THREE.ColorRepresentation): THREE.LineSegments {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color }));
}

function addRectRails(
  parent: THREE.Object3D,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y: number,
  h = 1.15,
  postSpacing = 2.8,
  mat: THREE.Material,
): void {
  const r = 0.032;
  const corners = [
    new THREE.Vector3(x0, y, z0),
    new THREE.Vector3(x1, y, z0),
    new THREE.Vector3(x1, y, z1),
    new THREE.Vector3(x0, y, z1),
  ];
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % 4]!;
    const edgeLen = a.distanceTo(b);
    if (edgeLen < 0.05) continue;
    for (const ry of [h, h * 0.55]) {
      parent.add(makeRod(a.clone().setY(y + ry), b.clone().setY(y + ry), r, mat, 5));
    }
    const nPosts = Math.max(2, Math.round(edgeLen / postSpacing) + 1);
    for (let k = 0; k < nPosts; k++) {
      const f = k / (nPosts - 1);
      const px = lerp(a.x, b.x, f);
      const pz = lerp(a.z, b.z, f);
      parent.add(makeRod(new THREE.Vector3(px, y, pz), new THREE.Vector3(px, y + h, pz), r, mat, 5));
    }
  }
}

/** Builds one horizontal lofted hull band for port & starboard with outward normals and meter-scaled UVs. */
function buildHullBandGeometry(
  hs: TregHullScaler,
  zStations: number[],
  yBotFn: (z: number) => number,
  yTopFn: (z: number) => number,
  vRows: number,
  includeBottomCap: boolean,
  capTransomAtEnd: boolean,
  useFcFlare = false,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const nZ = zStations.length;
  const nV = vRows + 1;

  for (const side of [-1, 1] as const) {
    const base = positions.length / 3;
    for (let i = 0; i < nZ; i++) {
      const z = zStations[i]!;
      const y0 = yBotFn(z);
      const y1 = Math.max(y0, yTopFn(z));
      for (let j = 0; j < nV; j++) {
        const fv = j / vRows;
        const y = lerp(y0, y1, fv);
        const hb = useFcFlare ? hs.outerHalfXAt(z, y) : hs.halfBreadthAt(z, y);
        positions.push(side * hb, y, z);
        uvs.push((z + hs.halfL) / 14.0, (y + 8.0) / 6.5);
      }
    }
    for (let i = 0; i < nZ - 1; i++) {
      for (let j = 0; j < vRows; j++) {
        const a = base + i * nV + j;
        const b = a + 1;
        const c = base + (i + 1) * nV + j;
        const d = c + 1;
        // Outward winding: +X for starboard (side=+1), -X for port (side=-1)
        if (side > 0) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }
  }

  // Flat keel bottom closing strip connecting port lower edge to starboard lower edge
  if (includeBottomCap) {
    const base = positions.length / 3;
    for (let i = 0; i < nZ; i++) {
      const z = zStations[i]!;
      const y0 = yBotFn(z);
      const hb = hs.halfBreadthAt(z, y0);
      positions.push(-hb, y0, z, hb, y0, z);
      uvs.push(-hb / 14.0, (z + hs.halfL) / 14.0, hb / 14.0, (z + hs.halfL) / 14.0);
    }
    for (let i = 0; i < nZ - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Normal pointing -Y
      indices.push(a, b, c, b, d, c);
    }
  }

  // Flat vertical transom stern cap facing +Z
  if (capTransomAtEnd && nZ > 0) {
    const zEnd = zStations[nZ - 1]!;
    const y0 = yBotFn(zEnd);
    const y1 = Math.max(y0, yTopFn(zEnd));
    const base = positions.length / 3;
    for (let j = 0; j < nV; j++) {
      const y = lerp(y0, y1, j / vRows);
      const hb = hs.halfBreadthAt(zEnd, y);
      positions.push(-hb, y, zEnd, hb, y, zEnd);
      uvs.push((-hb + hs.halfB) / 14.0, (y + 8.0) / 6.5, (hb + hs.halfB) / 14.0, (y + 8.0) / 6.5);
    }
    for (let j = 0; j < vRows; j++) {
      const a = base + j * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // Normal pointing +Z
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds flat horizontal spar deck closing strip over [zStations]. */
function buildSparDeckGeometry(hs: TregHullScaler, zStations: number[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < zStations.length; i++) {
    const z = zStations[i]!;
    const hb = hs.halfBreadthAt(z, hs.sparY);
    positions.push(-hb, hs.sparY, z, hb, hs.sparY, z);
    uvs.push(-hb / 8.0, (z + hs.halfL) / 8.0, hb / 8.0, (z + hs.halfL) / 8.0);
  }
  for (let i = 0; i < zStations.length - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    // Normal pointing +Y
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the raised outward-flared forecastle bulwark shell with angled raked fashion plate,
 * inner bulwark wall, thick cap rail, and raised interior forecastle deck.
 */
function buildForecastleGroup(
  hs: TregHullScaler,
  hullMat: THREE.Material,
  deckMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const fcBaseAftZ = hs.fcAftBreakZ(hs.sparY);
  const fcDeckY = hs.sparY + 1.9 * hs.sD; // raised forecastle deck hidden below bulwark top
  const bulwarkThick = 0.28 * hs.sB;

  const zSt: number[] = [];
  const nSeg = 36;
  for (let i = 0; i <= nSeg; i++) {
    const t = i / nSeg;
    // Dense near blunt stem
    const f = 0.5 - 0.5 * Math.cos(Math.PI * t);
    zSt.push(lerp(-hs.halfL, fcBaseAftZ, f));
  }

  // Outer flared shell (port & starboard) clipped at the raked aft fashion plate
  const buildWall = (inset: number, flip: boolean): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const vRows = 6;
    const nV = vRows + 1;
    for (const side of [-1, 1] as const) {
      const base = positions.length / 3;
      for (let i = 0; i < zSt.length; i++) {
        const zRaw = zSt[i]!;
        // Maximum height allowed at zRaw under the raked aft fashion plate:
        const yMaxRaw = hs.fcTopYAt(zRaw);
        const yMin = hs.sparY;
        const fracMax = clamp((fcBaseAftZ - zRaw) / Math.max(fcBaseAftZ - hs.fcAftBreakZ(yMaxRaw), 1e-4), 0, 1);
        const yTopAtZ = fracMax < 1 ? lerp(yMin, yMaxRaw, fracMax) : yMaxRaw;
        for (let j = 0; j < nV; j++) {
          const fv = j / vRows;
          const y = lerp(yMin, Math.max(yMin + 0.02, yTopAtZ), fv);
          const x = Math.max(0, hs.outerHalfXAt(zRaw, y) - inset);
          positions.push(side * x, y, zRaw);
          uvs.push((zRaw + hs.halfL) / 14.0, (y + 8.0) / 6.5);
        }
      }
      for (let i = 0; i < zSt.length - 1; i++) {
        for (let j = 0; j < vRows; j++) {
          const a = base + i * nV + j;
          const b = a + 1;
          const c = base + (i + 1) * nV + j;
          const d = c + 1;
          const out = side > 0 ? !flip : flip;
          if (out) indices.push(a, b, c, b, d, c);
          else indices.push(a, c, b, b, c, d);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  g.add(new THREE.Mesh(buildWall(0, false), hullMat));
  g.add(new THREE.Mesh(buildWall(bulwarkThick, true), hullMat));

  // Cap rail strip connecting outer top to inner top along the entire bulwark rim & raked break
  {
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (const side of [-1, 1] as const) {
      const base = pos.length / 3;
      for (let i = 0; i < zSt.length; i++) {
        const zRaw = zSt[i]!;
        const yMaxRaw = hs.fcTopYAt(zRaw);
        const fracMax = clamp((fcBaseAftZ - zRaw) / Math.max(fcBaseAftZ - hs.fcAftBreakZ(yMaxRaw), 1e-4), 0, 1);
        const yTop = fracMax < 1 ? lerp(hs.sparY, yMaxRaw, fracMax) : yMaxRaw;
        const xOut = hs.outerHalfXAt(zRaw, yTop) + 0.04 * hs.sB;
        const xIn = Math.max(0, hs.outerHalfXAt(zRaw, yTop) - bulwarkThick - 0.04 * hs.sB);
        pos.push(side * xOut, yTop, zRaw, side * xIn, yTop, zRaw);
        uvs.push((zRaw + hs.halfL) / 10.0, 0, (zRaw + hs.halfL) / 10.0, 0.25);
      }
      for (let i = 0; i < zSt.length - 1; i++) {
        const a = base + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        if (side > 0) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, hullMat));
  }

  // Raised interior forecastle deck (from stem to aft fashion plate)
  {
    const deckAftZ = hs.fcAftBreakZ(fcDeckY) - 0.1 * hs.sL;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const n = 28;
    for (let i = 0; i <= n; i++) {
      const f = 0.5 - 0.5 * Math.cos((Math.PI * i) / n);
      const z = lerp(-hs.halfL + 0.1 * hs.sL, deckAftZ, f);
      const hb = Math.max(0, hs.outerHalfXAt(z, fcDeckY) - bulwarkThick * 0.5);
      pos.push(-hb, fcDeckY, z, hb, fcDeckY, z);
      uvs.push(-hb / 8.0, (z + hs.halfL) / 8.0, hb / 8.0, (z + hs.halfL) / 8.0);
    }
    for (let i = 0; i < n; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    dg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    dg.setIndex(idx);
    dg.computeVertexNormals();
    g.add(new THREE.Mesh(dg, deckMat));

    // Aft bulkhead closing the raised forecastle deck down to sparY
    const endHb = Math.max(0, hs.outerHalfXAt(deckAftZ, fcDeckY) - bulwarkThick * 0.5);
    const blkH = fcDeckY - hs.sparY;
    g.add(makeBox(endHb * 2, blkH, 0.4 * hs.sL, hullMat, 0, hs.sparY, deckAftZ));
  }

  return g;
}

/** Builds a beveled trapezoidal 3D horizontal steel rub-strake rail conformed along one hull side. */
function buildRubStrake(
  hs: TregHullScaler,
  side: -1 | 1,
  z0: number,
  z1: number,
  yCenter: number,
  halfH: number,
  depth: number,
  mat: THREE.Material,
  segs = 36,
): THREE.Mesh {
  // 4-point cross-section (bottom hull, bottom outer bevel, top outer bevel, top hull)
  const bevel = 0.25;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const f = i / segs;
    const z = lerp(z0, z1, f);
    // Taper smoothly into the hull plating over the first & last 4.5 m
    const endFade = Math.min(1, (z - z0) / (4.5 * hs.sL), (z1 - z) / (4.5 * hs.sL));
    const dOut = depth * smooth01(endFade);
    const yBot = yCenter - halfH;
    const yTop = yCenter + halfH;
    const yBOut = yCenter - halfH * (1 - bevel);
    const yTOut = yCenter + halfH * (1 - bevel);
    const xBot = hs.halfBreadthAt(z, yBot);
    const xBOut = hs.halfBreadthAt(z, yBOut) + dOut;
    const xTOut = hs.halfBreadthAt(z, yTOut) + dOut;
    const xTop = hs.halfBreadthAt(z, yTop);
    positions.push(
      side * xBot, yBot, z,
      side * xBOut, yBOut, z,
      side * xTOut, yTOut, z,
      side * xTop, yTop, z,
    );
    const u = (z + hs.halfL) / 14.0;
    uvs.push(u, (yBot + 8) / 6.5, u, (yBOut + 8) / 6.5, u, (yTOut + 8) / 6.5, u, (yTop + 8) / 6.5);
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < 3; j++) {
      const a = i * 4 + j;
      const b = a + 1;
      const c = a + 4;
      const d = c + 1;
      if (side > 0) indices.push(a, b, c, b, d, c);
      else indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds a hull-conformed quad strip (used for hull lettering, emblems, decals, and weathering belts). */
function buildHullConformedDecal(
  hs: TregHullScaler,
  side: -1 | 1,
  z0: number,
  z1: number,
  yBotFn: (z: number) => number,
  yTopFn: (z: number) => number,
  outset: number,
  mat: THREE.Material,
  segsZ = 18,
  segsY = 1,
  useFcFlare = false,
): THREE.Mesh {
  const stride = segsY + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segsZ; i++) {
    const fz = i / segsZ;
    const z = lerp(z0, z1, fz);
    // Reading left-to-right on starboard (+X looking toward -X): aft(+Z) is left? No: facing -X, +Z is LEFT, -Z is RIGHT.
    // Wait: facing starboard hull from +X looking toward origin: -Z (bow) is on RIGHT, +Z (stern) is on LEFT.
    // So u=0 at +Z (z1) and u=1 at -Z (z0) reads left-to-right on starboard!
    // Facing port hull from -X looking toward origin: -Z (bow) is on LEFT, +Z (stern) is on RIGHT.
    // So u=0 at -Z (z0) and u=1 at +Z (z1) reads left-to-right on port!
    const u = side < 0 ? fz : 1 - fz;
    const y0 = yBotFn(z);
    const y1 = yTopFn(z);
    for (let j = 0; j <= segsY; j++) {
      const fv = j / segsY;
      const y = lerp(y0, y1, fv);
      const hb = (useFcFlare ? hs.outerHalfXAt(z, y) : hs.halfBreadthAt(z, y)) + outset;
      positions.push(side * hb, y, z);
      uvs.push(u, fv);
    }
  }
  for (let i = 0; i < segsZ; i++) {
    for (let j = 0; j < segsY; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      if (side > 0) indices.push(a, b, c, b, d, c);
      else indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds a 4-sided truncated rectangular pyramid casing with flat faces and meter-scaled triplanar UVs. */
function makeTaperedCasing(
  wBot: number,
  dBot: number,
  wTop: number,
  dTop: number,
  h: number,
  mat: THREE.Material,
  x: number,
  y0: number,
  z: number,
  tileMeters = 4.0,
): THREE.Mesh {
  const hbX = wBot * 0.5;
  const hbZ = dBot * 0.5;
  const htX = wTop * 0.5;
  const htZ = dTop * 0.5;
  // 8 corners: 0..3 bottom (-x-z, +x-z, +x+z, -x+z), 4..7 top
  const c = [
    [-hbX, 0, -hbZ],
    [hbX, 0, -hbZ],
    [hbX, 0, hbZ],
    [-hbX, 0, hbZ],
    [-htX, h, -htZ],
    [htX, h, -htZ],
    [htX, h, htZ],
    [-htX, h, htZ],
  ] as const;
  const faces: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 1, 5, 4], // -Z forward
    [1, 2, 6, 5], // +X stbd
    [2, 3, 7, 6], // +Z aft
    [3, 0, 4, 7], // -X port
    [4, 5, 6, 7], // +Y top
    [3, 2, 1, 0], // -Y bottom
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (const vi of f) positions.push(c[vi]![0], c[vi]![1], c[vi]![2]);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  applyWorldTriplanarUVs(geo, tileMeters, x, y0 + h * 0.5, z);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y0, z);
  return mesh;
}

/** Builds a detailed 3D stockless Bower anchor stowed low against a hawse bolster. */
function buildStocklessAnchor(mat: THREE.Material, s: number): THREE.Group {
  const g = new THREE.Group();
  // Shortened shank angled slightly inward (-Z) up into the hawse pipe shadow void
  const shank = makeBox(0.28 * s, 1.38 * s, 0.24 * s, mat, 0, -0.52 * s, -0.06 * s);
  shank.rotation.x = -0.22;
  g.add(shank);
  // Heavy wide crown cross-head bar nestled low on the bolster
  g.add(makeBox(1.56 * s, 0.48 * s, 0.50 * s, mat, 0, -0.84 * s, 0.04 * s));
  // Wide tapered twin flat flukes leaning outward onto the bolster lip
  for (const sx of [-1, 1] as const) {
    const fluke = makeBox(0.46 * s, 0.96 * s, 0.52 * s, mat, sx * 0.62 * s, -0.74 * s, 0.14 * s);
    fluke.rotation.z = -sx * 0.14;
    fluke.rotation.x = 0.28;
    g.add(fluke);
  }
  return g;
}

/** Builds a 4-bladed ship propeller centered on its local origin (hub along Z axis). */
function buildPropeller(diameter: number, mat: THREE.Material, bossMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const r = diameter * 0.5;
  const hubR = r * 0.22;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(hubR * 0.85, hubR, r * 0.52, 16), bossMat);
  hub.rotation.x = Math.PI / 2;
  g.add(hub);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(hubR * 0.85, r * 0.36, 14), bossMat);
  cone.rotation.x = Math.PI / 2;
  cone.position.z = r * 0.42;
  g.add(cone);

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, 0);
  bladeShape.bezierCurveTo(r * 0.28, r * 0.22, r * 0.34, r * 0.72, r * 0.08, r * 0.96);
  bladeShape.quadraticCurveTo(0, r * 1.0, -r * 0.12, r * 0.92);
  bladeShape.bezierCurveTo(-r * 0.28, r * 0.65, -r * 0.22, r * 0.24, 0, 0);
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, { depth: r * 0.04, bevelEnabled: false, curveSegments: 10 });
  bladeGeo.translate(0, 0, -r * 0.02);

  for (let i = 0; i < 4; i++) {
    const holder = new THREE.Group();
    holder.rotation.z = (i * Math.PI) / 2;
    const b = new THREE.Mesh(bladeGeo, mat);
    b.position.y = hubR * 0.5;
    b.rotation.y = 0.44;
    holder.add(b);
    g.add(holder);
  }
  return g;
}

/** Builds a streamlined rudder blade (pivot at origin, extending aft along +Z). */
function buildRudderPivot(chord: number, span: number, thick: number, mat: THREE.Material): THREE.Group {
  const pivot = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-thick * 0.35, -chord * 0.28);
  s.quadraticCurveTo(-thick * 0.65, 0, -thick * 0.22, chord * 0.72);
  s.lineTo(thick * 0.22, chord * 0.72);
  s.quadraticCurveTo(thick * 0.65, 0, thick * 0.35, -chord * 0.28);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: span, bevelEnabled: false, curveSegments: 8 });
  geo.rotateX(Math.PI / 2); // extrusion along -Y
  geo.translate(0, span * 0.5, 0);
  applyWorldTriplanarUVs(geo, 4.0);
  pivot.add(new THREE.Mesh(geo, mat));
  return pivot;
}

// -----------------------------------------------------------------------------
// Zero-Dependency Procedural PBR DataTexture Suite
// Works identically in WebGL browsers and headless Node.js Vitest
// -----------------------------------------------------------------------------

interface TregPbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array;
  norm: Uint8Array;
  rgh: Uint8Array;
}

interface TregPbrBuffers {
  hull: TregPbrBufferSet;
  deck: TregPbrBufferSet;
  coaming: TregPbrBufferSet;
  cabin: TregPbrBufferSet;
  stack: TregPbrBufferSet;
}

interface TregPbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

let CACHED_TREG_PBR_BUFFERS: TregPbrBuffers | null = null;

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

function getTregPbrBuffers(): TregPbrBuffers {
  if (CACHED_TREG_PBR_BUFFERS) return CACHED_TREG_PBR_BUFFERS;

  // 1. HULL PLATING (512x512 -> 14 m x 6.5 m: 4 horizontal strakes, staggered butt welds,
  //    11 vertical frame "hungry horse" scallops, lock-scrape streaks, vertical rain/rust drips)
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

      // Subtle inward oil-canning between internal structural frames
      const framePhase = (u * 11) % 1;
      const frameDish = -Math.pow(Math.sin(Math.PI * framePhase), 1.4) * (0.42 + 0.24 * Math.sin(v * Math.PI * 4));
      const plateHash = hash2Periodic(plateCol, strakeRow, 2, 4, 1981) - 0.5;
      const lockScratch = fbmPeriodic(u, v, 3, 52, 419, 3) - 0.5;
      const rainDrip = fbmPeriodic(u, v, 30, 3, 811, 3) - 0.5;
      const microGrain = fbmPeriodic(u, v, 24, 24, 1990, 3) - 0.5;

      const idx = y * HW + x;
      hullH[idx] = frameDish * 0.55 + weldBead * 0.60 + lockScratch * 0.22 + microGrain * 0.14;

      const scrapeMask = clamp((lockScratch - 0.14) * 2.8, 0, 1);
      const dishShade = frameDish * 12;
      const shade = clamp(
        246 + plateHash * 14 + dishShade - weldBead * 10 - scrapeMask * 14 + rainDrip * 9 + microGrain * 8,
        200,
        255,
      );
      const p = idx * 4;
      hullAlb[p] = Math.round(shade);
      hullAlb[p + 1] = Math.round(shade * (1 - scrapeMask * 0.03));
      hullAlb[p + 2] = Math.round(shade * (1 - scrapeMask * 0.05));
      hullAlb[p + 3] = 255;

      const rVal = clamp(
        Math.round(
          (0.48 + plateHash * 0.07 + scrapeMask * 0.42 + weldBead * 0.24 + Math.abs(rainDrip) * 0.18 + microGrain * 0.11) *
            255,
        ),
        120,
        242,
      );
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightFieldToNormalRGBA(hullH, HW, HH, 4.6);

  // 2. NON-SKID SPAR DECK & HATCH COVERS (256x256 -> 8 m x 8 m)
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
      deckH[idx] = seam * 0.48 + grit * 0.34 + scuff * 0.22;

      const base = clamp(232 + (orePatch - 0.5) * 46 + scuff * 24 - seam * 18 + grit * 12, 170, 255);
      const rustShift = clamp((orePatch - 0.52) * 2.8, 0, 1);
      const p = idx * 4;
      deckAlb[p] = clamp(Math.round(base + rustShift * 18), 0, 255);
      deckAlb[p + 1] = clamp(Math.round(base - rustShift * 9), 0, 255);
      deckAlb[p + 2] = clamp(Math.round(base - rustShift * 16), 0, 255);
      deckAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.76 + grit * 0.14 + (1 - orePatch) * 0.14) * 255), 165, 248);
      deckRgh[p] = deckRgh[p + 1] = deckRgh[p + 2] = rVal;
      deckRgh[p + 3] = 255;
    }
  }
  const deckNorm = heightFieldToNormalRGBA(deckH, DW, DW, 4.0);

  // 3. HATCH COAMINGS (256x256 -> 6 m x 3 m: stiffened vertical steel ribs & lip wear)
  const coamH = new Float32Array(DW * DW);
  const coamAlb = new Uint8Array(DW * DW * 4);
  const coamRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const lipWear = smooth01((v - 0.78) / 0.22);
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const ribF = (u * 8) % 1;
      const rib = Math.exp(-Math.pow(Math.min(ribF, 1 - ribF) / 0.08, 2));
      const rust = fbmPeriodic(u, v, 8, 6, 733, 3) - 0.5;
      const idx = y * DW + x;
      coamH[idx] = rib * 0.65 + rust * 0.25 + lipWear * 0.2;
      const shade = clamp(Math.round(234 - rib * 24 + rust * 34 - lipWear * 18), 168, 255);
      const p = idx * 4;
      coamAlb[p] = clamp(shade + Math.round(lipWear * 12), 0, 255);
      coamAlb[p + 1] = clamp(shade - Math.round(lipWear * 10), 0, 255);
      coamAlb[p + 2] = clamp(shade - Math.round(lipWear * 16), 0, 255);
      coamAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.68 + Math.abs(rust) * 0.22 + lipWear * 0.14) * 255), 145, 245);
      coamRgh[p] = coamRgh[p + 1] = coamRgh[p + 2] = rVal;
      coamRgh[p + 3] = 255;
    }
  }
  const coamNorm = heightFieldToNormalRGBA(coamH, DW, DW, 4.4);

  // 4. WHITE CABIN BULKHEADS (256x256 -> 8 m x 4 m: welded seams, marine enamel mottling, warm-gray rain streaks)
  const cabH = new Float32Array(DW * DW);
  const cabAlb = new Uint8Array(DW * DW * 4);
  const cabRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const hSeam = Math.exp(-Math.pow(Math.min((v * 2) % 1, 1 - ((v * 2) % 1)) / 0.014, 2));
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const vSeam = Math.exp(-Math.pow(Math.min((u * 4) % 1, 1 - ((u * 4) % 1)) / 0.011, 2));
      const seam = Math.max(hSeam, vSeam);
      const streak = fbmPeriodic(u, v, 24, 2, 881, 3) - 0.5;
      const enamel = fbmPeriodic(u, v, 10, 10, 919, 3) - 0.5;
      const blotch = fbmPeriodic(u, v, 4, 4, 947, 3) - 0.5;
      const idx = y * DW + x;
      cabH[idx] = -seam * 0.62 + enamel * 0.20 + streak * 0.14;
      const dirt = clamp(-streak * 0.85 + seam * 0.55 + Math.max(0, -blotch) * 0.45, 0, 1);
      const shade = clamp(Math.round(238 - seam * 24 + streak * 18 + enamel * 12 + blotch * 14), 192, 252);
      const p = idx * 4;
      cabAlb[p] = clamp(shade + Math.round(dirt * 3), 192, 252);
      cabAlb[p + 1] = clamp(shade, 190, 250);
      cabAlb[p + 2] = clamp(shade - Math.round(dirt * 8), 184, 248);
      cabAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.50 + seam * 0.22 + Math.abs(streak) * 0.18 + Math.abs(enamel) * 0.10 + dirt * 0.12) * 255), 122, 224);
      cabRgh[p] = cabRgh[p + 1] = cabRgh[p + 2] = rVal;
      cabRgh[p + 3] = 255;
    }
  }
  const cabNorm = heightFieldToNormalRGBA(cabH, DW, DW, 4.0);

  // 5. FUNNEL CASINGS (256x256, ClampToEdge vertically: horizontal plate laps + exhaust soot at top)
  const stkH = new Float32Array(DW * DW);
  const stkAlb = new Uint8Array(DW * DW * 4);
  const stkRgh = new Uint8Array(DW * DW * 4);
  for (let y = 0; y < DW; y++) {
    const v = y / DW;
    const hLap = Math.exp(-Math.pow(Math.min((v * 5) % 1, 1 - ((v * 5) % 1)) / 0.015, 2));
    const sootTop = smooth01((v - 0.56) / 0.44);
    for (let x = 0; x < DW; x++) {
      const u = x / DW;
      const streak = fbmPeriodic(u, v, 18, 3, 1021, 3) - 0.5;
      const grain = fbmPeriodic(u, v, 16, 16, 1063, 3) - 0.5;
      const idx = y * DW + x;
      stkH[idx] = hLap * 0.42 + grain * 0.16;
      const shade = clamp(Math.round(244 - hLap * 14 - sootTop * 46 + streak * 16), 140, 255);
      const p = idx * 4;
      stkAlb[p] = stkAlb[p + 1] = stkAlb[p + 2] = shade;
      stkAlb[p + 3] = 255;

      const rVal = clamp(Math.round((0.36 + Math.abs(streak) * 0.2 + sootTop * 0.46 + hLap * 0.12) * 255), 70, 240);
      stkRgh[p] = stkRgh[p + 1] = stkRgh[p + 2] = rVal;
      stkRgh[p + 3] = 255;
    }
  }
  const stkNorm = heightFieldToNormalRGBA(stkH, DW, DW, 3.2);

  CACHED_TREG_PBR_BUFFERS = {
    hull: { w: HW, h: HH, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    deck: { w: DW, h: DW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    coaming: { w: DW, h: DW, alb: coamAlb, norm: coamNorm, rgh: coamRgh },
    cabin: { w: DW, h: DW, alb: cabAlb, norm: cabNorm, rgh: cabRgh },
    stack: { w: DW, h: DW, alb: stkAlb, norm: stkNorm, rgh: stkRgh },
  };
  return CACHED_TREG_PBR_BUFFERS;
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

function createTregPbrTextureSuite(): Record<keyof TregPbrBuffers, TregPbrMapSet> {
  const b = getTregPbrBuffers();
  const buildSet = (s: TregPbrBufferSet, wrapT: THREE.Wrapping = THREE.RepeatWrapping): TregPbrMapSet => ({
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

// -----------------------------------------------------------------------------
// Ship-Local Triplanar PBR Weathering Shader (onBeforeCompile)
// Modeled directly on SsBadgerMesh.ts for non-repeating, working-laker steel realism
// -----------------------------------------------------------------------------

type TregWeatherVariant = 'hull' | 'bottom' | 'boot' | 'boom' | 'white';

const GLSL_TREG_NOISE = /* glsl */ `
float tgHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float tgValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = tgHash21(i);
  float b = tgHash21(i + vec2(1.0, 0.0));
  float c = tgHash21(i + vec2(0.0, 1.0));
  float d = tgHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float tgFbm3(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    sum += amp * tgValueNoise(p);
    p = rot * p * 2.03 + vec2(11.7, -7.3);
    amp *= 0.48;
  }
  return sum;
}

vec3 tgTriWeights(vec3 n) {
  vec3 aw = pow(max(abs(n), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}

float tgTriFbm(vec3 p, vec3 w, float freq) {
  return tgFbm3(p.zy * freq) * w.x
       + tgFbm3(p.xz * freq + vec2(13.1, -7.7)) * w.y
       + tgFbm3(p.xy * freq + vec2(-5.9, 19.2)) * w.z;
}
`;

function applyTregWeatherShader(
  mat: THREE.MeshStandardMaterial,
  variant: TregWeatherVariant,
  weatherUniform: TregShaderUniforms['uWeathering'],
): THREE.MeshStandardMaterial {
  const isWhite = variant === 'white';
  const isBottom = variant === 'bottom';
  const isBoot = variant === 'boot';
  const isBoom = variant === 'boom';

  mat.userData.tregurthaWeatherShader = true;
  mat.customProgramCacheKey = () => `shipsim-tregurtha-weather-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeathering = weatherUniform;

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

    const fragmentBody = isWhite
      ? /* glsl */ `
        float tgRoughMod = 0.0;
        float tgBumpH = 0.0;
        float tgFw = length(fwidth(vShipPos));
        float tgDetail = 1.0 - smoothstep(0.18, 2.0, tgFw);
        float tgFine = 1.0 - smoothstep(0.05, 0.55, tgFw);
        vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
        vec3 tw = tgTriWeights(tn);
        float vertMask = clamp(1.0 - abs(tn.y), 0.0, 1.0);
        float topMask = smoothstep(0.42, 0.90, tn.y);
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        float sY = ${TREGURTHA_SPECS.sparY.toFixed(2)};
        float aftHouseZone = smoothstep(115.0, 118.5, vShipPos.z);

        // 1. Multi-scale marine enamel mottling & warm/cool repaint patching
        float enamelMacro = tgTriFbm(vShipPos * vec3(1.0, 0.85, 0.55), tw, 0.16);
        float enamelMid = tgTriFbm(vShipPos + vec3(4.2, -1.7, 9.5), tw, 0.82);
        float enamelMicro = tgTriFbm(vShipPos + vec3(-3.1, 6.4, 2.8), tw, 2.8) * tgFine;
        float paintVar = (enamelMacro - 0.5) * 0.22 + (enamelMid - 0.5) * 0.14 + (enamelMicro - 0.25) * 0.06;
        vec3 baseCol = diffuseColor.rgb * (1.0 + paintVar * mix(0.35, 1.0, wAmt));

        float patchMask = smoothstep(0.54, 0.78, enamelMacro);
        vec3 warmTint = mix(vec3(1.03, 1.005, 0.945), vec3(0.955, 0.98, 1.015), patchMask);
        baseCol *= mix(vec3(1.0), warmTint, 0.85 * wAmt);

        // Subtle welded-steel vertical oil-canning undulation on cabin bulkheads
        float sc = tw.x > tw.z ? vShipPos.z : vShipPos.x;
        float oilWave = sin(sc * 2.6 + enamelMid * 2.0) * (0.45 + 0.55 * tgValueNoise(vec2(sc * 0.55, vShipPos.y * 0.45)));
        float oilMask = vertMask * tgDetail * wAmt;
        baseCol *= 1.0 + oilWave * 0.042 * oilMask;
        tgBumpH += oilWave * 0.0075 * oilMask + (enamelMid - 0.5) * 0.0038 * tgDetail;

        // 2. Sculptural underside / soffit AO (visor brow, bridge wings, deck overhangs, balconies)
        float underAo = smoothstep(-0.08, -0.72, tn.y);
        baseCol *= 1.0 - underAo * 0.36 * wAmt;

        // 3. Deck-cove splash grime & under-eave brow shadows across ALL 5 aft decks + pilothouse sill
        float c0 = (1.0 - smoothstep(0.0, 0.52, vShipPos.y - sY)) * step(-0.06, vShipPos.y - sY);
        float c1 = (1.0 - smoothstep(0.0, 0.48, vShipPos.y - (sY + 3.13))) * step(-0.06, vShipPos.y - (sY + 3.13));
        float c2 = (1.0 - smoothstep(0.0, 0.48, vShipPos.y - (sY + 6.26))) * step(-0.06, vShipPos.y - (sY + 6.26));
        float c3 = (1.0 - smoothstep(0.0, 0.52, vShipPos.y - (sY + 9.40))) * step(-0.06, vShipPos.y - (sY + 9.40));
        float c4 = (1.0 - smoothstep(0.0, 0.50, vShipPos.y - (sY + 12.30))) * step(-0.06, vShipPos.y - (sY + 12.30));
        float coveNoise = 0.65 + 0.55 * tgTriFbm(vShipPos + vec3(2.0, 0.0, -5.0), tw, 1.15);
        float deckCove = max(max(c0, max(c1, c2)), max(c3, c4)) * (0.45 + 0.55 * vertMask) * coveNoise * aftHouseZone;

        float e1 = (1.0 - smoothstep(0.0, 0.52, (sY + 3.13) - vShipPos.y)) * step(-0.02, (sY + 3.13) - vShipPos.y);
        float e2 = (1.0 - smoothstep(0.0, 0.52, (sY + 6.26) - vShipPos.y)) * step(-0.02, (sY + 6.26) - vShipPos.y);
        float e3 = (1.0 - smoothstep(0.0, 0.60, (sY + 9.40) - vShipPos.y)) * step(-0.02, (sY + 9.40) - vShipPos.y);
        float e4 = (1.0 - smoothstep(0.0, 0.52, (sY + 12.30) - vShipPos.y)) * step(-0.02, (sY + 12.30) - vShipPos.y);
        float e5 = (1.0 - smoothstep(0.0, 0.58, (sY + 15.10) - vShipPos.y)) * step(-0.02, (sY + 15.10) - vShipPos.y);
        float phSill = (1.0 - smoothstep(0.0, 0.48, (sY + 13.40) - vShipPos.y)) * step(-0.02, (sY + 13.40) - vShipPos.y)
                     * (1.0 - smoothstep(128.5, 130.5, vShipPos.z));
        float eave = max(max(max(e1, e2), max(e3, e4)), max(e5 * 1.15, phSill * 0.88)) * vertMask * aftHouseZone;

        float grime = clamp((deckCove * 0.28 + eave * 0.34) * wAmt, 0.0, 0.52);
        baseCol = mix(baseCol, baseCol * vec3(0.50, 0.48, 0.43), grime);

        // Domain-warped gravity rainwater runnels below eaves, rails, and pilothouse window sills
        float rWarp = (tgFbm3(vec2(sc * 0.35, vShipPos.y * 0.45)) - 0.5) * 0.75;
        float runA = tgValueNoise(vec2((sc + rWarp) * 1.7, vShipPos.y * 0.26 + 2.3));
        float runB = tgValueNoise(vec2((sc - rWarp * 0.5) * 4.8 + 9.7, vShipPos.y * 0.52));
        float runMask = smoothstep(0.46, 0.82, runA * 0.60 + runB * 0.40) * vertMask * tgDetail;
        float runBias = clamp(0.32 + eave * 1.05 + phSill * 0.70 + topMask * 0.14, 0.0, 1.0);
        float runAmt = runMask * runBias * 0.28 * wAmt;
        baseCol = mix(baseCol, baseCol * vec3(0.56, 0.54, 0.48), runAmt);
        tgBumpH -= runAmt * 0.0026;

        // Sparse muted rust weeping near deck coves & drip edges
        float rustN = tgValueNoise(vec2(sc * 2.8 + 6.4, vShipPos.y * 0.48 - 1.9)) * tgTriFbm(vShipPos + vec3(-5.0, 2.3, 4.1), tw, 0.75);
        float rustBias = clamp(deckCove * 0.90 + eave * 0.62 + 0.08, 0.0, 1.0) * aftHouseZone;
        float rustAmt = clamp(smoothstep(0.30, 0.60, rustN) * rustBias * vertMask * tgDetail * 0.34 * wAmt, 0.0, 0.32);
        baseCol = mix(baseCol, vec3(0.52, 0.28, 0.15), rustAmt);

        // 4. Exhaust soot & working-laker atmospheric patina across upper house, pilothouse & aft of twin stacks
        float phSootZone = smoothstep(118.0, 134.0, vShipPos.z) * smoothstep(sY + 2.0, sY + 12.2, vShipPos.y) * aftHouseZone;
        float aftStackBoost = smoothstep(126.0, 135.5, vShipPos.z) * smoothstep(sY + 3.5, sY + 11.5, vShipPos.y);
        float sootN = 0.55 + 0.45 * tgTriFbm(vShipPos * vec3(0.85, 0.60, 0.38) + vec3(0.0, 4.2, -6.1), tw, 0.32);
        float soot = clamp((phSootZone * 0.20 + aftStackBoost * 0.18) * sootN * mix(0.72, 1.08, topMask) * wAmt, 0.0, 0.34);
        baseCol = mix(baseCol, baseCol * vec3(0.56, 0.54, 0.50), soot);

        // Subtle global marine working-paint toning so pilothouse never glows pure white
        baseCol *= mix(1.0, 0.94, wAmt * (0.65 + 0.35 * aftHouseZone));

        diffuseColor.rgb = baseCol;
        tgRoughMod = -patchMask * 0.10 * wAmt
                   + (1.0 - patchMask) * 0.08 * wAmt
                   + grime * 0.32
                   + runAmt * 0.26
                   + rustAmt * 0.46
                   + soot * 0.44;`
      : /* glsl */ `
        float tgRoughMod = 0.0;
        float tgBumpH = 0.0;
        float tgDetail = 1.0 - smoothstep(0.22, 2.2, length(fwidth(vShipPos)));
        vec3 tn = length(vShipNorm) > 1e-4 ? normalize(vShipNorm) : vec3(0.0, 1.0, 0.0);
        vec3 tw = tgTriWeights(tn);
        float vertMask = clamp(1.0 - abs(tn.y), 0.0, 1.0);
        float wAmt = clamp(uWeathering, 0.0, 1.0);
        float sY = ${TREGURTHA_SPECS.sparY.toFixed(2)};
        float isBot = ${isBottom ? '1.0' : '0.0'};
        float isBoot = ${isBoot ? '1.0' : '0.0'};
        float isBoom = ${isBoom ? '1.0' : '0.0'};

        vec3 baseCol = diffuseColor.rgb;

        // 1. Organic non-repeating shipyard paint aging & touch-up mottling (zero discontinuous grid seams)
        float ageMottleA = tgFbm3(vec2(vShipPos.z * 0.045, vShipPos.y * 0.16));
        float ageMottleB = tgFbm3(vec2(vShipPos.z * 0.12 + 7.3, vShipPos.y * 0.42 - 3.1));
        float freshPatch = smoothstep(0.62, 0.84, ageMottleA * 0.58 + ageMottleB * 0.42) * wAmt * (1.0 - isBoot);
        float chalkNoise = tgTriFbm(vShipPos * vec3(1.0, 0.65, 0.22), tw, 0.20);
        float chalkAmt = smoothstep(0.32, 0.78, chalkNoise) * 0.24 * wAmt * (1.0 - freshPatch * 0.7);
        baseCol = mix(baseCol, baseCol * vec3(1.16, 1.12, 1.09) + vec3(0.025, 0.018, 0.014), chalkAmt * (1.0 - isBot * 0.5));
        baseCol = mix(baseCol, baseCol * vec3(0.78, 0.74, 0.72), freshPatch * 0.40);

        // 2. Subtle organic Poe Lock wall abrasion & concrete-chalk patches along rub-strake zones
        float sideBand = (1.0 - isBot) * (1.0 - isBoom) * vertMask;
        float r1 = exp(-pow((vShipPos.y - (sY - 2.35)) / 0.85, 2.0));
        float r2 = exp(-pow((vShipPos.y - (sY - 4.75)) / 0.95, 2.0));
        float r3 = exp(-pow((vShipPos.y - (sY - 7.15)) / 0.95, 2.0));
        float rBand = clamp(r1 + r2 + r3, 0.0, 1.0);
        float midLen = smoothstep(-142.0, -118.0, vShipPos.z) * (1.0 - smoothstep(126.0, 149.0, vShipPos.z));
        float patchGate = smoothstep(0.38, 0.72, tgFbm3(vec2(vShipPos.z * 0.055, vShipPos.y * 0.55)));
        float rubN = tgFbm3(vec2(vShipPos.z * 0.11, vShipPos.y * 2.6 + 11.2));
        float rubFine = tgValueNoise(vec2(vShipPos.z * 0.38, vShipPos.y * 7.5));
        float chalkScrape = smoothstep(0.46, 0.80, rubN * 0.65 + rubFine * 0.35) * rBand * midLen * sideBand * patchGate * wAmt;
        baseCol = mix(baseCol, vec3(0.50, 0.41, 0.36), chalkScrape * 0.28);
        // Occasional bare rust scuffs inside deep lock scrapes
        float bareRust = smoothstep(0.70, 0.90, rubN * 0.5 + rubFine * 0.5) * rBand * midLen * sideBand * patchGate * wAmt * tgDetail;
        baseCol = mix(baseCol, vec3(0.50, 0.22, 0.11), bareRust * 0.38);

        // 3. Domain-warped organic vertical rust & rainwater weeping below deck sheer edge & rub-strakes
        float sc = tw.x > tw.z ? vShipPos.z : vShipPos.x;
        float warp = (tgFbm3(vec2(sc * 0.22, vShipPos.y * 0.32)) - 0.5) * 1.4;
        float dripA = tgValueNoise(vec2((sc + warp) * 0.95, vShipPos.y * 0.24 + 5.1));
        float dripB = tgValueNoise(vec2((sc - warp * 0.6) * 3.4 + 14.3, vShipPos.y * 0.48));
        float dripMask = smoothstep(0.54, 0.86, dripA * 0.52 + dripB * 0.48) * vertMask;
        float belowTop = (1.0 - smoothstep(0.0, 2.0, sY - vShipPos.y)) * step(-0.1, sY - vShipPos.y);
        float belowFc = (1.0 - smoothstep(0.0, 2.1, (sY + 3.25) - vShipPos.y)) * step(sY, vShipPos.y);
        float belowR1 = (1.0 - smoothstep(0.0, 1.3, (sY - 2.35) - vShipPos.y)) * step(0.0, (sY - 2.35) - vShipPos.y);
        float belowR2 = (1.0 - smoothstep(0.0, 1.4, (sY - 4.75) - vShipPos.y)) * step(0.0, (sY - 4.75) - vShipPos.y);
        float dripBias = clamp(0.18 + belowTop * 0.72 + belowFc * 0.62 + belowR1 * 0.42 + belowR2 * 0.38, 0.0, 1.0);
        float dripRust = dripMask * dripBias * 0.30 * wAmt * (1.0 - isBot * 0.65);
        baseCol = mix(baseCol, vec3(0.28, 0.12, 0.07), dripRust * 0.55);
        // Subtle ochre/rust highlight on rare weeping drips
        float dripOchre = smoothstep(0.74, 0.92, dripB) * belowTop * vertMask * 0.16 * wAmt * tgDetail * (1.0 - isBot);
        baseCol = mix(baseCol, vec3(0.58, 0.28, 0.14), dripOchre);

        // 4. Waterline mineral/calcium haze & wet-zone darkening
        float wlZone = exp(-pow((vShipPos.y - 0.10) / 0.85, 2.0)) * vertMask * (1.0 - isBoom);
        float wlHazeN = tgFbm3(vec2(vShipPos.z * 0.18 + 2.1, vShipPos.y * 2.2));
        float wlHaze = wlZone * smoothstep(0.32, 0.76, wlHazeN) * 0.34 * wAmt;
        baseCol = mix(baseCol, vec3(0.45, 0.41, 0.38), wlHaze * (1.0 - isBot * 0.6));
        float wetDark = (1.0 - smoothstep(-0.35, 0.55, vShipPos.y)) * 0.18 * (1.0 - isBoom);
        baseCol *= (1.0 - wetDark);

        // Extra soot/ore patina inside boom & elevator turret
        if (isBoom > 0.5) {
          float bOre = tgTriFbm(vShipPos, tw, 0.35);
          baseCol = mix(baseCol, vec3(0.20, 0.10, 0.08), smoothstep(0.35, 0.80, bOre) * 0.32 * wAmt);
        }

        diffuseColor.rgb = baseCol;
        tgRoughMod = -freshPatch * 0.14
                   - wetDark * 0.9
                   + chalkAmt * 0.16
                   + chalkScrape * 0.36
                   + bareRust * 0.44
                   + dripRust * 0.28
                   + wlHaze * 0.22;
        tgBumpH = (chalkScrape * 0.004 - dripRust * 0.002 + bareRust * 0.005) * tgDetail;`;

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShipPos;
        varying vec3 vShipNorm;
        uniform float uWeathering;
        ${GLSL_TREG_NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        ${fragmentBody}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + tgRoughMod, 0.22, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (tgDetail > 0.01) {
          vec3 vp = -vViewPosition;
          vec3 dPdx = dFdx(vp);
          vec3 dPdy = dFdy(vp);
          vec3 r1 = cross(dPdy, normal);
          vec3 r2 = cross(normal, dPdx);
          float fDet = dot(dPdx, r1);
          if (abs(fDet) > 1e-8) {
            float dhdx = dFdx(tgBumpH);
            float dhdy = dFdy(tgBumpH);
            vec3 surfGrad = sign(fDet) * (dhdx * r1 + dhdy * r2) / max(abs(fDet), 1e-6);
            float sgLen = length(surfGrad);
            if (sgLen > 0.24) surfGrad *= 0.24 / sgLen;
            normal = normalize(normal - surfGrad);
          }
        }`,
      );
  };
  return mat;
}

/** Bake canonical unscaled ship-local aShipPos / aShipNorm so shaders stay locked to the hull. */
function bakeTregurthaShipSpaceAttributes(
  root: THREE.Object3D,
  hs: TregHullScaler,
): void {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const invSB = 1 / hs.sB;
  const invSD = 1 / hs.sD;
  const invSL = 1 / hs.sL;
  const seenGeos = new Set<THREE.BufferGeometry>();
  const rel = new THREE.Matrix4();
  const normMat = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (!mats.some((mt) => mt && mt.userData?.tregurthaWeatherShader === true)) return;

    if (seenGeos.has(mesh.geometry)) {
      mesh.geometry = mesh.geometry.clone();
    }
    seenGeos.add(mesh.geometry);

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
// Canvas Lettering, Emblems & Lit Hull-Conformed Weathering Decals
// Safely return null in headless Node.js / Vitest where `document` is absent
// -----------------------------------------------------------------------------

function makeTextMaterial(
  lines: Array<{ text: string; sizePx: number; yFrac: number; weight?: string }>,
  w: number,
  h: number,
  color = '#f4f4ee',
  isEmissive = false,
): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, w, h);
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const ln of lines) {
    let f = ln.sizePx;
    const wt = ln.weight ?? '700';
    g.font = `${wt} ${f}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    while (g.measureText(ln.text).width > w * 0.94 && f > 12) {
      f -= 2;
      g.font = `${wt} ${f}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
    }
    g.fillText(ln.text, w * 0.5, h * ln.yFrac);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: isEmissive ? 0.45 : 0.72,
    metalness: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Crisp white circular bow-thruster emblem with 4 dark propeller-sector wedges (matches 02_detroit_01 & 04_canal_1). */
function makeBowThrusterEmblemMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g) return null;
  const cx = 128;
  const cy = 128;
  const r = 112;
  g.clearRect(0, 0, 256, 256);
  // White disc
  g.fillStyle = '#f2f2ec';
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  // 4 dark triangular/sector cutouts forming Maltese-cross / bow-thruster blades
  g.fillStyle = '#201816';
  for (let i = 0; i < 4; i++) {
    const a0 = i * (Math.PI / 2) - 0.34;
    const a1 = i * (Math.PI / 2) + 0.34;
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, r - 10, a0, a1);
    g.closePath();
    g.fill();
  }
  // Small center hub
  g.fillStyle = '#f2f2ec';
  g.beginPath();
  g.arc(cx, cy, 18, 0, Math.PI * 2);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.72,
    metalness: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Vertical white draft mark ladder (matches 02_detroit_01, 06_canal_3, 21_treg_miner). */
function makeDraftMarksMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g) return null;
  g.clearRect(0, 0, 128, 512);
  g.fillStyle = 'rgba(240, 240, 234, 0.90)';
  g.font = '700 32px "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const marks = ['30', '28', '26', '24', '22', '20', '18', '16', '14', '12'];
  marks.forEach((lbl, idx) => {
    const y = 36 + idx * 48;
    g.fillText(lbl, 64, y);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    roughness: 0.78,
    metalness: 0.02,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

/** Lit PBR CanvasTexture decal for ochre silt & burnt-orange rust waterfalls under both bow anchor pockets. */
function makeBowAnchorRustDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1981;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let p = 0; p < 34; p++) {
    const cx = 256 * (0.24 + 0.52 * rnd());
    const topY = 8 + rnd() * 44;
    const len = 160 + rnd() * 320;
    const w = 5 + rnd() * 16;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    const kind = rnd();
    if (kind > 0.42) {
      // Soft ochre-silt anchor mud waterfall tapered smoothly on both edges
      grad.addColorStop(0.0, 'rgba(190, 140, 102, 0.0)');
      grad.addColorStop(0.08, 'rgba(190, 140, 102, 0.70)');
      grad.addColorStop(0.35, 'rgba(164, 108, 72, 0.48)');
      grad.addColorStop(0.72, 'rgba(130, 82, 52, 0.22)');
      grad.addColorStop(1.0, 'rgba(98, 56, 36, 0.0)');
    } else {
      grad.addColorStop(0.0, 'rgba(188, 86, 36, 0.0)');
      grad.addColorStop(0.08, 'rgba(188, 86, 36, 0.68)');
      grad.addColorStop(0.38, 'rgba(146, 62, 26, 0.44)');
      grad.addColorStop(0.76, 'rgba(104, 42, 18, 0.18)');
      grad.addColorStop(1.0, 'rgba(72, 28, 12, 0.0)');
    }
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, topY + len * 0.45, w * 0.5, len * 0.52, 0, 0, Math.PI * 2);
    g.fill();
  }
  for (let p = 0; p < 10; p++) {
    const cx = 128 + (rnd() - 0.5) * 68;
    const topY = 4 + rnd() * 20;
    const len = 220 + rnd() * 240;
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    grad.addColorStop(0.0, 'rgba(208, 152, 110, 0.0)');
    grad.addColorStop(0.10, 'rgba(208, 152, 110, 0.58)');
    grad.addColorStop(0.45, 'rgba(168, 92, 48, 0.34)');
    grad.addColorStop(1.0, 'rgba(96, 44, 22, 0.0)');
    g.fillStyle = grad;
    g.fillRect(cx - (2 + rnd() * 4), topY, 4 + rnd() * 7, len);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.84,
    roughness: 0.94,
    metalness: 0.03,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** Crisp 13-stripe U.S. ensign CanvasTexture material (returns null in headless Node.js). */
function makeUsFlagMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 136;
  const g = c.getContext('2d');
  if (!g) return null;
  const sh = c.height / 13;
  for (let i = 0; i < 13; i++) {
    g.fillStyle = i % 2 === 0 ? '#a6262a' : '#f0efe9';
    g.fillRect(0, i * sh, c.width, sh + 0.5);
  }
  const cw = c.width * 0.42;
  const ch = sh * 7;
  g.fillStyle = '#17336e';
  g.fillRect(0, 0, cw, ch);
  g.fillStyle = '#f0efe9';
  for (let r = 0; r < 5; r++) {
    for (let col = 0; col < 6; col++) {
      g.beginPath();
      g.arc(10 + col * 17.5, 9 + r * 14, 1.8, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
}

/** Lit PBR CanvasTexture decal for the lake-mud & rust wash beneath the centerline stern anchor pocket. */
function makeSternAnchorWashDecalMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1990;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let p = 0; p < 30; p++) {
    const cx = 256 * (0.20 + 0.60 * rnd());
    const len = 180 + rnd() * 320;
    const w = 8 + rnd() * 26;
    const grad = g.createLinearGradient(cx, 0, cx, len);
    const mud = rnd() > 0.45;
    grad.addColorStop(0.0, mud ? 'rgba(156, 134, 118, 0.68)' : 'rgba(128, 58, 30, 0.64)');
    grad.addColorStop(0.4, mud ? 'rgba(128, 108, 94, 0.40)' : 'rgba(98, 42, 22, 0.36)');
    grad.addColorStop(1.0, 'rgba(72, 52, 42, 0.0)');
    g.fillStyle = grad;
    g.beginPath();
    g.ellipse(cx, len * 0.45, w * 0.5, len * 0.52, 0, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.62,
    roughness: 0.94,
    metalness: 0.03,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/** 2048x256 hull-conformed belt for Poe Lock concrete scrapes, fender rubs, exposed rust scars, scupper drips & waterline haze. */
function makeHullWeatheringBeltMaterial(): THREE.MeshStandardMaterial | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 2016;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Subtle broken Poe Lock concrete-wall chalk rubs & dark rubber fender scuffs (avoid zebra stripes)
  for (let s = 0; s < 42; s++) {
    const x = rnd() * 1940;
    const y = 32 + rnd() * 192;
    const len = 45 + rnd() * 210;
    const h = 1.5 + rnd() * 4.5;
    const isChalk = rnd() > 0.42;
    const col = isChalk ? '202, 188, 176' : '38, 22, 18';
    const peakA = isChalk ? 0.14 + rnd() * 0.14 : 0.18 + rnd() * 0.16;
    const grad = g.createLinearGradient(x, y, x + len, y);
    grad.addColorStop(0.0, `rgba(${col}, 0)`);
    grad.addColorStop(0.28, `rgba(${col}, ${peakA.toFixed(3)})`);
    grad.addColorStop(0.72, `rgba(${col}, ${(peakA * 0.7).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(x, y, len, h);
  }

  // Occasional deep lock-wall abrasion scars with dark bare steel core & bright orange-rust halo (seen in 04_canal_1.jpg)
  for (let k = 0; k < 5; k++) {
    const sx = 120 + rnd() * 1760;
    const sy = 95 + rnd() * 110;
    const rx = 18 + rnd() * 42;
    const ry = 6 + rnd() * 14;
    const halo = g.createRadialGradient(sx, sy, 2, sx, sy, Math.max(rx, ry));
    halo.addColorStop(0.0, 'rgba(32, 24, 22, 0.82)');
    halo.addColorStop(0.45, 'rgba(176, 86, 30, 0.65)');
    halo.addColorStop(0.8, 'rgba(128, 54, 22, 0.26)');
    halo.addColorStop(1.0, 'rgba(92, 34, 16, 0.0)');
    g.save();
    g.translate(sx, sy);
    g.scale(1, ry / rx);
    g.fillStyle = halo;
    g.beginPath();
    g.arc(0, 0, rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // Delicate vertical deck-edge rainwater & ballast-scupper rust drips
  for (let d = 0; d < 46; d++) {
    const cx = 24 + rnd() * 2000;
    const topY = rnd() < 0.60 ? 0 : 72 + rnd() * 105;
    const len = 36 + rnd() * 135;
    const w = 1.8 + rnd() * 5.0;
    const kind = rnd();
    const col = kind > 0.35 ? '168, 76, 32' : kind > 0.14 ? '184, 174, 164' : '46, 22, 18';
    const grad = g.createLinearGradient(cx, topY, cx, topY + len);
    grad.addColorStop(0.0, `rgba(${col}, 0.34)`);
    grad.addColorStop(0.5, `rgba(${col}, 0.15)`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.fillRect(cx - w * 0.5, topY, w, len);
  }

  // Waterline mineral scum haze
  const wlGrad = g.createLinearGradient(0, 198, 0, 256);
  wlGrad.addColorStop(0.0, 'rgba(178, 166, 158, 0.0)');
  wlGrad.addColorStop(0.68, 'rgba(178, 166, 158, 0.28)');
  wlGrad.addColorStop(1.0, 'rgba(154, 142, 134, 0.42)');
  g.fillStyle = wlGrad;
  g.fillRect(0, 198, 2048, 58);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.56,
    roughness: 0.92,
    metalness: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

// -----------------------------------------------------------------------------
// Main Procedural Builder: createPaulRTregurtha
// -----------------------------------------------------------------------------

export function createPaulRTregurtha(options: TregurthaOptions = {}): THREE.Group {
  const L = options.length ?? TREGURTHA_SPECS.loa;
  const B = options.beam ?? TREGURTHA_SPECS.beam;
  const D = options.depth ?? TREGURTHA_SPECS.depth;
  const T = options.draft ?? TREGURTHA_SPECS.draft;
  const hatchCount = Math.max(20, Math.round(options.hatchCount ?? TREGURTHA_SPECS.hatchCount));
  const initialWeathering = clamp(options.weathering ?? 0.72, 0, 1);
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const pal: TregurthaPalette = { ...DEFAULT_PALETTE, ...options.colors };

  const hs = createHullScaler(L, B, D, T);
  const { sL, sB, sD, halfL, halfB, sparY, keelY } = hs;
  const driveYOffsets =
    options.driveYOffsets && options.driveYOffsets.length >= 2
      ? options.driveYOffsets
      : [-6.8 * sB, 6.8 * sB];

  const weatherUniform: TregShaderUniforms['uWeathering'] = { value: initialWeathering };
  const pbr = createTregPbrTextureSuite();
  const std = (
    color: string,
    roughness: number,
    metalness: number,
    maps: TregPbrMapSet | null = null,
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

  const m: TregMaterials = {
    hullRedBrown: applyTregWeatherShader(std(pal.hullRedBrown, 0.74, 0.22, pbr.hull, 0.52, THREE.DoubleSide), 'hull', weatherUniform),
    bottomRed: applyTregWeatherShader(std(pal.bottomRed, 0.78, 0.16, pbr.hull, 0.40, THREE.DoubleSide), 'bottom', weatherUniform),
    bootDark: applyTregWeatherShader(std(pal.bootDark, 0.68, 0.18, pbr.hull, 0.28, THREE.DoubleSide), 'boot', weatherUniform),
    deckColor: std(pal.deckColor, 0.88, 0.12, pbr.deck, 0.44, THREE.DoubleSide),
    hatchRed: std(pal.hatchRed, 0.80, 0.16, pbr.deck, 0.40),
    hatchCoaming: std(pal.deckColor, 0.82, 0.16, pbr.coaming, 0.44),
    boomRed: applyTregWeatherShader(std(pal.boomRed, 0.76, 0.22, pbr.coaming, 0.34), 'boom', weatherUniform),
    houseWhite: applyTregWeatherShader(std(pal.houseWhite, 0.58, 0.08, pbr.cabin, 0.28), 'white', weatherUniform),
    craneWhite: applyTregWeatherShader(std(pal.houseWhite, 0.58, 0.10, pbr.cabin, 0.24), 'white', weatherUniform),
    stackOrange: std(pal.stackOrange, 0.48, 0.12, pbr.stack, 0.26),
    stackBlack: std(pal.stackBlack, 0.58, 0.20, pbr.stack, 0.32),
    stackBaseBlack: std('#1c1f23', 0.64, 0.22, pbr.cabin, 0.24),
    roofGray: std(pal.roofGray, 0.84, 0.10, pbr.deck, 0.32),
    glassDark: std(pal.glassDark, 0.14, 0.72),
    safetyOrange: std(pal.safetyOrange, 0.46, 0.10),
    bronze: std(pal.bronze, 0.32, 0.78),
    steel: std(pal.steel, 0.44, 0.56, pbr.cabin, 0.20),
    darkSteel: std('#292d32', 0.56, 0.46, pbr.cabin, 0.24),
    pocketVoid: std('#100a09', 0.94, 0.04),
    beltBlack: std('#1f2226', 0.86, 0.10),
    winchRed: std('#a82e2a', 0.58, 0.20),
    winchBlue: std('#284c96', 0.58, 0.20),
    safetyYellow: std('#dfb12c', 0.52, 0.14),
    railMaroon: std('#5c2922', 0.74, 0.22),
    railWhite: std('#cfcfc8', 0.68, 0.12),
    flagBlue: std('#17336e', 0.78, 0.04),
    flagRed: std('#a6262a', 0.78, 0.04),
    bowAnchorRustDecal: makeBowAnchorRustDecalMaterial(),
    sternAnchorWashDecal: makeSternAnchorWashDecalMaterial(),
    hullWeatherBeltDecal: makeHullWeatheringBeltMaterial(),
  };

  const root = new THREE.Group();
  root.name = 'MV_Paul_R_Tregurtha';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'foreGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'aftGroup';
  root.add(foreGroup, aftGroup);

  // ---------------------------------------------------------------------------
  // 1. Hull Lofting (Split strictly at z = 0)
  // ---------------------------------------------------------------------------
  const bootBotY = -0.35 * sD;
  const bootTopY = 0.35 * sD;

  const makeStations = (z0: number, z1: number, n: number, biasBow = false, biasStern = false): number[] => {
    const arr: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      let u = t;
      if (biasBow) u = 1 - Math.cos(t * Math.PI * 0.5); // denser near z0 (bow)
      else if (biasStern) u = Math.sin(t * Math.PI * 0.5); // denser near z1 (stern)
      arr.push(lerp(z0, z1, u));
    }
    return arr;
  };
  const foreHullZ = makeStations(-halfL, 0, 48, true, false);
  const aftHullZ = makeStations(0, halfL, 48, false, true);

  // Lower anti-fouling brick-red hull + bilge turn
  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, (z) => hs.keelYAt(z), () => bootBotY, 7, true, false),
      m.bottomRed,
    ),
  );
  aftGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, (z) => hs.keelYAt(z), (z) => Math.max(hs.keelYAt(z), bootBotY), 7, true, true),
      m.bottomRed,
    ),
  );

  // Waterline boot-top scum/mineral band
  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, () => bootBotY, () => bootTopY, 2, false, false),
      m.bootDark,
    ),
  );
  aftGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, (z) => Math.max(hs.keelYAt(z), bootBotY), (z) => Math.max(hs.keelYAt(z), bootTopY), 2, false, true),
      m.bootDark,
    ),
  );

  // Main Interlake russet brown-maroon hull topsides (bootTopY .. sparY)
  foreGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, foreHullZ, () => bootTopY, () => sparY, 6, false, false),
      m.hullRedBrown,
    ),
  );
  aftGroup.add(
    new THREE.Mesh(
      buildHullBandGeometry(hs, aftHullZ, (z) => Math.max(hs.keelYAt(z), bootTopY), () => sparY, 6, false, true),
      m.hullRedBrown,
    ),
  );

  // Flat spar deck
  foreGroup.add(new THREE.Mesh(buildSparDeckGeometry(hs, foreHullZ), m.deckColor));
  aftGroup.add(new THREE.Mesh(buildSparDeckGeometry(hs, aftHullZ), m.deckColor));

  // Raised outward-flared forecastle bulwark with raked fashion plate
  foreGroup.add(buildForecastleGroup(hs, m.hullRedBrown, m.deckColor));

  // ---------------------------------------------------------------------------
  // 2. 3D Horizontal Steel Rub-Strakes, Sheer Coping & Ballast Scupper Ports
  // ---------------------------------------------------------------------------
  const rubLevels: Array<{ y: number; hh: number; depth: number; zFwd: number; zAft: number }> = [
    { y: sparY - 2.35 * sD, hh: 0.14 * sD, depth: 0.16 * sB, zFwd: -126.0 * sL, zAft: 149.0 * sL },
    { y: sparY - 4.75 * sD, hh: 0.15 * sD, depth: 0.18 * sB, zFwd: -133.0 * sL, zAft: 149.0 * sL },
    { y: sparY - 7.15 * sD, hh: 0.15 * sD, depth: 0.18 * sB, zFwd: -135.0 * sL, zAft: 148.0 * sL },
    { y: 0.65 * sD, hh: 0.13 * sD, depth: 0.16 * sB, zFwd: -126.0 * sL, zAft: 138.0 * sL },
    { y: sparY - 0.08 * sD, hh: 0.10 * sD, depth: 0.12 * sB, zFwd: -121.0 * sL, zAft: 152.5 * sL },
  ];
  for (const side of [-1, 1] as const) {
    for (const rl of rubLevels) {
      foreGroup.add(buildRubStrake(hs, side, rl.zFwd, 0, rl.y, rl.hh, rl.depth, m.hullRedBrown, 24));
      aftGroup.add(buildRubStrake(hs, side, 0, rl.zAft, rl.y, rl.hh, rl.depth, m.hullRedBrown, 24));
    }
    // Overboard ballast / discharge scupper ports along midbody (matches 01_main.jpg)
    const scupperZ = [-108, -88, -68, -48, -28, -8, 12, 32, 52, 72, 92, 112, 128];
    const portGeo = new THREE.CylinderGeometry(0.28 * sD, 0.28 * sD, 0.16 * sB, 10);
    portGeo.rotateZ(Math.PI / 2);
    for (const sz of scupperZ) {
      const z = sz * sL;
      const py = (sz % 16 === 0 ? 4.4 : 4.1) * sD;
      const hb = hs.halfBreadthAt(z, py);
      const pm = new THREE.Mesh(portGeo, m.pocketVoid);
      pm.position.set(side * (hb + 0.01), py, z);
      (z < 0 ? foreGroup : aftGroup).add(pm);
    }
  }

  // Midbody Poe Lock scrape, gouge, scupper-drip & waterline-haze weathering belts (split strictly at z = 0)
  if (m.hullWeatherBeltDecal) {
    for (const side of [-1, 1] as const) {
      foreGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          -121.0 * sL,
          -0.02 * sL,
          () => bootBotY + 0.15 * sD,
          () => sparY - 0.12 * sD,
          0.036,
          m.hullWeatherBeltDecal,
          36,
          5,
        ),
      );
      aftGroup.add(
        buildHullConformedDecal(
          hs,
          side,
          0.02 * sL,
          144.0 * sL,
          () => bootBotY + 0.15 * sD,
          () => sparY - 0.12 * sD,
          0.036,
          m.hullWeatherBeltDecal,
          36,
          5,
        ),
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Recessed Square Bow Anchor Pockets + 3D Anchors + Stem Bullnose Chock
  // ---------------------------------------------------------------------------
  {
    const ancZ = -144.6 * sL;
    const ancY = 4.95 * sD;
    const pocketW = 3.1 * sL;
    const pocketH = 2.75 * sD;
    // Outward normal yaw at the curved bow shoulder
    const dzEps = 0.6 * sL;
    const slope = (hs.halfBreadthAt(ancZ + dzEps, ancY) - hs.halfBreadthAt(ancZ - dzEps, ancY)) / (2 * dzEps);
    const shoulderYaw = Math.atan(slope);
    const bolsterMat = std('#845a44', 0.88, 0.12, pbr.hull, 0.34);
    m.hullRedBrown.userData.bolsterMat = bolsterMat;

    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(ancZ, ancY);
      const pocket = new THREE.Group();
      // Tuck pocket cleanly flush into the curved bow shoulder (verified outward normal math)
      pocket.position.set(side * (hb - 0.16 * sB), ancY, ancZ);
      pocket.rotation.y = side > 0 ? Math.PI / 2 + shoulderYaw : -Math.PI / 2 - shoulderYaw;

      // Low-profile welded steel collar protruding only ~0.12 m from hull plating
      const ft = 0.22 * sB;
      const fd = 0.24 * sB;
      pocket.add(makeBox(pocketW + ft * 2, ft, fd, m.hullRedBrown, 0, pocketH * 0.5, 0.08 * sB, 4));
      pocket.add(makeBox(pocketW + ft * 2, ft, fd, m.hullRedBrown, 0, -pocketH * 0.5 - ft, 0.08 * sB, 4));
      pocket.add(makeBox(ft, pocketH, fd, m.hullRedBrown, -pocketW * 0.5 - ft * 0.5, -pocketH * 0.5, 0.08 * sB, 4));
      pocket.add(makeBox(ft, pocketH, fd, m.hullRedBrown, pocketW * 0.5 + ft * 0.5, -pocketH * 0.5, 0.08 * sB, 4));
      // Dark recessed hawse cavity backing plate
      pocket.add(makeBox(pocketW, pocketH, 0.14 * sB, m.pocketVoid, 0, -pocketH * 0.5, 0.04 * sB, 4));
      // Sloped mud-dusted lower bolster lip flush with lower collar
      const lip = makeBox(pocketW * 0.94, 0.88 * sD, 0.25 * sB, bolsterMat, 0, -pocketH * 0.5 - 0.66 * sD, 0.06 * sB, 4);
      lip.rotation.x = -0.26;
      pocket.add(lip);
      // Stowed 3D stockless Bower anchor nestled low on the bolster
      const anchor = buildStocklessAnchor(m.darkSteel, 1.05 * Math.min(sB, sD));
      anchor.position.set(0, -0.18 * sD, 0.13 * sB);
      pocket.add(anchor);
      foreGroup.add(pocket);

      // Anchor silt & rust waterfall decal extending cleanly from bolster down to waterline
      if (m.bowAnchorRustDecal) {
        foreGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            ancZ - 1.9 * sL,
            ancZ + 1.9 * sL,
            () => -0.2 * sD,
            () => ancY - pocketH * 0.44,
            0.045,
            m.bowAnchorRustDecal,
            10,
            6,
          ),
        );
      }

      // Small dark oval mooring chock on forecastle bulwark near letter A (matches 02_detroit_01)
      const chockZ = -140.4 * sL;
      const chockY = sparY + 2.15 * sD;
      const chockX = hs.outerHalfXAt(chockZ, chockY);
      const chock = makeCyl(0.32 * sD, 0.32 * sD, 0.25 * sB, m.pocketVoid, side * chockX, chockY, chockZ, 12);
      chock.rotation.z = Math.PI / 2;
      foreGroup.add(chock);
    }

    // Centerline bow Panama chock / stem recess
    foreGroup.add(makeBox(0.95 * sB, 0.62 * sD, 0.45 * sL, m.pocketVoid, 0, sparY - 0.32 * sD, -halfL + 0.22 * sL, 3));
  }

  // ---------------------------------------------------------------------------
  // 4. Hull-Conformed Lettering, Bow Thruster Emblem & Vertical Draft Marks
  // ---------------------------------------------------------------------------
  {
    const bowNameMat = makeTextMaterial(
      [{ text: 'PAUL R. TREGURTHA', sizePx: 140, yFrac: 0.52, weight: '700' }],
      1536,
      192,
      '#f4f4ee',
    );
    const interlakeMat = makeTextMaterial(
      [
        { text: 'THE', sizePx: 62, yFrac: 0.20, weight: '600' },
        { text: 'INTERLAKE', sizePx: 120, yFrac: 0.54, weight: '700' },
        { text: 'STEAMSHIP CO.', sizePx: 64, yFrac: 0.85, weight: '600' },
      ],
      1024,
      360,
      '#f4f4ee',
    );
    const aftSideNameMat = makeTextMaterial(
      [{ text: 'PAUL R. TREGURTHA', sizePx: 128, yFrac: 0.52, weight: '700' }],
      1536,
      192,
      '#f2f2ec',
    );
    const thrusterMat = makeBowThrusterEmblemMaterial();
    const draftMat = makeDraftMarksMaterial();

    for (const side of [-1, 1] as const) {
      // Bow name on the flared upper forecastle bulwark
      if (bowNameMat) {
        foreGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            -147.8 * sL,
            -125.0 * sL,
            () => sparY + 0.52 * sD,
            () => sparY + 1.98 * sD,
            0.05,
            bowNameMat,
            24,
            2,
            true,
          ),
        );
      }
      // 3-line stacked company legend directly below the knuckle seam
      if (interlakeMat) {
        foreGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            -142.8 * sL,
            -129.8 * sL,
            () => sparY - 2.30 * sD,
            () => sparY - 0.12 * sD,
            0.05,
            interlakeMat,
            16,
            2,
          ),
        );
      }
      // Circular white bow-thruster emblem aft of both bow anchor pockets
      if (thrusterMat) {
        foreGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            -138.8 * sL,
            -137.0 * sL,
            () => 4.15 * sD,
            () => 5.65 * sD,
            0.052,
            thrusterMat,
            4,
            1,
          ),
        );
      }
      // Aft side hull name just below spar deck near stern
      if (aftSideNameMat) {
        aftGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            132.5 * sL,
            147.5 * sL,
            () => sparY - 1.55 * sD,
            () => sparY - 0.45 * sD,
            0.05,
            aftSideNameMat,
            14,
            1,
          ),
        );
      }
      // Bow vertical white draft marks positioned right along stem curve (02_detroit_01, 21_treg_miner)
      if (draftMat) {
        foreGroup.add(
          buildHullConformedDecal(
            hs,
            side,
            -153.9 * sL,
            -152.6 * sL,
            () => -0.6 * sD,
            () => 3.5 * sD,
            0.048,
            draftMat,
            4,
            1,
          ),
        );
      }
    }

    // Stern transom lettering, centerline recessed anchor pocket, chain channel & draft marks
    const sternNameMat = makeTextMaterial(
      [{ text: 'PAUL R. TREGURTHA', sizePx: 120, yFrac: 0.52, weight: '700' }],
      1024,
      160,
      '#f4f4ee',
    );
    const sternHailMat = makeTextMaterial(
      [{ text: 'WILMINGTON DEL.', sizePx: 120, yFrac: 0.52, weight: '700' }],
      1024,
      160,
      '#f4f4ee',
    );
    if (sternNameMat) {
      const mName = new THREE.Mesh(new THREE.PlaneGeometry(8.8 * sB, 1.15 * sD), sternNameMat);
      mName.position.set(-7.6 * sB, sparY - 1.5 * sD, halfL + 0.06);
      aftGroup.add(mName);
    }
    if (sternHailMat) {
      const mHail = new THREE.Mesh(new THREE.PlaneGeometry(8.0 * sB, 1.15 * sD), sternHailMat);
      mHail.position.set(7.6 * sB, sparY - 1.5 * sD, halfL + 0.06);
      aftGroup.add(mHail);
    }
    if (draftMat) {
      const mSternDraft = new THREE.Mesh(new THREE.PlaneGeometry(1.1 * sB, 4.1 * sD), draftMat);
      mSternDraft.position.set(-2.5 * sB, -0.3 * sD, halfL + 0.06);
      aftGroup.add(mSternDraft);
    }

    // Centerline stern anchor pocket & vertical raised chain guard channel (01_main.jpg, 06_canal_3.jpg)
    const sternPocketY = sparY - 1.8 * sD;
    aftGroup.add(makeBox(2.2 * sB, 2.0 * sD, 0.25 * sL, m.pocketVoid, 0, sternPocketY - 1.0 * sD, halfL - 0.02, 4));
    aftGroup.add(makeBox(2.6 * sB, 0.24 * sD, 0.42 * sL, m.hullRedBrown, 0, sternPocketY + 0.96 * sD, halfL + 0.08, 4));
    for (const sx of [-1, 1] as const) {
      aftGroup.add(makeBox(0.22 * sB, 2.2 * sD, 0.42 * sL, m.hullRedBrown, sx * 1.19 * sB, sternPocketY - 1.1 * sD, halfL + 0.08, 4));
      // Vertical steel chain-guard rib running all the way down the transom centerline
      aftGroup.add(makeBox(0.18 * sB, sparY - 2.9 * sD - hs.keelYAt(halfL), 0.34 * sL, m.hullRedBrown, sx * 0.42 * sB, hs.keelYAt(halfL), halfL + 0.06, 4));
    }
    const sternAnchor = buildStocklessAnchor(m.darkSteel, 0.85 * Math.min(sB, sD));
    sternAnchor.position.set(0, sternPocketY - 0.05 * sD, halfL + 0.20 * sL);
    aftGroup.add(sternAnchor);

    if (m.sternAnchorWashDecal) {
      const wash = new THREE.Mesh(
        new THREE.PlaneGeometry(3.2 * sB, 8.6 * sD),
        m.sternAnchorWashDecal,
      );
      wash.position.set(0, sternPocketY - 5.2 * sD, halfL + 0.045);
      aftGroup.add(wash);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Twin Skegs, Twin 4-Bladed Propellers & Articulated Twin Rudders
  // ---------------------------------------------------------------------------
  const propellers: THREE.Group[] = [];
  const rudders: THREE.Object3D[] = [];
  // Centerline skeg fin under stern tunnel
  aftGroup.add(makeBox(0.85 * sB, 5.2 * sD, 16.0 * sL, m.bottomRed, 0, keelY + 0.2 * sD, 141.0 * sL, 6));

  const propDiam = TREGURTHA_SPECS.propDiameter * Math.min(sB, sD);
  const propY = -4.65 * sD;
  const propZ = 145.6 * sL;
  const rudderZ = 149.8 * sL;
  for (const dy of driveYOffsets) {
    const px = dy;
    // Lateral propeller shaft skeg/bossing extending aft from hull rise
    aftGroup.add(makeBox(1.15 * sB, 3.6 * sD, 19.0 * sL, m.bottomRed, px, -5.0 * sD, 134.5 * sL, 6));
    const shaft = makeRod(
      new THREE.Vector3(px, propY, 136.0 * sL),
      new THREE.Vector3(px, propY, propZ),
      0.34 * Math.min(sB, sD),
      m.steel,
      10,
    );
    aftGroup.add(shaft);
    const prop = buildPropeller(propDiam, m.bronze, m.steel);
    prop.position.set(px, propY, propZ);
    aftGroup.add(prop);
    propellers.push(prop);

    const rudder = buildRudderPivot(3.4 * sL, 6.2 * sD, 0.42 * sB, m.bottomRed);
    rudder.position.set(px, -4.3 * sD, rudderZ);
    aftGroup.add(rudder);
    rudders.push(rudder);
  }

  // ---------------------------------------------------------------------------
  // 6. Forward Mast House, Black Mast with Interlake Orange Collar & Bow Gear
  // ---------------------------------------------------------------------------
  const fcDeckY = sparY + 1.9 * sD;
  const fwdRadar = new THREE.Group();
  let mastForeY = fcDeckY + 14.2 * sD;
  const mastForeZ = -138.5 * sL;
  {
    // White enclosed mast house protruding slightly above forecastle bulwark (02_detroit_01, 08_soo)
    const mhH = 3.6 * sD;
    const mhTopY = fcDeckY + mhH;
    foreGroup.add(makeBox(3.8 * sB, mhH, 4.4 * sL, m.houseWhite, 0, fcDeckY, mastForeZ, 4));
    foreGroup.add(makeBox(4.3 * sB, 0.22 * sD, 4.9 * sL, m.houseWhite, 0, mhTopY, mastForeZ, 4));
    // Dark recessed side & front windows
    for (const side of [-1, 1] as const) {
      foreGroup.add(makeBox(0.12 * sB, 0.9 * sD, 0.85 * sL, m.glassDark, side * 1.91 * sB, mhTopY - 1.45 * sD, mastForeZ - 0.3 * sL, 2));
    }
    foreGroup.add(makeBox(0.95 * sB, 0.9 * sD, 0.12 * sL, m.glassDark, 0, mhTopY - 1.45 * sD, mastForeZ - 2.21 * sL, 2));

    // Black forward mast with Interlake international-orange collar band near base
    const mastH = 10.6 * sD;
    foreGroup.add(makeCyl(0.28 * sB, 0.42 * sB, mastH, m.stackBlack, 0, mhTopY + mastH * 0.5, mastForeZ, 12));
    foreGroup.add(makeCyl(0.42 * sB, 0.44 * sB, 1.05 * sD, m.stackOrange, 0, mhTopY + 1.45 * sD, mastForeZ, 12));
    // Railed crow's-nest service platform around mast mid-height
    const platY = mhTopY + 2.55 * sD;
    foreGroup.add(makeBox(3.4 * sB, 0.16 * sD, 2.2 * sL, m.darkSteel, 0, platY, mastForeZ, 3));
    addRectRails(foreGroup, -1.65 * sB, 1.65 * sB, mastForeZ - 1.05 * sL, mastForeZ + 1.05 * sL, platY + 0.16 * sD, 1.15 * sD, 1.7, m.stackBlack);
    // Cross-tree yardarms & white forward searchlight drum
    foreGroup.add(makeBox(4.8 * sB, 0.18 * sD, 0.22 * sL, m.stackBlack, 0, mhTopY + 7.2 * sD, mastForeZ, 3));
    foreGroup.add(makeBox(3.2 * sB, 0.16 * sD, 0.18 * sL, m.stackBlack, 0, mhTopY + 9.2 * sD, mastForeZ, 3));
    const slDrum = makeCyl(0.32 * sD, 0.32 * sD, 0.85 * sL, m.houseWhite, 0, mhTopY + 5.6 * sD, mastForeZ - 0.55 * sL, 10);
    slDrum.rotation.x = Math.PI / 2;
    foreGroup.add(slDrum);
    // Twin forward masthead hoop guards & rotating radar scanner
    fwdRadar.position.set(0, mhTopY + 8.3 * sD, mastForeZ - 0.35 * sL);
    fwdRadar.add(makeBox(2.2 * sB, 0.16 * sD, 0.22 * sL, m.houseWhite, 0, 0, 0, 2));
    fwdRadar.add(makeCyl(0.18 * sB, 0.22 * sB, 0.38 * sD, m.steel, 0, -0.22 * sD, 0, 8));
    foreGroup.add(fwdRadar);
    // Twin angled stays flanking forward mast base
    for (const side of [-1, 1] as const) {
      foreGroup.add(makeRod(
        new THREE.Vector3(side * 1.45 * sB, mhTopY, mastForeZ + 1.4 * sL),
        new THREE.Vector3(0, mhTopY + 5.2 * sD, mastForeZ),
        0.06 * sB,
        m.stackBlack,
        6,
      ));
    }
    mastForeY = mhTopY + mastH + 0.4 * sD;

    // Small white bow camera / steering-pole stanchion tucked cleanly behind the stem bulwark (02_detroit_01, 08_soo)
    const stemZ = -halfL + 3.2 * sL;
    foreGroup.add(makeCyl(0.16 * sB, 0.22 * sB, 2.35 * sD, m.houseWhite, 0, fcDeckY + 1.17 * sD, stemZ, 8));
    foreGroup.add(makeBox(0.85 * sB, 0.16 * sD, 0.58 * sL, m.houseWhite, 0, fcDeckY + 2.35 * sD, stemZ, 2));
    foreGroup.add(makeCyl(0.11 * sD, 0.11 * sD, 1.15 * sL, m.houseWhite, 0, fcDeckY + 2.68 * sD, stemZ - 0.15 * sL, 8));
    // Tall black aft-forecastle kingpost/antenna mast right behind fashion plate (02_detroit_01, 04_canal_1)
    const kpZ = -121.6 * sL;
    foreGroup.add(makeCyl(0.14 * sB, 0.22 * sB, 7.6 * sD, m.stackBlack, 0, sparY + 3.8 * sD, kpZ, 8));
    foreGroup.add(makeRod(new THREE.Vector3(0, sparY + 6.9 * sD, kpZ), new THREE.Vector3(0, sparY + 4.8 * sD, kpZ - 4.8 * sL), 0.04 * sB, m.stackBlack, 5));

    // Forward bulwark mooring winches & vents tucked inside forecastle
    for (const side of [-1, 1] as const) {
      foreGroup.add(makeBox(2.2 * sB, 1.1 * sD, 1.8 * sL, m.darkSteel, side * 6.5 * sB, fcDeckY, -135.0 * sL, 3));
      foreGroup.add(makeCyl(0.55 * sB, 0.55 * sB, 1.2 * sD, m.winchRed, side * 9.5 * sB, fcDeckY + 0.6 * sD, -132.5 * sL, 10));
    }
  }

  // ---------------------------------------------------------------------------
  // 7. Spar Deck: 36 Closely-Spaced Hatches, Maroon Railings, Gantry Rails & White Hatch Crane
  // ---------------------------------------------------------------------------
  const hatchStartZ = -114.2 * sL;
  const hatchEndZ = 106.2 * sL;
  const halfCount = Math.floor(hatchCount / 2);
  const hatchForeSpan = -2.2 * sL - hatchStartZ;
  const hatchAftSpan = hatchEndZ - 2.2 * sL;
  const hatchW = 19.6 * sB;
  const coamingH = 0.68 * sD;
  const coverH = 0.34 * sD;

  const foreHatchCenters: number[] = [];
  const hatchPitchFore = hatchForeSpan / halfCount;
  for (let i = 0; i < halfCount; i++) {
    const zc = hatchStartZ + hatchPitchFore * (i + 0.5);
    foreHatchCenters.push(zc);
    const hl = hatchPitchFore * 0.78;
    foreGroup.add(makeBox(hatchW, coamingH, hl, m.hatchCoaming, 0, sparY, zc, 6));
    foreGroup.add(makeBox(hatchW + 0.36 * sB, coverH, hl + 0.32 * sL, m.hatchRed, 0, sparY + coamingH, zc, 8));
    // Central lifting pad-eye lug + transverse stiffening ribs
    foreGroup.add(makeBox(0.95 * sB, 0.24 * sD, 0.55 * sL, m.safetyYellow, 0, sparY + coamingH + coverH, zc, 2));
    for (const sx of [-6.0, 6.0]) {
      foreGroup.add(makeBox(0.18 * sB, 0.14 * sD, hl + 0.12 * sL, m.boomRed, sx * sB, sparY + coamingH + coverH, zc, 4));
    }
  }
  const aftCount = hatchCount - halfCount;
  const hatchPitchAft = hatchAftSpan / aftCount;
  for (let i = 0; i < aftCount; i++) {
    const zc = 2.2 * sL + hatchPitchAft * (i + 0.5);
    const hl = hatchPitchAft * 0.78;
    aftGroup.add(makeBox(hatchW, coamingH, hl, m.hatchCoaming, 0, sparY, zc, 6));
    aftGroup.add(makeBox(hatchW + 0.36 * sB, coverH, hl + 0.32 * sL, m.hatchRed, 0, sparY + coamingH, zc, 8));
    aftGroup.add(makeBox(0.95 * sB, 0.24 * sD, 0.55 * sL, m.safetyYellow, 0, sparY + coamingH + coverH, zc, 2));
    for (const sx of [-6.0, 6.0]) {
      aftGroup.add(makeBox(0.18 * sB, 0.14 * sD, hl + 0.12 * sL, m.boomRed, sx * sB, sparY + coamingH + coverH, zc, 4));
    }
  }

  // Continuous gantry crane rails & starboard ballast/utility piping (split cleanly at z = 0)
  for (const side of [-1, 1] as const) {
    foreGroup.add(makeBox(0.32 * sB, 0.24 * sD, 117.5 * sL, m.darkSteel, side * 11.45 * sB, sparY, -58.75 * sL, 6));
    aftGroup.add(makeBox(0.32 * sB, 0.24 * sD, 111.0 * sL, m.darkSteel, side * 11.45 * sB, sparY, 55.5 * sL, 6));
  }
  const forePipe = makeCyl(0.18 * sD, 0.18 * sD, 117.5 * sL, m.steel, 13.6 * sB, sparY + 0.26 * sD, -58.75 * sL, 8);
  forePipe.rotation.x = Math.PI / 2;
  foreGroup.add(forePipe);
  const aftPipe = makeCyl(0.18 * sD, 0.18 * sD, 114.0 * sL, m.steel, 13.6 * sB, sparY + 0.26 * sD, 57.0 * sL, 8);
  aftPipe.rotation.x = Math.PI / 2;
  aftGroup.add(aftPipe);

  // Maroon spar deck side railings & stanchions (NOT white — matches 04_canal_1, 05_canal_2, 19_freed)
  const buildSideRail = (z0: number, z1: number, parent: THREE.Group, xSide: -1 | 1): void => {
    const pts: number[] = [];
    const nSt = Math.max(2, Math.round((z1 - z0) / (3.4 * sL)));
    for (let i = 0; i <= nSt; i++) {
      const z = lerp(z0, z1, i / nSt);
      const x = xSide * (hs.halfBreadthAt(z, sparY) - 0.18 * sB);
      pts.push(x, sparY, z, x, sparY + 1.18 * sD, z);
      if (i < nSt) {
        const zN = lerp(z0, z1, (i + 1) / nSt);
        const xN = xSide * (hs.halfBreadthAt(zN, sparY) - 0.18 * sB);
        for (const ry of [0.58 * sD, 1.15 * sD]) {
          pts.push(x, sparY + ry, z, xN, sparY + ry, zN);
        }
      }
    }
    parent.add(makeLineSegments(pts, '#6a2e26'));
  };
  for (const side of [-1, 1] as const) {
    buildSideRail(-119.5 * sL, 0, foreGroup, side);
    buildSideRail(0, 152.5 * sL, aftGroup, side);
  }
  // Stern fantail maroon rail across transom
  {
    const xEnd = hs.halfBreadthAt(halfL - 0.2 * sL, sparY) - 0.2 * sB;
    addRectRails(aftGroup, -xEnd, xEnd, halfL - 0.35 * sL, halfL - 0.25 * sL, sparY, 1.18 * sD, 3.0, m.railMaroon);
  }

  // White Travelling Hatch Crane ("Iron Deckhand") strictly inside foreGroup (matches 07_boom.jpg)
  const hatchCrane = new THREE.Group();
  {
    const idx = clamp(options.craneHatchIndex ?? 14, 0, Math.max(0, foreHatchCenters.length - 1));
    const cz = foreHatchCenters[idx] ?? -24.0 * sL;
    hatchCrane.position.set(0, sparY, Math.min(cz, -8.5 * sL));
    const railX = 11.45 * sB;
    const beamY = 2.85 * sD;
    for (const side of [-1, 1] as const) {
      // Wheel bogies & safety-yellow end bumpers
      hatchCrane.add(makeBox(0.95 * sB, 0.55 * sD, 5.2 * sL, m.darkSteel, side * railX, 0.24 * sD, 0, 3));
      hatchCrane.add(makeBox(0.98 * sB, 0.38 * sD, 0.45 * sL, m.safetyYellow, side * railX, 0.30 * sD, -2.75 * sL, 2));
      hatchCrane.add(makeBox(0.98 * sB, 0.38 * sD, 0.45 * sL, m.safetyYellow, side * railX, 0.30 * sD, 2.75 * sL, 2));
      // Twin white portal legs rising to bridge girder
      for (const lz of [-1.7 * sL, 1.7 * sL]) {
        hatchCrane.add(makeRod(
          new THREE.Vector3(side * railX, 0.72 * sD, lz),
          new THREE.Vector3(side * railX, beamY + 0.5 * sD, lz * 0.45),
          0.22 * sB,
          m.craneWhite,
          6,
        ));
      }
    }
    // Wide white overhead box-girder bridge straddling hatches
    hatchCrane.add(makeBox(railX * 2 + 1.8 * sB, 1.25 * sD, 2.15 * sL, m.craneWhite, 0, beamY, 0, 6));
    // Trolley & hoist drum housing centered on girder
    hatchCrane.add(makeBox(3.2 * sB, 0.85 * sD, 2.4 * sL, m.steel, 0, beamY + 1.25 * sD, 0, 3));
    // Crisp black "M/V PAUL R. TREGURTHA" text on girder forward & aft sides (visible in 07_boom.jpg)
    const craneLabelMat = makeTextMaterial(
      [{ text: 'M/V PAUL R. TREGURTHA', sizePx: 110, yFrac: 0.52, weight: '700' }],
      1024,
      128,
      '#1e242a',
    );
    if (craneLabelMat) {
      const fTxt = new THREE.Mesh(new THREE.PlaneGeometry(14.0 * sB, 0.78 * sD), craneLabelMat);
      fTxt.position.set(0, beamY + 0.62 * sD, -1.11 * sL);
      fTxt.rotation.y = Math.PI;
      hatchCrane.add(fTxt);
      const aTxt = new THREE.Mesh(new THREE.PlaneGeometry(14.0 * sB, 0.78 * sD), craneLabelMat);
      aTxt.position.set(0, beamY + 0.62 * sD, 1.11 * sL);
      hatchCrane.add(aTxt);
    }
    foreGroup.add(hatchCrane);
  }

  // ---------------------------------------------------------------------------
  // 8. Aft Superstructure, Pilothouse, Twin Side-by-Side Funnels & Aft Details
  // ---------------------------------------------------------------------------
  const houseFwdZ = 119.5 * sL;
  const houseAftZ = 147.8 * sL;
  const houseLen = houseAftZ - houseFwdZ;
  const houseCz = (houseFwdZ + houseAftZ) * 0.5;
  const houseW = 27.6 * sB; // 86% of beam — wide monolithic Tregurtha block
  const deckH = 3.13 * sD;
  const deck3TopY = sparY + deckH * 3; // +9.40 m above sparY
  const deck4TopY = deck3TopY + 2.9 * sD; // +12.30 m above sparY
  const phTopY = deck4TopY + 2.8 * sD; // +15.10 m above sparY

  // Main 3-deck white monolith block
  aftGroup.add(makeBox(houseW, deckH * 3, houseLen, m.houseWhite, 0, sparY, houseCz, 8));
  // Subtle horizontal drip-mold trim strips between decks
  for (const ty of [sparY + deckH, sparY + deckH * 2, deck3TopY]) {
    aftGroup.add(makeBox(houseW + 0.35 * sB, 0.16 * sD, houseLen + 0.3 * sL, m.houseWhite, 0, ty - 0.08 * sD, houseCz, 8));
  }
  aftGroup.add(makeBox(houseW + 0.1 * sB, 0.14 * sD, houseLen + 0.1 * sL, m.roofGray, 0, deck3TopY, houseCz, 8));
  addRectRails(aftGroup, -houseW * 0.49, houseW * 0.49, houseFwdZ + 0.2 * sL, houseAftZ - 0.2 * sL, deck3TopY + 0.14 * sD, 1.15 * sD, 3.4, m.railWhite);

  // Forward face Deck 3: 5 tall galley/lounge windows per side flanking the boom turret (05_canal_2, 20_freighters_soo)
  const windowTrim = std('#555b62', 0.72, 0.28);
  const alcoveShadow = std('#565c64', 0.86, 0.10);
  const addFramedWin = (
    w: number,
    h: number,
    d: number,
    x: number,
    y0: number,
    z: number,
    axis: 'x' | 'z',
  ): void => {
    const fw = axis === 'z' ? w + 0.18 * sB : 0.10 * sB;
    const fd = axis === 'x' ? d + 0.18 * sL : 0.10 * sL;
    const fx = axis === 'x' ? x - Math.sign(x) * 0.03 * sB : x;
    const fz = axis === 'z' ? z + (z > houseCz ? -0.03 * sL : 0.03 * sL) : z;
    aftGroup.add(makeBox(fw, h + 0.16 * sD, fd, windowTrim, fx, y0 - 0.08 * sD, fz, 2));
    aftGroup.add(makeBox(w, h, d, m.glassDark, x, y0, z, 2));
  };
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < 5; i++) {
      const wx = side * (6.2 + i * 1.55) * sB;
      addFramedWin(1.12 * sB, 1.65 * sD, 0.14 * sL, wx, sparY + deckH * 2 + 0.72 * sD, houseFwdZ - 0.04 * sL, 'z');
    }
    // Smaller cabin windows on forward face Decks 1 & 2 flanking turret
    for (const dy of [0, 1]) {
      for (const wx of [7.2, 10.6]) {
        addFramedWin(0.75 * sB, 0.88 * sD, 0.14 * sL, side * wx * sB, sparY + dy * deckH + 1.15 * sD, houseFwdZ - 0.04 * sL, 'z');
      }
    }
    // Port & starboard sides: 3 sparse clean horizontal rows of square cabin windows (01_main, 06_canal_3)
    const sideWinZ = [123.5, 128.5, 133.5, 138.5, 143.5];
    for (const dy of [0, 1, 2]) {
      for (const wz of sideWinZ) {
        addFramedWin(0.14 * sB, 0.82 * sD, 0.82 * sL, side * (houseW * 0.5 + 0.03 * sB), sparY + dy * deckH + 1.18 * sD, wz * sL, 'x');
      }
    }
    // Wide rectangular lounge window cluster on Deck 3 side forward quarter (visible in 06_canal_3)
    aftGroup.add(makeBox(0.14 * sB, 1.35 * sD, 3.8 * sL, m.glassDark, side * (houseW * 0.5 + 0.03 * sB), sparY + deckH * 2 + 0.9 * sD, 125.0 * sL, 2));
    for (const mz of [123.8, 125.0, 126.2]) {
      aftGroup.add(makeBox(0.18 * sB, 1.35 * sD, 0.12 * sL, m.houseWhite, side * (houseW * 0.5 + 0.03 * sB), sparY + deckH * 2 + 0.9 * sD, mz * sL, 2));
    }
    // External vertical access ladder cage near forward corner of side wall (01_main, 06_canal_3)
    const lx = side * (houseW * 0.5 + 0.25 * sB);
    const lz = houseFwdZ + 1.6 * sL;
    for (const dz of [-0.28, 0.28]) {
      aftGroup.add(makeRod(new THREE.Vector3(lx, sparY, lz + dz * sL), new THREE.Vector3(lx, deck3TopY + 0.8 * sD, lz + dz * sL), 0.04 * sB, m.steel, 5));
    }
    for (let r = 1; r <= 12; r++) {
      const ry = sparY + (r / 12) * deckH * 3;
      aftGroup.add(makeRod(new THREE.Vector3(lx, ry, lz - 0.28 * sL), new THREE.Vector3(lx, ry, lz + 0.28 * sL), 0.025 * sB, m.steel, 4));
    }
  }

  // Aft transom face gallery porch, windows, diagonal companionway stairs, life rings & U.S. ensign (06_canal_3, 11_outbound, 18_delivery)
  {
    const aftZ = houseAftZ + 0.04 * sL;
    // Recessed central gallery shadow alcove & dark steel doorways behind Decks 1-2 balconies (06_canal_3, 18_delivery)
    aftGroup.add(makeBox(10.2 * sB, deckH * 1.92, 0.16 * sL, alcoveShadow, 0, sparY + 0.08 * sD, aftZ - 0.03 * sL, 4));
    for (const dx of [-3.0, 0.0, 3.0]) {
      aftGroup.add(makeBox(1.05 * sB, 2.15 * sD, 0.18 * sL, m.darkSteel, dx * sB, sparY + 0.12 * sD, aftZ + 0.02 * sL, 2));
      aftGroup.add(makeBox(1.05 * sB, 2.15 * sD, 0.18 * sL, m.darkSteel, dx * sB, sparY + deckH + 0.18 * sD, aftZ + 0.02 * sL, 2));
    }
    aftGroup.add(makeBox(11.4 * sB, 0.18 * sD, 2.2 * sL, m.houseWhite, 0, sparY + deckH, aftZ + 0.9 * sL, 6));
    addRectRails(aftGroup, -5.6 * sB, 5.6 * sB, aftZ, aftZ + 1.95 * sL, sparY + deckH + 0.18 * sD, 1.12 * sD, 2.6, m.railWhite);
    aftGroup.add(makeBox(11.4 * sB, 0.18 * sD, 1.8 * sL, m.houseWhite, 0, sparY + deckH * 2, aftZ + 0.7 * sL, 6));
    addRectRails(aftGroup, -5.6 * sB, 5.6 * sB, aftZ, aftZ + 1.55 * sL, sparY + deckH * 2 + 0.18 * sD, 1.12 * sD, 2.6, m.railWhite);
    // Aft face dark windows with subtle gray frames across Decks 1-3
    for (const dy of [0, 1, 2]) {
      for (const wx of [-10.8, -7.8, -3.5, 0, 3.5, 7.8, 10.8]) {
        if (dy < 2 && Math.abs(wx) <= 4.0) continue;
        addFramedWin(0.85 * sB, 0.85 * sD, 0.14 * sL, wx * sB, sparY + dy * deckH + 1.15 * sD, aftZ, 'z');
      }
    }
    // Exterior diagonal white companionway stairs climbing across aft face (1->2->3->4)
    const addStairFlight = (a: THREE.Vector3, b: THREE.Vector3): void => {
      const len = a.distanceTo(b);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const plank = makeBox(len, 0.18 * sD, 0.88 * sL, m.houseWhite, 0, -0.09 * sD, 0, 3);
      plank.position.copy(mid);
      plank.rotation.z = ang;
      aftGroup.add(plank);
      for (const dz of [-0.42, 0.42]) {
        aftGroup.add(makeRod(a.clone().add(new THREE.Vector3(0, 0.95 * sD, dz * sL)), b.clone().add(new THREE.Vector3(0, 0.95 * sD, dz * sL)), 0.035 * sB, m.railWhite, 5));
        aftGroup.add(makeRod(a.clone().add(new THREE.Vector3(0, 0.1 * sD, dz * sL)), a.clone().add(new THREE.Vector3(0, 0.95 * sD, dz * sL)), 0.03 * sB, m.railWhite, 4));
        aftGroup.add(makeRod(b.clone().add(new THREE.Vector3(0, 0.1 * sD, dz * sL)), b.clone().add(new THREE.Vector3(0, 0.95 * sD, dz * sL)), 0.03 * sB, m.railWhite, 4));
      }
    };
    addStairFlight(new THREE.Vector3(5.2 * sB, sparY + deckH + 0.15 * sD, aftZ + 1.0 * sL), new THREE.Vector3(0.4 * sB, sparY + deckH * 2 + 0.15 * sD, aftZ + 1.0 * sL));
    addStairFlight(new THREE.Vector3(-0.2 * sB, sparY + deckH * 2 + 0.15 * sD, aftZ + 0.9 * sL), new THREE.Vector3(-5.8 * sB, deck3TopY + 0.15 * sD, aftZ + 0.55 * sL));
    addStairFlight(new THREE.Vector3(7.4 * sB, deck3TopY + 0.15 * sD, 141.5 * sL), new THREE.Vector3(2.8 * sB, deck4TopY + 0.15 * sD, 139.8 * sL));

    // Orange-and-white lifebuoys mounted on aft rails
    const buoyGeo = new THREE.TorusGeometry(0.42 * sD, 0.12 * sD, 8, 16);
    for (const [bx, by] of [[-8.6, sparY + deckH * 2 + 0.65], [8.6, sparY + deckH * 2 + 0.65], [0, deck3TopY + 0.65]] as const) {
      const buoy = new THREE.Mesh(buoyGeo, m.safetyOrange);
      buoy.position.set(bx * sB, by * sD, aftZ + 0.35 * sL);
      aftGroup.add(buoy);
    }

    // U.S. ensign flag staff on aft centerline balcony (13-stripe CanvasTexture ensign waving gently astern-port)
    const fsZ = aftZ + 1.45 * sL;
    aftGroup.add(makeRod(new THREE.Vector3(0, sparY + deckH * 1.1, fsZ), new THREE.Vector3(0, sparY + deckH * 2.55, fsZ + 1.25 * sL), 0.045 * sB, m.railWhite, 6));
    const flagMat = makeUsFlagMaterial();
    const flagGroup = new THREE.Group();
    flagGroup.position.set(0, sparY + deckH * 2.48, fsZ + 1.18 * sL);
    flagGroup.rotation.y = 0.42;
    if (flagMat) {
      const fMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.92 * sB, 1.02 * sD), flagMat);
      fMesh.position.set(0.96 * sB, -0.51 * sD, 0);
      flagGroup.add(fMesh);
    } else {
      flagGroup.add(makeBox(1.85 * sB, 1.05 * sD, 0.06 * sL, m.flagRed, 0.92 * sB, -0.52 * sD, 0, 2));
    }
    aftGroup.add(flagGroup);

    // Twin tall vertical white lattice provisions/derrick stanchions at port & stbd aft corners of Deck 3 (06_canal_3, 18_delivery)
    for (const side of [-1, 1] as const) {
      const tx = side * (houseW * 0.48);
      const tz = houseAftZ - 0.85 * sL;
      const th = 7.4 * sD;
      for (const ox of [-0.36, 0.36]) {
        for (const oz of [-0.36, 0.36]) {
          aftGroup.add(makeRod(
            new THREE.Vector3(tx + ox * sB, deck3TopY, tz + oz * sL),
            new THREE.Vector3(tx + ox * 0.6 * sB, deck3TopY + th, tz + oz * 0.6 * sL),
            0.05 * sB,
            m.railWhite,
            5,
          ));
        }
      }
      for (let k = 1; k <= 8; k++) {
        const y0 = deck3TopY + ((k - 1) / 8) * th;
        const y1 = deck3TopY + (k / 8) * th;
        aftGroup.add(makeRod(new THREE.Vector3(tx - 0.3 * sB, y0, tz - 0.3 * sL), new THREE.Vector3(tx + 0.3 * sB, y1, tz - 0.3 * sL), 0.03 * sB, m.railWhite, 4));
        aftGroup.add(makeRod(new THREE.Vector3(tx - 0.3 * sB, y1, tz + 0.3 * sL), new THREE.Vector3(tx + 0.3 * sB, y0, tz + 0.3 * sL), 0.03 * sB, m.railWhite, 4));
      }
    }
  }

  // Deck 4 officer tier (stepped aft to z = 139.5 m)
  const d4AftZ = 139.5 * sL;
  const d4W = 20.4 * sB;
  aftGroup.add(makeBox(d4W, deck4TopY - deck3TopY, d4AftZ - houseFwdZ, m.houseWhite, 0, deck3TopY, (houseFwdZ + d4AftZ) * 0.5, 8));
  aftGroup.add(makeBox(d4W + 0.2 * sB, 0.14 * sD, d4AftZ - houseFwdZ + 0.2 * sL, m.roofGray, 0, deck4TopY, (houseFwdZ + d4AftZ) * 0.5, 8));
  addRectRails(aftGroup, -d4W * 0.49, d4W * 0.49, houseFwdZ + 0.15 * sL, d4AftZ - 0.15 * sL, deck4TopY + 0.14 * sD, 1.12 * sD, 3.0, m.railWhite);
  for (const side of [-1, 1] as const) {
    for (const wz of [123.5, 128.0, 132.5, 136.5]) {
      addFramedWin(0.14 * sB, 0.85 * sD, 0.85 * sL, side * (d4W * 0.5 + 0.03 * sB), deck3TopY + 1.05 * sD, wz * sL, 'x');
    }
  }

  // Deck 5 Pilothouse & Open Bridge Wings
  const phFwdZ = 119.8 * sL;
  const phAftZ = 128.8 * sL;
  const phLen = phAftZ - phFwdZ;
  const phCz = (phFwdZ + phAftZ) * 0.5;
  const phW = 18.6 * sB;
  const phH = phTopY - deck4TopY;
  aftGroup.add(makeBox(phW, phH, phLen, m.houseWhite, 0, deck4TopY, phCz, 6));
  // Wrap-around dark glass band + sill/brow drip trim + weathered white window mullions
  const winY0 = deck4TopY + 1.1 * sD;
  const winH = 1.18 * sD;
  aftGroup.add(makeBox(phW + 0.24 * sB, 0.11 * sD, phLen + 0.24 * sL, windowTrim, 0, winY0 - 0.10 * sD, phCz, 4));
  aftGroup.add(makeBox(phW + 0.24 * sB, 0.09 * sD, phLen + 0.24 * sL, windowTrim, 0, winY0 + winH + 0.01 * sD, phCz, 4));
  aftGroup.add(makeBox(phW + 0.12 * sB, winH, phLen + 0.12 * sL, m.glassDark, 0, winY0, phCz, 4));
  for (let i = -5; i <= 5; i++) {
    aftGroup.add(makeBox(0.16 * sB, winH + 0.06 * sD, 0.18 * sL, m.houseWhite, i * 1.65 * sB, winY0 - 0.03 * sD, phFwdZ - 0.08 * sL, 2));
    aftGroup.add(makeBox(0.16 * sB, winH + 0.06 * sD, 0.18 * sL, m.houseWhite, i * 1.65 * sB, winY0 - 0.03 * sD, phAftZ + 0.08 * sL, 2));
  }
  for (const side of [-1, 1] as const) {
    for (const wz of [121.6, 123.6, 125.6, 127.4]) {
      aftGroup.add(makeBox(0.18 * sB, winH + 0.06 * sD, 0.16 * sL, m.houseWhite, side * (phW * 0.5 + 0.08 * sB), winY0 - 0.03 * sD, wz * sL, 2));
    }
  }
  // Overhanging white visor brow + weathered dark-gray non-skid flying bridge roof pad
  aftGroup.add(makeBox(phW + 1.4 * sB, 0.24 * sD, phLen + 1.5 * sL, m.houseWhite, 0, phTopY, phCz - 0.2 * sL, 6));
  aftGroup.add(makeBox(phW + 0.9 * sB, 0.08 * sD, phLen + 1.0 * sL, m.roofGray, 0, phTopY + 0.24 * sD, phCz - 0.2 * sL, 6));
  addRectRails(aftGroup, -phW * 0.48, phW * 0.48, phFwdZ - 0.15 * sL, phAftZ + 0.15 * sL, phTopY + 0.32 * sD, 1.1 * sD, 2.8, m.railWhite);
  // Open bridge wings extending out to ±13.8 m with white dodger bulwarks
  for (const side of [-1, 1] as const) {
    const wingW = (13.8 * sB) - (phW * 0.5);
    const wingCx = side * (phW * 0.5 + wingW * 0.5);
    aftGroup.add(makeBox(wingW, 0.24 * sD, 4.4 * sL, m.roofGray, wingCx, deck4TopY, phFwdZ + 2.4 * sL, 4));
    aftGroup.add(makeBox(wingW, 1.05 * sD, 0.18 * sL, m.houseWhite, wingCx, deck4TopY + 0.24 * sD, phFwdZ + 0.25 * sL, 4));
    aftGroup.add(makeBox(0.18 * sB, 1.05 * sD, 4.4 * sL, m.houseWhite, side * 13.7 * sB, deck4TopY + 0.24 * sD, phFwdZ + 2.4 * sL, 4));
  }

  // Twin side-by-side tapered black & Interlake-orange funnels (01_main, 06_canal_3, 11_outbound, 18_delivery)
  const funnels = new THREE.Group();
  const stkBaseZ = 134.8 * sL;
  // Shared jet-black lower exhaust trunk on Deck 4 roof
  funnels.add(makeBox(8.4 * sB, 2.1 * sD, 6.2 * sL, m.stackBaseBlack, 0, deck4TopY, stkBaseZ, 5));
  for (const side of [-1, 1] as const) {
    const cx = side * 2.45 * sB;
    const baseY = deck4TopY + 2.08 * sD;
    const hLow = 3.25 * sD;
    const hBand = 1.60 * sD;
    const hTop = 1.45 * sD;
    // Gently inward-tapering rectangular funnel stack sections (3.35x5.25 -> 2.65x4.45)
    funnels.add(makeTaperedCasing(3.35 * sB, 5.25 * sL, 3.00 * sB, 4.86 * sL, hLow, m.stackBlack, cx, baseY, stkBaseZ, 4));
    funnels.add(makeTaperedCasing(3.04 * sB, 4.90 * sL, 2.86 * sB, 4.68 * sL, hBand, m.stackOrange, cx, baseY + hLow, stkBaseZ, 4));
    funnels.add(makeTaperedCasing(2.82 * sB, 4.64 * sL, 2.65 * sB, 4.45 * sL, hTop, m.stackBlack, cx, baseY + hLow + hBand, stkBaseZ, 4));
    // Twin beveled black exhaust uptakes per casing (4 pipes total!)
    const pipeTopY = baseY + hLow + hBand + hTop + 0.35 * sD;
    for (const pz of [-0.90, 0.90]) {
      const pipe = makeCyl(0.44 * sB, 0.50 * sB, 1.65 * sD, m.stackBlack, cx, pipeTopY, stkBaseZ + pz * sL, 12, 3);
      pipe.rotation.x = 0.08;
      funnels.add(pipe);
    }
  }
  aftGroup.add(funnels);

  // Main black open-lattice radar mast, primary & aux rotating scanners, twin white radomes
  const primaryRadar = new THREE.Group();
  const auxRadar = new THREE.Group();
  const aftMastZ = 126.8 * sL;
  let mastAftY = phTopY + 9.2 * sD;
  {
    const baseY = phTopY + 0.24 * sD;
    const mh = 8.8 * sD;
    for (const ox of [-0.65, 0.65]) {
      for (const oz of [-0.55, 0.55]) {
        aftGroup.add(makeRod(
          new THREE.Vector3(ox * sB, baseY, aftMastZ + oz * sL),
          new THREE.Vector3(ox * 0.42 * sB, baseY + mh, aftMastZ + oz * 0.42 * sL),
          0.075 * sB,
          m.stackBlack,
          6,
        ));
      }
    }
    aftGroup.add(makeBox(4.8 * sB, 0.22 * sD, 0.28 * sL, m.stackBlack, 0, baseY + 5.8 * sD, aftMastZ, 3));
    aftGroup.add(makeBox(3.4 * sB, 0.18 * sD, 0.22 * sL, m.stackBlack, 0, baseY + 7.6 * sD, aftMastZ, 3));

    primaryRadar.position.set(0, baseY + 6.3 * sD, aftMastZ - 0.35 * sL);
    primaryRadar.add(makeBox(3.6 * sB, 0.22 * sD, 0.32 * sL, m.houseWhite, 0, 0, 0, 2));
    primaryRadar.add(makeCyl(0.24 * sB, 0.28 * sB, 0.5 * sD, m.steel, 0, -0.26 * sD, 0, 8));
    aftGroup.add(primaryRadar);

    auxRadar.position.set(0, baseY + 8.0 * sD, aftMastZ + 0.15 * sL);
    auxRadar.add(makeBox(2.4 * sB, 0.16 * sD, 0.24 * sL, m.houseWhite, 0, 0, 0, 2));
    aftGroup.add(auxRadar);

    // Twin flanking white SATCOM radomes on flying bridge roof
    for (const side of [-1, 1] as const) {
      aftGroup.add(makeCyl(0.18 * sB, 0.24 * sB, 1.3 * sD, m.steel, side * 6.8 * sB, baseY + 0.65 * sD, aftMastZ - 1.2 * sL, 8));
      const dome = new THREE.Mesh(new THREE.SphereGeometry(0.75 * sD, 14, 10), m.houseWhite);
      dome.position.set(side * 6.8 * sB, baseY + 1.85 * sD, aftMastZ - 1.2 * sL);
      aftGroup.add(dome);
    }
    mastAftY = baseY + mh + 0.3 * sD;
  }

  // ---------------------------------------------------------------------------
  // 9. Centerline Loop-Belt Elevator Turret & Stowed 260-ft Boom (strictly inside aftGroup)
  // ---------------------------------------------------------------------------
  const boom = new THREE.Group();
  {
    const turretAftZ = houseFwdZ; // Flush against forward face of aft house (119.5 m)
    const turretFwdZ = 110.0 * sL;
    const turretLen = turretAftZ - turretFwdZ;
    const turretCz = (turretAftZ + turretFwdZ) * 0.5;
    // Angled lower hopper base seated on spar deck (x = 0 dead on centerline!) with side structural ribs
    aftGroup.add(makeBox(6.8 * sB, 2.8 * sD, turretLen * 0.92, m.boomRed, 0, sparY, turretCz + 0.3 * sL, 6));
    // Boxy industrial loop-belt elevator enclosure (8.8 m wide) with sloped side chute cheeks
    aftGroup.add(makeBox(8.8 * sB, 6.4 * sD, turretLen, m.boomRed, 0, sparY + 2.8 * sD, turretCz, 6));
    for (const sx of [-4.4, -2.2, 2.2, 4.4]) {
      aftGroup.add(makeBox(0.24 * sB, 6.5 * sD, 0.28 * sL, m.boomRed, sx * sB, sparY + 2.75 * sD, turretFwdZ - 0.1 * sL, 4));
    }
    for (const side of [-1, 1] as const) {
      const cheek = makeBox(1.2 * sB, 2.8 * sD, 4.2 * sL, m.boomRed, side * 3.8 * sB, sparY + 1.0 * sD, turretCz - 0.6 * sL, 4);
      cheek.rotation.z = side * 0.36;
      aftGroup.add(cheek);
    }
    // Sloped upper hoist machinery penthouse staying below pilothouse sightline
    aftGroup.add(makeBox(6.4 * sB, 2.1 * sD, turretLen * 0.72, m.boomRed, 0, sparY + 9.2 * sD, turretCz + 0.9 * sL, 5));
    // Side exterior catwalk platforms & maroon railings
    for (const side of [-1, 1] as const) {
      aftGroup.add(makeBox(1.1 * sB, 0.16 * sD, turretLen + 0.6 * sL, m.boomRed, side * 4.9 * sB, sparY + 4.8 * sD, turretCz, 4));
    }
    addRectRails(aftGroup, -5.4 * sB, 5.4 * sB, turretFwdZ - 0.3 * sL, turretAftZ - 0.1 * sL, sparY + 4.96 * sD, 1.12 * sD, 3.0, m.railMaroon);

    // 260-ft (79.25 m) stowed steel truss boom extending forward, angled UPWARD +3.4° & ~1.4° to starboard!
    const pivotZ = 111.5 * sL;
    const pivotY = sparY + 2.3 * sD;
    boom.position.set(0, pivotY, pivotZ);
    // Rotate around +X by +0.059 rad: negative-Z tip rises in +Y!
    // Rotate around +Y by -0.024 rad: negative-Z tip sweeps gently to +X (starboard)!
    boom.rotation.order = 'YXZ';
    boom.rotation.y = -0.024;
    boom.rotation.x = 0.059;
    aftGroup.add(boom);

    const bLen = TREGURTHA_SPECS.boomLength * sL; // 79.25 m
    const bays = 26;
    const bayLen = bLen / bays;
    const botHW = (3.4 * 0.5) * sB;
    const topHW = (2.1 * 0.5) * sB;
    const trussH = 3.2 * sD;

    const pt = (f: number, isTop: boolean, s: -1 | 1): THREE.Vector3 => {
      const taper = f > 0.85 ? lerp(1, 0.62, (f - 0.85) / 0.15) : 1;
      const z = -f * bLen;
      const x = s * (isTop ? topHW : botHW) * taper;
      const y = isTop ? trussH * taper : 0;
      return new THREE.Vector3(x, y, z);
    };

    // Main chords, diagonals, top cross-ties & lower transverse frames
    for (let i = 0; i < bays; i++) {
      const f0 = i / bays;
      const f1 = (i + 1) / bays;
      for (const s of [-1, 1] as const) {
        boom.add(makeRod(pt(f0, false, s), pt(f1, false, s), 0.13 * sB, m.boomRed, 5));
        boom.add(makeRod(pt(f0, true, s), pt(f1, true, s), 0.12 * sB, m.boomRed, 5));
        // Alternating Warren diagonal web
        const dA = i % 2 === 0 ? pt(f0, false, s) : pt(f0, true, s);
        const dB = i % 2 === 0 ? pt(f1, true, s) : pt(f1, false, s);
        boom.add(makeRod(dA, dB, 0.075 * sB, m.boomRed, 4));
        // Vertical post at bay boundary
        boom.add(makeRod(pt(f0, false, s), pt(f0, true, s), 0.07 * sB, m.boomRed, 4));
      }
      if (i % 2 === 0) {
        boom.add(makeRod(pt(f0, true, -1), pt(f0, true, 1), 0.075 * sB, m.boomRed, 4));
        boom.add(makeRod(pt(f0, false, -1), pt(f0, false, 1), 0.08 * sB, m.boomRed, 4));
      }
    }
    // Dark rubber conveyor belt trough + arched maroon corrugated weather hood
    boom.add(makeBox(1.8 * sB, 0.28 * sD, bLen, m.beltBlack, 0, 0.25 * sD, -bLen * 0.5, 8));
    boom.add(makeBox(2.25 * sB, 0.65 * sD, bLen * 0.96, m.boomRed, 0, 0.72 * sD, -bLen * 0.48, 8));
    // Discharge tip chute head
    boom.add(makeBox(2.9 * sB, 1.8 * sD, 2.2 * sL, m.boomRed, 0, -0.35 * sD, -bLen, 4));
    // Open A-frame steel deck stowage cradle truss under boom mid-section (strictly inside aftGroup!)
    {
      const cx = 1.3 * sB;
      const cz = 54.0 * sL;
      const topY = sparY + 4.95 * sD;
      for (const sx of [-1, 1] as const) {
        aftGroup.add(makeRod(new THREE.Vector3(cx + sx * 2.5 * sB, sparY, cz - 0.65 * sL), new THREE.Vector3(cx + sx * 1.65 * sB, topY, cz - 0.65 * sL), 0.16 * sB, m.boomRed, 6));
        aftGroup.add(makeRod(new THREE.Vector3(cx + sx * 2.5 * sB, sparY, cz + 0.65 * sL), new THREE.Vector3(cx + sx * 1.65 * sB, topY, cz + 0.65 * sL), 0.16 * sB, m.boomRed, 6));
        aftGroup.add(makeRod(new THREE.Vector3(cx + sx * 2.2 * sB, sparY, cz - 0.65 * sL), new THREE.Vector3(cx + sx * 1.75 * sB, topY, cz + 0.65 * sL), 0.08 * sB, m.boomRed, 4));
      }
      aftGroup.add(makeBox(4.0 * sB, 0.42 * sD, 1.55 * sL, m.boomRed, cx, topY - 0.2 * sD, cz, 4));
    }

    // Multi-part wire-rope luffing hoist bridle anchored to turret crown sheaves (07_boom, 19_freed)
    const blockWorld = new THREE.Vector3(0.95 * sB, pivotY + 3.2 * sD + Math.sin(0.059) * (bLen * 0.52), pivotZ - bLen * 0.52);
    for (const sx of [-2.1, 0, 2.1]) {
      const anchorPt = new THREE.Vector3(sx * sB, sparY + 10.65 * sD, turretFwdZ + 1.15 * sL);
      aftGroup.add(makeBox(0.55 * sB, 0.65 * sD, 0.75 * sL, m.darkSteel, anchorPt.x, anchorPt.y - 0.35 * sD, anchorPt.z, 2));
      aftGroup.add(makeRod(
        anchorPt,
        new THREE.Vector3(blockWorld.x + sx * 0.24 * sB, blockWorld.y, blockWorld.z),
        0.03 * sB,
        m.darkSteel,
        5,
      ));
    }
    aftGroup.add(makeBox(1.5 * sB, 0.75 * sD, 1.15 * sL, m.darkSteel, blockWorld.x, blockWorld.y - 0.38 * sD, blockWorld.z, 2));
  }

  // ---------------------------------------------------------------------------
  // 10. Enclosed Orange-Over-White Survival Lifeboats, Davits & Stern Winches
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    const lbX = side * 14.6 * sB;
    const lbZ = 127.5 * sL;
    const lbY = sparY + 2.65 * sD;
    // Lower white hull capsule
    const lbLow = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5), m.houseWhite);
    lbLow.scale.set(1.38 * sB, 0.98 * sD, 4.35 * sL);
    lbLow.position.set(lbX, lbY, lbZ);
    aftGroup.add(lbLow);
    // Upper international-orange survival canopy
    const lbTop = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), m.safetyOrange);
    lbTop.scale.set(1.38 * sB, 1.05 * sD, 4.35 * sL);
    lbTop.position.set(lbX, lbY, lbZ);
    aftGroup.add(lbTop);
    // White hull flange rub-rail band dividing orange canopy & white hull
    const lbFlange = new THREE.Mesh(new THREE.CylinderGeometry(1.42 * sB, 1.42 * sB, 0.14 * sD, 16), m.houseWhite);
    lbFlange.scale.set(1.0, 1.0, 4.35 / 1.42);
    lbFlange.position.set(lbX, lbY, lbZ);
    aftGroup.add(lbFlange);
    // Angled gravity davit A-frames meeting lifting hooks cleanly at bow & stern of capsule
    for (const dz of [-3.35 * sL, 3.35 * sL]) {
      const baseX = side * (houseW * 0.5 + 0.04 * sB);
      const head = new THREE.Vector3(lbX, lbY + 1.35 * sD, lbZ + dz);
      aftGroup.add(makeRod(new THREE.Vector3(baseX, sparY, lbZ + dz), head, 0.14 * sB, m.darkSteel, 6));
      aftGroup.add(makeRod(new THREE.Vector3(lbX + side * 0.5 * sB, sparY, lbZ + dz), head, 0.12 * sB, m.darkSteel, 6));
      aftGroup.add(makeRod(head, new THREE.Vector3(lbX, lbY + 0.35 * sD, lbZ + dz), 0.06 * sB, m.steel, 5));
    }
  }

  // Stern fantail mooring winches & colored line drums (visible in 06_canal_3 & 11_outbound)
  for (let i = 0; i < 6; i++) {
    aftGroup.add(makeCyl(0.55 * sB, 0.55 * sB, 1.35 * sD, m.winchRed, (-10.8 + (i % 3) * 1.45) * sB, sparY + 0.68 * sD, (150.2 + Math.floor(i / 3) * 1.65) * sL, 10));
  }
  for (let i = 0; i < 4; i++) {
    aftGroup.add(makeCyl(0.55 * sB, 0.55 * sB, 1.35 * sD, m.winchBlue, (9.4 + (i % 2) * 1.45) * sB, sparY + 0.68 * sD, (150.2 + Math.floor(i / 2) * 1.65) * sL, 10));
  }

  // Shadow flags & canonical ship-space shader attributes
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material;
    const isTransparent = Array.isArray(mat) ? mat.some((mt) => mt.transparent) : mat.transparent;
    if (!isTransparent) {
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
    }
  });
  bakeTregurthaShipSpaceAttributes(root, hs);

  // Commanding aft pilothouse eye just ahead of forward bridge glazing looking down all 36 hatches
  const bridgeEye = new THREE.Vector3(0, deck4TopY + 1.65 * sD, phFwdZ - 0.35 * sL);

  const equipment: TregurthaEquipmentAnchors = {
    sideSpanM: 27.2 * sB,
    sideY: deck4TopY + 1.35 * sD,
    sideZ: phFwdZ + 1.8 * sL,
    mastForeY,
    mastForeZ,
    mastAftY,
    mastAftZ: aftMastZ,
    sternY: sparY + 2.4 * sD,
    sternZ: halfL - 0.3 * sL,
    searchlightOrigin: new THREE.Vector3(0, phTopY + 0.55 * sD, phFwdZ - 0.25 * sL),
    whistleOrigin: new THREE.Vector3(0, deck4TopY + 6.2 * sD, stkBaseZ - 2.6 * sL),
  };

  const setWeathering = (level = 0.72): void => {
    const w = clamp(level, 0, 1);
    weatherUniform.value = w;

    const hullNormS = 0.24 + w * 0.44;
    m.hullRedBrown.normalScale.set(hullNormS, hullNormS);
    m.hullRedBrown.roughness = lerp(0.54, 0.84, w);
    const bolsterMat = m.hullRedBrown.userData.bolsterMat as THREE.MeshStandardMaterial | undefined;
    if (bolsterMat) {
      bolsterMat.normalScale.set(hullNormS * 0.72, hullNormS * 0.72);
      bolsterMat.roughness = lerp(0.64, 0.92, w);
    }
    m.bottomRed.normalScale.set(hullNormS * 0.78, hullNormS * 0.78);
    m.bottomRed.roughness = lerp(0.62, 0.88, w);
    m.bootDark.normalScale.set(hullNormS * 0.65, hullNormS * 0.65);
    m.bootDark.roughness = lerp(0.52, 0.80, w);

    const deckNormS = 0.22 + w * 0.36;
    m.deckColor.normalScale.set(deckNormS, deckNormS);
    m.deckColor.roughness = lerp(0.70, 0.95, w);
    m.hatchRed.normalScale.set(deckNormS * 0.9, deckNormS * 0.9);
    m.hatchRed.roughness = lerp(0.62, 0.88, w);
    m.hatchCoaming.normalScale.set(deckNormS, deckNormS);
    m.hatchCoaming.roughness = lerp(0.62, 0.90, w);
    m.boomRed.normalScale.set(deckNormS * 0.8, deckNormS * 0.8);
    m.boomRed.roughness = lerp(0.58, 0.86, w);

    const cabNormS = 0.18 + w * 0.28;
    m.houseWhite.normalScale.set(cabNormS, cabNormS);
    m.houseWhite.roughness = lerp(0.46, 0.72, w);
    m.craneWhite.normalScale.set(cabNormS, cabNormS);
    m.craneWhite.roughness = lerp(0.48, 0.74, w);

    const stkNormS = 0.16 + w * 0.24;
    m.stackBlack.normalScale.set(stkNormS, stkNormS);
    m.stackBlack.roughness = lerp(0.46, 0.72, w);
    m.stackOrange.normalScale.set(stkNormS * 0.9, stkNormS * 0.9);
    m.stackOrange.roughness = lerp(0.38, 0.58, w);

    if (m.bowAnchorRustDecal) {
      m.bowAnchorRustDecal.opacity = w * 0.88;
      m.bowAnchorRustDecal.visible = w > 0.01;
    }
    if (m.sternAnchorWashDecal) {
      m.sternAnchorWashDecal.opacity = w * 0.68;
      m.sternAnchorWashDecal.visible = w > 0.01;
    }
    if (m.hullWeatherBeltDecal) {
      m.hullWeatherBeltDecal.opacity = w * 0.48;
      m.hullWeatherBeltDecal.visible = w > 0.01;
    }
  };
  setWeathering(initialWeathering);

  const dispose = (): void => {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh | THREE.LineSegments;
      if (mesh.geometry) geos.add(mesh.geometry);
      const rawMat = mesh.material;
      if (rawMat) {
        const arr = Array.isArray(rawMat) ? rawMat : [rawMat];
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

  const parts: TregurthaParts = {
    specs: TREGURTHA_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders,
    propellers,
    primaryRadar,
    auxRadar,
    fwdRadar,
    hatchCrane,
    boom,
    funnels,
    equipment,
    setWeathering,
    dispose,
  };

  root.userData.paulRTregurtha = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildTregurthaMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createPaulRTregurtha({
    length,
    beam,
    depth,
    draft,
    hatchCount: vis.hatchCount ?? 36,
    driveYOffsets: def.driveUnits.length >= 2 ? def.driveUnits.map((du) => du.y) : undefined,
    weathering: 0.72,
    colors: {
      ...(vis.hullColor ? { hullRedBrown: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomRed: vis.bottomColor } : {}),
      ...(vis.deckColor ? { deckColor: vis.deckColor } : {}),
      ...(vis.houseColor ? { houseWhite: vis.houseColor } : {}),
      ...(vis.stackColor ? { stackOrange: vis.stackColor } : {}),
    },
  });

  const parts = group.userData.paulRTregurtha as TregurthaParts;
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

export default createPaulRTregurtha;
