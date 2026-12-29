// Streams and renders merged vertex-colored shoreline buildings extracted from Overture Maps.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { isInBelleIsleBuildingMask } from './BelleIsleVisuals';
import { isInChicagoMainStemBridgehouseMask } from './ChicagoRiverVisuals';
import { isInDetroitRiverfrontBuildingMask } from './DetroitRiverfrontVisuals';
import { ShorelineChunkStreamer } from './ShorelineChunkStreamer';

export const BUILDING_CHUNK_MAGIC = 0x53424c44; // "SBLD"

export const BUILDING_FLAG_PITCHED_ROOF = 0x10;
export const BUILDING_FLAG_SILO_TANK = 0x20;
export const BUILDING_FLAG_GLASS_FACADE = 0x40;
export const BUILDING_FLAG_ROOF_MECH = 0x80;

interface BuildingChunkMeta {
  key: string;
  lat: number;
  lon: number;
  count: number;
  bytes: number;
}

export interface BuildingManifest {
  lake: string;
  version: number;
  source: string;
  chunkLatDeg: number;
  chunkLonDeg: number;
  minLat: number;
  minLon: number;
  totalBuildings: number;
  chunks: BuildingChunkMeta[];
}

interface ParsedBuilding {
  baseY: number;
  height: number;
  style: number;
  verts: [number, number][];
}

export interface ParsedBuildingChunk {
  count: number;
  centerLat: number;
  centerLon: number;
  buildings: ParsedBuilding[];
}

const STYLE_HEX_PALETTE: readonly [string, string][] = [
  // Residential 0..3
  ['#cfc5b4', '#4b4e54'],
  ['#9e6b5b', '#584840'],
  ['#c5cbd1', '#424850'],
  ['#bfb49f', '#544d46'],
  // Industrial 4..7
  ['#9aa3ab', '#666b70'],
  ['#b7b4ab', '#717478'],
  ['#869099', '#5e6469'],
  ['#c5c5be', '#6d7074'],
  // Commercial 8..11
  ['#c4baa8', '#52575e'],
  ['#a87a68', '#4d5258'],
  ['#b4bbc0', '#585d64'],
  ['#9f988c', '#4a4f55'],
  // High-Rise 12..15
  ['#476075', '#343c44'],
  ['#bdb6a6', '#66625a'],
  ['#5b788f', '#3c4854'],
  ['#3b4b59', '#2d353d'],
];

const STYLE_RGB = STYLE_HEX_PALETTE.map(([wallHex, roofHex]) => {
  const wall = new THREE.Color(wallHex);
  const roof = new THREE.Color(roofHex);
  return {
    wr: wall.r,
    wg: wall.g,
    wb: wall.b,
    rr: roof.r,
    rg: roof.g,
    rb: roof.b,
  };
});

const PITCHED_ROOF_HEX: readonly string[] = [
  '#444950', // architectural charcoal slate
  '#5c473b', // weathered cedar / umber
  '#6b483e', // terracotta / russet shingle
  '#385044', // coastal forest-green metal
  '#767e85', // galvanized zinc-silver standing seam
];

const INDUSTRIAL_ROOF_HEX: readonly string[] = [
  '#7a8086', // galvanized steel
  '#5d6166', // weathered iron-grey
  '#6d675f', // oxidized warm grey
];

const FLAT_COMMERCIAL_ROOF_HEX: readonly string[] = [
  '#7c7e80', // sun-bleached light TPO/gravel
  '#585c62', // medium tar-and-gravel
  '#3a3f46', // dark EPDM membrane
];

const PITCHED_ROOF_RGB = PITCHED_ROOF_HEX.map((h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b] as [number, number, number];
});
const INDUSTRIAL_ROOF_RGB = INDUSTRIAL_ROOF_HEX.map((h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b] as [number, number, number];
});
const FLAT_COMMERCIAL_ROOF_RGB = FLAT_COMMERCIAL_ROOF_HEX.map((h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b] as [number, number, number];
});

function pickRoofColor(
  cat: number,
  flags: number,
  seed: number,
  fallback: [number, number, number],
): [number, number, number] {
  const idxHash = Math.abs(Math.sin(seed * 91.73 + cat * 13.1));
  if (flags & BUILDING_FLAG_PITCHED_ROOF) {
    const isMetal = (seed - Math.floor(seed)) > 0.68;
    const pool = isMetal ? [3, 4] : [0, 1, 2];
    const p = PITCHED_ROOF_RGB[pool[Math.floor(idxHash * pool.length) % pool.length]!]!;
    return [p[0], p[1], p[2]];
  }
  if (cat === 1) {
    const p = INDUSTRIAL_ROOF_RGB[Math.floor(idxHash * INDUSTRIAL_ROOF_RGB.length) % INDUSTRIAL_ROOF_RGB.length]!;
    return [p[0], p[1], p[2]];
  }
  if (cat >= 2) {
    const p = FLAT_COMMERCIAL_ROOF_RGB[Math.floor(idxHash * FLAT_COMMERCIAL_ROOF_RGB.length) % FLAT_COMMERCIAL_ROOF_RGB.length]!;
    return [p[0], p[1], p[2]];
  }
  return fallback;
}

