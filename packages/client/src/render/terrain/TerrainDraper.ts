// Drapes surface polygons and road ribbons onto exact active TerrainMesh triangles and ShorelineMesh decks.

import type { PolygonMask, ShorelineClip } from './ShorelineClip';
import { DECK_TOP_M } from './ShorelineMesh';
import type { TerrainPoolSplit } from './Terrain';

export interface PolyVert {
  e: number;
  n: number;
  y: number;
}

export type DrapedTriConsumer = (
  ae: number,
  ay: number,
  an: number,
  be: number,
  by: number,
  bn: number,
  ce: number,
  cy: number,
  cn: number,
) => void;

const AREA_EPS = 1e-6;
const SHORE_TAPER_M = 0.15;
const BED_DEPTH_M = -0.45;
const MAX_POLY_VERTS = 24;

function allocPolyBuf(): PolyVert[] {
  const arr: PolyVert[] = [];
  for (let i = 0; i < MAX_POLY_VERTS; i++) {
    arr.push({ e: 0, n: 0, y: 0 });
  }
  return arr;
}

export class TerrainDraper {
  readonly eMin: number;
  readonly eMax: number;
  readonly nMin: number;
  readonly nMax: number;

  // Pre-allocated Sutherland-Hodgman scratch buffers (draping runs on main thread synchronously).
  private readonly bufTri = allocPolyBuf();
  private readonly bufRow0 = allocPolyBuf();
  private readonly bufRow1 = allocPolyBuf();
  private readonly bufCol0 = allocPolyBuf();
  private readonly bufCol1 = allocPolyBuf();
  private readonly bufDiagA = allocPolyBuf();
  private readonly bufDiagB = allocPolyBuf();
  private readonly bufDeckLo = allocPolyBuf();
  private readonly bufDeckHi = allocPolyBuf();
  private readonly bufDry = allocPolyBuf();
  private readonly bufLeaf = allocPolyBuf();
  private readonly vertInDeck = new Uint8Array(MAX_POLY_VERTS);

  constructor(
    readonly nr: number,
    readonly nc: number,
    readonly eastCols: Float64Array,
    readonly northRows: Float64Array,
    readonly gridY: Float32Array,
    readonly waterLevelM: number,
    readonly poolSplit?: TerrainPoolSplit,
    readonly shorelineClip?: ShorelineClip | null,
    readonly deckMask?: PolygonMask | null,
  ) {
    this.eMin = eastCols[0] ?? 0;
    this.eMax = eastCols[nc - 1] ?? 0;
    this.nMax = northRows[0] ?? 0;
    this.nMin = northRows[nr - 1] ?? 0;
  }

  private poolLift(east: number, north: number): number {
    if (!this.poolSplit) return 0;
    if (this.poolSplit.evalSurfaceY) return this.poolSplit.evalSurfaceY(east, north);
    const s = east * (this.poolSplit.axisE ?? 1) + north * (this.poolSplit.axisN ?? 0);
    const u = Math.max(0, Math.min(1, (25 - s) / 50));
    return (this.poolSplit.upperElevM ?? 0) * u * u * (3 - 2 * u);
  }

  /** Shoreline deck lift: bed-only pools (Chicago River) never move vector aprons. */
  private deckLift(east: number, north: number): number {
    return this.poolSplit?.bedOnly ? 0 : this.poolLift(east, north);
  }

  private colIndex(e: number): number {
    if (this.nc < 2) return 0;
    if (e <= this.eMin) return 0;
    if (e >= this.eMax) return this.nc - 2;
    // Binary search: columns may be non-uniform where the grid is refined over inset rivers.
    let lo = 0;
    let hi = this.nc - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.eastCols[mid]! <= e) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private rowIndex(n: number): number {
    if (this.nr < 2) return 0;
    if (n >= this.nMax) return 0;
    if (n <= this.nMin) return this.nr - 2;
    let lo = 0;
    let hi = this.nr - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.northRows[mid]! >= n) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private evalCellTriWorldY(ir: number, ic: number, u: number, v: number, flip: boolean, side: 0 | 1): number {
    const a = ir * this.nc + ic;
    const b = a + 1;
    const c = a + this.nc;
    const d = c + 1;
    const ya = this.gridY[a]!;
    const yb = this.gridY[b]!;
    const yc = this.gridY[c]!;
    const yd = this.gridY[d]!;
    if (!flip) {
      return side === 0 ? ya + u * (yb - ya) + v * (yc - ya) : yd + (1 - u) * (yc - yd) + (1 - v) * (yb - yd);
    }
    return side === 0 ? yc + u * (yd - yc) + (1 - v) * (ya - yc) : yb + (1 - u) * (ya - yb) + v * (yd - yb);
  }

