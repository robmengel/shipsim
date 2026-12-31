// Procedural Three.js 3D model of "The SS Chad" — a vintage 1960s/70s 14 ft (4.27 m)
// riveted Michigan semi-V aluminum utility boat (MC 0043 RG) fitted with a classic
// white Chrysler 35 HP tiller outboard motor.
//
// Modeled directly from reference photographs:
//   - Port bow 3/4 on trailer: rounded bulbous semi-V forefoot, pale seafoam/sage-white
//     exterior, sweeping riveted bare-aluminum chine seam under bow registration,
//     extruded rolled aluminum gunwale trim, [red-orange "14" MI] MC 0043 RG marking,
//     bow cap with winch eye & coiled tan painter rope.
//   - Starboard broadside afloat: two crisp horizontal stamped lapstrake hull ridges,
//     vivid sky-blue painted interior walls, 3 transverse aluminum bench seats with side
//     brackets, yellow 5-gal bucket with orange snap lid, black travel tumbler, gold can
//     on bow bench, red portable marine fuel tank, stowed oar along starboard sheer.
//   - Outboard (replaces trolling motor): late-1960s/early-70s Arctic White Chrysler 35 HP
//     boxy fiberglass cowl with Marine Blue & Classic Red stripes, Pentastar & "35" badge,
//     chrome latch & rear grab handle, streamlined white leg, cavitation plate, swept skeg,
//     animated 3-blade aluminum propeller, and port-side twist-grip tiller arm.
//
// Coordinate frame (1 unit = 1 meter):
//   Origin (0, 0, 0) at midships of 4.27 m LOA on static waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).
//   Split strictly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

export const SS_CHAD_SPECS = {
  loa: 4.27, // 14 ft
  beam: 1.56, // 5 ft 1 in
  depth: 0.62, // moulded keel-to-gunwale depth
  draft: 0.18, // static draft
  floorClearanceY: 0.035, // inner sole stays above y = 0 so water never clips inside
} as const;

export interface SsChadPalette {
  hullExterior: string;
  hullBottom: string;
  interiorBlue: string;
  aluminumRaw: string;
  cowlWhite: string;
  chryslerBlue: string;
  chryslerRed: string;
  plywood: string;
  fuelRed: string;
  bucketYellow: string;
  lidOrange: string;
  ropeTan: string;
  rubberBlack: string;
  oarWood: string;
  canGold: string;
  chrome: string;
}

export interface SsChadOptions {
  length?: number;
  beam?: number;
  depth?: number;
  draft?: number;
  /** Weathered aluminum intensity in [0, 1]. Default 0.52. */
  weathering?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  colors?: Partial<SsChadPalette>;
}

export interface SsChadEquipmentAnchors {
  sideSpanM: number;
  sideY: number;
  sideZ: number;
  mastForeY: number;
  mastForeZ: number;
  sternY: number;
  sternZ: number;
  searchlightOrigin: THREE.Vector3;
}

export interface SsChadParts {
  specs: typeof SS_CHAD_SPECS;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  outboardPivot: THREE.Group;
  propeller: THREE.Group;
  equipment: SsChadEquipmentAnchors;
  setWeathering: (level?: number) => void;
  dispose: () => void;
}

const DEFAULT_PALETTE: SsChadPalette = {
  hullExterior: '#cfd5ca', // weathered vintage seafoam/sage-tinted off-white
  hullBottom: '#b4bcb0',
  interiorBlue: '#59a7d4', // vivid robin's-egg / sky blue interior
  aluminumRaw: '#c2c9cf',
  cowlWhite: '#f1f0e8', // vintage Chrysler Arctic White fiberglass
  chryslerBlue: '#1c4f8a',
  chryslerRed: '#c82e25',
  plywood: '#8b6e4e',
  fuelRed: '#c92f26',
  bucketYellow: '#e5bf2a',
  lidOrange: '#ea6c28',
  ropeTan: '#a89677',
  rubberBlack: '#1f2327',
  oarWood: '#b38b59',
  canGold: '#d5b24d',
  chrome: '#dfe5ea',
};

interface SsChadShaderUniforms {
  uWeathering: { value: number };
}

interface PbrBufferSet {
  w: number;
  h: number;
  alb: Uint8Array<ArrayBuffer>;
  norm: Uint8Array<ArrayBuffer>;
  rgh: Uint8Array<ArrayBuffer>;
}

interface PbrMapSet {
  albedo: THREE.DataTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const n00 = hash2(x0, y0, seed);
  const n10 = hash2(x1, y0, seed);
  const n01 = hash2(x0, y1, seed);
  const n11 = hash2(x1, y1, seed);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v);
}

function fbmTile(u: number, v: number, baseFreq: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  for (let o = 0; o < 4; o++) {
    sum += amp * valueNoise(u * freq, v * freq, freq, seed + o * 31);
    freq *= 2;
    amp *= 0.5;
  }
  return sum;
}

function buildPbrBuffers(
  w: number,
  h: number,
  seed: number,
  baseHex: string,
  opts: {
    roughBase: number;
    roughVar: number;
    rivets?: boolean;
    brushX?: boolean;
    woodGrain?: boolean;
    scuff?: number;
  },
): PbrBufferSet {
  const col = new THREE.Color(baseHex);
  const br = Math.round(clamp01(col.r) * 255);
  const bg = Math.round(clamp01(col.g) * 255);
  const bb = Math.round(clamp01(col.b) * 255);
  const alb = new Uint8Array(w * h * 4);
  const heights = new Float32Array(w * h);
  const rgh = new Uint8Array(w * h * 4);

  for (let py = 0; py < h; py++) {
    const v = py / h;
    for (let px = 0; px < w; px++) {
      const u = px / w;
      const idx = py * w + px;
      const n1 = fbmTile(u, v, 8, seed);
      const n2 = fbmTile(u, v, 24, seed + 17);
      let hVal = (n1 - 0.5) * 0.25 + (n2 - 0.5) * 0.14;
      let lumMul = 0.96 + (n1 - 0.5) * 0.12;
      let rough = opts.roughBase + (n2 - 0.5) * opts.roughVar;

      if (opts.brushX) {
        const streak = valueNoise(u * 4, v * 64, 64, seed + 91) - 0.5;
        hVal += streak * 0.12;
        lumMul += streak * 0.08;
        rough += streak * 0.06;
      }
      if (opts.woodGrain) {
        const grain = Math.sin((v * 20 + n1 * 3.5) * Math.PI * 2) * 0.5 + 0.5;
        hVal += (grain - 0.5) * 0.3;
        lumMul *= 0.86 + grain * 0.24;
        rough += (grain - 0.5) * 0.12;
      }
      if (opts.rivets) {
        const rowDist = Math.min(Math.abs(v - 0.14), Math.abs(v - 0.52), Math.abs(v - 0.88));
        if (rowDist < 0.028) {
          const rx = ((u * 20) % 1) - 0.5;
          const ry = (rowDist / 0.028) * 0.5;
          const d = Math.hypot(rx * 1.15, ry);
          if (d < 0.28) {
            const dome = Math.cos((d / 0.28) * Math.PI * 0.5);
            hVal += dome * 0.65;
            lumMul += dome * 0.08;
            rough -= dome * 0.09;
          }
        }
      }
      if (opts.scuff && opts.scuff > 0) {
        const sMask = clamp01((n1 * 0.65 + n2 * 0.35 - 0.56) * 4.0) * opts.scuff;
        lumMul = lerp(lumMul, 0.84, sMask * 0.5);
        rough = lerp(rough, 0.82, sMask * 0.65);
      }

      heights[idx] = hVal;
      const p4 = idx * 4;
      alb[p4] = Math.min(255, Math.max(0, Math.round(br * lumMul)));
      alb[p4 + 1] = Math.min(255, Math.max(0, Math.round(bg * lumMul)));
      alb[p4 + 2] = Math.min(255, Math.max(0, Math.round(bb * lumMul)));
      alb[p4 + 3] = 255;

      const rByte = Math.min(255, Math.max(0, Math.round(clamp01(rough) * 255)));
      rgh[p4] = rByte;
      rgh[p4 + 1] = rByte;
      rgh[p4 + 2] = rByte;
      rgh[p4 + 3] = 255;
    }
  }

  const norm = new Uint8Array(w * h * 4);
  const strength = 2.6;
  for (let py = 0; py < h; py++) {
    const ym = (py - 1 + h) % h;
    const yp = (py + 1) % h;
    for (let px = 0; px < w; px++) {
      const xm = (px - 1 + w) % w;
      const xp = (px + 1) % w;
      const dx = (heights[py * w + xp]! - heights[py * w + xm]!) * strength;
      const dy = (heights[yp * w + px]! - heights[ym * w + px]!) * strength;
      const len = Math.hypot(dx, dy, 1);
      const p4 = (py * w + px) * 4;
      norm[p4] = Math.min(255, Math.max(0, Math.round((-dx / len * 0.5 + 0.5) * 255)));
      norm[p4 + 1] = Math.min(255, Math.max(0, Math.round((-dy / len * 0.5 + 0.5) * 255)));
      norm[p4 + 2] = Math.min(255, Math.max(0, Math.round((1 / len * 0.5 + 0.5) * 255)));
      norm[p4 + 3] = 255;
    }
  }

  return { w, h, alb, norm, rgh };
}

