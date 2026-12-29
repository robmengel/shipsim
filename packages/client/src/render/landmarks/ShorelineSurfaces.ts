// Streams and renders merged Overture Maps urban/park/industrial ground surfaces and low-poly trees.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { TerrainDraper } from '../terrain/TerrainDraper';
import { GLSL_GRASS_BIOME_PARS } from '../terrain/GrassBiome';
import { isInBelleIsleSurfaceMask } from './BelleIsleVisuals';
import { isInDetroitRiverfrontSurfaceMask } from './DetroitRiverfrontVisuals';
import { ShorelineChunkStreamer } from './ShorelineChunkStreamer';

export const SURFACE_CHUNK_MAGIC = 0x53535246; // "SSRF"
const SURFACE_CLASS_COUNT = 13;
const SURFACE_LIFT_M = 0.05;

interface SurfaceChunkMeta {
  key: string;
  lat: number;
  lon: number;
  count: number;
  bytes: number;
}

export interface SurfaceManifest {
  lake: string;
  version: number;
  source: string;
  chunkLatDeg: number;
  chunkLonDeg: number;
  minLat: number;
  minLon: number;
  totalPolygons: number;
  classes?: Record<string, number>;
  chunks: SurfaceChunkMeta[];
}

interface ParsedSurfacePolygon {
  surfaceClass: number;
  outer: [number, number, number][];
  holes: [number, number, number][][];
}

export interface ParsedSurfaceChunk {
  count: number;
  centerLat: number;
  centerLon: number;
  polygons: ParsedSurfacePolygon[];
}

// 0=urban, 1=residential, 2=commercial, 3=industrial, 4=brownfield, 5=railway,
// 6=wetland, 7=park, 8=forest, 9=beach, 10=pitch, 11=plaza, 12=parking
const SURFACE_CLASS_HEX: readonly string[] = [
  '#737579', // 0: urban
  '#5f7350', // 1: residential
  '#7a7d80', // 2: commercial
  '#686c70', // 3: industrial
  '#7a7060', // 4: brownfield
  '#5c5650', // 5: railway
  '#55684b', // 6: wetland
  '#5a7d47', // 7: park
  '#3d5a35', // 8: forest
  '#bfb289', // 9: beach
  '#568644', // 10: pitch
  '#94948e', // 11: plaza
  '#43474d', // 12: parking
];

const SURFACE_CLASS_RGB = SURFACE_CLASS_HEX.map((hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b] as const;
});

const CONIFER_FOLIAGE_RGB: readonly [number, number, number][] = [
  '#264222',
  '#2e4d28',
  '#203a23',
  '#35562e',
].map((hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});

const DECIDUOUS_FOLIAGE_RGB: readonly [number, number, number][] = [
  '#3f662d', // sugar maple / green ash
  '#4f7033', // oak / linden
  '#5e7738', // birch / poplar light olive
  '#466b3a', // shoreline willow green
  '#666e32', // late-summer warm olive accent
].map((hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
});

const TRUNK_RGB: readonly [number, number, number] = (() => {
  const c = new THREE.Color('#5a4636');
  return [c.r, c.g, c.b];
})();

