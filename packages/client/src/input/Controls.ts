// Maps keyboard (and basic gamepad) to ControlInput plus discrete UI actions.
//
//   W / S, ↑ / ↓   engine order ±10% (telegraph-style steps)
//   X              engine stop
//   A / D, ← / →   wheel: move rudder command while held
//   Space          rudder midships
//   Q / E          bow thruster to port / starboard (hold)
//   C              cycle camera      [ / ]  time compression
//   P              pause             R      reset
//   H              toggle help

import { SIM_CONSTANTS } from '@shipsim/sim-core/shared/constants';
import { NEUTRAL_INPUT, type ControlInput } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import { clamp } from '@shipsim/sim-core/sim/core/math';

export type UiAction =
  | 'camera'
  | 'toggleCoupling'
  | 'lockAction'
  | 'timeUp'
  | 'timeDown'
  | 'timeCycle'
  | 'pause'
  | 'reset'
  | 'help'
  | 'chart'
  | 'chartExpand'
  | 'chartZoomIn'
  | 'chartZoomOut'
  | 'contracts'
  | 'logbook'
  | 'toggleSearchlight'
  | 'toggleSubmerge'
  | 'fireTorpedoBow'
  | 'fireTorpedoStern'
  | 'helmConsole'
  | 'radarToggle'
  | 'sounderToggle'
  | 'vhfToggle'
  | 'autopilotToggle'
  | 'autopilotTrack'
  | 'apHeadingLeft'
  | 'apHeadingRight'
  | 'apHeadingLeftBig'
  | 'apHeadingRightBig'
  | 'bridgeStationPort'
  | 'bridgeStationCenter'
  | 'bridgeStationStbd';

const ACTION_KEYS: Record<string, UiAction> = {
  KeyC: 'camera',
  KeyF: 'toggleSearchlight',
  KeyV: 'toggleSubmerge',
  KeyT: 'fireTorpedoBow',
  KeyG: 'fireTorpedoStern',
  KeyU: 'toggleCoupling',
  KeyL: 'lockAction',
  KeyN: 'helmConsole',
  KeyY: 'sounderToggle',
  KeyO: 'autopilotToggle',
  Comma: 'apHeadingLeft',
  Period: 'apHeadingRight',
  Digit1: 'bridgeStationPort',
  Digit2: 'bridgeStationCenter',
  Digit3: 'bridgeStationStbd',
  BracketRight: 'timeUp',
  BracketLeft: 'timeDown',
  KeyP: 'pause',
  KeyR: 'reset',
  KeyH: 'help',
  Slash: 'help',
  KeyK: 'contracts',
  KeyJ: 'logbook',
  KeyM: 'chart',
  Tab: 'chartExpand',
  Equal: 'chartZoomIn',
  Minus: 'chartZoomOut',
};

export class Controls {
  readonly input: ControlInput = { ...NEUTRAL_INPUT };
  private readonly held = new Set<string>();
  private touchThruster: number | null = null;
  private touchHorn = false;
  private lastHornHeld = false;
  private dirty = true;
  private aimDirty = false;
  searchlightOn = false;
  searchlightYawRad = 0;
  searchlightPitchRad = 0;
  submerge = false;
  onAction: (a: UiAction) => void = () => {};
  onAudioGesture: () => void = () => {};
  onManualRudder: () => void = () => {};

  constructor(
    target: Window,
    private maxRudder = 35 * DEG,
  ) {
    target.addEventListener('keydown', (e) => this.keyDown(e));
    target.addEventListener('keyup', (e) => this.held.delete(e.code));
    target.addEventListener('blur', () => {
      this.held.clear();
      this.setTouchThruster(null);
      this.setTouchHorn(false);
    });
  }

  get hornHeld(): boolean {
    return this.touchHorn || this.held.has('KeyB');
  }

  setTouchHorn(active: boolean): void {
    if (this.touchHorn !== active) {
      this.touchHorn = active;
      this.dirty = true;
    }
  }

  toggleSearchlight(force?: boolean): void {
    const next = force ?? !this.searchlightOn;
    if (next !== this.searchlightOn) {
      this.searchlightOn = next;
      this.dirty = true;
    }
  }

  toggleSubmerge(force?: boolean): void {
    const next = force ?? !this.submerge;
    if (next !== this.submerge) {
      this.submerge = next;
      this.dirty = true;
    }
  }

  setSearchlightAim(yawRad: number, pitchRad: number): void {
    const nextYaw = clamp(yawRad, -2.35, 2.35);
    const nextPitch = clamp(pitchRad, -0.55, 0.25);
    if (Math.abs(nextYaw - this.searchlightYawRad) > 1e-4 || Math.abs(nextPitch - this.searchlightPitchRad) > 1e-4) {
      this.searchlightYawRad = nextYaw;
      this.searchlightPitchRad = nextPitch;
      this.aimDirty = true;
    }
  }

  consumeAimDirty(): boolean {
    const was = this.aimDirty;
    this.aimDirty = false;
    return was;
  }

  setMaxRudder(maxRudderRad: number): void {
    this.maxRudder = maxRudderRad;
    this.input.rudder = clamp(this.input.rudder, -maxRudderRad, maxRudderRad);
  }

