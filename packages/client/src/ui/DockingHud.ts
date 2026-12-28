// Auto-revealing precision docking, mooring, and bulk cargo transfer HUD panel for harbor berths.

import { getCommoditySpec } from '@shipsim/sim-core';
import type {
  ActiveContractState,
  BerthClearanceSnapshot,
  CargoActionKind,
  CargoHoldSnapshot,
  HarborStateSnapshot,
} from '@shipsim/sim-core/shared/types';
import { DEG, FOOT, mToFt, msToKn } from '@shipsim/sim-core/shared/units';
import type { CommodityId } from '@shipsim/sim-core/sim/world/Ports';
import type { HudPillState, HudPillTone } from './LockHud';
import { bindSwipeUpDismiss } from './swipeDismiss';

const DOCKING_HUD_CSS = `
.dock-hud{position:absolute;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:296px;z-index:11;pointer-events:none;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.dock-hud.dismissed{width:auto}
.dock-hud .dh-card{pointer-events:auto;background:rgba(8,18,28,.84);border:1px solid rgba(160,200,230,.24);border-radius:8px;padding:8px 10px;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);touch-action:none}
.dock-hud.dismissed .dh-card{display:none}
.dock-hud .dh-top{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:5px;touch-action:none}
.dock-hud .dh-title{flex:1;min-width:0;font-size:11px;font-weight:700;letter-spacing:.07em;color:#9fc3dc;text-transform:uppercase;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dock-hud .dh-port{flex-shrink:0;max-width:96px;font-size:10px;color:#8fb0c6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dock-hud .dh-port.moored{color:#5ee08a;font-weight:600}
.dock-hud .dh-dismiss{background:rgba(16,34,50,.82);color:#9fc3dc;border:1px solid rgba(160,200,230,.28);border-radius:5px;min-width:24px;height:22px;padding:0 6px;display:inline-flex;align-items:center;justify-content:center;font:inherit;font-size:11px;font-weight:700;line-height:1;cursor:pointer;flex-shrink:0;touch-action:manipulation}
.dock-hud .dh-dismiss:hover,.dock-hud .dh-dismiss:active{background:rgba(48,100,138,.48);border-color:rgba(160,215,245,.65);color:#fff}
.dock-hud .dh-handle{display:none;width:32px;height:3px;border-radius:999px;background:rgba(160,200,230,.34);margin:6px auto 0;touch-action:none}
.dock-hud .dh-pill{display:none;pointer-events:auto;align-items:center;gap:6px;max-width:260px;padding:6px 10px;border-radius:999px;border:1px solid rgba(160,200,230,.34);background:rgba(8,18,28,.86);color:#e8f1f7;font:11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;letter-spacing:.04em;cursor:pointer;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);box-shadow:0 4px 14px rgba(0,0,0,.35);touch-action:manipulation}
.dock-hud.dismissed .dh-pill{display:inline-flex}
.dock-hud .dh-pill.tone-ready{background:rgba(20,76,46,.92);border-color:rgba(120,245,165,.78);color:#fff}
.dock-hud .dh-pill.tone-ok{border-color:rgba(94,224,138,.55)}
.dock-hud .dh-pill.tone-warn{border-color:rgba(255,210,87,.65)}
.dock-hud .dh-pill.tone-bad{border-color:rgba(255,107,99,.75)}
.dock-hud .dh-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;background:#3fa7e0}
.dock-hud .dh-pill.tone-ready .dh-dot,.dock-hud .dh-pill.tone-ok .dh-dot{background:#5ee08a}
.dock-hud .dh-pill.tone-warn .dh-dot{background:#ffd257}
.dock-hud .dh-pill.tone-bad .dh-dot{background:#ff6b63}
.dock-hud .dh-pill-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dock-hud .dh-pill-chev{color:#9fc3dc;flex-shrink:0}
.dock-hud .dh-pill.tone-ready .dh-pill-chev{color:#d9ffe7}
.dock-hud .dh-diag{display:block;width:100%;height:66px;background:#0a1824;border:1px solid rgba(160,200,230,.18);border-radius:4px;margin-bottom:6px}
.dock-hud .dh-grid{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;font-size:11px;margin-bottom:6px}
.dock-hud .dh-row{display:flex;justify-content:space-between;gap:4px}
.dock-hud .dh-lbl{color:#8fb0c6}
.dock-hud .ok{color:#5ee08a;font-weight:600}
.dock-hud .warn{color:#ffd257;font-weight:600}
.dock-hud .bad{color:#ff6b63;font-weight:600}
.dock-hud .dh-btn{width:100%;padding:6px 8px;border-radius:5px;border:1px solid rgba(160,200,230,.36);background:rgba(22,52,78,.9);color:#e8f1f7;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer;touch-action:manipulation}
.dock-hud .dh-btn.ready{background:rgba(36,138,76,.88);border-color:rgba(120,245,165,.75);color:#fff}
.dock-hud .dh-btn.ready:hover{background:rgba(44,160,88,.95)}
.dock-hud .dh-btn.warn{background:rgba(168,94,26,.9);border-color:rgba(255,210,87,.7);color:#fff}
.dock-hud .dh-btn:disabled{opacity:.65;cursor:default}
.dock-hud .dh-cargo{margin-top:7px;padding-top:7px;border-top:1px solid rgba(160,200,230,.2)}
.dock-hud .dh-c-hdr{font-size:11px;font-weight:600;color:#d8ecfa;margin-bottom:4px;line-height:1.25}
.dock-hud .dh-c-bar{height:7px;background:#0a1824;border:1px solid rgba(160,200,230,.22);border-radius:4px;overflow:hidden;margin-bottom:5px}
.dock-hud .dh-c-fill{height:100%;width:0%;background:#4be38a;transition:width .12s linear}
.dock-hud .dh-c-meta{display:flex;justify-content:space-between;font-size:10.5px;color:#8fb0c6;margin-bottom:5px}
.dock-hud .dh-c-ctrl{display:flex;gap:5px;align-items:stretch}
.dock-hud .dh-c-sel{flex:1 1 auto;min-width:0;padding:4px 6px;border-radius:4px;border:1px solid rgba(160,200,230,.32);background:#0c1e2c;color:#e8f1f7;font:inherit;font-size:11px}
.dock-hud .dh-c-ctrl .dh-btn{flex:1 1 0;padding:5px 6px;font-size:11px}

@media (max-width:940px),(pointer:coarse){
  .dock-hud .dh-handle{display:block}
}

@media (max-width:940px){
  .dock-hud:not(.dismissed){top:max(58px,calc(env(safe-area-inset-top) + 50px));width:min(284px,calc(100vw - 24px))}
  .dock-hud .dh-card{padding:6px 8px}
  .dock-hud .dh-diag{height:54px}
}

@media (max-width:680px),(max-height:500px){
  .dock-hud .dh-dismiss{min-width:30px;height:26px;font-size:12px}
  .dock-hud.dismissed{top:max(66px,calc(env(safe-area-inset-top) + 58px));left:max(8px,env(safe-area-inset-left));transform:none;max-width:calc(100vw - 194px)}
  .dock-hud .dh-pill{max-width:100%;padding:6px 9px;font-size:10.5px}
}

@media (max-width:680px) and (min-height:501px){
  .dock-hud:not(.dismissed){top:max(176px,calc(env(safe-area-inset-top) + 168px))}
}

@media (max-height:500px){
  .dock-hud:not(.dismissed){top:max(8px,env(safe-area-inset-top))}
  .dock-hud .dh-card{max-height:calc(100dvh - 16px);overflow-y:auto;overscroll-behavior:contain;touch-action:pan-y}
  .dock-hud .dh-diag{height:44px}
}

@media (min-width:741px) and (max-height:500px){
  .dock-hud:not(.dismissed){left:calc(50% + 52px);width:min(284px,calc(100vw - 488px))}
}

@media (max-width:740px) and (max-height:500px){
  .dock-hud:not(.dismissed){top:max(62px,calc(env(safe-area-inset-top) + 54px))}
  .dock-hud .dh-card{max-height:calc(100dvh - 70px)}
}

@media (max-width:680px){
  .hud:has(.ch-hud.active) .dock-hud.dismissed{top:max(130px,calc(env(safe-area-inset-top) + 122px))}
}
`;

