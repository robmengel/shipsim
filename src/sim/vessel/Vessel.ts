// Rigid-body vessel: 3DOF manoeuvring (RK4), shallow-water corrections, Barrass squat,
// strip seakeeping (heave/pitch/roll), windage, hull-girder stress/breakup, grounding, and flooding.

import { NEUTRAL_INPUT, type ControlInput, type LockId, type VesselSnapshot } from '../../shared/types';
import { DEG, G, RHO_FRESH } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import { approach, clamp, wrap2Pi } from '../core/math';
import { createDamageState, stepDamageModel, type DamageState } from '../damage/DamageModel';
import {
  computeGroundingForces,
  computeGroundingGeometry,
  sampleGrounding,
  type GroundingSample,
} from '../damage/Grounding';
import { evaluateHullGirder } from '../damage/HullGirder';
import type { Environment } from '../environment/Environment';
import { windForces, type WindSample } from '../environment/Wind';
import { hullForces, type Forces3 } from '../hydro/Maneuvering';
import {
  createSeakeepingState,
  stepSeakeeping,
  type SeakeepingState,
  type SeakeepingStepResult,
} from '../hydro/Seakeeping';
import { DEEP_WATER_MULTIPLIERS, shallowWaterMultipliers, type ShallowMultipliers } from '../hydro/ShallowWater';
import { computeSquat, ZERO_SQUAT } from '../hydro/Squat';
import {
  computePlaningState,
  computeWakeInteractionForces,
  type PlaningHydroState,
} from '../hydro/WakePhysics';
import { computePistonDragMultiplier } from '../locks/LockPhysics';
import type { LockSystem } from '../locks/LockSystem';
import type { Geo } from '../world/Geo';
import { propellerThrust } from './Propulsion';
import { rudderForces } from './Rudder';
import type { VesselDefinition } from './VesselDefinition';

export interface VesselState {
  /** Local ENU position (m). */
  east: number;
  north: number;
  /** Heading (rad, clockwise from north). */
  psi: number;
  u: number;
  v: number;
  r: number;
}

export interface ActuatorState {
  /** Shaft speed per drive unit (rpm). */
  rpm: number[];
  /** Rudder angle per drive unit (rad). */
  rudder: number[];
  /** Bow thruster output, -1..1. */
  thruster: number;
}

export interface GroundingStepContext {
  sample: GroundingSample;
  effectiveDraft: number;
  heaveMotion: number;
  pitch: number;
  roll: number;
}

export interface EnvStepContext {
  wind: WindSample;
  addedResistanceX: number;
  wakeForces: Forces3;
}

export interface LockStepContext {
  system: LockSystem;
  inLockId: LockId | null;
  waterDepth: number | null;
  pistonSurgeScale: number;
}

export interface StepContext {
  shallow: ShallowMultipliers;
  groundingCtx: GroundingStepContext | null;
  envCtx: EnvStepContext | null;
  lockCtx: LockStepContext | null;
  sea: SeakeepingStepResult | null;
  planing: PlaningHydroState;
  girderStress: number;
  girderHogging: boolean;
  effectiveDraft: number;
  floodSinkage: number;
}

export type Vec6 = [number, number, number, number, number, number];

export class Vessel {
  readonly L: number;
  readonly B: number;
  readonly mass: number;
  readonly Iz: number;
  readonly mxA: number;
  readonly myA: number;
  readonly JzA: number;

  state: VesselState;
  act: ActuatorState;
  input: ControlInput = { ...NEUTRAL_INPUT };
  damage: DamageState = createDamageState();
  seakeeping: SeakeepingState = createSeakeepingState();
  wakeGroupId: string;

  depth: number | null = null;
  ukc: number | null = null;
  squat = 0;
  heave = 0;
  surfaceY = 0;
  pitch = 0;
  roll = 0;

  constructor(
    readonly id: string,
    readonly def: VesselDefinition,
    initial: VesselState,
  ) {
    this.wakeGroupId = id;
    const { length: L, beam: B, draft: d, blockCoefficient: Cb } = def.dimensions;
    this.L = L;
    this.B = B;
    this.mass = RHO_FRESH * L * B * d * Cb;
    this.Iz = this.mass * (def.gyrationRadiusFrac * L) ** 2;
    const qm = 0.5 * RHO_FRESH * L * L * d;
    this.mxA = def.mmg.mx * qm;
    this.myA = def.mmg.my * qm;
    this.JzA = def.mmg.Jz * qm * L * L;
    this.state = { ...initial };
    this.act = {
      rpm: def.driveUnits.map(() => 0),
      rudder: def.driveUnits.map(() => 0),
      thruster: 0,
    };
  }

