// v1 HUD: speed, heading, rate of turn, engine order / RPM, rudder, thruster, position.

import type { VesselSnapshot, WorldSnapshot } from '../shared/types';
import { msToKn, radToDeg } from '../shared/units';

const CSS = `
.hud{position:absolute;inset:0;pointer-events:none;font:13px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.hud .panel{background:rgba(8,18,28,.72);border:1px solid rgba(160,200,230,.18);border-radius:8px;padding:10px 12px;backdrop-filter:blur(4px)}
.hud .tl{position:absolute;top:12px;left:12px;min-width:235px}
.hud .tr{position:absolute;top:12px;right:12px;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.hud .status{text-align:right}
.hud .help{white-space:pre;font-size:12px;opacity:.9;text-align:left}
.hud .bl{position:absolute;bottom:14px;left:12px;display:flex;gap:12px;align-items:flex-end}
.hud h1{font-size:12px;font-weight:600;letter-spacing:.08em;margin:0 0 6px;color:#9fc3dc;text-transform:uppercase}
.hud .row{display:flex;justify-content:space-between;gap:16px}
.hud .big{font-size:22px;font-weight:600}
.hud .lbl{color:#8fb0c6}
.hud .gauge{width:276px}
.hud .bar{position:relative;height:14px;background:rgba(255,255,255,.08);border-radius:3px;margin-top:4px}
.hud .bar .c{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.35)}
.hud .bar .fill{position:absolute;top:0;bottom:0;background:#3fa7e0;border-radius:2px}
.hud .bar .cmd{position:absolute;top:-3px;bottom:-3px;width:2px;background:#ffd257}
.hud .tele{width:78px}
.hud .vbar{position:relative;height:120px;width:22px;margin:4px auto 0;background:rgba(255,255,255,.08);border-radius:3px}
.hud .vbar .c{position:absolute;top:50%;left:0;right:0;height:1px;background:rgba(255,255,255,.35)}
.hud .vbar .fill{position:absolute;left:0;right:0;background:#3fa7e0}
.hud .vbar .cmd{position:absolute;left:-4px;right:-4px;height:2px;background:#ffd257}
.hud .paused{color:#ffd257}
`;

const HELP = `W/S ↑/↓  engine order ±10%
X        engine stop
A/D ←/→  wheel (hold)
Space    rudder midships
Q/E      bow thruster port/stbd
C camera   [ ] time   P pause
R reset    H hide help
Drag to orbit · wheel to zoom`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
}

