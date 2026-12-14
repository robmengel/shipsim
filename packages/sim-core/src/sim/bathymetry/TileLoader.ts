// Streams quantized int16 bathymetry tiles on demand via an injected BathymetrySource.

import { clamp } from '../core/math';
import type { BathymetrySource } from './BathymetrySource';
import { DepthField, type BathymetryInsetManifest } from './DepthField';

export class TileLoader {
  private field: DepthField | null = null;
  private readonly pending = new Set<number>();
  private readonly pendingInsets = new Set<string>();
  onTilesLoaded?: () => void;
  onLoadError?: (err: unknown) => void;

  constructor(private readonly source: BathymetrySource) {}

  async init(centerLat?: number, centerLon?: number, radiusDeg = 0.28): Promise<DepthField> {
    const manifest = await this.source.loadManifest();
    const df = new DepthField(manifest);
    this.field = df;

    if (manifest.tileRows * manifest.tileCols <= 16) {
      await this.loadAll();
    } else {
      const lat = centerLat ?? manifest.ulLat - ((manifest.rows - 1) * manifest.dLat) / 2;
      const lon = centerLon ?? manifest.ulLon + ((manifest.cols - 1) * manifest.dLon) / 2;
      await this.loadAround(lat, lon, radiusDeg);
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
      .catch((err) => this.onLoadError?.(err));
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
    for (const inset of m.insets ?? []) {
      jobs.push(this.fetchInset(inset));
    }
    await Promise.all(jobs);
  }

  async loadAround(lat: number, lon: number, radiusDeg = 0.28): Promise<number> {
    const df = this.field;
    if (!df) return 0;
    const m = df.manifest;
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
        const key = df.tileKey(tr, tc);
        if (!df.isTileOmitted(tr, tc) && !df.hasTile(tr, tc) && !this.pending.has(key)) {
          jobs.push(this.fetchTile(tr, tc));
        }
      }
    }
    const minLat = lat - radiusDeg;
    const maxLat = lat + radiusDeg;
    const minLon = lon - lonRadius;
    const maxLon = lon + lonRadius;
    for (const inset of m.insets ?? []) {
      if (df.hasInset(inset.id) || this.pendingInsets.has(inset.id)) continue;
      const inMinLat = inset.ulLat - (inset.rows - 1) * inset.dLat;
      const inMaxLon = inset.ulLon + (inset.cols - 1) * inset.dLon;
      if (maxLat >= inMinLat && minLat <= inset.ulLat && maxLon >= inset.ulLon && minLon <= inMaxLon) {
        jobs.push(this.fetchInset(inset));
      }
    }
    if (jobs.length === 0) return 0;
    const results = await Promise.all(jobs);
    return results.filter(Boolean).length;
  }

  private async fetchInset(inset: BathymetryInsetManifest): Promise<boolean> {
    const df = this.field;
    if (!df) return false;
    if (df.hasInset(inset.id) || this.pendingInsets.has(inset.id)) return false;
    this.pendingInsets.add(inset.id);
    try {
      const data = await this.source.loadInset(inset);
      df.setInset(inset, data);
      return true;
    } finally {
      this.pendingInsets.delete(inset.id);
    }
  }

  private async fetchTile(tr: number, tc: number): Promise<boolean> {
    const df = this.field;
    if (!df) return false;
    const key = df.tileKey(tr, tc);
    if (df.isTileOmitted(tr, tc) || df.hasTile(tr, tc) || this.pending.has(key)) return false;
    this.pending.add(key);
    try {
      const data = await this.source.loadTile(tr, tc);
      df.setTile(tr, tc, data);
      return true;
    } finally {
      this.pending.delete(key);
    }
  }
}