export function createSurfaceMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  mat.customProgramCacheKey = () => 'shipsim-surfaces-v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSurfClass;
        varying float vSurfClass;
        varying vec3 vSurfPos;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSurfClass = aSurfClass;
        vSurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vViewEast = (viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        vViewSouth = (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vSurfClass;
        varying vec3 vSurfPos;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vSurfPos.xz;
        vec2 fw = max(fwidth(wp), vec2(0.01));
        float px = max(fw.x, fw.y);
        float detailFade = 1.0 - smoothstep(0.6, 2.8, px);
        float bladeFade = 1.0 - smoothstep(0.16, 0.85, px);
        float nLow = gbRotFbm(wp * 0.042);
        float nFine = gbNoise(wp * 0.34);
        float cls = floor(vSurfClass + 0.5);
        vec2 ssSlopeXZ = vec2(0.0);
        float ssRoughDelta = 0.0;
        float ssVegMask = 0.0;
        float ssDryness = 0.35;

        if (cls > 11.5) {
          // 12: Parking lot asphalt speckle + subtle stall stripes
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.12 + (nFine - 0.5) * 0.07 * detailFade;
          float stallLine = step(0.92, fract(wp.x / 2.7)) * step(0.20, fract(wp.y / 6.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.64, 0.65, 0.63), stallLine * 0.24 * detailFade);
        } else if (cls > 10.5) {
          // 11: Pedestrian plaza stone/concrete pavers
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.10 + (nFine - 0.5) * 0.05 * detailFade;
          vec2 pv = fract(wp / 4.0);
          float seam = max(step(0.93, pv.x), step(0.93, pv.y));
          diffuseColor.rgb *= 1.0 - 0.10 * seam * detailFade;
        } else if (cls > 9.5) {
          // 10: Pitch / athletic turf with crisp 4.8 m mowed stripes + micro-blade relief
          vec2 gSlope = vec2(0.0);
          float gRough = 0.0;
          float gDry = 0.25;
          diffuseColor.rgb = gbEvaluateGrass(wp, diffuseColor.rgb, detailFade, bladeFade, 0.72, gSlope, gRough, gDry);
          float stripe = step(0.5, fract((wp.x * 0.96 + wp.y * 0.28) / 9.6)) * 2.0 - 1.0;
          diffuseColor.rgb *= 1.0 + 0.055 * stripe * detailFade;
          ssSlopeXZ = gSlope;
          ssRoughDelta = gRough;
          ssVegMask = 0.85;
          ssDryness = gDry;
        } else if (cls > 8.5) {
          // 9: Beach wind-rippled sand, shell/pebble grit, damp low shore, sparse inland dune grass tint
          float damp = smoothstep(0.05, 0.62, vSurfPos.y);
          float rPhase = wp.x * 0.52 + wp.y * 0.34 + gbNoise(wp * 0.08) * 3.5;
          float ripple = sin(rPhase);
          float pebble = gbNoise(wp * 1.4) * 0.55 + gbNoise(wp * 3.5 + vec2(2.7, -5.9)) * 0.45;
          float duneGrass = smoothstep(0.7, 2.2, vSurfPos.y) * smoothstep(0.54, 0.80, gbRotFbm(wp * 0.065));
          diffuseColor.rgb *= mix(0.70, 1.0, damp);
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.10 + (ripple * 0.038 + (pebble - 0.5) * 0.14) * detailFade;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.46, 0.25), duneGrass * 0.42);
          ssSlopeXZ = vec2(cos(rPhase) * 0.04, cos(rPhase) * 0.025) * bladeFade;
          ssRoughDelta = mix(-0.32, 0.04, damp);
        } else if (cls > 7.5) {
          // 8: Forest / shrub dappled woodland floor with moss and leaf/pine litter
          float dapple = gbRotFbm(wp * 0.075);
          float litter = gbNoise(wp * 0.42 + vec2(-3.2, 7.1));
          vec3 mossCol = vec3(0.18, 0.30, 0.15);
          vec3 needleCol = vec3(0.34, 0.28, 0.20);
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.78, mossCol, smoothstep(0.35, 0.72, dapple) * 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, needleCol, smoothstep(0.55, 0.84, litter) * 0.38 * detailFade);
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.16;
          float lx = gbNoise((wp + vec2(0.45, 0.0)) * 0.42) - litter;
          float lz = gbNoise((wp + vec2(0.0, 0.45)) * 0.42) - litter;
          ssSlopeXZ = vec2(lx, lz) * 0.45 * detailFade;
        } else if (cls > 6.5) {
          // 7: Park / meadow full Great Lakes grass
          vec2 gSlope = vec2(0.0);
          float gRough = 0.0;
          float gDry = 0.35;
          diffuseColor.rgb = gbEvaluateGrass(wp, diffuseColor.rgb, detailFade, bladeFade, 1.0, gSlope, gRough, gDry);
          ssSlopeXZ = gSlope;
          ssRoughDelta = gRough;
          ssVegMask = 1.0;
          ssDryness = gDry;
        } else if (cls > 5.5) {
          // 6: Wetland / coastal marsh sedge, golden reed plumes, and dark wet peat pockets
          float marshMacro = gbRotFbm(wp / 7.5);
          float reedCell = gbNoise(wp / 1.8);
          float waterPocket = smoothstep(0.28, 0.12, marshMacro * 0.65 + reedCell * 0.35);
          float plumeAmt = smoothstep(0.46, 0.82, reedCell * 0.55 + marshMacro * 0.45);
          vec3 sedgeCol = vec3(0.26, 0.37, 0.21);
          vec3 plumeCol = vec3(0.55, 0.52, 0.30);
          vec3 peatCol = vec3(0.18, 0.21, 0.17);
          diffuseColor.rgb = mix(sedgeCol, plumeCol, plumeAmt * 0.68);
          diffuseColor.rgb = mix(diffuseColor.rgb, peatCol, waterPocket * 0.85);
          float rx = gbNoise((wp + vec2(0.35, 0.0)) / 1.8) - reedCell;
          float rz = gbNoise((wp + vec2(0.0, 0.35)) / 1.8) - reedCell;
          ssSlopeXZ = vec2(rx, rz) * 0.55 * detailFade;
          ssRoughDelta = mix(0.02, -0.52, waterPocket);
          ssVegMask = (1.0 - waterPocket) * 0.55;
          ssDryness = plumeAmt;
        } else if (cls > 4.5) {
          // 5: Railway ballast gritty texture + subtle cross-tie rhythm
          float tie = step(0.68, fract((wp.x * 0.7 + wp.y * 0.7) / 0.85));
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.14 + (nFine - 0.5) * 0.18 * detailFade;
          diffuseColor.rgb *= 1.0 - 0.09 * tie * bladeFade;
          float gx = gbNoise((wp + vec2(0.3, 0.0)) * 1.4) - gbNoise((wp - vec2(0.3, 0.0)) * 1.4);
          float gz = gbNoise((wp + vec2(0.0, 0.3)) * 1.4) - gbNoise((wp - vec2(0.0, 0.3)) * 1.4);
          ssSlopeXZ = vec2(gx, gz) * 0.45 * detailFade;
        } else if (cls > 3.5) {
          // 4: Brownfield gravel/soil gritty texture
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.16 + (nFine - 0.5) * 0.18 * detailFade;
          float gx = gbNoise((wp + vec2(0.35, 0.0)) * 1.1) - gbNoise((wp - vec2(0.35, 0.0)) * 1.1);
          float gz = gbNoise((wp + vec2(0.0, 0.35)) * 1.1) - gbNoise((wp - vec2(0.0, 0.35)) * 1.1);
          ssSlopeXZ = vec2(gx, gz) * 0.38 * detailFade;
        } else if (cls > 1.5) {
          // 2: Commercial / 3: Industrial concrete lot seams + weathering mottling
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.14 + (nFine - 0.5) * 0.06 * detailFade;
          vec2 slab = fract(wp / 9.0);
          float seam = max(step(0.96, slab.x), step(0.96, slab.y));
          diffuseColor.rgb *= 1.0 - 0.09 * seam * detailFade;
        } else if (cls > 0.5) {
          // 1: Residential domestic lawn + subtle yard/garden variation
          vec2 gSlope = vec2(0.0);
          float gRough = 0.0;
          float gDry = 0.3;
          float yardPatch = gbNoise(floor(wp / 18.0) * 1.7);
          vec3 baseYard = diffuseColor.rgb * (0.90 + yardPatch * 0.18);
          diffuseColor.rgb = gbEvaluateGrass(wp, baseYard, detailFade, bladeFade, 0.75, gSlope, gRough, gDry);
          ssSlopeXZ = gSlope;
          ssRoughDelta = gRough;
          ssVegMask = 0.75;
          ssDryness = gDry;
        } else {
          // 0: Urban ground base
          diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.12 + (nFine - 0.5) * 0.05 * detailFade;
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + ssRoughDelta, 0.35, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (dot(ssSlopeXZ, ssSlopeXZ) > 1e-6) {
          normal = normalize(normal - ssSlopeXZ.x * vViewEast - ssSlopeXZ.y * vViewSouth);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (ssVegMask > 0.01) {
          totalEmissiveRadiance += gbBotanicalSheen(normal, vViewPosition, ssDryness, ssVegMask * 0.55) * diffuseColor.rgb;
        }`,
      );
  };
  return mat;
}

export function createTreeMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  });
  mat.customProgramCacheKey = () => 'shipsim-trees-v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTreePos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTreePos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTreePos;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float leafN = gbNoise(vTreePos.xz * 0.95 + vTreePos.y * 0.72) * 0.65
          + gbNoise(vTreePos.xz * 2.4 - vTreePos.y * 1.1) * 0.35;
        diffuseColor.rgb *= 0.86 + leafN * 0.28;`,
      );
  };
  return mat;
}

