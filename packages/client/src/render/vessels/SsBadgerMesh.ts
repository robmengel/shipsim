// Procedural Three.js 3D model of the historic Lake Michigan coal-fired carferry
// SS Badger (built 1952-1953 by Christy Corporation, Sturgeon Bay, WI, Hull No. 370;
// National Historic Landmark; U.S. Route 10; Lake Michigan Carferry / LMC livery).
//
// Modeled directly from real photographs (zero synthetic/AI references):
//   - Wikimedia Commons Category:Badger (ship, 1953):
//       01_port_side.jpg (pixel-calibrated port broadside, 1 px = 0.1119 m)
//       02_broadside_2014.jpg (starboard broadside, 3 lifeboats + open sea gate)
//       03_heading_east.jpg (port stern 3/4, closed sea gate & US 10 / NHL markings)
//       05_2025_arriving.jpg & 07_2025_manitowoc.jpg (port bow 3/4, 2 lifeboats + orange rescue boat)
//       06_2026_ludington.jpg (starboard bow 3/4, 3 white lifeboats in Welin davits)
//       08_lmc_logo_closeup.jpg (squat black LMC funnel & pilothouse roof gear)
//       09_stern_loading.jpg & 12_stern_docked_us10.jpg (open car-deck stern & raised sea gate)
//       10_docked_manitowoc.jpg (curved pilothouse, wing balconies, Welin gravity davits)
//       22_badger_spartan.jpg (dead-ahead bow, twin recessed anchor pockets)
//   - Official ssbadger.com photographs:
//       33_850_0420_sm.jpg (close-up rounded promenade openings, railings, Welin davits)
//       34_bowfull.jpg (open bow passenger deck, flared white bulwark ribs, blue lounge chairs)
//       35_bow1.jpg (curved Texas house, NHL plaque, benches, 17-pane pilothouse, radars)
//       37_amenities_boat.jpg (head-on bow 3/4, anchor pockets, pilothouse detail)
//       38_p88615.jpg (1952 side-launch showing icebreaker cutaway forefoot)
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 410'-6" (125.12 m) LOA on design waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Split cleanly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0) for midship breakup.

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

const FT = 0.3048;

export const BADGER_SPECS = {
  loa: 410.5 * FT, // 125.12 m
  lbp: (392 + 8 / 12) * FT, // 119.68 m
  beam: 59.5 * FT, // 18.14 m moulded
  mainDeckDepth: 24.0 * FT, // 7.32 m (internal car deck)
  sparDeckDepth: 42.5 * FT, // 12.95 m (continuous steel hull girder)
  designDraft: 18.5 * FT, // 5.64 m loaded summer draft
  lightDraft: 14.0 * FT, // 4.27 m
  mastheadHeight: 106.75 * FT, // 32.54 m keel to masthead
  propDiameter: (13 + 10 / 12) * FT, // 4.22 m cast-steel 4-blade propellers (x2)
  propOffsetX: 3.2, // m port/starboard from centerline
  rudderSpan: 4.5, // m
  rudderChord: 3.33, // m (~15.0 m^2 single balanced centerline rudder)
  bilgeRadius: 2.25, // m
} as const;

export interface SsBadgerPalette {
  /** Matte charcoal-black steel hull shell & funnel body. */
  hullBlack: string;
  /** Subtle dark oxide red-brown anti-fouling lower hull / boot-top. */
  bottomOxide: string;
  /** Crisp marine white: promenade band, Texas house, pilothouse, lifeboats, upper shelter. */
  superWhite: string;
  /** Signature crimson-red horizontal accent stripe & LMC funnel disc. */
  stripeRed: string;
  /** Medium battleship gray: Boat Deck fascia, flared bow bulwark band, boiler casing trunk. */
  fasciaGray: string;
  /** Charcoal non-skid passenger outdoor decks (bow deck, sun deck, boat deck). */
  deckCharcoal: string;
  /** Slightly lighter steel gray for car deck interior & winches. */
  steelGray: string;
  /** Dark slate tinted glass for pilothouse, promenade, and salon windows. */
  glassDark: string;
  /** Warm subtle interior glow tint inside promenade & cabin lights. */
  warmLamp: string;
  /** Safety orange for port aft fast rescue / MOB boat & lifebuoys. */
  safetyOrange: string;
  /** Cast steel / bronze metallic for twin propellers & whistle. */
  propBronze: string;
  /** Royal blue canvas for iconic SS Badger bow/sun-deck lounge chairs. */
  chairBlue: string;
  /** Deep shadow recess tone for open car deck interior & anchor pockets. */
  recessDark: string;
  /** Antique brass/bronze for National Historic Landmark plaque & ship bell. */
  brass: string;
}

export interface SsBadgerOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  /** Initial stern sea gate opening: 0 = underway closed/tilted, 1 = docked raised horizontal. */
  seaGateOpen?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<SsBadgerPalette>;
}

