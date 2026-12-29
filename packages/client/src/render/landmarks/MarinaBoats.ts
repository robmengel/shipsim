// Instanced moored recreational boats populated along narrowed timber marina docks.
// Strictly caps occupancy at <= 80% per multi-slip dock and globally, checks open-water clearance
// against all islands/aprons/piers/docks, and prevents boat-to-boat overlaps via 2D SAT OBB checks.

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import {
  resolveTimberDockContour,
  type ShorelineData,
  type ShorelinePolygon,
} from '../terrain/ShorelineMesh';
import { PolygonMask } from '../terrain/ShorelineClip';
import type { TerrainPoolSplit } from '../terrain/Terrain';
import {
  RECREATIONAL_BOAT_ARCHETYPES,
  RECREATIONAL_BOAT_SPECS,
  buildRecreationalBoatGeometries,
  type RecreationalBoatArchetypeId,
} from '../vessels/RecreationalBoats';

export const MARINA_MAX_FILL_RATIO = 0.8;
const MAX_TOTAL_BOATS = 2500;
const OBSTACLE_CELL_M = 40;
const ACTIVE_CELL_M = 500;
const BOAT_CELL_M = 20;

export interface MarinaPopulationStats {
  dockCount: number;
  totalSlots: number;
  placedCount: number;
  fillRatio: number;
  maxMultiSlipDockFill: number;
  archetypeCounts: Record<RecreationalBoatArchetypeId, number>;
}

export interface MarinaBoatPlacementRecord {
  archetype: RecreationalBoatArchetypeId;
  east: number;
  north: number;
  psi: number;
  length: number;
  beam: number;
}

export interface MarinaBoatsHandle {
  group: THREE.Group;
  stats: MarinaPopulationStats;
  placements: readonly MarinaBoatPlacementRecord[];
  update: (simTime: number, hsM: number) => void;
  dispose: () => void;
}

interface Pt2 {
  x: number;
  y: number;
}

interface ObstaclePoly {
  pts: Pt2[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  isTimber: boolean;
  timberIdx: number;
}

interface Seg2 {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  polyIdx: number; // -1 for mainland seawall
}

interface PlacedBoatObb {
  cx: number;
  cy: number;
  fx: number; // forward unit vector in ENU (sin psi, cos psi)
  fy: number;
  rx: number; // starboard unit vector in ENU (cos psi, -sin psi)
  ry: number;
  halfL: number;
  halfB: number;
  radius: number;
  archetype: RecreationalBoatArchetypeId;
  y: number;
  psi: number;
  colorHex: string;
}

interface SlipCandidate {
  anchorX: number;
  anchorY: number;
  outX: number;
  outY: number;
  tanX: number;
  tanY: number;
  mode: 'perp' | 'parallel';
  maxBoatLen: number;
  maxBoatBeam: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function poolLiftY(east: number, north: number, poolSplit?: TerrainPoolSplit): number {
  if (!poolSplit) return 0;
  if (poolSplit.evalSurfaceY) return poolSplit.evalSurfaceY(east, north);
  const s = east * (poolSplit.axisE ?? 1) + north * (poolSplit.axisN ?? 0);
  const u = Math.max(0, Math.min(1, (25 - s) / 50));
  return (poolSplit.upperElevM ?? 0) * u * u * (3 - 2 * u);
}

function cellHash(cx: number, cy: number): number {
  return (cx + 16384) * 32768 + (cy + 16384);
}

function signedArea(pts: readonly Pt2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i]!;
    const p1 = pts[(i + 1) % pts.length]!;
    a += p0.x * p1.y - p1.x * p0.y;
  }
  return a;
}

function pointInPoly(x: number, y: number, pts: readonly Pt2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-18) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distSqToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-8) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  const qx = ax + dx * t;
  const qy = ay + dy * t;
  return (px - qx) ** 2 + (py - qy) ** 2;
}

function raySegDist(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number | null {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const qpx = ax - ox;
  const qpy = ay - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * dy - qpy * dx) / denom;
  if (t >= 0 && u >= 0 && u <= 1) return t;
  return null;
}