const DEFAULT_TREE_MATERIAL = createTreeMaterial();

export function parseSurfaceChunk(buf: ArrayBuffer): ParsedSurfaceChunk {
  if (buf.byteLength < 16) {
    throw new Error(`Invalid surface chunk size: ${buf.byteLength}`);
  }
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== SURFACE_CHUNK_MAGIC) {
    throw new Error(`Invalid surface chunk magic: 0x${magic.toString(16)}`);
  }
  const count = view.getUint32(4, true);
  const centerLat = view.getFloat32(8, true);
  const centerLon = view.getFloat32(12, true);

  const polygons: ParsedSurfacePolygon[] = [];
  let offset = 16;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > buf.byteLength) break;
    const surfaceClass = view.getUint8(offset);
    const numHoles = view.getUint8(offset + 1);
    const outerCount = view.getUint16(offset + 2, true);
    offset += 4;

    const outer: [number, number, number][] = [];
    for (let v = 0; v < outerCount; v++) {
      if (offset + 6 > buf.byteLength) break;
      const e = view.getInt16(offset, true) * 0.1;
      const n = view.getInt16(offset + 2, true) * 0.1;
      const y = view.getInt16(offset + 4, true) * 0.1;
      outer.push([e, n, y]);
      offset += 6;
    }

    const holes: [number, number, number][][] = [];
    for (let h = 0; h < numHoles; h++) {
      if (offset + 2 > buf.byteLength) break;
      const hCount = view.getUint16(offset, true);
      offset += 2;
      const hole: [number, number, number][] = [];
      for (let v = 0; v < hCount; v++) {
        if (offset + 6 > buf.byteLength) break;
        const e = view.getInt16(offset, true) * 0.1;
        const n = view.getInt16(offset + 2, true) * 0.1;
        const y = view.getInt16(offset + 4, true) * 0.1;
        hole.push([e, n, y]);
        offset += 6;
      }
      if (hole.length >= 3) holes.push(hole);
    }

    if (outer.length >= 3) {
      polygons.push({ surfaceClass, outer, holes });
    }
  }

  return { count, centerLat, centerLon, polygons };
}

