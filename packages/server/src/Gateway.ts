import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  LAKE_IDS,
  OP_CLOCK_PING,
  OP_COMMAND,
  OP_CONTROL_INTENT,
  WIRE_LOAD_IDS,
  WIRE_LOCK_ACTIONS,
  WIRE_LOCK_IDS,
  WIRE_WEATHER_IDS,
  decodeClockPing,
  decodeCommand,
  decodeControlIntent,
  encodeAisDigest,
  encodeCatalogDelta,
  encodeClockPong,
  encodeEnvLockState,
  encodeLocalSnapshot,
  type AisWireRecord,
  type CatalogEntryWireRecord,
  type ClientCommand,
  type CouplingWireRecord,
  type EnvLockChamberWireRecord,
  type VesselLocalRecord,
  type WireLockAction,
} from '@shipsim/sim-core/protocol/wire';
import { SIM_CONSTANTS } from '@shipsim/sim-core/shared/constants';
import type { SpawnSpec } from '@shipsim/sim-core/shared/messages';
import type { CouplingType, LoadConditionId, LockId } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { ShardWorker, type ShardClientHandle } from './ShardWorker.js';

const DISCONNECT_GRACE_MS = 90_000;

const SERVER_VESSEL_IDS = [
  'huron-carrier',
  'clair-runner',
  'edmund-fitzgerald',
  'paul-r-tregurtha',
  'great-lakes-tug',
  'great-lakes-barge',
  'mark-v-soc',
] as const;

interface TugBargeChoiceSpec {
  tugDefId: string;
  bargeDefId: string;
  coupling: CouplingType;
  hawserLengthM?: number;
}

const SERVER_TUG_BARGE_CHOICES: Record<string, TugBargeChoiceSpec> = {
  'atb-mackinac': {
    tugDefId: 'great-lakes-tug',
    bargeDefId: 'great-lakes-barge',
    coupling: 'atb',
  },
  'itb-mackinac': {
    tugDefId: 'great-lakes-tug',
    bargeDefId: 'great-lakes-barge',
    coupling: 'itb',
  },
  'hawser-mackinac': {
    tugDefId: 'great-lakes-tug',
    bargeDefId: 'great-lakes-barge',
    coupling: 'hawser',
    hawserLengthM: 90,
  },
};

export interface ServerSpawnPreset {
  id: string;
  lake: LakeId;
  lat: number;
  lon: number;
  headingDeg: number;
  speedKn?: number;
}

export interface GatewayOptions {
  port?: number;
  host?: string;
  graceMs?: number;
  publicDataRoot?: string;
}

interface ConnectedSession {
  clientId: string;
  actorId: string;
  sessionToken: string;
  lake: LakeId;
  ws: WebSocket;
  handle: ShardClientHandle;
}

interface GraceEntry {
  actorId: string;
  sessionToken: string;
  lake: LakeId;
  netIds: number[];
  timer: ReturnType<typeof setTimeout>;
}

function resolveDefaultPublicDataRoot(): string {
  const fromCwd = resolve(process.cwd(), 'public/data');
  if (existsSync(join(fromCwd, 'ports/ports.json'))) return fromCwd;
  const here = dirname(fileURLToPath(import.meta.url));
  const fromPkg = resolve(here, '../../../public/data');
  if (existsSync(join(fromPkg, 'ports/ports.json'))) return fromPkg;
  return fromCwd;
}

/**
 * WebSocket gateway handling binary protocol frames:
 * - 0x01 C2S_CONTROL_INTENT -> ShardWorker.applyControlIntent
 * - 0x02 C2S_COMMAND -> lock operations, load condition, tug-barge coupling
 * - 0x03 C2S_CLOCK_PING -> 0x14 S2C_CLOCK_PONG
 * and JSON handshake/control messages, server-authoritative catalog & spawn resolution,
 * cryptographic session tokens for 90s disconnect grace recovery, and baseline hydration
 * (0x12 S2C_CATALOG_DELTA, 0x13 S2C_ENV_LOCK_STATE, 0x10 S2C_LOCAL_SNAPSHOT, 0x11 S2C_AIS_DIGEST).
 */