export interface SsBadgerEquipmentAnchors {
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

export interface SsBadgerParts {
  specs: typeof BADGER_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  propellers: THREE.Group[];
  primaryRadar: THREE.Group;
  auxRadar: THREE.Group;
  seaGatePivot: THREE.Group;
  setSeaGateOpen: (openFrac: number) => void;
  funnelFore: THREE.Group;
  funnelAft: THREE.Group;
  equipment: SsBadgerEquipmentAnchors;
  dispose: () => void;
}

const DEFAULT_PALETTE: SsBadgerPalette = {
  hullBlack: '#282e34',
  bottomOxide: '#4a251e',
  superWhite: '#e6eaee',
  stripeRed: '#be262d',
  fasciaGray: '#7e8790',
  deckCharcoal: '#333a42',
  steelGray: '#5f6870',
  glassDark: '#121b24',
  warmLamp: '#ffdfa0',
  safetyOrange: '#d84a1e',
  propBronze: '#a99573',
  chairBlue: '#18549f',
  recessDark: '#0e1217',
  brass: '#b38b45',
};

interface BadgerMaterials {
  hullBlack: THREE.MeshStandardMaterial;
  matteBlack: THREE.MeshStandardMaterial;
  bottomOxide: THREE.MeshStandardMaterial;
  superWhite: THREE.MeshStandardMaterial;
  lifeboatWhite: THREE.MeshStandardMaterial;
  stripeRed: THREE.MeshStandardMaterial;
  fasciaGray: THREE.MeshStandardMaterial;
  deckCharcoal: THREE.MeshStandardMaterial;
  carDeckSteel: THREE.MeshStandardMaterial;
  steelGray: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  glassDark: THREE.MeshStandardMaterial;
  safetyOrange: THREE.MeshStandardMaterial;
  propBronze: THREE.MeshStandardMaterial;
  chairBlue: THREE.MeshStandardMaterial;
  recessDark: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  anchorSteel: THREE.MeshStandardMaterial;
  radarBlue: THREE.MeshStandardMaterial;
  wireRope: THREE.MeshStandardMaterial;
  warmGlow: THREE.MeshStandardMaterial;
}

interface PbrTexSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

interface BadgerPbrSuite {
  hull: PbrTexSet;
  cabin: PbrTexSet;
  deck: PbrTexSet;
  carDeck: PbrTexSet;
  stack: PbrTexSet;
  glass: PbrTexSet;
  canvas: PbrTexSet;
  lifeboat: PbrTexSet;
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smooth01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/** Scales BoxGeometry UVs to world-metric coordinates so steel seams & grit never stretch. */
function applyWorldBoxUvs(
  geo: THREE.BoxGeometry,
  tileU = 6.0,
  tileV = 4.0,
): void {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uvs = geo.getAttribute('uv');
  if (!pos || !norm || !uvs) return;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (nx > 0.5) {
      uvs.setXY(i, z / tileU, y / tileV);
    } else if (ny > 0.5) {
      uvs.setXY(i, x / tileU, z / tileU);
    } else {
      uvs.setXY(i, x / tileU, y / tileV);
    }
  }
  uvs.needsUpdate = true;
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y0: number,
  z: number,
  uvTileU = 6.0,
  uvTileV = 4.0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyWorldBoxUvs(geo, uvTileU, uvTileV);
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
// Calibrated Hull Lines (measured from 01_port_side.jpg grid_port.png & launch photo)
// -----------------------------------------------------------------------------

interface BadgerHull {
  L: number;
  halfL: number;
  B: number;
  halfB: number;
  D: number;
  T: number;
  sL: number;
  sB: number;
  sD: number;
  carDeckY: number;
  /** Top edge of black hull shell / floor of white Cabin/Promenade band. */
  cabinDeckY: (z: number) => number;
  /** Height of white Cabin/Promenade band (m). */
  whiteBandH: (z: number) => number;
  /** Height of crimson red stripe (m). */
  redStripeH: number;
  /** Height of gray Boat Deck fascia / flared bow bulwark (m). */
  grayFasciaH: (z: number) => number;
  /** Top edge of Boat Deck (below bow bulwark rise). */
  boatDeckY: (z: number) => number;
  /** Outer top edge of gray fascia (rises higher around bow deck bulwark). */
  sheerTopY: (z: number) => number;
  /** Bow stem Z coordinate at height y (raked forward + cutaway icebreaker forefoot). */
  stemZAtY: (y: number) => number;
  /** Stern hull-side outer profile Z coordinate at height y (creates scalloped open car-deck stern). */
  sternSideZAtY: (y: number) => number;
  /** Underwater stern skeg termination ahead of rudder/propellers. */
  sternSkegZAtY: (y: number) => number;
  /** Moulded hull half-breadth x >= 0 at (z, y). */
  halfBreadthAt: (z: number, y: number) => number;
  /** Half-breadth at Cabin/Promenade deck level. */
  cabinHalfBreadth: (z: number) => number;
}

function createBadgerHull(L: number, B: number, D: number, T: number): BadgerHull {
  const sL = L / BADGER_SPECS.loa;
  const sB = B / BADGER_SPECS.beam;
  const sD = D / BADGER_SPECS.sparDeckDepth;
  const halfL = L * 0.5;
  const halfB = B * 0.5;

  // Main car deck sits at 24'-0" moulded depth above keel (~1.68 m above loaded WL).
  const carDeckY = BADGER_SPECS.mainDeckDepth * sD - T;

  // Photogrammetric sheer line from grid_port.png (01_port_side.jpg):
  // Bow (z = -62.56): black top ~9.96 m; midships (z = 0): ~9.08 m; stern (z = +57): ~9.26 m.
  const cabinDeckY = (z: number): number => {
    const midY = 9.08 * sD - (T - BADGER_SPECS.designDraft * sD);
    if (z < 0) {
      const u = clamp(-z / halfL, 0, 1);
      return midY + 0.96 * sD * Math.pow(u, 1.85);
    }
    const u = clamp(z / (58.0 * sL), 0, 1);
    return midY + 0.22 * sD * Math.pow(u, 1.9);
  };

  const whiteBandH = (z: number): number => {
    const bowExtra = 0.24 * sD * smooth01((-z - 42.0 * sL) / (18.0 * sL));
    return 1.72 * sD + bowExtra;
  };

  const redStripeH = 0.34 * sD;

  // Gray Boat Deck fascia aft (~0.62 m) rises into solid flared bow bulwark (~1.18 m) fwd of z = -40.1 m.
  const grayFasciaH = (z: number): number => {
    const bowRise = smooth01((-z - 39.2 * sL) / (3.2 * sL));
    return lerp(0.62, 1.18, bowRise) * sD;
  };

  const boatDeckY = (z: number): number => cabinDeckY(z) + whiteBandH(z) + redStripeH + 0.62 * sD;
  const sheerTopY = (z: number): number => cabinDeckY(z) + whiteBandH(z) + redStripeH + grayFasciaH(z);

  // Icebreaker cutaway forefoot (38_p88615.jpg launch photo) curving up to slightly raked flared bow stem.
  const stemZAtY = (y: number): number => {
    const h = clamp(y + T, 0, 22.0 * sD);
    const wlH = T;
    if (h < wlH) {
      // Sweeping icebreaker forefoot cutaway from keel (z = -54.5 m) to WL (z = -60.55 m):
      const t = h / Math.max(0.5, wlH);
      const cut = Math.pow(t, 0.56);
      return -lerp(54.2 * sL, 60.55 * sL, cut);
    }
    // Straight raked bow flaring forward to upper bow cap (z = -62.56 m at y ≈ 13.7 m):
    const topY = sheerTopY(-halfL) + 0.2 * sD;
    const t = clamp((y - 0) / Math.max(0.5, topY), 0, 1.12);
    return -lerp(60.55 * sL, 62.56 * sL, t);
  };

  // Dramatic scalloped open-stern wing profile (01_port_side.jpg, 02_broadside_2014.jpg, 03_heading_east.jpg):
  // Lower hull apron extends aft to z = +61.4 m at car-deck level, then curves sharply forward
  // to z = +57.2 m around the open car deck up to the stern overhang at y ≈ 9.2 m.
  const sternSideZAtY = (y: number): number => {
    if (y < 0.0) {
      // Below WL stern tapers gently aft from skeg heel toward overhanging counter lip.
      const t = clamp((y + T) / Math.max(0.5, T), 0, 1);
      return lerp(54.2 * sL, 62.56 * sL, Math.pow(t, 0.65));
    }
    if (y <= carDeckY + 0.55 * sD) {
      return 62.56 * sL;
    }
    const topScallop = cabinDeckY(58.0 * sL);
    const t = clamp((y - (carDeckY + 0.55 * sD)) / Math.max(0.5, topScallop - (carDeckY + 0.55 * sD)), 0, 1);
    // Scalloped concave arch moving forward up to the overhanging aft gallery corner:
    return lerp(62.56 * sL, 57.3 * sL, Math.pow(t, 0.72));
  };

  const sternSkegZAtY = (y: number): number => {
    const t = clamp((y + T) / Math.max(0.5, T + 0.4 * sD), 0, 1);
    return lerp(50.0 * sL, 59.8 * sL, t * t * 0.75 + t * 0.25);
  };

  const halfBreadthAt = (z: number, y: number): number => {
    const h = clamp(y + T, 0, 22.0 * sD);
    const bilgeR = BADGER_SPECS.bilgeRadius * Math.min(sB, sD);

    // Subtle upper bow flare above WL (22_badger_spartan.jpg & 37_amenities_boat.jpg).
    const flare = z < -34.0 * sL && y > 0.5 * sD
      ? 0.62 * sB * smooth01((-z - 34.0 * sL) / (26.0 * sL)) * smooth01((y - 0.5 * sD) / (11.5 * sD))
      : 0;

    if (z <= 0) {
      const zStem = stemZAtY(y);
      if (z <= zStem) return 0;
      const bowShoulderZ = -27.5 * sL;
      let wFrac = 1.0;
      if (z < bowShoulderZ) {
        const span = Math.max(0.25, bowShoulderZ - zStem);
        const u = clamp((bowShoulderZ - z) / span, 0, 1);
        // Carferry fine waterline entry flaring to fuller upper passenger deck bow (22_badger_spartan.jpg):
        const wlBlend = smooth01(h / (12.8 * sD));
        const powU = lerp(1.48, 1.88, wlBlend);
        const powW = lerp(0.86, 0.62, wlBlend);
        wFrac = Math.pow(Math.max(0, 1 - Math.pow(u, powU)), powW);
      }
      const localHalfB = Math.max(0, halfB * wFrac + flare * wFrac * 1.15);
      // Slight inward tumblehome near extreme upper side along midbody? Badger sides are nearly vertical/plumb.
      const localBilge = Math.min(bilgeR, localHalfB * 0.62);
      if (h < localBilge && localBilge > 1e-3) {
        const dy = localBilge - h;
        const inset = localBilge - Math.sqrt(Math.max(0, localBilge * localBilge - dy * dy));
        return Math.max(0, localHalfB - inset);
      }
      return localHalfB;
    }

    // Afterbody (z > 0): boxy wide carferry counter above waterline, tapering underwater to twin-screw skeg.
    const zEnd = sternSideZAtY(y);
    const sternShoulderZ = 31.0 * sL;
    let wFrac = 1.0;
    if (z > sternShoulderZ) {
      const span = Math.max(0.4, 62.5 * sL - sternShoulderZ);
      const u = clamp((z - sternShoulderZ) / span, 0, 1);
      // Above car deck, hull holds a broad ~82% transom half-beam for 4 railroad tracks!
      const upperBlend = smooth01((y + 1.5 * sD) / (carDeckY + 2.5 * sD));
      // Underwater run fines cleanly for twin 13'-10" propellers:
      const lowerW = Math.pow(Math.max(0, 1 - Math.pow(u, 1.45)), 1.05);
      const upperW = 1 - 0.145 * Math.pow(u, 1.9);
      wFrac = lerp(lowerW, upperW, upperBlend);
      // Clamp cleanly past the stern profile for underwater body:
      if (y < 0.0 && z > sternSkegZAtY(y)) {
        const skegU = clamp((z - sternSkegZAtY(y)) / Math.max(0.4, zEnd - sternSkegZAtY(y)), 0, 1);
        wFrac = Math.min(wFrac, lerp(0.18, 0.04, skegU));
      }
    }
    const localHalfB = Math.max(0, halfB * wFrac);
    const localBilge = Math.min(bilgeR, localHalfB * 0.65);
    if (h < localBilge && localBilge > 1e-3) {
      const dy = localBilge - h;
      const inset = localBilge - Math.sqrt(Math.max(0, localBilge * localBilge - dy * dy));
      return Math.max(0, localHalfB - inset);
    }
    return localHalfB;
  };

  const cabinHalfBreadth = (z: number): number => halfBreadthAt(z, cabinDeckY(z));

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
    carDeckY,
    cabinDeckY,
    whiteBandH,
    redStripeH,
    grayFasciaH,
    boatDeckY,
    sheerTopY,
    stemZAtY,
    sternSideZAtY,
    sternSkegZAtY,
    halfBreadthAt,
    cabinHalfBreadth,
  };
}

// -----------------------------------------------------------------------------
// Watertight Lofted Geometry Builders
// -----------------------------------------------------------------------------

function makeZSamples(zStart: number, zEnd: number, steps: number): number[] {
  const arr: number[] = [];
  for (let i = 0; i <= steps; i++) arr.push(lerp(zStart, zEnd, i / steps));
  return arr;
}

/**
 * Lofts a port + starboard hull shell band along ordered `zStations` (bow→stern),
 * clamping `z` strictly against `stemZAtY(y)` (bow) and `sternSideZAtY(y)` (stern)
 * and optionally capping the bottom keel sheet.
 */
function buildHullBand(
  hs: BadgerHull,
  zStations: readonly number[],
  yBotFn: (z: number) => number,
  yTopFn: (z: number) => number,
  vRows: number,
  outsetM = 0,
  includeBottom = false,
  sideOnly: 'both' | 'stbd' | 'port' = 'both',
  uvTileU?: number,
  uvTileV?: number,
): THREE.BufferGeometry {
  const nZ = zStations.length;
  const nV = vRows + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const sides: readonly (1 | -1)[] =
    sideOnly === 'stbd' ? [1] : sideOnly === 'port' ? [-1] : [1, -1];

  for (let sIdx = 0; sIdx < sides.length; sIdx++) {
    const side = sides[sIdx]!;
    const base = sIdx * nZ * nV;
    for (let i = 0; i < nZ; i++) {
      const zRaw = zStations[i]!;
      const y0 = yBotFn(zRaw);
      const y1 = Math.max(y0 + 1e-3, yTopFn(zRaw));
      const uNorm = i / Math.max(1, nZ - 1);
      for (let j = 0; j < nV; j++) {
        const fv = j / vRows;
        const y = lerp(y0, y1, fv);
        let zc = zRaw;
        if (zc < 0) zc = Math.max(zc, hs.stemZAtY(y));
        else if (zc > 0) zc = Math.min(zc, hs.sternSideZAtY(y));
        const hb = Math.max(0, hs.halfBreadthAt(zc, y) + outsetM);
        positions.push(side * hb, y, zc);
        if (uvTileU !== undefined && uvTileV !== undefined) {
          uvs.push(zc / uvTileU, y / uvTileV);
        } else {
          uvs.push(uNorm, fv);
        }
      }
    }
    for (let i = 0; i < nZ - 1; i++) {
      for (let j = 0; j < vRows; j++) {
        const a = base + i * nV + j;
        const b = base + (i + 1) * nV + j;
        const c = base + i * nV + (j + 1);
        const d = base + (i + 1) * nV + (j + 1);
        if (side > 0) indices.push(a, c, b, b, c, d);
        else indices.push(apIdx(a), apIdx(b), apIdx(c), apIdx(b), apIdx(d), apIdx(c));
      }
    }
  }

  if (includeBottom && sideOnly === 'both') {
    const stbdBase = 0;
    const portBase = nZ * nV;
    for (let i = 0; i < nZ - 1; i++) {
      const s0 = stbdBase + i * nV;
      const s1 = stbdBase + (i + 1) * nV;
      const p0 = portBase + i * nV;
      const p1 = portBase + (i + 1) * nV;
      // Normal -Y downward:
      indices.push(s0, s1, p0, s1, p1, p0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function apIdx(v: number): number {
  return v;
}

/** Lofts a horizontal deck surface spanning port-to-starboard across `zStations`. */
function buildDeckSheet(
  hs: BadgerHull,
  zStations: readonly number[],
  yFn: (z: number) => number,
  uCols = 8,
  insetM = 0,
  camberM = 0.08,
  clampStem = true,
  halfWidthScale = 1.0,
  uvTileM = 7.5,
): THREE.BufferGeometry {
  const nZ = zStations.length;
  const nU = uCols + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < nZ; i++) {
    const zRaw = zStations[i]!;
    const yBase = yFn(zRaw);
    const zc = clampStem && zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(yBase)) : zRaw;
    const hb = Math.max(0, hs.halfBreadthAt(zc, yBase) * halfWidthScale - insetM);
    for (let k = 0; k < nU; k++) {
      const u = (k / uCols) * 2 - 1; // -1 port -> +1 stbd
      const x = u * hb;
      const y = yBase + camberM * (1 - u * u);
      positions.push(x, y, zc);
      uvs.push(x / uvTileM, zc / uvTileM);
    }
  }

  for (let i = 0; i < nZ - 1; i++) {
    for (let k = 0; k < uCols; k++) {
      const a = i * nU + k;
      const b = i * nU + (k + 1);
      const c = (i + 1) * nU + k;
      const d = (i + 1) * nU + (k + 1);
      // (+Z) x (+X) = +Y upward normal:
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Lofts a longitudinal rub-rail fender band hugging the curved hull flank strictly on one side of z=0. */
function buildRubRail(
  hs: BadgerHull,
  zStart: number,
  zEnd: number,
  steps: number,
  yCenter: number,
  height: number,
  depth: number,
  mat: THREE.Material,
  parent: THREE.Object3D,
): void {
  const zs = makeZSamples(zStart, zEnd, steps);
  const nZ = zs.length;
  for (const side of [1, -1] as const) {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    // Cross-section around rub-rail: 4 points (inner-bot, outer-bot, outer-top, inner-top).
    const h2 = height * 0.5;
    for (let i = 0; i < nZ; i++) {
      const zRaw = zs[i]!;
      const zcBot = zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(yCenter - h2)) : Math.min(zRaw, hs.sternSideZAtY(yCenter - h2));
      const zcTop = zRaw < 0 ? Math.max(zRaw, hs.stemZAtY(yCenter + h2)) : Math.min(zRaw, hs.sternSideZAtY(yCenter + h2));
      const hbBot = hs.halfBreadthAt(zcBot, yCenter - h2);
      const hbTop = hs.halfBreadthAt(zcTop, yCenter + h2);
      positions.push(
        side * (hbBot - 0.04), yCenter - h2, zcBot,
        side * (hbBot + depth), yCenter - h2 * 0.78, zcBot,
        side * (hbTop + depth), yCenter + h2 * 0.78, zcTop,
        side * (hbTop - 0.04), yCenter + h2, zcTop,
      );
      const u = zRaw / 11.4;
      uvs.push(u, 0, u, 0.06, u, 0.14, u, 0.20);
    }
    for (let i = 0; i < nZ - 1; i++) {
      for (let k = 0; k < 3; k++) {
        const a = i * 4 + k;
        const b = (i + 1) * 4 + k;
        const c = i * 4 + (k + 1);
        const d = (i + 1) * 4 + (k + 1);
        if (side > 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    parent.add(new THREE.Mesh(geo, mat));
  }
}

/** Lofts a curved semi-elliptical front wall strip (port→bow→starboard) for Texas house / pilothouse. */
function buildCurvedFrontBand(
  halfWidth: number,
  zBack: number,
  zApex: number,
  yBot: number,
  yTop: number,
  segs: number,
  mat: THREE.Material,
  parent: THREE.Object3D,
  power = 1.65,
  inwardFlareTop = 0,
  uvTileU?: number,
  uvTileV?: number,
): THREE.Mesh {
  const n = segs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const depth = zBack - zApex;
  let arcLen = 0;
  let prevX = 0;
  let prevZ = 0;
  for (let i = 0; i < n; i++) {
    const t = i / segs; // 0 = port, 0.5 = apex, 1 = stbd
    const ang = lerp(-Math.PI / 2, Math.PI / 2, t);
    const sx = Math.sin(ang);
    const cz = Math.pow(Math.max(0, Math.cos(ang)), power);
    const x0 = sx * halfWidth;
    const z0 = zBack - cz * depth;
    const x1 = sx * (halfWidth - inwardFlareTop);
    const z1 = zBack - cz * (depth - inwardFlareTop);
    if (i > 0) arcLen += Math.hypot(x0 - prevX, z0 - prevZ);
    prevX = x0;
    prevZ = z0;
    positions.push(x0, yBot, z0, x1, yTop, z1);
    if (uvTileU !== undefined && uvTileV !== undefined) {
      uvs.push(arcLen / uvTileU, yBot / uvTileV, arcLen / uvTileU, yTop / uvTileV);
    } else {
      uvs.push(t, 0, t, 1);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = (i + 1) * 2;
    const c = i * 2 + 1;
    const d = (i + 1) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, mat);
  parent.add(mesh);
  return mesh;
}

/** Builds a horizontal semi-elliptical cap roof/deck matching `buildCurvedFrontBand`. */
function buildCurvedFrontCap(
  halfWidth: number,
  zBack: number,
  zApex: number,
  y: number,
  thickness: number,
  segs: number,
  mat: THREE.Material,
  parent: THREE.Object3D,
  power = 1.65,
): THREE.Mesh {
  const s = new THREE.Shape();
  const depth = zBack - zApex;
  s.moveTo(-halfWidth, 0);
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = lerp(-Math.PI / 2, Math.PI / 2, t);
    // Shape +y maps to -z after rotateX(-PI/2):
    const x = Math.sin(ang) * halfWidth;
    const fy = Math.pow(Math.max(0, Math.cos(ang)), power) * depth;
    s.lineTo(x, fy);
  }
  s.lineTo(halfWidth, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y, zBack);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  parent.add(m);
  return m;
}

// -----------------------------------------------------------------------------
// Procedural PBR DataTexture Suite (cached raw buffers, headless Node-safe)
// -----------------------------------------------------------------------------

interface RawPbrBuffers {
  hull: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  cabin: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  deck: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  carDeck: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  stack: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  glass: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  canvas: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
  lifeboat: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array };
}

let CACHED_BADGER_PBR: RawPbrBuffers | null = null;

function hash2Periodic(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoisePeriodic(u: number, v: number, fx: number, fy: number, seed: number): number {
  const x = u * fx;
  const y = v * fy;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const n00 = hash2Periodic(x0, y0, fx, fy, seed);
  const n10 = hash2Periodic(x0 + 1, y0, fx, fy, seed);
  const n01 = hash2Periodic(x0, y0 + 1, fx, fy, seed);
  const n11 = hash2Periodic(x0 + 1, y0 + 1, fx, fy, seed);
  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}

function fbmPeriodic(u: number, v: number, fx: number, fy: number, seed: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fMul = 1;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoisePeriodic(u, v, fx * fMul, fy * fMul, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    fMul *= 2;
  }
  return sum / norm;
}

function heightFieldToNormalRGBA(hField: Float32Array, w: number, h: number, strength: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ym = (y + h - 1) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x + w - 1) % w;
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

function getBadgerPbrBuffers(): RawPbrBuffers {
  if (CACHED_BADGER_PBR) return CACHED_BADGER_PBR;

  // 1. HULL PLATING (512x512 -> 11.4 m x 6.0 m world tile):
  //    4 horizontal plate strakes, staggered vertical butt welds, 15 vertical frame ribs (~0.76 m spacing)
  //    creating authentic "hungry-horse" steel oil-canning seen in 33_850_0420_sm.jpg & 07_2025_manitowoc.jpg.
  const HW = 512;
  const hullH = new Float32Array(HW * HW);
  const hullAlb = new Uint8Array(HW * HW * 4);
  const hullRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const strakeRow = Math.floor(v * 4);
    const strakeF = (v * 4) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(strakeF, 1 - strakeF) / 0.014, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const buttShift = (strakeRow & 1) * 0.5;
      const buttU = (u * 2 + buttShift) % 1;
      const plateCol = Math.floor((u * 2 + buttShift) % 2);
      const vSeam = Math.exp(-Math.pow(Math.min(buttU, 1 - buttU) / 0.009, 2));
      const weld = Math.max(hSeam, vSeam);

      // Authentic hungry-horse vertical framing oil-canning dish between frames:
      const framePhase = (u * 15) % 1;
      const frameDish = -Math.pow(Math.sin(Math.PI * framePhase), 1.38) * (0.48 + 0.24 * Math.sin(v * Math.PI * 4));
      const plateHash = hash2Periodic(plateCol, strakeRow, 2, 4, 1953) - 0.5;
      const rub = fbmPeriodic(u, v, 3, 40, 211, 3) - 0.5;
      const drip = fbmPeriodic(u, v, 28, 3, 307, 3) - 0.5;
      const grain = fbmPeriodic(u, v, 28, 28, 409, 3) - 0.5;

      const idx = y * HW + x;
      hullH[idx] = frameDish * 0.66 + weld * 0.42 + rub * 0.20 + grain * 0.10;

      const rubMask = clamp01((rub - 0.10) * 3.4);
      const shade = clamp(244 + plateHash * 14 - weld * 13 - rubMask * 22 + drip * 10 + grain * 9, 198, 255);
      const p = idx * 4;
      hullAlb[p] = Math.round(shade);
      hullAlb[p + 1] = Math.round(shade);
      hullAlb[p + 2] = Math.round(shade * (1 + rubMask * 0.01));
      hullAlb[p + 3] = 255;

      // Semi-gloss black marine enamel (0.42) on clean plate centers -> matte (0.86) on weld beads & dock scuffs:
      const rVal = clamp(
        Math.round((0.44 + plateHash * 0.07 + rubMask * 0.38 + weld * 0.22 + Math.abs(drip) * 0.15 + grain * 0.09) * 255),
        78,
        245,
      );
      hullRgh[p] = hullRgh[p + 1] = hullRgh[p + 2] = rVal;
      hullRgh[p + 3] = 255;
    }
  }
  const hullNorm = heightFieldToNormalRGBA(hullH, HW, HW, 4.6);

  // 2. SUPERSTRUCTURE MARINE ENAMEL (256x256 -> 6.0 m x 4.0 m world tile):
  const CW = 256;
  const cabH = new Float32Array(CW * CW);
  const cabAlb = new Uint8Array(CW * CW * 4);
  const cabRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    const lapF = (v * 2) % 1;
    const lap = Math.exp(-Math.pow(Math.min(lapF, 1 - lapF) / 0.016, 2));
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const seamF = (u * 4) % 1;
      const seam = Math.exp(-Math.pow(Math.min(seamF, 1 - seamF) / 0.015, 2));
      const wave = fbmPeriodic(u, v, 6, 4, 521, 3) - 0.5;
      const drip = fbmPeriodic(u, v, 20, 2, 613, 2) - 0.5;
      const micro = fbmPeriodic(u, v, 24, 24, 677, 2) - 0.5;
      const idx = y * CW + x;
      cabH[idx] = Math.max(seam, lap) * 0.22 + wave * 0.20 + micro * 0.08;
      const shade = clamp(249 - Math.max(seam, lap) * 5.5 + drip * 6 + wave * 6, 228, 255);
      const p = idx * 4;
      cabAlb[p] = cabAlb[p + 1] = cabAlb[p + 2] = Math.round(shade);
      cabAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.39 + Math.abs(drip) * 0.14 + Math.max(seam, lap) * 0.10 + micro * 0.08) * 255), 76, 196);
      cabRgh[p] = cabRgh[p + 1] = cabRgh[p + 2] = rVal;
      cabRgh[p + 3] = 255;
    }
  }
  const cabNorm = heightFieldToNormalRGBA(cabH, CW, CW, 1.7);

  // 3. NON-SKID PASSENGER STEEL DECK (512x512 -> 7.5 m x 7.5 m tile, 34_bowfull.jpg & 35_bow1.jpg):
  const deckH = new Float32Array(HW * HW);
  const deckAlb = new Uint8Array(HW * HW * 4);
  const deckRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const pRow = Math.floor(v * 4);
    const py = (v * 4) % 1;
    const hSeam = Math.exp(-Math.pow(Math.min(py, 1 - py) / 0.013, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const px = (u * 2 + (pRow & 1) * 0.5) % 1;
      const vSeam = Math.exp(-Math.pow(Math.min(px, 1 - px) / 0.011, 2));
      const seam = Math.max(hSeam, vSeam);
      const grit = hash2Periodic(x, y, HW, HW, 733) - 0.5;
      const traffic = fbmPeriodic(u, v, 6, 6, 787, 4);
      const scuff = fbmPeriodic(u, v, 18, 18, 823, 3) - 0.5;
      const idx = y * HW + x;
      deckH[idx] = seam * 0.52 + grit * 0.34 + scuff * 0.18;

      const shade = clamp(234 + (traffic - 0.5) * 42 + scuff * 20 - seam * 20 + grit * 14, 178, 255);
      const p = idx * 4;
      deckAlb[p] = deckAlb[p + 1] = deckAlb[p + 2] = Math.round(shade);
      deckAlb[p + 3] = 255;
      // Satin-gloss foot-worn centers (0.54) to matte non-skid grit (0.92):
      const rVal = clamp(Math.round((0.68 + (traffic - 0.5) * 0.28 + grit * 0.16 - seam * 0.12) * 255), 118, 248);
      deckRgh[p] = deckRgh[p + 1] = deckRgh[p + 2] = rVal;
      deckRgh[p + 3] = 255;
    }
  }
  const deckNorm = heightFieldToNormalRGBA(deckH, HW, HW, 4.0);

  // 4. HEAVY CAR-DECK STEEL TREAD & TRACK WEAR (512x512 -> 6.0 m x 6.0 m tile, 09_stern_loading.jpg):
  const cdH = new Float32Array(HW * HW);
  const cdAlb = new Uint8Array(HW * HW * 4);
  const cdRgh = new Uint8Array(HW * HW * 4);
  for (let y = 0; y < HW; y++) {
    const v = y / HW;
    const hSeam = Math.exp(-Math.pow(Math.min((v * 3) % 1, 1 - ((v * 3) % 1)) / 0.015, 2));
    for (let x = 0; x < HW; x++) {
      const u = x / HW;
      const vSeam = Math.exp(-Math.pow(Math.min((u * 3) % 1, 1 - ((u * 3) % 1)) / 0.015, 2));
      const rib = Math.sin(u * Math.PI * 64) * Math.sin(v * Math.PI * 64) * 0.22;
      const oil = fbmPeriodic(u, v, 8, 4, 881, 3);
      const grit = hash2Periodic(x, y, HW, HW, 907) - 0.5;
      const idx = y * HW + x;
      cdH[idx] = Math.max(hSeam, vSeam) * 0.45 + rib + grit * 0.16;
      const oilDark = clamp01((oil - 0.52) * 2.2);
      const shade = clamp(232 - oilDark * 68 - Math.max(hSeam, vSeam) * 26 + grit * 14, 130, 255);
      const p = idx * 4;
      cdAlb[p] = Math.round(shade);
      cdAlb[p + 1] = Math.round(shade * (1 - oilDark * 0.04));
      cdAlb[p + 2] = Math.round(shade * (1 - oilDark * 0.08));
      cdAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.52 - oilDark * 0.18 + Math.abs(rib) * 0.35 + grit * 0.12) * 255), 72, 236);
      cdRgh[p] = cdRgh[p + 1] = cdRgh[p + 2] = rVal;
      cdRgh[p + 3] = 255;
    }
  }
  const cdNorm = heightFieldToNormalRGBA(cdH, HW, HW, 3.8);

  // 5. RIVETED/WELDED BLACK FUNNEL STEEL (256x256 -> 08_lmc_logo_closeup.jpg):
  const stkH = new Float32Array(CW * CW);
  const stkAlb = new Uint8Array(CW * CW * 4);
  const stkRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    const hLapF = (v * 4) % 1;
    const hLap = Math.exp(-Math.pow(Math.min(hLapF, 1 - hLapF) / 0.018, 2));
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const vSeamF = (u * 6) % 1;
      const vLap = Math.exp(-Math.pow(Math.min(vSeamF, 1 - vSeamF) / 0.014, 2));
      const rivF = (u * 44) % 1;
      const rivet = hLap * Math.exp(-Math.pow((rivF - 0.5) / 0.18, 2)) * 0.48;
      const soot = fbmPeriodic(u, v, 14, 3, 991, 3) - 0.5;
      const brush = fbmPeriodic(u, v, 6, 48, 1013, 3) - 0.5;
      const idx = y * CW + x;
      stkH[idx] = Math.max(hLap, vLap) * 0.46 + rivet + brush * 0.14;
      const sootTop = smooth01((v - 0.62) / 0.38) * (0.55 + 0.45 * soot);
      const shade = clamp(248 - Math.max(hLap, vLap) * 20 + brush * 12 - sootTop * 40, 165, 255);
      const p = idx * 4;
      stkAlb[p] = stkAlb[p + 1] = stkAlb[p + 2] = Math.round(shade);
      stkAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.40 + Math.abs(brush) * 0.18 + sootTop * 0.44 + hLap * 0.14) * 255), 76, 240);
      stkRgh[p] = stkRgh[p + 1] = stkRgh[p + 2] = rVal;
      stkRgh[p + 3] = 255;
    }
  }
  const stkNorm = heightFieldToNormalRGBA(stkH, CW, CW, 3.4);

  // 6. MARINE WINDOW GLASS (256x256: subtle cool sky-reflection gradient & interior depth cues):
  const glH = new Float32Array(CW * CW);
  const glAlb = new Uint8Array(CW * CW * 4);
  const glRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const skyGrad = smooth01(v * 0.95 + 0.08 * Math.sin(u * Math.PI * 2));
      const blind = fbmPeriodic(u, v, 8, 2, 1103, 2);
      const idx = y * CW + x;
      glH[idx] = (blind - 0.5) * 0.06;
      const p = idx * 4;
      glAlb[p] = clamp(Math.round(lerp(28, 92, skyGrad) + blind * 16), 18, 124);
      glAlb[p + 1] = clamp(Math.round(lerp(42, 126, skyGrad) + blind * 20), 28, 156);
      glAlb[p + 2] = clamp(Math.round(lerp(58, 158, skyGrad) + blind * 22), 40, 192);
      glAlb[p + 3] = 255;
      const rVal = clamp(Math.round(lerp(0.08, 0.17, 1 - skyGrad + (blind - 0.5) * 0.25) * 255), 18, 60);
      glRgh[p] = glRgh[p + 1] = glRgh[p + 2] = rVal;
      glRgh[p + 3] = 255;
    }
  }
  const glNorm = heightFieldToNormalRGBA(glH, CW, CW, 0.8);

  // 7. WOVEN ROYAL-BLUE SLING CANVAS (128x128 -> 0.45 m x 0.45 m tile, 34_bowfull.jpg):
  const GW = 128;
  const cvH = new Float32Array(GW * GW);
  const cvAlb = new Uint8Array(GW * GW * 4);
  const cvRgh = new Uint8Array(GW * GW * 4);
  for (let y = 0; y < GW; y++) {
    const v = y / GW;
    for (let x = 0; x < GW; x++) {
      const u = x / GW;
      const warp = Math.sin(u * Math.PI * 64);
      const weft = Math.sin(v * Math.PI * 64);
      const weave = 0.5 * (warp * weft + 1);
      const idx = y * GW + x;
      cvH[idx] = weave * 0.72;
      const shade = clamp(218 + weave * 34, 195, 255);
      const p = idx * 4;
      cvAlb[p] = cvAlb[p + 1] = cvAlb[p + 2] = Math.round(shade);
      cvAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.76 + (1 - weave) * 0.18) * 255), 165, 248);
      cvRgh[p] = cvRgh[p + 1] = cvRgh[p + 2] = rVal;
      cvRgh[p + 3] = 255;
    }
  }
  const cvNorm = heightFieldToNormalRGBA(cvH, GW, GW, 2.8);

  // 8. LIFEBOAT CLINKER/MOLDED FIBERGLASS STRAKES (256x256 -> 33_850_0420_sm.jpg):
  const lbH = new Float32Array(CW * CW);
  const lbAlb = new Uint8Array(CW * CW * 4);
  const lbRgh = new Uint8Array(CW * CW * 4);
  for (let y = 0; y < CW; y++) {
    const v = y / CW;
    const strake = (v * 10) % 1;
    const lap = strake * 0.72;
    for (let x = 0; x < CW; x++) {
      const u = x / CW;
      const scuff = fbmPeriodic(u, v, 10, 12, 1237, 3) - 0.5;
      const idx = y * CW + x;
      lbH[idx] = lap + scuff * 0.18;
      const shade = clamp(246 - (1 - strake) * 14 + scuff * 14, 210, 255);
      const p = idx * 4;
      lbAlb[p] = lbAlb[p + 1] = lbAlb[p + 2] = Math.round(shade);
      lbAlb[p + 3] = 255;
      const rVal = clamp(Math.round((0.36 + Math.abs(scuff) * 0.24 + (1 - strake) * 0.16) * 255), 70, 210);
      lbRgh[p] = lbRgh[p + 1] = lbRgh[p + 2] = rVal;
      lbRgh[p + 3] = 255;
    }
  }
  const lbNorm = heightFieldToNormalRGBA(lbH, CW, CW, 3.2);

  CACHED_BADGER_PBR = {
    hull: { w: HW, h: HW, alb: hullAlb, norm: hullNorm, rgh: hullRgh },
    cabin: { w: CW, h: CW, alb: cabAlb, norm: cabNorm, rgh: cabRgh },
    deck: { w: HW, h: HW, alb: deckAlb, norm: deckNorm, rgh: deckRgh },
    carDeck: { w: HW, h: HW, alb: cdAlb, norm: cdNorm, rgh: cdRgh },
    stack: { w: CW, h: CW, alb: stkAlb, norm: stkNorm, rgh: stkRgh },
    glass: { w: CW, h: CW, alb: glAlb, norm: glNorm, rgh: glRgh },
    canvas: { w: GW, h: GW, alb: cvAlb, norm: cvNorm, rgh: cvRgh },
    lifeboat: { w: CW, h: CW, alb: lbAlb, norm: lbNorm, rgh: lbRgh },
  };
  return CACHED_BADGER_PBR;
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