export type DockingHudAction = (action: 'toggleMoor' | 'select', berthId?: string) => void;
export type DockingHudCargoAction = (action: CargoActionKind, commodityId?: CommodityId) => void;

export function formatDockingPill(
  clr: BerthClearanceSnapshot,
  cargo?: CargoHoldSnapshot,
): HudPillState {
  if (clr.occupiedByName) return { text: 'BERTH · OCCUPIED', tone: 'bad' };
  if (!clr.fits) return { text: 'BERTH · TOO LONG', tone: 'bad' };
  if (clr.isMoored) {
    if (cargo?.transferMode === 'loading') {
      return {
        text: `LOAD · ${Math.round(cargo.fillFrac * 100)}%`,
        tone: cargo.pausedReason ? 'warn' : 'ok',
      };
    }
    if (cargo?.transferMode === 'unloading') {
      return { text: `UNLOAD · ${Math.round(cargo.fillFrac * 100)}%`, tone: 'ok' };
    }
    if (clr.maxLineLoadRatio >= 0.85) {
      return { text: `MOORED · LINE ${Math.round(clr.maxLineLoadRatio * 100)}%`, tone: 'bad' };
    }
    if (clr.canCastOff) return { text: 'MOORED · CAST OFF', tone: 'ready' };
    return { text: 'MOORED', tone: 'ok' };
  }
  if (clr.canMoor) return { text: 'MOOR READY', tone: 'ready' };
  if (clr.insideBerthBox) return { text: 'BERTH · ALIGN', tone: 'warn' };
  return { text: `DOCK · ${Math.round(clr.distToBerthM)}m`, tone: 'idle' };
}

