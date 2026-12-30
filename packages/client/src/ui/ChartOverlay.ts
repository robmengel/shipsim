// 2D nautical chart minimap + expandable desktop Lake View modal with depth-contour shading,
// shipping channel, wake trail, full-lake AIS contacts, and clickable vessel roster.

import {
  EMPTY_ROUTE_GUIDANCE,
  METERS_PER_NM,
  formatEtaShort,
  type AutopilotMode,
  type RouteGuidanceSnapshot,
  type RouteWaypoint,
} from '@shipsim/sim-core';
import type {
  ActiveContractState,
  AisContactSnapshot,
  HarborStateSnapshot,
  LockComplexSnapshot,
  VesselSnapshot,
  WorldSnapshot,
} from '@shipsim/sim-core/shared/types';
import { DEG, msToKn } from '@shipsim/sim-core/shared/units';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { BARGE_BOW_FRAC, TUG_BITT_FRAC } from '@shipsim/sim-core/sim/tugbarge/couplings/Hawser';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { LAKE_ORIGINS, type Geo, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { getBerthsForLake } from '@shipsim/sim-core/sim/world/Ports';
import { bridgeChartSegmentLocal, GREAT_LAKES_BRIDGES } from '../render/landmarks/Bridges';
import { augmentStClairShorelineForBelleIsle } from '../render/landmarks/BelleIsleVisuals';
import { chicagoMainStemChartSegments } from '../render/landmarks/ChicagoRiverVisuals';
import type { EncMarkerColor, EncMarkerKind, ShorelineData, ShorelinePolygon } from '../render/terrain/ShorelineMesh';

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

interface ChartContact {
  id: string;
  defId: string;
  ownerName?: string;
  isNpc: boolean;
  isSelf: boolean;
  isBarge: boolean;
  suppressedBarge: boolean;
  east: number;
  north: number;
  heading: number;
  sog: number;
  lengthM: number;
  beamM: number;
  isGrounded: boolean;
  isBroken: boolean;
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

function isBargeId(id: string): boolean {
  return id === 'player-barge' || id.endsWith('-barge') || id.endsWith(':barge');
}

export interface ChartRouteCallbacks {
  onAddWaypoint: (lat: number, lon: number) => void;
  onMoveWaypoint: (index: number, lat: number, lon: number) => void;
  onRemoveWaypoint: (index: number) => void;
  onSelectWaypoint: (index: number) => void;
  onReverseRoute: () => void;
  onClearRoute: () => void;
  onAutoRouteContract: () => void;
  onAutoRouteChannel: () => void;
  onEngageTrack: () => void;
}

const COMPACT_RANGES_KM = [0.8, 2, 5, 12, 28];
const EXPANDED_PRESETS_KM = [2, 5, 12, 28, 60, 150] as const;
const SIZE_PX = 176;
const DESKTOP_MIN_WIDTH = 681;

const MODAL_CSS = `
.chart-expand-btn{margin-left:2px}
@media (max-width:680px){.chart-expand-btn{display:none !important}}
.chart-modal-backdrop{position:absolute;inset:0;z-index:40;display:none;align-items:center;justify-content:center;background:rgba(4,12,20,.56);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);pointer-events:auto}
.chart-modal-backdrop.open{display:flex}
.chart-modal{width:min(82vw,940px);height:min(80vh,700px);display:flex;flex-direction:column;background:rgba(8,20,31,.93);border:1px solid rgba(140,196,232,.34);border-radius:10px;box-shadow:0 18px 48px rgba(0,0,0,.55);overflow:hidden;color:#e8f1f7}
.chart-modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border-bottom:1px solid rgba(140,196,232,.18);background:rgba(6,15,24,.7);flex-shrink:0}
.chart-modal-title{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#a8cde6;white-space:nowrap}
.chart-modal-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.chart-modal-body{flex:1;min-height:0;display:flex}
.chart-modal-map{flex:1;min-width:0;position:relative;background:#0d2a36;overflow:hidden}
.chart-modal-canvas{display:block;width:100%;height:100%;cursor:grab;touch-action:none}
.chart-modal-canvas.dragging{cursor:grabbing}
.chart-modal-canvas.plotting{cursor:crosshair}
.chart-modal-side{width:258px;flex-shrink:0;border-left:1px solid rgba(140,196,232,.18);display:flex;flex-direction:column;background:rgba(6,16,25,.72)}
.chart-side-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:6px;border-bottom:1px solid rgba(140,196,232,.16);flex-shrink:0}
.chart-side-tab{padding:5px 6px;border-radius:5px;border:1px solid rgba(140,196,232,.2);background:rgba(12,27,40,.72);color:#9bbbd0;font:inherit;font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;cursor:pointer}
.chart-side-tab.active{background:rgba(63,167,224,.28);border-color:rgba(140,210,250,.65);color:#fff}
.chart-side-pane{flex:1;min-height:0;display:none;flex-direction:column}
.chart-side-pane.active{display:flex}
.chart-roster-head{padding:6px 10px;border-bottom:1px solid rgba(140,196,232,.14);font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#9fc3dc;display:flex;justify-content:space-between;align-items:center}
.chart-route-sum{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;padding:7px 9px;border-bottom:1px solid rgba(140,196,232,.14);font-size:10.5px;background:rgba(10,24,36,.72)}
.chart-route-kv{display:flex;justify-content:space-between;gap:4px}
.chart-route-k{color:#7da4be}
.chart-route-v{color:#eef6fb;font-weight:700}
.chart-route-actions{display:flex;flex-wrap:wrap;gap:4px;padding:7px 8px;border-bottom:1px solid rgba(140,196,232,.14)}
.chart-route-actions .btn{flex:1 1 auto;min-width:56px;text-align:center}
.chart-route-actions .btn.track-on{background:rgba(28,120,76,.56);border-color:rgba(94,224,138,.82);color:#e9fff2}
.chart-route-hint{font-size:10px;color:#8bb0c8;padding:4px 9px;border-bottom:1px solid rgba(140,196,232,.1);background:rgba(16,32,48,.5)}
.chart-wp-row{display:flex;align-items:center;gap:5px;padding:5px 7px;border-radius:6px;border:1px solid rgba(140,196,232,.14);background:rgba(12,27,40,.72);color:inherit}
.chart-wp-row.active{border-color:rgba(255,210,87,.8);background:rgba(48,36,16,.65)}
.chart-wp-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;padding:0}
.chart-wp-top{font-size:11px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chart-wp-sub{font-size:10px;color:#9bbbd0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chart-wp-del{flex-shrink:0;width:22px;height:22px;border-radius:4px;border:1px solid rgba(255,107,99,.38);background:rgba(60,18,18,.7);color:#ff9b95;font:inherit;font-size:12px;line-height:1;cursor:pointer}
.chart-wp-del:hover{background:rgba(130,30,28,.85);color:#fff}
.chart-roster-sub{font-size:10px;font-weight:500;color:#7da4be;text-transform:none;letter-spacing:0}
.chart-roster-list{flex:1;overflow-y:auto;padding:6px;display:flex;flex-direction:column;gap:4px}
.chart-roster-sec{font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#7ca1ba;padding:4px 4px 2px}
.chart-roster-row{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:6px;border:1px solid rgba(140,196,232,.14);background:rgba(12,27,40,.72);cursor:pointer;text-align:left;color:inherit;font:inherit;transition:background .12s,border-color .12s}
.chart-roster-row:hover{background:rgba(24,52,74,.86);border-color:rgba(140,205,240,.42)}
.chart-roster-row.selected{border-color:rgba(75,227,138,.7);background:rgba(16,44,54,.92)}
.chart-roster-top{display:flex;align-items:center;gap:6px;font-size:11.5px;font-weight:700;color:#fff;min-width:0}
.chart-roster-top span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chart-roster-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.chart-roster-dot.player{background:#4be38a;box-shadow:0 0 6px rgba(75,227,138,.8)}
.chart-roster-dot.npc{background:#35c9d8}
.chart-roster-meta{font-size:10.5px;color:#9bbbd0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.chart-roster-empty{font-size:11px;color:#7d9eb5;padding:10px 6px;text-align:center}
`;

export class ChartOverlay {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly rangeTxt: HTMLElement;
  private readonly expandBtn: HTMLButtonElement;

  private readonly modalBackdrop: HTMLDivElement;
  private readonly modalTitle: HTMLSpanElement;
  private readonly modalCanvasWrap: HTMLDivElement;
  private readonly modalCanvas: HTMLCanvasElement;
  private readonly modalCtx: CanvasRenderingContext2D;
  private readonly presetBtns = new Map<string, HTMLButtonElement>();
  private readonly plotBtn: HTMLButtonElement;
  private readonly centerBtn: HTMLButtonElement;
  private readonly shipsTabBtn: HTMLButtonElement;
  private readonly routeTabBtn: HTMLButtonElement;
  private readonly shipsPane: HTMLDivElement;
  private readonly routePane: HTMLDivElement;
  private readonly rosterCountEl: HTMLSpanElement;
  private readonly rosterList: HTMLDivElement;
  private readonly routeSumDtw: HTMLSpanElement;
  private readonly routeSumRem: HTMLSpanElement;
  private readonly routeSumXte: HTMLSpanElement;
  private readonly routeSumEta: HTMLSpanElement;
  private readonly routePlotBtn: HTMLButtonElement;
  private readonly routeTrackBtn: HTMLButtonElement;
  private readonly routeChannelBtn: HTMLButtonElement;
  private readonly routeContractBtn: HTMLButtonElement;
  private readonly routeHintEl: HTMLDivElement;
  private readonly routeList: HTMLDivElement;

  private chartBitmap: HTMLCanvasElement | null = null;
  private chartBitmapDirty = false;
  private lastCompactRenderMs = -Infinity;
  private lastCompactRangeIdx = -1;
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
  private lakeBounds: { minE: number; maxE: number; minN: number; maxN: number } | null = null;
  private channelLocal: [number, number][] = [];
  private readonly trail: [number, number][] = [];
  private vesselDefs: ReadonlyMap<string, VesselDefinition> = new Map();

  private rangeIdx = 2; // 5 km default on compact minimap
  private visible = true;

  // Expanded Lake View state
  private expanded = false;
  private expandedRangeKm = 12;
  private fullLakeMode = false;
  private followPlayer = true;
  private panEast = 0;
  private panNorth = 0;
  private dragging = false;
  private dragLastX = 0;
  private dragLastY = 0;
  private hoverPx: { x: number; y: number } | null = null;
  private selectedContactId: string | null = null;
  private lastContacts: ChartContact[] = [];
  private lastPlayer: VesselSnapshot | undefined;
  private lastWorld: WorldSnapshot | undefined;
  private lastRosterRenderMs = 0;
  private lastRosterSig = '';
  private lastRouteListSig = '';
  private routeCb: ChartRouteCallbacks | null = null;
  private routeWaypoints: readonly RouteWaypoint[] = [];
  private routeGuidance: RouteGuidanceSnapshot = EMPTY_ROUTE_GUIDANCE;
  private apMode: AutopilotMode = 'stby';
  private hasChannelRoute = false;
  private hasContractRouteTarget = false;
  private sideTab: 'ships' | 'route' = 'ships';
  private plotMode = false;
  private lastModalView: { centerE: number; centerN: number; pxPerM: number; cssW: number; cssH: number } | null = null;
  private dragWaypointIdx: number | null = null;
  private pointerDownPx: { x: number; y: number; button: number } | null = null;
  private pointerMoved = false;

  constructor(parent: HTMLElement) {
    if (!document.getElementById('chart-modal-style')) {
      const style = document.createElement('style');
      style.id = 'chart-modal-style';
      style.textContent = MODAL_CSS;
      document.head.appendChild(style);
    }

    this.root = document.createElement('div');
    this.root.className = 'panel br';

    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE_PX;
    this.canvas.height = SIZE_PX;
    this.canvas.style.display = 'block';
    this.canvas.style.borderRadius = '4px';
    this.canvas.style.background = '#0d2a36';
    this.canvas.style.pointerEvents = 'auto';
    this.canvas.style.cursor = 'pointer';
    this.canvas.title = 'Double-click or press Tab to expand lake chart';
    this.canvas.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.canvas.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      if (window.innerWidth >= DESKTOP_MIN_WIDTH) this.toggleExpanded();
    });
    this.root.appendChild(this.canvas);

    const footer = document.createElement('div');
    footer.className = 'lbl';
    footer.style.marginTop = '5px';
    footer.style.fontSize = '11px';
    footer.style.display = 'flex';
    footer.style.alignItems = 'center';
    footer.style.justifyContent = 'space-between';
    footer.style.gap = '4px';
    footer.style.pointerEvents = 'auto';

    const makeMiniBtn = (txt: string, fn: () => void, extraCls = '', title = ''): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = extraCls ? `btn btn-mini ${extraCls}` : 'btn btn-mini';
      b.textContent = txt;
      if (title) b.title = title;
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', () => {
        b.blur();
        fn();
      });
      footer.appendChild(b);
      return b;
    };

    makeMiniBtn('−', () => this.zoomOut(), '', 'Zoom out (-)');
    this.rangeTxt = document.createElement('span');
    this.rangeTxt.textContent = '5 km';
    footer.appendChild(this.rangeTxt);
    makeMiniBtn('+', () => this.zoomIn(), '', 'Zoom in (=)');
    this.expandBtn = makeMiniBtn('⤢', () => this.toggleExpanded(), 'chart-expand-btn', 'Expand Lake Chart (Tab)');

    this.root.appendChild(footer);
    parent.appendChild(this.root);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;

    // Build Expanded Lake View modal
    this.modalBackdrop = document.createElement('div');
    this.modalBackdrop.className = 'chart-modal-backdrop';
    this.modalBackdrop.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.modalBackdrop) this.setExpanded(false);
    });

    const modal = document.createElement('div');
    modal.className = 'chart-modal';
    modal.addEventListener('pointerdown', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.className = 'chart-modal-head';

    this.modalTitle = document.createElement('span');
    this.modalTitle.className = 'chart-modal-title';
    this.modalTitle.textContent = 'LAKE CHART';
    head.appendChild(this.modalTitle);

    const tools = document.createElement('div');
    tools.className = 'chart-modal-tools';

    const makeToolBtn = (label: string, onClick: () => void, key?: string): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-mini';
      b.textContent = label;
      b.addEventListener('click', () => {
        b.blur();
        onClick();
      });
      tools.appendChild(b);
      if (key) this.presetBtns.set(key, b);
      return b;
    };

    for (const km of EXPANDED_PRESETS_KM) {
      makeToolBtn(
        `${km} km`,
        () => {
          this.fullLakeMode = false;
          this.expandedRangeKm = km;
          this.syncPresetButtons();
        },
        String(km),
      );
    }
    makeToolBtn(
      'Full Lake',
      () => {
        this.fullLakeMode = true;
        this.followPlayer = false;
        this.syncPresetButtons();
      },
      'full',
    );
    this.plotBtn = makeToolBtn('Plot', () => this.togglePlotMode());
    this.plotBtn.title = 'Toggle click-to-plot ECDIS waypoints (drag to move, right-click to delete)';
    this.centerBtn = makeToolBtn('Center', () => {
      this.followPlayer = true;
      this.selectedContactId = null;
      if (this.fullLakeMode) {
        this.fullLakeMode = false;
        this.expandedRangeKm = 12;
      }
      this.syncPresetButtons();
    });
    makeToolBtn('⤡', () => this.setExpanded(false)).title = 'Close (Esc / Tab)';

    head.appendChild(tools);
    modal.appendChild(head);

    const body = document.createElement('div');
    body.className = 'chart-modal-body';

    this.modalCanvasWrap = document.createElement('div');
    this.modalCanvasWrap.className = 'chart-modal-map';
    this.modalCanvas = document.createElement('canvas');
    this.modalCanvas.className = 'chart-modal-canvas';
    this.modalCanvasWrap.appendChild(this.modalCanvas);
    body.appendChild(this.modalCanvasWrap);

    const side = document.createElement('div');
    side.className = 'chart-modal-side';

    const sideTabs = document.createElement('div');
    sideTabs.className = 'chart-side-tabs';
    this.shipsTabBtn = document.createElement('button');
    this.shipsTabBtn.type = 'button';
    this.shipsTabBtn.className = 'chart-side-tab active';
    this.shipsTabBtn.textContent = 'Ships';
    this.shipsTabBtn.addEventListener('click', () => {
      this.shipsTabBtn.blur();
      this.setSideTab('ships');
    });
    this.routeTabBtn = document.createElement('button');
    this.routeTabBtn.type = 'button';
    this.routeTabBtn.className = 'chart-side-tab';
    this.routeTabBtn.textContent = 'Route (0)';
    this.routeTabBtn.addEventListener('click', () => {
      this.routeTabBtn.blur();
      this.setSideTab('route');
    });
    sideTabs.append(this.shipsTabBtn, this.routeTabBtn);
    side.appendChild(sideTabs);

    this.shipsPane = document.createElement('div');
    this.shipsPane.className = 'chart-side-pane active';
    const rHead = document.createElement('div');
    rHead.className = 'chart-roster-head';
    const rTitle = document.createElement('span');
    rTitle.textContent = 'Ships in Lake';
    this.rosterCountEl = document.createElement('span');
    this.rosterCountEl.className = 'chart-roster-sub';
    rHead.appendChild(rTitle);
    rHead.appendChild(this.rosterCountEl);
    this.shipsPane.appendChild(rHead);

    this.rosterList = document.createElement('div');
    this.rosterList.className = 'chart-roster-list';
    this.rosterList.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('.chart-roster-row');
      const id = row?.dataset.contactId;
      if (!id) return;
      this.focusContact(id);
    });
    this.shipsPane.appendChild(this.rosterList);
    side.appendChild(this.shipsPane);

    this.routePane = document.createElement('div');
    this.routePane.className = 'chart-side-pane';

    const sum = document.createElement('div');
    sum.className = 'chart-route-sum';
    const makeKv = (lbl: string): HTMLSpanElement => {
      const kv = document.createElement('div');
      kv.className = 'chart-route-kv';
      const k = document.createElement('span');
      k.className = 'chart-route-k';
      k.textContent = lbl;
      const val = document.createElement('span');
      val.className = 'chart-route-v';
      val.textContent = '--';
      kv.append(k, val);
      sum.appendChild(kv);
      return val;
    };
    this.routeSumDtw = makeKv('DTW');
    this.routeSumRem = makeKv('REM');
    this.routeSumXte = makeKv('XTE');
    this.routeSumEta = makeKv('ETA');
    this.routePane.appendChild(sum);

    const rActions = document.createElement('div');
    rActions.className = 'chart-route-actions';
    const makeRAct = (txt: string, fn: () => void, title = ''): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-mini';
      b.textContent = txt;
      if (title) b.title = title;
      b.addEventListener('click', () => {
        b.blur();
        fn();
      });
      rActions.appendChild(b);
      return b;
    };
    this.routePlotBtn = makeRAct('Plot', () => this.togglePlotMode(), 'Click map to add waypoints');
    this.routeTrackBtn = makeRAct('TRACK AP', () => this.routeCb?.onEngageTrack(), 'Engage TRACK autopilot (Shift+O)');
    this.routeChannelBtn = makeRAct('Channel', () => this.routeCb?.onAutoRouteChannel(), 'Auto-route along lake shipping channel');
    this.routeChannelBtn.style.display = 'none';
    this.routeContractBtn = makeRAct('Contract', () => this.routeCb?.onAutoRouteContract(), 'Auto-route to active contract berth');
    this.routeContractBtn.style.display = 'none';
    makeRAct('Rev', () => this.routeCb?.onReverseRoute(), 'Reverse route order');
    makeRAct('Clear', () => this.routeCb?.onClearRoute(), 'Clear all waypoints');
    this.routePane.appendChild(rActions);

    this.routeHintEl = document.createElement('div');
    this.routeHintEl.className = 'chart-route-hint';
    this.routeHintEl.textContent = 'Enable Plot to click waypoints, drag to move, right-click to delete.';
    this.routePane.appendChild(this.routeHintEl);

    this.routeList = document.createElement('div');
    this.routeList.className = 'chart-roster-list';
    this.routeList.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const delBtn = target?.closest<HTMLElement>('.chart-wp-del');
      if (delBtn?.dataset.wpIdx !== undefined) {
        const idx = Number(delBtn.dataset.wpIdx);
        if (Number.isInteger(idx)) this.routeCb?.onRemoveWaypoint(idx);
        return;
      }
      const mainBtn = target?.closest<HTMLElement>('.chart-wp-main');
      if (mainBtn?.dataset.wpIdx !== undefined) {
        const idx = Number(mainBtn.dataset.wpIdx);
        if (Number.isInteger(idx)) {
          this.routeCb?.onSelectWaypoint(idx);
          const wp = this.routeWaypoints[idx];
          if (wp && this.geo) {
            const [eM, nM] = this.geo.toLocal(wp);
            this.followPlayer = false;
            this.fullLakeMode = false;
            this.panEast = eM;
            this.panNorth = nM;
            this.syncPresetButtons();
          }
        }
      }
    });
    this.routePane.appendChild(this.routeList);
    side.appendChild(this.routePane);

    body.appendChild(side);

    modal.appendChild(body);
    this.modalBackdrop.appendChild(modal);
    parent.appendChild(this.modalBackdrop);

    const mCtx = this.modalCanvas.getContext('2d');
    if (!mCtx) throw new Error('2D modal canvas unavailable');
    this.modalCtx = mCtx;

    this.bindModalInteractions();
    this.syncPresetButtons();
  }

  private bindModalInteractions(): void {
    this.modalCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.fullLakeMode) {
          this.fullLakeMode = false;
          const full = this.computeFullLakeView(this.modalCanvasWrap.clientWidth || 640, this.modalCanvasWrap.clientHeight || 520);
          this.panEast = full.centerE;
          this.panNorth = full.centerN;
          this.expandedRangeKm = full.rangeKm;
        } else if (this.followPlayer && this.lastPlayer) {
          this.panEast = this.lastPlayer.east;
          this.panNorth = this.lastPlayer.north;
        }
        const factor = e.deltaY > 0 ? 1.18 : 1 / 1.18;
        const maxKm = Math.max(400, this.estimateFullLakeSpanKm() * 1.35);
        this.expandedRangeKm = Math.max(0.5, Math.min(maxKm, this.expandedRangeKm * factor));
        this.syncPresetButtons();
      },
      { passive: false },
    );

    this.modalCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = this.modalCanvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      this.pointerDownPx = { x: localX, y: localY, button: e.button };
      this.pointerMoved = false;
      this.modalCanvas.setPointerCapture(e.pointerId);

      if (this.plotMode && e.button === 0) {
        const hitIdx = this.findHitWaypoint(localX, localY, 12);
        if (hitIdx !== null) {
          this.dragWaypointIdx = hitIdx;
          return;
        }
      }

      if (this.fullLakeMode) {
        const full = this.computeFullLakeView(this.modalCanvasWrap.clientWidth || 640, this.modalCanvasWrap.clientHeight || 520);
        this.panEast = full.centerE;
        this.panNorth = full.centerN;
        this.expandedRangeKm = full.rangeKm;
        this.fullLakeMode = false;
      } else if (this.followPlayer && this.lastPlayer) {
        this.panEast = this.lastPlayer.east;
        this.panNorth = this.lastPlayer.north;
      }
      this.dragging = true;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
      this.modalCanvas.classList.add('dragging');
      if (!this.plotMode) {
        this.followPlayer = false;
      }
      this.syncPresetButtons();
    });

    this.modalCanvas.addEventListener('pointermove', (e) => {
      const rect = this.modalCanvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      this.hoverPx = { x: localX, y: localY };

      if (this.dragWaypointIdx !== null && this.geo) {
        const local = this.pxToLocal(localX, localY);
        if (local) {
          const { lat, lon } = this.geo.toLatLon(local[0], local[1]);
          this.routeCb?.onMoveWaypoint(this.dragWaypointIdx, lat, lon);
        }
        return;
      }

      if (this.pointerDownPx && !this.pointerMoved) {
        if (Math.hypot(localX - this.pointerDownPx.x, localY - this.pointerDownPx.y) > 5) {
          this.pointerMoved = true;
          if (this.dragging) {
            this.followPlayer = false;
            this.syncPresetButtons();
          }
        }
      }

      if (!this.dragging) return;
      const dx = e.clientX - this.dragLastX;
      const dy = e.clientY - this.dragLastY;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
      const minDim = Math.max(1, Math.min(rect.width, rect.height));
      const pxPerM = minDim / (this.expandedRangeKm * 1000);
      this.panEast -= dx / pxPerM;
      this.panNorth += dy / pxPerM;
    });

    const stopDrag = (e: PointerEvent) => {
      if (this.modalCanvas.hasPointerCapture(e.pointerId)) {
        this.modalCanvas.releasePointerCapture(e.pointerId);
      }
      if (this.dragWaypointIdx !== null) {
        this.dragWaypointIdx = null;
        this.pointerDownPx = null;
        return;
      }
      const wasClick =
        e.type === 'pointerup' &&
        this.plotMode &&
        !this.pointerMoved &&
        this.pointerDownPx?.button === 0;
      const rect = this.modalCanvas.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      this.dragging = false;
      this.pointerDownPx = null;
      this.modalCanvas.classList.remove('dragging');

      if (wasClick && this.geo) {
        const local = this.pxToLocal(clickX, clickY);
        if (local) {
          const { lat, lon } = this.geo.toLatLon(local[0], local[1]);
          this.routeCb?.onAddWaypoint(lat, lon);
        }
      }
    };
    this.modalCanvas.addEventListener('pointerup', stopDrag);
    this.modalCanvas.addEventListener('pointercancel', stopDrag);
    this.modalCanvas.addEventListener('pointerleave', () => {
      this.hoverPx = null;
    });
    this.modalCanvas.addEventListener('contextmenu', (e) => {
      if (!this.plotMode) return;
      const rect = this.modalCanvas.getBoundingClientRect();
      const hit = this.findHitWaypoint(e.clientX - rect.left, e.clientY - rect.top, 12);
      if (hit !== null) {
        e.preventDefault();
        e.stopPropagation();
        this.routeCb?.onRemoveWaypoint(hit);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.expanded) {
        e.preventDefault();
        this.setExpanded(false);
      }
    });

    window.addEventListener('resize', () => {
      if (this.expanded && window.innerWidth < DESKTOP_MIN_WIDTH) {
        this.setExpanded(false);
      }
    });
  }

  private focusContact(id: string): void {
    const c = this.lastContacts.find((x) => x.id === id);
    if (!c) return;
    this.selectedContactId = id;
    this.followPlayer = false;
    this.fullLakeMode = false;
    this.panEast = c.east;
    this.panNorth = c.north;
    if (this.expandedRangeKm > 40) {
      this.expandedRangeKm = 12;
    }
    this.syncPresetButtons();
    this.lastRosterRenderMs = 0; // force highlight refresh
  }

  private syncPresetButtons(): void {
    for (const [key, btn] of this.presetBtns) {
      const active =
        key === 'full'
          ? this.fullLakeMode
          : !this.fullLakeMode && Math.abs(Number(key) - this.expandedRangeKm) < 0.25;
      btn.classList.toggle('active', active);
    }
    this.centerBtn.classList.toggle('active', this.followPlayer && !this.fullLakeMode);
    this.plotBtn.classList.toggle('active', this.plotMode);
    this.routePlotBtn.classList.toggle('active', this.plotMode);
    this.modalCanvas.classList.toggle('plotting', this.plotMode);
    this.expandBtn.textContent = this.expanded ? '⤡' : '⤢';
  }

  private setSideTab(tab: 'ships' | 'route'): void {
    this.sideTab = tab;
    this.shipsTabBtn.classList.toggle('active', tab === 'ships');
    this.routeTabBtn.classList.toggle('active', tab === 'route');
    this.shipsPane.classList.toggle('active', tab === 'ships');
    this.routePane.classList.toggle('active', tab === 'route');
    if (tab === 'route') this.updateRoutePanel();
  }

  private togglePlotMode(force?: boolean): void {
    const next = force ?? !this.plotMode;
    this.plotMode = next;
    if (next) this.setSideTab('route');
    this.routeHintEl.textContent = next
      ? 'Plot ON — click map to add, drag WPT to move, right-click to remove.'
      : 'Enable Plot to click waypoints, drag to move, right-click to delete.';
    this.syncPresetButtons();
  }

  private pxToLocal(px: number, py: number): [number, number] | null {
    const v = this.lastModalView;
    if (!v || v.pxPerM <= 0) return null;
    return [
      v.centerE + (px - v.cssW * 0.5) / v.pxPerM,
      v.centerN - (py - v.cssH * 0.5) / v.pxPerM,
    ];
  }

  private findHitWaypoint(px: number, py: number, radiusPx = 12): number | null {
    const v = this.lastModalView;
    if (!v || !this.geo || this.routeWaypoints.length === 0) return null;
    let bestIdx: number | null = null;
    let bestD2 = radiusPx * radiusPx;
    for (let i = 0; i < this.routeWaypoints.length; i++) {
      const [e, n] = this.geo.toLocal(this.routeWaypoints[i]!);
      const wx = (e - v.centerE) * v.pxPerM + v.cssW * 0.5;
      const wy = (v.centerN - n) * v.pxPerM + v.cssH * 0.5;
      const d2 = (wx - px) ** 2 + (wy - py) ** 2;
      if (d2 <= bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  setRouteCallbacks(cb: ChartRouteCallbacks): void {
    this.routeCb = cb;
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  setRouteState(
    waypoints: readonly RouteWaypoint[],
    guidance: RouteGuidanceSnapshot,
    apMode: AutopilotMode,
    opts?: { hasChannel?: boolean; hasContractTarget?: boolean },
  ): void {
    this.routeWaypoints = waypoints;
    this.routeGuidance = guidance;
    this.apMode = apMode;
    if (opts?.hasChannel !== undefined) this.hasChannelRoute = opts.hasChannel;
    if (opts?.hasContractTarget !== undefined) this.hasContractRouteTarget = opts.hasContractTarget;
    this.routeTabBtn.textContent = `Route (${waypoints.length})`;
    if (this.expanded) {
      this.updateRoutePanel();
    }
  }

  openRoutePlanner(): void {
    this.setExpanded(true);
    this.setSideTab('route');
    this.togglePlotMode(true);
  }

  setVesselDefs(defs: ReadonlyMap<string, VesselDefinition>): void {
    this.vesselDefs = defs;
  }

  setLakeName(label: string): void {
    this.modalTitle.textContent = `${label} — Lake Chart`;
  }

  setBathymetry(df: DepthField, geo: Geo, waterLevelM = 0, bounds?: GridBounds): void {
    this.df = df;
    this.geo = geo;
    this.waterLevelM = waterLevelM;
    this.bathyBounds = bounds;
    const m = df.manifest;
    const b = bounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    [this.westE, this.northN] = geo.toLocal({ lat: m.ulLat - b.r0 * m.dLat, lon: m.ulLon + b.c0 * m.dLon });
    [this.eastE, this.southN] = geo.toLocal({ lat: m.ulLat - b.r1 * m.dLat, lon: m.ulLon + b.c1 * m.dLon });
    this.chartBitmapDirty = true;
    if (this.visible || this.expanded) {
      this.rebuildChartBitmap();
    }
    this.recomputeLakeBounds();
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
    this.chartBitmapDirty = true;
    if ((this.visible || this.expanded) && this.df && this.geo) {
      this.rebuildChartBitmap();
    }
  }

  setShoreline(data: ShorelineData | null, geo: Geo): void {
    this.shorePolys = [];
    this.structPolys = [];
    this.shoreWalls = [];
    this.markerPts = [];
    if (!data) {
      this.recomputeLakeBounds();
      return;
    }
    const effectiveData =
      data.bounds.west <= -82.95 &&
      data.bounds.east >= -82.95 &&
      data.bounds.south <= 42.34 &&
      data.bounds.north >= 42.35
        ? augmentStClairShorelineForBelleIsle(data)
        : data;
    for (const apron of effectiveData.coastalAprons ?? []) {
      const poly = toChartPolygon(apron, geo, false);
      if (poly) this.shorePolys.push(poly);
    }
    for (const island of effectiveData.islands ?? []) {
      const poly = toChartPolygon(island, geo, true);
      if (poly) this.shorePolys.push(poly);
    }
    for (const structure of effectiveData.structures ?? []) {
      const poly = toChartPolygon(structure, geo, true);
      if (poly) this.structPolys.push(poly);
    }
    for (const wall of effectiveData.mainlandWalls ?? []) {
      if (wall.length < 2) continue;
      const pts = wall.map(([lat, lon]) => geo.toLocal({ lat, lon }));
      this.shoreWalls.push({ pts, ...aabbOf(pts) });
    }
    for (const m of effectiveData.markers ?? []) {
      const [e, n] = geo.toLocal({ lat: m.lat, lon: m.lon });
      this.markerPts.push({ e, n, kind: m.kind, color: m.color });
    }
    this.recomputeLakeBounds();
  }

  setBridges(lake: LakeId, geo: Geo): void {
    const lines = GREAT_LAKES_BRIDGES.filter((b) => b.lakes.includes(lake)).map((b) => {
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
    if (lake === 'michigan') {
      for (const [a, endB] of chicagoMainStemChartSegments(geo)) {
        lines.push({
          a,
          b: endB,
          minE: Math.min(a[0], endB[0]),
          maxE: Math.max(a[0], endB[0]),
          minN: Math.min(a[1], endB[1]),
          maxN: Math.max(a[1], endB[1]),
        });
      }
    }
    this.bridgeLines = lines;
  }

  private recomputeLakeBounds(): void {
    let minE = Infinity;
    let maxE = -Infinity;
    let minN = Infinity;
    let maxN = -Infinity;
    const include = (a: number, b: number, c: number, d: number) => {
      if (a < minE) minE = a;
      if (b > maxE) maxE = b;
      if (c < minN) minN = c;
      if (d > maxN) maxN = d;
    };
    for (const p of this.shorePolys) include(p.minE, p.maxE, p.minN, p.maxN);
    for (const w of this.shoreWalls) include(w.minE, w.maxE, w.minN, w.maxN);
    for (const s of this.structPolys) include(s.minE, s.maxE, s.minN, s.maxN);
    if ((this.chartBitmap || this.df) && this.eastE > this.westE && this.northN > this.southN) {
      include(this.westE, this.eastE, this.southN, this.northN);
    }
    this.lakeBounds = Number.isFinite(minE) && maxE > minE && maxN > minN ? { minE, maxE, minN, maxN } : null;
  }

  private estimateFullLakeSpanKm(): number {
    if (!this.lakeBounds) return 150;
    const spanM = Math.max(this.lakeBounds.maxE - this.lakeBounds.minE, this.lakeBounds.maxN - this.lakeBounds.minN);
    return Math.max(10, spanM / 1000);
  }

  private computeFullLakeView(canvasW: number, canvasH: number): { centerE: number; centerN: number; rangeKm: number } {
    let minE = this.lakeBounds?.minE ?? Infinity;
    let maxE = this.lakeBounds?.maxE ?? -Infinity;
    let minN = this.lakeBounds?.minN ?? Infinity;
    let maxN = this.lakeBounds?.maxN ?? -Infinity;

    for (const c of this.lastContacts) {
      if (c.east < minE) minE = c.east;
      if (c.east > maxE) maxE = c.east;
      if (c.north < minN) minN = c.north;
      if (c.north > maxN) maxN = c.north;
    }
    if (this.lastPlayer) {
      if (this.lastPlayer.east < minE) minE = this.lastPlayer.east;
      if (this.lastPlayer.east > maxE) maxE = this.lastPlayer.east;
      if (this.lastPlayer.north < minN) minN = this.lastPlayer.north;
      if (this.lastPlayer.north > maxN) maxN = this.lastPlayer.north;
    }

    if (!Number.isFinite(minE) || maxE <= minE || maxN <= minN) {
      return {
        centerE: this.lastPlayer?.east ?? 0,
        centerN: this.lastPlayer?.north ?? 0,
        rangeKm: 60,
      };
    }

    const spanE = (maxE - minE) * 1.1;
    const spanN = (maxN - minN) * 1.1;
    const aspect = Math.max(0.2, canvasW / Math.max(1, canvasH));
    // Our viewport maps `rangeKm * 1000` to `min(canvasW, canvasH)`.
    // So widthM = rangeM * (canvasW / minDim) and heightM = rangeM * (canvasH / minDim).
    const minDim = Math.min(canvasW, canvasH);
    const neededForE = spanE / (canvasW / Math.max(1, minDim));
    const neededForN = spanN / (canvasH / Math.max(1, minDim));
    const rangeM = Math.max(neededForE, neededForN, 4_000 * Math.min(1, aspect));

    return {
      centerE: (minE + maxE) * 0.5,
      centerN: (minN + maxN) * 0.5,
      rangeKm: rangeM / 1000,
    };
  }

  private rebuildChartBitmap(): void {
    const df = this.df;
    const geo = this.geo;
    if (!df || !geo) return;
    this.chartBitmapDirty = false;
    const m = df.manifest;
    const b = this.bathyBounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    const rows = b.r1 - b.r0 + 1;
    const cols = b.c1 - b.c0 + 1;
    [this.westE, this.northN] = geo.toLocal({ lat: m.ulLat - b.r0 * m.dLat, lon: m.ulLon + b.c0 * m.dLon });
    [this.eastE, this.southN] = geo.toLocal({
      lat: m.ulLat - b.r1 * m.dLat,
      lon: m.ulLon + b.c1 * m.dLon,
    });

    const stride = Math.max(1, Math.ceil(Math.max(rows, cols) / 768));
    const outRows = Math.max(1, Math.ceil(rows / stride));
    const outCols = Math.max(1, Math.ceil(cols / stride));

    const bmp = document.createElement('canvas');
    bmp.width = outCols;
    bmp.height = outRows;
    const bctx = bmp.getContext('2d');
    if (!bctx) return;

    const img = bctx.createImageData(outCols, outRows);
    const d = img.data;
    for (let ir = 0; ir < outRows; ir++) {
      const r = Math.min(b.r1, b.r0 + ir * stride);
      for (let ic = 0; ic < outCols; ic++) {
        const c = Math.min(b.c1, b.c0 + ic * stride);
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
        const i = (ir * outCols + ic) * 4;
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

  isVisible(): boolean {
    return this.visible;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.style.display = this.visible ? '' : 'none';
    if (this.visible && this.chartBitmapDirty && this.df && this.geo) {
      this.rebuildChartBitmap();
    }
    if (this.visible) {
      this.lastCompactRenderMs = -Infinity;
    }
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  isExpanded(): boolean {
    return this.expanded;
  }

  setExpanded(open: boolean): void {
    if (open && window.innerWidth < DESKTOP_MIN_WIDTH) return;
    if (this.expanded === open) return;
    this.expanded = open;
    this.modalBackdrop.classList.toggle('open', open);
    if (open) {
      this.followPlayer = true;
      this.selectedContactId = null;
      this.lastRosterRenderMs = 0;
      if (this.lastPlayer) {
        this.panEast = this.lastPlayer.east;
        this.panNorth = this.lastPlayer.north;
      }
    }
    this.syncPresetButtons();
    if (open && this.chartBitmapDirty && this.df && this.geo) {
      this.rebuildChartBitmap();
    }
    if (open && this.lastPlayer) {
      this.renderExpanded(this.lastPlayer, this.lastWorld, this.lastContacts);
    }
  }

  toggleExpanded(): void {
    this.setExpanded(!this.expanded);
  }

  zoomIn(): void {
    if (this.expanded) {
      this.fullLakeMode = false;
      this.expandedRangeKm = Math.max(0.5, this.expandedRangeKm / 1.5);
      this.syncPresetButtons();
      return;
    }
    this.rangeIdx = Math.max(0, this.rangeIdx - 1);
  }

  zoomOut(): void {
    if (this.expanded) {
      this.fullLakeMode = false;
      const maxKm = Math.max(400, this.estimateFullLakeSpanKm() * 1.35);
      this.expandedRangeKm = Math.min(maxKm, this.expandedRangeKm * 1.5);
      this.syncPresetButtons();
      return;
    }
    this.rangeIdx = Math.min(COMPACT_RANGES_KM.length - 1, this.rangeIdx + 1);
  }

  setRangeIdx(idx: number): void {
    this.rangeIdx = Math.max(0, Math.min(COMPACT_RANGES_KM.length - 1, idx));
  }

  private mergeContacts(v: VesselSnapshot, world?: WorldSnapshot): ChartContact[] {
    if (!world) return [];
    const coupledBarges = new Set<string>();
    for (const c of world.couplings ?? []) {
      if (c.status === 'coupled' || c.status === 'warning') {
        coupledBarges.add(c.bargeId);
      }
    }

    const contacts: ChartContact[] = [];
    const localIds = new Set<string>([v.id]);

    for (const other of world.vessels) {
      if (other.id === v.id) continue;
      localIds.add(other.id);
      const barge = isBargeId(other.id);
      contacts.push({
        id: other.id,
        defId: other.defId,
        ownerName: other.ownerName,
        isNpc: Boolean(other.isNpc),
        isSelf: false,
        isBarge: barge,
        suppressedBarge: barge || coupledBarges.has(other.id),
        east: other.east,
        north: other.north,
        heading: other.heading,
        sog: other.sog,
        lengthM: other.lengthM,
        beamM: other.beamM,
        isGrounded: other.damage.isGrounded,
        isBroken: other.damage.isBroken,
      });
    }

    const aisList: readonly AisContactSnapshot[] = world.aisContacts ?? [];
    for (const ais of aisList) {
      if (ais.isSelf || ais.id === v.id) continue;
      if (localIds.has(ais.id)) continue;
      if (ais.netId !== undefined && localIds.has(`net:${ais.netId}`)) continue;
      const barge = Boolean(ais.isBarge) || isBargeId(ais.id);
      contacts.push({
        id: ais.id,
        defId: ais.defId,
        ownerName: ais.ownerName,
        isNpc: Boolean(ais.isNpc),
        isSelf: false,
        isBarge: barge,
        suppressedBarge: barge || coupledBarges.has(ais.id),
        east: ais.east,
        north: ais.north,
        heading: ais.cog,
        sog: ais.sog,
        lengthM: ais.lengthM,
        beamM: ais.beamM,
        isGrounded: Boolean(ais.isGrounded),
        isBroken: false,
      });
    }

    return contacts;
  }

  update(v: VesselSnapshot | undefined, world?: WorldSnapshot): void {
    if (!v) return;
    this.lastPlayer = v;
    this.lastWorld = world;

    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(v.east - last[0], v.north - last[1]) >= 20) {
      this.trail.push([v.east, v.north]);
      if (this.trail.length > 250) this.trail.shift();
    }

    if (!this.visible && !this.expanded) return;

    if (this.chartBitmapDirty && this.df && this.geo) {
      this.rebuildChartBitmap();
    }

    const contacts = this.mergeContacts(v, world);
    this.lastContacts = contacts;

    if (this.visible) {
      const now = performance.now();
      if (now - this.lastCompactRenderMs >= 40 || this.lastCompactRangeIdx !== this.rangeIdx) {
        this.lastCompactRenderMs = now;
        this.lastCompactRangeIdx = this.rangeIdx;
        const rangeKm = COMPACT_RANGES_KM[this.rangeIdx]!;
        this.renderChart(this.ctx, SIZE_PX, SIZE_PX, v.east, v.north, rangeKm, v, world, contacts, false);
        this.rangeTxt.textContent = `${rangeKm} km`;
      }
    }

    if (this.expanded) {
      this.renderExpanded(v, world, contacts);
    }
  }

  private renderExpanded(v: VesselSnapshot, world: WorldSnapshot | undefined, contacts: readonly ChartContact[]): void {
    const cssW = Math.max(200, this.modalCanvasWrap.clientWidth || 640);
    const cssH = Math.max(200, this.modalCanvasWrap.clientHeight || 520);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.modalCanvas.width !== targetW || this.modalCanvas.height !== targetH) {
      this.modalCanvas.width = targetW;
      this.modalCanvas.height = targetH;
    }

    this.modalCtx.save();
    this.modalCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let centerE = this.panEast;
    let centerN = this.panNorth;
    let rangeKm = this.expandedRangeKm;

    if (this.fullLakeMode) {
      const full = this.computeFullLakeView(cssW, cssH);
      centerE = full.centerE;
      centerN = full.centerN;
      rangeKm = full.rangeKm;
    } else if (this.followPlayer) {
      centerE = v.east;
      centerN = v.north;
      this.panEast = centerE;
      this.panNorth = centerN;
    }

    const minDim = Math.min(cssW, cssH);
    const pxPerM = minDim / (rangeKm * 1000);
    this.lastModalView = { centerE, centerN, pxPerM, cssW, cssH };

    this.renderChart(this.modalCtx, cssW, cssH, centerE, centerN, rangeKm, v, world, contacts, true);
    this.modalCtx.restore();

    const now = performance.now();
    if (now - this.lastRosterRenderMs >= 450) {
      this.lastRosterRenderMs = now;
      this.updateRoster(v, contacts);
      if (this.sideTab === 'route') this.updateRoutePanel();
    }
  }

  private renderChart(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    centerE: number,
    centerN: number,
    rangeKm: number,
    v: VesselSnapshot,
    world: WorldSnapshot | undefined,
    contacts: readonly ChartContact[],
    expanded: boolean,
  ): void {
    const minDim = Math.min(canvasW, canvasH);
    const pxPerM = minDim / (rangeKm * 1000);
    const halfWM = canvasW / (2 * pxPerM);
    const halfHM = canvasH / (2 * pxPerM);
    const viewMinE = centerE - halfWM;
    const viewMaxE = centerE + halfWM;
    const viewMinN = centerN - halfHM;
    const viewMaxN = centerN + halfHM;

    ctx.clearRect(0, 0, canvasW, canvasH);
    ctx.fillStyle = '#0d2a36';
    ctx.fillRect(0, 0, canvasW, canvasH);

    const toPx = (east: number, north: number): [number, number] => [
      (east - centerE) * pxPerM + canvasW * 0.5,
      (centerN - north) * pxPerM + canvasH * 0.5,
    ];

    // Bathymetry bitmap positioned in world coordinates (safe even when zoomed out to Full Lake).
    if (this.chartBitmap && this.eastE > this.westE && this.northN > this.southN) {
      const [dx0, dy0] = toPx(this.westE, this.northN);
      const [dx1, dy1] = toPx(this.eastE, this.southN);
      const dw = dx1 - dx0;
      const dh = dy1 - dy0;
      if (dw > 0.5 && dh > 0.5 && dx1 >= 0 && dx0 <= canvasW && dy1 >= 0 && dy0 <= canvasH) {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.chartBitmap, 0, 0, this.chartBitmap.width, this.chartBitmap.height, dx0, dy0, dw, dh);
      }
    }

    if (
      this.shorePolys.length > 0 ||
      this.structPolys.length > 0 ||
      this.shoreWalls.length > 0 ||
      this.bridgeLines.length > 0
    ) {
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
        if (poly.maxE < viewMinE || poly.minE > viewMaxE || poly.maxN < viewMinN || poly.minN > viewMaxN) continue;
        ctx.beginPath();
        traceRing(poly.outer);
        for (const hole of poly.holes) traceRing(hole);
        ctx.fill('evenodd');
        if (poly.stroke) ctx.stroke();
      }
      ctx.fillStyle = '#8d9490';
      ctx.strokeStyle = '#505654';
      for (const poly of this.structPolys) {
        if (poly.maxE < viewMinE || poly.minE > viewMaxE || poly.maxN < viewMinN || poly.minN > viewMaxN) continue;
        ctx.beginPath();
        traceRing(poly.outer);
        for (const hole of poly.holes) traceRing(hole);
        ctx.fill('evenodd');
        ctx.stroke();
      }
      ctx.strokeStyle = '#746b4c';
      for (const wall of this.shoreWalls) {
        if (wall.maxE < viewMinE || wall.minE > viewMaxE || wall.maxN < viewMinN || wall.minN > viewMaxN) continue;
        ctx.beginPath();
        wall.pts.forEach(([east, north], i) => {
          const [px, py] = toPx(east, north);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
      }
      for (const br of this.bridgeLines) {
        if (br.maxE < viewMinE || br.minE > viewMaxE || br.maxN < viewMinN || br.minN > viewMaxN) continue;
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
    if (rangeKm <= (expanded ? 20 : 12) && this.markerPts.length > 0) {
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

    if (world?.locks && rangeKm <= 35) {
      this.drawLocksOverlay(ctx, world.locks, toPx);
    }
    if (this.geo && (rangeKm <= 40 || world?.contracts?.active)) {
      this.drawBerthsOverlay(ctx, this.geo, world?.harbor, toPx, pxPerM, rangeKm, world?.contracts?.active);
    }

    if (world?.challenge?.activeGate) {
      const g = world.challenge.activeGate;
      const rad = (g.headingDeg * Math.PI) / 180;
      const stbdE = Math.cos(rad);
      const stbdN = -Math.sin(rad);
      const [gx0, gy0] = toPx(g.east - stbdE * g.halfWidthM, g.north - stbdN * g.halfWidthM);
      const [gx1, gy1] = toPx(g.east + stbdE * g.halfWidthM, g.north + stbdN * g.halfWidthM);
      const [gcx, gcy] = toPx(g.east, g.north);
      ctx.save();
      ctx.strokeStyle = g.kind === 'haven' ? '#58efaa' : '#ffd257';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(gx0, gy0);
      ctx.lineTo(gx1, gy1);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = g.kind === 'haven' ? '#58efaa' : '#ffd257';
      ctx.beginPath();
      ctx.arc(gcx, gcy, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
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

    // ECDIS-lite planned route & active LOS steering vector
    this.drawRouteOverlay(ctx, canvasW, canvasH, v, toPx, pxPerM, expanded);

    // Active hawser towlines (player & NPC)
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

    // Find hovered contact in expanded view
    let hoveredId: string | null = null;
    if (expanded && this.hoverPx) {
      let bestD2 = 18 * 18;
      for (const c of contacts) {
        if (c.suppressedBarge) continue;
        const [cx, cy] = toPx(c.east, c.north);
        const d2 = (cx - this.hoverPx.x) ** 2 + (cy - this.hoverPx.y) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          hoveredId = c.id;
        }
      }
    }

    // Other vessels (human players, own barge, NPCs, full-lake AIS contacts)
    for (const other of contacts) {
      const [ox, oy] = toPx(other.east, other.north);
      if (ox < -24 || ox > canvasW + 24 || oy < -24 || oy > canvasH + 24) continue;

      const isOwnBarge = other.id === 'player-barge';
      const isHumanPlayer = !other.isNpc && !isOwnBarge && !other.isBarge;
      const minHalfL = expanded ? (isHumanPlayer ? 6 : 5) : 4.5;
      const minHalfB = expanded ? (isHumanPlayer ? 3 : 2.2) : 2.0;
      const halfL = Math.max((other.lengthM / 2) * pxPerM, minHalfL);
      const halfB = Math.max((other.beamM / 2) * pxPerM, minHalfB);

      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(other.heading);
      ctx.fillStyle =
        other.isGrounded || other.isBroken
          ? '#e03a32'
          : isOwnBarge
            ? '#9c4328'
            : isHumanPlayer
              ? '#4be38a'
              : '#35c9d8';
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

      if (!other.isBarge && other.sog > 0.3) {
        const leaderPx = Math.min(Math.max(other.sog * (expanded ? 1.1 : 0.8), 4), expanded ? 14 : 9);
        ctx.strokeStyle = isHumanPlayer ? '#7af0ab' : '#7be6f0';
        ctx.lineWidth = expanded ? 1.4 : 1.1;
        ctx.beginPath();
        ctx.moveTo(0, -halfL);
        ctx.lineTo(0, -halfL - leaderPx);
        ctx.stroke();
      }
      ctx.restore();

      if (expanded && other.id === this.selectedContactId) {
        ctx.save();
        ctx.strokeStyle = isHumanPlayer ? '#4be38a' : '#7be6f0';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(ox, oy, Math.max(halfL + 5, 11), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Submarine torpedo sightlines, running torpedoes, and impact rings
    if (world?.torpedoStatus) {
      const fE = Math.sin(v.heading);
      const fN = Math.cos(v.heading);
      const [sx, sy] = toPx(v.east, v.north);
      const [bx, by] = toPx(v.east + fE * 2500, v.north + fN * 2500);
      const [ax, ay] = toPx(v.east - fE * 1200, v.north - fN * 1200);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = expanded ? 1.4 : 1.0;
      ctx.strokeStyle = 'rgba(110, 232, 255, 0.42)';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(110, 232, 255, 0.24)';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ax, ay);
      ctx.stroke();
      ctx.restore();
    }

    for (const tp of world?.torpedoes ?? []) {
      const [tx, ty] = toPx(tp.east, tp.north);
      if (tx < -24 || tx > canvasW + 24 || ty < -24 || ty > canvasH + 24) continue;
      const tailLen = Math.min(tp.travelDistM, 140);
      const [wx, wy] = toPx(
        tp.east - Math.sin(tp.heading) * tailLen,
        tp.north - Math.cos(tp.heading) * tailLen,
      );
      ctx.save();
      ctx.strokeStyle = 'rgba(225, 250, 255, 0.72)';
      ctx.lineWidth = expanded ? 1.6 : 1.1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#a8f6ff';
      ctx.strokeStyle = '#0c1f2c';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(tx, ty, expanded ? 3.2 : 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    for (const ex of world?.explosions ?? []) {
      const [exX, exY] = toPx(ex.east, ex.north);
      if (exX < -40 || exX > canvasW + 40 || exY < -40 || exY > canvasH + 40) continue;
      const frac = Math.min(1, ex.ageS / 5.5);
      const rPx = (4 + frac * (expanded ? 22 : 14)) * ex.intensity;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 118, 62, ${(1 - frac) * 0.9})`;
      ctx.lineWidth = expanded ? 2.2 : 1.6;
      ctx.beginPath();
      ctx.arc(exX, exY, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Own-ship chevron
    const [ownX, ownY] = toPx(v.east, v.north);
    if (ownX >= -20 && ownX <= canvasW + 20 && ownY >= -20 && ownY <= canvasH + 20) {
      ctx.save();
      ctx.translate(ownX, ownY);
      ctx.rotate(v.heading);
      ctx.fillStyle = v.damage.isGrounded ? '#e03a32' : '#d67a16';
      ctx.strokeStyle = '#111820';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, expanded ? -10 : -8);
      ctx.lineTo(expanded ? 6 : 5, expanded ? 7 : 6);
      ctx.lineTo(0, expanded ? 4 : 3);
      ctx.lineTo(expanded ? -6 : -5, expanded ? 7 : 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Expanded view callout labels & HUD overlays (scale bar + north indicator)
    if (expanded) {
      this.drawExpandedLabels(ctx, canvasW, canvasH, rangeKm, contacts, toPx, hoveredId, ownX, ownY);
      this.drawScaleBar(ctx, canvasW, canvasH, pxPerM, rangeKm);
    }
  }

  private drawExpandedLabels(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    rangeKm: number,
    contacts: readonly ChartContact[],
    toPx: (east: number, north: number) => [number, number],
    hoveredId: string | null,
    ownX: number,
    ownY: number,
  ): void {
    ctx.save();
    ctx.textBaseline = 'middle';

    // Subtle "YOU" tag when zoomed out or panned
    if (
      (!this.followPlayer || rangeKm >= 28) &&
      ownX >= 0 &&
      ownX <= canvasW &&
      ownY >= 0 &&
      ownY <= canvasH
    ) {
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const label = 'YOU';
      const tw = ctx.measureText(label).width + 10;
      const lx = Math.round(ownX - tw * 0.5);
      const ly = Math.round(ownY + 12);
      ctx.fillStyle = 'rgba(18, 22, 28, 0.82)';
      ctx.strokeStyle = 'rgba(214, 122, 22, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, 16, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd28a';
      ctx.fillText(label, lx + 5, ly + 8.5);
    }

    for (const c of contacts) {
      if (c.suppressedBarge) continue;
      const [ox, oy] = toPx(c.east, c.north);
      if (ox < -20 || ox > canvasW + 20 || oy < -20 || oy > canvasH + 20) continue;

      const isHuman = !c.isNpc;
      const isHovered = c.id === hoveredId || c.id === this.selectedContactId;
      const vesselName = this.vesselDefs.get(c.defId)?.name ?? c.defId;
      const sogStr = `${msToKn(c.sog).toFixed(1)} kn`;

      if (isHuman) {
        const name = c.ownerName?.trim() || 'Player';
        const sub = `${vesselName} · ${sogStr}`;
        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w1 = ctx.measureText(name).width + 14;
        ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        const w2 = ctx.measureText(sub).width;
        const boxW = Math.ceil(Math.max(w1, w2) + 12);
        const boxH = 30;
        const bx = Math.round(ox + 10);
        const by = Math.round(oy - boxH - 4);

        ctx.fillStyle = 'rgba(8, 22, 30, 0.88)';
        ctx.strokeStyle = 'rgba(75, 227, 138, 0.72)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 5);
        ctx.fill();
        ctx.stroke();

        // Green dot
        ctx.fillStyle = '#4be38a';
        ctx.beginPath();
        ctx.arc(bx + 10, by + 10, 3.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(name, bx + 17, by + 10.5);

        ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = '#9fc0d4';
        ctx.fillText(sub, bx + 6, by + 22.5);
      } else if (rangeKm <= 30 || isHovered) {
        const text = isHovered ? `${vesselName} · ${sogStr}` : vesselName;
        ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        const boxW = Math.ceil(ctx.measureText(text).width + 10);
        const boxH = 17;
        const bx = Math.round(ox + 8);
        const by = Math.round(oy - boxH - 2);

        ctx.fillStyle = isHovered ? 'rgba(10, 26, 38, 0.92)' : 'rgba(10, 22, 32, 0.72)';
        ctx.strokeStyle = isHovered ? 'rgba(53, 201, 216, 0.85)' : 'rgba(53, 201, 216, 0.38)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#9ae6f0';
        ctx.fillText(text, bx + 5, by + 9);
      }
    }
    ctx.restore();
  }

  private drawScaleBar(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    pxPerM: number,
    rangeKm: number,
  ): void {
    const targetM = 90 / Math.max(pxPerM, 1e-6);
    const niceStepsM = [100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000];
    let barM = niceStepsM[0]!;
    for (const s of niceStepsM) {
      if (s <= targetM * 1.4) barM = s;
    }
    const barPx = barM * pxPerM;
    const label = barM >= 1000 ? `${barM / 1000} km` : `${barM} m`;

    ctx.save();
    const x = 14;
    const y = canvasH - 18;
    ctx.fillStyle = 'rgba(8, 20, 30, 0.72)';
    ctx.beginPath();
    ctx.roundRect(x - 6, y - 18, Math.max(barPx, 52) + 12, 26, 4);
    ctx.fill();

    ctx.strokeStyle = '#d8ebf7';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y);
    ctx.lineTo(x + barPx, y);
    ctx.lineTo(x + barPx, y - 4);
    ctx.stroke();

    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#d8ebf7';
    ctx.fillText(`${label} · view ${rangeKm >= 10 ? rangeKm.toFixed(0) : rangeKm.toFixed(1)} km`, x, y - 7);

    // North arrow in top-right of map
    const nx = canvasW - 22;
    const ny = 24;
    ctx.fillStyle = 'rgba(8, 20, 30, 0.72)';
    ctx.beginPath();
    ctx.arc(nx, ny, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d8ebf7';
    ctx.textAlign = 'center';
    ctx.fillText('N', nx, ny + 1);
    ctx.beginPath();
    ctx.moveTo(nx, ny - 11);
    ctx.lineTo(nx + 3.5, ny - 5);
    ctx.lineTo(nx - 3.5, ny - 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private updateRoster(v: VesselSnapshot, contacts: readonly ChartContact[]): void {
    const visibleContacts = contacts.filter((c) => !c.suppressedBarge);
    const players: ChartContact[] = [];
    const npcs: ChartContact[] = [];
    for (const c of visibleContacts) {
      if (c.isNpc) npcs.push(c);
      else players.push(c);
    }

    const distOf = (c: ChartContact) => Math.hypot(c.east - v.east, c.north - v.north);
    players.sort((a, b) => distOf(a) - distOf(b));
    npcs.sort((a, b) => distOf(a) - distOf(b));

    this.rosterCountEl.textContent = `${players.length}P · ${npcs.length} NPC`;

    const formatRow = (c: ChartContact): string => {
      const dE = c.east - v.east;
      const dN = c.north - v.north;
      const distNm = Math.hypot(dE, dN) / METERS_PER_NM;
      const brgDeg = Math.round((((Math.atan2(dE, dN) * 180) / Math.PI) + 360) % 360) % 360;
      const vesselName = this.vesselDefs.get(c.defId)?.name ?? c.defId;
      const sogStr = `${msToKn(c.sog).toFixed(1)} kn`;
      const posStr = `${String(brgDeg).padStart(3, '0')}° · ${distNm.toFixed(1)} nm`;
      const selCls = c.id === this.selectedContactId ? ' selected' : '';
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

      if (!c.isNpc) {
        const uname = esc(c.ownerName?.trim() || 'Player');
        return `<button type="button" class="chart-roster-row${selCls}" data-contact-id="${esc(c.id)}">
          <div class="chart-roster-top"><span class="chart-roster-dot player"></span><span>${uname}</span></div>
          <div class="chart-roster-meta">${esc(vesselName)}</div>
          <div class="chart-roster-meta">${sogStr} · ${posStr}</div>
        </button>`;
      }
      return `<button type="button" class="chart-roster-row${selCls}" data-contact-id="${esc(c.id)}">
        <div class="chart-roster-top"><span class="chart-roster-dot npc"></span><span>${esc(vesselName)}</span></div>
        <div class="chart-roster-meta">${sogStr} · ${posStr}</div>
      </button>`;
    };

    const parts: string[] = [];
    if (players.length > 0) {
      parts.push(`<div class="chart-roster-sec">Players (${players.length})</div>`);
      for (const p of players) parts.push(formatRow(p));
    }
    if (npcs.length > 0) {
      parts.push(`<div class="chart-roster-sec">Traffic (${npcs.length})</div>`);
      for (const n of npcs) parts.push(formatRow(n));
    }
    if (parts.length === 0) {
      parts.push('<div class="chart-roster-empty">No other ships in this lake</div>');
    }

    const html = parts.join('');
    if (html !== this.lastRosterSig) {
      this.lastRosterSig = html;
      this.rosterList.innerHTML = html;
    }
  }

  private drawRouteOverlay(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    v: VesselSnapshot,
    toPx: (east: number, north: number) => [number, number],
    pxPerM: number,
    expanded: boolean,
  ): void {
    const geo = this.geo;
    if (!geo) return;
    const wps = this.routeWaypoints;

    if (wps.length > 0) {
      const localPts = wps.map((w) => geo.toLocal(w));
      const g = this.routeGuidance;
      const activeIdx = g.completed ? wps.length : g.activeIndex;

      ctx.save();
      // Completed legs
      if (activeIdx >= 2) {
        ctx.strokeStyle = 'rgba(190, 120, 175, 0.45)';
        ctx.lineWidth = expanded ? 1.8 : 1.2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        for (let i = 0; i < Math.min(activeIdx, localPts.length); i++) {
          const [px, py] = toPx(localPts[i]![0], localPts[i]![1]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Upcoming legs
      if (activeIdx + 1 < localPts.length) {
        ctx.strokeStyle = '#e44bb8';
        ctx.lineWidth = expanded ? 2.2 : 1.5;
        ctx.beginPath();
        const startI = Math.max(0, activeIdx);
        for (let i = startI; i < localPts.length; i++) {
          const [px, py] = toPx(localPts[i]![0], localPts[i]![1]);
          if (i === startI) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Active leg & XTE corridor
      if (!g.completed && activeIdx < localPts.length) {
        const [aE, aN] = activeIdx > 0 ? localPts[activeIdx - 1]! : [v.east, v.north];
        const [bE, bN] = localPts[activeIdx]!;
        const dx = bE - aE;
        const dy = bN - aN;
        const segLen = Math.hypot(dx, dy);

        if (expanded && pxPerM >= 0.04 && segLen > 10) {
          const nx = (dy / segLen) * 100;
          const ny = (-dx / segLen) * 100;
          ctx.strokeStyle = 'rgba(255, 79, 216, 0.28)';
          ctx.lineWidth = 1;
          ctx.setLineDash([5, 5]);
          for (const sign of [-1, 1] as const) {
            const [p0x, p0y] = toPx(aE + sign * nx, aN + sign * ny);
            const [p1x, p1y] = toPx(bE + sign * nx, bN + sign * ny);
            ctx.beginPath();
            ctx.moveTo(p0x, p0y);
            ctx.lineTo(p1x, p1y);
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }

        const [aPx, aPy] = toPx(aE, aN);
        const [bPx, bPy] = toPx(bE, bN);
        ctx.strokeStyle = '#ff4fd8';
        ctx.lineWidth = expanded ? 3.0 : 2.0;
        ctx.beginPath();
        ctx.moveTo(aPx, aPy);
        ctx.lineTo(bPx, bPy);
        ctx.stroke();
      }

      // Active LOS steering vector in TRACK autopilot mode
      if (
        this.apMode === 'track' &&
        g.active &&
        g.aimEast !== null &&
        g.aimNorth !== null
      ) {
        const [sx, sy] = toPx(v.east, v.north);
        const [ax, ay] = toPx(g.aimEast, g.aimNorth);
        ctx.strokeStyle = '#ffd257';
        ctx.lineWidth = expanded ? 1.8 : 1.3;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ax, ay);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Waypoint double-ring markers & labels
      ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < wps.length; i++) {
        const [e, n] = localPts[i]!;
        const [px, py] = toPx(e, n);
        if (px < -24 || px > canvasW + 24 || py < -24 || py > canvasH + 24) continue;
        const isActive = !g.completed && i === activeIdx;
        const color = isActive ? '#ffd257' : i < activeIdx ? 'rgba(190,120,175,0.65)' : '#ff4fd8';

        ctx.strokeStyle = '#111820';
        ctx.lineWidth = expanded ? 3.2 : 2.2;
        ctx.beginPath();
        ctx.arc(px, py, expanded ? 6 : 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = expanded ? 1.8 : 1.3;
        ctx.beginPath();
        ctx.arc(px, py, expanded ? 6 : 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, expanded ? 2.2 : 1.5, 0, Math.PI * 2);
        ctx.fill();

        if (expanded) {
          const wp = wps[i]!;
          const label = wp.name ? wp.name : `W${i + 1}`;
          const tw = ctx.measureText(label).width + 8;
          ctx.fillStyle = 'rgba(8, 18, 28, 0.8)';
          ctx.beginPath();
          ctx.roundRect(px + 9, py - 8, tw, 15, 3);
          ctx.fill();
          ctx.fillStyle = isActive ? '#ffd257' : '#ffb8ee';
          ctx.fillText(label, px + 13, py);
        }
      }
      ctx.restore();
    }

    // Plot-mode cursor rubber-band preview line
    if (expanded && this.plotMode && this.hoverPx && this.dragWaypointIdx === null) {
      const target = this.pxToLocal(this.hoverPx.x, this.hoverPx.y);
      if (target) {
        const [origE, origN] =
          wps.length > 0 ? geo.toLocal(wps[wps.length - 1]!) : [v.east, v.north];
        const dE = target[0] - origE;
        const dN = target[1] - origN;
        const distM = Math.hypot(dE, dN);
        if (distM > 5) {
          const [ox, oy] = toPx(origE, origN);
          const brg = ((((Math.atan2(dE, dN) * 180) / Math.PI) % 360) + 360) % 360;
          const badge = `${String(Math.round(brg) % 360).padStart(3, '0')}° · ${(distM / METERS_PER_NM).toFixed(2)} nm`;
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 210, 87, 0.72)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(ox, oy);
          ctx.lineTo(this.hoverPx.x, this.hoverPx.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          const bw = ctx.measureText(badge).width + 10;
          const bx = Math.min(canvasW - bw - 6, this.hoverPx.x + 12);
          const by = Math.max(8, this.hoverPx.y - 22);
          ctx.fillStyle = 'rgba(8, 18, 28, 0.88)';
          ctx.strokeStyle = 'rgba(255, 210, 87, 0.65)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, 17, 4);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#ffe59c';
          ctx.textBaseline = 'middle';
          ctx.fillText(badge, bx + 5, by + 9);
          ctx.restore();
        }
      }
    }
  }

  private updateRoutePanel(): void {
    const g = this.routeGuidance;
    const wps = this.routeWaypoints;

    this.routeSumDtw.textContent = g.active ? `${g.distToWptNm.toFixed(2)} nm` : '--';
    this.routeSumRem.textContent = g.active ? `${g.totalRemainingNm.toFixed(2)} nm` : '--';
    this.routeSumXte.textContent = g.active
      ? `${Math.abs(g.xteM).toFixed(0)}m ${g.xteM >= 0 ? 'R' : 'L'}`
      : '--';
    this.routeSumEta.textContent = g.active ? formatEtaShort(g.eteTotalS) : g.completed ? 'ARR' : '--';

    this.routeTrackBtn.disabled = !g.active;
    this.routeTrackBtn.classList.toggle('track-on', this.apMode === 'track');
    this.routeChannelBtn.style.display = this.hasChannelRoute ? '' : 'none';
    this.routeContractBtn.style.display = this.hasContractRouteTarget ? '' : 'none';

    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const geo = this.geo;
    let html = '';
    if (wps.length === 0) {
      html = '<div class="chart-roster-empty">No waypoints plotted</div>';
    } else {
      const parts: string[] = [];
      for (let i = 0; i < wps.length; i++) {
        const wp = wps[i]!;
        const isActive = !g.completed && i === g.activeIndex;
        const name = esc(wp.name ?? `WPT ${i + 1}`);
        let meta = `${Math.abs(wp.lat).toFixed(3)}°N ${Math.abs(wp.lon).toFixed(3)}°W`;
        if (i > 0 && geo) {
          const [ae, an] = geo.toLocal(wps[i - 1]!);
          const [be, bn] = geo.toLocal(wp);
          const dE = be - ae;
          const dN = bn - an;
          const nm = Math.hypot(dE, dN) / METERS_PER_NM;
          const brg = ((((Math.atan2(dE, dN) * 180) / Math.PI) % 360) + 360) % 360;
          meta = `Leg ${String(Math.round(brg) % 360).padStart(3, '0')}° · ${nm.toFixed(2)} nm`;
        } else if (isActive && g.active) {
          meta = `Direct ${String(Math.round(g.bearingToWptDeg) % 360).padStart(3, '0')}° · ${g.distToWptNm.toFixed(2)} nm`;
        }
        parts.push(`<div class="chart-wp-row${isActive ? ' active' : ''}">
          <button type="button" class="chart-wp-main" data-wp-idx="${i}">
            <span class="chart-wp-top">#${i + 1} ${name}</span>
            <span class="chart-wp-sub">${meta}</span>
          </button>
          <button type="button" class="chart-wp-del" data-wp-idx="${i}" title="Remove waypoint">×</button>
        </div>`);
      }
      html = parts.join('');
    }
    if (html !== this.lastRouteListSig) {
      this.lastRouteListSig = html;
      this.routeList.innerHTML = html;
    }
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
    if (locks.complexId === 'welland') {
      for (const ch of locks.locks) {
        const oE = ch.originEast ?? locks.originEast;
        const oN = ch.originNorth ?? locks.originNorth;
        const hdg = (ch.headingDeg ?? locks.originHeadingDeg) * DEG;
        const cAxE = Math.sin(hdg);
        const cAxN = Math.cos(hdg);
        const cStE = Math.cos(hdg);
        const cStN = -Math.sin(hdg);
        const chToWorld = (s: number, t: number): [number, number] => [
          oE + s * cAxE + t * cStE,
          oN + s * cAxN + t * cStN,
        ];
        const hs = ch.lengthM / 2;
        const t0 = ch.tCenterM - ch.widthM / 2;
        const t1 = ch.tCenterM + ch.widthM / 2;
        const isActive = ch.id === locks.activeLockId;
        ctx.beginPath();
        [
          [-hs, t0],
          [hs, t0],
          [hs, t1],
          [-hs, t1],
        ].forEach(([s, t], i) => {
          const [e, n] = chToWorld(s!, t!);
          const [px, py] = toPx(e, n);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = isActive ? 'rgba(63, 167, 224, 0.32)' : 'rgba(63, 167, 224, 0.16)';
        ctx.fill();
        ctx.strokeStyle = isActive ? '#3fa7e0' : '#4a6575';
        ctx.lineWidth = isActive ? 1.5 : 1;
        ctx.stroke();

        for (const [gs, open] of [
          [-hs, ch.westGateOpen],
          [hs, ch.eastGateOpen],
        ] as const) {
          const [e0, n0] = chToWorld(gs, t0);
          const [e1, n1] = chToWorld(gs, t1);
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
      return;
    }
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

  private drawBerthsOverlay(
    ctx: CanvasRenderingContext2D,
    geo: Geo,
    harbor: HarborStateSnapshot | undefined,
    toPx: (east: number, north: number) => [number, number],
    pxPerM: number,
    rangeKm: number,
    activeContract?: ActiveContractState | null,
  ): void {
    const lakeEntry = (Object.keys(LAKE_ORIGINS) as LakeId[]).find(
      (id) =>
        Math.abs(LAKE_ORIGINS[id].lat - geo.origin.lat) < 1e-4 &&
        Math.abs(LAKE_ORIGINS[id].lon - geo.origin.lon) < 1e-4,
    );
    if (!lakeEntry) return;
    const berths = getBerthsForLake(lakeEntry);
    if (berths.length === 0) return;

    const targetBerthId = !activeContract
      ? null
      : activeContract.status === 'accepted' || activeContract.status === 'loading'
        ? activeContract.spec.originBerthId
        : activeContract.status === 'in_transit' || activeContract.status === 'unloading'
          ? activeContract.spec.destBerthId
          : null;

    const occById = new Map(harbor?.berths.map((b) => [b.berthId, b]) ?? []);
    const clr = harbor?.clearance;
    ctx.save();
    for (const b of berths) {
      const [oe, on] = geo.toLocal({ lat: b.lat, lon: b.lon });
      const rad = b.headingDeg * DEG;
      const axE = Math.sin(rad);
      const axN = Math.cos(rad);
      const stE = Math.cos(rad);
      const stN = -Math.sin(rad);
      const hl = b.lengthM * 0.5;

      const [e0, n0] = [oe - hl * axE, on - hl * axN];
      const [e1, n1] = [oe + hl * axE, on + hl * axN];
      const [p0x, p0y] = toPx(e0, n0);
      const [p1x, p1y] = toPx(e1, n1);

      const boxW = b.boxWidthM;
      const boxE0 = e0 + boxW * b.waterNormalSide * stE;
      const boxN0 = n0 + boxW * b.waterNormalSide * stN;
      const boxE1 = e1 + boxW * b.waterNormalSide * stE;
      const boxN1 = n1 + boxW * b.waterNormalSide * stN;
      const [q0x, q0y] = toPx(boxE0, boxN0);
      const [q1x, q1y] = toPx(boxE1, boxN1);

      const occ = occById.get(b.id);
      const isOccupiedByOther = Boolean(occ?.mooredVesselId && !(clr?.berthId === b.id && clr.isMoored));
      const isActive = clr?.berthId === b.id;
      const isContractTarget = b.id === targetBerthId;

      const strokeCol = isContractTarget
        ? '#ffcf4a'
        : isOccupiedByOther
          ? '#ff5b52'
          : isActive && (clr?.isMoored || clr?.canMoor)
            ? '#4be38a'
            : '#3fa7e0';

      if (pxPerM >= 0.04) {
        ctx.fillStyle = isContractTarget
          ? 'rgba(255, 207, 74, 0.24)'
          : isOccupiedByOther
            ? 'rgba(255, 91, 82, 0.2)'
            : isActive && (clr?.isMoored || clr?.canMoor)
              ? 'rgba(75, 227, 138, 0.22)'
              : 'rgba(63, 167, 224, 0.16)';
        ctx.beginPath();
        ctx.moveTo(p0x, p0y);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(q1x, q1y);
        ctx.lineTo(q0x, q0y);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = isContractTarget ? 2.6 : 2;
      ctx.beginPath();
      ctx.moveTo(p0x, p0y);
      ctx.lineTo(p1x, p1y);
      ctx.stroke();

      if (isContractTarget) {
        const [cx, cy] = toPx(oe, on);
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.strokeStyle = '#ffcf4a';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (rangeKm <= 16 || isContractTarget) {
        const [cx, cy] = toPx(oe, on);
        const prefix = isContractTarget ? '★ ' : '';
        const tag = occ?.occupiedByName ? `${prefix}${b.berthName} (${occ.occupiedByName})` : `${prefix}${b.berthName}`;
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillStyle = strokeCol;
        ctx.fillText(tag, cx + 8, cy - 4);
      }
    }
    ctx.restore();
  }
}
