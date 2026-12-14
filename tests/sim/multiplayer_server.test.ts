import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import WebSocket from 'ws';
import { Gateway } from '../../packages/server/src/Gateway';
import { ShardWorker } from '../../packages/server/src/ShardWorker';
import {
  OP_ENV_LOCK_STATE,
  OP_LOCAL_SNAPSHOT,
  decodeEnvLockState,
  decodeLocalSnapshot,
  encodeControlIntent,
} from '@shipsim/sim-core/protocol/wire';
import type { ControlInput } from '@shipsim/sim-core/shared/types';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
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
    if (gateway) {
      await gateway.stop();
      gateway = null;
    }
  });

  it('handles 2-client WebSocket connection, 0x01 control intent, 0x10 snapshots, and disconnect cleanup', async () => {
    shard = new ShardWorker({ lake: 'erie' });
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
        vessel: huronDef,
        spawn: { x: 0, z: 0, heading: 0 },
      }),
    );
    ws2.send(
      JSON.stringify({
        type: 'join',
        lake: 'erie',
        vessel: clairDef,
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
    shard = new ShardWorker({ lake: 'stclair' });
    expect(shard.timeScale).toBe(2);
    const t0 = shard.world.time;
    // 20 ticks = 1.0 s of 20 Hz wall-clock ticks -> 2.0 s of simulation time at 2x warp.
    for (let i = 0; i < 20; i++) {
      shard.stepTick();
    }
    expect(shard.world.time - t0).toBeCloseTo(2.0, 5);
  });
});
