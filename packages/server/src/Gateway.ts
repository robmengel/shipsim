import { WebSocketServer, type WebSocket } from 'ws';
import {
  OP_CLOCK_PING,
  OP_CONTROL_INTENT,
  decodeClockPing,
  decodeControlIntent,
  encodeClockPong,
} from '@shipsim/sim-core/protocol/wire';
import type { LoadConditionId } from '@shipsim/sim-core/shared/types';
import type { SpawnSpec } from '@shipsim/sim-core/shared/messages';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { ShardWorker, type ShardClientHandle } from './ShardWorker.js';

export const DISCONNECT_GRACE_MS = 90_000;

export interface GatewayOptions {
  port?: number;
  host?: string;
  graceMs?: number;
}

interface ConnectedSession {
  clientId: string;
  actorId: string;
  lake: LakeId;
  ws: WebSocket;
  handle: ShardClientHandle;
}

interface GraceEntry {
  actorId: string;
  lake: LakeId;
  netIds: number[];
  timer: ReturnType<typeof setTimeout>;
}

/**
 * WebSocket gateway handling binary protocol frames:
 * - 0x01 C2S_CONTROL_INTENT -> ShardWorker.applyControlIntent
 * - 0x03 C2S_CLOCK_PING -> 0x14 S2C_CLOCK_PONG
 * and JSON control messages (join, command, leave), plus 90s disconnect grace
 * before calling lockSystem.releaseActor / despawnActor.
 */
export class Gateway {
  private wss: WebSocketServer | null = null;
  private readonly shards = new Map<LakeId, ShardWorker>();
  private readonly sessions = new Map<string, ConnectedSession>();
  private readonly graceTimers = new Map<string, GraceEntry>();
  private readonly graceMs: number;
  private nextClientSeq = 1;

  constructor(private readonly opts: GatewayOptions = {}) {
    this.graceMs = opts.graceMs ?? DISCONNECT_GRACE_MS;
  }

  registerShard(lake: LakeId, shard: ShardWorker): void {
    this.shards.set(lake, shard);
  }

  getShard(lake: LakeId): ShardWorker | undefined {
    return this.shards.get(lake);
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const port = this.opts.port ?? 8080;
      const host = this.opts.host ?? '0.0.0.0';
      const wss = new WebSocketServer({ port, host });
      this.wss = wss;

      wss.once('listening', () => {
        const addr = wss.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : port;
        resolve(boundPort);
      });
      wss.once('error', reject);

      wss.on('connection', (ws) => this.handleConnection(ws));
    });
  }

  async stop(): Promise<void> {
    for (const entry of this.graceTimers.values()) {
      clearTimeout(entry.timer);
    }
    this.graceTimers.clear();
    this.sessions.clear();

    if (this.wss) {
      await new Promise<void>((resolve) => {
        this.wss!.close(() => resolve());
      });
      this.wss = null;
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
          shard?.applyControlIntent(session.actorId, frame.seq, frame.input);
          return;
        }
        return;
      }

      // JSON message
      try {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type === 'join') {
          session = this.handleJoin(clientId, ws, msg);
        } else if (msg.type === 'command' && session) {
          this.handleCommand(session, msg);
        }
      } catch {
        // Ignore malformed JSON frames
      }
    });

    ws.on('close', () => {
      if (!session) return;
      const closed = session;
      session = null;
      this.sessions.delete(closed.clientId);

      const shard = this.shards.get(closed.lake);
      shard?.unregisterClient(closed.clientId);

      // Start 90s disconnect grace timer before releasing locks & despawning.
      const existingGrace = this.graceTimers.get(closed.actorId);
      if (existingGrace) clearTimeout(existingGrace.timer);

      const timer = setTimeout(() => {
        this.graceTimers.delete(closed.actorId);
        const targetShard = this.shards.get(closed.lake);
        if (targetShard) {
          targetShard.world.lockSystem?.releaseActor(closed.actorId);
          targetShard.despawnActor(closed.actorId);
        }
      }, this.graceMs);

      this.graceTimers.set(closed.actorId, {
        actorId: closed.actorId,
        lake: closed.lake,
        netIds: closed.handle.netIds,
        timer,
      });
    });
  }

  private handleJoin(clientId: string, ws: WebSocket, msg: Record<string, unknown>): ConnectedSession | null {
    const lake = (msg.lake as LakeId) ?? 'stclair';
    const shard = this.shards.get(lake);
    if (!shard) {
      ws.send(JSON.stringify({ type: 'error', message: `Unknown lake shard: ${lake}` }));
      return null;
    }

    const actorId = typeof msg.actorId === 'string' && msg.actorId.length > 0 ? msg.actorId : clientId;

    // Reconnect within grace period: cancel timer and reuse existing actor/netIds.
    let netIds: number[] = [];
    const grace = this.graceTimers.get(actorId);
    if (grace && grace.lake === lake) {
      clearTimeout(grace.timer);
      this.graceTimers.delete(actorId);
      netIds = grace.netIds;
    } else if (msg.vessel && msg.spawn) {
      const def = msg.vessel as VesselDefinition;
      const spawn = msg.spawn as SpawnSpec;
      const loadId = msg.loadId as LoadConditionId | undefined;
      netIds = [shard.spawnPlayerVessel(actorId, def, spawn, loadId)];
    }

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

    const session: ConnectedSession = { clientId, actorId, lake, ws, handle };
    this.sessions.set(clientId, session);
    shard.registerClient(handle);

    ws.send(JSON.stringify({ type: 'joined', clientId, actorId, lake, netIds }));
    return session;
  }

  private handleCommand(session: ConnectedSession, msg: Record<string, unknown>): void {
    const shard = this.shards.get(session.lake);
    if (!shard) return;

    if (msg.command === 'setLoadCondition' && typeof msg.loadId === 'string') {
      shard.world.setLoadCondition(msg.loadId as LoadConditionId, session.actorId);
    }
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
