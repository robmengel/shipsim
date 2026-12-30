// Pointer/touch raycast interaction controller for 3D pilothouse helm controls.
// Claims pointer events only on hit control handles, leaving open glass to CameraRig drag-to-look.

import * as THREE from 'three';
import {
  formatControlTooltip,
  mapHelmDragToRudderRad,
  mapSearchlightDrag,
  mapTelegraphDragToThrottle,
  mapThrusterDragToVal,
  type PilothouseControlId,
  type PilothouseControlVisualState,
} from './pilothouseControls';
import type { PilothouseInterior } from './PilothouseInterior';

export interface PilothouseInteractionCallbacks {
  onRudder: (rad: number) => void;
  onThrottle: (val: number) => void;
  onThruster: (val: number | null) => void;
  onHornHold: (held: boolean) => void;
  onToggleSearchlight: () => void;
  onSetSearchlightAim: (yawRad: number, pitchRad: number) => void;
  onCycleAutopilot: () => void;
  onFocusMfd?: (mfd: 'radar' | 'sounder' | 'ecdis') => void;
  onCycleWiper?: () => void;
  onAudioGesture: () => void;
}

const TIP_CSS = `
.ph-ctrl-tip{position:absolute;bottom:max(22px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);padding:4px 10px;border-radius:5px;background:rgba(8,18,28,.9);border:1px solid rgba(160,210,245,.45);color:#eef6fc;font:11px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600;letter-spacing:.03em;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s ease;z-index:26}
.ph-ctrl-tip.show{opacity:1}
@media (max-width:759px){.ph-ctrl-tip{bottom:max(122px,calc(env(safe-area-inset-bottom) + 112px))}}
`;

export class PilothouseInteraction {
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly tipEl: HTMLDivElement;

  private active = false;
  private pilothouse: PilothouseInterior | null = null;
  private state: PilothouseControlVisualState | null = null;

  private hoveredControl: PilothouseControlId | null = null;
  private activeControl: PilothouseControlId | null = null;
  private activePointerId: number | null = null;
  private startX = 0;
  private startY = 0;
  private movedPx = 0;
  private startRudder = 0;
  private startThrottle = 0;
  private startSlYaw = 0;
  private startSlPitch = 0;
  private lastClaimedAtMs = -Infinity;
  private lastHelmClickMs = -Infinity;
  private lastHoverRayMs = -Infinity;

