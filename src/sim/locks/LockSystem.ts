// Soo Locks interactive state machine, water-surface elevation solver, mooring lines,
// clearance telemetry, and lock-complex snapshots for Poe & MacArthur Locks.

import type {
  LockChamberSnapshot,
  LockClearanceSnapshot,
  LockComplexSnapshot,
  LockDirection,
  LockId,
  LockPhase,
  LockSignal,
  SavedLockComplexState,
} from '../../shared/types';
import { G } from '../../shared/units';
import { clamp, wrapPi } from '../core/math';
import type { Forces3 } from '../hydro/Maneuvering';
import { computeLockWallForces, computePistonDragMultiplier } from './LockPhysics';
import {
  buildDynamicGateWalls,
  buildStaticSooWalls,
  LOCK_IDS,
  lockToWorld,
  SOO_AXIS_E,
  SOO_AXIS_N,
  SOO_EMPTY_EQUALIZE_S,
  SOO_GATE_DURATION_S,
  SOO_HEADING_DEG,
  SOO_LOCK_SPECS,
  SOO_LOWER_POOL_M,
  SOO_STBD_E,
  SOO_STBD_N,
  SOO_TRANSFER_DURATION_S,
  SOO_UPPER_POOL_M,
  type LockChamberSpec,
  type WallSegment,
  worldToLock,
} from './SooLocksSpec';

export interface LockWaterSample {
  surfaceY: number;
  waterDepthM: number | null;
  waveAtten: number;
  inLockId: LockId | null;
  lockWidthM: number;
}

export interface LockVesselPose {
  id: string;
  east: number;
  north: number;
  psi: number;
  u: number;
  v: number;
  r: number;
  L: number;
  B: number;
  massKg: number;
  setThrottle?: (t: number) => void;
}

interface ChamberRuntime {
  spec: LockChamberSpec;
  phase: LockPhase;
  direction: LockDirection;
  waterElevationM: number;
  startWaterM: number;
  targetWaterM: number;
  westGateOpen: number;
  eastGateOpen: number;
  phaseElapsedS: number;
  phaseDurationS: number;
  moored: boolean;
  moorVesselId: string | null;
  moorAnchorS: number;
  moorAnchorT: number;
  moorAnchorPsi: number;
  transferElapsedS: number;
}

const sm = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

export class LockSystem {
  private readonly staticWalls: WallSegment[];
  private activeWalls: WallSegment[];
  private readonly chambers: Record<LockId, ChamberRuntime>;
  private activeLockId: LockId = 'poe';
  private lastClearance: LockClearanceSnapshot | null = null;
  private lastWallContact = false;
  private lastGateStrike = false;
  private cachedMooringLines: [number, number, number, number, number, number][] = [];

