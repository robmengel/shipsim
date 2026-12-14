// Vessel cargo/ballast load conditions and Great Lakes water-level offsets relative to IGLD 1985 Chart Datum (LWD).

import { FOOT } from '../../shared/units';
import { clamp } from '../core/math';
import type { VesselDefinition } from './VesselDefinition';

export const LOAD_IDS = ['ballast', 'half', 'loaded', 'heavy'] as const;
export type LoadConditionId = (typeof LOAD_IDS)[number];

export interface LoadPreset {
  id: LoadConditionId;
  label: string;
  shortLabel: string;
  draftFactor: number;
  cbFactor: number;
}

export const LOAD_PRESETS: Record<LoadConditionId, LoadPreset> = {
  ballast: {
    id: 'ballast',
    label: 'Ballast (Light)',
    shortLabel: 'Ballast',
    draftFactor: 0.64,
    cbFactor: 0.92,
  },
  half: {
    id: 'half',
    label: 'Half Cargo',
    shortLabel: 'Half',
    draftFactor: 0.82,
    cbFactor: 0.96,
  },
  loaded: {
    id: 'loaded',
    label: 'Full Cargo',
    shortLabel: 'Full',
    draftFactor: 1.0,
    cbFactor: 1.0,
  },
  heavy: {
    id: 'heavy',
    label: 'Summer Marks',
    shortLabel: 'Summer',
    draftFactor: 1.08,
    cbFactor: 1.02,
  },
};

export const WATER_LEVEL_IDS = ['drought', 'low', 'datum', 'spring', 'summer', 'high', 'record'] as const;
export type WaterLevelId = (typeof WATER_LEVEL_IDS)[number];

export interface WaterLevelPreset {
  id: WaterLevelId;
  label: string;
  shortLabel: string;
  offsetFt: number;
  offsetM: number;
}

function makeWaterPreset(id: WaterLevelId, label: string, shortLabel: string, offsetFt: number): WaterLevelPreset {
  return { id, label, shortLabel, offsetFt, offsetM: offsetFt * FOOT };
}

export const WATER_LEVEL_LIST: readonly WaterLevelPreset[] = [
  makeWaterPreset('drought', '-1.5 ft (Low Drought)', '-1.5ft LWD', -1.5),
  makeWaterPreset('low', '-0.5 ft (Below Datum)', '-0.5ft LWD', -0.5),
  makeWaterPreset('datum', '0.0 ft (Chart Datum)', '0.0ft LWD', 0),
  makeWaterPreset('spring', '+1.0 ft (Avg Spring)', '+1.0ft LWD', 1.0),
  makeWaterPreset('summer', '+2.0 ft (Summer High)', '+2.0ft LWD', 2.0),
  makeWaterPreset('high', '+3.0 ft (High Water)', '+3.0ft LWD', 3.0),
  makeWaterPreset('record', '+4.0 ft (Record High)', '+4.0ft LWD', 4.0),
];

export const WATER_LEVEL_BY_ID: Record<WaterLevelId, WaterLevelPreset> = Object.fromEntries(
  WATER_LEVEL_LIST.map((w) => [w.id, w]),
) as Record<WaterLevelId, WaterLevelPreset>;

/** Returns a derived VesselDefinition adjusted for the requested cargo/ballast load condition. */
export function applyLoadCondition(baseDef: VesselDefinition, loadId: LoadConditionId): VesselDefinition {
  const designDraft = baseDef.dimensions.designDraft ?? baseDef.dimensions.draft;
  const isPlaning = baseDef.hullType === 'planing' || baseDef.planing?.regime === 'planing';
  if (loadId === 'loaded' || isPlaning) {
    return {
      ...baseDef,
      dimensions: { ...baseDef.dimensions, designDraft },
    };
  }

  const p = LOAD_PRESETS[loadId];
  const { beam: B, depth: D, blockCoefficient: baseCb } = baseDef.dimensions;
  const newDraft = clamp(designDraft * p.draftFactor, designDraft * 0.45, D * 0.86);
  const newCb = clamp(baseCb * p.cbFactor, Math.min(0.45, baseCb * 0.85), 0.92);
  const wetScale = (B + 2 * newDraft) / Math.max(B + 2 * designDraft, 0.1);
  const freeboardScale = Math.max(D - newDraft, 1) / Math.max(D - designDraft, 1);

  return {
    ...baseDef,
    dimensions: {
      ...baseDef.dimensions,
      draft: newDraft,
      designDraft,
      blockCoefficient: newCb,
    },
    resistance: {
      ...baseDef.resistance,
      wettedArea: baseDef.resistance.wettedArea * wetScale,
    },
    ...(baseDef.windage
      ? {
          windage: {
            ...(baseDef.windage.frontalArea !== undefined
              ? { frontalArea: baseDef.windage.frontalArea * freeboardScale }
              : {}),
            ...(baseDef.windage.lateralArea !== undefined
              ? { lateralArea: baseDef.windage.lateralArea * freeboardScale }
              : {}),
          },
        }
      : {}),
  };
}
