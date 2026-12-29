// Handcrafted Downtown Detroit riverfront visuals (stclair):
//   - The Residences at Water Square (25-story all-glass tower with Neumann/Smith vertical fins & rooftop pool terrace)
//   - JW Marriott Detroit Water Square (5-story ballroom podium, 20-story glass tower, 3rd-floor skybridge to Huntington Place)
//   - Philip A. Hart Plaza (tiered granite/concrete decks, Dodge Fountain ring & water jets, 120-ft twisted Noguchi Pylon,
//     63-ft Transcending dual-arc labor monument, Gateway to Freedom, Cadillac Landing, sunken amphitheater & pyramid pavilions)
//
// Client-side visuals only: @shipsim/sim-core bathymetry and navigation physics stay untouched.
// Coordinate mapping: sim ENU (east, north, up) -> Three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { addPart, MeshBuf } from './MeshBuf';
import {
  createLimestoneMasonryMaterial,
  createRiverwalkPaverMaterial,
  createWeatheredConcreteMaterial,
} from './StructureMaterials';

export interface DetroitRiverfrontLandmarkSpec {
  id: string;
  name: string;
  lat: number;
  lon: number;
}

const M_PER_DEG_LAT = 111_195;
const M_PER_DEG_LON = 111_195 * Math.cos((42.3255 * Math.PI) / 180);

// Straight Detroit River seawall anchor from stclair.json wall[143]: A -> B (855.0 m, 21.60° N of E)
const WALL_A_LAT = 42.32401;
const WALL_A_LON = -83.05186;
const WALL_B_LAT = 42.32684;
const WALL_B_LON = -83.04219;

const WALL_VE = (WALL_B_LON - WALL_A_LON) * M_PER_DEG_LON;
const WALL_VN = (WALL_B_LAT - WALL_A_LAT) * M_PER_DEG_LAT;
const WALL_LEN = Math.hypot(WALL_VE, WALL_VN);
const WALL_UX = WALL_VE / WALL_LEN; // ENE unit vector along seawall
const WALL_UY = WALL_VN / WALL_LEN;
const WALL_NX = -WALL_UY; // NNW unit vector inland (land > 0, river < 0)
const WALL_NY = WALL_UX;

export const DETROIT_RIVERFRONT_LANDMARKS: readonly DetroitRiverfrontLandmarkSpec[] = [
  { id: 'residences-water-square', name: 'The Residences at Water Square', lat: 42.32509, lon: -83.05195 },
  { id: 'jw-marriott-water-square', name: 'JW Marriott Detroit Water Square', lat: 42.32545, lon: -83.05030 },
  { id: 'water-square-skybridge', name: 'Huntington Place Skybridge', lat: 42.32568, lon: -83.04938 },
  { id: 'hart-plaza-dodge-fountain', name: 'Horace E. Dodge and Son Memorial Fountain', lat: 42.32700, lon: -83.04436 },
  { id: 'hart-plaza-pylon', name: 'Noguchi Pylon', lat: 42.32783, lon: -83.04453 },
  { id: 'hart-plaza-transcending', name: 'Transcending (Michigan Labor Legacy Landmark)', lat: 42.32747, lon: -83.04515 },
  { id: 'hart-plaza-gateway', name: 'Gateway to Freedom Monument', lat: 42.32636, lon: -83.04464 },
];

export function latLonToSeawallSD(lat: number, lon: number): [number, number] {
  const de = (lon - WALL_A_LON) * M_PER_DEG_LON;
  const dn = (lat - WALL_A_LAT) * M_PER_DEG_LAT;
  return [de * WALL_UX + dn * WALL_UY, de * WALL_NX + dn * WALL_NY];
}

export function sdToLatLon(s: number, d: number): { lat: number; lon: number } {
  const de = s * WALL_UX + d * WALL_NX;
  const dn = s * WALL_UY + d * WALL_NY;
  return {
    lat: WALL_A_LAT + dn / M_PER_DEG_LAT,
    lon: WALL_A_LON + de / M_PER_DEG_LON,
  };
}

function inDowntownDetroitBox(lat: number, lon: number): boolean {
  return lat >= 42.3232 && lat <= 42.3292 && lon >= -83.0532 && lon <= -83.0418;
}

function inRect(s: number, d: number, s0: number, s1: number, d0: number, d1: number, pad = 0): boolean {
  return s >= s0 - pad && s <= s1 + pad && d >= d0 - pad && d <= d1 + pad;
}

function inWaterSquarePad(s: number, d: number, pad = 0): boolean {
  return inRect(s, d, 8, 282, 5, 150, pad);
}

function inHartPlazaPromenade(s: number, d: number, pad = 0): boolean {
  return inRect(s, d, 534, 818, 5, 34, pad);
}

function inHartPlazaMain(s: number, d: number, pad = 0): boolean {
  return inRect(s, d, 542, 816, 34, 92, pad) || inRect(s, d, 636, 816, 92, 134, pad);
}

