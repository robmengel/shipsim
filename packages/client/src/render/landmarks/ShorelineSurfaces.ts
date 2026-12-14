// Streams and renders merged Overture Maps urban/park/industrial ground surfaces and low-poly trees.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { TerrainDraper } from '../terrain/TerrainDraper';

export const SURFACE_CHUNK_MAGIC = 0x53535246; // "SSRF"
export const SURFACE_CLASS_COUNT = 13;
const SURFACE_LIFT_M = 0.05;

export interface SurfaceChunkMeta {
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

export interface ParsedSurfacePolygon {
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
  '#6d7762', // 1: residential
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

const TREE_FOLIAGE_RGB: readonly [number, number, number][] = [
  ['#2d4c26', '#213a1c'],
  ['#37592d', '#294422'],
  ['#446233', '#334d25'],
  ['#294328', '#1d321c'],
].map(([hi, lo]) => {
  const a = new THREE.Color(hi);
  void lo;
  return [a.r, a.g, a.b];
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
  mat.customProgramCacheKey = () => 'shipsim-surfaces-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aSurfClass;
        varying float vSurfClass;
        varying vec3 vSurfPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vSurfClass = aSurfClass;
        vSurfPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vSurfClass;
        varying vec3 vSurfPos;
        float ssHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float ssNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(ssHash(i), ssHash(i + vec2(1.0, 0.0)), u.x),
            mix(ssHash(i + vec2(0.0, 1.0)), ssHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 wp = vSurfPos.xz;
        vec2 fw = max(fwidth(wp), vec2(0.01));
        float detailFade = 1.0 - smoothstep(0.6, 2.8, max(fw.x, fw.y));
        float nLow = ssNoise(wp * 0.042);
        float nFine = ssNoise(wp * 0.34);
        float cls = floor(vSurfClass + 0.5);

        diffuseColor.rgb *= 1.0 + (nLow - 0.5) * 0.10 + (nFine - 0.5) * 0.05 * detailFade;

        if (cls > 11.5) {
          // 12: Parking lot asphalt speckle + subtle stall stripes
          float stallLine = step(0.92, fract(wp.x / 2.7)) * step(0.20, fract(wp.y / 6.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.64, 0.65, 0.63), stallLine * 0.24 * detailFade);
        } else if (cls > 10.5) {
          // 11: Pedestrian plaza stone/concrete pavers
          vec2 pv = fract(wp / 4.0);
          float seam = max(step(0.93, pv.x), step(0.93, pv.y));
          diffuseColor.rgb *= 1.0 - 0.09 * seam * detailFade;
        } else if (cls > 9.5 || (cls > 6.5 && cls < 7.5)) {
          // 7: Park or 10: Pitch mowed turf stripes
          float stripe = sin(wp.x * 0.42 + wp.y * 0.14);
          diffuseColor.rgb *= 1.0 + 0.032 * stripe * detailFade;
        } else if (cls > 3.5 && cls < 5.5) {
          // 4: Brownfield / 5: Railway ballast gritty texture
          diffuseColor.rgb *= 1.0 + (nFine - 0.5) * 0.10 * detailFade;
        } else if (cls > 1.5 && cls < 3.5) {
          // 2: Commercial / 3: Industrial concrete lot seams
          vec2 slab = fract(wp / 9.0);
          float seam = max(step(0.96, slab.x), step(0.96, slab.y));
          diffuseColor.rgb *= 1.0 - 0.07 * seam * detailFade;
        }`,
      );
  };
  return mat;
}

export function createTreeMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
  });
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

function buildTreesGeometry(trees: readonly TreePlacement[]): THREE.BufferGeometry | null {
  if (trees.length === 0) return null;
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (const t of trees) {
    const h = 6.5 + t.seed * 6.0;
    const trunkH = h * 0.34;
    const trunkR = 0.24 + t.seed * 0.14;
    const foliage = TREE_FOLIAGE_RGB[Math.floor(t.seed * TREE_FOLIAGE_RGB.length) % TREE_FOLIAGE_RGB.length]!;
    const tint = 0.92 + hash01(t.e, t.n) * 0.16;
    const crownR1 = 1.9 + t.seed * 1.4;
    const crownR2 = crownR1 * 0.72;

    appendConeRing(pos, norm, col, idx, t.e, t.n, t.y - 0.4, t.y + trunkH, trunkR, trunkR * 0.75, 4, TRUNK_RGB, 1.0);
    appendConeRing(pos, norm, col, idx, t.e, t.n, t.y + trunkH * 0.8, t.y + h * 0.78, crownR1, 0, 5, foliage, tint);
    appendConeRing(pos, norm, col, idx, t.e, t.n, t.y + h * 0.48, t.y + h, crownR2, 0, 5, foliage, tint * 1.05);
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

const MAX_TREES_PER_CHUNK = 140;

export function buildSurfaceChunkMesh(
  chunk: ParsedSurfaceChunk,
  geo: Geo,
  surfaceMaterial: THREE.Material,
  treeMaterial: THREE.Material = DEFAULT_TREE_MATERIAL,
  draper?: TerrainDraper | null,
): THREE.Group | null {
  const pos: number[] = [];
  const col: number[] = [];
  const clsAttr: number[] = [];
  const idx: number[] = [];
  const trees: TreePlacement[] = [];
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });

  for (const poly of chunk.polygons) {
    if (poly.outer.length < 3) continue;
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

    if ((poly.surfaceClass === 8 || poly.surfaceClass === 7) && trees.length < MAX_TREES_PER_CHUNK) {
      const spacing = poly.surfaceClass === 8 ? 30 : 70;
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
                trees.push({ e: te, n: tn, y, seed: hash01(te * 0.73, tn * 1.19) });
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

  const treeGeom = buildTreesGeometry(trees);
  if (treeGeom) {
    const treeMesh = new THREE.Mesh(treeGeom, treeMaterial);
    treeMesh.name = 'surface-trees';
    treeMesh.castShadow = false;
    treeMesh.receiveShadow = true;
    chunkGroup.add(treeMesh);
  }

  return chunkGroup;
}

interface LoadedSurfaceChunk {
  meta: SurfaceChunkMeta;
  east: number;
  north: number;
  parsed: ParsedSurfaceChunk | null;
  object: THREE.Group | null;
}

const LOAD_RADIUS_M = 11_000;
const UNLOAD_RADIUS_M = 14_500;
const MAX_CONCURRENT = 6;
const RECHECK_DIST_M = 250;

export class ShorelineSurfaceStreamer {
  readonly group = new THREE.Group();
  private readonly surfaceMaterial = createSurfaceMaterial();
  private readonly treeMaterial = createTreeMaterial();

  private loadGen = 0;
  private baseUrl: string | null = null;
  private geo: Geo | null = null;
  private draper: TerrainDraper | null = null;
  private entries: LoadedSurfaceChunk[] = [];
  private readonly inFlight = new Set<string>();
  private lastCheckX = Number.NaN;
  private lastCheckZ = Number.NaN;
  private lastCamX = Number.NaN;
  private lastCamZ = Number.NaN;

  constructor() {
    this.group.name = 'shoreline-surfaces';
  }

  setLake(_lake: LakeId, geo: Geo, baseUrl: string | null): void {
    const gen = ++this.loadGen;
    this.clearMeshes();
    this.entries = [];
    this.inFlight.clear();
    this.geo = geo;
    this.baseUrl = baseUrl;
    this.draper = null;
    this.lastCheckX = Number.NaN;
    this.lastCheckZ = Number.NaN;

    if (!baseUrl) return;

    void fetch(`${baseUrl}/manifest.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<SurfaceManifest>;
      })
      .then((manifest) => {
        if (gen !== this.loadGen) return;
        this.entries = manifest.chunks.map((meta) => {
          const [east, north] = geo.toLocal({ lat: meta.lat, lon: meta.lon });
          return { meta, east, north, parsed: null, object: null };
        });
        this.lastCheckX = Number.NaN;
        this.lastCheckZ = Number.NaN;
        if (Number.isFinite(this.lastCamX) && Number.isFinite(this.lastCamZ)) {
          this.refresh(this.lastCamX, this.lastCamZ);
        }
      })
      .catch(() => {
        if (gen === this.loadGen) {
          this.entries = [];
        }
      });
  }