  setInput(input: ControlInput): void {
    this.input = { ...input };
  }

  prepareStep(
    dt: number,
    geo?: Geo,
    depthField?: DepthField | null,
    env?: Environment | null,
    simTime = 0,
    inputOverride?: ControlInput,
    lockSystem: LockSystem | null = null,
  ): StepContext | null {
    const { draft: designDraft, depth: depthMoulded, blockCoefficient: Cb } = this.def.dimensions;
    const st = this.state;

    if (depthField && geo) {
      this.depth = depthField.sampleDepthLocal(geo, st.east, st.north);
    }

    const lockWater = lockSystem
      ? lockSystem.queryWater(st.east, st.north, this.depth, depthField?.waterLevel ?? 0)
      : null;
    if (lockWater) {
      this.surfaceY = lockWater.surfaceY;
      this.depth = lockWater.waterDepthM;
    } else {
      this.surfaceY = 0;
    }

    if (this.damage.isSunk) {
      this.act.rpm.fill(0);
      this.act.thruster = 0;
      st.u = 0;
      st.v = 0;
      st.r = 0;
      const bedSink = this.depth !== null ? Math.max(this.depth - designDraft, 0) : depthMoulded - designDraft;
      this.heave = -Math.min(bedSink, depthMoulded * 0.9);
      this.ukc = 0;
      this.squat = 0;
      return null;
    }

    const effInput = lockSystem?.isVesselMoored(this.id) ? NEUTRAL_INPUT : inputOverride;
    this.updateActuators(dt, effInput);

    const floodSinkage = 0.85 * designDraft * this.damage.floodFraction;
    const effectiveDraft = designDraft + floodSinkage;
    const planing = computePlaningState(this.def, st.u, effectiveDraft, this.depth);

    let waveHeave = 0;
    let wavePitch = 0;
    let waveRoll = 0;
    let sea: SeakeepingStepResult | null = null;
    let envCtx: EnvStepContext | null = null;
    let girderStress = 0;
    let girderHogging = true;

    const wakeForces =
      env && dt > 0 && env.wakeSources.length > 0
        ? computeWakeInteractionForces(
            this.L,
            this.B,
            effectiveDraft,
            this.mass,
            st.east,
            st.north,
            st.psi,
            env.wakeSources,
            simTime,
            this.depth,
            this.wakeGroupId,
          )
        : { X: 0, Y: 0, N: 0 };

    const waveAtten = lockWater ? lockWater.waveAtten : 1;
    if (env && dt > 0 && waveAtten > 0.01) {
      sea = stepSeakeeping(
        this.seakeeping,
        this.def,
        env,
        geo,
        depthField,
        st.east,
        st.north,
        st.psi,
        st.u,
        effectiveDraft,
        simTime,
        dt,
        this.wakeGroupId,
      );
      waveHeave = sea.heave * waveAtten;
      wavePitch = sea.pitch * waveAtten;
      waveRoll = sea.roll * waveAtten;
      envCtx = {
        wind: env.sampleWind(simTime),
        addedResistanceX: sea.addedResistanceX * waveAtten,
        wakeForces,
      };
      const girder = evaluateHullGirder(
        this.def,
        effectiveDraft,
        waveHeave,
        wavePitch,
        sea.stationEta,
        sea.bowSlamSpeed * waveAtten,
        st.u,
      );
      girderStress = girder.stressRatio * waveAtten;
      girderHogging = girder.isHogging;
    } else if (env && dt > 0) {
      envCtx = {
        wind: env.sampleWind(simTime),
        addedResistanceX: 0,
        wakeForces,
      };
    }

    const planingBankRoll =
      planing.planingFactor > 0.001
        ? clamp(planing.planingFactor * ((st.u * st.r) / G) * 0.42, -0.35, 0.35)
        : 0;

    let shallow = DEEP_WATER_MULTIPLIERS;
    let groundingCtx: GroundingStepContext | null = null;
    let heaveMotion = waveHeave + planing.dynamicLiftM;
    this.pitch = wavePitch + planing.planingTrimRad;
    this.roll = waveRoll + planingBankRoll;

    if (depthField && geo) {
      const sample = sampleGrounding(depthField, geo, st.east, st.north, st.psi, this.L, this.B);
      if (lockSystem) {
        const sinP = Math.sin(st.psi);
        const cosP = Math.cos(st.psi);
        const wl = depthField.waterLevel;
        for (const s of sample.stations) {
          const se = st.east + s.x * sinP + s.y * cosP;
          const sn = st.north + s.x * cosP - s.y * sinP;
          const sw = lockSystem.queryWater(se, sn, s.waterDepth, wl);
          if (sw.waterDepthM !== null) {
            s.waterDepth = Math.max(s.waterDepth, sw.waterDepthM);
          }
        }
        sample.depthAtCenter = this.depth;
      } else {
        this.depth = sample.depthAtCenter;
      }

      const planingDraft = Math.max(effectiveDraft - planing.dynamicLiftM, 0.2);
      const rawSq = this.depth !== null ? computeSquat(st.u, this.depth, planingDraft, Cb, this.L) : ZERO_SQUAT;
      const squatScale = 1 - 0.85 * planing.planingFactor;
      const sq = {
        meanSquat: rawSq.meanSquat * squatScale,
        maxBowSquat: rawSq.maxBowSquat * squatScale,
        trimRad: rawSq.trimRad * squatScale,
      };
      this.squat = Math.max(0, sq.maxBowSquat - planing.dynamicLiftM);

      if (this.depth !== null) {
        shallow = shallowWaterMultipliers(this.depth / planingDraft);
      }

      const geom = computeGroundingGeometry(
        sample,
        Math.max(effectiveDraft - planing.dynamicLiftM, 0.15),
        sq.meanSquat,
        sq.trimRad,
        this.L,
        this.B,
        waveHeave,
        wavePitch,
        waveRoll,
      );
      this.ukc = geom.minUkc;

      heaveMotion = waveHeave + planing.dynamicLiftM - sq.meanSquat + geom.groundLift;
      this.pitch = wavePitch + planing.planingTrimRad + sq.trimRad + geom.groundPitch;
      this.roll = waveRoll + planingBankRoll + geom.groundRoll;

      groundingCtx = {
        sample,
        effectiveDraft: Math.max(effectiveDraft - planing.dynamicLiftM, 0.15),
        heaveMotion,
        pitch: this.pitch,
        roll: this.roll,
      };
    }

    const pistonSurgeScale =
      lockWater?.inLockId !== null && lockWater?.inLockId !== undefined
        ? computePistonDragMultiplier(
            this.B,
            effectiveDraft,
            lockWater.lockWidthM,
            lockWater.waterDepthM ?? effectiveDraft + 1,
          )
        : 1;
    const lockCtx: LockStepContext | null = lockSystem
      ? {
          system: lockSystem,
          inLockId: lockWater?.inLockId ?? null,
          waterDepth: lockWater?.waterDepthM ?? this.depth,
          pistonSurgeScale,
        }
      : null;

    this.heave = -floodSinkage + heaveMotion;
    return {
      shallow,
      groundingCtx,
      envCtx,
      lockCtx,
      sea,
      planing,
      girderStress,
      girderHogging,
      effectiveDraft,
      floodSinkage,
    };
  }

