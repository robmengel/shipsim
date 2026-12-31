// Offline SimSessionTransport wrapping the local Web Worker using the shared binary wire codec.

import {
  STATE_HORN_ACTIVE,
  STATE_SEARCHLIGHT_ON,
  decodeLocalSnapshot,
  encodeControlIntent,
  unpackCargoWireBytes,
  type AisDigestFrame,
  type LocalSnapshotFrame,
  type SimSessionTransport,
  type WaveFieldInfo,
} from '@shipsim/sim-core';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
import type { MainToWorker, WorkerToMain } from '@shipsim/sim-core/shared/messages';
import type { ControlInput, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';

export class WorkerSessionTransport implements SimSessionTransport {
  readonly mode = 'offline' as const;
  private readonly worker: Worker;
  private localSnapshotCb: (frame: LocalSnapshotFrame) => void = () => {};
  private aisDigestCb: (digest: AisDigestFrame) => void = () => {};
  private waveFieldCb: (info: WaveFieldInfo) => void = () => {};
  private fullSnapshotCb: (snapshot: WorldSnapshot) => void = () => {};
  private simEventCb: (ev: SimEvent) => void = () => {};
  private readyCb: ((info: WaveFieldInfo) => void) | null = null;

  constructor() {
    this.worker = new Worker(new URL('../offline/SimWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerToMain>) => this.handleMessage(e.data);
    this.worker.onerror = (e) => console.error('[sim worker]', e.message);
  }

  onReady(cb: (info: WaveFieldInfo) => void): void {
    this.readyCb = cb;
  }

  sendMessage(msg: MainToWorker): void {
    this.worker.postMessage(msg);
  }

  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput, flags = 0): void {
    const buf = encodeControlIntent(seq, clientTimeMs, input, flags);
    this.worker.postMessage(buf, [buf]);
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

  onSimEvent(cb: (ev: SimEvent) => void): void {
    this.simEventCb = cb;
  }

  disconnect(): void {
    this.worker.terminate();
  }

  private handleMessage(msg: WorkerToMain): void {
    switch (msg.type) {
      case 'ready':
        this.readyCb?.({ waveComponents: msg.waveComponents, hsM: msg.hsM, seed: msg.seed });
        this.readyCb = null;
        break;
      case 'waveField':
        this.waveFieldCb({ waveComponents: msg.waveComponents, hsM: msg.hsM, seed: msg.seed });
        break;
      case 'snapshot':
        this.fullSnapshotCb(msg.snapshot);
        break;
      case 'binarySnapshot': {
        const frame = decodeLocalSnapshot(msg.frame);
        this.localSnapshotCb(frame);
        const { meta } = msg;
        const vessels: VesselSnapshot[] = frame.vessels.map((w, i) => {
          const m = meta.vessels[i]!;
          const cargo =
            (w.cargoFlags ?? 0) !== 0 || (w.cargoFillQ ?? 0) !== 0
              ? unpackCargoWireBytes(w.cargoFillQ ?? 0, w.cargoFlags ?? 0)
              : null;
          return {
            id: m.id,
            defId: m.defId,
            lengthM: m.lengthM,
            beamM: m.beamM,
            ...(m.isNpc ? { isNpc: true } : {}),
            east: w.east,
            north: w.north,
            lat: m.lat,
            lon: m.lon,
            heading: w.heading,
            u: w.u,
            v: w.v,
            r: w.r,
            sog: m.sog,
            cog: m.cog,
            heave: w.heave,
            surfaceY: w.surfaceY,
            pitch: w.pitch,
            roll: w.roll,
            draft: m.draft,
            depth: m.depth,
            ukc: m.ukc,
            squat: m.squat,
            damage: {
              hullIntegrity: w.hullIntegrity,
              floodFraction: w.floodFraction,
              girderStress: w.girderStress,
              girderHogging: (w.stateFlags & 0x08) !== 0,
              structuralFatigue: m.structuralFatigue,
              isGrounded: (w.stateFlags & 0x01) !== 0,
              isBroken: (w.stateFlags & 0x02) !== 0,
              isSunk: (w.stateFlags & 0x04) !== 0,
            },
            rpm: m.shaftCount === 0 ? [] : m.shaftCount === 1 ? [w.rpm0] : [w.rpm0, w.rpm1],
            rudder: [w.rudder0],
            thruster: w.thruster,
            input: {
              throttle: w.cmdThrottle,
              rudder: w.cmdRudderNorm,
              thruster: w.thruster,
            },
            ...(cargo
              ? {
                  cargoFillFrac: cargo.fillFrac,
                  commodityId: cargo.commodityId,
                  cargoTransferMode: cargo.transferMode,
                  cargoTargetDraftFactor: cargo.targetDraftFactor,
                  ...(cargo.pausedUkc ? { cargoPaused: true } : {}),
                }
              : {}),
            ...((w.stateFlags & STATE_HORN_ACTIVE) !== 0 ? { hornActive: true } : {}),
            ...((w.stateFlags & STATE_SEARCHLIGHT_ON) !== 0 ? { searchlightOn: true } : {}),
            ...(w.searchlightYawRad !== undefined ? { searchlightYawRad: w.searchlightYawRad } : {}),
            ...(w.searchlightPitchRad !== undefined ? { searchlightPitchRad: w.searchlightPitchRad } : {}),
          };
        });
        const couplings = frame.couplings.map((c, i) => {
          const mc = meta.couplings[i];
          const tugMeta = meta.vessels.find((vm) => vm.netId === c.tugNetId);
          const bargeMeta = meta.vessels.find((vm) => vm.netId === c.bargeNetId);
          return {
            type: c.type,
            status: c.status,
            tugId: tugMeta?.id ?? '',
            bargeId: bargeMeta?.id ?? '',
            loadRatio: c.loadRatio,
            forceN: mc?.forceN ?? 0,
            relPitchRad: c.relPitchRad,
            fatigue: c.fatigue,
            ...(mc?.hawserLengthM !== undefined ? { hawserLengthM: mc.hawserLengthM } : {}),
            ...(mc?.hawserSpanM !== undefined ? { hawserSpanM: mc.hawserSpanM } : {}),
          };
        });
        this.fullSnapshotCb({
          simTime: frame.simTimeMs / 1000,
          timeScale: meta.timeScale,
          paused: meta.paused,
          weatherId: meta.weatherId,
          hsM: frame.localHsM,
          windKn: meta.windKn,
          windFromDeg: meta.windFromDeg,
          waterLevelM: meta.waterLevelM,
          loadId: meta.loadId,
          vessels,
          couplings,
          ...(meta.locks ? { locks: meta.locks } : {}),
          ...(meta.harbor ? { harbor: meta.harbor } : {}),
          ...(meta.cargo ? { cargo: meta.cargo } : {}),
          ...(meta.contracts ? { contracts: meta.contracts } : {}),
          ...(meta.challenge ? { challenge: meta.challenge } : {}),
          ...(meta.atmosphere ? { atmosphere: meta.atmosphere } : {}),
          ...(meta.torpedoes ? { torpedoes: meta.torpedoes } : {}),
          ...(meta.explosions ? { explosions: meta.explosions } : {}),
          ...(meta.torpedoStatus ? { torpedoStatus: meta.torpedoStatus } : {}),
        });
        for (const ev of meta.events ?? []) {
          this.simEventCb(ev);
        }
        break;
      }
      case 'error':
        console.error('[sim]', msg.message);
        break;
    }
  }
}
