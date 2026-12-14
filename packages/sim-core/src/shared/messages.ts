// Typed message protocol between the main thread and SimWorker.

import type { WeatherId } from '../sim/environment/Weather';
import type { WaveComponent } from '../sim/environment/Waves';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import type { LakeId } from '../sim/world/Geo';
import type {
  ControlInput,
  CouplingType,
  LoadConditionId,
  LockId,
  SavedWorldState,
  WorldSnapshot,
} from './types';

export interface SpawnSpec {
  lat: number;
  lon: number;
  headingDeg: number;
  speedKn?: number;
}

export interface TugBargeSpawnConfig {
  tug: VesselDefinition;
  barge: VesselDefinition;
  coupling: CouplingType;
  hawserLengthM?: number;
}

export interface NpcFleetEntry {
  choiceId: string;
  vessel?: VesselDefinition;
  tugBarge?: TugBargeSpawnConfig;
}

export type MainToWorker =
  | {
      type: 'init';
      lake: LakeId;
      playerChoiceId?: string;
      vessel?: VesselDefinition;
      tugBarge?: TugBargeSpawnConfig;
      fleet?: NpcFleetEntry[];
      channelWaypoints?: { lat: number; lon: number }[];
      spawn: SpawnSpec;
      bathymetryUrl?: string;
      weather?: WeatherId;
      loadId?: LoadConditionId;
      waterLevelM?: number;
      seed?: number;
      restoreState?: SavedWorldState;
    }
  | {
      type: 'respawn';
      playerChoiceId?: string;
      spawn: SpawnSpec;
      vessel?: VesselDefinition;
      tugBarge?: TugBargeSpawnConfig;
      loadId?: LoadConditionId;
      waterLevelM?: number;
      seed?: number;
    }
  | {
      type: 'switchVessel';
      choiceId: string;
      spawn: SpawnSpec;
      vessel?: VesselDefinition;
      tugBarge?: TugBargeSpawnConfig;
      loadId?: LoadConditionId;
      waterLevelM?: number;
    }
  | { type: 'setWeather'; weather: WeatherId; seed?: number }
  | { type: 'setLoad'; loadId: LoadConditionId }
  | { type: 'setWaterLevel'; waterLevelM: number }
  | { type: 'controls'; vesselId: string; input: ControlInput }
  | { type: 'toggleCoupling' }
  | { type: 'lockAction'; action: 'request' | 'toggleMoor' | 'select'; lockId?: LockId }
  | { type: 'setTimeScale'; timeScale: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'reset'; seed?: number };

export type WorkerToMain =
  | { type: 'ready'; waveComponents: WaveComponent[]; hsM: number; seed: number }
  | { type: 'waveField'; waveComponents: WaveComponent[]; hsM: number; seed: number }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'error'; message: string };