  finishDamageStep(dt: number, ctx: StepContext): void {
    const { draft: designDraft, depth: depthMoulded } = this.def.dimensions;
    const gf = ctx.groundingCtx
      ? computeGroundingForces(
          ctx.groundingCtx.sample,
          this.state.psi,
          this.state.u,
          this.state.v,
          this.state.r,
          ctx.groundingCtx.effectiveDraft,
          this.heave + ctx.floodSinkage,
          this.pitch,
          this.roll,
          this.mass,
          this.L,
          this.B,
        )
      : { scrapePowerW: 0, maxLocalSpeed: 0 };

    const lockRes = ctx.lockCtx
      ? ctx.lockCtx.system.computeVesselLockForces(
          {
            id: this.id,
            east: this.state.east,
            north: this.state.north,
            psi: this.state.psi,
            u: this.state.u,
            v: this.state.v,
            r: this.state.r,
            L: this.L,
            B: this.B,
            massKg: this.mass,
          },
          ctx.lockCtx.waterDepth,
          ctx.lockCtx.inLockId,
        )
      : null;

    stepDamageModel(
      this.damage,
      gf.scrapePowerW + (lockRes?.impactPowerW ?? 0),
      Math.max(gf.maxLocalSpeed, lockRes && lockRes.impactPowerW > 0 ? Math.hypot(this.state.u, this.state.v) : 0),
      this.ukc,
      ctx.girderStress,
      ctx.girderHogging,
      this.def.structural?.fatigueLimit ?? 100,
      this.mass,
      this.L,
      this.B,
      depthMoulded,
      designDraft,
      dt,
    );
  }