function inHartPlazaUpper(s: number, d: number, pad = 0): boolean {
  return inRect(s, d, 636, 812, 134, 198, pad);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function rectDistOut(s: number, d: number, s0: number, s1: number, d0: number, d1: number): number {
  const ds = Math.max(0, s0 - s, s - s1);
  const dd = Math.max(0, d0 - d, d - d1);
  return Math.hypot(ds, dd);
}

export function detroitRiverfrontTerrainCap(lat: number, lon: number): number | null {
  if (!inDowntownDetroitBox(lat, lon)) return null;
  const [s, d] = latLonToSeawallSD(lat, lon);
  if (d < 2 || s < -10 || s > 835) return null;

  let best: number | null = null;
  const blend = (distOut: number, capY: number, skirtM: number, refY: number): void => {
    if (distOut > skirtM) return;
    const val = distOut <= 0 ? capY : capY + (refY - capY) * smoothstep(0, skirtM, distOut);
    if (best === null || val < best) best = val;
  };

  // Water Square plaza & tower podiums sit cleanly at 2.65 m above river datum
  blend(rectDistOut(s, d, 8, 282, 5, 148), 2.65, 16, 9.0);

  // Hart Plaza promenade (2.55 m), main plaza (5.25 m, dipping in amphitheater pit), upper terrace (8.25 m)
  if (inHartPlazaPromenade(s, d)) {
    return 2.55;
  }
  if (inHartPlazaMain(s, d)) {
    const da = Math.hypot(s - 766, d - 74);
    if (da < 16) return 3.65;
    if (da < 26) return 3.65 + (5.25 - 3.65) * smoothstep(16, 26, da);
    return 5.25;
  }
  if (inHartPlazaUpper(s, d)) {
    return 8.25;
  }

  // Smooth transition skirts around Hart Plaza tiers
  blend(rectDistOut(s, d, 534, 818, 5, 34), 2.55, 14, 7.0);
  blend(Math.min(rectDistOut(s, d, 542, 816, 34, 92), rectDistOut(s, d, 636, 816, 92, 134)), 5.25, 14, 9.0);
  blend(rectDistOut(s, d, 636, 812, 134, 198), 8.25, 16, 12.0);
  return best;
}

export function isInDetroitRiverfrontBuildingMask(lat: number, lon: number, heightM: number): boolean {
  if (!inDowntownDetroitBox(lat, lon)) return false;
  const [s, d] = latLonToSeawallSD(lat, lon);
  // Replace old generic Water Square high-rise box (bld[447]) & construction slab (bld[445])
  if (inRect(s, d, 10, 265, 10, 152)) return true;
  // Inside Hart Plaza replace ONLY low pavilions (< 12 m), preserving Veterans Memorial (47.2 m) & Tunnel Plaza (16.2 m)
  if (heightM < 12) {
    if (inHartPlazaPromenade(s, d, 4) || inHartPlazaMain(s, d, 4) || inHartPlazaUpper(s, d, 4)) {
      return true;
    }
    const distPav = Math.hypot((lat - 42.32857) * M_PER_DEG_LAT, (lon - -83.04385) * M_PER_DEG_LON);
    if (distPav <= 22) return true;
  }
  return false;
}

export function isInDetroitRiverfrontSurfaceMask(lat: number, lon: number, surfaceClass: number): boolean {
  if (surfaceClass === 0 || !inDowntownDetroitBox(lat, lon)) return false;
  const [s, d] = latLonToSeawallSD(lat, lon);
  if (inWaterSquarePad(s, d, 4)) return true;
  if (inHartPlazaPromenade(s, d, 4) || inHartPlazaMain(s, d, 4) || inHartPlazaUpper(s, d, 4)) {
    return true;
  }
  return false;
}

export function isInDetroitRiverfrontGrassMask(lat: number, lon: number): boolean {
  if (!inDowntownDetroitBox(lat, lon)) return false;
  const [s, d] = latLonToSeawallSD(lat, lon);
  return (
    inWaterSquarePad(s, d, 4) ||
    inHartPlazaPromenade(s, d, 4) ||
    inHartPlazaMain(s, d, 4) ||
    inHartPlazaUpper(s, d, 4)
  );
}

export function isInDetroitRiverfrontRoadMask(lat: number, lon: number, elevated: boolean): boolean {
  if (elevated || !inDowntownDetroitBox(lat, lon)) return false;
  const [s, d] = latLonToSeawallSD(lat, lon);
  if (inRect(s, d, 12, 240, 12, 146)) return true;
  if (inRect(s, d, 545, 812, 12, 192)) return true;
  return false;
}

// Local frame aligned with the seawall: +X ENE along river, +Y up, +Z SSE toward water (negative Z inland)
interface SDFrame {
  ox: number;
  oz: number;
  cosT: number;
  sinT: number;
  pt: (lx: number, ly: number, lz: number) => [number, number, number];
  box: (buf: MeshBuf, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => void;
  cyl: (buf: MeshBuf, cx: number, cz: number, y0: number, y1: number, rBot: number, rTop: number, segs: number) => void;
  strut: (
    buf: MeshBuf,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ru: number,
    rv?: number,
    ru1?: number,
    rv1?: number,
  ) => void;
  quad: (
    buf: MeshBuf,
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ) => void;
}

function makeSDFrame(geo: Geo, s: number, d: number, rotOffsetDeg = 0): SDFrame {
  const { lat, lon } = sdToLatLon(s, d);
  const [ox, north] = geo.toLocal({ lat, lon });
  const oz = -north;
  const baseAngle = Math.atan2(WALL_UY, WALL_UX);
  const theta = baseAngle + (rotOffsetDeg * Math.PI) / 180;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    ox + lx * cosT + lz * sinT,
    ly,
    oz - lx * sinT + lz * cosT,
  ];

  return {
    ox,
    oz,
    cosT,
    sinT,
    pt,
    box(buf, x0, x1, y0, y1, z0, z1) {
      const xa = Math.min(x0, x1);
      const xb = Math.max(x0, x1);
      const ya = Math.min(y0, y1);
      const yb = Math.max(y0, y1);
      const za = Math.min(z0, z1);
      const zb = Math.max(z0, z1);
      if (xb - xa < 1e-4 || yb - ya < 1e-4 || zb - za < 1e-4) return;
      buf.addQuad(pt(xb, ya, zb), pt(xb, ya, za), pt(xb, yb, za), pt(xb, yb, zb));
      buf.addQuad(pt(xa, ya, za), pt(xa, ya, zb), pt(xa, yb, zb), pt(xa, yb, za));
      buf.addQuad(pt(xa, yb, zb), pt(xb, yb, zb), pt(xb, yb, za), pt(xa, yb, za));
      buf.addQuad(pt(xa, ya, za), pt(xb, ya, za), pt(xb, ya, zb), pt(xa, ya, zb));
      buf.addQuad(pt(xa, ya, zb), pt(xb, ya, zb), pt(xb, yb, zb), pt(xa, yb, zb));
      buf.addQuad(pt(xb, ya, za), pt(xa, ya, za), pt(xa, yb, za), pt(xb, yb, za));
    },
    cyl(buf, cx, cz, y0, y1, rBot, rTop, segs) {
      const [wx, , wz] = pt(cx, 0, cz);
      buf.addCylinder(wx, wz, y0, y1, rBot, rTop, segs);
    },
    strut(buf, ax, ay, az, bx, by, bz, ru, rv = ru, ru1 = ru, rv1 = rv) {
      const pa = pt(ax, ay, az);
      const pb = pt(bx, by, bz);
      buf.addStrut(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], ru, rv, ru1, rv1);
    },
    quad(buf, p0, p1, p2, p3) {
      buf.addQuad(pt(...p0), pt(...p1), pt(...p2), pt(...p3));
    },
  };
}

