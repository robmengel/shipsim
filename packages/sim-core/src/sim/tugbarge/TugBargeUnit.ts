// Combined unit: tug + barge with a pluggable coupling (ITB rigid notch, ATB pinned notch, or hawser).
// Exposes the same control & step interface as a Vessel.

import type { SimEvent } from '../../shared/events';
import { NEUTRAL_INPUT, type ControlInput, type CouplingSnapshot, type CouplingType } from '../../shared/types';
import { DEG, KNOT } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import type { BerthSystem } from '../berths/BerthSystem';
import { wrap2Pi, wrapPi } from '../core/math';
import type { Environment } from '../environment/Environment';
import type { Forces3 } from '../hydro/Maneuvering';
import type { LockSystem } from '../locks/LockSystem';
import { Vessel, type StepContext, type Vec6 } from '../vessel/Vessel';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { Geo } from '../world/Geo';
import {
  createCouplingState,
  isCouplingActive,
  stepCouplingLimits,
  type CouplingRuntimeState,
} from './CouplingLimits';
import { BARGE_BOW_FRAC, TUG_BITT_FRAC, computeHawserForces } from './couplings/Hawser';
import { createPinnedNotchState, stepPinnedNotchVertical, type PinnedNotchState } from './couplings/PinnedNotch';
import { notchGeometry, stepRigidNotchVertical } from './couplings/RigidNotch';

export interface TugBargeSpawn {
  east: number;
  north: number;
  psi: number;
  speedKn?: number;
}

const SHELTERED_TUG_DRAG_SCALE = 0.35;

export class TugBargeUnit {
  readonly tug: Vessel;
  readonly barge: Vessel;
  readonly coupling: CouplingRuntimeState = createCouplingState();
  readonly pinnedState: PinnedNotchState = createPinnedNotchState();

  constructor(
    readonly id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    readonly couplingType: CouplingType,
    spawn: TugBargeSpawn,
    public hawserLengthM = 90,
  ) {
    const u0 = (spawn.speedKn ?? 0) * KNOT;
    const s = Math.sin(spawn.psi);
    const c = Math.cos(spawn.psi);

    const dummyTug = new Vessel(id, tugDef, { east: 0, north: 0, psi: spawn.psi, u: u0, v: 0, r: 0 });
    const dummyBarge = new Vessel(`${id}-barge`, bargeDef, {
      east: 0,
      north: 0,
      psi: spawn.psi,
      u: u0,
      v: 0,
      r: 0,
    });

    if (couplingType === 'itb' || couplingType === 'atb') {
      const geom = notchGeometry(dummyBarge, dummyTug);
      const mTot = dummyBarge.mass + dummyTug.mass;
      const xB = (geom.centerDistM * dummyTug.mass) / mTot;
      const xT = xB - geom.centerDistM;
      dummyBarge.state.east = spawn.east + xB * s;
      dummyBarge.state.north = spawn.north + xB * c;
      dummyTug.state.east = spawn.east + xT * s;
      dummyTug.state.north = spawn.north + xT * c;
    } else {
      const span = Math.max(hawserLengthM * 0.985, 20);
      const centerDist = -TUG_BITT_FRAC * dummyTug.L + span + BARGE_BOW_FRAC * dummyBarge.L;
      dummyTug.state.east = spawn.east;
      dummyTug.state.north = spawn.north;
      dummyBarge.state.east = spawn.east - centerDist * s;
      dummyBarge.state.north = spawn.north - centerDist * c;
    }

    this.tug = dummyTug;
    this.barge = dummyBarge;
  }

  get bargeId(): string {
    return this.barge.id;
  }

  get isNotchMode(): boolean {
    return this.couplingType === 'itb' || this.couplingType === 'atb';
  }

  get isNotchCoupled(): boolean {
    return this.isNotchMode && isCouplingActive(this.coupling.status);
  }

  setInput(input: ControlInput): void {
    this.tug.setInput(input);
    if (this.isNotchCoupled) {
      this.barge.setInput({ throttle: 0, rudder: 0, thruster: input.thruster });
    } else {
      this.barge.setInput(NEUTRAL_INPUT);
    }
  }

