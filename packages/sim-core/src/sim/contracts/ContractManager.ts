// Headless cargo contract lifecycle state machine, seamanship event tracking, and settlement dispatcher.

import type { SimEvent } from '../../shared/events';
import type { LockComplexId } from '../../shared/types';
import type { CargoHoldSnapshot } from '../../shared/types';
import { computeCapacityTonsForDraftFactor, getVesselCargoSpec } from '../cargo/Commodities';
import type { Vessel } from '../vessel/Vessel';
import { DEFAULT_BERTHS, type PortBerthSpec } from '../world/Ports';
import { generateContractBoard } from './ContractGenerator';
import {
  cloneActiveContract,
  cloneContractSpec,
  computeContractSettlement,
  type ActiveContractState,
  type CargoContractSpec,
  type ContractActionKind,
  type ContractSettlementReceipt,
} from './ContractTypes';

export interface ContractActionResult {
  ok: boolean;
  reason?: string;
  active?: ActiveContractState | null;
}

interface ContractActorRecord {
  defId: string;
  vesselLoaM: number;
  seed: number;
  board: CargoContractSpec[];
  active: ActiveContractState | null;
  latestReceipt: ContractSettlementReceipt | null;
  wasGrounded: boolean;
  lastHullIntegrity: number;
}

const METERS_PER_NM = 1852;

export class ContractManager {
  private readonly records = new Map<string, ContractActorRecord>();

  constructor(private readonly berths: readonly PortBerthSpec[] = DEFAULT_BERTHS) {}

  registerActor(
    actorId: string,
    defId: string,
    vesselLoaM: number,
    seed: number,
    initialHullIntegrity = 100,
    preserveActive = false,
  ): void {
    const prev = this.records.get(actorId);
    const board = generateContractBoard(seed, defId, vesselLoaM, this.berths);
    const keepActive = Boolean(preserveActive && prev?.active && prev.defId === defId);
    this.records.set(actorId, {
      defId,
      vesselLoaM,
      seed,
      board,
      active: keepActive && prev ? prev.active : null,
      latestReceipt: preserveActive && prev ? prev.latestReceipt : null,
      wasGrounded: false,
      lastHullIntegrity: initialHullIntegrity,
    });
  }

  removeActor(actorId: string): void {
    this.records.delete(actorId);
  }

  getActiveContract(actorId: string): ActiveContractState | null {
    return this.records.get(actorId)?.active ?? null;
  }

  restoreActorContract(
    actorId: string,
    active: ActiveContractState | null | undefined,
    currentHullIntegrity = 100,
  ): void {
    const rec = this.records.get(actorId);
    if (!rec) return;
    rec.active = active ? cloneActiveContract(active) : null;
    rec.wasGrounded = false;
    rec.lastHullIntegrity = currentHullIntegrity;
  }

  handleAction(
    actorId: string,
    action: ContractActionKind,
    contractId: string | undefined,
    targetVessel: Vessel | undefined,
    cargoSnap: CargoHoldSnapshot | undefined,
    simTimeS: number,
  ): ContractActionResult {
    const rec = this.records.get(actorId);
    if (!rec) return { ok: false, reason: 'Actor not registered for contracts' };

    if (action === 'clearReceipt') {
      rec.latestReceipt = null;
      return { ok: true, active: rec.active };
    }

    if (action === 'abandon') {
      rec.active = null;
      return { ok: true, active: null };
    }

    if (!targetVessel) return { ok: false, reason: 'Vessel not found' };
    const cargoSpec = getVesselCargoSpec(rec.defId);
    if (!cargoSpec.eligible) {
      return { ok: false, reason: 'Vessel does not carry bulk cargo contracts' };
    }

    const spec = rec.board.find((c) => c.id === contractId);
    if (!spec) {
      return { ok: false, reason: 'Contract not found on board' };
    }

    if (
      cargoSnap &&
      cargoSnap.fillFrac > 0.02 &&
      cargoSnap.commodityId &&
      cargoSnap.commodityId !== spec.commodityId
    ) {
      return { ok: false, reason: 'Hold contains incompatible cargo; unload first' };
    }

    const contractedTons = computeCapacityTonsForDraftFactor(cargoSpec, spec.targetDraftFactor);
    const matchingLoadedTons =
      cargoSnap && cargoSnap.commodityId === spec.commodityId ? cargoSnap.cargoTons : 0;

    rec.active = {
      spec: cloneContractSpec(spec),
      status: 'accepted',
      assignedVesselDefId: rec.defId,
      contractedTons,
      loadedTons: matchingLoadedTons,
      deliveredTons: 0,
      acceptedAtSimS: simTimeS,
      distanceSailedNm: 0,
      locksTransited: [],
      groundingScrapeCount: 0,
      wallScrapeCount: 0,
      partedLineCount: 0,
      hullIntegrityAtAccept: targetVessel.damage.hullIntegrity,
      minUkcM: targetVessel.ukc ?? 99,
      peakGirderStress: targetVessel.damage.girderStress,
      originTouchSpeedMs: 0,
      destTouchSpeedMs: 0,
    };
    rec.wasGrounded = targetVessel.damage.isGrounded;
    rec.lastHullIntegrity = targetVessel.damage.hullIntegrity;
    rec.latestReceipt = null;

    return { ok: true, active: rec.active };
  }