const fmtFt = (m: number) => `${mToFt(m).toFixed(1)}ft`;

function closingClass(closingMs: number): string {
  const fps = Math.abs(closingMs) / FOOT;
  if (fps <= 0.35) return 'ok';
  if (fps <= 0.8) return 'warn';
  return 'bad';
}

export class DockingHud {
  readonly root: HTMLElement;
  private readonly cardEl: HTMLElement;
  private readonly pillBtn: HTMLButtonElement;
  private readonly pillTxtEl: HTMLSpanElement;
  private readonly dismissBtn: HTMLButtonElement;
  private readonly titleEl: HTMLElement;
  private readonly portEl: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly gridEl: HTMLElement;
  private readonly actionBtn: HTMLButtonElement;
  private readonly cargoWrapEl: HTMLElement;
  private readonly cargoHeaderEl: HTMLElement;
  private readonly cargoBarFillEl: HTMLElement;
  private readonly cargoMetaEl: HTMLElement;
  private readonly commoditySelectEl: HTMLSelectElement;
  private readonly loadBtn: HTMLButtonElement;
  private readonly unloadBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private lastLoadsKey = '';
  private lastGridHtml = '';
  private lastCargoMetaHtml = '';
  private latestClearance: BerthClearanceSnapshot | null = null;
  private showing = false;
  private dismissed = false;
  private lastPillText = '';
  private lastPillTone: HudPillTone | '' = '';
  private lastUpdateArgs: {
    harbor: HarborStateSnapshot | undefined;
    lockHudActive: boolean;
    cargo?: CargoHoldSnapshot;
    activeContract?: ActiveContractState | null;
  } | null = null;

