// Procedural Great Lakes recreational boat archetypes (8 distinct hulls) shared between
// instanced moored marina populations and live weather-gated recreational NPC vessels.
// Orientation matches VesselMesh.ts: bow toward -Z, stern toward +Z, starboard toward +X, waterline y = 0.

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';
import { NavLightRig, createStandardNavLightDefs } from './NavLights';

export type RecreationalBoatArchetypeId =
  | 'rec-sloop'
  | 'rec-ketch'
  | 'rec-cruiser'
  | 'rec-yacht'
  | 'rec-trawler'
  | 'rec-runabout'
  | 'rec-fishing'
  | 'rec-pontoon';

export interface RecreationalBoatSpec {
  id: RecreationalBoatArchetypeId;
  label: string;
  length: number;
  beam: number;
  draft: number;
  freeboard: number;
  mastHeight: number;
  spawnWeight: number;
  isSailboat: boolean;
  hullPalette: readonly string[];
}

export const RECREATIONAL_BOAT_ARCHETYPES: readonly RecreationalBoatArchetypeId[] = [
  'rec-sloop',
  'rec-ketch',
  'rec-cruiser',
  'rec-yacht',
  'rec-trawler',
  'rec-runabout',
  'rec-fishing',
  'rec-pontoon',
];

export const RECREATIONAL_BOAT_SPECS: Record<RecreationalBoatArchetypeId, RecreationalBoatSpec> = {
  'rec-sloop': {
    id: 'rec-sloop',
    label: '34ft Great Lakes Sloop',
    length: 10.4,
    beam: 3.35,
    draft: 1.65,
    freeboard: 1.15,
    mastHeight: 13.8,
    spawnWeight: 1.45,
    isSailboat: true,
    hullPalette: ['#f2f4f5', '#213a5c', '#264b42', '#7a252a', '#2c4f6b', '#d9d4c7'],
  },
  'rec-ketch': {
    id: 'rec-ketch',
    label: '44ft Cruising Ketch',
    length: 13.4,
    beam: 4.0,
    draft: 1.85,
    freeboard: 1.35,
    mastHeight: 15.5,
    spawnWeight: 0.75,
    isSailboat: true,
    hullPalette: ['#1c3048', '#f0eee6', '#28473c', '#5e2228', '#35495e'],
  },
  'rec-cruiser': {
    id: 'rec-cruiser',
    label: '36ft Express Cruiser',
    length: 11.0,
    beam: 3.55,
    draft: 0.95,
    freeboard: 1.45,
    mastHeight: 3.7,
    spawnWeight: 1.35,
    isSailboat: false,
    hullPalette: ['#f2f4f7', '#1e3554', '#2e3740', '#8d2b2e', '#2f5f73', '#d4d8dc'],
  },
  'rec-yacht': {
    id: 'rec-yacht',
    label: '48ft Flybridge Yacht',
    length: 14.6,
    beam: 4.5,
    draft: 1.25,
    freeboard: 1.85,
    mastHeight: 5.5,
    spawnWeight: 0.7,
    isSailboat: false,
    hullPalette: ['#f4f5f6', '#e9edf0', '#20364f', '#3b4856', '#d8d5cc'],
  },
  'rec-trawler': {
    id: 'rec-trawler',
    label: '38ft Great Lakes Trawler',
    length: 11.6,
    beam: 3.9,
    draft: 1.15,
    freeboard: 1.55,
    mastHeight: 5.4,
    spawnWeight: 0.9,
    isSailboat: false,
    hullPalette: ['#23405c', '#f0eee8', '#2f5448', '#7d2e29', '#4a555e', '#d6b879'],
  },
  'rec-runabout': {
    id: 'rec-runabout',
    label: '24ft Mahogany Runabout',
    length: 7.3,
    beam: 2.4,
    draft: 0.65,
    freeboard: 0.85,
    mastHeight: 1.65,
    spawnWeight: 1.05,
    isSailboat: false,
    hullPalette: ['#8c4420', '#733318', '#9e5028', '#682e18', '#a15a30'],
  },
  'rec-fishing': {
    id: 'rec-fishing',
    label: '26ft Center Console',
    length: 7.9,
    beam: 2.65,
    draft: 0.6,
    freeboard: 0.95,
    mastHeight: 2.95,
    spawnWeight: 1.25,
    isSailboat: false,
    hullPalette: ['#e8edf0', '#7aa4bf', '#3a6670', '#c2d3d8', '#2f485c', '#d9a441'],
  },
  'rec-pontoon': {
    id: 'rec-pontoon',
    label: '24ft Pontoon Boat',
    length: 7.3,
    beam: 2.55,
    draft: 0.45,
    freeboard: 0.95,
    mastHeight: 2.55,
    spawnWeight: 1.15,
    isSailboat: false,
    hullPalette: ['#274666', '#8a2b2b', '#2c5442', '#353c45', '#b59c72', '#4c6f82'],
  },
};

export function isRecreationalVesselStyle(style: string): style is RecreationalBoatArchetypeId {
  return Object.prototype.hasOwnProperty.call(RECREATIONAL_BOAT_SPECS, style);
}

type Vec3 = [number, number, number];
type RGB = [number, number, number];

function hexToLinearRgb(hex: string): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

