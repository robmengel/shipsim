// v1 HUD: speed, heading, rate of turn, depth, UKC/squat, sea state, roll/pitch, girder stress,
// hull status, and engine/thruster/rudder gauges.

import type { VesselSnapshot, WorldSnapshot } from '../shared/types';
import { mToFt, msToKn, radToDeg } from '../shared/units';

const CSS = `
.hud{position:absolute;inset:0;pointer-events:none;font:13px/1.35 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e8f1f7}
.hud .panel{background:rgba(8,18,28,.74);border:1px solid rgba(160,200,230,.18);border-radius:8px;padding:10px 12px;backdrop-filter:blur(4px)}
.hud .tl{position:absolute;top:12px;left:12px;min-width:248px;max-width:308px}
.hud .tr{position:absolute;top:12px;right:12px;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.hud .status{text-align:right}
.hud .help{white-space:pre;font-size:12px;opacity:.9;text-align:left}
.hud .bl{position:absolute;bottom:14px;left:12px;display:flex;gap:10px;align-items:flex-end}
.hud .br{position:absolute;bottom:14px;right:12px;padding:8px 10px}
.hud h1{font-size:12px;font-weight:600;letter-spacing:.08em;margin:0 0 6px;color:#9fc3dc;text-transform:uppercase}
.hud .spawn-slot{pointer-events:auto;display:flex;flex-direction:column;gap:4px;margin-bottom:7px}
.hud .hud-select{width:100%;background:rgba(14,28,42,.92);color:#e8f1f7;border:1px solid rgba(160,200,230,.28);border-radius:4px;padding:3px 6px;font:inherit;font-size:11.5px;cursor:pointer}
.hud .row{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.hud .big{font-size:21px;font-weight:600}
.hud .lbl{color:#8fb0c6}
.hud .gauge{width:262px;font-size:12px}
.hud .bar{position:relative;height:14px;background:rgba(255,255,255,.08);border-radius:3px;margin-top:4px}
.hud .bar .c{position:absolute;left:50%;top:0;bottom:0;width:1px;background:rgba(255,255,255,.35)}
.hud .bar .fill{position:absolute;top:0;bottom:0;background:#3fa7e0;border-radius:2px}
.hud .bar .cmd{position:absolute;top:-3px;bottom:-3px;width:2px;background:#ffd257}
.hud .tele{width:72px}
.hud .vbar{position:relative;height:120px;width:22px;margin:4px auto 0;background:rgba(255,255,255,.08);border-radius:3px}
.hud .vbar .c{position:absolute;top:50%;left:0;right:0;height:1px;background:rgba(255,255,255,.35)}
.hud .vbar .fill{position:absolute;left:0;right:0;background:#3fa7e0}
.hud .vbar .cmd{position:absolute;left:-4px;right:-4px;height:2px;background:#ffd257}
.hud .paused,.hud .warn{color:#ffd257;font-weight:600}
.hud .bad{color:#ff6b63;font-weight:600}
`;

