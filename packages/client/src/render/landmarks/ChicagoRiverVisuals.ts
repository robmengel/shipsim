// Handcrafted architectural shoreline, Riverwalk, Upper Wacker Drive, elevated Lake Shore Drive
// viaduct, and 10 permanently-raised (78 deg open) Chicago trunnion bascule drawbridges for the
// Chicago River Main Stem (DuSable Lake Shore Drive <-> Wolf Point split).
//
// Coordinate mapping: sim ENU (east, north, up) -> Three (x = east, y = up, z = -north).

import * as THREE from 'three';
import { CHICAGO_RIVER_POOL_M } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { addPart, MeshBuf } from './MeshBuf';
import {
  createLimestoneMasonryMaterial,
  createMarineTimberMaterial,
  createPatinaCopperMaterial,
  createRiverwalkPaverMaterial,
  createWeatheredAsphaltMaterial,
  createWeatheredBridgeSteelMaterial,
  createWeatheredConcreteMaterial,
} from './StructureMaterials';

export interface ChicagoBasculeSpec {
  id: string;
  name: string;
  endA: { lat: number; lon: number }; // South bank
  endB: { lat: number; lon: number }; // North bank
  deckWidthM: number;
  deckY: number;
  lowerDeckY?: number;
  upperDeckY?: number;
  doubleDeck: boolean;
  bridgehouses: 2 | 4;
  steelGroup: 'slate' | 'red' | 'green';
  steelColor: string;
  northApproachM?: number;
}

export const CHICAGO_MAIN_STEM_BRIDGES: readonly ChicagoBasculeSpec[] = [
  {
    id: 'chi-lakeshore-dr',
    name: 'DuSable Lake Shore Drive Bridge',
    endA: { lat: 41.88809, lon: -87.61408 },
    endB: { lat: 41.88871, lon: -87.61411 },
    deckWidthM: 30,
    deckY: 13.2,
    lowerDeckY: 7.0,
    doubleDeck: true,
    bridgehouses: 4,
    steelGroup: 'slate',
    steelColor: '#4d5e6c',
    northApproachM: 40,
  },
  {
    id: 'chi-columbus-dr',
    name: 'Columbus Drive Bridge',
    endA: { lat: 41.88827, lon: -87.62066 },
    endB: { lat: 41.88883, lon: -87.62052 },
    deckWidthM: 24,
    deckY: 6.8,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'slate',
    steelColor: '#4d5e6c',
  },
  {
    id: 'chi-michigan-ave',
    name: 'DuSable Bridge (Michigan Ave)',
    endA: { lat: 41.88856, lon: -87.62445 },
    endB: { lat: 41.88918, lon: -87.62430 },
    deckWidthM: 26,
    deckY: 8.4,
    lowerDeckY: 4.8,
    doubleDeck: true,
    bridgehouses: 4,
    steelGroup: 'slate',
    steelColor: '#4d5e6c',
  },
  {
    id: 'chi-wabash-ave',
    name: 'Wabash Avenue (Irv Kupcinet) Bridge',
    endA: { lat: 41.88759, lon: -87.62667 },
    endB: { lat: 41.88820, lon: -87.62705 },
    deckWidthM: 21,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'red',
    steelColor: '#6b3932',
  },
  {
    id: 'chi-state-st',
    name: 'State Street (Bataan-Corregidor) Bridge',
    endA: { lat: 41.88727, lon: -87.62802 },
    endB: { lat: 41.88785, lon: -87.62802 },
    deckWidthM: 22,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'slate',
    steelColor: '#4d5e6c',
  },
  {
    id: 'chi-dearborn-st',
    name: 'Dearborn Street Bridge',
    endA: { lat: 41.88728, lon: -87.62952 },
    endB: { lat: 41.88784, lon: -87.62953 },
    deckWidthM: 20,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'green',
    steelColor: '#475c55',
  },
  {
    id: 'chi-clark-st',
    name: 'Clark Street Bridge',
    endA: { lat: 41.88725, lon: -87.63102 },
    endB: { lat: 41.88784, lon: -87.63103 },
    deckWidthM: 20,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'red',
    steelColor: '#6b3932',
  },
  {
    id: 'chi-lasalle-st',
    name: 'LaSalle Street (Marshall Suloway) Bridge',
    endA: { lat: 41.88726, lon: -87.63251 },
    endB: { lat: 41.88783, lon: -87.63251 },
    deckWidthM: 21,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'slate',
    steelColor: '#4d5e6c',
  },
  {
    id: 'chi-wells-st',
    name: 'Wells Street Bridge (CTA "L" + Road)',
    endA: { lat: 41.88726, lon: -87.63399 },
    endB: { lat: 41.88784, lon: -87.63399 },
    deckWidthM: 21,
    deckY: 6.5,
    upperDeckY: 11.4,
    doubleDeck: true,
    bridgehouses: 2,
    steelGroup: 'red',
    steelColor: '#6b3932',
  },
  {
    id: 'chi-franklin-orleans',
    name: 'Franklin–Orleans Street Bridge',
    endA: { lat: 41.88717, lon: -87.63558 },
    endB: { lat: 41.88762, lon: -87.63612 },
    deckWidthM: 20,
    deckY: 6.5,
    doubleDeck: false,
    bridgehouses: 2,
    steelGroup: 'green',
    steelColor: '#475c55',
  },
];

// East -> West exact bank polylines matching michigan.json mainlandWall[17] & mainlandWall[34].
const SOUTH_BANK_LATLON: readonly [number, number][] = [
  [41.88793, -87.61274],
  [41.88793, -87.61355],
  [41.88812, -87.61383],
  [41.88812, -87.61429],
  [41.88792, -87.61485],
  [41.88791, -87.61531],
  [41.88804, -87.61809],
  [41.88827, -87.62066],
  [41.88851, -87.62271],
  [41.88851, -87.62378],
  [41.88860, -87.62465],
  [41.88854, -87.62511],
  [41.88804, -87.62624],
  [41.88739, -87.62712],
  [41.88727, -87.62747],
  [41.88727, -87.62826],
  [41.88716, -87.62829],
  [41.88716, -87.62919],
  [41.88726, -87.62923],
  [41.88726, -87.62979],
  [41.88715, -87.62983],
  [41.88715, -87.63068],
  [41.88724, -87.63071],
  [41.88724, -87.63125],
  [41.88716, -87.63121],
  [41.88716, -87.63219],
  [41.88725, -87.63217],
  [41.88726, -87.63280],
  [41.88716, -87.63279],
  [41.88716, -87.63368],
  [41.88726, -87.63368],
  [41.88725, -87.63424],
  [41.88716, -87.63423],
  [41.88716, -87.63524],
  [41.88722, -87.63551],
  [41.88610, -87.63726],
  [41.88586, -87.63733],
];

const NORTH_BANK_LATLON: readonly [number, number][] = [
  [41.88908, -87.61252],
  [41.88890, -87.61359],
  [41.88871, -87.61385],
  [41.88871, -87.61435],
  [41.88894, -87.61473],
  [41.88898, -87.61536],
  [41.88865, -87.61764],
  [41.88886, -87.62079],
  [41.88928, -87.62335],
  [41.88927, -87.62368],
  [41.88911, -87.62410],
  [41.88915, -87.62452],
  [41.88930, -87.62488],
  [41.88927, -87.62518],
  [41.88905, -87.62574],
  [41.88823, -87.62686],
  [41.88784, -87.62781],
  [41.88777, -87.63121],
  [41.88784, -87.63228],
  [41.88778, -87.63229],
  [41.88777, -87.63273],
  [41.88785, -87.63272],
  [41.88783, -87.63605],
  [41.88759, -87.63620],
  [41.88704, -87.63752],
  [41.88707, -87.63795],
  [41.88732, -87.63834],
  [41.88842, -87.63877],
];

