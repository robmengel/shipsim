// Fast exact 2D spatial index over ENC/OSM shoreline polygons (waterMask and coastalAprons/islands).

import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import type { ShorelineData, ShorelinePolygon } from './ShorelineMesh';

const SLAB_M = 125;
const CELL_M = 200;
const GRID_EPS = 1e-3;
const MAX_DENSE_CELLS = 4_000_000;

const STATE_OUT = 0;
const STATE_IN = 1;
const STATE_MIXED = 2;

function cellKey(gx: number, gy: number): number {
  return (gx + 32768) * 65536 + (gy + 32768);
}

/** Exact 2D point-in-polygon, AABB-cell-overlap, and edge-crossing index in local ENU meters. */
export class PolygonMask {
  private readonly segE0: Float64Array;
  private readonly segN0: Float64Array;
  private readonly segE1: Float64Array;
  private readonly segN1: Float64Array;
  private readonly segMinE: Float64Array;
  private readonly segMaxE: Float64Array;
  private readonly segMinN: Float64Array;
  private readonly segMaxN: Float64Array;

  private readonly rowSlabs = new Map<number, Int32Array>();
  private readonly segGrid = new Map<number, Int32Array>();
  private readonly cellState = new Map<number, number>();
  private readonly denseStates: Int8Array | null;
  private readonly gridMinGx: number;
  private readonly gridMaxGx: number;
  private readonly gridMinGy: number;
  private readonly gridMaxGy: number;
  private readonly gridW: number;
  private readonly gridH: number;

  private readonly maskMinE: number;
  private readonly maskMaxE: number;
  private readonly maskMinN: number;
  private readonly maskMaxN: number;

