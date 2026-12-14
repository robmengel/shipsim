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

export type { WaveFieldInfo };
export type VesselTarget = VesselDefinition | TugBargeSpawnConfig;

function isTugBargeTarget(t: VesselTarget): t is TugBargeSpawnConfig {
  return 'coupling' in t;
}

export class SimBridge {
  private readonly transport = new WorkerSessionTransport();
  private readonly buffer = new SnapshotBuffer();
  private controlSeq = 0;
  onWaveField: (info: WaveFieldInfo) => void = () => {};

  constructor() {
    this.transport.onWaveField((info) => this.onWaveField(info));
    this.transport.onFullSnapshot((snap) => this.buffer.push(snap, performance.now()));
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
  ): Promise<WaveFieldInfo> {
    this.buffer.clear();
    return new Promise((resolve) => {
      this.transport.onReady(resolve);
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
  ): void {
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
  ): void {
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
    this.send({ type: 'setWeather', weather, ...(seed !== undefined ? { seed } : {}) });
  }

  setLoad(loadId: LoadConditionId): void {
    this.send({ type: 'setLoad', loadId });
  }

  setWaterLevel(waterLevelM: number): void {
    this.send({ type: 'setWaterLevel', waterLevelM });
  }

  sendControls(input: ControlInput): void {
    this.controlSeq = (this.controlSeq + 1) & 0xffff;
    this.transport.sendControlIntent(this.controlSeq, performance.now(), input);
  }

  toggleCoupling(): void {
    this.send({ type: 'toggleCoupling' });
  }

  sendLockAction(action: 'request' | 'toggleMoor' | 'select', lockId?: LockId): void {
    this.send({ type: 'lockAction', action, lockId });
  }

  setTimeScale(timeScale: number): void {
    this.send({ type: 'setTimeScale', timeScale });
  }

  setPaused(paused: boolean): void {
    this.send({ type: 'setPaused', paused });
  }

  reset(seed?: number): void {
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
    this.transport.sendMessage(msg);
  }
}