  reset(): void {
    Object.assign(this.input, NEUTRAL_INPUT);
    this.touchThruster = null;
    this.touchHorn = false;
    this.lastHornHeld = false;
    this.searchlightOn = false;
    this.searchlightYawRad = 0;
    this.searchlightPitchRad = 0;
    this.submerge = false;
    this.dirty = true;
    this.aimDirty = true;
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey) return;
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    this.onAudioGesture();
    const code = e.code;
    if (code === 'Space' || code === 'Tab' || code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    this.held.add(code);

    if (e.shiftKey) {
      if (code === 'Space') {
        this.setSearchlightAim(0, 0);
        return;
      }
      if (code === 'KeyW' || code === 'ArrowUp' || code === 'KeyS' || code === 'ArrowDown') {
        return;
      }
      if (code === 'Slash') {
        this.onAction('help');
        return;
      }
      if (code === 'KeyT') {
        this.onAction('fireTorpedoStern');
        return;
      }
      if (code === 'Comma') {
        this.onAction('apHeadingLeftBig');
        return;
      }
      if (code === 'Period') {
        this.onAction('apHeadingRightBig');
        return;
      }
      if (code === 'KeyO') {
        this.onAction('autopilotTrack');
        return;
      }
      if (code === 'KeyN') {
        this.onAction('radarToggle');
        return;
      }
      if (code === 'KeyV') {
        this.onAction('vhfToggle');
        return;
      }
    }

    const step = SIM_CONSTANTS.throttleStep;
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.setThrottle(this.input.throttle + step);
        return;
      case 'KeyS':
      case 'ArrowDown':
        this.setThrottle(this.input.throttle - step);
        return;
      case 'KeyX':
        this.setThrottle(0);
        return;
      case 'Space':
        this.setRudder(0);
        return;
    }
    const action = ACTION_KEYS[code];
    if (action) this.onAction(action);
  }

  setThrottle(t: number): void {
    const next = Math.round(clamp(t, -1, 1) * 10) / 10;
    if (next !== this.input.throttle) {
      this.input.throttle = next;
      this.dirty = true;
    }
  }

  setRudder(rad: number): void {
    this.onManualRudder();
    const next = clamp(rad, -this.maxRudder, this.maxRudder);
    if (next !== this.input.rudder) {
      this.input.rudder = next;
      this.dirty = true;
    }
  }

  /** Applies autopilot rudder without triggering manual helm override. */
  setAutopilotRudder(rad: number, minDeltaRad = 0.0044): boolean {
    const next = clamp(rad, -this.maxRudder, this.maxRudder);
    if (Math.abs(next - this.input.rudder) >= minDeltaRad || (next === 0 && this.input.rudder !== 0)) {
      this.input.rudder = next;
      return true;
    }
    return false;
  }

  setTouchThruster(val: number | null): void {
    this.touchThruster = val === null ? null : clamp(val, -1, 1);
    const next = this.touchThruster ?? 0;
    if (next !== this.input.thruster) {
      this.input.thruster = next;
      this.dirty = true;
    }
  }

  triggerAction(action: UiAction): void {
    this.onAction(action);
  }

  /** Call once per frame. Returns true if the input changed and should be sent. */
  update(dt: number): boolean {
    const h = this.held;
    const shift = h.has('ShiftLeft') || h.has('ShiftRight');
    const left = h.has('KeyA') || h.has('ArrowLeft');
    const right = h.has('KeyD') || h.has('ArrowRight');
    const up = h.has('KeyW') || h.has('ArrowUp');
    const down = h.has('KeyS') || h.has('ArrowDown');

    if (shift) {
      const dYaw = ((right ? 1 : 0) - (left ? 1 : 0)) * 1.25 * dt;
      const dPitch = ((up ? 1 : 0) - (down ? 1 : 0)) * 0.75 * dt;
      if (dYaw !== 0 || dPitch !== 0) {
        this.setSearchlightAim(this.searchlightYawRad + dYaw, this.searchlightPitchRad + dPitch);
      }
    } else if (left !== right) {
      this.onManualRudder();
      const rate = SIM_CONSTANTS.rudderInputRateDeg * DEG * dt;
      this.input.rudder = clamp(this.input.rudder + (right ? rate : -rate), -this.maxRudder, this.maxRudder);
      this.dirty = true;
    }

    const kbThr = (h.has('KeyE') ? 1 : 0) - (h.has('KeyQ') ? 1 : 0);
    const thr = this.touchThruster ?? kbThr;
    if (thr !== this.input.thruster) {
      this.input.thruster = thr;
      this.dirty = true;
    }

    const curHorn = this.hornHeld;
    if (curHorn !== this.lastHornHeld) {
      this.lastHornHeld = curHorn;
      this.dirty = true;
    }

    this.pollGamepad();

    const was = this.dirty;
    this.dirty = false;
    return was;
  }

  /** Right stick X = rudder (absolute); left stick Y nudges engine order. */
  private gpThrottleAcc = 0;
  private pollGamepad(): void {
    const gp = navigator.getGamepads?.().find((g) => g);
    if (!gp) return;
    const dz = (x: number) => (Math.abs(x) < 0.15 ? 0 : x);
    const rx = dz(gp.axes[2] ?? 0);
    if (rx !== 0) {
      this.onManualRudder();
      this.input.rudder = rx * this.maxRudder;
      this.dirty = true;
    }
    const ly = dz(gp.axes[1] ?? 0);
    this.gpThrottleAcc += -ly * 0.02;
    if (Math.abs(this.gpThrottleAcc) >= SIM_CONSTANTS.throttleStep) {
      this.setThrottle(this.input.throttle + Math.sign(this.gpThrottleAcc) * SIM_CONSTANTS.throttleStep);
      this.gpThrottleAcc = 0;
    }
  }
}
