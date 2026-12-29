// Streams and renders real 3D wind-animated instanced grass tufts and coastal marsh reeds
// around the camera, color-matched to GrassBiome.ts and strictly excluding water, roads,
// concrete piers/breakwaters, parking/paved surfaces, locks, berths, cliffs, and buildings.

import * as THREE from 'three';
import { CHICAGO_LOCK_ORIGIN_E, CHICAGO_LOCK_ORIGIN_N, worldToChicagoLock } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { worldToLock, worldToLockWithFrame } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { WELLAND_LOCK_IDS, WELLAND_LOCK_SPECS } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { DEG } from '@shipsim/sim-core/shared/units';
import { getBerthsForLake } from '@shipsim/sim-core/sim/world/Ports';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { ParsedBuildingChunk } from '../landmarks/ShorelineBuildings';
import { isInBelleIsleGrassMask } from '../landmarks/BelleIsleVisuals';
import { isInChicagoMainStemGrassMask } from '../landmarks/ChicagoRiverVisuals';
import { isInDetroitRiverfrontGrassMask } from '../landmarks/DetroitRiverfrontVisuals';
import { ROAD_FLAG_ELEVATED_DECK, type ParsedRoadChunk } from '../landmarks/ShorelineRoads';
import type { ParsedSurfaceChunk } from '../landmarks/ShorelineSurfaces';
import { gbHash12Cpu, sampleGrassBiomeCpu, sampleGrassTuftColorCpu, type GrassTuftMode } from './GrassBiome';
import type { PolygonMask } from './ShorelineClip';
import type { TerrainDraper } from './TerrainDraper';

export interface ParsedChunkSource<TParsed> {
  getLoadedRevision(): number;
  getLoadedParsedChunks(): ReadonlyArray<{ key: string; east: number; north: number; parsed: TParsed }>;
}

const CELL_SIZE_M = 64;
const ACTIVE_RADIUS_M = 490;
const EVICT_RADIUS_M = 720;
const SAMPLE_STEP_M = 2.7;
const MAX_CELLS_PER_UPDATE = 12;
const REPACK_MOVE_M = 22;
const FLOATS_PER_TUFT = 9; // (e, y, n, yaw, scaleXZ, scaleY, r, g, b)

const ROAD_TIER_HALF_W: readonly number[] = [7.0, 5.5, 4.5, 3.75, 2.8];
const PAVED_SURFACE_CLASSES = new Set([0, 2, 3, 5, 11, 12]);

export function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const bladeCount = 5;
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const tip: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < bladeCount; i++) {
    const angle = (i / bladeCount) * Math.PI * 2 + (i % 2 === 0 ? 0.14 : -0.19);
    const radial = 0.08 + (i % 3) * 0.075;
    const bx = Math.cos(angle);
    const bz = Math.sin(angle);
    // Tangent along blade width perpendicular to radial direction.
    const tx = -bz;
    const tz = bx;

    const baseX = bx * radial;
    const baseZ = bz * radial;
    const height = 0.78 + ((i * 37) % 11) * 0.026; // 0.78..1.04 m
    const reach = 0.24 + (i % 3) * 0.07; // outward arch up to ~0.38 m
    const hw0 = 0.055; // base blade width 0.11 m
    const hw1 = 0.0375; // mid blade width 0.075 m

    const midX = baseX + bx * reach * 0.42;
    const midY = height * 0.50;
    const midZ = baseZ + bz * reach * 0.42;
    const tipX = baseX + bx * reach;
    const tipY = height;
    const tipZ = baseZ + bz * reach;

    // Upward-biased botanical normal so tufts light smoothly with terrain from every angle.
    const nLen = Math.hypot(0.32 * bx, 0.90, 0.32 * bz);
    const nx = (0.32 * bx) / nLen;
    const ny = 0.90 / nLen;
    const nz = (0.32 * bz) / nLen;

    const shade = 0.94 + ((i * 53) % 13) * 0.01; // +-6% per-blade variation
    const cRoot = 0.56 * shade;
    const cMid = 0.98 * shade;
    const cTip = 1.16 * shade;

    const vBase = pos.length / 3;
    pos.push(
      baseX - tx * hw0, 0, baseZ - tz * hw0,
      baseX + tx * hw0, 0, baseZ + tz * hw0,
      midX - tx * hw1, midY, midZ - tz * hw1,
      midX + tx * hw1, midY, midZ + tz * hw1,
      tipX, tipY, tipZ,
    );
    for (let v = 0; v < 5; v++) norm.push(nx, ny, nz);
    col.push(
      cRoot, cRoot, cRoot,
      cRoot, cRoot, cRoot,
      cMid, cMid, cMid,
      cMid, cMid, cMid,
      cTip, cTip, cTip,
    );
    tip.push(0.0, 0.0, 0.48, 0.48, 1.0);
    idx.push(
      vBase, vBase + 1, vBase + 3,
      vBase, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 4,
    );
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setAttribute('aBladeTip', new THREE.Float32BufferAttribute(tip, 1));
  geom.setIndex(idx);
  geom.computeBoundingSphere();
  return geom;
}

