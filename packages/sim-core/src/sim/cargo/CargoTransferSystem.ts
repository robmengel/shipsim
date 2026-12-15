// Headless continuous 60 Hz cargo loading and unloading controller synchronized with BerthSystem & hydrostatics.

import type { SimEvent } from '../../shared/events';
import type {
  CargoActionKind,
  CargoHoldSnapshot,
  CargoTransferMode,
  LoadConditionId,
  SavedCargoState,
} from '../../shared/types';
import type { BerthSystem } from '../berths/BerthSystem';
import { clamp } from '../core/math';
import {
  BALLAST_DRAFT_FACTOR,
  initialCargoFillForLoad,
  nearestLoadConditionForDraftFactor,
} from '../vessel/Loading';
import type { Vessel } from '../vessel/Vessel';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { CommodityId } from '../world/Ports';
import {
  computeCapacityTonsForDraftFactor,
  getCommoditySpec,
  getVesselCargoSpec,
} from './Commodities';

export const MIN_CARGO_LOAD_UKC_M = 0.08;

export interface CargoActionResult {
  ok: boolean;
  reason?: string;
  changedDraftCatalog?: boolean;
}

interface CargoActorState {
  actorId: string;
  vesselId: string;
  defId: string;
  eligible: boolean;
  commodityId: CommodityId | null;
  fillFrac: number;
  targetDraftFactor: number;
  transferMode: CargoTransferMode;
  transferBerthId: string | null;
  transferRateTps: number;
  startTons: number;
  pausedReason?: string;
}

export class CargoTransferSystem {
  private readonly actorStates = new Map<string, CargoActorState>();

  registerActor(
    actorId: string,
    targetVessel: Vessel,
    baseDef: VesselDefinition,
    loadId: LoadConditionId,
    defaultCommodity: CommodityId = 'taconite',
  ): void {
    const spec = getVesselCargoSpec(baseDef.id);
    const isPlaning = baseDef.hullType === 'planing' || baseDef.planing?.regime === 'planing';
    if (!spec.eligible || isPlaning) {
      const state: CargoActorState = {
        actorId,
        vesselId: targetVessel.id,
        defId: baseDef.id,
        eligible: false,
        commodityId: null,
        fillFrac: 0,
        targetDraftFactor: 1.0,
        transferMode: 'idle',
        transferBerthId: null,
        transferRateTps: 0,
        startTons: 0,
      };
      this.actorStates.set(actorId, state);
      this.syncVesselFields(targetVessel, state);
      return;
    }

    const { fillFrac, targetDraftFactor } = initialCargoFillForLoad(loadId);
    const commodityId = fillFrac > 0.001 ? defaultCommodity : null;
    const state: CargoActorState = {
      actorId,
      vesselId: targetVessel.id,
      defId: baseDef.id,
      eligible: true,
      commodityId,
      fillFrac,
      targetDraftFactor,
      transferMode: 'idle',
      transferBerthId: null,
      transferRateTps: 0,
      startTons: 0,
    };
    this.actorStates.set(actorId, state);
    this.syncVesselFields(targetVessel, state);
  }

  syncLoadPreset(
    actorId: string,
    targetVessel: Vessel,
    baseDef: VesselDefinition,
    loadId: LoadConditionId,
  ): void {
    const prev = this.actorStates.get(actorId);
    const defaultComm = prev?.commodityId ?? 'taconite';
    this.registerActor(actorId, targetVessel, baseDef, loadId, defaultComm);
  }

  removeActor(actorId: string): void {
    this.actorStates.delete(actorId);
  }

  getLoadIdForActor(actorId: string): LoadConditionId | null {
    const state = this.actorStates.get(actorId);
    if (!state || !state.eligible) return null;
    const effDraftFactor = BALLAST_DRAFT_FACTOR + (state.targetDraftFactor - BALLAST_DRAFT_FACTOR) * state.fillFrac;
    return nearestLoadConditionForDraftFactor(effDraftFactor);
  }

