// Collapsible Bridge Helm Console: houses EngineTelegraph, GyroTape, Autopilot strip,
// bow thruster panel, RudderIndicator, bridge-wing station controls, and night dimming.

import { formatEtaShort, type RouteGuidanceSnapshot } from '@shipsim/sim-core/sim/nav/RoutePlanner';
import type { AutopilotMode, AutopilotSnapshot } from '@shipsim/sim-core/sim/nav/Autopilot';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { mToFt, msToKn, radToDeg } from '@shipsim/sim-core/shared/units';
import type { BridgeStation, CameraMode } from '../render/camera/CameraRig';
import { EngineTelegraph } from './controls/EngineTelegraph';
import { getHelmPalette, resolveHelmNightBlend, type HelmDimMode } from './helmTheme';
import { GyroTape } from './instruments/GyroTape';
import { RudderIndicator } from './instruments/RudderIndicator';

export interface HelmConsoleCallbacks {
  onThrottle: (val: number) => void;
  onRudder: (rad: number) => void;
  onThruster: (val: number | null) => void;
  onApSetMode: (mode: AutopilotMode) => void;
  onApNudge: (deltaDeg: number) => void;
  onApSync: () => void;
  onOpenRoutePlanner: () => void;
  onBridgeStation: (station: BridgeStation) => void;
  onBridgeRecenter: () => void;
  onOpenChanged: (open: boolean) => void;
}