  /** Disconnects active coupling or re-engages if aligned within capture tolerances. */
  toggleCoupling(): boolean {
    if (isCouplingActive(this.coupling.status)) {
      this.coupling.status = 'disconnected';
      this.coupling.loadRatio = 0;
      this.coupling.forceN = 0;
      this.barge.setInput(NEUTRAL_INPUT);
      if (this.isNotchMode) {
        this.tug.state.u -= 0.45;
      }
      return true;
    }

    if (this.isNotchMode) {
      const geom = notchGeometry(this.barge, this.tug);
      const bs = this.barge.state;
      const ts = this.tug.state;
      const pinBe = bs.east + geom.xBargePin * Math.sin(bs.psi);
      const pinBn = bs.north + geom.xBargePin * Math.cos(bs.psi);
      const pinTe = ts.east + geom.xTugPin * Math.sin(ts.psi);
      const pinTn = ts.north + geom.xTugPin * Math.cos(ts.psi);
      const dist = Math.hypot(pinTe - pinBe, pinTn - pinBn);
      const dPsi = Math.abs(wrapPi(ts.psi - bs.psi));
      if (dist <= 18 && dPsi <= 25 * DEG) {
        ts.psi = bs.psi;
        ts.east = bs.east - geom.centerDistM * Math.sin(bs.psi);
        ts.north = bs.north - geom.centerDistM * Math.cos(bs.psi);
        ts.u = 0.5 * (bs.u + ts.u);
        ts.v = bs.v - bs.r * geom.centerDistM;
        ts.r = bs.r;
        this.pinnedState.pitch = this.barge.pitch;
        this.pinnedState.pitchVel = 0;
        this.coupling.status = 'coupled';
        this.coupling.fatigue = 0;
        this.coupling.relPitchRad = 0;
        this.barge.setInput({ throttle: 0, rudder: 0, thruster: this.tug.input.thruster });
        return true;
      }
      return false;
    }

    // Hawser re-connection if within slack capture distance.
    const xT = TUG_BITT_FRAC * this.tug.L;
    const xB = BARGE_BOW_FRAC * this.barge.L;
    const ts = this.tug.state;
    const bs = this.barge.state;
    const eT = ts.east + xT * Math.sin(ts.psi);
    const nT = ts.north + xT * Math.cos(ts.psi);
    const eB = bs.east + xB * Math.sin(bs.psi);
    const nB = bs.north + xB * Math.cos(bs.psi);
    const d = Math.hypot(eT - eB, nT - nB);
    if (d <= this.hawserLengthM * 1.15) {
      this.coupling.status = 'coupled';
      this.coupling.fatigue = 0;
      return true;
    }
    return false;
  }

