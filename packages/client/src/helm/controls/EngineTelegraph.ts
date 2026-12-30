// Detented Great Lakes Engine Order Telegraph with draggable lever, quick-order buttons, and shaft RPM readout.

import { clamp } from '@shipsim/sim-core/sim/core/math';
import type { HelmPalette } from '../helmTheme';

export interface TelegraphDetent {
  id: string;
  label: string;
  shortLabel: string;
  throttle: number;
  zone: 'ahead' | 'stop' | 'astern';
}

export const TELEGRAPH_DETENTS: readonly TelegraphDetent[] = [
  { id: 'full_ahd', label: 'FULL AHD', shortLabel: 'F·AHD', throttle: 1.0, zone: 'ahead' },
  { id: 'half_ahd', label: 'HALF AHD', shortLabel: 'H·AHD', throttle: 0.6, zone: 'ahead' },
  { id: 'slow_ahd', label: 'SLOW AHD', shortLabel: 'S·AHD', throttle: 0.3, zone: 'ahead' },
  { id: 'dslow_ahd', label: 'D.SLOW AHD', shortLabel: 'DS·AHD', throttle: 0.1, zone: 'ahead' },
  { id: 'stop', label: 'STOP', shortLabel: 'STOP', throttle: 0.0, zone: 'stop' },
  { id: 'dslow_ast', label: 'D.SLOW AST', shortLabel: 'DS·AST', throttle: -0.1, zone: 'astern' },
  { id: 'slow_ast', label: 'SLOW AST', shortLabel: 'S·AST', throttle: -0.3, zone: 'astern' },
  { id: 'half_ast', label: 'HALF AST', shortLabel: 'H·AST', throttle: -0.6, zone: 'astern' },
  { id: 'full_ast', label: 'FULL AST', shortLabel: 'F·AST', throttle: -1.0, zone: 'astern' },
];

export function formatTelegraphOrder(throttle: number): {
  label: string;
  shortLabel: string;
  zone: 'ahead' | 'stop' | 'astern';
  pctText: string;
} {
  const safe = Number.isFinite(throttle) ? clamp(throttle, -1, 1) : 0;
  const rounded = Math.round(safe * 10) / 10;
  const pct = Math.abs(Math.round(rounded * 100));
  const exact = TELEGRAPH_DETENTS.find((d) => Math.abs(d.throttle - rounded) < 0.01);
  if (exact) {
    return {
      label: exact.label,
      shortLabel: exact.shortLabel,
      zone: exact.zone,
      pctText: exact.zone === 'stop' ? '0%' : `${pct}%`,
    };
  }
  const zone: 'ahead' | 'stop' | 'astern' = rounded > 0 ? 'ahead' : rounded < 0 ? 'astern' : 'stop';
  const dir = zone === 'ahead' ? 'AHD' : 'AST';
  return {
    label: `${pct}% ${dir}`,
    shortLabel: `${pct}% ${dir}`,
    zone,
    pctText: `${pct}%`,
  };
}

const QUICK_DETENTS: readonly { label: string; throttle: number; cls: string }[] = [
  { label: 'FULL', throttle: 1.0, cls: 'ahd' },
  { label: 'HALF', throttle: 0.6, cls: 'ahd' },
  { label: 'SLOW', throttle: 0.3, cls: 'ahd' },
  { label: 'STOP', throttle: 0.0, cls: 'stop' },
  { label: 'SLOW', throttle: -0.3, cls: 'ast' },
  { label: 'FULL', throttle: -1.0, cls: 'ast' },
];

export class EngineTelegraph {
  readonly element: HTMLDivElement;
  private readonly trackEl: HTMLDivElement;
  private readonly fillEl: HTMLDivElement;
  private readonly cmdEl: HTMLDivElement;
  private readonly orderEl: HTMLDivElement;
  private readonly rpmEl: HTMLDivElement;
  private readonly detentBtns: { throttle: number; btn: HTMLButtonElement }[] = [];
  private maxRpm: number;
  private lastOrderText = '';
  private lastRpmText = '';
  private lastActiveThrottle = NaN;
  private lastFillColor = '';

