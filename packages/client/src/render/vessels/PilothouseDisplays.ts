// Offscreen CanvasTexture suite for diegetic 3D pilothouse MFD instruments, gyrocompass card,
// overhead rudder angle repeater, bridge-wing pelorus stands, and windshield weather/wiper glass.
// Gracefully degrades to null textures when running without a DOM (e.g. headless Node tests).

import * as THREE from 'three';
import type { ArpaEvaluationResult } from '@shipsim/sim-core/sim/nav/Arpa';
import type { AutopilotSnapshot } from '@shipsim/sim-core/sim/nav/Autopilot';
import type { SounderSnapshot } from '@shipsim/sim-core/sim/nav/DepthSounderModel';
import { formatEtaShort, type RouteGuidanceSnapshot } from '@shipsim/sim-core/sim/nav/RoutePlanner';
import { VHF_CHANNEL_META, type VhfSnapshot } from '@shipsim/sim-core/sim/nav/VhfRadioModel';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { clamp } from '@shipsim/sim-core/sim/core/math';
import { mToFt, msToKn, radToDeg } from '@shipsim/sim-core/shared/units';
import type { WindshieldWeatherState } from './pilothouseWeather';

export interface PilothouseDisplaySources {
  radarCanvas?: HTMLCanvasElement | null;
  sounderCanvas?: HTMLCanvasElement | null;
  chartCanvas?: HTMLCanvasElement | null;
}

export interface PilothouseDisplayInput {
  world: WorldSnapshot | null;
  player: VesselSnapshot | undefined;
  apSnap: AutopilotSnapshot;
  routeSnap: RouteGuidanceSnapshot;
  arpaResult: ArpaEvaluationResult;
  sounderSnap: SounderSnapshot;
  vhfSnap: VhfSnapshot;
  weather: WindshieldWeatherState;
  nightFactor: number;
  maxRudderRad: number;
  useSpinScreen: boolean;
  sources?: PilothouseDisplaySources;
  nowMs: number;
}

interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
}

interface DropSeed {
  x: number;
  y: number;
  r: number;
  streak: number;
  phase: number;
  speed: number;
}

function createSurface(w: number, h: number): Surface | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return { canvas, ctx, tex };
}

function fmtDeg3(deg: number): string {
  return `${String(Math.round(((deg % 360) + 360) % 360) % 360).padStart(3, '0')}°`;
}

