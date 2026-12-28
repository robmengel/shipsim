// Floating Soo Locks telemetry & one-button lockage control panel (auto-hidden outside Soo Locks).

import type {
  LockChamberSnapshot,
  LockClearanceSnapshot,
  LockComplexSnapshot,
  LockId,
  VesselSnapshot,
} from '@shipsim/sim-core/shared/types';
import { mToFt, msToKn } from '@shipsim/sim-core/shared/units';

const LOCK_HUD_CSS = `
.lock-hud{position:absolute;top:max(12px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:296px;z-index:11;pointer-events:auto;font:12px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7;background:rgba(8,18,28,.82);border:1px solid rgba(160,200,230,.24);border-radius:8px;padding:8px 10px;backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px)}
.lock-hud .lh-top{display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:5px}
.lock-hud .lh-title{font-size:11px;font-weight:700;letter-spacing:.08em;color:#9fc3dc;text-transform:uppercase}
.lock-hud .lh-irl{font-size:10px;color:#8fb0c6}
.lock-hud .lh-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px}
.lock-hud .lh-tab{background:rgba(16,34,50,.85);color:#b7cde0;border:1px solid rgba(160,200,230,.22);border-radius:4px;padding:4px 5px;font:inherit;font-size:10.5px;font-weight:600;cursor:pointer;text-align:center}
.lock-hud .lh-tab.active{background:rgba(48,125,180,.42);border-color:rgba(140,210,250,.7);color:#fff}
.lock-hud .lh-tab.no-fit{opacity:.72;border-color:rgba(255,110,100,.4)}
.lock-hud .lh-phase{display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-bottom:4px}
.lock-hud .lh-bar{height:6px;background:rgba(255,255,255,.1);border-radius:3px;overflow:hidden;margin-bottom:6px}
.lock-hud .lh-bar>div{height:100%;background:#3fa7e0;transition:width .12s linear}
.lock-hud .lh-diag{display:block;width:100%;height:68px;background:#0a1824;border:1px solid rgba(160,200,230,.18);border-radius:4px;margin-bottom:5px}
.lock-hud .lh-grid{display:grid;grid-template-columns:1fr 1fr;gap:2px 8px;font-size:11px;margin-bottom:6px}
.lock-hud .lh-row{display:flex;justify-content:space-between}
.lock-hud .lh-lbl{color:#8fb0c6}
.lock-hud .ok{color:#5ee08a;font-weight:600}
.lock-hud .warn{color:#ffd257;font-weight:600}
.lock-hud .bad{color:#ff6b63;font-weight:600}
.lock-hud .lh-btn{width:100%;padding:6px 8px;border-radius:5px;border:1px solid rgba(160,200,230,.36);background:rgba(22,52,78,.9);color:#e8f1f7;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer;touch-action:manipulation}
.lock-hud .lh-btn.ready{background:rgba(36,138,76,.88);border-color:rgba(120,245,165,.75);color:#fff}
.lock-hud .lh-btn.ready:hover{background:rgba(44,160,88,.95)}
.lock-hud .lh-btn:disabled{opacity:.6;cursor:default}

@media (max-width:940px){
  .lock-hud{top:max(58px,calc(env(safe-area-inset-top) + 50px));width:min(280px,calc(100vw - 24px));padding:6px 8px}
  .lock-hud .lh-diag{height:54px}
}
`;

export type LockHudAction = (action: 'request' | 'toggleMoor' | 'select', lockId?: LockId) => void;

const fmtFt = (m: number) => `${mToFt(m).toFixed(1)}ft`;

function clrClass(m: number, okThresh = 0.45): string {
  if (m < 0.08) return 'bad';
  if (m < okThresh) return 'warn';
  return 'ok';
}

export class LockHud {
  readonly root: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly irlEl: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly tabPoe: HTMLButtonElement;
  private readonly tabMac: HTMLButtonElement;
  private readonly phaseTxt: HTMLElement;
  private readonly lvlTxt: HTMLElement;
  private readonly progFill: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly gridEl: HTMLElement;
  private readonly actionBtn: HTMLButtonElement;
  private activeSnap: LockComplexSnapshot | undefined;
  private lastPhaseHtml = '';
  private lastGridHtml = '';

