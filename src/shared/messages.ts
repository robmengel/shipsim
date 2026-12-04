// Typed message protocol between the main thread and SimWorker.

import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import type { LakeId } from '../sim/world/Geo';
import type { ControlInput, WorldSnapshot } from './types';

export interface SpawnSpec {
  lat: number;
  lon: number;
  headingDeg: number;
  speedKn?: number;
}

export type MainToWorker =
  | { type: 'init'; lake: LakeId; vessel: VesselDefinition; spawn: SpawnSpec; bathymetryUrl?: string }
  | { type: 'respawn'; spawn: SpawnSpec }
  | { type: 'controls'; vesselId: string; input: ControlInput }
  | { type: 'setTimeScale'; timeScale: number }
  | { type: 'setPaused'; paused: boolean }
  | { type: 'reset' };

export type WorkerToMain =
  | { type: 'ready' }
  | { type: 'snapshot'; snapshot: WorldSnapshot }
  | { type: 'error'; message: string };