const WHITE_ACCENT: RGB = hexToLinearRgb('#f6f7f8');
const SOFT_ACCENT: RGB = hexToLinearRgb('#e4e7ea');
const GELCOAT: RGB = hexToLinearRgb('#eff2f4');
const DECK_NONSKID: RGB = hexToLinearRgb('#dce0e2');
const BOTTOM_DARK: RGB = hexToLinearRgb('#22272d');
const BOTTOM_RED: RGB = hexToLinearRgb('#6b2824');
const GLASS_DARK: RGB = hexToLinearRgb('#14202b');
const ALUMINUM: RGB = hexToLinearRgb('#b8c1c8');
const CHROME: RGB = hexToLinearRgb('#cfd6dc');
const TEAK: RGB = hexToLinearRgb('#8f6239');
const MAHOGANY: RGB = hexToLinearRgb('#6e3216');
const LEATHER_TAN: RGB = hexToLinearRgb('#b58958');
const CANVAS_CREAM: RGB = hexToLinearRgb('#e8e2d0');
const SAIL_CLOTH: RGB = hexToLinearRgb('#f2ede0');
const ENGINE_DARK: RGB = hexToLinearRgb('#1f2328');
const SEAT_WHITE: RGB = hexToLinearRgb('#e5e3dc');

class PartBuilder {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly col: number[] = [];

  get triangleCount(): number {
    return this.pos.length / 9;
  }

  addTri(a: Vec3, b: Vec3, c: Vec3, color: RGB): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-7) return;
    nx /= len;
    ny /= len;
    nz /= len;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
  }

  addOrientedTri(a: Vec3, b: Vec3, c: Vec3, hint: Vec3, color: RGB): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] >= 0) {
      this.addTri(a, b, c, color);
    } else {
      this.addTri(a, c, b, color);
    }
  }

  addOrientedQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, hint: Vec3, color: RGB): void {
    this.addOrientedTri(a, b, c, hint, color);
    this.addOrientedTri(a, c, d, hint, color);
  }

  addBox(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: RGB): void {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const x0 = cx - hx;
    const x1 = cx + hx;
    const y0 = cy - hy;
    const y1 = cy + hy;
    const z0 = cz - hz;
    const z1 = cz + hz;
    this.addOrientedQuad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], color);
    this.addOrientedQuad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], color);
    this.addOrientedQuad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], color);
    this.addOrientedQuad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], color);
    this.addOrientedQuad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], color);
    this.addOrientedQuad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], color);
  }

  /** Adds a tapered/sheared cabin box: bottom rectangle (wb0, zb0..zb1) at y0, top rectangle (wt0, zt0..zt1) at y1. */
  addTaperedCabin(
    wb: number,
    zb0: number,
    zb1: number,
    y0: number,
    wt: number,
    zt0: number,
    zt1: number,
    y1: number,
    color: RGB,
    roofColor: RGB = color,
  ): void {
    const bfl: Vec3 = [-wb, y0, zb0];
    const bfr: Vec3 = [wb, y0, zb0];
    const bar: Vec3 = [wb, y0, zb1];
    const bal: Vec3 = [-wb, y0, zb1];
    const tfl: Vec3 = [-wt, y1, zt0];
    const tfr: Vec3 = [wt, y1, zt0];
    const tar: Vec3 = [wt, y1, zt1];
    const tal: Vec3 = [-wt, y1, zt1];
    this.addOrientedQuad(bfl, bfr, tfr, tfl, [0, 0.35, -1], color);
    this.addOrientedQuad(bar, bal, tal, tar, [0, 0.2, 1], color);
    this.addOrientedQuad(bfr, bar, tar, tfr, [1, 0.2, 0], color);
    this.addOrientedQuad(bal, bfl, tfl, tal, [-1, 0.2, 0], color);
    this.addOrientedQuad(tfl, tfr, tar, tal, [0, 1, 0], roofColor);
  }

  addCylinder(
    p0: Vec3,
    p1: Vec3,
    r0: number,
    r1: number,
    segs: number,
    color: RGB,
    capEnds = true,
  ): void {
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return;
    const ax = dx / len;
    const ay = dy / len;
    const az = dz / len;
    // Orthogonal basis (u, v) perpendicular to axis (ax, ay, az)
    let ux: number;
    let uy: number;
    let uz: number;
    if (Math.abs(ay) < 0.9) {
      ux = az;
      uy = 0;
      uz = -ax;
    } else {
      ux = 1;
      uy = 0;
      uz = 0;
    }
    const uLen = Math.hypot(ux, uy, uz);
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    const vx = ay * uz - az * uy;
    const vy = az * ux - ax * uz;
    const vz = ax * uy - ay * ux;

    const ring0: Vec3[] = [];
    const ring1: Vec3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i * Math.PI * 2) / segs;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = ux * ca + vx * sa;
      const ry = uy * ca + vy * sa;
      const rz = uz * ca + vz * sa;
      ring0.push([p0[0] + rx * r0, p0[1] + ry * r0, p0[2] + rz * r0]);
      ring1.push([p1[0] + rx * r1, p1[1] + ry * r1, p1[2] + rz * r1]);
    }
    const mid: Vec3 = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1]), 0.5 * (p0[2] + p1[2])];
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const a0 = ring0[i]!;
      const b0 = ring0[j]!;
      const b1 = ring1[j]!;
      const a1 = ring1[i]!;
      const hint: Vec3 = [
        0.25 * (a0[0] + b0[0] + b1[0] + a1[0]) - mid[0],
        0.25 * (a0[1] + b0[1] + b1[1] + a1[1]) - mid[1],
        0.25 * (a0[2] + b0[2] + b1[2] + a1[2]) - mid[2],
      ];
      this.addOrientedQuad(a0, b0, b1, a1, hint, color);
      if (capEnds && r0 > 1e-4) {
        this.addOrientedTri(p0, b0, a0, [-ax, -ay, -az], color);
      }
      if (capEnds && r1 > 1e-4) {
        this.addOrientedTri(p1, a1, b1, [ax, ay, az], color);
      }
    }
  }

  /** Adds a thin double-sided cambered sail triangle mesh so FrontSide culling always renders cleanly. */
  addCamberedSail(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    camberX: number,
    stepsU: number,
    color: RGB,
  ): void {
    const thick = 0.018;
    const gridPos = (u: number, v: number): Vec3 => {
      // Barycentric interpolation across (p0 -> p1 luff, p2 clew)
      const w0 = 1 - u - v;
      const bell = Math.sin(Math.min(1, u + v) * Math.PI) * Math.sin((v / Math.max(0.05, u + v)) * Math.PI);
      const offX = camberX * bell * (1 - 0.15 * w0);
      return [
        p0[0] * w0 + p1[0] * u + p2[0] * v + offX,
        p0[1] * w0 + p1[1] * u + p2[1] * v,
        p0[2] * w0 + p1[2] * u + p2[2] * v,
      ];
    };
    const emitSide = (sign: number): void => {
      const hint: Vec3 = [sign, 0, 0];
      for (let i = 0; i < stepsU; i++) {
        for (let j = 0; j < stepsU - i; j++) {
          const u0 = i / stepsU;
          const v0 = j / stepsU;
          const u1 = (i + 1) / stepsU;
          const v1 = (j + 1) / stepsU;
          const a = gridPos(u0, v0);
          const b = gridPos(u1, v0);
          const c = gridPos(u0, v1);
          a[0] += sign * thick;
          b[0] += sign * thick;
          c[0] += sign * thick;
          this.addOrientedTri(a, b, c, hint, color);
          if (i + j + 1 < stepsU) {
            const d = gridPos(u1, v1);
            d[0] += sign * thick;
            this.addOrientedTri(b, d, c, hint, color);
          }
        }
      }
    };
    emitSide(1);
    emitSide(-1);
  }

  toBufferGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