export class Gateway {
  private wss: WebSocketServer | null = null;
  private readonly shards = new Map<LakeId, ShardWorker>();
  private readonly sessions = new Map<string, ConnectedSession>();
  private readonly activeByToken = new Map<string, ConnectedSession>();
  private readonly activeByActor = new Map<string, ConnectedSession>();
  private readonly graceByToken = new Map<string, GraceEntry>();
  private readonly graceByActor = new Map<string, GraceEntry>();
  private readonly shardCatalogs = new Map<LakeId, Map<number, CatalogEntryWireRecord>>();
  private readonly vesselNetIdsByShard = new Map<LakeId, Map<string, number>>();
  private readonly vesselDefs = new Map<string, VesselDefinition>();
  private readonly spawnsById = new Map<string, ServerSpawnPreset>();
  private readonly spawnsByLake = new Map<LakeId, ServerSpawnPreset[]>();
  private readonly graceMs: number;
  private readonly publicDataRoot: string;
  private catalogLoaded = false;
  private nextClientSeq = 1;
  private nextActorSeq = 1;

  constructor(private readonly opts: GatewayOptions = {}) {
    this.graceMs = opts.graceMs ?? DISCONNECT_GRACE_MS;
    this.publicDataRoot = opts.publicDataRoot ?? resolveDefaultPublicDataRoot();
  }

  private ensureAuthoritativeCatalogLoaded(): void {
    if (this.catalogLoaded) return;
    this.catalogLoaded = true;

    for (const id of SERVER_VESSEL_IDS) {
      const filePath = join(this.publicDataRoot, 'vessels', `${id}.json`);
      const raw = readFileSync(filePath, 'utf8');
      const def = JSON.parse(raw) as VesselDefinition;
      this.vesselDefs.set(def.id, def);
    }

    const portsPath = join(this.publicDataRoot, 'ports/ports.json');
    const portsRaw = JSON.parse(readFileSync(portsPath, 'utf8')) as {
      spawns?: ServerSpawnPreset[];
    };
    for (const sp of portsRaw.spawns ?? []) {
      if (
        typeof sp.id === 'string' &&
        LAKE_IDS.includes(sp.lake) &&
        Number.isFinite(sp.lat) &&
        Number.isFinite(sp.lon) &&
        Number.isFinite(sp.headingDeg)
      ) {
        this.spawnsById.set(sp.id, sp);
        let list = this.spawnsByLake.get(sp.lake);
        if (!list) {
          list = [];
          this.spawnsByLake.set(sp.lake, list);
        }
        list.push(sp);
      }
    }
  }

  registerShard(lake: LakeId, shard: ShardWorker): void {
    this.shards.set(lake, shard);
    if (!this.shardCatalogs.has(lake)) {
      this.shardCatalogs.set(lake, new Map());
    }
    if (!this.vesselNetIdsByShard.has(lake)) {
      this.vesselNetIdsByShard.set(lake, new Map());
    }
  }

  getShard(lake: LakeId): ShardWorker | undefined {
    return this.shards.get(lake);
  }

  start(): Promise<number> {
    this.ensureAuthoritativeCatalogLoaded();
    return new Promise((resolvePort, reject) => {
      const port = this.opts.port ?? 8080;
      const host = this.opts.host ?? '0.0.0.0';
      const wss = new WebSocketServer({ port, host });
      this.wss = wss;

      wss.once('listening', () => {
        const addr = wss.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolvePort(boundPort);
      });
      wss.once('error', reject);

      wss.on('connection', (ws) => this.handleConnection(ws));
    });
  }

  async stop(): Promise<void> {
    for (const entry of this.graceByToken.values()) {
      clearTimeout(entry.timer);
    }
    this.graceByToken.clear();
    this.graceByActor.clear();
    this.activeByToken.clear();
    this.activeByActor.clear();
    this.sessions.clear();

    if (this.wss) {
      await new Promise<void>((done) => {
        this.wss!.close(() => done());
      });
      this.wss = null;
    }
  }

