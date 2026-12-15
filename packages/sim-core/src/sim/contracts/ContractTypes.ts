// Headless bulk cargo contract definitions, lifecycle types, and seamanship payout grading.

import type { LockComplexId } from '../../shared/types';
import type { LakeId } from '../world/Geo';
import type { CommodityId } from '../world/Ports';

export type ContractDraftTier = 'standard' | 'heavy_draft';

export type ContractStatus =
  | 'available'
  | 'accepted'
  | 'loading'
  | 'in_transit'
  | 'unloading'
  | 'completed'
  | 'failed'
  | 'abandoned';

export type ContractActionKind = 'accept' | 'abandon' | 'clearReceipt';

export interface CargoContractSpec {
  id: string;
  title: string;
  commodityId: CommodityId;
  originBerthId: string;
  originLake: LakeId;
  destBerthId: string;
  destLake: LakeId;
  /** Route lakes in traversal order across LakeTransitions portals (length 1 = intra-lake). */
  routeLakes: LakeId[];
  requiresLockage: LockComplexId[];
  distanceNm: number;
  draftTier: ContractDraftTier;
  targetDraftFactor: number;
  ratePerTonUsd: number;
  advisoryMinWaterFt: number;
}

export interface ActiveContractState {
  spec: CargoContractSpec;
  status: ContractStatus;
  assignedVesselDefId: string;
  contractedTons: number;
  loadedTons: number;
  deliveredTons: number;
  acceptedAtSimS: number;
  distanceSailedNm: number;
  locksTransited: string[];
  groundingScrapeCount: number;
  wallScrapeCount: number;
  partedLineCount: number;
  hullIntegrityAtAccept: number;
  minUkcM: number;
  peakGirderStress: number;
  originTouchSpeedMs: number;
  destTouchSpeedMs: number;
}

export interface ContractSettlementReceipt {
  contractId: string;
  title: string;
  commodityId: CommodityId;
  originBerthId: string;
  destBerthId: string;
  deliveredTons: number;
  distanceNm: number;
  elapsedSimS: number;
  basePayoutUsd: number;
  heavyDraftBonusUsd: number;
  zeroScrapeBonusUsd: number;
  dockingBonusUsd: number;
  damagePenaltyUsd: number;
  totalPayoutUsd: number;
  maxDockTouchSpeedMs: number;
  minUkcM: number;
  peakGirderStress: number;
  grade: 'S' | 'A' | 'B' | 'C';
}

export interface ContractsSnapshot {
  eligible: boolean;
  board: CargoContractSpec[];
  active: ActiveContractState | null;
  latestReceipt: ContractSettlementReceipt | null;
}

export function cloneContractSpec(spec: CargoContractSpec): CargoContractSpec {
  return {
    ...spec,
    routeLakes: [...spec.routeLakes],
    requiresLockage: [...spec.requiresLockage],
  };
}

export function cloneActiveContract(active: ActiveContractState): ActiveContractState {
  return {
    ...active,
    spec: cloneContractSpec(active.spec),
    locksTransited: [...active.locksTransited],
  };
}

export function computeContractRatePerTonUsd(
  distanceNm: number,
  draftTier: ContractDraftTier,
): number {
  const mult = draftTier === 'heavy_draft' ? 1.45 : 1.0;
  return +((2.4 + 0.032 * distanceNm) * mult).toFixed(2);
}

export function computeContractSettlement(
  active: ActiveContractState,
  finalSimTimeS: number,
  currentHullIntegrity: number,
): ContractSettlementReceipt {
  const standardRate = 2.4 + 0.032 * active.spec.distanceNm;
  const standardBaseUsd = Math.round(active.deliveredTons * standardRate);
  const heavyDraftBonusUsd =
    active.spec.draftTier === 'heavy_draft' ? Math.round(standardBaseUsd * 0.45) : 0;
  const basePayoutUsd = standardBaseUsd + heavyDraftBonusUsd;

  const hullLossPct = Math.max(0, active.hullIntegrityAtAccept - currentHullIntegrity);
  const isClean =
    active.groundingScrapeCount === 0 &&
    active.wallScrapeCount === 0 &&
    hullLossPct < 0.1;
  const cleanFrac = isClean ? 0.2 : 0;

  const maxDockTouchSpeedMs = Math.max(active.originTouchSpeedMs, active.destTouchSpeedMs);
  const dockFrac =
    active.partedLineCount > 0
      ? 0
      : maxDockTouchSpeedMs <= 0.1
        ? 0.15
        : maxDockTouchSpeedMs <= 0.22
          ? 0.08
          : 0;

  const dmgFrac = 0.02 * hullLossPct;
  const zeroScrapeBonusUsd = Math.round(basePayoutUsd * cleanFrac);
  const dockingBonusUsd = Math.round(basePayoutUsd * dockFrac);
  const damagePenaltyUsd = Math.round(basePayoutUsd * dmgFrac);
  const totalPayoutUsd = Math.max(
    0,
    basePayoutUsd + zeroScrapeBonusUsd + dockingBonusUsd - damagePenaltyUsd,
  );

  const grade: 'S' | 'A' | 'B' | 'C' =
    cleanFrac === 0.2 && dockFrac === 0.15
      ? 'S'
      : cleanFrac === 0.2 && dockFrac >= 0.08
        ? 'A'
        : hullLossPct < 5
          ? 'B'
          : 'C';

  return {
    contractId: active.spec.id,
    title: active.spec.title,
    commodityId: active.spec.commodityId,
    originBerthId: active.spec.originBerthId,
    destBerthId: active.spec.destBerthId,
    deliveredTons: active.deliveredTons,
    distanceNm: active.spec.distanceNm,
    elapsedSimS: Math.max(0, finalSimTimeS - active.acceptedAtSimS),
    basePayoutUsd,
    heavyDraftBonusUsd,
    zeroScrapeBonusUsd,
    dockingBonusUsd,
    damagePenaltyUsd,
    totalPayoutUsd,
    maxDockTouchSpeedMs,
    minUkcM: active.minUkcM,
    peakGirderStress: active.peakGirderStress,
    grade,
  };
}
