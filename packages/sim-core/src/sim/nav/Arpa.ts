// Headless ARPA (Automatic Radar Plotting Aid) target tracking and CPA/TCPA/BCR/BCT math.
// Pure TypeScript with zero browser, timer, or rendering dependencies.

import type { VesselSnapshot, WorldSnapshot } from '../../shared/types';
import { msToKn, radToDeg } from '../../shared/units';
import { wrap2Pi, wrapPi } from '../core/math';
import { METERS_PER_NM } from './RoutePlanner';

export type ArpaThreatLevel = 'none' | 'caution' | 'danger';
export type ArpaVectorMode = 'true' | 'relative';

export const RADAR_RANGES_NM = [0.5, 1, 2, 4, 8, 16] as const;
export type RadarRangeNm = (typeof RADAR_RANGES_NM)[number];

export interface ArpaOwnShip {
  east: number;
  north: number;
  headingRad: number;
  cogRad: number;
  sogMs: number;
}

export interface ArpaContactInput {
  id: string;
  defId: string;
  label: string;
  isNpc: boolean;
  east: number;
  north: number;
  cogRad: number;
  sogMs: number;
  lengthM: number;
  beamM: number;
  isGrounded?: boolean;
}

export interface ArpaGuardConfig {
  dangerCpaNm: number;
  dangerTcpaMin: number;
  cautionCpaNm: number;
  cautionTcpaMin: number;
  guardRingNm: number;
}

export const DEFAULT_ARPA_GUARD: ArpaGuardConfig = {
  dangerCpaNm: 0.25,
  dangerTcpaMin: 10,
  cautionCpaNm: 0.5,
  cautionTcpaMin: 15,
  guardRingNm: 4.0,
};

export interface ArpaTargetMetrics {
  id: string;
  defId: string;
  label: string;
  isNpc: boolean;
  east: number;
  north: number;
  lengthM: number;
  beamM: number;
  /** True bearing clockwise from North in [0, 360). */
  bearingDeg: number;
  /** Relative bearing from own bow in (-180, 180], + = starboard. */
  relBearingDeg: number;
  rangeM: number;
  rangeNm: number;
  courseDeg: number;
  speedKn: number;
  vxMs: number;
  vyMs: number;
  relVxMs: number;
  relVyMs: number;
  cpaM: number;
  cpaNm: number;
  tcpaS: number;
  tcpaMin: number;
  closing: boolean;
  /** Bow crossing range (m) & time (s) when target crosses ahead within 60 min. */
  bcrM: number | null;
  bctS: number | null;
  threat: ArpaThreatLevel;
  acquired: boolean;
}

export interface ArpaEvaluationResult {
  targets: ArpaTargetMetrics[];
  dangerCount: number;
  cautionCount: number;
  mostCriticalId: string | null;
}

export const EMPTY_ARPA_RESULT: ArpaEvaluationResult = {
  targets: [],
  dangerCount: 0,
  cautionCount: 0,
  mostCriticalId: null,
};

const THREAT_PRIORITY: Record<ArpaThreatLevel, number> = {
  danger: 0,
  caution: 1,
  none: 2,
};

function isBargeId(id: string): boolean {
  return id === 'player-barge' || id.endsWith('-barge') || id.endsWith(':barge');
}

export function computeArpaTarget(
  own: ArpaOwnShip,
  contact: ArpaContactInput,
  opts?: { guard?: ArpaGuardConfig; manualAcquired?: boolean; autoGuard?: boolean },
): ArpaTargetMetrics {
  const cfg = opts?.guard ?? DEFAULT_ARPA_GUARD;

  const ownVx = own.sogMs * Math.sin(own.cogRad);
  const ownVy = own.sogMs * Math.cos(own.cogRad);
  const vxMs = contact.sogMs * Math.sin(contact.cogRad);
  const vyMs = contact.sogMs * Math.cos(contact.cogRad);

  const dE = contact.east - own.east;
  const dN = contact.north - own.north;
  const rangeM = Math.hypot(dE, dN);
  const rangeNm = rangeM / METERS_PER_NM;

  const trueBrgRad = rangeM > 1e-4 ? wrap2Pi(Math.atan2(dE, dN)) : 0;
  const bearingDeg = ((radToDeg(trueBrgRad) % 360) + 360) % 360;
  const relBearingDeg = radToDeg(wrapPi(trueBrgRad - own.headingRad));
  const courseDeg = ((radToDeg(wrap2Pi(contact.cogRad)) % 360) + 360) % 360;
  const speedKn = msToKn(Math.max(0, contact.sogMs));

  const relVxMs = vxMs - ownVx;
  const relVyMs = vyMs - ownVy;
  const rv2 = relVxMs * relVxMs + relVyMs * relVyMs;

  const tcpaS = rv2 > 1e-6 ? -(dE * relVxMs + dN * relVyMs) / rv2 : 0;
  const closing = tcpaS > 0.5;
  const cpaM = tcpaS > 0 ? Math.hypot(dE + relVxMs * tcpaS, dN + relVyMs * tcpaS) : rangeM;
  const cpaNm = cpaM / METERS_PER_NM;
  const tcpaMin = tcpaS / 60;

  let bcrM: number | null = null;
  let bctS: number | null = null;
  const fE = Math.sin(own.headingRad);
  const fN = Math.cos(own.headingRad);
  const sE = Math.cos(own.headingRad);
  const sN = -Math.sin(own.headingRad);
  const lat0 = dE * sE + dN * sN;
  const relLatV = relVxMs * sE + relVyMs * sN;
  if (Math.abs(relLatV) > 0.05) {
    const bct = -lat0 / relLatV;
    if (bct > 0 && bct <= 3600) {
      const fwd = (dE + relVxMs * bct) * fE + (dN + relVyMs * bct) * fN;
      if (fwd > 0) {
        bcrM = fwd;
        bctS = bct;
      }
    }
  }

  let threat: ArpaThreatLevel = 'none';
  const closeNow = rangeNm <= cfg.dangerCpaNm * 0.65 && (closing || contact.sogMs > 0.5 || own.sogMs > 0.5);
  if ((closing && cpaNm <= cfg.dangerCpaNm && tcpaMin <= cfg.dangerTcpaMin) || closeNow) {
    threat = 'danger';
  } else if (closing && cpaNm <= cfg.cautionCpaNm && tcpaMin <= cfg.cautionTcpaMin) {
    threat = 'caution';
  }

  const acquired =
    Boolean(opts?.manualAcquired) ||
    (opts?.autoGuard !== false && rangeNm <= cfg.guardRingNm && (closing || threat !== 'none'));

  return {
    id: contact.id,
    defId: contact.defId,
    label: contact.label,
    isNpc: contact.isNpc,
    east: contact.east,
    north: contact.north,
    lengthM: contact.lengthM,
    beamM: contact.beamM,
    bearingDeg,
    relBearingDeg,
    rangeM,
    rangeNm,
    courseDeg,
    speedKn,
    vxMs,
    vyMs,
    relVxMs,
    relVyMs,
    cpaM,
    cpaNm,
    tcpaS,
    tcpaMin,
    closing,
    bcrM,
    bctS,
    threat,
    acquired,
  };
}