  step(
    dt: number,
    geo?: Geo,
    depthField?: DepthField | null,
    env?: Environment | null,
    simTime = 0,
    lockSystem: LockSystem | null = null,
  ): void {
    const ctx = this.prepareStep(dt, geo, depthField, env, simTime, undefined, lockSystem);
    if (!ctx || dt <= 0) return;
    this.integrate(dt, ctx);
    this.finishDamageStep(dt, ctx);
  }

  private updateActuators(dt: number, inputOverride?: ControlInput): void {
    const inp = this.damage.isBroken ? NEUTRAL_INPUT : (inputOverride ?? this.input);
    this.def.driveUnits.forEach((du, i) => {
      const p = du.propeller;
      const target = clamp(inp.throttle, -1, 1) * p.maxRpm;
      this.act.rpm[i] = approach(this.act.rpm[i]!, target, p.rpmRate * dt);

      const rd = du.rudder;
      const maxA = rd.maxAngleDeg * DEG;
      this.act.rudder[i] = approach(this.act.rudder[i]!, clamp(inp.rudder, -maxA, maxA), rd.rateDegPerSec * DEG * dt);
    });
    const bt = this.def.bowThruster;
    if (bt) this.act.thruster = approach(this.act.thruster, clamp(inp.thruster, -1, 1), dt / bt.rampTime);
  }

  /** Total body-frame forces for a given kinematic state (actuators held fixed). */
  forces(
    u: number,
    v: number,
    r: number,
    shallow: ShallowMultipliers = DEEP_WATER_MULTIPLIERS,
    hullDragScale = 1,
  ): Forces3 {
    const h = hullForces(this.def, u, v, r, shallow);
    let X = h.X * hullDragScale;
    let Y = h.Y * hullDragScale;
    let N = h.N * hullDragScale;

    this.def.driveUnits.forEach((du, i) => {
      const p = du.propeller;
      const n = this.act.rpm[i]! / 60;
      const uP = u - r * du.y;
      const prop = propellerThrust(p, n, uP);
      const T = (1 - p.thrustDeduction) * prop.thrust;
      X += T;
      N += -du.y * T;

      const rud = rudderForces(du.rudder, this.L, this.act.rudder[i]!, prop.ua, n, p.diameter, prop.kt, v, r);
      X += rud.X;
      Y += rud.Y;
      N += rud.N - du.y * rud.X;
    });

    const bt = this.def.bowThruster;
    if (bt && this.act.thruster !== 0) {
      const fade = 1 / (1 + (Math.abs(u) / bt.fadeSpeed) ** 1.5);
      const F = this.act.thruster * bt.maxThrust * fade;
      Y += F;
      N += bt.x * F;
    }
    return { X, Y, N };
  }

  totalForcesAt(
    east: number,
    north: number,
    psi: number,
    u: number,
    v: number,
    r: number,
    shallow: ShallowMultipliers,
    groundingCtx: GroundingStepContext | null,
    envCtx: EnvStepContext | null,
    hullDragScale = 1,
    lockCtx: LockStepContext | null = null,
    planingDragScale = 1,
  ): Forces3 {
    const pistonScale = lockCtx ? lockCtx.pistonSurgeScale : 1;
    const f = this.forces(u, v, r, shallow, hullDragScale * pistonScale * planingDragScale);
    if (envCtx) {
      const wf = windForces(this.def, psi, u, v, envCtx.wind.eastMs, envCtx.wind.northMs);
      f.X += wf.X + envCtx.addedResistanceX * hullDragScale + envCtx.wakeForces.X;
      f.Y += wf.Y + envCtx.wakeForces.Y;
      f.N += wf.N + envCtx.wakeForces.N;
    }
    if (groundingCtx) {
      const gf = computeGroundingForces(
        groundingCtx.sample,
        psi,
        u,
        v,
        r,
        groundingCtx.effectiveDraft,
        groundingCtx.heaveMotion,
        groundingCtx.pitch,
        groundingCtx.roll,
        this.mass,
        this.L,
        this.B,
      );
      f.X += gf.X;
      f.Y += gf.Y;
      f.N += gf.N;
    }
    if (lockCtx) {
      const lf = lockCtx.system.computeVesselLockForces(
        { id: this.id, east, north, psi, u, v, r, L: this.L, B: this.B, massKg: this.mass },
        lockCtx.waterDepth,
        lockCtx.inLockId,
      );
      f.X += lf.forces.X;
      f.Y += lf.forces.Y;
      f.N += lf.forces.N;
    }
    return f;
  }