  step(
    dt: number,
    geo?: Geo,
    depthField?: DepthField | null,
    env?: Environment | null,
    simTime = 0,
    lockSystem: LockSystem | null = null,
    berthSystem: BerthSystem | null = null,
    onSimEvent?: (ev: SimEvent) => void,
  ): void {
    if (!this.isNotchCoupled) {
      this.barge.setInput(NEUTRAL_INPUT);
    }
    const tugCtx = this.tug.prepareStep(dt, geo, depthField, env, simTime, undefined, lockSystem, berthSystem);
    const bargeCtx = this.barge.prepareStep(dt, geo, depthField, env, simTime, undefined, lockSystem, berthSystem);

    // Mirror remote barge bow thruster actuator onto tug for clean HUD/snapshot readout.
    this.tug.act.thruster = this.isNotchCoupled ? this.barge.act.thruster : 0;

    if (!tugCtx || !bargeCtx || dt <= 0) {
      // Even at dt = 0 (initial snapshot), compute clean initial coupling span/pitch.
      if (this.isNotchCoupled) {
        if (this.couplingType === 'itb') {
          stepRigidNotchVertical(this.barge, this.tug, this.tug.heave, this.tug.pitch, 0);
        } else {
          stepPinnedNotchVertical(this.pinnedState, this.barge, this.tug, null, 0, 0);
        }
      } else if (this.couplingType === 'hawser' && isCouplingActive(this.coupling.status)) {
        const res = this.evalHawser();
        this.coupling.loadRatio = res.loadRatio;
        this.coupling.forceN = res.tensionN;
        this.coupling.hawserSpanM = res.spanM;
      }
      return;
    }

    if (this.isNotchCoupled) {
      const horizPinForceN = this.stepNotchComposite(dt, tugCtx, bargeCtx);
      const vert =
        this.couplingType === 'itb'
          ? stepRigidNotchVertical(
              this.barge,
              this.tug,
              tugCtx.sea?.heave ?? this.tug.heave,
              tugCtx.sea?.pitch ?? this.tug.pitch,
              horizPinForceN,
            )
          : stepPinnedNotchVertical(
              this.pinnedState,
              this.barge,
              this.tug,
              tugCtx.sea,
              horizPinForceN,
              dt,
            );
      const prevStatus = this.coupling.status;
      stepCouplingLimits(
        this.coupling,
        this.couplingType,
        vert.loadRatio,
        vert.forceN,
        vert.relPitchRad,
        dt,
      );
      if (isCouplingActive(prevStatus) && !isCouplingActive(this.coupling.status)) {
        // Pins sheared / retracted: ease tug slightly astern clear of the notch.
        this.barge.setInput(NEUTRAL_INPUT);
        this.tug.state.u -= 0.6;
      }
    } else if (this.couplingType === 'hawser' && isCouplingActive(this.coupling.status)) {
      this.stepHawserCoupled(dt, tugCtx, bargeCtx);
      const res = this.evalHawser();
      stepCouplingLimits(
        this.coupling,
        'hawser',
        res.loadRatio,
        res.tensionN,
        0,
        dt,
        res.spanM,
      );
    } else {
      // Disconnected or parted: integrate independently.
      this.tug.integrate(dt, tugCtx);
      this.barge.integrate(dt, bargeCtx);
      if (this.isNotchMode) {
        this.enforceNotchBulkheadContact();
      }
      if (this.couplingType === 'hawser') {
        const res = this.evalHawser();
        this.coupling.hawserSpanM = res.spanM;
        this.coupling.forceN = 0;
        this.coupling.loadRatio = 0;
      }
    }

    this.tug.finishDamageStep(dt, tugCtx, onSimEvent);
    this.barge.finishDamageStep(dt, bargeCtx, onSimEvent);
  }

  /**
   * Exact composite 3DOF RK4 about the combined rigid tug+barge mass center G,
   * returning the horizontal pin reaction magnitude (N) between tug and barge.
   */
  private stepNotchComposite(dt: number, tugCtx: StepContext, bargeCtx: StepContext): number {
    const t = this.tug;
    const b = this.barge;
    const geom = notchGeometry(b, t);
    const d = geom.centerDistM;
    const mTot = b.mass + t.mass;
    const xB = (d * t.mass) / mTot;
    const xT = xB - d;

    const bs = b.state;
    const ts = t.state;
    const sInit = Math.sin(bs.psi);
    const cInit = Math.cos(bs.psi);
    // Start composite state cleanly from the barge + rigidly attached tug.
    const y0: Vec6 = [
      bs.east - xB * sInit,
      bs.north - xB * cInit,
      bs.psi,
      bs.u,
      bs.v - bs.r * xB,
      bs.r,
    ];

    const mbx = b.mass + b.mxA;
    const mtx = t.mass + t.mxA;
    const mby = b.mass + b.myA * bargeCtx.shallow.myMult;
    const mty = t.mass + t.myA * tugCtx.shallow.myMult;
    const izB = b.Iz + b.JzA * bargeCtx.shallow.jzMult;
    const izT = t.Iz + t.JzA * tugCtx.shallow.jzMult;

    const Mx = mbx + mtx;
    const My = mby + mty;
    const Sy = mby * xB + mty * xT;
    const Sx = mbx * xB + mtx * xT;
    const Izz = izB + mby * xB * xB + izT + mty * xT * xT;
    const det = Math.max(My * Izz - Sy * Sy, 1);

    const compDerivs = (s: Vec6): Vec6 => {
      const [ce, cn, psi, uc, vc, r] = s;
      const sinP = Math.sin(psi);
      const cosP = Math.cos(psi);
      const vB = vc + r * xB;
      const vT = vc + r * xT;
      const fB = b.totalForcesAt(
        ce + xB * sinP,
        cn + xB * cosP,
        psi,
        uc,
        vB,
        r,
        bargeCtx.shallow,
        bargeCtx.groundingCtx,
        bargeCtx.envCtx,
        1,
        bargeCtx.lockCtx,
        1,
        bargeCtx.berthCtx,
      );
      const fT = t.totalForcesAt(
        ce + xT * sinP,
        cn + xT * cosP,
        psi,
        uc,
        vT,
        r,
        tugCtx.shallow,
        tugCtx.groundingCtx,
        tugCtx.envCtx,
        SHELTERED_TUG_DRAG_SCALE,
        tugCtx.lockCtx,
        1,
        tugCtx.berthCtx,
      );
      const xTot = fB.X + fT.X;
      const yTot = fB.Y + fT.Y;
      const nTot = fB.N + xB * fB.Y + fT.N + xT * fT.Y;

      const du = (xTot + (mby * vB + mty * vT) * r) / Mx;
      const yRhs = yTot - Mx * uc * r;
      const nRhs = nTot - Sx * uc * r;
      const dv = (Izz * yRhs - Sy * nRhs) / det;
      const dr = (My * nRhs - Sy * yRhs) / det;
      const s0 = Math.sin(psi);
      const c0 = Math.cos(psi);
      return [uc * s0 + vc * c0, uc * c0 - vc * s0, r, du, dv, dr];
    };

    const add = (a: Vec6, k: Vec6, scale: number): Vec6 => a.map((x, i) => x + k[i]! * scale) as Vec6;
    const k1 = compDerivs(y0);
    const k2 = compDerivs(add(y0, k1, dt / 2));
    const k3 = compDerivs(add(y0, k2, dt / 2));
    const k4 = compDerivs(add(y0, k3, dt));
    const out = y0.map((x, i) => x + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)) as Vec6;

