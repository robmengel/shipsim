// Typed headless simulation lifecycle events emitted by World for Captain's Log and Challenges.

import type { LakeId } from '../sim/world/Geo';
import type { CommodityId } from '../sim/world/Ports';
import type { ContractSettlementReceipt } from './types';

export type SimEvent =
  | {
      type: 'berth_moored';
      actorId: string;
      berthId: string;
      berthName: string;
      lake: LakeId;
      touchSpeedMs: number;
      touchSpeedKn: number;
      headingErrDeg: number;
      hullScraped: boolean;
    }
  | {
      type: 'berth_lines_parted';
      actorId: string;
      berthId: string;
      peakLoadRatio: number;
    }
  | {
      type: 'cargo_transfer_completed';
      actorId: string;
      berthId: string;
      direction: 'load' | 'unload';
      commodityId: CommodityId;
      tonnes: number;
      finalDraftM: number;
    }
  | {
      type: 'contract_completed';
      actorId: string;
      payout: number;
      receipt: ContractSettlementReceipt;
    }
  | {
      type: 'torpedo_launched';
      actorId: string;
      tubeEnd: 'bow' | 'stern';
      tubeNumber: number;
      remainingAmmo: number;
    }
  | {
      type: 'torpedo_hit';
      actorId: string;
      targetVesselId: string;
      targetDefId: string;
      east: number;
      north: number;
      hullIntegrity: number;
      isBroken: boolean;
      isSunk: boolean;
    }
  | {
      type: 'vessel_sunk';
      actorId: string;
      targetVesselId: string;
      targetDefId: string;
      east: number;
      north: number;
    };