  bodyDerivs(s: Vec6, ctx: StepContext, extForce?: Forces3, hullDragScale = 1): Vec6 {
    const [east, north, psi, u, v, r] = s;
    const f = this.totalForcesAt(
      east,
      north,
      psi,
      u,
      v,
      r,
      ctx.shallow,
      ctx.groundingCtx,
      ctx.envCtx,
      hullDragScale,
      ctx.lockCtx,
      ctx.planing.dragScale,
    );
    if (extForce) {
      f.X += extForce.X;
      f.Y += extForce.Y;
      f.N += extForce.N;
    }

    const m = this.mass;
    const myEff = this.myA * ctx.shallow.myMult;
    const jzEff = this.JzA * ctx.shallow.jzMult;
    const du = (f.X + (m + myEff) * v * r) / (m + this.mxA);
    const dv = (f.Y - (m + this.mxA) * u * r) / (m + myEff);
    const dr = f.N / (this.Iz + jzEff);
    const s0 = Math.sin(psi);
    const c0 = Math.cos(psi);
    return [u * s0 + v * c0, u * c0 - v * s0, r, du, dv, dr];
  }

  integrate(dt: number, ctx: StepContext, hullDragScale = 1): void {
    const st = this.state;
    const y: Vec6 = [st.east, st.north, st.psi, st.u, st.v, st.r];
    const add = (a: Vec6, b: Vec6, k: number): Vec6 => a.map((x, i) => x + b[i]! * k) as Vec6;
    const k1 = this.bodyDerivs(y, ctx, undefined, hullDragScale);
    const k2 = this.bodyDerivs(add(y, k1, dt / 2), ctx, undefined, hullDragScale);
    const k3 = this.bodyDerivs(add(y, k2, dt / 2), ctx, undefined, hullDragScale);
    const k4 = this.bodyDerivs(add(y, k3, dt), ctx, undefined, hullDragScale);
    const out = y.map((x, i) => x + (dt / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)) as Vec6;
    [st.east, st.north, st.psi, st.u, st.v, st.r] = out;
    st.psi = wrap2Pi(st.psi);
  }

  snapshot(geo: Geo): VesselSnapshot {
    const s = this.state;
    const { lat, lon } = geo.toLatLon(s.east, s.north);
    const ve = s.u * Math.sin(s.psi) + s.v * Math.cos(s.psi);
    const vn = s.u * Math.cos(s.psi) - s.v * Math.sin(s.psi);
    return {
      id: this.id,
      defId: this.def.id,
      lengthM: this.L,
      beamM: this.B,
      ...(this.id.startsWith('npc:') ? { isNpc: true } : {}),
      east: s.east,
      north: s.north,
      lat,
      lon,
      heading: s.psi,
      u: s.u,
      v: s.v,
      r: s.r,
      sog: Math.hypot(ve, vn),
      cog: wrap2Pi(Math.atan2(ve, vn)),
      heave: this.heave,
      surfaceY: this.surfaceY,
      pitch: this.pitch,
      roll: this.roll,
      draft: this.def.dimensions.draft,
      depth: this.depth,
      ukc: this.ukc,
      squat: this.squat,
      damage: {
        hullIntegrity: this.damage.hullIntegrity,
        floodFraction: this.damage.floodFraction,
        girderStress: this.damage.girderStress,
        girderHogging: this.damage.girderHogging,
        structuralFatigue: this.damage.structuralFatigue,
        isGrounded: this.damage.isGrounded,
        isBroken: this.damage.isBroken,
        isSunk: this.damage.isSunk,
      },
      rpm: [...this.act.rpm],
      rudder: [...this.act.rudder],
      thruster: this.act.thruster,
      input: { ...this.input },
    };
  }
}