interface HullStation {
  z: number; // -L/2 (bow) .. +L/2 (stern)
  halfBeamDeck: number;
  halfBeamWl: number;
  halfBeamChine: number;
  yDeck: number;
  yChine: number;
  yKeel: number;
}

function addLoftedHull(
  accent: PartBuilder,
  trim: PartBuilder,
  stations: readonly HullStation[],
  deckColor: RGB,
  bottomColor: RGB,
  closeStern: boolean,
  accentDeck = false,
): void {
  const n = stations.length;
  for (let i = 0; i < n - 1; i++) {
    const s0 = stations[i]!;
    const s1 = stations[i + 1]!;
    const yWl = 0.04;
    const zMid = 0.5 * (s0.z + s1.z);

    for (const side of [1, -1] as const) {
      // Bottom: keel -> chine
      const k0: Vec3 = [0, s0.yKeel, s0.z];
      const k1: Vec3 = [0, s1.yKeel, s1.z];
      const c0: Vec3 = [side * s0.halfBeamChine, s0.yChine, s0.z];
      const c1: Vec3 = [side * s1.halfBeamChine, s1.yChine, s1.z];
      trim.addOrientedQuad(k0, k1, c1, c0, [side * 0.65, -0.75, 0], bottomColor);

      // Lower topsides / waterline band: chine -> wl
      const w0: Vec3 = [side * s0.halfBeamWl, yWl, s0.z];
      const w1: Vec3 = [side * s1.halfBeamWl, yWl, s1.z];
      trim.addOrientedQuad(c0, c1, w1, w0, [side, -0.15, 0], bottomColor);

      // Upper hull topsides (accent-tinted): wl -> sheer
      const d0: Vec3 = [side * s0.halfBeamDeck, s0.yDeck, s0.z];
      const d1: Vec3 = [side * s1.halfBeamDeck, s1.yDeck, s1.z];
      const dz = s1.z - s0.z;
      const dx = side * (s1.halfBeamDeck - s0.halfBeamDeck);
      const bowHintZ = dz > 0 ? -Math.abs(dx) / Math.max(dz, 0.2) : 0;
      accent.addOrientedQuad(w0, w1, d1, d0, [side, 0.08, bowHintZ * 0.45], WHITE_ACCENT);
    }

    // Main deck across beam
    const dl0: Vec3 = [-s0.halfBeamDeck, s0.yDeck, s0.z];
    const dr0: Vec3 = [s0.halfBeamDeck, s0.yDeck, s0.z];
    const dr1: Vec3 = [s1.halfBeamDeck, s1.yDeck, s1.z];
    const dl1: Vec3 = [-s1.halfBeamDeck, s1.yDeck, s1.z];
    const deckTarget = accentDeck ? accent : trim;
    deckTarget.addOrientedQuad(dl0, dr0, dr1, dl1, [0, 1, 0], deckColor);
    void zMid;
  }

  // Close bow stem subtly if needed
  const bow = stations[0]!;
  if (bow.halfBeamDeck > 0.03) {
    trim.addOrientedQuad(
      [-bow.halfBeamDeck, bow.yDeck, bow.z],
      [bow.halfBeamDeck, bow.yDeck, bow.z],
      [bow.halfBeamChine, bow.yChine, bow.z],
      [-bow.halfBeamChine, bow.yChine, bow.z],
      [0, 0, -1],
      bottomColor,
    );
  }

  if (closeStern) {
    const st = stations[n - 1]!;
    const yWl = 0.04;
    accent.addOrientedQuad(
      [-st.halfBeamDeck, st.yDeck, st.z],
      [st.halfBeamDeck, st.yDeck, st.z],
      [st.halfBeamWl, yWl, st.z],
      [-st.halfBeamWl, yWl, st.z],
      [0, 0, 1],
      WHITE_ACCENT,
    );
    trim.addOrientedQuad(
      [-st.halfBeamWl, yWl, st.z],
      [st.halfBeamWl, yWl, st.z],
      [st.halfBeamChine, st.yChine, st.z],
      [-st.halfBeamChine, st.yChine, st.z],
      [0, 0, 1],
      bottomColor,
    );
    trim.addOrientedTri(
      [-st.halfBeamChine, st.yChine, st.z],
      [st.halfBeamChine, st.yChine, st.z],
      [0, st.yKeel, st.z],
      [0, -0.1, 1],
      bottomColor,
    );
  }
}