export function collectArpaContacts(
  world: WorldSnapshot,
  player: VesselSnapshot,
  resolveName?: (defId: string) => string,
): ArpaContactInput[] {
  const excludedIds = new Set<string>([player.id, 'player-barge']);
  for (const c of world.couplings ?? []) {
    if (c.tugId === player.id && (c.status === 'coupled' || c.status === 'warning')) {
      excludedIds.add(c.bargeId);
    }
  }

  const seenIds = new Set<string>(excludedIds);
  const out: ArpaContactInput[] = [];

  for (const other of world.vessels) {
    if (excludedIds.has(other.id) || other.damage.isSunk) continue;
    seenIds.add(other.id);
    if (isBargeId(other.id) && other.id.startsWith('npc:')) continue;
    const label = other.ownerName?.trim() || resolveName?.(other.defId) || other.defId;
    out.push({
      id: other.id,
      defId: other.defId,
      label,
      isNpc: Boolean(other.isNpc),
      east: other.east,
      north: other.north,
      cogRad: other.sog >= 0.25 ? other.cog : other.heading,
      sogMs: other.sog,
      lengthM: other.lengthM,
      beamM: other.beamM,
      isGrounded: other.damage.isGrounded,
    });
  }

  for (const ais of world.aisContacts ?? []) {
    if (ais.isSelf || excludedIds.has(ais.id) || ais.isBarge) continue;
    if (seenIds.has(ais.id)) continue;
    if (ais.netId !== undefined && seenIds.has(`net:${ais.netId}`)) continue;
    seenIds.add(ais.id);
    if (ais.netId !== undefined) seenIds.add(`net:${ais.netId}`);
    const label = ais.ownerName?.trim() || resolveName?.(ais.defId) || ais.defId;
    out.push({
      id: ais.id,
      defId: ais.defId,
      label,
      isNpc: Boolean(ais.isNpc),
      east: ais.east,
      north: ais.north,
      cogRad: ais.cog,
      sogMs: ais.sog,
      lengthM: ais.lengthM,
      beamM: ais.beamM,
      isGrounded: ais.isGrounded,
    });
  }

  return out;
}

export function evaluateArpa(
  own: ArpaOwnShip,
  contacts: readonly ArpaContactInput[],
  opts?: {
    maxRangeNm?: number;
    guard?: ArpaGuardConfig;
    manualIds?: ReadonlySet<string>;
    autoGuard?: boolean;
  },
): ArpaEvaluationResult {
  const maxRangeNm = opts?.maxRangeNm ?? 18;
  const targets: ArpaTargetMetrics[] = [];
  let dangerCount = 0;
  let cautionCount = 0;

  for (const c of contacts) {
    const roughRangeNm = Math.hypot(c.east - own.east, c.north - own.north) / METERS_PER_NM;
    if (roughRangeNm > maxRangeNm) continue;
    const t = computeArpaTarget(own, c, {
      guard: opts?.guard,
      manualAcquired: opts?.manualIds?.has(c.id),
      autoGuard: opts?.autoGuard,
    });
    if (t.threat === 'danger') dangerCount += 1;
    else if (t.threat === 'caution') cautionCount += 1;
    targets.push(t);
  }

  targets.sort((a, b) => {
    const pDiff = THREAT_PRIORITY[a.threat] - THREAT_PRIORITY[b.threat];
    if (pDiff !== 0) return pDiff;
    return a.rangeNm - b.rangeNm;
  });

  const first = targets[0];
  const mostCriticalId = first && first.threat !== 'none' ? first.id : null;

  return { targets, dangerCount, cautionCount, mostCriticalId };
}
