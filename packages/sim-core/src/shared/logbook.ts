// Pure headless Captain's Log schema, sanitization, milestone evaluation, and deterministic CRDT merge.

import { LAKE_ORIGINS, type LakeId } from '../sim/world/Geo';
import type { CommodityId } from '../sim/world/Ports';

export const LOGBOOK_STORAGE_KEY = 'shipsim.logbook.v1';
export const LOGBOOK_SYNCKEY_STORAGE_KEY = 'shipsim.logbook.synckey.v1';
export const LOGBOOK_BACKUP_PREFIX = 'shipsim.logbook.corrupt.';
export const MAX_LEDGER_ENTRIES = 100;

export type ChallengeGrade = 'S' | 'A' | 'B' | 'C';

export type VesselMilestoneId =
  | 'first_watch'
  | '100_nm'
  | '500_nm'
  | 'clean_lock'
  | 'silk_touch'
  | 'gale_master';

const VALID_MILESTONES: readonly VesselMilestoneId[] = [
  'first_watch',
  '100_nm',
  '500_nm',
  'clean_lock',
  'silk_touch',
  'gale_master',
];

const VALID_COMMODITIES: readonly CommodityId[] = ['taconite', 'coal', 'grain', 'limestone', 'salt'];

const VALID_LEDGER_KINDS: readonly LogLedgerKind[] = [
  'contract_completed',
  'cargo_unloaded',
  'clean_lockage',
  'precision_berth',
  'lake_passage',
  'storm_survived',
  'challenge_completed',
  'casualty',
];

export interface StormRecord {
  /** Peak open-water significant wave height survived (m). */
  hsM: number;
  windKn: number;
  /** Peak |M_mid| / M_allow ratio experienced during the storm leg. */
  peakGirderStress: number;
  lake: LakeId;
  vesselChoiceId: string;
  recordedAtMs: number;
}

export interface VesselCareerStats {
  vesselChoiceId: string;
  /** Active wall-clock hours at the helm while underway (sog >= 0.25 kn, unpaused) or locking/berthing. */
  helmHours: number;
  /** Simulated nautical miles sailed (solo + online). */
  nmSailed: number;
  tonnesHauled: number;
  contractsCompleted: number;
  cleanLockages: number;
  precisionBerthings: number;
  bestTouchKn: number | null;
  peakSogKn: number;
  milestones: VesselMilestoneId[];
}

export interface ChallengeBestRecord {
  challengeId: string;
  attempts: number;
  completions: number;
  bestGrade: ChallengeGrade | null;
  bestScore: number | null;
  bestElapsedS: number | null;
  bestHullIntegrity: number | null;
  bestPeakStress: number | null;
  bestTouchKn: number | null;
  bestShareToken: string | null;
  firstCompletedAtMs: number;
  bestUpdatedAtMs: number;
}

export type LogLedgerKind =
  | 'contract_completed'
  | 'cargo_unloaded'
  | 'clean_lockage'
  | 'precision_berth'
  | 'lake_passage'
  | 'storm_survived'
  | 'challenge_completed'
  | 'casualty';

export interface LogLedgerEntry {
  id: string;
  recordedAtMs: number;
  mode: 'solo' | 'online';
  kind: LogLedgerKind;
  lake: LakeId;
  vesselChoiceId: string;
  summary: string;
  metrics?: {
    nm?: number;
    tonnes?: number;
    payout?: number;
    touchKn?: number;
    hsM?: number;
    peakStress?: number;
    challengeId?: string;
    grade?: ChallengeGrade;
    score?: number;
    elapsedS?: number;
  };
}

export interface CaptainsLogStats {
  nmSolo: number;
  nmOnline: number;
  /** Subset of miles sailed at <= 2x time scale. */
  nmUnwarped: number;
  helmHours: number;
  cargoTonnesHauled: number;
  cargoByCommodity: Record<CommodityId, number>;
  contractsCompleted: number;
  contractCredits: number;
  totalLockages: number;
  cleanLockages: {
    soo: number;
    chicago: number;
    welland: number;
  };
  totalBerthings: number;
  visitedBerthIds: string[];
  visitedLakes: LakeId[];
  /** Moored at M1 berth with touchSpeedKn <= 0.30 kn and zero approach wall scrape. */
  precisionBerthings: number;
  bestBerthTouchKn: number | null;
  lakePassages: number;
  stormsSurvived: number;
  casualties: {
    groundings: number;
    hullBreakups: number;
    sinkings: number;
    partedCouplings: number;
  };
  worstStormSurvived: StormRecord | null;
}

