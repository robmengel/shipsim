import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
  FLAG_HORN_ACTIVE,
  FLAG_SEARCHLIGHT_ON,
  FLAG_SUBMERGE,
  WIRE_WEATHER_IDS,
  couplingSnapshotToWireRecord,
  encodeAisDigest,
  encodeEnvLockState,
  encodeHarborState,
  encodeLocalSnapshot,
  encodeTorpedoState,
  vesselSnapshotToAisRecord,
  vesselSnapshotToLocalRecord,
  type CatalogEntryWireRecord,
  type CouplingWireRecord,
  type EnvLockChamberWireRecord,
  type HarborOccupiedWireRecord,
  type VesselLocalRecord,
} from '@shipsim/sim-core/protocol/wire';
import { DEFAULT_BERTHS, getBerthIndexById } from '@shipsim/sim-core/sim/world/Ports';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
import type { NpcFleetEntry, SpawnSpec } from '@shipsim/sim-core/shared/messages';
import { NEUTRAL_INPUT, type ControlInput, type CouplingType, type LoadConditionId, type WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { BathymetrySource } from '@shipsim/sim-core/sim/bathymetry/BathymetrySource';
import { TileLoader } from '@shipsim/sim-core/sim/bathymetry/TileLoader';
import { clamp } from '@shipsim/sim-core/sim/core/math';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { FsBathymetrySource } from './FsBathymetrySource.js';
import { InterestManager, type InterestEntity } from './InterestManager.js';

const TICK_HZ = 20;
const TICK_DT_S = 1 / TICK_HZ;
const TICK_INTERVAL_MS = 1000 / TICK_HZ; // 50 ms
const BASE_SUBSTEPS_PER_TICK = 3;
const SUBSTEP_DT_S = TICK_DT_S / BASE_SUBSTEPS_PER_TICK; // 1/60 s
export const DEFAULT_MP_TIME_SCALE = 2;
const MAX_CATCHUP_STEPS = 4;
const MAX_BUFFERED_INTENTS_PER_ACTOR = 32;
const BATHY_STREAM_MOVE_THRESHOLD_SQ_M = 500 * 500; // Re-stream tiles every 500 m of travel (~31 km window)
const DEFAULT_SERVER_NPC_VESSEL_IDS = ['huron-carrier', 'clair-runner', 'edmund-fitzgerald'] as const;

export interface ShardCatalogChangeDelta {
  upserts: CatalogEntryWireRecord[];
  removedNetIds: number[];
}

function resolveVesselDataDir(dataRoot?: string): string | null {
  const candidates: string[] = [];
  if (dataRoot) {
    candidates.push(resolve(dataRoot, '../vessels'));
    candidates.push(join(dataRoot, 'vessels'));
  }
  candidates.push(resolve(process.cwd(), 'public/data/vessels'));
  const here = dirname(fileURLToPath(import.meta.url));
  candidates.push(resolve(here, '../../../public/data/vessels'));

  for (const dir of candidates) {
    if (existsSync(join(dir, `${DEFAULT_SERVER_NPC_VESSEL_IDS[0]}.json`))) {
      return dir;
    }
  }
  return null;
}

/** RFC 1982 serial number arithmetic for 16-bit unsigned sequence numbers. */
function isNewerU16Seq(seq: number, lastSeq: number): boolean {
  const diff = (seq - lastSeq) & 0xffff;
  return diff > 0 && diff < 0x8000;
}

interface QueuedControlIntent {
  seq: number;
  input: ControlInput;
  flags: number;
}

interface ActorHornState {
  heldS: number;
  cooldownS: number;
  requestedHorn: boolean;
  searchlightOn: boolean;
}

export interface ShardClientHandle {
  clientId: string;
  actorId: string;
  netIds: number[];
  lastAckSeq: number;
  sendBinary(frame: ArrayBuffer): void;
}

export interface ShardWorkerOptions {
  lake: LakeId;
  timeScale?: number;
  weather?: WeatherId;
  seed?: number;
  waterLevelM?: number;
  loadId?: LoadConditionId;
  dataRoot?: string;
  bathymetrySource?: BathymetrySource;
  strictBathymetry?: boolean;
  onTileError?: (err: unknown) => void;
  spawnNpcs?: boolean;
  npcFleet?: readonly NpcFleetEntry[];
  onCatalogChange?: (delta: ShardCatalogChangeDelta) => void;
}

/**
 * Authoritative 20 Hz simulation shard for a single lake.
 * Runs fixed 1/60 s physics substeps scaled by `timeScale` (default 2x = 6 substeps / 50 ms tick),
 * maintains spatial interest sets, streams bathymetry tiles around active vessels, drains
 * u16-validated control intents at tick boundaries, and encodes S2C_LOCAL_SNAPSHOT (0x10) / S2C_AIS_DIGEST (0x11).
 */
export class ShardWorker {
  readonly world: World;
  readonly timeScale: number;
  private readonly substepsPerTick: number;
  readonly interest = new InterestManager();
  lastTileError: unknown = null;
  private tileLoader: TileLoader | null = null;
  private readonly lastStreamedPos = new Map<string, { east: number; north: number }>();
  private readonly pendingInputs = new Map<string, QueuedControlIntent[]>();
  private readonly highestSeqByActor = new Map<string, number>();
  private readonly ackedSeqByActor = new Map<string, number>();
  private readonly hornStateByActor = new Map<string, ActorHornState>();
  private readonly clients = new Map<string, ShardClientHandle>();
  private readonly lastTorpedoNonEmptyByClient = new Set<string>();
  private readonly vesselNetIds = new Map<string, number>();
  private readonly netIdToVesselId = new Map<number, string>();
  private readonly npcCatalogByVesselId = new Map<string, CatalogEntryWireRecord>();
  private catalogChangeListener: ((delta: ShardCatalogChangeDelta) => void) | null;
  private actorDraftChangedListener: ((actorId: string) => void) | null = null;
  private actorContractChangedListener: ((actorId: string) => void) | null = null;
  private actorSimEventListener: ((ev: SimEvent) => void) | null = null;
  private npcFleetSpawned = false;
  private nextNetId = 1;
  private running = false;
  private tickTimer: ReturnType<typeof setTimeout> | null = null;
  private lastLoopTimeMs = 0;
  private accumulatorMs = 0;
  private harborDirty = false;
  serverTick = 0;

  constructor(private readonly opts: ShardWorkerOptions) {
    this.catalogChangeListener = opts.onCatalogChange ?? null;
    this.timeScale = clamp(Math.round(opts.timeScale ?? DEFAULT_MP_TIME_SCALE), 1, 15);
    this.substepsPerTick = BASE_SUBSTEPS_PER_TICK * this.timeScale;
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
    this.world.env.setAtmosphere({ timeOfDayId: 'auto', fogId: 'auto', locked: true });
    this.world.onSimEvent = (ev) => {
      if (ev.type === 'berth_moored' || ev.type === 'berth_lines_parted') {
        this.harborDirty = true;
      }
      if (ev.type === 'cargo_transfer_completed' || ev.type === 'berth_lines_parted') {
        this.actorDraftChangedListener?.(ev.actorId);
      }
      this.actorSimEventListener?.(ev);
    };
    this.world.onContractStateChanged = (actorId) => {
      this.actorContractChangedListener?.(actorId);
    };
  }

  private recordTileError(context: string, err: unknown): void {
    this.lastTileError = err;
    console.error(`[ShardWorker:${this.opts.lake}] Bathymetry ${context}:`, err);
    this.opts.onTileError?.(err);
  }

  async init(centerLat?: number, centerLon?: number): Promise<void> {
    const origin = LAKE_ORIGINS[this.opts.lake];
    const initLat = centerLat ?? origin.lat;
    const initLon = centerLon ?? origin.lon;
    const source = this.opts.bathymetrySource ?? new FsBathymetrySource(this.opts.lake, this.opts.dataRoot);
    const loader = new TileLoader(source);
    loader.onLoadError = (err) => {
      this.recordTileError('tile streaming error', err);
    };
    this.tileLoader = loader;

    try {
      const df = await loader.init(initLat, initLon);
      this.world.setDepthField(df);
      this.streamBathymetryAroundVessels(true);
    } catch (err) {
      this.tileLoader = null;
      this.recordTileError('initialization error', err);
      if (this.opts.strictBathymetry) {
        throw err;
      }
    }

    this.ensureNpcFleetSpawned();
  }

  setCatalogChangeListener(cb: ((delta: ShardCatalogChangeDelta) => void) | null): void {
    this.catalogChangeListener = cb;
  }

  setActorDraftChangedListener(cb: ((actorId: string) => void) | null): void {
    this.actorDraftChangedListener = cb;
  }

  setActorContractChangedListener(cb: ((actorId: string) => void) | null): void {
    this.actorContractChangedListener = cb;
  }

  setActorSimEventListener(cb: ((ev: SimEvent) => void) | null): void {
    this.actorSimEventListener = cb;
  }

  private loadDefaultNpcFleet(): NpcFleetEntry[] {
    const vesselsDir = resolveVesselDataDir(this.opts.dataRoot);
    if (!vesselsDir) return [];
    const fleet: NpcFleetEntry[] = [];
    for (const id of DEFAULT_SERVER_NPC_VESSEL_IDS) {
      const filePath = join(vesselsDir, `${id}.json`);
      if (!existsSync(filePath)) continue;
      try {
        const def = JSON.parse(readFileSync(filePath, 'utf8')) as VesselDefinition;
        fleet.push({ choiceId: id, vessel: def });
      } catch (err) {
        console.warn(`[ShardWorker:${this.opts.lake}] Failed to load NPC vessel '${id}':`, err);
      }
    }
    return fleet;
  }

  ensureNpcFleetSpawned(fleetOverride?: readonly NpcFleetEntry[]): void {
    if (this.opts.spawnNpcs === false || this.npcFleetSpawned) return;
    this.npcFleetSpawned = true;
    const fleet = fleetOverride ?? this.opts.npcFleet ?? this.loadDefaultNpcFleet();
    if (fleet.length === 0) return;
    this.world.spawnNpcFleet('', fleet);
    this.syncNpcCatalog(true);
  }

  getNpcCatalogEntries(): CatalogEntryWireRecord[] {
    this.syncNpcCatalog(false);
    return [...this.npcCatalogByVesselId.values()];
  }

  private syncNpcCatalog(emitCallback: boolean): void {
    const upserts: CatalogEntryWireRecord[] = [];
    const removedNetIds: number[] = [];
    const liveNpcIds = new Set<string>();

    for (const [id, v] of this.world.vessels) {
      if (!id.startsWith('npc:')) continue;
      liveNpcIds.add(id);
      const netId = this.allocNetId(id);
      const prev = this.npcCatalogByVesselId.get(id);
      const draftM = v.def.dimensions.draft;
      if (
        !prev ||
        prev.netId !== netId ||
        prev.defId !== v.def.id ||
        prev.lengthM !== v.L ||
        prev.beamM !== v.B ||
        prev.draftM !== draftM
      ) {
        const rec: CatalogEntryWireRecord = {
          netId,
          vesselId: id,
          ownerActorId: '',
          defId: v.def.id,
          lengthM: v.L,
          beamM: v.B,
          draftM,
          loadId: this.world.loadId,
          isNpc: true,
        };
        this.npcCatalogByVesselId.set(id, rec);
        upserts.push(rec);
      }
    }

    for (const [id, prev] of [...this.npcCatalogByVesselId.entries()]) {
      if (liveNpcIds.has(id)) continue;
      this.npcCatalogByVesselId.delete(id);
      this.lastStreamedPos.delete(id);
      this.interest.removeViewer(prev.netId);
      this.netIdToVesselId.delete(prev.netId);
      this.vesselNetIds.delete(id);
      removedNetIds.push(prev.netId);
    }

    if (emitCallback && (upserts.length > 0 || removedNetIds.length > 0)) {
      this.catalogChangeListener?.({ upserts, removedNetIds });
    }
  }

  private hasPlayerVessels(): boolean {
    for (const id of this.world.vessels.keys()) {
      if (!id.startsWith('npc:')) return true;
    }
    return false;
  }

  private streamBathymetryAroundVessels(force = false): void {
    const loader = this.tileLoader;
    if (!loader) return;

    for (const id of this.lastStreamedPos.keys()) {
      if (!this.world.vessels.has(id)) {
        this.lastStreamedPos.delete(id);
      }
    }

    for (const [id, v] of this.world.vessels) {
      const prev = this.lastStreamedPos.get(id);
      if (!force && prev) {
        const dE = v.state.east - prev.east;
        const dN = v.state.north - prev.north;
        if (dE * dE + dN * dN < BATHY_STREAM_MOVE_THRESHOLD_SQ_M) {
          continue;
        }
      }
      this.lastStreamedPos.set(id, { east: v.state.east, north: v.state.north });
      const { lat, lon } = this.world.geo.toLatLon(v.state.east, v.state.north);
      loader.ensureAround(lat, lon);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastLoopTimeMs = performance.now();
    this.accumulatorMs = 0;
    this.tickTimer = setTimeout(() => this.pumpLoop(), TICK_INTERVAL_MS);
  }

  private pumpLoop(): void {
    if (!this.running) return;
    const nowMs = performance.now();
    const elapsedMs = Math.max(0, nowMs - this.lastLoopTimeMs);
    this.lastLoopTimeMs = nowMs;
    this.accumulatorMs += elapsedMs;

    let steps = 0;
    while (this.accumulatorMs >= TICK_INTERVAL_MS && steps < MAX_CATCHUP_STEPS) {
      this.stepTick();
      this.accumulatorMs -= TICK_INTERVAL_MS;
      steps++;
    }

    if (this.accumulatorMs >= TICK_INTERVAL_MS) {
      this.accumulatorMs = this.accumulatorMs % TICK_INTERVAL_MS;
    }

    if (!this.running) return;
    const nextDelayMs = Math.max(1, Math.round(TICK_INTERVAL_MS - this.accumulatorMs));
    this.tickTimer = setTimeout(() => this.pumpLoop(), nextDelayMs);
  }

  stop(): void {
    this.running = false;
    if (this.tickTimer !== null) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    this.accumulatorMs = 0;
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
    this.ensureNpcFleetSpawned();
    const prevAck = this.ackedSeqByActor.get(client.actorId);
    if (prevAck !== undefined) {
      client.lastAckSeq = prevAck;
    }
    this.clients.set(client.clientId, client);
  }

  unregisterClient(clientId: string): void {
    this.lastTorpedoNonEmptyByClient.delete(clientId);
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
    this.tileLoader?.ensureAround(spawn.lat, spawn.lon);
    const v = this.world.spawnVessel(actorId, def, spawn, loadId);
    this.lastStreamedPos.set(v.id, { east: v.state.east, north: v.state.north });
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
    this.tileLoader?.ensureAround(spawn.lat, spawn.lon);
    const unit = this.world.spawnTugBarge(actorId, tugDef, bargeDef, coupling, spawn, hawserLengthM, loadId);
    this.lastStreamedPos.set(unit.tug.id, { east: unit.tug.state.east, north: unit.tug.state.north });
    this.lastStreamedPos.set(unit.bargeId, { east: unit.barge.state.east, north: unit.barge.state.north });
    return [this.allocNetId(unit.tug.id), this.allocNetId(unit.bargeId)];
  }

  despawnActor(actorId: string): void {
    this.pendingInputs.delete(actorId);
    this.highestSeqByActor.delete(actorId);
    this.ackedSeqByActor.delete(actorId);
    const unit = this.world.units.get(actorId);
    if (unit) {
      const tugNet = this.vesselNetIds.get(unit.tug.id);
      const bargeNet = this.vesselNetIds.get(unit.bargeId);
      this.lastStreamedPos.delete(unit.tug.id);
      this.lastStreamedPos.delete(unit.bargeId);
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
      this.lastStreamedPos.delete(actorId);
      if (netId !== undefined) {
        this.interest.removeViewer(netId);
        this.netIdToVesselId.delete(netId);
        this.vesselNetIds.delete(actorId);
      }
    }
    this.world.despawnVesselOrUnit(actorId);
  }

  /**
   * Buffers a u16-sequence-validated control intent to be applied at the next tick boundary.
   * Returns true if accepted, false if dropped due to non-monotonic sequence or invalid input.
   */
  enqueueControlIntent(actorId: string, seq: number, input: ControlInput, flags = 0): boolean {
    if (
      !Number.isFinite(input.throttle) ||
      !Number.isFinite(input.rudder) ||
      !Number.isFinite(input.thruster)
    ) {
      return false;
    }

    const seqU16 = seq & 0xffff;
    const prevSeq = this.highestSeqByActor.get(actorId);
    if (prevSeq !== undefined && !isNewerU16Seq(seqU16, prevSeq)) {
      return false;
    }

    this.highestSeqByActor.set(actorId, seqU16);
    const sanitized: ControlInput = {
      throttle: clamp(input.throttle, -1, 1),
      rudder: clamp(input.rudder, -Math.PI / 2, Math.PI / 2),
      thruster: clamp(input.thruster, -1, 1),
    };

    let queue = this.pendingInputs.get(actorId);
    if (!queue) {
      queue = [];
      this.pendingInputs.set(actorId, queue);
    }
    if (queue.length >= MAX_BUFFERED_INTENTS_PER_ACTOR) {
      queue.shift();
    }
    queue.push({ seq: seqU16, input: sanitized, flags: flags & 0xff });
    return true;
  }

  applyControlIntent(actorId: string, seq: number, input: ControlInput, flags = 0): boolean {
    return this.enqueueControlIntent(actorId, seq, input, flags);
  }

  /** Clears queued inputs, resets sequence tracking for reconnect, and zeroes vessel helm controls. */
  neutralizeActorControls(actorId: string): void {
    this.pendingInputs.delete(actorId);
    this.highestSeqByActor.delete(actorId);
    this.ackedSeqByActor.delete(actorId);
    this.hornStateByActor.delete(actorId);
    this.world.setControls(actorId, { ...NEUTRAL_INPUT });
    this.world.setHornAndSearchlight(actorId, false, false);
    this.world.setSubmerge(actorId, false);
  }

  private drainPendingControlIntents(): void {
    for (const [actorId, queue] of this.pendingInputs) {
      if (queue.length === 0) continue;
      const latest = queue[queue.length - 1]!;
      queue.length = 0;
      this.world.setControls(actorId, latest.input);
      const requestedHorn = (latest.flags & FLAG_HORN_ACTIVE) !== 0;
      const searchlightOn = (latest.flags & FLAG_SEARCHLIGHT_ON) !== 0;
      const submerge = (latest.flags & FLAG_SUBMERGE) !== 0;
      this.world.setSubmerge(actorId, submerge);
      const existingHorn = this.hornStateByActor.get(actorId);
      if (existingHorn) {
        existingHorn.requestedHorn = requestedHorn;
        existingHorn.searchlightOn = searchlightOn;
      } else {
        this.hornStateByActor.set(actorId, {
          heldS: 0,
          cooldownS: 0,
          requestedHorn,
          searchlightOn,
        });
      }
      this.ackedSeqByActor.set(actorId, latest.seq);
      for (const client of this.clients.values()) {
        if (client.actorId === actorId) {
          client.lastAckSeq = latest.seq;
        }
      }
    }
  }

  private stepActorHorns(): void {
    for (const [actorId, st] of this.hornStateByActor) {
      if (!this.world.vessels.has(actorId)) {
        this.hornStateByActor.delete(actorId);
        continue;
      }
      let effectiveHorn = false;
      if (st.cooldownS > 0) {
        st.cooldownS = Math.max(0, st.cooldownS - TICK_DT_S);
        st.heldS = 0;
      } else if (st.requestedHorn) {
        st.heldS += TICK_DT_S;
        if (st.heldS >= 12.0) {
          st.cooldownS = 2.0;
          st.heldS = 0;
        } else {
          effectiveHorn = true;
        }
      } else {
        st.heldS = 0;
      }
      this.world.setHornAndSearchlight(actorId, effectiveHorn, st.searchlightOn);
    }
  }

  buildEnvLockFrame(viewerActorId: string): ArrayBuffer {
    const snap = this.world.snapshot(this.timeScale, false, viewerActorId);
    const rawWeather = this.world.env.preset.id as WeatherId;
    const weatherId: WeatherId = WIRE_WEATHER_IDS.includes(rawWeather) ? rawWeather : 'moderate';
    const chambers: EnvLockChamberWireRecord[] = (snap.locks?.locks ?? []).map((ch) => ({
      id: ch.id,
      phase: ch.phase,
      direction: ch.direction,
      waterElevationM: ch.waterElevationM,
      westGateOpen: ch.westGateOpen,
      eastGateOpen: ch.eastGateOpen,
      westSignal: ch.westSignal,
      eastSignal: ch.eastSignal,
      progress: ch.progress,
      remainingS: ch.remainingS,
      moored: ch.moored,
    }));

    const atmo = snap.atmosphere ?? this.world.env.getAtmosphere(this.world.time);
    return encodeEnvLockState({
      lake: this.world.lake,
      weatherId,
      waveSeed: this.world.env.seed,
      simTimeMs: Math.round(this.world.time * 1000),
      waterLevelM: this.world.waterLevelM,
      timeScale: this.timeScale,
      ...(snap.locks?.activeLockId ? { activeLockId: snap.locks.activeLockId } : {}),
      serverTick: this.serverTick,
      chambers,
      timeOfDayId: atmo.timeOfDayId,
      fogId: atmo.fogId,
      solarHour: atmo.solarHour,
      atmosphereLocked: true,
    });
  }

  buildHarborStateFrame(viewerActorId: string): ArrayBuffer {
    const occupied: HarborOccupiedWireRecord[] = [];
    for (const b of this.world.berthSystem.berths) {
      if (!b.mooredVesselId) continue;
      const netId = this.vesselNetIds.get(b.mooredVesselId);
      if (netId === undefined) continue;
      const berthIdx = getBerthIndexById(b.spec.id, DEFAULT_BERTHS);
      if (berthIdx < 0) continue;
      occupied.push({
        berthIdx,
        lineLoadRatio: b.maxLineLoadRatio,
        mooredNetId: netId,
        touchSpeedMs: b.touchSpeedMs,
      });
    }
    const viewerBerthId = this.world.berthSystem.getMooredBerthIdForActor(viewerActorId);
    const viewerIdx = viewerBerthId ? getBerthIndexById(viewerBerthId, DEFAULT_BERTHS) : -1;
    return encodeHarborState({
      lake: this.world.lake,
      serverTick: this.serverTick,
      ...(viewerIdx >= 0 ? { viewerBerthIdx: viewerIdx } : {}),
      occupied,
    });
  }

  /** Immediately sends 0x13 env/lock state, 0x15 harbor state, 0x10 AOI local snapshot, and 0x11 AIS digest. */
  sendHydrationSnapshots(client: ShardClientHandle): void {
    client.sendBinary(this.buildEnvLockFrame(client.actorId));
    this.emitSnapshots(client);
    client.sendBinary(this.buildHarborStateFrame(client.actorId));
  }

  stepTick(): void {
    if (this.clients.size === 0 && !this.hasPlayerVessels()) {
      this.world.time += SUBSTEP_DT_S * this.substepsPerTick;
      this.serverTick++;
      return;
    }
    this.drainPendingControlIntents();
    this.stepActorHorns();
    this.streamBathymetryAroundVessels(false);
    for (let i = 0; i < this.substepsPerTick; i++) {
      this.world.step(SUBSTEP_DT_S);
    }
    this.serverTick++;
    this.syncNpcCatalog(true);
    this.emitSnapshots();
  }

  private emitSnapshots(targetClient?: ShardClientHandle): void {
    const recipients = targetClient ? [targetClient] : [...this.clients.values()];
    const clientSnapByActor = new Map<string, WorldSnapshot>();
    const localHsByActor = new Map<string, number>();
    const mooredVesselIds = new Set<string>();
    const mooredBerthVesselIds = new Set<string>();
    const lockIdByVesselId = new Map<string, string>();

    for (const b of this.world.berthSystem.berths) {
      if (b.mooredVesselId) mooredBerthVesselIds.add(b.mooredVesselId);
    }

    for (const client of this.clients.values()) {
      if (clientSnapByActor.has(client.actorId)) continue;
      const actorSnap = this.world.snapshot(this.timeScale, false, client.actorId);
      clientSnapByActor.set(client.actorId, actorSnap);

      const unit = this.world.units.get(client.actorId);
      const localHsM = unit
        ? this.world.env.localHsM(this.world.geo, unit.tug.state.east, unit.tug.state.north)
        : actorSnap.hsM;
      localHsByActor.set(client.actorId, localHsM);

      const lockSnap = actorSnap.locks;
      if (lockSnap) {
        const mooredChamber = lockSnap.locks.find((ch) => ch.moored);
        const clearance = lockSnap.clearance;
        const lockId =
          mooredChamber?.id ??
          (clearance && (clearance.insideChamber || clearance.distToLockM <= 2500) ? clearance.lockId : undefined);
        if (mooredChamber) {
          if (unit) {
            mooredVesselIds.add(unit.tug.id);
            mooredVesselIds.add(unit.bargeId);
          } else {
            mooredVesselIds.add(client.actorId);
          }
        }
        if (lockId) {
          if (unit) {
            lockIdByVesselId.set(unit.tug.id, lockId);
            lockIdByVesselId.set(unit.bargeId, lockId);
          } else {
            lockIdByVesselId.set(client.actorId, lockId);
          }
        }
      }
    }

    const snap = clientSnapByActor.values().next().value ?? this.world.snapshot(1, false);
    const lockCfg = this.world.lockSystem?.config;

    const entities: InterestEntity[] = [];
    const vesselSnapByNetId = new Map<number, (typeof snap.vessels)[number]>();
    for (const v of snap.vessels) {
      const netId = this.allocNetId(v.id);
      vesselSnapByNetId.set(netId, v);
      let lockId = lockIdByVesselId.get(v.id);
      if (!lockId && lockCfg) {
        const dE = v.east - lockCfg.originEast;
        const dN = v.north - lockCfg.originNorth;
        if (dE * dE + dN * dN <= 2500 * 2500) {
          lockId = lockCfg.defaultLockId;
        }
      }
      entities.push({
        netId,
        east: v.east,
        north: v.north,
        ...(lockId ? { lockId } : {}),
      });
    }
    this.interest.rebuild(entities);

    if (recipients.length === 0) return;

    const simTimeMs = Math.round(snap.simTime * 1000);
    const sendAis = targetClient !== undefined || this.serverTick % TICK_HZ === 0;
    const aisFrame = sendAis
      ? encodeAisDigest({
          serverTick: this.serverTick,
          vessels: snap.vessels.map((v) => vesselSnapshotToAisRecord(this.allocNetId(v.id), v)),
        })
      : null;

    for (const client of recipients) {
      const visible = new Set<number>();
      for (const netId of client.netIds) {
        for (const visId of this.interest.getTier1Visible(netId)) {
          visible.add(visId);
        }
      }

      const couplings: CouplingWireRecord[] = [];
      for (const c of snap.couplings) {
        const tugNetId = this.vesselNetIds.get(c.tugId);
        const bargeNetId = this.vesselNetIds.get(c.bargeId);
        if (tugNetId === undefined || bargeNetId === undefined) continue;
        if (!visible.has(tugNetId) && !visible.has(bargeNetId)) continue;
        visible.add(tugNetId);
        visible.add(bargeNetId);
        couplings.push(couplingSnapshotToWireRecord(tugNetId, bargeNetId, c));
      }

      const vessels: VesselLocalRecord[] = [];
      for (const netId of visible) {
        const v = vesselSnapByNetId.get(netId);
        if (!v) continue;
        const maxAngleDeg = this.world.vessels.get(v.id)?.def.driveUnits[0]?.rudder.maxAngleDeg ?? 35;
        vessels.push(
          vesselSnapshotToLocalRecord(
            netId,
            v,
            maxAngleDeg * DEG,
            mooredVesselIds.has(v.id),
            mooredBerthVesselIds.has(v.id),
          ),
        );
      }

      client.sendBinary(
        encodeLocalSnapshot({
          lake: this.world.lake,
          serverTick: this.serverTick,
          simTimeMs,
          lastAckSeq: client.lastAckSeq,
          localHsM: localHsByActor.get(client.actorId) ?? snap.hsM,
          vessels,
          couplings,
        }),
      );
      if (aisFrame) {
        client.sendBinary(aisFrame);
      }
      const actorSnap = clientSnapByActor.get(client.actorId);
      const viewerVessel = this.world.units.get(client.actorId)?.tug ?? this.world.vessels.get(client.actorId);
      const torpRadiusSq = 12_000 * 12_000;
      const nearTorpedoes = (snap.torpedoes ?? []).filter((t) => {
        if (!viewerVessel) return false;
        const dE = t.east - viewerVessel.state.east;
        const dN = t.north - viewerVessel.state.north;
        return dE * dE + dN * dN <= torpRadiusSq;
      });
      const nearExplosions = (snap.explosions ?? []).filter((e) => {
        if (!viewerVessel) return false;
        const dE = e.east - viewerVessel.state.east;
        const dN = e.north - viewerVessel.state.north;
        return dE * dE + dN * dN <= torpRadiusSq;
      });
      const torpStatus = actorSnap?.torpedoStatus;
      const hasTorpPayload = nearTorpedoes.length > 0 || nearExplosions.length > 0 || torpStatus !== undefined;
      if (hasTorpPayload || this.lastTorpedoNonEmptyByClient.has(client.clientId)) {
        client.sendBinary(
          encodeTorpedoState({
            serverTick: this.serverTick,
            torpedoes: nearTorpedoes,
            explosions: nearExplosions,
            ...(torpStatus ? { status: torpStatus } : {}),
          }),
        );
        if (hasTorpPayload) {
          this.lastTorpedoNonEmptyByClient.add(client.clientId);
        } else {
          this.lastTorpedoNonEmptyByClient.delete(client.clientId);
        }
      }
      if (!targetClient && (this.harborDirty || this.serverTick % 10 === 0)) {
        client.sendBinary(this.buildHarborStateFrame(client.actorId));
      }
      if (!targetClient && this.serverTick % TICK_HZ === 0) {
        client.sendBinary(this.buildEnvLockFrame(client.actorId));
      }
      if (!targetClient && this.serverTick % TICK_HZ === 0 && this.world.contractManager.getActiveContract(client.actorId)) {
        this.actorContractChangedListener?.(client.actorId);
      }
    }
    this.harborDirty = false;
  }
}
