import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { Gateway, sanitizeUsername } from '../../packages/server/src/Gateway';
import { ShardWorker } from '../../packages/server/src/ShardWorker';
import {
  OP_CATALOG_DELTA,
  OP_ENV_LOCK_STATE,
  OP_LOCAL_SNAPSHOT,
  decodeCatalogDelta,
  decodeEnvLockState,
  decodeLocalSnapshot,
  encodeControlIntent,
} from '@shipsim/sim-core/protocol/wire';
import type { ControlInput } from '@shipsim/sim-core/shared/types';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const badgerDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/ss-badger.json', import.meta.url), 'utf8'),
);

function connectClient(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForJson(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for JSON message'));
    }, timeoutMs);

    function onMsg(data: WebSocket.RawData, isBinary: boolean) {
      if (isBinary) return;
      const parsed = JSON.parse(data.toString());
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed);
      }
    }

    ws.on('message', onMsg);
  });
}

function waitForBinaryOp(ws: WebSocket, expectedOp: number, timeoutMs = 5000): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error(`Timed out waiting for binary op 0x${expectedOp.toString(16)}`));
    }, timeoutMs);

    function onMsg(data: WebSocket.RawData, isBinary: boolean) {
      if (!isBinary) return;
      let buf: ArrayBuffer;
      if (Buffer.isBuffer(data)) {
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        buf = copy.buffer;
      } else if (data instanceof ArrayBuffer) {
        buf = data;
      } else {
        const merged = Buffer.concat(data);
        const copy = new Uint8Array(merged.byteLength);
        copy.set(merged);
        buf = copy.buffer;
      }
      if (buf.byteLength >= 1 && new DataView(buf).getUint8(0) === expectedOp) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(buf);
      }
    }

    ws.on('message', onMsg);
  });
}