export interface CaptainsLog {
  version: 1;
  profileId: string;
  revision: number;
  createdAtMs: number;
  updatedAtMs: number;
  callsign: string;
  sync: {
    enabled: boolean;
    lastSyncedAtMs?: number;
    lastSyncedRevision?: number;
  };
  stats: CaptainsLogStats;
  vessels: Record<string, VesselCareerStats>;
  challenges: Record<string, ChallengeBestRecord>;
  ledger: LogLedgerEntry[];
}

export function gradeRank(grade: ChallengeGrade | null | undefined): number {
  switch (grade) {
    case 'S':
      return 4;
    case 'A':
      return 3;
    case 'B':
      return 2;
    case 'C':
      return 1;
    default:
      return 0;
  }
}

export function sanitizeCallsign(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f<>&"'`/\\]/g, '')
    .trim()
    .slice(0, 16)
    .trim();
}

function nonNeg(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

function nonNegInt(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
}

function nullableNonNeg(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}

function isValidLake(v: unknown): v is LakeId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(LAKE_ORIGINS, v);
}

function parseGrade(v: unknown): ChallengeGrade | null {
  return v === 'S' || v === 'A' || v === 'B' || v === 'C' ? v : null;
}

export function createEmptyVesselStats(vesselChoiceId: string): VesselCareerStats {
  return {
    vesselChoiceId,
    helmHours: 0,
    nmSailed: 0,
    tonnesHauled: 0,
    contractsCompleted: 0,
    cleanLockages: 0,
    precisionBerthings: 0,
    bestTouchKn: null,
    peakSogKn: 0,
    milestones: [],
  };
}

export function createEmptyCaptainsLog(profileId: string, callsign = '', nowMs = 0): CaptainsLog {
  return {
    version: 1,
    profileId: profileId.trim() || 'local-profile',
    revision: 0,
    createdAtMs: nonNegInt(nowMs, 0),
    updatedAtMs: nonNegInt(nowMs, 0),
    callsign: sanitizeCallsign(callsign),
    sync: { enabled: false },
    stats: {
      nmSolo: 0,
      nmOnline: 0,
      nmUnwarped: 0,
      helmHours: 0,
      cargoTonnesHauled: 0,
      cargoByCommodity: {
        taconite: 0,
        coal: 0,
        grain: 0,
        limestone: 0,
        salt: 0,
      },
      contractsCompleted: 0,
      contractCredits: 0,
      totalLockages: 0,
      cleanLockages: { soo: 0, chicago: 0, welland: 0 },
      totalBerthings: 0,
      visitedBerthIds: [],
      visitedLakes: [],
      precisionBerthings: 0,
      bestBerthTouchKn: null,
      lakePassages: 0,
      stormsSurvived: 0,
      casualties: {
        groundings: 0,
        hullBreakups: 0,
        sinkings: 0,
        partedCouplings: 0,
      },
      worstStormSurvived: null,
    },
    vessels: {},
    challenges: {},
    ledger: [],
  };
}

export function evaluateVesselMilestones(
  stats: VesselCareerStats,
  worstStormPeakHsM = 0,
): VesselMilestoneId[] {
  const earned = new Set<VesselMilestoneId>(
    stats.milestones.filter((m): m is VesselMilestoneId => VALID_MILESTONES.includes(m)),
  );
  if (stats.helmHours >= 0.05 || stats.nmSailed >= 1) earned.add('first_watch');
  if (stats.nmSailed >= 100) earned.add('100_nm');
  if (stats.nmSailed >= 500) earned.add('500_nm');
  if (stats.cleanLockages >= 1) earned.add('clean_lock');
  if (stats.bestTouchKn !== null && stats.bestTouchKn <= 0.15) earned.add('silk_touch');
  if (worstStormPeakHsM >= 4.0 && (stats.nmSailed >= 1 || stats.helmHours >= 0.05)) {
    earned.add('gale_master');
  }
  return VALID_MILESTONES.filter((m) => earned.has(m));
}

