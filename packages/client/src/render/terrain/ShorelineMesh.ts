// Builds merged 3D NOAA ENC / OSM shoreline islands, coastal aprons, concrete breakwaters/piers, and seawalls.

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { createMarineTimberMaterial } from '../landmarks/StructureMaterials';
import { GLSL_GRASS_BIOME_PARS } from './GrassBiome';
import { applyOrganicGrain, type TerrainPoolSplit } from './Terrain';

export type ShorelineStructureKind = 'concrete' | 'timber';

export interface ShorelinePolygon {
  outer: [number, number][];
  holes?: [number, number][][];
  kind?: ShorelineStructureKind;
  exactWidth?: boolean;
}

export type EncMarkerKind = 'buoy' | 'beacon';
export type EncMarkerColor = 'red' | 'green' | 'white' | 'yellow';

export interface EncNavMarker {
  lat: number;
  lon: number;
  kind: EncMarkerKind;
  color: EncMarkerColor;
  lit?: boolean;
  lightColor?: EncMarkerColor;
  shape?: 'can' | 'nun' | 'spar' | 'tower' | 'pole';
  rhythm?: string;
  period?: number;
}

export interface ShorelineData {
  lake: string;
  bounds: { north: number; south: number; west: number; east: number };
  islands?: ShorelinePolygon[];
  coastalAprons?: ShorelinePolygon[];
  structures?: ShorelinePolygon[];
  mainlandWalls?: [number, number][][];
  waterMask?: ShorelinePolygon[];
  markers?: EncNavMarker[];
}

export const DECK_TOP_M = 2.55; // Clears ENC LNDARE >= 1.80 m (+0.28 m datum / 2.48 m at -0.4 m Low Water).
const STRUCT_TOP_M = 2.6; // Concrete piers/breakwaters sit 5 cm above green deck to prevent z-fighting.
const WALL_BOT_M = -2.0;
const TIMBER_DOCK_TOP_M = 1.65; // 1.04 m above Summer High water, cleanly below DECK_TOP_M seawalls.
const TIMBER_SKIRT_BOT_M = 0.75; // 0.90 m heavy timber stringer/fascia skirt.
const TIMBER_PILING_BOT_M = -2.5;
const TIMBER_PILING_TOP_M = TIMBER_DOCK_TOP_M + 1.15;

function stripClosingPoint(ring: readonly [number, number][], geo: Geo): THREE.Vector2[] {
  const pts = ring.map(([lat, lon]) => {
    const [east, north] = geo.toLocal({ lat, lon });
    return new THREE.Vector2(east, north);
  });
  if (pts.length >= 2) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      pts.pop();
    }
  }
  return pts;
}

function poolLiftY(east: number, north: number, poolSplit?: TerrainPoolSplit): number {
  if (!poolSplit) return 0;
  if (poolSplit.evalSurfaceY) return poolSplit.evalSurfaceY(east, north);
  const s = east * (poolSplit.axisE ?? 1) + north * (poolSplit.axisN ?? 0);
  const u = Math.max(0, Math.min(1, (25 - s) / 50));
  return (poolSplit.upperElevM ?? 0) * u * u * (3 - 2 * u);
}

function appendPolygonDeck(
  poly: ShorelinePolygon,
  geo: Geo,
  topY: number,
  pos: number[],
  idx: number[],
  poolSplit?: TerrainPoolSplit,
): void {
  const contour = stripClosingPoint(poly.outer, geo);
  if (contour.length < 3) return;
  const holes = (poly.holes ?? [])
    .map((h) => stripClosingPoint(h, geo))
    .filter((h) => h.length >= 3);
  const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  if (faces.length === 0) return;

  const allPts = contour.concat(...holes);
  const base = pos.length / 3;
  for (const p of allPts) {
    pos.push(p.x, topY + poolLiftY(p.x, p.y, poolSplit), -p.y);
  }
  for (const tri of faces) {
    const i0 = tri[0]!;
    const i1 = tri[1]!;
    const i2 = tri[2]!;
    const p0 = allPts[i0]!;
    const p1 = allPts[i1]!;
    const p2 = allPts[i2]!;
    // In world coords (x=east, y=up, z=-north), positive 2D cross product gives +Y upward normal.
    const crossY = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (crossY >= 0) {
      idx.push(base + i0, base + i1, base + i2);
    } else {
      idx.push(base + i0, base + i2, base + i1);
    }
  }
}

