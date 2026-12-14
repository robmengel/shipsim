// Main-thread side of the worker protocol. Sends inputs, receives snapshots and
// interpolates vessel pose & simTime between the last two snapshots.

import type { MainToWorker, NpcFleetEntry, SpawnSpec, TugBargeSpawnConfig, WorkerToMain } from '@shipsim/sim-core/shared/messages';
import type {
  ControlInput,
  LoadConditionId,
  LockId,
  SavedWorldState,
  VesselSnapshot,
  WorldSnapshot,
} from '@shipsim/sim-core/shared/types';
import { clamp, lerp, lerpAngle } from '@shipsim/sim-core/sim/core/math';
import type { WaveComponent } from '@shipsim/sim-core/sim/environment/Waves';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';

export type VesselTarget = VesselDefinition | TugBargeSpawnConfig;

function isTugBargeTarget(t: VesselTarget): t is TugBargeSpawnConfig {
  return 'coupling' in t;
}

interface Stamped {
  snap: WorldSnapshot;
  at: number;
}

export interface WaveFieldInfo {
  waveComponents: WaveComponent[];
  hsM: number;
  seed: number;
}

export class SimBridge {
  private readonly worker: Worker;
  private prev: Stamped | null = null;
  private curr: Stamped | null = null;
  private readyResolve: ((info: WaveFieldInfo) => void) | null = null;
  onWaveField: (info: WaveFieldInfo) => void = () => {};

  constructor() {
    this.worker = new Worker(new URL('../offline/SimWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerToMain>) => this.onMessage(e.data);
    this.worker.onerror = (e) => console.error('[sim worker]', e.message);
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
    this.prev = this.curr = null;
    return new Promise((resolve) => {
      this.readyResolve = resolve;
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
    this.prev = this.curr = null;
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
    this.prev = this.curr = null;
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
    this.send({ type: 'controls', vesselId: 'player', input });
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
    this.prev = this.curr = null;
    this.send({ type: 'reset', ...(seed !== undefined ? { seed } : {}) });
  }

  /** Latest raw snapshot (for HUD numbers). */
  get latest(): WorldSnapshot | null {
    return this.curr?.snap ?? null;
  }

  /** Interpolated simTime so GPU wave animation stays locked to physics across 1x..16x and PAUSE. */
  interpolatedSimTime(now: number): number {
    if (!this.curr) return 0;
    if (!this.prev || this.curr.snap.paused) return this.curr.snap.simTime;
    const span = this.curr.at - this.prev.at;
    const t = span > 0 ? clamp((now - this.curr.at) / span, 0, 1) : 1;
    return lerp(this.prev.snap.simTime, this.curr.snap.simTime, t);
  }

  /** Interpolated vessel states for rendering. */
  interpolated(now: number): VesselSnapshot[] {
    if (!this.curr) return [];
    if (!this.prev) return this.curr.snap.vessels;
    const span = this.curr.at - this.prev.at;
    const t = span > 0 ? clamp((now - this.curr.at) / span, 0, 1) : 1;
    return this.curr.snap.vessels.map((c) => {
      const p = this.prev!.snap.vessels.find((v) => v.id === c.id);
      if (!p) return c;
      return {
        ...c,
        east: lerp(p.east, c.east, t),
        north: lerp(p.north, c.north, t),
        heading: lerpAngle(p.heading, c.heading, t),
        u: lerp(p.u, c.u, t),
        v: lerp(p.v, c.v, t),
        r: lerp(p.r, c.r, t),
        heave: lerp(p.heave, c.heave, t),
        surfaceY: lerp(p.surfaceY, c.surfaceY, t),
        pitch: lerp(p.pitch, c.pitch, t),
        roll: lerp(p.roll, c.roll, t),
        thruster: lerp(p.thruster, c.thruster, t),
        rudder: c.rudder.map((r, i) => lerp(p.rudder[i] ?? r, r, t)),
      };
    });
  }

  private send(msg: MainToWorker): void {
    this.worker.postMessage(msg);
  }

  private onMessage(msg: WorkerToMain): void {
    switch (msg.type) {
      case 'ready':
        this.readyResolve?.({ waveComponents: msg.waveComponents, hsM: msg.hsM, seed: msg.seed });
        this.readyResolve = null;
        break;
      case 'waveField':
        this.onWaveField({ waveComponents: msg.waveComponents, hsM: msg.hsM, seed: msg.seed });
        break;
      case 'snapshot':
        this.prev = this.curr;
        this.curr = { snap: msg.snapshot, at: performance.now() };
        break;
      case 'error':
        console.error('[sim]', msg.message);
        break;
    }
  }
}
