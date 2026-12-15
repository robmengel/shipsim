// Pure simulation and helm constants shared across client, offline worker, and headless server.

import type { WeatherId } from '../sim/environment/Weather';
import type { LoadConditionId, WaterLevelId } from '../sim/vessel/Loading';
import type { LakeId } from '../sim/world/Geo';

export const LAKE_LABELS: Record<LakeId, string> = {
  stclair: 'Lake St. Clair',
  soo: 'Soo Locks (St. Marys River)',
  erie: 'Lake Erie',
  huron: 'Lake Huron',
  michigan: 'Lake Michigan',
  superior: 'Lake Superior',
  ontario: 'Lake Ontario',
  welland: 'Welland Canal (Locks 1–8)',
};

export const SIM_CONSTANTS = {
  defaultLake: 'stclair' as LakeId,
  defaultVesselId: 'edmund-fitzgerald',
  defaultSpawnId: 'stclair-windmill-pt',
  defaultWeatherId: 'auto' as WeatherId,
  defaultLoadId: 'loaded' as LoadConditionId,
  defaultWaterLevelId: 'summer' as WaterLevelId,
  timeScales: [1, 2, 4, 8, 16] as readonly number[],
  /** Rudder wheel slew when holding A/D (deg/s). */
  rudderInputRateDeg: 20,
  /** Engine order step per W/S press. */
  throttleStep: 0.1,
} as const;
