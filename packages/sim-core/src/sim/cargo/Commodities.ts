// Bulk cargo commodity catalog, vessel cargo capacities, and packed 2-byte wire helpers.

import type { CargoTransferMode } from '../../shared/types';
import { clamp, lerp } from '../core/math';
import type { CommodityId } from '../world/Ports';

export const COMMODITY_IDS: readonly CommodityId[] = ['taconite', 'coal', 'grain', 'limestone', 'salt'];

export interface CommoditySpec {
  id: CommodityId;
  idx: 1 | 2 | 3 | 4 | 5;
  label: string;
  shortLabel: string;
  densityTPerM3: number;
  maxDraftFactor: number;
  colorHex: string;
}

export const COMMODITY_SPECS: Record<CommodityId, CommoditySpec> = {
  taconite: {
    id: 'taconite',
    idx: 1,
    label: 'Taconite Pellets',
    shortLabel: 'Taconite',
    densityTPerM3: 2.2,
    maxDraftFactor: 1.08,
    colorHex: '#6e3b32',
  },
  coal: {
    id: 'coal',
    idx: 2,
    label: 'Western Steam Coal',
    shortLabel: 'Coal',
    densityTPerM3: 0.85,
    maxDraftFactor: 0.98,
    colorHex: '#25282c',
  },
  grain: {
    id: 'grain',
    idx: 3,
    label: 'Spring Wheat / Grain',
    shortLabel: 'Grain',
    densityTPerM3: 0.78,
    maxDraftFactor: 0.95,
    colorHex: '#d4a84f',
  },
  limestone: {
    id: 'limestone',
    idx: 4,
    label: 'Flux Limestone',
    shortLabel: 'Limestone',
    densityTPerM3: 1.55,
    maxDraftFactor: 1.04,
    colorHex: '#b9b6ac',
  },
  salt: {
    id: 'salt',
    idx: 5,
    label: 'Bulk Rock Salt',
    shortLabel: 'Salt',
    densityTPerM3: 1.25,
    maxDraftFactor: 1.0,
    colorHex: '#e2e7ec',
  },
};

export interface VesselCargoSpec {
  defId: string;
  eligible: boolean;
  designDraftM: number;
  capacityTons100: number;
  capacityTons108: number;
  selfUnloader: boolean;
}