const HELM_CSS = `
.helm-console{position:absolute;bottom:max(14px,env(safe-area-inset-bottom));left:max(12px,env(safe-area-inset-left));right:calc(max(12px,env(safe-area-inset-right)) + var(--helm-right-pad,212px));max-width:740px;z-index:12;display:none;flex-direction:column;gap:7px;padding:8px 10px;border-radius:10px;background:rgba(8,18,28,.88);border:1px solid rgba(140,196,232,.3);box-shadow:0 12px 32px rgba(0,0,0,.46);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);pointer-events:auto;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7;transition:background .25s ease,border-color .25s ease,color .25s ease}
.helm-console.open{display:flex}
.helm-console.helm-night{background:rgba(18,6,8,.94);border-color:rgba(205,76,58,.44);color:#ffa68a}
.helm-console .hc-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:5px;border-bottom:1px solid rgba(140,196,232,.18);flex-wrap:wrap}
.helm-console.helm-night .hc-head{border-bottom-color:rgba(205,76,58,.28)}
.helm-console .hc-tabs{display:flex;align-items:center;gap:6px;min-width:0}
.helm-console .hc-tab{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:3px 8px;border-radius:5px;background:rgba(63,167,224,.22);border:1px solid rgba(140,210,250,.48);color:#fff;white-space:nowrap}
.helm-console.helm-night .hc-tab{background:rgba(180,52,36,.28);border-color:rgba(255,112,84,.58);color:#ffd0be}
.helm-console .hc-chip{font-size:10.5px;color:#9fc3dc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.helm-console.helm-night .hc-chip{color:#cf6f58}
.helm-console .hc-tools{display:flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
.helm-console .hc-wings{display:none;align-items:center;gap:2px;margin-right:4px}
.helm-console .hc-wings.show{display:inline-flex}
.helm-console .hc-btn{pointer-events:auto;background:rgba(16,34,50,.9);color:#dcebf5;border:1px solid rgba(160,200,230,.3);border-radius:4px;padding:3px 7px;font:inherit;font-size:10.5px;font-weight:700;line-height:1.2;cursor:pointer;touch-action:manipulation;white-space:nowrap}
.helm-console .hc-btn:hover{background:rgba(36,78,108,.92)}
.helm-console .hc-btn.active{background:rgba(63,167,224,.36);border-color:rgba(155,216,250,.75);color:#fff}
.helm-console .hc-btn.ap-on{background:rgba(28,120,76,.48);border-color:rgba(94,224,138,.78);color:#e9fff2}
.helm-console .hc-btn:disabled{opacity:.45;cursor:default}
.helm-console .hc-btn-mini{padding:2px 5px;font-size:10px}
.helm-console.helm-night .hc-btn{background:rgba(42,12,12,.92);color:#ffaa8e;border-color:rgba(205,76,58,.42)}
.helm-console.helm-night .hc-btn:hover{background:rgba(68,18,16,.95)}
.helm-console.helm-night .hc-btn.active{background:rgba(190,56,38,.42);border-color:rgba(255,130,96,.78);color:#ffd8c8}
.helm-console.helm-night .hc-btn.ap-on{background:rgba(180,82,22,.46);border-color:rgba(255,179,92,.8);color:#ffe4be}
.helm-console .hc-sec-title{font-size:9.5px;font-weight:700;letter-spacing:.08em;color:#8fb0c6;text-transform:uppercase;text-align:center}
.helm-console.helm-night .hc-sec-title{color:#be604e}
.helm-console .hc-deck{display:grid;grid-template-columns:126px minmax(240px,1fr) 172px;gap:9px;align-items:stretch}
.helm-console .hc-center{display:flex;flex-direction:column;justify-content:space-between;gap:6px;min-width:0}
.helm-console .hc-gyro-wrap{width:100%;border:1px solid rgba(140,196,232,.22);border-radius:6px;overflow:hidden;background:rgba(11,24,38,.9)}
.helm-console.helm-night .hc-gyro-wrap{border-color:rgba(205,76,58,.34);background:rgba(26,8,10,.95)}
.helm-console .hc-gyro-canvas{display:block;width:100%;height:60px}
.helm-console .hc-tele{display:flex;flex-direction:column;gap:4px;padding:5px 6px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-tele{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-tele-body{display:flex;gap:6px;align-items:stretch;flex:1;min-height:92px}
.helm-console .hc-tele-track{position:relative;width:24px;border-radius:4px;background:rgba(255,255,255,.09);cursor:pointer;touch-action:none;flex-shrink:0}
.helm-console .hc-tele-zero{position:absolute;top:50%;left:0;right:0;height:1px;background:rgba(255,255,255,.35)}
.helm-console .hc-tele-fill{position:absolute;left:2px;right:2px;border-radius:2px;background:#3fa7e0}
.helm-console .hc-tele-cmd{position:absolute;left:-3px;right:-3px;height:4px;border-radius:2px;background:#ffd257}
.helm-console .hc-tele-ladder{display:flex;flex-direction:column;justify-content:space-between;gap:2px;flex:1;min-width:0}
.helm-console .hc-detent{padding:2px 4px;font-size:9.5px;text-align:center;width:100%}
.helm-console .hc-detent-ast{opacity:.9}
.helm-console .hc-tele-foot{text-align:center;line-height:1.15}
.helm-console .hc-tele-order{font-size:10.5px;font-weight:700}
.helm-console .hc-tele-rpm{font-size:9.5px;color:#8fb0c6}
.helm-console.helm-night .hc-tele-rpm{color:#be604e}
.helm-console .hc-ap{display:flex;flex-direction:column;gap:4px;padding:5px 7px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-ap{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-ap-row{display:flex;align-items:center;justify-content:space-between;gap:4px;flex-wrap:wrap}
.helm-console .hc-ap-grp{display:flex;align-items:center;gap:3px}
.helm-console .hc-ap-target{font-size:12px;font-weight:700;min-width:44px;text-align:center}
.helm-console .hc-ap-status{font-size:9.5px;font-weight:700;letter-spacing:.05em;color:#8fb0c6;text-align:right}
.helm-console.helm-night .hc-ap-status{color:#be604e}
.helm-console .hc-thr{display:flex;align-items:center;gap:5px;padding:4px 7px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2);font-size:10px}
.helm-console .hc-route{display:none;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:6px;background:rgba(28,14,34,.72);border:1px solid rgba(228,75,184,.42);font-size:10px;color:#ffd0f4}
.helm-console .hc-route.show{display:flex}
.helm-console.helm-night .hc-route{background:rgba(30,8,12,.9);border-color:rgba(220,92,72,.45);color:#ffb8a0}
.helm-console .hc-route-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.helm-console.helm-night .hc-thr{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-thr-bar{position:relative;flex:1;height:14px;background:rgba(255,255,255,.1);border-radius:3px;cursor:pointer;touch-action:none;min-width:54px}
.helm-console .hc-thr-c{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.35)}
.helm-console .hc-thr-fill{position:absolute;top:0;bottom:0;background:#3fa7e0;border-radius:2px}
.helm-console.helm-night .hc-thr-fill{background:#ff684a}
.helm-console .hc-thr-val{min-width:62px;text-align:right;font-size:9.5px;color:#b8d5e8}
.helm-console.helm-night .hc-thr-val{color:#e0866e}
.helm-console .hc-rai{display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:2px;padding:5px 4px;border-radius:6px;background:rgba(11,24,38,.78);border:1px solid rgba(140,196,232,.2)}
.helm-console.helm-night .hc-rai{background:rgba(26,8,10,.86);border-color:rgba(205,76,58,.32)}
.helm-console .hc-rai-canvas{display:block;cursor:ew-resize;touch-action:none}
.helm-console .hc-rai-foot{width:100%;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 3px}
.helm-console .hc-rai-readout{display:flex;flex-direction:column;line-height:1.15}
.helm-console .hc-rai-val{font-size:10.5px;font-weight:700}
.helm-console .hc-rai-tag{font-size:9px;color:#8fb0c6}

@media (max-width:759px){
  .helm-console{left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));bottom:max(8px,env(safe-area-inset-bottom));max-width:none;padding:6px 8px;gap:5px}
  .helm-console .hc-deck{grid-template-columns:1fr 1fr;gap:6px}
  .helm-console .hc-center{grid-column:1 / -1;order:-1}
  .helm-console .hc-tele-body{min-height:76px}
  .helm-console .hc-btn{padding:4px 7px;font-size:10.5px}
}
`;

