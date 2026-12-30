// High-DPI 2D canvas gyrocompass repeater tape with COG caret, AP heading bug, and ROT indicator.

import type { AutopilotSnapshot } from '@shipsim/sim-core/sim/nav/Autopilot';
import { clamp, wrap2Pi, wrapPi } from '@shipsim/sim-core/sim/core/math';
import { DEG, radToDeg } from '@shipsim/sim-core/shared/units';
import type { HelmPalette } from '../helmTheme';

const HALF_SPAN_DEG = 55;
const LOGICAL_HEIGHT = 60;
const CARDINALS: Readonly<Record<number, string>> = {
  0: 'N',
  45: 'NE',
  90: 'E',
  135: 'SE',
  180: 'S',
  225: 'SW',
  270: 'W',
  315: 'NW',
};

export interface GyroTapeInput {
  headingRad: number;
  cogRad: number;
  sogMs: number;
  yawRateRadS: number;
  apSnap: AutopilotSnapshot;
  palette: HelmPalette;
}

export class GyroTape {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private lastW = 0;
  private lastH = 0;
  private lastDpr = 0;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'hc-gyro-wrap';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hc-gyro-canvas';
    this.element.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable for GyroTape');
    this.ctx = ctx;
  }

  private ensureSize(): { w: number; h: number } {
    const cssW = Math.max(200, Math.round(this.canvas.clientWidth || this.element.clientWidth || 320));
    const cssH = LOGICAL_HEIGHT;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cssW !== this.lastW || cssH !== this.lastH || dpr !== this.lastDpr) {
      this.lastW = cssW;
      this.lastH = cssH;
      this.lastDpr = dpr;
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { w: cssW, h: cssH };
  }

  update(params: GyroTapeInput): void {
    const { w, h } = this.ensureSize();
    const ctx = this.ctx;
    const pal = params.palette;
    const hdgDeg = ((radToDeg(wrap2Pi(params.headingRad)) % 360) + 360) % 360;
    const pxPerDeg = w / (HALF_SPAN_DEG * 2);
    const midX = w * 0.5;
    const tapeTop = 14;
    const tapeBottom = 40;

    ctx.clearRect(0, 0, w, h);

    // Subtle backing
    ctx.fillStyle = pal.panelBg;
    ctx.fillRect(0, 0, w, h);

    // Horizon rule for ticks
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, tapeTop);
    ctx.lineTo(w, tapeTop);
    ctx.moveTo(0, tapeBottom);
    ctx.lineTo(w, tapeBottom);
    ctx.stroke();

    // Degree ticks & labels
    const startDeg = Math.floor((hdgDeg - HALF_SPAN_DEG) / 5) * 5;
    const endDeg = Math.ceil((hdgDeg + HALF_SPAN_DEG) / 5) * 5;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let raw = startDeg; raw <= endDeg; raw += 5) {
      const diff = raw - hdgDeg;
      const x = midX + diff * pxPerDeg;
      if (x < -10 || x > w + 10) continue;
      const norm = ((raw % 360) + 360) % 360;
      const isMajor = norm % 10 === 0;
      const isCardinal = CARDINALS[norm] !== undefined;

      ctx.strokeStyle = isCardinal ? pal.text : isMajor ? pal.muted : pal.grid;
      ctx.lineWidth = isMajor ? 1.25 : 1;
      ctx.beginPath();
      ctx.moveTo(x, tapeTop);
      ctx.lineTo(x, tapeTop + (isMajor ? 8 : 4.5));
      ctx.stroke();

      if (isCardinal) {
        ctx.fillStyle = pal.text;
        ctx.fillText(CARDINALS[norm]!, x, tapeTop + 17.5);
      } else if (norm % 30 === 0) {
        ctx.fillStyle = pal.muted;
        ctx.fillText(String(norm).padStart(3, '0'), x, tapeTop + 17.5);
      }
    }

    // Autopilot heading bug (twin-prong marker)
    const apEngaged = params.apSnap.mode !== 'stby';
    const apErrDeg = radToDeg(wrapPi(params.apSnap.targetHeadingRad - params.headingRad));
    const bugColor = apEngaged ? pal.bug : pal.muted;
    ctx.globalAlpha = apEngaged ? 1 : 0.45;
    if (Math.abs(apErrDeg) <= 52) {
      const bx = midX + apErrDeg * pxPerDeg;
      ctx.fillStyle = bugColor;
      ctx.beginPath();
      ctx.moveTo(bx - 7, tapeTop - 1);
      ctx.lineTo(bx - 2, tapeTop - 1);
      ctx.lineTo(bx - 2, tapeTop + 6);
      ctx.lineTo(bx - 7, tapeTop + 2);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(bx + 7, tapeTop - 1);
      ctx.lineTo(bx + 2, tapeTop - 1);
      ctx.lineTo(bx + 2, tapeTop + 6);
      ctx.lineTo(bx + 7, tapeTop + 2);
      ctx.closePath();
      ctx.fill();
    } else {
      const right = apErrDeg > 0;
      const ex = right ? w - 8 : 8;
      ctx.fillStyle = bugColor;
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = right ? 'right' : 'left';
      ctx.fillText(right ? '▶' : '◀', ex + (right ? 4 : -4), tapeTop + 6);
      ctx.textAlign = 'center';
    }
    ctx.globalAlpha = 1;

    // COG caret when underway
    if (params.sogMs >= 0.3) {
      const cogErrDeg = radToDeg(wrapPi(params.cogRad - params.headingRad));
      if (Math.abs(cogErrDeg) <= HALF_SPAN_DEG - 2) {
        const cx = midX + cogErrDeg * pxPerDeg;
        ctx.fillStyle = pal.accent;
        ctx.beginPath();
        ctx.moveTo(cx, tapeBottom - 6);
        ctx.lineTo(cx - 4, tapeBottom + 1);
        ctx.lineTo(cx + 4, tapeBottom + 1);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Center lubber triangle + HDG readout box
    const hdgStr = `HDG ${String(Math.round(hdgDeg) % 360).padStart(3, '0')}°`;
    ctx.fillStyle = pal.bg;
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 1;
    const boxW = 68;
    ctx.fillRect(midX - boxW * 0.5, 1, boxW, 13);
    ctx.strokeRect(midX - boxW * 0.5, 1, boxW, 13);
    ctx.fillStyle = pal.text;
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(hdgStr, midX, 7.5);

    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.moveTo(midX - 4, tapeTop);
    ctx.lineTo(midX + 4, tapeTop);
    ctx.lineTo(midX, tapeTop + 5);
    ctx.closePath();
    ctx.fill();

    // Bottom ROT bar (-60..+60 deg/min)
    const rotDegMin = radToDeg(params.yawRateRadS) * 60;
    const barLeft = 10;
    const barW = w - 20;
    const barMid = barLeft + barW * 0.5;
    const barY = 46;
    const barH = 4;
    ctx.fillStyle = pal.grid;
    ctx.fillRect(barLeft, barY, barW, barH);
    const frac = clamp(rotDegMin / 60, -1, 1);
    if (Math.abs(frac) > 0.01) {
      ctx.fillStyle = frac > 0 ? pal.stbd : pal.port;
      const fillW = Math.abs(frac) * (barW * 0.5);
      ctx.fillRect(frac > 0 ? barMid : barMid - fillW, barY, fillW, barH);
    }
    ctx.fillStyle = pal.text;
    ctx.fillRect(barMid - 0.5, barY - 1.5, 1, barH + 3);

    // Compact ROT readout along bottom-right
    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = pal.muted;
    ctx.textAlign = 'left';
    ctx.fillText('P 60', barLeft, 55.5);
    ctx.textAlign = 'center';
    const rotTag =
      Math.abs(rotDegMin) < 0.5
        ? 'ROT 0°/m'
        : `ROT ${rotDegMin > 0 ? 'STBD' : 'PORT'} ${Math.abs(rotDegMin).toFixed(0)}°/m`;
    ctx.fillStyle = Math.abs(rotDegMin) < 0.5 ? pal.muted : rotDegMin > 0 ? pal.stbd : pal.port;
    ctx.fillText(rotTag, midX, 55.5);
    ctx.textAlign = 'right';
    ctx.fillStyle = pal.muted;
    ctx.fillText('60 S', barLeft + barW, 55.5);

    // Subtle edge mask for smooth scrolling feel
    const fadeW = 14;
    const leftGrad = ctx.createLinearGradient(0, 0, fadeW, 0);
    leftGrad.addColorStop(0, pal.panelBg);
    leftGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, tapeTop, fadeW, tapeBottom - tapeTop);

    const rightGrad = ctx.createLinearGradient(w - fadeW, 0, w, 0);
    rightGrad.addColorStop(0, 'rgba(0,0,0,0)');
    rightGrad.addColorStop(1, pal.panelBg);
    ctx.fillStyle = rightGrad;
    ctx.fillRect(w - fadeW, tapeTop, fadeW, tapeBottom - tapeTop);

    // Keep unused import check clean (DEG not needed but ensures consistency)
    void DEG;
  }
}
