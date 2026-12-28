// Shared spatial chunk manifest loader, camera-distance streamer, and geometry disposer
// for shoreline buildings, ground surfaces, and roads.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { TerrainDraper } from '../terrain/TerrainDraper';

interface ChunkCoordMeta {
  key: string;
  lat: number;
  lon: number;
}

interface LoadedChunkEntry<TParsed> {
  key: string;
  east: number;
  north: number;
  parsed: TParsed | null;
  loaded: boolean;
  object: THREE.Object3D | null;
}

interface ShorelineChunkStreamerOptions<TParsed> {
  groupName: string;
  filePrefix: string;
  meshPrefix: string;
  loadRadiusM: number;
  unloadRadiusM: number;
  retainParsed: boolean;
  materials: readonly THREE.Material[];
  parseChunk: (buf: ArrayBuffer) => TParsed;
  buildObject: (parsed: TParsed, geo: Geo, draper: TerrainDraper | null) => THREE.Object3D | null;
}

const MAX_CONCURRENT = 6;
const RECHECK_DIST_M = 250;

function disposeObjectGeometries(obj: THREE.Object3D): void {
  obj.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
  });
}

export class ShorelineChunkStreamer<TParsed> {
  readonly group = new THREE.Group();

  private loadGen = 0;
  private baseUrl: string | null = null;
  private geo: Geo | null = null;
  private draper: TerrainDraper | null = null;
  private entries: LoadedChunkEntry<TParsed>[] = [];
  private readonly inFlight = new Set<string>();
  private readonly pendingRebuilds = new Set<string>();
  private lastCheckX = Number.NaN;
  private lastCheckZ = Number.NaN;
  private lastCamX = Number.NaN;
  private lastCamZ = Number.NaN;
  private revision = 0;

  constructor(private readonly opts: ShorelineChunkStreamerOptions<TParsed>) {
    this.group.name = opts.groupName;
  }

  getLoadedRevision(): number {
    return this.revision;
  }

  getLoadedParsedChunks(): ReadonlyArray<{ key: string; east: number; north: number; parsed: TParsed }> {
    if (!this.opts.retainParsed) return [];
    const out: Array<{ key: string; east: number; north: number; parsed: TParsed }> = [];
    for (const entry of this.entries) {
      if (entry.loaded && entry.parsed !== null) {
        out.push({ key: entry.key, east: entry.east, north: entry.north, parsed: entry.parsed });
      }
    }
    return out;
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
        return res.json() as Promise<{ chunks: ChunkCoordMeta[] }>;
      })
      .then((manifest) => {
        if (gen !== this.loadGen) return;
        this.entries = manifest.chunks.map((meta) => {
          const [east, north] = geo.toLocal({ lat: meta.lat, lon: meta.lon });
          return { key: meta.key, east, north, parsed: null, loaded: false, object: null };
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
    if (!this.geo || !this.opts.retainParsed) return;
    for (const entry of this.entries) {
      if (entry.loaded && entry.parsed !== null) {
        this.pendingRebuilds.add(entry.key);
      }
    }
  }

  private buildEntryObject(entry: LoadedChunkEntry<TParsed>): void {
    if (!this.geo || !entry.parsed) return;
    if (entry.object) {
      this.group.remove(entry.object);
      disposeObjectGeometries(entry.object);
      entry.object = null;
    }
    const obj = this.opts.buildObject(entry.parsed, this.geo, this.draper);
    if (obj) {
      entry.object = obj;
      obj.name = `${this.opts.meshPrefix}-${entry.key}`;
      this.group.add(obj);
    }
    if (!this.opts.retainParsed) {
      entry.parsed = null;
    }
  }

  private drainPendingBuilds(camEast: number, camNorth: number): void {
    if (this.pendingRebuilds.size === 0 || !this.geo) return;
    const candidates: Array<{ entry: LoadedChunkEntry<TParsed>; dist: number }> = [];
    const seen = new Set<string>();
    for (const entry of this.entries) {
      if (!this.pendingRebuilds.has(entry.key)) continue;
      seen.add(entry.key);
      if (!entry.loaded || entry.parsed === null) {
        this.pendingRebuilds.delete(entry.key);
        continue;
      }
      candidates.push({ entry, dist: Math.hypot(entry.east - camEast, entry.north - camNorth) });
    }
    for (const key of this.pendingRebuilds) {
      if (!seen.has(key)) this.pendingRebuilds.delete(key);
    }
    if (candidates.length === 0) return;
    candidates.sort((a, b) => a.dist - b.dist);
    const t0 = performance.now();
    const limit = Math.min(2, candidates.length);
    for (let i = 0; i < limit; i++) {
      if (i > 0 && performance.now() - t0 >= 3.2) break;
      const entry = candidates[i]!.entry;
      this.pendingRebuilds.delete(entry.key);
      this.buildEntryObject(entry);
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

    this.drainPendingBuilds(camX, -camZ);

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

    const toLoad: Array<{ entry: LoadedChunkEntry<TParsed>; dist: number }> = [];
    for (const entry of this.entries) {
      const dist = Math.hypot(entry.east - camEast, entry.north - camNorth);
      if (dist > this.opts.unloadRadiusM) {
        const hadEntry = entry.loaded || entry.object !== null || entry.parsed !== null;
        if (entry.object) {
          this.group.remove(entry.object);
          disposeObjectGeometries(entry.object);
          entry.object = null;
        }
        entry.parsed = null;
        entry.loaded = false;
        this.pendingRebuilds.delete(entry.key);
        if (hadEntry) this.revision++;
        continue;
      }
      if (dist <= this.opts.loadRadiusM && !entry.loaded && !this.inFlight.has(entry.key)) {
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
      const key = entry.key;
      this.inFlight.add(key);
      void fetch(`${baseUrl}/${this.opts.filePrefix}_${key}.bin`)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (gen !== this.loadGen) return;
          const parsed = this.opts.parseChunk(buf);
          entry.loaded = true;
          entry.parsed = parsed;
          this.pendingRebuilds.add(key);
          this.revision++;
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
    this.pendingRebuilds.clear();
    for (const entry of this.entries) {
      if (entry.object) {
        this.group.remove(entry.object);
        disposeObjectGeometries(entry.object);
        entry.object = null;
      }
      entry.parsed = null;
      entry.loaded = false;
    }
    this.group.clear();
    this.revision++;
  }

  dispose(): void {
    this.loadGen++;
    this.clearMeshes();
    this.entries = [];
    this.inFlight.clear();
    for (const mat of this.opts.materials) {
      mat.dispose();
    }
  }
}