function bindHoldBtn(btn: HTMLButtonElement, onPress: () => void, onRelease: () => void): void {
  const end = (e: PointerEvent) => {
    if (btn.hasPointerCapture(e.pointerId)) btn.releasePointerCapture(e.pointerId);
    btn.classList.remove('active');
    onRelease();
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('active');
    onPress();
  });
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('lostpointercapture', () => {
    btn.classList.remove('active');
    onRelease();
  });
}

const DIM_CYCLE: readonly HelmDimMode[] = ['auto', 'day', 'night'];

export class HelmConsole {
  private readonly root: HTMLDivElement;
  private readonly chipEl: HTMLSpanElement;
  private readonly wingsEl: HTMLDivElement;
  private readonly wingBtns = new Map<BridgeStation, HTMLButtonElement>();
  private readonly dimBtn: HTMLButtonElement;
  private readonly telegraph: EngineTelegraph;
  private readonly gyroTape: GyroTape;
  private readonly rudderIndicator: RudderIndicator;
  private readonly apStbyBtn: HTMLButtonElement;
  private readonly apHdgBtn: HTMLButtonElement;
  private readonly apTrackBtn: HTMLButtonElement;
  private readonly apTargetEl: HTMLSpanElement;
  private readonly apStatusEl: HTMLSpanElement;
  private readonly routeBarEl: HTMLDivElement;
  private readonly routeBarTxtEl: HTMLSpanElement;
  private readonly thrWrap: HTMLDivElement;
  private readonly thrFill: HTMLDivElement;
  private readonly thrVal: HTMLSpanElement;

  private open = false;
  private openedByAuto = false;
  private userOverride: 'open' | 'closed' | null = null;
  private dimMode: HelmDimMode = 'auto';
  private hasBowThruster = true;
  private lastChipText = '';
  private lastApTargetText = '';
  private lastApStatusText = '';
  private lastRouteBarText = '';
  private lastThrText = '';
  private lastNightClass = false;
  private lastChartVisible = true;

