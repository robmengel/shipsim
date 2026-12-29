// Floating 3D ship tooltips projected into screen space above vessel masts/superstructures.
// Uses a pooled set of DOM nodes updated via transform: translate3d() for zero per-frame DOM GC.

import * as THREE from 'three';
import type { CouplingSnapshot, VesselSnapshot } from '@shipsim/sim-core/shared/types';
import { msToKn } from '@shipsim/sim-core/shared/units';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const FADE_START_M = 9_000;
const FADE_END_M = 13_000;
const REC_FADE_START_M = 3_200;
const REC_FADE_END_M = 5_000;
const METERS_PER_NM = 1852;

const CSS = `
.ship-labels-layer{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:6}
.ship-label{position:absolute;top:0;left:0;will-change:transform,opacity;pointer-events:none;font:11px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;border-radius:5px;padding:3px 7px;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px);user-select:none}
.ship-label.player{background:rgba(8,22,30,.84);border:1px solid rgba(75,227,138,.55);color:#f2f9fd;box-shadow:0 2px 8px rgba(0,0,0,.38)}
.ship-label.npc{background:rgba(10,20,30,.66);border:1px solid rgba(140,178,202,.28);color:#bfd5e3;font-size:10.5px;padding:2px 6px}
.ship-label-top{display:flex;align-items:center;gap:5px;font-weight:700;font-size:11.5px;color:#fff}
.ship-label-dot{width:7px;height:7px;border-radius:50%;background:#4be38a;box-shadow:0 0 6px rgba(75,227,138,.85);flex-shrink:0}
.ship-label-sub{font-size:10px;color:#9fc0d4;margin-top:1px}
.ship-label.npc .ship-label-top{display:none}
.ship-label.npc .ship-label-sub{margin-top:0;color:#c2d7e5;font-size:10.5px}
`;

interface PooledLabel {
  root: HTMLDivElement;
  nameEl: HTMLSpanElement;
  subEl: HTMLDivElement;
  visible: boolean;
  mode: 'player' | 'npc' | '';
  lastName: string;
  lastSub: string;
}

interface LabelCandidate {
  isPlayer: boolean;
  name: string;
  sub: string;
  sx: number;
  sy: number;
  camDist: number;
  opacity: number;
  approxW: number;
  approxH: number;
}

function mastLiftM(v: VesselSnapshot, def?: VesselDefinition): number {
  const freeboard = def ? Math.max(1.5, def.dimensions.depth - v.draft) : Math.max(2, v.lengthM * 0.03);
  if (def?.visual.style === 'rec-sloop' || def?.visual.style === 'rec-ketch') return 15.5;
  if (def?.visual.style.startsWith('rec-')) return freeboard + 3.5;
  if (def?.visual.style === 'tug-minnesota') return freeboard + 9.5;
  if (def?.visual.style === 'mark-v' || v.lengthM < 35) return freeboard + 6;
  if (def?.visual.style === 'tug') return freeboard + 16;
  if (def?.visual.style === 'barge') return freeboard + 10;
  if (def?.visual.style === 'ss-badger') return Math.max(27, freeboard + 20);
  return freeboard + Math.min(34, Math.max(14, v.lengthM * 0.13));
}

export class ShipLabels {
  private readonly layer: HTMLDivElement;
  private readonly pool: PooledLabel[] = [];
  private readonly proj = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly suppressedBarges = new Set<string>();
  private readonly candidates: LabelCandidate[] = [];