  private syncVesselFields(vessel: Vessel, state: CargoActorState): void {
    if (!state.eligible) {
      vessel.cargoFillFrac = undefined;
      vessel.commodityId = undefined;
      vessel.cargoTransferMode = undefined;
      vessel.cargoTargetDraftFactor = undefined;
      vessel.cargoPaused = undefined;
      return;
    }
    vessel.cargoFillFrac = state.fillFrac;
    vessel.commodityId = state.commodityId;
    vessel.cargoTransferMode = state.transferMode;
    vessel.cargoTargetDraftFactor = state.targetDraftFactor;
    vessel.cargoPaused = Boolean(state.pausedReason);
  }

  handleAction(
    actorId: string,
    action: CargoActionKind,
    requestedCommodity: CommodityId | undefined,
    targetVessel: Vessel | undefined,
    baseDef: VesselDefinition | undefined,
    berthSystem: BerthSystem,
    overrideTargetDraftFactor?: number,
  ): CargoActionResult {
    const state = this.actorStates.get(actorId);
    if (!state || !targetVessel || !baseDef) {
      return { ok: false, reason: 'Vessel not found' };
    }
    if (!state.eligible) {
      return { ok: false, reason: 'Vessel does not carry bulk cargo' };
    }

    if (action === 'stop') {
      state.transferMode = 'idle';
      state.transferBerthId = null;
      state.transferRateTps = 0;
      state.pausedReason = undefined;
      this.syncVesselFields(targetVessel, state);
      return { ok: true, changedDraftCatalog: true };
    }

    const mooredBerthId = berthSystem.getMooredBerthIdForActor(actorId);
    const berth = mooredBerthId ? berthSystem.getBerth(mooredBerthId) : undefined;
    if (!berth || berth.mooredVesselId !== targetVessel.id) {
      return { ok: false, reason: 'Vessel must be moored at a cargo berth' };
    }

    const spec = getVesselCargoSpec(state.defId);

    if (action === 'startLoad') {
      if (berth.spec.loads.length === 0) {
        return { ok: false, reason: `${berth.spec.berthName} does not load cargo` };
      }
      const chosenComm: CommodityId =
        requestedCommodity && berth.spec.loads.includes(requestedCommodity)
          ? requestedCommodity
          : state.commodityId && berth.spec.loads.includes(state.commodityId)
            ? state.commodityId
            : berth.spec.loads[0]!;

      if (state.fillFrac > 0.01 && state.commodityId && state.commodityId !== chosenComm) {
        return {
          ok: false,
          reason: `Hold contains ${getCommoditySpec(state.commodityId).shortLabel}; unload first`,
        };
      }
      if (state.fillFrac >= 0.999) {
        return { ok: false, reason: 'Cargo hold is already full' };
      }
      if (targetVessel.ukc !== null && targetVessel.ukc <= MIN_CARGO_LOAD_UKC_M) {
        return { ok: false, reason: 'Insufficient under-keel clearance to load deeper' };
      }

      const commSpec = getCommoditySpec(chosenComm);
      state.commodityId = chosenComm;
      state.targetDraftFactor =
        overrideTargetDraftFactor !== undefined
          ? clamp(overrideTargetDraftFactor, BALLAST_DRAFT_FACTOR, commSpec.maxDraftFactor)
          : commSpec.maxDraftFactor;
      state.transferMode = 'loading';
      state.transferBerthId = berth.spec.id;
      state.transferRateTps = Math.max(50, berth.spec.transferRateTps);
      state.pausedReason = undefined;
      state.startTons = computeCapacityTonsForDraftFactor(spec, state.targetDraftFactor) * state.fillFrac;
      targetVessel.setContinuousLoad(baseDef, state.fillFrac, state.targetDraftFactor);
      this.syncVesselFields(targetVessel, state);
      return { ok: true, changedDraftCatalog: true };
    }

    // startUnload
    if (berth.spec.unloads.length === 0) {
      return { ok: false, reason: `${berth.spec.berthName} does not receive cargo` };
    }
    if (state.fillFrac <= 0.001) {
      return { ok: false, reason: 'Cargo hold is already empty (ballast)' };
    }
    const activeComm = state.commodityId ?? berth.spec.unloads[0]!;
    if (!berth.spec.unloads.includes(activeComm)) {
      return {
        ok: false,
        reason: `${berth.spec.berthName} does not accept ${getCommoditySpec(activeComm).shortLabel}`,
      };
    }

    state.commodityId = activeComm;
    state.transferMode = 'unloading';
    state.transferBerthId = berth.spec.id;
    state.transferRateTps = Math.max(50, berth.spec.transferRateTps);
    state.pausedReason = undefined;
    state.startTons = computeCapacityTonsForDraftFactor(spec, state.targetDraftFactor) * state.fillFrac;
    this.syncVesselFields(targetVessel, state);
    return { ok: true, changedDraftCatalog: true };
  }