  private evalGridWorldY(east: number, north: number): number | null {
    if (this.nr < 2 || this.nc < 2) return null;
    if (east < this.eMin || east > this.eMax || north < this.nMin || north > this.nMax) return null;
    const ir = this.rowIndex(north);
    const ic = this.colIndex(east);
    const cE0 = this.eastCols[ic]!;
    const cE1 = this.eastCols[ic + 1]!;
    const cNTop = this.northRows[ir]!;
    const cNBot = this.northRows[ir + 1]!;
    const u = Math.max(0, Math.min(1, (east - cE0) / (cE1 - cE0)));
    const v = Math.max(0, Math.min(1, (cNTop - north) / (cNTop - cNBot)));
    const a = ir * this.nc + ic;
    const ya = this.gridY[a]!;
    const yb = this.gridY[a + 1]!;
    const yc = this.gridY[a + this.nc]!;
    const yd = this.gridY[a + this.nc + 1]!;
    const flip = ya < 0 && yd < 0 && (yb >= 0 || yc >= 0);
    const side: 0 | 1 = flip ? (u <= v ? 0 : 1) : u + v <= 1 ? 0 : 1;
    return this.evalCellTriWorldY(ir, ic, u, v, flip, side);
  }

  /**
   * Returns exact ground surface height in group-local meters (matching `y = -waterLevelM` groups),
   * or `null` when out of bounds or submerged in open water.
   */
  sampleLocalHeight(east: number, north: number): number | null {
    let yWorld = this.evalGridWorldY(east, north);
    if (yWorld === null) return null;
    if (this.deckMask && this.deckMask.isInside(east, north)) {
      const deckWorld = DECK_TOP_M - this.waterLevelM + this.deckLift(east, north);
      if (deckWorld > yWorld) yWorld = deckWorld;
    } else if (this.shorelineClip && this.shorelineClip.isInWater(east, north)) {
      return null;
    }
    if (yWorld < 0) return null;
    return yWorld + this.waterLevelM;
  }

  /**
   * Returns exact ground height in group-local meters even over water (for test assertions on roads/surfaces).
   */
  sampleEffectiveWorldHeight(east: number, north: number): number | null {
    let yWorld = this.evalGridWorldY(east, north);
    if (yWorld === null) return null;
    if (this.deckMask && this.deckMask.isInside(east, north)) {
      const deckWorld = DECK_TOP_M - this.waterLevelM + this.deckLift(east, north);
      if (deckWorld > yWorld) yWorld = deckWorld;
    } else if (this.shorelineClip && this.shorelineClip.isInWater(east, north)) {
      const lift = this.poolLift(east, north);
      if (yWorld > BED_DEPTH_M + lift) yWorld = BED_DEPTH_M + lift;
    }
    return yWorld;
  }