  constructor(
    parent: HTMLElement,
    onAction: DockingHudAction,
    private readonly onCargoAction?: DockingHudCargoAction,
  ) {
    if (!document.getElementById('dock-hud-style')) {
      const style = document.createElement('style');
      style.id = 'dock-hud-style';
      style.textContent = DOCKING_HUD_CSS;
      document.head.appendChild(style);
    }

    this.root = document.createElement('div');
    this.root.className = 'dock-hud';
    this.root.style.display = 'none';

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'dh-card';

    const top = document.createElement('div');
    top.className = 'dh-top';
    this.titleEl = document.createElement('div');
    this.titleEl.className = 'dh-title';
    this.portEl = document.createElement('div');
    this.portEl.className = 'dh-port';
    this.dismissBtn = document.createElement('button');
    this.dismissBtn.type = 'button';
    this.dismissBtn.className = 'dh-dismiss';
    this.dismissBtn.textContent = '✕';
    this.dismissBtn.setAttribute('aria-label', 'Dismiss mooring card');
    this.dismissBtn.title = 'Dismiss mooring card';
    this.dismissBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.dismissBtn.addEventListener('click', () => {
      this.dismissBtn.blur();
      this.setDismissed(true);
    });
    top.append(this.titleEl, this.portEl, this.dismissBtn);
    this.cardEl.appendChild(top);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'dh-diag';
    this.canvas.width = 276;
    this.canvas.height = 66;
    this.cardEl.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.ctx = ctx;

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'dh-grid';
    this.cardEl.appendChild(this.gridEl);

    this.actionBtn = document.createElement('button');
    this.actionBtn.type = 'button';
    this.actionBtn.className = 'dh-btn';
    this.actionBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.actionBtn.addEventListener('click', () => {
      this.actionBtn.blur();
      onAction('toggleMoor', this.latestClearance?.berthId);
    });
    this.cardEl.appendChild(this.actionBtn);

    this.cargoWrapEl = document.createElement('div');
    this.cargoWrapEl.className = 'dh-cargo';
    this.cargoWrapEl.style.display = 'none';

    this.cargoHeaderEl = document.createElement('div');
    this.cargoHeaderEl.className = 'dh-c-hdr';
    this.cargoWrapEl.appendChild(this.cargoHeaderEl);

    const bar = document.createElement('div');
    bar.className = 'dh-c-bar';
    this.cargoBarFillEl = document.createElement('div');
    this.cargoBarFillEl.className = 'dh-c-fill';
    bar.appendChild(this.cargoBarFillEl);
    this.cargoWrapEl.appendChild(bar);

    this.cargoMetaEl = document.createElement('div');
    this.cargoMetaEl.className = 'dh-c-meta';
    this.cargoWrapEl.appendChild(this.cargoMetaEl);

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'dh-c-ctrl';

    this.commoditySelectEl = document.createElement('select');
    this.commoditySelectEl.className = 'dh-c-sel';
    this.commoditySelectEl.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.loadBtn = document.createElement('button');
    this.loadBtn.type = 'button';
    this.loadBtn.className = 'dh-btn ready';
    this.loadBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.loadBtn.addEventListener('click', () => {
      this.loadBtn.blur();
      const chosen = (this.commoditySelectEl.value || undefined) as CommodityId | undefined;
      this.onCargoAction?.('startLoad', chosen);
    });

    this.unloadBtn = document.createElement('button');
    this.unloadBtn.type = 'button';
    this.unloadBtn.className = 'dh-btn';
    this.unloadBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.unloadBtn.addEventListener('click', () => {
      this.unloadBtn.blur();
      this.onCargoAction?.('startUnload');
    });

    this.stopBtn = document.createElement('button');
    this.stopBtn.type = 'button';
    this.stopBtn.className = 'dh-btn warn';
    this.stopBtn.textContent = 'STOP TRANSFER';
    this.stopBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.stopBtn.addEventListener('click', () => {
      this.stopBtn.blur();
      this.onCargoAction?.('stop');
    });

    ctrlRow.append(this.commoditySelectEl, this.loadBtn, this.unloadBtn, this.stopBtn);
    this.cargoWrapEl.appendChild(ctrlRow);
    this.cardEl.appendChild(this.cargoWrapEl);

    const handle = document.createElement('div');
    handle.className = 'dh-handle';
    handle.setAttribute('aria-hidden', 'true');
    this.cardEl.appendChild(handle);

    bindSwipeUpDismiss(this.cardEl, () => this.setDismissed(true), {
      alwaysDragEls: [top, handle],
    });

    this.pillBtn = document.createElement('button');
    this.pillBtn.type = 'button';
    this.pillBtn.className = 'dh-pill';
    this.pillBtn.setAttribute('aria-label', 'Show mooring card');
    this.pillBtn.setAttribute('aria-expanded', 'true');
    this.pillBtn.title = 'Show mooring card';
    const dot = document.createElement('span');
    dot.className = 'dh-dot';
    this.pillTxtEl = document.createElement('span');
    this.pillTxtEl.className = 'dh-pill-txt';
    const chev = document.createElement('span');
    chev.className = 'dh-pill-chev';
    chev.textContent = '▾';
    this.pillBtn.append(dot, this.pillTxtEl, chev);
    this.pillBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.pillBtn.addEventListener('click', () => {
      this.pillBtn.blur();
      this.setDismissed(false);
    });

    this.root.append(this.cardEl, this.pillBtn);
    parent.appendChild(this.root);
  }

  isDismissed(): boolean {
    return this.dismissed;
  }

  setDismissed(dismissed: boolean): void {
    if (this.dismissed === dismissed) return;
    this.dismissed = dismissed;
    this.root.classList.toggle('dismissed', dismissed);
    this.pillBtn.setAttribute('aria-expanded', String(!dismissed));
    if (this.lastUpdateArgs) {
      const { harbor, lockHudActive, cargo, activeContract } = this.lastUpdateArgs;
      this.update(harbor, lockHudActive, cargo, activeContract);
    }
  }

