// Pure headless 60 Hz deterministic Captain's Challenge evaluator and scripted traffic runner.

import type { SimEvent } from '../../shared/events';
import type { NpcFleetEntry } from '../../shared/messages';
import type { WorldSnapshot } from '../../shared/types';
import { DEG, KNOT, msToKn, radToDeg } from '../../shared/units';
import { clamp, wrapPi } from '../core/math';
import type { World } from '../World';
import { buildChallengeReportCard } from './ChallengeScoring';
import type {
  ChallengeGateVisualSpec,
  ChallengeObjective,
  ChallengeReportCard,
  ChallengeSnapshot,
  ChallengeSpec,
} from './ChallengeTypes';

interface ScriptedTrafficRuntime {
  vesselId: string;
  waypoints: [number, number][];
  waypointIdx: number;
  targetSpeedMs: number;
  maxRudderRad: number;
}

export class ChallengeEvaluator {
  status: 'running' | 'passed' | 'failed' = 'running';
  failReason?: string;
  stageIndex = 0;

  private prevPlayerE: number | null = null;
  private prevPlayerN: number | null = null;
  private stageHoldS = 0;
  private stormSimS = 0;
  private groundedS = 0;
  private disconnectedS = 0;

  private minHullIntegrity = 100;
  private peakStressRatio = 0;
  private hadGrounding = false;
  private hadWallScrape = false;
  private touchSpeedKn: number | null = null;
  private headingErrDeg: number | null = null;
  private mooringLinesParted = false;
  private gateOffsetsNorm: number[] = [];
  private reportCard?: ChallengeReportCard;

  private readonly scripted: ScriptedTrafficRuntime[] = [];

  constructor(
    readonly spec: ChallengeSpec,
    readonly world: World,
  ) {}