  private clipCoordLE(src: PolyVert[], len: number, dst: PolyVert[], isEast: boolean, limit: number, sign: 1 | -1): number {
    if (len < 3) return 0;
    let outLen = 0;
    let prev = src[len - 1]!;
    let prevD = (isEast ? prev.e : prev.n) * sign - limit * sign;
    for (let i = 0; i < len; i++) {
      const cur = src[i]!;
      const curD = (isEast ? cur.e : cur.n) * sign - limit * sign;
      const curIn = curD <= 0;
      const prevIn = prevD <= 0;
      if (curIn !== prevIn) {
        const t = prevD / (prevD - curD);
        if (outLen < MAX_POLY_VERTS) {
          const v = dst[outLen++]!;
          v.e = isEast ? limit : prev.e + (cur.e - prev.e) * t;
          v.n = isEast ? prev.n + (cur.n - prev.n) * t : limit;
          v.y = prev.y + (cur.y - prev.y) * t;
        }
      }
      if (curIn && outLen < MAX_POLY_VERTS) {
        const v = dst[outLen++]!;
        v.e = cur.e;
        v.n = cur.n;
        v.y = cur.y;
      }
      prev = cur;
      prevD = curD;
    }
    return outLen;
  }

  private clipDiagonal(
    src: PolyVert[],
    len: number,
    dst: PolyVert[],
    cE0: number,
    invDE: number,
    cNTop: number,
    invDN: number,
    flip: boolean,
    side: 0 | 1,
  ): number {
    if (len < 3) return 0;
    const sign = side === 0 ? 1 : -1;
    let outLen = 0;
    let prev = src[len - 1]!;
    let prevU = (prev.e - cE0) * invDE;
    let prevV = (cNTop - prev.n) * invDN;
    let prevD = (flip ? prevU - prevV : prevU + prevV - 1) * sign;

    for (let i = 0; i < len; i++) {
      const cur = src[i]!;
      const curU = (cur.e - cE0) * invDE;
      const curV = (cNTop - cur.n) * invDN;
      const curD = (flip ? curU - curV : curU + curV - 1) * sign;
      const curIn = curD <= 0;
      const prevIn = prevD <= 0;
      if (curIn !== prevIn) {
        const t = prevD / (prevD - curD);
        if (outLen < MAX_POLY_VERTS) {
          const v = dst[outLen++]!;
          v.e = prev.e + (cur.e - prev.e) * t;
          v.n = prev.n + (cur.n - prev.n) * t;
          v.y = 0;
        }
      }
      if (curIn && outLen < MAX_POLY_VERTS) {
        const v = dst[outLen++]!;
        v.e = cur.e;
        v.n = cur.n;
        v.y = 0;
      }
      prev = cur;
      prevD = curD;
    }
    return outLen;
  }

  private clipHeightPlane(src: PolyVert[], len: number, dst: PolyVert[], threshold: number, keepAbove: boolean): number {
    if (len < 3) return 0;
    const sign = keepAbove ? 1 : -1;
    let outLen = 0;
    let prev = src[len - 1]!;
    let prevD = (prev.y - threshold) * sign;

    for (let i = 0; i < len; i++) {
      const cur = src[i]!;
      const curD = (cur.y - threshold) * sign;
      const curIn = curD >= 0;
      const prevIn = prevD >= 0;
      if (curIn !== prevIn) {
        const t = prevD / (prevD - curD);
        if (outLen < MAX_POLY_VERTS) {
          const v = dst[outLen++]!;
          v.e = prev.e + (cur.e - prev.e) * t;
          v.n = prev.n + (cur.n - prev.n) * t;
          v.y = threshold;
        }
      }
      if (curIn && outLen < MAX_POLY_VERTS) {
        const v = dst[outLen++]!;
        v.e = cur.e;
        v.n = cur.n;
        v.y = cur.y;
      }
      prev = cur;
      prevD = curD;
    }
    return outLen;
  }

  private emitFan(
    poly: PolyVert[],
    len: number,
    chunkEast: number,
    chunkNorth: number,
    emit: DrapedTriConsumer,
    filterWater = false,
  ): void {
    if (len < 3) return;
    const v0 = poly[0]!;
    const aE = v0.e - chunkEast;
    const aN = v0.n - chunkNorth;
    const aY = v0.y;
    for (let i = 1; i < len - 1; i++) {
      const v1 = poly[i]!;
      const v2 = poly[i + 1]!;
      const bE = v1.e - chunkEast;
      const bN = v1.n - chunkNorth;
      const cE = v2.e - chunkEast;
      const cN = v2.n - chunkNorth;
      const cross = (bE - aE) * (cN - aN) - (bN - aN) * (cE - aE);
      if (Math.abs(cross) <= AREA_EPS) continue;
      if (filterWater && this.shorelineClip) {
        const wE = chunkEast + (aE + bE + cE) / 3;
        const wN = chunkNorth + (aN + bN + cN) / 3;
        if (this.shorelineClip.isInWater(wE, wN) && !(this.deckMask && this.deckMask.isInside(wE, wN))) {
          continue;
        }
      }
      if (cross >= 0) {
        emit(aE, aY, aN, bE, v1.y, bN, cE, v2.y, cN);
      } else {
        emit(aE, aY, aN, cE, v2.y, cN, bE, v1.y, bN);
      }
    }
  }