describe('multiplayer server integration', () => {
  let gateway: Gateway | null = null;
  let shard: ShardWorker | null = null;
  const extraShards: ShardWorker[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }
    sockets.length = 0;
    if (shard) {
      shard.stop();
      shard = null;
    }
    for (const s of extraShards) {
      s.stop();
    }
    extraShards.length = 0;
    if (gateway) {
      await gateway.stop();
      gateway = null;
    }
  });

  it('handles 2-client WebSocket connection, 0x01 control intent, 0x10 snapshots, and disconnect cleanup', async () => {
    shard = new ShardWorker({ lake: 'erie', spawnNpcs: false });
    shard.start();

    gateway = new Gateway({ port: 0, host: '127.0.0.1', graceMs: 120 });
    gateway.registerShard('erie', shard);
    const port = await gateway.start();
    const url = `ws://127.0.0.1:${port}`;

    const ws1 = await connectClient(url);
    const ws2 = await connectClient(url);
    sockets.push(ws1, ws2);

    const joined1Promise = waitForJson(ws1, (m) => m.type === 'joined');
    const joined2Promise = waitForJson(ws2, (m) => m.type === 'joined');
    const env1Promise = waitForBinaryOp(ws1, OP_ENV_LOCK_STATE);

    ws1.send(
      JSON.stringify({
        type: 'join',
        lake: 'erie',
        vessel: fitzDef,
        spawn: { x: 0, z: 0, heading: 0 },
      }),
    );
    ws2.send(
      JSON.stringify({
        type: 'join',
        lake: 'erie',
        vessel: badgerDef,
        spawn: { x: 200, z: 0, heading: 0 },
      }),
    );

    const [joined1, joined2, env1Buf] = await Promise.all([joined1Promise, joined2Promise, env1Promise]);
    expect(joined1.actorId).toBeTruthy();
    expect(joined2.actorId).toBeTruthy();
    expect(joined1.actorId).not.toBe(joined2.actorId);
    expect(joined1.timeScale).toBe(2);
    expect(decodeEnvLockState(env1Buf).timeScale).toBe(2);
    expect(shard.timeScale).toBe(2);
    expect(shard.world.vessels.size).toBe(2);

    // Send 0x01 control intent from client 1
    const input: ControlInput = {
      throttle: 1,
      rudder: 0.25,
      thruster: 0,
    };
    ws1.send(encodeControlIntent(1, Date.now(), input));

    // Verify both clients receive 0x10 S2C_LOCAL_SNAPSHOT frames
    const [snap1Buf, snap2Buf] = await Promise.all([
      waitForBinaryOp(ws1, OP_LOCAL_SNAPSHOT),
      waitForBinaryOp(ws2, OP_LOCAL_SNAPSHOT),
    ]);

    const snap1 = decodeLocalSnapshot(snap1Buf);
    const snap2 = decodeLocalSnapshot(snap2Buf);
    expect(snap1.vessels.length).toBeGreaterThanOrEqual(1);
    expect(snap2.vessels.length).toBeGreaterThanOrEqual(1);

    // Disconnect client 2 and verify grace cleanup despawns its actor
    ws2.close();
    await new Promise((r) => setTimeout(r, 250));
    expect(shard.world.vessels.size).toBe(1);
  });

  it('advances authoritative simulation time at 2x wall-clock tick rate by default', () => {
    shard = new ShardWorker({ lake: 'stclair', spawnNpcs: false });
    expect(shard.timeScale).toBe(2);
    const t0 = shard.world.time;
    // 20 ticks = 1.0 s of 20 Hz wall-clock ticks -> 2.0 s of simulation time at 2x warp.
    for (let i = 0; i < 20; i++) {
      shard.stepTick();
    }
    expect(shard.world.time - t0).toBeCloseTo(2.0, 5);
  });

  it('sanitizes usernames, propagates ownerName in 0x12, preserves across reconnect, and reports playersByLake in /health', async () => {
    expect(sanitizeUsername('  \u0000Capt\u0007_Mackinac_ExtraLongName  ', 'a_1')).toBe('Capt_Mackinac_Ex');
    expect(sanitizeUsername('   \u001b\n  ', 'a_2')).toBe('a_2');
    expect(sanitizeUsername(12345, 'a_3')).toBe('a_3');

    shard = new ShardWorker({ lake: 'erie', spawnNpcs: false });
    const huronShard = new ShardWorker({ lake: 'huron', spawnNpcs: false });
    extraShards.push(huronShard);
    shard.start();
    huronShard.start();

    gateway = new Gateway({ port: 0, host: '127.0.0.1', graceMs: 500 });
    gateway.registerShard('erie', shard);
    gateway.registerShard('huron', huronShard);
    const port = await gateway.start();
    const wsUrl = `ws://127.0.0.1:${port}`;
    const healthUrl = `http://127.0.0.1:${port}/health`;

    const ws1 = await connectClient(wsUrl);
    const ws2 = await connectClient(wsUrl);
    sockets.push(ws1, ws2);

    const joined1Promise = waitForJson(ws1, (m) => m.type === 'joined');
    const catalog1Promise = waitForBinaryOp(ws1, OP_CATALOG_DELTA);
    const joined2Promise = waitForJson(ws2, (m) => m.type === 'joined');

    ws1.send(JSON.stringify({ type: 'join', lake: 'erie', username: ' \u0000Skipper_1234567890 ' }));
    ws2.send(JSON.stringify({ type: 'join', lake: 'huron', username: '   ' }));

    const [joined1, catalog1Buf, joined2] = await Promise.all([joined1Promise, catalog1Promise, joined2Promise]);
    expect(joined1.username).toBe('Skipper_12345678');
    expect(joined2.username).toBe(joined2.actorId);

    const catalog1 = decodeCatalogDelta(catalog1Buf);
    expect(catalog1.isBaseline).toBe(true);
    const p1Entry = catalog1.upserts.find((u) => u.ownerActorId === joined1.actorId);
    expect(p1Entry?.ownerName).toBe('Skipper_12345678');
    expect(p1Entry?.isNpc).toBe(false);

    // Check /health reports playersByLake accurately
    const healthRes = await fetch(healthUrl);
    const health = (await healthRes.json()) as {
      ok: boolean;
      players: number;
      playersByLake: Record<string, number>;
    };
    expect(health.ok).toBe(true);
    expect(health.players).toBe(2);
    expect(health.playersByLake.erie).toBe(1);
    expect(health.playersByLake.huron).toBe(1);

    // Disconnect ws1 and reconnect within grace window; username must be preserved
    ws1.close();
    await new Promise((r) => setTimeout(r, 40));

    const ws1Re = await connectClient(wsUrl);
    sockets.push(ws1Re);
    const rejoinedPromise = waitForJson(ws1Re, (m) => m.type === 'joined');
    const recatalogPromise = waitForBinaryOp(ws1Re, OP_CATALOG_DELTA);
    ws1Re.send(JSON.stringify({ type: 'join', lake: 'erie', sessionToken: joined1.sessionToken }));

    const [rejoined, recatalogBuf] = await Promise.all([rejoinedPromise, recatalogPromise]);
    expect(rejoined.actorId).toBe(joined1.actorId);
    expect(rejoined.username).toBe('Skipper_12345678');
    const recatalog = decodeCatalogDelta(recatalogBuf);
    expect(recatalog.upserts.find((u) => u.ownerActorId === joined1.actorId)?.ownerName).toBe('Skipper_12345678');
  });

  it('syncs shared server NPC traffic into 0x12 catalog baseline with isNpc=true and no ownerName', async () => {
    shard = new ShardWorker({
      lake: 'stclair',
      spawnNpcs: true,
      npcFleet: [
        { choiceId: 'edmund-fitzgerald', vessel: fitzDef },
        { choiceId: 'ss-badger', vessel: badgerDef },
      ],
    });
    shard.ensureNpcFleetSpawned();
    shard.start();

    gateway = new Gateway({ port: 0, host: '127.0.0.1', graceMs: 120 });
    gateway.registerShard('stclair', shard);
    const port = await gateway.start();

    const ws = await connectClient(`ws://127.0.0.1:${port}`);
    sockets.push(ws);

    const joinedPromise = waitForJson(ws, (m) => m.type === 'joined');
    const catalogPromise = waitForBinaryOp(ws, OP_CATALOG_DELTA);
    ws.send(JSON.stringify({ type: 'join', lake: 'stclair', username: 'PilotOne' }));

    const [joined, catalogBuf] = await Promise.all([joinedPromise, catalogPromise]);
    const catalog = decodeCatalogDelta(catalogBuf);
    expect(catalog.isBaseline).toBe(true);

    const playerEntry = catalog.upserts.find((u) => u.ownerActorId === joined.actorId);
    expect(playerEntry).toBeDefined();
    expect(playerEntry?.ownerName).toBe('PilotOne');
    expect(playerEntry?.isNpc).toBe(false);

    const npcEntries = catalog.upserts.filter((u) => u.isNpc);
    expect(npcEntries.length).toBeGreaterThanOrEqual(2);
    for (const npc of npcEntries) {
      expect(npc.ownerName).toBeUndefined();
      expect(npc.defId).toBeTruthy();
      expect(npc.lengthM).toBeGreaterThan(0);
      expect(npc.beamM).toBeGreaterThan(0);
      expect(npc.draftM).toBeGreaterThan(0);
    }
  });
});
