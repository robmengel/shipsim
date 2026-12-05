// Bilinear elevation/depth sampling over quantized bathymetry tiles.
// Pure TypeScript (no DOM/fetch) so both the sim worker and Node unit tests can use it.

import type { Geo } from '../world/Geo';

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
}

export interface GridBounds {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export class DepthField {
  private readonly tiles = new Map<number, Int16Array>();
  /** Water level offset above (+) or below (-) chart datum in meters. */
  waterLevel = 0;

  constructor(readonly manifest: BathymetryManifest) {}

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

  /** Bilinearly interpolated elevation (m; negative = underwater, >= 0 = land). */
  sampleElevation(lat: number, lon: number): number | null {
    const m = this.manifest;
    const fr = (m.ulLat - lat) / m.dLat;
    const fc = (lon - m.ulLon) / m.dLon;
    if (fr < 0 || fr > m.rows - 1 || fc < 0 || fc > m.cols - 1) return null;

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
    if (z00 === null || z01 === null || z10 === null || z11 === null) return null;

    const top = z00 + (z01 - z00) * wc;
    const bot = z10 + (z11 - z10) * wc;
    return top + (bot - top) * wr;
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
