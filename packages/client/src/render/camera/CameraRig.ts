// Camera modes: orbit-follow (default), chase, bridge, top-down chart view.
// Framing scales automatically with vessel length.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export const CAMERA_MODES = ['orbit', 'chase', 'bridge', 'top'] as const;
export type CameraMode = (typeof CAMERA_MODES)[number];

export class CameraRig {
  mode: CameraMode = 'orbit';
  private readonly controls: OrbitControls;
  private readonly lastTarget = new THREE.Vector3();
  private hasTarget = false;
  private needsOrbitSeat = true;
  private topHeight = 900;
  private vesselLength = 61;
  private focusForwardM = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
  ) {
    this.controls = new OrbitControls(camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 25;
    this.controls.maxDistance = 4000;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
    this.controls.enablePan = false;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_ROTATE,
    };
    camera.position.set(-90, 45, 120);

    dom.addEventListener('wheel', (e) => {
      if (this.mode === 'top') this.topHeight = THREE.MathUtils.clamp(this.topHeight * (1 + e.deltaY * 0.001), 150, 15000);
    });

    let lastPinchDist = 0;
    const pinchDist = (e: TouchEvent) => {
      const a = e.touches[0]!;
      const b = e.touches[1]!;
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };
    dom.addEventListener(
      'touchstart',
      (e) => {
        if (this.mode === 'top' && e.touches.length === 2) lastPinchDist = pinchDist(e);
      },
      { passive: true },
    );
    dom.addEventListener(
      'touchmove',
      (e) => {
        if (this.mode === 'top' && e.touches.length === 2) {
          e.preventDefault();
          const d = pinchDist(e);
          if (lastPinchDist > 0 && d > 0) {
            this.topHeight = THREE.MathUtils.clamp(this.topHeight * (lastPinchDist / d), 150, 15000);
          }
          lastPinchDist = d;
        }
      },
      { passive: false },
    );
    dom.addEventListener(
      'touchend',
      (e) => {
        if (e.touches.length < 2) lastPinchDist = 0;
      },
      { passive: true },
    );
  }

  setVesselLength(lengthM: number): void {
    this.vesselLength = Math.max(lengthM, 20);
    this.controls.minDistance = Math.max(12, this.vesselLength * 0.16);
    this.needsOrbitSeat = true;
  }

  setFocusOffsetForward(forwardM: number): void {
    this.focusForwardM = forwardM;
  }

  cycle(): void {
    const i = CAMERA_MODES.indexOf(this.mode);
    this.setMode(CAMERA_MODES[(i + 1) % CAMERA_MODES.length]!);
  }

  resetTarget(): void {
    this.hasTarget = false;
    this.needsOrbitSeat = true;
  }

  /** Shifts camera & orbit target in world coordinates when re-anchoring between lake origins. */
  shiftOrigin(dx: number, dz: number, dy = 0): void {
    if (!this.hasTarget) return;
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this.camera.position.z += dz;
    this.controls.target.x += dx;
    this.controls.target.y += dy;
    this.controls.target.z += dz;
    this.lastTarget.x += dx;
    this.lastTarget.y += dy;
    this.lastTarget.z += dz;
  }

  setMode(m: CameraMode): void {
    this.mode = m;
    this.controls.enabled = m === 'orbit';
    this.camera.up.set(0, 1, 0);
    this.camera.fov = m === 'bridge' ? 65 : 55;
    this.camera.updateProjectionMatrix();
    if (m === 'orbit') {
      this.needsOrbitSeat = true;
    }
  }

  update(ship: THREE.Object3D, bridgeEye: THREE.Vector3, dt: number): void {
    ship.updateMatrixWorld(true);
    const L = this.vesselLength;
    const focusY = Math.max(2.0, L * 0.06);
    const target =
      this.focusForwardM !== 0
        ? ship.localToWorld(this.tmp.set(0, focusY, -this.focusForwardM))
        : this.tmp.copy(ship.position).setY(ship.position.y + focusY);

    switch (this.mode) {
      case 'orbit': {
        if (this.needsOrbitSeat || !this.hasTarget) {
          this.camera.position.copy(
            ship.localToWorld(this.tmp2.set(-1.05 * L, 0.52 * L, 1.72 * L - this.focusForwardM)),
          );
          this.needsOrbitSeat = false;
        } else {
          this.camera.position.add(this.tmp2.copy(target).sub(this.lastTarget));
        }
        this.controls.target.copy(target);
        this.controls.update();
        break;
      }
      case 'chase': {
        const desired = ship.localToWorld(this.tmp2.set(0, 0.45 * L, 1.8 * L - this.focusForwardM));
        const k = 1 - Math.exp(-dt * 2.5);
        this.camera.position.lerp(desired, this.hasTarget ? k : 1);
        this.camera.lookAt(
          ship.localToWorld(new THREE.Vector3(0, Math.min(4, Math.max(1.8, L * 0.12)), -0.65 * L - this.focusForwardM)),
        );
        break;
      }
      case 'bridge': {
        this.camera.position.copy(ship.localToWorld(this.tmp2.copy(bridgeEye)));
        const look = ship.localToWorld(new THREE.Vector3(bridgeEye.x, bridgeEye.y - 4, bridgeEye.z - 250));
        this.camera.lookAt(look);
        break;
      }
      case 'top': {
        this.camera.position.set(target.x, ship.position.y + this.topHeight, target.z + 0.01);
        this.camera.up.set(0, 0, -1); // north up
        this.camera.lookAt(target.x, ship.position.y, target.z);
        break;
      }
    }
    this.lastTarget.copy(target);
    this.hasTarget = true;
  }
}
