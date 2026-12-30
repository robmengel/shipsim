// Depth-Sounder Echogram & Shoal Alarm instrument: scrolling seabed history, ahead-of-bow
// bathymetry forecast, static draft / dynamic squat keel / UKC alarm floor, and range/alarm controls.

import type { ShoalAlarmState, SounderSnapshot } from '@shipsim/sim-core/sim/nav/DepthSounderModel';
import { FOOT, mToFt } from '@shipsim/sim-core/shared/units';
import type { HelmPalette } from '../helmTheme';

export interface DepthSounderCallbacks {
  onCycleRange: () => void;
  onStepThreshold: (dir: -1 | 1) => void;
  onAckAlarm: () => void;
  onClearTrace: () => void;
}

const CHART_HEIGHT_CSS = 178;

function makeBtn(
  label: string,
  cls: string,
  title: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.title = title;
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', () => {
    b.blur();
    onClick();
  });
  return b;
}

export class DepthSounder {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly depthValEl: HTMLDivElement;
  private readonly depthUnitEl: HTMLSpanElement;
  private readonly ukcValEl: HTMLSpanElement;
  private readonly draftValEl: HTMLSpanElement;
  private readonly squatValEl: HTMLSpanElement;
  private readonly aheadValEl: HTMLSpanElement;
  private readonly rangeBtn: HTMLButtonElement;
  private readonly almValEl: HTMLSpanElement;
  private readonly ackBtn: HTMLButtonElement;

  private lastW = 0;
  private lastH = 0;
  private lastDepthTxt = '';
  private lastUnitTxt = '';
  private lastUkcTxt = '';
  private lastUkcCls = '';
  private lastDraftTxt = '';
  private lastSquatTxt = '';
  private lastAheadTxt = '';
  private lastRangeTxt = '';
  private lastAlmTxt = '';
  private lastAckDisabled: boolean | null = null;
  private lastAckPulse: boolean | null = null;