    const psiNew = wrap2Pi(out[2]);
    const ucNew = out[3];
    const vcNew = out[4];
    const rNew = out[5];
    const s1 = Math.sin(psiNew);
    const c1 = Math.cos(psiNew);

    bs.east = out[0] + xB * s1;
    bs.north = out[1] + xB * c1;
    bs.psi = psiNew;
    bs.u = ucNew;
    bs.v = vcNew + rNew * xB;
    bs.r = rNew;

    ts.east = out[0] + xT * s1;
    ts.north = out[1] + xT * c1;
    ts.psi = psiNew;
    ts.u = ucNew;
    ts.v = vcNew + rNew * xT;
    ts.r = rNew;

    // Exact Newton-Euler horizontal pin reaction on tug at end of step.
    const fT = t.totalForcesAt(
      ts.east,
      ts.north,
      psiNew,
      ucNew,
      ts.v,
      rNew,
      tugCtx.shallow,
      tugCtx.groundingCtx,
      tugCtx.envCtx,
      SHELTERED_TUG_DRAG_SCALE,
      tugCtx.lockCtx,
      1,
      tugCtx.berthCtx,
    );
    const [, , , du, dv, dr] = k4;
    const xReqT = mtx * du - mty * ts.v * rNew;
    const yReqT = mty * (dv + xT * dr) + mtx * ucNew * rNew;
    return Math.hypot(xReqT - fT.X, yReqT - fT.Y);
  }

  /** Coupled 12-state RK4 integrating tug and barge connected by the catenary/elastic hawser. */
  private stepHawserCoupled(dt: number, tugCtx: StepContext, bargeCtx: StepContext): void {
    const ts = this.tug.state;
    const bs = this.barge.state;
    const tugVz = this.tug.seakeeping.heaveVel + TUG_BITT_FRAC * this.tug.L * this.tug.seakeeping.pitchVel;
    const bargeVz =
      this.barge.seakeeping.heaveVel + BARGE_BOW_FRAC * this.barge.L * this.barge.seakeeping.pitchVel;

    type Vec12 = [number, number, number, number, number, number, number, number, number, number, number, number];
    const y0: Vec12 = [
      ts.east,
      ts.north,
      ts.psi,
      ts.u,
      ts.v,
      ts.r,
      bs.east,
      bs.north,
      bs.psi,
      bs.u,
      bs.v,
      bs.r,
    ];

    const deriv12 = (y: Vec12): Vec12 => {
      const yT: Vec6 = [y[0], y[1], y[2], y[3], y[4], y[5]];
      const yB: Vec6 = [y[6], y[7], y[8], y[9], y[10], y[11]];
      const haw = computeHawserForces(
        { east: y[0], north: y[1], psi: y[2], u: y[3], v: y[4], r: y[5] },
        { east: y[6], north: y[7], psi: y[8], u: y[9], v: y[10], r: y[11] },
        this.tug.def,
        this.barge.def,
        this.tug.heave,
        this.tug.pitch,
        this.barge.heave,
        this.barge.pitch,
        this.hawserLengthM,
        undefined,
        tugVz,
        bargeVz,
      );
      const dT = this.tug.bodyDerivs(yT, tugCtx, haw.tugForce, 1);
      const dB = this.barge.bodyDerivs(yB, bargeCtx, haw.bargeForce, 1);
      return [...dT, ...dB] as Vec12;
    };

    const add = (a: Vec12, k: Vec12, s: number): Vec12 => a.map((x, i) => x + k[i]! * s) as Vec12;
    const k1 = deriv12(y0);
    const k2 = deriv12(add(y0, k1, dt / 2));
    const k3 = deriv12(add(y0, k2, dt / 2));
    const k4 = deriv12(add(y0, k3, dt));
    const out = y0.map((x, i) => x + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)) as Vec12;

    [ts.east, ts.north, ts.psi, ts.u, ts.v, ts.r] = out.slice(0, 6) as Vec6;
    [bs.east, bs.north, bs.psi, bs.u, bs.v, bs.r] = out.slice(6, 12) as Vec6;
    ts.psi = wrap2Pi(ts.psi);
    bs.psi = wrap2Pi(bs.psi);
  }

  /** Soft stop when tug noses up against the forward notch bulkhead while uncoupled. */
  private enforceNotchBulkheadContact(): void {
    const geom = notchGeometry(this.barge, this.tug);
    const bs = this.barge.state;
    const ts = this.tug.state;
    const sinB = Math.sin(bs.psi);
    const cosB = Math.cos(bs.psi);
    const sideB_e = cosB;
    const sideB_n = -sinB;
    const bowTe = ts.east + (this.tug.L / 2) * Math.sin(ts.psi);
    const bowTn = ts.north + (this.tug.L / 2) * Math.cos(ts.psi);
    const relE = bowTe - bs.east;
    const relN = bowTn - bs.north;
    const fwdInBarge = relE * sinB + relN * cosB;
    const latInBarge = relE * sideB_e + relN * sideB_n;

    const bulkheadFwd = -this.barge.L / 2 + geom.notchDepth - 0.5;
    const halfW = (this.barge.def.visual.notch?.halfWidth ?? 6.2) + 0.5;
    if (Math.abs(latInBarge) < halfW && fwdInBarge > bulkheadFwd && fwdInBarge < bulkheadFwd + 10) {
      const pen = fwdInBarge - bulkheadFwd;
      ts.east -= pen * sinB;
      ts.north -= pen * cosB;
      if (ts.u > bs.u) {
        ts.u = bs.u - 0.1;
      }
    }
  }

  private evalHawser() {
    const tugVz = this.tug.seakeeping.heaveVel + TUG_BITT_FRAC * this.tug.L * this.tug.seakeeping.pitchVel;
    const bargeVz =
      this.barge.seakeeping.heaveVel + BARGE_BOW_FRAC * this.barge.L * this.barge.seakeeping.pitchVel;
    return computeHawserForces(
      this.tug.state,
      this.barge.state,
      this.tug.def,
      this.barge.def,
      this.tug.heave,
      this.tug.pitch,
      this.barge.heave,
      this.barge.pitch,
      this.hawserLengthM,
      undefined,
      tugVz,
      bargeVz,
    );
  }

  couplingSnapshot(): CouplingSnapshot {
    return {
      type: this.couplingType,
      status: this.coupling.status,
      tugId: this.tug.id,
      bargeId: this.barge.id,
      loadRatio: this.coupling.loadRatio,
      forceN: this.coupling.forceN,
      relPitchRad: this.coupling.relPitchRad,
      fatigue: this.coupling.fatigue,
      ...(this.couplingType === 'hawser'
        ? {
            hawserLengthM: this.hawserLengthM,
            hawserSpanM: this.coupling.hawserSpanM,
          }
        : {}),
    };
  }
}