function hash01(a: number, b: number): number {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

interface TreePlacement {
  e: number;
  n: number;
  y: number;
  seed: number;
  surfaceClass: number;
}

function appendConeRing(
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
  cx: number,
  cn: number,
  yBot: number,
  yTop: number,
  rBot: number,
  rTop: number,
  segs: number,
  rgb: readonly [number, number, number],
  tint: number,
): void {
  const step = (Math.PI * 2) / segs;
  const rBase = rgb[0] * tint;
  const gBase = rgb[1] * tint;
  const bBase = rgb[2] * tint;
  if (rTop < 0.02) {
    const apex: [number, number, number] = [cx, yTop, -cn];
    for (let i = 0; i < segs; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const e0 = cx + rBot * Math.cos(a0);
      const n0 = cn + rBot * Math.sin(a0);
      const e1 = cx + rBot * Math.cos(a1);
      const n1 = cn + rBot * Math.sin(a1);
      const v0x = e1 - e0;
      const v0z = -(n1 - n0);
      const v1x = apex[0] - e0;
      const v1y = apex[1] - yBot;
      const v1z = apex[2] - -n0;
      let nx = -v0z * v1y;
      let ny = v0z * v1x - v0x * v1z;
      let nz = v0x * v1y;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      const b = pos.length / 3;
      pos.push(e0, yBot, -n0, e1, yBot, -n1, apex[0], apex[1], apex[2]);
      norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      col.push(rBase * 0.88, gBase * 0.88, bBase * 0.88, rBase * 0.88, gBase * 0.88, bBase * 0.88, rBase * 1.06, gBase * 1.06, bBase * 1.06);
      idx.push(b, b + 1, b + 2);
    }
    return;
  }

  for (let i = 0; i < segs; i++) {
    const a0 = i * step;
    const a1 = (i + 1) * step;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const e0 = cx + rBot * c0;
    const n0 = cn + rBot * s0;
    const e1 = cx + rBot * c1;
    const n1 = cn + rBot * s1;
    const t0 = cx + rTop * c0;
    const tn0 = cn + rTop * s0;
    const t1 = cx + rTop * c1;
    const tn1 = cn + rTop * s1;
    const b = pos.length / 3;
    pos.push(e0, yBot, -n0, e1, yBot, -n1, t1, yTop, -tn1, t0, yTop, -tn0);
    norm.push(c0, 0, -s0, c1, 0, -s1, c1, 0, -s1, c0, 0, -s0);
    col.push(rBase, gBase, bBase, rBase, gBase, bBase, rBase, gBase, bBase, rBase, gBase, bBase);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
}

function appendCanopyLobe(
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
  cx: number,
  cn: number,
  cy: number,
  rx: number,
  ry: number,
  segs: number,
  rgb: readonly [number, number, number],
  tint: number,
): void {
  const step = (Math.PI * 2) / segs;
  const rBase = rgb[0] * tint;
  const gBase = rgb[1] * tint;
  const bBase = rgb[2] * tint;
  const rings: Array<{ y: number; r: number; ao: number }> = [
    { y: cy - ry * 0.65, r: rx * 0.55, ao: 0.76 },
    { y: cy - ry * 0.12, r: rx * 1.0, ao: 0.92 },
    { y: cy + ry * 0.48, r: rx * 0.72, ao: 1.04 },
  ];
  const baseIdx = pos.length / 3;
  for (const ring of rings) {
    for (let i = 0; i < segs; i++) {
      const a = i * step;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const px = cx + ring.r * ca;
      const pn = cn + ring.r * sa;
      const dy = (ring.y - cy) / Math.max(ry, 0.1);
      const len = Math.hypot(ca, dy, sa) || 1;
      pos.push(px, ring.y, -pn);
      norm.push(ca / len, dy / len, -sa / len);
      col.push(rBase * ring.ao, gBase * ring.ao, bBase * ring.ao);
    }
  }
  const topIdx = pos.length / 3;
  pos.push(cx, cy + ry * 0.95, -cn);
  norm.push(0, 1, 0);
  col.push(rBase * 1.10, gBase * 1.10, bBase * 1.10);

  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = baseIdx + r * segs;
    const r1 = baseIdx + (r + 1) * segs;
    for (let i = 0; i < segs; i++) {
      const ni = (i + 1) % segs;
      idx.push(r0 + i, r0 + ni, r1 + ni, r0 + i, r1 + ni, r1 + i);
    }
  }
  const lastRing = baseIdx + (rings.length - 1) * segs;
  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    idx.push(lastRing + i, lastRing + ni, topIdx);
  }
}

