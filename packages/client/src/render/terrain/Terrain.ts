// Builds a 3D shoreline & lakebed mesh from quantized bathymetry tiles.

import * as THREE from 'three';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { GLSL_GRASS_BIOME_PARS } from './GrassBiome';
import type { PolygonMask, ShorelineClip } from './ShorelineClip';
import { TerrainDraper } from './TerrainDraper';

export interface TerrainPoolSplit {
  axisE?: number;
  axisN?: number;
  upperElevM?: number;
  evalSurfaceY?: (east: number, north: number) => number;
  /** Only lower/raise submerged bed (not dry land, decks or baked buildings), e.g. the Chicago River pool. */
  bedOnly?: boolean;
  /** Optional dry-land elevation ceiling (m datum), e.g. Chicago Riverwalk corridor. */
  capDryElevM?: (lat: number, lon: number) => number | null;
}

/** Densify the terrain grid inside these (fractional parent-grid) boxes, e.g. over narrow inset rivers. */
export interface TerrainRefine {
  boxes: readonly GridBounds[];
  subdiv: number;
}

function buildAxis(lo: number, hi: number, step: number, refine: TerrainRefine | undefined, isRow: boolean): number[] {
  const out: number[] = [];
  for (let v = lo; v <= hi + 1e-6; v += step) out.push(Math.min(v, hi));
  if (out[out.length - 1]! < hi - 1e-4) out.push(hi);
  if (!refine || refine.subdiv <= 1 || refine.boxes.length === 0) return out;
  const dense: number[] = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i]!;
    dense.push(a);
    if (i === out.length - 1) break;
    const b = out[i + 1]!;
    const hit = refine.boxes.some((bx) => (isRow ? b >= bx.r0 && a <= bx.r1 : b >= bx.c0 && a <= bx.c1));
    if (!hit) continue;
    for (let k = 1; k < refine.subdiv; k++) dense.push(a + ((b - a) * k) / refine.subdiv);
  }
  return dense;
}

function clampedCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const v =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  // Clamp to [min(p1, p2), max(p1, p2)] to eliminate Gibbs overshoot / fake islands near seawalls.
  const lo = p1 < p2 ? p1 : p2;
  const hi = p1 > p2 ? p1 : p2;
  return v < lo ? lo : v > hi ? hi : v;
}

function sampleElevationSmooth(
  df: DepthField,
  fr: number,
  fc: number,
): number {
  const m = df.manifest;
  if (df.loadedInsetCount > 0) {
    const lat = m.ulLat - fr * m.dLat;
    const lon = m.ulLon + fc * m.dLon;
    if (df.hasInsetAt(lat, lon)) {
      return df.sampleElevation(lat, lon) ?? -10.0;
    }
  }
  const rMax = m.rows - 1;
  const cMax = m.cols - 1;
  const r0 = Math.floor(fr);
  const c0 = Math.floor(fc);
  const tr = fr - r0;
  const tc = fc - c0;

  if (tr === 0 && tc === 0) {
    return df.sampleGrid(Math.max(0, Math.min(rMax, r0)), Math.max(0, Math.min(cMax, c0))) ?? -10.0;
  }

  const at = (r: number, c: number): number =>
    df.sampleGrid(Math.max(0, Math.min(rMax, r)), Math.max(0, Math.min(cMax, c))) ?? -10.0;

  const rowVals = [0, 0, 0, 0];
  for (let dr = -1; dr <= 2; dr++) {
    const rr = r0 + dr;
    rowVals[dr + 1] = clampedCatmullRom(at(rr, c0 - 1), at(rr, c0), at(rr, c0 + 1), at(rr, c0 + 2), tc);
  }
  return clampedCatmullRom(rowVals[0]!, rowVals[1]!, rowVals[2]!, rowVals[3]!, tr);
}