  setTerrainDraper(draper: TerrainDraper | null): void {
    this.draper = draper;
    if (!this.geo) return;
    for (const entry of this.entries) {
      if (!entry.parsed) continue;
      if (entry.object) {
        this.group.remove(entry.object);
        this.disposeChunkObject(entry.object);
        entry.object = null;
      }
      const obj = buildSurfaceChunkMesh(entry.parsed, this.geo, this.surfaceMaterial, this.treeMaterial, draper);
      if (obj) {
        entry.object = obj;
        obj.name = `surfaces-${entry.meta.key}`;
        this.group.add(obj);
      }
    }
  }

  setWaterLevel(waterLevelM: number): void {
    this.group.position.y = -waterLevelM;
  }

  updateCamera(camera: THREE.Camera): void {
    const camX = camera.position.x;
    const camZ = camera.position.z;
    this.lastCamX = camX;
    this.lastCamZ = camZ;

    if (this.entries.length === 0) return;

    if (Number.isFinite(this.lastCheckX) && Number.isFinite(this.lastCheckZ)) {
      const moved = Math.hypot(camX - this.lastCheckX, camZ - this.lastCheckZ);
      if (moved < RECHECK_DIST_M) return;
    }
    this.refresh(camX, camZ);
  }

  private disposeChunkObject(obj: THREE.Group): void {
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
  }

