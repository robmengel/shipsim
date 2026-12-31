// Typed message protocol between the main thread and SimWorker.

import type { SimEvent } from './events';
import type { ChallengeSpec } from '../sim/challenges/ChallengeTypes';
import type {
  AtmosphereState,
  FogVisibilityId,
  TimeOfDayId,
} from '../sim/environment/Environment';
import type { WeatherId } from '../sim/environment/Weather';
import type { WaveComponent } from '../sim/environment/Waves';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import type { LakeId } from '../sim/world/Geo';
import type { CommodityId } from '../sim/world/Ports';
import type {
  CargoActionKind,
  ContractActionKind,
  ControlInput,
  CouplingType,
  LoadConditionId,
  LockId,
  SavedWorldState,
  TorpedoTubeEnd,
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
      timeOfDayId?: TimeOfDayId;
      fogId?: FogVisibilityId;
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
  | {
      type: 'initChallenge';
      spec: ChallengeSpec;
      vessel?: VesselDefinition;
      tugBarge?: TugBargeSpawnConfig;
      fleet?: NpcFleetEntry[];
      bathymetryUrl?: string;
    }
  | { type: 'setWeather'; weather: WeatherId; seed?: number }
  | {
      type: 'setAtmosphere';
      timeOfDayId?: TimeOfDayId;
      fogId?: FogVisibilityId;
      customSolarHour?: number;
      customVisibilityKm?: number;
      locked?: boolean;
    }
  | { type: 'setLoad'; loadId: LoadConditionId }
  | { type: 'setWaterLevel'; waterLevelM: number }
  | {
      type: 'controls';
      vesselId: string;
      input: ControlInput;
      hornActive?: boolean;
      searchlightOn?: boolean;
      submergeActive?: boolean;
    }
  | { type: 'setSearchlightAim'; yawRad: number; pitchRad: number }
  | { type: 'toggleCoupling' }
  | { type: 'lockAction'; action: 'request' | 'toggleMoor' | 'select'; lockId?: LockId }
  | { type: 'berthAction'; action: 'toggleMoor' | 'select'; berthId?: string }
  | { type: 'cargoAction'; action: CargoActionKind; commodityId?: CommodityId }
  | { type: 'contractAction'; action: ContractActionKind; contractId?: string }
  | { type: 'fireTorpedo'; tubeEnd?: TorpedoTubeEnd; gyroOffsetRad?: number }
  | { type: 'setTimeScale'; timeScale: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'reset'; seed?: number };

export interface BinarySnapshotVesselMeta {
  netId: number;
  id: string;
  defId: string;
  lengthM: number;
  beamM: number;
  isNpc?: boolean;
  lat: number;
  lon: number;
  sog: number;
  cog: number;
  draft: number;
  depth: number | null;
  ukc: number | null;
  squat: number;
  structuralFatigue: number;
  shaftCount?: number;
}

export interface BinarySnapshotMeta {
  timeScale: number;
  paused: boolean;
  weatherId: string;
  windKn: number;
  windFromDeg: number;
  waterLevelM: number;
  loadId: LoadConditionId;
  vessels: BinarySnapshotVesselMeta[];
  couplings: { forceN: number; hawserLengthM?: number; hawserSpanM?: number }[];
  locks?: WorldSnapshot['locks'];
  harbor?: WorldSnapshot['harbor'];
  cargo?: WorldSnapshot['cargo'];
  contracts?: WorldSnapshot['contracts'];
  events?: SimEvent[];
  challenge?: WorldSnapshot['challenge'];
  atmosphere?: AtmosphereState;
  torpedoes?: WorldSnapshot['torpedoes'];
  explosions?: WorldSnapshot['explosions'];
  torpedoStatus?: WorldSnapshot['torpedoStatus'];
}

export type WorkerToMain =
  | { type: 'ready'; waveComponents: WaveComponent[]; hsM: number; seed: number }
  | { type: 'waveField'; waveComponents: WaveComponent[]; hsM: number; seed: number }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'binarySnapshot'; frame: ArrayBuffer; meta: BinarySnapshotMeta }
  | { type: 'error'; message: string };
