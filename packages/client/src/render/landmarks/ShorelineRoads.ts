// Streams and renders merged vertex-colored shoreline roads extracted from Overture Maps.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { TerrainDraper } from '../terrain/TerrainDraper';

export const ROAD_CHUNK_MAGIC = 0x53524f44; // "SROD"

export interface RoadChunkMeta {
  key: string;
  lat: number;
  lon: number;
  count: number;
  bytes: number;
}

export interface RoadManifest {
  lake: string;
  version: number;
  source: string;
  chunkLatDeg: number;
  chunkLonDeg: number;
  minLat: number;
  minLon: number;
  totalRoads: number;
  chunks: RoadChunkMeta[];
}

export interface ParsedRoad {
  tier: number;
  verts: [number, number, number][];
}

export interface ParsedRoadChunk {
  count: number;
  centerLat: number;
  centerLon: number;
  roads: ParsedRoad[];
}

interface RoadTierStyle {
  halfW: number;
  yLift: number;
  r: number;
  g: number;
  b: number;
  stripe: { r: number; g: number; b: number; halfW: number } | null;
}

const ROAD_TIER_SPECS: readonly {
  halfW: number;
  yLift: number;
  colorHex: string;
  stripeHex: string | null;
  halfStripe: number;
}[] = [
  { halfW: 7.0, yLift: 0.26, colorHex: '#363b42', stripeHex: '#c8aa4e', halfStripe: 0.28 },
  { halfW: 5.5, yLift: 0.22, colorHex: '#3e444b', stripeHex: '#c2a44c', halfStripe: 0.22 },
  { halfW: 4.5, yLift: 0.19, colorHex: '#464c54', stripeHex: null, halfStripe: 0 },
  { halfW: 3.75, yLift: 0.16, colorHex: '#50565e', stripeHex: null, halfStripe: 0 },
  { halfW: 2.8, yLift: 0.13, colorHex: '#60656d', stripeHex: null, halfStripe: 0 },
];

const ROAD_STYLES: readonly RoadTierStyle[] = ROAD_TIER_SPECS.map((spec) => {
  const c = new THREE.Color(spec.colorHex);
  const s = spec.stripeHex ? new THREE.Color(spec.stripeHex) : null;
  return {
    halfW: spec.halfW,
    yLift: spec.yLift,
    r: c.r,
    g: c.g,
    b: c.b,
    stripe: s ? { r: s.r, g: s.g, b: s.b, halfW: spec.halfStripe } : null,
  };
});

export function parseRoadChunk(buf: ArrayBuffer): ParsedRoadChunk {
  if (buf.byteLength < 16) {
    throw new Error(`Invalid road chunk size: ${buf.byteLength}`);
  }
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== ROAD_CHUNK_MAGIC) {
    throw new Error(`Invalid road chunk magic: 0x${magic.toString(16)}`);
  }
  const count = view.getUint32(4, true);
  const centerLat = view.getFloat32(8, true);
  const centerLon = view.getFloat32(12, true);

  const roads: ParsedRoad[] = [];
  let offset = 16;
  for (let i = 0; i < count; i++) {
    if (offset + 2 > buf.byteLength) break;
    const tier = view.getUint8(offset);
    const numVerts = view.getUint8(offset + 1);
    offset += 2;

    const verts: [number, number, number][] = [];
    for (let v = 0; v < numVerts; v++) {
      if (offset + 6 > buf.byteLength) break;
      const e = view.getInt16(offset, true) * 0.1;
      const n = view.getInt16(offset + 2, true) * 0.1;
      const y = view.getInt16(offset + 4, true) * 0.1;
      verts.push([e, n, y]);
      offset += 6;
    }
    if (verts.length >= 2) {
      roads.push({ tier, verts });
    }
  }

  return { count, centerLat, centerLon, roads };
}