  private emitLandPiece(
    piece: PolyVert[],
    len: number,
    liftM: number,
    chunkEast: number,
    chunkNorth: number,
    emit: DrapedTriConsumer,
    filterWater = false,
  ): void {
    if (len < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < len; i++) {
      const y = piece[i]!.y;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxY <= 0) return;

    if (minY >= SHORE_TAPER_M) {
      for (let i = 0; i < len; i++) {
        piece[i]!.y += this.waterLevelM + liftM;
      }
      this.emitFan(piece, len, chunkEast, chunkNorth, emit, filterWater);
      return;
    }

    let dryLen = len;
    let src = piece;
    if (minY < 0) {
      dryLen = this.clipHeightPlane(piece, len, this.bufDry, 0, true);
      if (dryLen < 3) return;
      src = this.bufDry;
    }
    for (let i = 0; i < dryLen; i++) {
      const v = src[i]!;
      const taper = Math.max(0, Math.min(1, v.y / SHORE_TAPER_M));
      v.y += this.waterLevelM + liftM * taper;
    }
    this.emitFan(src, dryLen, chunkEast, chunkNorth, emit, filterWater);
  }

  private emitDeckPiece(
    piece: PolyVert[],
    len: number,
    deckWorld: number,
    liftM: number,
    chunkEast: number,
    chunkNorth: number,
    emit: DrapedTriConsumer,
  ): void {
    if (len < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < len; i++) {
      const py = piece[i]!.y;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }

    if (maxY <= deckWorld) {
      const localY = deckWorld + this.waterLevelM + liftM;
      for (let i = 0; i < len; i++) piece[i]!.y = localY;
      this.emitFan(piece, len, chunkEast, chunkNorth, emit);
    } else if (minY >= deckWorld) {
      for (let i = 0; i < len; i++) piece[i]!.y += this.waterLevelM + liftM;
      this.emitFan(piece, len, chunkEast, chunkNorth, emit);
    } else {
      const loLen = this.clipHeightPlane(piece, len, this.bufDeckLo, deckWorld, false);
      if (loLen >= 3) {
        const localY = deckWorld + this.waterLevelM + liftM;
        for (let i = 0; i < loLen; i++) this.bufDeckLo[i]!.y = localY;
        this.emitFan(this.bufDeckLo, loLen, chunkEast, chunkNorth, emit);
      }
      const hiLen = this.clipHeightPlane(piece, len, this.bufDeckHi, deckWorld, true);
      if (hiLen >= 3) {
        for (let i = 0; i < hiLen; i++) this.bufDeckHi[i]!.y += this.waterLevelM + liftM;
        this.emitFan(this.bufDeckHi, hiLen, chunkEast, chunkNorth, emit);
      }
    }
  }