  constructor(polys: readonly ShorelinePolygon[], geo: Geo) {
    const e0List: number[] = [];
    const n0List: number[] = [];
    const e1List: number[] = [];
    const n1List: number[] = [];

    let gMinE = Infinity;
    let gMaxE = -Infinity;
    let gMinN = Infinity;
    let gMaxN = -Infinity;

    for (const raw of polys) {
      if (!raw.outer || raw.outer.length < 3) continue;
      const outer = raw.outer.map(([lat, lon]) => geo.toLocal({ lat, lon }));
      const holes = (raw.holes ?? [])
        .filter((h) => h.length >= 3)
        .map((h) => h.map(([lat, lon]) => geo.toLocal({ lat, lon })));

      const rings = [outer, ...holes];
      for (const ring of rings) {
        const closed =
          ring.length >= 2 &&
          Math.hypot(ring[0]![0] - ring[ring.length - 1]![0], ring[0]![1] - ring[ring.length - 1]![1]) < 1e-3;
        const limit = closed ? ring.length - 1 : ring.length;
        for (let i = 0; i < limit; i++) {
          const [e0, n0] = ring[i]!;
          const [e1, n1] = ring[(i + 1) % ring.length]!;
          if (e0 === e1 && n0 === n1) continue;
          e0List.push(e0);
          n0List.push(n0);
          e1List.push(e1);
          n1List.push(n1);
          if (e0 < gMinE) gMinE = e0;
          if (e0 > gMaxE) gMaxE = e0;
          if (e1 < gMinE) gMinE = e1;
          if (e1 > gMaxE) gMaxE = e1;
          if (n0 < gMinN) gMinN = n0;
          if (n0 > gMaxN) gMaxN = n0;
          if (n1 < gMinN) gMinN = n1;
          if (n1 > gMaxN) gMaxN = n1;
        }
      }
    }

    const segCount = e0List.length;
    this.maskMinE = gMinE;
    this.maskMaxE = gMaxE;
    this.maskMinN = gMinN;
    this.maskMaxN = gMaxN;

    if (segCount > 0) {
      this.gridMinGx = Math.floor((gMinE - GRID_EPS) / CELL_M);
      this.gridMaxGx = Math.floor((gMaxE + GRID_EPS) / CELL_M);
      this.gridMinGy = Math.floor((gMinN - GRID_EPS) / CELL_M);
      this.gridMaxGy = Math.floor((gMaxN + GRID_EPS) / CELL_M);
      this.gridW = this.gridMaxGx - this.gridMinGx + 1;
      this.gridH = this.gridMaxGy - this.gridMinGy + 1;
    } else {
      this.gridMinGx = 0;
      this.gridMaxGx = -1;
      this.gridMinGy = 0;
      this.gridMaxGy = -1;
      this.gridW = 0;
      this.gridH = 0;
    }
    this.denseStates =
      this.gridW > 0 && this.gridH > 0 && this.gridW * this.gridH <= MAX_DENSE_CELLS
        ? new Int8Array(this.gridW * this.gridH).fill(-1)
        : null;

    this.segE0 = Float64Array.from(e0List);
    this.segN0 = Float64Array.from(n0List);
    this.segE1 = Float64Array.from(e1List);
    this.segN1 = Float64Array.from(n1List);
    this.segMinE = new Float64Array(segCount);
    this.segMaxE = new Float64Array(segCount);
    this.segMinN = new Float64Array(segCount);
    this.segMaxN = new Float64Array(segCount);

    const tmpSlabs = new Map<number, number[]>();
    const tmpGrid = new Map<number, number[]>();

    const addGridSeg = (gx: number, gy: number, s: number): void => {
      const k = cellKey(gx, gy);
      let bucket = tmpGrid.get(k);
      if (!bucket) {
        bucket = [];
        tmpGrid.set(k, bucket);
      }
      bucket.push(s);
      if (this.denseStates) {
        this.denseStates[(gy - this.gridMinGy) * this.gridW + (gx - this.gridMinGx)] = STATE_MIXED;
      }
    };

    for (let s = 0; s < segCount; s++) {
      const e0 = this.segE0[s]!;
      const n0 = this.segN0[s]!;
      const e1 = this.segE1[s]!;
      const n1 = this.segN1[s]!;
      const minE = e0 < e1 ? e0 : e1;
      const maxE = e0 > e1 ? e0 : e1;
      const minN = n0 < n1 ? n0 : n1;
      const maxN = n0 > n1 ? n0 : n1;
      this.segMinE[s] = minE;
      this.segMaxE[s] = maxE;
      this.segMinN[s] = minN;
      this.segMaxN[s] = maxN;

      if (n0 !== n1) {
        const sy0 = Math.floor(minN / SLAB_M);
        const sy1 = Math.floor(maxN / SLAB_M);
        for (let sy = sy0; sy <= sy1; sy++) {
          let slab = tmpSlabs.get(sy);
          if (!slab) {
            slab = [];
            tmpSlabs.set(sy, slab);
          }
          slab.push(s);
        }
      }

      const de = e1 - e0;
      const dn = n1 - n0;
      const gx0 = Math.floor((minE - GRID_EPS) / CELL_M);
      const gx1 = Math.floor((maxE + GRID_EPS) / CELL_M);
      if (Math.abs(de) < 1e-9 || gx0 === gx1) {
        const gy0 = Math.floor((minN - GRID_EPS) / CELL_M);
        const gy1 = Math.floor((maxN + GRID_EPS) / CELL_M);
        for (let gx = gx0; gx <= gx1; gx++) {
          for (let gy = gy0; gy <= gy1; gy++) {
            addGridSeg(gx, gy, s);
          }
        }
      } else {
        for (let gx = gx0; gx <= gx1; gx++) {
          const bx0 = gx * CELL_M - GRID_EPS;
          const bx1 = (gx + 1) * CELL_M + GRID_EPS;
          let tA = (bx0 - e0) / de;
          let tB = (bx1 - e0) / de;
          if (tA > tB) {
            const tmp = tA;
            tA = tB;
            tB = tmp;
          }
          if (tA < 0) tA = 0;
          if (tB > 1) tB = 1;
          if (tA > tB) continue;
          const na = n0 + dn * tA;
          const nb = n0 + dn * tB;
          const gy0 = Math.floor((Math.min(na, nb) - GRID_EPS) / CELL_M);
          const gy1 = Math.floor((Math.max(na, nb) + GRID_EPS) / CELL_M);
          for (let gy = gy0; gy <= gy1; gy++) {
            addGridSeg(gx, gy, s);
          }
        }
      }
    }

    for (const [sy, list] of tmpSlabs) {
      list.sort((a, b) => this.segMaxE[b]! - this.segMaxE[a]!);
      this.rowSlabs.set(sy, Int32Array.from(list));
    }

    for (const [key, list] of tmpGrid) {
      this.segGrid.set(key, Int32Array.from(list));
      if (!this.denseStates) {
        this.cellState.set(key, STATE_MIXED);
      }
    }
  }

