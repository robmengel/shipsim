// Holds vessels, geographic frame, bathymetry, and weather environment; advances everything one tick.

import type { NpcFleetEntry, SpawnSpec } from '../shared/messages';
import type {
  ControlInput,
  CouplingType,
  LoadConditionId,
  LockId,
  SavedWorldState,
  WorldSnapshot,
} from '../shared/types';
import { DEG, KNOT } from '../shared/units';
import type { DepthField } from './bathymetry/DepthField';
import { clamp } from './core/math';
import { collisionPairKey, resolveVesselCollisions } from './damage/Collision';
import { Environment } from './environment/Environment';
import type { WeatherId } from './environment/Weather';
import { computeVesselWakeSource, type VesselWakeSource } from './hydro/WakePhysics';
import { CHICAGO_LOCK_CONFIG } from './locks/ChicagoLockSpec';
import { LockSystem, type LockVesselPose } from './locks/LockSystem';
import { SOO_LOCK_CONFIG } from './locks/SooLocksSpec';
import { NpcManager, type NpcWorldHost } from './npc/NpcManager';
import { TugBargeUnit } from './tugbarge/TugBargeUnit';
import { applyLoadCondition } from './vessel/Loading';
import { Vessel } from './vessel/Vessel';
import type { VesselDefinition } from './vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS, type LakeId } from './world/Geo';

interface UnitSpawnBase {
  tugDef: VesselDefinition;
  bargeDef: VesselDefinition;
  coupling: CouplingType;
  hawserLengthM: number;
}

function copyVesselRuntime(dst: Vessel, src: Vessel): void {
  dst.state = { ...src.state };
  dst.act = {
    rpm: [...src.act.rpm],
    rudder: [...src.act.rudder],
    thruster: src.act.thruster,
  };
  dst.input = { ...src.input };
  dst.damage = { ...src.damage };
  dst.seakeeping = { ...src.seakeeping };
}

export class World implements NpcWorldHost {
  time = 0;
  readonly geo: Geo;
  readonly vessels = new Map<string, Vessel>();
  readonly units = new Map<string, TugBargeUnit>();
  readonly npcManager = new NpcManager();
  private readonly baseVesselDefs = new Map<string, VesselDefinition>();
  private readonly baseUnitDefs = new Map<string, UnitSpawnBase>();
  depthField: DepthField | null = null;
  readonly env: Environment;
  readonly lockSystem: LockSystem | null;
  waterLevelM: number;
  loadId: LoadConditionId;

  constructor(
    readonly lake: LakeId,
    depthField: DepthField | null = null,
    weather: WeatherId = 'moderate',
    seed = 20261204,
    waterLevelM = 0,
    loadId: LoadConditionId = 'loaded',
  ) {
    this.geo = new Geo(LAKE_ORIGINS[lake]);
    this.waterLevelM = waterLevelM;
    this.loadId = loadId;
    this.depthField = depthField;
    if (this.depthField) this.depthField.waterLevel = waterLevelM;
    this.env = new Environment(weather, seed, lake);
    this.lockSystem =
      lake === 'soo'
        ? new LockSystem(SOO_LOCK_CONFIG)
        : lake === 'michigan'
          ? new LockSystem(CHICAGO_LOCK_CONFIG)
          : null;
  }

  setDepthField(df: DepthField | null): void {
    this.depthField = df;
    if (this.depthField) this.depthField.waterLevel = this.waterLevelM;
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
    if (this.depthField) {
      this.depthField.waterLevel = waterLevelM;
    }
    this.refreshZeroStep();
  }

  setLoadCondition(loadId: LoadConditionId): void {
    this.loadId = loadId;
    const unitVesselIds = new Set<string>();

    for (const [id, oldUnit] of this.units) {
      if (id.startsWith('npc:')) continue;
      unitVesselIds.add(oldUnit.tug.id);
      unitVesselIds.add(oldUnit.bargeId);
      const base = this.baseUnitDefs.get(id);
      if (!base) continue;

      const bargeLoaded = applyLoadCondition(base.bargeDef, loadId);
      const newUnit = new TugBargeUnit(
        id,
        base.tugDef,
        bargeLoaded,
        base.coupling,
        { east: 0, north: 0, psi: 0 },
        base.hawserLengthM,
      );
      copyVesselRuntime(newUnit.tug, oldUnit.tug);
      copyVesselRuntime(newUnit.barge, oldUnit.barge);
      Object.assign(newUnit.coupling, oldUnit.coupling);
      Object.assign(newUnit.pinnedState, oldUnit.pinnedState);

      this.units.set(id, newUnit);
      this.vessels.set(newUnit.tug.id, newUnit.tug);
      this.vessels.set(newUnit.bargeId, newUnit.barge);
    }

    for (const [id, oldVessel] of this.vessels) {
      if (id.startsWith('npc:') || unitVesselIds.has(id)) continue;
      const baseDef = this.baseVesselDefs.get(id);
      if (!baseDef) continue;
      const loadedDef = applyLoadCondition(baseDef, loadId);
      const nextVessel = new Vessel(id, loadedDef, oldVessel.state);
      copyVesselRuntime(nextVessel, oldVessel);
      this.vessels.set(id, nextVessel);
    }

    this.refreshZeroStep();
  }