  constructor(
    maxRpm: number,
    private readonly onThrottle: (val: number) => void,
  ) {
    this.maxRpm = Math.max(1, maxRpm);
    this.element = document.createElement('div');
    this.element.className = 'hc-tele';

    const title = document.createElement('div');
    title.className = 'hc-sec-title';
    title.textContent = 'TELEGRAPH';
    this.element.appendChild(title);

    const body = document.createElement('div');
    body.className = 'hc-tele-body';

    this.trackEl = document.createElement('div');
    this.trackEl.className = 'hc-tele-track';
    const centerLine = document.createElement('div');
    centerLine.className = 'hc-tele-zero';
    this.fillEl = document.createElement('div');
    this.fillEl.className = 'hc-tele-fill';
    this.cmdEl = document.createElement('div');
    this.cmdEl.className = 'hc-tele-cmd';
    this.trackEl.append(centerLine, this.fillEl, this.cmdEl);

    const applyAt = (rect: DOMRect, e: PointerEvent) => {
      const norm = 1 - (2 * (e.clientY - rect.top)) / Math.max(rect.height, 1);
      const notched = Math.round(clamp(norm, -1, 1) * 10) / 10;
      this.onThrottle(notched);
    };
    this.trackEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.trackEl.setPointerCapture(e.pointerId);
      applyAt(this.trackEl.getBoundingClientRect(), e);
    });
    this.trackEl.addEventListener('pointermove', (e) => {
      if (!this.trackEl.hasPointerCapture(e.pointerId)) return;
      applyAt(this.trackEl.getBoundingClientRect(), e);
    });
    const endDrag = (e: PointerEvent) => {
      if (this.trackEl.hasPointerCapture(e.pointerId)) {
        this.trackEl.releasePointerCapture(e.pointerId);
      }
    };
    this.trackEl.addEventListener('pointerup', endDrag);
    this.trackEl.addEventListener('pointercancel', endDrag);

    const ladder = document.createElement('div');
    ladder.className = 'hc-tele-ladder';
    for (const d of QUICK_DETENTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hc-btn hc-detent hc-detent-${d.cls}`;
      btn.textContent = d.label;
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', () => {
        btn.blur();
        this.onThrottle(d.throttle);
      });
      ladder.appendChild(btn);
      this.detentBtns.push({ throttle: d.throttle, btn });
    }

    body.append(this.trackEl, ladder);
    this.element.appendChild(body);

    const foot = document.createElement('div');
    foot.className = 'hc-tele-foot';
    this.orderEl = document.createElement('div');
    this.orderEl.className = 'hc-tele-order';
    this.orderEl.textContent = 'STOP';
    this.rpmEl = document.createElement('div');
    this.rpmEl.className = 'hc-tele-rpm';
    this.rpmEl.textContent = '0 RPM';
    foot.append(this.orderEl, this.rpmEl);
    this.element.appendChild(foot);
  }

  setMaxRpm(maxRpm: number): void {
    this.maxRpm = Math.max(1, maxRpm);
  }

  update(throttleCmd: number, rpm: readonly number[], palette: HelmPalette): void {
    const order = formatTelegraphOrder(throttleCmd);
    const avgRpm = rpm.length > 0 ? rpm.reduce((a, b) => a + b, 0) / rpm.length : 0;
    const fr = clamp(avgRpm / this.maxRpm, -1, 1) * 50;
    this.fillEl.style.top = `${50 - Math.max(0, fr)}%`;
    this.fillEl.style.height = `${Math.abs(fr)}%`;
    const fillColor = avgRpm < -1 ? palette.port : palette.accent;
    if (fillColor !== this.lastFillColor) {
      this.lastFillColor = fillColor;
      this.fillEl.style.background = fillColor;
    }

    const cmdPct = clamp(throttleCmd, -1, 1) * 50;
    this.cmdEl.style.top = `calc(${50 - cmdPct}% - 2px)`;
    this.cmdEl.style.background = palette.bug;

    const roundedCmd = Math.round(clamp(throttleCmd, -1, 1) * 10) / 10;
    if (roundedCmd !== this.lastActiveThrottle) {
      this.lastActiveThrottle = roundedCmd;
      for (const item of this.detentBtns) {
        item.btn.classList.toggle('active', Math.abs(item.throttle - roundedCmd) < 0.01);
      }
    }

    if (order.label !== this.lastOrderText) {
      this.lastOrderText = order.label;
      this.orderEl.textContent = order.label;
    }
    this.orderEl.style.color =
      order.zone === 'astern' ? palette.port : order.zone === 'ahead' ? palette.stbd : palette.text;

    const rpmText =
      rpm.length >= 2
        ? `P ${Math.round(rpm[0] ?? 0)} · S ${Math.round(rpm[1] ?? 0)}`
        : `${Math.round(avgRpm)} RPM`;
    if (rpmText !== this.lastRpmText) {
      this.lastRpmText = rpmText;
      this.rpmEl.textContent = rpmText;
    }
  }
}