const WACKER_DRIVE_LATLON: readonly [number, number][] = [
  [41.88660, -87.63700],
  [41.88688, -87.63550],
  [41.88688, -87.62750],
  [41.88730, -87.62635],
  [41.88816, -87.62448],
  [41.88812, -87.62270],
  [41.88795, -87.62066],
  [41.88770, -87.61810],
  [41.88762, -87.61408],
];

const RIVER_CENTER_KNOTS: readonly [number, number][] = [
  [-87.6384, 41.88680],
  [-87.6362, 41.88735],
  [-87.6340, 41.88755],
  [-87.6280, 41.88756],
  [-87.6268, 41.88790],
  [-87.6244, 41.88887],
  [-87.6205, 41.88855],
  [-87.6141, 41.88840],
  [-87.6125, 41.88848],
];

const OPEN_ANGLE_RAD = (78 * Math.PI) / 180;
const WALL_BOT_M = -7.5;
const RIVERWALK_Y = 2.8;
const LOWER_ESPLANADE_Y = 1.25;
const M_PER_DEG_LAT = 111_195;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function chicagoRiverCenterLat(lon: number): number {
  const knots = RIVER_CENTER_KNOTS;
  if (lon <= knots[0]![0]) return knots[0]![1];
  for (let i = 0; i < knots.length - 1; i++) {
    const [lon0, lat0] = knots[i]!;
    const [lon1, lat1] = knots[i + 1]!;
    if (lon <= lon1) {
      const t = (lon - lon0) / (lon1 - lon0);
      return lat0 + (lat1 - lat0) * t;
    }
  }
  return knots[knots.length - 1]![1];
}

function wackerDeckY(lon: number): number {
  const t = smoothstep(-87.6215, -87.6175, lon);
  return 6.35 * (1 - t) + 3.25 * t;
}

export function isInChicagoMainStemRoadMask(lat: number, lon: number, elevated: boolean): boolean {
  if (elevated) {
    return lon >= -87.6370 && lon <= -87.6126 && lat >= 41.8861 && lat <= 41.8922;
  }
  // Lake Shore Drive viaduct footprint
  if (lon >= -87.6149 && lon <= -87.6133 && lat >= 41.8862 && lat <= 41.8920) {
    return true;
  }
  if (lon < -87.6372 || lon > -87.6126) return false;
  const cLat = chicagoRiverCenterLat(lon);
  const southPad = lon > -87.621 ? 0.00105 : 0.00092;
  const northPad = 0.00076;
  return lat >= cLat - southPad && lat <= cLat + northPad;
}

export function isInChicagoMainStemShoreWallMask(lat: number, lon: number): boolean {
  return lon >= -87.6382 && lon <= -87.6126 && lat >= 41.8860 && lat <= 41.8898;
}

export function isInChicagoMainStemGrassMask(lat: number, lon: number): boolean {
  if (lon < -87.6385 || lon > -87.6126) return false;
  const cLat = chicagoRiverCenterLat(lon);
  return lat >= cLat - 0.00110 && lat <= cLat + 0.00090;
}

export function isInChicagoMainStemBridgehouseMask(lat: number, lon: number, heightM: number): boolean {
  if (heightM >= 35) return false;
  // Low abutment slabs flanking Lake Shore Drive bridge
  if (lon >= -87.6145 && lon <= -87.6137 && lat >= 41.8877 && lat <= 41.8890) {
    return true;
  }
  for (const spec of CHICAGO_MAIN_STEM_BRIDGES) {
    for (const end of [spec.endA, spec.endB]) {
      if (Math.abs(lon - end.lon) <= 0.00048 && Math.abs(lat - end.lat) <= 0.00028) {
        return true;
      }
    }
  }
  return false;
}

export function chicagoMainStemTerrainCap(lat: number, lon: number): number | null {
  if (lon < -87.6386 || lon > -87.6122) return null;
  const dN = (lat - chicagoRiverCenterLat(lon)) * M_PER_DEG_LAT;
  if (dN < -88 || dN > 52) return null;
  if (dN >= -70 && dN <= 42) return 2.2;
  if (dN < -70) {
    const t = smoothstep(-70, -88, dN);
    return 2.2 + (6.8 - 2.2) * t;
  }
  const t = smoothstep(42, 52, dN);
  return 2.2 + (6.8 - 2.2) * t;
}

export function chicagoMainStemChartSegments(geo: Geo): [[number, number], [number, number]][] {
  return CHICAGO_MAIN_STEM_BRIDGES.map((spec) => [geo.toLocal(spec.endA), geo.toLocal(spec.endB)]);
}

/** Tiny vertex-colored flat-shaded merged BufferGeometry builder for lane marks and trees. */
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

  addQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    rgb: readonly [number, number, number],
  ): void {
    this.pushQuad(p0, p1, p2, p3, rgb[0], rgb[1], rgb[2]);
  }

  addStrut(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ru: number,
    rv: number,
    rgb: readonly [number, number, number],
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;
    const refX = Math.abs(fy) < 0.9 ? 0 : 1;
    const refY = Math.abs(fy) < 0.9 ? 1 : 0;
    let ux = refY * fz;
    let uy = -refX * fz;
    let uz = refX * fy - refY * fx;
    const uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-6) return;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;
    const c = (cx: number, cy: number, cz: number, su: number, sv: number): [number, number, number] => [
      cx + ux * su + vx * sv,
      cy + uy * su + vy * sv,
      cz + uz * su + vz * sv,
    ];
    const a0 = c(ax, ay, az, -ru, -rv);
    const a1 = c(ax, ay, az, ru, -rv);
    const a2 = c(ax, ay, az, ru, rv);
    const a3 = c(ax, ay, az, -ru, rv);
    const b0 = c(bx, by, bz, -ru, -rv);
    const b1 = c(bx, by, bz, ru, -rv);
    const b2 = c(bx, by, bz, ru, rv);
    const b3 = c(bx, by, bz, -ru, rv);
    const [r, g, b] = rgb;
    this.pushQuad(a0, a1, b1, b0, r, g, b);
    this.pushQuad(a1, a2, b2, b1, r, g, b);
    this.pushQuad(a2, a3, b3, b2, r, g, b);
    this.pushQuad(a3, a0, b0, b3, r, g, b);
    this.pushQuad(a0, a3, a2, a1, r, g, b);
    this.pushQuad(b0, b1, b2, b3, r, g, b);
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
      if (rTop > 0.05) {
        this.pushTri([cx, y1, cz], t1, t0, r * 1.06, g * 1.06, b * 1.06);
      }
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

const RGB_TRUNK: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#523f31');
  return [c.r, c.g, c.b];
})();
const RGB_CANOPY_A: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#3b622b');
  return [c.r, c.g, c.b];
})();
const RGB_CANOPY_B: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#4a7033');
  return [c.r, c.g, c.b];
})();
const RGB_LAWN: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#4d733e');
  return [c.r, c.g, c.b];
})();
const RGB_YELLOW: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#d4b144');
  return [c.r, c.g, c.b];
})();
const RGB_WHITE: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#d6dad8');
  return [c.r, c.g, c.b];
})();