  updateWakeSources(): void {
    const suppressedBowIds = new Set<string>();
    const unitMemberIds = new Set<string>();
    for (const unit of this.units.values()) {
      unitMemberIds.add(unit.tug.id);
      unitMemberIds.add(unit.bargeId);
      if (unit.isNotchCoupled) {
        suppressedBowIds.add(unit.tug.id);
        unit.tug.wakeGroupId = unit.id;
        unit.barge.wakeGroupId = unit.id;
      } else {
        unit.tug.wakeGroupId = unit.tug.id;
        unit.barge.wakeGroupId = unit.barge.id;
      }
    }

    const sources: VesselWakeSource[] = [];
    for (const v of this.vessels.values()) {
      if (v.damage.isSunk) continue;
      if (!unitMemberIds.has(v.id)) v.wakeGroupId = v.id;
      const src = computeVesselWakeSource(
        v.id,
        v.wakeGroupId,
        v.def,
        v.state.east,
        v.state.north,
        v.state.psi,
        v.state.u,
        v.state.r,
        v.act.rpm,
        v.act.thruster,
        v.depth,
        suppressedBowIds.has(v.id),
      );
      if (
        src.waveAmpM >= 0.005 ||
        Math.abs(src.propWashSpeedMs) > 0.35 ||
        Math.abs(src.thrusterJetVelMs) > 0.25
      ) {
        sources.push(src);
      }
    }
    this.env.setWakeSources(sources);
  }