  private refresh(camX: number, camZ: number): void {
    this.lastCheckX = camX;
    this.lastCheckZ = camZ;
    const camEast = camX;
    const camNorth = -camZ;

    const toLoad: Array<{ entry: LoadedSurfaceChunk; dist: number }> = [];
    for (const entry of this.entries) {
      const dist = Math.hypot(entry.east - camEast, entry.north - camNorth);
      if (dist > UNLOAD_RADIUS_M) {
        if (entry.object) {
          this.group.remove(entry.object);
          this.disposeChunkObject(entry.object);
          entry.object = null;
        }
        entry.parsed = null;
        continue;
      }
      if (dist <= LOAD_RADIUS_M && !entry.object && !entry.parsed && !this.inFlight.has(entry.meta.key)) {
        toLoad.push({ entry, dist });
      }
    }

    if (toLoad.length === 0 || !this.baseUrl || !this.geo) return;
    toLoad.sort((a, b) => a.dist - b.dist);

    const availSlots = Math.max(0, MAX_CONCURRENT - this.inFlight.size);
    const batch = toLoad.slice(0, availSlots);
    const gen = this.loadGen;
    const baseUrl = this.baseUrl;
    const geo = this.geo;

    for (const { entry } of batch) {
      const key = entry.meta.key;
      this.inFlight.add(key);
      void fetch(`${baseUrl}/s_${key}.bin`)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (gen !== this.loadGen) return;
          const parsed = parseSurfaceChunk(buf);
          entry.parsed = parsed;
          const obj = buildSurfaceChunkMesh(parsed, geo, this.surfaceMaterial, this.treeMaterial, this.draper);
          if (obj) {
            entry.object = obj;
            obj.name = `surfaces-${key}`;
            this.group.add(obj);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (gen === this.loadGen) {
            this.inFlight.delete(key);
            if (Number.isFinite(this.lastCamX) && Number.isFinite(this.lastCamZ)) {
              this.refresh(this.lastCamX, this.lastCamZ);
            }
          }
        });
    }
  }

  private clearMeshes(): void {
    for (const entry of this.entries) {
      if (entry.object) {
        this.group.remove(entry.object);
        this.disposeChunkObject(entry.object);
        entry.object = null;
      }
      entry.parsed = null;
    }
    this.group.clear();
  }

  dispose(): void {
    this.loadGen++;
    this.clearMeshes();
    this.entries = [];
    this.inFlight.clear();
    this.surfaceMaterial.dispose();
    this.treeMaterial.dispose();
  }
}