  step(
    dt: number,
    resolveActorVessel: (actorId: string) => { vessel: Vessel; baseDef: VesselDefinition } | null,
    berthSystem: BerthSystem,
    onEvent?: (ev: SimEvent) => void,
  ): string[] {
    if (dt <= 0) return [];
    const changedActors: string[] = [];

    for (const [actorId, state] of this.actorStates) {
      if (state.transferMode === 'idle') continue;
      const resolved = resolveActorVessel(actorId);
      if (!resolved) {
        state.transferMode = 'idle';
        state.transferBerthId = null;
        state.transferRateTps = 0;
        state.pausedReason = undefined;
        continue;
      }

      const mooredBerthId = berthSystem.getMooredBerthIdForActor(actorId);
      const berth = mooredBerthId ? berthSystem.getBerth(mooredBerthId) : undefined;
      if (!berth || berth.spec.id !== state.transferBerthId || berth.mooredVesselId !== resolved.vessel.id) {
        // Cast off or mooring lines parted: abort active transfer immediately.
        state.transferMode = 'idle';
        state.transferBerthId = null;
        state.transferRateTps = 0;
        state.pausedReason = undefined;
        this.syncVesselFields(resolved.vessel, state);
        changedActors.push(actorId);
        continue;
      }

      const spec = getVesselCargoSpec(state.defId);
      const capTons = Math.max(1, computeCapacityTonsForDraftFactor(spec, state.targetDraftFactor));

      if (state.transferMode === 'loading') {
        if (resolved.vessel.ukc !== null && resolved.vessel.ukc <= MIN_CARGO_LOAD_UKC_M) {
          state.pausedReason = 'MIN UKC REACHED';
          this.syncVesselFields(resolved.vessel, state);
          continue;
        }
        state.pausedReason = undefined;
        state.fillFrac = clamp(state.fillFrac + (state.transferRateTps * dt) / capTons, 0, 1);
        resolved.vessel.setContinuousLoad(resolved.baseDef, state.fillFrac, state.targetDraftFactor);

        if (state.fillFrac >= 1) {
          const doneBerthId = state.transferBerthId!;
          const comm = state.commodityId ?? 'taconite';
          const loadedTonnes = Math.max(0, capTons - state.startTons);
          state.fillFrac = 1;
          state.transferMode = 'idle';
          state.transferBerthId = null;
          state.transferRateTps = 0;
          state.pausedReason = undefined;
          this.syncVesselFields(resolved.vessel, state);
          changedActors.push(actorId);
          onEvent?.({
            type: 'cargo_transfer_completed',
            actorId,
            berthId: doneBerthId,
            direction: 'load',
            commodityId: comm,
            tonnes: Math.round(loadedTonnes),
            finalDraftM: resolved.vessel.def.dimensions.draft,
          });
        } else {
          this.syncVesselFields(resolved.vessel, state);
        }
      } else {
        state.pausedReason = undefined;
        state.fillFrac = clamp(state.fillFrac - (state.transferRateTps * dt) / capTons, 0, 1);
        resolved.vessel.setContinuousLoad(resolved.baseDef, state.fillFrac, state.targetDraftFactor);

        if (state.fillFrac <= 0) {
          const doneBerthId = state.transferBerthId!;
          const comm = state.commodityId ?? 'taconite';
          const unloadedTonnes = Math.max(0, state.startTons);
          state.fillFrac = 0;
          state.commodityId = null;
          state.targetDraftFactor = 1.0;
          state.transferMode = 'idle';
          state.transferBerthId = null;
          state.transferRateTps = 0;
          resolved.vessel.setContinuousLoad(resolved.baseDef, 0, 1.0);
          this.syncVesselFields(resolved.vessel, state);
          changedActors.push(actorId);
          onEvent?.({
            type: 'cargo_transfer_completed',
            actorId,
            berthId: doneBerthId,
            direction: 'unload',
            commodityId: comm,
            tonnes: Math.round(unloadedTonnes),
            finalDraftM: resolved.vessel.def.dimensions.draft,
          });
        } else {
          this.syncVesselFields(resolved.vessel, state);
        }
      }
    }

    return changedActors;
  }