export interface GrassMaterialUniforms {
  uGrassTime: { value: number };
  uWindAmp: { value: number };
  uMaxDist: { value: number };
}

export function createGrassTuftMaterial(
  uniforms: GrassMaterialUniforms = {
    uGrassTime: { value: 0 },
    uWindAmp: { value: 0.14 },
    uMaxDist: { value: ACTIVE_RADIUS_M },
  },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.80,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  mat.customProgramCacheKey = () => 'shipsim-3d-grass-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrassTime = uniforms.uGrassTime;
    shader.uniforms.uWindAmp = uniforms.uWindAmp;
    shader.uniforms.uMaxDist = uniforms.uMaxDist;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aBladeTip;
        uniform float uGrassTime;
        uniform float uWindAmp;
        uniform float uMaxDist;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 gsOrigin = vec4(0.0, 0.0, 0.0, 1.0);
        #ifdef USE_INSTANCING
          gsOrigin = instanceMatrix * gsOrigin;
        #endif
        vec3 gsRootWorld = (modelMatrix * gsOrigin).xyz;
        float gsHorizDist = length(gsRootWorld.xz - cameraPosition.xz);
        float gsAltFade = 1.0 - smoothstep(520.0, 920.0, cameraPosition.y - gsRootWorld.y);
        float gsDistScale = (1.0 - smoothstep(uMaxDist * 0.6326, uMaxDist, gsHorizDist)) * gsAltFade;
        transformed *= gsDistScale;`,
      )
      .replace(
        '#include <project_vertex>',
        `vec4 mvPosition = vec4( transformed, 1.0 );
        #ifdef USE_BATCHING
          mvPosition = batchingMatrix * mvPosition;
        #endif
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        float gsGust = sin(uGrassTime * 1.75 + gsRootWorld.x * 0.055 - gsRootWorld.z * 0.042)
          + 0.45 * sin(uGrassTime * 3.3 + gsRootWorld.x * 0.19 + gsRootWorld.z * 0.14);
        float gsBend = aBladeTip * aBladeTip * gsDistScale * uWindAmp * (0.65 + 0.55 * gsGust);
        mvPosition.xz += vec2(0.82, 0.57) * gsBend;
        mvPosition.y -= 0.24 * abs(gsBend);
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`,
      );
  };
  return mat;
}

interface LocalPoly {
  surfaceClass: number;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  outer: [number, number][];
  holes: [number, number][][];
}

interface LocalRoadSeg {
  e0: number;
  n0: number;
  e1: number;
  n1: number;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  padSq: number;
}

interface LocalBuilding {
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  verts: [number, number][];
}

interface IndexedSurfChunk {
  east: number;
  north: number;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  polys: LocalPoly[];
}

interface IndexedRoadChunk {
  east: number;
  north: number;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  segs: LocalRoadSeg[];
}

interface IndexedBuildingChunk {
  east: number;
  north: number;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
  buildings: LocalBuilding[];
}

const surfChunkCache = new WeakMap<ParsedSurfaceChunk, IndexedSurfChunk>();
const roadChunkCache = new WeakMap<ParsedRoadChunk, IndexedRoadChunk>();
const buildingChunkCache = new WeakMap<ParsedBuildingChunk, IndexedBuildingChunk>();

function indexSurfaceChunk(parsed: ParsedSurfaceChunk, east: number, north: number): IndexedSurfChunk {
  const cached = surfChunkCache.get(parsed);
  if (cached && cached.east === east && cached.north === north) return cached;
  let cMinE = Infinity;
  let cMaxE = -Infinity;
  let cMinN = Infinity;
  let cMaxN = -Infinity;
  const polys: LocalPoly[] = [];
  for (const p of parsed.polygons) {
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    const outer: [number, number][] = [];
    for (const pt of p.outer) {
      const pe = east + pt[0];
      const pn = north + pt[1];
      outer.push([pe, pn]);
      if (pe < minE) minE = pe;
      if (pe > maxE) maxE = pe;
      if (pn < minN) minN = pn;
      if (pn > maxN) maxN = pn;
    }
    if (outer.length === 0) continue;
    const holes: [number, number][][] = [];
    for (const h of p.holes) {
      const hr: [number, number][] = [];
      for (const pt of h) hr.push([east + pt[0], north + pt[1]]);
      if (hr.length >= 3) holes.push(hr);
    }
    polys.push({ surfaceClass: p.surfaceClass, minE, maxE, minN, maxN, outer, holes });
    if (minE < cMinE) cMinE = minE;
    if (maxE > cMaxE) cMaxE = maxE;
    if (minN < cMinN) cMinN = minN;
    if (maxN > cMaxN) cMaxN = maxN;
  }
  const indexed: IndexedSurfChunk = { east, north, minE: cMinE, maxE: cMaxE, minN: cMinN, maxN: cMaxN, polys };
  surfChunkCache.set(parsed, indexed);
  return indexed;
}

function indexRoadChunk(parsed: ParsedRoadChunk, east: number, north: number): IndexedRoadChunk {
  const cached = roadChunkCache.get(parsed);
  if (cached && cached.east === east && cached.north === north) return cached;
  let cMinE = Infinity;
  let cMaxE = -Infinity;
  let cMinN = Infinity;
  let cMaxN = -Infinity;
  const segs: LocalRoadSeg[] = [];
  for (const r of parsed.roads) {
    if ((r.tier & ROAD_FLAG_ELEVATED_DECK) !== 0) continue;
    const halfW = ROAD_TIER_HALF_W[r.tier & 0x1f] ?? 2.8;
    const pad = halfW + 1.25;
    const padSq = pad * pad;
    for (let i = 0; i < r.verts.length - 1; i++) {
      const a = r.verts[i]!;
      const b = r.verts[i + 1]!;
      const e0 = east + a[0];
      const n0 = north + a[1];
      const e1 = east + b[0];
      const n1 = north + b[1];
      const minE = Math.min(e0, e1) - pad;
      const maxE = Math.max(e0, e1) + pad;
      const minN = Math.min(n0, n1) - pad;
      const maxN = Math.max(n0, n1) + pad;
      segs.push({ e0, n0, e1, n1, minE, maxE, minN, maxN, padSq });
      if (minE < cMinE) cMinE = minE;
      if (maxE > cMaxE) cMaxE = maxE;
      if (minN < cMinN) cMinN = minN;
      if (maxN > cMaxN) cMaxN = maxN;
    }
  }
  const indexed: IndexedRoadChunk = { east, north, minE: cMinE, maxE: cMaxE, minN: cMinN, maxN: cMaxN, segs };
  roadChunkCache.set(parsed, indexed);
  return indexed;
}

function indexBuildingChunk(parsed: ParsedBuildingChunk, east: number, north: number): IndexedBuildingChunk {
  const cached = buildingChunkCache.get(parsed);
  if (cached && cached.east === east && cached.north === north) return cached;
  let cMinE = Infinity;
  let cMaxE = -Infinity;
  let cMinN = Infinity;
  let cMaxN = -Infinity;
  const buildings: LocalBuilding[] = [];
  for (const b of parsed.buildings) {
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    const verts: [number, number][] = [];
    for (const pt of b.verts) {
      const pe = east + pt[0];
      const pn = north + pt[1];
      verts.push([pe, pn]);
      if (pe < minE) minE = pe;
      if (pe > maxE) maxE = pe;
      if (pn < minN) minN = pn;
      if (pn > maxN) maxN = pn;
    }
    if (verts.length === 0) continue;
    buildings.push({ minE, maxE, minN, maxN, verts });
    if (minE < cMinE) cMinE = minE;
    if (maxE > cMaxE) cMaxE = maxE;
    if (minN < cMinN) cMinN = minN;
    if (maxN > cMaxN) cMaxN = maxN;
  }
  const indexed: IndexedBuildingChunk = { east, north, minE: cMinE, maxE: cMaxE, minN: cMinN, maxN: cMaxN, buildings };
  buildingChunkCache.set(parsed, indexed);
  return indexed;
}

interface BerthBox {
  originE: number;
  originN: number;
  axE: number;
  axN: number;
  stE: number;
  stN: number;
  halfLen: number;
  waterNormalSide: 1 | -1;
}

function pointInRing2D(e: number, n: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if ((yi > n) !== (yj > n) && e < ((xj - xi) * (n - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distSqPointToSegment(e: number, n: number, e0: number, n0: number, e1: number, n1: number): number {
  const dx = e1 - e0;
  const dy = n1 - n0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return (e - e0) * (e - e0) + (n - n0) * (n - n0);
  const t = Math.max(0, Math.min(1, ((e - e0) * dx + (n - n0) * dy) / lenSq));
  const px = e0 + dx * t;
  const py = n0 + dy * t;
  return (e - px) * (e - px) + (n - py) * (n - py);
}

function cellKey(cx: number, cz: number): string {
  return `${cx}_${cz}`;
}

export class ShorelineGrass {
  readonly group = new THREE.Group();
  readonly mesh: THREE.InstancedMesh;
  readonly uniforms: GrassMaterialUniforms;
  private readonly maxInstances: number;
  private readonly isCoarse: boolean;
  private readonly activeRadiusM: number;
  private readonly evictRadiusM: number;
  private readonly sampleStepM: number;
  private readonly baseMaxCellsPerUpdate: number;
  private readonly baseRepackMoveM: number;
  private readonly material: THREE.MeshStandardMaterial;
  private readonly geometry: THREE.BufferGeometry;
  private readonly cells = new Map<string, Float32Array>();
  private readonly loadedChunkBounds = new Map<string, [number, number, number, number]>();
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  private draper: TerrainDraper | null = null;
  private lake: LakeId = 'stclair';
  private geo: Geo | null = null;
  private structureMask: PolygonMask | null = null;
  private berthBoxes: BerthBox[] = [];
  private waterLevelM = 0;

  private lastRevSum = -1;
  private lastPackCamX = Number.NaN;
  private lastPackCamZ = Number.NaN;
  private lastCheckCamX = Number.NaN;
  private lastCheckCamZ = Number.NaN;

  constructor(isCoarse = false) {
    this.group.name = 'shoreline-grass';
    this.isCoarse = isCoarse;
    this.maxInstances = isCoarse ? 7_000 : 18_000;
    this.activeRadiusM = isCoarse ? 360 : ACTIVE_RADIUS_M;
    this.evictRadiusM = isCoarse ? 560 : EVICT_RADIUS_M;
    this.sampleStepM = isCoarse ? 3.6 : SAMPLE_STEP_M;
    this.baseMaxCellsPerUpdate = isCoarse ? 4 : MAX_CELLS_PER_UPDATE;
    this.baseRepackMoveM = isCoarse ? 34 : REPACK_MOVE_M;
    this.uniforms = {
      uGrassTime: { value: 0 },
      uWindAmp: { value: 0.14 },
      uMaxDist: { value: this.activeRadiusM },
    };
    this.geometry = buildGrassTuftGeometry();
    this.material = createGrassTuftMaterial(this.uniforms);
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.maxInstances);
    this.mesh.name = 'shoreline-grass-instanced';
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    // Initialize instanceColor immediately so Three.js compiles USE_INSTANCING_COLOR on frame 1.
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.group.add(this.mesh);
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
    this.group.position.y = -waterLevelM;
  }

  setTerrain(
    draper: TerrainDraper | null,
    lake: LakeId,
    geo: Geo | null,
    structureMask: PolygonMask | null,
  ): void {
    this.draper = draper;
    this.lake = lake;
    this.geo = geo;
    this.structureMask = structureMask;
    this.berthBoxes = [];
    if (geo) {
      for (const b of getBerthsForLake(lake)) {
        const [originE, originN] = geo.toLocal({ lat: b.lat, lon: b.lon });
        const rad = b.headingDeg * DEG;
        this.berthBoxes.push({
          originE,
          originN,
          axE: Math.sin(rad),
          axN: Math.cos(rad),
          stE: Math.cos(rad),
          stN: -Math.sin(rad),
          halfLen: b.lengthM * 0.5 + 2.0,
          waterNormalSide: b.waterNormalSide,
        });
      }
    }
    this.invalidate();
  }

  invalidate(): void {
    this.cells.clear();
    this.loadedChunkBounds.clear();
    this.lastRevSum = -1;
    this.mesh.count = 0;
    this.lastPackCamX = Number.NaN;
    this.lastPackCamZ = Number.NaN;
    this.lastCheckCamX = Number.NaN;
    this.lastCheckCamZ = Number.NaN;
  }

  private evictCellsInBounds(minE: number, maxE: number, minN: number, maxN: number): boolean {
    if (minE > maxE || minN > maxN) return false;
    const minCx = Math.floor(minE / CELL_SIZE_M);
    const maxCx = Math.floor(maxE / CELL_SIZE_M);
    const minCz = Math.floor(minN / CELL_SIZE_M);
    const maxCz = Math.floor(maxN / CELL_SIZE_M);
    let evicted = false;
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        if (this.cells.delete(cellKey(cx, cz))) {
          evicted = true;
        }
      }
    }
    return evicted;
  }

  private isInLockApron(e: number, n: number): boolean {
    if (this.lake === 'soo') {
      const [ls, lt] = worldToLock(e, n);
      return Math.abs(ls) < 620 && lt >= -110 && lt <= 180;
    }
    if (this.lake === 'michigan') {
      if (Math.abs(e - CHICAGO_LOCK_ORIGIN_E) > 200 || Math.abs(n - CHICAGO_LOCK_ORIGIN_N) > 200) {
        return false;
      }
      const [ls, lt] = worldToChicagoLock(e, n);
      return Math.abs(ls) < 130 && Math.abs(lt) < 26;
    }
    if (this.lake === 'welland') {
      for (const id of WELLAND_LOCK_IDS) {
        const spec = WELLAND_LOCK_SPECS[id];
        const frame = spec.frame;
        if (!frame) continue;
        const [ls, lt] = worldToLockWithFrame(e, n, frame);
        if (Math.abs(ls) <= spec.lengthM * 0.5 + 26 && Math.abs(lt - spec.tCenterM) <= spec.widthM * 0.5 + 26) {
          return true;
        }
      }
    }
    return false;
  }

  private isOnBerthApron(e: number, n: number): boolean {
    for (const b of this.berthBoxes) {
      const de = e - b.originE;
      const dn = n - b.originN;
      const s = de * b.axE + dn * b.axN;
      if (Math.abs(s) > b.halfLen) continue;
      const t = de * b.stE + dn * b.stN;
      const tLand = -b.waterNormalSide * t;
      if (tLand >= -0.5 && tLand <= 8.5) return true;
    }
    return false;
  }

  private buildCell(
    cx: number,
    cz: number,
    draper: TerrainDraper,
    surfaces: ParsedChunkSource<ParsedSurfaceChunk> | null,
    roads: ParsedChunkSource<ParsedRoadChunk> | null,
    buildings: ParsedChunkSource<ParsedBuildingChunk> | null,
  ): Float32Array {
    const cMinE = cx * CELL_SIZE_M;
    const cMaxE = cMinE + CELL_SIZE_M;
    const cMinN = cz * CELL_SIZE_M;
    const cMaxN = cMinN + CELL_SIZE_M;

    const localSurfs: LocalPoly[] = [];
    if (surfaces) {
      for (const ch of surfaces.getLoadedParsedChunks()) {
        const idx = indexSurfaceChunk(ch.parsed, ch.east, ch.north);
        if (idx.maxE < cMinE || idx.minE > cMaxE || idx.maxN < cMinN || idx.minN > cMaxN) continue;
        for (const p of idx.polys) {
          if (p.maxE < cMinE || p.minE > cMaxE || p.maxN < cMinN || p.minN > cMaxN) continue;
          localSurfs.push(p);
        }
      }
    }

    const localRoads: LocalRoadSeg[] = [];
    if (roads) {
      for (const ch of roads.getLoadedParsedChunks()) {
        const idx = indexRoadChunk(ch.parsed, ch.east, ch.north);
        if (idx.maxE < cMinE || idx.minE > cMaxE || idx.maxN < cMinN || idx.minN > cMaxN) continue;
        for (const seg of idx.segs) {
          if (seg.maxE < cMinE || seg.minE > cMaxE || seg.maxN < cMinN || seg.minN > cMaxN) continue;
          localRoads.push(seg);
        }
      }
    }

    const localBuildings: LocalBuilding[] = [];
    if (buildings) {
      for (const ch of buildings.getLoadedParsedChunks()) {
        const idx = indexBuildingChunk(ch.parsed, ch.east, ch.north);
        if (idx.maxE < cMinE || idx.minE > cMaxE || idx.maxN < cMinN || idx.minN > cMaxN) continue;
        for (const b of idx.buildings) {
          if (b.maxE < cMinE || b.minE > cMaxE || b.maxN < cMinN || b.minN > cMaxN) continue;
          localBuildings.push(b);
        }
      }
    }

    const out: number[] = [];
    const deckMask = draper.deckMask;
    const step = this.sampleStepM;

    for (let ge = cMinE + step * 0.5; ge < cMaxE; ge += step) {
      for (let gn = cMinN + step * 0.5; gn < cMaxN; gn += step) {
        const jE = (gbHash12Cpu(ge * 0.73 + 11.4, gn * 0.91 - 5.2) - 0.5) * 2.3;
        const jN = (gbHash12Cpu(gn * 0.87 - 7.3, ge * 0.61 + 19.8) - 0.5) * 2.3;
        const e = ge + jE;
        const n = gn + jN;
        if (e < cMinE || e >= cMaxE || n < cMinN || n >= cMaxN) continue;

        const seed = gbHash12Cpu(e * 1.13 + 3.1, n * 1.47 - 8.9);
        const { macro, clump } = sampleGrassBiomeCpu(e, n);
        // Organic clearing skip so grass grows in realistic meadow drifts.
        if (clump < 0.24 && seed > 0.35) continue;

        const y = draper.sampleLocalHeight(e, n);
        if (y === null || y < 0.12) continue;
        if (this.lake === 'michigan' && this.geo) {
          const ll = this.geo.toLatLon(e, n);
          if (isInChicagoMainStemGrassMask(ll.lat, ll.lon)) continue;
        } else if (this.lake === 'stclair' && this.geo) {
          const ll = this.geo.toLatLon(e, n);
          if (isInBelleIsleGrassMask(ll.lat, ll.lon) || isInDetroitRiverfrontGrassMask(ll.lat, ll.lon)) continue;
        }
        if (this.structureMask?.isInside(e, n)) continue;
        if (this.isInLockApron(e, n) || this.isOnBerthApron(e, n)) continue;

        // Keep tufts off sheer seawall edges and steep rock cliffs.
        const yp = draper.sampleLocalHeight(e + 1.6, n);
        const ym = draper.sampleLocalHeight(e - 1.6, n);
        const zp = draper.sampleLocalHeight(e, n + 1.6);
        const zm = draper.sampleLocalHeight(e, n - 1.6);
        if (yp === null || ym === null || zp === null || zm === null) continue;
        const grad = Math.hypot((yp - ym) / 3.2, (zp - zm) / 3.2);
        if (grad > 0.72) continue;

        let blocked = false;
        for (const seg of localRoads) {
          if (e < seg.minE || e > seg.maxE || n < seg.minN || n > seg.maxN) continue;
          if (distSqPointToSegment(e, n, seg.e0, seg.n0, seg.e1, seg.n1) <= seg.padSq) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        for (const b of localBuildings) {
          if (e < b.minE || e > b.maxE || n < b.minN || n > b.maxN) continue;
          if (pointInRing2D(e, n, b.verts)) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;

        let hitSurfClass = -1;
        for (const sp of localSurfs) {
          if (e < sp.minE || e > sp.maxE || n < sp.minN || n > sp.maxN) continue;
          if (!pointInRing2D(e, n, sp.outer)) continue;
          let inHole = false;
          for (const h of sp.holes) {
            if (pointInRing2D(e, n, h)) {
              inHole = true;
              break;
            }
          }
          if (inHole) continue;
          if (PAVED_SURFACE_CLASSES.has(sp.surfaceClass)) {
            blocked = true;
            break;
          }
          if (sp.surfaceClass === 9 && y <= 0.65) {
            blocked = true;
            break;
          }
          if (hitSurfClass < 0 || sp.surfaceClass === 6 || sp.surfaceClass === 10 || sp.surfaceClass === 7) {
            hitSurfClass = sp.surfaceClass;
          }
        }
        if (blocked) continue;

        let mode: GrassTuftMode = 'meadow';
        let scaleXZ = 0.85 + seed * 0.45;
        let scaleY = 0.55 + macro * 0.35 + seed * 0.22;

        if (hitSurfClass === 6 || (hitSurfClass < 0 && y < 0.85 && !(deckMask?.isInside(e, n) ?? false))) {
          mode = 'wetland';
          scaleXZ = 0.75 + seed * 0.30;
          scaleY = 1.15 + seed * 0.50;
        } else if (hitSurfClass === 1 || hitSurfClass === 10) {
          mode = 'lawn';
          scaleXZ = 0.75 + seed * 0.25;
          scaleY = 0.34 + seed * 0.21;
        } else if (hitSurfClass === 7) {
          mode = 'meadow';
          scaleXZ = 0.85 + seed * 0.30;
          scaleY = 0.45 + seed * 0.37;
        } else if (hitSurfClass === 8) {
          mode = 'forest';
          scaleXZ = 0.90 + seed * 0.35;
          scaleY = 0.50 + seed * 0.40;
        } else if (hitSurfClass === 9) {
          if (clump < 0.36 && seed > 0.25) continue;
          mode = 'dune';
          scaleXZ = 0.85 + seed * 0.30;
          scaleY = 0.70 + seed * 0.35;
        } else if (hitSurfClass === 4) {
          if (seed < 0.45) continue;
          mode = 'weed';
          scaleXZ = 0.80 + seed * 0.30;
          scaleY = 0.50 + seed * 0.35;
        }

        const [r, g, b] = sampleGrassTuftColorCpu(e, n, mode, seed);
        const yaw = seed * Math.PI * 2;
        out.push(e, y - 0.03, n, yaw, scaleXZ, scaleY, r, g, b);
      }
    }

    return new Float32Array(out);
  }

  update(
    camera: THREE.Camera,
    realClockS: number,
    openHsM: number,
    surfaces: ParsedChunkSource<ParsedSurfaceChunk> | null,
    roads: ParsedChunkSource<ParsedRoadChunk> | null,
    buildings: ParsedChunkSource<ParsedBuildingChunk> | null,
    flushAll = false,
    timeScale = 1,
  ): void {
    this.uniforms.uGrassTime.value = realClockS;
    this.uniforms.uWindAmp.value = THREE.MathUtils.clamp(0.10 + openHsM * 0.06, 0.10, 0.30);

    if (!this.draper) {
      this.mesh.count = 0;
      return;
    }

    const camX = camera.position.x;
    const camZ = camera.position.z;
    const camEast = camX;
    const camNorth = -camZ;
    const camAlt = camera.position.y + this.waterLevelM;

    if (camAlt > 960 && !flushAll) {
      this.mesh.count = 0;
      return;
    }

    const activeRadiusM = this.activeRadiusM;
    const evictRadiusM = this.evictRadiusM;
    const revSum =
      (surfaces?.getLoadedRevision() ?? 0) +
      (roads?.getLoadedRevision() ?? 0) +
      (buildings?.getLoadedRevision() ?? 0);
    if (revSum !== this.lastRevSum) {
      this.lastRevSum = revSum;
      const nextBounds = new Map<string, [number, number, number, number]>();
      if (surfaces) {
        for (const ch of surfaces.getLoadedParsedChunks()) {
          const idx = indexSurfaceChunk(ch.parsed, ch.east, ch.north);
          nextBounds.set(`s:${ch.key}:${ch.east}:${ch.north}`, [idx.minE, idx.maxE, idx.minN, idx.maxN]);
        }
      }
      if (roads) {
        for (const ch of roads.getLoadedParsedChunks()) {
          const idx = indexRoadChunk(ch.parsed, ch.east, ch.north);
          nextBounds.set(`r:${ch.key}:${ch.east}:${ch.north}`, [idx.minE, idx.maxE, idx.minN, idx.maxN]);
        }
      }
      if (buildings) {
        for (const ch of buildings.getLoadedParsedChunks()) {
          const idx = indexBuildingChunk(ch.parsed, ch.east, ch.north);
          nextBounds.set(`b:${ch.key}:${ch.east}:${ch.north}`, [idx.minE, idx.maxE, idx.minN, idx.maxN]);
        }
      }

      const camMinE = camEast - activeRadiusM;
      const camMaxE = camEast + activeRadiusM;
      const camMinN = camNorth - activeRadiusM;
      const camMaxN = camNorth + activeRadiusM;
      let evictedAny = false;
      let overlapsActive = false;

      const handleChanged = (b: [number, number, number, number]) => {
        if (this.evictCellsInBounds(b[0], b[1], b[2], b[3])) evictedAny = true;
        if (b[0] <= b[1] && b[2] <= b[3] && b[0] <= camMaxE && b[1] >= camMinE && b[2] <= camMaxN && b[3] >= camMinN) {
          overlapsActive = true;
        }
      };

      for (const [k, b] of nextBounds) {
        if (!this.loadedChunkBounds.has(k)) handleChanged(b);
      }
      for (const [k, b] of this.loadedChunkBounds) {
        if (!nextBounds.has(k)) handleChanged(b);
      }
      this.loadedChunkBounds.clear();
      for (const [k, b] of nextBounds) this.loadedChunkBounds.set(k, b);

      if (evictedAny || overlapsActive) {
        this.lastPackCamX = Number.NaN;
        this.lastPackCamZ = Number.NaN;
        this.lastCheckCamX = Number.NaN;
        this.lastCheckCamZ = Number.NaN;
      }
    }

    const minCx = Math.floor((camEast - activeRadiusM) / CELL_SIZE_M);
    const maxCx = Math.floor((camEast + activeRadiusM) / CELL_SIZE_M);
    const minCz = Math.floor((camNorth - activeRadiusM) / CELL_SIZE_M);
    const maxCz = Math.floor((camNorth + activeRadiusM) / CELL_SIZE_M);

    const repackMoveM =
      !flushAll && timeScale >= 16
        ? this.baseRepackMoveM * 2.5
        : !flushAll && timeScale >= 8
          ? this.baseRepackMoveM * 1.75
          : this.baseRepackMoveM;
    const maxCells = !flushAll && timeScale >= 8 ? (this.isCoarse ? 2 : 6) : this.baseMaxCellsPerUpdate;

    const movedSinceCheck =
      !Number.isFinite(this.lastCheckCamX) ||
      Math.hypot(camX - this.lastCheckCamX, camZ - this.lastCheckCamZ) >= repackMoveM;

    let builtAny = false;
    if (movedSinceCheck || this.cells.size === 0 || flushAll) {
      if (movedSinceCheck) {
        this.lastCheckCamX = camX;
        this.lastCheckCamZ = camZ;
        // Evict distant cached cells.
        for (const key of this.cells.keys()) {
          const sep = key.indexOf('_');
          const cx = Number(key.slice(0, sep));
          const cz = Number(key.slice(sep + 1));
          const d = Math.hypot((cx + 0.5) * CELL_SIZE_M - camEast, (cz + 0.5) * CELL_SIZE_M - camNorth);
          if (d > evictRadiusM) this.cells.delete(key);
        }
      }

      const missing: Array<{ cx: number; cz: number; key: string; distSq: number }> = [];
      for (let cx = minCx; cx <= maxCx; cx++) {
        for (let cz = minCz; cz <= maxCz; cz++) {
          const dE = (cx + 0.5) * CELL_SIZE_M - camEast;
          const dN = (cz + 0.5) * CELL_SIZE_M - camNorth;
          const distSq = dE * dE + dN * dN;
          if (distSq > (activeRadiusM + CELL_SIZE_M * 0.72) ** 2) continue;
          const key = cellKey(cx, cz);
          if (!this.cells.has(key)) missing.push({ cx, cz, key, distSq });
        }
      }

      if (missing.length > 0) {
        missing.sort((a, b) => a.distSq - b.distSq);
        const budget = flushAll ? missing.length : Math.min(maxCells, missing.length);
        for (let i = 0; i < budget; i++) {
          const m = missing[i]!;
          this.cells.set(m.key, this.buildCell(m.cx, m.cz, this.draper, surfaces, roads, buildings));
        }
        builtAny = true;
      }
    }

    const needRepack =
      builtAny ||
      !Number.isFinite(this.lastPackCamX) ||
      Math.hypot(camX - this.lastPackCamX, camZ - this.lastPackCamZ) >= repackMoveM;
    if (!needRepack) return;

    this.lastPackCamX = camX;
    this.lastPackCamZ = camZ;

    // Pack visible cells sorted nearest-first so dense scenes always favor the immediate foreground.
    const visible: Array<{ data: Float32Array; distSq: number }> = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const data = this.cells.get(cellKey(cx, cz));
        if (!data || data.length === 0) continue;
        const dE = (cx + 0.5) * CELL_SIZE_M - camEast;
        const dN = (cz + 0.5) * CELL_SIZE_M - camNorth;
        visible.push({ data, distSq: dE * dE + dN * dN });
      }
    }
    visible.sort((a, b) => a.distSq - b.distSq);

    let count = 0;
    for (const v of visible) {
      const d = v.data;
      for (let i = 0; i < d.length && count < this.maxInstances; i += FLOATS_PER_TUFT) {
        this.dummy.position.set(d[i]!, d[i + 1]!, -d[i + 2]!);
        this.dummy.rotation.set(0, d[i + 3]!, 0);
        this.dummy.scale.set(d[i + 4]!, d[i + 5]!, d[i + 4]!);
        this.dummy.updateMatrix();
        this.mesh.setMatrixAt(count, this.dummy.matrix);
        this.tmpColor.setRGB(d[i + 6]!, d[i + 7]!, d[i + 8]!);
        this.mesh.setColorAt(count, this.tmpColor);
        count++;
      }
      if (count >= this.maxInstances) break;
    }

    this.mesh.count = count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