function makeStandardHullStations(
  L: number,
  B: number,
  draft: number,
  freeboard: number,
  opts: {
    sternWidthFrac: number;
    maxBeamFrac: number;
    sheerBowBoost: number;
    chineDepthFrac: number;
    bowFullness: number;
  },
): HullStation[] {
  const hb = B * 0.5;
  const fracs = [0, 0.09, 0.22, 0.42, 0.65, 0.85, 1.0];
  return fracs.map((f) => {
    // f=0 bow (-L/2), f=1 stern (+L/2)
    let wFrac: number;
    if (f <= opts.maxBeamFrac) {
      const t = f / Math.max(0.1, opts.maxBeamFrac);
      wFrac = Math.pow(Math.sin(t * Math.PI * 0.5), opts.bowFullness);
    } else {
      const t = (f - opts.maxBeamFrac) / Math.max(0.1, 1 - opts.maxBeamFrac);
      wFrac = 1 - (1 - opts.sternWidthFrac) * (t * t);
    }
    const sheer = freeboard + opts.sheerBowBoost * Math.pow(1 - f, 2.2);
    const z = -L * 0.5 + L * f;
    return {
      z,
      halfBeamDeck: Math.max(0.02, hb * wFrac),
      halfBeamWl: Math.max(0.015, hb * wFrac * (0.86 + 0.08 * f)),
      halfBeamChine: Math.max(0.01, hb * wFrac * (0.62 + 0.14 * f)),
      yDeck: sheer,
      yChine: -draft * opts.chineDepthFrac * (0.55 + 0.45 * Math.sin(Math.min(1, f * 1.15) * Math.PI * 0.5)),
      yKeel: -draft * (f < 0.08 ? 0.25 : f < 0.22 ? 0.68 : 0.92),
    };
  });
}

function buildSloop(accent: PartBuilder, trim: PartBuilder, sails: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-sloop'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.42, spec.freeboard, {
    sternWidthFrac: 0.72,
    maxBeamFrac: 0.54,
    sheerBowBoost: 0.24,
    chineDepthFrac: 0.42,
    bowFullness: 0.78,
  });
  addLoftedHull(accent, trim, stations, GELCOAT, BOTTOM_RED, true);

  // Fin keel + rudder underwater
  trim.addBox(0, -1.02, 0.35, 0.18, 1.18, 1.55, BOTTOM_DARK);
  trim.addBox(0, -0.78, 4.1, 0.11, 0.95, 0.42, BOTTOM_DARK);

  // Cabin coachroof + side portlights + cockpit coaming
  trim.addTaperedCabin(1.18, -2.5, 1.5, 1.08, 0.92, -1.7, 1.35, 1.72, GELCOAT, GELCOAT);
  trim.addBox(0, 1.52, -0.15, 1.94, 0.22, 2.35, GLASS_DARK);
  trim.addBox(0, 1.76, -1.05, 0.58, 0.08, 0.58, GLASS_DARK);
  // Cockpit dark well & teak benches
  trim.addBox(0, 1.13, 2.95, 1.48, 0.12, 2.45, DECK_NONSKID);
  trim.addBox(-0.62, 1.24, 2.95, 0.34, 0.2, 2.2, TEAK);
  trim.addBox(0.62, 1.24, 2.95, 0.34, 0.2, 2.2, TEAK);
  trim.addCylinder([0, 1.22, 3.65], [0, 1.78, 3.65], 0.08, 0.06, 6, GELCOAT);

  // Aluminum mast, spreaders, boom & furled boom cover (accent tinted)
  trim.addCylinder([0, 1.65, -0.72], [0, spec.mastHeight, -0.62], 0.085, 0.052, 8, ALUMINUM);
  trim.addCylinder([-1.15, 8.2, -0.66], [1.15, 8.2, -0.66], 0.03, 0.03, 6, ALUMINUM);
  trim.addCylinder([-0.75, 11.4, -0.63], [0.75, 11.4, -0.63], 0.025, 0.025, 6, ALUMINUM);
  trim.addCylinder([0, 2.65, -0.66], [0, 2.65, 3.55], 0.06, 0.05, 6, ALUMINUM);
  accent.addCylinder([0, 2.74, -0.45], [0, 2.74, 3.35], 0.15, 0.11, 6, SOFT_ACCENT);

  // Underway billowing mainsail + jib
  sails.addCamberedSail([0, 2.8, -0.65], [0, spec.mastHeight - 0.35, -0.62], [0, 2.85, 3.45], 0.42, 6, SAIL_CLOTH);
  sails.addCamberedSail([0, 1.55, -5.0], [0, spec.mastHeight - 0.85, -0.64], [0.22, 2.35, 0.7], 0.52, 6, SAIL_CLOTH);
}