  extractSavedCargo(actorId: string): SavedCargoState | undefined {
    const state = this.actorStates.get(actorId);
    if (!state || !state.eligible) return undefined;
    return {
      commodityId: state.commodityId,
      fillFrac: state.fillFrac,
      targetDraftFactor: state.targetDraftFactor,
    };
  }

  restoreActorCargo(
    actorId: string,
    targetVessel: Vessel,
    baseDef: VesselDefinition,
    saved: SavedCargoState | undefined,
  ): void {
    const state = this.actorStates.get(actorId);
    if (!state || !state.eligible || !saved) return;
    state.fillFrac = clamp(saved.fillFrac, 0, 1);
    state.commodityId = state.fillFrac > 0.001 ? saved.commodityId : null;
    state.targetDraftFactor = clamp(saved.targetDraftFactor, BALLAST_DRAFT_FACTOR, 1.08);
    state.transferMode = 'idle';
    state.transferBerthId = null;
    state.transferRateTps = 0;
    state.pausedReason = undefined;
    targetVessel.setContinuousLoad(baseDef, state.fillFrac, state.targetDraftFactor);
    this.syncVesselFields(targetVessel, state);
  }

  snapshotForActor(
    actorId: string,
    targetVessel: Vessel | undefined,
    berthSystem: BerthSystem,
  ): CargoHoldSnapshot | undefined {
    const state = this.actorStates.get(actorId);
    if (!state || !targetVessel) return undefined;
    const spec = getVesselCargoSpec(state.defId);
    const capacityTons = computeCapacityTonsForDraftFactor(spec, state.targetDraftFactor);
    const cargoTons = Math.round(capacityTons * state.fillFrac);
    const mooredBerthId = berthSystem.getMooredBerthIdForActor(actorId);
    const berth = mooredBerthId ? berthSystem.getBerth(mooredBerthId) : undefined;
    const ballastDraftM = +(spec.designDraftM * BALLAST_DRAFT_FACTOR).toFixed(2);
    const targetDraftM =
      state.transferMode === 'unloading'
        ? ballastDraftM
        : +(spec.designDraftM * state.targetDraftFactor).toFixed(2);

    return {
      eligible: state.eligible,
      vesselId: state.vesselId,
      defId: state.defId,
      commodityId: state.commodityId,
      fillFrac: state.fillFrac,
      cargoTons,
      capacityTons,
      targetDraftFactor: state.targetDraftFactor,
      transferMode: state.transferMode,
      transferBerthId: state.transferBerthId,
      transferRateTps: state.transferRateTps,
      ballastDraftM,
      currentDraftM: targetVessel.def.dimensions.draft,
      targetDraftM,
      ukcM: targetVessel.ukc,
      ...(state.pausedReason ? { pausedReason: state.pausedReason } : {}),
      availableLoads: berth ? [...berth.spec.loads] : [],
      availableUnloads: berth ? [...berth.spec.unloads] : [],
    };
  }
}
