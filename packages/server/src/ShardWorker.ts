import {
  encodeAisDigest,
  encodeLocalSnapshot,
  type AisWireRecord,
  type CouplingWireRecord,
  type VesselLocalRecord,
} from '@shipsim/sim-core/protocol/wire';
import type { SpawnSpec } from '@shipsim/sim-core/shared/messages';
import type { ControlInput, CouplingType, LoadConditionId } from '@shipsim/sim-core/shared/types';
import { TileLoader } from '@shipsim/sim-core/sim/bathymetry/TileLoader';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { FsBathymetrySource } from './FsBathymetrySource.js';
import { InterestManager, type InterestEntity } from './InterestManager.js';

export const TICK_HZ = 20;
export const TICK_DT_S = 1 / TICK_HZ;
export const SUBSTEPS_PER_TICK = 3;
export const SUBSTEP_DT_S = TICK_DT_S / SUBSTEPS_PER_TICK; // 1/60 s

export interface ShardClientHandle {
  clientId: string;
  actorId: string;
  netIds: number[];
  lastAckSeq: number;
  sendBinary(frame: ArrayBuffer): void;
}

export interface ShardWorkerOptions {
  lake: LakeId;
  weather?: WeatherId;
  seed?: number;
  waterLevelM?: number;
  loadId?: LoadConditionId;
  dataRoot?: string;
}

/**
 * Authoritative 20 Hz simulation shard for a single lake.
 * Runs 3x 1/60 s physics substeps per tick, maintains spatial interest sets,
 * and encodes binary S2C_LOCAL_SNAPSHOT (0x10) and S2C_AIS_DIGEST (0x11) frames.
 */
export class ShardWorker {
  readonly world: World;
  readonly interest = new InterestManager();
  private readonly clients = new Map<string, ShardClientHandle>();
  private readonly vesselNetIds = new Map<string, number>();
  private readonly netIdToVesselId = new Map<number, string>();
  private nextNetId = 1;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  serverTick = 0;

  constructor(private readonly opts: ShardWorkerOptions) {
    this.world = new World(
      opts.lake,
      null,
      opts.weather ?? 'moderate',
      opts.seed ?? 20261204,
      opts.waterLevelM ?? 0,
      opts.loadId ?? 'loaded',
    );
    // Live multiplayer shards must never alter active lock states when a player spawns.
    this.world.autoPrepareLocksOnSpawn = false;
  }

  async init(): Promise<void> {
    try {
      const loader = new TileLoader(new FsBathymetrySource(this.opts.lake, this.opts.dataRoot));
      const df = await loader.init();
      this.world.setDepthField(df);
    } catch {
      // Bathymetry files may not be present in test/dev environments without generated data.
    }
  }

  start(): void {
    if (this.tickTimer !== null) return;
    this.tickTimer = setInterval(() => this.stepTick(), Math.round(1000 / TICK_HZ));
  }

  stop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private allocNetId(vesselId: string): number {
    const existing = this.vesselNetIds.get(vesselId);
    if (existing !== undefined) return existing;
    const id = this.nextNetId++;
    this.vesselNetIds.set(vesselId, id);
    this.netIdToVesselId.set(id, vesselId);
    return id;
  }

  registerClient(client: ShardClientHandle): void {
    this.clients.set(client.clientId, client);
  }

