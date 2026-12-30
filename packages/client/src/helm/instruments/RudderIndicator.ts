// High-DPI 2D canvas semi-circular Rudder Angle Indicator (RAI) with interactive drag steering and MID button.

import { clamp } from '@shipsim/sim-core/sim/core/math';
import { DEG, radToDeg } from '@shipsim/sim-core/shared/units';
import type { HelmPalette } from '../helmTheme';

const LOGICAL_W = 164;
const LOGICAL_H = 88;

export class RudderIndicator {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly valEl: HTMLSpanElement;
  private readonly tagEl: HTMLSpanElement;
  private maxRudderRad: number;
  private lastDpr = 0;
  private lastValText = '';
  private lastTagText = '';

  constructor(
    maxRudderRad: number,
    private readonly onRudder: (rad: number) => void,
  ) {
    this.maxRudderRad = Math.max(10 * DEG, maxRudderRad);

    this.element = document.createElement('div');
    this.element.className = 'hc-rai';

    const title = document.createElement('div');
    title.className = 'hc-sec-title';
    title.textContent = 'RUDDER';
    this.element.appendChild(title);

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hc-rai-canvas';
    this.canvas.title = 'Drag to steer rudder (disengages AP)';
    this.element.appendChild(this.canvas);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable for RudderIndicator');
    this.ctx = ctx;

    const foot = document.createElement('div');
    foot.className = 'hc-rai-foot';
    const textWrap = document.createElement('div');
    textWrap.className = 'hc-rai-readout';
    this.valEl = document.createElement('span');
    this.valEl.className = 'hc-rai-val';
    this.valEl.textContent = 'MID 0°';
    this.tagEl = document.createElement('span');
    this.tagEl.className = 'hc-rai-tag';
    this.tagEl.textContent = 'CMD 0°';
    textWrap.append(this.valEl, this.tagEl);

    const midBtn = document.createElement('button');
    midBtn.type = 'button';
    midBtn.className = 'hc-btn hc-btn-mini';
    midBtn.textContent = 'MID';
    midBtn.title = 'Rudder midships (Space)';
    midBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    midBtn.addEventListener('click', () => {
      midBtn.blur();
      this.onRudder(0);
    });

    foot.append(textWrap, midBtn);
    this.element.appendChild(foot);

    this.bindPointerSteering();
    this.ensureSize();
  }

