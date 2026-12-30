// Marine Radar & ARPA PPI instrument: rotating X-band sweep, cached land/bridge/lock/buoy returns,
// sea clutter, North-Up/Head-Up/Course-Up modes, EBL/VRM hover cursor, and ARPA target telemetry.

import {
  DEFAULT_ARPA_GUARD,
  METERS_PER_NM,
  RADAR_RANGES_NM,
  type ArpaEvaluationResult,
  type ArpaTargetMetrics,
  type ArpaVectorMode,
  type RadarRangeNm,
} from '@shipsim/sim-core';
import type { LockComplexSnapshot, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { DEG, radToDeg } from '@shipsim/sim-core/shared/units';
import { clamp, wrap2Pi } from '@shipsim/sim-core/sim/core/math';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { augmentStClairShorelineForBelleIsle } from '../../render/landmarks/BelleIsleVisuals';
import { bridgeChartSegmentLocal, GREAT_LAKES_BRIDGES } from '../../render/landmarks/Bridges';
import { chicagoMainStemChartSegments } from '../../render/landmarks/ChicagoRiverVisuals';
import type { ShorelineData, ShorelinePolygon } from '../../render/terrain/ShorelineMesh';
import type { HelmPalette } from '../helmTheme';

export type RadarOrientation = 'north_up' | 'head_up' | 'course_up';

export interface RadarPpiCallbacks {
  onToggleAcquire: (id: string) => void;
  onAckAlarm: () => void;
  onAutoGuardChanged?: (enabled: boolean) => void;
}

interface RadarPoly {
  outer: [number, number][];
  holes: [number, number][][];
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

interface RadarLine {
  pts: [number, number][];
  minE: number;
  maxE: number;
  minN: number;
  maxN: number;
}

const PPI_CSS = 214;
const LAND_SIZE = 256;
const ORIENTATIONS: readonly RadarOrientation[] = ['north_up', 'head_up', 'course_up'];
const ORIENT_LABELS: Record<RadarOrientation, string> = {
  north_up: 'N-UP',
  head_up: 'H-UP',
  course_up: 'C-UP',
};
const VECTOR_MINS = [3, 6, 12] as const;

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

function toRadarPoly(poly: ShorelinePolygon, geo: Geo): RadarPoly | null {
  if (poly.outer.length < 4) return null;
  const outer = poly.outer.map(([lat, lon]) => geo.toLocal({ lat, lon }));
  const holes = (poly.holes ?? [])
    .filter((h) => h.length >= 4)
    .map((h) => h.map(([lat, lon]) => geo.toLocal({ lat, lon })));
  return { outer, holes, ...aabbOf(outer) };
}

function fmtDeg3(d: number): string {
  return `${String(Math.round(((d % 360) + 360) % 360) % 360).padStart(3, '0')}°`;
}

function fmtTcpa(t: ArpaTargetMetrics): string {
  if (!t.closing) return 'DIV';
  if (t.tcpaMin < 1) return `${Math.max(0, Math.round(t.tcpaS))}s`;
  return `${t.tcpaMin.toFixed(1)}m`;
}

export class RadarPpi {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly landCanvas: HTMLCanvasElement;
  private readonly landCtx: CanvasRenderingContext2D;

  private readonly rangeLbl: HTMLSpanElement;
  private readonly orientBtn: HTMLButtonElement;
  private readonly vecModeBtn: HTMLButtonElement;
  private readonly vecMinBtn: HTMLButtonElement;
  private readonly guardBtn: HTMLButtonElement;
  private readonly gainInput: HTMLInputElement;
  private readonly seaInput: HTMLInputElement;
  private readonly ackBtn: HTMLButtonElement;
  private readonly cardTitle: HTMLDivElement;
  private readonly cardGrid: HTMLDivElement;
  private readonly acqBtn: HTMLButtonElement;
  private readonly listEl: HTMLDivElement;
  private readonly eblEl: HTMLDivElement;

  private shorePolys: RadarPoly[] = [];
  private structPolys: RadarPoly[] = [];
  private walls: RadarLine[] = [];
  private bridges: { a: [number, number]; b: [number, number] }[] = [];
  private markers: [number, number][] = [];
  private geo: Geo | null = null;

  private rangeIdx = 2; // 2.0 NM default
  private orientation: RadarOrientation = 'head_up';
  private vectorMode: ArpaVectorMode = 'relative';
  private vectorMinIdx = 1; // 6 min default
  private autoGuard = true;
  private gain = 0.78;
  private seaClutter = 0.35;
  private sweepRad = 0;

  private selectedTargetId: string | null = null;
  private lastTargets: ArpaTargetMetrics[] = [];
  private hoverPx: { x: number; y: number } | null = null;

  // Offscreen cache invalidation tracking
  private landDirty = true;
  private lastLandE = NaN;
  private lastLandN = NaN;
  private lastLandRotRad = NaN;
  private lastLandRangeNm = -1;
  private lastLandNight: boolean | null = null;
  private lastLandBuildMs = -Infinity;
  private lastLockCount = -1;

  private lastDpr = 0;
  private lastCardSig = '';
  private lastListSig = '';
  private lastEblText = '';

  private readonly clutterPts: { ang: number; frac: number; str: number }[] = [];

  constructor(private readonly cb: RadarPpiCallbacks) {
    // Deterministic seeded polar sea-clutter scatter
    let seed = 133791;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 180; i++) {
      this.clutterPts.push({
        ang: nextRand() * Math.PI * 2,
        frac: 0.04 + nextRand() ** 1.75 * 0.44,
        str: 0.35 + nextRand() * 0.65,
      });
    }

    this.element = document.createElement('div');
    this.element.className = 'hc-radar';

    // Left: PPI CRT canvas
    const ppiWrap = document.createElement('div');
    ppiWrap.className = 'hc-radar-ppi';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hc-radar-canvas';
    this.canvas.title = 'Click target echo to select & acquire ARPA track';
    ppiWrap.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable for RadarPpi');
    this.ctx = ctx;

    this.landCanvas = document.createElement('canvas');
    this.landCanvas.width = LAND_SIZE;
    this.landCanvas.height = LAND_SIZE;
    const lCtx = this.landCanvas.getContext('2d');
    if (!lCtx) throw new Error('2D offscreen canvas unavailable for RadarPpi');
    this.landCtx = lCtx;

    // Right: Controls, ARPA target card, top contacts & EBL/VRM
    const side = document.createElement('div');
    side.className = 'hc-radar-side';

    const row1 = document.createElement('div');
    row1.className = 'hc-radar-row';
    const makeBtn = (txt: string, fn: () => void, title = ''): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-btn hc-btn-mini';
      b.textContent = txt;
      if (title) b.title = title;
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        b.blur();
        fn();
      });
      return b;
    };

    const rMinus = makeBtn('−', () => this.stepRange(-1), 'Decrease radar range');
    this.rangeLbl = document.createElement('span');
    this.rangeLbl.className = 'hc-radar-rng';
    this.rangeLbl.textContent = '2 NM';
    const rPlus = makeBtn('+', () => this.stepRange(1), 'Increase radar range');
    this.orientBtn = makeBtn(
      ORIENT_LABELS[this.orientation],
      () => {
        const idx = ORIENTATIONS.indexOf(this.orientation);
        this.orientation = ORIENTATIONS[(idx + 1) % ORIENTATIONS.length]!;
        this.orientBtn.textContent = ORIENT_LABELS[this.orientation];
        this.landDirty = true;
      },
      'Cycle North-Up / Head-Up / Course-Up',
    );
    this.vecModeBtn = makeBtn(
      'REL',
      () => {
        this.vectorMode = this.vectorMode === 'relative' ? 'true' : 'relative';
        this.vecModeBtn.textContent = this.vectorMode === 'relative' ? 'REL' : 'TRUE';
      },
      'Toggle Relative / True motion vectors',
    );
    this.vecMinBtn = makeBtn(
      '6m',
      () => {
        this.vectorMinIdx = (this.vectorMinIdx + 1) % VECTOR_MINS.length;
        this.vecMinBtn.textContent = `${VECTOR_MINS[this.vectorMinIdx]}m`;
      },
      'Cycle ARPA vector length (3 / 6 / 12 min)',
    );
    row1.append(rMinus, this.rangeLbl, rPlus, this.orientBtn, this.vecModeBtn, this.vecMinBtn);

    const row2 = document.createElement('div');
    row2.className = 'hc-radar-row';
    this.guardBtn = makeBtn(
      'GRD',
      () => {
        this.autoGuard = !this.autoGuard;
        this.guardBtn.classList.toggle('active', this.autoGuard);
        this.cb.onAutoGuardChanged?.(this.autoGuard);
      },
      'Toggle 4 NM guard-ring auto-acquire',
    );
    this.guardBtn.classList.add('active');

    const makeKnob = (label: string, initial: number, min: number, onChange: (v: number) => void) => {
      const wrap = document.createElement('label');
      wrap.className = 'hc-radar-knob';
      const s = document.createElement('span');
      s.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = '100';
      inp.value = String(Math.round(initial * 100));
      inp.addEventListener('pointerdown', (e) => e.stopPropagation());
      inp.addEventListener('input', () => onChange(Number(inp.value) / 100));
      wrap.append(s, inp);
      return { wrap, inp };
    };
    const gainKnob = makeKnob('GAIN', this.gain, 25, (v) => {
      this.gain = v;
      this.landDirty = true;
    });
    this.gainInput = gainKnob.inp;
    const seaKnob = makeKnob('SEA', this.seaClutter, 0, (v) => {
      this.seaClutter = v;
    });
    this.seaInput = seaKnob.inp;
    this.ackBtn = makeBtn('ACK', () => this.cb.onAckAlarm(), 'Acknowledge active CPA danger alarm');
    row2.append(this.guardBtn, gainKnob.wrap, seaKnob.wrap, this.ackBtn);

    // Target Card
    const card = document.createElement('div');
    card.className = 'hc-radar-card';
    const cardHead = document.createElement('div');
    cardHead.className = 'hc-radar-card-head';
    this.cardTitle = document.createElement('div');
    this.cardTitle.className = 'hc-radar-card-title';
    this.cardTitle.textContent = 'NO TARGET SELECTED';
    const cardBtns = document.createElement('div');
    cardBtns.className = 'hc-radar-card-btns';
    const prevBtn = makeBtn('◀', () => this.cycleTarget(-1), 'Previous target');
    const nextBtn = makeBtn('▶', () => this.cycleTarget(1), 'Next target');
    this.acqBtn = makeBtn(
      'ACQ',
      () => {
        if (this.selectedTargetId) this.cb.onToggleAcquire(this.selectedTargetId);
      },
      'Manually acquire / drop target',
    );
    cardBtns.append(prevBtn, nextBtn, this.acqBtn);
    cardHead.append(this.cardTitle, cardBtns);

    this.cardGrid = document.createElement('div');
    this.cardGrid.className = 'hc-radar-grid';
    card.append(cardHead, this.cardGrid);

    this.listEl = document.createElement('div');
    this.listEl.className = 'hc-radar-list';
    this.listEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-arpa-id]');
      const id = btn?.dataset.arpaId;
      if (id) this.selectedTargetId = id;
    });

    this.eblEl = document.createElement('div');
    this.eblEl.className = 'hc-radar-ebl';
    this.eblEl.textContent = 'EBL ---°T · VRM -.-- NM';

    side.append(row1, row2, card, this.listEl, this.eblEl);
    this.element.append(ppiWrap, side);

    this.bindCanvasEvents();
    this.ensureCanvasSize();
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  private bindCanvasEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = this.hitTestTarget(x, y, 14);
      if (hit) {
        this.selectedTargetId = hit.id;
        this.cb.onToggleAcquire(hit.id);
      }
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.hoverPx = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverPx = null;
    });
  }

  private ensureCanvasSize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (dpr === this.lastDpr) return;
    this.lastDpr = dpr;
    this.canvas.width = Math.round(PPI_CSS * dpr);
    this.canvas.height = Math.round(PPI_CSS * dpr);
    this.canvas.style.width = `${PPI_CSS}px`;
    this.canvas.style.height = `${PPI_CSS}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private currentRangeNm(): RadarRangeNm {
    return RADAR_RANGES_NM[this.rangeIdx]!;
  }

  private stepRange(dir: -1 | 1): void {
    const next = clamp(this.rangeIdx + dir, 0, RADAR_RANGES_NM.length - 1);
    if (next === this.rangeIdx) return;
    this.rangeIdx = next;
    const r = this.currentRangeNm();
    this.rangeLbl.textContent = r < 1 ? `${r.toFixed(1)} NM` : `${r} NM`;
    this.landDirty = true;
  }

  setDefaultRange(lake: LakeId): void {
    const targetIdx = lake === 'soo' || lake === 'welland' ? 1 : 2;
    this.rangeIdx = targetIdx;
    const r = this.currentRangeNm();
    this.rangeLbl.textContent = r < 1 ? `${r.toFixed(1)} NM` : `${r} NM`;
    this.landDirty = true;
  }

  setShoreline(data: ShorelineData | null, geo: Geo): void {
    this.geo = geo;
    this.shorePolys = [];
    this.structPolys = [];
    this.walls = [];
    this.markers = [];
    if (!data) {
      this.landDirty = true;
      return;
    }
    const effective =
      data.bounds.west <= -82.95 &&
      data.bounds.east >= -82.95 &&
      data.bounds.south <= 42.34 &&
      data.bounds.north >= 42.35
        ? augmentStClairShorelineForBelleIsle(data)
        : data;
    for (const p of effective.coastalAprons ?? []) {
      const rp = toRadarPoly(p, geo);
      if (rp) this.shorePolys.push(rp);
    }
    for (const p of effective.islands ?? []) {
      const rp = toRadarPoly(p, geo);
      if (rp) this.shorePolys.push(rp);
    }
    for (const s of effective.structures ?? []) {
      const rp = toRadarPoly(s, geo);
      if (rp) this.structPolys.push(rp);
    }
    for (const w of effective.mainlandWalls ?? []) {
      if (w.length < 2) continue;
      const pts = w.map(([lat, lon]) => geo.toLocal({ lat, lon }));
      this.walls.push({ pts, ...aabbOf(pts) });
    }
    for (const m of effective.markers ?? []) {
      this.markers.push(geo.toLocal({ lat: m.lat, lon: m.lon }));
    }
    this.landDirty = true;
  }

  setBridges(lake: LakeId, geo: Geo): void {
    const out: { a: [number, number]; b: [number, number] }[] = [];
    for (const br of GREAT_LAKES_BRIDGES) {
      if (!br.lakes.includes(lake)) continue;
      const [a, b] = bridgeChartSegmentLocal(br, geo);
      out.push({ a, b });
    }
    if (lake === 'michigan') {
      for (const [a, b] of chicagoMainStemChartSegments(geo)) {
        out.push({ a, b });
      }
    }
    this.bridges = out;
    this.landDirty = true;
  }

  resetState(): void {
    this.selectedTargetId = null;
    this.lastTargets = [];
    this.landDirty = true;
    this.lastCardSig = '';
    this.lastListSig = '';
  }

  private cycleTarget(dir: -1 | 1): void {
    if (this.lastTargets.length === 0) return;
    const cur = this.lastTargets.findIndex((t) => t.id === this.selectedTargetId);
    const next = cur < 0 ? 0 : (cur + dir + this.lastTargets.length) % this.lastTargets.length;
    this.selectedTargetId = this.lastTargets[next]!.id;
  }

  private currentRotRad(player: VesselSnapshot): number {
    if (this.orientation === 'north_up') return 0;
    if (this.orientation === 'head_up') return player.heading;
    return player.sog >= 0.4 ? player.cog : player.heading;
  }

  private lastPlayer: VesselSnapshot | null = null;
  private lastRotRad = 0;

  private hitTestTarget(px: number, py: number, radiusPx: number): ArpaTargetMetrics | null {
    const player = this.lastPlayer;
    if (!player) return null;
    const rangeM = this.currentRangeNm() * METERS_PER_NM;
    const ppiR = PPI_CSS * 0.45;
    const cx = PPI_CSS * 0.5;
    const cy = PPI_CSS * 0.5;
    const scale = ppiR / rangeM;
    const cosR = Math.cos(this.lastRotRad);
    const sinR = Math.sin(this.lastRotRad);

    let best: ArpaTargetMetrics | null = null;
    let bestD2 = radiusPx * radiusPx;
    for (const t of this.lastTargets) {
      const dE = t.east - player.east;
      const dN = t.north - player.north;
      const sx = cx + (dE * cosR - dN * sinR) * scale;
      const sy = cy - (dE * sinR + dN * cosR) * scale;
      const d2 = (sx - px) ** 2 + (sy - py) ** 2;
      if (d2 <= bestD2) {
        bestD2 = d2;
        best = t;
      }
    }
    return best;
  }

  private rebuildLandCache(
    ownE: number,
    ownN: number,
    rotRad: number,
    rangeNm: RadarRangeNm,
    isNight: boolean,
    locks: LockComplexSnapshot | undefined,
  ): void {
    const ctx = this.landCtx;
    ctx.clearRect(0, 0, LAND_SIZE, LAND_SIZE);
    const rangeM = rangeNm * METERS_PER_NM;
    const ppiR = LAND_SIZE * 0.45;
    const cx = LAND_SIZE * 0.5;
    const cy = LAND_SIZE * 0.5;
    const scale = ppiR / rangeM;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);
    const viewPad = rangeM * 1.15;
    const minE = ownE - viewPad;
    const maxE = ownE + viewPad;
    const minN = ownN - viewPad;
    const maxN = ownN + viewPad;

    const toPx = (e: number, n: number): [number, number] => {
      const dE = e - ownE;
      const dN = n - ownN;
      return [cx + (dE * cosR - dN * sinR) * scale, cy - (dE * sinR + dN * cosR) * scale];
    };

    const gBoost = clamp(0.45 + this.gain * 0.65, 0.4, 1.15);
    const landFill = isNight
      ? `rgba(255,112,56,${(0.18 * gBoost).toFixed(2)})`
      : `rgba(53,242,122,${(0.18 * gBoost).toFixed(2)})`;
    const landEdge = isNight
      ? `rgba(255,138,61,${Math.min(1, 0.85 * gBoost).toFixed(2)})`
      : `rgba(65,255,136,${Math.min(1, 0.85 * gBoost).toFixed(2)})`;
    const hardCol = isNight
      ? `rgba(255,176,100,${Math.min(1, 0.95 * gBoost).toFixed(2)})`
      : `rgba(128,255,172,${Math.min(1, 0.95 * gBoost).toFixed(2)})`;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ppiR, 0, Math.PI * 2);
    ctx.clip();

    const traceRing = (ring: readonly [number, number][]) => {
      for (let i = 0; i < ring.length; i++) {
        const [px, py] = toPx(ring[i]![0], ring[i]![1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Islands & coastal aprons (subtle interior + crisp coastline skin-paint)
    ctx.fillStyle = landFill;
    ctx.strokeStyle = landEdge;
    ctx.lineWidth = 1.6;
    for (const poly of this.shorePolys) {
      if (poly.maxE < minE || poly.minE > maxE || poly.maxN < minN || poly.minN > maxN) continue;
      ctx.beginPath();
      traceRing(poly.outer);
      for (const h of poly.holes) traceRing(h);
      ctx.fill('evenodd');
      ctx.stroke();
    }

    // Concrete piers & breakwaters
    ctx.fillStyle = landFill;
    ctx.strokeStyle = hardCol;
    ctx.lineWidth = 1.8;
    for (const poly of this.structPolys) {
      if (poly.maxE < minE || poly.minE > maxE || poly.maxN < minN || poly.minN > maxN) continue;
      ctx.beginPath();
      traceRing(poly.outer);
      for (const h of poly.holes) traceRing(h);
      ctx.fill('evenodd');
      ctx.stroke();
    }

    // Mainland seawalls
    ctx.strokeStyle = landEdge;
    ctx.lineWidth = 1.5;
    for (const w of this.walls) {
      if (w.maxE < minE || w.minE > maxE || w.maxN < minN || w.minN > maxN) continue;
      ctx.beginPath();
      for (let i = 0; i < w.pts.length; i++) {
        const [px, py] = toPx(w.pts[i]![0], w.pts[i]![1]);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Bridge spans (bright radar steel return)
    ctx.strokeStyle = hardCol;
    ctx.lineWidth = 2.4;
    for (const br of this.bridges) {
      const [ax, ay] = toPx(br.a[0], br.a[1]);
      const [bx, by] = toPx(br.b[0], br.b[1]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }

    // Active lock chambers
    if (locks) {
      ctx.strokeStyle = hardCol;
      ctx.lineWidth = 2.0;
      for (const ch of locks.locks) {
        const oE = ch.originEast ?? locks.originEast;
        const oN = ch.originNorth ?? locks.originNorth;
        const hdg = (ch.headingDeg ?? locks.originHeadingDeg) * DEG;
        const cAxE = Math.sin(hdg);
        const cAxN = Math.cos(hdg);
        const cStE = Math.cos(hdg);
        const cStN = -Math.sin(hdg);
        const hs = ch.lengthM * 0.5;
        const t0 = ch.tCenterM - ch.widthM * 0.5;
        const t1 = ch.tCenterM + ch.widthM * 0.5;
        const pts: [number, number][] = [
          [-hs, t0],
          [hs, t0],
          [hs, t1],
          [-hs, t1],
        ];
        ctx.beginPath();
        pts.forEach(([s, t], i) => {
          const [px, py] = toPx(oE + s * cAxE + t * cStE, oN + s * cAxN + t * cStN);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.stroke();
      }
    }

    // ENC buoy & beacon radar blips
    ctx.fillStyle = hardCol;
    for (const [me, mn] of this.markers) {
      if (me < minE || me > maxE || mn < minN || mn > maxN) continue;
      const [px, py] = toPx(me, mn);
      ctx.fillRect(px - 1.2, py - 1.2, 2.4, 2.4);
    }

    ctx.restore();
    this.landDirty = false;
    this.lastLandE = ownE;
    this.lastLandN = ownN;
    this.lastLandRotRad = rotRad;
    this.lastLandRangeNm = rangeNm;
    this.lastLandNight = isNight;
    this.lastLandBuildMs = performance.now();
    this.lastLockCount = locks?.locks.length ?? 0;
  }

  update(params: {
    world: WorldSnapshot;
    player: VesselSnapshot;
    arpa: ArpaEvaluationResult;
    unackedDanger: boolean;
    palette: HelmPalette;
    realDt: number;
  }): void {
    this.ensureCanvasSize();
    const { world, player, arpa, unackedDanger, palette, realDt } = params;
    const isNight = palette.isNight;
    const rangeNm = this.currentRangeNm();
    const rangeM = rangeNm * METERS_PER_NM;
    const rotRad = this.currentRotRad(player);
    this.lastPlayer = player;
    this.lastRotRad = rotRad;
    this.lastTargets = arpa.targets;

    // Auto-select critical target if none selected or dropped
    if (
      !this.selectedTargetId ||
      !arpa.targets.some((t) => t.id === this.selectedTargetId)
    ) {
      this.selectedTargetId = arpa.mostCriticalId ?? arpa.targets[0]?.id ?? null;
    }

    // Advance 24 RPM sweep
    this.sweepRad = wrap2Pi(this.sweepRad + 144 * DEG * clamp(realDt, 0, 0.25));

    // Check offscreen land cache invalidation
    const now = performance.now();
    const movedM = Number.isFinite(this.lastLandE)
      ? Math.hypot(player.east - this.lastLandE, player.north - this.lastLandN)
      : Infinity;
    const rotDelta = Number.isFinite(this.lastLandRotRad)
      ? Math.abs(Math.atan2(Math.sin(rotRad - this.lastLandRotRad), Math.cos(rotRad - this.lastLandRotRad)))
      : Infinity;
    const lockCount = world.locks?.locks.length ?? 0;
    const needsRebuild =
      this.landDirty ||
      this.lastLandRangeNm !== rangeNm ||
      this.lastLandNight !== isNight ||
      this.lastLockCount !== lockCount ||
      movedM > rangeM * 0.012 ||
      (rotDelta > 1.5 * DEG && now - this.lastLandBuildMs >= 180);

    if (needsRebuild) {
      this.rebuildLandCache(player.east, player.north, rotRad, rangeNm, isNight, world.locks);
    }

    // Draw PPI
    const ctx = this.ctx;
    const cx = PPI_CSS * 0.5;
    const cy = PPI_CSS * 0.5;
    const ppiR = PPI_CSS * 0.45;
    const scale = ppiR / rangeM;
    const cosR = Math.cos(rotRad);
    const sinR = Math.sin(rotRad);

    const crtBg = isNight ? '#120504' : '#04140d';
    const phosphor = isNight ? '#ff8a3d' : '#35f27a';
    const phosphorDim = isNight ? 'rgba(255,112,56,0.28)' : 'rgba(53,242,122,0.26)';
    const dangerCol = '#ff4b42';
    const cautionCol = '#ffd257';

    ctx.clearRect(0, 0, PPI_CSS, PPI_CSS);

    // Circular CRT mask
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, ppiR, 0, Math.PI * 2);
    ctx.fillStyle = crtBg;
    ctx.fill();
    ctx.clip();

    // Cached land / bridge / lock / buoy layer
    ctx.drawImage(this.landCanvas, 0, 0, LAND_SIZE, LAND_SIZE, cx - ppiR / 0.9, cy - ppiR / 0.9, (ppiR / 0.9) * 2, (ppiR / 0.9) * 2);

    // Sea clutter speckles scaled by hsM & windKn, suppressed by SEA slider
    const seaStrength = clamp((world.hsM / 2.2) * 0.8 + (world.windKn / 45) * 0.35, 0, 1);
    const clutterGain = seaStrength * (1 - this.seaClutter * 0.9) * (0.4 + this.gain * 0.8);
    if (clutterGain > 0.04) {
      ctx.fillStyle = phosphor;
      for (const pt of this.clutterPts) {
        const a = clutterGain * pt.str * 0.45;
        if (a < 0.03) continue;
        ctx.globalAlpha = Math.min(0.65, a);
        const cr = pt.frac * ppiR * (0.7 + seaStrength * 0.6);
        const px = cx + Math.sin(pt.ang) * cr;
        const py = cy - Math.cos(pt.ang) * cr;
        ctx.fillRect(px, py, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
    }

    // Concentric range rings (4 rings)
    ctx.strokeStyle = phosphorDim;
    ctx.lineWidth = 0.85;
    ctx.setLineDash([2, 3]);
    for (let i = 1; i <= 4; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (ppiR * i) / 4, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Guard ring circle
    if (this.autoGuard) {
      const gr = (DEFAULT_ARPA_GUARD.guardRingNm / rangeNm) * ppiR;
      if (gr > 8 && gr < ppiR) {
        ctx.strokeStyle = isNight ? 'rgba(255,179,92,0.52)' : 'rgba(255,210,87,0.52)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(cx, cy, gr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Heading flasher line
    const hdgRel = player.heading - rotRad;
    ctx.strokeStyle = phosphor;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(hdgRel) * ppiR, cy - Math.cos(hdgRel) * ppiR);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Rotating X-band sweep afterglow wedge
    const steps = 12;
    const wedgeRad = 0.58;
    for (let s = 0; s < steps; s++) {
      const a0 = this.sweepRad - (s / steps) * wedgeRad;
      const a1 = this.sweepRad - ((s + 1) / steps) * wedgeRad;
      ctx.fillStyle = isNight
        ? `rgba(255,120,48,${((1 - s / steps) * 0.22).toFixed(3)})`
        : `rgba(53,242,122,${((1 - s / steps) * 0.22).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, ppiR, a1 - Math.PI * 0.5, a0 - Math.PI * 0.5, false);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = isNight ? '#ffb876' : '#a8ffcb';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(this.sweepRad) * ppiR, cy - Math.cos(this.sweepRad) * ppiR);
    ctx.stroke();

    // Targets & ARPA vectors
    const vecSeconds = VECTOR_MINS[this.vectorMinIdx]! * 60;
    for (const t of arpa.targets) {
      if (t.rangeM > rangeM * 1.02) continue;
      const dE = t.east - player.east;
      const dN = t.north - player.north;
      const sx = cx + (dE * cosR - dN * sinR) * scale;
      const sy = cy - (dE * sinR + dN * cosR) * scale;

      const tCol = t.threat === 'danger' ? dangerCol : t.threat === 'caution' ? cautionCol : phosphor;

      // Echo blip
      ctx.fillStyle = tCol;
      ctx.beginPath();
      ctx.arc(sx, sy, t.isNpc ? 2.6 : 3.2, 0, Math.PI * 2);
      ctx.fill();

      // ARPA symbol & motion vector
      if (t.acquired || t.threat !== 'none' || t.id === this.selectedTargetId) {
        ctx.strokeStyle = tCol;
        ctx.lineWidth = 1.25;
        if (t.threat === 'danger') {
          ctx.beginPath();
          ctx.moveTo(sx, sy - 6.5);
          ctx.lineTo(sx + 6.5, sy);
          ctx.lineTo(sx, sy + 6.5);
          ctx.lineTo(sx - 6.5, sy);
          ctx.closePath();
          ctx.stroke();
        } else if (t.threat === 'caution') {
          ctx.beginPath();
          ctx.moveTo(sx, sy - 6);
          ctx.lineTo(sx + 5.5, sy + 4.5);
          ctx.lineTo(sx - 5.5, sy + 4.5);
          ctx.closePath();
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        const vx = this.vectorMode === 'relative' ? t.relVxMs : t.vxMs;
        const vy = this.vectorMode === 'relative' ? t.relVyMs : t.vyMs;
        const vdE = vx * vecSeconds;
        const vdN = vy * vecSeconds;
        const ex = sx + (vdE * cosR - vdN * sinR) * scale;
        const ey = sy - (vdE * sinR + vdN * cosR) * scale;
        if (Math.hypot(ex - sx, ey - sy) > 2) {
          ctx.setLineDash(this.vectorMode === 'relative' ? [2, 2] : []);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      if (t.id === this.selectedTargetId) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        const r = 8.5;
        ctx.beginPath();
        ctx.moveTo(sx - r, sy - r + 3); ctx.lineTo(sx - r, sy - r); ctx.lineTo(sx - r + 3, sy - r);
        ctx.moveTo(sx + r - 3, sy - r); ctx.lineTo(sx + r, sy - r); ctx.lineTo(sx + r, sy - r + 3);
        ctx.moveTo(sx - r, sy + r - 3); ctx.lineTo(sx - r, sy + r); ctx.lineTo(sx - r + 3, sy + r);
        ctx.moveTo(sx + r - 3, sy + r); ctx.lineTo(sx + r, sy + r); ctx.lineTo(sx + r, sy + r - 3);
        ctx.stroke();
      }
    }

    // Own-ship center mark
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.stroke();

    // Hover EBL / VRM crosshair
    let eblText = 'EBL ---°T · VRM -.-- NM';
    if (this.hoverPx) {
      const dx = this.hoverPx.x - cx;
      const dyUp = cy - this.hoverPx.y;
      const distPx = Math.hypot(dx, dyUp);
      if (distPx <= ppiR) {
        const dE = dx * cosR + dyUp * sinR;
        const dN = -dx * sinR + dyUp * cosR;
        const trueBrg = ((radToDeg(wrap2Pi(Math.atan2(dE, dN))) % 360) + 360) % 360;
        const vrmNm = (distPx / ppiR) * rangeNm;
        eblText = `EBL ${fmtDeg3(trueBrg)}T · VRM ${vrmNm.toFixed(2)} NM`;
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 0.8;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(this.hoverPx.x, this.hoverPx.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, distPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.restore();

    // Outer CRT bezel ring & cardinal labels
    ctx.strokeStyle = unackedDanger ? dangerCol : palette.border;
    ctx.lineWidth = unackedDanger ? 2.2 : 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, ppiR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.font = '700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const deg of [0, 90, 180, 270] as const) {
      const rel = deg * DEG - rotRad;
      const lx = cx + Math.sin(rel) * (ppiR + 7.5);
      const ly = cy - Math.cos(rel) * (ppiR + 7.5);
      ctx.fillText(String(deg).padStart(3, '0'), lx, ly);
    }

    // ACK button state
    this.ackBtn.classList.toggle('danger-pulse', unackedDanger);
    this.ackBtn.disabled = !unackedDanger && arpa.dangerCount === 0;

    // EBL/VRM readout
    if (eblText !== this.lastEblText) {
      this.lastEblText = eblText;
      this.eblEl.textContent = eblText;
    }

    // Selected Target Card
    const sel = arpa.targets.find((t) => t.id === this.selectedTargetId) ?? null;
    const cardSig = sel
      ? `${sel.id}:${sel.label}:${sel.bearingDeg.toFixed(0)}:${sel.rangeNm.toFixed(2)}:${sel.courseDeg.toFixed(0)}:${sel.speedKn.toFixed(1)}:${sel.cpaNm.toFixed(2)}:${fmtTcpa(sel)}:${sel.bcrM ?? -1}:${sel.acquired}:${sel.threat}`
      : 'none';
    if (cardSig !== this.lastCardSig) {
      this.lastCardSig = cardSig;
      if (!sel) {
        this.cardTitle.textContent = 'NO CONTACTS IN RANGE';
        this.cardTitle.style.color = palette.muted;
        this.acqBtn.disabled = true;
        this.cardGrid.innerHTML = '';
      } else {
        this.cardTitle.textContent = `${sel.label}`;
        this.cardTitle.style.color =
          sel.threat === 'danger' ? dangerCol : sel.threat === 'caution' ? cautionCol : palette.text;
        this.acqBtn.disabled = false;
        this.acqBtn.textContent = sel.acquired ? 'DROP' : 'ACQ';
        const cpaCls = sel.threat === 'danger' ? 'bad' : sel.threat === 'caution' ? 'warn' : '';
        const bcrTxt =
          sel.bcrM !== null && sel.bctS !== null
            ? `${(sel.bcrM / METERS_PER_NM).toFixed(2)}nm / ${(sel.bctS / 60).toFixed(1)}m`
            : '--';
        this.cardGrid.innerHTML = `
          <div><span>BRG</span><b>${fmtDeg3(sel.bearingDeg)}</b></div>
          <div><span>RNG</span><b>${sel.rangeNm.toFixed(2)} nm</b></div>
          <div><span>CRS</span><b>${fmtDeg3(sel.courseDeg)}</b></div>
          <div><span>SPD</span><b>${sel.speedKn.toFixed(1)} kn</b></div>
          <div class="${cpaCls}"><span>CPA</span><b>${sel.cpaNm.toFixed(2)} nm</b></div>
          <div class="${cpaCls}"><span>TCPA</span><b>${fmtTcpa(sel)}</b></div>
          <div class="wide"><span>BCR/T</span><b>${bcrTxt}</b></div>`;
      }
    }

    // Top 4 target rows
    const top4 = arpa.targets.slice(0, 4);
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const listSig = top4
      .map((t) => `${t.id}:${t.id === this.selectedTargetId ? 1 : 0}:${t.threat}:${t.rangeNm.toFixed(1)}:${fmtTcpa(t)}`)
      .join('|');
    if (listSig !== this.lastListSig) {
      this.lastListSig = listSig;
      this.listEl.innerHTML = top4
        .map((t) => {
          const selCls = t.id === this.selectedTargetId ? ' sel' : '';
          const thrCls = t.threat === 'danger' ? ' bad' : t.threat === 'caution' ? ' warn' : '';
          return `<button type="button" class="hc-radar-item${selCls}${thrCls}" data-arpa-id="${esc(t.id)}">
            <span class="name">${esc(t.label)}</span>
            <span>${t.rangeNm.toFixed(1)}nm · ${fmtTcpa(t)}</span>
          </button>`;
        })
        .join('');
    }
  }
}
