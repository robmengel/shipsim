// Streams and renders merged vertex-colored shoreline buildings extracted from Overture Maps.

import * as THREE from 'three';
import type { Geo, LakeId } from '../../sim/world/Geo';

export const BUILDING_CHUNK_MAGIC = 0x53424c44; // "SBLD"

export interface BuildingChunkMeta {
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

export interface ParsedBuilding {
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

function signedArea2(verts: readonly [number, number][]): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i++) {
    const [x0, y0] = verts[i]!;
    const [x1, y1] = verts[(i + 1) % verts.length]!;
    area2 += x0 * y1 - x1 * y0;
  }
  return area2;
}

export function buildBuildingChunkMesh(
  chunk: ParsedBuildingChunk,
  geo: Geo,
  material: THREE.Material,
): THREE.Mesh | null {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (const b of chunk.buildings) {
    if (b.verts.length < 3 || b.height <= 0.1) continue;
    const verts = signedArea2(b.verts) >= 0 ? b.verts : [...b.verts].reverse();
    const palette = STYLE_RGB[b.style % STYLE_RGB.length] ?? STYLE_RGB[0]!;

    const y0 = b.baseY - 4.5;
    const y1 = b.baseY + b.height;

    // Extruded walls with outward normals and vertical AO tint
    for (let i = 0; i < verts.length; i++) {
      const [e0, n0] = verts[i]!;
      const [e1, n1] = verts[(i + 1) % verts.length]!;
      const de = e1 - e0;
      const dn = n1 - n0;
      const len = Math.hypot(de, dn);
      if (len < 0.1) continue;

      const nx = dn / len;
      const nz = de / len;
      const dirShade = 1.0 + 0.04 * nx;
      const botTint = 0.84 * dirShade;
      const topTint = 1.04 * dirShade;

      const vBase = pos.length / 3;
      pos.push(
        e0, y0, -n0,
        e1, y0, -n1,
        e1, y1, -n1,
        e0, y1, -n0,
      );
      norm.push(
        nx, 0, nz,
        nx, 0, nz,
        nx, 0, nz,
        nx, 0, nz,
      );
      col.push(
        palette.wr * botTint, palette.wg * botTint, palette.wb * botTint,
        palette.wr * botTint, palette.wg * botTint, palette.wb * botTint,
        palette.wr * topTint, palette.wg * topTint, palette.wb * topTint,
        palette.wr * topTint, palette.wg * topTint, palette.wb * topTint,
      );
      idx.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
    }

    // Flat roof polygon triangulated in (east, north)
    const contour = verts.map(([e, n]) => new THREE.Vector2(e, n));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    if (faces.length > 0) {
      const rBase = pos.length / 3;
      for (const p of contour) {
        pos.push(p.x, y1, -p.y);
        norm.push(0, 1, 0);
        col.push(palette.rr, palette.rg, palette.rb);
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
          idx.push(rBase + i0, rBase + i1, rBase + i2);
        } else {
          idx.push(rBase + i0, rBase + i2, rBase + i1);
        }
      }
    }
  }

  if (pos.length === 0 || idx.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, material);
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });
  mesh.position.set(chunkEast, 0, -chunkNorth);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

interface LoadedChunk {
  meta: BuildingChunkMeta;
  east: number;
  north: number;
  mesh: THREE.Mesh | null;
}

const LOAD_RADIUS_M = 7_500;
const UNLOAD_RADIUS_M = 10_500;
const MAX_CONCURRENT = 6;
const RECHECK_DIST_M = 250;

export class ShorelineBuildingStreamer {
  readonly group = new THREE.Group();
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.08,
  });

  private loadGen = 0;
  private baseUrl: string | null = null;
  private geo: Geo | null = null;
  private entries: LoadedChunk[] = [];
  private readonly inFlight = new Set<string>();
  private lastCheckX = Number.NaN;
  private lastCheckZ = Number.NaN;
  private lastCamX = Number.NaN;
  private lastCamZ = Number.NaN;

  constructor() {
    this.group.name = 'shoreline-buildings';
  }

  setLake(_lake: LakeId, geo: Geo, baseUrl: string | null): void {
    const gen = ++this.loadGen;
    this.clearMeshes();
    this.entries = [];
    this.inFlight.clear();
    this.geo = geo;
    this.baseUrl = baseUrl;
    this.lastCheckX = Number.NaN;
    this.lastCheckZ = Number.NaN;

    if (!baseUrl) return;

    void fetch(`${baseUrl}/manifest.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<BuildingManifest>;
      })
      .then((manifest) => {
        if (gen !== this.loadGen) return;
        this.entries = manifest.chunks.map((meta) => {
          const [east, north] = geo.toLocal({ lat: meta.lat, lon: meta.lon });
          return { meta, east, north, mesh: null };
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

    const toLoad: Array<{ entry: LoadedChunk; dist: number }> = [];
    for (const entry of this.entries) {
      const dist = Math.hypot(entry.east - camEast, entry.north - camNorth);
      if (dist > UNLOAD_RADIUS_M) {
        if (entry.mesh) {
          this.group.remove(entry.mesh);
          entry.mesh.geometry.dispose();
          entry.mesh = null;
        }
        continue;
      }
      if (dist <= LOAD_RADIUS_M && !entry.mesh && !this.inFlight.has(entry.meta.key)) {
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
      void fetch(`${baseUrl}/c_${key}.bin`)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (gen !== this.loadGen) return;
          const parsed = parseBuildingChunk(buf);
          const mesh = buildBuildingChunkMesh(parsed, geo, this.material);
          if (mesh) {
            entry.mesh = mesh;
            mesh.name = `buildings-${key}`;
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