function buildKetch(accent: PartBuilder, trim: PartBuilder, sails: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-ketch'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.42, spec.freeboard, {
    sternWidthFrac: 0.64,
    maxBeamFrac: 0.52,
    sheerBowBoost: 0.34,
    chineDepthFrac: 0.44,
    bowFullness: 0.82,
  });
  addLoftedHull(accent, trim, stations, TEAK, BOTTOM_RED, true);

  trim.addBox(0, -1.12, 0.4, 0.22, 1.38, 2.75, BOTTOM_DARK);
  trim.addBox(0, -0.82, 4.95, 0.12, 1.05, 0.55, BOTTOM_DARK);
  // Bowsprit
  trim.addCylinder([0, 1.62, -6.2], [0, 1.88, -7.85], 0.075, 0.05, 6, TEAK);

  // Raised doghouse saloon + pilothouse windows
  trim.addTaperedCabin(1.42, -3.5, 1.6, 1.25, 1.15, -2.5, 1.45, 2.08, GELCOAT, GELCOAT);
  trim.addBox(0, 1.82, -0.25, 2.42, 0.28, 2.95, GLASS_DARK);
  trim.addTaperedCabin(1.18, 1.2, 2.9, 1.35, 0.96, 1.45, 2.55, 2.22, GELCOAT, GELCOAT);
  trim.addBox(0, 1.98, 2.0, 2.02, 0.34, 1.05, GLASS_DARK);
  // Aft deck & mizzen cockpit
  trim.addBox(0, 1.44, 4.45, 1.85, 0.16, 2.6, TEAK);

  // Main mast + mizzen mast + booms + furled covers
  trim.addCylinder([0, 1.95, -1.65], [0, spec.mastHeight, -1.52], 0.095, 0.058, 8, ALUMINUM);
  trim.addCylinder([-1.35, 9.4, -1.56], [1.35, 9.4, -1.56], 0.032, 0.032, 6, ALUMINUM);
  trim.addCylinder([0, 3.05, -1.58], [0, 3.05, 3.05], 0.068, 0.055, 6, ALUMINUM);
  accent.addCylinder([0, 3.16, -1.35], [0, 3.16, 2.9], 0.17, 0.13, 6, SOFT_ACCENT);

  trim.addCylinder([0, 1.45, 3.65], [0, 10.2, 3.75], 0.072, 0.045, 8, ALUMINUM);
  trim.addCylinder([0, 2.65, 3.7], [0, 2.65, 6.45], 0.05, 0.04, 6, ALUMINUM);
  accent.addCylinder([0, 2.75, 3.85], [0, 2.75, 6.3], 0.13, 0.1, 6, SOFT_ACCENT);

  // Underway sails: jib, mainsail, mizzen
  sails.addCamberedSail([0, 1.85, -7.7], [0, spec.mastHeight - 0.9, -1.55], [0.25, 2.55, 0.2], 0.58, 6, SAIL_CLOTH);
  sails.addCamberedSail([0, 3.2, -1.58], [0, spec.mastHeight - 0.4, -1.52], [0, 3.25, 2.95], 0.48, 6, SAIL_CLOTH);
  sails.addCamberedSail([0, 2.8, 3.7], [0, 9.85, 3.75], [0, 2.85, 6.35], 0.34, 5, SAIL_CLOTH);
}

function buildCruiser(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-cruiser'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.72, spec.freeboard, {
    sternWidthFrac: 0.88,
    maxBeamFrac: 0.56,
    sheerBowBoost: 0.26,
    chineDepthFrac: 0.65,
    bowFullness: 0.84,
  });
  addLoftedHull(accent, trim, stations, GELCOAT, BOTTOM_DARK, true);

  // Extended aft swim platform
  trim.addBox(0, 0.22, spec.length * 0.5 + 0.35, spec.beam * 0.78, 0.14, 0.85, TEAK);
  // Sleek forward deck cabin + hatch + wrap-around dark windshield
  trim.addTaperedCabin(1.42, -3.5, 0.8, 1.38, 1.16, -2.5, 0.55, 2.02, GELCOAT, GELCOAT);
  trim.addBox(0, 2.05, -1.85, 0.65, 0.08, 0.65, GLASS_DARK);
  trim.addTaperedCabin(1.45, -0.35, 1.25, 1.82, 1.25, 0.25, 1.15, 2.42, GLASS_DARK, GLASS_DARK);
  // Open aft cockpit lounge
  trim.addBox(0, 1.48, 3.05, 2.45, 0.18, 2.95, DECK_NONSKID);
  trim.addBox(-1.05, 1.66, 3.25, 0.48, 0.36, 2.1, SEAT_WHITE);
  trim.addBox(1.05, 1.66, 3.25, 0.48, 0.36, 2.1, SEAT_WHITE);
  trim.addBox(0, 1.68, 4.45, 2.35, 0.4, 0.52, SEAT_WHITE);
  // Swept fiberglass radar arch + radar dome
  trim.addCylinder([-1.32, 1.65, 2.1], [-0.95, 3.45, 1.45], 0.11, 0.085, 6, GELCOAT);
  trim.addCylinder([1.32, 1.65, 2.1], [0.95, 3.45, 1.45], 0.11, 0.085, 6, GELCOAT);
  trim.addBox(0, 3.45, 1.45, 2.05, 0.16, 0.38, GELCOAT);
  trim.addCylinder([0, 3.55, 1.45], [0, 3.74, 1.45], 0.28, 0.26, 8, GELCOAT);
  // Accent bimini cover
  accent.addBox(0, 3.38, 2.55, 2.25, 0.08, 1.85, SOFT_ACCENT);
}