function appendWallPolyline(
  ring: readonly [number, number][],
  geo: Geo,
  topY: number,
  kind: number,
  wallPos: number[],
  wallUV: number[],
  wallKind: number[],
  wallIdx: number[],
  poolSplit?: TerrainPoolSplit,
  excludeWallSegment?: (lat: number, lon: number) => boolean,
): void {
  if (ring.length < 2) return;
  const localPts = ring.map(([lat, lon]) => geo.toLocal({ lat, lon }));
  let uAccum = 0;
  for (let i = 0; i < localPts.length - 1; i++) {
    const [e0, n0] = localPts[i]!;
    const [e1, n1] = localPts[i + 1]!;
    const segLen = Math.hypot(e1 - e0, n1 - n0);
    if (segLen < 0.5) continue;
    if (excludeWallSegment) {
      const [lat0, lon0] = ring[i]!;
      const [lat1, lon1] = ring[i + 1]!;
      if (excludeWallSegment(0.5 * (lat0 + lat1), 0.5 * (lon0 + lon1))) {
        uAccum += segLen;
        continue;
      }
    }
    const l0 = poolLiftY(e0, n0, poolSplit);
    const l1 = poolLiftY(e1, n1, poolSplit);
    const u0 = uAccum;
    const u1 = uAccum + segLen;
    uAccum = u1;
    const wb = wallPos.length / 3;
    wallPos.push(
      e0,
      WALL_BOT_M + l0,
      -n0,
      e1,
      WALL_BOT_M + l1,
      -n1,
      e1,
      topY + l1,
      -n1,
      e0,
      topY + l0,
      -n0,
    );
    // Datum Y (without poolLiftY) so modelMatrix[3][1] (-waterLevelM) gives live height above water.
    wallUV.push(u0, WALL_BOT_M, u1, WALL_BOT_M, u1, topY, u0, topY);
    wallKind.push(kind, kind, kind, kind);
    wallIdx.push(wb, wb + 1, wb + 2, wb, wb + 2, wb + 3);
  }
}