  isVisible(): boolean {
    return this.showing;
  }

  isActiveForMooring(): boolean {
    return Boolean(this.showing && this.latestClearance && (this.latestClearance.insideBerthBox || this.latestClearance.isMoored));
  }

  update(
    harbor: HarborStateSnapshot | undefined,
    lockHudActive: boolean,
    cargo?: CargoHoldSnapshot,
    activeContract?: ActiveContractState | null,
  ): void {
    this.lastUpdateArgs = { harbor, lockHudActive, cargo, activeContract };
    const clr = harbor?.clearance ?? null;
    this.latestClearance = clr;
    if (!clr || lockHudActive) {
      this.root.style.display = 'none';
      this.showing = false;
      return;
    }
    this.root.style.display = 'block';
    this.showing = true;

    if (this.dismissed) {
      const pill = formatDockingPill(clr, cargo);
      if (pill.text !== this.lastPillText) {
        this.lastPillText = pill.text;
        this.pillTxtEl.textContent = pill.text;
      }
      if (pill.tone !== this.lastPillTone) {
        this.lastPillTone = pill.tone;
        this.pillBtn.className = `dh-pill tone-${pill.tone}`;
      }
      return;
    }

    this.titleEl.textContent = clr.berthName;
    this.portEl.textContent = clr.isMoored ? 'MOORED' : `${clr.portName}`;
    this.portEl.classList.toggle('moored', clr.isMoored);

    const closingKn = msToKn(clr.lateralClosingMs);
    const closingFps = clr.lateralClosingMs / FOOT;
    const hdgDeg = clr.headingErrorRad / DEG;
    const surgeKn = msToKn(clr.surgeMs);
    const touchKn = msToKn(clr.lastTouchSpeedMs);

    const foreCls = clr.foreQuayDistM < 0.5 ? 'warn' : clr.foreQuayDistM <= 9 ? 'ok' : '';
    const aftCls = clr.aftQuayDistM < 0.5 ? 'warn' : clr.aftQuayDistM <= 9 ? 'ok' : '';
    const hdgCls = Math.abs(hdgDeg) <= 10 ? 'ok' : 'warn';

    const statusLabel = clr.isMoored ? 'LINE LOAD' : 'TOUCH';
    const statusVal = clr.isMoored
      ? `<span class="${clr.maxLineLoadRatio >= 0.85 ? 'bad' : clr.maxLineLoadRatio >= 0.65 ? 'warn' : 'ok'}">${Math.round(clr.maxLineLoadRatio * 100)}%</span>`
      : touchKn > 0.02
        ? `${touchKn.toFixed(2)} kt`
        : '--';

    const gridHtml = `
      <div class="dh-row"><span class="dh-lbl">FORE QUAY</span><span class="${foreCls}">${fmtFt(clr.foreQuayDistM)}</span></div>
      <div class="dh-row"><span class="dh-lbl">AFT QUAY</span><span class="${aftCls}">${fmtFt(clr.aftQuayDistM)}</span></div>
      <div class="dh-row"><span class="dh-lbl">CLOSING</span><span class="${closingClass(clr.lateralClosingMs)}">${closingKn.toFixed(2)} kt · ${closingFps.toFixed(2)} ft/s</span></div>
      <div class="dh-row"><span class="dh-lbl">SURGE / HDG</span><span class="${hdgCls}">${surgeKn >= 0 ? '+' : ''}${surgeKn.toFixed(1)} kt · ${hdgDeg >= 0 ? '+' : ''}${hdgDeg.toFixed(1)}°</span></div>
      <div class="dh-row"><span class="dh-lbl">${statusLabel}</span><span>${statusVal}</span></div>
      <div class="dh-row"><span class="dh-lbl">RANGE</span><span>${Math.round(clr.distToBerthM)} m</span></div>`;
    if (gridHtml !== this.lastGridHtml) {
      this.lastGridHtml = gridHtml;
      this.gridEl.innerHTML = gridHtml;
    }

    this.updateActionButton(clr);
    this.updateCargoSection(clr, cargo, activeContract);
    this.drawDiagram(clr);
  }

