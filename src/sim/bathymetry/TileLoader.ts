// Streams quantized int16 bathymetry tiles from public/data/bathymetry on demand.

import { clamp } from '../core/math';
import { DepthField, type BathymetryManifest } from './DepthField';

export class TileLoader {
  private field: DepthField | null = null;
  private readonly pending = new Set<number>();
  onTilesLoaded?: () => void;

  constructor(private readonly baseUrl: string) {}

  async init(centerLat?: number, centerLon?: number, radiusDeg = 0.28): Promise<DepthField> {
    const res = await fetch(`${this.baseUrl}/manifest.json`);
    if (!res.ok) throw new Error(`Failed to load bathymetry manifest: ${res.status}`);
    const manifest = (await res.json()) as BathymetryManifest;
    const df = new DepthField(manifest);
    this.field = df;

    if (manifest.tileRows * manifest.tileCols <= 16) {
      await this.loadAll();
    } else if (centerLat !== undefined && centerLon !== undefined) {
      await this.loadAround(centerLat, centerLon, radiusDeg);
    }
    return df;
  }

  get depthField(): DepthField | null {
    return this.field;
  }

  /** Fire-and-forget prefetch of tiles overlapping [lat ± radiusDeg, lon ± lonRadius]. */
  ensureAround(lat: number, lon: number, radiusDeg = 0.28): void {
    void this.loadAround(lat, lon, radiusDeg)
      .then((n) => {
        if (n > 0) this.onTilesLoaded?.();
      })
      .catch((err) => console.warn('[tile loader]', err));
  }

  private async loadAll(): Promise<void> {
    if (!this.field) return;
    const m = this.field.manifest;
    const jobs: Promise<boolean>[] = [];
    for (let tr = 0; tr < m.tileRows; tr++) {
      for (let tc = 0; tc < m.tileCols; tc++) {
        jobs.push(this.fetchTile(tr, tc));
      }
    }
    await Promise.all(jobs);
  }

  async loadAround(lat: number, lon: number, radiusDeg = 0.28): Promise<number> {
    if (!this.field) return 0;
    const m = this.field.manifest;
    const lonRadius = radiusDeg / Math.max(Math.cos((lat * Math.PI) / 180), 0.3);
    const rMin = clamp(Math.floor((m.ulLat - (lat + radiusDeg)) / m.dLat), 0, m.rows - 1);
    const rMax = clamp(Math.floor((m.ulLat - (lat - radiusDeg)) / m.dLat), 0, m.rows - 1);
    const cMin = clamp(Math.floor((lon - lonRadius - m.ulLon) / m.dLon), 0, m.cols - 1);
    const cMax = clamp(Math.floor((lon + lonRadius - m.ulLon) / m.dLon), 0, m.cols - 1);

    const tr0 = Math.floor(rMin / m.tileSize);
    const tr1 = Math.floor(rMax / m.tileSize);
    const tc0 = Math.floor(cMin / m.tileSize);
    const tc1 = Math.floor(cMax / m.tileSize);

    const jobs: Promise<boolean>[] = [];
    for (let tr = tr0; tr <= tr1; tr++) {
      for (let tc = tc0; tc <= tc1; tc++) {
        jobs.push(this.fetchTile(tr, tc));
      }
    }
    const results = await Promise.all(jobs);
    return results.filter(Boolean).length;
  }

  private async fetchTile(tr: number, tc: number): Promise<boolean> {
    const df = this.field;
    if (!df) return false;
    const key = df.tileKey(tr, tc);
    if (df.isTileOmitted(tr, tc) || df.hasTile(tr, tc) || this.pending.has(key)) return false;
    this.pending.add(key);
    try {
      const res = await fetch(`${this.baseUrl}/t_${tr}_${tc}.bin`);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading tile (${tr},${tc})`);
      const buf = await res.arrayBuffer();
      df.setTile(tr, tc, new Int16Array(buf));
      return true;
    } finally {
      this.pending.delete(key);
    }
  }
}