function obbOverlap(a: PlacedBoatObb, b: PlacedBoatObb, padM: number): boolean {
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const rSum = a.radius + b.radius + padM;
  if (dx * dx + dy * dy > rSum * rSum) return false;

  const axes: [number, number][] = [
    [a.fx, a.fy],
    [a.rx, a.ry],
    [b.fx, b.fy],
    [b.rx, b.ry],
  ];
  for (const [ax, ay] of axes) {
    const dist = Math.abs(dx * ax + dy * ay);
    const ra =
      (a.halfL + padM * 0.5) * Math.abs(a.fx * ax + a.fy * ay) +
      (a.halfB + padM * 0.5) * Math.abs(a.rx * ax + a.ry * ay);
    const rb =
      (b.halfL + padM * 0.5) * Math.abs(b.fx * ax + b.fy * ay) +
      (b.halfB + padM * 0.5) * Math.abs(b.rx * ax + b.ry * ay);
    if (dist > ra + rb) return false;
  }
  return true;
}

class ObstacleGrid {
  private readonly polys: ObstaclePoly[] = [];
  private readonly polyCells = new Map<number, number[]>();
  private readonly segCells = new Map<number, Seg2[]>();
  private readonly activeCells = new Set<number>();
  private readonly landMask: PolygonMask | null;