  private updateCargoSection(
    clr: BerthClearanceSnapshot,
    cargo: CargoHoldSnapshot | undefined,
    activeContract?: ActiveContractState | null,
  ): void {
    const showCargo = Boolean(
      this.onCargoAction &&
        clr.isMoored &&
        cargo?.eligible &&
        (cargo.availableLoads.length > 0 ||
          cargo.availableUnloads.length > 0 ||
          cargo.transferMode !== 'idle'),
    );
    if (!showCargo || !cargo) {
      this.cargoWrapEl.style.display = 'none';
      return;
    }
    this.cargoWrapEl.style.display = 'block';

    const pct = Math.round(cargo.fillFrac * 100);
    const commLabel = cargo.commodityId ? getCommoditySpec(cargo.commodityId).shortLabel : 'Cargo';
    const curDraftFt = mToFt(cargo.currentDraftM).toFixed(1);
    const tgtDraftFt = mToFt(cargo.targetDraftM).toFixed(1);
    const capFmt = cargo.capacityTons.toLocaleString();
    const tonsFmt = cargo.cargoTons.toLocaleString();

    if (cargo.transferMode === 'loading') {
      const pauseTag = cargo.pausedReason ? ` · ${cargo.pausedReason}` : '';
      this.cargoHeaderEl.textContent = `Loading ${capFmt} t ${commLabel} · Draft ${curDraftFt} -> ${tgtDraftFt} ft${pauseTag}`;
    } else if (cargo.transferMode === 'unloading') {
      this.cargoHeaderEl.textContent = `Unloading ${commLabel} · ${tonsFmt} t rem · Draft ${curDraftFt} -> ${tgtDraftFt} ft`;
    } else if (cargo.fillFrac > 0.005) {
      this.cargoHeaderEl.textContent = `Hold: ${tonsFmt} t ${commLabel} (${pct}%) · Draft ${curDraftFt} ft`;
    } else {
      this.cargoHeaderEl.textContent = `Hold: Ballast (0 t) · Draft ${curDraftFt} ft`;
    }

    this.cargoBarFillEl.style.width = `${pct}%`;
    this.cargoBarFillEl.style.background = cargo.pausedReason
      ? '#ffd257'
      : cargo.commodityId
        ? getCommoditySpec(cargo.commodityId).colorHex
        : '#4be38a';

    const ukcFtText = cargo.ukcM !== null ? `UKC ${mToFt(cargo.ukcM).toFixed(1)} ft` : 'UKC --';
    const rateText = cargo.transferRateTps > 0 ? `${Math.round(cargo.transferRateTps)} t/s` : `${pct}%`;
    const metaHtml = `<span>${pct}% · ${tonsFmt} / ${capFmt} t</span><span class="${cargo.ukcM !== null && cargo.ukcM < 0.25 ? 'warn' : ''}">${ukcFtText} · ${rateText}</span>`;
    if (metaHtml !== this.lastCargoMetaHtml) {
      this.lastCargoMetaHtml = metaHtml;
      this.cargoMetaEl.innerHTML = metaHtml;
    }

    const loadsKey = cargo.availableLoads.join(',');
    if (loadsKey !== this.lastLoadsKey) {
      this.lastLoadsKey = loadsKey;
      this.commoditySelectEl.innerHTML = '';
      for (const cid of cargo.availableLoads) {
        const opt = document.createElement('option');
        opt.value = cid;
        opt.textContent = getCommoditySpec(cid).shortLabel;
        this.commoditySelectEl.appendChild(opt);
      }
      if (
        activeContract &&
        clr.berthId === activeContract.spec.originBerthId &&
        cargo.availableLoads.includes(activeContract.spec.commodityId)
      ) {
        this.commoditySelectEl.value = activeContract.spec.commodityId;
      }
    } else if (
      activeContract &&
      cargo.transferMode === 'idle' &&
      clr.berthId === activeContract.spec.originBerthId &&
      cargo.availableLoads.includes(activeContract.spec.commodityId)
    ) {
      this.commoditySelectEl.value = activeContract.spec.commodityId;
    }

    const busy = cargo.transferMode !== 'idle';
    this.commoditySelectEl.style.display =
      !busy && cargo.availableLoads.length > 1 ? 'block' : 'none';
    this.stopBtn.style.display = busy ? 'block' : 'none';

    const canLoad = !busy && cargo.availableLoads.length > 0;
    this.loadBtn.style.display = canLoad ? 'block' : 'none';
    if (canLoad) {
      const selComm = (this.commoditySelectEl.value || cargo.availableLoads[0]!) as CommodityId;
      const incompatibleHold =
        cargo.fillFrac > 0.01 && cargo.commodityId !== null && cargo.commodityId !== selComm;
      this.loadBtn.disabled = cargo.fillFrac >= 0.999 || incompatibleHold;
      this.loadBtn.textContent =
        cargo.availableLoads.length === 1
          ? `LOAD ${getCommoditySpec(cargo.availableLoads[0]!).shortLabel.toUpperCase()}`
          : 'LOAD CARGO';
    }

    const canUnload = !busy && cargo.availableUnloads.length > 0;
    this.unloadBtn.style.display = canUnload ? 'block' : 'none';
    if (canUnload) {
      const wrongBerth =
        cargo.commodityId !== null && !cargo.availableUnloads.includes(cargo.commodityId);
      this.unloadBtn.disabled = cargo.fillFrac <= 0.001 || wrongBerth;
      this.unloadBtn.textContent = 'UNLOAD CARGO';
    }
  }