  constructor(private readonly cb: DepthSounderCallbacks) {
    this.element = document.createElement('div');
    this.element.className = 'hc-sounder';

    const chartWrap = document.createElement('div');
    chartWrap.className = 'hc-snd-chart-wrap';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'hc-snd-canvas';
    this.canvas.style.height = `${CHART_HEIGHT_CSS}px`;
    this.ctx = this.canvas.getContext('2d');
    chartWrap.appendChild(this.canvas);

    const side = document.createElement('div');
    side.className = 'hc-snd-side';

    const bigCard = document.createElement('div');
    bigCard.className = 'hc-snd-bigcard';
    const bigLbl = document.createElement('div');
    bigLbl.className = 'hc-snd-lbl';
    bigLbl.textContent = 'DEPTH SOUNDER';
    const bigRow = document.createElement('div');
    bigRow.className = 'hc-snd-bigrow';
    this.depthValEl = document.createElement('div');
    this.depthValEl.className = 'hc-snd-big';
    this.depthValEl.textContent = '--';
    this.depthUnitEl = document.createElement('span');
    this.depthUnitEl.className = 'hc-snd-unit';
    this.depthUnitEl.textContent = 'ft LWD';
    bigRow.append(this.depthValEl, this.depthUnitEl);
    bigCard.append(bigLbl, bigRow);

    const stats = document.createElement('div');
    stats.className = 'hc-snd-stats';
    const addRow = (label: string): HTMLSpanElement => {
      const r = document.createElement('div');
      r.className = 'hc-snd-row';
      const l = document.createElement('span');
      l.textContent = label;
      const v = document.createElement('b');
      v.textContent = '--';
      r.append(l, v);
      stats.appendChild(r);
      return v;
    };
    this.ukcValEl = addRow('UKC');
    this.draftValEl = addRow('DRAFT');
    this.squatValEl = addRow('SQUAT');
    this.aheadValEl = addRow('AHEAD MIN');

    this.rangeBtn = makeBtn(
      'RNG: AUTO (60ft)',
      'hc-btn hc-btn-mini hc-snd-rng',
      'Cycle echogram depth scale (Auto / 30 / 60 / 120 / 300 ft)',
      () => this.cb.onCycleRange(),
    );

    const almRow = document.createElement('div');
    almRow.className = 'hc-snd-ctrl-row';
    const almLbl = document.createElement('span');
    almLbl.className = 'hc-snd-ctrl-lbl';
    almLbl.textContent = 'ALM';
    const almDec = makeBtn('−', 'hc-btn hc-btn-mini', 'Decrease UKC shoal alarm floor', () =>
      this.cb.onStepThreshold(-1),
    );
    this.almValEl = document.createElement('span');
    this.almValEl.className = 'hc-snd-alm-val';
    this.almValEl.textContent = '3ft';
    const almInc = makeBtn('+', 'hc-btn hc-btn-mini', 'Increase UKC shoal alarm floor', () =>
      this.cb.onStepThreshold(1),
    );
    almRow.append(almLbl, almDec, this.almValEl, almInc);

    const actRow = document.createElement('div');
    actRow.className = 'hc-snd-act-row';
    this.ackBtn = makeBtn('ACK', 'hc-btn hc-btn-mini', 'Silence active shoal alarm', () =>
      this.cb.onAckAlarm(),
    );
    this.ackBtn.disabled = true;
    const clrBtn = makeBtn('CLR', 'hc-btn hc-btn-mini', 'Clear echogram trace history', () =>
      this.cb.onClearTrace(),
    );
    actRow.append(this.ackBtn, clrBtn);

    side.append(bigCard, stats, this.rangeBtn, almRow, actRow);
    this.element.append(chartWrap, side);
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  update(snap: SounderSnapshot, waterLevelM: number, palette: HelmPalette): void {
    this.syncReadouts(snap, waterLevelM, palette);
    this.renderChart(snap, palette);
  }

  private syncReadouts(snap: SounderSnapshot, waterLevelM: number, palette: HelmPalette): void {
    const depthTxt = snap.currentDepthM === null ? '--' : mToFt(snap.currentDepthM).toFixed(1);
    if (depthTxt !== this.lastDepthTxt) {
      this.lastDepthTxt = depthTxt;
      this.depthValEl.textContent = depthTxt;
    }

    const wlFt = waterLevelM / FOOT;
    const unitTxt =
      Math.abs(wlFt) < 0.05 ? 'ft LWD' : `ft ${wlFt >= 0 ? '+' : ''}${wlFt.toFixed(1)}`;
    if (unitTxt !== this.lastUnitTxt) {
      this.lastUnitTxt = unitTxt;
      this.depthUnitEl.textContent = unitTxt;
    }

    let ukcTxt = '--';
    let ukcCls = '';
    if (snap.isGrounded) {
      ukcTxt = snap.ukcM !== null ? `${mToFt(snap.ukcM).toFixed(1)}ft AGROUND` : 'AGROUND';
      ukcCls = 'bad';
    } else if (snap.ukcM !== null) {
      ukcTxt = `${mToFt(snap.ukcM).toFixed(1)} ft`;
      if (snap.alarmState === 'alarm') ukcCls = 'bad';
      else if (snap.alarmState === 'caution') ukcCls = 'warn';
    }
    if (ukcTxt !== this.lastUkcTxt) {
      this.lastUkcTxt = ukcTxt;
      this.ukcValEl.textContent = ukcTxt;
    }
    if (ukcCls !== this.lastUkcCls) {
      this.lastUkcCls = ukcCls;
      this.ukcValEl.className = ukcCls;
    }
    this.depthValEl.style.color =
      snap.alarmState === 'alarm' || snap.alarmState === 'grounded'
        ? palette.danger
        : snap.alarmState === 'caution'
          ? palette.warn
          : palette.text;

    const draftTxt = `${mToFt(snap.draftM).toFixed(1)} ft`;
    if (draftTxt !== this.lastDraftTxt) {
      this.lastDraftTxt = draftTxt;
      this.draftValEl.textContent = draftTxt;
    }

    const squatTxt = `${mToFt(snap.squatM).toFixed(1)} ft`;
    if (squatTxt !== this.lastSquatTxt) {
      this.lastSquatTxt = squatTxt;
      this.squatValEl.textContent = squatTxt;
    }

    const aheadTxt = snap.minAheadDepthM === null ? '--' : `${mToFt(snap.minAheadDepthM).toFixed(1)} ft`;
    if (aheadTxt !== this.lastAheadTxt) {
      this.lastAheadTxt = aheadTxt;
      this.aheadValEl.textContent = aheadTxt;
    }
    const aheadDanger =
      snap.minAheadDepthM !== null && snap.minAheadDepthM - snap.keelM <= snap.alarmThresholdFt * FOOT;
    this.aheadValEl.className = aheadDanger ? 'warn' : '';

    const rangeTxt =
      snap.rangeMode === 'auto'
        ? `RNG: AUTO (${snap.resolvedScaleFt}ft)`
        : `RNG: ${snap.resolvedScaleFt}ft`;
    if (rangeTxt !== this.lastRangeTxt) {
      this.lastRangeTxt = rangeTxt;
      this.rangeBtn.textContent = rangeTxt;
    }

    const almTxt = `${snap.alarmThresholdFt.toFixed(0)}ft`;
    if (almTxt !== this.lastAlmTxt) {
      this.lastAlmTxt = almTxt;
      this.almValEl.textContent = almTxt;
    }

    const ackDisabled = !snap.unackedAlarm;
    if (ackDisabled !== this.lastAckDisabled) {
      this.lastAckDisabled = ackDisabled;
      this.ackBtn.disabled = ackDisabled;
    }
    if (snap.unackedAlarm !== this.lastAckPulse) {
      this.lastAckPulse = snap.unackedAlarm;
      this.ackBtn.classList.toggle('danger-pulse', snap.unackedAlarm);
    }
  }

  private renderChart(snap: SounderSnapshot, palette: HelmPalette): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(220, Math.round(rect.width || 380));
    const cssH = CHART_HEIGHT_CSS;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pxW = Math.round(cssW * dpr);
    const pxH = Math.round(cssH * dpr);
    if (pxW !== this.lastW || pxH !== this.lastH) {
      this.lastW = pxW;
      this.lastH = pxH;
      this.canvas.width = pxW;
      this.canvas.height = pxH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padLeft = 32;
    const padRight = 8;
    const padTop = 18;
    const padBottom = 18;
    const plotW = Math.max(100, cssW - padLeft - padRight);
    const plotH = Math.max(60, cssH - padTop - padBottom);
    const plotBottom = padTop + plotH;
    const splitX = Math.round(padLeft + plotW * 0.78);
    const histW = splitX - padLeft;
    const fwdW = padLeft + plotW - splitX;
    const scaleFt = snap.resolvedScaleFt;

    const yForFt = (ft: number): number => {
      const norm = Math.max(0, Math.min(1, ft / scaleFt));
      return padTop + norm * plotH;
    };

    const night = palette.isNight;
    const bgGrad = ctx.createLinearGradient(0, padTop, 0, plotBottom);
    if (night) {
      bgGrad.addColorStop(0, '#1a0608');
      bgGrad.addColorStop(1, '#090203');
    } else {
      bgGrad.addColorStop(0, '#091f31');
      bgGrad.addColorStop(1, '#040c14');
    }
    ctx.fillStyle = night ? '#120406' : '#06131f';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Subtle tint for ahead-of-bow forecast column
    ctx.fillStyle = night ? 'rgba(255,112,72,0.06)' : 'rgba(63,167,224,0.07)';
    ctx.fillRect(splitX, padTop, fwdW, plotH);

    // Depth gridlines & labels
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const ft = Math.round(scaleFt * frac);
      const y = Math.round(padTop + frac * plotH) + 0.5;
      ctx.strokeStyle = night ? 'rgba(210,88,68,0.2)' : 'rgba(130,190,225,0.18)';
      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.stroke();

      ctx.fillStyle = palette.muted;
      ctx.fillText(i === 4 ? `${ft}ft` : `${ft}`, padLeft - 4, y);
    }

    const threshM = snap.alarmThresholdFt * FOOT;
    const toneColor = (state: ShoalAlarmState | 'safe' | 'caution' | 'danger'): string => {
      if (state === 'danger' || state === 'alarm' || state === 'grounded') {
        return night ? '#ff4a3d' : '#ff5d55';
      }
      if (state === 'caution') {
        return night ? '#ffb35c' : '#ffd257';
      }
      return night ? '#e86f50' : '#33e6be';
    };

    // Scrolling seabed history
    const windowSimS = Math.max(10, snap.maxSamples * snap.sampleIntervalSimS);
    const samples = snap.samples;
    if (samples.length > 0) {
      const latestSimTime = samples[samples.length - 1]!.simTime;
      const xForTime = (t: number): number => {
        const age = Math.max(0, latestSimTime - t);
        return splitX - (age / windowSimS) * histW;
      };

      // Build contiguous non-null segments for acoustic sub-bottom fill + color-coded trace
      type Pt = { x: number; y: number; rawFt: number; color: string };
      const segments: Pt[][] = [];
      let cur: Pt[] = [];
      for (const s of samples) {
        const x = xForTime(s.simTime);
        if (x < padLeft - 2 || s.depthM === null) {
          if (cur.length > 0) {
            segments.push(cur);
            cur = [];
          }
          continue;
        }
        const rawFt = mToFt(s.depthM);
        const y = yForFt(rawFt);
        const ukc = s.ukcM;
        const level: 'safe' | 'caution' | 'danger' =
          s.isGrounded || (ukc !== null && ukc <= threshM)
            ? 'danger'
            : ukc !== null && ukc <= threshM * 1.75
              ? 'caution'
              : 'safe';
        cur.push({ x: Math.max(padLeft, x), y, rawFt, color: toneColor(level) });
      }
      if (cur.length > 0) segments.push(cur);

      const fillGrad = ctx.createLinearGradient(0, padTop, 0, plotBottom);
      if (night) {
        fillGrad.addColorStop(0, 'rgba(180,58,40,0.45)');
        fillGrad.addColorStop(1, 'rgba(84,18,16,0.75)');
      } else {
        fillGrad.addColorStop(0, 'rgba(28,118,114,0.42)');
        fillGrad.addColorStop(0.55, 'rgba(72,62,38,0.62)');
        fillGrad.addColorStop(1, 'rgba(30,22,14,0.88)');
      }

      for (const seg of segments) {
        if (seg.length === 1) {
          const p = seg[0]!;
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.fillStyle = fillGrad;
        ctx.beginPath();
        ctx.moveTo(seg[0]!.x, plotBottom);
        for (const p of seg) ctx.lineTo(p.x, p.y);
        ctx.lineTo(seg[seg.length - 1]!.x, plotBottom);
        ctx.closePath();
        ctx.fill();

        // Subtle thick echo glow underneath seabed surface
        ctx.lineWidth = 4;
        ctx.strokeStyle = night ? 'rgba(232,102,72,0.22)' : 'rgba(51,230,190,0.18)';
        ctx.beginPath();
        ctx.moveTo(seg[0]!.x, seg[0]!.y + 2);
        for (let i = 1; i < seg.length; i++) ctx.lineTo(seg[i]!.x, seg[i]!.y + 2);
        ctx.stroke();

        // Color-coded seabed line segments
        ctx.lineWidth = 2;
        for (let i = 1; i < seg.length; i++) {
          const a = seg[i - 1]!;
          const b = seg[i]!;
          ctx.strokeStyle = b.color;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Clipped-depth triangles along plot bottom
      ctx.fillStyle = palette.muted;
      for (const s of samples) {
        if (s.depthM === null) continue;
        if (mToFt(s.depthM) > scaleFt) {
          const x = xForTime(s.simTime);
          if (x >= padLeft && x <= splitX) {
            ctx.fillRect(x - 1, plotBottom - 3, 2, 3);
          }
        }
      }

      // Historical dynamic keel line (shows squat dip over time)
      ctx.save();
      ctx.strokeStyle = night ? 'rgba(255,190,122,0.85)' : 'rgba(232,245,255,0.88)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      for (const s of samples) {
        const x = xForTime(s.simTime);
        if (x < padLeft - 2) continue;
        const y = yForFt(mToFt(s.draftM + s.squatM));
        if (!started) {
          ctx.moveTo(Math.max(padLeft, x), y);
          started = true;
        } else {
          ctx.lineTo(Math.max(padLeft, x), y);
        }
      }
      if (started) ctx.stroke();
      ctx.restore();
    }

    // Reference horizontal lines: Static Draft, Current Keel, UKC Alarm Floor
    const draftY = yForFt(mToFt(snap.draftM));
    const keelFt = mToFt(snap.keelM);
    const keelY = yForFt(keelFt);
    const floorY = yForFt(keelFt + snap.alarmThresholdFt);

    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = night ? 'rgba(232,126,96,0.58)' : 'rgba(116,196,242,0.58)';
    ctx.beginPath();
    ctx.moveTo(padLeft, draftY);
    ctx.lineTo(padLeft + plotW, draftY);
    ctx.stroke();

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = night ? 'rgba(255,82,68,0.8)' : 'rgba(255,98,90,0.82)';
    ctx.beginPath();
    ctx.moveTo(padLeft, floorY);
    ctx.lineTo(padLeft + plotW, floorY);
    ctx.stroke();
    ctx.restore();

    // Forecast keel continuation
    ctx.strokeStyle = night ? 'rgba(255,190,122,0.7)' : 'rgba(232,245,255,0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(splitX, keelY);
    ctx.lineTo(padLeft + plotW, keelY);
    ctx.stroke();

    // Forward-looking seabed forecast curve
    const fwd = snap.forwardProfile;
    if (fwd.length > 0) {
      const maxAheadM = Math.max(1, fwd[fwd.length - 1]!.distAheadM);
      const pts: { x: number; y: number; color: string }[] = [];
      if (snap.currentDepthM !== null) {
        pts.push({
          x: splitX,
          y: yForFt(mToFt(snap.currentDepthM)),
          color: toneColor(snap.alarmState),
        });
      }
      for (const p of fwd) {
        if (p.depthM === null) continue;
        const x = splitX + (p.distAheadM / maxAheadM) * fwdW;
        const y = yForFt(mToFt(p.depthM));
        const aheadUkc = p.depthM - snap.keelM;
        const state: 'safe' | 'caution' | 'danger' =
          aheadUkc <= 0 ? 'danger' : aheadUkc <= threshM ? 'caution' : 'safe';
        pts.push({ x, y, color: toneColor(state) });
      }
      if (pts.length >= 2) {
        ctx.fillStyle = night ? 'rgba(180,58,40,0.28)' : 'rgba(42,126,140,0.26)';
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, plotBottom);
        for (const p of pts) ctx.lineTo(p.x, p.y);
        ctx.lineTo(pts[pts.length - 1]!.x, plotBottom);
        ctx.closePath();
        ctx.fill();

        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.lineWidth = 1.8;
        for (let i = 1; i < pts.length; i++) {
          ctx.strokeStyle = pts[i]!.color;
          ctx.beginPath();
          ctx.moveTo(pts[i - 1]!.x, pts[i - 1]!.y);
          ctx.lineTo(pts[i]!.x, pts[i]!.y);
          ctx.stroke();
        }
        ctx.restore();
      }
      for (let i = 1; i < pts.length; i++) {
        ctx.fillStyle = pts[i]!.color;
        ctx.beginPath();
        ctx.arc(pts[i]!.x, pts[i]!.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(`+${Math.round(maxAheadM)}m`, padLeft + plotW - 2, plotBottom + 3);
    } else {
      ctx.fillStyle = palette.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('NO DATA', splitX + fwdW * 0.5, padTop + plotH * 0.5);
    }

    // BOW / NOW vertical divider + hull bow glyph
    ctx.strokeStyle = night ? 'rgba(255,148,112,0.58)' : 'rgba(170,224,255,0.58)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(splitX + 0.5, padTop);
    ctx.lineTo(splitX + 0.5, plotBottom);
    ctx.stroke();

    ctx.fillStyle = night ? '#ffb38a' : '#d8f1ff';
    ctx.beginPath();
    ctx.moveTo(splitX - 5, padTop + 1);
    ctx.lineTo(splitX + 5, padTop + 1);
    ctx.lineTo(splitX, padTop + 7);
    ctx.closePath();
    ctx.fill();

    // Header and footer labels
    ctx.fillStyle = palette.muted;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText('HISTORY', padLeft + 2, padTop - 4);
    ctx.textAlign = 'center';
    ctx.fillText('BOW', splitX, padTop - 4);
    ctx.textAlign = 'right';
    ctx.fillText('AHEAD', padLeft + plotW, padTop - 4);

    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const mins = Math.max(1, Math.round(windowSimS / 60));
    ctx.fillText(`${mins}m HIST`, padLeft + 2, plotBottom + 3);

    // Compact legend for dashed lines
    ctx.fillStyle = night ? 'rgba(232,126,96,0.75)' : 'rgba(116,196,242,0.8)';
    ctx.fillText('DRF', padLeft + 58, plotBottom + 3);
    ctx.fillStyle = night ? 'rgba(255,190,122,0.88)' : 'rgba(232,245,255,0.88)';
    ctx.fillText('KEEL', padLeft + 84, plotBottom + 3);
    ctx.fillStyle = night ? 'rgba(255,82,68,0.9)' : 'rgba(255,98,90,0.9)';
    ctx.fillText('ALM', padLeft + 116, plotBottom + 3);

    // Plot border
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1;
    ctx.strokeRect(padLeft + 0.5, padTop + 0.5, plotW - 1, plotH - 1);
  }
}
