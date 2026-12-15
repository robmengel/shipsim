// Pure deterministic 4-pillar Seamanship Report Card scorer and S/A/B/C grader.

import type { ChallengeGrade } from '../../shared/logbook';
import { clamp, lerp } from '../core/math';
import type { ChallengePillarScores, ChallengeReportCard, ChallengeScoringProfile } from './ChallengeTypes';

export interface ChallengeScoreInput {
  challengeId: string;
  passed: boolean;
  failReason?: string;
  scoringProfile: ChallengeScoringProfile;
  parTimeS: number;
  maxTimeS: number;
  elapsedS: number;
  minHullIntegrity: number;
  peakStressRatio: number;
  touchSpeedKn: number | null;
  headingErrDeg: number | null;
  hadGrounding: boolean;
  hadWallScrape: boolean;
  meanGateOffsetNorm: number;
}

export function gradeForTotalScore(totalScore: number): ChallengeGrade {
  if (totalScore >= 900) return 'S';
  if (totalScore >= 775) return 'A';
  if (totalScore >= 600) return 'B';
  return 'C';
}

export function computeChallengePillarScores(input: ChallengeScoreInput): {
  pillars: ChallengePillarScores;
  totalScore: number;
  grade: ChallengeGrade;
} {
  // 1. Time (300 pts): 300 at/under parTimeS, linear decay to 0 at maxTimeS (or 2x par).
  const ceilingTime = Math.max(input.maxTimeS, input.parTimeS * 1.5);
  const timeFrac =
    input.elapsedS <= input.parTimeS
      ? 1
      : clamp(1 - (input.elapsedS - input.parTimeS) / Math.max(1, ceilingTime - input.parTimeS), 0, 1);
  const timeScore = Math.round(300 * timeFrac);

  // 2. Hull Integrity (300 pts): linear on 85..100% with scrape & grounding multipliers.
  const hullBase = clamp((input.minHullIntegrity - 85) / 15, 0, 1);
  const hullPenalty = (input.hadGrounding ? 0.5 : 1) * (input.hadWallScrape ? 0.85 : 1);
  const hullScore = Math.round(300 * hullBase * hullPenalty);

  // 3. Structural & Line Stress (200 pts): 200 <= 0.70, linear decay 0.70..1.15 -> 0.
  const stressFrac =
    input.peakStressRatio <= 0.7
      ? 1
      : clamp(1 - (input.peakStressRatio - 0.7) / 0.45, 0, 1);
  const stressScore = Math.round(200 * stressFrac);

  // 4. Execution / Touch (200 pts)
  let executionScore: number;
  if (input.touchSpeedKn !== null) {
    const touchFrac =
      input.touchSpeedKn <= 0.15 ? 1 : clamp(1 - (input.touchSpeedKn - 0.15) / 0.45, 0, 1);
    const touchPts = 150 * touchFrac;
    const hdgErr = Math.abs(input.headingErrDeg ?? 0);
    const hdgFrac = hdgErr <= 1.5 ? 1 : clamp(1 - (hdgErr - 1.5) / 8.5, 0, 1);
    const alignPts = 50 * hdgFrac;
    executionScore = Math.round(touchPts + alignPts);
  } else {
    const gateFrac = clamp(1 - clamp(input.meanGateOffsetNorm, 0, 1) * 0.85, 0, 1);
    executionScore = Math.round(200 * gateFrac);
  }

  let totalScore = clamp(timeScore + hullScore + stressScore + executionScore, 0, 1000);
  if (input.passed && (input.hadGrounding || input.minHullIntegrity < 99.5)) {
    totalScore = Math.min(totalScore, 899);
  }
  if (!input.passed) {
    totalScore = Math.min(totalScore, Math.round(lerp(0, 599, clamp(totalScore / 1000, 0, 1))));
  }

  return {
    pillars: { timeScore, hullScore, stressScore, executionScore },
    totalScore,
    grade: gradeForTotalScore(totalScore),
  };
}

export function buildChallengeReportCard(input: ChallengeScoreInput): ChallengeReportCard {
  const scored = computeChallengePillarScores(input);
  return {
    challengeId: input.challengeId,
    passed: input.passed,
    ...(input.failReason ? { failReason: input.failReason } : {}),
    grade: scored.grade,
    totalScore: scored.totalScore,
    pillars: scored.pillars,
    elapsedS: +input.elapsedS.toFixed(1),
    minHullIntegrity: +input.minHullIntegrity.toFixed(1),
    peakStressRatio: +input.peakStressRatio.toFixed(2),
    touchSpeedKn: input.touchSpeedKn !== null ? +input.touchSpeedKn.toFixed(2) : null,
    hadGrounding: input.hadGrounding,
    hadWallScrape: input.hadWallScrape,
  };
}
