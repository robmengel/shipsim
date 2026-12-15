// Pure headless Challenge catalog, evaluator state, and Seamanship Report Card schemas.

import type { ChallengeGrade } from '../../shared/logbook';
import type { CouplingType, LoadConditionId, LockId } from '../../shared/types';
import type { CoreWeatherId } from '../environment/Weather';
import type { LakeId, LatLon } from '../world/Geo';

export type ChallengeScoringProfile = 'docking' | 'transit' | 'storm' | 'tow';

export interface ChallengeWeatherSpec {
  presetId: CoreWeatherId;
  waveSeed: number;
  override?: {
    hsM?: number;
    tpS?: number;
    windKn?: number;
    windFromDeg?: number;
    gustFactor?: number;
  };
}

export interface ChallengeAtmosphereSpec {
  timeOfDay?: 'day' | 'dusk' | 'night';
  visibility?: 'clear' | 'haze' | 'dense_fog';
  timeOfDayHours?: number;
  visibilityKm?: number;
  precipitation?: 'none' | 'snow_squall' | 'rain';
}

export interface ChallengeScriptedNpcSpec {
  id: string;
  defId: string;
  spawn: {
    lat: number;
    lon: number;
    headingDeg: number;
    speedKn: number;
  };
  waypoints?: LatLon[];
}

export type ChallengeObjective =
  | {
      id: string;
      label: string;
      kind: 'waypoint_gate';
      lat: number;
      lon: number;
      /** Gate normal orientation (deg true clockwise from north). */
      headingDeg: number;
      halfWidthM: number;
      maxSpeedKn?: number;
      minSpeedKn?: number;
    }
  | {
      id: string;
      label: string;
      kind: 'berth_moor';
      berthId: string;
      maxTouchKn: number;
      maxHeadingErrDeg?: number;
      holdSeconds: number;
    }
  | {
      id: string;
      label: string;
      kind: 'lock_moor';
      lockId: LockId;
      holdSeconds: number;
    }
  | {
      id: string;
      label: string;
      kind: 'storm_haven';
      minSimTimeS: number;
      havenGate: {
        lat: number;
        lon: number;
        headingDeg: number;
        halfWidthM: number;
      };
    }
  | {
      id: string;
      label: string;
      kind: 'hawser_deliver';
      requiredCoupling?: CouplingType;
      target: LatLon;
      radiusM: number;
      maxSpeedKn: number;
      holdSeconds?: number;
    };

export interface ChallengeFailConditions {
  maxTimeS: number;
  minHullIntegrity: number;
  onGrounding?: boolean;
  maxGroundedS?: number;
  onBreakupOrSink?: boolean;
  onCouplingPart?: boolean;
  maxDisconnectedS?: number;
  onMooringLinePart?: boolean;
  onLockGateStrike?: boolean;
  maxTouchSpeedKn?: number;
}

export interface ChallengeSpec {
  id: string;
  title: string;
  subtitle: string;
  briefing: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  lake: LakeId;
  vesselChoiceId: string;
  loadId: LoadConditionId;
  cargoFill?: number;
  waterLevelM: number;
  weather: ChallengeWeatherSpec;
  atmosphere?: ChallengeAtmosphereSpec;
  spawn: {
    lat: number;
    lon: number;
    headingDeg: number;
    speedKn: number;
    initialThrottle?: number;
  };
  scriptedTraffic?: ChallengeScriptedNpcSpec[];
  scoringProfile: ChallengeScoringProfile;
  parTimeS: number;
  minPossibleTimeS: number;
  objectives: ChallengeObjective[];
  failConditions: ChallengeFailConditions;
}

export interface ChallengesFile {
  version: 1;
  challenges: ChallengeSpec[];
}

export interface ChallengeGateVisualSpec {
  east: number;
  north: number;
  headingDeg: number;
  halfWidthM: number;
  kind: 'gate' | 'haven';
}

export interface ChallengePillarScores {
  timeScore: number;
  hullScore: number;
  stressScore: number;
  executionScore: number;
}

export interface ChallengeReportCard {
  challengeId: string;
  passed: boolean;
  failReason?: string;
  grade: ChallengeGrade;
  totalScore: number;
  pillars: ChallengePillarScores;
  elapsedS: number;
  minHullIntegrity: number;
  peakStressRatio: number;
  touchSpeedKn: number | null;
  hadGrounding: boolean;
  hadWallScrape: boolean;
}

export interface ChallengeSnapshot {
  challengeId: string;
  title: string;
  status: 'running' | 'passed' | 'failed';
  failReason?: string;
  stageIndex: number;
  stageCount: number;
  objectiveLabel: string;
  distanceToTargetM: number;
  bearingToTargetDeg: number;
  elapsedS: number;
  parTimeS: number;
  maxTimeS: number;
  minHullIntegrity: number;
  peakStressRatio: number;
  lastTouchKn: number | null;
  holdProgressFrac: number;
  activeGate?: ChallengeGateVisualSpec;
  reportCard?: ChallengeReportCard;
}

export interface ShareTargetRecord {
  version: 1;
  challengeId: string;
  totalScore: number;
  elapsedS: number;
  grade: ChallengeGrade;
  touchKn: number | null;
  minHullPct: number;
  cleanRun: boolean;
  callsign: string;
}