function createBadgerPbrSuite(): BadgerPbrSuite {
  const b = getBadgerPbrBuffers();
  const buildSet = (s: { w: number; h: number; alb: Uint8Array; norm: Uint8Array; rgh: Uint8Array }): PbrTexSet => ({
    albedo: makeTiledDataTex(s.alb, s.w, s.h, true),
    normal: makeTiledDataTex(s.norm, s.w, s.h, false),
    roughness: makeTiledDataTex(s.rgh, s.w, s.h, false),
  });
  return {
    hull: buildSet(b.hull),
    cabin: buildSet(b.cabin),
    deck: buildSet(b.deck),
    carDeck: buildSet(b.carDeck),
    stack: buildSet(b.stack),
    glass: buildSet(b.glass),
    canvas: buildSet(b.canvas),
    lifeboat: buildSet(b.lifeboat),
  };
}

/**
 * Curved iron-oxide rust & anchor-mud waterfalls weeping beneath the bow anchor pockets
 * (verified from 06_2026_ludington.jpg, 11_leaving_ludington.jpg & 22_badger_spartan.jpg).
 */
function makeBadgerAnchorRustMaterial(): THREE.Material | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1953;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let p = 0; p < 34; p++) {
    const tCenter = 0.24 + 0.52 * rnd();
    const edgeFade = Math.sin(clamp01((tCenter - 0.12) / 0.76) * Math.PI);
    const cx = 256 * tCenter;
    const topY = 20 + rnd() * 54;
    const len = 135 + rnd() * 320;
    const rx = 5 + rnd() * 14;
    const ry = len * 0.5;
    const cy = topY + ry;
    const darkRust = rnd() > 0.32;
    const col = darkRust ? '118, 52, 26' : '78, 34, 18';
    const peak = (darkRust ? 0.34 : 0.42) * (0.45 + 0.55 * edgeFade);
    g.save();
    g.translate(cx, cy);
    g.scale(1, ry / Math.max(1, rx));
    const grad = g.createRadialGradient(0, -rx * 0.28, rx * 0.08, 0, 0, rx);
    grad.addColorStop(0.0, `rgba(${col}, ${peak.toFixed(3)})`);
    grad.addColorStop(0.45, `rgba(${col}, ${(peak * 0.62).toFixed(3)})`);
    grad.addColorStop(0.80, `rgba(${col}, ${(peak * 0.18).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.48,
    roughness: 0.94,
    metalness: 0.04,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

/**
 * Longitudinal dock-piling scuff, pale Lake Michigan waterline mineral scum & scupper runoff belt
 * (observed in 01_port_side.jpg, 07_2025_manitowoc.jpg & 33_850_0420_sm.jpg).
 */
function makeBadgerHullWeatheringMaterial(): THREE.Material | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d');
  if (!g || typeof g.createLinearGradient !== 'function') return null;

  let seed = 1970;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  // Horizontal Ludington/Manitowoc slip-piling & rubber fender rub scuffs (soft feathered ellipses):
  for (let s = 0; s < 64; s++) {
    const cx = 60 + rnd() * 1928;
    const cy = 84 + rnd() * 142;
    const rx = 38 + rnd() * 165;
    const ry = 2.0 + rnd() * 4.5;
    const chalk = rnd() > 0.36;
    const col = chalk ? '176, 172, 166' : '22, 24, 28';
    const peak = chalk ? 0.14 + rnd() * 0.12 : 0.20 + rnd() * 0.14;
    g.save();
    g.translate(cx, cy);
    g.scale(rx / ry, 1);
    const grad = g.createRadialGradient(0, 0, ry * 0.1, 0, 0, ry);
    grad.addColorStop(0.0, `rgba(${col}, ${peak.toFixed(3)})`);
    grad.addColorStop(0.55, `rgba(${col}, ${(peak * 0.52).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, ry, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // Soft feathered vertical rainwater & scupper drain streaks falling from sheer line:
  for (let d = 0; d < 46; d++) {
    const cx = 32 + rnd() * 1984;
    const len = 48 + rnd() * 150;
    const rx = 3.5 + rnd() * 11.0;
    const ry = len * 0.52;
    const rust = rnd() > 0.56;
    const col = rust ? '122, 58, 30' : '152, 158, 164';
    const peak = rust ? 0.12 + rnd() * 0.08 : 0.10 + rnd() * 0.07;
    g.save();
    g.translate(cx, ry * 0.72);
    g.scale(1, ry / rx);
    const grad = g.createRadialGradient(0, -rx * 0.25, rx * 0.08, 0, 0, rx);
    grad.addColorStop(0.0, `rgba(${col}, ${peak.toFixed(3)})`);
    grad.addColorStop(0.52, `rgba(${col}, ${(peak * 0.45).toFixed(3)})`);
    grad.addColorStop(1.0, `rgba(${col}, 0)`);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // Pale Lake Michigan mineral waterline scum haze along bottom edge:
  const wl = g.createLinearGradient(0, 200, 0, 256);
  wl.addColorStop(0.0, 'rgba(155, 148, 138, 0.0)');
  wl.addColorStop(0.68, 'rgba(155, 148, 138, 0.16)');
  wl.addColorStop(1.0, 'rgba(138, 128, 114, 0.28)');
  g.fillStyle = wl;
  g.fillRect(0, 200, 2048, 56);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    opacity: 0.40,
    roughness: 0.90,
    metalness: 0.05,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
}

// -----------------------------------------------------------------------------
// CanvasTexture Generators (strictly guarded for headless Node/Vitest safety)
// -----------------------------------------------------------------------------

function makeBowNameMaterial(text: string, bgHex: string, fgHex: string): THREE.Material {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({ color: fgHex, roughness: 0.6 });
  }
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = fgHex;
    g.font = '700 84px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, c.width / 2, c.height / 2 + 4);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.12,
    roughness: 0.65,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  void bgHex;
}

/**
 * Generates the iconic matte charcoal-black LMC funnel flank texture
 * matching 08_lmc_logo_closeup.jpg & 01_port_side.jpg:
 * bold crimson-red disc centered with crisp slightly italic white "LMC" across it,
 * plus thin crimson stripe along bottom rim.
 */
function makeLmcFunnelMaterial(stackBlack: string, redHex: string, stackPbr?: PbrTexSet): THREE.Material {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({
      color: stackBlack,
      roughness: stackPbr ? 1.0 : 0.72,
      metalness: 0.18,
      ...(stackPbr ? { normalMap: stackPbr.normal, normalScale: new THREE.Vector2(0.32, 0.32), roughnessMap: stackPbr.roughness } : {}),
    });
  }
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = stackBlack;
    g.fillRect(0, 0, c.width, c.height);

    // Subtle matte weathering/coal-soot gradient toward stack top:
    const grad = g.createLinearGradient(0, 0, 0, c.height);
    grad.addColorStop(0, 'rgba(6,8,10,0.62)');
    grad.addColorStop(0.26, 'rgba(14,16,20,0.18)');
    grad.addColorStop(0.65, 'rgba(20,24,28,0.0)');
    grad.addColorStop(1, 'rgba(255,255,255,0.04)');
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);

    // Fine riveted/welded steel plate bands matching 08_lmc_logo_closeup.jpg:
    g.strokeStyle = 'rgba(255,255,255,0.035)';
    g.lineWidth = 2;
    for (let y = 128; y < c.height; y += 128) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(c.width, y); g.stroke();
    }
    for (let x = 170; x < c.width; x += 170) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.height); g.stroke();
    }

    // Thin crimson base pinstripe (observed directly above funnel catwalk in 01_port_side.jpg & 08_lmc_logo_closeup.jpg):
    g.fillStyle = redHex;
    g.fillRect(0, c.height - 26, c.width, 16);

    // Centered bold crimson-red circular emblem:
    const cx = c.width * 0.5;
    const cy = c.height * 0.52;
    const r = 152;
    g.fillStyle = redHex;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();

    // Crisp slightly slanted bold white "LMC" lettering overlapping the red circle edges (08_lmc_logo_closeup.jpg):
    g.save();
    g.translate(cx, cy + 4);
    g.transform(1, 0, -0.18, 1, 0, 0); // forward italic slant matching real funnel
    g.fillStyle = '#f2f5f7';
    g.font = '900 202px "Helvetica Neue", Impact, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('LMC', 0, 0);
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: stackPbr ? 1.0 : 0.72,
    metalness: 0.18,
    ...(stackPbr ? { normalMap: stackPbr.normal, normalScale: new THREE.Vector2(0.32, 0.32), roughnessMap: stackPbr.roughness } : {}),
  });
}

/**
 * Generates the iconic outer face of the SS Badger black steel stern sea gate
 * verified from 03_heading_east.jpg & 09_stern_loading.jpg:
 *   "A National Historic Landmark"
 *   "SS BADGER"
 *   "LUDINGTON"
 *   + crisp white U.S. Route 10 highway shield on starboard side!
 */
function makeSeaGateMaterial(hullBlack: string, stackPbr?: PbrTexSet): THREE.Material {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({
      color: hullBlack,
      roughness: stackPbr ? 1.0 : 0.68,
      metalness: 0.30,
      ...(stackPbr ? { normalMap: stackPbr.normal, normalScale: new THREE.Vector2(0.36, 0.36), roughnessMap: stackPbr.roughness } : {}),
    });
  }
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 384;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = hullBlack;
    g.fillRect(0, 0, c.width, c.height);

    // Recessed perimeter steel bevel framing & subtle welded plate seams:
    g.strokeStyle = 'rgba(0,0,0,0.42)';
    g.lineWidth = 18;
    g.strokeRect(9, 9, c.width - 18, c.height - 18);
    g.strokeStyle = 'rgba(255,255,255,0.05)';
    g.lineWidth = 3;
    for (let x = 128; x < c.width; x += 128) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, c.height); g.stroke();
    }
    g.beginPath(); g.moveTo(0, 192); g.lineTo(c.width, 192); g.stroke();

    // Subtle dock-apron wear & lower-edge rust scuffing (03_heading_east.jpg & 09_stern_loading.jpg):
    const wear = g.createLinearGradient(0, c.height - 90, 0, c.height);
    wear.addColorStop(0.0, 'rgba(92, 54, 34, 0.0)');
    wear.addColorStop(1.0, 'rgba(92, 54, 34, 0.34)');
    g.fillStyle = wear;
    g.fillRect(0, c.height - 90, c.width, 90);

    // Text centered slightly left of shield (03_heading_east.jpg & 09_stern_loading.jpg):
    const tx = 472;
    g.fillStyle = '#eef2f5';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = 'italic 600 32px Georgia, "Times New Roman", serif';
    g.fillText('A National Historic Landmark', tx, 118);
    g.font = '800 72px "Helvetica Neue", Arial, sans-serif';
    g.fillText('SS BADGER', tx, 196);
    g.font = '700 40px "Helvetica Neue", Arial, sans-serif';
    g.fillText('LUDINGTON', tx, 260);

    // Authentic U.S. Route 10 white shield on starboard side:
    const sx = 758;
    const sy = 192;
    const sw = 124;
    const sh = 148;
    g.save();
    g.translate(sx, sy);
    g.fillStyle = '#f2f5f7';
    g.beginPath();
    g.moveTo(0, -sh * 0.5);
    g.quadraticCurveTo(sw * 0.28, -sh * 0.36, sw * 0.5, -sh * 0.44);
    g.bezierCurveTo(sw * 0.54, -sh * 0.08, sw * 0.52, sh * 0.26, 0, sh * 0.5);
    g.bezierCurveTo(-sw * 0.52, sh * 0.26, -sw * 0.54, -sh * 0.08, -sw * 0.5, -sh * 0.44);
    g.quadraticCurveTo(-sw * 0.28, -sh * 0.36, 0, -sh * 0.5);
    g.closePath();
    g.fill();
    g.strokeStyle = '#181c20';
    g.lineWidth = 6;
    g.stroke();

    // Inner US 10 typography:
    g.fillStyle = '#181c20';
    g.font = '800 34px "Helvetica Neue", Arial, sans-serif';
    g.fillText('US', 0, -28);
    g.font = '900 76px "Helvetica Neue", Arial, sans-serif';
    g.fillText('10', 0, 24);
    g.restore();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: stackPbr ? 1.0 : 0.68,
    metalness: 0.30,
    ...(stackPbr ? { normalMap: stackPbr.normal, normalScale: new THREE.Vector2(0.36, 0.36), roughnessMap: stackPbr.roughness } : {}),
  });
}

function makeUsFlagMaterial(): THREE.Material {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({ color: '#b22234', side: THREE.DoubleSide });
  }
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 270;
  const g = c.getContext('2d');
  if (g) {
    const sh = c.height / 13;
    for (let i = 0; i < 13; i++) {
      g.fillStyle = i % 2 === 0 ? '#b22234' : '#f4f6f8';
      g.fillRect(0, i * sh, c.width, sh + 0.5);
    }
    const cw = c.width * 0.4;
    const ch = sh * 7;
    g.fillStyle = '#1c3568';
    g.fillRect(0, 0, cw, ch);
    g.fillStyle = '#f4f6f8';
    for (let row = 0; row < 9; row++) {
      const cols = row % 2 === 0 ? 6 : 5;
      const offsetX = row % 2 === 0 ? cw / 12 : cw / 6;
      const y = (row + 1) * (ch / 10);
      for (let col = 0; col < cols; col++) {
        const x = offsetX + col * (cw / 6);
        g.beginPath();
        g.arc(x, y, 3.2, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
}

function makeNhlPlaqueMaterial(brassHex: string): THREE.Material {
  if (typeof document === 'undefined') {
    return new THREE.MeshStandardMaterial({ color: brassHex, metalness: 0.72, roughness: 0.38 });
  }
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#53432c';
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#c8a35a';
    g.lineWidth = 10;
    g.strokeRect(8, 8, c.width - 16, c.height - 16);
    g.fillStyle = '#e0bd72';
    g.font = '700 22px Georgia, serif';
    g.textAlign = 'center';
    g.fillText('S.S. BADGER', c.width / 2, 54);
    g.font = '600 16px Georgia, serif';
    g.fillText('NATIONAL HISTORIC', c.width / 2, 92);
    g.fillText('LANDMARK', c.width / 2, 118);
    g.fillText('1953 - 2016', c.width / 2, 150);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, metalness: 0.6, roughness: 0.42 });
}

// -----------------------------------------------------------------------------
// Reusable Detail Assemblies
// -----------------------------------------------------------------------------

function addPipeRailingSegment(
  a: THREE.Vector3,
  b: THREE.Vector3,
  height: number,
  postSpacing: number,
  mat: THREE.Material,
  parent: THREE.Object3D,
  rRail = 0.036,
  midRail = true,
): void {
  const len = a.distanceTo(b);
  if (len < 0.05) return;
  const up = new THREE.Vector3(0, height, 0);
  const upMid = new THREE.Vector3(0, height * 0.52, 0);
  parent.add(strut(a.clone().add(up), b.clone().add(up), rRail, rRail, mat, 6));
  if (midRail) {
    parent.add(strut(a.clone().add(upMid), b.clone().add(upMid), rRail * 0.72, rRail * 0.72, mat, 6));
  }
  const posts = Math.max(2, Math.round(len / postSpacing) + 1);
  for (let i = 0; i < posts; i++) {
    const p = new THREE.Vector3().lerpVectors(a, b, i / (posts - 1));
    parent.add(strut(p, p.clone().add(up), rRail * 0.85, rRail * 0.85, mat, 6));
  }
}

/** Iconic SS Badger white-framed royal-blue canvas lounge chair (34_bowfull.jpg & 35_bow1.jpg). */
function buildLoungeChair(whiteMat: THREE.Material, blueMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  // Reclined blue canvas seat + backrest oriented facing bow (-Z), matching 34_bowfull.jpg:
  const seat = box(0.66, 0.06, 1.15, blueMat, 0, 0.28, -0.12, 0.45, 0.45);
  const back = box(0.66, 0.06, 0.72, blueMat, 0, 0.52, 0.58, 0.45, 0.45);
  back.rotation.x = 0.62;
  // White side tubular frame rails & legs:
  for (const s of [-1, 1]) {
    g.add(box(0.06, 0.09, 1.48, whiteMat, s * 0.34, 0.24, -0.02));
    g.add(box(0.06, 0.28, 0.08, whiteMat, s * 0.34, 0.0, 0.56));
    g.add(box(0.06, 0.28, 0.08, whiteMat, s * 0.34, 0.0, -0.62));
  }
  g.add(seat, back);
  return g;
}

function buildLifebuoy(orangeMat: THREE.Material, whiteMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 8, 16), orangeMat);
  ring.rotation.y = Math.PI / 2;
  g.add(ring);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.094, 0.094, 0.08, 8), whiteMat);
    band.position.set(0, Math.sin(a) * 0.32, Math.cos(a) * 0.32);
    band.rotation.x = a;
    g.add(band);
  }
  return g;
}

/**
 * Large double-ended white lifeboat in authentic curved arched Welin gravity davit tracks
 * (clearly visible in 05_2025_arriving.jpg, 06_2026_ludington.jpg, 10_docked_manitowoc.jpg, 33_850_0420_sm.jpg).
 */
function buildLifeboatAndWelinDavits(
  zCenter: number,
  side: 1 | -1,
  deckY: number,
  xEdge: number,
  m: BadgerMaterials,
  parent: THREE.Object3D,
): void {
  const g = new THREE.Group();
  const boatLen = 7.75;
  const boatHalfW = 1.24;
  const boatH = 1.06;
  const boatX = side * (xEdge - 0.55);
  const boatY = deckY + 1.85;

  // Tapered double-ended hull built cleanly from lofted elliptical cross-sections:
  const nZ = 14;
  const nA = 10;
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= nZ; i++) {
    const t = i / nZ; // 0..1 stern-to-bow
    const uz = t * 2 - 1;
    const z = zCenter + uz * boatLen * 0.5;
    const taper = Math.pow(Math.max(0, 1 - uz * uz), 0.58);
    const sheer = 0.24 * uz * uz;
    for (let j = 0; j <= nA; j++) {
      const fv = j / nA;
      const ang = lerp(-Math.PI / 2, Math.PI / 2, fv);
      const x = boatX + Math.sin(ang) * boatHalfW * taper;
      const y = boatY + sheer - Math.cos(ang) * boatH * (0.62 + 0.38 * taper);
      pos.push(x, y, z);
      uvs.push(t * 1.9, fv);
    }
  }
  const stride = nA + 1;
  for (let i = 0; i < nZ; i++) {
    for (let j = 0; j < nA; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = i * stride + (j + 1);
      const d = (i + 1) * stride + (j + 1);
      // Outward hull shell:
      idx.push(a, b, c, b, d, c);
    }
  }
  const hullGeo = new THREE.BufferGeometry();
  hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hullGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  hullGeo.setIndex(idx);
  hullGeo.computeVertexNormals();
  g.add(new THREE.Mesh(hullGeo, m.lifeboatWhite));

  // Gunwale fender + interior dark thwart/tarp shadow:
  const coverShape = new THREE.Shape();
  for (let i = 0; i <= nZ; i++) {
    const uz = (i / nZ) * 2 - 1;
    const z = uz * boatLen * 0.49;
    const taper = Math.pow(Math.max(0, 1 - uz * uz), 0.58);
    if (i === 0) coverShape.moveTo(0, z);
    else coverShape.lineTo(boatHalfW * 0.96 * taper, z);
  }
  for (let i = nZ; i >= 0; i--) {
    const uz = (i / nZ) * 2 - 1;
    const z = uz * boatLen * 0.49;
    const taper = Math.pow(Math.max(0, 1 - uz * uz), 0.58);
    coverShape.lineTo(-boatHalfW * 0.96 * taper, z);
  }
  coverShape.closePath();
  const coverGeo = new THREE.ExtrudeGeometry(coverShape, { depth: 0.14, bevelEnabled: false });
  coverGeo.rotateX(-Math.PI / 2);
  coverGeo.translate(boatX, boatY + 0.02, zCenter);
  g.add(new THREE.Mesh(coverGeo, m.fasciaGray));

  // Thin dark rub-rail around lifeboat gunwale:
  for (const s of [-1, 1]) {
    g.add(box(0.08, 0.11, boatLen * 0.65, m.hullBlack, boatX + s * (boatHalfW - 0.06), boatY - 0.05, zCenter));
  }

  // Twin curved arched white Welin gravity davit tracks + rolling overhead arms + wire falls + gray winch box:
  const dOffZ = boatLen * 0.36;
  for (const dz of [-dOffZ, dOffZ]) {
    const pz = zCenter + dz;
    // Lower inclined curved ramp track rising outboard from deck (33_850_0420_sm.jpg):
    const pts = [
      new THREE.Vector3(side * (xEdge - 2.35), deckY, pz),
      new THREE.Vector3(side * (xEdge - 1.65), deckY + 0.55, pz),
      new THREE.Vector3(side * (xEdge - 0.55), deckY + 1.05, pz),
      new THREE.Vector3(side * (xEdge + 0.35), deckY + 1.62, pz),
    ];
    const curve = new THREE.CatmullRomCurve3(pts);
    const trackGeo = new THREE.TubeGeometry(curve, 12, 0.14, 6, false);
    g.add(new THREE.Mesh(trackGeo, m.superWhite));

    // Curved davit carriage arm arching up above lifeboat ends:
    const armPts = [
      new THREE.Vector3(side * (xEdge - 1.45), deckY + 0.72, pz),
      new THREE.Vector3(side * (xEdge - 0.92), deckY + 2.45, pz),
      new THREE.Vector3(side * (xEdge - 0.35), deckY + 3.42, pz),
      new THREE.Vector3(side * (xEdge - 0.55), deckY + 3.25, pz),
    ];
    const armCurve = new THREE.CatmullRomCurve3(armPts);
    const armGeo = new THREE.TubeGeometry(armCurve, 12, 0.13, 6, false);
    g.add(new THREE.Mesh(armGeo, m.superWhite));

    // Overhead wire falls & chock brace:
    g.add(
      strut(
        new THREE.Vector3(side * (xEdge - 0.55), deckY + 3.2, pz),
        new THREE.Vector3(boatX, boatY + 0.15, pz),
        0.025,
        0.025,
        m.wireRope,
        6,
      ),
    );
    g.add(
      strut(
        new THREE.Vector3(side * (xEdge - 0.25), deckY + 1.28, pz),
        new THREE.Vector3(boatX + side * 0.6, boatY - 0.48, pz),
        0.08,
        0.07,
        m.fasciaGray,
        6,
      ),
    );
  }

  // Span wire between davit tips & gray electric boat-hoist winch box inboard:
  g.add(
    strut(
      new THREE.Vector3(side * (xEdge - 0.35), deckY + 3.42, zCenter - dOffZ),
      new THREE.Vector3(side * (xEdge - 0.35), deckY + 3.42, zCenter + dOffZ),
      0.022,
      0.022,
      m.wireRope,
      6,
    ),
  );
  g.add(box(1.1, 0.78, 1.35, m.steelGray, side * (xEdge - 2.65), deckY, zCenter));

  // Small safety-orange rescue ring on outboard davit cradle:
  const ring = buildLifebuoy(m.safetyOrange, m.superWhite);
  ring.position.set(side * (xEdge + 0.16), deckY + 1.35, zCenter + dOffZ);
  ring.scale.setScalar(0.8);
  g.add(ring);

  parent.add(g);
}

