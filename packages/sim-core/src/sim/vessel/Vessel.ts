// Rigid-body vessel: 3DOF manoeuvring (RK4), shallow-water corrections, Barrass squat,
// strip seakeeping (heave/pitch/roll), windage, hull-girder stress/breakup, grounding, and flooding.

import type { SimEvent } from '../../shared/events';
import {
  NEUTRAL_INPUT,
  type CargoTransferMode,
  type ControlInput,
  type LockId,
  type VesselSnapshot,
} from '../../shared/types';
import { DEG, G, RHO_FRESH } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import type { BerthSystem, BerthVesselPose } from '../berths/BerthSystem';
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
import type { CommodityId } from '../world/Ports';
import { computeContinuousLoadParams } from './Loading';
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
  nearWalls: boolean;
}

export interface BerthStepContext {
  system: BerthSystem;
}

export interface StepContext {
  shallow: ShallowMultipliers;
  groundingCtx: GroundingStepContext | null;
  envCtx: EnvStepContext | null;
  lockCtx: LockStepContext | null;
  berthCtx: BerthStepContext | null;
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
  readonly def: VesselDefinition;
  mass: number;
  Iz: number;
  mxA: number;
  myA: number;
  JzA: number;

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

  cargoFillFrac?: number;
  commodityId?: CommodityId | null;
  cargoTransferMode?: CargoTransferMode;
  cargoTargetDraftFactor?: number;
  cargoPaused?: boolean;

  hornActive = false;
  searchlightOn = false;
  searchlightYawRad = 0;
  searchlightPitchRad = 0;
  submergeCommand = false;
  submergeDepthM = 0;
  private submergeRateMs = 0;
  private sunkSinkageM = 0;

  constructor(
    readonly id: string,
    def: VesselDefinition,
    initial: VesselState,
  ) {
    // Isolate mutable hydrostatic fields from shared catalog VesselDefinition instances.
    this.def = {
      ...def,
      dimensions: { ...def.dimensions },
      resistance: { ...def.resistance },
      ...(def.windage ? { windage: { ...def.windage } } : {}),
      ...(def.seaworthiness ? { seaworthiness: { ...def.seaworthiness } } : {}),
    };
    this.wakeGroupId = id;
    const { length: L, beam: B, draft: d, blockCoefficient: Cb } = this.def.dimensions;
    this.L = L;
    this.B = B;
    this.mass = RHO_FRESH * L * B * d * Cb;
    this.Iz = this.mass * (this.def.gyrationRadiusFrac * L) ** 2;
    const qm = 0.5 * RHO_FRESH * L * L * d;
    this.mxA = this.def.mmg.mx * qm;
    this.myA = this.def.mmg.my * qm;
    this.JzA = this.def.mmg.Jz * qm * L * L;
    this.state = { ...initial };
    this.act = {
      rpm: this.def.driveUnits.map(() => 0),
      rudder: this.def.driveUnits.map(() => 0),
      thruster: 0,
    };
  }