  private emitDeckStraddleTri(
    ae: number,
    an: number,
    ay: number,
    da: boolean,
    be: number,
    bn: number,
    by: number,
    db: boolean,
    ce: number,
    cn: number,
    cy: number,
    dc: boolean,
    ir: number,
    ic: number,
    cE0: number,
    invDE: number,
    cNTop: number,
    invDN: number,
    flip: boolean,
    side: 0 | 1,
    liftM: number,
    chunkEast: number,
    chunkNorth: number,
    emit: DrapedTriConsumer,
    depth: number,
  ): void {
    const triCenE = (ae + be + ce) / 3;
    const triCenN = (an + bn + cn) / 3;
    const deckWorld = DECK_TOP_M - this.waterLevelM + this.deckLift(triCenE, triCenN);

    if (depth < 3 && !(da === db && db === dc)) {
      const tMinE = Math.min(ae, be, ce);
      const tMaxE = Math.max(ae, be, ce);
      const tMinN = Math.min(an, bn, cn);
      const tMaxN = Math.max(an, bn, cn);
      const hasWater = Boolean(this.shorelineClip && this.shorelineClip.overlapsWaterMask(tMinE, tMaxE, tMinN, tMaxN));
      if (Math.min(ay, by, cy) >= deckWorld && !hasWater) {
        const leaf = this.bufLeaf;
        leaf[0]!.e = ae;
        leaf[0]!.n = an;
        leaf[0]!.y = ay;
        leaf[1]!.e = be;
        leaf[1]!.n = bn;
        leaf[1]!.y = by;
        leaf[2]!.e = ce;
        leaf[2]!.n = cn;
        leaf[2]!.y = cy;
        this.emitLandPiece(leaf, 3, liftM, chunkEast, chunkNorth, emit, false);
        return;
      }

      const mabE = 0.5 * (ae + be);
      const mabN = 0.5 * (an + bn);
      const mabY = this.evalCellTriWorldY(
        ir,
        ic,
        Math.max(0, Math.min(1, (mabE - cE0) * invDE)),
        Math.max(0, Math.min(1, (cNTop - mabN) * invDN)),
        flip,
        side,
      );
      const dAB = this.deckMask!.isInside(mabE, mabN);

      const mbcE = 0.5 * (be + ce);
      const mbcN = 0.5 * (bn + cn);
      const mbcY = this.evalCellTriWorldY(
        ir,
        ic,
        Math.max(0, Math.min(1, (mbcE - cE0) * invDE)),
        Math.max(0, Math.min(1, (cNTop - mbcN) * invDN)),
        flip,
        side,
      );
      const dBC = this.deckMask!.isInside(mbcE, mbcN);

      const mcaE = 0.5 * (ce + ae);
      const mcaN = 0.5 * (cn + an);
      const mcaY = this.evalCellTriWorldY(
        ir,
        ic,
        Math.max(0, Math.min(1, (mcaE - cE0) * invDE)),
        Math.max(0, Math.min(1, (cNTop - mcaN) * invDN)),
        flip,
        side,
      );
      const dCA = this.deckMask!.isInside(mcaE, mcaN);

      const nd = depth + 1;
      this.emitDeckStraddleTri(ae, an, ay, da, mabE, mabN, mabY, dAB, mcaE, mcaN, mcaY, dCA, ir, ic, cE0, invDE, cNTop, invDN, flip, side, liftM, chunkEast, chunkNorth, emit, nd);
      this.emitDeckStraddleTri(mabE, mabN, mabY, dAB, be, bn, by, db, mbcE, mbcN, mbcY, dBC, ir, ic, cE0, invDE, cNTop, invDN, flip, side, liftM, chunkEast, chunkNorth, emit, nd);
      this.emitDeckStraddleTri(mcaE, mcaN, mcaY, dCA, mbcE, mbcN, mbcY, dBC, ce, cn, cy, dc, ir, ic, cE0, invDE, cNTop, invDN, flip, side, liftM, chunkEast, chunkNorth, emit, nd);
      this.emitDeckStraddleTri(mabE, mabN, mabY, dAB, mbcE, mbcN, mbcY, dBC, mcaE, mcaN, mcaY, dCA, ir, ic, cE0, invDE, cNTop, invDN, flip, side, liftM, chunkEast, chunkNorth, emit, nd);
      return;
    }

    const leaf = this.bufLeaf;
    leaf[0]!.e = ae;
    leaf[0]!.n = an;
    leaf[0]!.y = ay;
    leaf[1]!.e = be;
    leaf[1]!.n = bn;
    leaf[1]!.y = by;
    leaf[2]!.e = ce;
    leaf[2]!.n = cn;
    leaf[2]!.y = cy;

    if (this.deckMask!.isInside(triCenE, triCenN)) {
      this.emitDeckPiece(leaf, 3, deckWorld, liftM, chunkEast, chunkNorth, emit);
      return;
    }

    const tMinE = Math.min(ae, be, ce);
    const tMaxE = Math.max(ae, be, ce);
    const tMinN = Math.min(an, bn, cn);
    const tMaxN = Math.max(an, bn, cn);
    const maybeWater = Boolean(this.shorelineClip && this.shorelineClip.overlapsWaterMask(tMinE, tMaxE, tMinN, tMaxN));
    if (maybeWater && this.shorelineClip!.isInWater(triCenE, triCenN)) {
      return;
    }
    if (maybeWater) {
      const lift = this.poolLift(triCenE, triCenN);
      for (let i = 0; i < 3; i++) {
        const pv = leaf[i]!;
        if (this.shorelineClip!.isInWater(pv.e, pv.n)) {
          if (pv.y > BED_DEPTH_M + lift) pv.y = BED_DEPTH_M + lift;
        }
      }
    }
    this.emitLandPiece(leaf, 3, liftM, chunkEast, chunkNorth, emit, maybeWater);
  }