  private refreshZeroStep(): void {
    this.updateWakeSources();
    const unitVesselIds = new Set<string>();
    for (const unit of this.units.values()) {
      unitVesselIds.add(unit.tug.id);
      unitVesselIds.add(unit.bargeId);
      unit.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem);
    }
    for (const [id, v] of this.vessels) {
      if (!unitVesselIds.has(id)) {
        v.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem);
      }
    }
  }

  private lockPoses(): LockVesselPose[] {
    const poses: LockVesselPose[] = [];
    for (const v of this.vessels.values()) {
      if (v.id.startsWith('npc:')) continue;
      poses.push({
        id: v.id,
        east: v.state.east,
        north: v.state.north,
        psi: v.state.psi,
        u: v.state.u,
        v: v.state.v,
        r: v.state.r,
        L: v.L,
        B: v.B,
        massKg: v.mass,
        setThrottle: (t: number) => {
          v.input.throttle = t;
        },
      });
    }
    return poses;
  }

  handleLockAction(action: 'request' | 'toggleMoor' | 'select', lockId?: LockId): void {
    if (!this.lockSystem) return;
    const poses = this.lockPoses();
    const primary = poses[0];
    if (action === 'select' && lockId) {
      this.lockSystem.selectLock(lockId, poses);
    } else if (action === 'request' && primary) {
      this.lockSystem.requestLock(
        lockId ?? this.lockSystem.config.defaultLockId,
        primary.east,
        primary.north,
        primary.L,
        primary.B,
        primary.psi,
      );
    } else if (action === 'toggleMoor') {
      this.lockSystem.toggleMoor(poses);
    }
  }

  private spawnVesselInternal(id: string, def: VesselDefinition, spawn: SpawnSpec, isPlayer: boolean): Vessel {
    this.baseVesselDefs.set(id, def);
    const loadedDef = isPlayer ? applyLoadCondition(def, this.loadId) : def;
    const [east, north] = this.geo.toLocal(spawn);
    const v = new Vessel(id, loadedDef, {
      east,
      north,
      psi: spawn.headingDeg * DEG,
      u: (spawn.speedKn ?? 0) * KNOT,
      v: 0,
      r: 0,
    });
    if (isPlayer) {
      this.lockSystem?.autoPrepareForSpawn(east, north, v.L, v.B);
    }
    if (this.depthField || this.lockSystem) {
      // Populate initial depth/UKC/surfaceY immediately for the first snapshot.
      v.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem);
    }
    this.vessels.set(id, v);
    return v;
  }

  spawnVessel(id: string, def: VesselDefinition, spawn: SpawnSpec): Vessel {
    return this.spawnVesselInternal(id, def, spawn, true);
  }

  spawnNpcVessel(id: string, def: VesselDefinition, spawn: SpawnSpec): Vessel {
    return this.spawnVesselInternal(id, def, spawn, false);
  }

  private spawnTugBargeInternal(
    id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM: number,
    isPlayer: boolean,
  ): TugBargeUnit {
    this.baseUnitDefs.set(id, { tugDef, bargeDef, coupling, hawserLengthM });
    const loadedBargeDef = isPlayer ? applyLoadCondition(bargeDef, this.loadId) : bargeDef;
    const [east, north] = this.geo.toLocal(spawn);
    const unit = new TugBargeUnit(
      id,
      tugDef,
      loadedBargeDef,
      coupling,
      { east, north, psi: spawn.headingDeg * DEG, speedKn: spawn.speedKn },
      hawserLengthM,
    );
    if (isPlayer) {
      const spanLen = unit.tug.L + unit.barge.L;
      this.lockSystem?.autoPrepareForSpawn(east, north, spanLen, Math.max(unit.tug.B, unit.barge.B));
    }
    unit.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem);
    this.units.set(id, unit);
    this.vessels.set(unit.tug.id, unit.tug);
    this.vessels.set(unit.bargeId, unit.barge);
    return unit;
  }

  spawnTugBarge(
    id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM = 90,
  ): TugBargeUnit {
    return this.spawnTugBargeInternal(id, tugDef, bargeDef, coupling, spawn, hawserLengthM, true);
  }

  spawnNpcTugBarge(
    id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM = 90,
  ): TugBargeUnit {
    return this.spawnTugBargeInternal(id, tugDef, bargeDef, coupling, spawn, hawserLengthM, false);
  }

  despawnVesselOrUnit(id: string): void {
    const unit = this.units.get(id);
    if (unit) {
      this.vessels.delete(unit.tug.id);
      this.vessels.delete(unit.bargeId);
      this.units.delete(id);
      this.baseUnitDefs.delete(id);
      this.baseVesselDefs.delete(unit.tug.id);
      this.baseVesselDefs.delete(unit.bargeId);
      return;
    }
    this.vessels.delete(id);
    this.baseVesselDefs.delete(id);
  }

  spawnNpcFleet(
    playerChoiceId: string,
    fleet: readonly NpcFleetEntry[],
    channelWaypoints?: readonly { lat: number; lon: number }[],
  ): void {
    this.npcManager.spawnAllExcept(playerChoiceId, fleet, this, channelWaypoints);
  }

  switchPlayerVessel(
    oldChoiceId: string,
    newChoiceId: string,
    target: {
      vessel?: VesselDefinition;
      tugBarge?: {
        tug: VesselDefinition;
        barge: VesselDefinition;
        coupling: CouplingType;
        hawserLengthM?: number;
      };
    },
    spawn: SpawnSpec,
    fleet: readonly NpcFleetEntry[],
    loadId?: LoadConditionId,
    waterLevelM?: number,
    channelWaypoints?: readonly { lat: number; lon: number }[],
  ): void {
    if (loadId !== undefined) this.loadId = loadId;
    if (waterLevelM !== undefined) {
      this.waterLevelM = waterLevelM;
      if (this.depthField) this.depthField.waterLevel = waterLevelM;
    }

    this.npcManager.despawnByChoice(newChoiceId, this);
    this.despawnVesselOrUnit('player');

    if (target.tugBarge) {
      this.spawnTugBarge(
        'player',
        target.tugBarge.tug,
        target.tugBarge.barge,
        target.tugBarge.coupling,
        spawn,
        target.tugBarge.hawserLengthM,
      );
    } else if (target.vessel) {
      this.spawnVessel('player', target.vessel, spawn);
    }

    if (oldChoiceId !== newChoiceId) {
      const discarded = fleet.find((f) => f.choiceId === oldChoiceId);
      if (discarded) {
        this.npcManager.spawnDiscarded(discarded, this, channelWaypoints);
      }
    }
  }

  /** Restores saved vessel poses, controls, damage/flooding, couplings, and lock states. */
  restoreState(saved: SavedWorldState): void {
    this.time = Math.max(0, saved.simTime);

    for (const sv of saved.vessels) {
      const v = this.vessels.get(sv.id);
      if (!v) continue;
      v.state = {
        east: sv.east,
        north: sv.north,
        psi: sv.psi,
        u: sv.u,
        v: sv.v,
        r: sv.r,
      };
      v.act = {
        rpm: v.act.rpm.map((fallback, i) => sv.rpm[i] ?? fallback),
        rudder: v.act.rudder.map((fallback, i) => sv.rudder[i] ?? fallback),
        thruster: clamp(sv.thruster, -1, 1),
      };
      v.input = {
        throttle: clamp(sv.input.throttle, -1, 1),
        rudder: sv.input.rudder,
        thruster: clamp(sv.input.thruster, -1, 1),
      };
      const hi = clamp(sv.damage.hullIntegrity, 0, 100);
      const broken = Boolean(sv.damage.isBroken);
      const breachArea = broken ? 2.5 : hi < 85 ? 0.015 * ((85 - hi) / 85) ** 1.5 : 0;
      v.damage = {
        hullIntegrity: hi,
        breachArea,
        floodFraction: clamp(sv.damage.floodFraction, 0, 1),
        girderStress: Math.max(0, sv.damage.girderStress),
        girderHogging: Boolean(sv.damage.girderHogging),
        structuralFatigue: clamp(sv.damage.structuralFatigue, 0, 100),
        isGrounded: Boolean(sv.damage.isGrounded),
        isBroken: broken,
        isSunk: Boolean(sv.damage.isSunk),
      };
    }

    if (saved.coupling) {
      const playerUnit = this.units.get('player');
      if (playerUnit) {
        playerUnit.coupling.status = saved.coupling.status;
        playerUnit.coupling.fatigue = clamp(saved.coupling.fatigue, 0, 100);
      }
    }

    if (saved.locks && this.lockSystem) {
      this.lockSystem.restoreState(saved.locks, this.lockPoses());
    }

    this.refreshZeroStep();
  }

  setControls(id: string, input: ControlInput): void {
    const unit = this.units.get(id);
    if (unit) {
      unit.setInput(input);
      return;
    }
    this.vessels.get(id)?.setInput(input);
  }

  toggleCoupling(id: string): boolean {
    return this.units.get(id)?.toggleCoupling() ?? false;
  }

  step(dt: number): void {
    this.npcManager.update(dt, this);
    this.lockSystem?.step(dt, this.lockPoses());
    this.updateWakeSources();
    const unitVesselIds = new Set<string>();
    const coupledPairs = new Set<string>();
    for (const unit of this.units.values()) {
      unitVesselIds.add(unit.tug.id);
      unitVesselIds.add(unit.bargeId);
      coupledPairs.add(collisionPairKey(unit.tug.id, unit.bargeId));
      unit.step(dt, this.geo, this.depthField, this.env, this.time, this.lockSystem);
    }
    for (const [id, v] of this.vessels) {
      if (!unitVesselIds.has(id)) {
        v.step(dt, this.geo, this.depthField, this.env, this.time, this.lockSystem);
      }
    }
    resolveVesselCollisions(this.vessels.values(), coupledPairs, dt);
    this.time += dt;
  }

  snapshot(timeScale: number, paused: boolean): WorldSnapshot {
    const lockSnap = this.lockSystem ? this.lockSystem.snapshot(this.lockPoses()) : undefined;
    const player = this.vessels.get('player');
    const localHsM = player
      ? this.env.localHsM(this.geo, player.state.east, player.state.north)
      : this.env.preset.hsM;
    return {
      simTime: this.time,
      timeScale,
      paused,
      weatherId: this.env.preset.id,
      hsM: localHsM,
      windKn: this.env.preset.windKn,
      windFromDeg: this.env.preset.windFromDeg,
      waterLevelM: this.waterLevelM,
      loadId: this.loadId,
      vessels: [...this.vessels.values()].map((v) => v.snapshot(this.geo)),
      couplings: [...this.units.values()].map((u) => u.couplingSnapshot()),
      ...(lockSnap ? { locks: lockSnap } : {}),
    };
  }
}