  onSimEvent(ev: SimEvent): void {
    const rec = this.records.get(ev.actorId);
    const active = rec?.active;
    if (!active) return;

    if (ev.type === 'berth_moored') {
      if (ev.berthId === active.spec.originBerthId) {
        active.originTouchSpeedMs = Math.max(active.originTouchSpeedMs, ev.touchSpeedMs);
        if (ev.hullScraped) active.wallScrapeCount++;
      } else if (ev.berthId === active.spec.destBerthId) {
        active.destTouchSpeedMs = Math.max(active.destTouchSpeedMs, ev.touchSpeedMs);
        if (ev.hullScraped) active.wallScrapeCount++;
      }
    } else if (ev.type === 'berth_lines_parted') {
      if (ev.berthId === active.spec.originBerthId || ev.berthId === active.spec.destBerthId) {
        active.partedLineCount++;
      }
    }
  }

  stepActor(
    dt: number,
    actorId: string,
    targetVessel: Vessel,
    cargoSnap: CargoHoldSnapshot | undefined,
    mooredBerthId: string | null,
    inLockComplexId: LockComplexId | null,
    simTimeS: number,
    onEvent?: (ev: SimEvent) => void,
  ): boolean {
    const rec = this.records.get(actorId);
    const a = rec?.active;
    if (
      !rec ||
      !a ||
      a.status === 'completed' ||
      a.status === 'failed' ||
      a.status === 'abandoned'
    ) {
      return false;
    }

    const prevStatus = a.status;

    if (dt > 0) {
      const spdMs = Math.hypot(targetVessel.state.u, targetVessel.state.v);
      a.distanceSailedNm += (spdMs * dt) / METERS_PER_NM;
      if (targetVessel.ukc !== null && targetVessel.ukc < a.minUkcM) {
        a.minUkcM = targetVessel.ukc;
      }
      if (targetVessel.damage.girderStress > a.peakGirderStress) {
        a.peakGirderStress = targetVessel.damage.girderStress;
      }
      if (targetVessel.damage.isGrounded && !rec.wasGrounded) {
        a.groundingScrapeCount++;
      }
      rec.wasGrounded = targetVessel.damage.isGrounded;

      const hullDrop = rec.lastHullIntegrity - targetVessel.damage.hullIntegrity;
      if (!targetVessel.damage.isGrounded && hullDrop > 0.12) {
        a.wallScrapeCount++;
      }
      rec.lastHullIntegrity = targetVessel.damage.hullIntegrity;

      if (inLockComplexId && !a.locksTransited.includes(inLockComplexId)) {
        a.locksTransited.push(inLockComplexId);
      }
    }

    if (targetVessel.damage.isBroken || targetVessel.damage.isSunk) {
      a.status = 'failed';
      return true;
    }

    const hasMatchingCargo = cargoSnap?.commodityId === a.spec.commodityId;
    if (hasMatchingCargo && cargoSnap) {
      if (
        (a.status === 'accepted' || a.status === 'loading') &&
        (cargoSnap.transferMode === 'loading' || cargoSnap.fillFrac >= 0.85)
      ) {
        a.loadedTons = Math.max(a.loadedTons, cargoSnap.cargoTons);
      }
    }

    // State transitions along origin -> transit -> destination berth
    if (mooredBerthId === a.spec.originBerthId) {
      if (
        (a.status === 'accepted' || a.status === 'loading') &&
        hasMatchingCargo &&
        cargoSnap &&
        (cargoSnap.transferMode === 'loading' || cargoSnap.fillFrac >= 0.85)
      ) {
        a.status = 'loading';
      }
    } else if (
      (a.status === 'accepted' || a.status === 'loading') &&
      hasMatchingCargo &&
      cargoSnap &&
      cargoSnap.fillFrac >= 0.85
    ) {
      a.status = 'in_transit';
    }

    if (mooredBerthId === a.spec.destBerthId && a.loadedTons > 0) {
      if (
        (a.status === 'in_transit' || a.status === 'loading') &&
        cargoSnap?.transferMode === 'unloading'
      ) {
        a.status = 'unloading';
      }
      if (
        (a.status === 'unloading' || a.status === 'in_transit') &&
        (cargoSnap?.fillFrac ?? 0) <= 0.01
      ) {
        a.deliveredTons = a.loadedTons;
        a.status = 'completed';
        const receipt = computeContractSettlement(a, simTimeS, targetVessel.damage.hullIntegrity);
        rec.latestReceipt = receipt;
        rec.active = null;
        rec.seed = (rec.seed + 1) >>> 0;
        rec.board = generateContractBoard(rec.seed, rec.defId, rec.vesselLoaM, this.berths);
        onEvent?.({
          type: 'contract_completed',
          actorId,
          payout: receipt.totalPayoutUsd,
          receipt,
        });
        return true;
      }
    }

    return a.status !== prevStatus;
  }

  snapshotForActor(actorId: string) {
    const rec = this.records.get(actorId);
    if (!rec) return undefined;
    return {
      eligible: getVesselCargoSpec(rec.defId).eligible,
      board: rec.board,
      active: rec.active ? cloneActiveContract(rec.active) : null,
      latestReceipt: rec.latestReceipt,
    };
  }
}
