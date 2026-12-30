// v1 HUD: speed, heading, rate of turn, depth, UKC/squat, sea state, roll/pitch, girder stress,
// coupling telemetry, hull status, interactive touch/mouse helm gauges, and responsive mobile layout.

import type { UiAction } from '../input/Controls';
import type { SaluteId } from '../audio/HornSynthesizer';
import { getCommoditySpec } from '@shipsim/sim-core';
import type { AutopilotSnapshot } from '@shipsim/sim-core/sim/nav/Autopilot';
import { formatEtaShort, type RouteGuidanceSnapshot } from '@shipsim/sim-core/sim/nav/RoutePlanner';
import type { ShoalAlarmState } from '@shipsim/sim-core/sim/nav/DepthSounderModel';
import { VHF_CHANNEL_META, type VhfMessage } from '@shipsim/sim-core/sim/nav/VhfRadioModel';
import type { TorpedoStatusSnapshot, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { FOOT, mToFt, msToKn, radToDeg } from '@shipsim/sim-core/shared/units';
import { LOAD_PRESETS } from '@shipsim/sim-core/sim/vessel/Loading';

export interface HudCallbacks {
  onThrottle?: (val: number) => void;
  onRudder?: (rad: number) => void;
  onThruster?: (val: number | null) => void;
  onAction?: (action: UiAction) => void;
  onContracts?: () => void;
  onLogbook?: () => void;
  onInvite?: () => void;
  onLobby?: () => void;
  onHornHold?: (held: boolean) => void;
  onSalute?: (id: SaluteId) => void;
  onToggleSearchlight?: () => void;
  onToggleSubmerge?: () => void;
  onFireTorpedo?: (tubeEnd: 'bow' | 'stern') => void;
  onCenterSearchlight?: () => void;
  onAimNudge?: (dYaw: number, dPitch: number) => void;
  onToggleMute?: () => void;
  onVolumeChange?: (vol: number) => void;
  onToggleHelm?: () => void;
  onToggleRadar?: () => void;
  onToggleSounder?: () => void;
  onToggleVhf?: () => void;
  onToggleAutopilot?: () => void;
  onApNudge?: (deltaDeg: number) => void;
  onApDisengage?: () => void;
}

const CSS = `
.hud,.hud *,.hud *::before,.hud *::after{box-sizing:border-box}
.hud{position:absolute;inset:0;pointer-events:none;font:13px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7;-webkit-tap-highlight-color:transparent}
.hud .panel{background:rgba(8,18,28,.76);border:1px solid rgba(160,200,230,.2);border-radius:8px;padding:10px 12px;backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.hud .top-bar{position:absolute;top:max(12px,env(safe-area-inset-top));left:max(12px,env(safe-area-inset-left));right:max(12px,env(safe-area-inset-right));display:flex;justify-content:space-between;align-items:flex-start;gap:10px;z-index:10;pointer-events:none}
.hud .tl{position:relative;min-width:248px;max-width:308px;z-index:10}
.hud .tr{display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0;z-index:10}
.hud .status{text-align:right}
.hud .help{white-space:pre;font-size:12px;opacity:.92;text-align:left}
.hud .bl{position:absolute;bottom:max(14px,env(safe-area-inset-bottom));left:max(12px,env(safe-area-inset-left));display:flex;gap:10px;align-items:flex-end;z-index:10}
.hud .br{position:absolute;bottom:max(14px,env(safe-area-inset-bottom));right:max(12px,env(safe-area-inset-right));padding:8px 10px;z-index:9}
.hud h1{font-size:12px;font-weight:600;letter-spacing:.08em;margin:0;color:#9fc3dc;text-transform:uppercase;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hud .tl-head{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
.hud .tl-summary{display:none;font-size:11px;color:#d6e7f2;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hud .tl-drawer{display:flex;flex-direction:column}
.hud .spawn-slot{pointer-events:auto;display:flex;flex-direction:column;gap:4px;margin-bottom:7px}
.hud .select-pair{display:grid;grid-template-columns:1fr 1fr;gap:4px}
.hud .hud-select{width:100%;background:rgba(14,28,42,.92);color:#e8f1f7;border:1px solid rgba(160,200,230,.28);border-radius:4px;padding:4px 6px;font:inherit;font-size:11.5px;cursor:pointer}
.hud .row{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.hud .big{font-size:21px;font-weight:600}
.hud .lbl{color:#8fb0c6}
.hud .gauge{width:262px;font-size:12px;pointer-events:auto;touch-action:none}
.hud .bar{position:relative;height:18px;background:rgba(255,255,255,.1);border-radius:4px;margin-top:5px;cursor:pointer;touch-action:none}
.hud .bar .c{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.35)}
.hud .bar .fill{position:absolute;top:0;bottom:0;background:#3fa7e0;border-radius:2px}
.hud .bar .cmd{position:absolute;top:-3px;bottom:-3px;width:2px;background:#ffd257}
.hud .tele{width:76px;pointer-events:auto;touch-action:none}
.hud .tele h1{margin-bottom:4px;text-align:center}
.hud .vbar{position:relative;height:118px;width:28px;margin:4px auto 0;background:rgba(255,255,255,.1);border-radius:4px;cursor:pointer;touch-action:none}
.hud .vbar .c{position:absolute;top:50%;left:0;right:0;height:1px;background:rgba(255,255,255,.35)}
.hud .vbar .fill{position:absolute;left:0;right:0;background:#3fa7e0;border-radius:2px}
.hud .vbar .cmd{position:absolute;left:-4px;right:-4px;height:2px;background:#ffd257}
.hud .thr-row{display:flex;align-items:center;gap:6px;margin-top:5px}
.hud .thr-row .bar{flex:1;margin-top:0}
.hud .actions{pointer-events:auto;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:5px;max-width:260px}
.hud .btn{pointer-events:auto;background:rgba(16,34,50,.88);color:#dcebf5;border:1px solid rgba(160,200,230,.3);border-radius:5px;padding:4px 8px;font:inherit;font-size:11px;font-weight:600;cursor:pointer;touch-action:manipulation;line-height:1.2}
.hud .btn:active,.hud .btn.active{background:rgba(63,167,224,.35);border-color:rgba(160,215,245,.7);color:#fff}
.hud .btn.warn-btn{border-color:rgba(255,210,87,.55);color:#ffd257}
.hud .btn.torp-btn{border-color:rgba(255,112,96,.65);color:#ffb3a8;background:rgba(66,22,20,.86)}
.hud .btn.torp-btn:active{background:rgba(214,68,54,.45);border-color:rgba(255,152,138,.9);color:#fff}
.hud .btn:disabled{opacity:.48;cursor:default}
.hud .btn-mini{padding:2px 6px;font-size:10px}
.hud .btn-nudge{padding:3px 7px;min-width:26px;text-align:center}
.hud .pop-anchor{position:relative;display:inline-flex;gap:2px}
.hud .popover{position:absolute;top:100%;right:0;margin-top:5px;min-width:154px;background:rgba(8,18,28,.95);border:1px solid rgba(160,200,230,.32);border-radius:7px;padding:6px;display:none;flex-direction:column;gap:4px;z-index:40;pointer-events:auto}
.hud .popover.open{display:flex}
.hud .popover .btn{text-align:left;width:100%}
.hud .vol-row{display:flex;align-items:center;gap:6px;font-size:11px;color:#b8d5e8}
.hud .vol-row input{width:105px;accent-color:#3fa7e0}
.hud .aim-bar{display:none;gap:4px;align-items:center;pointer-events:auto;background:rgba(8,18,28,.76);border:1px solid rgba(160,200,230,.2);border-radius:6px;padding:4px 6px}
.hud .aim-bar.show{display:flex}
.hud .ap-bar{display:none;align-items:center;justify-content:space-between;gap:5px;padding:5px 8px;pointer-events:auto;border-color:rgba(94,224,138,.45)}
.hud .ap-bar.show{display:flex}
.hud .ap-bar-lbl{font-size:11px;font-weight:700;color:#66efb0;white-space:nowrap}
.hud .ap-bar-btns{display:flex;align-items:center;gap:3px}
.hud .btn.ap-active{background:rgba(28,120,76,.48);border-color:rgba(94,224,138,.78);color:#e9fff2}
.hud .reset-voyage-btn{width:100%;margin-top:2px;text-align:center}
.hud .notice{position:absolute;top:max(14px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);max-width:calc(100vw - 24px);text-align:center;background:rgba(10,24,36,.88);border:1px solid rgba(110,195,240,.45);border-radius:6px;padding:6px 14px;font-size:12px;font-weight:600;letter-spacing:.04em;color:#e8f4fc;opacity:0;transition:opacity .28s ease;z-index:30;pointer-events:none}
.hud .notice.show{opacity:1}
.hud .vhf-caption{position:absolute;top:calc(max(14px,env(safe-area-inset-top)) + 36px);left:50%;transform:translateX(-50%);max-width:min(540px,calc(100vw - 24px));background:rgba(8,20,32,.9);border:1px solid rgba(110,195,240,.42);border-radius:6px;padding:5px 11px;font-size:11.5px;line-height:1.3;color:#e8f4fc;opacity:0;pointer-events:none;transition:opacity .25s ease;z-index:29;cursor:pointer;display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hud .vhf-caption.show{opacity:1;pointer-events:auto}
.hud .vhf-caption.security{border-color:rgba(255,210,87,.72);color:#ffe9aa}
.hud .vhf-caption.urgent,.hud .vhf-caption.distress{border-color:rgba(255,98,90,.82);background:rgba(56,16,18,.92);color:#ffd2ce}
.hud .vhf-caption-ch{font-size:10px;font-weight:700;padding:1px 5px;border-radius:3px;background:rgba(63,167,224,.28);border:1px solid rgba(140,210,250,.45);flex-shrink:0}
.hud .vhf-caption-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.hud .menu-toggle{display:none;flex-shrink:0}
.hud .paused,.hud .warn{color:#ffd257;font-weight:600}
.hud .bad{color:#ff6b63;font-weight:600}

@media (max-width:680px),(max-height:500px){
  .hud{font-size:12px}
  .hud .top-bar{top:max(8px,env(safe-area-inset-top));left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));gap:6px}
  .hud .panel{padding:6px 8px}
  .hud .tl{flex:1 1 0;min-width:0;max-width:260px}
  .hud .tl.open{position:absolute;top:0;left:0;right:0;width:auto;max-width:none;background:rgba(8,18,28,.94);pointer-events:auto;z-index:25}
  .hud .tl .tl-head{margin-bottom:2px;gap:6px}
  .hud .tl h1{font-size:11px;letter-spacing:.05em}
  .hud .tl .menu-toggle{display:inline-flex;align-items:center}
  .hud .tl:not(.open) .tl-summary{display:block}
  .hud .tl:not(.open) .tl-drawer{display:none}
  .hud .tl.open .tl-drawer{max-height:60dvh;overflow-y:auto;touch-action:pan-y;margin-top:4px;padding-right:2px}
  .hud .tr{gap:5px;min-width:0}
  .hud .status{font-size:11px;line-height:1.3;white-space:nowrap}
  .hud .actions{max-width:176px;gap:4px}
  .hud .btn{padding:5px 7px;font-size:10.5px}
  .hud .btn-mini{padding:3px 6px;font-size:10px}
  .hud .btn-nudge{padding:5px 8px;min-width:30px}
  .hud .bar{height:24px}
  .hud .br canvas{width:112px !important;height:112px !important}
  .hud .br{padding:6px 8px}
}

@media (max-width:680px){
  .hud .bl{left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));bottom:max(8px,env(safe-area-inset-bottom));gap:8px}
  .hud .bl-col{flex:1;min-width:0}
  .hud .tele{width:64px}
  .hud .vbar{height:88px;width:28px}
  .hud .gauge{width:auto}
  .hud .br{bottom:calc(max(8px,env(safe-area-inset-bottom)) + 158px);right:max(8px,env(safe-area-inset-right))}
}

@media (max-height:500px){
  .hud .bl{left:max(8px,env(safe-area-inset-left));right:auto;bottom:max(8px,env(safe-area-inset-bottom));gap:8px}
  .hud .bl-col{flex:none}
  .hud .tele{width:58px}
  .hud .vbar{height:72px}
  .hud .gauge{width:214px}
  .hud .br{bottom:max(8px,env(safe-area-inset-bottom));right:max(8px,env(safe-area-inset-right))}
}
`;

const HELP = `W/S ↑/↓  engine order ±10%
X        engine stop
A/D ←/→  wheel (hold)
Space    rudder midships
Q/E      bow thruster port/stbd
L        lock / tie lines
U        uncouple / couple
B / F    horn (hold) · searchlight
V        submerge / surface (submarine)
T / G    fire bow / stern torpedo (sub)
Shift+WASD / Arrows aim · Space center
C camera   [ ] time   P pause
N / Shift+N / Y / Shift+V helm · radar · depth · VHF   O / Shift+O AP HDG / TRACK
1/2/3 bridge wings (in bridge cam) · drag to look
K contracts  J logbook  M moor / chart  Tab map
-/= zoom · R reset · ?/H hide help · drag to orbit`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

function makeButton(label: string, cls: string, parent: HTMLElement, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, parent);
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', () => {
    b.blur();
    onClick();
  });
  return b;
}