function createCurtainWallGlassMaterial(
  baseHex: string,
  nightTintHex: string,
  nightUniform: { value: number },
  cacheKey: string,
  bayPitchM = 2.4,
  floorHeightM = 3.4,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: baseHex,
    roughness: 0.16,
    metalness: 0.62,
  });
  const nightColor = new THREE.Color(nightTintHex);
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightUniform;
    shader.uniforms.uBayPitch = { value: bayPitchM };
    shader.uniforms.uFloorH = { value: floorHeightM };
    shader.uniforms.uNightTint = { value: nightColor };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vCwWorldPos;
        varying vec3 vCwWorldNorm;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCwWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vCwWorldNorm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNightFactor;
        uniform float uBayPitch;
        uniform float uFloorH;
        uniform vec3 uNightTint;
        varying vec3 vCwWorldPos;
        varying vec3 vCwWorldNorm;
        float cwHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float isVertWall = 1.0 - abs(vCwWorldNorm.y);
        float cwU = vCwWorldPos.x * abs(vCwWorldNorm.z) + vCwWorldPos.z * abs(vCwWorldNorm.x);
        float cwV = vCwWorldPos.y;
        float bayIdx = floor(cwU / uBayPitch);
        float floorIdx = floor(cwV / uFloorH);
        float bayF = fract(cwU / uBayPitch);
        float floorF = fract(cwV / uFloorH);
        float fw = max(fwidth(cwU), fwidth(cwV));
        float detail = (1.0 - smoothstep(0.18, 1.1, fw)) * smoothstep(0.3, 0.7, isVertWall);

        float vMullion = clamp(step(bayF, 0.05) + step(0.95, bayF), 0.0, 1.0);
        float hSpandrel = clamp(step(floorF, 0.17) + step(0.96, floorF), 0.0, 1.0);
        float frameMask = max(vMullion, hSpandrel) * detail;
        float paneVar = cwHash(vec2(bayIdx, floorIdx));

        vec3 glassCol = diffuseColor.rgb * (0.86 + 0.28 * paneVar);
        vec3 spandrelCol = diffuseColor.rgb * 0.42;
        diffuseColor.rgb = mix(glassCol, spandrelCol, max(frameMask, hSpandrel * 0.48 * isVertWall));

        float litRoom = step(0.56, paneVar) * (1.0 - frameMask) * smoothstep(0.35, 0.75, isVertWall)
          * step(0.18, floorF) * step(floorF, 0.92);
        vec3 cwGlow = uNightTint * litRoom * (0.45 + 0.55 * cwHash(vec2(bayIdx + 17.3, floorIdx * 1.7)));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += cwGlow * uNightFactor;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.48, frameMask);`,
      );
  };
  return mat;
}

/** Adds an oriented torus ring using flat outward-pointing quads (guaranteed unit normals). */
function addTorusRing(
  frame: SDFrame,
  buf: MeshBuf,
  cx: number,
  cy: number,
  cz: number,
  majorR: number,
  minorR: number,
  majSegs: number,
  minSegs: number,
): void {
  // Torus axis along local Z? For Dodge Fountain, Noguchi's ring stands vertically or slightly tilted!
  // Let's orient the iconic torus ring slightly tilted (~12°) facing the river & plaza.
  const tiltRad = (10 * Math.PI) / 180;
  const ct = Math.cos(tiltRad);
  const st = Math.sin(tiltRad);
  const ringPt = (theta: number, phi: number): [number, number, number] => {
    const r = majorR + minorR * Math.cos(phi);
    const lx = r * Math.cos(theta);
    const ly = r * Math.sin(theta);
    const lz = minorR * Math.sin(phi);
    // Tilt around X axis so ring leans slightly toward Detroit River
    return [cx + lx, cy + ly * ct - lz * st, cz + ly * st + lz * ct];
  };

  for (let i = 0; i < majSegs; i++) {
    const t0 = (i / majSegs) * Math.PI * 2;
    const t1 = ((i + 1) / majSegs) * Math.PI * 2;
    for (let j = 0; j < minSegs; j++) {
      const p0 = (j / minSegs) * Math.PI * 2;
      const p1 = ((j + 1) / minSegs) * Math.PI * 2;
      const a = ringPt(t0, p0);
      const b = ringPt(t1, p0);
      const c = ringPt(t1, p1);
      const d = ringPt(t0, p1);
      frame.quad(buf, a, d, c, b);
    }
  }
}

/** Builds a twisted triangular stainless-steel prism (Noguchi Pylon double-helix spire). */
function addTwistedTriangularSpire(
  frame: SDFrame,
  buf: MeshBuf,
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  r0: number,
  r1: number,
  slices: number,
  totalTwistRad: number,
): void {
  const ringPts = (t: number): [number, number, number][] => {
    const y = y0 + (y1 - y0) * t;
    const r = r0 + (r1 - r0) * t;
    const ang0 = t * totalTwistRad;
    return [0, 1, 2].map((k) => {
      const a = ang0 + (k * Math.PI * 2) / 3;
      return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
    });
  };

  for (let i = 0; i < slices; i++) {
    const rA = ringPts(i / slices);
    const rB = ringPts((i + 1) / slices);
    for (let k = 0; k < 3; k++) {
      const kn = (k + 1) % 3;
      // Check outward winding: rA[k] -> rA[kn] -> rB[kn] -> rB[k] in CCW X/Z plane gives outward normal
      frame.quad(buf, rA[kn]!, rA[k]!, rB[k]!, rB[kn]!);
    }
  }
  const top = ringPts(1);
  const [wa, wb, wc] = [frame.pt(...top[2]!), frame.pt(...top[1]!), frame.pt(...top[0]!)];
  buf.addQuad(wa, wb, wc, wc);
}

/** Builds a smooth sweeping vertical arc out of segmented struts (Transcending monument). */
function addSweepingArc(
  frame: SDFrame,
  buf: MeshBuf,
  pts: readonly [number, number, number][],
  ru0: number,
  rv0: number,
  ru1: number,
  rv1: number,
): void {
  const n = pts.length;
  for (let i = 0; i < n - 1; i++) {
    const t0 = i / (n - 1);
    const t1 = (i + 1) / (n - 1);
    const a = pts[i]!;
    const b = pts[i + 1]!;
    frame.strut(
      buf,
      a[0],
      a[1],
      a[2],
      b[0],
      b[1],
      b[2],
      ru0 + (ru1 - ru0) * t0,
      rv0 + (rv1 - rv0) * t0,
      ru0 + (ru1 - ru0) * t1,
      rv0 + (rv1 - rv0) * t1,
    );
  }
}

export function buildDetroitRiverfrontVisuals(
  geo: Geo,
  nightUniform = { value: 0 },
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'detroit-riverfront-visuals';

  // Merged material buckets for low draw calls
  const granite = new MeshBuf();
  const concrete = new MeshBuf();
  const limestone = new MeshBuf();
  const darkBronze = new MeshBuf();
  const silverMetal = new MeshBuf();
  const stainless = new MeshBuf();
  const resGlass = new MeshBuf();
  const hotelGlass = new MeshBuf();
  const skybridgeGlass = new MeshBuf();
  const darkGranite = new MeshBuf();
  const waterPool = new MeshBuf();
  const foliage = new MeshBuf();
  const warmGlow = new MeshBuf();
  const redLights = new MeshBuf();

  // ── A. Continuous Water Square RiverWalk Promenade & Plaza Base (s = 10..286, d = 6..56) ──
  {
    const base = makeSDFrame(geo, 148, 31);
    base.box(granite, -138, 138, -2.5, 2.65, -25, 25);
    // Waterfront black railing & riverfront bollards along d = 7.2 m (local z = 23.8)
    base.box(darkBronze, -136, 136, 2.65, 3.72, 23.5, 24.0);
    for (let x = -132; x <= 132; x += 12) {
      base.cyl(darkBronze, x, 22.0, 2.65, 3.65, 0.14, 0.12, 6);
      base.cyl(warmGlow, x, 22.0, 3.5, 3.78, 0.16, 0.16, 6);
    }
    // Landscaped green strips flanking RiverWalk
    for (const [x0, x1] of [[-128, -96], [-46, -12], [68, 118]] as const) {
      base.box(concrete, x0, x1, 2.65, 3.1, -6, 12);
      for (let tx = x0 + 6; tx <= x1 - 6; tx += 12) {
        base.cyl(darkBronze, tx, 3, 3.1, 5.2, 0.25, 0.18, 6);
        base.cyl(foliage, tx, 3, 5.0, 9.2, 3.4, 1.4, 7);
      }
    }
  }

  // ── B. The Residences at Water Square (42.32509, -83.05195, aligned slightly west of seawall) ──
  {
    const [resS, resD] = latLonToSeawallSD(42.32509, -83.05195);
    const f = makeSDFrame(geo, resS, resD, -6.1); // matches bld[447] footprint orientation
    const y0 = 2.65;
    // Landscaped arrival plaza apron strictly north of jog A2
    f.box(granite, -27, 27, -2.5, y0, -34, 34);
    // Double-height glass lobby & retail podium (y = 2.65 .. 9.6 m, 44 x 58 m)
    f.box(resGlass, -22, 22, y0, 9.6, -29, 29);
    f.box(darkBronze, -22.6, 22.6, 9.1, 10.1, -29.6, 29.6);
    // Recessed warm-lit riverfront entrance arcade
    f.box(warmGlow, -10, 10, y0 + 0.2, 6.2, 28.4, 29.2);
    f.box(darkBronze, -12, 12, 6.2, 6.9, 28.5, 32.8);

    // 25-story sleek all-glass residential tower (y = 9.6 .. 88.0 m, 34 m x 51 m)
    f.box(resGlass, -17, 17, 9.6, 88.0, -25.5, 25.5);
    // Stepped cantilevered corner accents maximizing wraparound glass views
    for (const sx of [-1, 1] as const) {
      f.box(resGlass, sx * 17 - 1.2, sx * 17 + 1.2, 10.4, 87.2, -19.5, 19.5);
    }

    // Neumann/Smith alternating champagne-silver & dark-bronze vertical metal fins
    for (let x = -15.3; x <= 15.31; x += 3.4) {
      const finBuf = Math.abs(Math.round(x / 3.4)) % 2 === 0 ? silverMetal : darkBronze;
      f.box(finBuf, x - 0.16, x + 0.16, 10.0, 88.6, 25.4, 26.55);
      f.box(finBuf, x - 0.16, x + 0.16, 10.0, 88.6, -26.55, -25.4);
    }
    for (let z = -23.8; z <= 23.81; z += 3.4) {
      const finBuf = Math.abs(Math.round(z / 3.4)) % 2 === 0 ? silverMetal : darkBronze;
      f.box(finBuf, 16.9, 18.05, 10.0, 88.6, z - 0.16, z + 0.16);
      f.box(finBuf, -18.05, -16.9, 10.0, 88.6, z - 0.16, z + 0.16);
    }
    // Crisp horizontal spandrel reveal bands
    for (const by of [28.0, 48.0, 68.0, 88.0]) {
      f.box(silverMetal, -18.2, 18.2, by - 0.35, by + 0.35, -26.6, 26.6);
    }

    // Rooftop amenity sky-terrace, glass parapet, lounge pavilion & indoor-outdoor pool (88.0 .. 94.2 m)
    f.box(granite, -17.2, 17.2, 88.0, 88.7, -25.7, 25.7);
    f.box(resGlass, -17.1, 17.1, 88.7, 90.2, 25.3, 25.6);
    f.box(resGlass, -17.1, 17.1, 88.7, 90.2, -25.6, -25.3);
    // Warm-lit rooftop sky lounge & louvered mechanical penthouse
    f.box(warmGlow, -10.5, 10.5, 88.7, 92.2, 6, 16);
    f.box(darkBronze, -11.4, 11.4, 92.2, 93.0, 5, 17);
    f.box(silverMetal, -12.5, 12.5, 88.7, 94.2, -18, 2);
    // Signature rooftop lap pool facing Detroit River
    f.box(waterPool, -8.5, 8.5, 88.55, 88.85, 18.2, 23.2);
    // Twin red aviation warning beacons
    for (const sx of [-12, 12] as const) {
      f.box(redLights, sx - 0.5, sx + 0.5, 94.2, 95.4, -8.5, -7.5);
    }
  }

  // ── C. JW Marriott Detroit Water Square (s = 178, d = 102) + Huntington Place Skybridge ──
  {
    const f = makeSDFrame(geo, 178, 102);
    const y0 = 2.65;
    // Podium base slab
    f.box(granite, -55, 55, -2.5, y0, -42, 46);

    // 5-story Convention & Ballroom Podium (106 m wide x 76 m deep, y = 2.65 .. 22.5 m)
    f.box(limestone, -53, 53, y0, 22.5, -30, 46);
    // Grand Ballroom expansive riverfront glass curtain wall (+Z face toward Detroit River)
    f.box(hotelGlass, -46, 46, y0 + 1.2, 20.8, 45.2, 46.8);
    // Riverfront bronze portal colonnade framing ballroom glazing
    for (let x = -48; x <= 48; x += 12) {
      f.box(darkBronze, x - 0.65, x + 0.65, y0, 22.6, 46.0, 48.2);
    }
    f.box(darkBronze, -53.8, 53.8, 21.8, 23.0, -30.8, 48.4);
    // Covered valet porte-cochère on north/Jefferson entry drive (-Z face)
    f.box(darkBronze, -22, 22, 8.8, 9.8, -42.5, -29.8);
    f.box(warmGlow, -14, 14, y0 + 0.2, 8.8, -30.4, -29.6);
    for (const px of [-20, -10, 10, 20]) {
      f.box(limestone, px - 0.6, px + 0.6, y0, 8.8, -41.5, -40.3);
    }
    // 5th-floor podium terrace planters & accent parapet
    f.box(hotelGlass, -52.6, 52.6, 23.0, 24.4, 46.8, 47.2);
    for (const px of [-42, -26, 26, 42]) {
      f.box(concrete, px - 5.5, px + 5.5, 22.8, 23.6, 36, 43);
      f.cyl(foliage, px, 39.5, 23.6, 27.6, 3.0, 1.5, 7);
    }

    // 20-story Luxury Glass Hotel Tower (66 m wide x 34 m deep, y = 22.5 .. 92.5 m -> ~302 ft total)
    f.box(hotelGlass, -33, 33, 22.5, 76.0, -16, 18);
    f.box(hotelGlass, -29, 29, 76.0, 92.5, -15, 17);
    // Warm champagne-bronze vertical architectural fins along riverfront & north facades
    for (let x = -31.5; x <= 31.51; x += 4.5) {
      f.box(darkBronze, x - 0.22, x + 0.22, 22.8, Math.abs(x) <= 28.5 ? 92.8 : 76.2, 17.8, 18.85);
      f.box(darkBronze, x - 0.22, x + 0.22, 22.8, Math.abs(x) <= 28.5 ? 92.8 : 76.2, -16.85, -15.8);
    }
    for (let z = -13.5; z <= 15.51; z += 4.5) {
      f.box(darkBronze, 32.8, 33.7, 22.8, 76.2, z - 0.2, z + 0.2);
      f.box(darkBronze, -33.7, -32.8, 22.8, 76.2, z - 0.2, z + 0.2);
    }
    // Horizontal spandrel reveals & setback cornice
    for (const by of [38, 56, 76.0, 92.5]) {
      const hw = by >= 76.5 ? 29.8 : 33.8;
      f.box(silverMetal, -hw, hw, by - 0.4, by + 0.4, -16.8, 18.8);
    }
    // Illuminated luxury rooftop crown light band, penthouse screen & twin aviation beacons
    f.box(warmGlow, -29.2, 29.2, 92.7, 94.3, -15.2, 17.2);
    f.box(darkBronze, -29.8, 29.8, 94.3, 95.5, -15.8, 17.8);
    f.box(silverMetal, -16, 16, 94.5, 97.4, -9, 9);
    for (const sx of [-22, 22] as const) {
      f.box(redLights, sx - 0.55, sx + 0.55, 95.5, 96.8, 0, 1.1);
    }

    // ── Enclosed 3rd-Floor Pedestrian Skybridge spanning Second Ave into Huntington Place ──
    // JW Marriott east podium wall at local x = +53 (s = 231) -> Cobo west wall at s ≈ 291 (local x = +113)
    f.box(darkBronze, 51, 117, 11.4, 12.1, -4.8, 4.8);
    f.box(darkBronze, 51, 117, 15.8, 16.5, -4.8, 4.8);
    f.box(skybridgeGlass, 51, 117, 12.1, 15.8, -4.3, 4.3);
    // Warm interior ceiling strip visible at dusk/night
    f.box(warmGlow, 52, 116, 14.9, 15.5, -2.0, 2.0);
    // Diagonal structural steel truss ribs framing Second Ave span
    for (let sx = 54; sx < 114; sx += 10) {
      for (const sz of [-4.55, 4.55] as const) {
        f.strut(darkBronze, sx, 11.9, sz, sx + 5, 16.0, sz, 0.2);
        f.strut(darkBronze, sx + 5, 16.0, sz, sx + 10, 11.9, sz, 0.2);
        f.box(darkBronze, sx - 0.22, sx + 0.22, 11.8, 16.2, sz - 0.25, sz + 0.25);
      }
    }
    // Twin Y-shaped bronze/concrete support piers flanking Second Ave
    for (const px of [72, 94]) {
      f.cyl(concrete, px, 0, -1.5, 7.6, 1.25, 1.05, 8);
      f.strut(darkBronze, px, 7.2, 0, px, 11.6, -3.9, 0.48, 0.48);
      f.strut(darkBronze, px, 7.2, 0, px, 11.6, 3.9, 0.48, 0.48);
    }
  }

  // ── D. Philip A. Hart Plaza (s = 534..818, d = 6..198) ──
  {
    // Anchor frame centered at (s = 676, d = 102) so local x = s - 676, local z = 102 - d
    const hp = makeSDFrame(geo, 676, 102);

    // 1. Riverfront Lower Promenade (s = 534..818 -> x = -142..+142, d = 6..34 -> z = 68..96)
    hp.box(granite, -142, 142, -2.5, 2.65, 68, 96);
    // Waterfront black railing & riverfront lamp posts along d = 7.2 (z = 94.8)
    hp.box(darkBronze, -141, 141, 2.65, 3.72, 94.4, 94.9);
    for (let x = -132; x <= 132; x += 22) {
      hp.cyl(darkBronze, x, 93.2, 2.65, 7.6, 0.14, 0.1, 6);
      hp.cyl(warmGlow, x, 93.2, 7.4, 8.0, 0.3, 0.25, 6);
    }
    // Overlook balconies projecting slightly above promenade near center
    for (const bx of [-60, 0, 60]) {
      hp.box(concrete, bx - 14, bx + 14, 2.65, 5.4, 62, 72);
      hp.box(darkBronze, bx - 14, bx + 14, 5.4, 6.45, 71.6, 72.0);
    }

    // 2. Main / Lower Brutalist Concrete & Carnelian-Granite Plaza Deck (y = 5.4 m)
    // South strip clear of Veterans Memorial: s = 542..816 (x = -134..+140), d = 34..92 (z = 10..68)
    hp.box(concrete, -134, 140, -2.5, 5.4, 10, 68);
    // East broad deck beside Veterans Memorial: s = 636..816 (x = -40..+140), d = 92..134 (z = -32..10)
    hp.box(concrete, -40, 140, -2.5, 5.4, -32, 10);
    // Carnelian granite diagonal radial paving bands across Main Plaza
    hp.box(granite, -130, 136, 5.4, 5.5, 42, 47);
    hp.box(granite, -10, 50, 5.4, 5.5, -28, 66);
    // Wide monumental staircases descending from Main Plaza (5.4 m) to Riverfront Promenade (2.65 m)
    for (const [sx0, sx1] of [[-96, -70], [-36, 36], [56, 84]] as const) {
      for (let step = 0; step < 5; step++) {
        const yTop = 5.4 - step * 0.55;
        const z0 = 68 + step * 1.4;
        hp.box(granite, sx0, sx1, 2.5, yTop, z0, z0 + 1.5);
      }
    }

    // 3. Upper Jefferson Avenue Plaza Terrace (y = 8.4 m): s = 636..812 (x = -40..+136), d = 134..198 (z = -96..-32)
    hp.box(concrete, -40, 136, -2.5, 8.4, -96, -32);
    // Retaining parapet rim & carnelian-granite accent band along Jefferson drop
    hp.box(granite, -40, 136, 8.4, 9.2, -33.2, -32.0);
    // Wide cascading grand staircases connecting Main Plaza (5.4 m) <-> Upper Terrace (8.4 m)
    for (const [sx0, sx1] of [[-6, 34], [64, 104]] as const) {
      for (let step = 0; step < 6; step++) {
        const yTop = 8.4 - step * 0.5;
        const z0 = -32 + step * 1.3;
        hp.box(granite, sx0, sx1, 5.2, yTop, z0, z0 + 1.4);
      }
    }

    // 4. Horace E. Dodge and Son Memorial Fountain (s = 696, d = 76 -> local x = 20, z = 26, base y = 5.4 m)
    {
      const fx = 20;
      const fz = 26;
      // Stepped circular granite seating rim & sunken basin pool
      hp.cyl(granite, fx, fz, 5.3, 6.05, 17.6, 17.4, 24);
      hp.cyl(darkGranite, fx, fz, 5.1, 6.08, 15.8, 15.6, 24);
      hp.cyl(waterPool, fx, fz, 5.15, 5.55, 15.2, 15.2, 24);
      // Iconic Noguchi suspended brushed stainless-steel ring torus (majorR=4.8, minorR=1.15, center y=12.6)
      addTorusRing(hp, stainless, fx, 12.6, fz, 4.8, 1.15, 24, 10);
      // Two sweeping canted tubular legs anchoring torus to sunken fountain basin
      hp.strut(stainless, fx - 5.4, 5.2, fz - 1.5, fx - 3.6, 10.6, fz - 0.6, 1.05, 0.9, 0.85, 0.78);
      hp.strut(stainless, fx + 5.4, 5.2, fz + 1.5, fx + 3.6, 10.6, fz + 0.6, 1.05, 0.9, 0.85, 0.78);
      // Shimmering central fountain jets & basin uplights
      hp.cyl(waterPool, fx, fz, 5.5, 12.2, 0.9, 1.85, 10);
      hp.cyl(warmGlow, fx, fz, 5.52, 5.75, 4.2, 4.2, 12);
    }

    // 5. Sunken Riverfront Amphitheater (s = 766, d = 74 -> local x = 90, z = 28)
    {
      const ax = 90;
      const az = 28;
      // Recessed performance stage floor
      hp.cyl(darkGranite, ax, az, 3.6, 4.15, 14.0, 14.0, 20);
      // 5 concentric stepped concrete seating rings rising on river/side arcs
      for (let tier = 0; tier < 5; tier++) {
        const yT = 4.2 + tier * 0.35;
        const rMid = 16.0 + tier * 2.2;
        for (let seg = 0; seg < 10; seg++) {
          const a = -Math.PI * 0.1 + (seg / 10) * Math.PI * 1.25;
          const bx = ax + Math.cos(a) * rMid;
          const bz = az + Math.sin(a) * rMid;
          hp.box(concrete, bx - 2.6, bx + 2.6, 3.5, yT, bz - 1.4, bz + 1.4);
        }
      }
      // Modernist cantilevered stage acoustic canopy on inland side (-Z)
      hp.box(concrete, ax - 11, ax + 11, 4.15, 9.6, az - 17, az - 13);
      hp.box(silverMetal, ax - 12.5, ax + 12.5, 9.6, 10.6, az - 18, az - 9.5);
    }

    // 6. Noguchi Pylon (120 ft / 36.6 m twisted stainless-steel spire at s = 716, d = 172 -> local x = 40, z = -70)
    {
      const px = 40;
      const pz = -70;
      hp.cyl(darkGranite, px, pz, 8.2, 9.1, 4.6, 4.1, 12);
      hp.cyl(warmGlow, px, pz, 9.0, 9.25, 3.2, 3.2, 12);
      addTwistedTriangularSpire(hp, stainless, px, pz, 9.0, 45.6, 2.25, 0.55, 22, Math.PI * 2);
    }

    // 7. Transcending — Michigan Labor Legacy Monument (63 ft / 19.2 m twin non-touching arcs)
    // Positioned at s = 660, d = 158 -> local x = -16, z = -56, base y = 8.4 m
    {
      const tx = -16;
      const tz = -56;
      hp.cyl(darkGranite, tx, tz, 8.2, 8.85, 12.5, 12.2, 20);
      // Granite boulders with bronze relief plaques ringing memorial
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.25;
        const bx = tx + Math.cos(a) * 10.2;
        const bz = tz + Math.sin(a) * 10.2;
        hp.cyl(darkGranite, bx, bz, 8.8, 10.35 + (i % 2) * 0.45, 1.35, 0.9, 6);
        hp.box(darkBronze, bx - 0.55, bx + 0.55, 9.3, 10.0, bz - 0.55, bz + 0.55);
      }
      // Twin sweeping steel arcs curving upward toward each other with deliberate ~2.2 m gap at apex
      const arcSteps = 10;
      for (const side of [-1, 1] as const) {
        const pts: [number, number, number][] = [];
        for (let i = 0; i <= arcSteps; i++) {
          const u = i / arcSteps;
          const lx = tx + side * (7.2 - 6.0 * Math.pow(u, 0.88));
          const ly = 8.6 + 19.2 * Math.sin(u * Math.PI * 0.49);
          const lz = tz + side * 0.8 * (1 - u);
          pts.push([lx, ly, lz]);
        }
        addSweepingArc(hp, stainless, pts, 0.88, 0.52, 0.34, 0.28);
      }
    }

    // 8. Gateway to Freedom (s = 648, d = 20 -> local x = -28, z = 82) & Cadillac Landing (s = 730, d = 20 -> x = 54, z = 82)
    for (const [mx, mz] of [[-28, 82], [54, 82]] as const) {
      hp.box(darkGranite, mx - 5.2, mx + 5.2, 2.65, 3.6, mz - 3.6, mz + 3.6);
      hp.box(darkGranite, mx - 4.0, mx + 4.0, 3.6, 4.35, mz - 2.6, mz + 2.6);
      // Bronze sculptural figures facing south across Detroit River toward Windsor
      for (const dx of [-1.8, -0.5, 0.8, 1.9]) {
        hp.cyl(darkBronze, mx + dx, mz + 0.2, 4.35, 6.9 + (Math.abs(dx) < 1 ? 0.6 : 0), 0.38, 0.28, 6);
      }
      hp.box(darkBronze, mx - 2.6, mx + 2.6, 4.35, 7.6, mz - 1.9, mz - 1.1);
    }
    // Ceremonial row of 6 tall stainless-steel flagpoles along Riverfront Promenade
    for (let i = 0; i < 6; i++) {
      const fx = -8 + i * 11;
      hp.cyl(stainless, fx, 88, 2.65, 16.5, 0.16, 0.08, 6);
    }

    // 9. Modernist Glass-and-Steel Pyramid Skylight Pavilions (upper east & lower west)
    const addPyramidPavilion = (cx: number, cz: number, baseY: number, halfW: number, h: number): void => {
      hp.box(darkGranite, cx - halfW - 1, cx + halfW + 1, baseY - 0.5, baseY + 0.8, cz - halfW - 1, cz + halfW + 1);
      const apex: [number, number, number] = [cx, baseY + h, cz];
      const c0: [number, number, number] = [cx - halfW, baseY + 0.8, cz + halfW];
      const c1: [number, number, number] = [cx + halfW, baseY + 0.8, cz + halfW];
      const c2: [number, number, number] = [cx + halfW, baseY + 0.8, cz - halfW];
      const c3: [number, number, number] = [cx - halfW, baseY + 0.8, cz - halfW];
      hp.quad(skybridgeGlass, c0, c1, apex, apex);
      hp.quad(skybridgeGlass, c1, c2, apex, apex);
      hp.quad(skybridgeGlass, c2, c3, apex, apex);
      hp.quad(skybridgeGlass, c3, c0, apex, apex);
      for (const corner of [c0, c1, c2, c3]) {
        hp.strut(darkBronze, corner[0], corner[1], corner[2], apex[0], apex[1], apex[2], 0.24);
      }
      hp.box(warmGlow, cx - halfW * 0.45, cx + halfW * 0.45, baseY + 0.8, baseY + 2.8, cz - halfW * 0.45, cz + halfW * 0.45);
    };
    addPyramidPavilion(100, -56, 8.4, 9.5, 9.2); // Upper east Jefferson pavilion (s=776, d=158)
    addPyramidPavilion(-24, 46, 5.4, 6.2, 6.4); // Lower west terrace skylight (s=652, d=56)

    // 10. Curated Noguchi Geometric Planters & Shade Trees framing Hart Plaza
    const planters: [number, number, number][] = [
      [-118, 56, 5.4],
      [-102, 24, 5.4],
      [-64, 56, 5.4],
      [-26, 18, 5.4],
      [62, -12, 5.4],
      [118, -12, 5.4],
      [124, 24, 5.4],
      [116, 56, 5.4],
      [-28, -80, 8.4],
      [8, -82, 8.4],
      [78, -82, 8.4],
      [118, -82, 8.4],
    ];
    for (const [tx, tz, by] of planters) {
      hp.cyl(concrete, tx, tz, by, by + 0.9, 3.6, 3.4, 8);
      hp.cyl(darkBronze, tx, tz, by + 0.9, by + 3.6, 0.28, 0.2, 6);
      hp.cyl(foliage, tx, tz, by + 3.2, by + 7.8, 3.8, 1.5, 7);
    }
  }

  // Add merged meshes with shared architectural & PBR shader materials
  addPart(group, granite, createRiverwalkPaverMaterial({ color: '#9a8478', roughness: 0.80 }));
  addPart(
    group,
    concrete,
    createWeatheredConcreteMaterial({
      color: '#b4afa4',
      variant: 'marine',
      roughness: 0.86,
      waterlineY: 0,
      weathering: 0.55,
    }),
  );
  addPart(
    group,
    limestone,
    createLimestoneMasonryMaterial({
      color: '#dfd6c4',
      roughness: 0.78,
      waterlineY: 0,
      sootAmount: 0.22,
    }),
  );
  addPart(
    group,
    darkGranite,
    new THREE.MeshStandardMaterial({ color: '#474340', roughness: 0.78, metalness: 0.08 }),
  );
  addPart(
    group,
    darkBronze,
    new THREE.MeshStandardMaterial({ color: '#2b2824', roughness: 0.42, metalness: 0.62 }),
  );
  addPart(
    group,
    silverMetal,
    new THREE.MeshStandardMaterial({ color: '#b4bcc2', roughness: 0.36, metalness: 0.68 }),
  );
  addPart(
    group,
    stainless,
    new THREE.MeshStandardMaterial({ color: '#d4dce2', roughness: 0.24, metalness: 0.85 }),
  );
  addPart(
    group,
    resGlass,
    createCurtainWallGlassMaterial('#3a6178', '#ffdca2', nightUniform, 'shipsim-cw-residences-v1', 2.4, 3.3),
  );
  addPart(
    group,
    hotelGlass,
    createCurtainWallGlassMaterial('#2f5268', '#ffdfb0', nightUniform, 'shipsim-cw-marriott-v1', 2.8, 3.5),
  );
  addPart(
    group,
    skybridgeGlass,
    createCurtainWallGlassMaterial('#4a768e', '#ffe4b8', nightUniform, 'shipsim-cw-skybridge-v1', 2.5, 3.8),
  );
  addPart(
    group,
    waterPool,
    new THREE.MeshStandardMaterial({ color: '#3b8da8', roughness: 0.14, metalness: 0.32 }),
  );
  addPart(
    group,
    foliage,
    new THREE.MeshStandardMaterial({ color: '#3d6334', roughness: 0.88, metalness: 0.0 }),
  );
  addPart(
    group,
    warmGlow,
    new THREE.MeshStandardMaterial({
      color: '#ffe8bf',
      emissive: '#ffcf82',
      emissiveIntensity: 0.85,
      roughness: 0.28,
      metalness: 0.1,
    }),
  );
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));

  return group;
}