function makeDataTex(data: Uint8Array<ArrayBuffer>, w: number, h: number, srgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function createMapSet(buf: PbrBufferSet): PbrMapSet {
  return {
    albedo: makeDataTex(buf.alb, buf.w, buf.h, true),
    normal: makeDataTex(buf.norm, buf.w, buf.h, false),
    roughness: makeDataTex(buf.rgh, buf.w, buf.h, false),
  };
}

function attachShipLocalAttributes(geo: THREE.BufferGeometry, ox = 0, oy = 0, oz = 0): void {
  const pos = geo.getAttribute('position');
  if (!pos) return;
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const norm = geo.getAttribute('normal');
  const shipPos = new Float32Array(pos.count * 3);
  const shipNorm = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    shipPos[i * 3] = pos.getX(i) + ox;
    shipPos[i * 3 + 1] = pos.getY(i) + oy;
    shipPos[i * 3 + 2] = pos.getZ(i) + oz;
    shipNorm[i * 3] = norm ? norm.getX(i) : 0;
    shipNorm[i * 3 + 1] = norm ? norm.getY(i) : 1;
    shipNorm[i * 3 + 2] = norm ? norm.getZ(i) : 0;
  }
  geo.setAttribute('aShipPos', new THREE.BufferAttribute(shipPos, 3));
  geo.setAttribute('aShipNorm', new THREE.BufferAttribute(shipNorm, 3));
}

function applyTriplanarUVs(
  geo: THREE.BufferGeometry,
  tileU = 1.6,
  tileV = 0.8,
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
    const vx = pos.getX(i) + ox;
    const vy = pos.getY(i) + oy;
    const vz = pos.getZ(i) + oz;
    const ax = Math.abs(norm ? norm.getX(i) : 0);
    const ay = Math.abs(norm ? norm.getY(i) : 1);
    const az = Math.abs(norm ? norm.getZ(i) : 0);
    if (ay >= ax && ay >= az) {
      uvs[i * 2] = vx / tileU;
      uvs[i * 2 + 1] = vz / tileU;
    } else if (ax >= az) {
      uvs[i * 2] = vz / tileU;
      uvs[i * 2 + 1] = vy / tileV;
    } else {
      uvs[i * 2] = vx / tileU;
      uvs[i * 2 + 1] = vy / tileV;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  attachShipLocalAttributes(geo, ox, oy, oz);
}

function applyWeatherShader(
  mat: THREE.MeshStandardMaterial,
  variant: 'hull' | 'interior' | 'cowl' | 'metal',
  uniforms: SsChadShaderUniforms,
): void {
  mat.userData.ssChadWeatherShader = true;
  mat.customProgramCacheKey = () => `shipsim-ss-chad-weather-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWeathering = uniforms.uWeathering;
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
uniform float uWeathering;
varying vec3 vShipPos;
varying vec3 vShipNorm;
float scHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float scNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(scHash(i), scHash(i + vec2(1.0, 0.0)), f.x),
             mix(scHash(i + vec2(0.0, 1.0)), scHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float nA = scNoise(vShipPos.zy * 3.5 + vec2(1.7, -0.9));
  float nB = scNoise(vShipPos.xz * 7.2 + vec2(4.1, 2.3));
  float w = clamp(uWeathering, 0.0, 1.0);
  ${
    variant === 'hull'
      ? `float scum = (1.0 - smoothstep(-0.04, 0.14, vShipPos.y)) * (0.45 + 0.55 * nA) * w;
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.44, 0.36), scum * 0.42);
         float rub = smoothstep(0.55, 0.85, nB) * (0.3 + 0.7 * smoothstep(0.2, 0.46, vShipPos.y)) * w;
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.79, 0.80), rub * 0.22);`
      : variant === 'interior'
        ? `float wear = smoothstep(0.52, 0.88, nB) * (1.0 - smoothstep(0.02, 0.30, vShipPos.y)) * w;
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.66, 0.71, 0.74), wear * 0.35);
           diffuseColor.rgb *= (0.94 + 0.10 * smoothstep(-0.05, 0.45, vShipPos.y));`
        : variant === 'cowl'
          ? `float patina = smoothstep(0.6, 0.92, nA) * w;
             diffuseColor.rgb *= mix(1.0, 0.94, patina * 0.5);`
          : `float oxid = smoothstep(0.48, 0.86, nA * 0.7 + nB * 0.3) * w;
             diffuseColor.rgb *= mix(1.0, 0.85, oxid * 0.45);`
  }
}`,
      );
  };
}

// -----------------------------------------------------------------------------
// DOM-Guarded CanvasTexture Decals (safe under headless Node/Vitest)
// -----------------------------------------------------------------------------

