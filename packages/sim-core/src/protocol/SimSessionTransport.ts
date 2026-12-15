// Transport abstraction shared by offline Web Worker shim and online WebSocket/WebTransport client.

import type { ControlInput, WorldSnapshot } from '../shared/types';
import type { WaveComponent } from '../sim/environment/Waves';
import type { AisDigestFrame, LocalSnapshotFrame } from './wire';

export interface WaveFieldInfo {
  waveComponents: WaveComponent[];
  hsM: number;
  seed: number;
}

export interface SimSessionTransport {
  readonly mode: 'offline' | 'online';
  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput, flags?: number): void;
  onLocalSnapshot(cb: (frame: LocalSnapshotFrame) => void): void;
  onAisDigest(cb: (digest: AisDigestFrame) => void): void;
  onWaveField(cb: (info: WaveFieldInfo) => void): void;
  onFullSnapshot(cb: (snapshot: WorldSnapshot) => void): void;
  disconnect(): void;
}