const fmtDeg = (r: number) => `${radToDeg(r).toFixed(0).padStart(3, '0')}°`;
const fmtLat = (lat: number) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}`;
const fmtLon = (lon: number) => `${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;

export class Hud {
  private readonly nav: HTMLElement;
  private readonly status: HTMLElement;
  private readonly help: HTMLElement;
  private readonly rudderFill: HTMLElement;
  private readonly rudderCmd: HTMLElement;
  private readonly rudderTxt: HTMLElement;
  private readonly teleFill: HTMLElement;
  private readonly teleCmd: HTMLElement;
  private readonly teleTxt: HTMLElement;
  private readonly thrFill: HTMLElement;
  private readonly thrTxt: HTMLElement;

  constructor(
    parent: HTMLElement,
    private readonly maxRudderRad: number,
    private readonly maxRpm: number,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const root = el('div', 'hud', parent);
    this.nav = el('div', 'panel tl', root);
    const tr = el('div', 'tr', root);
    this.status = el('div', 'panel status', tr);
    this.help = el('div', 'panel help', tr);
    this.help.textContent = HELP;

    const bl = el('div', 'bl', root);

    const tele = el('div', 'panel tele', bl);
    el('h1', '', tele).textContent = 'Engine';
    const vbar = el('div', 'vbar', tele);
    el('div', 'c', vbar);
    this.teleFill = el('div', 'fill', vbar);
    this.teleCmd = el('div', 'cmd', vbar);
    this.teleTxt = el('div', '', tele);
    this.teleTxt.style.textAlign = 'center';
    this.teleTxt.style.marginTop = '6px';

    const col = el('div', '', bl);
    col.style.display = 'flex';
    col.style.flexDirection = 'column';
    col.style.gap = '10px';

    const thr = el('div', 'panel gauge', col);
    this.thrTxt = el('div', 'row', thr);
    const tbar = el('div', 'bar', thr);
    el('div', 'c', tbar);
    this.thrFill = el('div', 'fill', tbar);

    const rud = el('div', 'panel gauge', col);
    this.rudderTxt = el('div', 'row', rud);
    const rbar = el('div', 'bar', rud);
    el('div', 'c', rbar);
    this.rudderFill = el('div', 'fill', rbar);
    this.rudderCmd = el('div', 'cmd', rbar);
  }

  toggleHelp(): void {
    this.help.style.display = this.help.style.display === 'none' ? '' : 'none';
  }

  update(world: WorldSnapshot | null, v: VesselSnapshot | undefined, cameraMode: string, vesselName: string): void {
    if (!world || !v) return;

    const rotDegMin = radToDeg(v.r) * 60;
    this.nav.innerHTML = `
      <h1>${vesselName}</h1>
      <div class="row"><span class="lbl">SOG</span><span class="big">${msToKn(v.sog).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">HDG</span><span class="big">${fmtDeg(v.heading)}</span></div>
      <div class="row"><span class="lbl">COG</span><span>${fmtDeg(v.cog)}</span></div>
      <div class="row"><span class="lbl">ROT</span><span>${rotDegMin >= 0 ? 'STBD' : 'PORT'} ${Math.abs(rotDegMin).toFixed(0)}°/min</span></div>
      <div class="row"><span class="lbl">STW fwd/side</span><span>${msToKn(v.u).toFixed(1)} / ${msToKn(v.v).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">POS</span><span>${fmtLat(v.lat)} ${fmtLon(v.lon)}</span></div>`;

    const t = Math.floor(world.simTime);
    const hh = String(Math.floor(t / 3600)).padStart(2, '0');
    const mm = String(Math.floor((t % 3600) / 60)).padStart(2, '0');
    const ss = String(t % 60).padStart(2, '0');
    this.status.innerHTML = `
      <div>${hh}:${mm}:${ss} · ${world.timeScale}×${world.paused ? ' <span class="paused">PAUSED</span>' : ''}</div>
      <div class="lbl">cam: ${cameraMode}</div>`;

    // Rudder (average of units), centre = midships.
    const rAct = v.rudder.reduce((a, b) => a + b, 0) / Math.max(v.rudder.length, 1);
    const pct = (x: number) => Math.max(-1, Math.min(1, x / this.maxRudderRad)) * 50;
    const a = pct(rAct);
    this.rudderFill.style.left = `${50 + Math.min(0, a)}%`;
    this.rudderFill.style.width = `${Math.abs(a)}%`;
    this.rudderCmd.style.left = `calc(${50 + pct(v.input.rudder)}% - 1px)`;
    const side = (x: number) => (Math.abs(x) < 0.005 ? 'MID' : x > 0 ? 'STBD' : 'PORT');
    this.rudderTxt.innerHTML = `<span class="lbl">RUDDER</span><span>${side(rAct)} ${Math.abs(radToDeg(rAct)).toFixed(1)}° (cmd ${Math.abs(radToDeg(v.input.rudder)).toFixed(0)}° ${side(v.input.rudder)})</span>`;

    // Bow thruster.
    const th = v.thruster * 50;
    this.thrFill.style.left = `${50 + Math.min(0, th)}%`;
    this.thrFill.style.width = `${Math.abs(th)}%`;
    this.thrTxt.innerHTML = `<span class="lbl">BOW THRUSTER</span><span>${Math.abs(v.thruster) < 0.02 ? 'OFF' : `${(Math.abs(v.thruster) * 100).toFixed(0)}% ${v.thruster > 0 ? 'STBD' : 'PORT'}`}</span>`;

    // Engine order (yellow) vs actual RPM (blue).
    const rpm = v.rpm.reduce((x, y) => x + y, 0) / Math.max(v.rpm.length, 1);
    const fr = Math.max(-1, Math.min(1, rpm / this.maxRpm)) * 50;
    this.teleFill.style.top = `${50 - Math.max(0, fr)}%`;
    this.teleFill.style.height = `${Math.abs(fr)}%`;
    this.teleCmd.style.top = `calc(${50 - v.input.throttle * 50}% - 1px)`;
    const order = v.input.throttle;
    const orderTxt = order === 0 ? 'STOP' : `${Math.abs(order * 100).toFixed(0)}% ${order > 0 ? 'AHD' : 'AST'}`;
    this.teleTxt.innerHTML = `<div>${orderTxt}</div><div class="lbl">${rpm.toFixed(0)} rpm</div>`;
  }
}