  private readonly onMoveBound: (e: PointerEvent) => void;
  private readonly onUpBound: (e: PointerEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(
    private readonly camera: THREE.Camera,
    private readonly dom: HTMLElement,
    hudRoot: HTMLElement,
    private readonly cb: PilothouseInteractionCallbacks,
  ) {
    if (typeof document !== 'undefined' && !document.getElementById('ph-ctrl-tip-style')) {
      const style = document.createElement('style');
      style.id = 'ph-ctrl-tip-style';
      style.textContent = TIP_CSS;
      document.head.appendChild(style);
    }
    this.tipEl = document.createElement('div');
    this.tipEl.className = 'ph-ctrl-tip';
    hudRoot.appendChild(this.tipEl);

    this.onMoveBound = (e) => this.handlePointerMove(e);
    this.onUpBound = (e) => this.handlePointerEnd(e);
    this.onBlurBound = () => this.releaseActive();

    this.dom.addEventListener('pointermove', this.onMoveBound);
    this.dom.addEventListener('pointerup', this.onUpBound);
    this.dom.addEventListener('pointercancel', this.onUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  setContext(params: {
    active: boolean;
    pilothouse: PilothouseInterior | null;
    state: PilothouseControlVisualState | null;
  }): void {
    this.active = params.active;
    this.pilothouse = params.pilothouse;
    this.state = params.state;
    if (!this.active || !this.pilothouse || !this.state) {
      this.releaseActive();
      this.setHovered(null);
      return;
    }
    const labelId = this.activeControl ?? this.hoveredControl;
    if (labelId) {
      this.tipEl.textContent = formatControlTooltip(labelId, this.state);
      this.tipEl.classList.add('show');
    }
  }

  tryClaimPointerDown(e: PointerEvent): boolean {
    if (!this.active || !this.pilothouse || !this.state) return false;
    if (e.pointerType !== 'touch' && e.button !== 0) return false;
    const hitId = this.raycastControl(e);
    if (!hitId) return false;

    this.activeControl = hitId;
    this.activePointerId = e.pointerId;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.movedPx = 0;
    this.lastClaimedAtMs = performance.now();
    this.startRudder = this.state.rudderCmdRad;
    this.startThrottle = this.state.throttleCmd;
    this.startSlYaw = this.state.searchlightYawRad;
    this.startSlPitch = this.state.searchlightPitchRad;

    try {
      this.dom.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events that lack active pointer ids.
    }
    this.cb.onAudioGesture();
    if (hitId === 'horn') {
      this.cb.onHornHold(true);
    }
    this.setHovered(hitId);
    this.dom.style.cursor = 'grabbing';
    this.tipEl.textContent = formatControlTooltip(hitId, this.state);
    this.tipEl.classList.add('show');
    return true;
  }

  isRecentControlClick(nowMs = performance.now()): boolean {
    return nowMs - this.lastClaimedAtMs < 420;
  }

  private raycastControl(e: PointerEvent): PilothouseControlId | null {
    if (!this.pilothouse || this.pilothouse.interactiveTargets.length === 0) return null;
    const rect = this.dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pilothouse.interactiveTargets, false);
    const first = hits[0]?.object;
    return (first?.userData?.pilothouseControl as PilothouseControlId | undefined) ?? null;
  }

  private setHovered(id: PilothouseControlId | null): void {
    if (this.hoveredControl === id) return;
    this.hoveredControl = id;
    this.pilothouse?.setHoveredControl(id);
    if (!this.activeControl) {
      this.dom.style.cursor = id ? 'grab' : '';
    }
    if (id && this.state) {
      this.tipEl.textContent = formatControlTooltip(id, this.state);
      this.tipEl.classList.add('show');
    } else if (!this.activeControl) {
      this.tipEl.classList.remove('show');
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.active || !this.pilothouse || !this.state) return;

    if (this.activeControl && e.pointerId === this.activePointerId) {
      const dx = e.clientX - this.startX;
      const dy = e.clientY - this.startY;
      this.movedPx = Math.max(this.movedPx, Math.hypot(dx, dy));

      switch (this.activeControl) {
        case 'helm':
          this.cb.onRudder(mapHelmDragToRudderRad(this.startRudder, dx, this.state.maxRudderRad));
          break;
        case 'telegraph':
        case 'telegraph_port':
        case 'telegraph_stbd':
          this.cb.onThrottle(mapTelegraphDragToThrottle(this.startThrottle, dy));
          break;
        case 'thruster':
          this.cb.onThruster(mapThrusterDragToVal(dx));
          break;
        case 'searchlight': {
          const next = mapSearchlightDrag(this.startSlYaw, this.startSlPitch, dx, dy);
          this.cb.onSetSearchlightAim(next.yawRad, next.pitchRad);
          break;
        }
        default:
          break;
      }
      this.tipEl.textContent = formatControlTooltip(this.activeControl, this.state);
      return;
    }

    const now = performance.now();
    if (e.pointerType !== 'touch' && now - this.lastHoverRayMs >= 32) {
      this.lastHoverRayMs = now;
      this.setHovered(this.raycastControl(e));
    }
  }

  private handlePointerEnd(e: PointerEvent): void {
    if (e.pointerId !== this.activePointerId || !this.activeControl) return;
    const ctrl = this.activeControl;
    const isClick = this.movedPx < 6;
    const now = performance.now();

    if (this.dom.hasPointerCapture?.(e.pointerId)) {
      this.dom.releasePointerCapture(e.pointerId);
    }

    this.activeControl = null;
    this.activePointerId = null;

    if (ctrl === 'horn') {
      this.cb.onHornHold(false);
    } else if (ctrl === 'thruster') {
      this.cb.onThruster(null);
    } else if (isClick) {
      if (ctrl === 'autopilot') {
        this.cb.onCycleAutopilot();
      } else if (ctrl === 'searchlight') {
        this.cb.onToggleSearchlight();
      } else if (ctrl === 'wiper') {
        this.cb.onCycleWiper?.();
      } else if (ctrl === 'mfd_radar') {
        this.cb.onFocusMfd?.('radar');
      } else if (ctrl === 'mfd_sounder') {
        this.cb.onFocusMfd?.('sounder');
      } else if (ctrl === 'mfd_ecdis') {
        this.cb.onFocusMfd?.('ecdis');
      } else if (ctrl === 'helm') {
        if (now - this.lastHelmClickMs < 340) {
          this.cb.onRudder(0);
          this.lastHelmClickMs = -Infinity;
        } else {
          this.lastHelmClickMs = now;
        }
      }
    }

    this.dom.style.cursor = this.hoveredControl ? 'grab' : '';
    if (!this.hoveredControl) this.tipEl.classList.remove('show');
  }

  private releaseActive(): void {
    const prev = this.activeControl;
    this.activeControl = null;
    this.activePointerId = null;
    if (prev === 'horn') this.cb.onHornHold(false);
    if (prev === 'thruster') this.cb.onThruster(null);
    this.dom.style.cursor = '';
    this.tipEl.classList.remove('show');
  }

  dispose(): void {
    this.releaseActive();
    this.dom.removeEventListener('pointermove', this.onMoveBound);
    this.dom.removeEventListener('pointerup', this.onUpBound);
    this.dom.removeEventListener('pointercancel', this.onUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.tipEl.remove();
  }
}
