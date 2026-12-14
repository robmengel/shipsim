// Interactive lock complex state machine, water-surface elevation solver, mooring lines,
// clearance telemetry, and snapshots (supports Soo Locks and Chicago Harbor Lock).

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
  buildDynamicGateWallsForConfig,
  type LockChamberSpec,
  type LockComplexConfig,
  lockToWorldWithFrame,
  SOO_LOCK_CONFIG,
  type WallSegment,
  worldToLockWithFrame,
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
  ownerActorId: string | null;
  mooredActorId: string | null;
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
  private readonly chambers: Partial<Record<LockId, ChamberRuntime>> = {};
  private readonly actorActiveLock = new Map<string, LockId>();
  private activeLockId: LockId;
  private lastClearance: LockClearanceSnapshot | null = null;
  private readonly wallContactVessels = new Set<string>();
  private readonly gateStrikeVessels = new Set<string>();
  private cachedMooringLines: [number, number, number, number, number, number][] = [];

  constructor(readonly config: LockComplexConfig = SOO_LOCK_CONFIG) {
    this.staticWalls = config.buildStaticWalls();
    this.activeLockId = config.defaultLockId;
    for (const id of config.lockIds) {
      const spec = config.specs[id];
      if (spec) this.chambers[id] = this.makeChamber(spec);
    }
    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];
  }

  private worldToLock(east: number, north: number): [number, number] {
    return worldToLockWithFrame(east, north, this.config);
  }

  private lockToWorld(s: number, t: number): [number, number] {
    return lockToWorldWithFrame(s, t, this.config);
  }

  private makeChamber(spec: LockChamberSpec): ChamberRuntime {
    const initElev = this.config.complexId === 'soo' ? this.config.westPoolM : this.config.eastPoolM;
    return {
      spec,
      phase: 'idle',
      direction: 'downbound',
      waterElevationM: initElev,
      startWaterM: initElev,
      targetWaterM: initElev,
      westGateOpen: 0,
      eastGateOpen: 0,
      phaseElapsedS: 0,
      phaseDurationS: 0,
      moored: false,
      moorVesselId: null,
      ownerActorId: null,
      mooredActorId: null,
      moorAnchorS: 0,
      moorAnchorT: spec.tCenterM,
      moorAnchorPsi: (this.config.headingDeg * Math.PI) / 180,
      transferElapsedS: 0,
    };
  }

  getActiveWalls(): readonly WallSegment[] {
    return this.activeWalls;
  }

  getActiveLockId(actorId = 'player'): LockId {
    return this.actorActiveLock.get(actorId) ?? this.activeLockId;
  }

  isVesselMoored(vesselId: string): boolean {
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (ch && ch.moored && ch.moorVesselId === vesselId) return true;
    }
    return false;
  }

  /** Local water surface elevation (m above datum), sill depth, and wave sheltering. */
  queryWater(
    east: number,
    north: number,
    fallbackDepthM: number | null,
    waterLevelM: number,
  ): LockWaterSample {
    const [s, t] = this.worldToLock(east, north);
    const minPoolM = Math.min(this.config.westPoolM, this.config.eastPoolM);

    // Check inside any lock chamber first
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch) continue;
      const hs = ch.spec.lengthM / 2;
      const ht = ch.spec.widthM / 2;
      if (Math.abs(s) <= hs + 1.0 && Math.abs(t - ch.spec.tCenterM) <= ht + 2.0) {
        return {
          surfaceY: ch.waterElevationM,
          waterDepthM: ch.spec.sillDepthM + waterLevelM + (ch.waterElevationM - minPoolM),
          waveAtten: 0,
          inLockId: id,
          lockWidthM: ch.spec.widthM,
        };
      }
    }

    const poolSurface = this.config.queryPoolSurfaceY(s, t);
    const approach = this.config.queryApproachWater?.(s, t, fallbackDepthM, waterLevelM, poolSurface);
    if (approach) {
      return {
        surfaceY: poolSurface,
        waterDepthM: approach.waterDepthM,
        waveAtten: approach.waveAtten,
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

  /** Auto-prepare lock gate & pool when spawning near the lock; leave standby if distant or oversized. */
  autoPrepareForSpawn(east: number, north: number, lengthM: number, beamM: number, actorId = 'player'): void {
    const [s, t] = this.worldToLock(east, north);
    if (this.config.complexId === 'chicago') {
      const id = this.config.defaultLockId;
      this.activeLockId = id;
      this.actorActiveLock.set(actorId, id);
      const ch = this.chambers[id]!;
      const nearLock = Math.hypot(s, t) <= this.config.hudRevealDistM;
      const fits = this.vesselFits(id, lengthM, beamM).fits;
      ch.moored = false;
      ch.moorVesselId = null;
      ch.mooredActorId = null;
      ch.phaseElapsedS = 0;
      ch.phaseDurationS = 0;
      if (!nearLock || !fits) {
        ch.phase = 'idle';
        ch.ownerActorId = null;
        ch.direction = s <= 25 ? 'downbound' : 'upbound';
        ch.waterElevationM = this.config.eastPoolM;
        ch.startWaterM = ch.waterElevationM;
        ch.targetWaterM = ch.waterElevationM;
        ch.westGateOpen = 0;
        ch.eastGateOpen = 0;
      } else {
        const dir: LockDirection = s <= 25 ? 'downbound' : 'upbound';
        ch.direction = dir;
        ch.ownerActorId = actorId;
        ch.phase = 'ready_enter';
        ch.waterElevationM = dir === 'downbound' ? this.config.westPoolM : this.config.eastPoolM;
        ch.startWaterM = ch.waterElevationM;
        ch.targetWaterM = ch.waterElevationM;
        ch.westGateOpen = dir === 'downbound' ? 1 : 0;
        ch.eastGateOpen = dir === 'upbound' ? 1 : 0;
      }
      this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];
      return;
    }

    const fitsPoe = this.vesselFits('poe', lengthM, beamM).fits;
    this.activeLockId = fitsPoe || !this.vesselFits('macarthur', lengthM, beamM).fits ? 'poe' : 'macarthur';
    this.actorActiveLock.set(actorId, this.activeLockId);
    const dir: LockDirection = s <= 25 ? 'downbound' : 'upbound';
    const ch = this.chambers[this.activeLockId]!;
    ch.direction = dir;
    ch.moored = false;
    ch.moorVesselId = null;
    ch.mooredActorId = null;
    ch.ownerActorId = actorId;
    ch.phase = 'ready_enter';
    ch.phaseElapsedS = 0;
    ch.phaseDurationS = 0;
    ch.waterElevationM = dir === 'downbound' ? this.config.westPoolM : this.config.eastPoolM;
    ch.startWaterM = ch.waterElevationM;
    ch.targetWaterM = ch.waterElevationM;
    ch.westGateOpen = dir === 'downbound' ? 1 : 0;
    ch.eastGateOpen = dir === 'upbound' ? 1 : 0;

    const otherId: LockId = this.activeLockId === 'poe' ? 'macarthur' : 'poe';
    const other = this.chambers[otherId];
    if (other) {
      other.phase = 'idle';
      other.moored = false;
      other.moorVesselId = null;
      other.mooredActorId = null;
      other.ownerActorId = null;
      other.westGateOpen = 0;
      other.eastGateOpen = 0;
      other.waterElevationM = this.config.westPoolM;
    }

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];
  }

  vesselFits(lockId: LockId, lengthM: number, beamM: number): { fits: boolean; reason?: string } {
    const spec = this.config.specs[lockId];
    if (!spec) return { fits: false, reason: 'Unknown lock chamber' };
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

  selectLock(lockId: LockId, vessels?: readonly LockVesselPose[], actorId = 'player'): void {
    const ch = this.chambers[lockId];
    if (!ch) return;
    this.actorActiveLock.set(actorId, lockId);
    if (actorId === 'player') {
      this.activeLockId = lockId;
    }
    for (const id of this.config.lockIds) {
      if (id === lockId) continue;
      const other = this.chambers[id];
      if (other && !other.moored && (other.ownerActorId === null || other.ownerActorId === actorId)) {
        other.phase = 'idle';
        other.ownerActorId = null;
        other.phaseElapsedS = 0;
        other.phaseDurationS = 0;
      }
    }
    if (vessels && vessels.length > 0) {
      if (ch.phase === 'idle') {
        const primary = vessels[0]!;
        const fit = this.vesselFits(lockId, primary.L, primary.B);
        if (fit.fits) this.requestLock(lockId, primary.east, primary.north, primary.L, primary.B, primary.psi, actorId);
      }
    }
  }

  requestLock(
    lockId: LockId,
    east: number,
    north: number,
    lengthM: number,
    beamM: number,
    psi?: number,
    actorId = 'player',
  ): boolean {
    const ch = this.chambers[lockId];
    if (!ch) return false;
    if (ch.ownerActorId !== null && ch.ownerActorId !== actorId && ch.phase !== 'idle') return false;
    if (!this.vesselFits(lockId, lengthM, beamM).fits) return false;
    if (ch.moored || ch.phase === 'closing_entry' || ch.phase === 'transferring' || ch.phase === 'opening_exit') {
      return false;
    }

    this.actorActiveLock.set(actorId, lockId);
    if (actorId === 'player') {
      this.activeLockId = lockId;
    }
    ch.ownerActorId = actorId;

    const [s] = this.worldToLock(east, north);
    const axRad = (this.config.headingDeg * Math.PI) / 180;
    const dir: LockDirection =
      Math.abs(s) <= ch.spec.lengthM / 2 + 15 && psi !== undefined
        ? Math.cos(psi - axRad) >= 0
          ? 'downbound'
          : 'upbound'
        : s <= 0
          ? 'downbound'
          : 'upbound';
    const targetWater = dir === 'downbound' ? this.config.westPoolM : this.config.eastPoolM;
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
        ch.phaseElapsedS = entryOpen * this.config.gateDurationS;
        ch.phaseDurationS = this.config.gateDurationS;
      }
    } else {
      ch.phase = 'equalizing_entry';
      ch.phaseElapsedS = 0;
      ch.phaseDurationS = this.config.emptyEqualizeS;
    }
    return true;
  }

  toggleMoor(vessels: readonly LockVesselPose[], actorId = 'player'): boolean {
    const ch = this.chambers[this.getActiveLockId(actorId)];
    if (!ch) return false;
    const unitPose = this.combinedUnitPose(vessels);
    if (!unitPose) return false;

    if (ch.moored) {
      if (ch.mooredActorId !== null && ch.mooredActorId !== actorId) return false;
      if (ch.phase === 'closing_entry' || ch.phase === 'transferring' || ch.phase === 'opening_exit') {
        return false; // Hold lines tight while chamber is in motion!
      }
      ch.moored = false;
      ch.moorVesselId = null;
      ch.mooredActorId = null;
      return true;
    }

    const clr = this.computeClearance(ch, unitPose, vessels, actorId);
    if (!clr.canMoor) return false;

    const primary = vessels[0]!;
    const [s, t] = this.worldToLock(primary.east, primary.north);
    const maxOffset = Math.max(ch.spec.widthM / 2 - primary.B / 2 - 0.15, 0);
    const clampedT = ch.spec.tCenterM + clamp(t - ch.spec.tCenterM, -maxOffset, maxOffset);

    ch.moored = true;
    ch.moorVesselId = primary.id;
    ch.mooredActorId = actorId;
    ch.ownerActorId = actorId;
    ch.moorAnchorS = s;
    ch.moorAnchorT = clampedT;
    ch.moorAnchorPsi = primary.psi;
    ch.transferElapsedS = 0;
    for (const v of vessels) v.setThrottle?.(0);

    ch.phase = 'closing_entry';
    ch.phaseElapsedS = 0;
    ch.phaseDurationS = this.config.gateDurationS;
    ch.startWaterM = ch.waterElevationM;
    ch.targetWaterM = ch.direction === 'downbound' ? this.config.eastPoolM : this.config.westPoolM;
    return true;
  }

  /** Releases lock reservations and moorings held by a disconnecting or despawned actor. */
  releaseActor(actorId: string): void {
    this.actorActiveLock.delete(actorId);
    let touched = false;
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch) continue;
      if (ch.mooredActorId === actorId || ch.ownerActorId === actorId) {
        ch.moored = false;
        ch.moorVesselId = null;
        ch.mooredActorId = null;
        ch.ownerActorId = null;
        if (ch.phase !== 'idle') {
          ch.phase = 'idle';
          ch.phaseElapsedS = 0;
          ch.phaseDurationS = 0;
          ch.westGateOpen = 0;
          ch.eastGateOpen = 0;
        }
        touched = true;
      }
    }
    if (touched) {
      this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];
    }
  }

  private isGateSillOccupied(ch: ChamberRuntime, sGate: number, allPoses: readonly LockVesselPose[]): boolean {
    for (const v of allPoses) {
      if (v.id === ch.moorVesselId) continue;
      const [vs, vt] = this.worldToLock(v.east, v.north);
      if (Math.abs(vs - sGate) < v.L * 0.5 + 6 && Math.abs(vt - ch.spec.tCenterM) < ch.spec.widthM * 0.5 + 2) {
        return true;
      }
    }
    return false;
  }

  /** Advance gates, water-level transfers, signals, auto-reset, and wall geometry. */
  step(
    dt: number,
    vesselsOrGroups: readonly LockVesselPose[] | ReadonlyMap<string, readonly LockVesselPose[]>,
  ): void {
    this.wallContactVessels.clear();
    this.gateStrikeVessels.clear();
    const poseGroups: ReadonlyMap<string, readonly LockVesselPose[]> = Array.isArray(vesselsOrGroups)
      ? new Map([['player', vesselsOrGroups]])
      : (vesselsOrGroups as ReadonlyMap<string, readonly LockVesselPose[]>);
    const allPoses: LockVesselPose[] = [];
    for (const grp of poseGroups.values()) {
      for (const v of grp) allPoses.push(v);
    }
    const gateDur = this.config.gateDurationS;
    const transferDur = this.config.transferDurationS;

    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch) continue;
      const down = ch.direction === 'downbound';
      ch.phaseElapsedS += dt;

      switch (ch.phase) {
        case 'idle': {
          ch.westGateOpen = clamp(ch.westGateOpen - dt / gateDur, 0, 1);
          ch.eastGateOpen = clamp(ch.eastGateOpen - dt / gateDur, 0, 1);
          break;
        }
        case 'equalizing_entry': {
          // Ensure both gates close before pre-equalizing
          ch.westGateOpen = clamp(ch.westGateOpen - dt / gateDur, 0, 1);
          ch.eastGateOpen = clamp(ch.eastGateOpen - dt / gateDur, 0, 1);
          const p = clamp(ch.phaseElapsedS / Math.max(ch.phaseDurationS, 0.1), 0, 1);
          ch.waterElevationM = ch.startWaterM + (ch.targetWaterM - ch.startWaterM) * sm(p);
          if (p >= 1) {
            ch.waterElevationM = ch.targetWaterM;
            ch.phase = 'opening_entry';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = gateDur;
          }
          break;
        }
        case 'opening_entry': {
          const p = clamp(ch.phaseElapsedS / gateDur, 0, 1);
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
          const sGate = down ? -ch.spec.lengthM / 2 : ch.spec.lengthM / 2;
          if (this.isGateSillOccupied(ch, sGate, allPoses)) {
            ch.phaseElapsedS = Math.max(0, ch.phaseElapsedS - dt);
            break;
          }
          const p = clamp(ch.phaseElapsedS / gateDur, 0, 1);
          if (down) ch.westGateOpen = 1 - p;
          else ch.eastGateOpen = 1 - p;
          if (p >= 1) {
            ch.westGateOpen = 0;
            ch.eastGateOpen = 0;
            ch.phase = 'transferring';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = transferDur;
            ch.transferElapsedS = 0;
          }
          break;
        }
        case 'transferring': {
          ch.transferElapsedS += dt;
          const p = clamp(ch.phaseElapsedS / transferDur, 0, 1);
          ch.waterElevationM = ch.startWaterM + (ch.targetWaterM - ch.startWaterM) * sm(p);
          if (p >= 1) {
            ch.waterElevationM = ch.targetWaterM;
            ch.phase = 'opening_exit';
            ch.phaseElapsedS = 0;
            ch.phaseDurationS = gateDur;
          }
          break;
        }
        case 'opening_exit': {
          const p = clamp(ch.phaseElapsedS / gateDur, 0, 1);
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
          // Once the occupying ship sails cleanly out beyond the exit gate (and no other hull remains inside), close gates
          const ownerId = ch.ownerActorId ?? 'player';
          const ownerPoses = poseGroups.get(ownerId) ?? poseGroups.values().next().value ?? [];
          const pose = this.combinedUnitPose(ownerPoses);
          const hs = ch.spec.lengthM / 2;
          const hw = ch.spec.widthM / 2;
          const anyInside = allPoses.some((v) => {
            const [vs, vt] = this.worldToLock(v.east, v.north);
            return Math.abs(vs) <= hs + 2 && Math.abs(vt - ch.spec.tCenterM) <= hw + 1;
          });
          if (pose && !ch.moored && !anyInside) {
            const [s] = this.worldToLock(pose.east, pose.north);
            const cleared = down ? s > hs + pose.L / 2 + 25 : s < -(hs + pose.L / 2 + 25);
            if (cleared) {
              ch.phase = 'idle';
              ch.westGateOpen = 0;
              ch.eastGateOpen = 0;
              ch.ownerActorId = null;
            }
          }
          break;
        }
        default:
          break;
      }
    }

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];

    const activeCh = this.chambers[this.activeLockId];
    const primaryPoses = poseGroups.get('player') ?? allPoses;
    const pose = this.combinedUnitPose(primaryPoses);
    if (pose && activeCh) {
      this.lastClearance = this.computeClearance(activeCh, pose, primaryPoses, 'player');
    } else {
      this.lastClearance = null;
    }
    this.rebuildMooringLines(allPoses);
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
      this.config,
    );
    if (wall.wallContact) this.wallContactVessels.add(vessel.id);
    if (wall.gateStrike) this.gateStrikeVessels.add(vessel.id);

    let X = wall.X;
    let Y = wall.Y;
    let N = wall.N;

    // Mooring spring-damper holds moored ship smoothly centered at bollards while rising/lowering.
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch || !ch.moored || ch.moorVesselId !== vessel.id) continue;

      const surgeWave =
        ch.phase === 'transferring' ? Math.sin(ch.transferElapsedS * 0.45) * 0.14 : 0;
      const targetS = ch.moorAnchorS + surgeWave;
      const targetT = ch.moorAnchorT;
      const [vsCurrS, vsCurrT] = this.worldToLock(vessel.east, vessel.north);
      const errS = targetS - vsCurrS;
      const errT = targetT - vsCurrT;
      const errE = errS * this.config.axisE + errT * this.config.stbdE;
      const errN = errS * this.config.axisN + errT * this.config.stbdN;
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

    const inSpec = inLockId !== null ? this.config.specs[inLockId] : undefined;
    const pistonSurgeScale = inSpec
      ? computePistonDragMultiplier(
          vessel.B,
          Math.min(waterDepthM ?? 6.5, 8.5),
          inSpec.widthM,
          waterDepthM ?? inSpec.sillDepthM,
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
    const sP = this.worldToLock(primary.east, primary.north)[0];
    const sS = this.worldToLock(secondary.east, secondary.north)[0];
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
    actorId = 'player',
  ): LockClearanceSnapshot {
    const primary = vessels[0] ?? pose;
    const fit = this.vesselFits(ch.spec.id, pose.L, pose.B);
    const [s, t] = this.worldToLock(pose.east, pose.north);
    const hs = ch.spec.lengthM / 2;
    const hw = ch.spec.widthM / 2;
    const tRel = t - ch.spec.tCenterM;

    const axRad = (this.config.headingDeg * Math.PI) / 180;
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
      (!ch.ownerActorId || ch.ownerActorId === actorId) &&
      insideStopBox &&
      speed < 0.45 &&
      (ch.phase === 'ready_enter' || ch.phase === 'opening_entry');
    const canCastOff =
      ch.moored &&
      (!ch.mooredActorId || ch.mooredActorId === actorId) &&
      (ch.phase === 'ready_exit' || ch.phase === 'ready_enter');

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
      wallContact: vessels.some((v) => this.wallContactVessels.has(v.id)),
      gateStrike: vessels.some((v) => this.gateStrikeVessels.has(v.id)),
      distToLockM: Math.hypot(s, tRel),
    };
  }

  private rebuildMooringLines(allPoses: readonly LockVesselPose[]): void {
    const lines: [number, number, number, number, number, number][] = [];
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch || !ch.moored || !ch.moorVesselId) continue;
      const primary = allPoses.find((v) => v.id === ch.moorVesselId);
      if (!primary) continue;

      const hw = ch.spec.widthM / 2;
      const bollardY = this.config.bollardY;
      const deckY = ch.waterElevationM + clamp(primary.L * 0.035, 2.5, 5.5);
      const sinP = Math.sin(primary.psi);
      const cosP = Math.cos(primary.psi);
      const [sShip] = this.worldToLock(primary.east, primary.north);

      // 4 mooring lines: bow port/stbd, stern port/stbd angled to wall bollards
      const pts: readonly [xFrac: number, yFrac: number, sOff: number, tSide: -1 | 1][] = [
        [0.42, -0.44, 18, -1],
        [0.42, 0.44, 18, 1],
        [-0.42, -0.44, -18, -1],
        [-0.42, 0.44, -18, 1],
      ];

      for (const [xf, yf, sOff, tSide] of pts) {
        const px = xf * primary.L;
        const py = yf * primary.B;
        const se = primary.east + px * sinP + py * cosP;
        const sn = primary.north + px * cosP - py * sinP;
        const bolS = clamp(sShip + xf * primary.L + sOff, -ch.spec.lengthM / 2 + 4, ch.spec.lengthM / 2 - 4);
        const bolT = ch.spec.tCenterM + tSide * (hw + 1.4);
        const [be, bn] = this.lockToWorld(bolS, bolT);
        lines.push([se, sn, deckY, be, bn, bollardY]);
      }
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
    if (this.chambers[saved.activeLockId]) {
      this.activeLockId = saved.activeLockId;
    }
    const primary = vessels[0];
    const minPoolM = Math.min(this.config.westPoolM, this.config.eastPoolM);
    const maxPoolM = Math.max(this.config.westPoolM, this.config.eastPoolM);

    for (const sc of saved.chambers) {
      const ch = this.chambers[sc.id];
      if (!ch) continue;
      ch.phase = sc.phase;
      ch.direction = sc.direction;
      ch.waterElevationM = clamp(sc.waterElevationM, minPoolM, maxPoolM);
      ch.westGateOpen = clamp(sc.westGateOpen, 0, 1);
      ch.eastGateOpen = clamp(sc.eastGateOpen, 0, 1);

      const prog = clamp(sc.progress, 0, 1);
      let dur = 0;
      let startWaterM = ch.waterElevationM;
      let targetWaterM = ch.waterElevationM;
      if (sc.phase === 'transferring') {
        dur = this.config.transferDurationS;
        startWaterM = sc.direction === 'downbound' ? this.config.westPoolM : this.config.eastPoolM;
        targetWaterM = sc.direction === 'downbound' ? this.config.eastPoolM : this.config.westPoolM;
      } else if (sc.phase === 'equalizing_entry') {
        dur = this.config.emptyEqualizeS;
        targetWaterM = sc.direction === 'downbound' ? this.config.westPoolM : this.config.eastPoolM;
        const sVal = sm(prog);
        startWaterM =
          sVal < 0.98
            ? clamp((ch.waterElevationM - targetWaterM * sVal) / (1 - sVal), minPoolM, maxPoolM)
            : ch.waterElevationM;
      } else if (sc.phase === 'opening_entry' || sc.phase === 'closing_entry' || sc.phase === 'opening_exit') {
        dur = this.config.gateDurationS;
      }

      ch.phaseDurationS = dur;
      ch.phaseElapsedS = prog * dur;
      ch.startWaterM = startWaterM;
      ch.targetWaterM = targetWaterM;
      ch.transferElapsedS = sc.phase === 'transferring' ? ch.phaseElapsedS : 0;

      if (sc.moored && primary) {
        ch.moored = true;
        ch.moorVesselId = primary.id;
        ch.mooredActorId = 'player';
        ch.ownerActorId = 'player';
        [ch.moorAnchorS, ch.moorAnchorT] = this.worldToLock(primary.east, primary.north);
        ch.moorAnchorPsi = primary.psi;
      } else {
        ch.moored = false;
        ch.moorVesselId = null;
        ch.mooredActorId = null;
        ch.ownerActorId = sc.phase !== 'idle' ? 'player' : null;
      }
    }

    this.activeWalls = [...this.staticWalls, ...buildDynamicGateWallsForConfig(this.config, this.chambers)];
    const pose = this.combinedUnitPose(vessels);
    const activeCh = this.chambers[this.activeLockId];
    this.lastClearance = pose && activeCh ? this.computeClearance(activeCh, pose, vessels, 'player') : null;
    this.rebuildMooringLines(vessels);
  }

  snapshotForActor(actorId: string, vessels: readonly LockVesselPose[]): LockComplexSnapshot {
    const activeId = this.getActiveLockId(actorId);
    const pose = this.combinedUnitPose(vessels);
    const activeCh = this.chambers[activeId];
    const clearance = pose && activeCh ? this.computeClearance(activeCh, pose, vessels, actorId) : null;
    if (actorId === 'player') {
      this.lastClearance = clearance;
    }

    const locks: LockChamberSnapshot[] = [];
    for (const id of this.config.lockIds) {
      const ch = this.chambers[id];
      if (!ch) continue;
      const [westSignal, eastSignal] = this.signalsFor(ch);
      const progress = ch.phaseDurationS > 0 ? clamp(ch.phaseElapsedS / ch.phaseDurationS, 0, 1) : 0;
      const remainingS = ch.phaseDurationS > 0 ? Math.max(ch.phaseDurationS - ch.phaseElapsedS, 0) : 0;
      locks.push({
        id,
        name: ch.spec.name,
        lengthM: ch.spec.lengthM,
        widthM: ch.spec.widthM,
        sillDepthM: ch.spec.sillDepthM,
        tCenterM: ch.spec.tCenterM,
        stopMarginM: ch.spec.stopMarginM,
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
      });
    }

    return {
      complexId: this.config.complexId,
      title: this.config.title,
      irlNote: this.config.irlNote,
      originEast: this.config.originEast,
      originNorth: this.config.originNorth,
      originHeadingDeg: this.config.headingDeg,
      westPoolM: this.config.westPoolM,
      eastPoolM: this.config.eastPoolM,
      upperPoolM: Math.max(this.config.westPoolM, this.config.eastPoolM),
      lowerPoolM: Math.min(this.config.westPoolM, this.config.eastPoolM),
      posDirLabel: this.config.posDirLabel,
      negDirLabel: this.config.negDirLabel,
      hudRevealDistM: this.config.hudRevealDistM,
      transferDurationS: this.config.transferDurationS,
      activeLockId: activeId,
      locks,
      clearance,
      mooringLines: this.cachedMooringLines,
    };
  }

  snapshot(vessels: readonly LockVesselPose[]): LockComplexSnapshot {
    return this.snapshotForActor('player', vessels);
  }
}