  constructor() {
    this.staticWalls = buildStaticSooWalls();
    this.chambers = {
      poe: this.makeChamber(SOO_LOCK_SPECS.poe),
      macarthur: this.makeChamber(SOO_LOCK_SPECS.macarthur),
    };
    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWalls(this.chambers)];
  }

  private makeChamber(spec: LockChamberSpec): ChamberRuntime {
    return {
      spec,
      phase: 'idle',
      direction: 'downbound',
      waterElevationM: SOO_UPPER_POOL_M,
      startWaterM: SOO_UPPER_POOL_M,
      targetWaterM: SOO_UPPER_POOL_M,
      westGateOpen: 0,
      eastGateOpen: 0,
      phaseElapsedS: 0,
      phaseDurationS: 0,
      moored: false,
      moorVesselId: null,
      moorAnchorS: 0,
      moorAnchorT: spec.tCenterM,
      moorAnchorPsi: (SOO_HEADING_DEG * Math.PI) / 180,
      transferElapsedS: 0,
    };
  }

  getActiveWalls(): readonly WallSegment[] {
    return this.activeWalls;
  }

  isVesselMoored(vesselId: string): boolean {
    for (const id of LOCK_IDS) {
      const ch = this.chambers[id];
      if (ch.moored && ch.moorVesselId === vesselId) return true;
    }
    return false;
  }

  /** Local water surface elevation (m above lower pool), sill depth, and wave sheltering. */
  queryWater(
    east: number,
    north: number,
    fallbackDepthM: number | null,
    waterLevelM: number,
  ): LockWaterSample {
    const [s, t] = worldToLock(east, north);

    // Check inside either lock chamber first
    for (const id of LOCK_IDS) {
      const ch = this.chambers[id];
      const hs = ch.spec.lengthM / 2;
      const ht = ch.spec.widthM / 2;
      if (Math.abs(s) <= hs + 1.0 && Math.abs(t - ch.spec.tCenterM) <= ht + 2.0) {
        return {
          surfaceY: ch.waterElevationM,
          waterDepthM: ch.spec.sillDepthM + waterLevelM + (ch.waterElevationM - SOO_LOWER_POOL_M),
          waveAtten: 0,
          inLockId: id,
          lockWidthM: ch.spec.widthM,
        };
      }
    }

    const upperSide = s < 0;
    const poolSurface = upperSide ? SOO_UPPER_POOL_M : SOO_LOWER_POOL_M;

    // Dredged West & East approach canals
    if (Math.abs(s) <= 1250 && t >= -72 && t <= 88) {
      const baseChannelDepth = upperSide ? 9.5 : 9.2;
      const effDepth =
        Math.abs(s) <= 650 || fallbackDepthM === null
          ? baseChannelDepth + waterLevelM
          : Math.max(fallbackDepthM, baseChannelDepth + waterLevelM);
      const waveAtten = Math.abs(s) <= 650 ? 0.15 : 0.45;
      return {
        surfaceY: poolSurface,
        waterDepthM: effDepth,
        waveAtten,
        inLockId: null,
        lockWidthM: 0,
      };
    }

    return {
      surfaceY: poolSurface,
      waterDepthM: fallbackDepthM,
      waveAtten: 1,
      inLockId: null,
      lockWidthM: 0,
    };
  }

  /** Auto-prepare Poe Lock (open entry gates & pre-matched pool) when spawning in Soo Waters. */
  autoPrepareForSpawn(east: number, north: number, lengthM: number, beamM: number): void {
    const [s] = worldToLock(east, north);
    const fitsPoe = this.vesselFits('poe', lengthM, beamM).fits;
    this.activeLockId = fitsPoe || !this.vesselFits('macarthur', lengthM, beamM).fits ? 'poe' : 'macarthur';
    const dir: LockDirection = s <= 25 ? 'downbound' : 'upbound';
    const ch = this.chambers[this.activeLockId];
    ch.direction = dir;
    ch.moored = false;
    ch.moorVesselId = null;
    ch.phase = 'ready_enter';
    ch.phaseElapsedS = 0;
    ch.phaseDurationS = 0;
    ch.waterElevationM = dir === 'downbound' ? SOO_UPPER_POOL_M : SOO_LOWER_POOL_M;
    ch.startWaterM = ch.waterElevationM;
    ch.targetWaterM = ch.waterElevationM;
    ch.westGateOpen = dir === 'downbound' ? 1 : 0;
    ch.eastGateOpen = dir === 'upbound' ? 1 : 0;

    const otherId: LockId = this.activeLockId === 'poe' ? 'macarthur' : 'poe';
    const other = this.chambers[otherId];
    other.phase = 'idle';
    other.moored = false;
    other.moorVesselId = null;
    other.westGateOpen = 0;
    other.eastGateOpen = 0;
    other.waterElevationM = SOO_UPPER_POOL_M;

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWalls(this.chambers)];
  }

  vesselFits(lockId: LockId, lengthM: number, beamM: number): { fits: boolean; reason?: string } {
    const spec = SOO_LOCK_SPECS[lockId];
    if (lengthM > spec.maxVesselLengthM) {
      return {
        fits: false,
        reason: `Length ${(lengthM / 0.3048).toFixed(0)} ft > ${spec.name} max ${(spec.lengthM / 0.3048).toFixed(0)} ft`,
      };
    }
    if (beamM > spec.maxVesselBeamM) {
      return {
        fits: false,
        reason: `Beam ${(beamM / 0.3048).toFixed(0)} ft > ${spec.name} width ${(spec.widthM / 0.3048).toFixed(0)} ft`,
      };
    }
    return { fits: true };
  }

  selectLock(lockId: LockId, vessels?: readonly LockVesselPose[]): void {
    this.activeLockId = lockId;
    const otherId: LockId = lockId === 'poe' ? 'macarthur' : 'poe';
    const other = this.chambers[otherId];
    if (!other.moored) {
      other.phase = 'idle';
      other.phaseElapsedS = 0;
      other.phaseDurationS = 0;
    }
    if (vessels && vessels.length > 0) {
      const ch = this.chambers[lockId];
      if (ch.phase === 'idle') {
        const primary = vessels[0]!;
        const fit = this.vesselFits(lockId, primary.L, primary.B);
        if (fit.fits) this.requestLock(lockId, primary.east, primary.north, primary.L, primary.B, primary.psi);
      }
    }
  }

  requestLock(lockId: LockId, east: number, north: number, lengthM: number, beamM: number, psi?: number): boolean {
    const ch = this.chambers[lockId];
    this.activeLockId = lockId;
    if (!this.vesselFits(lockId, lengthM, beamM).fits) return false;
    if (ch.moored || ch.phase === 'closing_entry' || ch.phase === 'transferring') return false;

    const [s] = worldToLock(east, north);
    const axRad = (SOO_HEADING_DEG * Math.PI) / 180;
    const dir: LockDirection =
      Math.abs(s) <= ch.spec.lengthM / 2 + 15 && psi !== undefined
        ? Math.cos(psi - axRad) >= 0
          ? 'downbound'
          : 'upbound'
        : s <= 0
          ? 'downbound'
          : 'upbound';
    const targetWater = dir === 'downbound' ? SOO_UPPER_POOL_M : SOO_LOWER_POOL_M;
    const entryOpen = dir === 'downbound' ? ch.westGateOpen : ch.eastGateOpen;
    const exitOpen = dir === 'downbound' ? ch.eastGateOpen : ch.westGateOpen;

    ch.direction = dir;
    ch.targetWaterM = targetWater;
    ch.startWaterM = ch.waterElevationM;

    if (Math.abs(ch.waterElevationM - targetWater) < 0.05 && exitOpen < 0.05) {
      if (entryOpen >= 0.99) {
        ch.phase = 'ready_enter';
        ch.phaseElapsedS = 0;
        ch.phaseDurationS = 0;
      } else {
        ch.phase = 'opening_entry';
        ch.phaseElapsedS = entryOpen * SOO_GATE_DURATION_S;
        ch.phaseDurationS = SOO_GATE_DURATION_S;
      }
    } else {
      ch.phase = 'equalizing_entry';
      ch.phaseElapsedS = 0;
      ch.phaseDurationS = SOO_EMPTY_EQUALIZE_S;
    }
    return true;
  }

  toggleMoor(vessels: readonly LockVesselPose[]): boolean {
    const ch = this.chambers[this.activeLockId];
    const unitPose = this.combinedUnitPose(vessels);
    if (!unitPose) return false;

    if (ch.moored) {
      if (ch.phase === 'closing_entry' || ch.phase === 'transferring' || ch.phase === 'opening_exit') {
        return false; // Hold lines tight while chamber is in motion!
      }
      ch.moored = false;
      ch.moorVesselId = null;
      this.cachedMooringLines = [];
      return true;
    }

    const clr = this.computeClearance(ch, unitPose, vessels);
    if (!clr.canMoor) return false;

    const primary = vessels[0]!;
    const [s, t] = worldToLock(primary.east, primary.north);
    const maxOffset = Math.max(ch.spec.widthM / 2 - primary.B / 2 - 0.15, 0);
    const clampedT = ch.spec.tCenterM + clamp(t - ch.spec.tCenterM, -maxOffset, maxOffset);

    ch.moored = true;
    ch.moorVesselId = primary.id;
    ch.moorAnchorS = s;
    ch.moorAnchorT = clampedT;
    ch.moorAnchorPsi = primary.psi;
    ch.transferElapsedS = 0;
    for (const v of vessels) v.setThrottle?.(0);

    ch.phase = 'closing_entry';
    ch.phaseElapsedS = 0;
    ch.phaseDurationS = SOO_GATE_DURATION_S;
    ch.startWaterM = ch.waterElevationM;
    ch.targetWaterM = ch.direction === 'downbound' ? SOO_LOWER_POOL_M : SOO_UPPER_POOL_M;
    return true;
  }

  /** Advance gates, water-level transfers, signals, auto-reset, and wall geometry. */
  step(dt: number, vessels: readonly LockVesselPose[]): void {
    this.lastWallContact = false;
    this.lastGateStrike = false;

    for (const id of LOCK_IDS) {
      const ch = this.chambers[id];
      const down = ch.direction === 'downbound';
      ch.phaseElapsedS += dt;

      switch (ch.phase) {
        case 'idle': {
          ch.westGateOpen = clamp(ch.westGateOpen - dt / SOO_GATE_DURATION_S, 0, 1);
          ch.eastGateOpen = clamp(ch.eastGateOpen - dt / SOO_GATE_DURATION_S, 0, 1);
          break;
        }
        case 'equalizing_entry': {
          // Ensure both gates close before pre-equalizing
          ch.westGateOpen = clamp(ch.westGateOpen - dt / SOO_GATE_DURATION_S, 0, 1);
          ch.eastGateOpen = clamp(ch.eastGateOpen - dt / SOO_GATE_DURATION_S, 0, 1);
          const p = clamp(ch.phaseElapsedS / Math.max(ch.phaseDurationS, 0.1), 0, 1);
          ch.waterElevationM = ch.startWaterM + (ch.targetWaterM - ch.startWaterM) * sm(p);
          if (p >= 1) {
            ch.waterElevationM = ch.targetWaterM;
            ch.phase = 'opening_entry';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = SOO_GATE_DURATION_S;
          }
          break;
        }
        case 'opening_entry': {
          const p = clamp(ch.phaseElapsedS / SOO_GATE_DURATION_S, 0, 1);
          if (down) {
            ch.westGateOpen = p;
            ch.eastGateOpen = 0;
          } else {
            ch.eastGateOpen = p;
            ch.westGateOpen = 0;
          }
          if (p >= 1) {
            ch.phase = 'ready_enter';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = 0;
          }
          break;
        }
        case 'closing_entry': {
          const p = clamp(ch.phaseElapsedS / SOO_GATE_DURATION_S, 0, 1);
          if (down) ch.westGateOpen = 1 - p;
          else ch.eastGateOpen = 1 - p;
          if (p >= 1) {
            ch.westGateOpen = 0;
            ch.eastGateOpen = 0;
            ch.phase = 'transferring';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = SOO_TRANSFER_DURATION_S;
            ch.transferElapsedS = 0;
          }
          break;
        }
        case 'transferring': {
          ch.transferElapsedS += dt;
          const p = clamp(ch.phaseElapsedS / SOO_TRANSFER_DURATION_S, 0, 1);
          ch.waterElevationM = ch.startWaterM + (ch.targetWaterM - ch.startWaterM) * sm(p);
          if (p >= 1) {
            ch.waterElevationM = ch.targetWaterM;
            ch.phase = 'opening_exit';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = SOO_GATE_DURATION_S;
          }
          break;
        }
        case 'opening_exit': {
          const p = clamp(ch.phaseElapsedS / SOO_GATE_DURATION_S, 0, 1);
          if (down) ch.eastGateOpen = p;
          else ch.westGateOpen = p;
          if (p >= 1) {
            ch.phase = 'ready_exit';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = 0;
          }
          break;
        }
        case 'ready_exit': {
          // Once the ship sails cleanly out beyond the exit gate, close gates and return to idle
          const pose = this.combinedUnitPose(vessels);
          if (pose && !ch.moored && id === this.activeLockId) {
            const [s] = worldToLock(pose.east, pose.north);
            const hs = ch.spec.lengthM / 2;
            const cleared = down ? s > hs + pose.L / 2 + 25 : s < -(hs + pose.L / 2 + 25);
            if (cleared) {
              ch.phase = 'idle';
              ch.westGateOpen = 0;
              ch.eastGateOpen = 0;
            }
          }
          break;
        }
        default:
          break;
      }
    }

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWalls(this.chambers)];

    const pose = this.combinedUnitPose(vessels);
    if (pose) {
      const ch = this.chambers[this.activeLockId];
      this.lastClearance = this.computeClearance(ch, pose, vessels);
      this.updateMooringLineEndpoints(ch, pose, vessels);
    } else {
      this.lastClearance = null;
      this.cachedMooringLines = [];
    }
  }

  /** Compute wall collision, mooring hold, and piston blockage factor for one Vessel. */
  computeVesselLockForces(
    vessel: LockVesselPose,
    waterDepthM: number | null,
    inLockId: LockId | null,
  ): { forces: Forces3; pistonSurgeScale: number; impactPowerW: number } {
    const wall = computeLockWallForces(
      vessel.east,
      vessel.north,
      vessel.psi,
      vessel.u,
      vessel.v,
      vessel.r,
      vessel.massKg,
      vessel.L,
      vessel.B,
      this.activeWalls,
    );
    if (wall.wallContact) this.lastWallContact = true;
    if (wall.gateStrike) this.lastGateStrike = true;

    let X = wall.X;
    let Y = wall.Y;
    let N = wall.N;

    // Mooring spring-damper holds moored ship smoothly centered at bollards while rising/lowering 21 ft.
    for (const id of LOCK_IDS) {
      const ch = this.chambers[id];
      if (!ch.moored || ch.moorVesselId !== vessel.id) continue;

      // Slight hydraulic culvert surge (~12 cm longitudinal float) while valves fill/dump
      const surgeWave =
        ch.phase === 'transferring' ? Math.sin(ch.transferElapsedS * 0.45) * 0.14 : 0;
      const targetS = ch.moorAnchorS + surgeWave;
      const targetT = ch.moorAnchorT;
      const [vs_curr_s, vs_curr_t] = worldToLock(vessel.east, vessel.north);
      const errS = targetS - vs_curr_s;
      const errT = targetT - vs_curr_t;
      const [errE, errN] = [
        errS * SOO_AXIS_E + errT * SOO_STBD_E,
        errS * SOO_AXIS_N + errT * SOO_STBD_N,
      ];
      const sinP = Math.sin(vessel.psi);
      const cosP = Math.cos(vessel.psi);
      const errX = errE * sinP + errN * cosP;
      const errY = errE * cosP - errN * sinP;
      const errPsi = wrapPi(ch.moorAnchorPsi - vessel.psi);

      const m = vessel.massKg;
      const iz = m * (0.25 * vessel.L) ** 2;
      const fxMoor = clamp(m * (0.45 * errX - 1.2 * vessel.u), -0.25 * m * G, 0.25 * m * G);
      const fyMoor = clamp(m * (0.8 * errY - 1.6 * vessel.v), -0.25 * m * G, 0.25 * m * G);
      const nMoor = clamp(iz * (0.8 * errPsi - 1.6 * vessel.r), -0.25 * m * G * vessel.L, 0.25 * m * G * vessel.L);

      X += fxMoor;
      Y += fyMoor;
      N += nMoor;
    }

    const pistonSurgeScale =
      inLockId !== null
        ? computePistonDragMultiplier(
            vessel.B,
            Math.min(waterDepthM ?? 8, 8.5),
            SOO_LOCK_SPECS[inLockId].widthM,
            waterDepthM ?? SOO_LOCK_SPECS[inLockId].sillDepthM,
          )
        : 1;

    return {
      forces: { X, Y, N },
      pistonSurgeScale,
      impactPowerW: wall.impactPowerW,
    };
  }

  private combinedUnitPose(vessels: readonly LockVesselPose[]): LockVesselPose | null {
    if (vessels.length === 0) return null;
    if (vessels.length === 1) return vessels[0]!;
    // For tug-barge units, use bounding span along main axis for stop-box checks
    const primary = vessels[0]!;
    const secondary = vessels[1]!;
    const sP = worldToLock(primary.east, primary.north)[0];
    const sS = worldToLock(secondary.east, secondary.north)[0];
    const halfSpan = Math.max(Math.abs(sP - sS) * 0.5 + Math.max(primary.L, secondary.L) * 0.5, primary.L * 0.5);
    return {
      ...primary,
      east: 0.5 * (primary.east + secondary.east),
      north: 0.5 * (primary.north + secondary.north),
      L: Math.min(halfSpan * 2, primary.L + secondary.L),
      B: Math.max(primary.B, secondary.B),
    };
  }

  private computeClearance(
    ch: ChamberRuntime,
    pose: LockVesselPose,
    vessels: readonly LockVesselPose[],
  ): LockClearanceSnapshot {
    const primary = vessels[0] ?? pose;
    const fit = this.vesselFits(ch.spec.id, pose.L, pose.B);
    const [s, t] = worldToLock(pose.east, pose.north);
    const hs = ch.spec.lengthM / 2;
    const hw = ch.spec.widthM / 2;
    const tRel = t - ch.spec.tCenterM;

    const axRad = (SOO_HEADING_DEG * Math.PI) / 180;
    const relPsi = wrapPi(pose.psi - axRad);
    const cosRel = Math.cos(relPsi);
    const sinRel = Math.sin(relPsi);

    const halfWidProj = 0.5 * pose.B * Math.abs(cosRel) + 0.42 * pose.L * Math.abs(sinRel);
    const northClear = hw + tRel - halfWidProj;
    const southClear = hw - tRel - halfWidProj;
    const portClearanceM = cosRel >= 0 ? northClear : southClear;
    const stbdClearanceM = cosRel >= 0 ? southClear : northClear;

    const fwdDirS = ch.direction === 'downbound' ? 1 : -1;
    const halfLenProj = 0.5 * pose.L * Math.abs(cosRel) + 0.5 * pose.B * Math.abs(sinRel);
    const sBow = s + fwdDirS * halfLenProj;
    const sStern = s - fwdDirS * halfLenProj;
    const stopLimit = hs - ch.spec.stopMarginM;
    const fwdStopMarginM = fwdDirS === 1 ? stopLimit - sBow : sBow - -stopLimit;
    const aftStopMarginM = fwdDirS === 1 ? sStern - -stopLimit : stopLimit - sStern;

    const insideChamber = Math.abs(s) < hs && Math.abs(tRel) < hw + 1.0;
    const insideStopBox = fit.fits && insideChamber && fwdStopMarginM >= 0 && aftStopMarginM >= 0;
    const speed = Math.hypot(primary.u, primary.v);

    const canMoor =
      !ch.moored &&
      insideStopBox &&
      speed < 0.45 &&
      (ch.phase === 'ready_enter' || ch.phase === 'opening_entry');
    const canCastOff = ch.moored && (ch.phase === 'ready_exit' || ch.phase === 'ready_enter');

    return {
      lockId: ch.spec.id,
      fits: fit.fits,
      fitReason: fit.reason,
      sCenterM: s,
      tOffsetM: tRel,
      portClearanceM,
      stbdClearanceM,
      fwdStopMarginM,
      aftStopMarginM,
      insideChamber,
      insideStopBox,
      canMoor,
      canCastOff,
      approachSpeedMs: speed,
      wallContact: this.lastWallContact,
      gateStrike: this.lastGateStrike,
      distToLockM: Math.hypot(s, tRel),
    };
  }

  private updateMooringLineEndpoints(
    ch: ChamberRuntime,
    pose: LockVesselPose,
    vessels: readonly LockVesselPose[],
  ): void {
    const primary = vessels[0] ?? pose;
    if (!ch.moored) {
      this.cachedMooringLines = [];
      return;
    }

    const hw = ch.spec.widthM / 2;
    const bollardY = SOO_UPPER_POOL_M + 2.2;
    const deckY = ch.waterElevationM + 5.5;
    const sinP = Math.sin(primary.psi);
    const cosP = Math.cos(primary.psi);
    const [sShip] = worldToLock(primary.east, primary.north);

    // 4 mooring lines: bow port/stbd, stern port/stbd angled to wall bollards
    const pts: readonly [xFrac: number, yFrac: number, sOff: number, tSide: -1 | 1][] = [
      [0.42, -0.44, 18, -1],
      [0.42, 0.44, 18, 1],
      [-0.42, -0.44, -18, -1],
      [-0.42, 0.44, -18, 1],
    ];

    const lines: [number, number, number, number, number, number][] = [];
    for (const [xf, yf, sOff, tSide] of pts) {
      const px = xf * primary.L;
      const py = yf * primary.B;
      const se = primary.east + px * sinP + py * cosP;
      const sn = primary.north + px * cosP - py * sinP;
      const bolS = clamp(sShip + xf * primary.L + sOff, -ch.spec.lengthM / 2 + 4, ch.spec.lengthM / 2 - 4);
      const bolT = ch.spec.tCenterM + tSide * (hw + 1.4);
      const [be, bn] = lockToWorld(bolS, bolT);
      lines.push([se, sn, deckY, be, bn, bollardY]);
    }
    this.cachedMooringLines = lines;
  }

  private signalsFor(ch: ChamberRuntime): [LockSignal, LockSignal] {
    const down = ch.direction === 'downbound';
    if (ch.phase === 'idle' || ch.phase === 'closing_entry' || ch.phase === 'transferring') {
      return ['red', 'red'];
    }
    if (ch.phase === 'equalizing_entry' || ch.phase === 'opening_entry') {
      return down ? ['amber', 'red'] : ['red', 'amber'];
    }
    if (ch.phase === 'ready_enter') {
      return down ? ['green', 'red'] : ['red', 'green'];
    }
    if (ch.phase === 'opening_exit') {
      return down ? ['red', 'amber'] : ['amber', 'red'];
    }
    // ready_exit
    return down ? ['red', 'green'] : ['green', 'red'];
  }

  /** Restore saved lock chamber elevations, gates, phase progress, and mooring lines. */
  restoreState(saved: SavedLockComplexState, vessels: readonly LockVesselPose[]): void {
    this.activeLockId = saved.activeLockId;
    const primary = vessels[0];
    for (const sc of saved.chambers) {
      const ch = this.chambers[sc.id];
      if (!ch) continue;
      ch.phase = sc.phase;
      ch.direction = sc.direction;
      ch.waterElevationM = clamp(sc.waterElevationM, SOO_LOWER_POOL_M, SOO_UPPER_POOL_M);
      ch.westGateOpen = clamp(sc.westGateOpen, 0, 1);
      ch.eastGateOpen = clamp(sc.eastGateOpen, 0, 1);

      const prog = clamp(sc.progress, 0, 1);
      let dur = 0;
      let startWaterM = ch.waterElevationM;
      let targetWaterM = ch.waterElevationM;
      if (sc.phase === 'transferring') {
        dur = SOO_TRANSFER_DURATION_S;
        startWaterM = sc.direction === 'downbound' ? SOO_UPPER_POOL_M : SOO_LOWER_POOL_M;
        targetWaterM = sc.direction === 'downbound' ? SOO_LOWER_POOL_M : SOO_UPPER_POOL_M;
      } else if (sc.phase === 'equalizing_entry') {
        dur = SOO_EMPTY_EQUALIZE_S;
        targetWaterM = sc.direction === 'downbound' ? SOO_UPPER_POOL_M : SOO_LOWER_POOL_M;
        const sVal = sm(prog);
        startWaterM =
          sVal < 0.98
            ? clamp((ch.waterElevationM - targetWaterM * sVal) / (1 - sVal), SOO_LOWER_POOL_M, SOO_UPPER_POOL_M)
            : ch.waterElevationM;
      } else if (sc.phase === 'opening_entry' || sc.phase === 'closing_entry' || sc.phase === 'opening_exit') {
        dur = SOO_GATE_DURATION_S;
      }

      ch.phaseDurationS = dur;
      ch.phaseElapsedS = prog * dur;
      ch.startWaterM = startWaterM;
      ch.targetWaterM = targetWaterM;
      ch.transferElapsedS = sc.phase === 'transferring' ? ch.phaseElapsedS : 0;

      if (sc.moored && primary) {
        ch.moored = true;
        ch.moorVesselId = primary.id;
        [ch.moorAnchorS, ch.moorAnchorT] = worldToLock(primary.east, primary.north);
        ch.moorAnchorPsi = primary.psi;
      } else {
        ch.moored = false;
        ch.moorVesselId = null;
      }
    }

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWalls(this.chambers)];
    const pose = this.combinedUnitPose(vessels);
    if (pose) {
      const activeCh = this.chambers[this.activeLockId];
      this.lastClearance = this.computeClearance(activeCh, pose, vessels);
      this.updateMooringLineEndpoints(activeCh, pose, vessels);
    } else {
      this.lastClearance = null;
      this.cachedMooringLines = [];
    }
  }

  snapshot(vessels: readonly LockVesselPose[]): LockComplexSnapshot {
    const pose = this.combinedUnitPose(vessels);
    this.lastClearance = pose ? this.computeClearance(this.chambers[this.activeLockId], pose, vessels) : null;

    const locks: LockChamberSnapshot[] = LOCK_IDS.map((id) => {
      const ch = this.chambers[id];
      const [westSignal, eastSignal] = this.signalsFor(ch);
      const progress = ch.phaseDurationS > 0 ? clamp(ch.phaseElapsedS / ch.phaseDurationS, 0, 1) : 0;
      const remainingS = ch.phaseDurationS > 0 ? Math.max(ch.phaseDurationS - ch.phaseElapsedS, 0) : 0;
      return {
        id,
        name: ch.spec.name,
        lengthM: ch.spec.lengthM,
        widthM: ch.spec.widthM,
        sillDepthM: ch.spec.sillDepthM,
        tCenterM: ch.spec.tCenterM,
        phase: ch.phase,
        direction: ch.direction,
        waterElevationM: ch.waterElevationM,
        westGateOpen: ch.westGateOpen,
        eastGateOpen: ch.eastGateOpen,
        westSignal,
        eastSignal,
        progress,
        remainingS,
        moored: ch.moored,
      };
    });

    return {
      originHeadingDeg: SOO_HEADING_DEG,
      upperPoolM: SOO_UPPER_POOL_M,
      lowerPoolM: SOO_LOWER_POOL_M,
      transferDurationS: SOO_TRANSFER_DURATION_S,
      activeLockId: this.activeLockId,
      locks,
      clearance: this.lastClearance,
      mooringLines: this.cachedMooringLines,
    };
  }
}