function appendConiferTree(
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
  t: TreePlacement,
): void {
  const h = 7.0 + t.seed * 6.5;
  const trunkH = h * 0.30;
  const trunkR = 0.24 + t.seed * 0.14;
  const foliage = CONIFER_FOLIAGE_RGB[Math.floor(t.seed * CONIFER_FOLIAGE_RGB.length) % CONIFER_FOLIAGE_RGB.length]!;
  const tint = 0.90 + hash01(t.e, t.n) * 0.18;
  const r1 = 2.0 + t.seed * 1.3;
  const r2 = r1 * 0.78;
  const r3 = r1 * 0.52;

  appendConeRing(pos, norm, col, idx, t.e, t.n, t.y - 0.4, t.y + trunkH, trunkR, trunkR * 0.72, 4, TRUNK_RGB, 1.0);
  appendConeRing(pos, norm, col, idx, t.e, t.n, t.y + trunkH * 0.72, t.y + h * 0.58, r1, 0, 5, foliage, tint * 0.95);
  appendConeRing(pos, norm, col, idx, t.e, t.n, t.y + h * 0.38, t.y + h * 0.80, r2, 0, 5, foliage, tint);
  appendConeRing(pos, norm, col, idx, t.e, t.n, t.y + h * 0.60, t.y + h, r3, 0, 5, foliage, tint * 1.06);
}

