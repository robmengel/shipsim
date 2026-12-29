// Holds vessels, geographic frame, bathymetry, and weather environment; advances everything one tick.

import type { SimEvent } from '../shared/events';
import type { NpcFleetEntry, SpawnSpec } from '../shared/messages';
import type {
  CargoActionKind,
  ContractActionKind,
  ControlInput,
  CouplingType,
  LoadConditionId,
  LockId,
  SavedVesselState,
  SavedWorldState,
  TorpedoTubeEnd,
  WorldSnapshot,
} from '../shared/types';
import { DEG, KNOT } from '../shared/units';
import type { DepthField } from './bathymetry/DepthField';
import { BerthSystem, type BerthMoorResult } from './berths/BerthSystem';
import { CargoTransferSystem, type CargoActionResult } from './cargo/CargoTransferSystem';
import { clamp } from './core/math';
import { ContractManager, type ContractActionResult } from './contracts/ContractManager';
import { cloneActiveContract } from './contracts/ContractTypes';
import { collisionPairKey, resolveVesselCollisions } from './damage/Collision';
import { createDamageState } from './damage/DamageModel';
import { Environment, type AtmosphereConfig } from './environment/Environment';
import type { WeatherId } from './environment/Weather';
import { computeVesselWakeSource, type VesselWakeSource } from './hydro/WakePhysics';
import { CHICAGO_LOCK_CONFIG } from './locks/ChicagoLockSpec';
import { LockSystem, type LockVesselPose } from './locks/LockSystem';
import { SOO_LOCK_CONFIG } from './locks/SooLocksSpec';
import { WELLAND_LOCK_CONFIG } from './locks/WellandLocksSpec';
import { NpcManager, type NpcWorldHost } from './npc/NpcManager';
import { TugBargeUnit } from './tugbarge/TugBargeUnit';
import { applyLoadCondition } from './vessel/Loading';
import { Vessel } from './vessel/Vessel';
import type { VesselDefinition } from './vessel/VesselDefinition';
import { TorpedoSystem, type TorpedoFireResult } from './weapons/TorpedoSystem';
import { Geo, LAKE_ORIGINS, type LakeId } from './world/Geo';
import type { CommodityId } from './world/Ports';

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
  dst.hornActive = src.hornActive;
  dst.searchlightOn = src.searchlightOn;
  dst.searchlightYawRad = src.searchlightYawRad;
  dst.searchlightPitchRad = src.searchlightPitchRad;
  dst.submergeCommand = src.submergeCommand;
  dst.submergeDepthM = src.submergeDepthM;
}

export class World implements NpcWorldHost {
  time = 0;
  readonly geo: Geo;
  readonly vessels = new Map<string, Vessel>();
  readonly units = new Map<string, TugBargeUnit>();
  readonly npcManager = new NpcManager();
  private readonly baseVesselDefs = new Map<string, VesselDefinition>();
  private readonly baseUnitDefs = new Map<string, UnitSpawnBase>();
  private readonly actorLoadIds = new Map<string, LoadConditionId>();
  /** True in single-player; disable on live multiplayer shards so joining players never alter active locks. */
  autoPrepareLocksOnSpawn = true;
  depthField: DepthField | null = null;
  readonly env: Environment;
  readonly lockSystem: LockSystem | null;
  readonly berthSystem: BerthSystem;
  readonly cargoSystem = new CargoTransferSystem();
  readonly contractManager = new ContractManager();
  readonly torpedoSystem = new TorpedoSystem();
  onSimEvent?: (ev: SimEvent) => void;
  onContractStateChanged?: (actorId: string) => void;
  waterLevelM: number;
  loadId: LoadConditionId;

  private readonly emitEvent = (ev: SimEvent): void => {
    this.contractManager.onSimEvent(ev);
    this.onSimEvent?.(ev);
  };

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
          : lake === 'welland'
            ? new LockSystem(WELLAND_LOCK_CONFIG)
            : null;
    this.berthSystem = new BerthSystem(lake, this.geo);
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

  getLoadCondition(actorId = 'player'): LoadConditionId {
    return this.actorLoadIds.get(actorId) ?? this.loadId;
  }