function addShadeTree(trees: VColMeshBuf, e: number, y: number, n: number, scale = 1.0): void {
  const z = -n;
  trees.addCylinder(e, z, y - 0.1, y + 3.2 * scale, 0.28 * scale, 0.19 * scale, 5, RGB_TRUNK);
  trees.addCylinder(e, z, y + 2.6 * scale, y + 5.1 * scale, 1.55 * scale, 2.25 * scale, 6, RGB_CANOPY_A);
  trees.addCylinder(e, z, y + 5.1 * scale, y + 7.2 * scale, 2.25 * scale, 0.9 * scale, 6, RGB_CANOPY_B);
}

function addLampPost(darkIron: MeshBuf, warmGlow: MeshBuf, e: number, y: number, n: number, height = 4.2): void {
  const z = -n;
  darkIron.addCylinder(e, z, y, y + height, 0.11, 0.08, 6);
  warmGlow.addCylinder(e, z, y + height, y + height + 0.55, 0.22, 0.18, 6);
}

function addHexahedron(
  emitQuad: (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ) => void,
  b0: [number, number, number],
  b1: [number, number, number],
  b2: [number, number, number],
  b3: [number, number, number],
  t0: [number, number, number],
  t1: [number, number, number],
  t2: [number, number, number],
  t3: [number, number, number],
): void {
  emitQuad(t0, t1, t2, t3); // top
  emitQuad(b0, b3, b2, b1); // bottom
  emitQuad(b0, b1, t1, t0);
  emitQuad(b1, b2, t2, t1);
  emitQuad(b2, b3, t3, t2);
  emitQuad(b3, b0, t0, t3);
}

function addSlopedSlab(
  buf: MeshBuf,
  e0: number,
  n0: number,
  y0Bot: number,
  y0Top: number,
  e1: number,
  n1: number,
  y1Bot: number,
  y1Top: number,
  perpOff: number,
  halfW: number,
): void {
  const de = e1 - e0;
  const dn = n1 - n0;
  const len = Math.hypot(de, dn);
  if (len < 0.05) return;
  const rx = dn / len;
  const rn = -de / len;
  const pL0e = e0 + rx * (perpOff - halfW);
  const pL0n = n0 + rn * (perpOff - halfW);
  const pR0e = e0 + rx * (perpOff + halfW);
  const pR0n = n0 + rn * (perpOff + halfW);
  const pL1e = e1 + rx * (perpOff - halfW);
  const pL1n = n1 + rn * (perpOff - halfW);
  const pR1e = e1 + rx * (perpOff + halfW);
  const pR1n = n1 + rn * (perpOff + halfW);
  addHexahedron(
    (a, b, c, d) => buf.addQuad(a, b, c, d),
    [pR0e, y0Bot, -pR0n],
    [pR1e, y1Bot, -pR1n],
    [pL1e, y1Bot, -pL1n],
    [pL0e, y0Bot, -pL0n],
    [pR0e, y0Top, -pR0n],
    [pR1e, y1Top, -pR1n],
    [pL1e, y1Top, -pL1n],
    [pL0e, y0Top, -pL0n],
  );
}

function addSlopedLaneStripe(
  buf: VColMeshBuf,
  e0: number,
  n0: number,
  y0: number,
  e1: number,
  n1: number,
  y1: number,
  perpOff: number,
  halfW: number,
  rgb: readonly [number, number, number],
): void {
  const de = e1 - e0;
  const dn = n1 - n0;
  const len = Math.hypot(de, dn);
  if (len < 0.1) return;
  const rx = dn / len;
  const rn = -de / len;
  const pL0e = e0 + rx * (perpOff - halfW);
  const pL0n = n0 + rn * (perpOff - halfW);
  const pR0e = e0 + rx * (perpOff + halfW);
  const pR0n = n0 + rn * (perpOff + halfW);
  const pL1e = e1 + rx * (perpOff - halfW);
  const pL1n = n1 + rn * (perpOff - halfW);
  const pR1e = e1 + rx * (perpOff + halfW);
  const pR1n = n1 + rn * (perpOff + halfW);
  addHexahedron(
    (a, b, c, d) => buf.addQuad(a, b, c, d, rgb),
    [pR0e, y0 - 0.04, -pR0n],
    [pR1e, y1 - 0.04, -pR1n],
    [pL1e, y1 - 0.04, -pL1n],
    [pL0e, y0 - 0.04, -pL0n],
    [pR0e, y0 + 0.04, -pR0n],
    [pR1e, y1 + 0.04, -pR1n],
    [pL1e, y1 + 0.04, -pL1n],
    [pL0e, y0 + 0.04, -pL0n],
  );
}

function addOrientedSlab(
  buf: MeshBuf,
  e0: number,
  n0: number,
  e1: number,
  n1: number,
  perpOff: number,
  halfW: number,
  y0: number,
  y1: number,
): void {
  addSlopedSlab(buf, e0, n0, y0, y1, e1, n1, y0, y1, perpOff, halfW);
}

interface BridgeFrame {
  spec: ChicagoBasculeSpec;
  midE: number;
  midN: number;
  ux: number; // unit vector South -> North in ENU
  un: number;
  rx: number; // unit vector West -> East (right of S->N)
  rn: number;
  spanLen: number;
  halfGap: number;
  leafLen: number;
  eA: number;
  nA: number;
  eB: number;
  nB: number;
}

function computeBridgeFrames(geo: Geo): BridgeFrame[] {
  return CHICAGO_MAIN_STEM_BRIDGES.map((spec) => {
    const [eA, nA] = geo.toLocal(spec.endA);
    const [eB, nB] = geo.toLocal(spec.endB);
    const dx = eB - eA;
    const dn = nB - nA;
    const spanLen = Math.hypot(dx, dn);
    const ux = dx / (spanLen || 1);
    const un = dn / (spanLen || 1);
    const rx = un;
    const rn = -ux;
    const halfGap = Math.max(26, spanLen * 0.5 - 3.5);
    const leafLen = Math.min(29, halfGap * 0.92);
    return {
      spec,
      midE: 0.5 * (eA + eB),
      midN: 0.5 * (nA + nB),
      ux,
      un,
      rx,
      rn,
      spanLen,
      halfGap,
      leafLen,
      eA,
      nA,
      eB,
      nB,
    };
  });
}

function isNearBridgeAbutment(e: number, n: number, frames: readonly BridgeFrame[], extraPadM = 3.0): boolean {
  for (const bf of frames) {
    const de = e - bf.midE;
    const dn = n - bf.midN;
    const lx = de * bf.ux + dn * bf.un;
    const lz = de * bf.rx + dn * bf.rn;
    if (Math.abs(lx) <= bf.halfGap + 24 && Math.abs(lz) <= bf.spec.deckWidthM * 0.5 + extraPadM) {
      return true;
    }
  }
  return false;
}