  private updateActionButton(clr: BerthClearanceSnapshot): void {
    this.actionBtn.classList.remove('ready');
    this.actionBtn.disabled = false;

    if (clr.occupiedByName) {
      this.actionBtn.textContent = `OCCUPIED BY ${clr.occupiedByName.toUpperCase()}`;
      this.actionBtn.disabled = true;
      return;
    }
    if (!clr.fits) {
      this.actionBtn.textContent = (clr.fitReason ?? 'VESSEL TOO LONG FOR BERTH').toUpperCase();
      this.actionBtn.disabled = true;
      return;
    }
    if (clr.canCastOff && clr.isMoored) {
      this.actionBtn.textContent = 'CAST OFF (M)';
      this.actionBtn.classList.add('ready');
      return;
    }
    if (clr.canMoor) {
      this.actionBtn.textContent = 'MOOR LINES (M)';
      this.actionBtn.classList.add('ready');
      return;
    }
    if (clr.insideBerthBox) {
      if (Math.abs(clr.headingErrorRad / DEG) > 10) {
        this.actionBtn.textContent = `ALIGN HEADING (±10°, NOW ${(clr.headingErrorRad / DEG).toFixed(0)}°)`;
      } else {
        this.actionBtn.textContent = 'SLOW BELOW 0.8 kn TO MOOR';
      }
      this.actionBtn.disabled = true;
      return;
    }
    this.actionBtn.textContent = `APPROACH BERTH BOX (${Math.round(clr.distToBerthM)} m)`;
    this.actionBtn.disabled = true;
  }

  private drawDiagram(clr: BerthClearanceSnapshot): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Concrete quay along top of diagram + fender strip
    const quayY = 12;
    ctx.fillStyle = '#4e5860';
    ctx.fillRect(10, 2, W - 20, quayY - 2);
    ctx.fillStyle = '#1b2024';
    ctx.fillRect(14, quayY, W - 28, 3);

    // Mooring capture zone box
    const boxH = H - quayY - 12;
    ctx.strokeStyle = clr.occupiedByName
      ? 'rgba(255,91,82,0.85)'
      : clr.isMoored || clr.canMoor
        ? 'rgba(75,227,138,0.85)'
        : clr.insideBerthBox
          ? 'rgba(255,210,87,0.8)'
          : 'rgba(63,167,224,0.55)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(18, quayY + 4, W - 36, boxH * 0.62);
    ctx.setLineDash([]);

    // Normalized ship silhouette showing skew & lateral gap to quay
    const meanDistM = Math.max(-1, Math.min(25, 0.5 * (clr.foreQuayDistM + clr.aftQuayDistM)));
    const cy = quayY + 14 + (meanDistM / 25) * (boxH - 16);
    const shiftX = Math.max(-45, Math.min(45, clr.sCenterM * 0.25));
    const cx = W * 0.5 + shiftX;
    const shipW = 132;
    const shipH = 14;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.max(-0.35, Math.min(0.35, clr.headingErrorRad * 0.7)));
    ctx.fillStyle = clr.isMoored || clr.canMoor ? '#4be38a' : clr.insideBerthBox ? '#ffd257' : '#d67a16';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.fillRect(-shipW / 2, -shipH / 2, shipW, shipH);
    ctx.strokeRect(-shipW / 2, -shipH / 2, shipW, shipH);
    ctx.restore();
  }
}
