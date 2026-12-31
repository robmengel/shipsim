import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  LAKE_IDS,
  OP_CLOCK_PING,
  OP_COMMAND,
  OP_CONTROL_INTENT,
  WIRE_BERTH_ACTIONS,
  WIRE_CARGO_ACTIONS,
  WIRE_COMMODITY_IDS,
  WIRE_LOAD_IDS,
  WIRE_LOCK_ACTIONS,
  WIRE_LOCK_IDS,
  decodeClockPing,
  decodeCommand,
  decodeControlIntent,
  encodeCatalogDelta,
  encodeClockPong,
  type CatalogEntryWireRecord,
  type ClientCommand,
  type WireBerthAction,
  type WireCargoAction,
  type WireLockAction,
} from '@shipsim/sim-core/protocol/wire';
import { DEFAULT_BERTHS, type CommodityId } from '@shipsim/sim-core/sim/world/Ports';
import { SIM_CONSTANTS } from '@shipsim/sim-core/shared/constants';
import type { SpawnSpec } from '@shipsim/sim-core/shared/messages';
import type { CouplingType, LoadConditionId, LockId, SavedWorldState } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { isValidPortalHandoff, reprojectSavedWorldState } from '@shipsim/sim-core/sim/world/LakeTransitions';
import {
  DEFAULT_MP_TIME_SCALE,
  ShardWorker,
  type ShardCatalogChangeDelta,
  type ShardClientHandle,
} from './ShardWorker.js';

export function sanitizeUsername(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .trim()
    .slice(0, 16)
    .trim();
  return cleaned.length > 0 ? cleaned : fallback;
}

const DISCONNECT_GRACE_MS = 90_000;
const PORTAL_HANDOFF_TTL_MS = 30_000;

const SERVER_VESSEL_IDS = [
  'edmund-fitzgerald',
  'wilfred-sykes',
  'paul-r-tregurtha',
  'great-lakes-tug',
  'great-lakes-barge',
  'mark-v-soc',
  'uss-silversides',
  'ss-badger',
  'tug-minnesota',
  'viking-octantis',
  'ss-chad',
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
  username: string;
  choiceId: string;
  sessionToken: string;
  lake: LakeId;
  ws: WebSocket;
  handle: ShardClientHandle;
  handedOff?: boolean;
}

interface GraceEntry {
  actorId: string;
  username: string;
  choiceId: string;
  sessionToken: string;
  lake: LakeId;
  netIds: number[];
  timer: ReturnType<typeof setTimeout>;
}