function makeFallbackTexture(hex: string): THREE.DataTexture {
  const c = new THREE.Color(hex);
  const data = new Uint8Array([
    Math.round(clamp01(c.r) * 255),
    Math.round(clamp01(c.g) * 255),
    Math.round(clamp01(c.b) * 255),
    255,
  ]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBowRegTexture(isPort: boolean): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture('#cfd5ca');
  }
  const cw = 512;
  const ch = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return makeFallbackTexture('#cfd5ca');

  ctx.clearRect(0, 0, cw, ch);

  const drawMiSticker = (x: number, y: number, s: number) => {
    ctx.fillStyle = '#d1432b';
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = '#f4efe6';
    ctx.lineWidth = 4;
    ctx.strokeRect(x + 2, y + 2, s - 4, s - 4);
    ctx.fillStyle = '#f7f3eb';
    ctx.font = `bold ${Math.round(s * 0.22)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('MI', x + s * 0.5, y + 7);
    ctx.font = `900 ${Math.round(s * 0.58)}px Impact, "Arial Narrow", sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText('14', x + s * 0.5, y + s * 0.62);
  };

  ctx.fillStyle = '#181a1c';
  ctx.font = 'bold 74px "Arial Narrow", "Helvetica Neue", Impact, sans-serif';
  ctx.textBaseline = 'middle';

  if (isPort) {
    // Port bow: [14 MI] MC 0043 RG (reading forward -> aft)
    drawMiSticker(18, 22, 84);
    ctx.textAlign = 'left';
    ctx.fillText('MC 0043 RG', 118, 67);
  } else {
    // Starboard bow: MC 0043 RG [14 MI] (reading aft -> forward)
    ctx.textAlign = 'left';
    ctx.fillText('MC 0043 RG', 18, 67);
    drawMiSticker(410, 22, 84);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createNameplateTexture(label = 'THE SS CHAD'): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture('#cfd5ca');
  }
  const cw = 512;
  const ch = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return makeFallbackTexture('#cfd5ca');

  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = '#1c4f8a';
  ctx.fillRect(10, 18, cw - 20, ch - 36);
  ctx.strokeStyle = '#d8dee4';
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 22, cw - 28, ch - 44);

  ctx.fillStyle = '#f5f2ea';
  ctx.font = '900 58px Georgia, "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cw / 2, ch / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createChryslerSideTexture(mirrorWordmark = false): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture('#f1f0e8');
  }
  const cw = 512;
  const ch = 320;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return makeFallbackTexture('#f1f0e8');

  // Arctic White vintage fiberglass background
  ctx.fillStyle = '#f1f0e8';
  ctx.fillRect(0, 0, cw, ch);

  // Subtle top bevel tint
  const topGrad = ctx.createLinearGradient(0, 0, 0, 62);
  topGrad.addColorStop(0, '#faf9f3');
  topGrad.addColorStop(1, '#f1f0e8');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, cw, 62);

  // Classic late-60s / early-70s horizontal Chrysler racing bands
  ctx.fillStyle = '#1c4f8a'; // Marine Blue main band
  ctx.fillRect(0, 118, cw, 94);
  ctx.fillStyle = '#d9e0e6'; // Chrome trim pinstripe top/bottom
  ctx.fillRect(0, 111, cw, 7);
  ctx.fillRect(0, 212, cw, 7);
  ctx.fillStyle = '#c82e25'; // Classic Red accent band below
  ctx.fillRect(0, 224, cw, 34);
  ctx.fillStyle = '#1c4f8a'; // Thin lower pinstripe
  ctx.fillRect(0, 264, cw, 8);

  // Bold retro Chrysler wordmark
  ctx.fillStyle = '#f5f4ee';
  ctx.font = '900 58px "Arial Black", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('CHRYSLER', cw / 2 + (mirrorWordmark ? -10 : 10), 166);

  // Vintage "35" HP badge tucked neatly in the red band near front
  const badgeX = mirrorWordmark ? cw - 86 : 86;
  ctx.fillStyle = '#f5f4ee';
  ctx.font = '900 28px "Arial Black", sans-serif';
  ctx.fillText('35', badgeX, 241);
  ctx.fillStyle = '#1c4f8a';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('AUTOLECTRIC', cw / 2 + (mirrorWordmark ? -30 : 30), 241);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createChryslerFaceTexture(isRear: boolean): THREE.Texture {
  if (typeof document === 'undefined') {
    return makeFallbackTexture('#f1f0e8');
  }
  const cw = 256;
  const ch = 256;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return makeFallbackTexture('#f1f0e8');

  ctx.fillStyle = '#f1f0e8';
  ctx.fillRect(0, 0, cw, ch);

  // Wrap-around racing stripes
  ctx.fillStyle = '#1c4f8a';
  ctx.fillRect(0, 94, cw, 76);
  ctx.fillStyle = '#d9e0e6';
  ctx.fillRect(0, 88, cw, 6);
  ctx.fillRect(0, 170, cw, 6);
  ctx.fillStyle = '#c82e25';
  ctx.fillRect(0, 180, cw, 26);

  // Stylized Chrysler Pentastar badge
  const cx = cw / 2;
  const cy = isRear ? 132 : 128;
  const r = 24;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#dfe5ea';
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#1c4f8a';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
  }
  ctx.stroke();
  ctx.restore();

  // "35" HP badge
  ctx.fillStyle = '#f5f4ee';
  ctx.font = '900 22px "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('35', cx, 193);

  if (isRear) {
    // Upper louver intake slats
    ctx.fillStyle = '#20262c';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(46, 26 + i * 13, cw - 92, 6);
    }
  } else {
    ctx.fillStyle = '#1c4f8a';
    ctx.font = '900 26px "Arial Black", sans-serif';
    ctx.fillText('CHRYSLER', cx, 56);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// -----------------------------------------------------------------------------
// Hull Station Math (14 ft Michigan aluminum semi-V utility hull)
// -----------------------------------------------------------------------------

interface HullStation {
  z: number;
  u: number;
  ySheer: number;
  yChine: number;
  yKeel: number;
  halfGunwale: number;
  halfChine: number;
  yInnerFloor: number;
}

function makeHullEvaluator(L: number, B: number, D: number, T: number) {
  const halfL = L * 0.5;
  const sL = L / SS_CHAD_SPECS.loa;
  const sB = B / SS_CHAD_SPECS.beam;
  const sD = D / SS_CHAD_SPECS.depth;

  const evalStation = (uRaw: number): HullStation => {
    const u = clamp01(uRaw);
    const z = lerp(-halfL, halfL, u);

    // Classic utility boat sheer: higher at the bluff bow stem, low midship, slight kick at stern.
    const bowLift = 0.14 * Math.pow(1 - clamp01(u / 0.58), 2.1);
    const sternLift = 0.025 * Math.pow(clamp01((u - 0.55) / 0.45), 1.6);
    const ySheer = (D - T) + (bowLift + sternLift) * sD;

    // Generously rounded semi-V bow forefoot matching trailer & shore photos.
    let yKeel: number;
    if (u < 0.36) {
      const t = u / 0.36;
      yKeel = lerp(-T, ySheer - 0.05 * sD, Math.pow(1 - t, 2.25));
    } else {
      const t = (u - 0.36) / 0.64;
      yKeel = lerp(-T, -T + 0.055 * sD, t * t * 0.85);
    }

    // Sweeping riveted aluminum chine seam angling from beneath bow registration down midship.
    let yChine: number;
    if (u < 0.52) {
      const t = u / 0.52;
      yChine = lerp(ySheer - 0.18 * sD, -0.03 * sD, Math.pow(Math.sin(t * Math.PI * 0.5), 0.82));
    } else {
      const t = (u - 0.52) / 0.48;
      yChine = lerp(-0.03 * sD, 0.005 * sD, t);
    }
    yChine = Math.max(yChine, yKeel + 0.025 * sD);

    // Planform half-beam: full rounded bow widening smoothly to max beam at u=0.48, slight stern taper.
    let gunwaleFrac: number;
    if (u < 0.48) {
      const t = u / 0.48;
      gunwaleFrac = lerp(0.035, 1.0, Math.pow(Math.sin(t * Math.PI * 0.5), 0.62));
    } else {
      const t = (u - 0.48) / 0.52;
      gunwaleFrac = lerp(1.0, 0.87, Math.pow(t, 1.35));
    }
    const halfGunwale = (B * 0.5) * gunwaleFrac;
    const chineFrac = lerp(0.55, 0.85, clamp01(u / 0.25));
    const halfChine = halfGunwale * chineFrac;

    // Inner ribbed sole stays cleanly above static waterline (y = 0) so water never clips inside.
    const yInnerFloor = Math.max(SS_CHAD_SPECS.floorClearanceY * sD, yKeel + 0.075 * sD);

    return { z, u, ySheer, yChine, yKeel, halfGunwale, halfChine, yInnerFloor };
  };

  return { L, B, D, T, halfL, sL, sB, sD, evalStation };
}

/**
 * Evaluates a cross-section profile from port gunwale (-1) down to keel (0) and up to starboard gunwale (+1).
 * `withStrakes` adds the two crisp stamped horizontal lapstrake ridges seen in the shore photo.
 */
function sampleSectionPoints(
  st: HullStation,
  inset: number,
  withStrakes: boolean,
  sideOnly?: -1 | 1,
): Array<[x: number, y: number, uProf: number]> {
  const gw = Math.max(0.008, st.halfGunwale - inset);
  const ch = Math.max(0.006, st.halfChine - inset * 0.88);
  const yTop = st.ySheer - (inset > 0 ? 0.004 : 0);
  const yCh = inset > 0 ? Math.max(st.yChine + 0.022, st.yInnerFloor + 0.02) : st.yChine;
  const yBot = inset > 0 ? Math.max(st.yInnerFloor, st.yKeel + inset) : st.yKeel;

  const sideSamples = (sign: -1 | 1): Array<[number, number, number]> => {
    const pts: Array<[number, number, number]> = [];
    // Bottom panel (keel -> chine): slight semi-V rise
    const botSegs = 2;
    for (let i = 0; i <= botSegs; i++) {
      const t = i / botSegs;
      const x = sign * ch * t;
      const y = lerp(yBot, yCh, Math.pow(t, 0.9));
      pts.push([x, y, t * 0.35]);
    }
    if (withStrakes && inset === 0) {
      // Stamped lower lapstrake step at 0.34, upper lapstrake step at 0.67 of topside height
      const strakeSpec: Array<[number, number]> = [
        [0.0, 0.0],
        [0.31, 0.0],
        [0.34, 0.017],
        [0.39, 0.015],
        [0.41, 0.0],
        [0.64, 0.0],
        [0.67, 0.016],
        [0.72, 0.014],
        [0.74, 0.0],
        [1.0, 0.0],
      ];
      for (let i = 1; i < strakeSpec.length; i++) {
        const [f, out] = strakeSpec[i]!;
        const x = sign * (lerp(ch, gw, f) + out * clamp01(st.u / 0.16) * clamp01(1 - st.u * 0.05));
        const y = lerp(yCh, yTop, f);
        pts.push([x, y, 0.35 + f * 0.65]);
      }
    } else {
      const sideSegs = 3;
      for (let i = 1; i <= sideSegs; i++) {
        const f = i / sideSegs;
        pts.push([sign * lerp(ch, gw, f), lerp(yCh, yTop, f), 0.35 + f * 0.65]);
      }
    }
    return pts;
  };

  if (sideOnly === 1) return sideSamples(1);
  if (sideOnly === -1) return sideSamples(-1);

  const port = sideSamples(-1).reverse();
  const stbd = sideSamples(1);
  return [...port.slice(0, -1), ...stbd];
}

function buildLoftGeo(
  stations: HullStation[],
  sampler: (st: HullStation) => Array<[number, number, number]>,
  flipWinding: boolean,
  tileU = 1.6,
  tileV = 0.75,
): THREE.BufferGeometry {
  const rows = stations.map(sampler);
  const nCols = rows[0]!.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < stations.length; r++) {
    const st = stations[r]!;
    const row = rows[r]!;
    for (let c = 0; c < nCols; c++) {
      const [x, y, uProf] = row[c]!;
      positions.push(x, y, st.z);
      uvs.push(st.z / tileU, uProf / tileV);
    }
  }

  for (let r = 0; r < stations.length - 1; r++) {
    for (let c = 0; c < nCols - 1; c++) {
      const a = r * nCols + c;
      const b = a + 1;
      const d = (r + 1) * nCols + c;
      const e = d + 1;
      if (flipWinding) {
        indices.push(a, d, b, b, d, e);
      } else {
        indices.push(a, b, d, b, e, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  attachShipLocalAttributes(geo);
  return geo;
}

function buildCapStripGeo(
  stations: HullStation[],
  halfWidthAt: (st: HullStation) => number,
  yAt: (st: HullStation) => number,
  flipNormalDown = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]!;
    const hw = Math.max(0.006, halfWidthAt(st));
    const y = yAt(st);
    pos.push(-hw, y, st.z, hw, y, st.z);
    uvs.push(0, st.z, 1, st.z);
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    if (flipNormalDown) idx.push(a, b, c, b, d, c);
    else idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  attachShipLocalAttributes(geo);
  return geo;
}

function buildRimWallGeo(
  stations: HullStation[],
  side: -1 | 1,
  wallThick: number,
  railHeight: number,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]!;
    const xOut = side * (st.halfGunwale + 0.012);
    const xIn = side * (st.halfGunwale - wallThick - 0.006);
    const yTop = st.ySheer + railHeight;
    const yBot = st.ySheer - 0.022;
    pos.push(
      xOut, yBot, st.z,
      xOut, yTop, st.z,
      xIn, yTop, st.z,
      xIn, yBot, st.z,
    );
    const u = st.z * 1.4;
    uvs.push(u, 0, u, 0.35, u, 0.65, u, 1.0);
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const r0 = i * 4;
    const r1 = (i + 1) * 4;
    for (let k = 0; k < 3; k++) {
      const a = r0 + k;
      const b = r0 + k + 1;
      const c = r1 + k;
      const d = r1 + k + 1;
      if (side > 0) idx.push(a, b, c, b, d, c);
      else idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  attachShipLocalAttributes(geo);
  return geo;
}

function buildTransomGeo(st: HullStation, thick: number, notchDip: number, notchHalfW: number): THREE.BufferGeometry {
  const gw = st.halfGunwale;
  const ch = st.halfChine;
  const yTop = st.ySheer;
  const shape = new THREE.Shape();
  shape.moveTo(-gw, yTop);
  shape.lineTo(-notchHalfW - 0.06, yTop);
  shape.lineTo(-notchHalfW, yTop - notchDip);
  shape.lineTo(notchHalfW, yTop - notchDip);
  shape.lineTo(notchHalfW + 0.06, yTop);
  shape.lineTo(gw, yTop);
  shape.lineTo(ch, st.yChine);
  shape.lineTo(0, st.yKeel);
  shape.lineTo(-ch, st.yChine);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 4 });
  geo.translate(0, 0, st.z - thick);
  applyTriplanarUVs(geo, 1.2, 0.7);
  return geo;
}

function buildTubeGeo(points: THREE.Vector3[], radius: number, tubSegs = 20, radSegs = 8): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = new THREE.TubeGeometry(curve, tubSegs, radius, radSegs, false);
  applyTriplanarUVs(geo, 0.8, 0.8);
  return geo;
}

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  yCenter: number,
  z: number,
  tileU = 1.2,
  tileV = 0.8,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyTriplanarUVs(geo, tileU, tileV, x, yCenter, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, yCenter, z);
  return m;
}