  constructor(timberDocks: readonly { idx: number; pts: Pt2[] }[], landMask: PolygonMask | null) {
    this.landMask = landMask;
    for (const dock of timberDocks) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of dock.pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const ax0 = Math.floor(minX / ACTIVE_CELL_M) - 1;
      const ax1 = Math.floor(maxX / ACTIVE_CELL_M) + 1;
      const ay0 = Math.floor(minY / ACTIVE_CELL_M) - 1;
      const ay1 = Math.floor(maxY / ACTIVE_CELL_M) + 1;
      for (let ax = ax0; ax <= ax1; ax++) {
        for (let ay = ay0; ay <= ay1; ay++) {
          this.activeCells.add(cellHash(ax, ay));
        }
      }
    }
  }

  private overlapsActive(minX: number, maxX: number, minY: number, maxY: number): boolean {
    const ax0 = Math.floor(minX / ACTIVE_CELL_M);
    const ax1 = Math.floor(maxX / ACTIVE_CELL_M);
    const ay0 = Math.floor(minY / ACTIVE_CELL_M);
    const ay1 = Math.floor(maxY / ACTIVE_CELL_M);
    for (let ax = ax0; ax <= ax1; ax++) {
      for (let ay = ay0; ay <= ay1; ay++) {
        if (this.activeCells.has(cellHash(ax, ay))) return true;
      }
    }
    return false;
  }

  addTimberPolygon(rawPts: readonly Pt2[], timberIdx: number): void {
    if (rawPts.length < 3) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const pts: Pt2[] = [];
    for (const p of rawPts) {
      pts.push({ x: p.x, y: p.y });
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const polyIdx = this.polys.length;
    this.polys.push({ pts, minX, maxX, minY, maxY, isTimber: true, timberIdx });

    const cx0 = Math.floor(minX / OBSTACLE_CELL_M);
    const cx1 = Math.floor(maxX / OBSTACLE_CELL_M);
    const cy0 = Math.floor(minY / OBSTACLE_CELL_M);
    const cy1 = Math.floor(maxY / OBSTACLE_CELL_M);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = cellHash(cx, cy);
        let arr = this.polyCells.get(k);
        if (!arr) {
          arr = [];
          this.polyCells.set(k, arr);
        }
        arr.push(polyIdx);
      }
    }

    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      this.addSeg({ ax: a.x, ay: a.y, bx: b.x, by: b.y, polyIdx });
    }
  }

  addObstacleRingSegments(pts: readonly Pt2[]): void {
    if (pts.length < 3) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (!this.overlapsActive(minX, maxX, minY, maxY)) return;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      this.addSegIfActive(a.x, a.y, b.x, b.y);
    }
  }

  addPolyline(pts: readonly Pt2[]): void {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      this.addSegIfActive(a.x, a.y, b.x, b.y);
    }
  }

  private addSegIfActive(ax: number, ay: number, bx: number, by: number): void {
    const minX = ax < bx ? ax : bx;
    const maxX = ax > bx ? ax : bx;
    const minY = ay < by ? ay : by;
    const maxY = ay > by ? ay : by;
    if (!this.overlapsActive(minX, maxX, minY, maxY)) return;
    this.addSeg({ ax, ay, bx, by, polyIdx: -1 });
  }

  private addSeg(seg: Seg2): void {
    const cx0 = Math.floor(Math.min(seg.ax, seg.bx) / OBSTACLE_CELL_M);
    const cx1 = Math.floor(Math.max(seg.ax, seg.bx) / OBSTACLE_CELL_M);
    const cy0 = Math.floor(Math.min(seg.ay, seg.by) / OBSTACLE_CELL_M);
    const cy1 = Math.floor(Math.max(seg.ay, seg.by) / OBSTACLE_CELL_M);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 400) return;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = cellHash(cx, cy);
        let arr = this.segCells.get(k);
        if (!arr) {
          arr = [];
          this.segCells.set(k, arr);
        }
        arr.push(seg);
      }
    }
  }

  isPointBlocked(x: number, y: number, marginM: number): boolean {
    if (this.landMask?.isInside(x, y)) return true;

    const cx = Math.floor(x / OBSTACLE_CELL_M);
    const cy = Math.floor(y / OBSTACLE_CELL_M);
    const localPolys = this.polyCells.get(cellHash(cx, cy));
    if (localPolys) {
      for (const idx of localPolys) {
        const p = this.polys[idx]!;
        if (x < p.minX || x > p.maxX || y < p.minY || y > p.maxY) continue;
        if (pointInPoly(x, y, p.pts)) return true;
      }
    }

    if (marginM > 0) {
      const mSq = marginM * marginM;
      const cx0 = Math.floor((x - marginM) / OBSTACLE_CELL_M);
      const cx1 = Math.floor((x + marginM) / OBSTACLE_CELL_M);
      const cy0 = Math.floor((y - marginM) / OBSTACLE_CELL_M);
      const cy1 = Math.floor((y + marginM) / OBSTACLE_CELL_M);
      for (let gx = cx0; gx <= cx1; gx++) {
        for (let gy = cy0; gy <= cy1; gy++) {
          const segs = this.segCells.get(cellHash(gx, gy));
          if (!segs) continue;
          for (const s of segs) {
            if (distSqToSeg(x, y, s.ax, s.ay, s.bx, s.by) < mSq) return true;
          }
        }
      }
    }
    return false;
  }

  rayClearWaterM(ox: number, oy: number, dx: number, dy: number, maxDistM: number, ignoreTimberIdx: number): number {
    // Reject immediately if point just outside the dock edge sits inside land/another pier.
    if (this.isPointBlocked(ox + dx * 0.85, oy + dy * 0.85, 0)) return 0;

    let best = maxDistM;
    const endX = ox + dx * maxDistM;
    const endY = oy + dy * maxDistM;
    const cx0 = Math.floor(Math.min(ox, endX) / OBSTACLE_CELL_M);
    const cx1 = Math.floor(Math.max(ox, endX) / OBSTACLE_CELL_M);
    const cy0 = Math.floor(Math.min(oy, endY) / OBSTACLE_CELL_M);
    const cy1 = Math.floor(Math.max(oy, endY) / OBSTACLE_CELL_M);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const segs = this.segCells.get(cellHash(cx, cy));
        if (!segs) continue;
        for (const s of segs) {
          if (s.polyIdx >= 0 && this.polys[s.polyIdx]!.isTimber && this.polys[s.polyIdx]!.timberIdx === ignoreTimberIdx) {
            continue;
          }
          const t = raySegDist(ox, oy, dx, dy, s.ax, s.ay, s.bx, s.by);
          if (t !== null && t > 0.15 && t < best) {
            best = t;
          }
        }
      }
    }
    return best;
  }
}