export const VESSEL_CARGO_SPECS: Record<string, VesselCargoSpec> = {
  'paul-r-tregurtha': {
    defId: 'paul-r-tregurtha',
    eligible: true,
    designDraftM: 7.62,
    capacityTons100: 62_000,
    capacityTons108: 68_000,
    selfUnloader: true,
  },
  'edmund-fitzgerald': {
    defId: 'edmund-fitzgerald',
    eligible: true,
    designDraftM: 7.47,
    capacityTons100: 24_000,
    capacityTons108: 26_000,
    selfUnloader: false,
  },
  'wilfred-sykes': {
    defId: 'wilfred-sykes',
    eligible: true,
    designDraftM: 7.47,
    capacityTons100: 20_500,
    capacityTons108: 22_100,
    selfUnloader: false,
  },
  'great-lakes-barge': {
    defId: 'great-lakes-barge',
    eligible: true,
    designDraftM: 5.5,
    capacityTons100: 14_800,
    capacityTons108: 16_000,
    selfUnloader: true,
  },
  'great-lakes-tug': {
    defId: 'great-lakes-tug',
    eligible: false,
    designDraftM: 4.7,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
  'mark-v-soc': {
    defId: 'mark-v-soc',
    eligible: false,
    designDraftM: 1.3,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
  'ss-badger': {
    defId: 'ss-badger',
    eligible: false,
    designDraftM: 5.64,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
  'tug-minnesota': {
    defId: 'tug-minnesota',
    eligible: false,
    designDraftM: 2.95,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
  'viking-octantis': {
    defId: 'viking-octantis',
    eligible: false,
    designDraftM: 6.0,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
  'ss-chad': {
    defId: 'ss-chad',
    eligible: false,
    designDraftM: 0.18,
    capacityTons100: 0,
    capacityTons108: 0,
    selfUnloader: false,
  },
};

const UNKNOWN_CARGO_SPEC: VesselCargoSpec = {
  defId: 'unknown',
  eligible: false,
  designDraftM: 1,
  capacityTons100: 0,
  capacityTons108: 0,
  selfUnloader: false,
};

export function getCommoditySpec(id: CommodityId): CommoditySpec {
  return COMMODITY_SPECS[id];
}

export function commodityFromIdx(idx: number): CommodityId | null {
  if (idx < 1 || idx > COMMODITY_IDS.length) return null;
  return COMMODITY_IDS[idx - 1] ?? null;
}

export function commodityToIdx(id: CommodityId | null | undefined): number {
  if (!id) return 0;
  const idx = COMMODITY_IDS.indexOf(id);
  return idx >= 0 ? idx + 1 : 0;
}

export function getVesselCargoSpec(defId: string): VesselCargoSpec {
  return VESSEL_CARGO_SPECS[defId] ?? UNKNOWN_CARGO_SPEC;
}

/** Deadweight cargo capacity (metric tons) when loaded from ballast (0.64) to targetDraftFactor. */
export function computeCapacityTonsForDraftFactor(
  spec: VesselCargoSpec,
  targetDraftFactor: number,
): number {
  if (!spec.eligible || spec.capacityTons100 <= 0) return 0;
  const tdf = clamp(targetDraftFactor, 0.64, 1.08);
  if (tdf <= 1.0) {
    const frac = (tdf - 0.64) / (1.0 - 0.64);
    return Math.round(spec.capacityTons100 * frac);
  }
  const heavyFrac = clamp((tdf - 1.0) / 0.08, 0, 1);
  return Math.round(lerp(spec.capacityTons100, spec.capacityTons108, heavyFrac));
}

export function encodeDraftTierCode(targetDraftFactor: number): number {
  return clamp(Math.round((targetDraftFactor - 0.94) / 0.02), 0, 7);
}

export function decodeDraftTierCode(code: number): number {
  return +(0.94 + (code & 0x07) * 0.02).toFixed(2);
}

export function packCargoWireBytes(
  fillFrac: number,
  commodityId: CommodityId | null,
  transferMode: CargoTransferMode,
  pausedReason: string | undefined,
  targetDraftFactor: number,
): { cargoFillQ: number; cargoFlags: number } {
  const cargoFillQ = clamp(Math.round(fillFrac * 255), 0, 255);
  const commIdx = commodityToIdx(commodityId);
  const modeCode =
    transferMode === 'idle'
      ? 0
      : pausedReason
        ? 3
        : transferMode === 'loading'
          ? 1
          : 2;
  const tierCode = encodeDraftTierCode(targetDraftFactor);
  const cargoFlags = (commIdx & 0x07) | ((modeCode & 0x03) << 3) | ((tierCode & 0x07) << 5);
  return { cargoFillQ, cargoFlags };
}

export function unpackCargoWireBytes(
  cargoFillQ: number,
  cargoFlags: number,
): {
  fillFrac: number;
  commodityId: CommodityId | null;
  transferMode: CargoTransferMode;
  pausedUkc: boolean;
  targetDraftFactor: number;
} {
  const fillFrac = clamp(cargoFillQ / 255, 0, 1);
  const commIdx = cargoFlags & 0x07;
  const modeCode = (cargoFlags >> 3) & 0x03;
  const tierCode = (cargoFlags >> 5) & 0x07;
  return {
    fillFrac,
    commodityId: commodityFromIdx(commIdx),
    transferMode: modeCode === 2 ? 'unloading' : modeCode === 1 || modeCode === 3 ? 'loading' : 'idle',
    pausedUkc: modeCode === 3,
    targetDraftFactor: decodeDraftTierCode(tierCode),
  };
}
