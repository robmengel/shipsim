// Main-thread bridge over SimSessionTransport + Cubic Hermite SnapshotBuffer.

import type { WaveFieldInfo } from '@shipsim/sim-core';
import type { MainToWorker, NpcFleetEntry, SpawnSpec, TugBargeSpawnConfig } from '@shipsim/sim-core/shared/messages';
import type {
  ControlInput,
  LoadConditionId,
  LockId,
  SavedWorldState,
  VesselSnapshot,
  WorldSnapshot,
} from '@shipsim/sim-core/shared/types';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { SnapshotBuffer } from '../net/SnapshotBuffer';
import { WorkerSessionTransport } from '../net/WorkerSessionTransport';
import { WsSessionTransport, type WsJoinOptions } from '../net/WsSessionTransport';

export type { WaveFieldInfo };
export type VesselTarget = VesselDefinition | TugBargeSpawnConfig;

function isTugBargeTarget(t: VesselTarget): t is TugBargeSpawnConfig {
  return 'coupling' in t;
}

/** Resolves multiplayer WebSocket URL from ?mp=1 / ?mp=ws://... / ?server=ws://... query params. */
function resolveMultiplayerServerUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const explicit = params.get('server') ?? params.get('mp') ?? params.get('multiplayer');
  if (!explicit || explicit === '0' || explicit === 'false') return null;
  if (explicit.startsWith('ws://') || explicit.startsWith('wss://')) return explicit;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = window.location.hostname || 'localhost';
  return `${proto}//${host}:8080`;
}

export class SimBridge {
  private readonly wsUrl: string | null;
  private readonly workerTransport: WorkerSessionTransport | null;
  private wsTransport: WsSessionTransport | null = null;
  private readonly buffer = new SnapshotBuffer();
  private controlSeq = 0;
  private onlineConnectGen = 0;
  private onlineLake: LakeId = 'stclair';
  private onlineDefId?: string;
  private onlineSpawnId?: string;
  private onlineLoadId?: LoadConditionId;
  onWaveField: (info: WaveFieldInfo) => void = () => {};