function computeMiterPerps(verts: readonly [number, number, number][]): [number, number][] {
  const segPerps: [number, number][] = [];
  for (let i = 0; i < verts.length - 1; i++) {
    const [e0, n0] = verts[i]!;
    const [e1, n1] = verts[i + 1]!;
    const de = e1 - e0;
    const dn = n1 - n0;
    const len = Math.hypot(de, dn);
    if (len < 1e-4) {
      segPerps.push(segPerps.length > 0 ? segPerps[segPerps.length - 1]! : [1, 0]);
    } else {
      segPerps.push([dn / len, -de / len]);
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < verts.length; i++) {
    if (i === 0) {
      out.push(segPerps[0]!);
    } else if (i === verts.length - 1) {
      out.push(segPerps[segPerps.length - 1]!);
    } else {
      const [ae, an] = segPerps[i - 1]!;
      const [be, bn] = segPerps[i]!;
      const sx = ae + be;
      const sn = an + bn;
      const sLen = Math.hypot(sx, sn);
      if (sLen < 1e-4) {
        out.push([be, bn]);
      } else {
        const ux = sx / sLen;
        const un = sn / sLen;
        const dot = ux * be + un * bn;
        const miter = dot > 0.2 ? Math.min(1.4, 1 / dot) : 1.0;
        out.push([ux * miter, un * miter]);
      }
    }
  }
  return out;
}

function appendRibbon(
  verts: readonly [number, number, number][],
  perps: readonly [number, number][],
  halfW: number,
  yOffset: number,
  r: number,
  g: number,
  b: number,
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
): void {
  const base = pos.length / 3;
  for (let i = 0; i < verts.length; i++) {
    const [e, n, baseY] = verts[i]!;
    const [rx, rn] = perps[i]!;
    const y = baseY + yOffset;
    pos.push(
      e - rx * halfW, y, -(n - rn * halfW),
      e + rx * halfW, y, -(n + rn * halfW),
    );
    norm.push(0, 1, 0, 0, 1, 0);
    col.push(r, g, b, r, g, b);
  }
  for (let i = 0; i < verts.length - 1; i++) {
    const b0 = base + i * 2;
    const b1 = base + (i + 1) * 2;
    idx.push(b0, b0 + 1, b1 + 1, b0, b1 + 1, b1);
  }
}

function appendDrapedRibbon(
  verts: readonly [number, number, number][],
  perps: readonly [number, number][],
  halfW: number,
  yOffset: number,
  r: number,
  g: number,
  b: number,
  chunkEast: number,
  chunkNorth: number,
  draper: TerrainDraper,
  pos: number[],
  col: number[],
  idx: number[],
): void {
  const emitTri = (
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
    const vBase = pos.length / 3;
    pos.push(ae, ay, -an, be, by, -bn, ce, cy, -cn);
    col.push(r, g, b, r, g, b, r, g, b);
    idx.push(vBase, vBase + 1, vBase + 2);
  };

  for (let i = 0; i < verts.length - 1; i++) {
    const [e0, n0, y0] = verts[i]!;
    const [e1, n1, y1] = verts[i + 1]!;
    const [rx0, rn0] = perps[i]!;
    const [rx1, rn1] = perps[i + 1]!;

    const l0e = chunkEast + e0 - rx0 * halfW;
    const l0n = chunkNorth + n0 - rn0 * halfW;
    const r0e = chunkEast + e0 + rx0 * halfW;
    const r0n = chunkNorth + n0 + rn0 * halfW;
    const l1e = chunkEast + e1 - rx1 * halfW;
    const l1n = chunkNorth + n1 - rn1 * halfW;
    const r1e = chunkEast + e1 + rx1 * halfW;
    const r1n = chunkNorth + n1 + rn1 * halfW;

    draper.drapeTriangle(l0e, l0n, y0, r0e, r0n, y0, r1e, r1n, y1, yOffset, chunkEast, chunkNorth, emitTri);
    draper.drapeTriangle(l0e, l0n, y0, r1e, r1n, y1, l1e, l1n, y1, yOffset, chunkEast, chunkNorth, emitTri);
  }
}

export function buildRoadChunkMesh(
  chunk: ParsedRoadChunk,
  geo: Geo,
  material: THREE.Material,
  draper?: TerrainDraper | null,
): THREE.Mesh | null {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });

  for (const road of chunk.roads) {
    if (road.verts.length < 2) continue;
    const style = ROAD_STYLES[road.tier] ?? ROAD_STYLES[ROAD_STYLES.length - 1]!;
    const perps = computeMiterPerps(road.verts);

    if (draper) {
      appendDrapedRibbon(
        road.verts,
        perps,
        style.halfW,
        style.yLift,
        style.r,
        style.g,
        style.b,
        chunkEast,
        chunkNorth,
        draper,
        pos,
        col,
        idx,
      );
      if (style.stripe) {
        appendDrapedRibbon(
          road.verts,
          perps,
          style.stripe.halfW,
          style.yLift + 0.03,
          style.stripe.r,
          style.stripe.g,
          style.stripe.b,
          chunkEast,
          chunkNorth,
          draper,
          pos,
          col,
          idx,
        );
      }
      continue;
    }

    appendRibbon(
      road.verts,
      perps,
      style.halfW,
      style.yLift,
      style.r,
      style.g,
      style.b,
      pos,
      norm,
      col,
      idx,
    );

    if (style.stripe) {
      appendRibbon(
        road.verts,
        perps,
        style.stripe.halfW,
        style.yLift + 0.03,
        style.stripe.r,
        style.stripe.g,
        style.stripe.b,
        pos,
        norm,
        col,
        idx,
      );
    }
  }

  if (pos.length === 0 || idx.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  if (draper) {
    geom.computeVertexNormals();
  } else {
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  }
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, material);
  mesh.position.set(chunkEast, 0, -chunkNorth);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