function appendBroadleafTree(
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
  t: TreePlacement,
): void {
  const isWetland = t.surfaceClass === 6;
  const h = (isWetland ? 5.2 : 6.4) + t.seed * (isWetland ? 3.8 : 5.4);
  const trunkH = h * 0.40;
  const trunkR = 0.26 + t.seed * 0.16;
  const foliage = DECIDUOUS_FOLIAGE_RGB[Math.floor(hash01(t.e * 0.5, t.n * 0.7) * DECIDUOUS_FOLIAGE_RGB.length) % DECIDUOUS_FOLIAGE_RGB.length]!;
  const tint = 0.90 + hash01(t.e + 11.2, t.n - 7.3) * 0.18;
  const crownR = (isWetland ? 2.6 : 2.9) + t.seed * 1.7;
  const crownY = t.y + trunkH + h * 0.28;
  const ang = t.seed * Math.PI * 2;

  appendConeRing(pos, norm, col, idx, t.e, t.n, t.y - 0.4, t.y + trunkH + 0.6, trunkR, trunkR * 0.68, 5, TRUNK_RGB, 1.0);
  appendCanopyLobe(pos, norm, col, idx, t.e, t.n, crownY, crownR, h * 0.30, 6, foliage, tint);
  const off1 = crownR * 0.52;
  appendCanopyLobe(
    pos,
    norm,
    col,
    idx,
    t.e + Math.cos(ang) * off1,
    t.n + Math.sin(ang) * off1,
    crownY - h * 0.08,
    crownR * 0.68,
    h * 0.22,
    6,
    foliage,
    tint * 0.95,
  );
  if (t.seed > 0.38) {
    const off2 = crownR * 0.48;
    appendCanopyLobe(
      pos,
      norm,
      col,
      idx,
      t.e + Math.cos(ang + 2.35) * off2,
      t.n + Math.sin(ang + 2.35) * off2,
      crownY + h * 0.05,
      crownR * 0.58,
      h * 0.20,
      6,
      foliage,
      tint * 1.06,
    );
  }
}