export function createPierConcreteMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: '#959b97', roughness: 0.86, metalness: 0.02 });
  mat.customProgramCacheKey = () => 'shipsim-pier-concrete-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPierPos;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPierPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vViewEast = (viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        vViewSouth = (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPierPos;
        varying vec3 vViewEast;
        varying vec3 vViewSouth;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 pp = vPierPos.xz;
        vec2 pfw = max(fwidth(pp), vec2(0.01));
        float pDetail = 1.0 - smoothstep(0.5, 2.5, max(pfw.x, pfw.y));
        float pMacro = gbRotFbm(pp * 0.055);
        float pAgg = gbNoise(pp * 1.45) * 0.6 + gbNoise(pp * 3.8 + vec2(5.2, -3.1)) * 0.4;
        vec2 pGrid = fract(pp / 6.5);
        float pJoint = max(
          smoothstep(0.965, 0.995, pGrid.x) + (1.0 - smoothstep(0.005, 0.035, pGrid.x)),
          smoothstep(0.965, 0.995, pGrid.y) + (1.0 - smoothstep(0.005, 0.035, pGrid.y))
        );
        pJoint = clamp(pJoint, 0.0, 1.0) * pDetail;
        float rustPatch = smoothstep(0.62, 0.86, gbNoise(pp * 0.14 + vec2(-11.4, 8.2))) * 0.24;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.46, 0.36, 0.27), rustPatch);
        diffuseColor.rgb *= (0.90 + 0.18 * pMacro) * (1.0 + (pAgg - 0.5) * 0.11 * pDetail);
        diffuseColor.rgb *= 1.0 - 0.22 * pJoint;
        vec2 pSlope = vec2(
          gbNoise(pp * 1.45 + vec2(0.25, 0.0)) - gbNoise(pp * 1.45 - vec2(0.25, 0.0)),
          gbNoise(pp * 1.45 + vec2(0.0, 0.25)) - gbNoise(pp * 1.45 - vec2(0.0, 0.25))
        ) * 0.14 * pDetail;
        float pRough = (pMacro - 0.5) * 0.12 - rustPatch * 0.08;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + pRough, 0.55, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (dot(pSlope, pSlope) > 1e-6) {
          normal = normalize(normal - pSlope.x * vViewEast - pSlope.y * vViewSouth);
        }`,
      );
  };
  return mat;
}

export function createSeawallMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#8e9490',
    roughness: 0.86,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'shipsim-seawall-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aSeawallUV;
        attribute float aSeawallKind;
        varying vec2 vSeawallUV;
        varying float vSeawallKind;
        varying float vHeightAboveWater;
        varying vec3 vWallWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSeawallUV = aSeawallUV;
        vSeawallKind = aSeawallKind;
        vHeightAboveWater = aSeawallUV.y + modelMatrix[3][1];
        vWallWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vSeawallUV;
        varying float vSeawallKind;
        varying float vHeightAboveWater;
        varying vec3 vWallWorldPos;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float swU = vSeawallUV.x;
        float swV = vSeawallUV.y;
        float hWater = vHeightAboveWater;
        float swFw = max(fwidth(swU), 0.01);
        float swDetail = 1.0 - smoothstep(0.35, 1.8, swFw);

        float segHash = gbHash12(floor(vWallWorldPos.xz / 48.0));
        float isEngineered = vSeawallKind > 0.5 ? 1.0 : step(0.55, segHash);
        float isSheetPile = step(0.42, gbHash12(floor(vWallWorldPos.xz / 48.0) + vec2(3.7, 9.1)));
        float swSlopeU = 0.0;
        float swSlopeV = 0.0;
        float swMetal = 0.04;
        float swRough = 0.86;

        if (isEngineered > 0.5) {
          if (isSheetPile > 0.5) {
            // Corrugated steel sheet-pile bulkhead (0.62 m pitch flutes + rust patina).
            float phase = swU * (6.2831853 / 0.62);
            float flute = sin(phase);
            float dFlute = cos(phase);
            float rustN = gbRotFbm(vec2(swU * 0.25, swV * 0.8));
            vec3 steelCol = vec3(0.34, 0.36, 0.38);
            vec3 rustCol = vec3(0.44, 0.27, 0.17);
            diffuseColor.rgb = mix(steelCol, rustCol, smoothstep(0.38, 0.72, rustN) * 0.75);
            diffuseColor.rgb *= 1.0 + 0.14 * flute * swDetail;
            swSlopeU = dFlute * 0.45 * swDetail;
            swMetal = mix(0.42, 0.12, smoothstep(0.38, 0.72, rustN));
            swRough = mix(0.58, 0.88, smoothstep(0.38, 0.72, rustN));
          } else {
            // Formed concrete quay panels (3.2 m joints + tie-rod bolts + overhang shadow).
            float panelU = fract(swU / 3.2);
            float joint = (smoothstep(0.955, 0.99, panelU) + (1.0 - smoothstep(0.01, 0.045, panelU))) * swDetail;
            float bolt = step(0.46, panelU) * step(panelU, 0.54) * step(0.45, fract(swV / 1.4)) * step(fract(swV / 1.4), 0.55) * swDetail;
            float stain = gbRotFbm(vec2(swU * 0.35, swV * 0.55));
            diffuseColor.rgb = vec3(0.54, 0.56, 0.54) * (0.86 + 0.22 * stain);
            diffuseColor.rgb *= 1.0 - 0.28 * clamp(joint, 0.0, 1.0) - 0.32 * bolt;
            swSlopeU = (smoothstep(0.95, 0.98, panelU) - (1.0 - smoothstep(0.02, 0.05, panelU))) * 0.35 * swDetail;
            swRough = 0.88;
          }
          // Coping overhang shadow near wall top (2.55 m / 2.60 m).
          float copeAO = smoothstep(2.15, 2.58, swV);
          diffuseColor.rgb *= 1.0 - 0.22 * copeAO;
        } else {
          // Stacked riprap armor-stone / weathered boulder revetment.
          vec2 stA = vec2(swU * 0.65, swV * 1.15);
          vec2 cell = floor(stA);
          float rowOff = fract(cell.y * 0.5);
          vec2 f = fract(vec2(stA.x + rowOff, stA.y));
          float edgeDist = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
          float crevice = (1.0 - smoothstep(0.02, 0.16, edgeDist + (gbNoise(stA * 2.2) - 0.5) * 0.08)) * swDetail;
          float stoneId = gbHash12(cell + floor(vWallWorldPos.xz * 0.01));
          vec3 stoneLight = vec3(0.54, 0.53, 0.49);
          vec3 stoneWarm = vec3(0.47, 0.43, 0.37);
          vec3 stoneDark = vec3(0.32, 0.33, 0.31);
          vec3 rockCol = stoneId < 0.5
            ? mix(stoneDark, stoneWarm, stoneId * 2.0)
            : mix(stoneWarm, stoneLight, (stoneId - 0.5) * 2.0);
          float lichen = smoothstep(0.64, 0.84, gbNoise(vec2(swU * 0.5, swV * 0.8))) * smoothstep(0.75, 1.6, hWater);
          rockCol = mix(rockCol, vec3(0.38, 0.43, 0.28), lichen * 0.45);
          diffuseColor.rgb = rockCol * (1.0 - 0.52 * crevice);
          swSlopeU = (f.x - 0.5) * 0.55 * swDetail;
          swSlopeV = (f.y - 0.5) * 0.55 * swDetail;
          swRough = 0.90;
        }

        // Live waterline algae, capillary wet splash, and iron-oxide tide band.
        float subMask = 1.0 - smoothstep(0.04, 0.20, hWater);
        float splashMask = (1.0 - smoothstep(0.18, 0.82, hWater)) * (0.65 + 0.35 * gbNoise(vec2(swU * 0.7, hWater * 2.5)));
        vec3 algaeCol = diffuseColor.rgb * vec3(0.38, 0.50, 0.34);
        diffuseColor.rgb = mix(diffuseColor.rgb, algaeCol, subMask * 0.82);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.62, 0.56), splashMask * 0.55);
        swRough = mix(swRough, 0.38, max(subMask, splashMask * 0.65));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = clamp(swRough, 0.28, 1.0);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = swMetal;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (abs(swSlopeU) + abs(swSlopeV) > 1e-4) {
          vec3 tx = normalize(dFdx(vViewPosition) + vec3(1e-6));
          vec3 ty = normalize(dFdy(vViewPosition) + vec3(1e-6));
          normal = normalize(normal - tx * (swSlopeU * 0.25) - ty * (swSlopeV * 0.25));
        }`,
      );
  };
  return mat;
}

function dominantAxis2D(pts: readonly THREE.Vector2[]): [number, number] {
  let bestLenSq = 0;
  let dirE = 1;
  let dirN = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i]!;
    const p1 = pts[(i + 1) % pts.length]!;
    const de = p1.x - p0.x;
    const dn = p1.y - p0.y;
    const lenSq = de * de + dn * dn;
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq;
      const len = Math.sqrt(lenSq);
      dirE = de / len;
      dirN = dn / len;
    }
  }
  return [dirE, dirN];
}