function bindSlider(
  target: HTMLElement,
  onAt: (rect: DOMRect, e: PointerEvent) => void,
  onEnd?: () => void,
): void {
  target.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    target.setPointerCapture(e.pointerId);
    onAt(target.getBoundingClientRect(), e);
  });
  target.addEventListener('pointermove', (e) => {
    if (!target.hasPointerCapture(e.pointerId)) return;
    onAt(target.getBoundingClientRect(), e);
  });
  const finish = (e: PointerEvent) => {
    if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
    onEnd?.();
  };
  target.addEventListener('pointerup', finish);
  target.addEventListener('pointercancel', finish);
}

function bindHoldButton(btn: HTMLButtonElement, onPress: () => void, onRelease: () => void): void {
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

const fmtDeg = (r: number) => `${radToDeg(r).toFixed(0).padStart(3, '0')}°`;
const fmtLat = (lat: number) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}`;
const fmtLon = (lon: number) => `${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;

export class Hud {
  readonly root: HTMLElement;
  readonly spawnSlot: HTMLElement;
  private readonly tlPanel: HTMLElement;
  private readonly menuToggle: HTMLButtonElement;
  private readonly summaryEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly navBody: HTMLElement;
  private readonly status: HTMLElement;
  private readonly help: HTMLElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly timeBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly contractsBtn: HTMLButtonElement;
  private readonly logBtn: HTMLButtonElement;
  private readonly couplingBtn: HTMLButtonElement;
  private readonly inviteBtn: HTMLButtonElement;
  private readonly hornBtn: HTMLButtonElement;
  private readonly spotBtn: HTMLButtonElement;
  private readonly submergeBtn: HTMLButtonElement;
  private readonly torpWrap: HTMLElement;
  private readonly torpBowBtn: HTMLButtonElement;
  private readonly torpSternBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly volSlider: HTMLInputElement;
  private readonly aimBar: HTMLElement;
  private readonly helmBtn: HTMLButtonElement;
  private readonly radarBtn: HTMLButtonElement;
  private readonly sounderBtn: HTMLButtonElement;
  private readonly vhfBtn: HTMLButtonElement;
  private lastRadarTxt = 'RADAR';
  private lastSounderTxt = 'DEPTH';
  private lastVhfTxt = 'VHF';
  private readonly vhfCaptionEl: HTMLDivElement;
  private readonly vhfCaptionChEl: HTMLSpanElement;
  private readonly vhfCaptionTxtEl: HTMLSpanElement;
  private vhfCaptionTimer: number | null = null;
  private readonly blEl: HTMLElement;
  private readonly apCompactBtn: HTMLButtonElement;
  private readonly apBar: HTMLElement;
  private readonly apBarLbl: HTMLElement;
  private lastApBarText = '';
  private isOnline = false;
  private contractsSupported = true;
  private challengeMode = false;
  private readonly rudderFill: HTMLElement;
  private readonly rudderCmd: HTMLElement;
  private readonly rudderVal: HTMLElement;
  private readonly teleFill: HTMLElement;
  private readonly teleCmd: HTMLElement;
  private readonly teleTxt: HTMLElement;
  private readonly thrPanel: HTMLElement;
  private readonly thrFill: HTMLElement;
  private readonly thrVal: HTMLElement;
  private bowThrusterSupported = true;
  private readonly noticeEl: HTMLElement;
  private noticeTimer: number | null = null;
  private helpVisible: boolean;
  private lastTelemetryMs = -Infinity;
  private lastTimeScale = -1;
  private lastPaused: boolean | null = null;
  private lastCameraMode = '';
  private lastSummaryHtml = '';
  private lastNavHtml = '';
  private lastStatusHtml = '';
  private lastThrHtml = '';
  private lastTeleHtml = '';
  private lastRudderTxt = '';
  private lastUpdateArgs: { world: WorldSnapshot; v: VesselSnapshot; cameraMode: string; pingMs: number } | null = null;

  constructor(
    parent: HTMLElement,
    vesselName: string,
    private maxRudderRad: number,
    private maxRpm: number,
    cb: HudCallbacks = {},
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.root = el('div', 'hud', parent);
    this.noticeEl = el('div', 'notice', this.root);
    this.vhfCaptionEl = el('div', 'vhf-caption', this.root);
    this.vhfCaptionChEl = el('span', 'vhf-caption-ch', this.vhfCaptionEl);
    this.vhfCaptionTxtEl = el('span', 'vhf-caption-txt', this.vhfCaptionEl);
    this.vhfCaptionEl.title = 'Click to open VHF Marine Radio (Shift+V)';
    this.vhfCaptionEl.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.vhfCaptionEl.addEventListener('click', () => {
      this.hideVhfCaption();
      cb.onToggleVhf?.();
    });

    const topBar = el('div', 'top-bar', this.root);

    // Top-left collapsible vessel & telemetry drawer.
    this.tlPanel = el('div', 'panel tl', topBar);
    const tlHead = el('div', 'tl-head', this.tlPanel);
    this.titleEl = el('h1', '', tlHead);
    this.titleEl.textContent = vesselName;
    this.menuToggle = makeButton('MENU ▾', 'btn btn-mini menu-toggle', tlHead, () => {
      const open = this.tlPanel.classList.toggle('open');
      this.menuToggle.textContent = open ? 'HIDE ▴' : 'MENU ▾';
      if (open && this.lastUpdateArgs) {
        this.lastTelemetryMs = -Infinity;
        this.update(
          this.lastUpdateArgs.world,
          this.lastUpdateArgs.v,
          this.lastUpdateArgs.cameraMode,
          this.lastUpdateArgs.pingMs,
        );
      }
    });
    this.summaryEl = el('div', 'tl-summary', this.tlPanel);
    const drawer = el('div', 'tl-drawer', this.tlPanel);
    this.spawnSlot = el('div', 'spawn-slot', drawer);
    this.navBody = el('div', '', drawer);

    // Top-right status + touch/mouse action pills + toggleable shortcut help.
    const tr = el('div', 'tr', topBar);
    this.status = el('div', 'panel status', tr);
    const actions = el('div', 'actions', tr);
    this.camBtn = makeButton('CAM', 'btn', actions, () => cb.onAction?.('camera'));
    this.timeBtn = makeButton('1×', 'btn', actions, () => cb.onAction?.('timeCycle'));
    this.pauseBtn = makeButton('⏸', 'btn', actions, () => cb.onAction?.('pause'));
    makeButton('MAP', 'btn', actions, () => cb.onAction?.('chart'));
    this.contractsBtn = makeButton('CARGO', 'btn', actions, () => cb.onContracts?.());
    this.contractsBtn.title = 'Open freight contract board (K)';
    this.logBtn = makeButton('LOG', 'btn', actions, () => cb.onLogbook?.());
    this.logBtn.title = "Open Captain's Log & Challenges (J)";
    this.couplingBtn = makeButton('PIN', 'btn warn-btn', actions, () => cb.onAction?.('toggleCoupling'));
    this.couplingBtn.style.display = 'none';
    this.inviteBtn = makeButton('INVITE', 'btn warn-btn', actions, () => cb.onInvite?.());
    this.inviteBtn.title = 'Copy multiplayer invite link';
    this.inviteBtn.style.display = 'none';

    const hornWrap = el('div', 'pop-anchor', actions);
    this.hornBtn = el('button', 'btn', hornWrap);
    this.hornBtn.type = 'button';
    this.hornBtn.textContent = 'HORN';
    this.hornBtn.title = 'Hold B or press to sound whistle';
    bindHoldButton(
      this.hornBtn,
      () => cb.onHornHold?.(true),
      () => cb.onHornHold?.(false),
    );
    const saluteMenu = el('div', 'popover', hornWrap);
    const saluteToggle = makeButton('▾', 'btn btn-mini', hornWrap, () => {
      volMenu.classList.remove('open');
      saluteMenu.classList.toggle('open');
    });
    saluteToggle.title = 'COLREGs sound signals';
    for (const [id, label] of [
      ['master_1l_2s', '1L 2S · Master Salute'],
      ['bridge_3l_2s', '3L 2S · Bridge Signal'],
      ['danger_5s', '5S · Danger / Doubt'],
    ] as const) {
      makeButton(label, 'btn btn-mini', saluteMenu, () => {
        saluteMenu.classList.remove('open');
        cb.onSalute?.(id);
      });
    }

    this.spotBtn = makeButton('SPOT', 'btn', actions, () => cb.onToggleSearchlight?.());
    this.spotBtn.title = 'Toggle pilothouse searchlight (F)';

    this.helmBtn = makeButton('HELM', 'btn', actions, () => cb.onToggleHelm?.());
    this.helmBtn.title = 'Toggle Bridge Helm Console (N)';

    this.radarBtn = makeButton('RADAR', 'btn', actions, () => cb.onToggleRadar?.());
    this.radarBtn.title = 'Toggle Marine Radar / ARPA PPI (Shift+N)';

    this.sounderBtn = makeButton('DEPTH', 'btn', actions, () => cb.onToggleSounder?.());
    this.sounderBtn.title = 'Toggle Depth-Sounder Echogram (Y)';

    this.vhfBtn = makeButton('VHF', 'btn', actions, () => cb.onToggleVhf?.());
    this.vhfBtn.title = 'Toggle Marine VHF Radio (Shift+V)';

    this.submergeBtn = makeButton('DIVE (V)', 'btn', actions, () => cb.onToggleSubmerge?.());
    this.submergeBtn.title = 'Submerge to conning-tower trim / surface (V)';
    this.submergeBtn.style.display = 'none';

    this.torpWrap = el('div', 'pop-anchor', actions);
    this.torpWrap.style.display = 'none';
    this.torpBowBtn = makeButton('FIRE (T) 6', 'btn torp-btn', this.torpWrap, () => cb.onFireTorpedo?.('bow'));
    this.torpBowBtn.title = 'Launch bow Mk 14 torpedo (T)';
    this.torpSternBtn = makeButton('AFT (G) 4', 'btn btn-mini torp-btn', this.torpWrap, () => cb.onFireTorpedo?.('stern'));
    this.torpSternBtn.title = 'Launch stern Mk 14 torpedo (G or Shift+T)';

    const volWrap = el('div', 'pop-anchor', actions);
    this.muteBtn = makeButton('🔊', 'btn', volWrap, () => cb.onToggleMute?.());
    this.muteBtn.title = 'Mute / unmute audio';
    const volMenu = el('div', 'popover', volWrap);
    const volToggle = makeButton('▾', 'btn btn-mini', volWrap, () => {
      saluteMenu.classList.remove('open');
      volMenu.classList.toggle('open');
    });
    volToggle.title = 'Master volume';
    const volRow = el('div', 'vol-row', volMenu);
    const volLbl = el('span', '', volRow);
    volLbl.textContent = 'VOL';
    this.volSlider = el('input', '', volRow);
    this.volSlider.type = 'range';
    this.volSlider.min = '0';
    this.volSlider.max = '100';
    this.volSlider.value = '75';
    this.volSlider.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.volSlider.addEventListener('input', () => {
      cb.onVolumeChange?.(Number(this.volSlider.value) / 100);
    });

    const resetTopBtn = makeButton('↺', 'btn', actions, () => cb.onAction?.('reset'));
    resetTopBtn.title = 'Reset voyage & clear saved state (R)';
    const lobbyBtn = makeButton('LOBBY', 'btn', actions, () => cb.onLobby?.());
    lobbyBtn.title = 'Return to mode selection lobby';
    makeButton('?', 'btn', actions, () => cb.onAction?.('help'));

    this.aimBar = el('div', 'aim-bar', tr);
    const aimStepYaw = 0.22;
    const aimStepPitch = 0.1;
    makeButton('◀', 'btn btn-mini', this.aimBar, () => cb.onAimNudge?.(-aimStepYaw, 0)).title = 'Aim port';
    makeButton('▲', 'btn btn-mini', this.aimBar, () => cb.onAimNudge?.(0, aimStepPitch)).title = 'Aim up';
    makeButton('▼', 'btn btn-mini', this.aimBar, () => cb.onAimNudge?.(0, -aimStepPitch)).title = 'Aim down';
    makeButton('▶', 'btn btn-mini', this.aimBar, () => cb.onAimNudge?.(aimStepYaw, 0)).title = 'Aim starboard';
    makeButton('CTR', 'btn btn-mini', this.aimBar, () => cb.onCenterSearchlight?.()).title = 'Center searchlight (Shift+Space)';

    const isCompact = () => window.innerWidth <= 768 || window.innerHeight <= 540;
    this.helpVisible = !isCompact();
    this.help = el('div', 'panel help', tr);
    this.help.textContent = HELP;
    this.help.style.display = this.helpVisible ? '' : 'none';
    window.addEventListener('resize', () => {
      if (isCompact() && this.helpVisible) {
        this.helpVisible = false;
        this.help.style.display = 'none';
      }
    });

    // Bottom-left interactive helm controls (Engine Telegraph + Bow Thruster + Rudder).
    const bl = el('div', 'bl', this.root);
    this.blEl = bl;

    const tele = el('div', 'panel tele', bl);
    el('h1', '', tele).textContent = 'Engine';
    const vbar = el('div', 'vbar', tele);
    el('div', 'c', vbar);
    this.teleFill = el('div', 'fill', vbar);
    this.teleCmd = el('div', 'cmd', vbar);
    bindSlider(vbar, (rect, e) => {
      const norm = 1 - (2 * (e.clientY - rect.top)) / Math.max(rect.height, 1);
      const notched = Math.round(Math.max(-1, Math.min(1, norm)) * 10) / 10;
      cb.onThrottle?.(notched);
    });
    this.teleTxt = el('div', '', tele);
    this.teleTxt.style.textAlign = 'center';
    this.teleTxt.style.marginTop = '5px';
    const stopBtn = makeButton('STOP', 'btn btn-mini', tele, () => cb.onThrottle?.(0));
    stopBtn.style.display = 'block';
    stopBtn.style.width = '100%';
    stopBtn.style.marginTop = '4px';

    const col = el('div', 'bl-col', bl);
    col.style.display = 'flex';
    col.style.flexDirection = 'column';
    col.style.gap = '8px';

    this.apBar = el('div', 'panel gauge ap-bar', col);
    this.apBarLbl = el('span', 'ap-bar-lbl', this.apBar);
    this.apBarLbl.textContent = 'AP HDG 000°';
    const apBtns = el('div', 'ap-bar-btns', this.apBar);
    makeButton('-10', 'btn btn-mini', apBtns, () => cb.onApNudge?.(-10)).title = 'AP heading -10° (Shift+,)';
    makeButton('-1', 'btn btn-mini', apBtns, () => cb.onApNudge?.(-1)).title = 'AP heading -1° (,)';
    makeButton('+1', 'btn btn-mini', apBtns, () => cb.onApNudge?.(1)).title = 'AP heading +1° (.)';
    makeButton('+10', 'btn btn-mini', apBtns, () => cb.onApNudge?.(10)).title = 'AP heading +10° (Shift+.)';
    makeButton('OFF', 'btn btn-mini', apBtns, () => cb.onApDisengage?.()).title = 'Disengage autopilot (O)';

    this.thrPanel = el('div', 'panel gauge', col);
    const thrHead = el('div', 'row', this.thrPanel);
    el('span', 'lbl', thrHead).textContent = 'BOW THRUSTER';
    this.thrVal = el('span', '', thrHead);
    const thrRow = el('div', 'thr-row', this.thrPanel);
    const portBtn = el('button', 'btn btn-nudge', thrRow);
    portBtn.type = 'button';
    portBtn.textContent = '◄';
    bindHoldButton(
      portBtn,
      () => cb.onThruster?.(-1),
      () => cb.onThruster?.(null),
    );
    const tbar = el('div', 'bar', thrRow);
    el('div', 'c', tbar);
    this.thrFill = el('div', 'fill', tbar);
    bindSlider(
      tbar,
      (rect, e) => {
        const norm = (2 * (e.clientX - rect.left)) / Math.max(rect.width, 1) - 1;
        cb.onThruster?.(Math.max(-1, Math.min(1, norm)));
      },
      () => cb.onThruster?.(null),
    );
    const stbdBtn = el('button', 'btn btn-nudge', thrRow);
    stbdBtn.type = 'button';
    stbdBtn.textContent = '►';
    bindHoldButton(
      stbdBtn,
      () => cb.onThruster?.(1),
      () => cb.onThruster?.(null),
    );

    const rud = el('div', 'panel gauge', col);
    const rudHead = el('div', 'row', rud);
    el('span', 'lbl', rudHead).textContent = 'RUDDER';
    const rudRight = el('span', '', rudHead);
    rudRight.style.display = 'flex';
    rudRight.style.alignItems = 'center';
    rudRight.style.gap = '6px';
    this.rudderVal = el('span', '', rudRight);
    this.apCompactBtn = makeButton('AP', 'btn btn-mini', rudRight, () => cb.onToggleAutopilot?.());
    this.apCompactBtn.title = 'Toggle Heading-Hold Autopilot (O)';
    makeButton('MID', 'btn btn-mini', rudRight, () => cb.onRudder?.(0));
    const rbar = el('div', 'bar', rud);
    el('div', 'c', rbar);
    this.rudderFill = el('div', 'fill', rbar);
    this.rudderCmd = el('div', 'cmd', rbar);
    bindSlider(rbar, (rect, e) => {
      const norm = Math.max(-1, Math.min(1, (2 * (e.clientX - rect.left)) / Math.max(rect.width, 1) - 1));
      cb.onRudder?.(norm * this.maxRudderRad);
    });
  }

  setBowThrusterSupported(supported: boolean): void {
    this.bowThrusterSupported = supported;
    this.thrPanel.style.display = supported ? '' : 'none';
  }

  setHelmOpen(open: boolean): void {
    this.helmBtn.classList.toggle('active', open);
  }

  setRadarState(open: boolean, dangerCount: number): void {
    this.radarBtn.classList.toggle('active', open);
    this.radarBtn.classList.toggle('torp-btn', dangerCount > 0);
    const txt = dangerCount > 0 ? 'RADAR !' : 'RADAR';
    if (txt !== this.lastRadarTxt) {
      this.lastRadarTxt = txt;
      this.radarBtn.textContent = txt;
    }
  }

  setSounderState(open: boolean, alarmState: ShoalAlarmState): void {
    const isAlarm = alarmState === 'alarm' || alarmState === 'grounded';
    const isCaution = alarmState === 'caution';
    this.sounderBtn.classList.toggle('active', open);
    this.sounderBtn.classList.toggle('torp-btn', isAlarm);
    this.sounderBtn.classList.toggle('warn-btn', !isAlarm && isCaution);
    const txt = isAlarm ? 'DEPTH !' : 'DEPTH';
    if (txt !== this.lastSounderTxt) {
      this.lastSounderTxt = txt;
      this.sounderBtn.textContent = txt;
    }
  }

  setVhfState(open: boolean, unreadCount: number, hasUrgent: boolean): void {
    this.vhfBtn.classList.toggle('active', open);
    this.vhfBtn.classList.toggle('torp-btn', hasUrgent);
    this.vhfBtn.classList.toggle('warn-btn', !hasUrgent && unreadCount > 0);
    const txt = hasUrgent
      ? 'VHF !'
      : unreadCount > 0
        ? `VHF (${Math.min(9, unreadCount)})`
        : 'VHF';
    if (txt !== this.lastVhfTxt) {
      this.lastVhfTxt = txt;
      this.vhfBtn.textContent = txt;
    }
  }

  showVhfCaption(msg: VhfMessage): void {
    this.vhfCaptionChEl.textContent = VHF_CHANNEL_META[msg.channel].label;
    this.vhfCaptionTxtEl.textContent = `${msg.sender}: ${msg.text}`;
    this.vhfCaptionEl.className = `vhf-caption show ${msg.priority}`;
    if (this.vhfCaptionTimer !== null) window.clearTimeout(this.vhfCaptionTimer);
    this.vhfCaptionTimer = window.setTimeout(() => {
      this.vhfCaptionEl.classList.remove('show');
      this.vhfCaptionTimer = null;
    }, 6500);
  }

  hideVhfCaption(): void {
    if (this.vhfCaptionTimer !== null) {
      window.clearTimeout(this.vhfCaptionTimer);
      this.vhfCaptionTimer = null;
    }
    this.vhfCaptionEl.classList.remove('show');
  }

  setCompactHelmHidden(hidden: boolean): void {
    this.blEl.style.display = hidden ? 'none' : '';
  }

  syncAutopilotState(ap: AutopilotSnapshot, routeSnap?: RouteGuidanceSnapshot): void {
    const engaged = ap.mode !== 'stby';
    this.apCompactBtn.classList.toggle('ap-active', engaged);
    this.apBar.classList.toggle('show', engaged);
    if (!engaged) return;
    const hdg = String(Math.round(ap.targetHeadingDeg) % 360).padStart(3, '0');
    const status =
      ap.status === 'low_speed' ? ' · LOW' : ap.status === 'astern' ? ' · AST' : '';
    const trkTag =
      ap.mode === 'track' && routeSnap?.active
        ? ` · W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} · ${routeSnap.distToWptNm.toFixed(1)}nm`
        : '';
    const txt = `AP ${ap.mode.toUpperCase()} ${hdg}°${trkTag}${status}`;
    if (txt !== this.lastApBarText) {
      this.lastApBarText = txt;
      this.apBarLbl.textContent = txt;
    }
  }

  setVesselSpecs(vesselName: string, maxRudderRad: number, maxRpm: number, hasBowThruster = true): void {
    this.titleEl.textContent = vesselName;
    this.maxRudderRad = maxRudderRad;
    this.maxRpm = maxRpm;
    this.setBowThrusterSupported(hasBowThruster);
  }

  setContractsSupported(supported: boolean): void {
    this.contractsSupported = supported;
    this.contractsBtn.style.display = supported && !this.challengeMode ? '' : 'none';
  }

  setChallengeMode(active: boolean): void {
    this.challengeMode = active;
    this.contractsBtn.style.display = this.contractsSupported && !active ? '' : 'none';
    this.timeBtn.disabled = this.isOnline || active;
    this.logBtn.classList.toggle('warn-btn', active);
  }

  showNotice(text: string, durationMs = 4200): void {
    this.noticeEl.textContent = text;
    this.noticeEl.classList.add('show');
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.noticeEl.classList.remove('show');
      this.noticeTimer = null;
    }, durationMs);
  }

  toggleHelp(): void {
    this.helpVisible = !this.helpVisible;
    this.help.style.display = this.helpVisible ? '' : 'none';
  }

  setOnlineMode(online: boolean): void {
    this.isOnline = online;
    this.timeBtn.disabled = online || this.challengeMode;
    this.pauseBtn.disabled = online;
    this.timeBtn.style.display = online ? 'none' : '';
    this.pauseBtn.style.display = online ? 'none' : '';
    this.inviteBtn.style.display = online ? '' : 'none';
  }

  syncLightingAndAudioState(opts: {
    hornActive: boolean;
    searchlightOn: boolean;
    searchlightSupported: boolean;
    submergeSupported?: boolean;
    submergeActive?: boolean;
    muted: boolean;
    volume: number;
  }): void {
    this.hornBtn.classList.toggle('active', opts.hornActive);
    this.spotBtn.style.display = opts.searchlightSupported ? '' : 'none';
    this.spotBtn.classList.toggle('active', opts.searchlightOn);
    const subSupported = Boolean(opts.submergeSupported);
    const subActive = subSupported && Boolean(opts.submergeActive);
    this.submergeBtn.style.display = subSupported ? '' : 'none';
    this.submergeBtn.classList.toggle('active', subActive);
    this.submergeBtn.textContent = subActive ? 'SURFACE (V)' : 'DIVE (V)';
    this.aimBar.classList.toggle('show', opts.searchlightSupported && opts.searchlightOn);
    this.muteBtn.textContent = opts.muted ? '🔇' : '🔊';
    this.muteBtn.classList.toggle('warn-btn', opts.muted);
    const pct = String(Math.round(opts.volume * 100));
    if (document.activeElement !== this.volSlider) {
      this.volSlider.value = pct;
    }
  }

  syncTorpedoState(supported: boolean, status?: TorpedoStatusSnapshot): void {
    this.torpWrap.style.display = supported ? '' : 'none';
    if (!supported) return;
    if (!status) {
      this.torpBowBtn.textContent = 'FIRE (T) -';
      this.torpSternBtn.textContent = 'AFT (G) -';
      this.torpBowBtn.disabled = false;
      this.torpSternBtn.disabled = false;
      return;
    }
    const bowReload = status.bowReady < status.bowTubes && status.reserveAmmo > 0;
    const bowPct = Math.round(status.bowReloadFrac * 100);
    this.torpBowBtn.textContent =
      status.bowReady > 0
        ? `FIRE (T) ${status.bowReady}`
        : bowReload
          ? `RLD ${bowPct}%`
          : 'FIRE (T) 0';
    this.torpBowBtn.disabled = (status.bowReady <= 0 && !bowReload) || status.bowCooldownS > 0.05;

    const sternReload = status.sternReady < status.sternTubes && status.reserveAmmo > 0;
    const sternPct = Math.round(status.sternReloadFrac * 100);
    this.torpSternBtn.textContent =
      status.sternReady > 0
        ? `AFT (G) ${status.sternReady}`
        : sternReload
          ? `RLD ${sternPct}%`
          : 'AFT (G) 0';
    this.torpSternBtn.disabled = (status.sternReady <= 0 && !sternReload) || status.sternCooldownS > 0.05;
  }

  update(
    world: WorldSnapshot | null,
    v: VesselSnapshot | undefined,
    cameraMode: string,
    pingMs = 0,
    routeSnap?: RouteGuidanceSnapshot,
  ): void {
    if (!world || !v) return;
    this.lastUpdateArgs = { world, v, cameraMode, pingMs };

    const coupling = world.couplings?.find((c) => c.tugId === v.id);
    const nowMs = performance.now();
    const forceTelemetry =
      world.timeScale !== this.lastTimeScale ||
      world.paused !== this.lastPaused ||
      cameraMode !== this.lastCameraMode ||
      v.damage.isGrounded ||
      v.damage.isBroken;

    if (forceTelemetry || nowMs - this.lastTelemetryMs >= 55) {
      this.lastTelemetryMs = nowMs;
      this.lastTimeScale = world.timeScale;
      this.lastPaused = world.paused;
      this.lastCameraMode = cameraMode;

      const mobileCompact = window.innerWidth <= 680 || window.innerHeight <= 500;
      const drawerOpen = !mobileCompact || this.tlPanel.classList.contains('open');

      const bargeSnap = coupling ? world.vessels.find((x) => x.id === coupling.bargeId) : undefined;
      const minUkcVal =
        bargeSnap && bargeSnap.ukc !== null && (v.ukc === null || bargeSnap.ukc < v.ukc)
          ? bargeSnap.ukc
          : v.ukc;
      const minUkcIsBarge = Boolean(
        bargeSnap && bargeSnap.ukc !== null && (v.ukc === null || bargeSnap.ukc < v.ukc),
      );
      const anyGrounded = v.damage.isGrounded || Boolean(bargeSnap?.damage.isGrounded);

      let ukcStr = '--';
      let ukcShort = '--';
      if (minUkcVal !== null) {
        const ft = mToFt(minUkcVal).toFixed(1);
        const sqMax = Math.max(v.squat, bargeSnap?.squat ?? 0);
        const sqStr = sqMax >= 0.05 ? ` · sq ${mToFt(sqMax).toFixed(1)}ft` : '';
        const who = minUkcIsBarge ? ' (barge)' : '';
        if (anyGrounded) {
          ukcStr = `<span class="bad">${ft} ft AGROUND${who}</span>`;
          ukcShort = '<span class="bad">AGROUND</span>';
        } else if (minUkcVal < 0.6) {
          ukcStr = `<span class="warn">${ft} ft SHOAL${who}</span>${sqStr}`;
          ukcShort = `<span class="warn">${ft}ft</span>`;
        } else {
          ukcStr = `${ft} ft${who}${sqStr}`;
          ukcShort = `${ft}ft`;
        }
      }

      if (coupling) {
        this.couplingBtn.style.display = '';
        const active = coupling.status === 'coupled' || coupling.status === 'warning';
        const btnTxt = active ? 'UNCOUPLE' : 'COUPLE';
        if (this.couplingBtn.textContent !== btnTxt) this.couplingBtn.textContent = btnTxt;
      } else {
        this.couplingBtn.style.display = 'none';
      }

      if (mobileCompact && !drawerOpen) {
        const summaryHtml = `<strong>${msToKn(v.sog).toFixed(1)} kn</strong> · ${fmtDeg(v.heading)} · UKC ${ukcShort}`;
        if (summaryHtml !== this.lastSummaryHtml) {
          this.lastSummaryHtml = summaryHtml;
          this.summaryEl.innerHTML = summaryHtml;
        }
      }

      if (drawerOpen) {
        const rotDegMin = radToDeg(v.r) * 60;
        const waterFt = world.waterLevelM / FOOT;
        const lwdTag = Math.abs(waterFt) < 0.05 ? 'LWD' : `${waterFt >= 0 ? '+' : ''}${waterFt.toFixed(1)}ft LWD`;
        const depthStr = v.depth === null ? '--' : `${mToFt(v.depth).toFixed(1)} ft (${lwdTag})`;
        const loadShort = LOAD_PRESETS[world.loadId]?.shortLabel ?? world.loadId;
        const draftStr = bargeSnap
          ? `${mToFt(bargeSnap.draft).toFixed(1)} ft barge · ${loadShort}`
          : `${mToFt(v.draft).toFixed(1)} ft · ${loadShort}`;
        const seasStr = `${mToFt(world.hsM).toFixed(1)} ft · ${world.windKn.toFixed(0)} kn @ ${String(world.windFromDeg).padStart(3, '0')}°`;
        const attStr = `${radToDeg(v.roll).toFixed(1)}° / ${radToDeg(v.pitch).toFixed(1)}°`;

        let couplingRow = '';
        if (coupling) {
          const pct = (coupling.loadRatio * 100).toFixed(0);
          let txt: string;
          if (coupling.status === 'parted') {
            txt = '<span class="bad">HAWSER PARTED</span>';
          } else if (coupling.status === 'disconnected') {
            const tag = coupling.type === 'hawser' ? 'SLIPPED' : 'DISCONNECTED';
            txt = `<span class="bad">${tag}</span>`;
          } else {
            const raw =
              coupling.type === 'itb'
                ? `ITB NOTCH · ${pct}%`
                : coupling.type === 'atb'
                  ? `ATB PINS · ${pct}% · Δ${Math.abs(radToDeg(coupling.relPitchRad)).toFixed(1)}°`
                  : `HAWSER · ${pct}% · ${(coupling.forceN / 1000).toFixed(0)} kN`;
            txt =
              coupling.status === 'warning' || coupling.loadRatio >= 0.72
                ? `<span class="warn">${raw}</span>`
                : raw;
          }
          couplingRow = `<div class="row"><span class="lbl">COUPLING</span><span>${txt}</span></div>`;
        }

        let stressStr: string;
        if (v.damage.isBroken) {
          stressStr = '<span class="bad">BROKEN IN TWO</span>';
        } else {
          const pct = (v.damage.girderStress * 100).toFixed(0);
          const mode = v.damage.girderHogging ? 'HOG' : 'SAG';
          const fat = v.damage.structuralFatigue >= 1 ? ` · fat ${v.damage.structuralFatigue.toFixed(0)}%` : '';
          const raw = `${pct}% ${mode}${fat}`;
          if (v.damage.girderStress >= 1.0 || v.damage.structuralFatigue >= 40) {
            stressStr = `<span class="bad">${raw}</span>`;
          } else if (v.damage.girderStress >= 0.75 || v.damage.structuralFatigue >= 10) {
            stressStr = `<span class="warn">${raw}</span>`;
          } else {
            stressStr = raw;
          }
        }

        let hullStr = '100%';
        if (v.damage.isSunk) {
          hullStr = '<span class="bad">SUNK</span>';
        } else if (v.damage.isBroken) {
          hullStr = `<span class="bad">BROKEN · FLOOD ${(v.damage.floodFraction * 100).toFixed(0)}%</span>`;
        } else if (v.damage.floodFraction > 0) {
          hullStr = `<span class="bad">${v.damage.hullIntegrity.toFixed(0)}% · FLOOD ${(v.damage.floodFraction * 100).toFixed(0)}%</span>`;
        } else if (v.damage.hullIntegrity < 99.5) {
          hullStr = `<span class="warn">${v.damage.hullIntegrity.toFixed(0)}%</span>`;
        }

        const ctr = world.contracts?.active;
        let contractRow = '';
        if (ctr) {
          const comm = getCommoditySpec(ctr.spec.commodityId).shortLabel;
          const cls = ctr.status === 'failed' ? 'bad' : 'warn';
          const stageTxt =
            ctr.status === 'accepted'
              ? `Load ${comm}`
              : ctr.status === 'loading'
                ? `Loading ${comm}`
                : ctr.status === 'in_transit'
                  ? `Deliver ${comm} (${ctr.spec.distanceNm}nm)`
                  : ctr.status === 'unloading'
                    ? `Unload ${comm}`
                    : ctr.status.toUpperCase();
          contractRow = `<div class="row"><span class="lbl">CONTRACT</span><span class="${cls}">${stageTxt}</span></div>`;
        }

        const torp = world.torpedoStatus;
        let torpRows = '';
        if (torp) {
          const reloadHint =
            (torp.bowReady < torp.bowTubes || torp.sternReady < torp.sternTubes) && torp.reserveAmmo > 0
              ? ` · rld ${Math.round(Math.min(torp.bowReady < torp.bowTubes ? torp.bowReloadFrac : 1, torp.sternReady < torp.sternTubes ? torp.sternReloadFrac : 1) * 100)}%`
              : '';
          torpRows += `<div class="row"><span class="lbl">TORPEDOES</span><span>BOW ${torp.bowReady}/${torp.bowTubes} · AFT ${torp.sternReady}/${torp.sternTubes} · RES ${torp.reserveAmmo}${reloadHint}</span></div>`;
          if (torp.sunkCount > 0) {
            torpRows += `<div class="row"><span class="lbl">SUNK</span><span class="warn">${torp.sunkCount}</span></div>`;
          }
        }

        const routeRow = routeSnap?.active
          ? `<div class="row"><span class="lbl">ROUTE</span><span style="color:#ff9ce9">W${routeSnap.activeIndex + 1}/${routeSnap.waypointCount} · ${routeSnap.distToWptNm.toFixed(1)}nm · XTE ${Math.abs(routeSnap.xteM).toFixed(0)}m${routeSnap.xteM >= 0 ? 'R' : 'L'} · ${formatEtaShort(routeSnap.eteTotalS)}</span></div>`
          : '';

        const navHtml = `
      <div class="row"><span class="lbl">SOG</span><span class="big">${msToKn(v.sog).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">HDG</span><span class="big">${fmtDeg(v.heading)}</span></div>
      <div class="row"><span class="lbl">COG</span><span>${fmtDeg(v.cog)}</span></div>
      <div class="row"><span class="lbl">ROT</span><span>${rotDegMin >= 0 ? 'STBD' : 'PORT'} ${Math.abs(rotDegMin).toFixed(0)}°/min</span></div>
      <div class="row"><span class="lbl">STW fwd/side</span><span>${msToKn(v.u).toFixed(1)} / ${msToKn(v.v).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">DRAFT</span><span>${draftStr}</span></div>
      <div class="row"><span class="lbl">DEPTH</span><span>${depthStr}</span></div>
      <div class="row"><span class="lbl">UKC</span><span>${ukcStr}</span></div>
      <div class="row"><span class="lbl">SEAS</span><span>${seasStr}</span></div>
      <div class="row"><span class="lbl">ROLL / PITCH</span><span>${attStr}</span></div>
      <div class="row"><span class="lbl">STRESS</span><span>${stressStr}</span></div>
      ${couplingRow}
      ${contractRow}
      ${routeRow}
      ${torpRows}
      <div class="row"><span class="lbl">HULL</span><span>${hullStr}</span></div>
      <div class="row"><span class="lbl">POS</span><span>${fmtLat(v.lat)} ${fmtLon(v.lon)}</span></div>`;
        if (navHtml !== this.lastNavHtml) {
          this.lastNavHtml = navHtml;
          this.navBody.innerHTML = navHtml;
        }
      }

      const t = Math.floor(world.simTime);
      const hh = String(Math.floor(t / 3600)).padStart(2, '0');
      const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
      const ss = String(t % 60).padStart(2, '0');
      const atmoTag = world.atmosphere
        ? ` · ${world.atmosphere.resolvedTimeOfDay.toUpperCase()}${world.atmosphere.resolvedFog !== 'clear' ? ` / ${world.atmosphere.resolvedFog === 'dense_fog' ? 'FOG' : 'HAZE'}` : ''}`
        : '';
      let statusHtml: string;
      if (this.isOnline) {
        const shipCount =
          world.aisContacts && world.aisContacts.length > 0
            ? world.aisContacts.filter((c) => !c.isBarge).length
            : world.vessels.filter((x) => x.id !== 'player-barge' && !x.id.endsWith(':barge')).length;
        const pingTag = pingMs > 0 ? ` · ${Math.round(pingMs)} ms` : '';
        statusHtml = `
        <div><span style="color:#66efb0;font-weight:600">● ONLINE</span> · ${world.timeScale}× · ${shipCount} ${shipCount === 1 ? 'SHIP' : 'SHIPS'}</div>
        <div class="lbl">${hh}:${mm}:${ss}${pingTag}${atmoTag} · ${cameraMode}</div>`;
      } else {
        statusHtml = `
        <div>SOLO · ${hh}:${mm}:${ss} · ${world.timeScale}×${world.paused ? ' <span class="paused">PAUSED</span>' : ''}</div>
        <div class="lbl">cam: ${cameraMode}${atmoTag}</div>`;
      }
      if (statusHtml !== this.lastStatusHtml) {
        this.lastStatusHtml = statusHtml;
        this.status.innerHTML = statusHtml;
      }

      const camTxt = `CAM:${cameraMode.slice(0, 3).toUpperCase()}`;
      if (this.camBtn.textContent !== camTxt) this.camBtn.textContent = camTxt;
      const timeTxt = `${world.timeScale}×`;
      if (this.timeBtn.textContent !== timeTxt) this.timeBtn.textContent = timeTxt;
      const pauseTxt = world.paused ? '▶' : '⏸';
      if (this.pauseBtn.textContent !== pauseTxt) this.pauseBtn.textContent = pauseTxt;
    }

    // Rudder (average of units), centre = midships.
    const rAct = v.rudder.reduce((a, b) => a + b, 0) / Math.max(v.rudder.length, 1);
    const pct = (x: number) => Math.max(-1, Math.min(1, x / this.maxRudderRad)) * 50;
    const a = pct(rAct);
    this.rudderFill.style.left = `${50 + Math.min(0, a)}%`;
    this.rudderFill.style.width = `${Math.abs(a)}%`;
    this.rudderCmd.style.left = `calc(${50 + pct(v.input.rudder)}% - 1px)`;
    const side = (x: number) => (Math.abs(x) < 0.005 ? 'MID' : x > 0 ? 'STBD' : 'PORT');
    const rudderTxt = `${side(rAct)} ${Math.abs(radToDeg(rAct)).toFixed(0)}° (${Math.abs(radToDeg(v.input.rudder)).toFixed(0)}°)`;
    if (rudderTxt !== this.lastRudderTxt) {
      this.lastRudderTxt = rudderTxt;
      this.rudderVal.textContent = rudderTxt;
    }

    // Bow thruster (shows NO LINK when tug-barge is hawser-towing or uncoupled).
    if (this.bowThrusterSupported) {
      const thrusterLinked =
        !coupling ||
        ((coupling.type === 'itb' || coupling.type === 'atb') &&
          (coupling.status === 'coupled' || coupling.status === 'warning'));
      const th = thrusterLinked ? v.thruster * 50 : 0;
      this.thrFill.style.left = `${50 + Math.min(0, th)}%`;
      this.thrFill.style.width = `${Math.abs(th)}%`;
      const thrHtml = !thrusterLinked
        ? '<span class="lbl">NO LINK</span>'
        : Math.abs(v.thruster) < 0.02
          ? 'OFF'
          : `${(Math.abs(v.thruster) * 100).toFixed(0)}% ${v.thruster > 0 ? 'STBD' : 'PORT'}`;
      if (thrHtml !== this.lastThrHtml) {
        this.lastThrHtml = thrHtml;
        this.thrVal.innerHTML = thrHtml;
      }
    }

    // Engine order (yellow) vs actual RPM (blue).
    const rpm = v.rpm.reduce((x, y) => x + y, 0) / Math.max(v.rpm.length, 1);
    const fr = Math.max(-1, Math.min(1, rpm / this.maxRpm)) * 50;
    this.teleFill.style.top = `${50 - Math.max(0, fr)}%`;
    this.teleFill.style.height = `${Math.abs(fr)}%`;
    this.teleCmd.style.top = `calc(${50 - v.input.throttle * 50}% - 1px)`;
    const order = v.input.throttle;
    const orderTxt = order === 0 ? 'STOP' : `${Math.abs(order * 100).toFixed(0)}% ${order > 0 ? 'AHD' : 'AST'}`;
    const teleHtml = `<div>${orderTxt}</div><div class="lbl">${rpm.toFixed(0)} rpm</div>`;
    if (teleHtml !== this.lastTeleHtml) {
      this.lastTeleHtml = teleHtml;
      this.teleTxt.innerHTML = teleHtml;
    }
  }
}