  drapeTriangle(
    e0: number,
    n0: number,
    y0Fallback: number,
    e1: number,
    n1: number,
    y1Fallback: number,
    e2: number,
    n2: number,
    y2Fallback: number,
    liftM: number,
    chunkEast: number,
    chunkNorth: number,
    emit: DrapedTriConsumer,
  ): void {
    const crossIn = (e1 - e0) * (n2 - n0) - (n1 - n0) * (e2 - e0);
    if (Math.abs(crossIn) <= AREA_EPS) return;

    const minE = Math.min(e0, e1, e2);
    const maxE = Math.max(e0, e1, e2);
    const minN = Math.min(n0, n1, n2);
    const maxN = Math.max(n0, n1, n2);

    const outOfGrid =
      this.nr < 2 ||
      this.nc < 2 ||
      maxE <= this.eMin ||
      minE >= this.eMax ||
      maxN <= this.nMin ||
      minN >= this.nMax;
    if (outOfGrid) {
      const ae = e0 - chunkEast;
      const an = n0 - chunkNorth;
      const be = e1 - chunkEast;
      const bn = n1 - chunkNorth;
      const ce = e2 - chunkEast;
      const cn = n2 - chunkNorth;
      if (crossIn >= 0) {
        emit(ae, y0Fallback + liftM, an, be, y1Fallback + liftM, bn, ce, y2Fallback + liftM, cn);
      } else {
        emit(ae, y0Fallback + liftM, an, ce, y2Fallback + liftM, cn, be, y1Fallback + liftM, bn);
      }
      return;
    }

    const ic0 = this.colIndex(minE);
    const ic1 = this.colIndex(maxE);
    const ir0 = this.rowIndex(maxN);
    const ir1 = this.rowIndex(minN);

    const hasMasks = Boolean(
      (this.deckMask && this.deckMask.overlapsBounds(minE, maxE, minN, maxN)) ||
        (this.shorelineClip && this.shorelineClip.overlapsWaterMask(minE, maxE, minN, maxN)),
    );

    // Zero-allocation fast path when a triangle sits inside one terrain cell on dry ground.
    if (ir0 === ir1 && ic0 === ic1 && !hasMasks && minE >= this.eMin && maxE <= this.eMax && minN >= this.nMin && maxN <= this.nMax) {
      const cE0 = this.eastCols[ic0]!;
      const cE1 = this.eastCols[ic0 + 1]!;
      const cNTop = this.northRows[ir0]!;
      const cNBot = this.northRows[ir0 + 1]!;
      const invDE = 1 / (cE1 - cE0);
      const invDN = 1 / (cNTop - cNBot);
      const a = ir0 * this.nc + ic0;
      const ya = this.gridY[a]!;
      const yb = this.gridY[a + 1]!;
      const yc = this.gridY[a + this.nc]!;
      const yd = this.gridY[a + this.nc + 1]!;
      const flip = ya < 0 && yd < 0 && (yb >= 0 || yc >= 0);

      const u0 = (e0 - cE0) * invDE;
      const v0 = (cNTop - n0) * invDN;
      const u1 = (e1 - cE0) * invDE;
      const v1 = (cNTop - n1) * invDN;
      const u2 = (e2 - cE0) * invDE;
      const v2 = (cNTop - n2) * invDN;

      const d0 = flip ? u0 - v0 : u0 + v0 - 1;
      const d1 = flip ? u1 - v1 : u1 + v1 - 1;
      const d2 = flip ? u2 - v2 : u2 + v2 - 1;
      const allS0 = d0 <= 1e-6 && d1 <= 1e-6 && d2 <= 1e-6;
      const allS1 = d0 >= -1e-6 && d1 >= -1e-6 && d2 >= -1e-6;
      if (allS0 || allS1) {
        const side: 0 | 1 = allS0 ? 0 : 1;
        const w0 = this.evalCellTriWorldY(ir0, ic0, u0, v0, flip, side);
        const w1 = this.evalCellTriWorldY(ir0, ic0, u1, v1, flip, side);
        const w2 = this.evalCellTriWorldY(ir0, ic0, u2, v2, flip, side);
        if (w0 >= SHORE_TAPER_M && w1 >= SHORE_TAPER_M && w2 >= SHORE_TAPER_M) {
          const ae = e0 - chunkEast;
          const an = n0 - chunkNorth;
          const be = e1 - chunkEast;
          const bn = n1 - chunkNorth;
          const ce = e2 - chunkEast;
          const cn = n2 - chunkNorth;
          const y0 = w0 + this.waterLevelM + liftM;
          const y1 = w1 + this.waterLevelM + liftM;
          const y2 = w2 + this.waterLevelM + liftM;
          if (crossIn >= 0) emit(ae, y0, an, be, y1, bn, ce, y2, cn);
          else emit(ae, y0, an, ce, y2, cn, be, y1, bn);
          return;
        }
      }
    }

    const tri = this.bufTri;
    tri[0]!.e = e0;
    tri[0]!.n = n0;
    tri[0]!.y = 0;
    tri[1]!.e = e1;
    tri[1]!.n = n1;
    tri[1]!.y = 0;
    tri[2]!.e = e2;
    tri[2]!.n = n2;
    tri[2]!.y = 0;

    for (let ir = ir0; ir <= ir1; ir++) {
      const cNTop = this.northRows[ir]!;
      const cNBot = this.northRows[ir + 1]!;
      const invDN = 1 / (cNTop - cNBot);

      let rowLen = this.clipCoordLE(tri, 3, this.bufRow0, false, cNTop, 1);
      if (rowLen < 3) continue;
      rowLen = this.clipCoordLE(this.bufRow0, rowLen, this.bufRow1, false, cNBot, -1);
      if (rowLen < 3) continue;

      let rMinE = Infinity;
      let rMaxE = -Infinity;
      for (let i = 0; i < rowLen; i++) {
        const re = this.bufRow1[i]!.e;
        if (re < rMinE) rMinE = re;
        if (re > rMaxE) rMaxE = re;
      }
      const rIc0 = this.colIndex(rMinE);
      const rIc1 = this.colIndex(rMaxE);

      for (let ic = rIc0; ic <= rIc1; ic++) {
        const cE0 = this.eastCols[ic]!;
        const cE1 = this.eastCols[ic + 1]!;
        const invDE = 1 / (cE1 - cE0);

        let cellLen = this.clipCoordLE(this.bufRow1, rowLen, this.bufCol0, true, cE0, -1);
        if (cellLen < 3) continue;
        cellLen = this.clipCoordLE(this.bufCol0, cellLen, this.bufCol1, true, cE1, 1);
        if (cellLen < 3) continue;

        const a = ir * this.nc + ic;
        const ya = this.gridY[a]!;
        const yb = this.gridY[a + 1]!;
        const yc = this.gridY[a + this.nc]!;
        const yd = this.gridY[a + this.nc + 1]!;
        const flip = ya < 0 && yd < 0 && (yb >= 0 || yc >= 0);

        for (let s = 0; s < 2; s++) {
          const side = s as 0 | 1;
          const piece = side === 0 ? this.bufDiagA : this.bufDiagB;
          const pieceLen = this.clipDiagonal(this.bufCol1, cellLen, piece, cE0, invDE, cNTop, invDN, flip, side);
          if (pieceLen < 3) continue;

          let pMinE = Infinity;
          let pMaxE = -Infinity;
          let pMinN = Infinity;
          let pMaxN = -Infinity;
          let sumE = 0;
          let sumN = 0;
          for (let i = 0; i < pieceLen; i++) {
            const pv = piece[i]!;
            const u = Math.max(0, Math.min(1, (pv.e - cE0) * invDE));
            const v = Math.max(0, Math.min(1, (cNTop - pv.n) * invDN));
            pv.y = this.evalCellTriWorldY(ir, ic, u, v, flip, side);
            if (pv.e < pMinE) pMinE = pv.e;
            if (pv.e > pMaxE) pMaxE = pv.e;
            if (pv.n < pMinN) pMinN = pv.n;
            if (pv.n > pMaxN) pMaxN = pv.n;
            sumE += pv.e;
            sumN += pv.n;
          }

          const cenE = sumE / pieceLen;
          const cenN = sumN / pieceLen;
          const maybeDeck = Boolean(this.deckMask && this.deckMask.overlapsBounds(pMinE, pMaxE, pMinN, pMaxN));
          if (maybeDeck) {
            const dCen = this.deckMask!.isInside(cenE, cenN);
            let allIn = dCen;
            let allOut = !dCen;
            for (let i = 0; i < pieceLen; i++) {
              const inside = this.deckMask!.isInside(piece[i]!.e, piece[i]!.n);
              this.vertInDeck[i] = inside ? 1 : 0;
              if (inside) allOut = false;
              else allIn = false;
            }
            if (allIn) {
              const deckWorld = DECK_TOP_M - this.waterLevelM + this.deckLift(cenE, cenN);
              this.emitDeckPiece(piece, pieceLen, deckWorld, liftM, chunkEast, chunkNorth, emit);
              continue;
            }
            if (!allOut) {
              const v0 = piece[0]!;
              const aE = v0.e;
              const aN = v0.n;
              const aY = v0.y;
              const d0 = this.vertInDeck[0] === 1;
              for (let i = 1; i < pieceLen - 1; i++) {
                const v1 = piece[i]!;
                const v2 = piece[i + 1]!;
                this.emitDeckStraddleTri(
                  aE,
                  aN,
                  aY,
                  d0,
                  v1.e,
                  v1.n,
                  v1.y,
                  this.vertInDeck[i] === 1,
                  v2.e,
                  v2.n,
                  v2.y,
                  this.vertInDeck[i + 1] === 1,
                  ir,
                  ic,
                  cE0,
                  invDE,
                  cNTop,
                  invDN,
                  flip,
                  side,
                  liftM,
                  chunkEast,
                  chunkNorth,
                  emit,
                  0,
                );
              }
              continue;
            }
          }

          const maybeWater = Boolean(this.shorelineClip && this.shorelineClip.overlapsWaterMask(pMinE, pMaxE, pMinN, pMaxN));
          if (maybeWater && this.shorelineClip!.isInWater(cenE, cenN)) {
            continue;
          }
          if (maybeWater) {
            const lift = this.poolLift(cenE, cenN);
            for (let i = 0; i < pieceLen; i++) {
              const pv = piece[i]!;
              if (this.shorelineClip!.isInWater(pv.e, pv.n)) {
                if (pv.y > BED_DEPTH_M + lift) pv.y = BED_DEPTH_M + lift;
              }
            }
          }

          this.emitLandPiece(piece, pieceLen, liftM, chunkEast, chunkNorth, emit, maybeWater);
        }
      }
    }
  }
}