function emptyArchetypeCounts(): Record<RecreationalBoatArchetypeId, number> {
  return {
    'rec-sloop': 0,
    'rec-ketch': 0,
    'rec-cruiser': 0,
    'rec-yacht': 0,
    'rec-trawler': 0,
    'rec-runabout': 0,
    'rec-fishing': 0,
    'rec-pontoon': 0,
  };
}

function ringToPt2(ring: readonly [number, number][], geo: Geo): Pt2[] {
  const pts = ring.map(([lat, lon]) => {
    const [e, n] = geo.toLocal({ lat, lon });
    return { x: e, y: n };
  });
  if (pts.length >= 2) {
    const f = pts[0]!;
    const l = pts[pts.length - 1]!;
    if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-3) pts.pop();
  }
  return pts;
}

function attachMarinaBobShader(
  mat: THREE.MeshStandardMaterial,
  uTime: { value: number },
  uBobAmp: { value: number },
  key: string,
): void {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMarinaTime = uTime;
    shader.uniforms.uMarinaBobAmp = uBobAmp;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uMarinaTime;
        uniform float uMarinaBobAmp;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 mbPos = instanceMatrix[3].xz;
          float mbPhase = mbPos.x * 0.13 + mbPos.y * 0.19;
          float mbHeave = sin(uMarinaTime * 1.15 + mbPhase) * uMarinaBobAmp;
          float mbRoll = sin(uMarinaTime * 0.88 + mbPhase * 1.37) * min(0.032, uMarinaBobAmp * 0.36);
          float mbCr = cos(mbRoll);
          float mbSr = sin(mbRoll);
          float mbTx = transformed.x * mbCr - transformed.y * mbSr;
          float mbTy = transformed.x * mbSr + transformed.y * mbCr + mbHeave;
          transformed.x = mbTx;
          transformed.y = mbTy;
        #endif`,
      );
  };
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
}