function sanitizeStorm(raw: unknown): StormRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const hsM = nonNeg(r.hsM, -1);
  if (hsM <= 0 || !isValidLake(r.lake)) return null;
  return {
    hsM,
    windKn: nonNeg(r.windKn),
    peakGirderStress: nonNeg(r.peakGirderStress),
    lake: r.lake,
    vesselChoiceId: typeof r.vesselChoiceId === 'string' ? r.vesselChoiceId.slice(0, 48) : 'unknown',
    recordedAtMs: nonNegInt(r.recordedAtMs),
  };
}

function sanitizeLedgerEntry(raw: unknown): LogLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.kind !== 'string' || !(VALID_LEDGER_KINDS as readonly string[]).includes(r.kind)) return null;
  if (!isValidLake(r.lake)) return null;
  const mode = r.mode === 'online' ? 'online' : 'solo';
  const summary =
    typeof r.summary === 'string'
      ? r.summary.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 180)
      : '';
  let metrics: LogLedgerEntry['metrics'];
  if (r.metrics && typeof r.metrics === 'object' && !Array.isArray(r.metrics)) {
    const m = r.metrics as Record<string, unknown>;
    const clean: NonNullable<LogLedgerEntry['metrics']> = {};
    if (typeof m.nm === 'number' && Number.isFinite(m.nm)) clean.nm = Math.max(0, m.nm);
    if (typeof m.tonnes === 'number' && Number.isFinite(m.tonnes)) clean.tonnes = Math.max(0, m.tonnes);
    if (typeof m.payout === 'number' && Number.isFinite(m.payout)) clean.payout = Math.max(0, m.payout);
    if (typeof m.touchKn === 'number' && Number.isFinite(m.touchKn)) clean.touchKn = Math.max(0, m.touchKn);
    if (typeof m.hsM === 'number' && Number.isFinite(m.hsM)) clean.hsM = Math.max(0, m.hsM);
    if (typeof m.peakStress === 'number' && Number.isFinite(m.peakStress)) clean.peakStress = Math.max(0, m.peakStress);
    if (typeof m.challengeId === 'string' && m.challengeId) clean.challengeId = m.challengeId.slice(0, 64);
    const g = parseGrade(m.grade);
    if (g) clean.grade = g;
    if (typeof m.score === 'number' && Number.isFinite(m.score)) clean.score = Math.min(1000, Math.max(0, m.score));
    if (typeof m.elapsedS === 'number' && Number.isFinite(m.elapsedS)) clean.elapsedS = Math.max(0, m.elapsedS);
    if (Object.keys(clean).length > 0) metrics = clean;
  }
  return {
    id: r.id.slice(0, 64),
    recordedAtMs: nonNegInt(r.recordedAtMs),
    mode,
    kind: r.kind as LogLedgerKind,
    lake: r.lake,
    vesselChoiceId: typeof r.vesselChoiceId === 'string' ? r.vesselChoiceId.slice(0, 48) : 'unknown',
    summary,
    ...(metrics ? { metrics } : {}),
  };
}