function segmentsProperlyIntersect2D(
  a: THREE.Vector2,
  b: THREE.Vector2,
  c: THREE.Vector2,
  d: THREE.Vector2,
): boolean {
  const orient = (p: THREE.Vector2, q: THREE.Vector2, r: THREE.Vector2): number =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function hasSelfIntersection2D(pts: readonly THREE.Vector2[]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsProperlyIntersect2D(a, b, pts[j]!, pts[(j + 1) % n]!)) {
        return true;
      }
    }
  }
  return false;
}

function signedArea2D(pts: readonly THREE.Vector2[]): number {
  let area2 = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i]!;
    const p1 = pts[(i + 1) % n]!;
    area2 += p0.x * p1.y - p1.x * p0.y;
  }
  return area2;
}

/**
 * Narrows a local-ENU timber dock contour across its width by `narrowFrac` (default 25%)
 * while keeping short end-caps anchored flush to shore/seawalls and tips preserving dock length.
 */
export function narrowTimberDockContour(
  contour: readonly THREE.Vector2[],
  narrowFrac = 0.25,
): THREE.Vector2[] {
  const n = contour.length;
  if (n < 3) return contour.map((p) => p.clone());

  const area2 = signedArea2D(contour);
  const ccw = area2 > 0;
  const area = Math.abs(area2) * 0.5;
  let perim = 0;
  const nxArr = new Float64Array(n);
  const nyArr = new Float64Array(n);
  const lenArr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = contour[i]!;
    const p1 = contour[(i + 1) % n]!;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy);
    perim += len;
    lenArr[i] = len;
    if (len >= 1e-4) {
      nxArr[i] = ccw ? -dy / len : dy / len;
      nyArr[i] = ccw ? dx / len : -dx / len;
    }
  }
  if (area < 1 || perim < 1) return contour.map((p) => p.clone());

  const estW = (perim - Math.sqrt(Math.max(0, perim * perim - 16 * area))) * 0.25;
  if (estW < 3.2) return contour.map((p) => p.clone());

  const inset = Math.min(0.5 * narrowFrac * estW, 0.5 * (estW - 2.4));
  if (inset <= 1e-3) return contour.map((p) => p.clone());

  const isEndcap = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const len = lenArr[i]!;
    const prevLen = lenArr[(i - 1 + n) % n]!;
    const nextLen = lenArr[(i + 1) % n]!;
    if (len <= estW * 1.45 && Math.max(prevLen, nextLen) > estW * 1.5) {
      isEndcap[i] = 1;
    }
  }

  for (const scale of [1.0, 0.75, 0.5, 0.25]) {
    const out: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) {
      const prevIdx = (i - 1 + n) % n;
      const l0 = lenArr[prevIdx]!;
      const l1 = lenArr[i]!;
      const p = contour[i]!;
      if (l0 < 1e-4 || l1 < 1e-4) {
        out.push(p.clone());
        continue;
      }
      const n0x = nxArr[prevIdx]!;
      const n0y = nyArr[prevIdx]!;
      const n1x = nxArr[i]!;
      const n1y = nyArr[i]!;
      const d0 = isEndcap[prevIdx] ? 0 : inset * scale;
      const d1 = isEndcap[i] ? 0 : inset * scale;
      const det = n0x * n1y - n0y * n1x;
      if (Math.abs(det) < 0.08) {
        const mx = n0x + n1x;
        const my = n0y + n1y;
        const ml = Math.hypot(mx, my);
        if (ml < 1e-4) {
          out.push(p.clone());
        } else {
          const d = 0.5 * (d0 + d1);
          out.push(new THREE.Vector2(p.x + (mx / ml) * d, p.y + (my / ml) * d));
        }
      } else {
        let dx = (d0 * n1y - d1 * n0y) / det;
        let dy = (n0x * d1 - n1x * d0) / det;
        const ml = Math.hypot(dx, dy);
        const maxMiter = Math.max(d0, d1, 0.01) * 2.4;
        if (ml > maxMiter) {
          const s = maxMiter / ml;
          dx *= s;
          dy *= s;
        }
        out.push(new THREE.Vector2(p.x + dx, p.y + dy));
      }
    }

    const outArea2 = signedArea2D(out);
    const outArea = Math.abs(outArea2) * 0.5;
    if (
      outArea2 * area2 > 0 &&
      outArea > area * 0.45 &&
      outArea < area * 0.99 &&
      !hasSelfIntersection2D(out) &&
      THREE.ShapeUtils.triangulateShape(out, []).length >= out.length - 2
    ) {
      return out;
    }
  }

  return contour.map((p) => p.clone());
}

/** Projects a timber dock outer ring to local ENU meters, narrowing estimated-width docks by 25%. */
export function resolveTimberDockContour(structure: ShorelinePolygon, geo: Geo): THREE.Vector2[] {
  const contour = stripClosingPoint(structure.outer, geo);
  if (structure.exactWidth) return contour;
  return narrowTimberDockContour(contour, 0.25);
}