export function buildMarinaBoatsGroup(
  data: ShorelineData,
  geo: Geo,
  poolSplit?: TerrainPoolSplit,
): MarinaBoatsHandle {
  const group = new THREE.Group();
  group.name = 'marina-boats';
  const uTime = { value: 0 };
  const uBobAmp = { value: 0.03 };

  const rng = mulberry32(hashString(`marina:${data.lake}:v1`) || 20261228);
  const timberDocks: { idx: number; pts: Pt2[] }[] = [];
  const nonTimberStructures: ShorelinePolygon[] = [];

  for (const s of data.structures ?? []) {
    if (s.kind === 'timber') {
      const contour = resolveTimberDockContour(s, geo);
      const pts = contour.map((v) => ({ x: v.x, y: v.y }));
      timberDocks.push({ idx: timberDocks.length, pts });
    } else {
      nonTimberStructures.push(s);
    }
  }

  const landPolys: ShorelinePolygon[] = [
    ...(data.islands ?? []),
    ...(data.coastalAprons ?? []),
    ...nonTimberStructures,
  ];
  const landMask = landPolys.length > 0 ? new PolygonMask(landPolys, geo) : null;
  const grid = new ObstacleGrid(timberDocks, landMask);

  for (const dock of timberDocks) {
    grid.addTimberPolygon(dock.pts, dock.idx);
  }
  for (const poly of landPolys) {
    grid.addObstacleRingSegments(ringToPt2(poly.outer, geo));
  }
  for (const wall of data.mainlandWalls ?? []) {
    grid.addPolyline(ringToPt2(wall, geo));
  }

  const boatGrid = new Map<number, PlacedBoatObb[]>();
  const placements: PlacedBoatObb[] = [];
  const placedRecords: MarinaBoatPlacementRecord[] = [];
  const dockSlotTotals: number[] = [];
  const dockPlacedLists: PlacedBoatObb[][] = [];
  let totalSlots = 0;

  const insertBoat = (b: PlacedBoatObb): void => {
    const r = b.radius + 1.0;
    const cx0 = Math.floor((b.cx - r) / BOAT_CELL_M);
    const cx1 = Math.floor((b.cx + r) / BOAT_CELL_M);
    const cy0 = Math.floor((b.cy - r) / BOAT_CELL_M);
    const cy1 = Math.floor((b.cy + r) / BOAT_CELL_M);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = cellHash(cx, cy);
        let arr = boatGrid.get(k);
        if (!arr) {
          arr = [];
          boatGrid.set(k, arr);
        }
        arr.push(b);
      }
    }
  };

  const overlapsAnyBoat = (cand: PlacedBoatObb): boolean => {
    const pad = 0.6;
    const r = cand.radius + pad + 8.5;
    const cx0 = Math.floor((cand.cx - r) / BOAT_CELL_M);
    const cx1 = Math.floor((cand.cx + r) / BOAT_CELL_M);
    const cy0 = Math.floor((cand.cy - r) / BOAT_CELL_M);
    const cy1 = Math.floor((cand.cy + r) / BOAT_CELL_M);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const arr = boatGrid.get(cellHash(cx, cy));
        if (!arr) continue;
        for (const other of arr) {
          if (obbOverlap(cand, other, pad)) return true;
        }
      }
    }
    return false;
  };

  for (const dock of timberDocks) {
    const pts = dock.pts;
    if (pts.length < 3) continue;
    const ccw = signedArea(pts) > 0;
    const candidates: SlipCandidate[] = [];

    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i]!;
      const p1 = pts[(i + 1) % pts.length]!;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const edgeLen = Math.hypot(dx, dy);
      if (edgeLen < 12.0) continue;

      const tanX = dx / edgeLen;
      const tanY = dy / edgeLen;
      // Outward normal: right of CCW edge, left of CW edge.
      const outX = ccw ? tanY : -tanY;
      const outY = ccw ? -tanX : tanX;

      const probeCount = edgeLen >= 50 ? 5 : 3;
      let minClear = 40;
      let landSide = false;
      for (let k = 0; k < probeCount; k++) {
        const f = 0.16 + (0.68 * k) / Math.max(1, probeCount - 1);
        const px = p0.x + dx * f;
        const py = p0.y + dy * f;
        const clear = grid.rayClearWaterM(px, py, outX, outY, 40, dock.idx);
        if (clear < minClear) minClear = clear;
        if (k === Math.floor(probeCount / 2) && clear < 2.2) {
          landSide = true;
        }
      }
      if (landSide || minClear < 5.5) continue;

      const usable = edgeLen - 4.4;
      if (usable < 7.6) continue;

      if (minClear >= 15.5 && edgeLen >= 22.0) {
        const maxBoatLen = Math.min(14.8, Math.max(7.4, minClear * 0.44));
        const pitch = 5.4;
        const count = Math.floor(usable / pitch);
        const startOffset = 2.2 + 0.5 * (usable - (count - 1) * pitch);
        for (let s = 0; s < count; s++) {
          const along = startOffset + s * pitch;
          candidates.push({
            anchorX: p0.x + tanX * along,
            anchorY: p0.y + tanY * along,
            outX,
            outY,
            tanX,
            tanY,
            mode: 'perp',
            maxBoatLen,
            maxBoatBeam: 4.55,
          });
        }
      } else {
        const maxBoatLen = Math.min(13.8, Math.max(7.4, edgeLen - 4.0));
        const maxBoatBeam = Math.min(4.55, minClear * 0.42);
        if (maxBoatBeam < 2.45) continue;
        const pitch = 13.5;
        const count = Math.max(1, Math.floor(usable / pitch));
        const startOffset = 2.2 + 0.5 * (usable - (count - 1) * pitch);
        for (let s = 0; s < count; s++) {
          const along = startOffset + s * pitch;
          candidates.push({
            anchorX: p0.x + tanX * along,
            anchorY: p0.y + tanY * along,
            outX,
            outY,
            tanX,
            tanY,
            mode: 'parallel',
            maxBoatLen,
            maxBoatBeam,
          });
        }
      }
    }

    const cap = candidates.length;
    if (cap === 0) continue;
    totalSlots += cap;
    dockSlotTotals.push(cap);
    const dockBoats: PlacedBoatObb[] = [];
    dockPlacedLists.push(dockBoats);

    const dockTargetFrac = 0.44 + rng() * 0.34; // strictly <= 0.78
    const dockLimit =
      cap >= 2
        ? Math.min(Math.floor(cap * dockTargetFrac), Math.floor(cap * MARINA_MAX_FILL_RATIO))
        : rng() < 0.55
          ? 1
          : 0;
    if (dockLimit <= 0) continue;

    shuffleInPlace(candidates, rng);

    for (const cand of candidates) {
      if (dockBoats.length >= dockLimit || placements.length >= MAX_TOTAL_BOATS) break;

      const eligible = RECREATIONAL_BOAT_ARCHETYPES.filter((id) => {
        const sp = RECREATIONAL_BOAT_SPECS[id];
        return sp.length <= cand.maxBoatLen && sp.beam <= cand.maxBoatBeam;
      });
      if (eligible.length === 0) continue;

      let totalW = 0;
      for (const id of eligible) totalW += RECREATIONAL_BOAT_SPECS[id].spawnWeight;
      let pick = rng() * totalW;
      let chosen: RecreationalBoatArchetypeId = eligible[0]!;
      for (const id of eligible) {
        pick -= RECREATIONAL_BOAT_SPECS[id].spawnWeight;
        if (pick <= 0) {
          chosen = id;
          break;
        }
      }

      const spec = RECREATIONAL_BOAT_SPECS[chosen];
      const halfL = spec.length * 0.5;
      const halfB = spec.beam * 0.5;

      let psi: number;
      let cx: number;
      let cy: number;
      if (cand.mode === 'perp') {
        const jitterRad = ((rng() - 0.5) * 5.0 * Math.PI) / 180;
        const bowOut = rng() < 0.58;
        const dirE = bowOut ? cand.outX : -cand.outX;
        const dirN = bowOut ? cand.outY : -cand.outY;
        psi = Math.atan2(dirE, dirN) + jitterRad;
        cx = cand.anchorX + cand.outX * (halfL + 0.7);
        cy = cand.anchorY + cand.outY * (halfL + 0.7);
      } else {
        const jitterRad = ((rng() - 0.5) * 4.0 * Math.PI) / 180;
        const fwd = rng() < 0.5 ? 1 : -1;
        psi = Math.atan2(cand.tanX * fwd, cand.tanY * fwd) + jitterRad;
        cx = cand.anchorX + cand.outX * (halfB + 0.7);
        cy = cand.anchorY + cand.outY * (halfB + 0.7);
      }

      const fx = Math.sin(psi);
      const fy = Math.cos(psi);
      const rx = Math.cos(psi);
      const ry = -Math.sin(psi);

      // Verify padded boat footprint stays strictly in open water (zero clipping against docks/islands/aprons/piers).
      const testPts: [number, number][] = [
        [cx, cy],
        [cx + fx * (halfL + 0.35), cy + fy * (halfL + 0.35)],
        [cx - fx * (halfL + 0.35), cy - fy * (halfL + 0.35)],
        [cx + rx * (halfB + 0.3), cy + ry * (halfB + 0.3)],
        [cx - rx * (halfB + 0.3), cy - ry * (halfB + 0.3)],
        [cx + fx * halfL * 0.7 + rx * halfB, cy + fy * halfL * 0.7 + ry * halfB],
        [cx + fx * halfL * 0.7 - rx * halfB, cy + fy * halfL * 0.7 - ry * halfB],
        [cx - fx * halfL * 0.7 + rx * halfB, cy - fy * halfL * 0.7 + ry * halfB],
        [cx - fx * halfL * 0.7 - rx * halfB, cy - fy * halfL * 0.7 - ry * halfB],
      ];
      let blocked = false;
      for (const [tx, ty] of testPts) {
        if (grid.isPointBlocked(tx, ty, 0.25)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const obb: PlacedBoatObb = {
        cx,
        cy,
        fx,
        fy,
        rx,
        ry,
        halfL,
        halfB,
        radius: Math.hypot(halfL, halfB),
        archetype: chosen,
        y: poolLiftY(cx, cy, poolSplit),
        psi,
        colorHex: spec.hullPalette[Math.floor(rng() * spec.hullPalette.length)] ?? spec.hullPalette[0]!,
      };
      if (overlapsAnyBoat(obb)) continue;

      insertBoat(obb);
      placements.push(obb);
      dockBoats.push(obb);
    }
  }

  // Hard global <= 80% invariant guard.
  const globalCap = Math.floor(totalSlots * MARINA_MAX_FILL_RATIO);
  if (totalSlots > 0 && placements.length > globalCap) {
    placements.length = globalCap;
  }

  const byArch = new Map<RecreationalBoatArchetypeId, PlacedBoatObb[]>();
  const archetypeCounts = emptyArchetypeCounts();
  for (const p of placements) {
    archetypeCounts[p.archetype]++;
    let arr = byArch.get(p.archetype);
    if (!arr) {
      arr = [];
      byArch.set(p.archetype, arr);
    }
    arr.push(p);
    placedRecords.push({
      archetype: p.archetype,
      east: p.cx,
      north: p.cy,
      psi: p.psi,
      length: p.halfL * 2,
      beam: p.halfB * 2,
    });
  }

  let maxMultiSlipDockFill = 0;
  for (let i = 0; i < dockSlotTotals.length; i++) {
    const cap = dockSlotTotals[i]!;
    if (cap >= 2) {
      const f = dockPlacedLists[i]!.length / cap;
      if (f > maxMultiSlipDockFill) maxMultiSlipDockFill = f;
    }
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const geosToDispose: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  for (const [archId, list] of byArch) {
    if (list.length === 0) continue;
    const { accentGeo, trimGeo } = buildRecreationalBoatGeometries(archId);
    geosToDispose.push(accentGeo, trimGeo);

    const hullMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: archId === 'rec-runabout' ? 0.28 : 0.42,
      metalness: archId === 'rec-pontoon' ? 0.14 : 0.08,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.14,
    });
    attachMarinaBobShader(hullMat, uTime, uBobAmp, 'shipsim-marina-hull-bob-v1');
    attachMarinaBobShader(trimMat, uTime, uBobAmp, 'shipsim-marina-trim-bob-v1');
    matsToDispose.push(hullMat, trimMat);

    const hullMesh = new THREE.InstancedMesh(accentGeo, hullMat, list.length);
    const trimMesh = new THREE.InstancedMesh(trimGeo, trimMat, list.length);
    hullMesh.name = `marina-boats-${archId}-hull`;
    trimMesh.name = `marina-boats-${archId}-trim`;
    hullMesh.receiveShadow = true;
    trimMesh.receiveShadow = true;
    hullMesh.frustumCulled = false;
    trimMesh.frustumCulled = false;

    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      dummy.position.set(b.cx, b.y, -b.cy);
      dummy.rotation.set(0, -b.psi, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      hullMesh.setMatrixAt(i, dummy.matrix);
      trimMesh.setMatrixAt(i, dummy.matrix);
      hullMesh.setColorAt(i, color.set(b.colorHex));
    }
    hullMesh.instanceMatrix.needsUpdate = true;
    trimMesh.instanceMatrix.needsUpdate = true;
    if (hullMesh.instanceColor) hullMesh.instanceColor.needsUpdate = true;
    group.add(hullMesh, trimMesh);
  }

  const stats: MarinaPopulationStats = {
    dockCount: timberDocks.length,
    totalSlots,
    placedCount: placements.length,
    fillRatio: totalSlots > 0 ? placements.length / totalSlots : 0,
    maxMultiSlipDockFill,
    archetypeCounts,
  };
  group.userData.marinaStats = stats;

  return {
    group,
    stats,
    placements: placedRecords,
    update(simTime: number, hsM: number): void {
      uTime.value = simTime;
      uBobAmp.value = Math.min(0.1, Math.max(0.015, 0.02 + hsM * 0.028));
    },
    dispose(): void {
      for (const g of geosToDispose) g.dispose();
      for (const m of matsToDispose) m.dispose();
    },
  };
}