  constructor(parent: HTMLElement, private readonly onAction: LockHudAction) {
    const style = document.createElement('style');
    style.textContent = LOCK_HUD_CSS;
    document.head.appendChild(style);

    this.root = document.createElement('div');
    this.root.className = 'lock-hud';
    this.root.style.display = 'none';

    const top = document.createElement('div');
    top.className = 'lh-top';
    this.titleEl = document.createElement('span');
    this.titleEl.className = 'lh-title';
    this.titleEl.textContent = 'Lock Control';
    this.irlEl = document.createElement('span');
    this.irlEl.className = 'lh-irl';
    top.append(this.titleEl, this.irlEl);
    this.root.appendChild(top);

    this.tabsEl = document.createElement('div');
    this.tabsEl.className = 'lh-tabs';
    this.tabPoe = this.makeTab('POE · 1200×110', () => this.onAction('select', 'poe'));
    this.tabMac = this.makeTab('MAC · 800×80', () => this.onAction('select', 'macarthur'));
    this.tabsEl.append(this.tabPoe, this.tabMac);
    this.root.appendChild(this.tabsEl);

    const ph = document.createElement('div');
    ph.className = 'lh-phase';
    this.phaseTxt = document.createElement('span');
    this.lvlTxt = document.createElement('span');
    ph.append(this.phaseTxt, this.lvlTxt);
    this.root.appendChild(ph);

    const bar = document.createElement('div');
    bar.className = 'lh-bar';
    this.progFill = document.createElement('div');
    bar.appendChild(this.progFill);
    this.root.appendChild(bar);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'lh-diag';
    this.canvas.width = 276;
    this.canvas.height = 68;
    this.root.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for LockHud');
    this.ctx = ctx;

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'lh-grid';
    this.root.appendChild(this.gridEl);

    this.actionBtn = document.createElement('button');
    this.actionBtn.type = 'button';
    this.actionBtn.className = 'lh-btn';
    this.actionBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.actionBtn.addEventListener('click', () => {
      this.actionBtn.blur();
      this.handlePrimaryClick();
    });
    this.root.appendChild(this.actionBtn);

    parent.appendChild(this.root);
  }