  private sendJsonError(ws: WebSocket, message: string, code = 'BAD_REQUEST'): void {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: 'error', code, message }));
    }
  }

  private handleConnection(ws: WebSocket): void {
    const clientId = `c_${this.nextClientSeq++}`;
    let session: ConnectedSession | null = null;

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = toArrayBuffer(data);
        if (buf.byteLength < 1) return;
        const op = new DataView(buf).getUint8(0);

        try {
          if (op === OP_CLOCK_PING) {
            const clientSendMs = decodeClockPing(buf);
            const shard = session ? this.shards.get(session.lake) : undefined;
            const simTimeS = shard ? shard.world.time : 0;
            const tick = shard ? shard.serverTick : 0;
            ws.send(encodeClockPong(clientSendMs, simTimeS, tick));
            return;
          }

          if (op === OP_CONTROL_INTENT && session) {
            const frame = decodeControlIntent(buf);
            const shard = this.shards.get(session.lake);
            shard?.enqueueControlIntent(session.actorId, frame.seq, frame.input);
            return;
          }

          if (op === OP_COMMAND && session) {
            const cmd = decodeCommand(buf);
            this.executeClientCommand(session, cmd);
            return;
          }
        } catch (err) {
          console.warn(`[Gateway] Rejected malformed binary frame (op=0x${op.toString(16)}) from ${clientId}:`, err);
          this.sendJsonError(ws, 'Malformed binary frame', 'INVALID_FRAME');
        }
        return;
      }

      let msg: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(data.toString());
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          this.sendJsonError(ws, 'Malformed JSON message: expected object', 'INVALID_JSON');
          return;
        }
        msg = parsed as Record<string, unknown>;
      } catch (err) {
        console.warn(`[Gateway] Malformed JSON payload from ${clientId}:`, err);
        this.sendJsonError(ws, 'Malformed JSON payload', 'INVALID_JSON');
        return;
      }

      try {
        if (msg.type === 'join') {
          if (session) {
            this.sendJsonError(ws, 'Connection already joined an active session', 'ALREADY_JOINED');
            return;
          }
          session = this.handleJoin(clientId, ws, msg);
        } else if (msg.type === 'leave' && session) {
          this.handleLeave(session);
          session = null;
          return;
        } else if (msg.type === 'command' && session) {
          this.handleCommand(session, msg);
        }
      } catch (err) {
        console.error(`[Gateway] Runtime error handling '${String(msg.type)}' from ${clientId}:`, err);
        this.sendJsonError(ws, 'Internal server error handling request', 'INTERNAL_ERROR');
      }
    });

    ws.on('close', () => {
      if (!session) return;
      const closed = session;
      session = null;
      this.sessions.delete(closed.clientId);
      this.activeByToken.delete(closed.sessionToken);
      this.activeByActor.delete(closed.actorId);

      const shard = this.shards.get(closed.lake);
      if (shard) {
        shard.unregisterClient(closed.clientId);
        // Zero helm controls immediately so unpiloted ships do not steam away during the 90s grace window.
        shard.neutralizeActorControls(closed.actorId);
      }

      // Start 90s disconnect grace timer before releasing locks & despawning.
      const existingGrace = this.graceByToken.get(closed.sessionToken);
      if (existingGrace) {
        clearTimeout(existingGrace.timer);
        this.graceByToken.delete(existingGrace.sessionToken);
        this.graceByActor.delete(existingGrace.actorId);
      }

      console.log(
        `[Gateway] Disconnected ${closed.clientId} (${closed.actorId}) on '${closed.lake}'; starting ${this.graceMs}ms grace timer`,
      );

      const timer = setTimeout(() => {
        this.graceByToken.delete(closed.sessionToken);
        this.graceByActor.delete(closed.actorId);
        const targetShard = this.shards.get(closed.lake);
        if (targetShard) {
          targetShard.world.lockSystem?.releaseActor(closed.actorId);
          targetShard.despawnActor(closed.actorId);
        }
        this.removeCatalogEntriesForNetIds(closed.lake, closed.handle.netIds, targetShard?.serverTick ?? 0);
        console.log(`[Gateway] Grace expired for ${closed.actorId} on '${closed.lake}'; despawned`);
      }, this.graceMs);

      const entry: GraceEntry = {
        actorId: closed.actorId,
        sessionToken: closed.sessionToken,
        lake: closed.lake,
        netIds: closed.handle.netIds,
        timer,
      };
      this.graceByToken.set(closed.sessionToken, entry);
      this.graceByActor.set(closed.actorId, entry);
    });
  }

  private mintActorId(): string {
    let candidate = `a_${this.nextActorSeq++}`;
    while (this.activeByActor.has(candidate) || this.graceByActor.has(candidate)) {
      candidate = `a_${this.nextActorSeq++}`;
    }
    return candidate;
  }

  private mintSessionToken(): string {
    let token = randomBytes(24).toString('base64url');
    while (this.activeByToken.has(token) || this.graceByToken.has(token)) {
      token = randomBytes(24).toString('base64url');
    }
    return token;
  }

  private resolveAuthoritativeSpawn(lake: LakeId, requestedSpawnId: unknown): SpawnSpec {
    this.ensureAuthoritativeCatalogLoaded();
    if (typeof requestedSpawnId === 'string' && requestedSpawnId.length > 0) {
      const preset = this.spawnsById.get(requestedSpawnId);
      if (preset && preset.lake === lake) {
        return {
          lat: preset.lat,
          lon: preset.lon,
          headingDeg: preset.headingDeg,
          ...(preset.speedKn !== undefined ? { speedKn: preset.speedKn } : {}),
        };
      }
    }

    if (lake === 'stclair') {
      const defSpawn = this.spawnsById.get(SIM_CONSTANTS.defaultSpawnId);
      if (defSpawn && defSpawn.lake === lake) {
        return {
          lat: defSpawn.lat,
          lon: defSpawn.lon,
          headingDeg: defSpawn.headingDeg,
          ...(defSpawn.speedKn !== undefined ? { speedKn: defSpawn.speedKn } : {}),
        };
      }
    }

    const lakeDefault = this.spawnsByLake.get(lake)?.[0];
    if (lakeDefault) {
      return {
        lat: lakeDefault.lat,
        lon: lakeDefault.lon,
        headingDeg: lakeDefault.headingDeg,
        ...(lakeDefault.speedKn !== undefined ? { speedKn: lakeDefault.speedKn } : {}),
      };
    }

    const origin = LAKE_ORIGINS[lake];
    return { lat: origin.lat, lon: origin.lon, headingDeg: 0 };
  }

  private resolveAuthoritativeLoadId(requestedLoadId: unknown, fallback: LoadConditionId): LoadConditionId {
    if (typeof requestedLoadId === 'string' && WIRE_LOAD_IDS.includes(requestedLoadId as LoadConditionId)) {
      return requestedLoadId as LoadConditionId;
    }
    return fallback;
  }

  private spawnAuthoritativeChoice(
    lake: LakeId,
    shard: ShardWorker,
    actorId: string,
    requestedDefId: unknown,
    spawn: SpawnSpec,
    loadId: LoadConditionId,
  ): { netIds: number[]; upserts: CatalogEntryWireRecord[] } {
    this.ensureAuthoritativeCatalogLoaded();
    const rawId = typeof requestedDefId === 'string' && requestedDefId.length > 0 ? requestedDefId : '';
    const catalog = this.getOrCreateShardCatalog(lake);
    const netMap = this.getOrCreateShardVesselNetMap(lake);

    const tbSpec = SERVER_TUG_BARGE_CHOICES[rawId];
    if (tbSpec) {
      const tugBase = this.vesselDefs.get(tbSpec.tugDefId);
      const bargeBase = this.vesselDefs.get(tbSpec.bargeDefId);
      if (tugBase && bargeBase) {
        const tugDef = structuredClone(tugBase);
        const bargeDef = structuredClone(bargeBase);
        const [tugNetId, bargeNetId] = shard.spawnPlayerTugBarge(
          actorId,
          tugDef,
          bargeDef,
          tbSpec.coupling,
          spawn,
          tbSpec.hawserLengthM,
          loadId,
        );
        const unit = shard.world.units.get(actorId);
        const tugVessel = unit?.tug;
        const bargeVessel = unit?.barge;
        const tugEntry: CatalogEntryWireRecord = {
          netId: tugNetId,
          vesselId: tugVessel?.id ?? `${actorId}:tug`,
          ownerActorId: actorId,
          defId: tugDef.id,
          lengthM: tugVessel?.L ?? tugDef.dimensions.length,
          beamM: tugVessel?.B ?? tugDef.dimensions.beam,
          draftM: tugVessel?.def.dimensions.draft ?? tugDef.dimensions.draft,
          loadId,
          isNpc: false,
          coupling: tbSpec.coupling,
          mateNetId: bargeNetId,
        };
        const bargeEntry: CatalogEntryWireRecord = {
          netId: bargeNetId,
          vesselId: unit?.bargeId ?? `${actorId}:barge`,
          ownerActorId: actorId,
          defId: bargeDef.id,
          lengthM: bargeVessel?.L ?? bargeDef.dimensions.length,
          beamM: bargeVessel?.B ?? bargeDef.dimensions.beam,
          draftM: bargeVessel?.def.dimensions.draft ?? bargeDef.dimensions.draft,
          loadId,
          isNpc: false,
          coupling: tbSpec.coupling,
          mateNetId: tugNetId,
        };
        catalog.set(tugNetId, tugEntry);
        catalog.set(bargeNetId, bargeEntry);
        netMap.set(tugEntry.vesselId, tugNetId);
        netMap.set(bargeEntry.vesselId, bargeNetId);
        return { netIds: [tugNetId, bargeNetId], upserts: [tugEntry, bargeEntry] };
      }
    }

    const baseDef =
      (this.vesselDefs.has(rawId) && rawId !== 'great-lakes-barge' ? this.vesselDefs.get(rawId) : undefined) ??
      this.vesselDefs.get(SIM_CONSTANTS.defaultVesselId)!;
    const clonedDef = structuredClone(baseDef);
    const netId = shard.spawnPlayerVessel(actorId, clonedDef, spawn, loadId);
    const spawned = shard.world.vessels.get(actorId);
    const entry: CatalogEntryWireRecord = {
      netId,
      vesselId: actorId,
      ownerActorId: actorId,
      defId: clonedDef.id,
      lengthM: spawned?.L ?? clonedDef.dimensions.length,
      beamM: spawned?.B ?? clonedDef.dimensions.beam,
      draftM: spawned?.def.dimensions.draft ?? clonedDef.dimensions.draft,
      loadId,
      isNpc: false,
    };
    catalog.set(netId, entry);
    netMap.set(actorId, netId);
    return { netIds: [netId], upserts: [entry] };
  }

  private getOrCreateShardCatalog(lake: LakeId): Map<number, CatalogEntryWireRecord> {
    let map = this.shardCatalogs.get(lake);
    if (!map) {
      map = new Map();
      this.shardCatalogs.set(lake, map);
    }
    return map;
  }

  private getOrCreateShardVesselNetMap(lake: LakeId): Map<string, number> {
    let map = this.vesselNetIdsByShard.get(lake);
    if (!map) {
      map = new Map();
      this.vesselNetIdsByShard.set(lake, map);
    }
    return map;
  }

  private removeCatalogEntriesForNetIds(lake: LakeId, netIds: number[], serverTick: number): void {
    const catalog = this.shardCatalogs.get(lake);
    const netMap = this.vesselNetIdsByShard.get(lake);
    const removed: number[] = [];
    for (const netId of netIds) {
      const existing = catalog?.get(netId);
      if (existing) {
        catalog!.delete(netId);
        netMap?.delete(existing.vesselId);
        removed.push(netId);
      }
    }
    if (removed.length > 0) {
      const frame = encodeCatalogDelta({
        serverTick,
        isBaseline: false,
        upserts: [],
        removedNetIds: removed,
      });
      this.broadcastToLake(lake, frame);
    }
  }

  private broadcastToLake(lake: LakeId, frame: ArrayBuffer, excludeClientId?: string): void {
    for (const sess of this.sessions.values()) {
      if (sess.lake === lake && sess.clientId !== excludeClientId) {
        sess.handle.sendBinary(frame);
      }
    }
  }

  private buildEnvLockFrame(shard: ShardWorker, viewerActorId: string): ArrayBuffer {
    const snap = shard.world.snapshot(1, false, viewerActorId);
    const rawWeather = shard.world.env.preset.id as WeatherId;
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

    return encodeEnvLockState({
      lake: shard.world.lake,
      weatherId,
      waveSeed: shard.world.env.seed,
      simTimeMs: Math.round(shard.world.time * 1000),
      waterLevelM: shard.world.waterLevelM,
      ...(snap.locks?.activeLockId ? { activeLockId: snap.locks.activeLockId } : {}),
      serverTick: shard.serverTick,
      chambers,
    });
  }

  private sendBaselineHydration(shard: ShardWorker, session: ConnectedSession): void {
    const catalog = this.getOrCreateShardCatalog(session.lake);
    const netMap = this.getOrCreateShardVesselNetMap(session.lake);

    // 1. Baseline 0x12 S2C_CATALOG_DELTA
    session.handle.sendBinary(
      encodeCatalogDelta({
        serverTick: shard.serverTick,
        isBaseline: true,
        upserts: [...catalog.values()],
        removedNetIds: [],
      }),
    );

    // 2. Baseline 0x13 S2C_ENV_LOCK_STATE (weather/wave seed + lock chambers)
    session.handle.sendBinary(this.buildEnvLockFrame(shard, session.actorId));

    // 3. Initial 0x10 S2C_LOCAL_SNAPSHOT + 0x11 S2C_AIS_DIGEST
    const snap = shard.world.snapshot(1, false, session.actorId);
    const mooredSet = new Set<string>();
    const isViewerMoored = snap.locks?.locks.some((l) => l.moored) ?? false;
    if (isViewerMoored) {
      mooredSet.add(session.actorId);
      const unit = shard.world.units.get(session.actorId);
      if (unit) {
        mooredSet.add(unit.tug.id);
        mooredSet.add(unit.bargeId);
      }
    }

    const vessels: VesselLocalRecord[] = [];
    const aisVessels: AisWireRecord[] = [];
    for (const v of snap.vessels) {
      const netId = netMap.get(v.id);
      if (netId === undefined) continue;
      const vesselObj = shard.world.vessels.get(v.id);
      const maxAngleDeg = vesselObj?.def.driveUnits[0]?.rudder.maxAngleDeg ?? 35;
      const maxRudderRad = Math.max(0.01, maxAngleDeg * DEG);
      const cmdRudderNorm = Math.max(-1, Math.min(1, v.input.rudder / maxRudderRad));
      const flags =
        (v.damage.isGrounded ? 0x01 : 0) |
        (v.damage.isBroken ? 0x02 : 0) |
        (v.damage.isSunk ? 0x04 : 0) |
        (v.damage.girderHogging ? 0x08 : 0) |
        (mooredSet.has(v.id) ? 0x10 : 0);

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
        cmdRudderNorm,
        stateFlags: flags,
        hullIntegrity: v.damage.hullIntegrity,
        floodFraction: v.damage.floodFraction,
        girderStress: v.damage.girderStress,
      });

      aisVessels.push({
        netId,
        east: v.east,
        north: v.north,
        cog: v.cog,
        sog: v.sog,
        navFlags: v.damage.isGrounded ? 1 : 0,
      });
    }

    const couplings: CouplingWireRecord[] = [];
    for (const c of snap.couplings) {
      const tugNetId = netMap.get(c.tugId);
      const bargeNetId = netMap.get(c.bargeId);
      if (tugNetId === undefined || bargeNetId === undefined) continue;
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

    session.handle.sendBinary(
      encodeLocalSnapshot({
        lake: shard.world.lake,
        serverTick: shard.serverTick,
        simTimeMs: Math.round(snap.simTime * 1000),
        lastAckSeq: session.handle.lastAckSeq,
        localHsM: snap.hsM,
        vessels,
        couplings,
      }),
    );

    session.handle.sendBinary(
      encodeAisDigest({
        serverTick: shard.serverTick,
        vessels: aisVessels,
      }),
    );
  }

  private handleJoin(clientId: string, ws: WebSocket, msg: Record<string, unknown>): ConnectedSession | null {
    const rawToken = typeof msg.sessionToken === 'string' && msg.sessionToken.length > 0 ? msg.sessionToken : null;
    const rawActorId = typeof msg.actorId === 'string' && msg.actorId.length > 0 ? msg.actorId : null;

    // Reject unauthenticated attempts to claim an active or grace-period actorId.
    if (rawActorId !== null) {
      if (this.activeByActor.has(rawActorId)) {
        this.sendJsonError(ws, `Actor '${rawActorId}' is already active`, 'ACTOR_COLLISION');
        return null;
      }
      const graceForActor = this.graceByActor.get(rawActorId);
      if (graceForActor && graceForActor.sessionToken !== rawToken) {
        this.sendJsonError(
          ws,
          'Valid sessionToken is required to reclaim a grace-period actor',
          'UNAUTHORIZED_ACTOR',
        );
        return null;
      }
    }

    // Reconnect path: require a valid, non-colliding server-issued sessionToken.
    if (rawToken !== null) {
      if (this.activeByToken.has(rawToken)) {
        this.sendJsonError(ws, 'Session token is already in use by an active client', 'SESSION_COLLISION');
        return null;
      }
      const grace = this.graceByToken.get(rawToken);
      if (!grace) {
        this.sendJsonError(ws, 'Invalid or expired sessionToken', 'INVALID_SESSION_TOKEN');
        return null;
      }

      const requestedLake =
        typeof msg.lake === 'string'
          ? msg.lake
          : typeof msg.preferredLake === 'string'
            ? msg.preferredLake
            : grace.lake;
      if (requestedLake !== grace.lake) {
        this.sendJsonError(ws, `Session belongs to lake shard '${grace.lake}'`, 'SHARD_MISMATCH');
        return null;
      }

      const shard = this.shards.get(grace.lake);
      if (!shard) {
        this.sendJsonError(ws, `Unknown lake shard: ${grace.lake}`, 'UNKNOWN_SHARD');
        return null;
      }

      clearTimeout(grace.timer);
      this.graceByToken.delete(grace.sessionToken);
      this.graceByActor.delete(grace.actorId);

      const handle: ShardClientHandle = {
        clientId,
        actorId: grace.actorId,
        netIds: grace.netIds,
        lastAckSeq: 0,
        sendBinary: (frame) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(frame);
          }
        },
      };

      const session: ConnectedSession = {
        clientId,
        actorId: grace.actorId,
        sessionToken: grace.sessionToken,
        lake: grace.lake,
        ws,
        handle,
      };
      this.sessions.set(clientId, session);
      this.activeByToken.set(session.sessionToken, session);
      this.activeByActor.set(session.actorId, session);
      shard.registerClient(handle);
      console.log(
        `[Gateway] Reconnected ${clientId} (${session.actorId}) on '${session.lake}' (netIds=[${session.handle.netIds.join(',')}])`,
      );

      ws.send(
        JSON.stringify({
          type: 'joined',
          clientId,
          actorId: session.actorId,
          sessionToken: session.sessionToken,
          lake: session.lake,
          netIds: session.handle.netIds,
        }),
      );
      this.sendBaselineHydration(shard, session);
      return session;
    }

    // Fresh join path: resolve shard, authoritative vessel/unit catalog entry, and authoritative spawn.
    const rawLake =
      typeof msg.lake === 'string'
        ? msg.lake
        : typeof msg.preferredLake === 'string'
          ? msg.preferredLake
          : SIM_CONSTANTS.defaultLake;
    const lake = rawLake as LakeId;
    const shard = this.shards.get(lake);
    if (!shard) {
      this.sendJsonError(ws, `Unknown lake shard: ${String(rawLake)}`, 'UNKNOWN_SHARD');
      return null;
    }

    const actorId = this.mintActorId();
    const sessionToken = this.mintSessionToken();
    const loadId = this.resolveAuthoritativeLoadId(msg.loadId, shard.world.loadId);
    const spawn = this.resolveAuthoritativeSpawn(lake, msg.spawnId);
    const requestedDefId = msg.defId ?? msg.vesselChoiceId;
    const { netIds, upserts } = this.spawnAuthoritativeChoice(lake, shard, actorId, requestedDefId, spawn, loadId);

    const handle: ShardClientHandle = {
      clientId,
      actorId,
      netIds,
      lastAckSeq: 0,
      sendBinary: (frame) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(frame);
        }
      },
    };

    const session: ConnectedSession = { clientId, actorId, sessionToken, lake, ws, handle };
    this.sessions.set(clientId, session);
    this.activeByToken.set(sessionToken, session);
    this.activeByActor.set(actorId, session);
    shard.registerClient(handle);
    console.log(
      `[Gateway] Joined ${clientId} (${actorId}) on '${lake}' vessel='${String(requestedDefId ?? 'default')}' netIds=[${netIds.join(',')}]`,
    );

    // Notify existing peers on this shard about the newly spawned vessel(s).
    if (upserts.length > 0) {
      const delta = encodeCatalogDelta({
        serverTick: shard.serverTick,
        isBaseline: false,
        upserts,
        removedNetIds: [],
      });
      this.broadcastToLake(lake, delta, clientId);
    }

    ws.send(
      JSON.stringify({
        type: 'joined',
        clientId,
        actorId,
        sessionToken,
        lake,
        netIds,
      }),
    );
    this.sendBaselineHydration(shard, session);
    return session;
  }

  private handleLeave(session: ConnectedSession): void {
    this.sessions.delete(session.clientId);
    this.activeByToken.delete(session.sessionToken);
    this.activeByActor.delete(session.actorId);

    const shard = this.shards.get(session.lake);
    if (shard) {
      shard.unregisterClient(session.clientId);
      shard.world.lockSystem?.releaseActor(session.actorId);
      shard.despawnActor(session.actorId);
      this.removeCatalogEntriesForNetIds(session.lake, session.handle.netIds, shard.serverTick);
    }
    console.log(`[Gateway] Client ${session.clientId} (${session.actorId}) left shard '${session.lake}'`);
  }

  private executeClientCommand(session: ConnectedSession, cmd: ClientCommand): void {
    const shard = this.shards.get(session.lake);
    if (!shard) return;

    if (cmd.kind === 'setLoadCondition') {
      shard.world.setLoadCondition(cmd.loadId, session.actorId);
      const catalog = this.getOrCreateShardCatalog(session.lake);
      const updated: CatalogEntryWireRecord[] = [];
      for (const netId of session.handle.netIds) {
        const entry = catalog.get(netId);
        if (!entry) continue;
        const v = shard.world.vessels.get(entry.vesselId);
        const nextEntry: CatalogEntryWireRecord = {
          ...entry,
          loadId: cmd.loadId,
          ...(v ? { draftM: v.def.dimensions.draft } : {}),
        };
        catalog.set(netId, nextEntry);
        updated.push(nextEntry);
      }
      if (updated.length > 0) {
        this.broadcastToLake(
          session.lake,
          encodeCatalogDelta({
            serverTick: shard.serverTick,
            isBaseline: false,
            upserts: updated,
            removedNetIds: [],
          }),
        );
      }
      return;
    }

    if (cmd.kind === 'lockAction') {
      shard.world.handleLockAction(cmd.action, cmd.lockId, session.actorId);
      for (const peer of this.sessions.values()) {
        if (peer.lake === session.lake) {
          peer.handle.sendBinary(this.buildEnvLockFrame(shard, peer.actorId));
        }
      }
      return;
    }

    if (cmd.kind === 'toggleCoupling') {
      shard.world.toggleCoupling(session.actorId);
    }
  }

  private handleCommand(session: ConnectedSession, msg: Record<string, unknown>): void {
    const commandName = typeof msg.command === 'string' ? msg.command : '';

    if (commandName === 'setLoadCondition' || commandName === 'setLoad') {
      if (typeof msg.loadId !== 'string' || !WIRE_LOAD_IDS.includes(msg.loadId as LoadConditionId)) {
        this.sendJsonError(session.ws, `Invalid loadId: ${String(msg.loadId)}`, 'INVALID_COMMAND');
        return;
      }
      this.executeClientCommand(session, {
        kind: 'setLoadCondition',
        loadId: msg.loadId as LoadConditionId,
      });
      return;
    }

    if (commandName === 'toggleCoupling') {
      this.executeClientCommand(session, { kind: 'toggleCoupling' });
      return;
    }

    let lockAction: WireLockAction | null = null;
    if (commandName === 'lockAction') {
      if (typeof msg.action === 'string' && WIRE_LOCK_ACTIONS.includes(msg.action as WireLockAction)) {
        lockAction = msg.action as WireLockAction;
      }
    } else if (commandName === 'request' || commandName === 'lockRequest') {
      lockAction = 'request';
    } else if (commandName === 'toggleMoor' || commandName === 'lockToggleMoor') {
      lockAction = 'toggleMoor';
    } else if (commandName === 'select' || commandName === 'lockSelect') {
      lockAction = 'select';
    }

    if (lockAction !== null) {
      let lockId: LockId | undefined;
      if (msg.lockId !== undefined) {
        if (typeof msg.lockId !== 'string' || !WIRE_LOCK_IDS.includes(msg.lockId as LockId)) {
          this.sendJsonError(session.ws, `Invalid lockId: ${String(msg.lockId)}`, 'INVALID_COMMAND');
          return;
        }
        lockId = msg.lockId as LockId;
      }
      if (lockAction === 'select' && !lockId) {
        this.sendJsonError(session.ws, "Lock action 'select' requires a valid lockId", 'INVALID_COMMAND');
        return;
      }
      this.executeClientCommand(session, {
        kind: 'lockAction',
        action: lockAction,
        ...(lockId ? { lockId } : {}),
      });
      return;
    }

    this.sendJsonError(session.ws, `Unknown command: ${commandName}`, 'UNKNOWN_COMMAND');
  }
}

function toArrayBuffer(data: unknown): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return copy.buffer;
  }
  if (Array.isArray(data)) {
    const buf = Buffer.concat(data);
    const copy = new Uint8Array(buf.byteLength);
    copy.set(buf);
    return copy.buffer;
  }
  return new ArrayBuffer(0);
}