const HELP = `W/S ↑/↓  engine order ±10%
X        engine stop
A/D ←/→  wheel (hold)
Space    rudder midships
Q/E      bow thruster port/stbd
U        uncouple / couple
C camera   [ ] time   P pause
M chart    -/= zoom   R reset
H hide help · drag to orbit`;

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
  readonly root: HTMLElement;
  readonly spawnSlot: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly navBody: HTMLElement;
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
    vesselName: string,
    private maxRudderRad: number,
    private maxRpm: number,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    this.root = el('div', 'hud', parent);
    const tl = el('div', 'panel tl', this.root);
    this.titleEl = el('h1', '', tl);
    this.titleEl.textContent = vesselName;
    this.spawnSlot = el('div', 'spawn-slot', tl);
    this.navBody = el('div', '', tl);

    const tr = el('div', 'tr', this.root);
    this.status = el('div', 'panel status', tr);
    this.help = el('div', 'panel help', tr);
    this.help.textContent = HELP;

    const bl = el('div', 'bl', this.root);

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

  setVesselSpecs(vesselName: string, maxRudderRad: number, maxRpm: number): void {
    this.titleEl.textContent = vesselName;
    this.maxRudderRad = maxRudderRad;
    this.maxRpm = maxRpm;
  }

  toggleHelp(): void {
    this.help.style.display = this.help.style.display === 'none' ? '' : 'none';
  }

  update(world: WorldSnapshot | null, v: VesselSnapshot | undefined, cameraMode: string): void {
    if (!world || !v) return;

    const rotDegMin = radToDeg(v.r) * 60;
    const depthStr =
      v.depth === null ? '--' : `${mToFt(v.depth).toFixed(1)} ft (${v.depth.toFixed(1)} m)`;

    const coupling = world.couplings?.[0];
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
    if (minUkcVal !== null) {
      const ft = mToFt(minUkcVal).toFixed(1);
      const sqMax = Math.max(v.squat, bargeSnap?.squat ?? 0);
      const sqStr = sqMax >= 0.05 ? ` · sq ${mToFt(sqMax).toFixed(1)}ft` : '';
      const who = minUkcIsBarge ? ' (barge)' : '';
      if (anyGrounded) {
        ukcStr = `<span class="bad">${ft} ft AGROUND${who}</span>`;
      } else if (minUkcVal < 0.6) {
        ukcStr = `<span class="warn">${ft} ft SHOAL${who}</span>${sqStr}`;
      } else {
        ukcStr = `${ft} ft${who}${sqStr}`;
      }
    }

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

    this.navBody.innerHTML = `
      <div class="row"><span class="lbl">SOG</span><span class="big">${msToKn(v.sog).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">HDG</span><span class="big">${fmtDeg(v.heading)}</span></div>
      <div class="row"><span class="lbl">COG</span><span>${fmtDeg(v.cog)}</span></div>
      <div class="row"><span class="lbl">ROT</span><span>${rotDegMin >= 0 ? 'STBD' : 'PORT'} ${Math.abs(rotDegMin).toFixed(0)}°/min</span></div>
      <div class="row"><span class="lbl">STW fwd/side</span><span>${msToKn(v.u).toFixed(1)} / ${msToKn(v.v).toFixed(1)} kn</span></div>
      <div class="row"><span class="lbl">DEPTH</span><span>${depthStr}</span></div>
      <div class="row"><span class="lbl">UKC</span><span>${ukcStr}</span></div>
      <div class="row"><span class="lbl">SEAS</span><span>${seasStr}</span></div>
      <div class="row"><span class="lbl">ROLL / PITCH</span><span>${attStr}</span></div>
      <div class="row"><span class="lbl">STRESS</span><span>${stressStr}</span></div>
      ${couplingRow}
      <div class="row"><span class="lbl">HULL</span><span>${hullStr}</span></div>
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

    // Bow thruster (shows NO LINK when tug-barge is hawser-towing or uncoupled).
    const thrusterLinked =
      !coupling ||
      ((coupling.type === 'itb' || coupling.type === 'atb') &&
        (coupling.status === 'coupled' || coupling.status === 'warning'));
    const th = thrusterLinked ? v.thruster * 50 : 0;
    this.thrFill.style.left = `${50 + Math.min(0, th)}%`;
    this.thrFill.style.width = `${Math.abs(th)}%`;
    const thrLabel = !thrusterLinked
      ? '<span class="lbl">NO LINK</span>'
      : Math.abs(v.thruster) < 0.02
        ? 'OFF'
        : `${(Math.abs(v.thruster) * 100).toFixed(0)}% ${v.thruster > 0 ? 'STBD' : 'PORT'}`;
    this.thrTxt.innerHTML = `<span class="lbl">BOW THRUSTER</span><span>${thrLabel}</span>`;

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