  constructor(
    parent: HTMLElement,
    maxRudderRad: number,
    maxRpm: number,
    hasBowThruster: boolean,
    private readonly cb: HelmConsoleCallbacks,
  ) {
    if (!document.getElementById('helm-console-style')) {
      const style = document.createElement('style');
      style.id = 'helm-console-style';
      style.textContent = HELM_CSS;
      document.head.appendChild(style);
    }

    this.hasBowThruster = hasBowThruster;

    this.root = document.createElement('div');
    this.root.className = 'helm-console';
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Header
    const head = document.createElement('div');
    head.className = 'hc-head';

    const tabs = document.createElement('div');
    tabs.className = 'hc-tabs';
    const tab = document.createElement('span');
    tab.className = 'hc-tab';
    tab.textContent = 'BRIDGE HELM';
    this.chipEl = document.createElement('span');
    this.chipEl.className = 'hc-chip';
    this.chipEl.textContent = '0.0 kn · UKC --';
    tabs.append(tab, this.chipEl);

    const tools = document.createElement('div');
    tools.className = 'hc-tools';

    this.wingsEl = document.createElement('div');
    this.wingsEl.className = 'hc-wings';
    for (const [station, label, keyHint] of [
      ['port', 'PORT', '1'],
      ['center', 'CTR', '2'],
      ['stbd', 'STBD', '3'],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-btn hc-btn-mini';
      b.textContent = label;
      b.title = `Bridge wing: ${label} (${keyHint})`;
      b.addEventListener('click', () => {
        b.blur();
        this.cb.onBridgeStation(station);
      });
      this.wingsEl.appendChild(b);
      this.wingBtns.set(station, b);
    }
    const recenterBtn = document.createElement('button');
    recenterBtn.type = 'button';
    recenterBtn.className = 'hc-btn hc-btn-mini';
    recenterBtn.textContent = '⌖';
    recenterBtn.title = 'Recenter bridge look (double-click canvas)';
    recenterBtn.addEventListener('click', () => {
      recenterBtn.blur();
      this.cb.onBridgeRecenter();
    });
    this.wingsEl.appendChild(recenterBtn);

    this.dimBtn = document.createElement('button');
    this.dimBtn.type = 'button';
    this.dimBtn.className = 'hc-btn hc-btn-mini';
    this.dimBtn.textContent = 'DIM: AUTO';
    this.dimBtn.title = 'Cycle bridge night illumination (Auto / Day / Night)';
    this.dimBtn.addEventListener('click', () => {
      this.dimBtn.blur();
      const idx = DIM_CYCLE.indexOf(this.dimMode);
      this.dimMode = DIM_CYCLE[(idx + 1) % DIM_CYCLE.length]!;
      this.dimBtn.textContent = `DIM: ${this.dimMode.toUpperCase()}`;
    });

    const routeBtn = document.createElement('button');
    routeBtn.type = 'button';
    routeBtn.className = 'hc-btn hc-btn-mini';
    routeBtn.textContent = 'ROUTE';
    routeBtn.title = 'Open ECDIS-lite route planner on chart';
    routeBtn.addEventListener('click', () => {
      routeBtn.blur();
      this.cb.onOpenRoutePlanner();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'hc-btn hc-btn-mini';
    closeBtn.textContent = '▾';
    closeBtn.title = 'Collapse Bridge Helm Console (N)';
    closeBtn.addEventListener('click', () => {
      closeBtn.blur();
      this.setOpen(false, 'user');
    });

    tools.append(this.wingsEl, routeBtn, this.dimBtn, closeBtn);
    head.append(tabs, tools);

    // 3-column instrument deck
    const deck = document.createElement('div');
    deck.className = 'hc-deck';

    this.telegraph = new EngineTelegraph(maxRpm, (val) => this.cb.onThrottle(val));

    const center = document.createElement('div');
    center.className = 'hc-center';
    this.gyroTape = new GyroTape();

    // Autopilot strip
    const apBox = document.createElement('div');
    apBox.className = 'hc-ap';
    const apTop = document.createElement('div');
    apTop.className = 'hc-ap-row';

    const modeGrp = document.createElement('div');
    modeGrp.className = 'hc-ap-grp';
    this.apStbyBtn = document.createElement('button');
    this.apStbyBtn.type = 'button';
    this.apStbyBtn.className = 'hc-btn hc-btn-mini';
    this.apStbyBtn.textContent = 'STBY';
    this.apStbyBtn.title = 'Standby — manual helm (O)';
    this.apStbyBtn.addEventListener('click', () => {
      this.apStbyBtn.blur();
      this.cb.onApSetMode('stby');
    });

    this.apHdgBtn = document.createElement('button');
    this.apHdgBtn.type = 'button';
    this.apHdgBtn.className = 'hc-btn hc-btn-mini';
    this.apHdgBtn.textContent = 'HDG';
    this.apHdgBtn.title = 'Engage Heading-Hold Autopilot (O)';
    this.apHdgBtn.addEventListener('click', () => {
      this.apHdgBtn.blur();
      this.cb.onApSetMode('hdg');
    });

    this.apTrackBtn = document.createElement('button');
    this.apTrackBtn.type = 'button';
    this.apTrackBtn.className = 'hc-btn hc-btn-mini';
    this.apTrackBtn.textContent = 'TRK';
    this.apTrackBtn.title = 'Engage TRACK route-follow autopilot (Shift+O)';
    this.apTrackBtn.disabled = true;
    this.apTrackBtn.addEventListener('click', () => {
      this.apTrackBtn.blur();
      this.cb.onApSetMode('track');
    });
    modeGrp.append(this.apStbyBtn, this.apHdgBtn, this.apTrackBtn);

    const apLbl = document.createElement('span');
    apLbl.className = 'hc-ap-status';
    this.apStatusEl = apLbl;
    this.apStatusEl.textContent = 'STANDBY';
    apTop.append(modeGrp, this.apStatusEl);

    const apCtrl = document.createElement('div');
    apCtrl.className = 'hc-ap-row';
    const nudgeGrp = document.createElement('div');
    nudgeGrp.className = 'hc-ap-grp';

    const makeNudge = (txt: string, delta: number, title: string) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'hc-btn hc-btn-mini';
      b.textContent = txt;
      b.title = title;
      b.addEventListener('click', () => {
        b.blur();
        this.cb.onApNudge(delta);
      });
      return b;
    };

    this.apTargetEl = document.createElement('span');
    this.apTargetEl.className = 'hc-ap-target';
    this.apTargetEl.textContent = '000°';
    nudgeGrp.append(
      makeNudge('-10°', -10, 'Adjust AP heading -10° (Shift+,)'),
      makeNudge('-1°', -1, 'Adjust AP heading -1° (,)'),
      this.apTargetEl,
      makeNudge('+1°', 1, 'Adjust AP heading +1° (.)'),
      makeNudge('+10°', 10, 'Adjust AP heading +10° (Shift+.)'),
    );

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'hc-btn hc-btn-mini';
    syncBtn.textContent = 'SYNC';
    syncBtn.title = 'Match AP heading bug to current ship heading';
    syncBtn.addEventListener('click', () => {
      syncBtn.blur();
      this.cb.onApSync();
    });
    apCtrl.append(nudgeGrp, syncBtn);
    apBox.append(apTop, apCtrl);

    // Bow thruster strip
    this.thrWrap = document.createElement('div');
    this.thrWrap.className = 'hc-thr';
    this.thrWrap.style.display = this.hasBowThruster ? '' : 'none';
    const thrLbl = document.createElement('span');
    thrLbl.className = 'hc-sec-title';
    thrLbl.textContent = 'THR';

    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'hc-btn hc-btn-mini';
    pBtn.textContent = '◄';
    bindHoldBtn(
      pBtn,
      () => this.cb.onThruster(-1),
      () => this.cb.onThruster(null),
    );

    const tbar = document.createElement('div');
    tbar.className = 'hc-thr-bar';
    const tc = document.createElement('div');
    tc.className = 'hc-thr-c';
    this.thrFill = document.createElement('div');
    this.thrFill.className = 'hc-thr-fill';
    tbar.append(tc, this.thrFill);
    const applyThrAt = (rect: DOMRect, e: PointerEvent) => {
      const norm = (2 * (e.clientX - rect.left)) / Math.max(rect.width, 1) - 1;
      this.cb.onThruster(Math.max(-1, Math.min(1, norm)));
    };
    tbar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      tbar.setPointerCapture(e.pointerId);
      applyThrAt(tbar.getBoundingClientRect(), e);
    });
    tbar.addEventListener('pointermove', (e) => {
      if (!tbar.hasPointerCapture(e.pointerId)) return;
      applyThrAt(tbar.getBoundingClientRect(), e);
    });
    const endThr = (e: PointerEvent) => {
      if (tbar.hasPointerCapture(e.pointerId)) tbar.releasePointerCapture(e.pointerId);
      this.cb.onThruster(null);
    };
    tbar.addEventListener('pointerup', endThr);
    tbar.addEventListener('pointercancel', endThr);

    const sBtn = document.createElement('button');
    sBtn.type = 'button';
    sBtn.className = 'hc-btn hc-btn-mini';
    sBtn.textContent = '►';
    bindHoldBtn(
      sBtn,
      () => this.cb.onThruster(1),
      () => this.cb.onThruster(null),
    );

    this.thrVal = document.createElement('span');
    this.thrVal.className = 'hc-thr-val';
    this.thrVal.textContent = 'OFF';
    this.thrWrap.append(thrLbl, pBtn, tbar, sBtn, this.thrVal);

    center.append(this.gyroTape.element, apBox, this.thrWrap);

    this.rudderIndicator = new RudderIndicator(maxRudderRad, (rad) => this.cb.onRudder(rad));

    deck.append(this.telegraph.element, center, this.rudderIndicator.element);

    this.routeBarEl = document.createElement('div');
    this.routeBarEl.className = 'hc-route';
    this.routeBarTxtEl = document.createElement('span');
    this.routeBarTxtEl.className = 'hc-route-txt';
    const routeEditBtn = document.createElement('button');
    routeEditBtn.type = 'button';
    routeEditBtn.className = 'hc-btn hc-btn-mini';
    routeEditBtn.textContent = 'ROUTE';
    routeEditBtn.title = 'Edit route on chart';
    routeEditBtn.addEventListener('click', () => {
      routeEditBtn.blur();
      this.cb.onOpenRoutePlanner();
    });
    this.routeBarEl.append(this.routeBarTxtEl, routeEditBtn);

    this.root.append(head, this.routeBarEl, deck);
    parent.appendChild(this.root);
    this.setChartVisible(true);
  }

  isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean, source: 'user' | 'auto' = 'user'): void {
    if (source === 'user') {
      this.userOverride = open ? 'open' : 'closed';
      this.openedByAuto = false;
    } else {
      this.openedByAuto = open;
    }
    if (this.open === open) return;
    this.open = open;
    this.root.classList.toggle('open', open);
    this.cb.onOpenChanged(open);
  }

  toggle(): void {
    this.setOpen(!this.open, 'user');
  }

  onCameraModeChange(mode: CameraMode): void {
    if (mode === 'bridge') {
      if (this.userOverride !== 'closed' && !this.open) {
        this.setOpen(true, 'auto');
      }
    } else if (this.openedByAuto && this.open) {
      this.setOpen(false, 'auto');
    }
  }

  setVesselSpecs(maxRudderRad: number, maxRpm: number, hasBowThruster: boolean): void {
    this.hasBowThruster = hasBowThruster;
    this.thrWrap.style.display = hasBowThruster ? '' : 'none';
    this.telegraph.setMaxRpm(maxRpm);
    this.rudderIndicator.setMaxRudder(maxRudderRad);
  }

  setChartVisible(visible: boolean): void {
    this.lastChartVisible = visible;
    this.root.style.setProperty('--helm-right-pad', visible ? '212px' : '12px');
  }

  update(params: {
    world: WorldSnapshot | null;
    player: VesselSnapshot | undefined;
    apSnap: AutopilotSnapshot;
    routeSnap: RouteGuidanceSnapshot;
    cameraMode: CameraMode;
    bridgeStation: BridgeStation;
    bridgeLookYawDeg: number;
  }): void {
    if (!this.open || !params.world || !params.player) return;
    const { world, player, apSnap, routeSnap, cameraMode, bridgeStation } = params;

    const nightBlend = resolveHelmNightBlend(this.dimMode, world.atmosphere?.nightFactor ?? 0);
    const pal = getHelmPalette(nightBlend);
    if (pal.isNight !== this.lastNightClass) {
      this.lastNightClass = pal.isNight;
      this.root.classList.toggle('helm-night', pal.isNight);
    }

    // Header chip
    const ukcTxt = player.damage.isGrounded
      ? 'AGROUND'
      : player.ukc === null
        ? '--'
        : `${mToFt(player.ukc).toFixed(1)}ft`;
    const chip = `${msToKn(player.sog).toFixed(1)} kn · UKC ${ukcTxt}`;
    if (chip !== this.lastChipText) {
      this.lastChipText = chip;
      this.chipEl.textContent = chip;
    }

    // Bridge-wing station controls
    this.wingsEl.classList.toggle('show', cameraMode === 'bridge');
    if (cameraMode === 'bridge') {
      for (const [st, btn] of this.wingBtns) {
        btn.classList.toggle('active', st === bridgeStation);
      }
    }

    // Keep chart padding valid if responsive resize hides chart externally
    this.root.style.setProperty('--helm-right-pad', this.lastChartVisible ? '212px' : '12px');

    // Instruments
    this.telegraph.update(player.input.throttle, player.rpm, pal);
    this.gyroTape.update({
      headingRad: player.heading,
      cogRad: player.cog,
      sogMs: player.sog,
      yawRateRadS: player.r,
      apSnap,
      palette: pal,
    });

    const rAct = player.rudder.reduce((a, b) => a + b, 0) / Math.max(player.rudder.length, 1);
    const apEngaged = apSnap.mode !== 'stby';
    this.rudderIndicator.update(rAct, player.input.rudder, apEngaged, pal);

    // Autopilot controls
    this.apStbyBtn.classList.toggle('active', !apEngaged);
    this.apHdgBtn.classList.toggle('ap-on', apSnap.mode === 'hdg');
    this.apTrackBtn.disabled = !routeSnap.active && apSnap.mode !== 'track';
    this.apTrackBtn.classList.toggle('ap-on', apSnap.mode === 'track');
    const tgtTxt = `${String(Math.round(apSnap.targetHeadingDeg) % 360).padStart(3, '0')}°`;
    if (tgtTxt !== this.lastApTargetText) {
      this.lastApTargetText = tgtTxt;
      this.apTargetEl.textContent = tgtTxt;
    }
    this.apTargetEl.style.color = apEngaged ? pal.stbd : pal.muted;

    let statusTxt: string;
    let statusColor = pal.muted;
    switch (apSnap.status) {
      case 'engaged': {
        if (apSnap.mode === 'track' && routeSnap.active) {
          const xte = `${Math.abs(routeSnap.xteM).toFixed(0)}m${routeSnap.xteM >= 0 ? 'R' : 'L'}`;
          statusTxt = `TRACK W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} · XTE ${xte}`;
        } else {
          const trimDeg = Math.abs(radToDeg(apSnap.trimRad));
          const trimTag = trimDeg >= 1 ? ` · TRIM ${apSnap.trimRad > 0 ? 'S' : 'P'}${trimDeg.toFixed(0)}°` : '';
          statusTxt = `HOLDING${trimTag}`;
        }
        statusColor = pal.stbd;
        break;
      }
      case 'low_speed':
        statusTxt = 'LOW SPD';
        statusColor = pal.warn;
        break;
      case 'astern':
        statusTxt = 'ASTERN';
        statusColor = pal.warn;
        break;
      case 'unavailable':
        statusTxt = 'UNAVAIL';
        statusColor = pal.danger;
        break;
      default:
        statusTxt = 'STANDBY';
        statusColor = pal.muted;
        break;
    }
    if (statusTxt !== this.lastApStatusText) {
      this.lastApStatusText = statusTxt;
      this.apStatusEl.textContent = statusTxt;
    }
    this.apStatusEl.style.color = statusColor;

    // ECDIS route summary strip
    const showRoute = routeSnap.active || routeSnap.completed;
    this.routeBarEl.classList.toggle('show', showRoute);
    if (showRoute) {
      const rTxt = routeSnap.active
        ? `W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} ${routeSnap.activeWaypointName} · BRG ${String(Math.round(routeSnap.bearingToWptDeg) % 360).padStart(3, '0')}° · ${routeSnap.distToWptNm.toFixed(2)} nm · XTE ${Math.abs(routeSnap.xteM).toFixed(0)}m${routeSnap.xteM >= 0 ? 'R' : 'L'} · ETA ${formatEtaShort(routeSnap.eteTotalS)}`
        : `ROUTE COMPLETE · ${routeSnap.waypointCount} WPT`;
      if (rTxt !== this.lastRouteBarText) {
        this.lastRouteBarText = rTxt;
        this.routeBarTxtEl.textContent = rTxt;
      }
    }

    // Bow thruster bar
    if (this.hasBowThruster) {
      const coupling = world.couplings?.find((c) => c.tugId === player.id);
      const linked =
        !coupling ||
        ((coupling.type === 'itb' || coupling.type === 'atb') &&
          (coupling.status === 'coupled' || coupling.status === 'warning'));
      const th = linked ? player.thruster * 50 : 0;
      this.thrFill.style.left = `${50 + Math.min(0, th)}%`;
      this.thrFill.style.width = `${Math.abs(th)}%`;
      const thrTxt = !linked
        ? 'NO LINK'
        : Math.abs(player.thruster) < 0.02
          ? 'OFF'
          : `${Math.round(Math.abs(player.thruster) * 100)}% ${player.thruster > 0 ? 'STBD' : 'PORT'}`;
      if (thrTxt !== this.lastThrText) {
        this.lastThrText = thrTxt;
        this.thrVal.textContent = thrTxt;
      }
    }
  }
}
