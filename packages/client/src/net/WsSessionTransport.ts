// Online SimSessionTransport over binary WebSocket using the shared @shipsim/sim-core wire codec.

import {
  OP_AIS_DIGEST,
  OP_CLOCK_PONG,
  OP_LOCAL_SNAPSHOT,
  decodeAisDigest,
  decodeClockPong,
  decodeLocalSnapshot,
  encodeClockPing,
  encodeControlIntent,
  type AisDigestFrame,
  type LocalSnapshotFrame,
  type SimSessionTransport,
  type WaveFieldInfo,
} from '@shipsim/sim-core';
import type { ControlInput, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { ClockSync } from './ClockSync';

const CLOCK_PING_INTERVAL_MS = 2000;

export class WsSessionTransport implements SimSessionTransport {
  readonly mode = 'online' as const;
  readonly clockSync = new ClockSync();

  private readonly ws: WebSocket;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private localSnapshotCb: (frame: LocalSnapshotFrame) => void = () => {};
  private aisDigestCb: (digest: AisDigestFrame) => void = () => {};
  private waveFieldCb: (info: WaveFieldInfo) => void = () => {};
  private fullSnapshotCb: (snapshot: WorldSnapshot) => void = () => {};

  constructor(wsUrl: string) {
    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    this.ws.addEventListener('open', () => {
      this.sendClockPing();
      this.pingTimer = setInterval(() => this.sendClockPing(), CLOCK_PING_INTERVAL_MS);
    });

    this.ws.addEventListener('message', (e: MessageEvent) => {
      if (e.data instanceof ArrayBuffer) {
        this.handleBinaryMessage(e.data);
      }
    });

    this.ws.addEventListener('close', () => {
      this.stopPingTimer();
    });

    this.ws.addEventListener('error', (e) => {
      console.error('[ws transport] socket error', e);
    });
  }

  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const buf = encodeControlIntent(seq, clientTimeMs, input);
    this.ws.send(buf);
  }

  onLocalSnapshot(cb: (frame: LocalSnapshotFrame) => void): void {
    this.localSnapshotCb = cb;
  }

  onAisDigest(cb: (digest: AisDigestFrame) => void): void {
    this.aisDigestCb = cb;
  }

  onWaveField(cb: (info: WaveFieldInfo) => void): void {
    this.waveFieldCb = cb;
  }

  onFullSnapshot(cb: (snapshot: WorldSnapshot) => void): void {
    this.fullSnapshotCb = cb;
  }

  disconnect(): void {
    this.stopPingTimer();
    if (
      this.ws.readyState === WebSocket.OPEN ||
      this.ws.readyState === WebSocket.CONNECTING
    ) {
      this.ws.close();
    }
  }

  private sendClockPing(): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(encodeClockPing(performance.now()));
  }

  private stopPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleBinaryMessage(buf: ArrayBuffer): void {
    if (buf.byteLength < 1) return;
    const op = new Uint8Array(buf, 0, 1)[0];
    switch (op) {
      case OP_LOCAL_SNAPSHOT:
        this.localSnapshotCb(decodeLocalSnapshot(buf));
        break;
      case OP_AIS_DIGEST:
        this.aisDigestCb(decodeAisDigest(buf));
        break;
      case OP_CLOCK_PONG: {
        const { clientSendMs, serverSimTimeS } = decodeClockPong(buf);
        this.clockSync.recordPong(clientSendMs, serverSimTimeS);
        break;
      }
      default:
        break;
    }
  }
}