  constructor(wsUrl: string | null = resolveMultiplayerServerUrl()) {
    this.wsUrl = wsUrl;
    if (this.wsUrl) {
      this.workerTransport = null;
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => {
          this.wsTransport?.leave();
          this.wsTransport = null;
        });
      }
    } else {
      this.workerTransport = new WorkerSessionTransport();
      this.workerTransport.onWaveField((info) => this.onWaveField(info));
      this.workerTransport.onFullSnapshot((snap) => this.buffer.push(snap, performance.now()));
    }
  }

  get isOnline(): boolean {
    return this.wsUrl !== null;
  }

  private async connectOnline(joinOpts: WsJoinOptions): Promise<WaveFieldInfo> {
    const gen = ++this.onlineConnectGen;
    this.wsTransport?.leave();
    this.wsTransport = null;
    this.buffer.clear();

    if (typeof document !== 'undefined' && (document as Document & { prerendering?: boolean }).prerendering) {
      await new Promise<void>((resolve) => {
        document.addEventListener('prerenderingchange', () => resolve(), { once: true });
      });
      if (gen !== this.onlineConnectGen) {
        return { waveComponents: [], hsM: 0, seed: 0 };
      }
    }

    const transport = new WsSessionTransport(this.wsUrl!, joinOpts);
    this.wsTransport = transport;
    transport.onFullSnapshot((snap) => this.buffer.push(snap, performance.now()));
    transport.onError((err) => console.warn('[SimBridge online error]', err.code ?? '', err.message));

    return new Promise((resolve) => {
      let resolved = false;
      transport.onWaveField((info) => {
        if (!resolved) {
          resolved = true;
          resolve(info);
        }
        this.onWaveField(info);
      });
    });
  }

  init(
    lake: LakeId,
    target: VesselTarget,
    spawn: SpawnSpec,
    bathymetryUrl?: string,
    weather?: WeatherId,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    restoreState?: SavedWorldState,
    playerChoiceId?: string,
    fleet?: NpcFleetEntry[],
    channelWaypoints?: { lat: number; lon: number }[],
    seed?: number,
    spawnId?: string,
  ): Promise<WaveFieldInfo> {
    if (this.wsUrl) {
      this.onlineLake = lake;
      this.onlineDefId = playerChoiceId;
      this.onlineSpawnId = spawnId;
      this.onlineLoadId = loadId;
      return this.connectOnline({
        lake,
        ...(playerChoiceId ? { defId: playerChoiceId } : {}),
        ...(spawnId ? { spawnId } : {}),
        ...(loadId ? { loadId } : {}),
      });
    }

    this.buffer.clear();
    return new Promise((resolve) => {
      this.workerTransport!.onReady(resolve);
      this.send({
        type: 'init',
        lake,
        ...(playerChoiceId ? { playerChoiceId } : {}),
        ...(isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }),
        ...(fleet ? { fleet } : {}),
        ...(channelWaypoints ? { channelWaypoints } : {}),
        spawn,
        bathymetryUrl,
        weather,
        loadId,
        waterLevelM,
        ...(seed !== undefined ? { seed } : {}),
        ...(restoreState ? { restoreState } : {}),
      });
    });
  }

  respawn(
    spawn: SpawnSpec,
    target?: VesselTarget,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    playerChoiceId?: string,
    seed?: number,
    spawnId?: string,
  ): void {
    if (this.wsUrl) {
      this.onlineDefId = playerChoiceId ?? this.onlineDefId;
      this.onlineSpawnId = spawnId ?? this.onlineSpawnId;
      this.onlineLoadId = loadId ?? this.onlineLoadId;
      void this.connectOnline({
        lake: this.onlineLake,
        ...(this.onlineDefId ? { defId: this.onlineDefId } : {}),
        ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
        ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
      });
      return;
    }

    this.buffer.clear();
    this.send({
      type: 'respawn',
      ...(playerChoiceId ? { playerChoiceId } : {}),
      spawn,
      ...(target ? (isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }) : {}),
      loadId,
      waterLevelM,
      ...(seed !== undefined ? { seed } : {}),
    });
  }

  switchVessel(
    choiceId: string,
    spawn: SpawnSpec,
    target: VesselTarget,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    spawnId?: string,
  ): void {
    if (this.wsUrl) {
      this.onlineDefId = choiceId;
      this.onlineSpawnId = spawnId ?? this.onlineSpawnId;
      this.onlineLoadId = loadId ?? this.onlineLoadId;
      void this.connectOnline({
        lake: this.onlineLake,
        defId: choiceId,
        ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
        ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
      });
      return;
    }

    this.buffer.clear();
    this.send({
      type: 'switchVessel',
      choiceId,
      spawn,
      ...(isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }),
      loadId,
      waterLevelM,
    });
  }

  setWeather(weather: WeatherId, seed?: number): void {
    if (this.wsUrl) return;
    this.send({ type: 'setWeather', weather, ...(seed !== undefined ? { seed } : {}) });
  }

  setLoad(loadId: LoadConditionId): void {
    if (this.wsUrl) {
      this.onlineLoadId = loadId;
      this.wsTransport?.sendCommand({ kind: 'setLoadCondition', loadId });
      return;
    }
    this.send({ type: 'setLoad', loadId });
  }

  setWaterLevel(waterLevelM: number): void {
    if (this.wsUrl) return;
    this.send({ type: 'setWaterLevel', waterLevelM });
  }

  sendControls(input: ControlInput): void {
    this.controlSeq = (this.controlSeq + 1) & 0xffff;
    if (this.wsUrl) {
      this.wsTransport?.sendControlIntent(this.controlSeq, performance.now(), input);
      return;
    }
    this.workerTransport?.sendControlIntent(this.controlSeq, performance.now(), input);
  }

  toggleCoupling(): void {
    if (this.wsUrl) {
      this.wsTransport?.sendCommand({ kind: 'toggleCoupling' });
      return;
    }
    this.send({ type: 'toggleCoupling' });
  }

  sendLockAction(action: 'request' | 'toggleMoor' | 'select', lockId?: LockId): void {
    if (this.wsUrl) {
      this.wsTransport?.sendCommand({ kind: 'lockAction', action, ...(lockId ? { lockId } : {}) });
      return;
    }
    this.send({ type: 'lockAction', action, lockId });
  }

  setTimeScale(timeScale: number): void {
    if (this.wsUrl) return;
    this.send({ type: 'setTimeScale', timeScale });
  }

  setPaused(paused: boolean): void {
    if (this.wsUrl) return;
    this.send({ type: 'setPaused', paused });
  }

  reset(seed?: number): void {
    if (this.wsUrl) {
      void this.connectOnline({
        lake: this.onlineLake,
        ...(this.onlineDefId ? { defId: this.onlineDefId } : {}),
        ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
        ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
      });
      return;
    }
    this.buffer.clear();
    this.send({ type: 'reset', ...(seed !== undefined ? { seed } : {}) });
  }

  /** Latest raw snapshot (for HUD numbers). */
  get latest(): WorldSnapshot | null {
    return this.buffer.latest;
  }

  /** Interpolated simTime so GPU wave animation stays locked to physics across 1x..16x and PAUSE. */
  interpolatedSimTime(now: number): number {
    return this.buffer.interpolatedSimTime(now);
  }

  /** Cubic Hermite interpolated vessel states for rendering. */
  interpolated(now: number): VesselSnapshot[] {
    return this.buffer.interpolated(now);
  }

  private send(msg: MainToWorker): void {
    this.workerTransport?.sendMessage(msg);
  }
}