interface LoadedRoadChunk {
  meta: RoadChunkMeta;
  east: number;
  north: number;
  parsed: ParsedRoadChunk | null;
  mesh: THREE.Mesh | null;
}

const LOAD_RADIUS_M = 9_000;
const UNLOAD_RADIUS_M = 12_000;
const MAX_CONCURRENT = 6;
const RECHECK_DIST_M = 250;

export class ShorelineRoadStreamer {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  private loadGen = 0;
  private baseUrl: string | null = null;
  private geo: Geo | null = null;
  private draper: TerrainDraper | null = null;
  private entries: LoadedRoadChunk[] = [];
  private readonly inFlight = new Set<string>();
  private lastCheckX = Number.NaN;
  private lastCheckZ = Number.NaN;
  private lastCamX = Number.NaN;
  private lastCamZ = Number.NaN;

  constructor() {
    this.group.name = 'shoreline-roads';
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
        return res.json() as Promise<RoadManifest>;
      })
      .then((manifest) => {
        if (gen !== this.loadGen) return;
        this.entries = manifest.chunks.map((meta) => {
          const [east, north] = geo.toLocal({ lat: meta.lat, lon: meta.lon });
          return { meta, east, north, parsed: null, mesh: null };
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
      if (entry.mesh) {
        this.group.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        entry.mesh = null;
      }
      const mesh = buildRoadChunkMesh(entry.parsed, this.geo, this.material, draper);
      if (mesh) {
        entry.mesh = mesh;
        mesh.name = `roads-${entry.meta.key}`;
        this.group.add(mesh);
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

  private refresh(camX: number, camZ: number): void {
    this.lastCheckX = camX;
    this.lastCheckZ = camZ;
    const camEast = camX;
    const camNorth = -camZ;

    const toLoad: Array<{ entry: LoadedRoadChunk; dist: number }> = [];
    for (const entry of this.entries) {
      const dist = Math.hypot(entry.east - camEast, entry.north - camNorth);
      if (dist > UNLOAD_RADIUS_M) {
        if (entry.mesh) {
          this.group.remove(entry.mesh);
          entry.mesh.geometry.dispose();
          entry.mesh = null;
        }
        entry.parsed = null;
        continue;
      }
      if (dist <= LOAD_RADIUS_M && !entry.mesh && !entry.parsed && !this.inFlight.has(entry.meta.key)) {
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
      void fetch(`${baseUrl}/r_${key}.bin`)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (gen !== this.loadGen) return;
          const parsed = parseRoadChunk(buf);
          entry.parsed = parsed;
          const mesh = buildRoadChunkMesh(parsed, geo, this.material, this.draper);
          if (mesh) {
            entry.mesh = mesh;
            mesh.name = `roads-${key}`;
            this.group.add(mesh);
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
      if (entry.mesh) {
        this.group.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        entry.mesh = null;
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
    this.material.dispose();
  }
}