function appendTimberDockDeck(
  contour: readonly THREE.Vector2[],
  holes: readonly THREE.Vector2[][],
  topY: number,
  botY: number,
  deckPos: number[],
  deckUV: number[],
  deckDir: number[],
  deckIdx: number[],
  underPos: number[],
  underUV: number[],
  underIdx: number[],
  poolSplit?: TerrainPoolSplit,
): void {
  if (contour.length < 3) return;
  const faces = THREE.ShapeUtils.triangulateShape(
    contour as THREE.Vector2[],
    holes as THREE.Vector2[][],
  );
  if (faces.length === 0) return;

  const [dirE, dirN] = dominantAxis2D(contour);
  const allPts = (contour as THREE.Vector2[]).concat(...(holes as THREE.Vector2[][]));
  const topBase = deckPos.length / 3;
  const underBase = underPos.length / 3;

  for (const p of allPts) {
    const lift = poolLiftY(p.x, p.y, poolSplit);
    const alongM = p.x * dirE + p.y * dirN;
    const acrossM = -p.x * dirN + p.y * dirE;
    deckPos.push(p.x, topY + lift, -p.y);
    deckUV.push(alongM, acrossM);
    deckDir.push(dirE, -dirN);

    underPos.push(p.x, botY + lift, -p.y);
    underUV.push(0, -10.0); // Marker Y < -5 tells fascia shader to render deep shadowed damp timber underside.
  }

  for (const tri of faces) {
    const i0 = tri[0]!;
    const i1 = tri[1]!;
    const i2 = tri[2]!;
    const p0 = allPts[i0]!;
    const p1 = allPts[i1]!;
    const p2 = allPts[i2]!;
    const crossY = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (crossY >= 0) {
      deckIdx.push(topBase + i0, topBase + i1, topBase + i2);
      underIdx.push(underBase + i0, underBase + i2, underBase + i1);
    } else {
      deckIdx.push(topBase + i0, topBase + i2, topBase + i1);
      underIdx.push(underBase + i0, underBase + i1, underBase + i2);
    }
  }
}

function appendTimberPiling(
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  rBot: number,
  rTop: number,
  pos: number[],
  norm: number[],
  idx: number[],
): void {
  const segs = 5;
  const step = (Math.PI * 2) / segs;
  const sideBase = pos.length / 3;
  for (let i = 0; i <= segs; i++) {
    const a = i * step;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    pos.push(cx + rBot * ca, y0, cz + rBot * sa);
    norm.push(ca, 0, sa);
    pos.push(cx + rTop * ca, y1, cz + rTop * sa);
    norm.push(ca, 0, sa);
  }
  for (let i = 0; i < segs; i++) {
    const b0 = sideBase + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    // Outward winding in right-handed Three coords (+X right, +Y up, +Z toward viewer).
    idx.push(b0, t0, b1, b1, t0, t1);
  }

  const capCenter = pos.length / 3;
  pos.push(cx, y1, cz);
  norm.push(0, 1, 0);
  for (let i = 0; i < segs; i++) {
    const a = i * step;
    pos.push(cx + rTop * Math.cos(a), y1, cz + rTop * Math.sin(a));
    norm.push(0, 1, 0);
  }
  for (let i = 0; i < segs; i++) {
    const next = (i + 1) % segs;
    idx.push(capCenter, capCenter + 1 + next, capCenter + 1 + i);
  }
}

function appendTimberDockFasciaAndPilings(
  contour: readonly THREE.Vector2[],
  topY: number,
  botY: number,
  fasciaPos: number[],
  fasciaUV: number[],
  fasciaIdx: number[],
  pilingPos: number[],
  pilingNorm: number[],
  pilingIdx: number[],
  poolSplit?: TerrainPoolSplit,
  addPilings = true,
): void {
  const count = contour.length;
  if (count < 2) return;
  let uAccum = 0;

  for (let i = 0; i < count; i++) {
    const p0 = contour[i]!;
    const p1 = contour[(i + 1) % count]!;
    const e0 = p0.x;
    const n0 = p0.y;
    const e1 = p1.x;
    const n1 = p1.y;
    const segLen = Math.hypot(e1 - e0, n1 - n0);
    if (segLen < 0.5) continue;

    const l0 = poolLiftY(e0, n0, poolSplit);
    const l1 = poolLiftY(e1, n1, poolSplit);
    const u0 = uAccum;
    const u1 = uAccum + segLen;
    uAccum = u1;

    const fb = fasciaPos.length / 3;
    fasciaPos.push(
      e0, botY + l0, -n0,
      e1, botY + l1, -n1,
      e1, topY + l1, -n1,
      e0, topY + l0, -n0,
    );
    fasciaUV.push(u0, botY, u1, botY, u1, topY, u0, topY);
    fasciaIdx.push(fb, fb + 1, fb + 2, fb, fb + 2, fb + 3);

    if (addPilings && segLen >= 8.0) {
      const steps = Math.max(1, Math.floor(segLen / 11.0));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const pe = e0 + (e1 - e0) * t;
        const pn = n0 + (n1 - n0) * t;
        const pl = poolLiftY(pe, pn, poolSplit);
        appendTimberPiling(pe, -pn, TIMBER_PILING_BOT_M + pl, TIMBER_PILING_TOP_M + pl, 0.24, 0.21, pilingPos, pilingNorm, pilingIdx);
      }
    }
  }

  if (addPilings) {
    let hasFirst = false;
    let firstE = 0;
    let firstN = 0;
    let lastE = 0;
    let lastN = 0;
    for (let i = 0; i < count; i++) {
      const pt = contour[i]!;
      const pe = pt.x;
      const pn = pt.y;
      if (hasFirst) {
        if (Math.hypot(pe - lastE, pn - lastN) < 3.0) continue;
        if (Math.hypot(pe - firstE, pn - firstN) < 3.0) continue;
      } else {
        hasFirst = true;
        firstE = pe;
        firstN = pn;
      }
      lastE = pe;
      lastN = pn;
      const pl = poolLiftY(pe, pn, poolSplit);
      appendTimberPiling(pe, -pn, TIMBER_PILING_BOT_M + pl, TIMBER_PILING_TOP_M + pl, 0.24, 0.21, pilingPos, pilingNorm, pilingIdx);
    }
  }
}