function buildTreesGeometry(trees: readonly TreePlacement[], centerLat = 43.5): THREE.BufferGeometry | null {
  if (trees.length === 0) return null;
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  // Smooth southern broadleaf -> northern white pine/spruce gradient across the Great Lakes.
  const northT = Math.max(0, Math.min(1, (centerLat - 42.0) / 5.5));
  const forestBroadleafProb = 0.68 - northT * 0.36;

  for (const t of trees) {
    const speciesRoll = hash01(t.e * 1.37 + 5.1, t.n * 0.91 - 3.4);
    const broadleafProb =
      t.surfaceClass === 1
        ? 0.84
        : t.surfaceClass === 7
          ? 0.78
          : t.surfaceClass === 6
            ? 0.82
            : forestBroadleafProb;
    if (speciesRoll < broadleafProb) {
      appendBroadleafTree(pos, norm, col, idx, t);
    } else {
      appendConiferTree(pos, norm, col, idx, t);
    }
  }

  if (pos.length === 0 || idx.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  geom.computeBoundingSphere();
  return geom;
}

const MAX_TREES_PER_CHUNK = 260;

export function buildSurfaceChunkMesh(
  chunk: ParsedSurfaceChunk,
  geo: Geo,
  surfaceMaterial: THREE.Material,
  treeMaterial: THREE.Material = DEFAULT_TREE_MATERIAL,
  draper?: TerrainDraper | null,
  excludePolygon?: (lat: number, lon: number, surfaceClass: number) => boolean,
): THREE.Group | null {
  const pos: number[] = [];
  const col: number[] = [];
  const clsAttr: number[] = [];
  const idx: number[] = [];
  const trees: TreePlacement[] = [];
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });

  for (const poly of chunk.polygons) {
    if (poly.outer.length < 3) continue;
    if (excludePolygon) {
      let sumE = 0;
      let sumN = 0;
      let skip = false;
      for (let pi = 0; pi < poly.outer.length; pi++) {
        const [pe, pn] = poly.outer[pi]!;
        sumE += pe;
        sumN += pn;
        if (pi % 3 === 0) {
          const vll = geo.toLatLon(chunkEast + pe, chunkNorth + pn);
          if (excludePolygon(vll.lat, vll.lon, poly.surfaceClass)) {
            skip = true;
            break;
          }
        }
      }
      if (!skip) {
        const cll = geo.toLatLon(chunkEast + sumE / poly.outer.length, chunkNorth + sumN / poly.outer.length);
        if (excludePolygon(cll.lat, cll.lon, poly.surfaceClass)) skip = true;
      }
      if (skip) continue;
    }
    const contour = poly.outer.map(([e, n]) => new THREE.Vector2(e, n));
    const holesVec = poly.holes.filter((h) => h.length >= 3).map((h) => h.map(([e, n]) => new THREE.Vector2(e, n)));
    const faces = THREE.ShapeUtils.triangulateShape(contour, holesVec);
    if (faces.length === 0) continue;

    const allRaw: [number, number, number][] = [...poly.outer];
    for (const h of poly.holes) {
      if (h.length >= 3) {
        for (const pt of h) allRaw.push(pt);
      }
    }

    const rgb = SURFACE_CLASS_RGB[poly.surfaceClass % SURFACE_CLASS_RGB.length] ?? SURFACE_CLASS_RGB[0]!;
    if (draper) {
      const sCls = poly.surfaceClass;
      const emitDraped = (
        ae: number,
        ay: number,
        an: number,
        be: number,
        by: number,
        bn: number,
        ce: number,
        cy: number,
        cn: number,
      ): void => {
        const b = pos.length / 3;
        pos.push(ae, ay, -an, be, by, -bn, ce, cy, -cn);
        col.push(rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2], rgb[0], rgb[1], rgb[2]);
        clsAttr.push(sCls, sCls, sCls);
        idx.push(b, b + 1, b + 2);
      };
      for (const tri of faces) {
        const p0 = allRaw[tri[0]!]!;
        const p1 = allRaw[tri[1]!]!;
        const p2 = allRaw[tri[2]!]!;
        draper.drapeTriangle(
          chunkEast + p0[0],
          chunkNorth + p0[1],
          p0[2],
          chunkEast + p1[0],
          chunkNorth + p1[1],
          p1[2],
          chunkEast + p2[0],
          chunkNorth + p2[1],
          p2[2],
          SURFACE_LIFT_M,
          chunkEast,
          chunkNorth,
          emitDraped,
        );
      }
    } else {
      const vBase = pos.length / 3;
      for (const [e, n, y] of allRaw) {
        pos.push(e, y + SURFACE_LIFT_M, -n);
        col.push(rgb[0], rgb[1], rgb[2]);
        clsAttr.push(poly.surfaceClass);
      }

      for (const tri of faces) {
        const i0 = tri[0]!;
        const i1 = tri[1]!;
        const i2 = tri[2]!;
        const p0 = allRaw[i0]!;
        const p1 = allRaw[i1]!;
        const p2 = allRaw[i2]!;
        const crossY = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
        if (crossY >= 0) {
          idx.push(vBase + i0, vBase + i1, vBase + i2);
        } else {
          idx.push(vBase + i0, vBase + i2, vBase + i1);
        }
      }
    }

    if (
      (poly.surfaceClass === 8 || poly.surfaceClass === 7 || poly.surfaceClass === 1 || poly.surfaceClass === 6) &&
      trees.length < MAX_TREES_PER_CHUNK
    ) {
      const spacing =
        poly.surfaceClass === 8 ? 28 : poly.surfaceClass === 7 ? 62 : poly.surfaceClass === 1 ? 68 : 74;
      let minE = Infinity;
      let maxE = -Infinity;
      let minN = Infinity;
      let maxN = -Infinity;
      for (const [e, n] of poly.outer) {
        if (e < minE) minE = e;
        if (e > maxE) maxE = e;
        if (n < minN) minN = n;
        if (n > maxN) maxN = n;
      }

      const triBoxes = faces.map((tri) => {
        const a = allRaw[tri[0]!]!;
        const b = allRaw[tri[1]!]!;
        const c = allRaw[tri[2]!]!;
        return {
          a,
          b,
          c,
          minE: Math.min(a[0], b[0], c[0]),
          maxE: Math.max(a[0], b[0], c[0]),
          minN: Math.min(a[1], b[1], c[1]),
          maxN: Math.max(a[1], b[1], c[1]),
        };
      });

      const startE = Math.ceil(minE / spacing) * spacing;
      const startN = Math.ceil(minN / spacing) * spacing;
      for (let ge = startE; ge <= maxE && trees.length < MAX_TREES_PER_CHUNK; ge += spacing) {
        for (let gn = startN; gn <= maxN && trees.length < MAX_TREES_PER_CHUNK; gn += spacing) {
          const j1 = hash01(ge + chunk.centerLon * 100, gn + chunk.centerLat * 100);
          const j2 = hash01(gn + 17.3, ge - 41.9);
          const te = ge + (j1 - 0.5) * spacing * 0.72;
          const tn = gn + (j2 - 0.5) * spacing * 0.72;
          for (const tb of triBoxes) {
            if (te < tb.minE || te > tb.maxE || tn < tb.minN || tn > tb.maxN) continue;
            const v0x = tb.c[0] - tb.a[0];
            const v0y = tb.c[1] - tb.a[1];
            const v1x = tb.b[0] - tb.a[0];
            const v1y = tb.b[1] - tb.a[1];
            const v2x = te - tb.a[0];
            const v2y = tn - tb.a[1];
            const d00 = v0x * v0x + v0y * v0y;
            const d01 = v0x * v1x + v0y * v1y;
            const d02 = v0x * v2x + v0y * v2y;
            const d11 = v1x * v1x + v1y * v1y;
            const d12 = v1x * v2x + v1y * v2y;
            const denom = d00 * d11 - d01 * d01;
            if (Math.abs(denom) < 1e-6) continue;
            const u = (d11 * d02 - d01 * d12) / denom;
            const v = (d00 * d12 - d01 * d02) / denom;
            if (u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4) {
              const y = draper
                ? draper.sampleLocalHeight(chunkEast + te, chunkNorth + tn)
                : (1 - u - v) * tb.a[2] + v * tb.b[2] + u * tb.c[2];
              if (y !== null) {
                if (excludePolygon) {
                  const tll = geo.toLatLon(chunkEast + te, chunkNorth + tn);
                  if (excludePolygon(tll.lat, tll.lon, poly.surfaceClass)) break;
                }
                trees.push({
                  e: te,
                  n: tn,
                  y,
                  seed: hash01(te * 0.73, tn * 1.19),
                  surfaceClass: poly.surfaceClass,
                });
              }
              break;
            }
          }
        }
      }
    }
  }

  if (pos.length === 0 || idx.length === 0) return null;

  const surfGeom = new THREE.BufferGeometry();
  surfGeom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  surfGeom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  surfGeom.setAttribute('aSurfClass', new THREE.Float32BufferAttribute(clsAttr, 1));
  surfGeom.setIndex(idx);
  surfGeom.computeVertexNormals();
  surfGeom.computeBoundingSphere();

  const surfMesh = new THREE.Mesh(surfGeom, surfaceMaterial);
  surfMesh.name = 'surface-ground';
  surfMesh.castShadow = false;
  surfMesh.receiveShadow = true;

  const chunkGroup = new THREE.Group();
  chunkGroup.position.set(chunkEast, 0, -chunkNorth);
  chunkGroup.add(surfMesh);

  const treeGeom = buildTreesGeometry(trees, chunk.centerLat);
  if (treeGeom) {
    const treeMesh = new THREE.Mesh(treeGeom, treeMaterial);
    treeMesh.name = 'surface-trees';
    treeMesh.castShadow = false;
    treeMesh.receiveShadow = true;
    chunkGroup.add(treeMesh);
  }

  return chunkGroup;
}

export class ShorelineSurfaceStreamer extends ShorelineChunkStreamer<ParsedSurfaceChunk> {
  private activeLake: LakeId | null = null;

  constructor() {
    const surfaceMaterial = createSurfaceMaterial();
    const treeMaterial = createTreeMaterial();
    super({
      groupName: 'shoreline-surfaces',
      filePrefix: 's',
      meshPrefix: 'surfaces',
      loadRadiusM: 11_000,
      unloadRadiusM: 14_500,
      retainParsed: true,
      materials: [surfaceMaterial, treeMaterial],
      parseChunk: parseSurfaceChunk,
      buildObject: (parsed, geo, draper) =>
        buildSurfaceChunkMesh(
          parsed,
          geo,
          surfaceMaterial,
          treeMaterial,
          draper,
          this.activeLake === 'stclair'
            ? (lat, lon, surfaceClass) =>
                isInBelleIsleSurfaceMask(lat, lon, surfaceClass) ||
                isInDetroitRiverfrontSurfaceMask(lat, lon, surfaceClass)
            : undefined,
        ),
    });
  }

  override setLake(lake: LakeId, geo: Geo, baseUrl: string | null): void {
    this.activeLake = lake;
    super.setLake(lake, geo, baseUrl);
  }
}