function createWarmGlowMaterial(nightFactorUniform: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffe2a6',
    emissive: '#ffb84d',
    emissiveIntensity: 0.55,
    roughness: 0.35,
    metalness: 0.1,
  });
  mat.customProgramCacheKey = () => 'shipsim-chicago-glow-v1';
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
        totalEmissiveRadiance *= (0.45 + 1.85 * uNightFactor);`,
      );
  };
  return mat;
}

export function buildChicagoRiverVisuals(
  geo: Geo,
  nightFactorUniform: { value: number } = { value: 0 },
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'chicago-river-main-stem';

  // Exactly 16 merged MeshBuf / VColMeshBuf buffers -> <= 16 draw calls.
  const graniteWall = new MeshBuf();
  const limestone = new MeshBuf();
  const riverwalkPaver = new MeshBuf();
  const timberDeck = new MeshBuf();
  const asphalt = new MeshBuf();
  const sidewalk = new MeshBuf();
  const laneMarks = new VColMeshBuf();
  const darkIron = new MeshBuf();
  const copperRoof = new MeshBuf();
  const trees = new VColMeshBuf();
  const steelSlate = new MeshBuf();
  const steelRed = new MeshBuf();
  const steelGreen = new MeshBuf();
  const warmGlow = new MeshBuf();
  const redLights = new MeshBuf();
  const greenLights = new MeshBuf();

  const steelByGroup = { slate: steelSlate, red: steelRed, green: steelGreen } as const;
  const frames = computeBridgeFrames(geo);

  // ── 1. South & North Bank Riverwalls, Riverwalk Promenade & Lower Esplanades ──
  const buildBank = (bankLatLon: readonly [number, number][], isSouth: boolean): void => {
    const pts = bankLatLon.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    // South bank runs East->West: inland is South (left of E->W = +rx, +rn? check: de < 0, dn = 0 => (dn, -de) = (0, +1) north!).
    // So perpendicular (dn/len, -de/len) points NORTH for East->West!
    // Therefore: for South bank, inlandSign = -1 (south); for North bank, inlandSign = +1 (north).
    const inlandSign = isSouth ? -1 : 1;
    const promenadeW = isSouth ? 9.5 : 8.5;

    for (let i = 0; i < pts.length - 1; i++) {
      const [e0, n0] = pts[i]!;
      const [e1, n1] = pts[i + 1]!;
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      if (segLen < 0.8) continue;
      const midE = 0.5 * (e0 + e1);
      const midN = 0.5 * (n0 + n1);
      const midLL = geo.toLatLon(midE, midN);
      const rx = (n1 - n0) / segLen;
      const rn = -(e1 - e0) / segLen;

      // Vertical granite riverwall (-7.5 .. +2.60 m)
      addOrientedSlab(graniteWall, e0, n0, e1, n1, inlandSign * 1.2, 1.3, WALL_BOT_M, 2.6);
      // Timber waterline rub-fender strip
      addOrientedSlab(timberDeck, e0, n0, e1, n1, -inlandSign * 0.25, 0.28, -0.35, 0.12);
      // Warm Indiana limestone coping (+2.60 .. +2.85 m)
      addOrientedSlab(limestone, e0, n0, e1, n1, inlandSign * 0.9, 1.2, 2.55, 2.86);
      // Riverwalk promenade paver slab (+2.80 m, solid skirt down to -1.5 m)
      // Widen South Bank paving seamlessly all the way back under the Wacker retaining wall.
      const bankPromenadeW = isSouth ? (midLL.lon > -87.6245 ? 24.0 : 19.5) : promenadeW;
      addOrientedSlab(
        riverwalkPaver,
        e0,
        n0,
        e1,
        n1,
        inlandSign * (bankPromenadeW * 0.5 + 0.5),
        bankPromenadeW * 0.5 + 1.0,
        -1.5,
        RIVERWALK_Y,
      );

      // Gentle limestone backing wall on North Bank west of State St where buildings sit at 4.1..5.4 m
      if (!isSouth && midLL.lon < -87.6265 && midLL.lon > -87.6372) {
        addOrientedSlab(limestone, e0, n0, e1, n1, inlandSign * (promenadeW + 1.4), 1.4, RIVERWALK_Y, 4.65);
      }

      // Waterside lower timber/limestone boat-landing esplanade along straight central blocks
      const isLowerBlock =
        segLen >= 22 &&
        ((isSouth && midLL.lon >= -87.6355 && midLL.lon <= -87.6225) ||
          (!isSouth && midLL.lon >= -87.6318 && midLL.lon <= -87.6252));
      if (isLowerBlock && !isNearBridgeAbutment(midE, midN, frames, 4.0)) {
        const espOff = -inlandSign * 1.15;
        addOrientedSlab(timberDeck, e0, n0, e1, n1, espOff, 1.15, -0.6, LOWER_ESPLANADE_Y);
        addOrientedSlab(limestone, e0, n0, e1, n1, espOff, 1.22, LOWER_ESPLANADE_Y - 0.16, LOWER_ESPLANADE_Y + 0.04);
        // Step landing connecting lower esplanade up to +2.80 m promenade
        const stepE = e0 + (e1 - e0) * 0.18;
        const stepN = n0 + (n1 - n0) * 0.18;
        const stepEndE = e0 + (e1 - e0) * 0.30;
        const stepEndN = n0 + (n1 - n0) * 0.30;
        addOrientedSlab(limestone, stepE, stepN, stepEndE, stepEndN, -inlandSign * 0.3, 0.9, LOWER_ESPLANADE_Y, 2.05);
        addOrientedSlab(limestone, stepE, stepN, stepEndE, stepEndN, inlandSign * 0.5, 0.7, 2.05, RIVERWALK_Y);
      }

      // Dark iron railings, bollards, globe lamps & planter trees (skipping bridge abutments!)
      const railOff = inlandSign * 0.55;
      const numSteps = Math.max(1, Math.floor(segLen / 5.5));
      for (let s = 0; s < numSteps; s++) {
        const f0 = s / numSteps;
        const f1 = (s + 1) / numSteps;
        const se0 = e0 + (e1 - e0) * f0;
        const sn0 = n0 + (n1 - n0) * f0;
        const se1 = e0 + (e1 - e0) * f1;
        const sn1 = n0 + (n1 - n0) * f1;
        const pe = 0.5 * (se0 + se1);
        const pn = 0.5 * (sn0 + sn1);
        if (isNearBridgeAbutment(pe, pn, frames, 2.0)) continue;
        addOrientedSlab(darkIron, se0, sn0, se1, sn1, railOff, 0.06, RIVERWALK_Y + 1.0, RIVERWALK_Y + 1.12);
        addOrientedSlab(darkIron, se0, sn0, se1, sn1, railOff, 0.04, RIVERWALK_Y + 0.52, RIVERWALK_Y + 0.59);
        darkIron.addCylinder(
          se0 + rx * railOff,
          -(sn0 + rn * railOff),
          RIVERWALK_Y,
          RIVERWALK_Y + 1.12,
          0.07,
          0.06,
          5,
        );
      }

      // Mooring bollards every 26 m
      for (let d = 10; d < segLen - 4; d += 26) {
        const f = d / segLen;
        const be = e0 + (e1 - e0) * f;
        const bn = n0 + (n1 - n0) * f;
        if (isNearBridgeAbutment(be, bn, frames, 1.5)) continue;
        darkIron.addCylinder(
          be + rx * (inlandSign * 1.1),
          -(bn + rn * (inlandSign * 1.1)),
          RIVERWALK_Y,
          RIVERWALK_Y + 0.65,
          0.22,
          0.18,
          6,
        );
      }

      // Warm Riverwalk globe lamps every 22 m & planter shade trees every 34 m
      for (let d = 8; d < segLen - 5; d += 22) {
        const f = d / segLen;
        const le = e0 + (e1 - e0) * f;
        const ln = n0 + (n1 - n0) * f;
        if (isNearBridgeAbutment(le, ln, frames, 3.0)) continue;
        addLampPost(darkIron, warmGlow, le + rx * (inlandSign * 2.2), RIVERWALK_Y, ln + rn * (inlandSign * 2.2), 3.9);
      }
      for (let d = 14; d < segLen - 8; d += 34) {
        const f = d / segLen;
        const te = e0 + (e1 - e0) * f;
        const tn = n0 + (n1 - n0) * f;
        if (isNearBridgeAbutment(te, tn, frames, 5.5)) continue;
        const px = te + rx * (inlandSign * 5.8);
        const pn = tn + rn * (inlandSign * 5.8);
        limestone.addAxisBox(px - 2.0, px + 2.0, RIVERWALK_Y, RIVERWALK_Y + 0.55, -pn - 2.0, -pn + 2.0);
        addShadeTree(trees, px, RIVERWALK_Y + 0.55, pn, 0.85 + ((Math.round(d) % 3) * 0.12));
      }
    }
  };

  buildBank(SOUTH_BANK_LATLON, true);
  buildBank(NORTH_BANK_LATLON, false);

  // ── 2. Wolf Point Park green terrace at the river split ──
  const [wpE, wpN] = geo.toLocal({ lat: 41.88785, lon: -87.63735 });
  trees.addCylinder(wpE, -wpN, RIVERWALK_Y - 0.1, RIVERWALK_Y + 0.25, 22, 20, 12, RGB_LAWN);
  for (const [dLat, dLon, sc] of [
    [0.00018, -0.00015, 1.0],
    [0.00005, -0.00028, 0.9],
    [-0.00012, -0.00010, 0.95],
    [0.00028, 0.00012, 1.05],
  ] as const) {
    const [te, tn] = geo.toLocal({ lat: 41.88785 + dLat, lon: -87.63735 + dLon });
    addShadeTree(trees, te, RIVERWALK_Y + 0.25, tn, sc);
  }

  // ── 3. South Bank Wacker Drive Retaining Wall & Upper Wacker Boulevard ──
  const wackerPts = WACKER_DRIVE_LATLON.map(([lat, lon]) => ({
    lon,
    enu: geo.toLocal({ lat, lon }),
    y: wackerDeckY(lon),
  }));
  const subWacker: Array<{ e: number; n: number; y: number; lon: number }> = [];
  for (let i = 0; i < wackerPts.length - 1; i++) {
    const a = wackerPts[i]!;
    const b = wackerPts[i + 1]!;
    const dist = Math.hypot(b.enu[0] - a.enu[0], b.enu[1] - a.enu[1]);
    const steps = Math.max(1, Math.ceil(dist / 24));
    for (let k = 0; k < steps; k++) {
      const f = k / steps;
      const lon = a.lon + (b.lon - a.lon) * f;
      subWacker.push({
        e: a.enu[0] + (b.enu[0] - a.enu[0]) * f,
        n: a.enu[1] + (b.enu[1] - a.enu[1]) * f,
        y: wackerDeckY(lon),
        lon,
      });
    }
  }
  const lastW = wackerPts[wackerPts.length - 1]!;
  subWacker.push({ e: lastW.enu[0], n: lastW.enu[1], y: lastW.y, lon: lastW.lon });

  for (let i = 0; i < subWacker.length - 1; i++) {
    const a = subWacker[i]!;
    const b = subWacker[i + 1]!;
    const yAvg = 0.5 * (a.y + b.y);
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    if (len < 0.5) continue;

    // Upper Wacker Drive 15 m asphalt deck + concrete sidewalks + retaining skirt (continuously sloped)
    addSlopedSlab(asphalt, a.e, a.n, a.y - 0.55, a.y, b.e, b.n, b.y - 0.55, b.y, 0, 7.5);
    addSlopedSlab(sidewalk, a.e, a.n, a.y - 0.65, a.y + 0.14, b.e, b.n, b.y - 0.65, b.y + 0.14, 9.6, 2.2);
    addSlopedSlab(sidewalk, a.e, a.n, a.y - 0.65, a.y + 0.14, b.e, b.n, b.y - 0.65, b.y + 0.14, -9.6, 2.2);

    // Double-yellow centerline & dashed white lane dividers
    addSlopedLaneStripe(laneMarks, a.e, a.n, a.y + 0.05, b.e, b.n, b.y + 0.05, -0.22, 0.08, RGB_YELLOW);
    addSlopedLaneStripe(laneMarks, a.e, a.n, a.y + 0.05, b.e, b.n, b.y + 0.05, 0.22, 0.08, RGB_YELLOW);
    if (i % 2 === 0) {
      addSlopedLaneStripe(laneMarks, a.e, a.n, a.y + 0.05, b.e, b.n, b.y + 0.05, 3.8, 0.07, RGB_WHITE);
      addSlopedLaneStripe(laneMarks, a.e, a.n, a.y + 0.05, b.e, b.n, b.y + 0.05, -3.8, 0.07, RGB_WHITE);
    }

    // North-facing limestone retaining wall overlooking Riverwalk (note W->E so left=+north)
    const rx = (b.n - a.n) / len;
    const rn = -(b.e - a.e) / len; // points SOUTH for W->E
    const northOff = -11.4;
    if (yAvg > RIVERWALK_Y + 0.4) {
      addSlopedSlab(limestone, a.e, a.n, 1.5, a.y + 0.15, b.e, b.n, 1.5, b.y + 0.15, northOff, 1.3);
      // Lower Wacker Drive dark recessed arcade bays proud of retaining wall face (no z-fighting)
      if (yAvg > 4.6 && i % 2 === 0) {
        const bayE = 0.5 * (a.e + b.e) + rx * (northOff - 1.15);
        const bayN = 0.5 * (a.n + b.n) + rn * (northOff - 1.15);
        const bayY0 = RIVERWALK_Y + 0.1;
        const bayYA = a.y - 0.55;
        const bayYB = b.y - 0.55;
        addSlopedSlab(
          darkIron,
          bayE - (b.e - a.e) * 0.3,
          bayN - (b.n - a.n) * 0.3,
          bayY0,
          bayYA,
          bayE + (b.e - a.e) * 0.3,
          bayN + (b.n - a.n) * 0.3,
          bayY0,
          bayYB,
          0,
          0.35,
        );
      }
      // Top limestone balustrade overlooking river
      addSlopedSlab(limestone, a.e, a.n, a.y + 0.15, a.y + 1.18, b.e, b.n, b.y + 0.15, b.y + 1.18, northOff - 0.55, 0.28);
    }

    // Boulevard lamp standards on north edge every ~48 m
    if (i % 2 === 0) {
      addLampPost(darkIron, warmGlow, a.e + rx * northOff, a.y + 0.14, a.n + rn * northOff, 5.4);
    }
  }

  // ── 4. All 10 Permanently-Raised (78 deg OPEN) Chicago Trunnion Bascule Bridges ──
  const cosOpen = Math.cos(OPEN_ANGLE_RAD);
  const sinOpen = Math.sin(OPEN_ANGLE_RAD);

  for (const bf of frames) {
    const { spec, midE, midN, ux, un, rx, rn, halfGap, leafLen } = bf;
    const hz = spec.deckWidthM * 0.5;
    const deckY = spec.deckY;
    const steel = steelByGroup[spec.steelGroup];

    const ptW = (lx: number, ly: number, lz: number): [number, number, number] => [
      midE + lx * ux + lz * rx,
      ly,
      -(midN + lx * un + lz * rn),
    ];

    const addLocalBox = (
      buf: MeshBuf,
      lx0: number,
      lx1: number,
      ly0: number,
      ly1: number,
      lz0: number,
      lz1: number,
    ): void => {
      const x0 = Math.min(lx0, lx1);
      const x1 = Math.max(lx0, lx1);
      const y0 = Math.min(ly0, ly1);
      const y1 = Math.max(ly0, ly1);
      const z0 = Math.min(lz0, lz1);
      const z1 = Math.max(lz0, lz1);
      if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3 || z1 - z0 < 1e-3) return;
      addHexahedron(
        (a, b, c, d) => buf.addQuad(a, b, c, d),
        ptW(x0, y0, z0),
        ptW(x0, y0, z1),
        ptW(x1, y0, z1),
        ptW(x1, y0, z0),
        ptW(x0, y1, z0),
        ptW(x0, y1, z1),
        ptW(x1, y1, z1),
        ptW(x1, y1, z0),
      );
    };

    const addLocalSlopedApproach = (
      buf: MeshBuf,
      lxStart: number,
      yStartBot: number,
      yStartTop: number,
      lxEnd: number,
      yEndBot: number,
      yEndTop: number,
      lz0: number,
      lz1: number,
    ): void => {
      const z0 = Math.min(lz0, lz1);
      const z1 = Math.max(lz0, lz1);
      if (Math.abs(lxEnd - lxStart) < 1e-3 || z1 - z0 < 1e-3) return;
      const x0 = lxStart <= lxEnd ? lxStart : lxEnd;
      const x1 = lxStart <= lxEnd ? lxEnd : lxStart;
      const y0Bot = lxStart <= lxEnd ? yStartBot : yEndBot;
      const y0Top = lxStart <= lxEnd ? yStartTop : yEndTop;
      const y1Bot = lxStart <= lxEnd ? yEndBot : yStartBot;
      const y1Top = lxStart <= lxEnd ? yEndTop : yStartTop;
      addHexahedron(
        (a, b, c, d) => buf.addQuad(a, b, c, d),
        ptW(x0, y0Bot, z0),
        ptW(x0, y0Bot, z1),
        ptW(x1, y1Bot, z1),
        ptW(x1, y1Bot, z0),
        ptW(x0, y0Top, z0),
        ptW(x0, y0Top, z1),
        ptW(x1, y1Top, z1),
        ptW(x1, y1Top, z0),
      );
    };

    const addLocalStrut = (
      buf: MeshBuf,
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      ru: number,
      rv = ru,
    ): void => {
      const pA = ptW(ax, ay, az);
      const pB = ptW(bx, by, bz);
      buf.addStrut(pA[0], pA[1], pA[2], pB[0], pB[1], pB[2], ru, rv);
    };

    const addDolphin = (lx: number, lz: number): void => {
      const [e, , mz] = ptW(lx, 0, lz);
      timberDeck.addCylinder(e, mz, -2.5, 2.25, 1.35, 1.15, 7);
      darkIron.addCylinder(e, mz, 1.75, 2.05, 1.24, 1.24, 7);
    };

    const addBridgehouse = (cx: number, cz: number, heightAboveDeck: number): void => {
      const hw = 3.2;
      const hd = 2.6;
      const baseTop = deckY + 1.8;
      const winBot = deckY + heightAboveDeck * 0.52;
      const winTop = winBot + 2.3;
      const corniceY = deckY + heightAboveDeck;

      addLocalBox(limestone, cx - hw, cx + hw, -3.5, baseTop, cz - hd, cz + hd);
      addLocalBox(limestone, cx - hw * 0.9, cx + hw * 0.9, baseTop, winBot, cz - hd * 0.92, cz + hd * 0.92);
      addLocalBox(warmGlow, cx - hw * 0.94, cx + hw * 0.94, winBot, winTop, cz - hd * 0.95, cz + hd * 0.95);
      addLocalBox(limestone, cx - hw * 0.9, cx + hw * 0.9, winTop, corniceY, cz - hd * 0.92, cz + hd * 0.92);
      addLocalBox(limestone, cx - hw * 1.05, cx + hw * 1.05, corniceY, corniceY + 0.85, cz - hd * 1.06, cz + hd * 1.06);
      // Patinated green copper hipped mansard roof
      const [re, , rz] = ptW(cx, corniceY, cz);
      copperRoof.addCylinder(re, rz, corniceY + 0.85, corniceY + 3.1, Math.max(hw, hd) * 0.92, 0.9, 4);
    };

    for (const side of [-1, 1] as const) {
      // Abutment pier strictly outside [-halfGap, +halfGap]
      const pierInner = side * halfGap;
      const pierOuter = side * (halfGap + 14);
      const p0 = Math.min(pierInner, pierOuter);
      const p1 = Math.max(pierInner, pierOuter);
      addLocalBox(graniteWall, p0, p1, WALL_BOT_M, 2.8, -(hz + 4.8), hz + 4.8);
      addLocalBox(limestone, p0, p1, 2.8, deckY - 0.1, -(hz + 4.5), hz + 4.5);

      // Clean sloped approach roadway linking pier back into Wacker Drive / street grid
      if (spec.id !== 'chi-lakeshore-dr') {
        const appLen = side === -1 ? 34 : (spec.northApproachM ?? 42);
        const appEnd = side * (halfGap + 14 + appLen);
        const yEnd = side === -1 ? wackerDeckY(spec.endA.lon) : spec.endB.lon < -87.627 ? 4.8 : 3.2;
        addLocalSlopedApproach(asphalt, pierOuter, deckY - 0.55, deckY, appEnd, yEnd - 0.55, yEnd, -(hz - 2.2), hz - 2.2);
        addLocalSlopedApproach(sidewalk, pierOuter, deckY - 0.59, deckY + 0.16, appEnd, yEnd - 0.59, yEnd + 0.16, -hz, -(hz - 2.2));
        addLocalSlopedApproach(sidewalk, pierOuter, deckY - 0.59, deckY + 0.16, appEnd, yEnd - 0.59, yEnd + 0.16, hz - 2.2, hz);
        addLocalSlopedApproach(limestone, pierOuter, 2.2, deckY - 0.55, appEnd, 2.2, yEnd - 0.55, -hz, hz);
      }

      // Timber pile dolphin fenders guarding abutment corners (kept well clear of center channel!)
      addDolphin(side * (halfGap - 0.8), -(hz + 3.2));
      addDolphin(side * (halfGap - 0.8), hz + 3.2);

      // Green channel clearance light on inner pier faces
      const [ge, gy, gz] = ptW(side * (halfGap - 0.1), 4.2, hz + 3.6);
      greenLights.addAxisBox(ge - 0.45, ge + 0.45, gy - 0.45, gy + 0.45, gz - 0.45, gz + 0.45);
      const [ge2, gy2, gz2] = ptW(side * (halfGap - 0.1), 4.2, -(hz + 3.6));
      greenLights.addAxisBox(ge2 - 0.45, ge2 + 0.45, gy2 - 0.45, gy2 + 0.45, gz2 - 0.45, gz2 + 0.45);

      // Beaux-Arts / Art Moderne limestone bridgehouses (4 on LSD & Michigan Ave, 2 elsewhere)
      const houseH = spec.id === 'chi-michigan-ave' || spec.id === 'chi-lakeshore-dr' ? 18.5 : 12.2;
      const houseX = side * (halfGap + 6.5);
      if (spec.bridgehouses === 4) {
        addBridgehouse(houseX, -(hz + 3.4), houseH);
        addBridgehouse(houseX, hz + 3.4, houseH);
      } else {
        addBridgehouse(houseX, side === -1 ? hz + 3.4 : -(hz + 3.4), houseH);
      }

      // Permanently-raised (78 deg OPEN) trunnion bascule leaf:
      // Hinge sits at lx = side * (halfGap + 4.2) inside the abutment pier between bridgehouses.
      // True orthogonal rigid 78 deg rotation:
      //   s >= 0 runs up along leaf, d = 0 is roadway surface, d < 0 is river-facing underside truss,
      //   d > 0 is above roadway away from the river.
      const hingeX = side * (halfGap + 4.2);
      const dirX = -side;
      const leafPt = (s: number, d: number, lz: number): [number, number, number] => [
        hingeX + dirX * cosOpen * s - dirX * sinOpen * d,
        deckY + sinOpen * s + cosOpen * d,
        lz,
      ];

      const addLeafBox = (
        buf: MeshBuf,
        s0: number,
        s1: number,
        d0: number,
        d1: number,
        lz0: number,
        lz1: number,
      ): void => {
        const sa = Math.min(s0, s1);
        const sb = Math.max(s0, s1);
        const da = Math.min(d0, d1);
        const db = Math.max(d0, d1);
        const za = Math.min(lz0, lz1);
        const zb = Math.max(lz0, lz1);
        if (sb - sa < 1e-3 || db - da < 1e-3 || zb - za < 1e-3) return;
        const emit = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) =>
          buf.addQuad(a, b, c, d);
        if (dirX > 0) {
          addHexahedron(
            emit,
            ptW(...leafPt(sa, da, za)),
            ptW(...leafPt(sa, da, zb)),
            ptW(...leafPt(sb, da, zb)),
            ptW(...leafPt(sb, da, za)),
            ptW(...leafPt(sa, db, za)),
            ptW(...leafPt(sa, db, zb)),
            ptW(...leafPt(sb, db, zb)),
            ptW(...leafPt(sb, db, za)),
          );
        } else {
          addHexahedron(
            emit,
            ptW(...leafPt(sa, da, za)),
            ptW(...leafPt(sb, da, za)),
            ptW(...leafPt(sb, da, zb)),
            ptW(...leafPt(sa, da, zb)),
            ptW(...leafPt(sa, db, za)),
            ptW(...leafPt(sb, db, za)),
            ptW(...leafPt(sb, db, zb)),
            ptW(...leafPt(sa, db, zb)),
          );
        }
      };

      // Structural steel deck slab on raised leaf (exact width across lz, zero 90 deg twist)
      addLeafBox(steel, 0, leafLen, -0.55, 0.0, -(hz - 0.5), hz - 0.5);
      // Dark asphalt roadway wearing surface on street-facing (+d) face
      addLeafBox(asphalt, 0.2, leafLen - 0.2, 0.0, 0.14, -(hz - 2.2), hz - 2.2);
      // Raised sidewalks & dark iron side railings along both outer edges
      addLeafBox(sidewalk, 0.2, leafLen - 0.2, 0.0, 0.26, -hz, -(hz - 2.2));
      addLeafBox(sidewalk, 0.2, leafLen - 0.2, 0.0, 0.26, hz - 2.2, hz);
      addLeafBox(darkIron, 0.2, leafLen - 0.2, 0.26, 0.52, -hz, -(hz - 0.16));
      addLeafBox(darkIron, 0.2, leafLen - 0.2, 0.96, 1.25, -hz, -(hz - 0.16));
      addLeafBox(darkIron, 0.2, leafLen - 0.2, 0.26, 0.52, hz - 0.16, hz);
      addLeafBox(darkIron, 0.2, leafLen - 0.2, 0.96, 1.25, hz - 0.16, hz);

      const nPanels = 6;
      // Double-deck secondary slab (lower deck on LSD & Michigan Ave; upper CTA "L" deck on Wells St)
      if (spec.doubleDeck) {
        if (spec.lowerDeckY !== undefined) {
          const secD = -Math.min(4.4, Math.max(3.4, deckY - spec.lowerDeckY));
          addLeafBox(steel, 0, leafLen * 0.96, secD - 0.55, secD, -(hz - 1.2), hz - 1.2);
        } else if (spec.upperDeckY !== undefined) {
          const upperLen = leafLen * 0.96;
          addLeafBox(steel, 0, upperLen, 4.4, 4.95, -(hz - 1.4), hz - 1.4);
          for (let p = 0; p <= nPanels; p++) {
            const ps = (p / nPanels) * upperLen;
            const s0 = Math.max(0, ps - 0.28);
            const s1 = Math.min(upperLen, ps + 0.28);
            addLeafBox(steel, s0, s1, 0.0, 4.4, -(hz - 1.5), -(hz - 2.0));
            addLeafBox(steel, s0, s1, 0.0, 4.4, hz - 2.0, hz - 1.5);
          }
        }
      }

      // Twin tapered steel Pratt deck trusses on river-facing underside (d < 0) + floorbeams + wind bracing
      const trussZs = [-(hz - 0.45), hz - 0.45];
      const depthAt = (s: number) => 4.2 - (s / leafLen) * 2.0; // 4.2 m at trunnion -> 2.2 m at tip

      for (let p = 0; p < nPanels; p++) {
        const sa = (p / nPanels) * leafLen;
        const sb = ((p + 1) / nPanels) * leafLen;
        const da = -depthAt(sa);
        const db = -depthAt(sb);

        for (const tz of trussZs) {
          const topA = leafPt(sa, -0.3, tz);
          const topB = leafPt(sb, -0.3, tz);
          const botA = leafPt(sa, da, tz);
          const botB = leafPt(sb, db, tz);
          addLocalStrut(steel, topA[0], topA[1], tz, topB[0], topB[1], tz, 0.36);
          addLocalStrut(steel, botA[0], botA[1], tz, botB[0], botB[1], tz, 0.42);
          addLocalStrut(steel, topB[0], topB[1], tz, botB[0], botB[1], tz, 0.24);
          if (p % 2 === 0) {
            addLocalStrut(steel, topA[0], topA[1], tz, botB[0], botB[1], tz, 0.20);
          } else {
            addLocalStrut(steel, botA[0], botA[1], tz, topB[0], topB[1], tz, 0.20);
          }
        }
        // Transverse deck floorbeam & underside wind X-bracing
        const fbA = leafPt(sb, -0.45, trussZs[0]!);
        const fbB = leafPt(sb, -0.45, trussZs[1]!);
        addLocalStrut(steel, fbA[0], fbA[1], fbA[2], fbB[0], fbB[1], fbB[2], 0.26);
        const ba0 = leafPt(sa, da, trussZs[0]!);
        const ba1 = leafPt(sa, da, trussZs[1]!);
        const bb0 = leafPt(sb, db, trussZs[0]!);
        const bb1 = leafPt(sb, db, trussZs[1]!);
        addLocalStrut(steel, bb0[0], bb0[1], bb0[2], bb1[0], bb1[1], bb1[2], 0.22);
        addLocalStrut(steel, ba0[0], ba0[1], ba0[2], bb1[0], bb1[1], bb1[2], 0.16);
        addLocalStrut(steel, ba1[0], ba1[1], ba1[2], bb0[0], bb0[1], bb0[2], 0.16);
      }

      // Red warning beacons at both outer top corners of the raised leaf tip
      for (const tz of trussZs) {
        const tip = leafPt(leafLen, 0.2, tz);
        const [re, ry, rz] = ptW(tip[0], tip[1], tip[2]);
        redLights.addAxisBox(re - 0.55, re + 0.55, ry - 0.55, ry + 0.55, rz - 0.55, rz + 0.55);
      }
    }
  }

  // ── 5. Elevated DuSable Lake Shore Drive Expressway Viaduct ──
  const lsdPts = [
    { lat: 41.88610, lon: -87.61408, y: 4.5 },
    { lat: 41.88685, lon: -87.61408, y: 8.8 },
    { lat: 41.88760, lon: -87.61408, y: 12.8 },
    { lat: 41.88802, lon: -87.61408, y: 13.2 },
    // Skip open river gap [41.88802 .. 41.88880] where the raised bascule sits!
    { lat: 41.88880, lon: -87.61411, y: 13.2 },
    { lat: 41.88960, lon: -87.61411, y: 13.0 },
    { lat: 41.89060, lon: -87.61411, y: 10.6 },
    { lat: 41.89140, lon: -87.61411, y: 7.4 },
    { lat: 41.89205, lon: -87.61411, y: 4.5 },
  ];
  const emitLsdSpan = (startIdx: number, endIdx: number): void => {
    for (let i = startIdx; i < endIdx; i++) {
      const a = lsdPts[i]!;
      const b = lsdPts[i + 1]!;
      const [ae, an] = geo.toLocal(a);
      const [be, bn] = geo.toLocal(b);
      const yMid = 0.5 * (a.y + b.y);
      addSlopedSlab(asphalt, ae, an, a.y - 0.55, a.y, be, bn, b.y - 0.55, b.y, 0, 14.0);
      addSlopedSlab(steelSlate, ae, an, a.y - 1.55, a.y - 0.55, be, bn, b.y - 1.55, b.y - 0.55, 0, 14.3);
      // Lower deck girder slab on elevated double-deck spans
      if (Math.min(a.y, b.y) >= 8.5) {
        addSlopedSlab(steelSlate, ae, an, a.y - 6.0, a.y - 5.2, be, bn, b.y - 6.0, b.y - 5.2, 0, 12.2);
      }
      // Center concrete Jersey barrier & outer edge barriers
      addSlopedSlab(sidewalk, ae, an, a.y, a.y + 1.05, be, bn, b.y, b.y + 1.05, 0, 0.55);
      addSlopedSlab(sidewalk, ae, an, a.y, a.y + 1.15, be, bn, b.y, b.y + 1.15, 13.6, 0.45);
      addSlopedSlab(sidewalk, ae, an, a.y, a.y + 1.15, be, bn, b.y, b.y + 1.15, -13.6, 0.45);
      addSlopedLaneStripe(laneMarks, ae, an, a.y + 0.05, be, bn, b.y + 0.05, 6.8, 0.08, RGB_WHITE);
      addSlopedLaneStripe(laneMarks, ae, an, a.y + 0.05, be, bn, b.y + 0.05, -6.8, 0.08, RGB_WHITE);

      // Paired concrete viaduct support columns (skip river & Ogden Slip)
      const colLat = 0.5 * (a.lat + b.lat);
      const overOgdenSlip = colLat > 41.89015 && colLat < 41.89055;
      if (!overOgdenSlip && i !== startIdx && i !== endIdx - 1) {
        const ce = 0.5 * (ae + be);
        const cn = 0.5 * (an + bn);
        for (const off of [-9.5, 9.5]) {
          darkIron.addCylinder(ce + off, -cn, -2.0, yMid - 1.5, 1.05, 0.95, 8);
        }
      }
      addLampPost(darkIron, warmGlow, ae, a.y + 1.05, an, 6.2);
    }
  };
  emitLsdSpan(0, 3); // South viaduct approach
  emitLsdSpan(4, 8); // North viaduct over Ogden Slip

  // ── 6. Assemble merged meshes (16 draw calls total) ──
  addPart(
    group,
    graniteWall,
    createWeatheredConcreteMaterial({
      color: '#63676a',
      variant: 'marine',
      roughness: 0.90,
      waterlineY: CHICAGO_RIVER_POOL_M,
      weathering: 1.05,
    }),
  );
  addPart(
    group,
    limestone,
    createLimestoneMasonryMaterial({
      color: '#c8c1b1',
      roughness: 0.84,
      waterlineY: CHICAGO_RIVER_POOL_M,
      sootAmount: 0.78,
    }),
  );
  addPart(group, riverwalkPaver, createRiverwalkPaverMaterial({ color: '#9c9689', roughness: 0.84 }));
  addPart(
    group,
    timberDeck,
    createMarineTimberMaterial({
      color: '#6b4f36',
      roughness: 0.88,
      waterlineY: CHICAGO_RIVER_POOL_M,
    }),
  );
  addPart(group, asphalt, createWeatheredAsphaltMaterial({ color: '#34383d', roughness: 0.90 }));
  addPart(
    group,
    sidewalk,
    createWeatheredConcreteMaterial({
      color: '#b8b6ae',
      variant: 'sidewalk',
      roughness: 0.86,
      weathering: 0.85,
    }),
  );
  const laneMesh = laneMarks.toMesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));
  if (laneMesh) group.add(laneMesh);
  addPart(
    group,
    darkIron,
    createWeatheredBridgeSteelMaterial({
      color: '#262b30',
      roughness: 0.62,
      metalness: 0.40,
      rustAmount: 0.45,
      chipAmount: 0.40,
      primerColor: '#5c5347',
      waterlineY: CHICAGO_RIVER_POOL_M,
    }),
  );
  addPart(group, copperRoof, createPatinaCopperMaterial({ color: '#56786b', roughness: 0.56, metalness: 0.34 }));
  const treeMesh = trees.toMesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
  if (treeMesh) group.add(treeMesh);
  addPart(
    group,
    steelSlate,
    createWeatheredBridgeSteelMaterial({
      color: '#4d5e6c',
      roughness: 0.58,
      metalness: 0.36,
      rustAmount: 0.72,
      chipAmount: 0.68,
      primerColor: '#9c8b70',
      waterlineY: CHICAGO_RIVER_POOL_M,
    }),
  );
  addPart(
    group,
    steelRed,
    createWeatheredBridgeSteelMaterial({
      color: '#6b3932',
      roughness: 0.60,
      metalness: 0.34,
      rustAmount: 0.76,
      chipAmount: 0.72,
      primerColor: '#a89274',
      waterlineY: CHICAGO_RIVER_POOL_M,
    }),
  );
  addPart(
    group,
    steelGreen,
    createWeatheredBridgeSteelMaterial({
      color: '#475c55',
      roughness: 0.60,
      metalness: 0.34,
      rustAmount: 0.74,
      chipAmount: 0.70,
      primerColor: '#99896c',
      waterlineY: CHICAGO_RIVER_POOL_M,
    }),
  );
  addPart(group, warmGlow, createWarmGlowMaterial(nightFactorUniform));
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  addPart(group, greenLights, new THREE.MeshBasicMaterial({ color: '#44ff77' }));

  return group;
}