function makeCyl(
  rTop: number,
  rBot: number,
  h: number,
  mat: THREE.Material,
  x: number,
  yCenter: number,
  z: number,
  segs = 14,
): THREE.Mesh {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
  applyTriplanarUVs(geo, 0.8, 0.8, x, yCenter, z);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, yCenter, z);
  return m;
}

// -----------------------------------------------------------------------------
// Main Builder
// -----------------------------------------------------------------------------

export function createSsChad(options: SsChadOptions = {}): THREE.Group {
  const L = options.length ?? SS_CHAD_SPECS.loa;
  const B = options.beam ?? SS_CHAD_SPECS.beam;
  const D = options.depth ?? SS_CHAD_SPECS.depth;
  const T = options.draft ?? SS_CHAD_SPECS.draft;
  const pal: SsChadPalette = { ...DEFAULT_PALETTE, ...(options.colors ?? {}) };
  const initialWeathering = clamp01(options.weathering ?? 0.52);

  const uniforms: SsChadShaderUniforms = {
    uWeathering: { value: initialWeathering },
  };

  // Paired Node-safe procedural PBR maps
  const hullMaps = createMapSet(
    buildPbrBuffers(128, 128, 101, pal.hullExterior, {
      roughBase: 0.44,
      roughVar: 0.16,
      rivets: true,
      scuff: 0.55,
    }),
  );
  const interiorMaps = createMapSet(
    buildPbrBuffers(128, 128, 202, pal.interiorBlue, {
      roughBase: 0.48,
      roughVar: 0.14,
      rivets: true,
      scuff: 0.42,
    }),
  );
  const aluminumMaps = createMapSet(
    buildPbrBuffers(128, 128, 303, pal.aluminumRaw, {
      roughBase: 0.34,
      roughVar: 0.15,
      brushX: true,
    }),
  );
  const woodMaps = createMapSet(
    buildPbrBuffers(128, 128, 404, pal.plywood, {
      roughBase: 0.72,
      roughVar: 0.18,
      woodGrain: true,
    }),
  );
  const cowlMaps = createMapSet(
    buildPbrBuffers(128, 128, 505, pal.cowlWhite, {
      roughBase: 0.24,
      roughVar: 0.08,
      scuff: 0.22,
    }),
  );

  // Materials
  const mHull = new THREE.MeshStandardMaterial({
    map: hullMaps.albedo,
    normalMap: hullMaps.normal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: hullMaps.roughness,
    roughness: 0.72,
    metalness: 0.22,
    side: THREE.FrontSide,
  });
  applyWeatherShader(mHull, 'hull', uniforms);

  const mInterior = new THREE.MeshStandardMaterial({
    map: interiorMaps.albedo,
    normalMap: interiorMaps.normal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: interiorMaps.roughness,
    roughness: 0.68,
    metalness: 0.18,
    side: THREE.FrontSide,
  });
  applyWeatherShader(mInterior, 'interior', uniforms);

  const mAluminum = new THREE.MeshStandardMaterial({
    map: aluminumMaps.albedo,
    normalMap: aluminumMaps.normal,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: aluminumMaps.roughness,
    roughness: 0.46,
    metalness: 0.72,
  });
  applyWeatherShader(mAluminum, 'metal', uniforms);

  const mWood = new THREE.MeshStandardMaterial({
    map: woodMaps.albedo,
    normalMap: woodMaps.normal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: woodMaps.roughness,
    roughness: 0.85,
    metalness: 0.04,
  });

  const mCowlWhite = new THREE.MeshStandardMaterial({
    map: cowlMaps.albedo,
    normalMap: cowlMaps.normal,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: cowlMaps.roughness,
    roughness: 0.34,
    metalness: 0.12,
  });
  applyWeatherShader(mCowlWhite, 'cowl', uniforms);

  const mChrome = new THREE.MeshStandardMaterial({
    color: pal.chrome,
    roughness: 0.16,
    metalness: 0.92,
  });
  const mRubber = new THREE.MeshStandardMaterial({ color: pal.rubberBlack, roughness: 0.88, metalness: 0.04 });
  const mFuelRed = new THREE.MeshStandardMaterial({ color: pal.fuelRed, roughness: 0.38, metalness: 0.08 });
  const mBucketYellow = new THREE.MeshStandardMaterial({ color: pal.bucketYellow, roughness: 0.46, metalness: 0.05 });
  const mLidOrange = new THREE.MeshStandardMaterial({ color: pal.lidOrange, roughness: 0.42, metalness: 0.05 });
  const mRope = new THREE.MeshStandardMaterial({ color: pal.ropeTan, roughness: 0.92, metalness: 0.0 });
  const mOar = new THREE.MeshStandardMaterial({ color: pal.oarWood, roughness: 0.65, metalness: 0.05 });
  const mCanGold = new THREE.MeshStandardMaterial({ color: pal.canGold, roughness: 0.28, metalness: 0.72 });
  const mChryslerBlue = new THREE.MeshStandardMaterial({ color: pal.chryslerBlue, roughness: 0.28, metalness: 0.18 });
  const mChryslerRed = new THREE.MeshStandardMaterial({ color: pal.chryslerRed, roughness: 0.30, metalness: 0.14 });
  const mTumbler = new THREE.MeshStandardMaterial({ color: '#1b1e22', roughness: 0.38, metalness: 0.45 });

  // DOM-guarded CanvasTexture decals
  const portRegTex = createBowRegTexture(true);
  const stbdRegTex = createBowRegTexture(false);
  const nameTex = createNameplateTexture('THE SS CHAD');
  const cowlPortTex = createChryslerSideTexture(false);
  const cowlStbdTex = createChryslerSideTexture(true);
  const cowlFrontTex = createChryslerFaceTexture(false);
  const cowlRearTex = createChryslerFaceTexture(true);

  const mPortReg = new THREE.MeshStandardMaterial({
    map: portRegTex,
    transparent: true,
    alphaTest: 0.15,
    roughness: 0.55,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mStbdReg = new THREE.MeshStandardMaterial({
    map: stbdRegTex,
    transparent: true,
    alphaTest: 0.15,
    roughness: 0.55,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mNameplate = new THREE.MeshStandardMaterial({
    map: nameTex,
    transparent: true,
    alphaTest: 0.2,
    roughness: 0.45,
    metalness: 0.15,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mCowlPort = new THREE.MeshStandardMaterial({ map: cowlPortTex, roughness: 0.26, metalness: 0.12 });
  const mCowlStbd = new THREE.MeshStandardMaterial({ map: cowlStbdTex, roughness: 0.26, metalness: 0.12 });
  const mCowlFront = new THREE.MeshStandardMaterial({ map: cowlFrontTex, roughness: 0.26, metalness: 0.12 });
  const mCowlRear = new THREE.MeshStandardMaterial({ map: cowlRearTex, roughness: 0.26, metalness: 0.12 });

  const trackedMats: Array<{ mat: THREE.MeshStandardMaterial; r0: number; r1: number; n0: number; n1: number }> = [
    { mat: mHull, r0: 0.56, r1: 0.88, n0: 0.35, n1: 0.85 },
    { mat: mInterior, r0: 0.54, r1: 0.84, n0: 0.28, n1: 0.72 },
    { mat: mAluminum, r0: 0.32, r1: 0.64, n0: 0.22, n1: 0.64 },
    { mat: mWood, r0: 0.72, r1: 0.96, n0: 0.4, n1: 0.85 },
    { mat: mCowlWhite, r0: 0.20, r1: 0.48, n0: 0.16, n1: 0.48 },
  ];

  // Root & strict fore/aft groups split cleanly at z = 0
  const root = new THREE.Group();
  root.name = 'TheSsChad';
  const foreGroup = new THREE.Group();
  foreGroup.name = 'ForeGroup';
  const aftGroup = new THREE.Group();
  aftGroup.name = 'AftGroup';
  root.add(foreGroup, aftGroup);

  const hull = makeHullEvaluator(L, B, D, T);
  const { evalStation, halfL, sL, sB, sD } = hull;

  const makeStationSlice = (u0: number, u1: number, count: number): HullStation[] => {
    const arr: HullStation[] = [];
    for (let i = 0; i <= count; i++) arr.push(evalStation(lerp(u0, u1, i / count)));
    return arr;
  };
  const foreStations = makeStationSlice(0.0, 0.5, 22);
  const aftStations = makeStationSlice(0.5, 1.0, 20);
  const wallThick = 0.026 * sB;

  // 1. Lofted hull outer shell (weathered pale sage-white + lapstrake ridges) & inner sky-blue shell
  for (const [grp, sts] of [
    [foreGroup, foreStations],
    [aftGroup, aftStations],
  ] as const) {
    // Outer shell (CCW outward)
    grp.add(
      new THREE.Mesh(
        buildLoftGeo(sts, (st) => sampleSectionPoints(st, 0, true), false, 1.4, 0.75),
        mHull,
      ),
    );
    // Inner painted sky-blue hull liner
    grp.add(
      new THREE.Mesh(
        buildLoftGeo(sts, (st) => sampleSectionPoints(st, wallThick, false), true, 1.4, 0.75),
        mInterior,
      ),
    );
    // Inner floorboard sole (sky blue) cleanly above y = 0 waterline
    grp.add(
      new THREE.Mesh(
        buildCapStripGeo(
          sts,
          (st) => Math.max(0.01, st.halfChine * 0.88 - wallThick),
          (st) => st.yInnerFloor + 0.004,
          false,
        ),
        mInterior,
      ),
    );
    // Extruded rolled bare-aluminum gunwale rub-rail molding (port & starboard)
    for (const side of [-1, 1] as const) {
      grp.add(new THREE.Mesh(buildRimWallGeo(sts, side, wallThick, 0.028 * sD), mAluminum));
      // Sweeping riveted bare-aluminum chine seam strip matching photo 1
      const chinePts = sts.map((st) => new THREE.Vector3(side * (st.halfChine + 0.008), st.yChine, st.z));
      grp.add(new THREE.Mesh(buildTubeGeo(chinePts, 0.011 * sB, 22, 6), mAluminum));
      // Thin keel rub-strip along bottom centerline
      if (side === 1) {
        const keelPts = sts.map((st) => new THREE.Vector3(0, st.yKeel - 0.006, st.z));
        grp.add(new THREE.Mesh(buildTubeGeo(keelPts, 0.012 * sB, 22, 6), mAluminum));
      }
    }
  }

  // Solid stem cap bar closing the sharp bow tip inside foreGroup
  const stBow = evalStation(0);
  const stemPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 10; i++) {
    const st = evalStation((i / 10) * 0.14);
    stemPts.push(new THREE.Vector3(0, st.yKeel - 0.008, st.z));
  }
  foreGroup.add(new THREE.Mesh(buildTubeGeo(stemPts, 0.019 * sB, 14, 8), mAluminum));

  // Transom wall (aftGroup, at z = +halfL) with subtle outboard cutout dip
  const stStern = evalStation(1);
  const transomThick = 0.036 * sL;
  aftGroup.add(new THREE.Mesh(buildTransomGeo(stStern, transomThick, 0.045 * sD, 0.24 * sB), mHull));
  // Inner transom sky-blue face liner
  const innerSternSt: HullStation = {
    ...stStern,
    z: stStern.z - transomThick - 0.001,
    halfGunwale: stStern.halfGunwale - wallThick,
    halfChine: stStern.halfChine - wallThick,
  };
  aftGroup.add(new THREE.Mesh(buildTransomGeo(innerSternSt, 0.012 * sL, 0.045 * sD, 0.24 * sB), mInterior));

  // Wooden transom motor mounting pad (exterior + interior clamp boards)
  const padY = stStern.ySheer - 0.16 * sD;
  aftGroup.add(makeBox(0.46 * sB, 0.28 * sD, 0.022 * sL, mWood, 0, padY, stStern.z + 0.012 * sL));
  aftGroup.add(makeBox(0.44 * sB, 0.24 * sD, 0.022 * sL, mWood, 0, padY + 0.01 * sD, stStern.z - transomThick - 0.014 * sL));

  // Aluminum transom corner gussets & stern knee brace
  for (const side of [-1, 1] as const) {
    aftGroup.add(
      makeBox(0.14 * sB, 0.028 * sD, 0.18 * sL, mAluminum, side * (stStern.halfGunwale - 0.08 * sB), stStern.ySheer + 0.015 * sD, stStern.z - 0.08 * sL),
    );
  }
  const knee = makeBox(0.032 * sB, 0.34 * sD, 0.26 * sL, mAluminum, 0, stStern.yInnerFloor + 0.16 * sD, stStern.z - 0.14 * sL);
  knee.rotation.x = 0.25;
  aftGroup.add(knee);

  // 2. Triangular cast-aluminum bow deck cap, grab handle, winch eye & coiled bow painter rope
  const bowCapStations = makeStationSlice(0.0, 0.11, 8);
  foreGroup.add(
    new THREE.Mesh(
      buildCapStripGeo(bowCapStations, (st) => st.halfGunwale + 0.01, (st) => st.ySheer + 0.024 * sD, false),
      mAluminum,
    ),
  );
  // Bow carry handle across fore cap
  foreGroup.add(
    new THREE.Mesh(
      buildTubeGeo(
        [
          new THREE.Vector3(-0.075 * sB, stBow.ySheer + 0.022 * sD, -halfL + 0.18 * sL),
          new THREE.Vector3(-0.065 * sB, stBow.ySheer + 0.056 * sD, -halfL + 0.18 * sL),
          new THREE.Vector3(0.065 * sB, stBow.ySheer + 0.056 * sD, -halfL + 0.18 * sL),
          new THREE.Vector3(0.075 * sB, stBow.ySheer + 0.022 * sD, -halfL + 0.18 * sL),
        ],
        0.01 * sB,
        12,
        6,
      ),
      mChrome,
    ),
  );
  // Stem U-bolt winch eye
  const eyeZ = -halfL + 0.08 * sL;
  const eyeY = stBow.ySheer - 0.12 * sD;
  const winchEye = new THREE.Mesh(new THREE.TorusGeometry(0.032 * sB, 0.008 * sB, 8, 12), mChrome);
  winchEye.position.set(0, eyeY, eyeZ - 0.04 * sL);
  winchEye.rotation.y = Math.PI / 2;
  foreGroup.add(winchEye);
  // Coiled tan braided bow painter rope resting on bow cap
  const ropePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 28; i++) {
    const t = i / 28;
    const ang = t * Math.PI * 5.0;
    const rad = (0.045 + t * 0.075) * sB;
    ropePts.push(
      new THREE.Vector3(
        Math.cos(ang) * rad + 0.04 * sB,
        stBow.ySheer + 0.03 * sD + t * 0.012,
        -halfL + 0.31 * sL + Math.sin(ang) * rad,
      ),
    );
  }
  foreGroup.add(new THREE.Mesh(buildTubeGeo(ropePts, 0.009 * sB, 30, 6), mRope));

  // 3. Transverse aluminum floor ribs & longitudinal slats (kept strictly clear of z = 0)
  const ribFracs = [0.22, 0.34, 0.46, 0.56, 0.68, 0.80, 0.90];
  for (const uf of ribFracs) {
    const st = evalStation(uf);
    const grp = st.z < 0 ? foreGroup : aftGroup;
    const ribW = Math.max(0.2, (st.halfChine - wallThick) * 1.9);
    grp.add(makeBox(ribW, 0.022 * sD, 0.034 * sL, mAluminum, 0, st.yInnerFloor + 0.014 * sD, st.z));
    for (const side of [-1, 1] as const) {
      const sideRib = makeBox(0.022 * sB, (st.ySheer - st.yInnerFloor) * 0.72, 0.028 * sL, mAluminum, side * lerp(st.halfChine, st.halfGunwale, 0.45), lerp(st.yInnerFloor, st.ySheer, 0.42), st.z);
      sideRib.rotation.z = -side * 0.19;
      grp.add(sideRib);
    }
  }
  // Longitudinal bare aluminum slat boards along cockpit floor
  for (const lx of [-0.26, -0.09, 0.09, 0.26]) {
    foreGroup.add(makeBox(0.075 * sB, 0.012 * sD, 1.32 * sL, mAluminum, lx * sB, SS_CHAD_SPECS.floorClearanceY * sD + 0.022 * sD, -0.68 * sL));
    aftGroup.add(makeBox(0.075 * sB, 0.012 * sD, 1.88 * sL, mAluminum, lx * sB, SS_CHAD_SPECS.floorClearanceY * sD + 0.022 * sD, 0.96 * sL));
  }

  // 4. Three transverse aluminum bench seats with side brackets (no seat straddles z = 0)
  const addBench = (grp: THREE.Group, uCenter: number, depthM: number) => {
    const st = evalStation(uCenter);
    const benchW = (st.halfGunwale - wallThick - 0.012) * 1.84;
    const seatY = st.ySheer - 0.145 * sD;
    const thick = 0.042 * sD;
    // Aluminum top plank + side skirt box
    grp.add(makeBox(benchW, thick, depthM, mAluminum, 0, seatY, st.z));
    grp.add(makeBox(benchW * 0.96, 0.07 * sD, depthM * 0.88, mInterior, 0, seatY - 0.055 * sD, st.z));
    // Vertical aluminum seat-to-gunwale support straps visible in both photos
    for (const side of [-1, 1] as const) {
      grp.add(makeBox(0.018 * sB, 0.15 * sD, 0.04 * sL, mAluminum, side * (benchW * 0.49), seatY + 0.065 * sD, st.z));
    }
    return { st, seatY: seatY + thick * 0.5, benchW };
  };

  const fwdBench = addBench(foreGroup, 0.22, 0.24 * sL); // z ~ -1.19 m
  const midBench = addBench(aftGroup, 0.55, 0.26 * sL); // z ~ +0.21 m (cleanly > +0.05)
  const sternBench = addBench(aftGroup, 0.86, 0.28 * sL); // z ~ +1.54 m

  // Oarlock sockets mounted on gunwales just aft of mid bench
  for (const side of [-1, 1] as const) {
    const stOar = evalStation(0.61);
    aftGroup.add(makeBox(0.055 * sB, 0.04 * sD, 0.065 * sL, mAluminum, side * (stOar.halfGunwale - 0.008), stOar.ySheer + 0.025 * sD, stOar.z));
    aftGroup.add(makeCyl(0.016 * sB, 0.016 * sB, 0.055 * sD, mChrome, side * (stOar.halfGunwale - 0.008), stOar.ySheer + 0.045 * sD, stOar.z, 10));
  }

  // 5. Authentic Photo Props
  // (a) Yellow 5-gallon pail with bright orange snap-on lid & wire handle by middle bench
  const bucketX = 0.22 * sB;
  const bucketZ = midBench.st.z + 0.18 * sL;
  const bucketBaseY = midBench.st.yInnerFloor + 0.028 * sD;
  aftGroup.add(makeCyl(0.145 * sB, 0.125 * sB, 0.36 * sD, mBucketYellow, bucketX, bucketBaseY + 0.18 * sD, bucketZ, 16));
  aftGroup.add(makeCyl(0.155 * sB, 0.155 * sB, 0.036 * sD, mLidOrange, bucketX, bucketBaseY + 0.368 * sD, bucketZ, 16));
  const bail = new THREE.Mesh(new THREE.TorusGeometry(0.148 * sB, 0.006 * sB, 6, 16, Math.PI), mChrome);
  bail.position.set(bucketX, bucketBaseY + 0.31 * sD, bucketZ);
  bail.rotation.x = 1.15;
  aftGroup.add(bail);

  // (b) Matte-black insulated travel tumbler sitting on middle bench next to bucket
  aftGroup.add(makeCyl(0.044 * sB, 0.038 * sB, 0.19 * sD, mTumbler, 0.05 * sB, midBench.seatY + 0.095 * sD, midBench.st.z + 0.02 * sL, 12));
  aftGroup.add(makeCyl(0.046 * sB, 0.046 * sB, 0.022 * sD, mRubber, 0.05 * sB, midBench.seatY + 0.195 * sD, midBench.st.z + 0.02 * sL, 12));

  // (c) Gold beverage can resting on forward bench
  foreGroup.add(makeCyl(0.032 * sB, 0.032 * sB, 0.12 * sD, mCanGold, 0.20 * sB, fwdBench.seatY + 0.06 * sD, fwdBench.st.z + 0.02 * sL, 12));
  foreGroup.add(makeCyl(0.030 * sB, 0.032 * sB, 0.008 * sD, mChrome, 0.20 * sB, fwdBench.seatY + 0.124 * sD, fwdBench.st.z + 0.02 * sL, 12));

  // (d) Molded red 6-gallon marine portable fuel tank behind stern bench + black primer-bulb hose
  const tankX = -0.34 * sB;
  const tankZ = stStern.z - 0.31 * sL;
  const tankY = stStern.yInnerFloor + 0.026 * sD;
  aftGroup.add(makeBox(0.32 * sB, 0.23 * sD, 0.24 * sL, mFuelRed, tankX, tankY + 0.115 * sD, tankZ));
  aftGroup.add(makeCyl(0.036 * sB, 0.036 * sB, 0.042 * sD, mRubber, tankX + 0.07 * sB, tankY + 0.248 * sD, tankZ, 10));
  const hosePts = [
    new THREE.Vector3(tankX + 0.10 * sB, tankY + 0.23 * sD, tankZ + 0.04 * sL),
    new THREE.Vector3(-0.22 * sB, tankY + 0.26 * sD, stStern.z - 0.16 * sL),
    new THREE.Vector3(-0.14 * sB, stStern.ySheer + 0.03 * sD, stStern.z - 0.05 * sL),
    new THREE.Vector3(-0.10 * sB, stStern.ySheer + 0.08 * sD, stStern.z + 0.04 * sL),
  ];
  aftGroup.add(new THREE.Mesh(buildTubeGeo(hosePts, 0.01 * sB, 18, 6), mRubber));
  // Inline black rubber primer bulb on fuel line
  const bulb = makeCyl(0.022 * sB, 0.022 * sB, 0.095 * sL, mRubber, -0.22 * sB, tankY + 0.262 * sD, stStern.z - 0.155 * sL, 10);
  bulb.rotation.x = Math.PI / 2;
  aftGroup.add(bulb);

  // (e) Stowed wooden oar resting inside starboard sheer (strictly inside aftGroup, z >= +0.08)
  const oarX = 0.56 * sB;
  const oarY = sternBench.seatY + 0.035 * sD;
  const oarShaft = makeCyl(0.017 * sB, 0.019 * sB, 1.48 * sL, mOar, oarX, oarY, 0.84 * sL, 10);
  oarShaft.rotation.x = Math.PI / 2;
  aftGroup.add(oarShaft);
  aftGroup.add(makeBox(0.115 * sB, 0.018 * sD, 0.40 * sL, mOar, oarX, oarY, 1.74 * sL));

  // 6. Authentic Michigan Registration Decals ("MC 0043 RG" + Red-Orange "14" MI square) on BOTH bows
  const buildConformingRegStrip = (isPort: boolean) => {
    const side = isPort ? -1 : 1;
    const u0 = 0.045;
    const u1 = 0.265;
    const segs = 12;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const u = isPort ? lerp(u0, u1, f) : lerp(u1, u0, f);
      const st = evalStation(u);
      const prof = sampleSectionPoints(st, 0, true, side);
      // Sample top sheer band just below rolled aluminum gunwale
      const [xHi, yHi] = prof[prof.length - 1]!;
      const [xLo, yLo] = prof[prof.length - 4]!;
      const yTop = st.ySheer - 0.024 * sD;
      const yBot = st.ySheer - 0.155 * sD;
      const tTop = clamp01((yTop - yLo) / Math.max(1e-4, yHi - yLo));
      const tBot = clamp01((yBot - yLo) / Math.max(1e-4, yHi - yLo));
      const xoT = lerp(xLo, xHi, tTop) + side * 0.014;
      const xoB = lerp(xLo, xHi, tBot) + side * 0.016;
      pos.push(xoB, yBot, st.z, xoT, yTop, st.z);
      uvs.push(f, 0, f, 1);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, isPort ? mPortReg : mStbdReg);
  };
  foreGroup.add(buildConformingRegStrip(true));
  foreGroup.add(buildConformingRegStrip(false));

  // "THE SS CHAD" transom & aft quarter nameplates
  for (const side of [-1, 1] as const) {
    const u0 = 0.78;
    const u1 = 0.96;
    const segs = 6;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const f = i / segs;
      const u = side < 0 ? lerp(u0, u1, f) : lerp(u1, u0, f);
      const st = evalStation(u);
      const yTop = st.ySheer - 0.03 * sD;
      const yBot = st.ySheer - 0.145 * sD;
      const xTop = side * (lerp(st.halfChine, st.halfGunwale, 0.92) + 0.015);
      const xBot = side * (lerp(st.halfChine, st.halfGunwale, 0.72) + 0.016);
      pos.push(xBot, yBot, st.z, xTop, yTop, st.z);
      uvs.push(f, 0, f, 1);
    }
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    aftGroup.add(new THREE.Mesh(geo, mNameplate));
  }

  // Small compact bow bi-color nav light housing & stern removable white pole light
  const bowLightY = stBow.ySheer + 0.04 * sD;
  foreGroup.add(makeCyl(0.032 * sB, 0.042 * sB, 0.045 * sD, mChrome, 0, bowLightY, -halfL + 0.12 * sL, 10));
  const sternPoleZ = stStern.z - 0.09 * sL;
  const sternPoleX = 0.44 * sB;
  aftGroup.add(makeCyl(0.011 * sB, 0.011 * sB, 0.72 * sD, mChrome, sternPoleX, stStern.ySheer + 0.36 * sD, sternPoleZ, 8));
  aftGroup.add(makeCyl(0.026 * sB, 0.026 * sB, 0.055 * sD, mCowlWhite, sternPoleX, stStern.ySheer + 0.74 * sD, sternPoleZ, 10));

  // 7. Stationary Transom Outboard C-Clamp Bracket + Twin Thumbscrews
  const kingpinZ = stStern.z + 0.06 * sL;
  const kingpinY = stStern.ySheer - 0.04 * sD;
  aftGroup.add(makeBox(0.24 * sB, 0.14 * sD, 0.075 * sL, mAluminum, 0, kingpinY - 0.04 * sD, stStern.z + 0.025 * sL));
  for (const side of [-1, 1] as const) {
    // Inner clamp leg & T-handle thumbscrew pressing against transom wood pad
    aftGroup.add(makeBox(0.036 * sB, 0.18 * sD, 0.03 * sL, mAluminum, side * 0.08 * sB, kingpinY - 0.08 * sD, stStern.z - transomThick - 0.026 * sL));
    const screwShaft = makeCyl(0.008 * sB, 0.008 * sB, 0.06 * sL, mChrome, side * 0.08 * sB, kingpinY - 0.11 * sD, stStern.z - transomThick - 0.056 * sL, 8);
    screwShaft.rotation.x = Math.PI / 2;
    aftGroup.add(screwShaft);
    aftGroup.add(makeBox(0.065 * sB, 0.016 * sD, 0.016 * sL, mChrome, side * 0.08 * sB, kingpinY - 0.11 * sD, stStern.z - transomThick - 0.085 * sL));
  }

  // 8. Vintage White Chrysler 35 HP Outboard Motor (pivots cleanly as rudders[0])
  const outboardPivot = new THREE.Group();
  outboardPivot.name = 'ChryslerOutboardPivot';
  outboardPivot.position.set(0, kingpinY, kingpinZ);
  aftGroup.add(outboardPivot);

  // Lower motor pan + black rubber cowl separation gasket
  const panY = 0.08 * sD;
  outboardPivot.add(makeBox(0.29 * sB, 0.095 * sD, 0.42 * sL, mCowlWhite, 0, panY, 0.11 * sL));
  outboardPivot.add(makeBox(0.302 * sB, 0.018 * sD, 0.432 * sL, mRubber, 0, panY + 0.052 * sD, 0.11 * sL));

  // Sculpted boxy late-60s / early-70s Chrysler Arctic White fiberglass cowling
  const cowlW = 0.305 * sB;
  const cowlH = 0.285 * sD;
  const cowlLen = 0.435 * sL;
  const cowlY = panY + 0.058 * sD + cowlH * 0.5;
  const cowlZ = 0.115 * sL;
  const cowlGeo = new THREE.BoxGeometry(cowlW, cowlH, cowlLen);
  attachShipLocalAttributes(cowlGeo, 0, cowlY, cowlZ);
  const cowlMats: THREE.Material[] = [
    mCowlStbd, // +X starboard
    mCowlPort, // -X port
    mCowlWhite, // +Y top
    mCowlWhite, // -Y bottom
    mCowlRear, // +Z rear (louvers + handle side)
    mCowlFront, // -Z front (facing boat)
  ];
  const cowlMesh = new THREE.Mesh(cowlGeo, cowlMats);
  cowlMesh.position.set(0, cowlY, cowlZ);
  outboardPivot.add(cowlMesh);

  // Beveled flat Chrysler crown cap sitting flush on top of the boxy cowling
  outboardPivot.add(makeBox(cowlW * 0.86, 0.032 * sD, cowlLen * 0.88, mCowlWhite, 0, cowlY + cowlH * 0.5 + 0.014 * sD, cowlZ));
  // Subtle blue racing stripe accent along crown bevel
  outboardPivot.add(makeBox(cowlW * 0.56, 0.01 * sD, cowlLen * 0.72, mChryslerBlue, 0, cowlY + cowlH * 0.5 + 0.03 * sD, cowlZ));
  // Rear chrome carry handle
  outboardPivot.add(
    new THREE.Mesh(
      buildTubeGeo(
        [
          new THREE.Vector3(-0.08 * sB, cowlY + 0.08 * sD, cowlZ + cowlLen * 0.5),
          new THREE.Vector3(-0.075 * sB, cowlY + 0.08 * sD, cowlZ + cowlLen * 0.5 + 0.045 * sL),
          new THREE.Vector3(0.075 * sB, cowlY + 0.08 * sD, cowlZ + cowlLen * 0.5 + 0.045 * sL),
          new THREE.Vector3(0.08 * sB, cowlY + 0.08 * sD, cowlZ + cowlLen * 0.5),
        ],
        0.011 * sB,
        12,
        6,
      ),
      mChrome,
    ),
  );
  // Front chrome cowl latch & recoil starter pull knob
  outboardPivot.add(makeBox(0.055 * sB, 0.025 * sD, 0.028 * sL, mChrome, 0, panY + 0.05 * sD, cowlZ - cowlLen * 0.5 - 0.014 * sL));
  outboardPivot.add(makeBox(0.068 * sB, 0.02 * sD, 0.022 * sL, mRubber, -0.07 * sB, panY + 0.085 * sD, cowlZ - cowlLen * 0.5 - 0.018 * sL));

  // Streamlined white mid-section exhaust housing leg extending below static waterline
  const legShape = new THREE.Shape();
  legShape.moveTo(-0.058 * sB, -0.08 * sL);
  legShape.quadraticCurveTo(0, -0.115 * sL, 0.058 * sB, -0.08 * sL);
  legShape.lineTo(0.046 * sB, 0.14 * sL);
  legShape.quadraticCurveTo(0, 0.165 * sL, -0.046 * sB, 0.14 * sL);
  legShape.closePath();
  const legHeight = 0.54 * sD;
  const legGeo = new THREE.ExtrudeGeometry(legShape, { depth: legHeight, bevelEnabled: false, curveSegments: 8 });
  legGeo.rotateX(Math.PI / 2);
  legGeo.translate(0, panY - 0.04 * sD, 0.06 * sL);
  applyTriplanarUVs(legGeo, 0.5, 0.5);
  outboardPivot.add(new THREE.Mesh(legGeo, mCowlWhite));

  // Thin red stripe collar right beneath the pan
  outboardPivot.add(makeBox(0.11 * sB, 0.025 * sD, 0.22 * sL, mChryslerRed, 0, panY - 0.052 * sD, 0.07 * sL));
  // Exhaust relief port snout near upper back of leg
  outboardPivot.add(makeBox(0.055 * sB, 0.042 * sD, 0.045 * sL, mRubber, 0, panY - 0.14 * sD, 0.22 * sL));

  // Horizontal anti-ventilation (cavitation) plate + small white steering trim tab
  const cavY = panY - legHeight - 0.025 * sD;
  outboardPivot.add(makeBox(0.195 * sB, 0.016 * sD, 0.34 * sL, mCowlWhite, 0, cavY, 0.095 * sL));
  outboardPivot.add(makeBox(0.02 * sB, 0.045 * sD, 0.065 * sL, mAluminum, 0, cavY - 0.026 * sD, 0.21 * sL));

  // Bullet torpedo gearcase housing (lower unit)
  const bulletY = cavY - 0.105 * sD;
  const bullet = makeCyl(0.042 * sB, 0.052 * sB, 0.26 * sL, mCowlWhite, 0, bulletY, 0.045 * sL, 14);
  bullet.rotation.x = Math.PI / 2;
  outboardPivot.add(bullet);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.048 * sB, 12, 10), mCowlWhite);
  nose.scale.set(1, 1, 1.5);
  nose.position.set(0, bulletY, -0.075 * sL);
  attachShipLocalAttributes(nose.geometry, 0, bulletY, -0.075 * sL);
  outboardPivot.add(nose);

  // Swept hydrofoil skeg protecting the propeller
  const skegShape = new THREE.Shape();
  skegShape.moveTo(0, 0);
  skegShape.lineTo(0.19 * sL, 0);
  skegShape.lineTo(0.22 * sL, -0.145 * sD);
  skegShape.lineTo(0.10 * sL, -0.145 * sD);
  skegShape.lineTo(0, -0.02 * sD);
  skegShape.closePath();
  const skegGeo = new THREE.ExtrudeGeometry(skegShape, { depth: 0.014 * sB, bevelEnabled: false });
  skegGeo.rotateY(-Math.PI / 2);
  skegGeo.translate(0.007 * sB, bulletY - 0.02 * sD, -0.05 * sL);
  applyTriplanarUVs(skegGeo, 0.4, 0.4);
  outboardPivot.add(new THREE.Mesh(skegGeo, mCowlWhite));

  // Animated 3-blade aluminum propeller
  const propeller = new THREE.Group();
  propeller.name = 'ChryslerPropeller';
  propeller.position.set(0, bulletY, 0.175 * sL);
  outboardPivot.add(propeller);
  const hub = makeCyl(0.032 * sB, 0.04 * sB, 0.075 * sL, mAluminum, 0, 0, 0.025 * sL, 12);
  hub.rotation.x = Math.PI / 2;
  propeller.add(hub);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.032 * sB, 0.045 * sL, 12), mAluminum);
  cone.rotation.x = Math.PI / 2;
  cone.position.set(0, 0, 0.082 * sL);
  attachShipLocalAttributes(cone.geometry, 0, 0, 0.082 * sL);
  propeller.add(cone);
  for (let b = 0; b < 3; b++) {
    const bladeHolder = new THREE.Group();
    bladeHolder.rotation.z = (b * Math.PI * 2) / 3;
    const bladeGeo = new THREE.BoxGeometry(0.056 * sB, 0.115 * sD, 0.008 * sL);
    applyTriplanarUVs(bladeGeo, 0.3, 0.3);
    const blade = new THREE.Mesh(bladeGeo, mAluminum);
    blade.position.set(0.008 * sB, 0.082 * sD, 0.02 * sL);
    blade.rotation.y = 0.46; // realistic blade pitch
    bladeHolder.add(blade);
    propeller.add(bladeHolder);
  }

  // Port-side angled white aluminum tiller arm with ribbed black rubber twist-grip throttle
  const tillerBase = new THREE.Group();
  tillerBase.position.set(-0.14 * sB, panY + 0.015 * sD, -0.02 * sL);
  tillerBase.rotation.set(0.18, 0.16, 0);
  outboardPivot.add(tillerBase);
  const tillerTube = makeCyl(0.018 * sB, 0.024 * sB, 0.44 * sL, mCowlWhite, 0, 0, -0.22 * sL, 10);
  tillerTube.rotation.x = Math.PI / 2;
  tillerBase.add(tillerTube);
  const grip = makeCyl(0.025 * sB, 0.024 * sB, 0.18 * sL, mRubber, 0, 0, -0.50 * sL, 12);
  grip.rotation.x = Math.PI / 2;
  tillerBase.add(grip);
  // Subtle ribbed rings on twist grip
  for (let r = 0; r < 5; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0255 * sB, 0.003 * sB, 6, 12), mRubber);
    ring.position.set(0, 0, -0.43 * sL - r * 0.032 * sL);
    tillerBase.add(ring);
  }
  // Starboard side gear-shift lever (F - N - R)
  const shiftLever = makeCyl(0.007 * sB, 0.009 * sB, 0.13 * sD, mChrome, 0.165 * sB, panY + 0.04 * sD, -0.03 * sL, 8);
  shiftLever.rotation.x = -0.35;
  outboardPivot.add(shiftLever);
  outboardPivot.add(makeCyl(0.014 * sB, 0.014 * sB, 0.035 * sD, mRubber, 0.165 * sB, panY + 0.105 * sD, -0.055 * sL, 8));

  // Shadow settings
  const castShadow = options.castShadow ?? true;
  const receiveShadow = options.receiveShadow ?? true;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = castShadow;
      o.receiveShadow = receiveShadow;
    }
  });

  const setWeathering = (level = 0.52): void => {
    const w = clamp01(level);
    uniforms.uWeathering.value = w;
    for (const item of trackedMats) {
      item.mat.roughness = lerp(item.r0, item.r1, w);
      const ns = lerp(item.n0, item.n1, w);
      item.mat.normalScale.set(ns, ns);
    }
  };
  setWeathering(initialWeathering);

  const bridgeEye = new THREE.Vector3(0.16 * sB, 1.08 * sD, 1.30 * sL);
  const equipment: SsChadEquipmentAnchors = {
    sideSpanM: 0.14 * sB,
    sideY: 0.62 * sD,
    sideZ: -2.02 * sL,
    mastForeY: 1.18 * sD,
    mastForeZ: 2.04 * sL,
    sternY: 1.18 * sD,
    sternZ: 2.04 * sL,
    searchlightOrigin: new THREE.Vector3(0.32 * sB, 0.78 * sD, 1.15 * sL),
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

  const parts: SsChadParts = {
    specs: SS_CHAD_SPECS,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders: [outboardPivot],
    outboardPivot,
    propeller,
    equipment,
    setWeathering,
    dispose,
  };

  root.userData.ssChad = parts;
  Object.assign(root.userData, parts);
  return root;
}

/** ShipSim adapter constructing `VesselMeshInfo` from a `VesselDefinition`. */
export function buildSsChadMesh(def: VesselDefinition): VesselMeshInfo {
  const { length, beam, draft, depth } = def.dimensions;
  const vis = def.visual;

  const group = createSsChad({
    length,
    beam,
    depth,
    draft,
    weathering: 0.52,
    colors: {
      ...(vis.hullColor ? { hullExterior: vis.hullColor } : {}),
      ...(vis.bottomColor ? { hullBottom: vis.bottomColor } : {}),
      ...(vis.deckColor ? { interiorBlue: vis.deckColor } : {}),
      ...(vis.houseColor ? { cowlWhite: vis.houseColor } : {}),
      ...(vis.stackColor ? { chryslerBlue: vis.stackColor } : {}),
      ...(vis.trimColor ? { aluminumRaw: vis.trimColor } : {}),
    },
  });

  const parts = group.userData.ssChad as SsChadParts;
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

export default createSsChad;