  setLoadCondition(loadId: LoadConditionId, actorId?: string): void {
    if (actorId === undefined || actorId === 'player') {
      this.loadId = loadId;
    }
    if (actorId !== undefined) {
      this.actorLoadIds.set(actorId, loadId);
    }

    const unitVesselIds = new Set<string>();
    for (const [id, oldUnit] of this.units) {
      if (id.startsWith('npc:')) continue;
      unitVesselIds.add(oldUnit.tug.id);
      unitVesselIds.add(oldUnit.bargeId);
      if (actorId !== undefined && id !== actorId) continue;
      this.actorLoadIds.set(id, loadId);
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
      this.cargoSystem.syncLoadPreset(id, newUnit.barge, base.bargeDef, loadId);
    }

    for (const [id, oldVessel] of this.vessels) {
      if (id.startsWith('npc:') || unitVesselIds.has(id)) continue;
      if (actorId !== undefined && id !== actorId) continue;
      this.actorLoadIds.set(id, loadId);
      const baseDef = this.baseVesselDefs.get(id);
      if (!baseDef) continue;
      const loadedDef = applyLoadCondition(baseDef, loadId);
      const nextVessel = new Vessel(id, loadedDef, oldVessel.state);
      copyVesselRuntime(nextVessel, oldVessel);
      this.vessels.set(id, nextVessel);
      this.cargoSystem.syncLoadPreset(id, nextVessel, baseDef, loadId);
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
      unit.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem);
    }
    for (const [id, v] of this.vessels) {
      if (!unitVesselIds.has(id)) {
        v.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem);
      }
    }
  }

  private toLockPose(v: Vessel): LockVesselPose {
    return {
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
    };
  }

  private actorLockPoses(actorId: string): LockVesselPose[] {
    const unit = this.units.get(actorId);
    if (unit) {
      return [this.toLockPose(unit.tug), this.toLockPose(unit.barge)];
    }
    const v = this.vessels.get(actorId);
    return v ? [this.toLockPose(v)] : [];
  }

  private allActorLockPoseGroups(): Map<string, LockVesselPose[]> {
    const groups = new Map<string, LockVesselPose[]>();
    const unitVesselIds = new Set<string>();
    for (const [id, unit] of this.units) {
      if (id.startsWith('npc:')) continue;
      unitVesselIds.add(unit.tug.id);
      unitVesselIds.add(unit.bargeId);
      groups.set(id, [this.toLockPose(unit.tug), this.toLockPose(unit.barge)]);
    }
    for (const [id, v] of this.vessels) {
      if (id.startsWith('npc:') || unitVesselIds.has(id)) continue;
      groups.set(id, [this.toLockPose(v)]);
    }
    return groups;
  }

  handleLockAction(action: 'request' | 'toggleMoor' | 'select', lockId?: LockId, actorId = 'player'): void {
    if (!this.lockSystem) return;
    const poses = this.actorLockPoses(actorId);
    const primary = poses[0];
    if (action === 'select' && lockId) {
      this.lockSystem.selectLock(lockId, poses, actorId);
    } else if (action === 'request' && primary) {
      this.lockSystem.requestLock(
        lockId ?? this.lockSystem.config.defaultLockId,
        primary.east,
        primary.north,
        primary.L,
        primary.B,
        primary.psi,
        actorId,
      );
    } else if (action === 'toggleMoor') {
      this.lockSystem.toggleMoor(poses, actorId);
    }
  }

  handleBerthAction(
    action: 'toggleMoor' | 'select',
    berthId?: string,
    actorId = 'player',
    ownerName?: string,
  ): BerthMoorResult | boolean {
    if (action === 'select' && berthId) {
      return this.berthSystem.selectBerth(actorId, berthId);
    }
    if (action === 'toggleMoor') {
      const unit = this.units.get(actorId);
      const targetVessel = unit ? unit.barge : this.vessels.get(actorId);
      if (!targetVessel) {
        return { ok: false, moored: false, berthId: berthId ?? '', reason: 'Vessel not found' };
      }
      return this.berthSystem.toggleMoor(
        actorId,
        targetVessel.toBerthPose(),
        berthId,
        ownerName,
        unit?.couplingType === 'hawser',
        this.emitEvent,
      );
    }
    return false;
  }

  private resolveCargoTarget(actorId: string): { vessel: Vessel; baseDef: VesselDefinition } | null {
    const unit = this.units.get(actorId);
    if (unit) {
      const base = this.baseUnitDefs.get(actorId);
      if (!base) return null;
      return { vessel: unit.barge, baseDef: base.bargeDef };
    }
    const vessel = this.vessels.get(actorId);
    const baseDef = this.baseVesselDefs.get(actorId);
    if (!vessel || !baseDef) return null;
    return { vessel, baseDef };
  }

  handleCargoAction(
    action: CargoActionKind,
    commodityId?: CommodityId,
    actorId = 'player',
  ): CargoActionResult {
    const target = this.resolveCargoTarget(actorId);
    const active = this.contractManager.getActiveContract(actorId);
    const mooredBerthId = this.berthSystem.getMooredBerthIdForActor(actorId);
    let effCommodity = commodityId;
    let overrideTargetDraftFactor: number | undefined;
    if (action === 'startLoad' && active && mooredBerthId === active.spec.originBerthId) {
      effCommodity = commodityId ?? active.spec.commodityId;
      if (effCommodity === active.spec.commodityId) {
        overrideTargetDraftFactor = active.spec.targetDraftFactor;
      }
    }
    const res = this.cargoSystem.handleAction(
      actorId,
      action,
      effCommodity,
      target?.vessel,
      target?.baseDef,
      this.berthSystem,
      overrideTargetDraftFactor,
    );
    if (res.ok) {
      const nextLoad = this.cargoSystem.getLoadIdForActor(actorId);
      if (nextLoad) this.actorLoadIds.set(actorId, nextLoad);
    }
    return res;
  }

  handleContractAction(
    action: ContractActionKind,
    contractId?: string,
    actorId = 'player',
  ): ContractActionResult {
    const target = this.resolveCargoTarget(actorId);
    const cargoSnap = this.cargoSystem.snapshotForActor(actorId, target?.vessel, this.berthSystem);
    const res = this.contractManager.handleAction(
      actorId,
      action,
      contractId,
      target?.vessel,
      cargoSnap,
      this.time,
    );
    if (res.ok) {
      this.onContractStateChanged?.(actorId);
    }
    return res;
  }

  private spawnVesselInternal(
    id: string,
    def: VesselDefinition,
    spawn: SpawnSpec,
    isPlayer: boolean,
    loadId?: LoadConditionId,
  ): Vessel {
    this.baseVesselDefs.set(id, def);
    const effLoad = loadId ?? this.loadId;
    if (isPlayer) {
      this.actorLoadIds.set(id, effLoad);
    }
    const loadedDef = isPlayer ? applyLoadCondition(def, effLoad) : def;
    const [east, north] = this.geo.toLocal(spawn);
    const v = new Vessel(id, loadedDef, {
      east,
      north,
      psi: spawn.headingDeg * DEG,
      u: (spawn.speedKn ?? 0) * KNOT,
      v: 0,
      r: 0,
    });
    if (isPlayer && this.autoPrepareLocksOnSpawn) {
      this.lockSystem?.autoPrepareForSpawn(east, north, v.L, v.B, id);
    }
    if (this.depthField || this.lockSystem || this.berthSystem) {
      // Populate initial depth/UKC/surfaceY immediately for the first snapshot.
      v.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem);
    }
    this.vessels.set(id, v);
    if (isPlayer) {
      this.cargoSystem.registerActor(id, v, def, effLoad);
      this.contractManager.registerActor(id, def.id, v.L, this.env.seed, v.damage.hullIntegrity);
    }
    return v;
  }

  spawnVessel(id: string, def: VesselDefinition, spawn: SpawnSpec, loadId?: LoadConditionId): Vessel {
    return this.spawnVesselInternal(id, def, spawn, true, loadId);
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
    loadId?: LoadConditionId,
  ): TugBargeUnit {
    this.baseUnitDefs.set(id, { tugDef, bargeDef, coupling, hawserLengthM });
    const effLoad = loadId ?? this.loadId;
    if (isPlayer) {
      this.actorLoadIds.set(id, effLoad);
    }
    const loadedBargeDef = isPlayer ? applyLoadCondition(bargeDef, effLoad) : bargeDef;
    const [east, north] = this.geo.toLocal(spawn);
    const unit = new TugBargeUnit(
      id,
      tugDef,
      loadedBargeDef,
      coupling,
      { east, north, psi: spawn.headingDeg * DEG, speedKn: spawn.speedKn },
      hawserLengthM,
    );
    if (isPlayer && this.autoPrepareLocksOnSpawn) {
      const spanLen = unit.tug.L + unit.barge.L;
      this.lockSystem?.autoPrepareForSpawn(east, north, spanLen, Math.max(unit.tug.B, unit.barge.B), id);
    }
    unit.step(0, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem);
    this.units.set(id, unit);
    this.vessels.set(unit.tug.id, unit.tug);
    this.vessels.set(unit.bargeId, unit.barge);
    if (isPlayer) {
      this.cargoSystem.registerActor(id, unit.barge, bargeDef, effLoad);
      this.contractManager.registerActor(
        id,
        bargeDef.id,
        unit.barge.L,
        this.env.seed,
        unit.barge.damage.hullIntegrity,
      );
    }
    return unit;
  }

  spawnTugBarge(
    id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM = 90,
    loadId?: LoadConditionId,
  ): TugBargeUnit {
    return this.spawnTugBargeInternal(id, tugDef, bargeDef, coupling, spawn, hawserLengthM, true, loadId);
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
    this.actorLoadIds.delete(id);
    this.cargoSystem.removeActor(id);
    this.contractManager.removeActor(id);
    this.torpedoSystem.removeActor(id);
    this.lockSystem?.releaseActor(id);
    this.berthSystem.releaseActor(id);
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

  /** Extracts one actor's full physics, damage, cargo, berth, and active contract state. */
  extractActorSavedState(actorId = 'player'): SavedWorldState {
    const unit = this.units.get(actorId);
    const savedCargo = this.cargoSystem.extractSavedCargo(actorId);
    const encodeVessel = (v: Vessel, normId: string, attachCargo: boolean): SavedVesselState => ({
      id: normId,
      east: v.state.east,
      north: v.state.north,
      psi: v.state.psi,
      u: v.state.u,
      v: v.state.v,
      r: v.state.r,
      rpm: [...v.act.rpm],
      rudder: [...v.act.rudder],
      thruster: v.act.thruster,
      input: { ...v.input },
      damage: {
        hullIntegrity: v.damage.hullIntegrity,
        floodFraction: v.damage.floodFraction,
        girderStress: v.damage.girderStress,
        girderHogging: v.damage.girderHogging,
        structuralFatigue: v.damage.structuralFatigue,
        isGrounded: v.damage.isGrounded,
        isBroken: v.damage.isBroken,
        isSunk: v.damage.isSunk,
      },
      ...(attachCargo && savedCargo ? { cargo: savedCargo } : {}),
    });

    const vessels: SavedVesselState[] = [];
    if (unit) {
      vessels.push(encodeVessel(unit.tug, 'player', false));
      vessels.push(encodeVessel(unit.barge, 'player-barge', true));
    } else {
      const v = this.vessels.get(actorId);
      if (v) vessels.push(encodeVessel(v, 'player', true));
    }

    const mooredBerthId = this.berthSystem.getMooredBerthIdForActor(actorId) ?? undefined;
    const activeContract = this.contractManager.getActiveContract(actorId) ?? undefined;
    const coupling = unit
      ? { status: unit.coupling.status, fatigue: unit.coupling.fatigue }
      : undefined;

    return {
      simTime: this.time,
      vessels,
      ...(coupling ? { coupling } : {}),
      ...(mooredBerthId ? { mooredBerthId } : {}),
      ...(activeContract ? { activeContract: cloneActiveContract(activeContract) } : {}),
    };
  }

  /** Restores saved vessel poses, controls, damage/flooding, cargo, couplings, and contracts for a specific actor. */
  restoreActorState(actorId: string, saved: SavedWorldState, restoreLocks = false): void {
    const unit = this.units.get(actorId);
    let restoredCargoState = undefined as SavedVesselState['cargo'];

    for (const sv of saved.vessels) {
      const v =
        sv.id === 'player'
          ? (unit?.tug ?? this.vessels.get(actorId))
          : sv.id === 'player-barge'
            ? (unit?.barge ?? this.vessels.get(`${actorId}-barge`))
            : this.vessels.get(sv.id);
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
        ...createDamageState(),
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
      if (sv.cargo) {
        restoredCargoState = sv.cargo;
      }
    }

    if (saved.coupling && unit) {
      unit.coupling.status = saved.coupling.status;
      unit.coupling.fatigue = clamp(saved.coupling.fatigue, 0, 100);
    }

    const cargoTarget = this.resolveCargoTarget(actorId);
    if (cargoTarget && restoredCargoState) {
      this.cargoSystem.restoreActorCargo(
        actorId,
        cargoTarget.vessel,
        cargoTarget.baseDef,
        restoredCargoState,
      );
      const nextLoad = this.cargoSystem.getLoadIdForActor(actorId);
      if (nextLoad) this.actorLoadIds.set(actorId, nextLoad);
    }

    if (saved.activeContract) {
      this.contractManager.restoreActorContract(
        actorId,
        saved.activeContract,
        cargoTarget?.vessel.damage.hullIntegrity ?? 100,
      );
    }

    if (restoreLocks && saved.locks && this.lockSystem) {
      this.lockSystem.restoreState(saved.locks, this.actorLockPoses(actorId));
    }

    this.refreshZeroStep();

    if (saved.mooredBerthId && cargoTarget) {
      const berth = this.berthSystem.getBerth(saved.mooredBerthId);
      if (berth) {
        this.berthSystem.toggleMoor(
          actorId,
          cargoTarget.vessel.toBerthPose(),
          saved.mooredBerthId,
          undefined,
          unit?.couplingType === 'hawser',
          this.emitEvent,
        );
      }
    }
  }

  /** Restores saved vessel poses, controls, damage/flooding, couplings, and lock states. */
  restoreState(saved: SavedWorldState): void {
    this.time = Math.max(0, saved.simTime);
    this.restoreActorState('player', saved, true);
  }

  setControls(id: string, input: ControlInput): void {
    const unit = this.units.get(id);
    if (unit) {
      unit.setInput(input);
      return;
    }
    this.vessels.get(id)?.setInput(input);
  }

  setHornAndSearchlight(id: string, hornActive: boolean, searchlightOn: boolean): void {
    const v = this.units.get(id)?.tug ?? this.vessels.get(id);
    if (!v) return;
    v.hornActive = hornActive;
    v.searchlightOn = searchlightOn;
  }

  setSubmerge(id: string, active: boolean): void {
    const v = this.units.get(id)?.tug ?? this.vessels.get(id);
    if (!v) return;
    v.submergeCommand = Boolean(active && v.def.submersible);
  }

  fireTorpedo(
    actorId = 'player',
    tubeEnd: TorpedoTubeEnd = 'bow',
    gyroOffsetRad = 0,
  ): TorpedoFireResult {
    const v = this.vessels.get(actorId);
    if (!v) return { ok: false, reason: 'No active vessel' };
    return this.torpedoSystem.fire(v, this.time, tubeEnd, gyroOffsetRad, this.emitEvent);
  }

  setSearchlightAim(id: string, yawRad: number, pitchRad: number): void {
    const v = this.units.get(id)?.tug ?? this.vessels.get(id);
    if (!v) return;
    v.searchlightYawRad = clamp(yawRad, -Math.PI, Math.PI);
    v.searchlightPitchRad = clamp(pitchRad, -0.65, 0.25);
  }

  setAtmosphere(config: AtmosphereConfig): void {
    this.env.setAtmosphere(config);
  }

  setWeather(weatherId: WeatherId, seed = this.env.seed): void {
    this.env.setWeather(weatherId, seed, this.lake);
    this.npcManager.syncRecreationalFleet(this);
  }

  toggleCoupling(id: string): boolean {
    return this.units.get(id)?.toggleCoupling() ?? false;
  }

  step(dt: number): void {
    this.npcManager.update(dt, this);
    this.lockSystem?.step(dt, this.allActorLockPoseGroups());
    this.updateWakeSources();
    const unitVesselIds = new Set<string>();
    const coupledPairs = new Set<string>();
    for (const unit of this.units.values()) {
      unitVesselIds.add(unit.tug.id);
      unitVesselIds.add(unit.bargeId);
      coupledPairs.add(collisionPairKey(unit.tug.id, unit.bargeId));
      unit.step(dt, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem, this.emitEvent);
    }
    for (const [id, v] of this.vessels) {
      if (!unitVesselIds.has(id)) {
        v.step(dt, this.geo, this.depthField, this.env, this.time, this.lockSystem, this.berthSystem, this.emitEvent);
      }
    }
    resolveVesselCollisions(this.vessels.values(), coupledPairs, dt);
    this.torpedoSystem.step(dt, this.time, this.vessels.values(), this.geo, this.depthField, this.emitEvent);
    const changedActors = this.cargoSystem.step(
      dt,
      (aid) => this.resolveCargoTarget(aid),
      this.berthSystem,
      this.emitEvent,
    );
    for (const aid of changedActors) {
      const nextLoad = this.cargoSystem.getLoadIdForActor(aid);
      if (nextLoad) this.actorLoadIds.set(aid, nextLoad);
    }
    for (const aid of this.actorLoadIds.keys()) {
      const activeContract = this.contractManager.getActiveContract(aid);
      if (
        !activeContract ||
        activeContract.status === 'completed' ||
        activeContract.status === 'failed' ||
        activeContract.status === 'abandoned'
      ) {
        continue;
      }
      const target = this.resolveCargoTarget(aid);
      if (!target) continue;
      const cargoSnap = this.cargoSystem.snapshotForActor(aid, target.vessel, this.berthSystem);
      const mooredBerthId = this.berthSystem.getMooredBerthIdForActor(aid);
      const inLockComplexId: 'soo' | 'chicago' | 'welland' | null =
        this.lockSystem && this.lockSystem.isAnyPoseInsideChamber(this.actorLockPoses(aid))
          ? this.lockSystem.config.complexId
          : null;
      if (
        this.contractManager.stepActor(
          dt,
          aid,
          target.vessel,
          cargoSnap,
          mooredBerthId,
          inLockComplexId,
          this.time,
          this.emitEvent,
        )
      ) {
        this.onContractStateChanged?.(aid);
      }
    }
    this.time += dt;
  }

  snapshot(timeScale: number, paused: boolean, viewerActorId = 'player'): WorldSnapshot {
    const viewerPoses = this.actorLockPoses(viewerActorId);
    const lockSnap = this.lockSystem ? this.lockSystem.snapshotForActor(viewerActorId, viewerPoses) : undefined;
    const unit = this.units.get(viewerActorId);
    const viewer = unit ? unit.barge : (this.vessels.get(viewerActorId) ?? this.vessels.get('player'));
    const harborSnap = this.berthSystem.snapshotForActor(
      viewerActorId,
      viewer?.toBerthPose(),
      unit?.couplingType === 'hawser',
    );
    const cargoSnap = this.cargoSystem.snapshotForActor(viewerActorId, viewer, this.berthSystem);
    const contractsSnap = this.contractManager.snapshotForActor(viewerActorId);
    const torpedoes = this.torpedoSystem.torpedoSnapshots();
    const explosions = this.torpedoSystem.explosionSnapshots();
    const torpedoStatus = this.torpedoSystem.getStatusForVessel(unit?.tug ?? this.vessels.get(viewerActorId));
    const localHsM = viewer
      ? this.env.localHsM(this.geo, viewer.state.east, viewer.state.north)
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
      loadId: this.getLoadCondition(viewerActorId),
      vessels: [...this.vessels.values()].map((v) => v.snapshot(this.geo)),
      couplings: [...this.units.values()].map((u) => u.couplingSnapshot()),
      atmosphere: this.env.getAtmosphere(this.time),
      ...(lockSnap ? { locks: lockSnap } : {}),
      harbor: harborSnap,
      ...(cargoSnap ? { cargo: cargoSnap } : {}),
      ...(contractsSnap ? { contracts: contractsSnap } : {}),
      ...(torpedoes.length > 0 ? { torpedoes } : {}),
      ...(explosions.length > 0 ? { explosions } : {}),
      ...(torpedoStatus ? { torpedoStatus } : {}),
    };
  }
}