  private rayCastIsInside(east: number, north: number): boolean {
    const slab = this.rowSlabs.get(Math.floor(north / SLAB_M));
    if (!slab) return false;
    let inside = false;
    const e0Arr = this.segE0;
    const n0Arr = this.segN0;
    const e1Arr = this.segE1;
    const n1Arr = this.segN1;
    const maxEArr = this.segMaxE;
    for (let i = 0; i < slab.length; i++) {
      const s = slab[i]!;
      if (maxEArr[s]! <= east) break;
      const n0 = n0Arr[s]!;
      const n1 = n1Arr[s]!;
      if ((n0 > north) !== (n1 > north)) {
        const e0 = e0Arr[s]!;
        const e1 = e1Arr[s]!;
        if (east < ((e1 - e0) * (north - n0)) / (n1 - n0) + e0) {
          inside = !inside;
        }
      }
    }
    return inside;
  }

  private getCellState(gx: number, gy: number): number {
    if (this.denseStates) {
      if (gx < this.gridMinGx || gx > this.gridMaxGx || gy < this.gridMinGy || gy > this.gridMaxGy) {
        return STATE_OUT;
      }
      const idx = (gy - this.gridMinGy) * this.gridW + (gx - this.gridMinGx);
      const cached = this.denseStates[idx]!;
      if (cached !== -1) return cached;
      const state = this.rayCastIsInside((gx + 0.5) * CELL_M, (gy + 0.5) * CELL_M) ? STATE_IN : STATE_OUT;
      this.denseStates[idx] = state;
      return state;
    }
    const key = cellKey(gx, gy);
    const cached = this.cellState.get(key);
    if (cached !== undefined) return cached;
    const state = this.rayCastIsInside((gx + 0.5) * CELL_M, (gy + 0.5) * CELL_M) ? STATE_IN : STATE_OUT;
    this.cellState.set(key, state);
    return state;
  }