export function createBuildingMaterial(nightFactorUniform = { value: 0 }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.08,
  });
  mat.customProgramCacheKey = () => 'shipsim-buildings-v3';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightFactor = nightFactorUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aWallUV;
        attribute vec2 aWallStyle;
        varying vec2 vWallUV;
        varying vec2 vWallStyle;
        varying float vRoofNormY;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vWallUV = aWallUV;
        vWallStyle = aWallStyle;
        vRoofNormY = objectNormal.y;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uNightFactor;
        varying vec2 vWallUV;
        varying vec2 vWallStyle;
        varying float vRoofNormY;
        float sbHash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        float sbNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(sbHash12(i), sbHash12(i + vec2(1.0, 0.0)), u.x),
            mix(sbHash12(i + vec2(0.0, 1.0)), sbHash12(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float sbGlassMask = 0.0;
        float sbRoughTarget = -1.0;
        float sbMetalTarget = -1.0;
        vec3 sbNightGlow = vec3(0.0);
        if (vWallStyle.x < -0.5) {
          // Procedural roof & rooftop mechanical textures (negative aWallStyle.x classes)
          float rCls = floor(-vWallStyle.x + 0.5);
          float seed = vWallStyle.y;
          vec2 ruv = vWallUV;
          vec2 rfw = max(fwidth(ruv), vec2(0.001));
          float rpx = max(rfw.x, rfw.y);
          float rDetail = 1.0 - smoothstep(0.35, 1.8, rpx);
          float rMacro = sbNoise(ruv * 0.14 + vec2(seed * 17.0, 3.1));

          if (rCls < 1.5) {
            // -1: Dimensional shingles (0.30 m courses, 0.46 m staggered tabs, mineral granules, eave AO)
            float row = floor(ruv.y / 0.30);
            float rowF = fract(ruv.y / 0.30);
            float tabOff = mod(row, 2.0) * 0.5;
            vec2 tabCell = vec2(floor(ruv.x / 0.46 + tabOff), row);
            float tabF = fract(ruv.x / 0.46 + tabOff);
            float tabTone = sbHash12(tabCell + vec2(seed * 11.3, 2.7));
            float courseShadow = 1.0 - 0.24 * (1.0 - smoothstep(0.0, 0.14, rowF));
            float tabGap = 1.0 - 0.18 * step(0.93, tabF);
            float gran = sbNoise(ruv * 6.5) * 0.10 - 0.05;
            float eaveAO = mix(0.78, 1.0, smoothstep(0.0, 0.65, ruv.y));
            diffuseColor.rgb *= mix(1.0, (0.86 + 0.26 * tabTone) * courseShadow * tabGap + gran, rDetail);
            diffuseColor.rgb *= (0.92 + 0.16 * rMacro) * eaveAO;
            sbRoughTarget = 0.91;
            sbMetalTarget = 0.02;
          } else if (rCls < 2.5) {
            // -2: Standing-seam metal roof (0.56 m raised vertical seams running eave-to-ridge)
            float seamF = fract(ruv.x / 0.56);
            float rib = smoothstep(0.06, 0.0, seamF) + smoothstep(0.94, 1.0, seamF);
            float ribShade = smoothstep(0.14, 0.02, seamF) * 0.14 - smoothstep(0.86, 0.98, seamF) * 0.10;
            float panelTone = 0.95 + 0.08 * sbHash12(vec2(floor(ruv.x / 0.56), seed * 19.0));
            diffuseColor.rgb *= (0.94 + 0.12 * rMacro) * mix(1.0, panelTone + ribShade - 0.12 * clamp(rib, 0.0, 1.0), rDetail);
            sbRoughTarget = mix(0.46, 0.36, clamp(rib, 0.0, 1.0) * rDetail);
            sbMetalTarget = 0.36;
          } else if (rCls < 3.5) {
            // -3: Industrial corrugated steel deck, purlin seams, weathering & skylights
            float rib = sin(ruv.x * (6.2831853 / 0.25));
            float purlin = step(0.96, fract(ruv.y / 2.5));
            float bayId = sbHash12(floor(ruv / vec2(8.0, 10.0)) + vec2(seed * 7.3, 1.1));
            vec2 skCell = fract(ruv / vec2(8.0, 10.0));
            float isSkylight = step(0.76, bayId)
              * step(0.30, skCell.x) * step(skCell.x, 0.70)
              * step(0.25, skCell.y) * step(skCell.y, 0.75);
            float rust = smoothstep(0.62, 0.88, sbNoise(ruv * 0.22 + vec2(-4.1, seed * 9.0))) * 0.28;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.31, 0.24), rust);
            diffuseColor.rgb *= (0.90 + 0.18 * rMacro) * (1.0 + (0.055 * rib - 0.10 * purlin) * rDetail);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.66, 0.72), isSkylight * 0.78);
            sbGlassMask = max(sbGlassMask, isSkylight * 0.45);
            sbNightGlow = vec3(1.0, 0.88, 0.64) * isSkylight * 0.32;
            sbRoughTarget = mix(0.68, 0.26, isSkylight);
            sbMetalTarget = mix(0.26, 0.10, isSkylight);
          } else if (rCls < 4.5) {
            // -4: Commercial tar-and-gravel / TPO membrane + staggered roll seams + rooftop equipment
            float rollRow = floor(ruv.y / 3.2);
            float rollOff = mod(rollRow, 2.0) * 0.5;
            float seamY = step(0.96, fract(ruv.y / 3.2));
            float seamX = step(0.975, fract(ruv.x / 9.6 + rollOff));
            float gravel = sbNoise(ruv * 2.8) * 0.55 + sbNoise(ruv * 6.3 + vec2(3.1, -5.2)) * 0.45;
            float puddle = smoothstep(0.72, 0.86, sbNoise(ruv * 0.085 + vec2(seed * 23.0, -7.4)));
            diffuseColor.rgb *= (0.88 + 0.22 * rMacro) * (1.0 + (gravel - 0.5) * 0.14 * rDetail);
            diffuseColor.rgb *= 1.0 - 0.14 * max(seamX, seamY) * rDetail;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.76, puddle * 0.55);
            // Sparse rooftop HVAC / skylight / hatch units on interior grid cells.
            vec2 eqCell = floor(ruv / 14.0);
            vec2 eqF = fract(ruv / 14.0);
            float eqRoll = sbHash12(eqCell + vec2(seed * 13.7, 4.9));
            float eqBox = step(0.78, eqRoll) * step(0.32, eqF.x) * step(eqF.x, 0.68) * step(0.32, eqF.y) * step(eqF.y, 0.68);
            float eqRing = step(0.78, eqRoll) * step(length(eqF - 0.5), 0.11);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.18 + vec3(0.05), eqBox * 0.65 * rDetail);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.18, 0.20), eqRing * 0.75 * rDetail);
            sbRoughTarget = mix(0.90, 0.34, puddle * 0.75);
            sbMetalTarget = mix(0.05, 0.32, eqBox * rDetail);
          } else if (rCls < 5.5) {
            // -5: Silo / storage tank radial steel cap with spoke seams, catwalk ring & fill spout AO
            float rad = length(ruv);
            float ang = rad > 0.001 ? atan(ruv.y, ruv.x) : 0.0;
            float spokes = smoothstep(0.92, 0.99, abs(sin(ang * 8.0))) * smoothstep(0.6, 1.5, rad);
            float catwalk = smoothstep(0.92, 0.98, abs(sin(rad * 0.65))) * smoothstep(2.0, 2.5, rad);
            float spoutAO = 1.0 - 0.32 * (1.0 - smoothstep(0.25, 1.8, rad));
            float capGrain = sbNoise(ruv * 0.55 + vec2(seed * 7.1, 2.3));
            diffuseColor.rgb *= (0.90 + 0.18 * capGrain) * spoutAO;
            diffuseColor.rgb *= 1.0 - 0.18 * max(spokes, catwalk * 0.7) * rDetail;
            sbRoughTarget = 0.68;
            sbMetalTarget = 0.22;
          } else {
            // -6: Mechanical penthouse louvers (sides) & circular exhaust-fan grille (top)
            if (abs(vRoofNormY) > 0.7) {
              float dFan = length(ruv);
              float ring = smoothstep(0.10, 0.0, abs(dFan - 0.95));
              float blades = step(dFan, 0.90) * (0.45 + 0.55 * step(0.2, sin(atan(ruv.y, ruv.x) * 6.0 + dFan * 2.0)));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.16, 0.18, 0.20), clamp(ring * 0.6 + blades * 0.7, 0.0, 1.0) * rDetail);
              sbRoughTarget = 0.55;
              sbMetalTarget = 0.38;
            } else {
              float slat = step(0.55, fract(ruv.y / 0.38));
              float panel = step(0.08, fract(ruv.x / 2.2)) * step(fract(ruv.x / 2.2), 0.92) * step(0.18, ruv.y);
              diffuseColor.rgb *= 1.0 - 0.36 * slat * panel * rDetail;
              sbRoughTarget = 0.62;
              sbMetalTarget = 0.30;
            }
          }
        } else if (vWallUV.x >= 0.0) {
          float cls = floor(vWallStyle.x + 0.5);
          float seed = vWallStyle.y;
          vec2 fw = max(fwidth(vWallUV), vec2(0.001));
          float px = max(fw.x, fw.y);
          float detailFade = 1.0 - smoothstep(0.45, 1.6, px);
          float v = vWallUV.y;

          if (cls > 4.5) {
            // Silo / cylindrical concrete or steel tank bands + vertical slip-form/plate joints
            if (v >= 0.0) {
              float seam = smoothstep(0.92, 0.99, fract(v / 2.8));
              float vJoint = smoothstep(0.95, 0.995, fract(vWallUV.x / 3.6));
              diffuseColor.rgb *= 1.0 - (0.14 * seam + 0.08 * vJoint) * detailFade;
            }
          } else if (v < 0.0) {
            diffuseColor.rgb *= 0.72;
          } else if (cls > 3.5) {
            // 4: Glass curtain-wall high-rise
            vec2 cell = vec2(floor(vWallUV.x / 2.2), floor(v / 3.6));
            float fu = fract(vWallUV.x / 2.2);
            float fv = fract(v / 3.6);
            float pane = step(0.10, fu) * step(fu, 0.90) * step(0.24, fv) * step(fv, 0.94);
            float rnd = sbHash12(cell + vec2(seed * 19.0, 3.7));
            float lit = smoothstep(0.76, 0.98, rnd);
            vec3 glassCol = mix(vec3(0.11, 0.18, 0.24), vec3(0.25, 0.34, 0.43), rnd * 0.65)
              + vec3(0.11, 0.10, 0.06) * (lit * 0.32);
            vec3 spandrelCol = diffuseColor.rgb * 0.78;
            vec3 detailed = mix(spandrelCol, glassCol, pane);
            vec3 farGlass = mix(diffuseColor.rgb * 0.65, vec3(0.17, 0.25, 0.33), 0.55);
            diffuseColor.rgb = mix(farGlass, detailed, detailFade);
            sbGlassMask = mix(0.45, 0.92 * pane, detailFade);
            float on = step(0.42, rnd);
            vec3 warmCool = mix(vec3(1.0, 0.84, 0.56), vec3(0.76, 0.90, 1.0), fract(rnd * 7.13));
            sbNightGlow = warmCool * pane * on * detailFade * 1.1;
          } else if (cls > 2.5) {
            // 3: Masonry / limestone high-rise with punched windows + stone course grain
            vec2 cell = vec2(floor(vWallUV.x / 2.4), floor(v / 3.6));
            float fu = fract(vWallUV.x / 2.4);
            float fv = fract(v / 3.6);
            float win = step(0.22, fu) * step(fu, 0.78) * step(0.28, fv) * step(fv, 0.84);
            float rnd = sbHash12(cell + vec2(seed * 13.0, 5.1));
            float course = 0.96 + 0.04 * sbNoise(vec2(vWallUV.x * 0.8, v * 2.1));
            vec3 winCol = mix(vec3(0.12, 0.16, 0.21), vec3(0.24, 0.28, 0.32), rnd * 0.55);
            float groundDark = mix(0.84, 1.0, smoothstep(0.0, 4.0, v));
            diffuseColor.rgb = mix(diffuseColor.rgb * groundDark * mix(1.0, course, detailFade), winCol, win * 0.82 * detailFade);
            sbGlassMask = 0.68 * win * detailFade;
            float on = step(0.48, rnd);
            sbNightGlow = vec3(1.0, 0.83, 0.54) * win * on * detailFade * 0.95;
          } else if (cls > 1.5) {
            // 2: Commercial / mid-rise with ground storefront, brick/stone course grain & upper windows
            vec2 cell = vec2(floor(vWallUV.x / 2.6), floor(v / 3.7));
            float fu = fract(vWallUV.x / 2.6);
            float fv = fract(v / 3.7);
            float upperWin = step(0.24, fu) * step(fu, 0.76) * step(0.30, fv) * step(fv, 0.82);
            float storeWin = step(0.12, fu) * step(fu, 0.88) * step(0.15, v / 3.7) * step(v / 3.7, 0.88);
            float win = v < 4.0 ? storeWin : upperWin;
            float rnd = sbHash12(cell + vec2(seed * 11.0, 2.3));
            float masonry = 0.95 + 0.06 * sbNoise(vec2(vWallUV.x * 1.1, v * 2.4));
            vec3 winCol = mix(vec3(0.12, 0.15, 0.19), vec3(0.23, 0.26, 0.29), rnd * 0.5);
            diffuseColor.rgb = mix(diffuseColor.rgb * (v < 4.0 ? 0.86 : 1.0) * mix(1.0, masonry, detailFade), winCol, win * 0.78 * detailFade);
            sbGlassMask = 0.62 * win * detailFade;
            float on = step(0.45, rnd);
            sbNightGlow = vec3(1.0, 0.86, 0.58) * win * on * detailFade * (v < 4.0 ? 1.1 : 0.8);
          } else if (cls > 0.5) {
            // 1: Industrial / warehouse corrugated ribs + upper clerestory strip
            float rib = 0.94 + 0.06 * sin(vWallUV.x * 5.2);
            float baseTone = mix(0.84, 1.0, smoothstep(0.0, 3.6, v));
            float clere = step(0.76, fract(max(0.0, v - 1.0) / 8.0)) * step(4.5, v);
            diffuseColor.rgb *= mix(1.0, rib, detailFade) * baseTone;
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.24, 0.28), clere * 0.55 * detailFade);
            sbGlassMask = 0.35 * clere * detailFade;
          } else {
            // 0: Residential siding & domestic windows + subtle masonry variation
            vec2 cell = vec2(floor(vWallUV.x / 2.8), floor(v / 3.0));
            float fu = fract(vWallUV.x / 2.8);
            float fv = fract(v / 3.0);
            float win = step(0.31, fu) * step(fu, 0.69) * step(0.32, fv) * step(fv, 0.76);
            float rnd = sbHash12(cell + vec2(seed * 7.0, 1.9));
            float clap = 0.97 + 0.03 * sin(v * 9.5);
            float course = 0.97 + 0.04 * sbNoise(vec2(vWallUV.x * 1.4, v * 3.0));
            vec3 winCol = mix(vec3(0.13, 0.16, 0.20), vec3(0.28, 0.26, 0.22), smoothstep(0.65, 0.95, rnd) * 0.45);
            diffuseColor.rgb *= mix(1.0, clap * course, detailFade);
            diffuseColor.rgb = mix(diffuseColor.rgb, winCol, win * 0.75 * detailFade);
            sbGlassMask = 0.50 * win * detailFade;
            float on = step(0.58, rnd);
            sbNightGlow = vec3(1.0, 0.82, 0.52) * win * on * detailFade * 0.75;
          }
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += sbNightGlow * uNightFactor;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (sbRoughTarget >= 0.0) {
          roughnessFactor = sbRoughTarget;
        }
        roughnessFactor = mix(roughnessFactor, 0.20, sbGlassMask);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        if (sbMetalTarget >= 0.0) {
          metalnessFactor = sbMetalTarget;
        }
        metalnessFactor = mix(metalnessFactor, 0.52, sbGlassMask);`,
      );
  };
  return mat;
}

export function parseBuildingChunk(buf: ArrayBuffer): ParsedBuildingChunk {
  if (buf.byteLength < 16) {
    throw new Error(`Invalid building chunk size: ${buf.byteLength}`);
  }
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== BUILDING_CHUNK_MAGIC) {
    throw new Error(`Invalid building chunk magic: 0x${magic.toString(16)}`);
  }
  const count = view.getUint32(4, true);
  const centerLat = view.getFloat32(8, true);
  const centerLon = view.getFloat32(12, true);

  const buildings: ParsedBuilding[] = [];
  let offset = 16;
  for (let i = 0; i < count; i++) {
    if (offset + 6 > buf.byteLength) break;
    const baseY = view.getInt16(offset, true) * 0.1;
    const height = view.getUint16(offset + 2, true) * 0.1;
    const style = view.getUint8(offset + 4);
    const numVerts = view.getUint8(offset + 5);
    offset += 6;

    const verts: [number, number][] = [];
    for (let v = 0; v < numVerts; v++) {
      if (offset + 4 > buf.byteLength) break;
      const e = view.getInt16(offset, true) * 0.1;
      const n = view.getInt16(offset + 2, true) * 0.1;
      verts.push([e, n]);
      offset += 4;
    }
    if (verts.length >= 3) {
      buildings.push({ baseY, height, style, verts });
    }
  }

  return { count, centerLat, centerLon, buildings };
}

interface MeshArrays {
  pos: number[];
  norm: number[];
  col: number[];
  uv: number[];
  wstyle: number[];
  idx: number[];
}

function signedArea2(verts: readonly [number, number][]): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i++) {
    const [x0, y0] = verts[i]!;
    const [x1, y1] = verts[(i + 1) % verts.length]!;
    area2 += x0 * y1 - x1 * y0;
  }
  return area2;
}

function pointInPoly2D(e: number, n: number, poly: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if ((yi > n) !== (yj > n) && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function computeOBB(verts: readonly [number, number][]): {
  cx: number;
  cn: number;
  ux: number;
  un: number;
  lengthM: number;
  widthM: number;
} {
  let ux = 1;
  let un = 0;
  let bestLen = -1;
  for (let i = 0; i < verts.length; i++) {
    const [e0, n0] = verts[i]!;
    const [e1, n1] = verts[(i + 1) % verts.length]!;
    const de = e1 - e0;
    const dn = n1 - n0;
    const len = Math.hypot(de, dn);
    if (len > bestLen) {
      bestLen = len;
      ux = de / (len || 1);
      un = dn / (len || 1);
    }
  }
  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const [e, n] of verts) {
    const u = e * ux + n * un;
    const v = -e * un + n * ux;
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }
  const lengthM = uMax - uMin;
  const widthM = vMax - vMin;
  const cu = 0.5 * (uMin + uMax);
  const cv = 0.5 * (vMin + vMax);
  const cx = cu * ux - cv * un;
  const cn = cu * un + cv * ux;
  if (widthM > lengthM) {
    return { cx, cn, ux: -un, un: ux, lengthM: widthM, widthM: lengthM };
  }
  return { cx, cn, ux, un, lengthM, widthM };
}

function pushQuad(
  out: MeshArrays,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  nx: number,
  ny: number,
  nz: number,
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  uv3: [number, number],
  wsClass: number,
  wsSeed: number,
  cBot: [number, number, number],
  cTop: [number, number, number] = cBot,
): void {
  const base = out.pos.length / 3;
  out.pos.push(...p0, ...p1, ...p2, ...p3);
  out.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  out.uv.push(...uv0, ...uv1, ...uv2, ...uv3);
  out.wstyle.push(wsClass, wsSeed, wsClass, wsSeed, wsClass, wsSeed, wsClass, wsSeed);
  out.col.push(...cBot, ...cBot, ...cTop, ...cTop);
  out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function pushComputedQuad(
  out: MeshArrays,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  cBot: [number, number, number],
  cTop: [number, number, number] = cBot,
  uv0: [number, number] = [-1, -1],
  uv1: [number, number] = [-1, -1],
  uv2: [number, number] = [-1, -1],
  uv3: [number, number] = [-1, -1],
  wsClass = 0,
  wsSeed = 0,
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
  if (len < 1e-6) return;
  nx /= len;
  ny /= len;
  nz /= len;
  pushQuad(out, p0, p1, p2, p3, nx, ny, nz, uv0, uv1, uv2, uv3, wsClass, wsSeed, cBot, cTop);
}

function pushComputedTri(
  out: MeshArrays,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  col: [number, number, number],
  uv0: [number, number] = [-1, -1],
  uv1: [number, number] = [-1, -1],
  uv2: [number, number] = [-1, -1],
  wsClass = 0,
  wsSeed = 0,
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
  if (len < 1e-6) return;
  nx /= len;
  ny /= len;
  nz /= len;
  const base = out.pos.length / 3;
  out.pos.push(...p0, ...p1, ...p2);
  out.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  out.uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
  out.wstyle.push(wsClass, wsSeed, wsClass, wsSeed, wsClass, wsSeed);
  out.col.push(...col, ...col, ...col);
  out.idx.push(base, base + 1, base + 2);
}

function addOrientedBox(
  out: MeshArrays,
  cx: number,
  cn: number,
  ux: number,
  un: number,
  hw: number,
  hd: number,
  yBot: number,
  yTop: number,
  wallCol: [number, number, number],
  roofCol: [number, number, number],
  wsClass = 0,
  wsSeed = 0,
): void {
  const vx = -un;
  const vn = ux;
  const boxH = Math.max(0.1, yTop - yBot);
  const corners: [number, number][] = [
    [cx - ux * hw - vx * hd, cn - un * hw - vn * hd],
    [cx + ux * hw - vx * hd, cn + un * hw - vn * hd],
    [cx + ux * hw + vx * hd, cn + un * hw + vn * hd],
    [cx - ux * hw + vx * hd, cn - un * hw + vn * hd],
  ];
  for (let i = 0; i < 4; i++) {
    const [e0, n0] = corners[i]!;
    const [e1, n1] = corners[(i + 1) % 4]!;
    const de = e1 - e0;
    const dn = n1 - n0;
    const len = Math.hypot(de, dn);
    if (len < 0.05) continue;
    const nx = dn / len;
    const nz = de / len;
    const shade = 1.0 + 0.04 * nx;
    const c: [number, number, number] = [wallCol[0] * shade, wallCol[1] * shade, wallCol[2] * shade];
    pushQuad(
      out,
      [e0, yBot, -n0],
      [e1, yBot, -n1],
      [e1, yTop, -n1],
      [e0, yTop, -n0],
      nx,
      0,
      nz,
      [0, 0],
      [len, 0],
      [len, boxH],
      [0, boxH],
      wsClass,
      wsSeed,
      c,
    );
  }
  pushComputedQuad(
    out,
    [corners[0]![0], yTop, -corners[0]![1]],
    [corners[1]![0], yTop, -corners[1]![1]],
    [corners[2]![0], yTop, -corners[2]![1]],
    [corners[3]![0], yTop, -corners[3]![1]],
    roofCol,
    roofCol,
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    wsClass,
    wsSeed,
  );
}

function addCylinderPart(
  out: MeshArrays,
  cx: number,
  cn: number,
  y0: number,
  y1: number,
  baseY: number,
  r: number,
  segs: number,
  capH: number,
  wsClass: number,
  wsSeed: number,
  wallCol: [number, number, number],
  roofCol: [number, number, number],
): void {
  const step = (Math.PI * 2) / segs;
  const circum = Math.PI * 2 * r;
  const vBot = y0 - baseY;
  const vTop = y1 - baseY;
  const apex: [number, number, number] = [cx, y1 + capH, -cn];
  const topFlat: [number, number, number] = [cx, y1, -cn];

  for (let i = 0; i < segs; i++) {
    const a0 = i * step;
    const a1 = (i + 1) * step;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const e0 = cx + r * c0;
    const n0 = cn + r * s0;
    const e1 = cx + r * c1;
    const n1 = cn + r * s1;
    const u0 = (i / segs) * circum;
    const u1 = ((i + 1) / segs) * circum;
    const xm = 0.5 * (c0 + c1);
    const tintBot = 0.86 * (1.0 + 0.05 * xm);
    const tintTop = 1.04 * (1.0 + 0.05 * xm);
    const base = out.pos.length / 3;
    out.pos.push(e0, y0, -n0, e1, y0, -n1, e1, y1, -n1, e0, y1, -n0);
    out.norm.push(c0, 0, -s0, c1, 0, -s1, c1, 0, -s1, c0, 0, -s0);
    out.uv.push(u0, vBot, u1, vBot, u1, vTop, u0, vTop);
    out.wstyle.push(wsClass, wsSeed, wsClass, wsSeed, wsClass, wsSeed, wsClass, wsSeed);
    out.col.push(
      wallCol[0] * tintBot, wallCol[1] * tintBot, wallCol[2] * tintBot,
      wallCol[0] * tintBot, wallCol[1] * tintBot, wallCol[2] * tintBot,
      wallCol[0] * tintTop, wallCol[1] * tintTop, wallCol[2] * tintTop,
      wallCol[0] * tintTop, wallCol[1] * tintTop, wallCol[2] * tintTop,
    );
    out.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);

    if (capH > 0.05) {
      pushComputedTri(
        out,
        [e0, y1, -n0],
        [e1, y1, -n1],
        apex,
        roofCol,
        [e0 - cx, n0 - cn],
        [e1 - cx, n1 - cn],
        [0, 0],
        -5,
        wsSeed,
      );
    } else {
      pushComputedTri(
        out,
        [e0, y1, -n0],
        [e1, y1, -n1],
        topFlat,
        roofCol,
        [e0 - cx, n0 - cn],
        [e1 - cx, n1 - cn],
        [0, 0],
        -5,
        wsSeed,
      );
    }
  }
}

function minDistToPolyEdges(px: number, py: number, verts: readonly [number, number][]): number {
  let bestSq = Infinity;
  for (let i = 0; i < verts.length; i++) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < bestSq) bestSq = dSq;
  }
  return Math.sqrt(bestSq);
}

function appendFlatRoof(
  out: MeshArrays,
  verts: readonly [number, number][],
  roofY: number,
  roofCol: [number, number, number],
  obb: { cx: number; cn: number; ux: number; un: number },
  roofClass: number,
  wsSeed: number,
  parapetAO = false,
): void {
  const contour = verts.map(([e, n]) => new THREE.Vector2(e, n));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  if (faces.length === 0) return;

  const rBase = out.pos.length / 3;
  for (const p of contour) {
    const de = p.x - obb.cx;
    const dn = p.y - obb.cn;
    const u = de * obb.ux + dn * obb.un;
    const v = -de * obb.un + dn * obb.ux;
    const ao = parapetAO ? 0.80 + 0.20 * Math.min(1, minDistToPolyEdges(p.x, p.y, verts) / 2.2) : 1.0;
    out.pos.push(p.x, roofY, -p.y);
    out.norm.push(0, 1, 0);
    out.uv.push(u, v);
    out.wstyle.push(roofClass, wsSeed);
    out.col.push(roofCol[0] * ao, roofCol[1] * ao, roofCol[2] * ao);
  }
  for (const tri of faces) {
    const i0 = tri[0]!;
    const i1 = tri[1]!;
    const i2 = tri[2]!;
    const p0 = contour[i0]!;
    const p1 = contour[i1]!;
    const p2 = contour[i2]!;
    const crossY = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (crossY >= 0) {
      out.idx.push(rBase + i0, rBase + i1, rBase + i2);
    } else {
      out.idx.push(rBase + i0, rBase + i2, rBase + i1);
    }
  }
}

function appendExteriorWalls(
  out: MeshArrays,
  verts: readonly [number, number][],
  y0: number,
  y1: number,
  baseY: number,
  wsClass: number,
  wsSeed: number,
  wallCol: [number, number, number],
): void {
  const vBot = y0 - baseY;
  const vTop = y1 - baseY;
  let uAccum = 0;
  let prevDirE = 0;
  let prevDirN = 0;
  let hasPrev = false;

  for (let i = 0; i < verts.length; i++) {
    const [e0, n0] = verts[i]!;
    const [e1, n1] = verts[(i + 1) % verts.length]!;
    const de = e1 - e0;
    const dn = n1 - n0;
    const len = Math.hypot(de, dn);
    if (len < 0.1) continue;

    const dirE = de / len;
    const dirN = dn / len;
    if (!hasPrev || len >= 2.2 || dirE * prevDirE + dirN * prevDirN < 0.92) {
      uAccum = 0;
    }
    const u0 = uAccum;
    const u1 = uAccum + len;
    uAccum = u1;
    prevDirE = dirE;
    prevDirN = dirN;
    hasPrev = true;

    const nx = dn / len;
    const nz = de / len;
    const dirShade = 1.0 + 0.04 * nx;
    const botTint = 0.84 * dirShade;
    const topTint = 1.04 * dirShade;

    pushQuad(
      out,
      [e0, y0, -n0],
      [e1, y0, -n1],
      [e1, y1, -n1],
      [e0, y1, -n0],
      nx,
      0,
      nz,
      [u0, vBot],
      [u1, vBot],
      [u1, vTop],
      [u0, vTop],
      wsClass,
      wsSeed,
      [wallCol[0] * botTint, wallCol[1] * botTint, wallCol[2] * botTint],
      [wallCol[0] * topTint, wallCol[1] * topTint, wallCol[2] * topTint],
    );
  }
}

export function buildBuildingChunkMesh(
  chunk: ParsedBuildingChunk,
  geo: Geo,
  material: THREE.Material,
  excludeBuilding?: (lat: number, lon: number, heightM: number) => boolean,
): THREE.Mesh | null {
  const out: MeshArrays = { pos: [], norm: [], col: [], uv: [], wstyle: [], idx: [] };
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });

  for (const b of chunk.buildings) {
    if (b.verts.length < 3 || b.height <= 0.1) continue;
    if (excludeBuilding) {
      let sumE = 0;
      let sumN = 0;
      for (const [ve, vn] of b.verts) {
        sumE += ve;
        sumN += vn;
      }
      const ll = geo.toLatLon(chunkEast + sumE / b.verts.length, chunkNorth + sumN / b.verts.length);
      if (excludeBuilding(ll.lat, ll.lon, b.height)) continue;
    }
    const verts = signedArea2(b.verts) >= 0 ? b.verts : [...b.verts].reverse();
    const baseStyle = b.style & 0x0f;
    const cat = (baseStyle >> 2) & 0x03;
    const flags = b.style & 0xf0;
    const palette = STYLE_RGB[baseStyle % STYLE_RGB.length] ?? STYLE_RGB[0]!;
    const wallCol: [number, number, number] = [palette.wr, palette.wg, palette.wb];

    const y0 = b.baseY - 4.5;
    const y1 = b.baseY + b.height;
    const seed = Math.abs(Math.sin(verts[0]![0] * 12.9898 + verts[0]![1] * 78.233 + b.height * 3.17));
    const roofCol = pickRoofColor(cat, flags, seed, [palette.rr, palette.rg, palette.rb]);

    if (flags & BUILDING_FLAG_SILO_TANK) {
      const obb = computeOBB(verts);
      const area = Math.abs(signedArea2(verts)) * 0.5;
      if (obb.lengthM / Math.max(obb.widthM, 1) >= 1.65 && obb.lengthM >= 18) {
        const nBins = Math.max(2, Math.min(6, Math.round(obb.lengthM / Math.max(obb.widthM * 0.85, 7))));
        const binStep = obb.lengthM / nBins;
        const binR = Math.max(2.6, Math.min(binStep * 0.48, obb.widthM * 0.48, 12));
        for (let bi = 0; bi < nBins; bi++) {
          const offsetAlong = (bi - (nBins - 1) * 0.5) * binStep;
          addCylinderPart(
            out,
            obb.cx + obb.ux * offsetAlong,
            obb.cn + obb.un * offsetAlong,
            y0,
            y1,
            b.baseY,
            binR,
            12,
            0,
            5,
            seed,
            wallCol,
            roofCol,
          );
        }
        addOrientedBox(
          out,
          obb.cx,
          obb.cn,
          obb.ux,
          obb.un,
          Math.max(3, obb.lengthM * 0.42),
          Math.max(2, binR * 0.52),
          y1 - 0.3,
          y1 + 2.2,
          wallCol,
          roofCol,
          -6,
          seed,
        );
      } else {
        const r = Math.max(2.8, Math.min(28.0, Math.sqrt(area / Math.PI)));
        const capH = Math.max(0.8, Math.min(1.8, r * 0.14));
        addCylinderPart(out, obb.cx, obb.cn, y0, y1, b.baseY, r, 16, capH, 5, seed, wallCol, roofCol);
      }
      continue;
    }

    const wallClass =
      cat === 3
        ? flags & BUILDING_FLAG_GLASS_FACADE
          ? 4
          : 3
        : cat === 2 && flags & BUILDING_FLAG_GLASS_FACADE
          ? 4
          : cat;

    appendExteriorWalls(out, verts, y0, y1, b.baseY, wallClass, seed, wallCol);

    if ((flags & BUILDING_FLAG_PITCHED_ROOF) && verts.length === 4) {
      const p = verts;
      const d01 = Math.hypot(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1]);
      const d12 = Math.hypot(p[2]![0] - p[1]![0], p[2]![1] - p[1]![1]);
      const d23 = Math.hypot(p[3]![0] - p[2]![0], p[3]![1] - p[2]![1]);
      const d30 = Math.hypot(p[0]![0] - p[3]![0], p[0]![1] - p[3]![1]);
      const along01 = d01 + d23 >= d12 + d30;
      const [q0, q1, q2, q3] = along01 ? [p[0]!, p[1]!, p[2]!, p[3]!] : [p[1]!, p[2]!, p[3]!, p[0]!];
      const longSide = along01 ? 0.5 * (d01 + d23) : 0.5 * (d12 + d30);
      const shortSide = along01 ? 0.5 * (d12 + d30) : 0.5 * (d01 + d23);
      const ridgeH = Math.max(1.3, Math.min(3.0, shortSide * 0.24));
      const slopeLen = Math.hypot(shortSide * 0.5, ridgeH);
      const roofCls = seed > 0.68 ? -2 : -1; // -2 standing-seam metal (~32%), -1 dimensional shingles (~68%)

      const maE = 0.5 * (q3[0] + q0[0]);
      const maN = 0.5 * (q3[1] + q0[1]);
      const mbE = 0.5 * (q1[0] + q2[0]);
      const mbN = 0.5 * (q1[1] + q2[1]);
      const ridgeVecE = mbE - maE;
      const ridgeVecN = mbN - maN;
      const ridgeLen = Math.hypot(ridgeVecE, ridgeVecN) || 1;
      const rux = ridgeVecE / ridgeLen;
      const run = ridgeVecN / ridgeLen;

      const slopeColA: [number, number, number] = [roofCol[0] * 1.06, roofCol[1] * 1.06, roofCol[2] * 1.06];
      const slopeColB: [number, number, number] = [roofCol[0] * 0.94, roofCol[1] * 0.94, roofCol[2] * 0.94];
      const eaveLen01 = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
      const eaveLen23 = Math.hypot(q3[0] - q2[0], q3[1] - q2[1]);

      if (seed > 0.55 && longSide / Math.max(shortSide, 1) < 2.4) {
        // Hipped roof: inset ridge ends inward along the ridge vector so all 4 faces slope down.
        const hipInset = Math.min(shortSide * 0.48, longSide * 0.34);
        const hAE = maE + rux * hipInset;
        const hAN = maN + run * hipInset;
        const hBE = mbE - rux * hipInset;
        const hBN = mbN - run * hipInset;
        const mA: [number, number, number] = [hAE, y1 + ridgeH, -hAN];
        const mB: [number, number, number] = [hBE, y1 + ridgeH, -hBN];
        const hipLenA = Math.hypot(q0[0] - q3[0], q0[1] - q3[1]);
        const hipLenB = Math.hypot(q2[0] - q1[0], q2[1] - q1[1]);
        const hipSlope = Math.hypot(hipInset, ridgeH);

        pushComputedQuad(
          out,
          [q0[0], y1, -q0[1]],
          [q1[0], y1, -q1[1]],
          mB,
          mA,
          slopeColA,
          slopeColA,
          [0, 0],
          [eaveLen01, 0],
          [eaveLen01 - hipInset, slopeLen],
          [hipInset, slopeLen],
          roofCls,
          seed,
        );
        pushComputedQuad(
          out,
          [q2[0], y1, -q2[1]],
          [q3[0], y1, -q3[1]],
          mA,
          mB,
          slopeColB,
          slopeColB,
          [0, 0],
          [eaveLen23, 0],
          [eaveLen23 - hipInset, slopeLen],
          [hipInset, slopeLen],
          roofCls,
          seed,
        );
        pushComputedTri(
          out,
          [q3[0], y1, -q3[1]],
          [q0[0], y1, -q0[1]],
          mA,
          slopeColB,
          [0, 0],
          [hipLenA, 0],
          [hipLenA * 0.5, hipSlope],
          roofCls,
          seed,
        );
        pushComputedTri(
          out,
          [q1[0], y1, -q1[1]],
          [q2[0], y1, -q2[1]],
          mB,
          slopeColA,
          [0, 0],
          [hipLenB, 0],
          [hipLenB * 0.5, hipSlope],
          roofCls,
          seed,
        );
      } else {
        // Classic gabled roof: 2 sloped roof faces + 2 siding/clapboard gable triangles.
        const mA: [number, number, number] = [maE, y1 + ridgeH, -maN];
        const mB: [number, number, number] = [mbE, y1 + ridgeH, -mbN];
        const gableCol: [number, number, number] = [wallCol[0] * 0.96, wallCol[1] * 0.96, wallCol[2] * 0.96];
        const gLenA = Math.hypot(q0[0] - q3[0], q0[1] - q3[1]);
        const gLenB = Math.hypot(q2[0] - q1[0], q2[1] - q1[1]);

        pushComputedTri(
          out,
          [q3[0], y1, -q3[1]],
          [q0[0], y1, -q0[1]],
          mA,
          gableCol,
          [0, b.height],
          [gLenA, b.height],
          [gLenA * 0.5, b.height + ridgeH],
          wallClass,
          seed,
        );
        pushComputedTri(
          out,
          [q1[0], y1, -q1[1]],
          [q2[0], y1, -q2[1]],
          mB,
          gableCol,
          [0, b.height],
          [gLenB, b.height],
          [gLenB * 0.5, b.height + ridgeH],
          wallClass,
          seed,
        );
        pushComputedQuad(
          out,
          [q0[0], y1, -q0[1]],
          [q1[0], y1, -q1[1]],
          mB,
          mA,
          slopeColA,
          slopeColA,
          [0, 0],
          [eaveLen01, 0],
          [eaveLen01, slopeLen],
          [0, slopeLen],
          roofCls,
          seed,
        );
        pushComputedQuad(
          out,
          [q2[0], y1, -q2[1]],
          [q3[0], y1, -q3[1]],
          mA,
          mB,
          slopeColB,
          slopeColB,
          [0, 0],
          [eaveLen23, 0],
          [eaveLen23, slopeLen],
          [0, slopeLen],
          roofCls,
          seed,
        );
      }
      continue;
    }

    const obb = computeOBB(verts);
    if (cat >= 2) {
      const recess = Math.min(0.5, b.height * 0.08);
      const roofY = y1 - recess;
      appendFlatRoof(out, verts, roofY, roofCol, obb, -4, seed, true);
      const parapetCol: [number, number, number] = [roofCol[0] * 0.82, roofCol[1] * 0.82, roofCol[2] * 0.82];
      for (let i = 0; i < verts.length; i++) {
        const [e1, n1] = verts[i]!;
        const [e0, n0] = verts[(i + 1) % verts.length]!;
        const de = e1 - e0;
        const dn = n1 - n0;
        const len = Math.hypot(de, dn);
        if (len < 0.1) continue;
        pushQuad(
          out,
          [e0, roofY, -n0],
          [e1, roofY, -n1],
          [e1, y1, -n1],
          [e0, y1, -n0],
          dn / len,
          0,
          de / len,
          [-1, -1],
          [-1, -1],
          [-1, -1],
          [-1, -1],
          0,
          0,
          parapetCol,
        );
      }

      if (flags & BUILDING_FLAG_ROOF_MECH) {
        const hw = Math.max(2.5, Math.min(11.0, obb.lengthM * 0.16));
        const hd = Math.max(2.5, Math.min(11.0, obb.widthM * 0.18));
        const vx = -obb.un;
        const vn = obb.ux;
        const corners: [number, number][] = [
          [obb.cx - obb.ux * hw - vx * hd, obb.cn - obb.un * hw - vn * hd],
          [obb.cx + obb.ux * hw - vx * hd, obb.cn + obb.un * hw - vn * hd],
          [obb.cx + obb.ux * hw + vx * hd, obb.cn + obb.un * hw + vn * hd],
          [obb.cx - obb.ux * hw + vx * hd, obb.cn - obb.un * hw + vn * hd],
        ];
        if (corners.every(([ce, cn]) => pointInPoly2D(ce, cn, verts))) {
          const mechH = Math.max(2.2, Math.min(4.8, b.height * 0.08));
          const mechWall: [number, number, number] = [wallCol[0] * 0.88, wallCol[1] * 0.88, wallCol[2] * 0.88];
          const mechRoof: [number, number, number] = [roofCol[0] * 0.9, roofCol[1] * 0.9, roofCol[2] * 0.9];
          addOrientedBox(out, obb.cx, obb.cn, obb.ux, obb.un, hw, hd, roofY, roofY + mechH, mechWall, mechRoof, -6, seed);

          const hvacOff = hw * 1.45 + 1.8;
          const hx = obb.cx + obb.ux * hvacOff;
          const hn = obb.cn + obb.un * hvacOff;
          const hHw = Math.max(1.2, hw * 0.35);
          const hHd = Math.max(1.2, hd * 0.4);
          const hCorners: [number, number][] = [
            [hx - obb.ux * hHw - vx * hHd, hn - obb.un * hHw - vn * hHd],
            [hx + obb.ux * hHw - vx * hHd, hn + obb.un * hHw - vn * hHd],
            [hx + obb.ux * hHw + vx * hHd, hn + obb.un * hHw + vn * hHd],
            [hx - obb.ux * hHw + vx * hHd, hn - obb.un * hHw + vn * hHd],
          ];
          if (hCorners.every(([ce, cn]) => pointInPoly2D(ce, cn, verts))) {
            addOrientedBox(
              out,
              hx,
              hn,
              obb.ux,
              obb.un,
              hHw,
              hHd,
              roofY,
              roofY + Math.max(1.2, mechH * 0.55),
              mechWall,
              mechRoof,
              -6,
              seed,
            );
          }
        }
      }
    } else {
      appendFlatRoof(out, verts, y1, roofCol, obb, cat === 1 ? -3 : -4, seed, false);
    }
  }

  if (out.pos.length === 0 || out.idx.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(out.norm, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
  geom.setAttribute('aWallUV', new THREE.Float32BufferAttribute(out.uv, 2));
  geom.setAttribute('aWallStyle', new THREE.Float32BufferAttribute(out.wstyle, 2));
  geom.setIndex(out.idx);
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, material);
  mesh.position.set(chunkEast, 0, -chunkNorth);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export class ShorelineBuildingStreamer extends ShorelineChunkStreamer<ParsedBuildingChunk> {
  private readonly nightFactorUniform = { value: 0 };
  private activeLake: LakeId | null = null;

  constructor() {
    const nightFactorUniform = { value: 0 };
    const material = createBuildingMaterial(nightFactorUniform);
    super({
      groupName: 'shoreline-buildings',
      filePrefix: 'c',
      meshPrefix: 'buildings',
      loadRadiusM: 12_500,
      unloadRadiusM: 16_000,
      retainParsed: true,
      materials: [material],
      parseChunk: parseBuildingChunk,
      buildObject: (parsed, geo) =>
        buildBuildingChunkMesh(
          parsed,
          geo,
          material,
          this.activeLake === 'michigan'
            ? isInChicagoMainStemBridgehouseMask
            : this.activeLake === 'stclair'
              ? (lat, lon, heightM) =>
                  isInBelleIsleBuildingMask(lat, lon, heightM) ||
                  isInDetroitRiverfrontBuildingMask(lat, lon, heightM)
              : undefined,
        ),
    });
    this.nightFactorUniform = nightFactorUniform;
  }

  override setLake(lake: LakeId, geo: Geo, baseUrl: string | null): void {
    this.activeLake = lake;
    super.setLake(lake, geo, baseUrl);
  }

  setNightFactor(nightFactor: number): void {
    this.nightFactorUniform.value = nightFactor;
  }
}