  constructor(parent: HTMLElement) {
    if (!document.getElementById('ship-labels-style')) {
      const style = document.createElement('style');
      style.id = 'ship-labels-style';
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    this.layer = document.createElement('div');
    this.layer.className = 'ship-labels-layer';
    parent.appendChild(this.layer);
  }

  private acquire(idx: number): PooledLabel {
    let item = this.pool[idx];
    if (item) return item;

    const root = document.createElement('div');
    root.className = 'ship-label';
    root.style.display = 'none';

    const top = document.createElement('div');
    top.className = 'ship-label-top';
    const dot = document.createElement('span');
    dot.className = 'ship-label-dot';
    const nameEl = document.createElement('span');
    top.appendChild(dot);
    top.appendChild(nameEl);

    const subEl = document.createElement('div');
    subEl.className = 'ship-label-sub';

    root.appendChild(top);
    root.appendChild(subEl);
    this.layer.appendChild(root);

    item = {
      root,
      nameEl,
      subEl,
      visible: false,
      mode: '',
      lastName: '',
      lastSub: '',
    };
    this.pool[idx] = item;
    return item;
  }

  update(
    vessels: readonly VesselSnapshot[],
    couplings: readonly CouplingSnapshot[],
    defs: ReadonlyMap<string, VesselDefinition>,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
    playerVessel?: VesselSnapshot,
  ): void {
    this.suppressedBarges.clear();
    for (const c of couplings) {
      if (c.status === 'coupled' || c.status === 'warning') {
        this.suppressedBarges.add(c.bargeId);
      }
    }

    camera.updateMatrixWorld();
    this.camPos.setFromMatrixPosition(camera.matrixWorld);

    this.candidates.length = 0;

    for (const v of vessels) {
      if (v.id === 'player' || v.id === 'player-barge') continue;
      if (this.suppressedBarges.has(v.id)) continue;

      const def = defs.get(v.defId);
      const isRec = Boolean(def?.visual.style.startsWith('rec-'));
      const fadeStart = isRec ? REC_FADE_START_M : FADE_START_M;
      const fadeEnd = isRec ? REC_FADE_END_M : FADE_END_M;
      const lift = mastLiftM(v, def);
      this.proj.set(v.east, v.surfaceY + v.heave + lift, -v.north);

      const camDist = this.camPos.distanceTo(this.proj);
      if (camDist > fadeEnd) continue;

      this.proj.project(camera);
      // Skip vessels behind the camera or beyond the far clip plane.
      if (this.proj.z < -1 || this.proj.z > 1) continue;

      const sx = (this.proj.x * 0.5 + 0.5) * viewportW;
      const sy = (-this.proj.y * 0.5 + 0.5) * viewportH;
      if (sx < -140 || sx > viewportW + 140 || sy < -60 || sy > viewportH + 60) continue;

      const opacity =
        camDist <= fadeStart ? 1 : Math.max(0, 1 - (camDist - fadeStart) / (fadeEnd - fadeStart));
      if (opacity <= 0.02) continue;

      const isPlayer = !v.isNpc;
      const vesselName = def?.name ?? v.defId;
      const sogKn = msToKn(v.sog).toFixed(1);
      let distTag = '';
      if (playerVessel) {
        const distNm = Math.hypot(v.east - playerVessel.east, v.north - playerVessel.north) / METERS_PER_NM;
        if (distNm > 0.5) distTag = ` · ${distNm.toFixed(1)} nm`;
      }
      const sub = `${vesselName} · ${sogKn} kn${distTag}`;
      const name = isPlayer ? (v.ownerName?.trim() || 'Player') : '';

      const approxW = Math.max(name.length * 7.2 + 24, sub.length * 6.2 + 16);
      const approxH = isPlayer ? 36 : 22;

      this.candidates.push({
        isPlayer,
        name,
        sub,
        sx,
        sy,
        camDist,
        opacity,
        approxW,
        approxH,
      });
    }

    // Prioritize human players and closer vessels so secondary labels nudge upward out of their way.
    this.candidates.sort((a, b) => {
      if (a.isPlayer !== b.isPlayer) return a.isPlayer ? -1 : 1;
      return a.camDist - b.camDist;
    });

    // Nudge overlapping screen-space labels vertically.
    for (let i = 1; i < this.candidates.length; i++) {
      const cur = this.candidates[i]!;
      let moved = true;
      let guard = 0;
      while (moved && guard < 6) {
        moved = false;
        guard++;
        for (let j = 0; j < i; j++) {
          const prev = this.candidates[j]!;
          const minDx = (cur.approxW + prev.approxW) * 0.45;
          const minDy = (cur.approxH + prev.approxH) * 0.5 + 4;
          if (Math.abs(cur.sx - prev.sx) < minDx && Math.abs(cur.sy - prev.sy) < minDy) {
            cur.sy = prev.sy - minDy;
            moved = true;
          }
        }
      }
    }

    const count = this.candidates.length;
    for (let i = 0; i < count; i++) {
      const c = this.candidates[i]!;
      const item = this.acquire(i);
      const targetMode = c.isPlayer ? 'player' : 'npc';
      if (item.mode !== targetMode) {
        item.mode = targetMode;
        item.root.className = `ship-label ${targetMode}`;
      }
      if (c.isPlayer && item.lastName !== c.name) {
        item.lastName = c.name;
        item.nameEl.textContent = c.name;
      }
      if (item.lastSub !== c.sub) {
        item.lastSub = c.sub;
        item.subEl.textContent = c.sub;
      }
      if (!item.visible) {
        item.visible = true;
        item.root.style.display = '';
      }
      item.root.style.opacity = c.opacity >= 0.99 ? '1' : c.opacity.toFixed(2);
      item.root.style.transform = `translate3d(${Math.round(c.sx)}px,${Math.round(c.sy)}px,0) translate(-50%,-100%)`;
    }

    for (let i = count; i < this.pool.length; i++) {
      const item = this.pool[i]!;
      if (item.visible) {
        item.visible = false;
        item.root.style.display = 'none';
      }
    }
  }
}