export function sanitizeCaptainsLog(raw: unknown): CaptainsLog | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1) return null;
  if (!r.stats || typeof r.stats !== 'object' || Array.isArray(r.stats)) return null;

  const profileId =
    typeof r.profileId === 'string' && r.profileId.trim().length > 0
      ? r.profileId.trim().slice(0, 64)
      : 'local-profile';
  const base = createEmptyCaptainsLog(profileId, sanitizeCallsign(r.callsign), nonNegInt(r.createdAtMs));
  base.revision = nonNegInt(r.revision);
  base.updatedAtMs = nonNegInt(r.updatedAtMs, base.createdAtMs);

  if (r.sync && typeof r.sync === 'object') {
    const sy = r.sync as Record<string, unknown>;
    base.sync = {
      enabled: Boolean(sy.enabled),
      ...(typeof sy.lastSyncedAtMs === 'number' && Number.isFinite(sy.lastSyncedAtMs)
        ? { lastSyncedAtMs: nonNegInt(sy.lastSyncedAtMs) }
        : {}),
      ...(typeof sy.lastSyncedRevision === 'number' && Number.isFinite(sy.lastSyncedRevision)
        ? { lastSyncedRevision: nonNegInt(sy.lastSyncedRevision) }
        : {}),
    };
  }

  const st = r.stats as Record<string, unknown>;
  base.stats.nmSolo = nonNeg(st.nmSolo);
  base.stats.nmOnline = nonNeg(st.nmOnline);
  base.stats.nmUnwarped = nonNeg(st.nmUnwarped);
  base.stats.helmHours = nonNeg(st.helmHours);
  base.stats.cargoTonnesHauled = nonNeg(st.cargoTonnesHauled);
  if (st.cargoByCommodity && typeof st.cargoByCommodity === 'object') {
    const cbc = st.cargoByCommodity as Record<string, unknown>;
    for (const c of VALID_COMMODITIES) {
      base.stats.cargoByCommodity[c] = nonNeg(cbc[c]);
    }
  }
  base.stats.contractsCompleted = nonNegInt(st.contractsCompleted);
  base.stats.contractCredits = nonNeg(st.contractCredits);
  base.stats.totalLockages = nonNegInt(st.totalLockages);
  if (st.cleanLockages && typeof st.cleanLockages === 'object') {
    const cl = st.cleanLockages as Record<string, unknown>;
    base.stats.cleanLockages = {
      soo: nonNegInt(cl.soo),
      chicago: nonNegInt(cl.chicago),
      welland: nonNegInt(cl.welland),
    };
  }
  base.stats.totalBerthings = nonNegInt(st.totalBerthings);
  if (Array.isArray(st.visitedBerthIds)) {
    base.stats.visitedBerthIds = Array.from(
      new Set(st.visitedBerthIds.filter((id): id is string => typeof id === 'string' && id.length > 0).map((s) => s.slice(0, 64))),
    ).sort();
  }
  if (Array.isArray(st.visitedLakes)) {
    base.stats.visitedLakes = Array.from(new Set(st.visitedLakes.filter(isValidLake))).sort();
  }
  base.stats.precisionBerthings = nonNegInt(st.precisionBerthings);
  base.stats.bestBerthTouchKn = nullableNonNeg(st.bestBerthTouchKn);
  base.stats.lakePassages = nonNegInt(st.lakePassages);
  base.stats.stormsSurvived = nonNegInt(st.stormsSurvived);
  if (st.casualties && typeof st.casualties === 'object') {
    const cas = st.casualties as Record<string, unknown>;
    base.stats.casualties = {
      groundings: nonNegInt(cas.groundings),
      hullBreakups: nonNegInt(cas.hullBreakups),
      sinkings: nonNegInt(cas.sinkings),
      partedCouplings: nonNegInt(cas.partedCouplings),
    };
  }
  base.stats.worstStormSurvived = sanitizeStorm(st.worstStormSurvived);

  if (r.vessels && typeof r.vessels === 'object' && !Array.isArray(r.vessels)) {
    for (const [key, val] of Object.entries(r.vessels as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const v = val as Record<string, unknown>;
      const id = typeof v.vesselChoiceId === 'string' && v.vesselChoiceId ? v.vesselChoiceId.slice(0, 48) : key.slice(0, 48);
      const item: VesselCareerStats = {
        vesselChoiceId: id,
        helmHours: nonNeg(v.helmHours),
        nmSailed: nonNeg(v.nmSailed),
        tonnesHauled: nonNeg(v.tonnesHauled),
        contractsCompleted: nonNegInt(v.contractsCompleted),
        cleanLockages: nonNegInt(v.cleanLockages),
        precisionBerthings: nonNegInt(v.precisionBerthings),
        bestTouchKn: nullableNonNeg(v.bestTouchKn),
        peakSogKn: nonNeg(v.peakSogKn),
        milestones: Array.isArray(v.milestones)
          ? v.milestones.filter((m): m is VesselMilestoneId => VALID_MILESTONES.includes(m as VesselMilestoneId))
          : [],
      };
      item.milestones = evaluateVesselMilestones(item, base.stats.worstStormSurvived?.hsM ?? 0);
      base.vessels[id] = item;
    }
  }

  if (r.challenges && typeof r.challenges === 'object' && !Array.isArray(r.challenges)) {
    for (const [key, val] of Object.entries(r.challenges as Record<string, unknown>)) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
      const ch = val as Record<string, unknown>;
      const id = typeof ch.challengeId === 'string' && ch.challengeId ? ch.challengeId.slice(0, 64) : key.slice(0, 64);
      base.challenges[id] = {
        challengeId: id,
        attempts: nonNegInt(ch.attempts),
        completions: nonNegInt(ch.completions),
        bestGrade: parseGrade(ch.bestGrade),
        bestScore: ch.bestScore === null ? null : typeof ch.bestScore === 'number' && Number.isFinite(ch.bestScore) ? Math.min(1000, Math.max(0, Math.round(ch.bestScore))) : null,
        bestElapsedS: nullableNonNeg(ch.bestElapsedS),
        bestHullIntegrity:
          typeof ch.bestHullIntegrity === 'number' && Number.isFinite(ch.bestHullIntegrity)
            ? Math.min(100, Math.max(0, ch.bestHullIntegrity))
            : null,
        bestPeakStress: nullableNonNeg(ch.bestPeakStress),
        bestTouchKn: nullableNonNeg(ch.bestTouchKn),
        bestShareToken: typeof ch.bestShareToken === 'string' && ch.bestShareToken.length > 0 ? ch.bestShareToken.slice(0, 64) : null,
        firstCompletedAtMs: nonNegInt(ch.firstCompletedAtMs),
        bestUpdatedAtMs: nonNegInt(ch.bestUpdatedAtMs),
      };
    }
  }

  if (Array.isArray(r.ledger)) {
    const byId = new Map<string, LogLedgerEntry>();
    for (const rawEntry of r.ledger) {
      const clean = sanitizeLedgerEntry(rawEntry);
      if (clean && !byId.has(clean.id)) {
        byId.set(clean.id, clean);
      }
    }
    base.ledger = Array.from(byId.values())
      .sort((a, b) => b.recordedAtMs - a.recordedAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .slice(0, MAX_LEDGER_ENTRIES);
  }

  return base;
}

function minNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

function maxNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

function pickWorseStorm(a: StormRecord | null, b: StormRecord | null): StormRecord | null {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  if (b.hsM > a.hsM + 0.05) return { ...b };
  if (Math.abs(b.hsM - a.hsM) <= 0.05 && b.peakGirderStress > a.peakGirderStress) return { ...b };
  return { ...a };
}

function canonicalContentKey(log: CaptainsLog): string {
  return JSON.stringify({
    callsign: log.callsign,
    stats: log.stats,
    vessels: Object.keys(log.vessels)
      .sort()
      .map((k) => log.vessels[k]),
    challenges: Object.keys(log.challenges)
      .sort()
      .map((k) => log.challenges[k]),
    ledger: log.ledger,
  });
}

export function mergeCaptainsLogs(
  local: CaptainsLog,
  remote: CaptainsLog,
  opts: { additiveCrossProfile?: boolean; nowMs?: number } = {},
): CaptainsLog {
  const sameProfile = local.profileId === remote.profileId;
  const additive = !sameProfile && opts.additiveCrossProfile === true;
  const combine = (a: number, b: number) => (additive ? a + b : Math.max(a, b));

  const worstStorm = pickWorseStorm(local.stats.worstStormSurvived, remote.stats.worstStormSurvived);
  const cargoByCommodity: Record<CommodityId, number> = {
    taconite: combine(local.stats.cargoByCommodity.taconite, remote.stats.cargoByCommodity.taconite),
    coal: combine(local.stats.cargoByCommodity.coal, remote.stats.cargoByCommodity.coal),
    grain: combine(local.stats.cargoByCommodity.grain, remote.stats.cargoByCommodity.grain),
    limestone: combine(local.stats.cargoByCommodity.limestone, remote.stats.cargoByCommodity.limestone),
    salt: combine(local.stats.cargoByCommodity.salt, remote.stats.cargoByCommodity.salt),
  };

  const vesselKeys = new Set([...Object.keys(local.vessels), ...Object.keys(remote.vessels)]);
  const vessels: Record<string, VesselCareerStats> = {};
  for (const k of vesselKeys) {
    const a = local.vessels[k];
    const b = remote.vessels[k];
    if (a && !b) {
      vessels[k] = { ...a, milestones: evaluateVesselMilestones(a, worstStorm?.hsM ?? 0) };
    } else if (!a && b) {
      vessels[k] = { ...b, milestones: evaluateVesselMilestones(b, worstStorm?.hsM ?? 0) };
    } else if (a && b) {
      const mergedV: VesselCareerStats = {
        vesselChoiceId: a.vesselChoiceId,
        helmHours: combine(a.helmHours, b.helmHours),
        nmSailed: combine(a.nmSailed, b.nmSailed),
        tonnesHauled: combine(a.tonnesHauled, b.tonnesHauled),
        contractsCompleted: combine(a.contractsCompleted, b.contractsCompleted),
        cleanLockages: combine(a.cleanLockages, b.cleanLockages),
        precisionBerthings: combine(a.precisionBerthings, b.precisionBerthings),
        bestTouchKn: minNullable(a.bestTouchKn, b.bestTouchKn),
        peakSogKn: Math.max(a.peakSogKn, b.peakSogKn),
        milestones: Array.from(new Set([...a.milestones, ...b.milestones])),
      };
      mergedV.milestones = evaluateVesselMilestones(mergedV, worstStorm?.hsM ?? 0);
      vessels[k] = mergedV;
    }
  }

  const chKeys = new Set([...Object.keys(local.challenges), ...Object.keys(remote.challenges)]);
  const challenges: Record<string, ChallengeBestRecord> = {};
  for (const k of chKeys) {
    const a = local.challenges[k];
    const b = remote.challenges[k];
    if (a && !b) {
      challenges[k] = { ...a };
    } else if (!a && b) {
      challenges[k] = { ...b };
    } else if (a && b) {
      const aScore = a.bestScore ?? -1;
      const bScore = b.bestScore ?? -1;
      const bWinsToken =
        bScore > aScore ||
        (bScore === aScore &&
          (a.bestElapsedS === null || (b.bestElapsedS !== null && b.bestElapsedS < a.bestElapsedS)));
      challenges[k] = {
        challengeId: a.challengeId,
        attempts: combine(a.attempts, b.attempts),
        completions: combine(a.completions, b.completions),
        bestGrade: gradeRank(b.bestGrade) > gradeRank(a.bestGrade) ? b.bestGrade : a.bestGrade,
        bestScore: maxNullable(a.bestScore, b.bestScore),
        bestElapsedS: minNullable(a.bestElapsedS, b.bestElapsedS),
        bestHullIntegrity: maxNullable(a.bestHullIntegrity, b.bestHullIntegrity),
        bestPeakStress: minNullable(a.bestPeakStress, b.bestPeakStress),
        bestTouchKn: minNullable(a.bestTouchKn, b.bestTouchKn),
        bestShareToken: bWinsToken ? b.bestShareToken ?? a.bestShareToken : a.bestShareToken ?? b.bestShareToken,
        firstCompletedAtMs:
          a.firstCompletedAtMs > 0 && b.firstCompletedAtMs > 0
            ? Math.min(a.firstCompletedAtMs, b.firstCompletedAtMs)
            : Math.max(a.firstCompletedAtMs, b.firstCompletedAtMs),
        bestUpdatedAtMs: Math.max(a.bestUpdatedAtMs, b.bestUpdatedAtMs),
      };
    }
  }

  const ledgerById = new Map<string, LogLedgerEntry>();
  for (const e of [...local.ledger, ...remote.ledger]) {
    if (!ledgerById.has(e.id)) ledgerById.set(e.id, e);
  }
  const ledger = Array.from(ledgerById.values())
    .sort((a, b) => b.recordedAtMs - a.recordedAtMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(0, MAX_LEDGER_ENTRIES);

  const merged: CaptainsLog = {
    version: 1,
    profileId: local.profileId,
    revision: local.revision,
    createdAtMs:
      local.createdAtMs > 0 && remote.createdAtMs > 0
        ? Math.min(local.createdAtMs, remote.createdAtMs)
        : Math.max(local.createdAtMs, remote.createdAtMs),
    updatedAtMs: Math.max(local.updatedAtMs, remote.updatedAtMs),
    callsign: local.callsign || remote.callsign,
    sync: {
      enabled: local.sync.enabled || remote.sync.enabled,
      ...(local.sync.lastSyncedAtMs || remote.sync.lastSyncedAtMs
        ? { lastSyncedAtMs: Math.max(local.sync.lastSyncedAtMs ?? 0, remote.sync.lastSyncedAtMs ?? 0) }
        : {}),
      ...(local.sync.lastSyncedRevision || remote.sync.lastSyncedRevision
        ? { lastSyncedRevision: Math.max(local.sync.lastSyncedRevision ?? 0, remote.sync.lastSyncedRevision ?? 0) }
        : {}),
    },
    stats: {
      nmSolo: combine(local.stats.nmSolo, remote.stats.nmSolo),
      nmOnline: combine(local.stats.nmOnline, remote.stats.nmOnline),
      nmUnwarped: combine(local.stats.nmUnwarped, remote.stats.nmUnwarped),
      helmHours: combine(local.stats.helmHours, remote.stats.helmHours),
      cargoTonnesHauled: combine(local.stats.cargoTonnesHauled, remote.stats.cargoTonnesHauled),
      cargoByCommodity,
      contractsCompleted: combine(local.stats.contractsCompleted, remote.stats.contractsCompleted),
      contractCredits: combine(local.stats.contractCredits, remote.stats.contractCredits),
      totalLockages: combine(local.stats.totalLockages, remote.stats.totalLockages),
      cleanLockages: {
        soo: combine(local.stats.cleanLockages.soo, remote.stats.cleanLockages.soo),
        chicago: combine(local.stats.cleanLockages.chicago, remote.stats.cleanLockages.chicago),
        welland: combine(local.stats.cleanLockages.welland, remote.stats.cleanLockages.welland),
      },
      totalBerthings: combine(local.stats.totalBerthings, remote.stats.totalBerthings),
      visitedBerthIds: Array.from(new Set([...local.stats.visitedBerthIds, ...remote.stats.visitedBerthIds])).sort(),
      visitedLakes: Array.from(new Set([...local.stats.visitedLakes, ...remote.stats.visitedLakes])).sort(),
      precisionBerthings: combine(local.stats.precisionBerthings, remote.stats.precisionBerthings),
      bestBerthTouchKn: minNullable(local.stats.bestBerthTouchKn, remote.stats.bestBerthTouchKn),
      lakePassages: combine(local.stats.lakePassages, remote.stats.lakePassages),
      stormsSurvived: combine(local.stats.stormsSurvived, remote.stats.stormsSurvived),
      casualties: {
        groundings: combine(local.stats.casualties.groundings, remote.stats.casualties.groundings),
        hullBreakups: combine(local.stats.casualties.hullBreakups, remote.stats.casualties.hullBreakups),
        sinkings: combine(local.stats.casualties.sinkings, remote.stats.casualties.sinkings),
        partedCouplings: combine(local.stats.casualties.partedCouplings, remote.stats.casualties.partedCouplings),
      },
      worstStormSurvived: worstStorm,
    },
    vessels,
    challenges,
    ledger,
  };

  const mergedKey = canonicalContentKey(merged);
  const localKey = canonicalContentKey(local);
  const remoteKey = canonicalContentKey(remote);

  if (mergedKey === localKey && local.revision >= remote.revision) {
    merged.revision = local.revision;
    merged.updatedAtMs = local.updatedAtMs;
  } else if (mergedKey === remoteKey && remote.revision >= local.revision) {
    merged.revision = remote.revision;
    merged.updatedAtMs = remote.updatedAtMs;
  } else {
    merged.revision = Math.max(local.revision, remote.revision) + 1;
    merged.updatedAtMs = opts.nowMs ?? Math.max(local.updatedAtMs, remote.updatedAtMs);
  }
  return merged;
}

export function getTotalNm(log: CaptainsLog): number {
  return log.stats.nmSolo + log.stats.nmOnline;
}

export function countGoldMedals(log: CaptainsLog): number {
  let stars = 0;
  for (const rec of Object.values(log.challenges)) {
    if (rec.bestGrade === 'S' || rec.bestGrade === 'A') {
      stars++;
    }
  }
  return stars;
}