/**
 * Port aft bright safety-orange fast rescue / MOB boat on single-arm white crane davit
 * (authentic 2023-2026 detail clearly visible in 05_2025_arriving.jpg & 07_2025_manitowoc.jpg).
 */
function buildRescueBoatAndCrane(
  zCenter: number,
  side: 1 | -1,
  deckY: number,
  xEdge: number,
  m: BadgerMaterials,
  parent: THREE.Object3D,
): void {
  const g = new THREE.Group();
  const boatX = side * (xEdge - 0.9);
  const boatY = deckY + 1.35;

  // Ribbed safety-orange inflatable/rigid rescue boat hull:
  const hull = box(1.92, 0.78, 4.4, m.safetyOrange, boatX, boatY, zCenter);
  g.add(hull);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(0.96, 0.76, 0.78, 12), m.safetyOrange);
  bow.position.set(boatX, boatY + 0.39, zCenter - 2.2);
  g.add(bow);
  const pontoon = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.24, 8, 14), m.safetyOrange);
  pontoon.rotation.x = Math.PI / 2;
  pontoon.scale.set(1, 2.3, 1);
  pontoon.position.set(boatX, boatY + 0.42, zCenter - 0.2);
  g.add(pontoon);
  g.add(box(1.15, 0.22, 2.8, m.hullBlack, boatX, boatY + 0.72, zCenter - 0.1));
  g.add(box(0.55, 0.65, 0.52, m.superWhite, boatX, boatY + 0.78, zCenter + 0.65)); // console

  // Cradle arms & heavy white curved single-arm slewing launch davit:
  for (const dz of [-1.25, 1.25]) {
    g.add(box(2.1, 0.18, 0.22, m.steelGray, boatX, deckY + 1.15, zCenter + dz));
    g.add(strut(
      new THREE.Vector3(boatX, deckY, zCenter + dz),
      new THREE.Vector3(boatX, deckY + 1.18, zCenter + dz),
      0.08,
      0.07,
      m.steelGray,
      6,
    ));
  }
  const davitPts = [
    new THREE.Vector3(side * (xEdge - 2.2), deckY, zCenter + 2.4),
    new THREE.Vector3(side * (xEdge - 2.0), deckY + 2.4, zCenter + 2.3),
    new THREE.Vector3(side * (xEdge - 1.3), deckY + 3.55, zCenter + 1.2),
    new THREE.Vector3(boatX, deckY + 3.45, zCenter),
  ];
  const dGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(davitPts), 14, 0.18, 8, false);
  g.add(new THREE.Mesh(dGeo, m.superWhite));
  g.add(strut(
    new THREE.Vector3(boatX, deckY + 3.4, zCenter),
    new THREE.Vector3(boatX, boatY + 0.9, zCenter),
    0.03,
    0.03,
    m.wireRope,
    6,
  ));
  parent.add(g);
}

/** Stockless Great Lakes bower anchor tucked cleanly into a recessed diamond/pentagonal hawse pocket. */
function buildBowerAnchor(mat: THREE.Material, scale = 1.0): THREE.Group {
  const g = new THREE.Group();
  const crown = box(1.25 * scale, 0.42 * scale, 0.48 * scale, mat, 0, -0.42 * scale, 0);
  const shank = box(0.28 * scale, 2.2 * scale, 0.28 * scale, mat, 0, -0.1 * scale, 0);
  g.add(crown, shank);
  for (const s of [-1, 1]) {
    const fluke = box(0.26 * scale, 1.38 * scale, 0.42 * scale, mat, s * 0.48 * scale, -0.22 * scale, 0.05 * scale);
    fluke.rotation.z = s * 0.26;
    g.add(fluke);
  }
  return g;
}

/** Angled black rack of 5 white cylindrical inflatable liferaft canisters (07_2025_manitowoc.jpg, 12_stern_docked_us10.jpg). */
function buildLiferaftBank(
  x: number,
  y: number,
  z: number,
  side: 1 | -1,
  count: number,
  m: BadgerMaterials,
  parent: THREE.Object3D,
): void {
  const g = new THREE.Group();
  const pitch = 1.02;
  const startZ = z - ((count - 1) * pitch) * 0.5;
  // Steel frame rails angled outboard:
  const frameLen = count * pitch + 0.4;
  g.add(box(0.14, 0.14, frameLen, m.hullBlack, x - side * 0.45, y + 0.85, z));
  g.add(box(0.14, 0.14, frameLen, m.hullBlack, x + side * 0.42, y + 0.32, z));
  for (const dz of [-frameLen * 0.45, 0, frameLen * 0.45]) {
    g.add(strut(
      new THREE.Vector3(x - side * 0.45, y, z + dz),
      new THREE.Vector3(x - side * 0.45, y + 0.9, z + dz),
      0.06, 0.06, m.hullBlack, 6,
    ));
    g.add(strut(
      new THREE.Vector3(x + side * 0.42, y, z + dz),
      new THREE.Vector3(x + side * 0.42, y + 0.38, z + dz),
      0.06, 0.06, m.hullBlack, 6,
    ));
  }
  for (let i = 0; i < count; i++) {
    const cz = startZ + i * pitch;
    const barrel = new THREE.Group();
    barrel.position.set(x, y + 0.88, cz);
    barrel.rotation.z = -side * 0.52;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 1.38, 12), m.superWhite);
    cyl.rotation.z = Math.PI / 2;
    const band1 = new THREE.Mesh(new THREE.CylinderGeometry(0.425, 0.425, 0.08, 12), m.hullBlack);
    band1.rotation.z = Math.PI / 2;
    band1.position.x = -0.36;
    const band2 = band1.clone();
    band2.position.x = 0.36;
    barrel.add(cyl, band1, band2);
    g.add(barrel);
  }
  parent.add(g);
}

// -----------------------------------------------------------------------------
// Ship-Local Triplanar PBR Topside Weathering Shader
// -----------------------------------------------------------------------------

type BadgerTopsideVariant = 'white' | 'lifeboat' | 'fascia' | 'red';

interface BadgerTopsideShaderOptions {
  variant: BadgerTopsideVariant;
  weathering: number;
  sootStrength: number;
  rustStrength: number;
  grimeStrength: number;
  enamelVariation: number;
}

const GLSL_BADGER_NOISE_HELPERS = /* glsl */ `
float bgHash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float bgValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = bgHash21(i);
  float b = bgHash21(i + vec2(1.0, 0.0));
  float c = bgHash21(i + vec2(0.0, 1.0));
  float d = bgHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float bgFbm3(vec2 p) {
  const mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 3; i++) {
    sum += amp * bgValueNoise(p);
    p = rot * p * 2.03 + vec2(11.7, -7.3);
    amp *= 0.48;
  }
  return sum;
}

vec3 bgTriWeights(vec3 n) {
  vec3 aw = pow(max(abs(n), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}

float bgTriNoise(vec3 p, vec3 w, float freq) {
  return bgValueNoise(p.zy * freq) * w.x
       + bgValueNoise(p.xz * freq + vec2(17.3, -9.1)) * w.y
       + bgValueNoise(p.xy * freq + vec2(-11.7, 23.4)) * w.z;
}

float bgTriFbm(vec3 p, vec3 w, float freq) {
  return bgFbm3(p.zy * freq) * w.x
       + bgFbm3(p.xz * freq + vec2(13.1, -7.7)) * w.y
       + bgFbm3(p.xy * freq + vec2(-5.9, 19.2)) * w.z;
}
`;