function buildYacht(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-yacht'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.72, spec.freeboard, {
    sternWidthFrac: 0.9,
    maxBeamFrac: 0.58,
    sheerBowBoost: 0.38,
    chineDepthFrac: 0.65,
    bowFullness: 0.86,
  });
  addLoftedHull(accent, trim, stations, GELCOAT, BOTTOM_DARK, true);

  trim.addBox(0, 0.26, spec.length * 0.5 + 0.45, spec.beam * 0.82, 0.16, 1.0, TEAK);
  // Hull side accent windows
  trim.addBox(0, 1.02, -0.5, spec.beam * 0.88, 0.32, 3.2, GLASS_DARK);
  // Full-beam main salon deckhouse
  trim.addTaperedCabin(1.88, -3.5, 4.9, 1.72, 1.62, -2.1, 4.6, 3.25, GELCOAT, GELCOAT);
  trim.addBox(0, 2.58, 1.25, 3.68, 0.68, 6.2, GLASS_DARK);
  trim.addBox(0, 2.58, -2.4, 2.65, 0.62, 0.55, GLASS_DARK);
  // Flybridge superstructure + helm + radar arch + bimini top
  trim.addTaperedCabin(1.38, -0.5, 4.0, 3.25, 1.28, -0.1, 3.8, 3.92, GELCOAT, DECK_NONSKID);
  trim.addBox(0, 4.02, 0.25, 2.15, 0.35, 0.65, GLASS_DARK);
  trim.addBox(0, 4.18, 2.55, 2.25, 0.34, 1.45, SEAT_WHITE);
  // Hardtop/bimini & radar dome
  trim.addCylinder([-1.15, 3.85, 3.25], [-1.02, 5.15, 2.85], 0.09, 0.075, 6, GELCOAT);
  trim.addCylinder([1.15, 3.85, 3.25], [1.02, 5.15, 2.85], 0.09, 0.075, 6, GELCOAT);
  trim.addCylinder([-1.1, 3.85, 0.55], [-1.0, 5.15, 0.55], 0.045, 0.045, 6, ALUMINUM);
  trim.addCylinder([1.1, 3.85, 0.55], [1.0, 5.15, 0.55], 0.045, 0.045, 6, ALUMINUM);
  accent.addBox(0, 5.15, 1.85, 2.45, 0.12, 3.2, WHITE_ACCENT);
  trim.addCylinder([0, 5.26, 2.15], [0, 5.52, 2.15], 0.36, 0.33, 8, GELCOAT);
}

function buildTrawler(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-trawler'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.72, spec.freeboard, {
    sternWidthFrac: 0.86,
    maxBeamFrac: 0.48,
    sheerBowBoost: 0.35,
    chineDepthFrac: 0.62,
    bowFullness: 0.65,
  });
  addLoftedHull(accent, trim, stations, DECK_NONSKID, BOTTOM_RED, true);

  trim.addBox(0, 0.25, spec.length * 0.5 + 0.3, spec.beam * 0.72, 0.14, 0.72, TEAK);
  // Lower cabin trunk + raised boxy pilothouse with forward-raked windshield
  trim.addTaperedCabin(1.52, -3.3, 4.1, 1.48, 1.42, -3.0, 3.9, 2.65, GELCOAT, GELCOAT);
  trim.addBox(0, 2.18, 0.85, 2.98, 0.56, 4.35, GLASS_DARK);
  trim.addTaperedCabin(1.38, -2.4, 0.6, 2.65, 1.32, -2.75, 0.5, 3.98, GELCOAT, GELCOAT);
  // Signature forward-raked trawler pilothouse glazing
  trim.addBox(0, 3.38, -2.56, 2.52, 0.66, 0.26, GLASS_DARK);
  trim.addBox(0, 3.38, -1.05, 2.74, 0.62, 2.35, GLASS_DARK);
  // Upper boat deck + stubby mast & boom + white tender dinghy
  trim.addBox(0, 2.78, 2.25, 2.15, 0.42, 2.45, GELCOAT);
  trim.addBox(0, 3.04, 2.25, 1.1, 0.35, 2.2, SEAT_WHITE);
  trim.addCylinder([0, 3.95, -0.35], [0, spec.mastHeight, -0.2], 0.085, 0.055, 6, GELCOAT);
  trim.addCylinder([-0.95, 4.95, -0.25], [0.95, 4.95, -0.25], 0.032, 0.032, 6, ALUMINUM);
  trim.addCylinder([0, 4.35, -0.28], [0, 4.45, 2.55], 0.05, 0.04, 6, GELCOAT);
}