  unregisterClient(clientId: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      for (const netId of client.netIds) {
        this.interest.removeViewer(netId);
      }
      this.clients.delete(clientId);
    }
  }

  spawnPlayerVessel(
    actorId: string,
    def: VesselDefinition,
    spawn: SpawnSpec,
    loadId?: LoadConditionId,
  ): number {
    const v = this.world.spawnVessel(actorId, def, spawn, loadId);
    return this.allocNetId(v.id);
  }

  spawnPlayerTugBarge(
    actorId: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM?: number,
    loadId?: LoadConditionId,
  ): [number, number] {
    const unit = this.world.spawnTugBarge(actorId, tugDef, bargeDef, coupling, spawn, hawserLengthM, loadId);
    return [this.allocNetId(unit.tug.id), this.allocNetId(unit.bargeId)];
  }

  despawnActor(actorId: string): void {
    const unit = this.world.units.get(actorId);
    if (unit) {
      const tugNet = this.vesselNetIds.get(unit.tug.id);
      const bargeNet = this.vesselNetIds.get(unit.bargeId);
      if (tugNet !== undefined) {
        this.interest.removeViewer(tugNet);
        this.netIdToVesselId.delete(tugNet);
        this.vesselNetIds.delete(unit.tug.id);
      }
      if (bargeNet !== undefined) {
        this.interest.removeViewer(bargeNet);
        this.netIdToVesselId.delete(bargeNet);
        this.vesselNetIds.delete(unit.bargeId);
      }
    } else {
      const netId = this.vesselNetIds.get(actorId);
      if (netId !== undefined) {
        this.interest.removeViewer(netId);
        this.netIdToVesselId.delete(netId);
        this.vesselNetIds.delete(actorId);
      }
    }
    this.world.despawnVesselOrUnit(actorId);
  }

  applyControlIntent(actorId: string, seq: number, input: ControlInput): void {
    this.world.setControls(actorId, input);
    for (const client of this.clients.values()) {
      if (client.actorId === actorId) {
        client.lastAckSeq = seq;
      }
    }
  }

  stepTick(): void {
    for (let i = 0; i < SUBSTEPS_PER_TICK; i++) {
      this.world.step(SUBSTEP_DT_S);
    }
    this.serverTick++;

    const snap = this.world.snapshot(1, false);

    // Rebuild spatial hash grid for interest management.
    const entities: InterestEntity[] = [];
    const vesselSnapByNetId = new Map<number, (typeof snap.vessels)[number]>();
    for (const v of snap.vessels) {
      const netId = this.allocNetId(v.id);
      vesselSnapByNetId.set(netId, v);
      entities.push({
        netId,
        east: v.east,
        north: v.north,
      });
    }
    this.interest.rebuild(entities);

    if (this.clients.size === 0) return;

    const simTimeMs = Math.round(snap.simTime * 1000);
    const aisRecords: AisWireRecord[] = snap.vessels.map((v) => ({
      netId: this.allocNetId(v.id),
      east: v.east,
      north: v.north,
      cog: v.cog,
      sog: v.sog,
      navFlags: v.damage.isGrounded ? 1 : 0,
    }));
    const aisFrame = encodeAisDigest({
      serverTick: this.serverTick,
      vessels: aisRecords,
    });

    for (const client of this.clients.values()) {
      const visible = new Set<number>();
      for (const netId of client.netIds) {
        for (const visId of this.interest.getTier1Visible(netId)) {
          visible.add(visId);
        }
      }

      const vessels: VesselLocalRecord[] = [];
      for (const netId of visible) {
        const v = vesselSnapByNetId.get(netId);
        if (!v) continue;
        const flags =
          (v.damage.isGrounded ? 0x01 : 0) |
          (v.damage.isBroken ? 0x02 : 0) |
          (v.damage.isSunk ? 0x04 : 0) |
          (v.damage.girderHogging ? 0x08 : 0);
        vessels.push({
          netId,
          east: v.east,
          north: v.north,
          heading: v.heading,
          u: v.u,
          v: v.v,
          r: v.r,
          heave: v.heave,
          surfaceY: v.surfaceY,
          pitch: v.pitch,
          roll: v.roll,
          rpm0: v.rpm[0] ?? 0,
          rpm1: v.rpm[1] ?? 0,
          rudder0: v.rudder[0] ?? 0,
          thruster: v.thruster,
          cmdThrottle: v.input.throttle,
          cmdRudderNorm: v.input.rudder,
          stateFlags: flags,
          hullIntegrity: v.damage.hullIntegrity,
          floodFraction: v.damage.floodFraction,
          girderStress: v.damage.girderStress,
        });
      }

      const couplings: CouplingWireRecord[] = [];
      for (const c of snap.couplings) {
        const tugNetId = this.vesselNetIds.get(c.tugId) ?? 0;
        const bargeNetId = this.vesselNetIds.get(c.bargeId) ?? 0;
        if (!visible.has(tugNetId) && !visible.has(bargeNetId)) continue;
        couplings.push({
          tugNetId,
          bargeNetId,
          type: c.type,
          status: c.status,
          loadRatio: c.loadRatio,
          relPitchRad: c.relPitchRad,
          fatigue: c.fatigue,
        });
      }

      const snapshotFrame = encodeLocalSnapshot({
        lake: this.world.lake,
        serverTick: this.serverTick,
        simTimeMs,
        lastAckSeq: client.lastAckSeq,
        localHsM: snap.hsM,
        vessels,
        couplings,
      });

      client.sendBinary(snapshotFrame);
      // Send Tier-2 AIS digest every 20 ticks (1 Hz).
      if (this.serverTick % TICK_HZ === 0) {
        client.sendBinary(aisFrame);
      }
    }
  }
}