function applyBadgerTopsideShader(
  mat: THREE.MeshStandardMaterial,
  opts: BadgerTopsideShaderOptions,
): THREE.MeshStandardMaterial {
  const uniforms = {
    uWeathering: { value: opts.weathering },
    uSootStrength: { value: opts.sootStrength },
    uRustStrength: { value: opts.rustStrength },
    uGrimeStrength: { value: opts.grimeStrength },
    uEnamelVar: { value: opts.enamelVariation },
    uIsLifeboat: { value: opts.variant === 'lifeboat' ? 1.0 : 0.0 },
    uIsRed: { value: opts.variant === 'red' ? 1.0 : 0.0 },
    uIsFascia: { value: opts.variant === 'fascia' ? 1.0 : 0.0 },
  };

  mat.userData.badgerTopsideShader = true;
  mat.customProgramCacheKey = () => `shipsim-badger-topside-${opts.variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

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

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vShipPos;
        varying vec3 vShipNorm;
        uniform float uWeathering;
        uniform float uSootStrength;
        uniform float uRustStrength;
        uniform float uGrimeStrength;
        uniform float uEnamelVar;
        uniform float uIsLifeboat;
        uniform float uIsRed;
        uniform float uIsFascia;
        ${GLSL_BADGER_NOISE_HELPERS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float badgerRoughMod = 0.0;
        float badgerBumpH = 0.0;
        float badgerDetail = 0.0;

        vec3 bnRaw = vShipNorm;
        float bnLen = length(bnRaw);
        vec3 bn = bnLen > 1e-4 ? bnRaw / bnLen : vec3(0.0, 1.0, 0.0);
        if (uIsLifeboat > 0.5 && !gl_FrontFacing) {
          bn = -bn;
        }

        vec3 bw = bgTriWeights(bn);
        float bgFw = length(fwidth(vShipPos));
        badgerDetail = 1.0 - smoothstep(0.14, 1.35, bgFw);
        float bgFine = 1.0 - smoothstep(0.04, 0.42, bgFw);
        float vertMask = 1.0 - abs(bn.y);
        float topMask = smoothstep(0.35, 0.85, bn.y);

        // Exact canonical SS Badger sheer & deck heights (m):
        float bowU = clamp(-vShipPos.z / 62.56, 0.0, 1.0);
        float sternU = clamp(vShipPos.z / 58.0, 0.0, 1.0);
        float cabinY = 9.08 + (vShipPos.z < 0.0 ? 0.96 * pow(bowU, 1.85) : 0.22 * pow(sternU, 1.9));
        float whiteH = 1.72 + 0.24 * smoothstep(0.0, 1.0, (-vShipPos.z - 42.0) / 18.0);
        float redTopY = cabinY + whiteH + 0.34;
        float boatY = redTopY + 0.62;

        // 1. Non-repeating marine-enamel paint mottling, chalking & subtle welded-steel oil-canning:
        float enamelMacro = bgTriFbm(vShipPos, bw, 0.22);
        float enamelMid = bgTriFbm(vShipPos + vec3(4.2, -1.7, 9.5), bw, 1.15);
        float enamelMicro = bgTriNoise(vShipPos + vec3(-3.1, 6.4, 2.8), bw, 4.5);
        float paintVar = (enamelMacro - 0.5) * 0.22 + (enamelMid - 0.5) * 0.14 + (enamelMicro - 0.5) * 0.06 * bgFine;
        vec3 baseCol = diffuseColor.rgb * (1.0 + paintVar * uEnamelVar);

        // Slight warm/cool marine repaint patching (fresh enamel patches look cooler & slightly glossier):
        float patchMask = smoothstep(0.54, 0.78, enamelMacro);
        vec3 warmTint = mix(vec3(1.03, 1.005, 0.945), vec3(0.955, 0.985, 1.025), patchMask);
        baseCol *= mix(vec3(1.0), warmTint, uEnamelVar * (uIsRed > 0.5 ? 0.55 : 0.95));

        // Subtle oil-canning undulation along hull-attached vertical bands & cabin sides:
        float oilWave = sin(vShipPos.z * 3.8 + enamelMid * 2.2) * (0.45 + 0.55 * bgTriNoise(vShipPos, bw, 0.65));
        float oilMask = vertMask * badgerDetail * (1.0 - 0.5 * uIsLifeboat) * uWeathering;
        baseCol *= 1.0 + oilWave * 0.052 * oilMask;
        badgerBumpH += oilWave * 0.0085 * oilMask + (enamelMid - 0.5) * 0.0042 * badgerDetail + (enamelMicro - 0.5) * 0.0018 * bgFine;

        // 2. Sculptural ambient occlusion: undersides/soffits, deck-base splash grime, and under-eave brows:
        float underAo = smoothstep(-0.08, -0.72, bn.y);
        float underStrength = mix(0.36, 0.44, uIsLifeboat) * uGrimeStrength;
        baseCol *= 1.0 - underAo * underStrength;

        // Horizontal deck-cove splash grime (just above Cabin, Boat, and Pilothouse decks):
        float coveCabin = (1.0 - smoothstep(0.0, 0.42, vShipPos.y - cabinY)) * step(-0.08, vShipPos.y - cabinY);
        float coveBoat = (1.0 - smoothstep(0.0, 0.62, vShipPos.y - boatY)) * step(-0.08, vShipPos.y - boatY);
        float phZone = step(vShipPos.z, -28.0);
        float covePh = (1.0 - smoothstep(0.0, 0.46, vShipPos.y - 15.22)) * step(-0.08, vShipPos.y - 15.22) * phZone;
        float coveNoise = 0.65 + 0.60 * bgTriFbm(vShipPos + vec3(2.0, 0.0, -5.0), bw, 1.35);
        float deckCove = max(coveCabin, max(coveBoat, covePh)) * (0.42 + 0.58 * vertMask) * coveNoise;

        // Under-eave brow shadows beneath structural overhangs & window sills:
        float eaveProm = (1.0 - smoothstep(0.0, 0.34, (cabinY + whiteH) - vShipPos.y)) * step(0.0, (cabinY + whiteH) - vShipPos.y);
        float balcZone = smoothstep(-42.0, -40.5, vShipPos.z) * (1.0 - smoothstep(-30.2, -28.8, vShipPos.z));
        float eaveBalc = (1.0 - smoothstep(0.0, 0.78, 15.08 - vShipPos.y)) * step(-0.05, 15.08 - vShipPos.y) * balcZone;
        float phRoofZone = smoothstep(-41.2, -39.8, vShipPos.z) * (1.0 - smoothstep(-29.8, -28.4, vShipPos.z));
        float eavePhRoof = (1.0 - smoothstep(0.0, 0.36, 17.87 - vShipPos.y)) * step(-0.02, 17.87 - vShipPos.y) * phRoofZone;
        float eavePhSill = (1.0 - smoothstep(0.0, 0.38, 16.27 - vShipPos.y)) * step(-0.02, 16.27 - vShipPos.y) * phRoofZone;
        float bdZone = smoothstep(-21.8, -20.2, vShipPos.z) * (1.0 - smoothstep(29.8, 31.6, vShipPos.z));
        float eaveBd = (1.0 - smoothstep(0.0, 0.42, (boatY + 2.71) - vShipPos.y)) * step(-0.02, (boatY + 2.71) - vShipPos.y) * bdZone;
        float aftShZone = smoothstep(37.5, 38.8, vShipPos.z);
        float eaveAftSh = (1.0 - smoothstep(0.0, 0.36, (boatY + 2.53) - vShipPos.y)) * step(-0.02, (boatY + 2.53) - vShipPos.y) * aftShZone;
        float eaveShadow = max(
          max(eaveProm * 0.78, eaveBalc * 1.0),
          max(max(eavePhRoof * 0.68, eavePhSill * 0.46), max(eaveBd * 0.72, eaveAftSh * 0.66))
        ) * vertMask;

        float grimeAmt = clamp((deckCove * 0.28 + eaveShadow * 0.34) * uGrimeStrength, 0.0, 0.56);
        baseCol = mix(baseCol, baseCol * vec3(0.46, 0.44, 0.39), grimeAmt);

        // 3. Gravity-driven rainwater runnels & sparse muted rust-blush weeping (maintained NHL steamer look):
        float streakCoord = bw.x > bw.z ? vShipPos.z : vShipPos.x;
        float runnelA = bgValueNoise(vec2(streakCoord * 1.9, vShipPos.y * 0.28 + 3.1));
        float runnelB = bgValueNoise(vec2(streakCoord * 5.2 + 17.4, vShipPos.y * 0.55));
        float runnelMask = smoothstep(0.46, 0.80, runnelA * 0.62 + runnelB * 0.38) * vertMask * badgerDetail;
        // Stronger just below eaves, rails, window sills, and horizontal bands:
        float runnelBias = clamp(0.46 + eaveShadow * 1.0 + coveBoat * 0.38 + topMask * 0.15, 0.0, 1.0);
        float runnelAmt = runnelMask * runnelBias * 0.30 * uGrimeStrength;
        baseCol = mix(baseCol, baseCol * vec3(0.54, 0.52, 0.46), runnelAmt);
        badgerBumpH -= runnelAmt * 0.0028;

        // Sparse muted rust blush near drip edges, deck coves & fascia seams:
        float rustNoise = bgValueNoise(vec2(streakCoord * 3.1 + 7.2, vShipPos.y * 0.42 - 1.9)) * bgTriFbm(vShipPos + vec3(-6.0, 2.3, 4.1), bw, 0.85);
        float rustBias = clamp(deckCove * 0.90 + eaveProm * 0.72 + eaveBalc * 0.55 + uIsFascia * 0.32 + 0.14, 0.0, 1.0);
        float rustMask = smoothstep(0.30, 0.60, rustNoise) * rustBias * vertMask * badgerDetail * uRustStrength;
        vec3 rustBlush = vec3(0.56, 0.31, 0.16);
        float rustBlend = clamp(rustMask * (0.24 + 0.18 * runnelA), 0.0, 0.42);
        baseCol = mix(baseCol, rustBlush, rustBlend);

        // 4. Coal-fired LMC funnel soot / fly-ash patina drifting aft of funnel (z > -2.0):
        float aftDrift = smoothstep(-2.0, 6.0, vShipPos.z) * (1.0 - smoothstep(38.0, 56.0, vShipPos.z));
        float sootHeight = smoothstep(boatY - 0.8, boatY + 2.2, vShipPos.y);
        float sootNoise = 0.58 + 0.42 * bgTriFbm(vShipPos * vec3(1.0, 0.65, 0.35) + vec3(0.0, 5.1, -8.3), bw, 0.55);
        float sootTopBias = mix(0.72, 1.08, topMask);
        float sootAmt = clamp(aftDrift * sootHeight * sootNoise * sootTopBias * 0.28 * uSootStrength * uWeathering, 0.0, 0.38);
        baseCol = mix(baseCol, baseCol * vec3(0.52, 0.49, 0.43), sootAmt);

        // 5. Extra lifeboat hull/keel chalking & davit rub scuffing:
        if (uIsLifeboat > 0.5) {
          float lbChalk = smoothstep(0.22, 0.82, enamelMacro) * 0.15 * uWeathering;
          float lbScuff = underAo * (0.45 + 0.55 * enamelMid) * 0.32 * uGrimeStrength;
          baseCol = mix(baseCol, baseCol * vec3(0.70, 0.69, 0.65), lbScuff);
          baseCol = mix(baseCol, mix(baseCol, vec3(0.78, 0.79, 0.78), 0.35), lbChalk * topMask);
        }

        diffuseColor.rgb = baseCol;

        // Roughness modulation: fresh enamel patches slightly glossier; chalk/soot/rust/grime matte:
        badgerRoughMod = -patchMask * 0.14 * uEnamelVar
                       + (1.0 - patchMask) * 0.07 * uWeathering
                       + sootAmt * 0.58
                       + rustBlend * 0.50
                       + grimeAmt * 0.30
                       + runnelAmt * 0.26
                       + uIsLifeboat * 0.06;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + badgerRoughMod, 0.24, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (badgerDetail > 0.01) {
          vec3 vp = -vViewPosition;
          vec3 dPdx = dFdx(vp);
          vec3 dPdy = dFdy(vp);
          vec3 r1 = cross(dPdy, normal);
          vec3 r2 = cross(normal, dPdx);
          float fDet = dot(dPdx, r1);
          if (abs(fDet) > 1e-8) {
            float dhdx = dFdx(badgerBumpH);
            float dhdy = dFdy(badgerBumpH);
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

/** Bake canonical ship-local position & normal attributes so topside shaders never swim. */
function bakeBadgerShipSpaceAttributes(
  root: THREE.Object3D,
  hs: { sB: number; sD: number; sL: number },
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
    if (!mats.some((mt) => mt && mt.userData?.badgerTopsideShader === true)) return;

    if (seenGeos.has(mesh.geometry)) {
      mesh.geometry = mesh.geometry.clone();
    }
    seenGeos.add(mesh.geometry);

    const geo = mesh.geometry;
    const posAttr = geo.getAttribute('position');
    if (!posAttr) return;
    if (!geo.getAttribute('normal')) {
      geo.computeVertexNormals();
    }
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
// Main Procedural Model Builder: createSsBadger
// -----------------------------------------------------------------------------

export function createSsBadger(options: SsBadgerOptions = {}): THREE.Group {
  const L = options.length ?? BADGER_SPECS.loa;
  const B = options.beam ?? BADGER_SPECS.beam;
  const D = options.depth ?? BADGER_SPECS.sparDeckDepth;
  const T = options.draft ?? BADGER_SPECS.designDraft;
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  const pal: SsBadgerPalette = { ...DEFAULT_PALETTE, ...(options.colors ?? {}) };

  const hs = createBadgerHull(L, B, D, T);
  const { sL, sB, sD, halfL, halfB } = hs;

  const pbr = createBadgerPbrSuite();
  const stdPbr = (
    color: string,
    metalness: number,
    set: PbrTexSet,
    normalScale: number,
    side: THREE.Side = THREE.FrontSide,
  ) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: 1.0, // roughnessMap encodes calibrated physical roughness
      metalness,
      map: set.albedo,
      normalMap: set.normal,
      normalScale: new THREE.Vector2(normalScale, normalScale),
      roughnessMap: set.roughness,
      side,
    });

  const m: BadgerMaterials = {
    hullBlack: stdPbr(pal.hullBlack, 0.26, pbr.hull, 0.62),
    matteBlack: stdPbr('#1a1e23', 0.20, pbr.stack, 0.34),
    bottomOxide: stdPbr(pal.bottomOxide, 0.14, pbr.hull, 0.38),
    superWhite: applyBadgerTopsideShader(stdPbr(pal.superWhite, 0.08, pbr.cabin, 0.15), {
      variant: 'white',
      weathering: 1.0,
      sootStrength: 0.90,
      rustStrength: 0.70,
      grimeStrength: 0.90,
      enamelVariation: 1.0,
    }),
    lifeboatWhite: applyBadgerTopsideShader(stdPbr(pal.superWhite, 0.08, pbr.lifeboat, 0.38, THREE.DoubleSide), {
      variant: 'lifeboat',
      weathering: 1.15,
      sootStrength: 0.95,
      rustStrength: 0.55,
      grimeStrength: 1.0,
      enamelVariation: 1.0,
    }),
    stripeRed: applyBadgerTopsideShader(stdPbr(pal.stripeRed, 0.10, pbr.cabin, 0.14), {
      variant: 'red',
      weathering: 0.85,
      sootStrength: 0.65,
      rustStrength: 0.35,
      grimeStrength: 0.65,
      enamelVariation: 0.80,
    }),
    fasciaGray: applyBadgerTopsideShader(stdPbr(pal.fasciaGray, 0.14, pbr.cabin, 0.18), {
      variant: 'fascia',
      weathering: 0.95,
      sootStrength: 0.85,
      rustStrength: 0.75,
      grimeStrength: 0.85,
      enamelVariation: 0.85,
    }),
    deckCharcoal: stdPbr(pal.deckCharcoal, 0.08, pbr.deck, 0.48),
    carDeckSteel: stdPbr('#4f5760', 0.36, pbr.carDeck, 0.55),
    steelGray: stdPbr(pal.steelGray, 0.32, pbr.stack, 0.32),
    darkSteel: stdPbr('#262b30', 0.48, pbr.stack, 0.32),
    glassDark: new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: pbr.glass.albedo,
      normalMap: pbr.glass.normal,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: pbr.glass.roughness,
      roughness: 1.0,
      metalness: 0.68,
    }),
    safetyOrange: stdPbr(pal.safetyOrange, 0.12, pbr.lifeboat, 0.34),
    propBronze: new THREE.MeshStandardMaterial({ color: pal.propBronze, roughness: 0.34, metalness: 0.74 }),
    chairBlue: stdPbr(pal.chairBlue, 0.04, pbr.canvas, 0.45),
    recessDark: new THREE.MeshStandardMaterial({ color: pal.recessDark, roughness: 0.96, metalness: 0.02 }),
    brass: new THREE.MeshStandardMaterial({ color: pal.brass, roughness: 0.34, metalness: 0.76 }),
    anchorSteel: stdPbr('#4a3d33', 0.48, pbr.hull, 0.45),
    radarBlue: new THREE.MeshStandardMaterial({ color: '#1b64a8', roughness: 0.42, metalness: 0.25 }),
    wireRope: new THREE.MeshStandardMaterial({ color: '#202428', roughness: 0.55, metalness: 0.55 }),
    warmGlow: new THREE.MeshStandardMaterial({
      color: pal.warmLamp,
      emissive: new THREE.Color('#ffbe64'),
      emissiveIntensity: 0.55,
      roughness: 0.4,
    }),
  };

  const root = new THREE.Group();
  root.name = 'SS_Badger';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'ForeGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'AftGroup';
  root.add(foreGroup, aftGroup);

  // ===========================================================================
  // 1. LOFTED BLACK STEEL HULL SHELL, BOOT-TOP, RUB-RAILS & HULL DETAILS
  //    Strictly split at z = 0 (foreGroup z <= 0, aftGroup z >= 0).
  //    World-metric hull plate UVs (11.4 m x 6.0 m) align seamlessly across z = 0.
  // ===========================================================================
  const zForeHull = makeZSamples(-halfL, 0, 40);
  const zAftHull = makeZSamples(0, 62.56 * sL, 40);
  const bootTopY = -0.35 * sD;

  foreGroup.add(new THREE.Mesh(
    buildHullBand(hs, zForeHull, () => -T, () => bootTopY, 8, 0, true, 'both', 11.4, 6.0),
    m.bottomOxide,
  ));
  foreGroup.add(new THREE.Mesh(
    buildHullBand(hs, zForeHull, () => bootTopY, (z) => hs.cabinDeckY(z), 10, 0, false, 'both', 11.4, 6.0),
    m.hullBlack,
  ));

  aftGroup.add(new THREE.Mesh(
    buildHullBand(hs, zAftHull, () => -T, () => bootTopY, 8, 0, true, 'both', 11.4, 6.0),
    m.bottomOxide,
  ));
  aftGroup.add(new THREE.Mesh(
    buildHullBand(hs, zAftHull, () => bootTopY, (z) => hs.cabinDeckY(z), 10, 0, false, 'both', 11.4, 6.0),
    m.hullBlack,
  ));

  // Real-photo weathering overlays (strictly split at z = 0!):
  // 1) Longitudinal Ludington/Manitowoc slip-piling scuffs, mineral waterline haze & scupper drips:
  const hullWeatherMat = makeBadgerHullWeatheringMaterial();
  if (hullWeatherMat) {
    foreGroup.add(new THREE.Mesh(
      buildHullBand(hs, makeZSamples(-59.5 * sL, 0, 32), () => bootTopY, (z) => hs.cabinDeckY(z), 4, 0.030, false, 'both'),
      hullWeatherMat,
    ));
    aftGroup.add(new THREE.Mesh(
      buildHullBand(hs, makeZSamples(0, 58.0 * sL, 30), () => bootTopY, (z) => hs.cabinDeckY(z), 4, 0.030, false, 'both'),
      hullWeatherMat,
    ));
  }
  // 2) Iron-oxide rust & mud waterfalls weeping beneath both recessed bow anchor pockets:
  const anchorRustMat = makeBadgerAnchorRustMaterial();
  if (anchorRustMat) {
    foreGroup.add(new THREE.Mesh(
      buildHullBand(hs, makeZSamples(-58.8 * sL, -55.6 * sL, 12), () => bootTopY, () => 3.9 * sD, 4, 0.035, false, 'both'),
      anchorRustMat,
    ));
  }

  // Heavy bow stem bar rounding (sharp icebreaker prow, 22_badger_spartan.jpg):
  const stemPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const yy = lerp(-T + 0.16 * sB, hs.sheerTopY(-halfL), i / 16);
    stemPts.push(new THREE.Vector3(0, yy, hs.stemZAtY(yy)));
  }
  const stemGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stemPts), 20, 0.16 * sB, 6, false);
  foreGroup.add(new THREE.Mesh(stemGeo, m.hullBlack));

  // Twin heavy projecting horizontal steel fender rub-rails along both flanks (01_port_side.jpg, 05_2025_arriving.jpg):
  buildRubRail(hs, -59.5 * sL, 0, 32, 1.95 * sD, 0.34 * sD, 0.24 * sB, m.hullBlack, foreGroup);
  buildRubRail(hs, 0, 62.4 * sL, 32, 1.95 * sD, 0.34 * sD, 0.24 * sB, m.hullBlack, aftGroup);
  buildRubRail(hs, -59.2 * sL, 0, 32, 3.25 * sD, 0.28 * sD, 0.20 * sB, m.hullBlack, foreGroup);
  buildRubRail(hs, 0, 62.4 * sL, 32, 3.25 * sD, 0.28 * sD, 0.20 * sB, m.hullBlack, aftGroup);

  // Subtle boot-line rubbing band right near waterline (01_port_side.jpg):
  buildRubRail(hs, -56.0 * sL, 0, 24, 0.42 * sD, 0.22 * sD, 0.14 * sB, m.darkSteel, foreGroup);
  buildRubRail(hs, 0, 60.0 * sL, 24, 0.42 * sD, 0.22 * sD, 0.14 * sB, m.darkSteel, aftGroup);

  // Deep recessed diamond/pentagonal bow anchor pockets + stockless bower anchors (22_badger_spartan.jpg, 37_amenities_boat.jpg):
  for (const side of [-1, 1] as const) {
    const az = -57.3 * sL;
    const ay = 5.0 * sD;
    const hb = hs.halfBreadthAt(az, ay);
    const hbFwd = hs.halfBreadthAt(az - 1.8 * sL, ay);
    const hbAft = hs.halfBreadthAt(az + 1.8 * sL, ay);
    const yaw = Math.atan2(hbAft - hbFwd, 3.6 * sL) * side;

    const pocketGrp = new THREE.Group();
    pocketGrp.position.set(side * (hb - 0.12), ay, az);
    pocketGrp.rotation.y = yaw;

    // Angled dark recessed hawse pocket housing:
    const diamond = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.35 * sD, 2.75 * sL), m.recessDark);
    diamond.rotation.x = 0.62;
    diamond.position.x = -side * 0.22;
    pocketGrp.add(diamond);

    // Subtle steel pocket surround lip:
    const lip = new THREE.Mesh(new THREE.TorusGeometry(1.7 * sD, 0.13, 6, 4), m.darkSteel);
    lip.rotation.y = Math.PI / 2;
    lip.rotation.x = Math.PI / 4;
    lip.scale.set(0.88, 1.05, 1.0);
    lip.position.x = side * 0.11;
    pocketGrp.add(lip);

    // Bower anchor tucked into pocket:
    const anchor = buildBowerAnchor(m.anchorSteel, 1.02 * sD);
    anchor.position.set(side * 0.12, -0.55 * sD, 0.05 * sL);
    anchor.rotation.z = side * 0.18;
    anchor.rotation.x = 0.08;
    pocketGrp.add(anchor);
    foreGroup.add(pocketGrp);
  }

  // Row of recessed round car-deck portholes/scuttles & small vents along black hull (01_port_side.jpg, 33_850_0420_sm.jpg):
  const portHoleZs = [-38.2, -32.2, -26.2, -20.5, -14.8, -8.5, -2.5, 4.2, 16.5, 22.8, 28.5, 34.2, 39.8, 46.8];
  const phGeo = new THREE.CylinderGeometry(0.24 * sD, 0.24 * sD, 0.18, 10);
  phGeo.rotateZ(Math.PI / 2);
  for (const pzRaw of portHoleZs) {
    const pz = pzRaw * sL;
    const py = 6.2 * sD;
    const parent = pz < 0 ? foreGroup : aftGroup;
    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(pz, py);
      const hole = new THREE.Mesh(phGeo, m.recessDark);
      hole.position.set(side * (hb - 0.02), py, pz);
      parent.add(hole);
    }
  }

  // Midship rectangular cooling/ash discharge port (clearly seen in 01_port_side.jpg & 02_broadside_2014.jpg at z ≈ +9.2 m):
  for (const side of [-1, 1] as const) {
    const dz = 9.2 * sL;
    const dy = 4.35 * sD;
    const hb = hs.halfBreadthAt(dz, dy);
    aftGroup.add(box(0.24, 0.72 * sD, 1.95 * sL, m.recessDark, side * (hb - 0.03), dy - 0.36 * sD, dz));
    aftGroup.add(box(0.28, 0.12 * sD, 2.05 * sL, m.darkSteel, side * (hb + 0.02), dy + 0.34 * sD, dz));
    // Twin vertical recessed aft mooring/crew doors near z ≈ +43.5 m (01_port_side.jpg):
    for (const doorZ of [42.6, 44.3]) {
      const dhb = hs.halfBreadthAt(doorZ * sL, 4.1 * sD);
      aftGroup.add(box(0.18, 1.95 * sD, 0.85 * sL, m.darkSteel, side * (dhb + 0.01), 3.45 * sD, doorZ * sL));
    }
    // Forward hull twin round louvered vents seen in 33_850_0420_sm.jpg:
    for (const vz of [-41.8, -39.6]) {
      const vhb = hs.halfBreadthAt(vz * sL, 7.6 * sD);
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.42 * sD, 0.42 * sD, 0.16, 12), m.darkSteel);
      v.rotation.z = Math.PI / 2;
      v.position.set(side * (vhb + 0.02), 7.6 * sD, vz * sL);
      foreGroup.add(v);
    }
  }

  // Subtle painted bow draft marks at stem (port & stbd):
  const draftMat = makeBowNameMaterial('18 16 14', pal.hullBlack, '#c8ccd0');
  for (const side of [-1, 1] as const) {
    const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 2.2 * sD), draftMat);
    dm.position.set(side * 0.42, 0.25 * sD, hs.stemZAtY(0.25 * sD) + 0.72);
    dm.rotation.y = side * (Math.PI / 2 - 0.35);
    foreGroup.add(dm);
  }

  // ===========================================================================
  // 2. WHITE CABIN/PROMENADE BAND, CRIMSON STRIPE, GRAY FASCIA & WINDOWS
  // ===========================================================================
  const zForeWhiteSolid = makeZSamples(-halfL, -43.0 * sL, 18);
  // Solid flared white bow band (z = -62.56..-43.0 m):
  foreGroup.add(new THREE.Mesh(
    buildHullBand(hs, zForeWhiteSolid, (z) => hs.cabinDeckY(z), (z) => hs.cabinDeckY(z) + hs.whiteBandH(z), 4, 0, false, 'both', 6.0, 4.0),
    m.superWhite,
  ));
  // Bow round portholes/hawse vents & big oval mooring chock opening (37_amenities_boat.jpg, 07_2025_manitowoc.jpg):
  for (const side of [-1, 1] as const) {
    // 2 small dark round vents near upper bow white band (clear of "BADGER" lettering, per 06_2026_ludington.jpg):
    for (const vz of [-56.6, -47.9]) {
      const vy = hs.cabinDeckY(vz * sL) + 1.38 * sD;
      const hb = hs.halfBreadthAt(vz * sL, vy);
      const hb0 = hs.halfBreadthAt((vz - 0.8) * sL, vy);
      const hb1 = hs.halfBreadthAt((vz + 0.8) * sL, vy);
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.26 * sD, 0.26 * sD, 0.16, 12), m.recessDark);
      v.rotation.z = Math.PI / 2;
      v.rotation.y = Math.atan2(hb1 - hb0, 1.6 * sL) * side;
      v.position.set(side * (hb + 0.01), vy, vz * sL);
      foreGroup.add(v);
    }
    // Large oval bow mooring hawseport opening right below the red stripe at z ≈ -45.2 m (10_docked_manitowoc.jpg):
    const hz = -45.2 * sL;
    const hy = hs.cabinDeckY(hz) + 1.08 * sD;
    const hhb = hs.halfBreadthAt(hz, hy);
    const oval = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.92 * sD, 2.35 * sL), m.recessDark);
    oval.position.set(side * (hhb - 0.06), hy, hz);
    foreGroup.add(oval);
    // Twin round mooring eyes just beneath oval hawseport (37_amenities_boat.jpg):
    for (const dz of [-0.45, 0.45]) {
      const ehb = hs.halfBreadthAt(hz + dz * sL, hs.cabinDeckY(hz) + 0.1 * sD);
      const eye = new THREE.Mesh(new THREE.TorusGeometry(0.21 * sD, 0.06, 6, 12), m.darkSteel);
      eye.rotation.y = Math.PI / 2;
      eye.position.set(side * (ehb + 0.04), hs.cabinDeckY(hz) + 0.15 * sD, hz + dz * sL);
      foreGroup.add(eye);
    }
  }

  // Crisp black "BADGER" bow nameplates lofted as curved ribbons hugging bow flare (zero clipping!):
  const badgerBowMat = makeBowNameMaterial('BADGER', pal.superWhite, '#15191e');
  for (const side of [-1, 1] as const) {
    const z0 = -54.8 * sL;
    const z1 = -49.0 * sL;
    const segs = 10;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const z = lerp(z0, z1, t);
      const y0 = hs.cabinDeckY(z) + 0.28 * sD;
      const y1 = y0 + 1.15 * sD;
      const x0 = side * (hs.halfBreadthAt(z, y0) + 0.065);
      const x1 = side * (hs.halfBreadthAt(z, y1) + 0.065);
      pos.push(x0, y0, z, x1, y1, z);
      const u = side < 0 ? t : 1 - t;
      uvs.push(u, 0, u, 1);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = (i + 1) * 2;
      const c = i * 2 + 1;
      const d = (i + 1) * 2 + 1;
      if (side > 0) idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    foreGroup.add(new THREE.Mesh(geo, badgerBowMat));
  }

  // Covered recessed Promenade Deck openings (z = -43.0..+2.8 m, 10 bays matching 01_port_side.jpg & 33_850_0420_sm.jpg):
  // Built with genuine 3D recessed inner white bulkhead, sill, lintel, rounded vertical mullions,
  // black horizontal safety rails across bays, and paired dark stateroom windows inside!
  const promZ0 = -43.0 * sL;
  const promZ1 = 2.8 * sL;
  const innerRecessM = 1.05 * sB;

  // Inner cabin white bulkhead running along full promenade zone (split at z = 0):
  foreGroup.add(new THREE.Mesh(
    buildHullBand(hs, makeZSamples(promZ0, 0, 20), (z) => hs.cabinDeckY(z), (z) => hs.cabinDeckY(z) + hs.whiteBandH(z), 2, -innerRecessM, false, 'both', 6.0, 4.0),
    m.superWhite,
  ));
  aftGroup.add(new THREE.Mesh(
    buildHullBand(hs, makeZSamples(0, promZ1, 4), (z) => hs.cabinDeckY(z), (z) => hs.cabinDeckY(z) + hs.whiteBandH(z), 2, -innerRecessM, false, 'both', 6.0, 4.0),
    m.superWhite,
  ));
  // Dark recessed promenade deck floor & soffit ceiling:
  foreGroup.add(new THREE.Mesh(
    buildDeckSheet(hs, makeZSamples(promZ0, 0, 18), (z) => hs.cabinDeckY(z) + 0.02, 4, 0, 0, false),
    m.deckCharcoal,
  ));
  aftGroup.add(new THREE.Mesh(
    buildDeckSheet(hs, makeZSamples(0, promZ1, 4), (z) => hs.cabinDeckY(z) + 0.02, 4, 0, 0, false),
    m.deckCharcoal,
  ));

  // Outer lower sill & upper lintel framing the open promenade bays (split at z = 0):
  for (const [zA, zB, parent] of [[promZ0, 0, foreGroup], [0, promZ1, aftGroup]] as const) {
    const zs = makeZSamples(zA, zB, Math.max(4, Math.round((zB - zA) / 2.2)));
    parent.add(new THREE.Mesh(
      buildHullBand(hs, zs, (z) => hs.cabinDeckY(z), (z) => hs.cabinDeckY(z) + 0.34 * sD, 1, 0, false, 'both', 6.0, 4.0),
      m.superWhite,
    ));
    parent.add(new THREE.Mesh(
      buildHullBand(
        hs,
        zs,
        (z) => hs.cabinDeckY(z) + hs.whiteBandH(z) - 0.24 * sD,
        (z) => hs.cabinDeckY(z) + hs.whiteBandH(z),
        1,
        0,
        false,
        'both',
        6.0,
        4.0,
      ),
      m.superWhite,
    ));
  }

  // 10 promenade pillar dividers, rounded corner webs, black bay handrails, inner stateroom windows & warm deckhead lamps:
  const nBays = 10;
  const bayPitch = (promZ1 - promZ0) / nBays;
  for (let i = 0; i <= nBays; i++) {
    const zp = promZ0 + i * bayPitch;
    const parent = zp < 0 ? foreGroup : aftGroup;
    const yBase = hs.cabinDeckY(zp);
    const wbH = hs.whiteBandH(zp);
    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(zp, yBase + wbH * 0.5);
      parent.add(box(0.32 * sB, wbH, 0.54 * sL, m.superWhite, side * (hb - 0.14 * sB), yBase, zp));
      // Small rounded-corner gusset inside bay openings (signature silhouette in 33_850_0420_sm.jpg):
      if (i < nBays) {
        const zbStart = Math.max(zp + 0.27 * sL, zp < 0 && zp + bayPitch > 0 ? zp + 0.27 * sL : zp + 0.27 * sL);
        const zbEnd = zp + bayPitch - 0.27 * sL;
        const segments: Array<[number, number, THREE.Group]> =
          zbStart < 0 && zbEnd > 0
            ? [[zbStart, -0.02, foreGroup], [0.02, zbEnd, aftGroup]]
            : [[zbStart, zbEnd, zbStart < 0 ? foreGroup : aftGroup]];
        for (const [sa, sb, pGrp] of segments) {
          const yA = hs.cabinDeckY(sa) + 0.34 * sD;
          const yB = hs.cabinDeckY(sb) + 0.34 * sD;
          const xA = side * (hs.halfBreadthAt(sa, yA + 0.4) - 0.08 * sB);
          const xB = side * (hs.halfBreadthAt(sb, yB + 0.4) - 0.08 * sB);
          addPipeRailingSegment(
            new THREE.Vector3(xA, yA, sa),
            new THREE.Vector3(xB, yB, sb),
            0.52 * sD,
            1.6,
            m.hullBlack,
            pGrp,
            0.032,
            false,
          );
        }
        // Two dark rectangular vertical stateroom windows + subtle warm recessed soffit lamp inside each bay:
        for (const frac of [0.34, 0.66]) {
          const wz = zp + bayPitch * frac;
          if (Math.abs(wz) < 0.38) continue; // keep strictly clear of z=0 break
          const wp = wz < 0 ? foreGroup : aftGroup;
          const wy = hs.cabinDeckY(wz);
          const whb = hs.halfBreadthAt(wz, wy + 0.9 * sD) - innerRecessM;
          wp.add(box(0.14, 0.92 * sD, 0.56 * sL, m.glassDark, side * (whb + 0.02), wy + 0.44 * sD, wz));
        }
        const lz = zp + bayPitch * 0.5;
        if (Math.abs(lz) > 0.2) {
          const lp = lz < 0 ? foreGroup : aftGroup;
          const ly = hs.cabinDeckY(lz) + wbH - 0.30 * sD;
          const lhb = hs.halfBreadthAt(lz, ly) - 0.55 * sB;
          lp.add(box(0.12, 0.09, 0.16, m.warmGlow, side * lhb, ly, lz));
        }
      }
    }
  }

  // Solid white aft salon/lounge band (z = +2.8..+57.3 m, aftGroup):
  const zAftWhite = makeZSamples(promZ1, 57.3 * sL, 30);
  aftGroup.add(new THREE.Mesh(
    buildHullBand(hs, zAftWhite, (z) => hs.cabinDeckY(z), (z) => hs.cabinDeckY(z) + hs.whiteBandH(z), 4, 0, false, 'both', 6.0, 4.0),
    m.superWhite,
  ));

  // Aft salon window banks matching 01_port_side.jpg & 02_broadside_2014.jpg:
  // 1) Tight bank of 13 narrow vertical dining/salon windows (z = +4.0..+19.5 m):
  for (let i = 0; i < 13; i++) {
    const wz = lerp(4.2, 19.3, i / 12) * sL;
    const wy = hs.cabinDeckY(wz) + 0.48 * sD;
    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(wz, wy + 0.4);
      aftGroup.add(box(0.16, 0.88 * sD, 0.72 * sL, m.glassDark, side * (hb + 0.01), wy, wz));
    }
  }
  // 2) 7 wider lounge windows (z = +21.8..+39.0 m):
  for (let i = 0; i < 7; i++) {
    const wz = lerp(22.2, 38.6, i / 6) * sL;
    const wy = hs.cabinDeckY(wz) + 0.50 * sD;
    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(wz, wy + 0.4);
      aftGroup.add(box(0.16, 0.82 * sD, 1.85 * sL, m.glassDark, side * (hb + 0.01), wy, wz));
    }
  }
  // 3) 5 wide panoramic aft-lounge windows (z = +41.2..+55.2 m):
  for (let i = 0; i < 5; i++) {
    const wz = lerp(41.8, 54.4, i / 4) * sL;
    const wy = hs.cabinDeckY(wz) + 0.50 * sD;
    for (const side of [-1, 1] as const) {
      const hb = hs.halfBreadthAt(wz, wy + 0.4);
      aftGroup.add(box(0.16, 0.86 * sD, 2.25 * sL, m.glassDark, side * (hb + 0.01), wy, wz));
    }
  }

  // Continuous Crimson-Red Horizontal Accent Stripe (stem to stern, split at z = 0):
  foreGroup.add(new THREE.Mesh(
    buildHullBand(
      hs,
      makeZSamples(-halfL, 0, 38),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z) + hs.redStripeH,
      2,
      0.025,
      false,
      'both',
      6.0,
      4.0,
    ),
    m.stripeRed,
  ));
  aftGroup.add(new THREE.Mesh(
    buildHullBand(
      hs,
      makeZSamples(0, 57.3 * sL, 30),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z) + hs.redStripeH,
      2,
      0.025,
      false,
      'both',
      6.0,
      4.0,
    ),
    m.stripeRed,
  ));

  // Continuous Medium Battleship-Gray Boat Deck Fascia / Tall Flared Bow Bulwark (split at z = 0):
  foreGroup.add(new THREE.Mesh(
    buildHullBand(
      hs,
      makeZSamples(-halfL, 0, 40),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z) + hs.redStripeH,
      (z) => hs.sheerTopY(z),
      3,
      0.02,
      false,
      'both',
      6.0,
      4.0,
    ),
    m.fasciaGray,
  ));
  aftGroup.add(new THREE.Mesh(
    buildHullBand(
      hs,
      makeZSamples(0, 57.3 * sL, 30),
      (z) => hs.cabinDeckY(z) + hs.whiteBandH(z) + hs.redStripeH,
      (z) => hs.sheerTopY(z),
      2,
      0.02,
      false,
      'both',
      6.0,
      4.0,
    ),
    m.fasciaGray,
  ));

  // Crisp White Top Cap Rail around bow bulwark (z = -62.56..-39.8 m, visible in 05_2025_arriving.jpg & 34_bowfull.jpg):
  foreGroup.add(new THREE.Mesh(
    buildHullBand(
      hs,
      makeZSamples(-halfL, -39.5 * sL, 20),
      (z) => hs.sheerTopY(z),
      (z) => hs.sheerTopY(z) + 0.22 * sD,
      1,
      0.04,
      false,
      'both',
      6.0,
      4.0,
    ),
    m.superWhite,
  ));

  // Boat Deck / Upper Promenade flat dark charcoal deck surfaces (split at z = 0):
  foreGroup.add(new THREE.Mesh(
    buildDeckSheet(hs, makeZSamples(-halfL, 0, 38), (z) => hs.boatDeckY(z), 10, 0.08, 0.10, true),
    m.deckCharcoal,
  ));
  aftGroup.add(new THREE.Mesh(
    buildDeckSheet(hs, makeZSamples(0, 57.3 * sL, 28), (z) => hs.boatDeckY(z), 10, 0.08, 0.10, false),
    m.deckCharcoal,
  ));

  // ===========================================================================
  // 3. OPEN BOW PASSENGER DECK (34_bowfull.jpg — foreGroup)
  // ===========================================================================
  // Inner flared white bulwark wall + structural web frames around bow deck apex:
  const bowBulwarkPts = makeZSamples(-61.8 * sL, -39.8 * sL, 18);
  for (const side of [-1, 1] as const) {
    for (let i = 0; i < bowBulwarkPts.length - 1; i++) {
      const z0 = bowBulwarkPts[i]!;
      const z1 = bowBulwarkPts[i + 1]!;
      const y0 = hs.boatDeckY(z0);
      const yTop = hs.sheerTopY(z0) + 0.22 * sD;
      const x0 = side * (hs.halfBreadthAt(z0, y0) - 0.16);
      const x1 = side * (hs.halfBreadthAt(z1, hs.boatDeckY(z1)) - 0.16);
      const seg = strut(
        new THREE.Vector3(x0, (y0 + yTop) * 0.5, z0),
        new THREE.Vector3(x1, (hs.boatDeckY(z1) + hs.sheerTopY(z1) + 0.22 * sD) * 0.5, z1),
        0.1,
        0.1,
        m.superWhite,
        4,
      );
      foreGroup.add(seg);
      // Inner vertical white structural rib frame (prominent in 34_bowfull.jpg):
      if (i % 2 === 0 && i > 0) {
        foreGroup.add(box(0.28, yTop - y0, 0.14, m.superWhite, x0 - side * 0.18, y0, z0));
      }
    }
    // White inner bow bulwark band facing inboard:
    foreGroup.add(new THREE.Mesh(
      buildHullBand(
        hs,
        bowBulwarkPts,
        (z) => hs.boatDeckY(z),
        (z) => hs.sheerTopY(z) + 0.22 * sD,
        1,
        -0.22,
        false,
        side > 0 ? 'stbd' : 'port',
      ),
      m.superWhite,
    ));
  }
  // Flip inner bulwark double-sided so inboard faces never cull:
  foreGroup.children.slice(-2).forEach((o) => {
    const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
    if (mm) mm.side = THREE.DoubleSide;
  });

  // Black bow windbreak plate tucked cleanly behind flared apex + tall white jackstaff (34_bowfull.jpg):
  const bowFloorY = hs.boatDeckY(-61.2 * sL) + 0.12;
  foreGroup.add(box(2.2 * sB, 0.92 * sD, 0.32, m.hullBlack, 0, bowFloorY, -61.0 * sL));
  const jackstaff = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.095, 4.15 * sD, 8), m.superWhite);
  jackstaff.position.set(0, bowFloorY + 0.92 * sD + 2.075 * sD, -61.7 * sL);
  foreGroup.add(jackstaff);
  // Small bow stemhead marker light dome:
  const jackLight = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), m.superWhite);
  jackLight.position.set(0, bowFloorY + 1.15 * sD, -61.35 * sL);
  foreGroup.add(jackLight);

  // Iconic rows of white-framed royal-blue canvas lounge chairs on open bow deck (34_bowfull.jpg):
  const chairPositions: Array<[number, number, number]> = [
    // Forward cluster facing bow:
    [-2.4, -49.2, 0], [-1.3, -49.2, 0], [0.0, -49.2, 0], [1.3, -49.2, 0], [2.4, -49.2, 0],
    [-2.8, -46.8, 0], [-1.5, -46.8, 0], [-0.2, -46.8, 0], [1.1, -46.8, 0], [2.4, -46.8, 0],
    [-4.2, -44.2, 0], [-2.9, -44.2, 0], [-1.6, -44.2, 0], [1.6, -44.2, 0], [2.9, -44.2, 0], [4.2, -44.2, 0],
    // Perimeter flank chairs angled slightly inward:
    [-5.8, -47.0, 0.45], [-4.6, -51.5, 0.55], [5.8, -47.0, -0.45], [4.6, -51.5, -0.55],
  ];
  for (const [cx, cz, yaw] of chairPositions) {
    const ch = buildLoungeChair(m.superWhite, m.chairBlue);
    ch.position.set(cx * sB, hs.boatDeckY(cz * sL) + 0.08, cz * sL);
    ch.rotation.y = yaw;
    foreGroup.add(ch);
  }
  // White lifejacket / storage boxes flanking the bow bulwark (34_bowfull.jpg):
  for (const side of [-1, 1] as const) {
    for (const bz of [-48.2, -42.6]) {
      const bY = hs.boatDeckY(bz * sL) + 0.05;
      const hb = hs.halfBreadthAt(bz * sL, bY) - 0.85;
      foreGroup.add(box(0.85, 0.92, 1.45, m.superWhite, side * hb, bY, bz * sL));
    }
  }

  // ===========================================================================
  // 4. CURVED TEXAS HOUSE, 17-PANE PILOTHOUSE, RADARS & FWD SIGNAL MAST (foreGroup)
  // ===========================================================================
  const texasBaseY = hs.boatDeckY(-36.5 * sL) + 0.06;
  const texasBackZ = -32.2 * sL;
  const texasApexZ = -40.4 * sL;
  const texasHW = 6.95 * sB;
  const texasH = 2.95 * sD;

  // Lower white curved wall + black toe-kick + middle red belt + wide upper gray band (35_bow1.jpg):
  buildCurvedFrontBand(texasHW, texasBackZ, texasApexZ, texasBaseY, texasBaseY + 0.22 * sD, 24, m.hullBlack, foreGroup, 1.45, 0, 11.4, 6.0);
  buildCurvedFrontBand(texasHW, texasBackZ, texasApexZ, texasBaseY + 0.22 * sD, texasBaseY + 1.88 * sD, 24, m.superWhite, foreGroup, 1.45, 0, 6.0, 4.0);
  buildCurvedFrontBand(texasHW + 0.03, texasBackZ, texasApexZ - 0.03, texasBaseY + 1.88 * sD, texasBaseY + 2.15 * sD, 24, m.stripeRed, foreGroup, 1.45, 0, 6.0, 4.0);
  buildCurvedFrontBand(texasHW + 0.02, texasBackZ, texasApexZ - 0.02, texasBaseY + 2.15 * sD, texasBaseY + texasH, 24, m.fasciaGray, foreGroup, 1.45, 0, 6.0, 4.0);
  buildCurvedFrontCap(texasHW + 0.04, texasBackZ, texasApexZ, texasBaseY + texasH, 0.14 * sD, 24, m.superWhite, foreGroup, 1.45);

  // Two recessed vertical windows, bronze National Historic Landmark plaque & 2 black park benches on Texas front (35_bow1.jpg):
  for (const wx of [-3.2, 3.2]) {
    const t = Math.asin(clamp(wx / 6.95, -0.95, 0.95));
    const wz = texasBackZ - Math.pow(Math.cos(t), 1.45) * (texasBackZ - texasApexZ) - 0.06;
    const win = box(0.76 * sB, 1.05 * sD, 0.14, m.glassDark, wx * sB, texasBaseY + 0.52 * sD, wz);
    win.rotation.y = -t * 0.72;
    foreGroup.add(win);
  }
  const plaqueMat = makeNhlPlaqueMaterial(pal.brass);
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.92 * sB, 0.68 * sD, 0.08), plaqueMat);
  plaque.position.set(0, texasBaseY + 1.02 * sD, texasApexZ - 0.05);
  foreGroup.add(plaque);
  const plaqueTop = new THREE.Mesh(new THREE.BoxGeometry(0.96 * sB, 0.14 * sD, 0.08), m.brass);
  plaqueTop.position.set(0, texasBaseY + 1.56 * sD, texasApexZ - 0.05);
  foreGroup.add(plaqueTop);

  // Twin dark steel benches at base of Texas house:
  for (const bx of [-1.75, 1.75]) {
    foreGroup.add(box(1.95 * sB, 0.08, 0.48, m.hullBlack, bx * sB, texasBaseY + 0.42, texasApexZ - 0.42));
    foreGroup.add(box(1.95 * sB, 0.48, 0.08, m.hullBlack, bx * sB, texasBaseY + 0.42, texasApexZ - 0.22));
    for (const lx of [-0.82, 0.82]) {
      foreGroup.add(box(0.08, 0.46, 0.46, m.hullBlack, (bx + lx) * sB, texasBaseY, texasApexZ - 0.42));
    }
  }
  // Orange lifebuoys on curved port & stbd Texas corners (35_bow1.jpg):
  for (const side of [-1, 1] as const) {
    const ring = buildLifebuoy(m.safetyOrange, m.superWhite);
    ring.position.set(side * (texasHW * 0.92), texasBaseY + 1.05 * sD, texasBackZ - 2.3 * sL);
    ring.rotation.y = side * 0.55;
    foreGroup.add(ring);
  }

  // Side walls & overhang supporting curved cantilevered pilothouse wings:
  const phY = texasBaseY + texasH + 0.10 * sD;
  const phH = 2.65 * sD;
  const phBackZ = -33.4 * sL;
  const phApexZ = -39.4 * sL;
  const phHW = 8.45 * sB; // spans nearly full beam!

  // Open wing balcony floors, white structural knee brackets & handrails extending out to ±8.95 m (35_bow1.jpg & 37_amenities_boat.jpg):
  buildCurvedFrontCap(phHW + 0.52 * sB, phBackZ + 3.4 * sL, phApexZ + 0.25 * sL, phY - 0.14 * sD, 0.18 * sD, 28, m.superWhite, foreGroup, 1.85);
  for (const side of [-1, 1] as const) {
    // Wing balcony side struts & angled knee brackets bracing underside to Texas house wall:
    foreGroup.add(box(1.55 * sB, 0.22 * sD, 5.2 * sL, m.superWhite, side * (texasHW + 0.72 * sB), phY - 0.22 * sD, -33.2 * sL));
    for (const bz of [-33.6, -32.2, -30.8]) {
      foreGroup.add(strut(
        new THREE.Vector3(side * (texasHW - 0.05), phY - 1.15 * sD, bz * sL),
        new THREE.Vector3(side * (phHW + 0.35 * sB), phY - 0.16 * sD, bz * sL),
        0.085, 0.085, m.superWhite, 6,
      ));
    }
    addPipeRailingSegment(
      new THREE.Vector3(side * (phHW + 0.46 * sB), phY + 0.04, -34.2 * sL),
      new THREE.Vector3(side * (phHW + 0.46 * sB), phY + 0.04, -30.2 * sL),
      0.98 * sD,
      1.2,
      m.superWhite,
      foreGroup,
      0.032,
    );
    // Wing side nameplate "BADGER" flush on straight pilothouse side wall:
    const plateMat = makeBowNameMaterial('BADGER', pal.superWhite, '#181c20');
    const wingPlate = new THREE.Mesh(new THREE.PlaneGeometry(1.75 * sL, 0.42 * sD), plateMat);
    wingPlate.position.set(side * (phHW + 0.08), phY + 0.56 * sD, -31.8 * sL);
    wingPlate.rotation.y = side * Math.PI / 2;
    foreGroup.add(wingPlate);
  }

  // Pilothouse curved outer sill, header & 17-pane wraparound dark windows (35_bow1.jpg):
  buildCurvedFrontBand(phHW, phBackZ, phApexZ, phY, phY + 1.05 * sD, 28, m.superWhite, foreGroup, 1.85, 0, 6.0, 4.0);
  // Recessed dark wraparound glass core slightly inset from mullions:
  buildCurvedFrontBand(phHW - 0.14 * sB, phBackZ, phApexZ + 0.14 * sL, phY + 1.05 * sD, phY + 2.28 * sD, 28, m.glassDark, foreGroup, 1.85, 0.10 * sB);
  // Upper white header fascia around curved pilothouse:
  buildCurvedFrontBand(phHW - 0.08 * sB, phBackZ, phApexZ + 0.08 * sL, phY + 2.28 * sD, phY + phH, 28, m.superWhite, foreGroup, 1.85, 0, 6.0, 4.0);
  // 18 crisp white vertical mullions separating 17 authentic panoramic front windows:
  for (let i = 0; i <= 17; i++) {
    const t = i / 17;
    const ang = lerp(-Math.PI / 2, Math.PI / 2, t);
    const sx = Math.sin(ang);
    const cz = Math.pow(Math.max(0, Math.cos(ang)), 1.85);
    const xB = sx * phHW;
    const zB = phBackZ - cz * (phBackZ - phApexZ);
    const xT = sx * (phHW - 0.12 * sB);
    const zT = phBackZ - cz * (phBackZ - phApexZ - 0.12 * sL);
    foreGroup.add(strut(
      new THREE.Vector3(xB, phY + 1.04 * sD, zB),
      new THREE.Vector3(xT, phY + 2.30 * sD, zT),
      0.085, 0.075, m.superWhite, 4,
    ));
  }
  // Thin black eyebrow sun visor over central 9 pilothouse windows (35_bow1.jpg):
  const visorPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 14; i++) {
    const ang = lerp(-0.58, 0.58, i / 14);
    const sx = Math.sin(ang);
    const cz = Math.pow(Math.cos(ang), 1.85);
    visorPts.push(new THREE.Vector3(sx * (phHW + 0.12), phY + 2.30 * sD, phBackZ - cz * (phBackZ - phApexZ) - 0.16));
  }
  foreGroup.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(visorPts), 14, 0.06, 4, false), m.hullBlack));

  // Pilothouse straight wing side walls spanning z = -33.4..-30.0 with 3 flush windows per side:
  const phRoofY = phY + phH;
  foreGroup.add(box(phHW * 2, phH, 3.6 * sL, m.superWhite, 0, phY, -31.6 * sL));
  for (const side of [-1, 1] as const) {
    for (const wz of [-32.8, -31.7, -30.6]) {
      foreGroup.add(box(0.16, 1.15 * sD, 0.78 * sL, m.glassDark, side * (phHW + 0.01), phY + 1.08 * sD, wz * sL));
    }
  }
  // Curved pilothouse roof cap + roof hatch/vent boxes (aerial detail):
  buildCurvedFrontCap(phHW + 0.08 * sB, phBackZ + 3.6 * sL, phApexZ + 0.06 * sL, phRoofY, 0.18 * sD, 28, m.superWhite, foreGroup, 1.85);
  const phTopY = phRoofY + 0.18 * sD;
  foreGroup.add(box(2.2, 0.36, 1.4, m.steelGray, -3.2 * sB, phTopY, -32.2 * sL));
  foreGroup.add(box(1.4, 0.42, 1.4, m.fasciaGray, 3.8 * sB, phTopY, -32.0 * sL));
  foreGroup.add(box(1.2, 0.25, 0.9, m.hullBlack, 0, phTopY, -36.5 * sL));

  // Bridge Roof Instruments (35_bow1.jpg, 37_amenities_boat.jpg):
  // - Port circular RDF loop antenna
  const rdfBase = new THREE.Vector3(-4.2 * sB, phTopY, -35.8 * sL);
  foreGroup.add(strut(rdfBase, rdfBase.clone().add(new THREE.Vector3(0, 1.45, 0)), 0.06, 0.05, m.hullBlack, 6));
  const rdfLoop = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 8, 18), m.hullBlack);
  rdfLoop.position.set(rdfBase.x, rdfBase.y + 1.86, rdfBase.z);
  foreGroup.add(rdfLoop);
  // - Twin bridge roof searchlights (forward left/right of centerline):
  for (const sx of [-2.4, 1.65]) {
    const slStand = new THREE.Vector3(sx * sB, phTopY, -36.5 * sL);
    foreGroup.add(strut(slStand, slStand.clone().add(new THREE.Vector3(0, 0.95, 0)), 0.07, 0.05, m.hullBlack, 6));
    const slDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.42, 12), m.darkSteel);
    slDrum.rotation.x = Math.PI / 2;
    slDrum.position.set(slStand.x, slStand.y + 1.15, slStand.z);
    foreGroup.add(slDrum);
  }

  // - Primary large blue-trimmed open-array Furuno radar scanner on starboard tripod (35_bow1.jpg):
  const rad1Pos = new THREE.Vector3(2.45 * sB, phTopY + 1.85 * sD, -35.6 * sL);
  for (const leg of [[-0.65, -0.4], [0.65, -0.4], [0, 0.72]] as const) {
    foreGroup.add(strut(
      new THREE.Vector3(rad1Pos.x + leg[0]!, phTopY, rad1Pos.z + leg[1]!),
      rad1Pos,
      0.055, 0.045, m.hullBlack, 6,
    ));
  }
  const primaryRadar = new THREE.Group();
  primaryRadar.name = 'PrimaryRadarScanner';
  primaryRadar.position.copy(rad1Pos);
  primaryRadar.add(box(0.45, 0.34, 0.45, m.superWhite, 0, -0.1, 0));
  primaryRadar.add(box(3.35, 0.16, 0.24, m.superWhite, 0, 0.24, 0));
  primaryRadar.add(box(3.38, 0.08, 0.26, m.radarBlue, 0, 0.38, 0));
  foreGroup.add(primaryRadar);

  // - Secondary white open-array radar on taller centerline-port tripod (35_bow1.jpg):
  const rad2Pos = new THREE.Vector3(-0.55 * sB, phTopY + 2.55 * sD, -34.2 * sL);
  for (const leg of [[-0.55, -0.4], [0.55, -0.4], [0, 0.65]] as const) {
    foreGroup.add(strut(
      new THREE.Vector3(rad2Pos.x + leg[0]!, phTopY, rad2Pos.z + leg[1]!),
      rad2Pos,
      0.05, 0.04, m.hullBlack, 6,
    ));
  }
  const auxRadar = new THREE.Group();
  auxRadar.name = 'AuxRadarScanner';
  auxRadar.position.copy(rad2Pos);
  auxRadar.add(box(0.36, 0.28, 0.36, m.superWhite, 0, -0.08, 0));
  auxRadar.add(box(2.05, 0.14, 0.20, m.superWhite, 0, 0.20, 0));
  foreGroup.add(auxRadar);

  // - Forward raked black signal mast (z = -29.8 m, y = 17.6..25.4 m, 01_port_side.jpg & 05_2025_arriving.jpg):
  const fmBase = new THREE.Vector3(0, phTopY - 0.1, -30.4 * sL);
  const fmTop = new THREE.Vector3(0, 25.4 * sD, -28.8 * sL);
  foreGroup.add(strut(fmBase, fmTop, 0.19, 0.075, m.hullBlack, 10));
  // Yardarm + cross braces:
  const fmYardPt = new THREE.Vector3().lerpVectors(fmBase, fmTop, 0.70);
  foreGroup.add(strut(
    fmYardPt.clone().add(new THREE.Vector3(-3.3 * sB, 0, 0)),
    fmYardPt.clone().add(new THREE.Vector3(3.3 * sB, 0, 0)),
    0.055, 0.055, m.hullBlack, 6,
  ));
  // Forward mast stay wires:
  foreGroup.add(strut(fmYardPt, new THREE.Vector3(-4.2 * sB, phTopY, -32.2 * sL), 0.018, 0.018, m.wireRope, 4));
  foreGroup.add(strut(fmYardPt, new THREE.Vector3(4.2 * sB, phTopY, -32.2 * sL), 0.018, 0.018, m.wireRope, 4));
  foreGroup.add(strut(fmTop, new THREE.Vector3(0, phTopY + 1.0, -34.2 * sL), 0.018, 0.018, m.wireRope, 4));
  // Small forward masthead white lamp bracket:
  const mastForePt = new THREE.Vector3().lerpVectors(fmBase, fmTop, 0.56);
  foreGroup.add(box(0.24, 0.24, 0.34, m.superWhite, 0, mastForePt.y - 0.1, mastForePt.z - 0.25));

  // ===========================================================================
  // 5. OFFICER BLOCK, BOAT DECKHOUSE, LIFEBOATS & WELIN GRAVITY DAVITS
  // ===========================================================================
  // Officer block stepping aft of pilothouse (z = -31.8..-21.5 m, foreGroup):
  const offY = hs.boatDeckY(-26.5 * sL) + 0.06;
  const offHW = 6.2 * sB;
  foreGroup.add(box(offHW * 2, 5.15 * sD, 10.6 * sL, m.superWhite, 0, offY, -25.8 * sL));
  foreGroup.add(box(offHW * 2 + 0.24, 0.18 * sD, 10.8 * sL, m.deckCharcoal, 0, offY + 5.15 * sD, -25.8 * sL));
  // Side officer cabin windows + handrails:
  for (const side of [-1, 1] as const) {
    for (const wz of [-29.0, -26.8, -24.6, -22.5]) {
      foreGroup.add(box(0.16, 0.85 * sD, 0.65 * sL, m.glassDark, side * (offHW + 0.01), offY + 3.25 * sD, wz * sL));
    }
  }

  // Main Boat Deck Passenger House (split cleanly at z = 0):
  // Fore half: z = -20.5..0 m (narrowed slightly behind Welin gravity davit walkways):
  const bdHouseHW = 5.45 * sB;
  const bdHouseH = 2.65 * sD;
  const bdBaseFore = hs.boatDeckY(-10.0 * sL) + 0.06;
  foreGroup.add(box(bdHouseHW * 2, bdHouseH, 20.5 * sL, m.superWhite, 0, bdBaseFore, -10.25 * sL));
  foreGroup.add(box(bdHouseHW * 2 + 0.35, 0.20 * sD, 20.5 * sL, m.deckCharcoal, 0, bdBaseFore + bdHouseH, -10.25 * sL));
  // Aft half: z = 0..+30.0 m (aftGroup):
  const bdBaseAft = hs.boatDeckY(15.0 * sL) + 0.06;
  aftGroup.add(box(bdHouseHW * 2, bdHouseH, 30.0 * sL, m.superWhite, 0, bdBaseAft, 15.0 * sL));
  aftGroup.add(box(bdHouseHW * 2 + 0.35, 0.20 * sD, 30.0 * sL, m.deckCharcoal, 0, bdBaseAft + bdHouseH, 15.0 * sL));
  // Side cabin windows & doors along Boat Deck house:
  for (const side of [-1, 1] as const) {
    for (const wz of [-18.5, -14.5, -10.5, -6.5, -2.5]) {
      foreGroup.add(box(0.16, 0.88 * sD, 0.72 * sL, m.glassDark, side * (bdHouseHW + 0.01), bdBaseFore + 1.05 * sD, wz * sL));
    }
    for (const wz of [2.5, 6.2, 10.2, 14.2, 18.2, 22.2, 26.2]) {
      aftGroup.add(box(0.16, 0.88 * sD, 0.72 * sL, m.glassDark, side * (bdHouseHW + 0.01), bdBaseAft + 1.05 * sD, wz * sL));
    }
  }

  // Boat Deck perimeter white safety railings (split at z = 0):
  for (const side of [-1, 1] as const) {
    const fPts: Array<[number, number]> = [[-39.0, -20.0], [-20.0, 0.0]];
    for (const [za, zb] of fPts) {
      const ya = hs.boatDeckY(za * sL) + 0.05;
      const yb = hs.boatDeckY(zb * sL) + 0.05;
      addPipeRailingSegment(
        new THREE.Vector3(side * (hs.halfBreadthAt(za * sL, ya) - 0.14), ya, za * sL),
        new THREE.Vector3(side * (hs.halfBreadthAt(zb * sL, yb) - 0.14), yb, zb * sL),
        0.96 * sD, 1.8, m.superWhite, foreGroup, 0.032,
      );
    }
    const aPts: Array<[number, number]> = [[0.0, 28.0], [28.0, 56.5]];
    for (const [za, zb] of aPts) {
      const ya = hs.boatDeckY(za * sL) + 0.05;
      const yb = hs.boatDeckY(zb * sL) + 0.05;
      addPipeRailingSegment(
        new THREE.Vector3(side * (hs.halfBreadthAt(za * sL, ya) - 0.14), ya, za * sL),
        new THREE.Vector3(side * (hs.halfBreadthAt(zb * sL, yb) - 0.14), yb, zb * sL),
        0.96 * sD, 1.8, m.superWhite, aftGroup, 0.032,
      );
    }
  }

  // AUTHENTIC REAL-PHOTO ASYMMETRIC LIFEBOAT SUITE (2023-2026 photos):
  // Starboard side (06_2026_ludington.jpg, 02_broadside_2014.jpg): 3 large white lifeboats in Welin davits (all foreGroup)!
  for (const lz of [-26.8, -16.6, -6.4]) {
    const lDeck = hs.boatDeckY(lz * sL) + 0.08;
    const xEdge = hs.halfBreadthAt(lz * sL, lDeck);
    buildLifeboatAndWelinDavits(lz * sL, 1, lDeck, xEdge, m, foreGroup);
  }
  // Port side (05_2025_arriving.jpg, 07_2025_manitowoc.jpg): 2 large white lifeboats fwd (foreGroup) + 1 orange MOB boat aft (aftGroup)!
  for (const lz of [-26.8, -16.6]) {
    const lDeck = hs.boatDeckY(lz * sL) + 0.08;
    const xEdge = hs.halfBreadthAt(lz * sL, lDeck);
    buildLifeboatAndWelinDavits(lz * sL, -1, lDeck, xEdge, m, foreGroup);
  }
  {
    const rz = 6.2 * sL;
    const rDeck = hs.boatDeckY(rz) + 0.08;
    const rEdge = hs.halfBreadthAt(rz, rDeck);
    buildRescueBoatAndCrane(rz, -1, rDeck, rEdge, m, aftGroup);
  }

  // ===========================================================================
  // 6. SQUAT STREAMLINED BLACK "LMC" FUNNEL (strictly split at z = 0!)
  //    Verified from grid_port.png & 08_lmc_logo_closeup.jpg:
  //    z = -6.8..+3.7 m, y = 15.2..21.7 m, slight aft rake, red base stripe + LMC disc.
  // ===========================================================================
  const fBaseY = bdBaseFore + bdHouseH + 0.14 * sD;
  const fTopY = 21.75 * sD;
  const fZf = -6.85 * sL;
  const fZa = 3.70 * sL;
  const fHalfWB = 2.65 * sB;
  const fHalfWT = 2.02 * sB;
  const fZfTop = -5.65 * sL; // slight sleek forward taper & aft rake
  const fZaTop = 3.15 * sL;

  const lmcMat = makeLmcFunnelMaterial('#181b1f', pal.stripeRed, pbr.stack);

  /** Builds a watertight funnel half strictly bounded to `[zLo, zHi]` with continuous flank UVs. */
  const buildFunnelHalf = (zSplit: 'fore' | 'aft'): THREE.Group => {
    const grp = new THREE.Group();
    grp.name = zSplit === 'fore' ? 'FunnelFore' : 'FunnelAft';
    const nU = 18;
    const nV = 8;
    const fullZ = (v: number): [number, number] => [lerp(fZf, fZfTop, v), lerp(fZa, fZaTop, v)];

    // Build separate port & starboard flanks with exact seamless left-to-right "LMC" UVs:
    for (const side of [1, -1] as const) {
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      for (let j = 0; j <= nV; j++) {
        const fv = j / nV;
        const y = lerp(fBaseY, fTopY, fv);
        const [zF, zA] = fullZ(fv);
        const hw = lerp(fHalfWB, fHalfWT, fv);
        const zMin = zSplit === 'fore' ? zF : 0;
        const zMax = zSplit === 'fore' ? 0 : zA;
        const zMid = (zF + zA) * 0.5;
        const zRad = Math.max(0.1, (zA - zF) * 0.5);
        for (let i = 0; i <= nU; i++) {
          const z = lerp(zMin, zMax, i / nU);
          // Smooth teardrop/elliptical cross-section (x = hw * (1 - ((z-zMid)/zRad)^2)^0.52):
          const uz = clamp((z - zMid) / zRad, -1, 1);
          const x = side * hw * Math.pow(Math.max(0, 1 - uz * uz), 0.54);
          // Continuous slight aft downward slant at top rim (01_port_side.jpg):
          const slantY = fv * (-0.32 * sD * ((z - zF) / Math.max(0.5, zA - zF)));
          positions.push(x, y + slantY, z);
          // Seamless U across z = 0: Port reads fwd(-Z)→aft(+Z); Starboard reads aft(+Z)→fwd(-Z):
          const tGlobal = (z - zF) / Math.max(0.5, zA - zF);
          uvs.push(side < 0 ? tGlobal : 1 - tGlobal, fv);
        }
      }
      const stride = nU + 1;
      for (let j = 0; j < nV; j++) {
        for (let i = 0; i < nU; i++) {
          const a = j * stride + i;
          const b = j * stride + (i + 1);
          const c = (j + 1) * stride + i;
          const d = (j + 1) * stride + (i + 1);
          if (side > 0) indices.push(a, c, b, b, c, d);
          else indices.push(a, b, c, b, d, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      grp.add(new THREE.Mesh(geo, lmcMat));
    }

    // Recessed matte black top cap plate + exhaust uptake pipes:
    const topCapShape = new THREE.Shape();
    const zMidTop = (fZfTop + fZaTop) * 0.5;
    const zRadTop = (fZaTop - fZfTop) * 0.5;
    const z0 = zSplit === 'fore' ? fZfTop : 0;
    const z1 = zSplit === 'fore' ? 0 : fZaTop;
    for (let i = 0; i <= 12; i++) {
      const z = lerp(z0, z1, i / 12);
      const uz = clamp((z - zMidTop) / zRadTop, -1, 1);
      const x = fHalfWT * Math.pow(Math.max(0, 1 - uz * uz), 0.54);
      if (i === 0) topCapShape.moveTo(x, -z);
      else topCapShape.lineTo(x, -z);
    }
    for (let i = 12; i >= 0; i--) {
      const z = lerp(z0, z1, i / 12);
      const uz = clamp((z - zMidTop) / zRadTop, -1, 1);
      const x = -fHalfWT * Math.pow(Math.max(0, 1 - uz * uz), 0.54);
      topCapShape.lineTo(x, -z);
    }
    topCapShape.closePath();
    const capGeo = new THREE.ExtrudeGeometry(topCapShape, { depth: 0.25, bevelEnabled: false });
    capGeo.rotateX(-Math.PI / 2);
    capGeo.translate(0, fTopY - 0.36 * sD, 0);
    grp.add(new THREE.Mesh(capGeo, m.recessDark));

    if (zSplit === 'fore') {
      // Forward main boiler uptake pipe + classic forward weathered-dark steam whistle & curved black service rail:
      const uptakeF = new THREE.Mesh(new THREE.CylinderGeometry(0.92 * sB, 0.96 * sB, 0.55 * sD, 14), m.darkSteel);
      uptakeF.position.set(0, fTopY - 0.25 * sD, -2.5 * sL);
      grp.add(uptakeF);
      // Forward vertical whistle pipe & chime steam whistle (whistleOrigin!):
      grp.add(strut(
        new THREE.Vector3(0, fBaseY + 0.5, fZf + 0.12),
        new THREE.Vector3(0, fTopY - 1.25 * sD, fZfTop - 0.22),
        0.075, 0.065, m.darkSteel, 8,
      ));
      const chime = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.58, 10), m.darkSteel);
      chime.position.set(0, fTopY - 1.0 * sD, fZfTop - 0.24);
      grp.add(chime);
      // Curved black funnel base service catwalk handrail (08_lmc_logo_closeup.jpg):
      addPipeRailingSegment(
        new THREE.Vector3(-2.15 * sB, fBaseY + 0.2, fZf - 0.45 * sL),
        new THREE.Vector3(2.15 * sB, fBaseY + 0.2, fZf - 0.45 * sL),
        0.95 * sD, 1.1, m.hullBlack, grp, 0.032,
      );
    } else {
      const uptakeA = new THREE.Mesh(new THREE.CylinderGeometry(0.75 * sB, 0.80 * sB, 0.48 * sD, 14), m.darkSteel);
      uptakeA.position.set(0, fTopY - 0.45 * sD, 1.4 * sL);
      grp.add(uptakeA);
    }
    return grp;
  };

  const funnelFore = buildFunnelHalf('fore');
  const funnelAft = buildFunnelHalf('aft');
  foreGroup.add(funnelFore);
  aftGroup.add(funnelAft);

  // ===========================================================================
  // 7. AFT BOILER CASING / SUN-DECK TRUNK, SATCOM RADOME, AFT MAST & LIFERAFTS (aftGroup)
  // ===========================================================================
  const sunDeckY = bdBaseAft + bdHouseH + 0.20 * sD;
  const trunkH = 1.95 * sD;
  const trunkW = 7.45 * sB;
  aftGroup.add(box(trunkW, trunkH, 23.6 * sL, m.fasciaGray, 0, sunDeckY, 15.6 * sL));
  aftGroup.add(box(trunkW + 0.08, 0.14 * sD, 23.8 * sL, m.stripeRed, 0, sunDeckY + trunkH - 0.14 * sD, 15.6 * sL));
  aftGroup.add(box(trunkW + 0.16, 0.14 * sD, 24.0 * sL, m.deckCharcoal, 0, sunDeckY + trunkH, 15.6 * sL));

  // Sun Deck upper flanking railings:
  for (const side of [-1, 1] as const) {
    addPipeRailingSegment(
      new THREE.Vector3(side * (bdHouseHW + 0.06), sunDeckY, 3.0 * sL),
      new THREE.Vector3(side * (bdHouseHW + 0.06), sunDeckY, 30.0 * sL),
      0.92 * sD, 2.0, m.superWhite, aftGroup, 0.032,
    );
    // Blue lounge chairs on Sun Deck walkway:
    for (const cz of [11.0, 15.2, 19.4, 23.6]) {
      const ch = buildLoungeChair(m.superWhite, m.chairBlue);
      ch.position.set(side * (bdHouseHW - 0.95 * sB), sunDeckY, cz * sL);
      ch.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      aftGroup.add(ch);
    }
  }

  // Iconic white spherical VSAT satcom radome + secondary dome on curved Y-mast (01_port_side.jpg, 12_stern_docked_us10.jpg):
  const satBase = new THREE.Vector3(0, sunDeckY + trunkH + 0.14 * sD, 12.2 * sL);
  aftGroup.add(strut(satBase, satBase.clone().add(new THREE.Vector3(0, 1.95 * sD, 0)), 0.14, 0.10, m.hullBlack, 8));
  aftGroup.add(strut(
    satBase.clone().add(new THREE.Vector3(0, 1.15 * sD, 0)),
    satBase.clone().add(new THREE.Vector3(-1.35 * sB, 2.05 * sD, 0)),
    0.07, 0.06, m.hullBlack, 6,
  ));
  aftGroup.add(strut(
    satBase.clone().add(new THREE.Vector3(0, 1.15 * sD, 0)),
    satBase.clone().add(new THREE.Vector3(1.35 * sB, 2.05 * sD, 0)),
    0.07, 0.06, m.hullBlack, 6,
  ));
  const radomeMain = new THREE.Mesh(new THREE.SphereGeometry(0.95 * sD, 16, 12), m.superWhite);
  radomeMain.position.set(satBase.x, satBase.y + 2.85 * sD, satBase.z);
  const radomePort = new THREE.Mesh(new THREE.SphereGeometry(0.42 * sD, 12, 10), m.superWhite);
  radomePort.position.set(satBase.x - 1.35 * sB, satBase.y + 2.38 * sD, satBase.z);
  const radomeStbd = radomePort.clone();
  radomeStbd.position.x = satBase.x + 1.35 * sB;
  aftGroup.add(radomeMain, radomePort, radomeStbd);

  // Aft raked black signal mast (z = +27.9 m, y = 15.0..24.7 m, 01_port_side.jpg, 03_heading_east.jpg):
  const amBase = new THREE.Vector3(0, sunDeckY - 0.1, 27.6 * sL);
  const amTop = new THREE.Vector3(0, 24.7 * sD, 29.5 * sL);
  aftGroup.add(strut(amBase, amTop, 0.19, 0.075, m.hullBlack, 10));
  const amYard = new THREE.Vector3().lerpVectors(amBase, amTop, 0.56);
  aftGroup.add(strut(
    amYard.clone().add(new THREE.Vector3(-2.65 * sB, 0, 0)),
    amYard.clone().add(new THREE.Vector3(2.65 * sB, 0, 0)),
    0.05, 0.05, m.hullBlack, 6,
  ));
  aftGroup.add(strut(amYard, new THREE.Vector3(-3.8 * sB, sunDeckY, 26.2 * sL), 0.018, 0.018, m.wireRope, 4));
  aftGroup.add(strut(amYard, new THREE.Vector3(3.8 * sB, sunDeckY, 26.2 * sL), 0.018, 0.018, m.wireRope, 4));
  const aftMastLightPt = new THREE.Vector3().lerpVectors(amBase, amTop, 0.90);

  // Aft inclined white inflatable liferaft canister banks (both sides near z = +31..+34 m):
  const lrDeck = hs.boatDeckY(32.5 * sL) + 0.08;
  for (const side of [-1, 1] as const) {
    const lrX = side * (hs.halfBreadthAt(32.5 * sL, lrDeck) - 1.55 * sB);
    buildLiferaftBank(lrX, lrDeck, 32.5 * sL, side, 4, m, aftGroup);
  }

  // ===========================================================================
  // 8. AFT UPPER PANORAMIC SHELTER, VERANDA & 50-STAR U.S. FLAG (aftGroup)
  //    Verified from 01_port_side.jpg, 03_heading_east.jpg & 09_stern_loading.jpg.
  // ===========================================================================
  const aftShY = hs.boatDeckY(47.0 * sL) + 0.08;
  const aftShH = 2.45 * sD;
  const aftShHW = 7.45 * sB;
  const aftShZ0 = 38.6 * sL;
  const aftShZ1 = 54.0 * sL;
  const aftShLen = aftShZ1 - aftShZ0;
  const aftShZc = (aftShZ0 + aftShZ1) * 0.5;

  // Enclosed white glass-walled windbreak lounge shelter (lower sill + dark glass band + upper white fascia):
  aftGroup.add(box(aftShHW * 2, 0.92 * sD, aftShLen, m.superWhite, 0, aftShY, aftShZc));
  aftGroup.add(box(aftShHW * 2 - 0.16, 1.05 * sD, aftShLen - 0.16, m.glassDark, 0, aftShY + 0.92 * sD, aftShZc));
  aftGroup.add(box(aftShHW * 2 + 0.12, 0.48 * sD, aftShLen + 0.12, m.superWhite, 0, aftShY + 1.97 * sD, aftShZc));
  // Crisp white mullions along panoramic aft shelter sides & stern face:
  for (const side of [-1, 1] as const) {
    for (let i = 0; i <= 8; i++) {
      const mz = lerp(aftShZ0 + 0.15, aftShZ1 - 0.15, i / 8);
      aftGroup.add(box(0.18, 1.12 * sD, 0.16, m.superWhite, side * aftShHW, aftShY + 0.90 * sD, mz));
    }
  }
  for (let i = 0; i <= 6; i++) {
    const mx = lerp(-aftShHW + 0.25, aftShHW - 0.25, i / 6);
    aftGroup.add(box(0.22, 1.12 * sD, 0.18, m.superWhite, mx, aftShY + 0.90 * sD, aftShZ1));
  }
  // Aft shelter charcoal top roof + roof skylight vents + full wraparound white passenger railing:
  const aftTopY = aftShY + aftShH;
  aftGroup.add(box(aftShHW * 2 + 0.28, 0.16 * sD, aftShLen + 0.28, m.deckCharcoal, 0, aftTopY, aftShZc));
  for (const hx of [-3.2, 0, 3.2]) {
    aftGroup.add(box(1.65, 0.28, 2.2, m.steelGray, hx * sB, aftTopY + 0.16 * sD, aftShZc - 1.8 * sL));
  }
  const arY = aftTopY + 0.16 * sD;
  addPipeRailingSegment(new THREE.Vector3(-aftShHW, arY, aftShZ0), new THREE.Vector3(-aftShHW, arY, aftShZ1), 0.95 * sD, 1.6, m.superWhite, aftGroup, 0.032);
  addPipeRailingSegment(new THREE.Vector3(aftShHW, arY, aftShZ0), new THREE.Vector3(aftShHW, arY, aftShZ1), 0.95 * sD, 1.6, m.superWhite, aftGroup, 0.032);
  addPipeRailingSegment(new THREE.Vector3(-aftShHW, arY, aftShZ1), new THREE.Vector3(aftShHW, arY, aftShZ1), 0.95 * sD, 1.5, m.superWhite, aftGroup, 0.032);

  // Raked white stern flagstaff flying the 50-star U.S. Flag (01_port_side.jpg, 03_heading_east.jpg):
  const flagBase = new THREE.Vector3(0, arY - 0.05, 51.8 * sL);
  const flagTop = new THREE.Vector3(0, arY + 4.35 * sD, 53.3 * sL);
  aftGroup.add(strut(flagBase, flagTop, 0.065, 0.038, m.superWhite, 8));
  const usFlag = new THREE.Mesh(new THREE.PlaneGeometry(2.35 * sL, 1.32 * sD), makeUsFlagMaterial());
  usFlag.position.set(0, flagTop.y - 0.85 * sD, flagTop.z + 1.18 * sL);
  usFlag.rotation.y = Math.PI / 2;
  aftGroup.add(usFlag);

  // Stern white overhanging promenade gallery (09_stern_loading.jpg):
  // 3 central square dark stern windows flanked by open railed walkways overlooking the loading apron!
  const sternY0 = hs.cabinDeckY(57.3 * sL);
  const sternWBH = hs.whiteBandH(57.3 * sL);
  const sternHW = hs.halfBreadthAt(57.3 * sL, sternY0 + 0.5);
  const sternFaceZ = 57.3 * sL;
  aftGroup.add(box(sternHW * 2, sternWBH, 0.48, m.superWhite, 0, sternY0, sternFaceZ - 0.24));
  // Recessed center solid white bulkhead + 3 square dark stern windows (09_stern_loading.jpg):
  for (const wx of [-2.4, 0.0, 2.4]) {
    aftGroup.add(box(1.15 * sB, 1.05 * sD, 0.16, m.glassDark, wx * sB, sternY0 + 0.36 * sD, sternFaceZ + 0.02));
  }
  // Red stripe + gray fascia capping across the stern transom:
  aftGroup.add(box(sternHW * 2 + 0.06, hs.redStripeH, 0.54, m.stripeRed, 0, sternY0 + sternWBH, sternFaceZ - 0.24));
  aftGroup.add(box(sternHW * 2 + 0.04, 0.62 * sD, 0.52, m.fasciaGray, 0, sternY0 + sternWBH + hs.redStripeH, sternFaceZ - 0.24));
  // Aft Boat Deck stern railing overlooking the sea gate:
  const sternRailY = sternY0 + sternWBH + hs.redStripeH + 0.62 * sD;
  addPipeRailingSegment(
    new THREE.Vector3(-sternHW, sternRailY, sternFaceZ - 0.06),
    new THREE.Vector3(sternHW, sternRailY, sternFaceZ - 0.06),
    0.96 * sD, 1.6, m.superWhite, aftGroup, 0.032,
  );
  // Small stern docking light / camera post aft of shelter:
  const sternMastPt = new THREE.Vector3(0, arY + 1.35 * sD, 55.6 * sL);
  aftGroup.add(strut(new THREE.Vector3(0, sternRailY, 56.2 * sL), sternMastPt, 0.055, 0.04, m.superWhite, 6));

  // ===========================================================================
  // 9. RECESSED OPEN CAR-DECK STERN & HINGED BLACK "SS BADGER / US 10" SEA GATE
  //    Verified from 03_heading_east.jpg, 09_stern_loading.jpg & 12_stern_docked_us10.jpg!
  // ===========================================================================
  const bayHalfW = 5.65 * sB;
  const bayTopY = sternY0 - 0.12 * sD;
  const bayFrontZ = 47.6 * sL;
  const bayBackZ = 62.56 * sL;
  const bayDepth = bayBackZ - bayFrontZ;

  // Interior car-deck floor & solid lower stern counter hull apron closing off underside (zero gap!):
  aftGroup.add(box(bayHalfW * 2 + 1.8, 0.34, bayDepth, m.carDeckSteel, 0, hs.carDeckY - 0.34, (bayFrontZ + bayBackZ) * 0.5, 6.0, 6.0));
  // Lower solid stern counter apron from waterline up to car-deck floor, closing transom seamlessly:
  aftGroup.add(box(bayHalfW * 2 + 3.2, hs.carDeckY - 0.2, 8.6 * sL, m.hullBlack, 0, 0.0, 56.8 * sL));
  aftGroup.add(box(bayHalfW * 2 + 2.4, hs.carDeckY * 0.72, 3.6 * sL, m.hullBlack, 0, hs.carDeckY * 0.18, 60.75 * sL));
  // 4 historic railcar / vehicle track channels along car deck floor (09_stern_loading.jpg):
  for (const tx of [-4.1, -1.65, 1.65, 4.1]) {
    aftGroup.add(box(0.28, 0.05, bayDepth - 0.4, m.darkSteel, tx * sB, hs.carDeckY, (bayFrontZ + bayBackZ) * 0.5));
  }
  // Dark interior car-deck bulkhead wall & ceiling soffit flush with stern gallery (no protruding visor!):
  aftGroup.add(box(bayHalfW * 2 + 2.4, bayTopY - hs.carDeckY + 0.2, 0.5, m.recessDark, 0, hs.carDeckY, bayFrontZ));
  aftGroup.add(box(bayHalfW * 2 + 2.0, 0.38, 57.3 * sL - bayFrontZ, m.recessDark, 0, bayTopY - 0.22, (bayFrontZ + 57.3 * sL) * 0.5));

  // Sculpted scalloped black steel stern side wings matching sternSideZAtY(y) profile (01_port_side.jpg, 03_heading_east.jpg):
  for (const side of [-1, 1] as const) {
    const wingShape = new THREE.Shape();
    const yLo = 0.0;
    const yHi = sternY0;
    const zIn = 53.0 * sL;
    wingShape.moveTo(zIn, yLo);
    wingShape.lineTo(hs.sternSideZAtY(yLo), yLo);
    for (let i = 0; i <= 16; i++) {
      const yy = lerp(yLo, yHi, i / 16);
      wingShape.lineTo(hs.sternSideZAtY(yy), yy);
    }
    wingShape.lineTo(zIn, yHi);
    wingShape.closePath();
    const wingThickness = Math.max(0.8, sternHW - bayHalfW + 0.14);
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: wingThickness, bevelEnabled: false });
    // Map shape (x=z, y=y, extrude=depth) -> world (x=±depth, y=y, z=z):
    wingGeo.rotateY(-Math.PI / 2);
    // rotateY(-PI/2) maps (x, y, z) -> (-z, y, x). Shift so extruded thickness spans [bayHalfW, bayHalfW+wingThickness] on stbd / negative on port:
    if (side > 0) wingGeo.translate(bayHalfW + wingThickness, 0, 0);
    else wingGeo.translate(-bayHalfW, 0, 0);
    wingGeo.computeVertexNormals();
    const wUv = wingGeo.getAttribute('uv');
    if (wUv) {
      for (let i = 0; i < wUv.count; i++) {
        wUv.setXY(i, wUv.getX(i) / 11.4, wUv.getY(i) / 6.0);
      }
      wUv.needsUpdate = true;
    }
    aftGroup.add(new THREE.Mesh(wingGeo, m.hullBlack));
    // Solid inner side wall extending deeper into dark car-deck recess:
    aftGroup.add(box(wingThickness, yHi - hs.carDeckY, 6.2 * sL, m.recessDark, side * (bayHalfW + wingThickness * 0.5), hs.carDeckY, 50.2 * sL));
  }
  // Central structural dividing column inside car deck entrance + diagonal knee braces (09_stern_loading.jpg):
  aftGroup.add(box(0.46, bayTopY - hs.carDeckY, 0.48, m.steelGray, 0, hs.carDeckY, 54.4 * sL));
  for (const side of [-1, 1] as const) {
    aftGroup.add(strut(
      new THREE.Vector3(side * 0.18, bayTopY - 1.75 * sD, 55.6 * sL),
      new THREE.Vector3(side * 1.85 * sB, bayTopY - 0.15, 55.6 * sL),
      0.11, 0.11, m.darkSteel, 6,
    ));
  }
  // Low safety mooring bollards at outer stern apron corners:
  for (const side of [-1, 1] as const) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8), m.hullBlack);
    b.position.set(side * (bayHalfW - 0.45), hs.carDeckY + 0.42, 61.5 * sL);
    aftGroup.add(b);
  }

  // Hinged Faceted Black Steel Stern Sea Gate with trunnion side arms & US 10 / SS BADGER / LUDINGTON face:
  const gateW = bayHalfW * 2.02;
  const gateH = 4.25 * sD;
  const gatePivotZ = 57.5 * sL;
  const gatePivotY = bayTopY - 0.28 * sD;
  const seaGatePivot = new THREE.Group();
  seaGatePivot.name = 'SternSeaGatePivot';
  seaGatePivot.position.set(0, gatePivotY, gatePivotZ);

  const seaGateMat = makeSeaGateMaterial(pal.hullBlack, pbr.stack);
  const gateLeaf = new THREE.Mesh(
    new THREE.BoxGeometry(gateW, gateH, 0.34),
    [m.hullBlack, m.hullBlack, m.hullBlack, m.hullBlack, seaGateMat, m.darkSteel],
  );
  // Hangs downward from hinge pivot at local y = 0:
  gateLeaf.position.set(0, -gateH * 0.5, 0.18);
  seaGatePivot.add(gateLeaf);

  // Side hinged steel truss / trunnion arms flanking sea gate (02_broadside_2014.jpg, 09_stern_loading.jpg):
  for (const side of [-1, 1] as const) {
    const armX = side * (gateW * 0.5 + 0.14);
    seaGatePivot.add(box(0.22, gateH * 0.92, 0.58, m.hullBlack, armX, -gateH * 0.92, 0.18));
    seaGatePivot.add(strut(
      new THREE.Vector3(armX, -0.3, 0.18),
      new THREE.Vector3(armX, -gateH * 0.85, -1.65),
      0.09, 0.08, m.darkSteel, 6,
    ));
  }
  // Small stern twin corner floodlights at gate hinge frame:
  for (const side of [-1, 1] as const) {
    aftGroup.add(box(0.42, 0.38, 0.28, m.steelGray, side * (gateW * 0.5 + 0.25), gatePivotY - 0.25, gatePivotZ + 0.1));
  }
  // Hoist cables from upper aft deck down to sea gate top corners:
  for (const side of [-1, 1] as const) {
    aftGroup.add(strut(
      new THREE.Vector3(side * (gateW * 0.5 + 0.08), sternRailY + 0.2, 54.4 * sL),
      new THREE.Vector3(side * (gateW * 0.5 + 0.08), gatePivotY + 0.1, gatePivotZ + 0.35),
      0.025, 0.025, m.wireRope, 4,
    ));
  }

  const setSeaGateOpen = (openFrac: number): void => {
    const f = clamp(openFrac, 0, 1);
    // f = 0 (underway closed/tilted outward ~-0.36 rad matching 03_heading_east.jpg);
    // f = 1 (docked raised nearly horizontal ~-1.32 rad matching 09_stern_loading.jpg & 12_stern_docked_us10.jpg).
    seaGatePivot.rotation.x = lerp(-0.36, -1.32, f);
  };
  setSeaGateOpen(options.seaGateOpen ?? 0);
  aftGroup.add(seaGatePivot);

  // ===========================================================================
  // 10. UNDERWATER TWIN 4-BLADE PROPELLERS & SINGLE BALANCED RUDDER (aftGroup)
  //     Verified from Christy Corp. specs (two 13'-10" screws, single rudder)
  // ===========================================================================
  const propZ = 56.4 * sL;
  const propY = -3.15 * sD;
  const propR = (BADGER_SPECS.propDiameter * 0.5) * Math.min(sB, sD);
  const propellers: THREE.Group[] = [];

  for (const side of [-1, 1] as const) {
    const px = side * BADGER_SPECS.propOffsetX * sB;
    // Streamlined shaft bossing & angled V-strut brackets anchoring tail shaft to hull bottom:
    aftGroup.add(strut(
      new THREE.Vector3(side * 1.65 * sB, propY + 0.45 * sD, 46.8 * sL),
      new THREE.Vector3(px, propY, propZ - 0.35 * sL),
      0.34 * sD, 0.26 * sD, m.bottomOxide, 10,
    ));
    aftGroup.add(strut(
      new THREE.Vector3(side * 1.15 * sB, -0.85 * sD, propZ - 0.8 * sL),
      new THREE.Vector3(px, propY, propZ - 0.4 * sL),
      0.16 * sD, 0.14 * sD, m.bottomOxide, 8,
    ));
    aftGroup.add(strut(
      new THREE.Vector3(side * 4.45 * sB, -0.55 * sD, propZ - 0.8 * sL),
      new THREE.Vector3(px, propY, propZ - 0.4 * sL),
      0.15 * sD, 0.13 * sD, m.bottomOxide, 8,
    ));

    // 4-bladed cast-steel propeller (13'-10" = 4.22 m dia):
    const prop = new THREE.Group();
    prop.name = side < 0 ? 'PortPropeller' : 'StarboardPropeller';
    prop.position.set(px, propY, propZ);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.32 * sD, 0.38 * sD, 0.72 * sL, 12), m.propBronze);
    hub.rotation.x = Math.PI / 2;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.32 * sD, 0.48 * sL, 12), m.propBronze);
    cone.rotation.x = Math.PI / 2;
    cone.position.z = 0.58 * sL;
    prop.add(hub, cone);
    for (let b = 0; b < 4; b++) {
      const bp = new THREE.Group();
      bp.rotation.z = (b * Math.PI) / 2;
      const blade = new THREE.Mesh(new THREE.SphereGeometry(propR * 0.52, 10, 8), m.propBronze);
      blade.scale.set(0.48, 0.96, 0.11);
      blade.position.y = propR * 0.52;
      blade.rotation.y = side * 0.42;
      bp.add(blade);
      prop.add(bp);
    }
    aftGroup.add(prop);
    propellers.push(prop);
  }

  // Single large balanced streamlined centerline rudder (span = 4.5 m, chord = 3.33 m):
  const rudSpan = BADGER_SPECS.rudderSpan * sD;
  const rudChord = BADGER_SPECS.rudderChord * sL;
  const rudderPivot = new THREE.Group();
  rudderPivot.name = 'BalancedRudder';
  rudderPivot.position.set(0, -T + 0.55 * sD + rudSpan * 0.5, 58.1 * sL);

  const airfoil = new THREE.Shape();
  const cFwd = -rudChord * 0.28;
  const cAft = rudChord * 0.72;
  const halfT = 0.22 * sB;
  airfoil.moveTo(0, -cFwd);
  airfoil.quadraticCurveTo(halfT, -cFwd * 0.2, halfT * 0.72, cAft * 0.35);
  airfoil.lineTo(0.03, cAft);
  airfoil.lineTo(-0.03, cAft);
  airfoil.lineTo(-halfT * 0.72, cAft * 0.35);
  airfoil.quadraticCurveTo(-halfT, -cFwd * 0.2, 0, -cFwd);
  airfoil.closePath();
  const rudGeo = new THREE.ExtrudeGeometry(airfoil, { depth: rudSpan, bevelEnabled: false });
  rudGeo.rotateX(-Math.PI / 2);
  rudGeo.scale(1, 1, -1);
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
  const rudderBlade = new THREE.Mesh(rudGeo, m.bottomOxide);
  const rudderStock = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * sB, 0.16 * sB, rudSpan + 2.8 * sD, 10), m.bottomOxide);
  rudderStock.position.y = 1.2 * sD;
  rudderPivot.add(rudderBlade, rudderStock);
  // Centerline deadwood/skeg horn ahead of rudder connecting hull bottom cleanly down to keel line:
  aftGroup.add(box(0.46 * sB, 3.8 * sD, 4.2 * sL, m.bottomOxide, 0, -T + 0.42 * sD, 54.8 * sL));
  aftGroup.add(rudderPivot);

  // ===========================================================================
  // 11. SHADOW FLAGS, BRIDGE EYE, EQUIPMENT ANCHORS & DISPOSE
  // ===========================================================================
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = castShadow;
      obj.receiveShadow = receiveShadow;
    }
  });

  bakeBadgerShipSpaceAttributes(root, hs);

  // Commanding bridge eye centered directly in front of the curved 17-pane pilothouse windows:
  const bridgeEye = new THREE.Vector3(0, phY + 1.62 * sD, phApexZ - 0.55 * sL);

  const equipment: SsBadgerEquipmentAnchors = {
    sideSpanM: phHW * 2.02,
    sideY: phY + 0.65 * sD,
    sideZ: -34.2 * sL,
    mastForeY: mastForePt.y,
    mastForeZ: mastForePt.z,
    mastAftY: aftMastLightPt.y,
    mastAftZ: aftMastLightPt.z,
    sternY: sternRailY + 1.35 * sD,
    sternZ: 56.3 * sL,
    searchlightOrigin: new THREE.Vector3(0, phTopY + 0.42 * sD, -37.2 * sL),
    whistleOrigin: new THREE.Vector3(0, fTopY - 0.9 * sD, fZfTop - 0.25),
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
          const std = mt as THREE.MeshStandardMaterial;
          if (std.map) texs.add(std.map);
          if (std.normalMap) texs.add(std.normalMap);
          if (std.roughnessMap) texs.add(std.roughnessMap);
          if (std.bumpMap) texs.add(std.bumpMap);
          if (std.emissiveMap) texs.add(std.emissiveMap);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texs.forEach((t) => t.dispose());
    mats.forEach((mt) => mt.dispose());
  };

  const parts: SsBadgerParts = {
    specs: BADGER_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders: [rudderPivot],
    propellers,
    primaryRadar,
    auxRadar,
    seaGatePivot,
    setSeaGateOpen,
    funnelFore,
    funnelAft,
    equipment,
    dispose,
  };

  root.userData.ssBadger = parts;
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildSsBadgerMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createSsBadger({
    length,
    beam,
    depth,
    draft,
    colors: {
      ...(vis.hullColor ? { hullBlack: vis.hullColor } : {}),
      ...(vis.bottomColor ? { bottomOxide: vis.bottomColor } : {}),
      ...(vis.deckColor ? { deckCharcoal: vis.deckColor } : {}),
      ...(vis.houseColor ? { superWhite: vis.houseColor } : {}),
      ...(vis.trimColor ? { fasciaGray: vis.trimColor } : {}),
      ...(vis.stackBandColor ? { stripeRed: vis.stackBandColor } : {}),
    },
  });

  const parts = group.userData.ssBadger as SsBadgerParts;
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

export default createSsBadger;