export function applyOrganicGrain(
  material: THREE.MeshStandardMaterial,
  amplitude = 0.1,
): THREE.MeshStandardMaterial {
  material.customProgramCacheKey = () => `shipsim-terrain-grain-v2-${amplitude.toFixed(2)}`;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGrainPos;
        varying float vWorldNormY;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vec3 wn = mat3(modelMatrix) * objectNormal;
        float wnLen = length(wn);
        vWorldNormY = wnLen > 1e-4 ? wn.y / wnLen : 1.0;
        vViewEast = (viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        vViewSouth = (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGrainPos;
        varying float vWorldNormY;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 tgSlopeXZ = vec2(0.0);
        float tgRoughDelta = 0.0;
        float tgVegMask = 0.0;
        float tgDryness = 0.35;
        if (vGrainPos.y > -0.15) {
          vec2 gp = vGrainPos.xz;
          vec2 gfw = max(fwidth(gp), vec2(0.01));
          float gPx = max(gfw.x, gfw.y);
          float gDetailFade = 1.0 - smoothstep(0.6, 2.8, gPx);
          float gBladeFade = 1.0 - smoothstep(0.16, 0.85, gPx);

          float gDom = diffuseColor.g - max(diffuseColor.r * 0.94, diffuseColor.b * 1.05);
          tgVegMask = smoothstep(0.015, 0.085, gDom)
            * smoothstep(0.72, 0.90, vWorldNormY)
            * smoothstep(-0.05, 0.22, vGrainPos.y);
          float tgCliffMask = (1.0 - smoothstep(0.80, 0.96, vWorldNormY))
            * smoothstep(1.8, 5.0, vGrainPos.y);
          float tgSandMask = (1.0 - tgVegMask) * (1.0 - tgCliffMask)
            * smoothstep(-0.10, 0.12, vGrainPos.y)
            * smoothstep(2.4, 0.7, vGrainPos.y);

          if (tgVegMask > 0.001) {
            float gStr = tgVegMask * clamp(${amplitude.toFixed(3)} * 10.0, 0.5, 1.35);
            vec2 gSlope = vec2(0.0);
            float gRough = 0.0;
            float gDry = 0.35;
            vec3 grassRgb = gbEvaluateGrass(gp, diffuseColor.rgb, gDetailFade, gBladeFade, gStr, gSlope, gRough, gDry);
            diffuseColor.rgb = mix(diffuseColor.rgb, grassRgb, tgVegMask);
            tgSlopeXZ += gSlope;
            tgRoughDelta += gRough * tgVegMask;
            tgDryness = gDry;
          }

          if (tgSandMask > 0.001) {
            float wetShore = smoothstep(0.0, 0.45, vGrainPos.y);
            float sRipple = sin(gp.x * 0.42 + gp.y * 0.28 + gbNoise(gp * 0.09) * 3.8);
            float sPebble = gbNoise(gp * 1.15) * 0.55 + gbNoise(gp * 2.9 + vec2(4.1, -7.2)) * 0.45;
            diffuseColor.rgb *= mix(0.68, 1.0, wetShore);
            diffuseColor.rgb *= 1.0 + (sRipple * 0.035 + (sPebble - 0.5) * 0.14) * gDetailFade * tgSandMask;
            tgSlopeXZ += vec2(
              cos(gp.x * 0.42 + gp.y * 0.28) * 0.035,
              cos(gp.x * 0.42 + gp.y * 0.28) * 0.022
            ) * gBladeFade * tgSandMask;
            tgRoughDelta += mix(-0.34, 0.04, wetShore) * tgSandMask;
          }

          if (tgCliffMask > 0.001) {
            float strata = sin(vGrainPos.y * 1.65 + gbNoise(gp * 0.08) * 3.0);
            float fissure = gbNoise(vec2(gp.x * 0.22 + gp.y * 0.14, vGrainPos.y * 0.35));
            diffuseColor.rgb *= 1.0 + (strata * 0.085 + (fissure - 0.5) * 0.18) * tgCliffMask;
            float fdx = gbNoise(vec2(gp.x * 0.22 + gp.y * 0.14 + 0.18, vGrainPos.y * 0.35)) - fissure;
            float fdz = gbNoise(vec2(gp.x * 0.22 + gp.y * 0.14, vGrainPos.y * 0.35 + 0.18)) - fissure;
            tgSlopeXZ += vec2(fdx, fdz) * 1.15 * tgCliffMask;
          }

          float minMask = 1.0 - tgVegMask;
          if (minMask > 0.001) {
            float gn = 0.62 * gbRotFbm(gp * 0.045) + 0.38 * mix(0.5, gbNoise(gp * 0.28), gDetailFade);
            diffuseColor.rgb *= 1.0 + (gn - 0.5) * ${amplitude.toFixed(3)} * minMask;
          }
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + tgRoughDelta, 0.28, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (dot(tgSlopeXZ, tgSlopeXZ) > 1e-6) {
          normal = normalize(normal - tgSlopeXZ.x * vViewEast - tgSlopeXZ.y * vViewSouth);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (tgVegMask > 0.01) {
          totalEmissiveRadiance += gbBotanicalSheen(normal, vViewPosition, tgDryness, tgVegMask * 0.55) * diffuseColor.rgb;
        }`,
      );
  };
  return material;
}

/** Lightweight O(1) 2-octave rotated arithmetic value noise in [-1, 1] for coastal shore variation. */
function coastalHash(ix: number, iy: number): number {
  const x = ((ix % 4096) + 4096) % 4096;
  const y = ((iy % 4096) + 4096) % 4096;
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

function coastalValueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = coastalHash(ix, iy);
  const b = coastalHash(ix + 1, iy);
  const c = coastalHash(ix, iy + 1);
  const d = coastalHash(ix + 1, iy + 1);
  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy;
}

function coastalBiomeNoise(east: number, north: number): number {
  const n1 = coastalValueNoise(east / 90, north / 90);
  const rx = 0.8 * east - 0.6 * north;
  const ry = 0.6 * east + 0.8 * north;
  const n2 = coastalValueNoise(rx / 240 + 17.3, ry / 240 - 9.1);
  return n1 * 0.58 + n2 * 0.42;
}

export function buildTerrainMeshWithDraper(
  df: DepthField,
  geo: Geo,
  stride = 2,
  waterLevelM = 0,
  bounds?: GridBounds,
  poolSplit?: TerrainPoolSplit,
  shorelineClip?: ShorelineClip | null,
  deckMask?: PolygonMask | null,
  refine?: TerrainRefine,
): { mesh: THREE.Mesh; draper: TerrainDraper } {
  const m = df.manifest;
  const b = bounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
  const step = Math.max(0.5, stride);
  const rowsList = buildAxis(b.r0, b.r1, step, refine, true);
  const colsList = buildAxis(b.c0, b.c1, step, refine, false);

  const nr = rowsList.length;
  const nc = colsList.length;
  const positions = new Float32Array(nr * nc * 3);
  const colors = new Float32Array(nr * nc * 3);
  const eastCols = new Float64Array(nc);
  const northRows = new Float64Array(nr);
  const gridY = new Float32Array(nr * nc);

  const colBed = new THREE.Color('#1c2d2b');
  const colSand = new THREE.Color('#c4b78a');
  const colPebble = new THREE.Color('#77756c');
  const colMarsh = new THREE.Color('#62744a');
  const colGrass = new THREE.Color('#597847');
  const colGrassDeep = new THREE.Color('#385334');
  const colUpland = new THREE.Color('#3f5939');
  const colHighland = new THREE.Color('#334a31');
  const colClayBluff = new THREE.Color('#7f7769');
  const colRockCliff = new THREE.Color('#6b6a67');
  const tmpCol = new THREE.Color();
  const tmpCol2 = new THREE.Color();
  const bluffCol = new THREE.Color();
  const relElevs = new Float32Array(nr * nc);
  for (let ir = 0; ir < nr; ir++) {
    const r = rowsList[ir]!;
    const lat = m.ulLat - r * m.dLat;
    for (let ic = 0; ic < nc; ic++) {
      const c = colsList[ic]!;
      const lon = m.ulLon + c * m.dLon;
      const [east, north] = geo.toLocal({ lat, lon });
      const elev = sampleElevationSmooth(df, r, c);
      const relElev = elev - waterLevelM;

      // Keep dry banks cleanly above capillary waves and underwater bed cleanly below to prevent Z-fighting.
      let y = relElev >= 0 ? relElev + 0.28 : Math.min(relElev - 0.2, -0.45);
      let forceBedColor = false;
      if (relElev >= 0 && poolSplit?.capDryElevM) {
        const cap = poolSplit.capDryElevM(lat, lon);
        if (cap !== null) {
          y = Math.min(y, cap - waterLevelM);
          if (y < 0) forceBedColor = true;
        }
      }

      if (poolSplit) {
        if (poolSplit.evalSurfaceY) {
          if (!poolSplit.bedOnly || relElev < 0) y += poolSplit.evalSurfaceY(east, north);
        } else if (poolSplit.axisE !== undefined || poolSplit.upperElevM !== undefined) {
          const axisE = poolSplit.axisE ?? 1;
          const axisN = poolSplit.axisN ?? 0;
          const upperElevM = poolSplit.upperElevM ?? 0;
          const s = east * axisE + north * axisN;
          const t = east * axisN - north * axisE;
          const u = Math.max(0, Math.min(1, (25 - s) / 50));
          y += upperElevM * u * u * (3 - 2 * u);
          const northCut = Math.abs(s) <= 295 ? -108 : -85;
          const southCut = s >= -565 && s <= 545 ? 175 : 112;
          if (
            (s >= -255 && s <= 255 && t >= northCut && t <= southCut) ||
            (s >= -450 && s <= 450 && t >= -236 && t <= -124)
          ) {
            y = -15.0;
            forceBedColor = true;
          } else if (s >= -680 && s < -255 && t >= northCut && t <= southCut) {
            if (y > -3.5) {
              y = -3.5;
              forceBedColor = true;
            }
          } else if (s > 255 && s <= 680 && t >= northCut && t <= southCut) {
            if (y > -9.5) {
              y = -9.5;
              forceBedColor = true;
            }
          } else if (s >= -575 && s <= 555 && t >= 74 && t <= 305) {
            y = Math.min(y, s < 175 ? 8.05 : 2.65);
          } else if (s >= -300 && s <= 300 && t >= -120 && t <= -23) {
            y = Math.min(y, s < 150 ? 8.05 : 2.65);
          } else if (s >= -325 && s <= 295 && t >= -372 && t <= -240) {
            y = Math.min(y, 3.4);
          } else if (s >= -615 && s <= 515 && t >= -635 && t <= -472) {
            y = Math.min(y, s < 50 ? 8.05 : 3.15);
          }
        }
      }

      const idx = ir * nc + ic;
      if (ir === 0) eastCols[ic] = east;
      if (ic === 0) northRows[ir] = north;
      gridY[idx] = y;
      const colorElev = forceBedColor ? -10 : relElev;
      relElevs[idx] = colorElev;
      positions[idx * 3] = east;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = -north;

      if (colorElev < 0) {
        tmpCol.copy(colBed);
      } else {
        const bn = coastalBiomeNoise(east, north);
        const shoreTop = Math.max(0.28, Math.min(1.20, 0.72 + bn * 0.46));
        const meadowT = Math.max(0, Math.min(1, 0.5 - bn * 0.45));
        if (colorElev < shoreTop) {
          const shoreT = colorElev / shoreTop;
          if (bn >= 0) {
            tmpCol.copy(colSand).lerp(colMarsh, shoreT * 0.65);
          } else {
            tmpCol.copy(colPebble).lerp(colMarsh, Math.min(1, shoreT * 1.15));
          }
        } else if (colorElev < 12) {
          const elT = Math.min((colorElev - shoreTop) / (12 - shoreTop), 1);
          tmpCol.copy(colGrass).lerp(colGrassDeep, meadowT * 0.58);
          tmpCol2.copy(colUpland).lerp(colHighland, meadowT * 0.45);
          tmpCol.lerp(tmpCol2, elT);
        } else {
          tmpCol.copy(colUpland).lerp(colHighland, Math.min((colorElev - 12) / 73, 1));
          if (meadowT > 0.5) {
            tmpCol.lerp(colHighland, (meadowT - 0.5) * 0.4);
          }
        }
      }
      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }
  }

  const indices = new Uint32Array((nr - 1) * (nc - 1) * 6);
  let k = 0;
  for (let ir = 0; ir < nr - 1; ir++) {
    for (let ic = 0; ic < nc - 1; ic++) {
      const a = ir * nc + ic;
      const b = a + 1;
      const c = a + nc;
      const d = c + 1;
      const flipForWater =
        positions[a * 3 + 1]! < 0 &&
        positions[d * 3 + 1]! < 0 &&
        (positions[b * 3 + 1]! >= 0 || positions[c * 3 + 1]! >= 0);
      // CCW winding from +Y: (a, c, d)+(a, d, b) when flipping along a-d, else (a, c, b)+(b, c, d).
      if (flipForWater) {
        indices[k++] = a;
        indices[k++] = c;
        indices[k++] = d;
        indices[k++] = a;
        indices[k++] = d;
        indices[k++] = b;
      } else {
        indices[k++] = a;
        indices[k++] = c;
        indices[k++] = b;
        indices[k++] = b;
        indices[k++] = c;
        indices[k++] = d;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  // Blend exposed clay bluffs and rock cliffs onto steep coastal terrain slopes via grid central differences.
  for (let ir = 0; ir < nr; ir++) {
    const rU = ir > 0 ? ir - 1 : ir;
    const rD = ir < nr - 1 ? ir + 1 : ir;
    for (let ic = 0; ic < nc; ic++) {
      const i = ir * nc + ic;
      const rel = relElevs[i]!;
      if (rel <= 2.5) continue;
      const cL = ic > 0 ? ic - 1 : ic;
      const cR = ic < nc - 1 ? ic + 1 : ic;
      const iL = ir * nc + cL;
      const iR = ir * nc + cR;
      const iU = rU * nc + ic;
      const iD = rD * nc + ic;
      const dx = positions[iR * 3]! - positions[iL * 3]!;
      const dz = positions[iD * 3 + 2]! - positions[iU * 3 + 2]!;
      const sx = dx !== 0 ? (positions[iR * 3 + 1]! - positions[iL * 3 + 1]!) / dx : 0;
      const sz = dz !== 0 ? (positions[iD * 3 + 1]! - positions[iU * 3 + 1]!) / dz : 0;
      const ny = 1 / Math.sqrt(1 + sx * sx + sz * sz);
      if (ny >= 0.98) continue;
      const cliffT = Math.min(1, (0.98 - ny) / 0.1) * Math.min(1, (rel - 2.5) / 5.0);
      const blend = cliffT * 0.82;
      bluffCol.copy(colClayBluff).lerp(colRockCliff, Math.min(1, Math.max(0, (rel - 8) / 25)));
      colors[i * 3] = colors[i * 3]! * (1 - blend) + bluffCol.r * blend;
      colors[i * 3 + 1] = colors[i * 3 + 1]! * (1 - blend) + bluffCol.g * blend;
      colors[i * 3 + 2] = colors[i * 3 + 2]! * (1 - blend) + bluffCol.b * blend;
    }
  }

  if (shorelineClip) {
    const MAX_CLIP_DEPTH = 5;
    const baseCount = nr * nc;
    const waterCache = new Int8Array(baseCount).fill(-1);
    const bedCache = new Map<number, number>();
    const shoreCache = new Map<number, [number, number]>();
    const extraPos: number[] = [];
    const extraCol: number[] = [];
    const extraWater: number[] = [];
    const extraIdx: number[] = [];
    const triOut: number[] = [];

    const poolLiftAt = (east: number, north: number): number => {
      if (!poolSplit) return 0;
      if (poolSplit.evalSurfaceY) return poolSplit.evalSurfaceY(east, north);
      const s = east * (poolSplit.axisE ?? 1) + north * (poolSplit.axisN ?? 0);
      const u = Math.max(0, Math.min(1, (25 - s) / 50));
      return (poolSplit.upperElevM ?? 0) * u * u * (3 - 2 * u);
    };

    const getX = (i: number): number => (i < baseCount ? positions[i * 3]! : extraPos[(i - baseCount) * 3]!);
    const getY = (i: number): number => (i < baseCount ? positions[i * 3 + 1]! : extraPos[(i - baseCount) * 3 + 1]!);
    const getZ = (i: number): number => (i < baseCount ? positions[i * 3 + 2]! : extraPos[(i - baseCount) * 3 + 2]!);

    const addVert = (east: number, y: number, north: number, col: THREE.Color, wFlag: number): number => {
      const idx = baseCount + extraPos.length / 3;
      extraPos.push(Math.fround(east), y, -Math.fround(north));
      extraCol.push(col.r, col.g, col.b);
      extraWater.push(wFlag);
      return idx;
    };

    const isWater = (i: number): boolean => {
      if (i >= baseCount) return extraWater[i - baseCount] === 1;
      let cached = waterCache[i]!;
      if (cached === -1) {
        cached = shorelineClip.isInWater(positions[i * 3]!, -positions[i * 3 + 2]!) ? 1 : 0;
        waterCache[i] = cached;
      }
      return cached === 1;
    };

    const getBedCopy = (i: number): number => {
      if (i < baseCount && positions[i * 3 + 1]! < 0) return i;
      if (i >= baseCount && extraWater[i - baseCount] === 1) return i;
      const hit = bedCache.get(i);
      if (hit !== undefined) return hit;
      const x = getX(i);
      const n = -getZ(i);
      const bedY = Math.min(getY(i), -0.45 + poolLiftAt(x, n));
      const bi = addVert(x, bedY, n, colBed, 1);
      bedCache.set(i, bi);
      return bi;
    };

    const makeShoreVerts = (landIdx: number, waterIdx: number): [number, number] => {
      const key = landIdx * 16_777_216 + waterIdx;
      const hit = shoreCache.get(key);
      if (hit) return hit;

      const le = getX(landIdx);
      const ly = getY(landIdx);
      const ln = -getZ(landIdx);
      const we = getX(waterIdx);
      const wn = -getZ(waterIdx);
      const t = shorelineClip.findShoreCrossing(le, ln, we, wn);
      const segLen = Math.hypot(we - le, wn - ln);
      let tLand = Math.max(0, t - Math.min(0.015, 0.05 / Math.max(segLen, 1)));
      const se = le + (we - le) * t;
      const sn = ln + (wn - ln) * t;
      let seLand = le + (we - le) * tLand;
      let snLand = ln + (wn - ln) * tLand;
      for (
        let pull = 0;
        pull < 5 && tLand > 0 && shorelineClip.isInWater(Math.fround(seLand), Math.fround(snLand));
        pull++
      ) {
        tLand = pull === 4 ? 0 : tLand * 0.5;
        seLand = le + (we - le) * tLand;
        snLand = ln + (wn - ln) * tLand;
      }
      const lift = poolLiftAt(se, sn);
      const landLift = poolSplit?.bedOnly ? 0 : lift;
      const landY = Math.min(ly, 2.5 - waterLevelM + landLift);
      if (ly < 0) {
        tmpCol.copy(colBed);
      } else {
        const rel = landY - landLift - 0.28;
        const bn = coastalBiomeNoise(seLand, snLand);
        const shoreTop = Math.max(0.28, Math.min(1.20, 0.72 + bn * 0.46));
        if (rel < shoreTop) {
          const shoreT = Math.max(0, rel / shoreTop);
          if (bn >= 0) {
            tmpCol.copy(colSand).lerp(colMarsh, shoreT * 0.65);
          } else {
            tmpCol.copy(colPebble).lerp(colMarsh, Math.min(1, shoreT * 1.15));
          }
        } else {
          tmpCol.copy(colGrass).lerp(colGrassDeep, Math.max(0, Math.min(1, 0.5 - bn * 0.45)) * 0.55);
        }
      }
      const sLand = addVert(seLand, landY, snLand, tmpCol, 0);
      const sBed = addVert(se, -0.45 + lift, sn, colBed, 1);
      const pair: [number, number] = [sLand, sBed];
      shoreCache.set(key, pair);
      return pair;
    };

    const emitClippedTri = (i0: number, i1: number, i2: number, depth = 0): void => {
      const y0 = getY(i0);
      const y1 = getY(i1);
      const y2 = getY(i2);
      if (y0 < 0 && y1 < 0 && y2 < 0) {
        triOut.push(i0, i1, i2);
        return;
      }

      const x0 = getX(i0);
      const n0 = -getZ(i0);
      const x1 = getX(i1);
      const n1 = -getZ(i1);
      const x2 = getX(i2);
      const n2 = -getZ(i2);
      const minE = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
      const maxE = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
      const minN = n0 < n1 ? (n0 < n2 ? n0 : n2) : n1 < n2 ? n1 : n2;
      const maxN = n0 > n1 ? (n0 > n2 ? n0 : n2) : n1 > n2 ? n1 : n2;
      if (depth > 0 && !shorelineClip.overlapsWaterMask(minE, maxE, minN, maxN)) {
        triOut.push(i0, i1, i2);
        return;
      }

      const w0 = isWater(i0);
      const w1 = isWater(i1);
      const w2 = isWater(i2);
      const wCount = (w0 ? 1 : 0) + (w1 ? 1 : 0) + (w2 ? 1 : 0);

      if (wCount === 3) {
        triOut.push(getBedCopy(i0), getBedCopy(i1), getBedCopy(i2));
        return;
      }

      if (wCount === 0) {
        if (depth < MAX_CLIP_DEPTH) {
          const edges: [number, number, number, number, number][] = [
            [i0, i1, i2, 0.5 * (x0 + x1), 0.5 * (n0 + n1)],
            [i1, i2, i0, 0.5 * (x1 + x2), 0.5 * (n1 + n2)],
            [i2, i0, i1, 0.5 * (x2 + x0), 0.5 * (n2 + n0)],
          ];
          let bestIdx = -1;
          let bestLen = -1;
          for (let ei = 0; ei < 3; ei++) {
            const [a, b, , me, mn] = edges[ei]!;
            if (shorelineClip.isInWater(me, mn)) {
              const len = Math.hypot(getX(b) - getX(a), getZ(b) - getZ(a));
              if (len > bestLen) {
                bestLen = len;
                bestIdx = ei;
              }
            }
          }
          if (bestIdx >= 0) {
            const [a, b, c, me, mn] = edges[bestIdx]!;
            const mIdx = addVert(me, -0.45 + poolLiftAt(me, mn), mn, colBed, 1);
            emitClippedTri(a, mIdx, c, depth + 1);
            emitClippedTri(mIdx, b, c, depth + 1);
            return;
          }
          const ce = (x0 + x1 + x2) / 3;
          const cn = (n0 + n1 + n2) / 3;
          if (shorelineClip.isInWater(ce, cn)) {
            const mIdx = addVert(ce, -0.45 + poolLiftAt(ce, cn), cn, colBed, 1);
            emitClippedTri(i0, i1, mIdx, depth + 1);
            emitClippedTri(i1, i2, mIdx, depth + 1);
            emitClippedTri(i2, i0, mIdx, depth + 1);
            return;
          }
        } else {
          const ce = (x0 + x1 + x2) / 3;
          const cn = (n0 + n1 + n2) / 3;
          if (shorelineClip.isInWater(ce, cn)) {
            triOut.push(getBedCopy(i0), getBedCopy(i1), getBedCopy(i2));
            return;
          }
        }
        triOut.push(i0, i1, i2);
        return;
      }

      if (wCount === 2) {
        const [L, W1, W2] = !w0 ? [i0, i1, i2] : !w1 ? [i1, i2, i0] : [i2, i0, i1];
        const [s1Land, s1Bed] = makeShoreVerts(L, W1);
        const [s2Land, s2Bed] = makeShoreVerts(L, W2);
        const wb1 = getBedCopy(W1);
        const wb2 = getBedCopy(W2);
        emitClippedTri(L, s1Land, s2Land, depth + 1);
        triOut.push(s1Bed, wb1, wb2, s1Bed, wb2, s2Bed);
        return;
      }

      // wCount === 1
      const [L1, L2, W] = w0 ? [i1, i2, i0] : w1 ? [i2, i0, i1] : [i0, i1, i2];
      const [s1Land, s1Bed] = makeShoreVerts(L1, W);
      const [s2Land, s2Bed] = makeShoreVerts(L2, W);
      const wb = getBedCopy(W);
      emitClippedTri(L1, L2, s2Land, depth + 1);
      emitClippedTri(L1, s2Land, s1Land, depth + 1);
      triOut.push(s1Bed, s2Bed, wb);
    };

    const BLOCK = 16;
    const maxR = nr - 1;
    const maxC = nc - 1;
    for (let br = 0; br < maxR; br += BLOCK) {
      const brEnd = Math.min(maxR, br + BLOCK);
      for (let bc = 0; bc < maxC; bc += BLOCK) {
        const bcEnd = Math.min(maxC, bc + BLOCK);
        const v00 = (br * nc + bc) * 3;
        const v01 = (br * nc + bcEnd) * 3;
        const v10 = (brEnd * nc + bc) * 3;
        const v11 = (brEnd * nc + bcEnd) * 3;
        const e00 = positions[v00]!;
        const e01 = positions[v01]!;
        const e10 = positions[v10]!;
        const e11 = positions[v11]!;
        const n00 = -positions[v00 + 2]!;
        const n01 = -positions[v01 + 2]!;
        const n10 = -positions[v10 + 2]!;
        const n11 = -positions[v11 + 2]!;
        const blockMinE = Math.min(e00, e01, e10, e11) - 1;
        const blockMaxE = Math.max(e00, e01, e10, e11) + 1;
        const blockMinN = Math.min(n00, n01, n10, n11) - 1;
        const blockMaxN = Math.max(n00, n01, n10, n11) + 1;
        if (!shorelineClip.overlapsWaterMask(blockMinE, blockMaxE, blockMinN, blockMaxN)) {
          continue;
        }

        for (let ir = br; ir < brEnd; ir++) {
          const rowBase = ir * maxC;
          for (let ic = bc; ic < bcEnd; ic++) {
            const quadBase = (rowBase + ic) * 6;
            for (let off = 0; off < 6; off += 3) {
              const triBase = quadBase + off;
              const i0 = indices[triBase]!;
              const i1 = indices[triBase + 1]!;
              const i2 = indices[triBase + 2]!;
              if (positions[i0 * 3 + 1]! < 0 && positions[i1 * 3 + 1]! < 0 && positions[i2 * 3 + 1]! < 0) {
                continue;
              }
              const x0 = positions[i0 * 3]!;
              const x1 = positions[i1 * 3]!;
              const x2 = positions[i2 * 3]!;
              const n0 = -positions[i0 * 3 + 2]!;
              const n1 = -positions[i1 * 3 + 2]!;
              const n2 = -positions[i2 * 3 + 2]!;
              const minE = x0 < x1 ? (x0 < x2 ? x0 : x2) : x1 < x2 ? x1 : x2;
              const maxE = x0 > x1 ? (x0 > x2 ? x0 : x2) : x1 > x2 ? x1 : x2;
              const minN = n0 < n1 ? (n0 < n2 ? n0 : n2) : n1 < n2 ? n1 : n2;
              const maxN = n0 > n1 ? (n0 > n2 ? n0 : n2) : n1 > n2 ? n1 : n2;
              if (!shorelineClip.overlapsWaterMask(minE, maxE, minN, maxN)) {
                continue;
              }

              triOut.length = 0;
              emitClippedTri(i0, i1, i2, 0);
              if (triOut.length === 3 && triOut[0] === i0 && triOut[1] === i1 && triOut[2] === i2) {
                continue;
              }
              if (triOut.length >= 3) {
                indices[triBase] = triOut[0]!;
                indices[triBase + 1] = triOut[1]!;
                indices[triBase + 2] = triOut[2]!;
                for (let tIdx = 3; tIdx < triOut.length; tIdx++) {
                  extraIdx.push(triOut[tIdx]!);
                }
              } else {
                indices[triBase] = 0;
                indices[triBase + 1] = 0;
                indices[triBase + 2] = 0;
              }
            }
          }
        }
      }
    }

    if (extraPos.length > 0) {
      const finalPos = new Float32Array(positions.length + extraPos.length);
      finalPos.set(positions, 0);
      finalPos.set(extraPos, positions.length);

      const finalCol = new Float32Array(colors.length + extraCol.length);
      finalCol.set(colors, 0);
      finalCol.set(extraCol, colors.length);

      geometry.setAttribute('position', new THREE.BufferAttribute(finalPos, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(finalCol, 3));
    } else {
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }

    if (extraIdx.length > 0) {
      const finalIdx = new Uint32Array(indices.length + extraIdx.length);
      finalIdx.set(indices, 0);
      finalIdx.set(extraIdx, indices.length);
      geometry.setIndex(new THREE.BufferAttribute(finalIdx, 1));
    }
  } else {
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  geometry.computeVertexNormals();

  const material = applyOrganicGrain(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.0,
    }),
    0.1,
  );

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  const draper = new TerrainDraper(
    nr,
    nc,
    eastCols,
    northRows,
    gridY,
    waterLevelM,
    poolSplit,
    shorelineClip,
    deckMask,
  );
  return { mesh, draper };
}

export function buildTerrainMesh(
  df: DepthField,
  geo: Geo,
  stride = 2,
  waterLevelM = 0,
  bounds?: GridBounds,
  poolSplit?: TerrainPoolSplit,
  shorelineClip?: ShorelineClip | null,
): THREE.Mesh {
  return buildTerrainMeshWithDraper(df, geo, stride, waterLevelM, bounds, poolSplit, shorelineClip).mesh;
}