  private makeTab(label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lh-tab';
    b.textContent = label;
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', () => {
      b.blur();
      onClick();
    });
    return b;
  }

  private handlePrimaryClick(): void {
    const snap = this.activeSnap;
    if (!snap) return;
    const ch = snap.locks.find((l) => l.id === snap.activeLockId);
    const clr = snap.clearance;
    if (clr?.canMoor || clr?.canCastOff || ch?.moored) {
      this.onAction('toggleMoor');
    } else {
      this.onAction('request', snap.activeLockId);
    }
  }

  update(snap: LockComplexSnapshot | undefined, vessel: VesselSnapshot | undefined): void {
    this.activeSnap = snap;
    if (!snap || !vessel || (snap.clearance && snap.clearance.distToLockM > snap.hudRevealDistM)) {
      this.root.style.display = 'none';
      return;
    }
    this.root.style.display = '';

    this.titleEl.textContent = snap.title;
    this.irlEl.textContent = snap.irlNote;

    const ch = snap.locks.find((l) => l.id === snap.activeLockId) ?? snap.locks[0]!;
    const clr = snap.clearance;

    if (snap.complexId === 'welland') {
      const groupIds = ch.parallelGroupIds;
      const showTwinTabs = Boolean(groupIds && groupIds.length === 2);
      this.tabsEl.style.display = showTwinTabs ? 'grid' : 'none';
      if (showTwinTabs && groupIds) {
        const wId = groupIds[0]!;
        const eId = groupIds[1]!;
        const num = wId.replace('welland-', '').replace('w', '');
        this.tabPoe.textContent = `${num}W · UPBOUND`;
        this.tabMac.textContent = `${num}E · DOWNBOUND`;
        this.tabPoe.classList.toggle('active', snap.activeLockId === wId);
        this.tabMac.classList.toggle('active', snap.activeLockId === eId);
        this.tabPoe.classList.toggle('no-fit', clr?.lockId === wId && !clr.fits);
        this.tabMac.classList.toggle('no-fit', clr?.lockId === eId && !clr.fits);
        this.tabPoe.onclick = () => {
          this.tabPoe.blur();
          this.onAction('select', wId);
        };
        this.tabMac.onclick = () => {
          this.tabMac.blur();
          this.onAction('select', eId);
        };
      }
    } else {
      this.tabsEl.style.display = snap.locks.length > 1 ? 'grid' : 'none';
      const macCh = snap.locks.find((l) => l.id === 'macarthur');
      const fitsMac = !(clr && clr.lockId === 'macarthur' && !clr.fits);
      this.tabPoe.classList.toggle('active', snap.activeLockId === 'poe');
      this.tabMac.classList.toggle('active', snap.activeLockId === 'macarthur');
      this.tabMac.classList.toggle('no-fit', !fitsMac);
      this.tabPoe.classList.toggle('no-fit', false);
      this.tabPoe.textContent = 'POE · 1200×110';
      this.tabMac.textContent = !fitsMac ? 'MAC · TOO LARGE' : macCh ? 'MAC · 800×80' : 'MACARTHUR';
      this.tabPoe.onclick = () => {
        this.tabPoe.blur();
        this.onAction('select', 'poe');
      };
      this.tabMac.onclick = () => {
        this.tabMac.blur();
        this.onAction('select', 'macarthur');
      };
    }

    const phaseHtml = this.formatPhase(snap, ch, clr);
    if (phaseHtml !== this.lastPhaseHtml) {
      this.lastPhaseHtml = phaseHtml;
      this.phaseTxt.innerHTML = phaseHtml;
    }
    const elevFt = mToFt(ch.waterElevationM);
    this.lvlTxt.textContent =
      Math.abs(elevFt) < 0.05 ? 'LVL 0.0 ft' : elevFt > 0 ? `LVL +${elevFt.toFixed(1)} ft` : `LVL ${elevFt.toFixed(1)} ft`;

    const pct =
      ch.phase === 'equalizing_entry' ||
      ch.phase === 'opening_entry' ||
      ch.phase === 'closing_entry' ||
      ch.phase === 'transferring' ||
      ch.phase === 'opening_exit'
        ? Math.round(ch.progress * 100)
        : ch.phase === 'ready_enter' || ch.phase === 'ready_exit'
          ? 100
          : 0;
    this.progFill.style.width = `${pct}%`;

    const showPrecision = Boolean(clr && clr.distToLockM <= 900);
    this.canvas.style.display = showPrecision ? 'block' : 'none';
    this.gridEl.style.display = showPrecision ? 'grid' : 'none';

    if (showPrecision && clr) {
      this.drawDiagram(ch, clr);
      const wallBadge = clr.gateStrike
        ? '<span class="bad">GATE STRIKE!</span>'
        : clr.wallContact
          ? '<span class="warn">WALL RUB</span>'
          : '<span class="ok">CLEAR</span>';
      const gridHtml = `
        <div class="lh-row"><span class="lh-lbl">PORT</span><span class="${clrClass(clr.portClearanceM)}">${fmtFt(clr.portClearanceM)}</span></div>
        <div class="lh-row"><span class="lh-lbl">STBD</span><span class="${clrClass(clr.stbdClearanceM)}">${fmtFt(clr.stbdClearanceM)}</span></div>
        <div class="lh-row"><span class="lh-lbl">FWD STOP</span><span class="${clrClass(clr.fwdStopMarginM, 2)}">${fmtFt(clr.fwdStopMarginM)}</span></div>
        <div class="lh-row"><span class="lh-lbl">AFT STOP</span><span class="${clrClass(clr.aftStopMarginM, 2)}">${fmtFt(clr.aftStopMarginM)}</span></div>
        <div class="lh-row"><span class="lh-lbl">APPROACH</span><span class="${clr.approachSpeedMs > 0.45 && clr.insideChamber ? 'warn' : ''}">${msToKn(clr.approachSpeedMs).toFixed(1)} kn</span></div>
        <div class="lh-row"><span class="lh-lbl">CONTACT</span>${wallBadge}</div>`;
      if (gridHtml !== this.lastGridHtml) {
        this.lastGridHtml = gridHtml;
        this.gridEl.innerHTML = gridHtml;
      }
    } else if (clr && !clr.fits) {
      this.gridEl.style.display = 'grid';
      const gridHtml = `<div class="lh-row bad" style="grid-column:span 2">${clr.fitReason ?? 'Vessel exceeds lock dimensions'}</div>`;
      if (gridHtml !== this.lastGridHtml) {
        this.lastGridHtml = gridHtml;
        this.gridEl.innerHTML = gridHtml;
      }
    }

    this.updateActionButton(snap, ch, clr);
  }

  private formatPhase(snap: LockComplexSnapshot, ch: LockChamberSnapshot, clr: LockClearanceSnapshot | null): string {
    const dir = ch.direction === 'downbound' ? snap.posDirLabel : snap.negDirLabel;
    const rem = ch.remainingS > 0.2 ? ` · ${Math.ceil(ch.remainingS)}s` : '';
    switch (ch.phase) {
      case 'idle':
        return `<span class="lh-lbl">${ch.name.toUpperCase()} · STANDBY</span>`;
      case 'equalizing_entry':
        return `<span class="warn">${dir} · EQUALIZING${rem}</span>`;
      case 'opening_entry':
        return `<span class="warn">${dir} · GATES OPENING${rem}</span>`;
      case 'ready_enter':
        if (clr?.insideStopBox) return `<span class="ok">${dir} · IN STOP BOX</span>`;
        if (clr?.insideChamber && clr.fwdStopMarginM < 0) return `<span class="warn">${dir} · PAST FWD STOP — BACK UP</span>`;
        if (clr?.insideChamber && clr.aftStopMarginM < 0) return `<span class="warn">${dir} · PULL FORWARD INTO BOX</span>`;
        return `<span class="ok">${dir} · ENTER ON GREEN</span>`;
      case 'closing_entry':
        return `<span class="warn">${dir} · CLOSING GATES${rem}</span>`;
      case 'transferring': {
        const filling = ch.direction === 'downbound' ? snap.eastPoolM > snap.westPoolM : snap.westPoolM > snap.eastPoolM;
        const verb = filling ? 'FILLING' : 'EMPTYING';
        return `<span class="warn">${dir} · ${verb}${rem}</span>`;
      }
      case 'opening_exit':
        return `<span class="warn">${dir} · EXIT OPENING${rem}</span>`;
      case 'ready_exit':
        return `<span class="ok">${dir} · READY TO DEPART</span>`;
    }
  }

  private updateActionButton(snap: LockComplexSnapshot, ch: LockChamberSnapshot, clr: LockClearanceSnapshot | null): void {
    this.actionBtn.classList.remove('ready');
    this.actionBtn.disabled = false;

    if (clr && !clr.fits) {
      this.actionBtn.textContent = `VESSEL TOO LARGE FOR ${ch.name.toUpperCase()}`;
      this.actionBtn.disabled = true;
      return;
    }
    if (clr?.canCastOff && ch.moored) {
      this.actionBtn.textContent = 'CAST OFF LINES (L)';
      this.actionBtn.classList.add('ready');
      return;
    }
    if (ch.moored) {
      const rem = ch.remainingS > 0.2 ? ` ${Math.ceil(ch.remainingS)}s` : '';
      this.actionBtn.textContent = `LOCKING${rem} (${snap.irlNote})`;
      this.actionBtn.disabled = true;
      return;
    }
    if (clr?.canMoor) {
      this.actionBtn.textContent = 'TIE LINES & LOCK THROUGH (L)';
      this.actionBtn.classList.add('ready');
      return;
    }
    if (ch.phase === 'ready_enter' || ch.phase === 'opening_entry') {
      if (clr?.insideStopBox) {
        this.actionBtn.textContent = `SLOW BELOW 0.8 kn TO TIE (${msToKn(clr.approachSpeedMs).toFixed(1)} kn)`;
      } else if (clr?.insideChamber && clr.fwdStopMarginM < 0) {
        this.actionBtn.textContent = 'REVERSE BEHIND FWD STOP LINE';
      } else if (clr?.insideChamber && clr.aftStopMarginM < 0) {
        this.actionBtn.textContent = 'PULL FORWARD PAST AFT STOP LINE';
      } else {
        this.actionBtn.textContent = `PROCEED INTO ${ch.name.toUpperCase()}`;
      }
      this.actionBtn.disabled = true;
      return;
    }
    if (ch.phase === 'equalizing_entry' || ch.phase === 'opening_exit') {
      this.actionBtn.textContent = `STANDBY (${Math.ceil(ch.remainingS)}s)...`;
      this.actionBtn.disabled = true;
      return;
    }
    if (ch.phase === 'ready_exit') {
      this.actionBtn.textContent = 'DEPART CHAMBER ON GREEN';
      this.actionBtn.disabled = true;
      return;
    }
    this.actionBtn.textContent = `REQUEST ${ch.name.toUpperCase()} (L)`;
  }

  private drawDiagram(ch: LockChamberSnapshot, clr: LockClearanceSnapshot): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    const spanS = ch.lengthM + 110;
    const padY = 12;
    const chamberH = H - padY * 2;
    const toX = (s: number) => ((s + spanS / 2) / spanS) * W;
    const toY = (tRel: number) => H / 2 + (tRel / ch.widthM) * chamberH;

    // Concrete north/south walls
    const x0 = toX(-ch.lengthM / 2);
    const x1 = toX(ch.lengthM / 2);
    ctx.fillStyle = '#4f585e';
    ctx.fillRect(x0, 2, x1 - x0, padY - 2);
    ctx.fillRect(x0, H - padY, x1 - x0, padY - 2);

    // Stop limit stripes
    const stopX0 = toX(-(ch.lengthM / 2 - ch.stopMarginM));
    const stopX1 = toX(ch.lengthM / 2 - ch.stopMarginM);
    ctx.strokeStyle = 'rgba(230, 184, 34, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(stopX0, padY);
    ctx.lineTo(stopX0, H - padY);
    ctx.moveTo(stopX1, padY);
    ctx.lineTo(stopX1, H - padY);
    ctx.stroke();
    ctx.setLineDash([]);

    // West & East Gates colored by open status
    const drawGate = (gx: number, open: number) => {
      ctx.strokeStyle = open > 0.85 ? '#3ae87b' : '#ff5b52';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      if (open > 0.85) {
        ctx.moveTo(gx, padY);
        ctx.lineTo(gx, padY + 4);
        ctx.moveTo(gx, H - padY - 4);
        ctx.lineTo(gx, H - padY);
      } else {
        ctx.moveTo(gx, padY);
        ctx.lineTo(gx, H - padY);
      }
      ctx.stroke();
    };
    drawGate(x0, ch.westGateOpen);
    drawGate(x1, ch.eastGateOpen);

    // Vessel footprint inside lock
    const hullLen = Math.max(ch.lengthM - clr.fwdStopMarginM - clr.aftStopMarginM - 2 * ch.stopMarginM, 40);
    const cx = toX(clr.sCenterM);
    const cy = toY(clr.tOffsetM);
    const vw = (hullLen / spanS) * W;
    const halfB = Math.max((ch.widthM - clr.portClearanceM - clr.stbdClearanceM) / 2, 4);
    const vh = Math.min((2 * halfB * chamberH) / ch.widthM, chamberH - 2);

    ctx.fillStyle = clr.gateStrike ? '#ff5b52' : clr.wallContact ? '#ffd257' : '#d67a16';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.fillRect(cx - vw / 2, cy - vh / 2, vw, vh);
    ctx.strokeRect(cx - vw / 2, cy - vh / 2, vw, vh);
  }
}