  spawnScriptedTraffic(fleet: readonly NpcFleetEntry[]): void {
    const entries = this.spec.scriptedTraffic ?? [];
    for (let i = 0; i < entries.length; i++) {
      const npcSpec = entries[i]!;
      const fleetEntry =
        fleet.find((f) => f.choiceId === npcSpec.defId) ??
        fleet.find((f) => f.vessel?.id === npcSpec.defId);
      if (!fleetEntry?.vessel) continue;

      const id = `npc:chal-${i}-${npcSpec.id}`;
      const v = this.world.spawnNpcVessel(id, fleetEntry.vessel, {
        lat: npcSpec.spawn.lat,
        lon: npcSpec.spawn.lon,
        headingDeg: npcSpec.spawn.headingDeg,
        speedKn: npcSpec.spawn.speedKn,
      });
      const throttle = clamp(npcSpec.spawn.speedKn / 16, 0.25, 0.85);
      v.setInput({ throttle, rudder: 0, thruster: 0 });
      v.act.rpm = v.def.driveUnits.map((d) => throttle * d.propeller.maxRpm);

      const waypoints: [number, number][] = (npcSpec.waypoints ?? []).map((w) => this.world.geo.toLocal(w));
      this.scripted.push({
        vesselId: id,
        waypoints,
        waypointIdx: 0,
        targetSpeedMs: npcSpec.spawn.speedKn * KNOT,
        maxRudderRad: Math.max(...v.def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
      });
    }
  }

  private stepScriptedTraffic(): void {
    for (const npc of this.scripted) {
      const v = this.world.vessels.get(npc.vesselId);
      if (!v || v.damage.isSunk || v.damage.isBroken) continue;
      let rudder = 0;
      if (npc.waypoints.length > 0) {
        const wp = npc.waypoints[npc.waypointIdx]!;
        const dE = wp[0] - v.state.east;
        const dN = wp[1] - v.state.north;
        if (Math.hypot(dE, dN) < 160 && npc.waypointIdx < npc.waypoints.length - 1) {
          npc.waypointIdx += 1;
        }
        const target = npc.waypoints[npc.waypointIdx]!;
        const desiredHeading = Math.atan2(target[0] - v.state.east, target[1] - v.state.north);
        const headingErr = wrapPi(desiredHeading - v.state.psi);
        rudder = clamp(headingErr * 1.4 - v.state.r * 2.2, -npc.maxRudderRad, npc.maxRudderRad);
      }
      const speedErr = npc.targetSpeedMs - v.state.u;
      const throttle = clamp(npc.targetSpeedMs / (16 * KNOT) + speedErr * 0.12, 0.15, 0.9);
      v.setInput({ throttle, rudder, thruster: 0 });
    }
  }

  onSimEvent(ev: SimEvent): void {
    if (ev.actorId !== 'player') return;
    if (ev.type === 'berth_moored') {
      this.touchSpeedKn =
        this.touchSpeedKn === null ? ev.touchSpeedKn : Math.min(this.touchSpeedKn, ev.touchSpeedKn);
      this.headingErrDeg = ev.headingErrDeg;
      if (ev.hullScraped) this.hadWallScrape = true;
      if (
        this.spec.failConditions.maxTouchSpeedKn !== undefined &&
        ev.touchSpeedKn > this.spec.failConditions.maxTouchSpeedKn
      ) {
        this.failRun(`Hard berth impact (${ev.touchSpeedKn.toFixed(2)} kn > ${this.spec.failConditions.maxTouchSpeedKn.toFixed(2)} kn)`);
      }
    } else if (ev.type === 'berth_lines_parted') {
      this.mooringLinesParted = true;
      this.peakStressRatio = Math.max(this.peakStressRatio, ev.peakLoadRatio);
    }
  }

  private getPrimaryVessel() {
    const unit = this.world.units.get('player');
    return unit ? { primary: unit.tug, target: unit.barge, unit } : { primary: this.world.vessels.get('player'), target: this.world.vessels.get('player'), unit: undefined };
  }

  step(dt: number, preSnapshot?: WorldSnapshot): void {
    if (this.status !== 'running') return;
    this.stepScriptedTraffic();

    const { primary, target, unit } = this.getPrimaryVessel();
    if (!primary || !target) return;

    const snap = preSnapshot ?? this.world.snapshot(1, false);
    const playerSnap = snap.vessels.find((v) => v.id === 'player');
    if (!playerSnap) return;

    const curHull = Math.min(primary.damage.hullIntegrity, target.damage.hullIntegrity);
    this.minHullIntegrity = Math.min(this.minHullIntegrity, curHull);
    this.peakStressRatio = Math.max(
      this.peakStressRatio,
      primary.damage.girderStress,
      target.damage.girderStress,
      unit ? unit.coupling.loadRatio : 0,
      snap.harbor?.clearance?.maxLineLoadRatio ?? 0,
    );

    const isGrounded = primary.damage.isGrounded || target.damage.isGrounded;
    if (isGrounded) {
      this.hadGrounding = true;
      this.groundedS += dt;
    }
    if (snap.locks?.clearance?.wallContact) {
      this.hadWallScrape = true;
    }

    // Check fail conditions
    const fc = this.spec.failConditions;
    if (this.world.time >= fc.maxTimeS) {
      this.failRun(`Time limit exceeded (${fc.maxTimeS} s)`);
      return;
    }
    if ((fc.onBreakupOrSink ?? true) && (primary.damage.isBroken || primary.damage.isSunk || target.damage.isBroken || target.damage.isSunk)) {
      this.failRun(primary.damage.isSunk || target.damage.isSunk ? 'Vessel foundered' : 'Hull structural failure');
      return;
    }
    if (curHull < fc.minHullIntegrity) {
      this.failRun(`Hull integrity dropped below ${fc.minHullIntegrity}%`);
      return;
    }
    const maxGnd = fc.maxGroundedS ?? (fc.onGrounding ? 0.5 : Infinity);
    if (this.groundedS > maxGnd) {
      this.failRun('Vessel ran aground');
      return;
    }
    if (fc.onCouplingPart && unit) {
      if (unit.coupling.status === 'parted') {
        this.failRun('Hawser / coupling parted under load');
        return;
      }
      if (fc.maxDisconnectedS !== undefined && unit.coupling.status === 'disconnected') {
        this.disconnectedS += dt;
        if (this.disconnectedS > fc.maxDisconnectedS) {
          this.failRun('Barge left disconnected too long');
          return;
        }
      }
    }
    if (fc.onMooringLinePart && this.mooringLinesParted) {
      this.failRun('Mooring lines parted alongside quay');
      return;
    }
    if (fc.onLockGateStrike && snap.locks?.clearance?.gateStrike) {
      this.failRun('Struck lock gate leaf');
      return;
    }

    // Track current stage objective
    const obj = this.spec.objectives[this.stageIndex];
    if (!obj) {
      this.passRun();
      return;
    }

    const pE = primary.state.east;
    const pN = primary.state.north;

    if (obj.kind === 'waypoint_gate') {
      if (this.checkGateCrossed(pE, pN, obj, msToKn(playerSnap.sog))) {
        this.advanceStage();
      }
    } else if (obj.kind === 'storm_haven') {
      if (this.world.env.preset.hsM >= 2.0 || snap.hsM >= 2.0) {
        this.stormSimS += dt;
      }
      if (
        this.stormSimS >= obj.minSimTimeS &&
        this.checkGateCrossed(pE, pN, obj.havenGate, msToKn(playerSnap.sog))
      ) {
        this.advanceStage();
      }
    } else if (obj.kind === 'berth_moor') {
      const clr = snap.harbor?.clearance;
      const mooredHere = Boolean(clr && clr.berthId === obj.berthId && clr.isMoored);
      if (mooredHere && Math.abs(primary.input.throttle) <= 0.05) {
        this.stageHoldS += dt;
        if (this.stageHoldS >= obj.holdSeconds) {
          if (this.touchSpeedKn !== null && this.touchSpeedKn > obj.maxTouchKn) {
            this.failRun(`Landing too fast (${this.touchSpeedKn.toFixed(2)} kn > ${obj.maxTouchKn.toFixed(2)} kn)`);
            return;
          }
          if (obj.maxHeadingErrDeg !== undefined && this.headingErrDeg !== null && Math.abs(this.headingErrDeg) > obj.maxHeadingErrDeg) {
            this.failRun(`Heading misalignment at berth (${Math.abs(this.headingErrDeg).toFixed(1)}°)`);
            return;
          }
          this.advanceStage();
        }
      } else {
        this.stageHoldS = 0;
      }
    } else if (obj.kind === 'lock_moor') {
      const ch = snap.locks?.locks.find((l) => l.id === obj.lockId);
      const clr = snap.locks?.clearance;
      if (ch && ch.moored && (!clr || clr.lockId === obj.lockId)) {
        this.stageHoldS += dt;
        if (this.stageHoldS >= obj.holdSeconds) {
          this.touchSpeedKn = this.touchSpeedKn ?? +(msToKn(clr?.approachSpeedMs ?? 0)).toFixed(2);
          this.advanceStage();
        }
      } else {
        this.stageHoldS = 0;
      }
    } else if (obj.kind === 'hawser_deliver') {
      const [tE, tN] = this.world.geo.toLocal(obj.target);
      const bDist = Math.hypot(target.state.east - tE, target.state.north - tN);
      const bSpeedKn = msToKn(Math.hypot(target.state.u, target.state.v));
      const couplingOk =
        !unit ||
        (unit.coupling.status !== 'parted' &&
          unit.coupling.status !== 'disconnected' &&
          (!obj.requiredCoupling || unit.couplingType === obj.requiredCoupling));
      if (bDist <= obj.radiusM && bSpeedKn <= obj.maxSpeedKn && couplingOk) {
        this.stageHoldS += dt;
        if (this.stageHoldS >= (obj.holdSeconds ?? 3)) {
          this.advanceStage();
        }
      } else {
        this.stageHoldS = 0;
      }
    }

    this.prevPlayerE = pE;
    this.prevPlayerN = pN;
  }

  private checkGateCrossed(
    curE: number,
    curN: number,
    gate: { lat: number; lon: number; headingDeg: number; halfWidthM: number; maxSpeedKn?: number; minSpeedKn?: number },
    speedKn: number,
  ): boolean {
    if (this.prevPlayerE === null || this.prevPlayerN === null) return false;
    const [gE, gN] = this.world.geo.toLocal({ lat: gate.lat, lon: gate.lon });
    const rad = gate.headingDeg * DEG;
    const axE = Math.sin(rad);
    const axN = Math.cos(rad);
    const stbdE = Math.cos(rad);
    const stbdN = -Math.sin(rad);

    const s0 = (this.prevPlayerE - gE) * axE + (this.prevPlayerN - gN) * axN;
    const s1 = (curE - gE) * axE + (curN - gN) * axN;
    if (!(s0 < 0 && s1 >= 0)) return false;

    const frac = s1 === s0 ? 0.5 : clamp(-s0 / (s1 - s0), 0, 1);
    const hitE = this.prevPlayerE + (curE - this.prevPlayerE) * frac;
    const hitN = this.prevPlayerN + (curN - this.prevPlayerN) * frac;
    const lateral = (hitE - gE) * stbdE + (hitN - gN) * stbdN;
    if (Math.abs(lateral) > gate.halfWidthM) return false;

    if (gate.maxSpeedKn !== undefined && speedKn > gate.maxSpeedKn) return false;
    if (gate.minSpeedKn !== undefined && speedKn < gate.minSpeedKn) return false;

    this.gateOffsetsNorm.push(Math.abs(lateral) / Math.max(1, gate.halfWidthM));
    return true;
  }

  private advanceStage(): void {
    this.stageHoldS = 0;
    this.stageIndex += 1;
    if (this.stageIndex >= this.spec.objectives.length) {
      this.passRun();
    }
  }

  private meanGateOffsetNorm(): number {
    if (this.gateOffsetsNorm.length === 0) return 0;
    let sum = 0;
    for (const v of this.gateOffsetsNorm) sum += v;
    return sum / this.gateOffsetsNorm.length;
  }

  private passRun(): void {
    this.status = 'passed';
    this.reportCard = buildChallengeReportCard({
      challengeId: this.spec.id,
      passed: true,
      scoringProfile: this.spec.scoringProfile,
      parTimeS: this.spec.parTimeS,
      maxTimeS: this.spec.failConditions.maxTimeS,
      elapsedS: this.world.time,
      minHullIntegrity: this.minHullIntegrity,
      peakStressRatio: this.peakStressRatio,
      touchSpeedKn: this.touchSpeedKn,
      headingErrDeg: this.headingErrDeg,
      hadGrounding: this.hadGrounding,
      hadWallScrape: this.hadWallScrape,
      meanGateOffsetNorm: this.meanGateOffsetNorm(),
    });
  }

  private failRun(reason: string): void {
    this.status = 'failed';
    this.failReason = reason;
    this.reportCard = buildChallengeReportCard({
      challengeId: this.spec.id,
      passed: false,
      failReason: reason,
      scoringProfile: this.spec.scoringProfile,
      parTimeS: this.spec.parTimeS,
      maxTimeS: this.spec.failConditions.maxTimeS,
      elapsedS: this.world.time,
      minHullIntegrity: this.minHullIntegrity,
      peakStressRatio: this.peakStressRatio,
      touchSpeedKn: this.touchSpeedKn,
      headingErrDeg: this.headingErrDeg,
      hadGrounding: this.hadGrounding,
      hadWallScrape: this.hadWallScrape,
      meanGateOffsetNorm: this.meanGateOffsetNorm(),
    });
  }

  private resolveTargetPoint(obj: ChallengeObjective | undefined): {
    targetE: number;
    targetN: number;
    activeGate?: ChallengeGateVisualSpec;
    holdSec?: number;
  } {
    const { primary } = this.getPrimaryVessel();
    const pE = primary?.state.east ?? 0;
    const pN = primary?.state.north ?? 0;
    if (!obj) return { targetE: pE, targetN: pN };

    if (obj.kind === 'waypoint_gate') {
      const [e, n] = this.world.geo.toLocal({ lat: obj.lat, lon: obj.lon });
      return {
        targetE: e,
        targetN: n,
        activeGate: { east: e, north: n, headingDeg: obj.headingDeg, halfWidthM: obj.halfWidthM, kind: 'gate' },
      };
    }
    if (obj.kind === 'storm_haven') {
      const [e, n] = this.world.geo.toLocal({ lat: obj.havenGate.lat, lon: obj.havenGate.lon });
      return {
        targetE: e,
        targetN: n,
        activeGate: {
          east: e,
          north: n,
          headingDeg: obj.havenGate.headingDeg,
          halfWidthM: obj.havenGate.halfWidthM,
          kind: 'haven',
        },
        holdSec: obj.minSimTimeS,
      };
    }
    if (obj.kind === 'berth_moor') {
      const berth = this.world.berthSystem.getBerth(obj.berthId);
      if (berth) {
        return { targetE: berth.frame.originEast, targetN: berth.frame.originNorth, holdSec: obj.holdSeconds };
      }
    }
    if (obj.kind === 'lock_moor' && this.world.lockSystem) {
      const spec = this.world.lockSystem.config.specs[obj.lockId];
      if (spec) {
        const cfg = this.world.lockSystem.config;
        const rad = cfg.headingDeg * DEG;
        const tE = cfg.originEast + Math.cos(rad) * spec.tCenterM;
        const tN = cfg.originNorth - Math.sin(rad) * spec.tCenterM;
        return { targetE: tE, targetN: tN, holdSec: obj.holdSeconds };
      }
    }
    if (obj.kind === 'hawser_deliver') {
      const [e, n] = this.world.geo.toLocal(obj.target);
      return {
        targetE: e,
        targetN: n,
        activeGate: { east: e, north: n, headingDeg: 0, halfWidthM: obj.radiusM, kind: 'haven' },
        holdSec: obj.holdSeconds ?? 3,
      };
    }
    return { targetE: pE, targetN: pN };
  }

  snapshot(): ChallengeSnapshot {
    const obj = this.spec.objectives[this.stageIndex];
    const { primary } = this.getPrimaryVessel();
    const pE = primary?.state.east ?? 0;
    const pN = primary?.state.north ?? 0;
    const resolved = this.resolveTargetPoint(obj);
    const dE = resolved.targetE - pE;
    const dN = resolved.targetN - pN;
    const distM = Math.hypot(dE, dN);
    const bearingDeg = ((radToDeg(Math.atan2(dE, dN)) % 360) + 360) % 360;

    let holdFrac = 0;
    if (obj?.kind === 'storm_haven') {
      holdFrac = clamp(this.stormSimS / Math.max(1, obj.minSimTimeS), 0, 1);
    } else if (resolved.holdSec && resolved.holdSec > 0) {
      holdFrac = clamp(this.stageHoldS / resolved.holdSec, 0, 1);
    }

    return {
      challengeId: this.spec.id,
      title: this.spec.title,
      status: this.status,
      ...(this.failReason ? { failReason: this.failReason } : {}),
      stageIndex: Math.min(this.stageIndex, Math.max(0, this.spec.objectives.length - 1)),
      stageCount: this.spec.objectives.length,
      objectiveLabel: obj?.label ?? (this.status === 'passed' ? 'Challenge Complete' : 'Challenge Ended'),
      distanceToTargetM: Math.round(distM),
      bearingToTargetDeg: Math.round(bearingDeg),
      elapsedS: +this.world.time.toFixed(1),
      parTimeS: this.spec.parTimeS,
      maxTimeS: this.spec.failConditions.maxTimeS,
      minHullIntegrity: +this.minHullIntegrity.toFixed(1),
      peakStressRatio: +this.peakStressRatio.toFixed(2),
      lastTouchKn: this.touchSpeedKn,
      holdProgressFrac: +holdFrac.toFixed(2),
      ...(resolved.activeGate ? { activeGate: resolved.activeGate } : {}),
      ...(this.reportCard ? { reportCard: this.reportCard } : {}),
    };
  }
}
