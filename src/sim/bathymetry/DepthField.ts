// Bilinear elevation/depth sampling over quantized bathymetry tiles.
// Pure TypeScript (no DOM/fetch) so both the sim worker and Node unit tests can use it.

import type { Geo } from '../world/Geo';

export interface BathymetryInsetManifest {
  id: string;
  file: string;
  ulLat: number;
  ulLon: number;
  dLat: number;
  dLon: number;
  rows: number;
  cols: number;
  elevationScale: number;
  nodata: number;
}

export interface BathymetryManifest {
  lake: string;
  datum: string;
  ulLat: number;
  ulLon: number;
  dLat: number;
  dLon: number;
  rows: number;
  cols: number;
  tileSize: number;
  tileRows: number;
  tileCols: number;
  elevationScale: number;
  nodata: number;
  minElevation: number;
  maxElevation: number;
  tileMask?: string;
  omittedElevation?: number;
  insets?: BathymetryInsetManifest[];
}

export interface GridBounds {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export class DepthField {
  private readonly tiles = new Map<number, Int16Array>();
  private readonly insets = new Map<string, { meta: BathymetryInsetManifest; data: Int16Array }>();
  /** Water level offset above (+) or below (-) chart datum in meters. */
  waterLevel = 0;

  constructor(readonly manifest: BathymetryManifest) {}

  setInset(meta: BathymetryInsetManifest, data: Int16Array): void {
    this.insets.set(meta.id, { meta, data });
  }

  hasInset(id: string): boolean {
    return this.insets.has(id);
  }

  get loadedInsetCount(): number {
    return this.insets.size;
  }

  hasInsetAt(lat: number, lon: number): boolean {
    for (const { meta } of this.insets.values()) {
      const minLat = meta.ulLat - (meta.rows - 1) * meta.dLat;
      const maxLon = meta.ulLon + (meta.cols - 1) * meta.dLon;
      if (lat >= minLat && lat <= meta.ulLat && lon >= meta.ulLon && lon <= maxLon) return true;
    }
    return false;
  }

  tileKey(tr: number, tc: number): number {
    return tr * this.manifest.tileCols + tc;
  }

  isTileOmitted(tr: number, tc: number): boolean {
    return this.manifest.tileMask?.[this.tileKey(tr, tc)] === '0';
  }

  isWindowed(maxCells = 700_000): boolean {
    return this.manifest.rows * this.manifest.cols > maxCells;
  }