export function createTimberDockDeckMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#7a6956',
    roughness: 0.90,
    metalness: 0.02,
  });
  mat.customProgramCacheKey = () => 'shipsim-timber-dock-deck-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aTimberUV;
        attribute vec2 aTimberDir;
        varying vec2 vTimberUV;
        varying vec3 vViewAlong;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTimberUV = aTimberUV;
        vViewAlong = (viewMatrix * vec4(aTimberDir.x, 0.0, aTimberDir.y, 0.0)).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vTimberUV;
        varying vec3 vViewAlong;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 tLp = mod(vTimberUV, 64.0);
        vec2 tNp = mod(vTimberUV, 512.0);
        vec2 tFw = max(fwidth(vTimberUV), vec2(0.01));
        float tDetail = 1.0 - smoothstep(0.08, 0.72, max(tFw.x, tFw.y));
        float tFine = 1.0 - smoothstep(0.025, 0.26, max(tFw.x, tFw.y));

        // 0.25 m perpendicular weathered planks (exact divisor of 64.0 m) + staggered 3.2 m butt seams.
        float plankCoord = tLp.x / 0.25;
        float plankIdx = floor(plankCoord);
        float plankF = fract(plankCoord);
        float plankGap = clamp((1.0 - smoothstep(0.02, 0.09, plankF)) + smoothstep(0.91, 0.98, plankF), 0.0, 1.0) * tDetail;

        float buttOff = fract(plankIdx * 0.37) * 3.2;
        float buttF = fract((tLp.y + buttOff) / 3.2);
        float buttSeam = clamp((1.0 - smoothstep(0.004, 0.018, buttF)) + smoothstep(0.982, 0.996, buttF), 0.0, 1.0) * tDetail;
        float seam = max(plankGap, buttSeam);

        float plankHash = gbHash12(vec2(plankIdx, floor((tLp.y + buttOff) / 3.2)));
        float fiber = gbNoise(vec2(tNp.x * 9.5, tNp.y * 0.85)) * 0.60
                    + gbNoise(vec2(tNp.x * 19.0 + 4.2, tNp.y * 2.1 - 3.7)) * 0.40;
        float drift = smoothstep(0.32, 0.82, gbRotFbm(tNp * 0.14));
        float wear = smoothstep(0.42, 0.85, gbRotFbm(tNp * 0.065 + vec2(9.1, -4.3)));

        vec3 cedarWarm = diffuseColor.rgb * (0.82 + 0.32 * plankHash);
        vec3 driftwood = vec3(0.285, 0.262, 0.223);
        vec3 dampGrain = vec3(0.078, 0.054, 0.036);
        vec3 wCol = mix(cedarWarm, driftwood, drift * 0.56);
        wCol = mix(wCol, dampGrain, smoothstep(0.62, 0.92, fiber) * 0.32 * tFine);
        wCol *= 0.88 + 0.24 * fiber;
        wCol *= 0.94 + 0.14 * wear;
        wCol *= 1.0 - 0.52 * seam;
        diffuseColor.rgb = wCol;

        float tBevel = (smoothstep(0.90, 0.99, plankF) - (1.0 - smoothstep(0.01, 0.10, plankF))) * 0.28 * tFine;
        float tRough = clamp(0.84 + 0.10 * fiber + 0.06 * drift - 0.05 * wear, 0.76, 0.97);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = tRough;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (abs(tBevel) > 1e-4) {
          normal = normalize(normal - tBevel * normalize(vViewAlong));
        }`,
      );
  };
  return mat;
}

export function createTimberDockFasciaMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#675644',
    roughness: 0.90,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'shipsim-timber-dock-fascia-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aTimberWallUV;
        varying vec2 vTimberWallUV;
        varying float vHeightAboveWater;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTimberWallUV = aTimberWallUV;
        vHeightAboveWater = aTimberWallUV.y + modelMatrix[3][1];`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vTimberWallUV;
        varying float vHeightAboveWater;
        ${GLSL_GRASS_BIOME_PARS}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float twRough = 0.90;
        if (vTimberWallUV.y < -5.0) {
          // Deep shadowed damp timber soffit underside.
          diffuseColor.rgb = vec3(0.055, 0.044, 0.034);
          twRough = 0.85;
        } else {
          float twU = mod(vTimberWallUV.x, 64.0);
          float twV = vTimberWallUV.y;
          float twFw = max(fwidth(vTimberWallUV.x), 0.01);
          float twDetail = 1.0 - smoothstep(0.08, 0.85, twFw);

          // Stacked 0.30 m horizontal heavy timber stringers + 3.2 m joints + bolts.
          float courseF = fract(twV / 0.30);
          float courseIdx = floor(twV / 0.30);
          float courseSeam = clamp((1.0 - smoothstep(0.03, 0.11, courseF)) + smoothstep(0.89, 0.97, courseF), 0.0, 1.0) * twDetail;
          float jointF = fract(twU / 3.2);
          float jointSeam = clamp((1.0 - smoothstep(0.008, 0.025, jointF)) + smoothstep(0.975, 0.992, jointF), 0.0, 1.0) * twDetail;
          float bolt = step(0.46, jointF) * step(jointF, 0.54) * step(0.38, courseF) * step(courseF, 0.62) * twDetail;

          float grain = gbNoise(vec2(twU * 1.1, twV * 14.0)) * 0.6 + gbNoise(vec2(twU * 2.8, twV * 22.0)) * 0.4;
          float tone = gbHash12(vec2(courseIdx, floor(twU / 3.2)));
          float drift = smoothstep(0.38, 0.82, gbRotFbm(vec2(twU * 0.18, twV * 0.9)));

          vec3 tCol = diffuseColor.rgb * (0.82 + 0.28 * tone) * (0.86 + 0.24 * grain);
          tCol = mix(tCol, vec3(0.25, 0.23, 0.20), drift * 0.36);

          // Dark creosote-soaked rub-rail band near dock deck edge.
          float rubRail = smoothstep(1.38, 1.44, twV);
          tCol = mix(tCol, vec3(0.065, 0.052, 0.042), rubRail * 0.62);
          tCol *= 1.0 - 0.45 * max(courseSeam, jointSeam) - 0.38 * bolt;

          // Live waterline wet darkening and algae band.
          float hWater = vHeightAboveWater;
          float algaeBand = 1.0 - smoothstep(0.04, 0.26, hWater);
          float wetBand = 1.0 - smoothstep(0.22, 0.72, hWater);
          tCol = mix(tCol, tCol * vec3(0.40, 0.50, 0.34), algaeBand * 0.80);
          tCol = mix(tCol, tCol * vec3(0.58, 0.56, 0.50), wetBand * 0.55);
          diffuseColor.rgb = tCol;
          twRough = mix(0.88, 0.42, max(algaeBand, wetBand * 0.7));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = twRough;`,
      );
  };
  return mat;
}

export function buildShorelineGroup(
  data: ShorelineData,
  geo: Geo,
  poolSplit?: TerrainPoolSplit,
  excludeWallSegment?: (lat: number, lon: number) => boolean,
  isTimberStructure?: (poly: ShorelinePolygon) => boolean,
): THREE.Group {
  const group = new THREE.Group();
  const deckPos: number[] = [];
  const deckIdx: number[] = [];
  const structPos: number[] = [];
  const structIdx: number[] = [];
  const wallPos: number[] = [];
  const wallUV: number[] = [];
  const wallKind: number[] = [];
  const wallIdx: number[] = [];
  const timberDeckPos: number[] = [];
  const timberDeckUV: number[] = [];
  const timberDeckDir: number[] = [];
  const timberDeckIdx: number[] = [];
  const timberFasciaPos: number[] = [];
  const timberFasciaUV: number[] = [];
  const timberFasciaIdx: number[] = [];
  const timberPilingPos: number[] = [];
  const timberPilingNorm: number[] = [];
  const timberPilingIdx: number[] = [];

  for (const island of data.islands ?? []) {
    appendPolygonDeck(island, geo, DECK_TOP_M, deckPos, deckIdx, poolSplit);
    appendWallPolyline(island.outer, geo, DECK_TOP_M, 0.0, wallPos, wallUV, wallKind, wallIdx, poolSplit, excludeWallSegment);
    for (const hole of island.holes ?? []) {
      appendWallPolyline(hole, geo, DECK_TOP_M, 0.0, wallPos, wallUV, wallKind, wallIdx, poolSplit, excludeWallSegment);
    }
  }

  for (const apron of data.coastalAprons ?? []) {
    appendPolygonDeck(apron, geo, DECK_TOP_M, deckPos, deckIdx, poolSplit);
  }

  for (const structure of data.structures ?? []) {
    if (structure.kind === 'timber' || isTimberStructure?.(structure)) {
      const outer = resolveTimberDockContour(structure, geo);
      const holes = (structure.holes ?? [])
        .map((h) => stripClosingPoint(h, geo))
        .filter((h) => h.length >= 3);
      appendTimberDockDeck(
        outer,
        holes,
        TIMBER_DOCK_TOP_M,
        TIMBER_SKIRT_BOT_M,
        timberDeckPos,
        timberDeckUV,
        timberDeckDir,
        timberDeckIdx,
        timberFasciaPos,
        timberFasciaUV,
        timberFasciaIdx,
        poolSplit,
      );
      appendTimberDockFasciaAndPilings(
        outer,
        TIMBER_DOCK_TOP_M,
        TIMBER_SKIRT_BOT_M,
        timberFasciaPos,
        timberFasciaUV,
        timberFasciaIdx,
        timberPilingPos,
        timberPilingNorm,
        timberPilingIdx,
        poolSplit,
        true,
      );
      for (const hole of holes) {
        appendTimberDockFasciaAndPilings(
          hole,
          TIMBER_DOCK_TOP_M,
          TIMBER_SKIRT_BOT_M,
          timberFasciaPos,
          timberFasciaUV,
          timberFasciaIdx,
          timberPilingPos,
          timberPilingNorm,
          timberPilingIdx,
          poolSplit,
          false,
        );
      }
      continue;
    }
    appendPolygonDeck(structure, geo, STRUCT_TOP_M, structPos, structIdx, poolSplit);
    appendWallPolyline(structure.outer, geo, STRUCT_TOP_M, 1.0, wallPos, wallUV, wallKind, wallIdx, poolSplit, excludeWallSegment);
    for (const hole of structure.holes ?? []) {
      appendWallPolyline(hole, geo, STRUCT_TOP_M, 1.0, wallPos, wallUV, wallKind, wallIdx, poolSplit, excludeWallSegment);
    }
  }

  for (const wall of data.mainlandWalls ?? []) {
    appendWallPolyline(wall, geo, DECK_TOP_M, 0.0, wallPos, wallUV, wallKind, wallIdx, poolSplit, excludeWallSegment);
  }

  if (deckPos.length > 0 && deckIdx.length > 0) {
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    const dMat = applyOrganicGrain(new THREE.MeshStandardMaterial({ color: '#536d48', roughness: 0.90 }), 0.11);
    const dMesh = new THREE.Mesh(dGeo, dMat);
    dMesh.receiveShadow = true;
    group.add(dMesh);
  }

  if (structPos.length > 0 && structIdx.length > 0) {
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(structPos, 3));
    sGeo.setIndex(structIdx);
    sGeo.computeVertexNormals();
    const sMat = createPierConcreteMaterial();
    const sMesh = new THREE.Mesh(sGeo, sMat);
    sMesh.receiveShadow = true;
    group.add(sMesh);
  }

  if (wallPos.length > 0 && wallIdx.length > 0) {
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wGeo.setAttribute('aSeawallUV', new THREE.Float32BufferAttribute(wallUV, 2));
    wGeo.setAttribute('aSeawallKind', new THREE.Float32BufferAttribute(wallKind, 1));
    wGeo.setIndex(wallIdx);
    wGeo.computeVertexNormals();
    const wMat = createSeawallMaterial();
    group.add(new THREE.Mesh(wGeo, wMat));
  }

  if (timberDeckPos.length > 0 && timberDeckIdx.length > 0) {
    const tdGeo = new THREE.BufferGeometry();
    tdGeo.setAttribute('position', new THREE.Float32BufferAttribute(timberDeckPos, 3));
    tdGeo.setAttribute('aTimberUV', new THREE.Float32BufferAttribute(timberDeckUV, 2));
    tdGeo.setAttribute('aTimberDir', new THREE.Float32BufferAttribute(timberDeckDir, 2));
    tdGeo.setIndex(timberDeckIdx);
    tdGeo.computeVertexNormals();
    const tdMesh = new THREE.Mesh(tdGeo, createTimberDockDeckMaterial());
    tdMesh.name = 'shoreline-timber-deck';
    tdMesh.receiveShadow = true;
    group.add(tdMesh);
  }

  if (timberFasciaPos.length > 0 && timberFasciaIdx.length > 0) {
    const tfGeo = new THREE.BufferGeometry();
    tfGeo.setAttribute('position', new THREE.Float32BufferAttribute(timberFasciaPos, 3));
    tfGeo.setAttribute('aTimberWallUV', new THREE.Float32BufferAttribute(timberFasciaUV, 2));
    tfGeo.setIndex(timberFasciaIdx);
    tfGeo.computeVertexNormals();
    const tfMesh = new THREE.Mesh(tfGeo, createTimberDockFasciaMaterial());
    tfMesh.name = 'shoreline-timber-fascia';
    tfMesh.receiveShadow = true;
    group.add(tfMesh);
  }

  if (timberPilingPos.length > 0 && timberPilingIdx.length > 0) {
    const tpGeo = new THREE.BufferGeometry();
    tpGeo.setAttribute('position', new THREE.Float32BufferAttribute(timberPilingPos, 3));
    tpGeo.setAttribute('normal', new THREE.Float32BufferAttribute(timberPilingNorm, 3));
    tpGeo.setIndex(timberPilingIdx);
    tpGeo.computeBoundingSphere();
    const tpMesh = new THREE.Mesh(tpGeo, createMarineTimberMaterial({ color: '#614d3a', roughness: 0.90, waterlineY: 0 }));
    tpMesh.name = 'shoreline-timber-pilings';
    tpMesh.receiveShadow = true;
    group.add(tpMesh);
  }

  return group;
}