function buildRunabout(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-runabout'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.72, spec.freeboard, {
    sternWidthFrac: 0.76,
    maxBeamFrac: 0.5,
    sheerBowBoost: 0.16,
    chineDepthFrac: 0.62,
    bowFullness: 0.85,
  });
  // Iconic varnished mahogany topsides and foredeck (accent tinted with warm mahogany palette)
  addLoftedHull(accent, trim, stations, MAHOGANY, BOTTOM_RED, true, true);

  // Dual open leather cockpits carved visually onto the mahogany deck
  trim.addBox(0, 0.88, 0.55, 1.65, 0.12, 1.25, ENGINE_DARK);
  trim.addBox(0, 0.94, 0.92, 1.55, 0.3, 0.42, LEATHER_TAN);
  trim.addBox(0, 0.88, 2.05, 1.58, 0.12, 1.05, ENGINE_DARK);
  trim.addBox(0, 0.94, 2.38, 1.48, 0.28, 0.38, LEATHER_TAN);

  // Split-V chrome-framed windshield
  trim.addTaperedCabin(0.92, -0.35, 0.28, 0.92, 0.78, -0.05, 0.42, 1.46, GLASS_DARK, GLASS_DARK);
  trim.addCylinder([0, 1.02, -3.55], [0, 0.98, -0.4], 0.025, 0.025, 6, CHROME);
  trim.addCylinder([-0.92, 0.92, -0.35], [-0.78, 1.46, -0.05], 0.03, 0.03, 6, CHROME);
  trim.addCylinder([0.92, 0.92, -0.35], [0.78, 1.46, -0.05], 0.03, 0.03, 6, CHROME);
  trim.addCylinder([0, 1.0, -0.48], [0, 1.48, -0.06], 0.028, 0.028, 6, CHROME);
  trim.addCylinder([0, 0.86, 3.35], [0, 1.55, 3.35], 0.025, 0.025, 6, CHROME);
}

function buildFishing(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-fishing'];
  const stations = makeStandardHullStations(spec.length, spec.beam, spec.draft * 0.72, spec.freeboard, {
    sternWidthFrac: 0.9,
    maxBeamFrac: 0.56,
    sheerBowBoost: 0.24,
    chineDepthFrac: 0.65,
    bowFullness: 0.74,
  });
  addLoftedHull(accent, trim, stations, DECK_NONSKID, BOTTOM_DARK, true);

  // Center helm console + windscreen + leaning post
  trim.addTaperedCabin(0.56, -0.55, 0.65, 0.96, 0.48, -0.32, 0.58, 1.88, GELCOAT, GELCOAT);
  trim.addBox(0, 2.02, -0.18, 0.92, 0.36, 0.48, GLASS_DARK);
  trim.addBox(0, 1.25, 1.25, 0.96, 0.55, 0.42, SEAT_WHITE);
  // Aluminum T-top frame + tinted canvas canopy
  for (const sx of [-0.52, 0.52]) {
    trim.addCylinder([sx, 1.0, -0.38], [sx, 2.75, -0.25], 0.03, 0.03, 6, ALUMINUM);
    trim.addCylinder([sx, 1.0, 0.55], [sx, 2.75, 0.52], 0.03, 0.03, 6, ALUMINUM);
  }
  accent.addBox(0, 2.78, 0.22, 1.72, 0.09, 2.35, WHITE_ACCENT);
  // Twin dark outboard engines on transom
  for (const ex of [-0.46, 0.46]) {
    trim.addBox(ex, 0.92, spec.length * 0.5 + 0.26, 0.42, 0.72, 0.58, ENGINE_DARK);
    trim.addBox(ex, 0.28, spec.length * 0.5 + 0.32, 0.14, 0.85, 0.28, ENGINE_DARK);
  }
}

