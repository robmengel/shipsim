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
  | 'contracts';

const ACTION_KEYS: Record<string, UiAction> = {
  KeyC: 'camera',
  KeyU: 'toggleCoupling',
  KeyL: 'lockAction',
  BracketRight: 'timeUp',
  BracketLeft: 'timeDown',
  KeyP: 'pause',
  KeyR: 'reset',
  KeyH: 'help',
  KeyK: 'contracts',
  KeyM: 'chart',
  Tab: 'chartExpand',
  Equal: 'chartZoomIn',
  Minus: 'chartZoomOut',
};

export class Controls {
  readonly input: ControlInput = { ...NEUTRAL_INPUT };
  private readonly held = new Set<string>();
  private touchThruster: number | null = null;
  private dirty = true;
  onAction: (a: UiAction) => void = () => {};

  constructor(
    target: Window,
    private maxRudder = 35 * DEG,
  ) {
    target.addEventListener('keydown', (e) => this.keyDown(e));
    target.addEventListener('keyup', (e) => this.held.delete(e.code));
    target.addEventListener('blur', () => {
      this.held.clear();
      this.setTouchThruster(null);
    });
  }

  setMaxRudder(maxRudderRad: number): void {
    this.maxRudder = maxRudderRad;
    this.input.rudder = clamp(this.input.rudder, -maxRudderRad, maxRudderRad);
  }

  reset(): void {
    Object.assign(this.input, NEUTRAL_INPUT);
    this.touchThruster = null;
    this.dirty = true;
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey) return;
    if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
    const code = e.code;
    if (code === 'Space' || code === 'Tab' || code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    this.held.add(code);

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
    const next = clamp(rad, -this.maxRudder, this.maxRudder);
    if (next !== this.input.rudder) {
      this.input.rudder = next;
      this.dirty = true;
    }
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
    const left = h.has('KeyA') || h.has('ArrowLeft');
    const right = h.has('KeyD') || h.has('ArrowRight');
    if (left !== right) {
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