  overlapsBounds(minE: number, maxE: number, minN: number, maxN: number): boolean {
    if (maxE < this.maskMinE || minE > this.maskMaxE || maxN < this.maskMinN || minN > this.maskMaxN) {
      return false;
    }
    const gx0 = Math.max(this.gridMinGx, Math.floor(minE / CELL_M));
    const gx1 = Math.min(this.gridMaxGx, Math.floor(maxE / CELL_M));
    const gy0 = Math.max(this.gridMinGy, Math.floor(minN / CELL_M));
    const gy1 = Math.min(this.gridMaxGy, Math.floor(maxN / CELL_M));
    const dense = this.denseStates;
    if (dense) {
      const w = this.gridW;
      const minGx = this.gridMinGx;
      const minGy = this.gridMinGy;
      for (let gy = gy0; gy <= gy1; gy++) {
        let idx = (gy - minGy) * w + (gx0 - minGx);
        for (let gx = gx0; gx <= gx1; gx++, idx++) {
          let state = dense[idx]!;
          if (state === -1) {
            state = this.rayCastIsInside((gx + 0.5) * CELL_M, (gy + 0.5) * CELL_M) ? STATE_IN : STATE_OUT;
            dense[idx] = state;
          }
          if (state !== STATE_OUT) return true;
        }
      }
      return false;
    }
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        if (this.getCellState(gx, gy) !== STATE_OUT) return true;
      }
    }
    return false;
  }

  isInside(east: number, north: number): boolean {
    if (east < this.maskMinE || east > this.maskMaxE || north < this.maskMinN || north > this.maskMaxN) {
      return false;
    }
    const state = this.getCellState(Math.floor(east / CELL_M), Math.floor(north / CELL_M));
    if (state === STATE_OUT) return false;
    if (state === STATE_IN) return true;
    return this.rayCastIsInside(east, north);
  }

  /** Returns parameter t in (0, 1) where segment (a -> b) first crosses the polygon boundary. */
  findCrossing(aE: number, aN: number, bE: number, bN: number): number {
    const minE = aE < bE ? aE : bE;
    const maxE = aE > bE ? aE : bE;
    const minN = aN < bN ? aN : bN;
    const maxN = aN > bN ? aN : bN;
    const rdx = bE - aE;
    const rdy = bN - aN;

    let bestT = Infinity;
    const gx0 = Math.floor(minE / CELL_M);
    const gx1 = Math.floor(maxE / CELL_M);
    const gy0 = Math.floor(minN / CELL_M);
    const gy1 = Math.floor(maxN / CELL_M);
    const e0Arr = this.segE0;
    const n0Arr = this.segN0;
    const e1Arr = this.segE1;
    const n1Arr = this.segN1;
    const minEArr = this.segMinE;
    const maxEArr = this.segMaxE;
    const minNArr = this.segMinN;
    const maxNArr = this.segMaxN;

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const bucket = this.segGrid.get(cellKey(gx, gy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const s = bucket[i]!;
          if (maxEArr[s]! < minE || minEArr[s]! > maxE || maxNArr[s]! < minN || minNArr[s]! > maxN) continue;
          const e0 = e0Arr[s]!;
          const n0 = n0Arr[s]!;
          const sdx = e1Arr[s]! - e0;
          const sdy = n1Arr[s]! - n0;
          const denom = rdx * sdy - rdy * sdx;
          if (Math.abs(denom) < 1e-9) continue;
          const qpx = e0 - aE;
          const qpy = n0 - aN;
          const t = (qpx * sdy - qpy * sdx) / denom;
          const u = (qpx * rdy - qpy * rdx) / denom;
          if (t >= 0 && t <= 1 && u >= -1e-4 && u <= 1 + 1e-4 && t < bestT) {
            bestT = t;
          }
        }
      }
    }

    if (bestT <= 1) return Math.max(1e-4, Math.min(1 - 1e-4, bestT));

    // Binary search fallback along the segment when an edge grazes a polygon corner.
    let lo = 0;
    let hi = 1;
    const startInside = this.isInside(aE, aN);
    for (let iter = 0; iter < 12; iter++) {
      const mid = 0.5 * (lo + hi);
      if (this.isInside(aE + rdx * mid, aN + rdy * mid) !== startInside) hi = mid;
      else lo = mid;
    }
    return 0.5 * (lo + hi);
  }
}

export class ShorelineClip {
  private readonly mask: PolygonMask;

  constructor(data: ShorelineData, geo: Geo) {
    this.mask = new PolygonMask(data.waterMask ?? [], geo);
  }

  overlapsWaterMask(minE: number, maxE: number, minN: number, maxN: number): boolean {
    return this.mask.overlapsBounds(minE, maxE, minN, maxN);
  }

  isInWater(east: number, north: number): boolean {
    return this.mask.isInside(east, north);
  }

  /** Returns parameter t in (0, 1) where segment (land -> water) crosses the ENC/OSM shoreline. */
  findShoreCrossing(landE: number, landN: number, waterE: number, waterN: number): number {
    return this.mask.findCrossing(landE, landN, waterE, waterN);
  }
}

export function buildShorelineClip(data: ShorelineData | null | undefined, geo: Geo): ShorelineClip | null {
  if (!data?.waterMask || data.waterMask.length === 0) return null;
  return new ShorelineClip(data, geo);
}

export function buildShorelineDeckMask(data: ShorelineData | null | undefined, geo: Geo): PolygonMask | null {
  if (!data) return null;
  const polys = [...(data.islands ?? []), ...(data.coastalAprons ?? [])];
  if (polys.length === 0) return null;
  return new PolygonMask(polys, geo);
}

export function buildShorelineStructureMask(data: ShorelineData | null | undefined, geo: Geo): PolygonMask | null {
  if (!data?.structures || data.structures.length === 0) return null;
  return new PolygonMask(data.structures, geo);
}