  /** Mutates draft, wetted area, windage, mass, and added mass in place during continuous cargo loading/unloading. */
  setContinuousLoad(baseDef: VesselDefinition, fillFrac: number, targetDraftFactor = 1.0): void {
    const params = computeContinuousLoadParams(baseDef, fillFrac, targetDraftFactor);
    this.def.dimensions.draft = params.draft;
    this.def.dimensions.designDraft = params.designDraft;
    this.def.dimensions.blockCoefficient = params.blockCoefficient;
    this.def.resistance.wettedArea = params.wettedArea;
    if (params.windage) {
      this.def.windage = { ...params.windage };
    }
    const d = params.draft;
    const Cb = params.blockCoefficient;
    this.mass = RHO_FRESH * this.L * this.B * d * Cb;
    this.Iz = this.mass * (this.def.gyrationRadiusFrac * this.L) ** 2;
    const qm = 0.5 * RHO_FRESH * this.L * this.L * d;
    this.mxA = this.def.mmg.mx * qm;
    this.myA = this.def.mmg.my * qm;
    this.JzA = this.def.mmg.Jz * qm * this.L * this.L;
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
    berthSystem: BerthSystem | null = null,
  ): StepContext | null {
    const { draft: designDraft, depth: depthMoulded, blockCoefficient: Cb } = this.def.dimensions;
    const st = this.state;

    let rawCenterDepth: number | null | undefined;
    if (depthField && geo) {
      rawCenterDepth = depthField.sampleDepthLocal(geo, st.east, st.north);
      this.depth = rawCenterDepth;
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
    if (berthSystem) {
      const berthDepth = berthSystem.queryWaterDepth(st.east, st.north, this.depth, depthField?.waterLevel ?? 0);
      if (berthDepth !== null) {
        this.depth = berthDepth;
      }
    }

    if (this.damage.isSunk) {
      this.act.rpm.fill(0);
      this.act.thruster = 0;
      st.u = 0;
      st.v = 0;
      st.r = 0;
      const targetSink =
        this.depth !== null
          ? Math.min(Math.max(this.depth - designDraft * 0.2, depthMoulded * 0.9), depthMoulded * 2.4)
          : depthMoulded * 2.2;
      this.sunkSinkageM = approach(this.sunkSinkageM, targetSink, 1.5 * Math.max(dt, 0));
      this.heave = -this.sunkSinkageM;
      this.damage.shockRollRad = approach(this.damage.shockRollRad, 0, 0.5 * Math.max(dt, 0));
      this.damage.shockHeaveM = approach(this.damage.shockHeaveM, 0, 0.5 * Math.max(dt, 0));
      this.damage.shockRollVel = 0;
      this.damage.shockHeaveVel = 0;
      this.roll = clamp(approach(this.roll, this.damage.damageListRad * 1.25, 0.15 * Math.max(dt, 0)), -0.85, 0.85);
      this.pitch = clamp(approach(this.pitch, this.damage.damageTrimRad * 1.15, 0.1 * Math.max(dt, 0)), -0.5, 0.5);
      this.ukc = 0;
      this.squat = 0;
      return null;
    }

    const effInput = lockSystem?.isVesselMoored(this.id) ? NEUTRAL_INPUT : inputOverride;
    this.updateActuators(dt, effInput);

    const subSpec = this.def.submersible;
    if (subSpec && subSpec.maxSubmergeDepthM > 0) {
      const rawTarget =
        this.submergeCommand && !this.damage.isSunk && !this.damage.isBroken
          ? subSpec.maxSubmergeDepthM
          : 0;
      const safeDepthMax = this.depth !== null ? Math.max(0, this.depth - designDraft - 0.5) : rawTarget;
      const targetDepth = Math.min(rawTarget, safeDepthMax);
      const prevSub = this.submergeDepthM;
      this.submergeDepthM = approach(this.submergeDepthM, targetDepth, subSpec.diveRateMs * dt);
      this.submergeRateMs = dt > 1e-4 ? (this.submergeDepthM - prevSub) / dt : 0;
    } else {
      this.submergeDepthM = 0;
      this.submergeRateMs = 0;
    }
    const subFrac =
      subSpec && subSpec.maxSubmergeDepthM > 0 ? clamp(this.submergeDepthM / subSpec.maxSubmergeDepthM, 0, 1) : 0;
    const subWaveScale = 1 - 0.45 * subFrac;
    const diveTrimRad =
      subSpec && subSpec.diveRateMs > 0
        ? -clamp(this.submergeRateMs / subSpec.diveRateMs, -1, 1) * 0.028
        : 0;

    const freeboard = Math.max(depthMoulded - designDraft, 0.8);
    const floodSinkage = (freeboard + 0.45 * designDraft) * this.damage.floodFraction;
    this.sunkSinkageM = floodSinkage;
    const effectiveDraft = designDraft + floodSinkage + this.submergeDepthM;
    const planing = computePlaningState(this.def, st.u, effectiveDraft, this.depth);

    let waveHeave = 0;
    let wavePitch = 0;
    let waveRoll = 0;
    let sea: SeakeepingStepResult | null = null;
    let envCtx: EnvStepContext | null = null;
    let girderStress = 0;
    let girderHogging = true;

    let hasNearbyWake = false;
    if (env && dt > 0 && env.wakeSources.length > 0) {
      const wakePad = 0.5 * this.L + 0.5 * this.B + 2;
      for (let wi = 0; wi < env.wakeSources.length; wi++) {
        const src = env.wakeSources[wi]!;
        if (src.groupId === this.wakeGroupId) continue;
        const reach = Math.max(src.lengthM * 4.2, 160) + wakePad;
        const de = st.east - src.east;
        const dn = st.north - src.north;
        if (de * de + dn * dn <= reach * reach) {
          hasNearbyWake = true;
          break;
        }
      }
    }
    const wakeForces =
      hasNearbyWake && env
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
      waveHeave = sea.heave * waveAtten * subWaveScale;
      wavePitch = sea.pitch * waveAtten * subWaveScale;
      waveRoll = sea.roll * waveAtten * subWaveScale;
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
    this.pitch = wavePitch + planing.planingTrimRad + diveTrimRad;
    this.roll = waveRoll + planingBankRoll;

    if (depthField && geo) {
      const sample = sampleGrounding(
        depthField,
        geo,
        st.east,
        st.north,
        st.psi,
        this.L,
        this.B,
        true,
        rawCenterDepth,
      );
      if (lockSystem || berthSystem) {
        const sinP = Math.sin(st.psi);
        const cosP = Math.cos(st.psi);
        const wl = depthField.waterLevel;
        for (const s of sample.stations) {
          const se = st.east + s.x * sinP + s.y * cosP;
          const sn = st.north + s.x * cosP - s.y * sinP;
          if (lockSystem) {
            const sw = lockSystem.queryWater(se, sn, s.waterDepth, wl);
            if (sw.waterDepthM !== null) {
              s.waterDepth = Math.max(s.waterDepth, sw.waterDepthM);
            }
          }
          if (berthSystem) {
            const bd = berthSystem.queryWaterDepth(se, sn, s.waterDepth, wl);
            if (bd !== null) {
              s.waterDepth = Math.max(s.waterDepth, bd);
            }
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
      this.pitch = wavePitch + planing.planingTrimRad + diveTrimRad + sq.trimRad + geom.groundPitch;
      this.roll = waveRoll + planingBankRoll + geom.groundRoll;

      const effGroundDraft = Math.max(effectiveDraft - planing.dynamicLiftM, 0.15);
      const sinP = Math.sin(st.psi);
      const cosP = Math.cos(st.psi);
      let hasGroundingContact = false;
      for (const s of sample.stations) {
        const keelDepth = effGroundDraft - heaveMotion - s.x * this.pitch + s.y * this.roll;
        if (keelDepth > s.waterDepth) {
          hasGroundingContact = true;
          const se = st.east + s.x * sinP + s.y * cosP;
          const sn = st.north + s.x * cosP - s.y * sinP;
          [s.gradEast, s.gradNorth] = depthField.sampleGradientLocal(geo, se, sn, 30);
        }
      }
      groundingCtx = hasGroundingContact
        ? {
            sample,
            effectiveDraft: effGroundDraft,
            heaveMotion,
            pitch: this.pitch,
            roll: this.roll,
          }
        : null;
    }

    const stepTravelMargin = Math.hypot(st.u, st.v) * Math.max(dt, 0.02) * 3 + 25;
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
          nearWalls:
            Boolean(lockWater?.inLockId) ||
            lockSystem.hasNearbyWallInteraction(this.id, st.east, st.north, this.L, this.B, stepTravelMargin),
        }
      : null;

    const berthCtx: BerthStepContext | null =
      berthSystem && berthSystem.hasNearbyInteraction(this.id, st.east, st.north, this.L, this.B, stepTravelMargin)
        ? { system: berthSystem }
        : null;

    const dmgScale = clamp(this.damage.floodFraction * 1.15, 0, 1);
    const dmgList = this.damage.damageListRad * dmgScale + this.damage.shockRollRad;
    const dmgTrim = this.damage.damageTrimRad * dmgScale;
    this.pitch = clamp(this.pitch + dmgTrim, -0.5, 0.5);
    this.roll = clamp(this.roll + dmgList, -0.85, 0.85);
    this.heave =
      -floodSinkage -
      this.submergeDepthM +
      heaveMotion +
      this.damage.shockHeaveM +
      (this.def.seaworthiness?.rideHeightOffsetM ?? 0);
    return {
      shallow,
      groundingCtx,
      envCtx,
      lockCtx,
      berthCtx,
      sea,
      planing,
      girderStress,
      girderHogging,
      effectiveDraft,
      floodSinkage,
    };
  }

  toBerthPose(): BerthVesselPose {
    return {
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
      surfaceY: this.surfaceY,
      heave: this.heave,
      wallScraped: this.damage.hullIntegrity < 99.9,
      setThrottle: (t: number) => {
        this.input.throttle = t;
      },
    };
  }

  finishDamageStep(dt: number, ctx: StepContext, onSimEvent?: (ev: SimEvent) => void): void {
    const { draft: designDraft, depth: depthMoulded } = this.def.dimensions;
    const gf = ctx.groundingCtx
      ? computeGroundingForces(
          ctx.groundingCtx.sample,
          this.state.psi,
          this.state.u,
          this.state.v,
          this.state.r,
          ctx.groundingCtx.effectiveDraft,
          this.heave + ctx.floodSinkage + this.submergeDepthM,
          this.pitch,
          this.roll,
          this.mass,
          this.L,
          this.B,
        )
      : { scrapePowerW: 0, maxLocalSpeed: 0 };

    const lockRes = ctx.lockCtx?.nearWalls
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

    const berthRes = ctx.berthCtx
      ? ctx.berthCtx.system.computeVesselBerthForces(this.toBerthPose(), dt, onSimEvent)
      : null;

    stepDamageModel(
      this.damage,
      gf.scrapePowerW + (lockRes?.impactPowerW ?? 0) + (berthRes?.impactPowerW ?? 0),
      Math.max(
        gf.maxLocalSpeed,
        lockRes && lockRes.impactPowerW > 0 ? Math.hypot(this.state.u, this.state.v) : 0,
        berthRes && berthRes.impactPowerW > 0 ? Math.hypot(this.state.u, this.state.v) : 0,
      ),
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
      this.def.seaworthiness,
    );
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
    const ctx = this.prepareStep(dt, geo, depthField, env, simTime, undefined, lockSystem, berthSystem);
    if (!ctx || dt <= 0) return;
    this.integrate(dt, ctx);
    this.finishDamageStep(dt, ctx, onSimEvent);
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
    berthCtx: BerthStepContext | null = null,
  ): Forces3 {
    const pistonScale = lockCtx ? lockCtx.pistonSurgeScale : 1;
    const f = this.forces(u, v, r, shallow, hullDragScale * pistonScale * planingDragScale);
    if (envCtx) {
      const windScale = this.def.seaworthiness?.windForceScale ?? 1;
      const wakeScale = this.def.seaworthiness?.wakeForceScale ?? 1;
      const wf = windForces(this.def, psi, u, v, envCtx.wind.eastMs, envCtx.wind.northMs);
      f.X += wf.X * windScale + envCtx.addedResistanceX * hullDragScale + envCtx.wakeForces.X * wakeScale;
      f.Y += wf.Y * windScale + envCtx.wakeForces.Y * wakeScale;
      f.N += wf.N * windScale + envCtx.wakeForces.N * wakeScale;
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
    if (lockCtx?.nearWalls) {
      const lf = lockCtx.system.computeVesselLockForces(
        { id: this.id, east, north, psi, u, v, r, L: this.L, B: this.B, massKg: this.mass },
        lockCtx.waterDepth,
        lockCtx.inLockId,
      );
      f.X += lf.forces.X;
      f.Y += lf.forces.Y;
      f.N += lf.forces.N;
    }
    if (berthCtx) {
      const bf = berthCtx.system.computeVesselBerthForces({
        id: this.id,
        east,
        north,
        psi,
        u,
        v,
        r,
        L: this.L,
        B: this.B,
        massKg: this.mass,
        surfaceY: this.surfaceY,
        heave: this.heave,
      });
      f.X += bf.forces.X;
      f.Y += bf.forces.Y;
      f.N += bf.forces.N;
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
      ctx.berthCtx,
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
      ...(this.cargoFillFrac !== undefined ? { cargoFillFrac: this.cargoFillFrac } : {}),
      ...(this.commodityId !== undefined ? { commodityId: this.commodityId } : {}),
      ...(this.cargoTransferMode !== undefined ? { cargoTransferMode: this.cargoTransferMode } : {}),
      ...(this.cargoTargetDraftFactor !== undefined ? { cargoTargetDraftFactor: this.cargoTargetDraftFactor } : {}),
      ...(this.cargoPaused !== undefined ? { cargoPaused: this.cargoPaused } : {}),
      ...(this.hornActive ? { hornActive: true } : {}),
      ...(this.searchlightOn ? { searchlightOn: true } : {}),
      ...(this.submergeCommand || this.submergeDepthM > 0.05 ? { submergeActive: true } : {}),
      ...(this.searchlightOn || Math.abs(this.searchlightYawRad) > 1e-3 || Math.abs(this.searchlightPitchRad) > 1e-3
        ? {
            searchlightYawRad: this.searchlightYawRad,
            searchlightPitchRad: this.searchlightPitchRad,
          }
        : {}),
    };
  }
}