  private bindPointerSteering(): void {
    const steerAt = (rect: DOMRect, e: PointerEvent) => {
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.22;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      let norm: number;
      if (Math.hypot(dx, dy) > 12 && dy > 4) {
        const ang = Math.atan2(dx, dy);
        norm = clamp(ang / Math.max(this.maxRudderRad, 0.35), -1, 1);
      } else {
        norm = clamp((2 * (e.clientX - rect.left)) / Math.max(rect.width, 1) - 1, -1, 1);
      }
      this.onRudder(norm * this.maxRudderRad);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.canvas.setPointerCapture(e.pointerId);
      steerAt(this.canvas.getBoundingClientRect(), e);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.canvas.hasPointerCapture(e.pointerId)) return;
      steerAt(this.canvas.getBoundingClientRect(), e);
    });
    const endDrag = (e: PointerEvent) => {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);
  }

  private ensureSize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (dpr === this.lastDpr) return;
    this.lastDpr = dpr;
    this.canvas.width = Math.round(LOGICAL_W * dpr);
    this.canvas.height = Math.round(LOGICAL_H * dpr);
    this.canvas.style.width = `${LOGICAL_W}px`;
    this.canvas.style.height = `${LOGICAL_H}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setMaxRudder(maxRudderRad: number): void {
    this.maxRudderRad = Math.max(10 * DEG, maxRudderRad);
  }

  update(actualRad: number, cmdRad: number, apEngaged: boolean, palette: HelmPalette): void {
    this.ensureSize();
    const ctx = this.ctx;
    const cx = LOGICAL_W * 0.5;
    const cy = 12;
    const r = 60;
    const maxDeg = Math.round(radToDeg(this.maxRudderRad));
    const maxSweep = 66 * DEG; // visual arc sweep each side from straight down

    const toCanvasAngle = (rudRad: number) => {
      const frac = clamp(rudRad / this.maxRudderRad, -1, 1);
      // straight down is PI/2; starboard (+rud) swings right (smaller canvas angle toward 0)
      return Math.PI * 0.5 - frac * maxSweep;
    };

    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);

    // Port & Starboard colored rim arcs
    const midA = Math.PI * 0.5;
    const portA = midA + maxSweep;
    const stbdA = midA - maxSweep;

    ctx.lineWidth = 4;
    ctx.strokeStyle = palette.port;
    ctx.beginPath();
    ctx.arc(cx, cy, r, midA, portA, false);
    ctx.stroke();

    ctx.strokeStyle = palette.stbd;
    ctx.beginPath();
    ctx.arc(cx, cy, r, stbdA, midA, false);
    ctx.stroke();

    // Ticks every 5 degrees
    const step = 5;
    ctx.font = '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let deg = -maxDeg; deg <= maxDeg; deg += step) {
      if (Math.abs(deg) > maxDeg) continue;
      const a = toCanvasAngle(deg * DEG);
      const isMajor = deg % 10 === 0 || Math.abs(deg) === maxDeg;
      const inner = isMajor ? r - 10 : r - 6;
      const outer = r - 2;
      ctx.strokeStyle = deg === 0 ? palette.text : isMajor ? palette.muted : palette.grid;
      ctx.lineWidth = deg === 0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
      ctx.stroke();

      if (deg === 0 || Math.abs(deg) === 20 || Math.abs(deg) === maxDeg) {
        ctx.fillStyle = deg < 0 ? palette.port : deg > 0 ? palette.stbd : palette.text;
        const lr = r + 10;
        const lbl = deg === 0 ? '0' : String(Math.abs(deg));
        ctx.fillText(lbl, cx + Math.cos(a) * lr, cy + Math.sin(a) * lr);
      }
    }

    // P / S markers
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = palette.port;
    ctx.fillText('P', 12, 26);
    ctx.fillStyle = palette.stbd;
    ctx.fillText('S', LOGICAL_W - 12, 26);

    // Outer-rim command bug
    const cmdA = toCanvasAngle(cmdRad);
    ctx.fillStyle = apEngaged ? palette.accent : palette.bug;
    const bugBaseR = r + 3;
    const tipR = r - 4;
    const tx = cx + Math.cos(cmdA) * tipR;
    const ty = cy + Math.sin(cmdA) * tipR;
    const px = -Math.sin(cmdA);
    const py = Math.cos(cmdA);
    const bx = cx + Math.cos(cmdA) * bugBaseR;
    const by = cy + Math.sin(cmdA) * bugBaseR;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx + px * 4, by + py * 4);
    ctx.lineTo(bx - px * 4, by - py * 4);
    ctx.closePath();
    ctx.fill();

    // Actual rudder pointer needle
    const actA = toCanvasAngle(actualRad);
    ctx.strokeStyle = palette.needle;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(actA) * (r - 6), cy + Math.sin(actA) * (r - 6));
    ctx.stroke();

    // Pivot hub
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.panelBg;
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();

    // Digital readout
    const side = (x: number) => (Math.abs(x) < 0.009 ? 'MID' : x > 0 ? 'STBD' : 'PORT');
    const actDeg = Math.round(Math.abs(radToDeg(actualRad)));
    const cmdDeg = Math.round(Math.abs(radToDeg(cmdRad)));
    const valText = `${side(actualRad)} ${actDeg}°`;
    const tagText = apEngaged ? `AP ${side(cmdRad)} ${cmdDeg}°` : `CMD ${cmdDeg}°`;
    if (valText !== this.lastValText) {
      this.lastValText = valText;
      this.valEl.textContent = valText;
    }
    this.valEl.style.color =
      Math.abs(actualRad) < 0.009 ? palette.text : actualRad > 0 ? palette.stbd : palette.port;
    if (tagText !== this.lastTagText) {
      this.lastTagText = tagText;
      this.tagEl.textContent = tagText;
    }
    this.tagEl.style.color = apEngaged ? palette.accent : palette.muted;
  }
}