  getWindowBounds(centerLat: number, centerLon: number, radiusDeg = 0.28, maxCells = 700_000): GridBounds {
    const m = this.manifest;
    if (!this.isWindowed(maxCells)) {
      return { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    }
    const lonRadius = radiusDeg / Math.max(Math.cos((centerLat * Math.PI) / 180), 0.3);
    const r0 = Math.max(0, Math.min(m.rows - 1, Math.floor((m.ulLat - (centerLat + radiusDeg)) / m.dLat)));
    const r1 = Math.max(r0, Math.min(m.rows - 1, Math.ceil((m.ulLat - (centerLat - radiusDeg)) / m.dLat)));
    const c0 = Math.max(0, Math.min(m.cols - 1, Math.floor((centerLon - lonRadius - m.ulLon) / m.dLon)));
    const c1 = Math.max(c0, Math.min(m.cols - 1, Math.ceil((centerLon + lonRadius - m.ulLon) / m.dLon)));
    return { r0, r1, c0, c1 };
  }

  tileDims(tr: number, tc: number): [rows: number, cols: number] {
    const m = this.manifest;
    const rows = Math.max(0, Math.min(m.tileSize, m.rows - tr * m.tileSize));
    const cols = Math.max(0, Math.min(m.tileSize, m.cols - tc * m.tileSize));
    return [rows, cols];
  }

  setTile(tr: number, tc: number, data: Int16Array): void {
    this.tiles.set(this.tileKey(tr, tc), data);
  }

  hasTile(tr: number, tc: number): boolean {
    return this.tiles.has(this.tileKey(tr, tc));
  }

  get loadedTileCount(): number {
    return this.tiles.size;
  }

  /** Elevation relative to chart datum (m; negative = underwater). */
  sampleGrid(rowIdx: number, colIdx: number): number | null {
    const m = this.manifest;
    if (rowIdx < 0 || rowIdx >= m.rows || colIdx < 0 || colIdx >= m.cols) return null;
    const tr = Math.floor(rowIdx / m.tileSize);
    const tc = Math.floor(colIdx / m.tileSize);
    if (this.isTileOmitted(tr, tc)) return m.omittedElevation ?? 15;
    const tile = this.tiles.get(this.tileKey(tr, tc));
    if (!tile) return null;
    const [, tileCols] = this.tileDims(tr, tc);
    const lr = rowIdx - tr * m.tileSize;
    const lc = colIdx - tc * m.tileSize;
    const raw = tile[lr * tileCols + lc];
    if (raw === undefined || raw === m.nodata) return null;
    return raw * m.elevationScale;
  }

  private sampleInsetElevation(
    meta: BathymetryInsetManifest,
    data: Int16Array,
    lat: number,
    lon: number,
  ): { z: number; blend: number } | null {
    const fr = (meta.ulLat - lat) / meta.dLat;
    const fc = (lon - meta.ulLon) / meta.dLon;
    if (fr < 0 || fr > meta.rows - 1 || fc < 0 || fc > meta.cols - 1) return null;

    const r0 = Math.floor(fr);
    const c0 = Math.floor(fc);
    const r1 = Math.min(r0 + 1, meta.rows - 1);
    const c1 = Math.min(c0 + 1, meta.cols - 1);
    const wr = fr - r0;
    const wc = fc - c0;

    const raw00 = data[r0 * meta.cols + c0];
    const raw01 = data[r0 * meta.cols + c1];
    const raw10 = data[r1 * meta.cols + c0];
    const raw11 = data[r1 * meta.cols + c1];
    if (
      raw00 === undefined ||
      raw01 === undefined ||
      raw10 === undefined ||
      raw11 === undefined ||
      raw00 === meta.nodata ||
      raw01 === meta.nodata ||
      raw10 === meta.nodata ||
      raw11 === meta.nodata
    ) {
      return null;
    }

    const s = meta.elevationScale;
    const top = (raw00 + (raw01 - raw00) * wc) * s;
    const bot = (raw10 + (raw11 - raw10) * wc) * s;
    const z = top + (bot - top) * wr;
    const edgeDist = Math.min(fr, meta.rows - 1 - fr, fc, meta.cols - 1 - fc);
    const blend = Math.max(0, Math.min(1, edgeDist / 2));
    return { z, blend };
  }

  /** Bilinearly interpolated elevation (m; negative = underwater, >= 0 = land). */
  sampleElevation(lat: number, lon: number): number | null {
    let insetHit: { z: number; blend: number } | null = null;
    for (const entry of this.insets.values()) {
      const hit = this.sampleInsetElevation(entry.meta, entry.data, lat, lon);
      if (hit) {
        if (hit.blend >= 0.999) return hit.z;
        insetHit = hit;
        break;
      }
    }

    const m = this.manifest;
    const fr = (m.ulLat - lat) / m.dLat;
    const fc = (lon - m.ulLon) / m.dLon;
    if (fr < 0 || fr > m.rows - 1 || fc < 0 || fc > m.cols - 1) {
      return insetHit ? insetHit.z : null;
    }

    const r0 = Math.floor(fr);
    const c0 = Math.floor(fc);
    const r1 = Math.min(r0 + 1, m.rows - 1);
    const c1 = Math.min(c0 + 1, m.cols - 1);
    const wr = fr - r0;
    const wc = fc - c0;

    const z00 = this.sampleGrid(r0, c0);
    const z01 = this.sampleGrid(r0, c1);
    const z10 = this.sampleGrid(r1, c0);
    const z11 = this.sampleGrid(r1, c1);
    const baseZ =
      z00 === null || z01 === null || z10 === null || z11 === null
        ? null
        : z00 + (z01 - z00) * wc + (z10 + (z11 - z10) * wc - (z00 + (z01 - z00) * wc)) * wr;

    if (!insetHit) return baseZ;
    if (baseZ === null) return insetHit.z;
    return baseZ * (1 - insetHit.blend) + insetHit.z * insetHit.blend;
  }

  /** Visual helper for Ocean.ts / ChartOverlay.ts so narrow inset rivers are not masked as land on coarse base tiles. */
  sampleCellForVisual(
    rowIdx: number,
    colIdx: number,
    waterLevel = this.waterLevel,
  ): { elev: number | null; anyWater: boolean; maxWaterDepth: number } {
    const elev = this.sampleGrid(rowIdx, colIdx);
    const baseWater = elev === null ? true : elev - waterLevel <= 0.55;
    const baseDepth = elev === null ? 12 : Math.max(0, waterLevel - elev);
    if (this.insets.size === 0) {
      return { elev, anyWater: baseWater, maxWaterDepth: baseDepth };
    }

    const m = this.manifest;
    const lat = m.ulLat - rowIdx * m.dLat;
    const lon = m.ulLon + colIdx * m.dLon;
    const minLat = lat - 0.55 * m.dLat;
    const maxLat = lat + 0.55 * m.dLat;
    const minLon = lon - 0.55 * m.dLon;
    const maxLon = lon + 0.55 * m.dLon;

    let insideAnyInset = false;
    let anyInsetWater = false;
    let maxInsetDepth = 0;

    for (const { meta, data } of this.insets.values()) {
      const inMinLat = meta.ulLat - (meta.rows - 1) * meta.dLat;
      const inMaxLon = meta.ulLon + (meta.cols - 1) * meta.dLon;
      if (maxLat < inMinLat || minLat > meta.ulLat || maxLon < meta.ulLon || minLon > inMaxLon) continue;
      insideAnyInset = true;
      const r0 = Math.max(0, Math.floor((meta.ulLat - maxLat) / meta.dLat));
      const r1 = Math.min(meta.rows - 1, Math.ceil((meta.ulLat - minLat) / meta.dLat));
      const c0 = Math.max(0, Math.floor((minLon - meta.ulLon) / meta.dLon));
      const c1 = Math.min(meta.cols - 1, Math.ceil((maxLon - meta.ulLon) / meta.dLon));
      for (let ir = r0; ir <= r1; ir++) {
        const rowOff = ir * meta.cols;
        for (let ic = c0; ic <= c1; ic++) {
          const raw = data[rowOff + ic];
          if (raw === undefined || raw === meta.nodata) continue;
          const subElev = raw * meta.elevationScale;
          const d = waterLevel - subElev;
          if (d > 0) {
            anyInsetWater = true;
            if (d > maxInsetDepth) maxInsetDepth = d;
          }
        }
      }
    }

    if (!insideAnyInset || !anyInsetWater) {
      return { elev, anyWater: baseWater, maxWaterDepth: baseDepth };
    }
    return { elev: -maxInsetDepth, anyWater: true, maxWaterDepth: maxInsetDepth };
  }

  /** Water depth (m; > 0 underwater, <= 0 dry land). */
  sampleDepth(lat: number, lon: number, waterLevel = this.waterLevel): number | null {
    const z = this.sampleElevation(lat, lon);
    return z === null ? null : waterLevel - z;
  }

  sampleDepthLocal(geo: Geo, east: number, north: number, waterLevel = this.waterLevel): number | null {
    const { lat, lon } = geo.toLatLon(east, north);
    return this.sampleDepth(lat, lon, waterLevel);
  }

  /** Central-difference gradient [dh/deast, dh/dnorth] pointing toward deeper water. */
  sampleGradientLocal(geo: Geo, east: number, north: number, stepM = 30, waterLevel = this.waterLevel): [number, number] {
    const hE = this.sampleDepthLocal(geo, east + stepM, north, waterLevel);
    const hW = this.sampleDepthLocal(geo, east - stepM, north, waterLevel);
    const hN = this.sampleDepthLocal(geo, east, north + stepM, waterLevel);
    const hS = this.sampleDepthLocal(geo, east, north - stepM, waterLevel);
    const dhDe = hE !== null && hW !== null ? (hE - hW) / (2 * stepM) : 0;
    const dhDn = hN !== null && hS !== null ? (hN - hS) / (2 * stepM) : 0;
    return [dhDe, dhDn];
  }
}
