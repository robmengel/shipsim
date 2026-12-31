// Camera modes: orbit-follow (default), chase, bridge, top-down chart view.
// Framing scales automatically with vessel length.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { computeHorizonStabilizedCompensation } from '../vessels/pilothouseWeather';

const CAMERA_MODES = ['orbit', 'chase', 'bridge', 'top'] as const;
export type CameraMode = (typeof CAMERA_MODES)[number];
export type BridgeStation = 'center' | 'port' | 'stbd';

export class CameraRig {
  mode: CameraMode = 'orbit';
  bridgeStation: BridgeStation = 'center';
  private readonly controls: OrbitControls;
  private readonly lastTarget = new THREE.Vector3();
  private hasTarget = false;
  private needsOrbitSeat = true;
  private topHeight = 900;
  private vesselLength = 61;
  private vesselBeam = 16;
  private bridgeWingHalfSpan: number | null = null;
  private bridgeEyeForwardOffset = 0;
  private focusForwardM = 0;
  private bridgeYawRad = 0;
  private bridgePitchRad = -0.02;
  private bridgeStationBlend = 0;
  private horizonStabilized = false;
  private bridgeDragging = false;
  private bridgeDragPointerId: number | null = null;
  private bridgeDragX = 0;
  private bridgeDragY = 0;
  private bridgePointerFilter: ((e: PointerEvent) => boolean) | null = null;
  private bridgeDblClickFilter: (() => boolean) | null = null;
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmp3 = new THREE.Vector3();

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
      if (this.mode === 'top') {
        const minH = this.vesselLength < 12 ? 40 : 150;
        this.topHeight = THREE.MathUtils.clamp(this.topHeight * (1 + e.deltaY * 0.001), minH, 15000);
      }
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
            const minH = this.vesselLength < 12 ? 40 : 150;
            this.topHeight = THREE.MathUtils.clamp(this.topHeight * (lastPinchDist / d), minH, 15000);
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