function buildPontoon(accent: PartBuilder, trim: PartBuilder): void {
  const spec = RECREATIONAL_BOAT_SPECS['rec-pontoon'];
  const hz = spec.length * 0.5;
  // Twin brushed-aluminum cylindrical pontoons + pointed bow cones
  for (const px of [-0.95, 0.95]) {
    trim.addCylinder([px, -0.04, -hz + 0.85], [px, -0.04, hz - 0.15], 0.34, 0.34, 10, ALUMINUM);
    trim.addCylinder([px, -0.04, -hz + 0.85], [px, 0.02, -hz - 0.12], 0.34, 0.02, 10, ALUMINUM);
  }
  // Flat pontoon deck
  trim.addBox(0, 0.36, 0.05, spec.beam, 0.14, spec.length - 0.35, TEAK);
  // Perimeter fencing (accent-colored aluminum playpen panels)
  accent.addBox(-1.18, 0.78, -0.1, 0.08, 0.72, spec.length - 1.15, WHITE_ACCENT);
  accent.addBox(1.18, 0.78, -0.1, 0.08, 0.72, spec.length - 1.15, WHITE_ACCENT);
  accent.addBox(0, 0.78, hz - 0.65, spec.beam - 0.16, 0.72, 0.08, WHITE_ACCENT);
  accent.addBox(-0.76, 0.78, -hz + 0.58, 0.78, 0.72, 0.08, WHITE_ACCENT);
  accent.addBox(0.76, 0.78, -hz + 0.58, 0.78, 0.72, 0.08, WHITE_ACCENT);
  // Lounge seating + helm console
  trim.addBox(-0.78, 0.68, -1.65, 0.62, 0.52, 2.35, SEAT_WHITE);
  trim.addBox(0.78, 0.68, -1.65, 0.62, 0.52, 2.35, SEAT_WHITE);
  trim.addBox(0, 0.68, 2.25, 2.05, 0.52, 0.72, SEAT_WHITE);
  trim.addBox(0.72, 0.92, 0.35, 0.72, 0.92, 0.78, GELCOAT);
  trim.addBox(0.72, 1.48, 0.18, 0.66, 0.28, 0.34, GLASS_DARK);
  // Open bimini canopy frame + canvas top (accent colored)
  for (const sx of [-1.14, 1.14]) {
    trim.addCylinder([sx, 1.12, -0.25], [sx, 2.42, 0.25], 0.028, 0.028, 6, ALUMINUM);
    trim.addCylinder([sx, 1.12, 2.05], [sx, 2.42, 1.75], 0.028, 0.028, 6, ALUMINUM);
  }
  accent.addBox(0, 2.45, 1.0, 2.36, 0.08, 2.25, CANVAS_CREAM);
  // Rear outboard motor
  trim.addBox(0, 0.68, hz + 0.22, 0.42, 0.68, 0.56, ENGINE_DARK);
  trim.addBox(0, 0.08, hz + 0.28, 0.14, 0.8, 0.28, ENGINE_DARK);
}

export interface RecreationalBoatGeometries {
  accentGeo: THREE.BufferGeometry;
  trimGeo: THREE.BufferGeometry;
  underwaySailsGeo: THREE.BufferGeometry | null;
}

export function buildRecreationalBoatGeometries(
  id: RecreationalBoatArchetypeId,
): RecreationalBoatGeometries {
  const accent = new PartBuilder();
  const trim = new PartBuilder();
  const sails = new PartBuilder();

  switch (id) {
    case 'rec-sloop':
      buildSloop(accent, trim, sails);
      break;
    case 'rec-ketch':
      buildKetch(accent, trim, sails);
      break;
    case 'rec-cruiser':
      buildCruiser(accent, trim);
      break;
    case 'rec-yacht':
      buildYacht(accent, trim);
      break;
    case 'rec-trawler':
      buildTrawler(accent, trim);
      break;
    case 'rec-runabout':
      buildRunabout(accent, trim);
      break;
    case 'rec-fishing':
      buildFishing(accent, trim);
      break;
    case 'rec-pontoon':
      buildPontoon(accent, trim);
      break;
  }

  return {
    accentGeo: accent.toBufferGeometry(),
    trimGeo: trim.toBufferGeometry(),
    underwaySailsGeo: sails.triangleCount > 0 ? sails.toBufferGeometry() : null,
  };
}

/** Builds a single live NPC vessel mesh matching VesselMeshInfo with scaled COLREGs navigation lights. */
export function buildRecreationalVesselMesh(def: VesselDefinition): VesselMeshInfo {
  const style = isRecreationalVesselStyle(def.visual.style) ? def.visual.style : 'rec-cruiser';
  const spec = RECREATIONAL_BOAT_SPECS[style];
  const { accentGeo, trimGeo, underwaySailsGeo } = buildRecreationalBoatGeometries(style);

  const group = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  group.add(foreGroup, aftGroup);

  const accentMat = new THREE.MeshStandardMaterial({
    color: def.visual.hullColor,
    vertexColors: true,
    roughness: style === 'rec-runabout' ? 0.28 : 0.42,
    metalness: style === 'rec-pontoon' ? 0.12 : 0.08,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.14,
  });

  const accentMesh = new THREE.Mesh(accentGeo, accentMat);
  const trimMesh = new THREE.Mesh(trimGeo, trimMat);
  accentMesh.castShadow = true;
  accentMesh.receiveShadow = true;
  trimMesh.castShadow = true;
  trimMesh.receiveShadow = true;
  foreGroup.add(accentMesh, trimMesh);

  if (underwaySailsGeo) {
    const sailMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.0,
    });
    const sailMesh = new THREE.Mesh(underwaySailsGeo, sailMat);
    sailMesh.castShadow = true;
    foreGroup.add(sailMesh);
  }

  const eyeY = Math.max(1.8, spec.freeboard + 0.9);
  const bridgeEye = new THREE.Vector3(0, eyeY, 0.2);

  const navDefs = createStandardNavLightDefs({
    beamM: spec.beam,
    lengthM: spec.length,
    sideZ: -spec.length * 0.18,
    sideY: spec.freeboard + 0.35,
    mastForeY: spec.isSailboat ? spec.mastHeight + 0.15 : spec.mastHeight + 0.2,
    mastForeZ: spec.isSailboat ? -spec.length * 0.06 : 0,
    sternY: spec.freeboard + 0.32,
    sternZ: spec.length * 0.46,
  });
  const navLights = new NavLightRig(navDefs, foreGroup, aftGroup);

  return {
    defId: def.id,
    length: def.dimensions.length,
    draft: def.dimensions.draft,
    group,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders: [],
    navLights,
    searchlight: null,
    whistlePuff: null,
  };
}
