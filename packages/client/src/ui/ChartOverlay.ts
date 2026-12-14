// 2D nautical chart minimap with depth-contour shading, shipping channel, wake trail, and own-ship icon.

import type { LockComplexSnapshot, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { bridgeChartSegmentLocal, GREAT_LAKES_BRIDGES } from '../render/landmarks/Bridges';
import type { EncMarkerColor, EncMarkerKind, ShorelineData, ShorelinePolygon } from '../render/terrain/ShorelineMesh';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { DEG } from '@shipsim/sim-core/shared/units';
import { BARGE_BOW_FRAC, TUG_BITT_FRAC } from '@shipsim/sim-core/sim/tugbarge/couplings/Hawser';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';

interface ChartPolygon {
  outer: [number, number][];
  holes: [number, number][][];
  stroke: boolean;
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

interface ChartPolyline {
  pts: [number, number][];
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

function aabbOf(pts: readonly [number, number][]): { minE: number; maxE: number; minN: number; maxN: number } {
  let minE = Infinity;
  let maxE = -Infinity;
  let minN = Infinity;
  let maxN = -Infinity;
  for (const [e, n] of pts) {
    if (e < minE) minE = e;
    if (e > maxE) maxE = e;
    if (n < minN) minN = n;
    if (n > maxN) maxN = n;
  }
  return { minE, maxE, minN, maxN };
}

function toChartPolygon(poly: ShorelinePolygon, geo: Geo, stroke: boolean): ChartPolygon | null {
  if (poly.outer.length < 4) return null;
  const outer = poly.outer.map(([lat, lon]) => geo.toLocal({ lat, lon }));
  const holes = (poly.holes ?? [])
    .filter((ring) => ring.length >= 4)
    .map((ring) => ring.map(([lat, lon]) => geo.toLocal({ lat, lon })));
  return { outer, holes, stroke, ...aabbOf(outer) };
}

const RANGES_KM = [0.8, 2, 5, 12, 28];
const SIZE_PX = 176;

export class ChartOverlay {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly rangeTxt: HTMLElement;
  private chartBitmap: HTMLCanvasElement | null = null;
  private df: DepthField | null = null;
  private geo: Geo | null = null;
  private bathyBounds: GridBounds | undefined;
  private waterLevelM = 0;
  private shorePolys: ChartPolygon[] = [];
  private structPolys: ChartPolygon[] = [];
  private shoreWalls: ChartPolyline[] = [];
  private bridgeLines: { a: [number, number]; b: [number, number]; minE: number; maxE: number; minN: number; maxN: number }[] = [];
  private markerPts: { e: number; n: number; kind: EncMarkerKind; color: EncMarkerColor }[] = [];
  private westE = 0;
  private eastE = 1;
  private northN = 1;
  private southN = 0;
  private channelLocal: [number, number][] = [];
  private readonly trail: [number, number][] = [];
  private rangeIdx = 2; // 5 km default
  private visible = true;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'panel br';

    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE_PX;
    this.canvas.height = SIZE_PX;
    this.canvas.style.display = 'block';
    this.canvas.style.borderRadius = '4px';
    this.canvas.style.background = '#0d2a36';
    this.root.appendChild(this.canvas);

    const footer = document.createElement('div');
    footer.className = 'lbl';
    footer.style.marginTop = '5px';
    footer.style.fontSize = '11px';
    footer.style.display = 'flex';
    footer.style.alignItems = 'center';
    footer.style.justifyContent = 'space-between';
    footer.style.gap = '6px';
    footer.style.pointerEvents = 'auto';

    const makeZoomBtn = (txt: string, fn: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-mini';
      b.textContent = txt;
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        b.blur();
        fn();
      });
      footer.appendChild(b);
    };

    makeZoomBtn('−', () => this.zoomOut());
    this.rangeTxt = document.createElement('span');
    this.rangeTxt.textContent = '5 km';
    footer.appendChild(this.rangeTxt);
    makeZoomBtn('+', () => this.zoomIn());

    this.root.appendChild(footer);

    parent.appendChild(this.root);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
  }

  setBathymetry(df: DepthField, geo: Geo, waterLevelM = 0, bounds?: GridBounds): void {
    this.df = df;
    this.geo = geo;
    this.waterLevelM = waterLevelM;
    this.bathyBounds = bounds;
    this.rebuildChartBitmap();
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
    if (this.df && this.geo) this.rebuildChartBitmap();
  }

  setShoreline(data: ShorelineData | null, geo: Geo): void {
    this.shorePolys = [];
    this.structPolys = [];
    this.shoreWalls = [];
    this.markerPts = [];
    if (!data) return;
    for (const apron of data.coastalAprons ?? []) {
      const poly = toChartPolygon(apron, geo, false);
      if (poly) this.shorePolys.push(poly);
    }
    for (const island of data.islands ?? []) {
      const poly = toChartPolygon(island, geo, true);
      if (poly) this.shorePolys.push(poly);
    }
    for (const structure of data.structures ?? []) {
      const poly = toChartPolygon(structure, geo, true);
      if (poly) this.structPolys.push(poly);
    }
    for (const wall of data.mainlandWalls ?? []) {
      if (wall.length < 2) continue;
      const pts = wall.map(([lat, lon]) => geo.toLocal({ lat, lon }));
      this.shoreWalls.push({ pts, ...aabbOf(pts) });
    }
    for (const m of data.markers ?? []) {
      const [e, n] = geo.toLocal({ lat: m.lat, lon: m.lon });
      this.markerPts.push({ e, n, kind: m.kind, color: m.color });
    }
  }

  setBridges(lake: LakeId, geo: Geo): void {
    this.bridgeLines = GREAT_LAKES_BRIDGES.filter((b) => b.lakes.includes(lake)).map((b) => {
      const [a, endB] = bridgeChartSegmentLocal(b, geo);
      return {
        a,
        b: endB,
        minE: Math.min(a[0], endB[0]),
        maxE: Math.max(a[0], endB[0]),
        minN: Math.min(a[1], endB[1]),
        maxN: Math.max(a[1], endB[1]),
      };
    });
  }

  private rebuildChartBitmap(): void {
    const df = this.df;
    const geo = this.geo;
    if (!df || !geo) return;
    const m = df.manifest;
    const b = this.bathyBounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    const rows = b.r1 - b.r0 + 1;
    const cols = b.c1 - b.c0 + 1;
    [this.westE, this.northN] = geo.toLocal({ lat: m.ulLat - b.r0 * m.dLat, lon: m.ulLon + b.c0 * m.dLon });
    [this.eastE, this.southN] = geo.toLocal({
      lat: m.ulLat - b.r1 * m.dLat,
      lon: m.ulLon + b.c1 * m.dLon,
    });

    const bmp = document.createElement('canvas');
    bmp.width = cols;
    bmp.height = rows;
    const bctx = bmp.getContext('2d');
    if (!bctx) return;

    const img = bctx.createImageData(cols, rows);
    const d = img.data;
    for (let ir = 0; ir < rows; ir++) {
      const r = b.r0 + ir;
      for (let ic = 0; ic < cols; ic++) {
        const c = b.c0 + ic;
        const vis = df.sampleCellForVisual(r, c, this.waterLevelM);
        const relElev = vis.anyWater
          ? -vis.maxWaterDepth
          : vis.elev === null
            ? null
            : vis.elev - this.waterLevelM;
        let R = 247;
        let G = 251;
        let B = 253; // #f7fbfd deep / unloaded water
        if (relElev !== null) {
          if (relElev >= 0) {
            R = 216;
            G = 207;
            B = 168; // #d8cfa8 land
          } else {
            const h = -relElev;
            if (h < 2.5) {
              R = 107;
              G = 184;
              B = 223; // #6bb8df shoal danger (<8 ft)
            } else if (h < 5.0) {
              R = 163;
              G = 212;
              B = 237; // #a3d4ed shoal (<16 ft)
            } else if (h < 7.8) {
              R = 213;
              G = 234;
              B = 246; // #d5eaf6 marginal shoal (<25.6 ft)
            }
          }
        }
        const i = (ir * cols + ic) * 4;
        d[i] = R;
        d[i + 1] = G;
        d[i + 2] = B;
        d[i + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);
    this.chartBitmap = bmp;
  }

  setChannel(waypointsLocal: [number, number][]): void {
    this.channelLocal = waypointsLocal;
  }

  clearTrail(): void {
    this.trail.length = 0;
  }

  getTrailSnapshot(maxPoints = 120): [number, number][] {
    const start = Math.max(0, this.trail.length - maxPoints);
    return this.trail.slice(start).map(([e, n]) => [Math.round(e * 10) / 10, Math.round(n * 10) / 10]);
  }

  setTrail(points: readonly [number, number][]): void {
    this.trail.length = 0;
    for (const [e, n] of points.slice(-250)) {
      this.trail.push([e, n]);
    }
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.style.display = this.visible ? '' : 'none';
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  zoomIn(): void {
    this.rangeIdx = Math.max(0, this.rangeIdx - 1);
  }

  zoomOut(): void {
    this.rangeIdx = Math.min(RANGES_KM.length - 1, this.rangeIdx + 1);
  }

  setRangeIdx(idx: number): void {
    this.rangeIdx = Math.max(0, Math.min(RANGES_KM.length - 1, idx));
  }

  update(v: VesselSnapshot | undefined, world?: WorldSnapshot): void {
    if (!this.visible || !v) return;

    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(v.east - last[0], v.north - last[1]) >= 20) {
      this.trail.push([v.east, v.north]);
      if (this.trail.length > 250) this.trail.shift();
    }

    const rangeKm = RANGES_KM[this.rangeIdx]!;
    const halfM = (rangeKm * 1000) / 2;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, SIZE_PX, SIZE_PX);
    ctx.fillStyle = '#0d2a36';
    ctx.fillRect(0, 0, SIZE_PX, SIZE_PX);

    const toPx = (east: number, north: number): [number, number] => [
      ((east - (v.east - halfM)) / (2 * halfM)) * SIZE_PX,
      ((v.north + halfM - north) / (2 * halfM)) * SIZE_PX,
    ];

    if (this.chartBitmap) {
      const w = this.chartBitmap.width;
      const h = this.chartBitmap.height;
      const widthM = this.eastE - this.westE;
      const heightM = this.northN - this.southN;
      const sx = ((v.east - halfM - this.westE) / widthM) * w;
      const sy = ((this.northN - (v.north + halfM)) / heightM) * h;
      const sw = ((2 * halfM) / widthM) * w;
      const sh = ((2 * halfM) / heightM) * h;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.chartBitmap, sx, sy, sw, sh, 0, 0, SIZE_PX, SIZE_PX);
    }

    if (
      this.shorePolys.length > 0 ||
      this.structPolys.length > 0 ||
      this.shoreWalls.length > 0 ||
      this.bridgeLines.length > 0
    ) {
      const viewMinE = v.east - halfM;
      const viewMaxE = v.east + halfM;
      const viewMinN = v.north - halfM;
      const viewMaxN = v.north + halfM;
      const traceRing = (ring: readonly [number, number][]) => {
        ring.forEach(([east, north], i) => {
          const [px, py] = toPx(east, north);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      };

      ctx.save();
      ctx.fillStyle = '#d8cfa8';
      ctx.strokeStyle = '#746b4c';
      ctx.lineWidth = 1;
      for (const poly of this.shorePolys) {
        if (poly.maxE < viewMinE || poly.minE > viewMaxE || poly.maxN < viewMinN || poly.minN > viewMaxN) {
          continue;
        }
        ctx.beginPath();
        traceRing(poly.outer);
        for (const hole of poly.holes) traceRing(hole);
        ctx.fill('evenodd');
        if (poly.stroke) ctx.stroke();
      }
      ctx.fillStyle = '#8d9490';
      ctx.strokeStyle = '#505654';
      for (const poly of this.structPolys) {
        if (poly.maxE < viewMinE || poly.minE > viewMaxE || poly.maxN < viewMinN || poly.minN > viewMaxN) {
          continue;
        }
        ctx.beginPath();
        traceRing(poly.outer);
        for (const hole of poly.holes) traceRing(hole);
        ctx.fill('evenodd');
        ctx.stroke();
      }
      ctx.strokeStyle = '#746b4c';
      for (const wall of this.shoreWalls) {
        if (wall.maxE < viewMinE || wall.minE > viewMaxE || wall.maxN < viewMinN || wall.minN > viewMaxN) {
          continue;
        }
        ctx.beginPath();
        wall.pts.forEach(([east, north], i) => {
          const [px, py] = toPx(east, north);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
      for (const br of this.bridgeLines) {
        if (br.maxE < viewMinE || br.minE > viewMaxE || br.maxN < viewMinN || br.minN > viewMaxN) {
          continue;
        }
        const [ax, ay] = toPx(br.a[0], br.a[1]);
        const [bx, by] = toPx(br.b[0], br.b[1]);
        ctx.lineCap = 'butt';
        ctx.strokeStyle = '#2b3137';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.strokeStyle = '#ced5da';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Channel centerline
    if (this.channelLocal.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(210, 48, 138, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      this.channelLocal.forEach(([e, n], i) => {
        const [px, py] = toPx(e, n);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // ENC buoys & beacons
    if (rangeKm <= 12 && this.markerPts.length > 0) {
      const viewMinE = v.east - halfM;
      const viewMaxE = v.east + halfM;
      const viewMinN = v.north - halfM;
      const viewMaxN = v.north + halfM;
      ctx.save();
      ctx.strokeStyle = '#101820';
      ctx.lineWidth = 0.7;
      for (const m of this.markerPts) {
        if (m.e < viewMinE || m.e > viewMaxE || m.n < viewMinN || m.n > viewMaxN) continue;
        const [px, py] = toPx(m.e, m.n);
        ctx.fillStyle =
          m.color === 'red'
            ? '#e03a32'
            : m.color === 'green'
              ? '#1fb852'
              : m.color === 'yellow'
                ? '#e8c43a'
                : '#f2f5f7';
        if (m.kind === 'beacon') {
          ctx.fillRect(px - 1.8, py - 1.8, 3.6, 3.6);
          ctx.strokeRect(px - 1.8, py - 1.8, 3.6, 3.6);
        } else {
          ctx.beginPath();
          ctx.arc(px, py, 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (world?.locks) {
      this.drawLocksOverlay(ctx, world.locks, toPx);
    }

    // Breadcrumb trail
    if (this.trail.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(20, 90, 140, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      this.trail.forEach(([e, n], i) => {
        const [px, py] = toPx(e, n);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Active hawser towlines (player & NPC) + non-player vessels (player's barge & AIS traffic).
    const pxPerM = SIZE_PX / (2 * halfM);
    for (const hawser of world?.couplings ?? []) {
      if (hawser.type !== 'hawser' || (hawser.status !== 'coupled' && hawser.status !== 'warning')) continue;
      const tug = world!.vessels.find((x) => x.id === hawser.tugId);
      const barge = world!.vessels.find((x) => x.id === hawser.bargeId);
      if (!tug || !barge) continue;
      const tBittE = tug.east + TUG_BITT_FRAC * tug.lengthM * Math.sin(tug.heading);
      const tBittN = tug.north + TUG_BITT_FRAC * tug.lengthM * Math.cos(tug.heading);
      const bBowE = barge.east + BARGE_BOW_FRAC * barge.lengthM * Math.sin(barge.heading);
      const bBowN = barge.north + BARGE_BOW_FRAC * barge.lengthM * Math.cos(barge.heading);
      const [p0x, p0y] = toPx(tBittE, tBittN);
      const [p1x, p1y] = toPx(bBowE, bBowN);
      ctx.save();
      ctx.strokeStyle = hawser.loadRatio >= 0.75 ? '#ffd257' : '#d8e3eb';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.lineTo(p1x, p1y);
      ctx.stroke();
      ctx.restore();
    }

    if (world) {
      for (const other of world.vessels) {
        if (other.id === v.id) continue;
        const [ox, oy] = toPx(other.east, other.north);
        const halfL = Math.max((other.lengthM / 2) * pxPerM, 4.5);
        const halfB = Math.max((other.beamM / 2) * pxPerM, 2.0);
        ctx.save();
        ctx.translate(ox, oy);
        ctx.rotate(other.heading);
        ctx.fillStyle =
          other.damage.isGrounded || other.damage.isBroken
            ? '#e03a32'
            : other.isNpc
              ? '#35c9d8'
              : '#9c4328';
        ctx.strokeStyle = '#111820';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, -halfL);
        ctx.lineTo(halfB, -halfL * 0.65);
        ctx.lineTo(halfB, halfL);
        ctx.lineTo(-halfB, halfL);
        ctx.lineTo(-halfB, -halfL * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (other.isNpc && !other.id.endsWith('-barge') && Math.hypot(other.u, other.v) > 0.3) {
          const leaderPx = Math.min(Math.max(Math.hypot(other.u, other.v) * 0.8, 3), 9);
          ctx.strokeStyle = '#7be6f0';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(0, -halfL);
          ctx.lineTo(0, -halfL - leaderPx);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Own-ship chevron centered in the chart.
    ctx.save();
    ctx.translate(SIZE_PX / 2, SIZE_PX / 2);
    ctx.rotate(v.heading);
    ctx.fillStyle = v.damage.isGrounded ? '#e03a32' : '#d67a16';
    ctx.strokeStyle = '#111820';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this.rangeTxt.textContent = `${rangeKm} km`;
  }

  private drawLocksOverlay(
    ctx: CanvasRenderingContext2D,
    locks: LockComplexSnapshot,
    toPx: (east: number, north: number) => [number, number],
  ): void {
    const axRad = locks.originHeadingDeg * DEG;
    const axE = Math.sin(axRad);
    const axN = Math.cos(axRad);
    const stE = Math.cos(axRad);
    const stN = -Math.sin(axRad);
    const toWorld = (s: number, t: number): [number, number] => [
      locks.originEast + s * axE + t * stE,
      locks.originNorth + s * axN + t * stN,
    ];

    const poly = (pts: [number, number][], fill?: string, stroke?: string, lw = 1.2) => {
      ctx.beginPath();
      pts.forEach(([s, t], i) => {
        const [e, n] = toWorld(s, t);
        const [px, py] = toPx(e, n);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.stroke();
      }
    };

    ctx.save();
    if (locks.complexId === 'chicago') {
      // North Pier & Controlling Works wall + South Guide Pier & SW Wing Wall
      poly(
        [
          [-112, -24.6],
          [139, -24.6],
          [139, -12.19],
          [-112, -12.19],
        ],
        '#9ea3a6',
        '#2c3438',
        1,
      );
      poly(
        [
          [-112, 12.19],
          [314, 12.19],
          [314, 24.4],
          [-112, 24.4],
          [-275, 35],
          [-275, 29],
        ],
        '#9ea3a6',
        '#2c3438',
        1,
      );
    } else {
      // Center island + approach piers
      poly(
        [
          [-603, 16.77],
          [603, 16.77],
          [603, 44.77],
          [-603, 44.77],
        ],
        '#9ea3a6',
        '#2c3438',
        1,
      );
      // North Poe wall & South Guide wall
      poly(
        [
          [-195, -24],
          [195, -24],
          [195, -16.77],
          [-195, -16.77],
        ],
        '#9ea3a6',
        '#2c3438',
        0.8,
      );
      poly(
        [
          [-460, 69.15],
          [460, 69.15],
          [460, 78],
          [-460, 78],
        ],
        '#9ea3a6',
        '#2c3438',
        0.8,
      );
    }

    // Highlight chambers and West/East miter gates
    for (const ch of locks.locks) {
      const hs = ch.lengthM / 2;
      const t0 = ch.tCenterM - ch.widthM / 2;
      const t1 = ch.tCenterM + ch.widthM / 2;
      const isActive = ch.id === locks.activeLockId;
      poly(
        [
          [-hs, t0],
          [hs, t0],
          [hs, t1],
          [-hs, t1],
        ],
        isActive ? 'rgba(63, 167, 224, 0.28)' : 'rgba(63, 167, 224, 0.14)',
        isActive ? '#3fa7e0' : '#4a6575',
        isActive ? 1.5 : 1,
      );

      for (const [gs, open] of [
        [-hs, ch.westGateOpen],
        [hs, ch.eastGateOpen],
      ] as const) {
        const [e0, n0] = toWorld(gs, t0);
        const [e1, n1] = toWorld(gs, t1);
        const [p0x, p0y] = toPx(e0, n0);
        const [p1x, p1y] = toPx(e1, n1);
        ctx.strokeStyle = open > 0.85 ? '#3ae87b' : '#ff453a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
