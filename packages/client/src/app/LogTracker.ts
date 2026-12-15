// Voyage telemetry & SimEvent state machine feeding LogbookStore in solo and multiplayer modes.

import {
  evaluateVesselMilestones,
  type CaptainsLog,
  type ChallengeBestRecord,
  type ChallengeGrade,
  type LogLedgerEntry,
  type SimEvent,
  type VesselCareerStats,
  createEmptyVesselStats,
  gradeRank,
} from '@shipsim/sim-core';
import type { CouplingSnapshot, LockId, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { msToKn } from '@shipsim/sim-core/shared/units';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { LogbookStore } from './LogbookStore';

const MIN_UNDERWAY_MS = 0.13; // ~0.25 kn
const TELEPORT_GUARD_M = 250;
const GROUNDING_DEBOUNCE_S = 3.0;
const GROUNDING_REARM_S = 10.0;
const STORM_MIN_HS_M = 2.0;
const STORM_SAFE_HS_M = 1.25;
const STORM_MIN_EXPOSURE_S = 180;

export interface TrackerChallengeMeta {
  id: string;
  title: string;
  lake: LakeId;
  vesselChoiceId: string;
  parTimeS: number;
}

export interface TrackerReportCard {
  challengeId: string;
  passed: boolean;
  grade: ChallengeGrade;
  totalScore: number;
  elapsedS: number;
  minHullIntegrity: number;
  peakStressRatio: number;
  touchSpeedKn: number | null;
}

interface LockTrackingState {
  lockId: LockId;
  complexId: 'soo' | 'chicago' | 'welland';
  transferred: boolean;
  mooredInside: boolean;
  dirtyContact: boolean;
  lastHullIntegrity: number;
}

export interface SampleWorldContext {
  world: WorldSnapshot;
  playerSnap: VesselSnapshot;
  couplings: CouplingSnapshot[];
  dtRealS: number;
  isOnline: boolean;
  choiceId: string;
  lake: LakeId;
  isChallengeActive: boolean;
  nowMs?: number;
}

export class LogTracker {
  private ledgerSeq = 0;
  private sampleAccS = 0;
  private lastPos: { lake: LakeId; east: number; north: number } | null = null;
  private lockTrack: LockTrackingState | null = null;
  private stormSimS = 0;
  private stormPeakHsM = 0;
  private stormPeakWindKn = 0;
  private stormPeakStress = 0;
  private groundedDurS = 0;
  private ungroundedDurS = GROUNDING_REARM_S;
  private groundingLatched = false;
  private brokenLatched = false;
  private sunkLatched = false;
  private partedCouplingLatched = false;

  constructor(private readonly store: LogbookStore) {}

  resetPositionAnchor(): void {
    this.sampleAccS = 0;
    this.lastPos = null;
    this.lockTrack = null;
    this.stormSimS = 0;
    this.stormPeakHsM = 0;
    this.stormPeakWindKn = 0;
    this.stormPeakStress = 0;
    this.groundedDurS = 0;
    this.ungroundedDurS = GROUNDING_REARM_S;
    this.groundingLatched = false;
    this.brokenLatched = false;
    this.sunkLatched = false;
    this.partedCouplingLatched = false;
  }

  private ensureVessel(draft: CaptainsLog, choiceId: string): VesselCareerStats {
    let v = draft.vessels[choiceId];
    if (!v) {
      v = createEmptyVesselStats(choiceId);
      draft.vessels[choiceId] = v;
    }
    return v;
  }

  private nextLedgerId(nowMs: number): string {
    this.ledgerSeq = (this.ledgerSeq + 1) % 1_000_000;
    return `${nowMs.toString(36)}-${this.ledgerSeq.toString(36)}`;
  }

  private pushLedger(draft: CaptainsLog, entry: Omit<LogLedgerEntry, 'id'>): void {
    const id = this.nextLedgerId(entry.recordedAtMs);
    draft.ledger = [{ id, ...entry }, ...draft.ledger].slice(0, 100);
  }

  onSeamlessLakeTransition(
    fromLake: LakeId,
    toLake: LakeId,
    isOnline: boolean,
    choiceId: string,
    nowMs = Date.now(),
  ): void {
    this.lastPos = null;
    this.lockTrack = null;
    this.store.mutate((draft) => {
      draft.stats.lakePassages += 1;
      for (const l of [fromLake, toLake]) {
        if (!draft.stats.visitedLakes.includes(l)) {
          draft.stats.visitedLakes.push(l);
        }
      }
      this.pushLedger(draft, {
        recordedAtMs: nowMs,
        mode: isOnline ? 'online' : 'solo',
        kind: 'lake_passage',
        lake: toLake,
        vesselChoiceId: choiceId,
        summary: `Lake passage: ${fromLake} -> ${toLake}`,
      });
      return true;
    }, true, nowMs);
  }

  sampleWorld(ctx: SampleWorldContext): void {
    if (ctx.isChallengeActive) return;
    const { world, playerSnap, couplings, dtRealS, isOnline, choiceId, lake } = ctx;
    const nowMs = ctx.nowMs ?? Date.now();
    const isMoored = Boolean(world.harbor?.clearance?.isMoored || world.locks?.locks.some((l) => l.moored));

    // --- 1 Hz Distance & Helm Hours ---
    this.sampleAccS += Math.max(0, dtRealS);
    if (this.sampleAccS >= 1.0) {
      const stepRealS = this.sampleAccS;
      this.sampleAccS = 0;

      let distM = 0;
      if (this.lastPos && this.lastPos.lake === lake) {
        distM = Math.hypot(playerSnap.east - this.lastPos.east, playerSnap.north - this.lastPos.north);
      }
      this.lastPos = { lake, east: playerSnap.east, north: playerSnap.north };

      const maxValidStepM =
        world.timeScale <= 2
          ? TELEPORT_GUARD_M
          : Math.max(TELEPORT_GUARD_M, 35 * world.timeScale * stepRealS);
      const validDistM = !world.paused && distM > 0.05 && distM <= maxValidStepM ? distM : 0;
      const addNm = validDistM / 1852;
      const underway = !world.paused && !isMoored && playerSnap.sog >= MIN_UNDERWAY_MS;
      const addHours = underway ? stepRealS / 3600 : 0;
      const sogKn = msToKn(playerSnap.sog);

      if (addNm > 0 || addHours > 0 || !world.paused) {
        this.store.mutate((draft) => {
          let changed = false;
          if (!draft.stats.visitedLakes.includes(lake)) {
            draft.stats.visitedLakes.push(lake);
            changed = true;
          }
          const v = this.ensureVessel(draft, choiceId);
          if (addNm > 0) {
            if (isOnline) draft.stats.nmOnline += addNm;
            else draft.stats.nmSolo += addNm;
            if (world.timeScale <= 2) draft.stats.nmUnwarped += addNm;
            v.nmSailed += addNm;
            changed = true;
          }
          if (addHours > 0) {
            draft.stats.helmHours += addHours;
            v.helmHours += addHours;
            changed = true;
          }
          if (sogKn > v.peakSogKn && sogKn <= 70) {
            v.peakSogKn = sogKn;
            changed = true;
          }
          const nextMilestones = evaluateVesselMilestones(v, draft.stats.worstStormSurvived?.hsM ?? 0);
          if (nextMilestones.length !== v.milestones.length) {
            v.milestones = nextMilestones;
            changed = true;
          }
          return changed;
        }, false, nowMs);
      }
    }

    // --- Clean Lockage FSM ---
    const locks = world.locks;
    if (locks) {
      const clr = locks.clearance;
      const activeCh = locks.locks.find((l) => l.id === locks.activeLockId);
      if (clr && activeCh && clr.insideChamber) {
        if (!this.lockTrack || this.lockTrack.lockId !== activeCh.id) {
          this.lockTrack = {
            lockId: activeCh.id,
            complexId: locks.complexId,
            transferred: false,
            mooredInside: false,
            dirtyContact: false,
            lastHullIntegrity: playerSnap.damage.hullIntegrity,
          };
        }
        if (clr.wallContact || clr.gateStrike || playerSnap.damage.isGrounded) {
          this.lockTrack.dirtyContact = true;
        }
        if (this.lockTrack.lastHullIntegrity - playerSnap.damage.hullIntegrity > 0.1) {
          this.lockTrack.dirtyContact = true;
        }
        this.lockTrack.lastHullIntegrity = playerSnap.damage.hullIntegrity;
        if (activeCh.moored) this.lockTrack.mooredInside = true;
        if (
          activeCh.phase === 'transferring' ||
          activeCh.phase === 'opening_exit' ||
          activeCh.phase === 'ready_exit'
        ) {
          this.lockTrack.transferred = true;
        }
      } else if (this.lockTrack) {
        const ch = locks.locks.find((l) => l.id === this.lockTrack!.lockId);
        const clearDistM = ch ? ch.lengthM * 0.5 + playerSnap.lengthM * 0.35 : 260;
        if (clr && !clr.insideChamber && clr.distToLockM >= clearDistM && this.lockTrack.transferred) {
          const completed = this.lockTrack;
          this.lockTrack = null;
          this.store.mutate((draft) => {
            draft.stats.totalLockages += 1;
            if (!completed.dirtyContact) {
              draft.stats.cleanLockages[completed.complexId] += 1;
              const v = this.ensureVessel(draft, choiceId);
              v.cleanLockages += 1;
              v.milestones = evaluateVesselMilestones(v, draft.stats.worstStormSurvived?.hsM ?? 0);
              this.pushLedger(draft, {
                recordedAtMs: nowMs,
                mode: isOnline ? 'online' : 'solo',
                kind: 'clean_lockage',
                lake,
                vesselChoiceId: choiceId,
                summary: `Clean lockage through ${completed.lockId.toUpperCase()} Lock`,
              });
            }
            return true;
          }, true, nowMs);
        } else if (clr && clr.distToLockM > 800 && !this.lockTrack.transferred) {
          this.lockTrack = null;
        }
      }
    }

    // --- Storm Survival Latch (hsM >= 2.0 m for >= 180 s sim-time) ---
    const dtSimS = world.paused ? 0 : Math.max(0, dtRealS) * Math.min(world.timeScale, 4);
    if (playerSnap.damage.isBroken || playerSnap.damage.isSunk) {
      this.stormSimS = 0;
      this.stormPeakHsM = 0;
      this.stormPeakWindKn = 0;
      this.stormPeakStress = 0;
    } else if (world.hsM >= STORM_MIN_HS_M && !playerSnap.damage.isGrounded) {
      this.stormSimS += dtSimS;
      this.stormPeakHsM = Math.max(this.stormPeakHsM, world.hsM);
      this.stormPeakWindKn = Math.max(this.stormPeakWindKn, world.windKn);
      this.stormPeakStress = Math.max(this.stormPeakStress, playerSnap.damage.girderStress);
    } else if (this.stormSimS >= STORM_MIN_EXPOSURE_S && (world.hsM <= STORM_SAFE_HS_M || isMoored)) {
      const hsM = this.stormPeakHsM;
      const windKn = this.stormPeakWindKn;
      const stress = this.stormPeakStress;
      this.stormSimS = 0;
      this.stormPeakHsM = 0;
      this.stormPeakWindKn = 0;
      this.stormPeakStress = 0;
      this.store.mutate((draft) => {
        draft.stats.stormsSurvived += 1;
        const prev = draft.stats.worstStormSurvived;
        if (!prev || hsM > prev.hsM + 0.05 || (Math.abs(hsM - prev.hsM) <= 0.05 && stress > prev.peakGirderStress)) {
          draft.stats.worstStormSurvived = {
            hsM,
            windKn,
            peakGirderStress: stress,
            lake,
            vesselChoiceId: choiceId,
            recordedAtMs: nowMs,
          };
        }
        const v = this.ensureVessel(draft, choiceId);
        v.milestones = evaluateVesselMilestones(v, draft.stats.worstStormSurvived?.hsM ?? hsM);
        this.pushLedger(draft, {
          recordedAtMs: nowMs,
          mode: isOnline ? 'online' : 'solo',
          kind: 'storm_survived',
          lake,
          vesselChoiceId: choiceId,
          summary: `Weathered ${(hsM * 3.28084).toFixed(1)} ft seas (${windKn.toFixed(0)} kn)`,
          metrics: { hsM, peakStress: stress },
        });
        return true;
      }, true, nowMs);
    }

    // --- Debounced Casualties ---
    if (playerSnap.damage.isGrounded) {
      this.groundedDurS += dtRealS;
      this.ungroundedDurS = 0;
      if (!this.groundingLatched && this.groundedDurS >= GROUNDING_DEBOUNCE_S) {
        this.groundingLatched = true;
        this.recordCasualty('groundings', 'Ran aground in shoal water', isOnline, lake, choiceId, nowMs);
      }
    } else {
      this.groundedDurS = 0;
      this.ungroundedDurS += dtRealS;
      if (this.ungroundedDurS >= GROUNDING_REARM_S) {
        this.groundingLatched = false;
      }
    }

    if (playerSnap.damage.isBroken && !this.brokenLatched) {
      this.brokenLatched = true;
      this.recordCasualty('hullBreakups', 'Hull girder structural failure', isOnline, lake, choiceId, nowMs);
    } else if (!playerSnap.damage.isBroken) {
      this.brokenLatched = false;
    }

    if (playerSnap.damage.isSunk && !this.sunkLatched) {
      this.sunkLatched = true;
      this.recordCasualty('sinkings', 'Vessel foundered after flooding', isOnline, lake, choiceId, nowMs);
    } else if (!playerSnap.damage.isSunk) {
      this.sunkLatched = false;
    }

    const hasParted = couplings.some((c) => c.tugId === 'player' && c.status === 'parted');
    if (hasParted && !this.partedCouplingLatched) {
      this.partedCouplingLatched = true;
      this.recordCasualty('partedCouplings', 'Tug-barge coupling parted', isOnline, lake, choiceId, nowMs);
    } else if (!hasParted) {
      this.partedCouplingLatched = false;
    }
  }

  private recordCasualty(
    field: 'groundings' | 'hullBreakups' | 'sinkings' | 'partedCouplings',
    summary: string,
    isOnline: boolean,
    lake: LakeId,
    choiceId: string,
    nowMs: number,
  ): void {
    this.store.mutate((draft) => {
      draft.stats.casualties[field] += 1;
      this.pushLedger(draft, {
        recordedAtMs: nowMs,
        mode: isOnline ? 'online' : 'solo',
        kind: 'casualty',
        lake,
        vesselChoiceId: choiceId,
        summary,
      });
      return true;
    }, true, nowMs);
  }

  recordSimEvent(
    ev: SimEvent,
    ctx: { isOnline: boolean; lake: LakeId; choiceId: string; isChallengeActive: boolean; nowMs?: number },
  ): void {
    if (ctx.isChallengeActive) return;
    const nowMs = ctx.nowMs ?? Date.now();
    const mode = ctx.isOnline ? 'online' : 'solo';

    if (ev.type === 'berth_moored') {
      this.store.mutate((draft) => {
        draft.stats.totalBerthings += 1;
        if (!draft.stats.visitedBerthIds.includes(ev.berthId)) {
          draft.stats.visitedBerthIds.push(ev.berthId);
        }
        const v = this.ensureVessel(draft, ctx.choiceId);
        const precision = ev.touchSpeedKn <= 0.30 && !ev.hullScraped;
        if (precision) {
          draft.stats.precisionBerthings += 1;
          v.precisionBerthings += 1;
        }
        if (draft.stats.bestBerthTouchKn === null || ev.touchSpeedKn < draft.stats.bestBerthTouchKn) {
          draft.stats.bestBerthTouchKn = ev.touchSpeedKn;
        }
        if (v.bestTouchKn === null || ev.touchSpeedKn < v.bestTouchKn) {
          v.bestTouchKn = ev.touchSpeedKn;
        }
        v.milestones = evaluateVesselMilestones(v, draft.stats.worstStormSurvived?.hsM ?? 0);
        if (ev.touchSpeedKn <= 0.30) {
          this.pushLedger(draft, {
            recordedAtMs: nowMs,
            mode,
            kind: 'precision_berth',
            lake: ev.lake,
            vesselChoiceId: ctx.choiceId,
            summary: `${ev.berthName} — moored (${ev.touchSpeedKn.toFixed(2)} kn)`,
            metrics: { touchKn: ev.touchSpeedKn },
          });
        }
        return true;
      }, true, nowMs);
      return;
    }

    if (ev.type === 'cargo_transfer_completed') {
      if (ev.direction !== 'unload' || ev.tonnes <= 0) return;
      const tonnes = Math.round(ev.tonnes);
      this.store.mutate((draft) => {
        draft.stats.cargoTonnesHauled += tonnes;
        draft.stats.cargoByCommodity[ev.commodityId] =
          (draft.stats.cargoByCommodity[ev.commodityId] ?? 0) + tonnes;
        const v = this.ensureVessel(draft, ctx.choiceId);
        v.tonnesHauled += tonnes;
        this.pushLedger(draft, {
          recordedAtMs: nowMs,
          mode,
          kind: 'cargo_unloaded',
          lake: ctx.lake,
          vesselChoiceId: ctx.choiceId,
          summary: `Unloaded ${tonnes.toLocaleString()} t ${ev.commodityId} at ${ev.berthId}`,
          metrics: { tonnes },
        });
        return true;
      }, true, nowMs);
      return;
    }

    if (ev.type === 'contract_completed') {
      const payout = Math.max(0, Math.round(ev.payout));
      this.store.mutate((draft) => {
        draft.stats.contractsCompleted += 1;
        draft.stats.contractCredits += payout;
        const v = this.ensureVessel(draft, ctx.choiceId);
        v.contractsCompleted += 1;
        this.pushLedger(draft, {
          recordedAtMs: nowMs,
          mode,
          kind: 'contract_completed',
          lake: ctx.lake,
          vesselChoiceId: ctx.choiceId,
          summary: `${ev.receipt.title} — $${payout.toLocaleString()} (${ev.receipt.deliveredTons.toLocaleString()} t)`,
          metrics: { payout, tonnes: ev.receipt.deliveredTons, nm: ev.receipt.distanceNm },
        });
        return true;
      }, true, nowMs);
      this.store.scheduleBackgroundSync();
    }
  }

  recordChallengeAttempt(challengeId: string, nowMs = Date.now()): void {
    this.store.mutate((draft) => {
      const prev = draft.challenges[challengeId];
      const rec: ChallengeBestRecord = prev ?? {
        challengeId,
        attempts: 0,
        completions: 0,
        bestGrade: null,
        bestScore: null,
        bestElapsedS: null,
        bestHullIntegrity: null,
        bestPeakStress: null,
        bestTouchKn: null,
        bestShareToken: null,
        firstCompletedAtMs: 0,
        bestUpdatedAtMs: nowMs,
      };
      rec.attempts += 1;
      draft.challenges[challengeId] = rec;
      return true;
    }, false, nowMs);
  }

  recordChallengeResult(
    card: TrackerReportCard,
    spec: TrackerChallengeMeta,
    shareToken: string | null,
    nowMs = Date.now(),
  ): boolean {
    let isNewPersonalBest = false;
    this.store.mutate((draft) => {
      const prev = draft.challenges[spec.id];
      const rec: ChallengeBestRecord = prev ?? {
        challengeId: spec.id,
        attempts: 0,
        completions: 0,
        bestGrade: null,
        bestScore: null,
        bestElapsedS: null,
        bestHullIntegrity: null,
        bestPeakStress: null,
        bestTouchKn: null,
        bestShareToken: null,
        firstCompletedAtMs: 0,
        bestUpdatedAtMs: nowMs,
      };

      if (card.passed) {
        rec.completions += 1;
        if (rec.firstCompletedAtMs === 0) rec.firstCompletedAtMs = nowMs;

        const betterScore = rec.bestScore === null || card.totalScore > rec.bestScore;
        const tiedFaster =
          rec.bestScore === card.totalScore &&
          (rec.bestElapsedS === null || card.elapsedS < rec.bestElapsedS);
        if (betterScore || tiedFaster) {
          isNewPersonalBest = true;
          rec.bestScore = card.totalScore;
          rec.bestShareToken = shareToken ?? rec.bestShareToken;
          rec.bestUpdatedAtMs = nowMs;
        }
        if (gradeRank(card.grade) > gradeRank(rec.bestGrade)) {
          rec.bestGrade = card.grade;
        }
        if (rec.bestElapsedS === null || card.elapsedS < rec.bestElapsedS) {
          rec.bestElapsedS = card.elapsedS;
        }
        if (rec.bestHullIntegrity === null || card.minHullIntegrity > rec.bestHullIntegrity) {
          rec.bestHullIntegrity = card.minHullIntegrity;
        }
        if (rec.bestPeakStress === null || card.peakStressRatio < rec.bestPeakStress) {
          rec.bestPeakStress = card.peakStressRatio;
        }
        if (card.touchSpeedKn !== null && (rec.bestTouchKn === null || card.touchSpeedKn < rec.bestTouchKn)) {
          rec.bestTouchKn = card.touchSpeedKn;
        }

        this.pushLedger(draft, {
          recordedAtMs: nowMs,
          mode: 'solo',
          kind: 'challenge_completed',
          lake: spec.lake,
          vesselChoiceId: spec.vesselChoiceId,
          summary: `${spec.title} — Grade ${card.grade} (${card.totalScore} pts)`,
          metrics: {
            challengeId: spec.id,
            grade: card.grade,
            score: card.totalScore,
            elapsedS: card.elapsedS,
            ...(card.touchSpeedKn !== null ? { touchKn: card.touchSpeedKn } : {}),
          },
        });
      }

      draft.challenges[spec.id] = rec;
      return true;
    }, true, nowMs);

    if (card.passed) {
      this.store.scheduleBackgroundSync();
    }
    return isNewPersonalBest;
  }
}