    dom.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'bridge') return;
      if (e.pointerType !== 'touch' && e.button !== 0) return;
      if (this.bridgePointerFilter?.(e)) return;
      this.bridgeDragging = true;
      this.bridgeDragPointerId = e.pointerId;
      this.bridgeDragX = e.clientX;
      this.bridgeDragY = e.clientY;
    });
    dom.addEventListener('pointermove', (e) => {
      if (!this.bridgeDragging || e.pointerId !== this.bridgeDragPointerId || this.mode !== 'bridge') return;
      const dx = e.clientX - this.bridgeDragX;
      const dy = e.clientY - this.bridgeDragY;
      this.bridgeDragX = e.clientX;
      this.bridgeDragY = e.clientY;
      this.bridgeYawRad = THREE.MathUtils.clamp(this.bridgeYawRad + dx * 0.0045, -2.18, 2.18);
      this.bridgePitchRad = THREE.MathUtils.clamp(this.bridgePitchRad - dy * 0.0035, -0.78, 0.46);
    });
    const endBridgeDrag = (e: PointerEvent) => {
      if (e.pointerId === this.bridgeDragPointerId) {
        this.bridgeDragging = false;
        this.bridgeDragPointerId = null;
      }
    };
    dom.addEventListener('pointerup', endBridgeDrag);
    dom.addEventListener('pointercancel', endBridgeDrag);
    dom.addEventListener('dblclick', () => {
      if (this.mode !== 'bridge') return;
      if (this.bridgeDblClickFilter?.()) return;
      this.resetBridgeLook();
    });
  }

  setVesselLength(lengthM: number): void {
    this.vesselLength = lengthM < 15 ? Math.max(lengthM, 4.0) : Math.max(lengthM, 20);
    this.controls.minDistance =
      this.vesselLength < 12 ? Math.max(2.6, this.vesselLength * 0.6) : Math.max(12, this.vesselLength * 0.16);
    this.camera.near = this.mode === 'bridge' ? 0.12 : this.vesselLength < 12 ? 0.2 : 1.5;
    this.camera.updateProjectionMatrix();
    this.needsOrbitSeat = true;
  }

  setVesselBeam(beamM: number): void {
    this.vesselBeam = Math.max(beamM, 4);
  }

  setBridgeWingHalfSpan(halfSpanM: number | null): void {
    this.bridgeWingHalfSpan = halfSpanM;
  }

  setBridgeEyeForwardOffset(forwardM: number): void {
    this.bridgeEyeForwardOffset = Math.max(0, forwardM);
  }

  setBridgePointerFilter(
    onPointerDown: ((e: PointerEvent) => boolean) | null,
    shouldIgnoreDblClick?: (() => boolean) | null,
  ): void {
    this.bridgePointerFilter = onPointerDown;
    this.bridgeDblClickFilter = shouldIgnoreDblClick ?? null;
  }

  setBridgeStation(station: BridgeStation): void {
    this.bridgeStation = station;
  }

  setHorizonStabilized(enabled: boolean): void {
    this.horizonStabilized = enabled;
  }

  isHorizonStabilized(): boolean {
    return this.horizonStabilized;
  }

  resetBridgeLook(): void {
    this.bridgeYawRad = 0;
    this.bridgePitchRad = -0.02;
  }

  getBridgeLookDeg(): { yawDeg: number; pitchDeg: number; station: BridgeStation } {
    return {
      yawDeg: THREE.MathUtils.radToDeg(this.bridgeYawRad),
      pitchDeg: THREE.MathUtils.radToDeg(this.bridgePitchRad),
      station: this.bridgeStation,
    };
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
    this.bridgeStation = 'center';
    this.bridgeStationBlend = 0;
    this.resetBridgeLook();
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
    this.bridgeDragging = false;
    this.bridgeDragPointerId = null;
    this.controls.enabled = m === 'orbit';
    this.camera.up.set(0, 1, 0);
    this.camera.fov = m === 'bridge' ? 65 : 55;
    this.camera.near = m === 'bridge' ? 0.12 : this.vesselLength < 12 ? 0.2 : 1.5;
    this.camera.updateProjectionMatrix();
    if (m === 'orbit') {
      this.needsOrbitSeat = true;
    }
  }

  update(ship: THREE.Object3D, bridgeEye: THREE.Vector3, dt: number): void {
    ship.updateMatrixWorld(true);
    const L = this.vesselLength;
    const focusY = L < 12 ? Math.max(0.45, L * 0.12) : Math.max(2.0, L * 0.06);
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
          ship.localToWorld(
            new THREE.Vector3(0, L < 12 ? 0.55 : Math.min(4, Math.max(1.8, L * 0.12)), -0.65 * L - this.focusForwardM),
          ),
        );
        break;
      }
      case 'bridge': {
        const targetBlend = this.bridgeStation === 'port' ? -1 : this.bridgeStation === 'stbd' ? 1 : 0;
        const k = 1 - Math.exp(-Math.max(dt, 0) * 9);
        this.bridgeStationBlend += (targetBlend - this.bridgeStationBlend) * k;
        const wingSpan = this.bridgeWingHalfSpan ?? this.vesselBeam * 0.48 + 0.6;
        const wingX = this.bridgeStationBlend * wingSpan;
        const ex = bridgeEye.x + wingX;
        const ey = bridgeEye.y;
        const ez = bridgeEye.z - this.bridgeEyeForwardOffset;
        const { pitchCompRad } = computeHorizonStabilizedCompensation(
          ship.rotation.x,
          -ship.rotation.z,
          this.horizonStabilized,
        );
        const effPitch = this.bridgePitchRad + pitchCompRad;
        const cosP = Math.cos(effPitch);
        const dx = Math.sin(this.bridgeYawRad) * cosP;
        const dy = Math.sin(effPitch);
        const dz = -Math.cos(this.bridgeYawRad) * cosP;
        this.camera.position.copy(ship.localToWorld(this.tmp2.set(ex, ey, ez)));
        const look = ship.localToWorld(this.tmp3.set(ex + dx * 250, ey + dy * 250, ez + dz * 250));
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