function clipText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, Math.max(1, maxChars - 1))}…`;
}

function makeDropSeeds(count: number): DropSeed[] {
  let seed = 48271;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const out: DropSeed[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      x: next(),
      y: next(),
      r: 1.1 + next() * 3.1,
      streak: 4 + next() * 16,
      phase: next(),
      speed: 0.14 + next() * 0.42,
    });
  }
  return out;
}

export class PilothouseDisplays {
  readonly mfdRadarTex: THREE.CanvasTexture | null;
  readonly mfdSounderTex: THREE.CanvasTexture | null;
  readonly mfdEcdisTex: THREE.CanvasTexture | null;
  readonly mfdVhfTex: THREE.CanvasTexture | null;
  readonly gyroTex: THREE.CanvasTexture | null;
  readonly rudderTex: THREE.CanvasTexture | null;
  readonly wingRepeaterTex: THREE.CanvasTexture | null;
  readonly weatherTex: THREE.CanvasTexture | null;

  private readonly radarSurf: Surface | null;
  private readonly sounderSurf: Surface | null;
  private readonly ecdisSurf: Surface | null;
  private readonly vhfSurf: Surface | null;
  private readonly gyroSurf: Surface | null;
  private readonly rudderSurf: Surface | null;
  private readonly wingSurf: Surface | null;
  private readonly weatherSurf: Surface | null;

  private readonly drops: DropSeed[] = makeDropSeeds(96);
  private lastMfdDrawMs = -Infinity;
  private lastWeatherDrawMs = -Infinity;
  private hadDroplets = false;

  constructor() {
    this.radarSurf = createSurface(256, 256);
    this.sounderSurf = createSurface(256, 192);
    this.ecdisSurf = createSurface(224, 192);
    this.vhfSurf = createSurface(256, 112);
    this.gyroSurf = createSurface(192, 192);
    this.rudderSurf = createSurface(256, 96);
    this.wingSurf = createSurface(192, 192);
    this.weatherSurf = createSurface(256, 128);

    this.mfdRadarTex = this.radarSurf?.tex ?? null;
    this.mfdSounderTex = this.sounderSurf?.tex ?? null;
    this.mfdEcdisTex = this.ecdisSurf?.tex ?? null;
    this.mfdVhfTex = this.vhfSurf?.tex ?? null;
    this.gyroTex = this.gyroSurf?.tex ?? null;
    this.rudderTex = this.rudderSurf?.tex ?? null;
    this.wingRepeaterTex = this.wingSurf?.tex ?? null;
    this.weatherTex = this.weatherSurf?.tex ?? null;
  }

  update(input: PilothouseDisplayInput): void {
    const isNight = input.nightFactor >= 0.45;
    if (input.nowMs - this.lastMfdDrawMs >= 85) {
      this.lastMfdDrawMs = input.nowMs;
      this.drawRadar(input, isNight);
      this.drawSounder(input, isNight);
      this.drawEcdis(input, isNight);
      this.drawVhf(input, isNight);
      this.drawGyro(input, isNight);
      this.drawRudder(input, isNight);
      this.drawWingRepeater(input, isNight);
    }

    const wet = input.weather.wetness > 0.01;
    if ((wet || this.hadDroplets) && input.nowMs - this.lastWeatherDrawMs >= 50) {
      this.lastWeatherDrawMs = input.nowMs;
      this.drawWeather(input, isNight);
      this.hadDroplets = wet;
    }
  }

  private drawRadar(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.radarSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const bg = isNight ? '#120504' : '#05140d';
    const fg = isNight ? '#ff9452' : '#45f288';
    const dim = isNight ? 'rgba(255,148,82,0.28)' : 'rgba(69,242,136,0.24)';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const src = input.sources?.radarCanvas;
    const padTop = 22;
    const padBot = 24;
    const boxSize = Math.min(w - 16, h - padTop - padBot);
    const ox = (w - boxSize) * 0.5;
    const oy = padTop + (h - padTop - padBot - boxSize) * 0.5;

    if (src && src.width > 0 && src.height > 0) {
      try {
        ctx.drawImage(src, ox, oy, boxSize, boxSize);
      } catch {
        this.drawRadarFallback(ctx, w * 0.5, oy + boxSize * 0.5, boxSize * 0.46, input, fg, dim);
      }
    } else {
      this.drawRadarFallback(ctx, w * 0.5, oy + boxSize * 0.5, boxSize * 0.46, input, fg, dim);
    }

    // Header
    ctx.fillStyle = isNight ? 'rgba(32,10,8,0.92)' : 'rgba(6,22,16,0.9)';
    ctx.fillRect(0, 0, w, padTop);
    ctx.fillStyle = fg;
    ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('RADAR / ARPA', 8, padTop * 0.5);
    ctx.textAlign = 'right';
    const critCount = input.arpaResult.dangerCount;
    ctx.fillStyle = critCount > 0 ? '#ff5d55' : fg;
    ctx.fillText(critCount > 0 ? `DANGER ${critCount}` : `TGT ${input.arpaResult.targets.length}`, w - 8, padTop * 0.5);

    // Footer CPA / TCPA strip
    ctx.fillStyle = isNight ? 'rgba(32,10,8,0.92)' : 'rgba(6,22,16,0.9)';
    ctx.fillRect(0, h - padBot, w, padBot);
    const crit =
      (input.arpaResult.mostCriticalId
        ? input.arpaResult.targets.find((t) => t.id === input.arpaResult.mostCriticalId)
        : undefined) ?? input.arpaResult.targets[0];
    ctx.textAlign = 'left';
    ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
    ctx.fillStyle =
      crit?.threat === 'danger' ? '#ff5d55' : crit?.threat === 'caution' ? '#ffd257' : fg;
    const foot = crit
      ? `CPA ${crit.cpaNm.toFixed(2)}nm  TCPA ${crit.closing ? `${crit.tcpaMin.toFixed(1)}m` : 'DIV'}`
      : 'GUARD RING CLEAR';
    ctx.fillText(foot, 8, h - padBot * 0.5);

    s.tex.needsUpdate = true;
  }

  private drawRadarFallback(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    input: PilothouseDisplayInput,
    fg: string,
    dim: string,
  ): void {
    ctx.strokeStyle = dim;
    ctx.lineWidth = 1;
    for (const f of [0.33, 0.66, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * f, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    const hdg = input.player?.heading ?? 0;
    const cosR = Math.cos(hdg);
    const sinR = Math.sin(hdg);
    const rangeM = 3704;
    for (const t of input.arpaResult.targets) {
      if (!input.player) break;
      const dE = t.east - input.player.east;
      const dN = t.north - input.player.north;
      const sx = cx + ((dE * cosR - dN * sinR) / rangeM) * r;
      const sy = cy - ((dE * sinR + dN * cosR) / rangeM) * r;
      if (Math.hypot(sx - cx, sy - cy) > r) continue;
      ctx.fillStyle = t.threat === 'danger' ? '#ff5d55' : t.threat === 'caution' ? '#ffd257' : fg;
      ctx.beginPath();
      ctx.arc(sx, sy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawSounder(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.sounderSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const bg = isNight ? '#140506' : '#061420';
    const fg = isNight ? '#ff9f72' : '#58d9ff';
    const snap = input.sounderSnap;
    const isAlert = snap.alarmState === 'alarm' || snap.alarmState === 'grounded';
    const isWarn = snap.alarmState === 'caution';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const headH = 26;
    const src = input.sources?.sounderCanvas;
    if (src && src.width > 0 && src.height > 0) {
      try {
        ctx.drawImage(src, 4, headH + 2, w - 8, h - headH - 6);
      } catch {
        this.drawSounderFallback(ctx, 8, headH + 6, w - 16, h - headH - 14, snap, fg, isNight);
      }
    } else {
      this.drawSounderFallback(ctx, 8, headH + 6, w - 16, h - headH - 14, snap, fg, isNight);
    }

    // Alarm banner header
    ctx.fillStyle = isAlert
      ? '#7c1916'
      : isWarn
        ? '#5b4310'
        : isNight
          ? 'rgba(34,10,12,0.92)'
          : 'rgba(10,28,44,0.92)';
    ctx.fillRect(0, 0, w, headH);
    ctx.font = 'bold 13px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const dTxt = snap.currentDepthM === null ? 'DPT --' : `DPT ${mToFt(snap.currentDepthM).toFixed(1)}ft`;
    ctx.fillStyle = isAlert ? '#ffd2ce' : isWarn ? '#ffe99d' : fg;
    ctx.fillText(dTxt, 8, headH * 0.5);

    ctx.textAlign = 'right';
    const ukcTxt = snap.isGrounded
      ? 'AGROUND'
      : snap.ukcM === null
        ? 'UKC --'
        : `UKC ${mToFt(snap.ukcM).toFixed(1)}ft`;
    ctx.fillText(ukcTxt, w - 8, headH * 0.5);

    s.tex.needsUpdate = true;
  }

  private drawSounderFallback(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    snap: SounderSnapshot,
    fg: string,
    isNight: boolean,
  ): void {
    const scaleFt = Math.max(15, snap.resolvedScaleFt);
    const maxM = scaleFt * 0.3048;
    ctx.strokeStyle = isNight ? 'rgba(255,140,100,0.22)' : 'rgba(88,217,255,0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);

    if (snap.samples.length >= 2) {
      ctx.beginPath();
      const n = snap.samples.length;
      for (let i = 0; i < n; i++) {
        const pt = snap.samples[i]!;
        const px = x + (i / (n - 1)) * w;
        const py = y + clamp((pt.depthM ?? maxM) / maxM, 0, 1) * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = fg;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (snap.currentDepthM !== null) {
      const frac = clamp(snap.currentDepthM / maxM, 0, 1);
      ctx.fillStyle = fg;
      ctx.fillRect(x + 8, y + frac * (h - 12), w - 16, 6);
    }
    // Keel draft line
    const keelY = y + clamp(snap.keelM / maxM, 0, 1) * h;
    ctx.strokeStyle = '#ffd257';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, keelY);
    ctx.lineTo(x + w, keelY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private drawEcdis(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.ecdisSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const bg = isNight ? '#160708' : '#0a1e2b';
    const fg = isNight ? '#ffab7c' : '#8ed6f2';
    const route = input.routeSnap;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const headH = 34;
    const src = input.sources?.chartCanvas;
    if (src && src.width > 0 && src.height > 0) {
      try {
        ctx.drawImage(src, 4, headH + 2, w - 8, h - headH - 6);
      } catch {
        this.drawEcdisFallback(ctx, w * 0.5, headH + (h - headH) * 0.5, 58, input, fg);
      }
    } else {
      this.drawEcdisFallback(ctx, w * 0.5, headH + (h - headH) * 0.5, 58, input, fg);
    }

    ctx.fillStyle = isNight ? 'rgba(34,10,12,0.92)' : 'rgba(8,22,34,0.92)';
    ctx.fillRect(0, 0, w, headH);
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    if (route.active) {
      ctx.fillStyle = isNight ? '#ffb084' : '#ff9ee8';
      ctx.fillText(
        `W${route.activeIndex + 1}/${route.waypointCount} ${clipText(route.activeWaypointName, 12)}`,
        6,
        10,
      );
      ctx.fillStyle = fg;
      ctx.font = '10.5px ui-monospace, Menlo, monospace';
      const xte = `${Math.abs(route.xteM).toFixed(0)}m${route.xteM >= 0 ? 'R' : 'L'}`;
      ctx.fillText(
        `${route.distToWptNm.toFixed(1)}nm · XTE ${xte} · ETA ${formatEtaShort(route.eteTotalS)}`,
        6,
        25,
      );
    } else {
      ctx.fillStyle = fg;
      ctx.fillText('ECDIS CHART', 6, 10);
      ctx.fillStyle = isNight ? '#c97862' : '#7ea8c2';
      ctx.font = '10.5px ui-monospace, Menlo, monospace';
      ctx.fillText(route.completed ? 'ROUTE COMPLETE' : 'NO ACTIVE ROUTE', 6, 25);
    }

    s.tex.needsUpdate = true;
  }

  private drawEcdisFallback(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    input: PilothouseDisplayInput,
    fg: string,
  ): void {
    ctx.strokeStyle = 'rgba(140,210,245,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    const hdg = input.player?.heading ?? 0;
    ctx.strokeStyle = '#5ee08a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(hdg) * r * 0.85, cy - Math.cos(hdg) * r * 0.85);
    ctx.stroke();

    if (input.routeSnap.active) {
      const brg = (input.routeSnap.bearingToWptDeg * Math.PI) / 180;
      ctx.strokeStyle = '#ff66d4';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.sin(brg) * r * 0.9, cy - Math.cos(brg) * r * 0.9);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawVhf(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.vhfSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const vhf = input.vhfSnap;
    const meta = VHF_CHANNEL_META[vhf.activeChannel];

    ctx.fillStyle = isNight ? '#1b0706' : '#081e1b';
    ctx.fillRect(0, 0, w, h);

    // Top status strip
    ctx.fillStyle = isNight ? '#34100d' : '#0f332d';
    ctx.fillRect(0, 0, w, 28);
    ctx.font = 'bold 14px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = isNight ? '#ffb074' : '#7ef2c8';
    ctx.fillText(`${meta.label} · ${meta.freqMhz}`, 8, 14);

    // Badges: DW / RX / TX
    const drawBadge = (label: string, x: number, active: boolean, activeBg: string, activeFg: string) => {
      ctx.fillStyle = active ? activeBg : 'rgba(255,255,255,0.08)';
      ctx.fillRect(x, 6, 26, 16);
      ctx.fillStyle = active ? activeFg : isNight ? '#8e4f42' : '#58827a';
      ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(label, x + 13, 14);
    };
    drawBadge('DW', w - 90, vhf.dualWatch, isNight ? '#b44824' : '#248f5c', '#ffffff');
    drawBadge('RX', w - 60, vhf.rxActive, '#5ee08a', '#062111');
    drawBadge('TX', w - 30, vhf.txActive, '#ff7060', '#2b0604');

    // Latest 2 transcript lines
    const tail = vhf.messages.slice(-2);
    ctx.textAlign = 'left';
    if (tail.length === 0) {
      ctx.fillStyle = isNight ? '#b86c58' : '#78aca2';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillText('STANDING BY · MONITORING', 8, 56);
      if (vhf.nearestZoneName) {
        ctx.fillText(clipText(`CIP: ${vhf.nearestZoneName}`, 32), 8, 78);
      }
    } else {
      tail.forEach((m, idx) => {
        const yBase = 48 + idx * 32;
        ctx.fillStyle =
          m.priority === 'distress' || m.priority === 'urgent'
            ? '#ff7060'
            : m.priority === 'security'
              ? '#ffd257'
              : isNight
                ? '#ffc4a0'
                : '#b6f7e0';
        ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
        ctx.fillText(clipText(`CH${m.channel} ${m.sender}`, 34), 8, yBase);
        ctx.fillStyle = isNight ? '#eb9b7d' : '#d0eee6';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillText(clipText(m.text, 36), 8, yBase + 13);
      });
    }

    s.tex.needsUpdate = true;
  }

  private drawGyro(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.gyroSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = 74;
    const hdgRad = input.player?.heading ?? 0;
    const hdgDeg = ((radToDeg(hdgRad) % 360) + 360) % 360;
    const cogDeg = input.player && input.player.sog >= 0.25 ? radToDeg(input.player.cog) : hdgDeg;
    const fg = isNight ? '#ff9966' : '#e4f4ff';
    const cardBg = isNight ? '#1a0706' : '#091926';

    ctx.fillStyle = cardBg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = isNight ? 'rgba(255,130,85,0.4)' : 'rgba(140,205,245,0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating compass rose (-player.heading)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-hdgRad);
    for (let deg = 0; deg < 360; deg += 5) {
      const major = deg % 30 === 0;
      const mid = deg % 10 === 0;
      const a = (deg * Math.PI) / 180;
      const r0 = major ? r - 11 : mid ? r - 7 : r - 4;
      ctx.strokeStyle = major ? fg : isNight ? 'rgba(255,140,95,0.48)' : 'rgba(170,220,248,0.48)';
      ctx.lineWidth = major ? 1.8 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0);
      ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
      ctx.stroke();
      if (major) {
        const lbl = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : String(deg / 10);
        ctx.save();
        ctx.translate(Math.sin(a) * (r - 22), -Math.cos(a) * (r - 22));
        ctx.rotate(a);
        ctx.fillStyle = deg === 0 ? '#ff6454' : fg;
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, 0, 0);
        ctx.restore();
      }
    }
    // AP heading bug
    if (input.apSnap.mode !== 'stby') {
      const apRad = input.apSnap.targetHeadingRad;
      ctx.fillStyle = input.apSnap.mode === 'track' ? '#e44bb8' : '#5ee08a';
      ctx.save();
      ctx.rotate(apRad);
      ctx.beginPath();
      ctx.moveTo(0, -r + 2);
      ctx.lineTo(-6, -r - 8);
      ctx.lineTo(6, -r - 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // Fixed red lubber mark
    ctx.fillStyle = '#ff4b3e';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r + 1);
    ctx.lineTo(cx - 5, cy - r - 9);
    ctx.lineTo(cx + 5, cy - r - 9);
    ctx.closePath();
    ctx.fill();

    // Center HDG / COG digital readout
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = fg;
    ctx.font = 'bold 20px ui-monospace, Menlo, monospace';
    ctx.fillText(fmtDeg3(hdgDeg), cx, cy - 8);
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.fillStyle = isNight ? '#d07d60' : '#8ec4e0';
    ctx.fillText(`HDG`, cx, cy - 26);
    ctx.fillText(`COG ${fmtDeg3(cogDeg)}`, cx, cy + 14);
    ctx.fillText(`${msToKn(input.player?.sog ?? 0).toFixed(1)} kn`, cx, cy + 28);

    s.tex.needsUpdate = true;
  }

  private drawRudder(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.rudderSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = 20;
    const r = 64;
    const maxR = Math.max(input.maxRudderRad, 0.1);
    const maxDeg = Math.round(radToDeg(maxR));
    const rAct = input.player
      ? input.player.rudder.reduce((a, b) => a + b, 0) / Math.max(input.player.rudder.length, 1)
      : 0;
    const rCmd = input.player?.input.rudder ?? 0;

    ctx.fillStyle = isNight ? '#160506' : '#081826';
    ctx.fillRect(0, 0, w, h);

    // Semi-circular port-red / stbd-green arc
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#d9453a';
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.5, Math.PI * 0.92, false);
    ctx.stroke();
    ctx.strokeStyle = '#2ec970';
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.08, Math.PI * 0.5, false);
    ctx.stroke();

    const angleForRad = (rad: number) => Math.PI * 0.5 - clamp(rad / maxR, -1, 1) * (Math.PI * 0.42);
    // Command bug
    const ca = angleForRad(rCmd);
    ctx.fillStyle = '#ffd257';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ca) * (r + 5), cy + Math.sin(ca) * (r + 5), 5, 0, Math.PI * 2);
    ctx.fill();

    // Actual needle
    const aa = angleForRad(rAct);
    ctx.strokeStyle = isNight ? '#ffb084' : '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(aa) * (r - 2), cy + Math.sin(aa) * (r - 2));
    ctx.stroke();

    ctx.fillStyle = isNight ? '#ffb084' : '#d8eefc';
    ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(`P ${maxDeg}°`, 10, 18);
    ctx.textAlign = 'right';
    ctx.fillText(`S ${maxDeg}°`, w - 10, 18);
    ctx.textAlign = 'center';
    const actDeg = radToDeg(rAct);
    ctx.fillText(
      Math.abs(actDeg) < 0.5 ? 'MID' : `${actDeg > 0 ? 'S' : 'P'} ${Math.abs(actDeg).toFixed(0)}°`,
      cx,
      14,
    );

    s.tex.needsUpdate = true;
  }

  private drawWingRepeater(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.wingSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = 78;
    const r = 56;
    const hdgRad = input.player?.heading ?? 0;
    const fg = isNight ? '#ff9f72' : '#8ce4ff';

    ctx.fillStyle = isNight ? '#1a0706' : '#081b26';
    ctx.fillRect(0, 0, w, h);

    // Pelorus azimuth ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-hdgRad);
    ctx.strokeStyle = isNight ? 'rgba(255,140,95,0.45)' : 'rgba(140,228,255,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
    for (let d = 0; d < 360; d += 30) {
      const a = (d * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * (r - 8), -Math.cos(a) * (r - 8));
      ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = '#ff4b3e';
    ctx.beginPath();
    ctx.moveTo(cx, cy - r + 2);
    ctx.lineTo(cx - 4, cy - r - 6);
    ctx.lineTo(cx + 4, cy - r - 6);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 17px ui-monospace, Menlo, monospace';
    ctx.fillText(fmtDeg3(radToDeg(hdgRad)), cx, cy - 8);
    ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
    ctx.fillText(`${msToKn(input.player?.sog ?? 0).toFixed(1)} kn`, cx, cy + 14);

    // Live rudder bar & bow thruster bar
    const maxR = Math.max(input.maxRudderRad, 0.1);
    const rAct = input.player
      ? input.player.rudder.reduce((a, b) => a + b, 0) / Math.max(input.player.rudder.length, 1)
      : 0;
    const drawBar = (y: number, label: string, norm: number) => {
      ctx.fillStyle = isNight ? '#c97862' : '#7ea8c2';
      ctx.font = 'bold 9.5px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(label, 12, y);
      const bx = 42;
      const bw = w - 54;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(bx, y - 5, bw, 10);
      const half = bw * 0.5;
      const len = clamp(norm, -1, 1) * half;
      ctx.fillStyle = norm < 0 ? '#e05044' : '#35d178';
      ctx.fillRect(len < 0 ? bx + half + len : bx + half, y - 5, Math.abs(len), 10);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx + half - 1, y - 6, 2, 12);
    };
    drawBar(152, 'RUD', rAct / maxR);
    drawBar(174, 'THR', input.player?.thruster ?? 0);

    s.tex.needsUpdate = true;
  }

  private drawWeather(input: PilothouseDisplayInput, isNight: boolean): void {
    const s = this.weatherSurf;
    if (!s) return;
    const { ctx, canvas } = s;
    const w = canvas.width;
    const h = canvas.height;
    const wet = clamp(input.weather.wetness, 0, 1);

    ctx.clearRect(0, 0, w, h);
    if (wet <= 0.01) {
      s.tex.needsUpdate = true;
      return;
    }

    // Subtle mist veil scaled by wetness
    ctx.fillStyle = isNight
      ? `rgba(42,32,36,${(wet * 0.24).toFixed(3)})`
      : `rgba(190,215,232,${(wet * 0.22).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);

    // Deterministic seeded droplets + gravity trickle streaks
    const count = Math.round(this.drops.length * clamp(0.2 + wet * 0.9, 0, 1));
    const tS = input.nowMs * 0.001;
    for (let i = 0; i < count; i++) {
      const d = this.drops[i]!;
      const px = d.x * w;
      const py = ((d.y + tS * d.speed * (0.4 + wet * 0.9) + d.phase) % 1) * h;
      const alpha = clamp(wet * (0.35 + (i % 5) * 0.08), 0.08, 0.72);
      ctx.strokeStyle = isNight
        ? `rgba(215,175,165,${(alpha * 0.55).toFixed(3)})`
        : `rgba(225,242,255,${(alpha * 0.55).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, d.r * 0.45);
      ctx.beginPath();
      ctx.moveTo(px, py - d.streak * wet);
      ctx.lineTo(px, py);
      ctx.stroke();

      ctx.fillStyle = isNight
        ? `rgba(235,195,180,${alpha.toFixed(3)})`
        : `rgba(238,248,255,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Clear wiped area via destination-out masking
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    if (input.useSpinScreen && input.weather.wiperActive) {
      ctx.fillStyle = 'rgba(0,0,0,0.92)';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.48, Math.min(w, h) * 0.36, 0, Math.PI * 2);
      ctx.fill();
    } else if (!input.useSpinScreen && input.weather.wiperMode !== 'off') {
      // Clear fan sector matching dual pendulum wiper sweep
      const sweepRad = input.weather.wiperAngleRad;
      const sweepSpan = 0.72;
      for (const frac of [0.41, 0.59]) {
        const px = w * frac;
        const py = h * 0.08;
        const rad = h * 0.76;
        const aMid = Math.PI * 0.5 - sweepRad * 0.85;
        ctx.fillStyle = 'rgba(0,0,0,0.88)';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.arc(px, py, rad, aMid - sweepSpan * 0.5, aMid + sweepSpan * 0.5, false);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();

    s.tex.needsUpdate = true;
  }

  dispose(): void {
    this.radarSurf?.tex.dispose();
    this.sounderSurf?.tex.dispose();
    this.ecdisSurf?.tex.dispose();
    this.vhfSurf?.tex.dispose();
    this.gyroSurf?.tex.dispose();
    this.rudderSurf?.tex.dispose();
    this.wingSurf?.tex.dispose();
    this.weatherSurf?.tex.dispose();
  }
}