interface PortalHandoffLease {
  token: string;
  actorId: string;
  username: string;
  choiceId: string;
  loadId: LoadConditionId;
  fromLake: LakeId;
  toLake: LakeId;
  reprojectedState: SavedWorldState;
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
  private httpServer: HttpServer | null = null;
  private wss: WebSocketServer | null = null;
  private readonly shards = new Map<LakeId, ShardWorker>();
  private readonly sessions = new Map<string, ConnectedSession>();
  private readonly activeByToken = new Map<string, ConnectedSession>();
  private readonly activeByActor = new Map<string, ConnectedSession>();
  private readonly graceByToken = new Map<string, GraceEntry>();
  private readonly graceByActor = new Map<string, GraceEntry>();
  private readonly handoffsByToken = new Map<string, PortalHandoffLease>();
  private readonly shardCatalogs = new Map<LakeId, Map<number, CatalogEntryWireRecord>>();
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
    shard.setCatalogChangeListener((delta) => {
      this.applyShardCatalogDelta(lake, shard.serverTick, delta);
    });
    shard.setActorDraftChangedListener((actorId) => {
      const sess = this.activeByActor.get(actorId);
      if (sess && sess.lake === lake) {
        this.broadcastActorCatalogDraftUpdate(lake, shard, actorId, sess.handle.netIds);
      }
    });
    shard.setActorContractChangedListener((actorId) => {
      const sess = this.activeByActor.get(actorId);
      if (sess && sess.lake === lake) {
        this.sendContractState(sess.ws, shard, actorId);
      }
    });
    shard.setActorSimEventListener((ev) => {
      const sess = this.activeByActor.get(ev.actorId);
      if (sess && sess.lake === lake && sess.ws.readyState === sess.ws.OPEN) {
        sess.ws.send(JSON.stringify({ type: 'simEvent', event: ev }));
      }
    });
    this.syncShardNpcCatalog(lake, shard, false);
  }

  getShard(lake: LakeId): ShardWorker | undefined {
    return this.shards.get(lake);
  }

  start(): Promise<number> {
    this.ensureAuthoritativeCatalogLoaded();
    return new Promise((resolvePort, reject) => {
      const port = this.opts.port ?? 8080;
      const host = this.opts.host ?? '0.0.0.0';
      const httpServer = createServer((req, res) => {
        if (req.method === 'GET' && (req.url === '/health' || req.url?.startsWith('/health?'))) {
          res.writeHead(200, {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            'access-control-allow-origin': '*',
          });
          const firstShard = this.shards.values().next().value as ShardWorker | undefined;
          const playersByLake: Partial<Record<LakeId, number>> = {};
          for (const lake of this.shards.keys()) {
            playersByLake[lake] = 0;
          }
          for (const sess of this.sessions.values()) {
            playersByLake[sess.lake] = (playersByLake[sess.lake] ?? 0) + 1;
          }
          res.end(
            JSON.stringify({
              ok: true,
              players: this.sessions.size,
              playersByLake,
              timeScale: firstShard?.timeScale ?? DEFAULT_MP_TIME_SCALE,
              shards: [...this.shards.keys()],
            }),
          );
          return;
        }
        res.writeHead(426, { 'content-type': 'text/plain' });
        res.end('Upgrade Required');
      });

      const wss = new WebSocketServer({ server: httpServer });
      this.httpServer = httpServer;
      this.wss = wss;

      httpServer.once('error', reject);
      wss.on('connection', (ws) => this.handleConnection(ws));

      httpServer.listen(port, host, () => {
        const addr = httpServer.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolvePort(boundPort);
      });
    });
  }

  async stop(): Promise<void> {
    for (const entry of this.graceByToken.values()) {
      clearTimeout(entry.timer);
    }
    for (const lease of this.handoffsByToken.values()) {
      clearTimeout(lease.timer);
    }
    this.graceByToken.clear();
    this.graceByActor.clear();
    this.handoffsByToken.clear();
    this.activeByToken.clear();
    this.activeByActor.clear();
    this.sessions.clear();

    if (this.wss) {
      await new Promise<void>((done) => {
        this.wss!.close(() => done());
      });
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise<void>((done) => {
        this.httpServer!.close(() => done());
      });
      this.httpServer = null;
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
            shard?.enqueueControlIntent(session.actorId, frame.seq, frame.input, frame.flags);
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
      if (!session || session.handedOff) return;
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
          targetShard.world.berthSystem.releaseActor(closed.actorId);
          targetShard.despawnActor(closed.actorId);
        }
        this.removeCatalogEntriesForNetIds(closed.lake, closed.handle.netIds, targetShard?.serverTick ?? 0);
        console.log(`[Gateway] Grace expired for ${closed.actorId} on '${closed.lake}'; despawned`);
      }, this.graceMs);

      const entry: GraceEntry = {
        actorId: closed.actorId,
        username: closed.username,
        choiceId: closed.choiceId,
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
    username: string,
    requestedDefId: unknown,
    spawn: SpawnSpec,
    loadId: LoadConditionId,
  ): { choiceId: string; netIds: number[]; upserts: CatalogEntryWireRecord[] } {
    this.ensureAuthoritativeCatalogLoaded();
    const rawId = typeof requestedDefId === 'string' && requestedDefId.length > 0 ? requestedDefId : '';
    const catalog = this.getOrCreateShardCatalog(lake);
    const makeRecord = (
      netId: number,
      vesselId: string,
      def: VesselDefinition,
      coupling?: CouplingType,
      mateNetId?: number,
    ): CatalogEntryWireRecord => {
      const live = shard.world.vessels.get(vesselId);
      const rec: CatalogEntryWireRecord = {
        netId,
        vesselId,
        ownerActorId: actorId,
        ownerName: username,
        defId: def.id,
        lengthM: live?.L ?? def.dimensions.length,
        beamM: live?.B ?? def.dimensions.beam,
        draftM: live?.def.dimensions.draft ?? def.dimensions.draft,
        loadId,
        isNpc: false,
        ...(coupling ? { coupling } : {}),
        ...(mateNetId !== undefined ? { mateNetId } : {}),
      };
      catalog.set(netId, rec);
      return rec;
    };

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
        const tugEntry = makeRecord(tugNetId, unit?.tug.id ?? `${actorId}:tug`, tugDef, tbSpec.coupling, bargeNetId);
        const bargeEntry = makeRecord(bargeNetId, unit?.bargeId ?? `${actorId}:barge`, bargeDef, tbSpec.coupling, tugNetId);
        return { choiceId: rawId, netIds: [tugNetId, bargeNetId], upserts: [tugEntry, bargeEntry] };
      }
    }

    const baseDef =
      (this.vesselDefs.has(rawId) && rawId !== 'great-lakes-barge' ? this.vesselDefs.get(rawId) : undefined) ??
      this.vesselDefs.get(SIM_CONSTANTS.defaultVesselId)!;
    const clonedDef = structuredClone(baseDef);
    const netId = shard.spawnPlayerVessel(actorId, clonedDef, spawn, loadId);
    return { choiceId: baseDef.id, netIds: [netId], upserts: [makeRecord(netId, actorId, clonedDef)] };
  }

  private getOrCreateShardCatalog(lake: LakeId): Map<number, CatalogEntryWireRecord> {
    let map = this.shardCatalogs.get(lake);
    if (!map) {
      map = new Map();
      this.shardCatalogs.set(lake, map);
    }
    return map;
  }

  private applyShardCatalogDelta(lake: LakeId, serverTick: number, delta: ShardCatalogChangeDelta): void {
    const catalog = this.getOrCreateShardCatalog(lake);
    const upserts: CatalogEntryWireRecord[] = [];
    const removedNetIds: number[] = [];

    for (const entry of delta.upserts) {
      catalog.set(entry.netId, entry);
      upserts.push(entry);
    }
    for (const netId of delta.removedNetIds) {
      if (catalog.delete(netId)) {
        removedNetIds.push(netId);
      }
    }

    if (upserts.length > 0 || removedNetIds.length > 0) {
      this.broadcastToLake(
        lake,
        encodeCatalogDelta({
          serverTick,
          isBaseline: false,
          upserts,
          removedNetIds,
        }),
      );
    }
  }

  private syncShardNpcCatalog(lake: LakeId, shard: ShardWorker, broadcast: boolean): void {
    const catalog = this.getOrCreateShardCatalog(lake);
    const npcEntries = shard.getNpcCatalogEntries();
    const liveNpcNetIds = new Set<number>();
    const upserts: CatalogEntryWireRecord[] = [];
    const removedNetIds: number[] = [];

    for (const entry of npcEntries) {
      liveNpcNetIds.add(entry.netId);
      const existing = catalog.get(entry.netId);
      if (
        !existing ||
        !existing.isNpc ||
        existing.vesselId !== entry.vesselId ||
        existing.defId !== entry.defId ||
        existing.lengthM !== entry.lengthM ||
        existing.beamM !== entry.beamM ||
        existing.draftM !== entry.draftM
      ) {
        catalog.set(entry.netId, entry);
        upserts.push(entry);
      }
    }

    for (const [netId, existing] of [...catalog.entries()]) {
      if (existing.isNpc && !liveNpcNetIds.has(netId)) {
        catalog.delete(netId);
        removedNetIds.push(netId);
      }
    }

    if (broadcast && (upserts.length > 0 || removedNetIds.length > 0)) {
      this.broadcastToLake(
        lake,
        encodeCatalogDelta({
          serverTick: shard.serverTick,
          isBaseline: false,
          upserts,
          removedNetIds,
        }),
      );
    }
  }

  private removeCatalogEntriesForNetIds(lake: LakeId, netIds: number[], serverTick: number): void {
    const catalog = this.shardCatalogs.get(lake);
    const removed: number[] = [];
    for (const netId of netIds) {
      if (catalog?.delete(netId)) {
        removed.push(netId);
      }
    }
    if (removed.length > 0) {
      this.broadcastToLake(
        lake,
        encodeCatalogDelta({
          serverTick,
          isBaseline: false,
          upserts: [],
          removedNetIds: removed,
        }),
      );
    }
  }

  private broadcastToLake(lake: LakeId, frame: ArrayBuffer, excludeClientId?: string): void {
    for (const sess of this.sessions.values()) {
      if (sess.lake === lake && sess.clientId !== excludeClientId) {
        sess.handle.sendBinary(frame);
      }
    }
  }

  private sendContractState(ws: WebSocket, shard: ShardWorker, actorId: string): void {
    if (ws.readyState !== ws.OPEN) return;
    const contracts = shard.world.contractManager.snapshotForActor(actorId);
    if (contracts) {
      ws.send(JSON.stringify({ type: 'contractState', contracts }));
    }
  }

  private activateSession(
    shard: ShardWorker,
    ws: WebSocket,
    clientId: string,
    actorId: string,
    username: string,
    choiceId: string,
    sessionToken: string,
    lake: LakeId,
    netIds: number[],
    upserts?: CatalogEntryWireRecord[],
  ): ConnectedSession {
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
    const session: ConnectedSession = { clientId, actorId, username, choiceId, sessionToken, lake, ws, handle };
    shard.registerClient(handle);
    this.syncShardNpcCatalog(lake, shard, false);
    this.sessions.set(clientId, session);
    this.activeByToken.set(sessionToken, session);
    this.activeByActor.set(actorId, session);

    if (upserts && upserts.length > 0) {
      this.broadcastToLake(
        lake,
        encodeCatalogDelta({
          serverTick: shard.serverTick,
          isBaseline: false,
          upserts,
          removedNetIds: [],
        }),
        clientId,
      );
    }

    ws.send(
      JSON.stringify({
        type: 'joined',
        clientId,
        actorId,
        username,
        sessionToken,
        lake,
        netIds,
        timeScale: shard.timeScale,
      }),
    );
    session.handle.sendBinary(
      encodeCatalogDelta({
        serverTick: shard.serverTick,
        isBaseline: true,
        upserts: [...this.getOrCreateShardCatalog(lake).values()],
        removedNetIds: [],
      }),
    );
    shard.sendHydrationSnapshots(session.handle);
    this.sendContractState(ws, shard, actorId);
    return session;
  }

  private handleJoin(clientId: string, ws: WebSocket, msg: Record<string, unknown>): ConnectedSession | null {
    const handoffToken =
      typeof msg.handoffToken === 'string' && msg.handoffToken.length > 0 ? msg.handoffToken : null;
    if (handoffToken !== null) {
      const lease = this.handoffsByToken.get(handoffToken);
      if (!lease) {
        this.sendJsonError(ws, 'Invalid or expired handoffToken', 'INVALID_HANDOFF_TOKEN');
        return null;
      }
      clearTimeout(lease.timer);
      this.handoffsByToken.delete(handoffToken);

      const toShard = this.shards.get(lease.toLake);
      if (!toShard) {
        this.sendJsonError(ws, `Unknown lake shard: ${lease.toLake}`, 'UNKNOWN_SHARD');
        return null;
      }
      const primary = lease.reprojectedState.vessels[0];
      if (!primary) {
        this.sendJsonError(ws, 'Corrupt portal handoff vessel state', 'INVALID_HANDOFF_STATE');
        return null;
      }
      const ll = toShard.world.geo.toLatLon(primary.east, primary.north);
      const spawn: SpawnSpec = { lat: ll.lat, lon: ll.lon, headingDeg: primary.psi / DEG };
      const { choiceId, netIds, upserts } = this.spawnAuthoritativeChoice(
        lease.toLake,
        toShard,
        lease.actorId,
        lease.username,
        lease.choiceId,
        spawn,
        lease.loadId,
      );
      toShard.world.restoreActorState(lease.actorId, lease.reprojectedState);

      const catalog = this.getOrCreateShardCatalog(lease.toLake);
      const updatedLoadId = toShard.world.getLoadCondition(lease.actorId);
      const finalUpserts: CatalogEntryWireRecord[] = upserts.map((u) => {
        const live = toShard.world.vessels.get(u.vesselId);
        const rec: CatalogEntryWireRecord = {
          ...u,
          loadId: updatedLoadId,
          ...(live ? { draftM: live.def.dimensions.draft } : {}),
        };
        catalog.set(u.netId, rec);
        return rec;
      });

      const sessionToken = this.mintSessionToken();
      console.log(
        `[Gateway] Portal handoff ${clientId} (${lease.actorId}) '${lease.fromLake}' -> '${lease.toLake}'`,
      );
      return this.activateSession(
        toShard,
        ws,
        clientId,
        lease.actorId,
        lease.username,
        choiceId,
        sessionToken,
        lease.toLake,
        netIds,
        finalUpserts,
      );
    }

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
      console.log(
        `[Gateway] Reconnected ${clientId} (${grace.actorId}) on '${grace.lake}' (netIds=[${grace.netIds.join(',')}])`,
      );
      return this.activateSession(
        shard,
        ws,
        clientId,
        grace.actorId,
        grace.username,
        grace.choiceId,
        grace.sessionToken,
        grace.lake,
        grace.netIds,
      );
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
    const username = sanitizeUsername(msg.username, actorId);
    const sessionToken = this.mintSessionToken();
    const loadId = this.resolveAuthoritativeLoadId(msg.loadId, shard.world.loadId);
    const spawn = this.resolveAuthoritativeSpawn(lake, msg.spawnId);
    const requestedDefId = msg.defId ?? msg.vesselChoiceId;
    const { choiceId, netIds, upserts } = this.spawnAuthoritativeChoice(
      lake,
      shard,
      actorId,
      username,
      requestedDefId,
      spawn,
      loadId,
    );
    console.log(
      `[Gateway] Joined ${clientId} (${actorId}, '${username}') on '${lake}' vessel='${String(requestedDefId ?? 'default')}' netIds=[${netIds.join(',')}]`,
    );
    return this.activateSession(
      shard,
      ws,
      clientId,
      actorId,
      username,
      choiceId,
      sessionToken,
      lake,
      netIds,
      upserts,
    );
  }

  private handleLeave(session: ConnectedSession): void {
    this.sessions.delete(session.clientId);
    this.activeByToken.delete(session.sessionToken);
    this.activeByActor.delete(session.actorId);

    const shard = this.shards.get(session.lake);
    if (shard) {
      shard.unregisterClient(session.clientId);
      shard.world.lockSystem?.releaseActor(session.actorId);
      shard.world.berthSystem.releaseActor(session.actorId);
      shard.despawnActor(session.actorId);
      this.removeCatalogEntriesForNetIds(session.lake, session.handle.netIds, shard.serverTick);
      this.broadcastHarborState(session.lake, shard);
    }
    console.log(`[Gateway] Client ${session.clientId} (${session.actorId}) left shard '${session.lake}'`);
  }

  private broadcastHarborState(lake: LakeId, shard: ShardWorker): void {
    for (const peer of this.sessions.values()) {
      if (peer.lake === lake) {
        peer.handle.sendBinary(shard.buildHarborStateFrame(peer.actorId));
      }
    }
  }

  private broadcastActorCatalogDraftUpdate(
    lake: LakeId,
    shard: ShardWorker,
    actorId: string,
    netIds: readonly number[],
  ): void {
    const catalog = this.getOrCreateShardCatalog(lake);
    const loadId = shard.world.getLoadCondition(actorId);
    const updated: CatalogEntryWireRecord[] = [];
    for (const netId of netIds) {
      const entry = catalog.get(netId);
      if (!entry) continue;
      const v = shard.world.vessels.get(entry.vesselId);
      const nextEntry: CatalogEntryWireRecord = {
        ...entry,
        loadId,
        ...(v ? { draftM: v.def.dimensions.draft } : {}),
      };
      catalog.set(netId, nextEntry);
      updated.push(nextEntry);
    }
    if (updated.length > 0) {
      this.broadcastToLake(
        lake,
        encodeCatalogDelta({
          serverTick: shard.serverTick,
          isBaseline: false,
          upserts: updated,
          removedNetIds: [],
        }),
      );
    }
  }

  private executeClientCommand(session: ConnectedSession, cmd: ClientCommand): void {
    const shard = this.shards.get(session.lake);
    if (!shard) return;

    if (cmd.kind === 'setLoadCondition') {
      shard.world.setLoadCondition(cmd.loadId, session.actorId);
      this.broadcastActorCatalogDraftUpdate(session.lake, shard, session.actorId, session.handle.netIds);
      return;
    }

    if (cmd.kind === 'lockAction') {
      shard.world.handleLockAction(cmd.action, cmd.lockId, session.actorId);
      for (const peer of this.sessions.values()) {
        if (peer.lake === session.lake) {
          peer.handle.sendBinary(shard.buildEnvLockFrame(peer.actorId));
        }
      }
      return;
    }

    if (cmd.kind === 'toggleCoupling') {
      shard.world.toggleCoupling(session.actorId);
      return;
    }

    if (cmd.kind === 'berthAction') {
      const berthId = cmd.berthIdx !== undefined ? DEFAULT_BERTHS[cmd.berthIdx]?.id : undefined;
      const res = shard.world.handleBerthAction(cmd.action, berthId, session.actorId, session.username);
      if (typeof res === 'object' && !res.ok && res.reason) {
        this.sendJsonError(session.ws, res.reason, 'BERTH_REJECTED');
      }
      this.broadcastHarborState(session.lake, shard);
      return;
    }

    if (cmd.kind === 'cargoAction') {
      const res = shard.world.handleCargoAction(cmd.action, cmd.commodityId, session.actorId);
      if (!res.ok && res.reason) {
        this.sendJsonError(session.ws, res.reason, 'CARGO_REJECTED');
      } else if (res.changedDraftCatalog) {
        this.broadcastActorCatalogDraftUpdate(session.lake, shard, session.actorId, session.handle.netIds);
      }
      return;
    }

    if (cmd.kind === 'setSearchlightAim') {
      shard.world.setSearchlightAim(session.actorId, cmd.yawRad, cmd.pitchRad);
      return;
    }

    if (cmd.kind === 'fireTorpedo') {
      shard.world.fireTorpedo(session.actorId, cmd.tubeEnd, cmd.gyroOffsetRad ?? 0);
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

    if (commandName === 'fireTorpedo') {
      const tubeEnd = msg.tubeEnd === 'stern' ? 'stern' : 'bow';
      const gyroOffsetRad =
        typeof msg.gyroOffsetRad === 'number' && Number.isFinite(msg.gyroOffsetRad)
          ? msg.gyroOffsetRad
          : 0;
      this.executeClientCommand(session, { kind: 'fireTorpedo', tubeEnd, gyroOffsetRad });
      return;
    }

    if (
      commandName === 'setSearchlightAim' &&
      typeof msg.yawRad === 'number' &&
      typeof msg.pitchRad === 'number' &&
      Number.isFinite(msg.yawRad) &&
      Number.isFinite(msg.pitchRad)
    ) {
      this.executeClientCommand(session, {
        kind: 'setSearchlightAim',
        yawRad: msg.yawRad,
        pitchRad: msg.pitchRad,
      });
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

    if (commandName === 'berthAction') {
      const action =
        typeof msg.action === 'string' && WIRE_BERTH_ACTIONS.includes(msg.action as WireBerthAction)
          ? (msg.action as WireBerthAction)
          : null;
      if (!action) {
        this.sendJsonError(session.ws, `Invalid berthAction: ${String(msg.action)}`, 'INVALID_COMMAND');
        return;
      }
      let berthIdx: number | undefined;
      if (typeof msg.berthId === 'string' && msg.berthId.length > 0) {
        const idx = DEFAULT_BERTHS.findIndex((b) => b.id === msg.berthId);
        if (idx >= 0) berthIdx = idx;
      }
      this.executeClientCommand(session, {
        kind: 'berthAction',
        action,
        ...(berthIdx !== undefined ? { berthIdx } : {}),
      });
      return;
    }

    if (commandName === 'cargoAction') {
      const action =
        typeof msg.action === 'string' && WIRE_CARGO_ACTIONS.includes(msg.action as WireCargoAction)
          ? (msg.action as WireCargoAction)
          : null;
      if (!action) {
        this.sendJsonError(session.ws, `Invalid cargoAction: ${String(msg.action)}`, 'INVALID_COMMAND');
        return;
      }
      let commodityId: CommodityId | undefined;
      if (msg.commodityId !== undefined) {
        if (typeof msg.commodityId !== 'string' || !WIRE_COMMODITY_IDS.includes(msg.commodityId as CommodityId)) {
          this.sendJsonError(session.ws, `Invalid commodityId: ${String(msg.commodityId)}`, 'INVALID_COMMAND');
          return;
        }
        commodityId = msg.commodityId as CommodityId;
      }
      this.executeClientCommand(session, {
        kind: 'cargoAction',
        action,
        ...(commodityId ? { commodityId } : {}),
      });
      return;
    }

    const shard = this.shards.get(session.lake);
    if (!shard) return;

    if (commandName === 'acceptContract') {
      if (typeof msg.contractId !== 'string' || !msg.contractId) {
        this.sendJsonError(session.ws, 'acceptContract requires a contractId', 'INVALID_COMMAND');
        return;
      }
      const res = shard.world.handleContractAction('accept', msg.contractId, session.actorId);
      if (!res.ok) {
        this.sendJsonError(session.ws, res.reason ?? 'Contract rejected', 'CONTRACT_REJECTED');
        return;
      }
      this.sendContractState(session.ws, shard, session.actorId);
      return;
    }

    if (commandName === 'abandonContract') {
      shard.world.handleContractAction('abandon', undefined, session.actorId);
      this.sendContractState(session.ws, shard, session.actorId);
      return;
    }

    if (commandName === 'clearContractReceipt') {
      shard.world.handleContractAction('clearReceipt', undefined, session.actorId);
      this.sendContractState(session.ws, shard, session.actorId);
      return;
    }

    if (commandName === 'requestContractBoard' || commandName === 'requestBoard') {
      this.sendContractState(session.ws, shard, session.actorId);
      return;
    }

    if (commandName === 'requestPortalHandoff') {
      const toLake = typeof msg.toLake === 'string' ? (msg.toLake as LakeId) : null;
      if (!toLake || !this.shards.has(toLake) || toLake === session.lake) {
        this.sendJsonError(session.ws, `Invalid destination shard: ${String(msg.toLake)}`, 'INVALID_COMMAND');
        return;
      }
      const primary = shard.world.vessels.get(session.actorId);
      if (!primary) {
        this.sendJsonError(session.ws, 'Actor vessel not found on shard', 'INTERNAL_ERROR');
        return;
      }
      const ll = shard.world.geo.toLatLon(primary.state.east, primary.state.north);
      if (!isValidPortalHandoff(session.lake, toLake, ll.lat, ll.lon)) {
        this.sendJsonError(
          session.ws,
          `Vessel at (${ll.lat.toFixed(3)}, ${ll.lon.toFixed(3)}) is outside portal transition zone`,
          'PORTAL_OUT_OF_RANGE',
        );
        return;
      }

      const reprojectedState = reprojectSavedWorldState(
        shard.world.extractActorSavedState(session.actorId),
        session.lake,
        toLake,
      );
      const token = randomBytes(16).toString('hex');
      const timer = setTimeout(() => {
        this.handoffsByToken.delete(token);
      }, PORTAL_HANDOFF_TTL_MS);

      this.handoffsByToken.set(token, {
        token,
        actorId: session.actorId,
        username: session.username,
        choiceId: session.choiceId,
        loadId: shard.world.getLoadCondition(session.actorId),
        fromLake: session.lake,
        toLake,
        reprojectedState,
        timer,
      });

      session.handedOff = true;
      this.handleLeave(session);
      if (session.ws.readyState === session.ws.OPEN) {
        session.ws.send(JSON.stringify({ type: 'portalHandoffReady', toLake, handoffToken: token }));
      }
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
