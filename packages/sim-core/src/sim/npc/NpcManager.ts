// Autonomous AI pilots for non-player Great Lakes fleet traffic (LOS guidance, curved-arc shoal/lock/berth checks,
// COLREGs CPA avoidance, squat governor, grounding recovery, and recycling).

import type { NpcFleetEntry, SpawnSpec } from '../../shared/messages';
import type { ControlInput, CouplingType } from '../../shared/types';
import { DEG, KNOT } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import type { BerthSystem } from '../berths/BerthSystem';
import { clamp, approach, wrapPi } from '../core/math';
import { closestPointsOnSegments } from '../damage/Collision';
import type { Environment } from '../environment/Environment';
import { computeSquat } from '../hydro/Squat';
import { effectiveHullRegime } from '../hydro/WakePhysics';
import type { LockSystem } from '../locks/LockSystem';
import { worldToLockWithFrame } from '../locks/SooLocksSpec';
import { isCouplingActive } from '../tugbarge/CouplingLimits';
import type { TugBargeUnit } from '../tugbarge/TugBargeUnit';
import type { Vessel } from '../vessel/Vessel';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { Geo, LakeId } from '../world/Geo';
import {
  buildNpcRouteForSlot,
  buildRecreationalNpcRouteForSlot,
  isHullFootprintSafe,
  isLockExclusionPoint,
  type ExistingVesselMotion,
  type NpcRoutePlan,
} from './NpcRoutes';
import {
  MODERATE_SEAWORTHY_REC_IDS,
  RECREATIONAL_NPC_VESSELS,
  isRecreationalNpcVesselId,
  targetRecreationalNpcCount,
} from './RecreationalVessels';

const AI_TICK_INTERVAL_S = 0.1;
const RECYCLE_MAX_DIST_M = 24_000;
const RECYCLE_REC_MAX_DIST_M = 14_000;
const RECYCLE_STUCK_S = 45;
const RECYCLE_SUNK_S = 28;
const AVOID_HOLD_S = 6.0;
const WHISTLE_RANGE_M = 850;
const WHISTLE_COOLDOWN_S = 180;

const COMMERCIAL_CANDIDATE_OFFSETS_DEG = [0, 15, -15, 30, -30, 48, -48, 70, -70, 95, -95, 125, -125, 155, -155] as const;
const NARROW_CANDIDATE_OFFSETS_DEG = [0, 8, -8, 16, -16, 26, -26, 40, -40, 60, -60, 90, -90] as const;
const CANDIDATE_SPEED_FACTORS_THREAT = [1.0, 0.55, 0.2] as const;
const CANDIDATE_SPEED_FACTORS_CLEAR = [1.0, 0.55] as const;

export interface NpcWorldHost {
  readonly lake: LakeId;
  readonly time: number;
  readonly geo: Geo;
  readonly depthField: DepthField | null;
  readonly env: Environment;
  readonly vessels: ReadonlyMap<string, Vessel>;
  readonly units: ReadonlyMap<string, TugBargeUnit>;
  readonly lockSystem?: LockSystem | null;
  readonly berthSystem?: BerthSystem | null;
  setControls(id: string, input: ControlInput): void;
  spawnNpcVessel(id: string, def: VesselDefinition, spawn: SpawnSpec): Vessel;
  spawnNpcTugBarge(
    id: string,
    tugDef: VesselDefinition,
    bargeDef: VesselDefinition,
    coupling: CouplingType,
    spawn: SpawnSpec,
    hawserLengthM?: number,
  ): TugBargeUnit;
  despawnVesselOrUnit(id: string): void;
}

/** Returns false for empty entries or hawser-coupled tows (excluded from NPC traffic). */
export function isEligibleNpcEntry(entry: NpcFleetEntry): boolean {
  if (!entry.vessel && !entry.tugBarge) return false;
  if (entry.tugBarge?.coupling === 'hawser') return false;
  return true;
}

function isHumanVesselId(id: string): boolean {
  return !id.startsWith('npc:');
}

function findReferencePlayer(host: NpcWorldHost): Vessel | undefined {
  const direct = host.vessels.get('player');
  if (direct) return direct;
  for (const [id, v] of host.vessels) {
    if (isHumanVesselId(id)) return v;
  }
  return undefined;
}

interface NpcAgent {
  entry: NpcFleetEntry;
  vesselId: string;
  route: NpcRoutePlan;
  totalLengthM: number;
  beamM: number;
  maxDraftM: number;
  blockCoeff: number;
  maxRudderRad: number;
  stuckTimerS: number;
  sunkTimerS: number;
  whistleRemS: number;
  whistleCooldownS: number;
  sweepPhase: number;
  avoidTurnSign: -1 | 0 | 1;
  avoidHoldS: number;
  avoidTargetId: string | null;
  avoidReason: 'none' | 'vessel' | 'shoal';
  prevRudderCmd: number;
  transitFinished: boolean;
}

interface ArcSafetyResult {
  firstUnsafeDistM: number;
  minDepth: number;
  minMargin: number;
  unloadedHit: boolean;
}

interface ThreatTarget {
  id: string;
  isHuman: boolean;
  east: number;
  north: number;
  ve: number;
  vn: number;
  psi: number;
  speedMs: number;
  L: number;
  B: number;
  desiredGapM: number;
  relBrg: number;
  currentGap: number;
  minGap: number;
  tCpa: number;
  tCpaUnclamped: number;
  colregSide: -1 | 0 | 1;
  isBowCross: boolean;
  forbidPort: boolean;
  closingSpeed: number;
  active: boolean;
}

function preSpoolUnderway(v: Vessel, throttle: number): void {
  v.setInput({ throttle, rudder: 0, thruster: 0 });
  v.act.rpm = v.def.driveUnits.map((d) => throttle * d.propeller.maxRpm);
}

function entryDimensions(entry: NpcFleetEntry): {
  totalLengthM: number;
  beamM: number;
  maxDraftM: number;
  blockCoeff: number;
  maxRudderRad: number;
} {
  if (entry.tugBarge) {
    const tug = entry.tugBarge.tug;
    const barge = entry.tugBarge.barge;
    return {
      totalLengthM: tug.dimensions.length + barge.dimensions.length,
      beamM: Math.max(tug.dimensions.beam, barge.dimensions.beam),
      maxDraftM: Math.max(tug.dimensions.draft, barge.dimensions.draft),
      blockCoeff: barge.dimensions.blockCoefficient,
      maxRudderRad: Math.max(...tug.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
    };
  }
  const v = entry.vessel!;
  return {
    totalLengthM: v.dimensions.length,
    beamM: v.dimensions.beam,
    maxDraftM: v.dimensions.draft,
    blockCoeff: v.dimensions.blockCoefficient,
    maxRudderRad: Math.max(...v.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
  };
}

function weatherThrottleScale(weatherId: string): number {
  switch (weatherId) {
    case 'storm':
      return 0.36;
    case 'gale':
      return 0.5;
    case 'rough':
      return 0.58;
    default:
      return 0.68;
  }
}

/**
 * Finds the highest speed <= maxSpeedKn such that static UKC minus Barrass squat stays >= minSquatUkcM.
 * Returns null if static water cannot support even minimum headway clearance.
 */
function computeSquatSafeSpeedKn(
  minWaterDepthM: number,
  draftM: number,
  Cb: number,
  lengthM: number,
  maxSpeedKn: number,
  minSquatUkcM: number,
  isPlaning: boolean,
): number | null {
  const staticUkc = minWaterDepthM - draftM;
  if (staticUkc < Math.min(0.35, minSquatUkcM)) return null;
  if (isPlaning) return maxSpeedKn;
  let best = Math.min(3.5, maxSpeedKn);
  const startKn = maxSpeedKn;
  for (let kn = startKn; kn >= 3.5; kn -= 0.5) {
    const sq = computeSquat(kn * KNOT, minWaterDepthM, draftM, Cb, lengthM);
    if (staticUkc - sq.maxBowSquat >= minSquatUkcM) {
      best = kn;
      break;
    }
  }
  // Check even the 3.5 kn floor doesn't bottom out.
  const floorSq = computeSquat(best * KNOT, minWaterDepthM, draftM, Cb, lengthM);
  if (staticUkc - floorSq.maxBowSquat < 0.25) {
    const crawlSq = computeSquat(2.5 * KNOT, minWaterDepthM, draftM, Cb, lengthM);
    if (staticUkc - crawlSq.maxBowSquat < 0.2) return null;
    return 2.5;
  }
  return best;
}

function capsuleGapAtOffset(
  aE: number,
  aN: number,
  aPsi: number,
  aL: number,
  aB: number,
  bE: number,
  bN: number,
  bPsi: number,
  bL: number,
  bB: number,
): number {
  const ha = Math.max(0, (aL - aB) * 0.5);
  const hb = Math.max(0, (bL - bB) * 0.5);
  const faE = Math.sin(aPsi);
  const faN = Math.cos(aPsi);
  const fbE = Math.sin(bPsi);
  const fbN = Math.cos(bPsi);
  const [caE, caN, cbE, cbN] = closestPointsOnSegments(
    aE - ha * faE,
    aN - ha * faN,
    aE + ha * faE,
    aN + ha * faN,
    bE - hb * fbE,
    bN - hb * fbN,
    bE + hb * fbE,
    bN + hb * fbN,
  );
  return Math.hypot(caE - cbE, caN - cbN) - (aB + bB) * 0.5;
}

export class NpcManager {
  private readonly agents = new Map<string, NpcAgent>();
  private readonly recreationalAgents = new Map<string, NpcAgent>();
  private channelWaypoints?: { lat: number; lon: number }[];
  private aiAccumS = 0;
  private nextSlot = 0;
  private recSlotCounter = 0;
  private recEnabled = false;
  private readonly seed = 20261207;

  get agentCount(): number {
    return this.agents.size;
  }

  get recreationalAgentCount(): number {
    return this.recreationalAgents.size;
  }

  get totalAgentCount(): number {
    return this.agents.size + this.recreationalAgents.size;
  }

  hasChoice(choiceId: string): boolean {
    return this.agents.has(choiceId);
  }

  clearAll(host: NpcWorldHost): void {
    for (const agent of this.agents.values()) {
      host.despawnVesselOrUnit(agent.vesselId);
    }
    this.agents.clear();
    for (const agent of this.recreationalAgents.values()) {
      host.despawnVesselOrUnit(agent.vesselId);
    }
    this.recreationalAgents.clear();
    this.aiAccumS = 0;
    this.nextSlot = 0;
    this.recSlotCounter = 0;
    this.recEnabled = false;
  }

  spawnAllExcept(
    playerChoiceId: string,
    fleet: readonly NpcFleetEntry[],
    host: NpcWorldHost,
    channelWaypoints?: readonly { lat: number; lon: number }[],
  ): void {
    this.clearAll(host);
    if (channelWaypoints) {
      this.channelWaypoints = channelWaypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
    }
    for (const entry of fleet) {
      if (entry.choiceId === playerChoiceId) continue;
      if (!isEligibleNpcEntry(entry)) continue;
      this.spawnEntry(entry, host, this.channelWaypoints);
    }
    this.recEnabled = true;
    this.syncRecreationalFleet(host);
  }

  syncRecreationalFleet(host: NpcWorldHost): void {
    if (!this.recEnabled) return;
    const target = targetRecreationalNpcCount(host.lake, host.env.preset);
    if (target <= 0) {
      for (const agent of this.recreationalAgents.values()) {
        host.despawnVesselOrUnit(agent.vesselId);
      }
      this.recreationalAgents.clear();
      return;
    }

    const moderateOnly = host.env.preset.hsM > 0.5 || host.env.preset.windKn > 12;
    if (moderateOnly) {
      for (const [key, agent] of [...this.recreationalAgents.entries()]) {
        const defId = agent.entry.vessel?.id ?? '';
        if (!MODERATE_SEAWORTHY_REC_IDS.has(defId)) {
          host.despawnVesselOrUnit(agent.vesselId);
          this.recreationalAgents.delete(key);
        }
      }
    }

    if (this.recreationalAgents.size > target) {
      const keys = [...this.recreationalAgents.keys()];
      for (let i = keys.length - 1; i >= target; i--) {
        const key = keys[i]!;
        const agent = this.recreationalAgents.get(key);
        if (agent) host.despawnVesselOrUnit(agent.vesselId);
        this.recreationalAgents.delete(key);
      }
      return;
    }

    const pool = moderateOnly
      ? RECREATIONAL_NPC_VESSELS.filter((d) => MODERATE_SEAWORTHY_REC_IDS.has(d.id))
      : RECREATIONAL_NPC_VESSELS;
    if (pool.length === 0) return;

    const maxAttempts = target - this.recreationalAgents.size + 4;
    let attempts = 0;
    while (this.recreationalAgents.size < target && attempts < maxAttempts) {
      attempts++;
      const slot = this.recSlotCounter++;
      const def = pool[slot % pool.length]!;
      const choiceKey = `rec:${slot}`;
      this.spawnRecreationalEntry(choiceKey, def, slot, host);
    }
  }

  private collectExistingPositions(host: NpcWorldHost): [number, number][] {
    const positions: [number, number][] = [];
    for (const v of host.vessels.values()) {
      positions.push([v.state.east, v.state.north]);
    }
    return positions;
  }

  private collectExistingVesselMotions(host: NpcWorldHost): ExistingVesselMotion[] {
    const motions: ExistingVesselMotion[] = [];
    for (const v of host.vessels.values()) {
      if (v.damage.isSunk) continue;
      const sinPsi = Math.sin(v.state.psi);
      const cosPsi = Math.cos(v.state.psi);
      motions.push({
        east: v.state.east,
        north: v.state.north,
        ve: v.state.u * sinPsi + v.state.v * cosPsi,
        vn: v.state.u * cosPsi - v.state.v * sinPsi,
      });
    }
    return motions;
  }

  private spawnRecreationalEntry(
    choiceKey: string,
    def: VesselDefinition,
    slot: number,
    host: NpcWorldHost,
  ): boolean {
    const player = findReferencePlayer(host);
    const playerEast = player?.state.east ?? 0;
    const playerNorth = player?.state.north ?? 0;
    const playerPsi = player?.state.psi ?? 0;
    const existingPositions = this.collectExistingPositions(host);
    const existingVessels = this.collectExistingVesselMotions(host);

    const route = buildRecreationalNpcRouteForSlot(
      host.lake,
      host.geo,
      host.depthField,
      playerEast,
      playerNorth,
      playerPsi,
      def.dimensions.draft,
      existingPositions,
      slot,
      this.seed,
      def.dimensions.length,
      def.dimensions.beam,
      existingVessels,
    );
    if (!route) return false;

    if (host.depthField) {
      const fp = isHullFootprintSafe(
        host.depthField,
        host.geo,
        route.east,
        route.north,
        route.headingDeg * DEG,
        def.dimensions.length,
        def.dimensions.beam,
        def.dimensions.draft + 0.8,
        true,
        host.lake,
      );
      if (!fp.safe) return false;
    }

    const { lat, lon } = host.geo.toLatLon(route.east, route.north);
    const vesselId = `npc:${choiceKey}`;
    const isPlaning = effectiveHullRegime(def) === 'planing';
    const initThrottle = Math.min(weatherThrottleScale(host.env.preset.id), isPlaning ? 0.5 : 0.68);
    const v = host.spawnNpcVessel(vesselId, def, {
      lat,
      lon,
      headingDeg: route.headingDeg,
      speedKn: route.speedKn,
    });
    preSpoolUnderway(v, initThrottle);

    const entry: NpcFleetEntry = { choiceId: choiceKey, vessel: def };
    this.recreationalAgents.set(choiceKey, {
      entry,
      vesselId,
      route,
      totalLengthM: def.dimensions.length,
      beamM: def.dimensions.beam,
      maxDraftM: def.dimensions.draft,
      blockCoeff: def.dimensions.blockCoefficient,
      maxRudderRad: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
      stuckTimerS: 0,
      sunkTimerS: 0,
      whistleRemS: 0,
      whistleCooldownS: 0,
      sweepPhase: slot * 2.17,
      avoidTurnSign: 0,
      avoidHoldS: 0,
      avoidTargetId: null,
      avoidReason: 'none',
      prevRudderCmd: 0,
      transitFinished: false,
    });
    return true;
  }

  despawnByChoice(choiceId: string, host: NpcWorldHost): void {
    const existing = this.agents.get(choiceId);
    const vesselId = existing?.vesselId ?? `npc:${choiceId}`;
    host.despawnVesselOrUnit(vesselId);
    this.agents.delete(choiceId);
  }

  spawnDiscarded(
    entry: NpcFleetEntry,
    host: NpcWorldHost,
    channelWaypoints?: readonly { lat: number; lon: number }[],
  ): void {
    if (!isEligibleNpcEntry(entry)) return;
    if (channelWaypoints) {
      this.channelWaypoints = channelWaypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
    }
    if (this.agents.has(entry.choiceId)) {
      this.despawnByChoice(entry.choiceId, host);
    }
    this.spawnEntry(entry, host, this.channelWaypoints);
  }

  private spawnEntry(
    entry: NpcFleetEntry,
    host: NpcWorldHost,
    channelWaypoints?: readonly { lat: number; lon: number }[],
  ): void {
    if (!isEligibleNpcEntry(entry)) return;
    if (host.lake === 'welland' && entry.vessel && entry.vessel.dimensions.length > 225.55) return;
    const player = findReferencePlayer(host);
    const playerEast = player?.state.east ?? 0;
    const playerNorth = player?.state.north ?? 0;
    const playerPsi = player?.state.psi ?? 0;
    const existingPositions = this.collectExistingPositions(host);
    const existingVessels = this.collectExistingVesselMotions(host);

    const dims = entryDimensions(entry);
    const slot = this.nextSlot++;
    const route = buildNpcRouteForSlot(
      host.lake,
      host.geo,
      host.depthField,
      playerEast,
      playerNorth,
      playerPsi,
      dims.maxDraftM,
      existingPositions,
      slot,
      this.seed,
      channelWaypoints,
      dims.totalLengthM,
      dims.beamM,
      existingVessels,
    );
    if (!route) return;

    const isNarrow = Boolean(route.isNarrowChannel);
    const isPlaning = Boolean(entry.vessel && effectiveHullRegime(entry.vessel) === 'planing');
    let safeSpeedKn =
      host.lake === 'soo' || host.lake === 'welland' ? Math.min(route.speedKn, 6.5) : route.speedKn;

    if (host.depthField) {
      const reqMargin = isNarrow ? 0.38 : 1.0;
      const fp = isHullFootprintSafe(
        host.depthField,
        host.geo,
        route.east,
        route.north,
        route.headingDeg * DEG,
        dims.totalLengthM,
        dims.beamM,
        dims.maxDraftM + reqMargin,
        true,
        host.lake,
      );
      if (!fp.safe) return;

      const squatSafe = computeSquatSafeSpeedKn(
        fp.minDepth,
        dims.maxDraftM,
        dims.blockCoeff,
        dims.totalLengthM,
        safeSpeedKn,
        isNarrow ? 0.35 : 0.75,
        isPlaning,
      );
      if (squatSafe === null) return;
      safeSpeedKn = squatSafe;
    }

    const { lat, lon } = host.geo.toLatLon(route.east, route.north);
    const spawnSpec: SpawnSpec = {
      lat,
      lon,
      headingDeg: route.headingDeg,
      speedKn: safeSpeedKn,
    };

    const vesselId = `npc:${entry.choiceId}`;
    const isDeepStClair = host.lake === 'stclair' && dims.maxDraftM > 7.2;
    const speedRatio = route.speedKn > 0.5 ? clamp(safeSpeedKn / route.speedKn, 0.32, 1.0) : 1.0;
    const baseInitThrottle = Math.min(
      weatherThrottleScale(host.env.preset.id),
      host.lake === 'soo' || host.lake === 'welland' ? 0.5 : 0.68,
      isDeepStClair ? 0.55 : 1,
      isPlaning ? (isNarrow ? 0.28 : 0.38) : 1,
    );
    const initThrottle = Math.max(0.24, baseInitThrottle * speedRatio);

    if (entry.tugBarge) {
      const unit = host.spawnNpcTugBarge(
        vesselId,
        entry.tugBarge.tug,
        entry.tugBarge.barge,
        entry.tugBarge.coupling,
        spawnSpec,
        entry.tugBarge.hawserLengthM,
      );
      preSpoolUnderway(unit.tug, initThrottle);
    } else if (entry.vessel) {
      const v = host.spawnNpcVessel(vesselId, entry.vessel, spawnSpec);
      preSpoolUnderway(v, initThrottle);
    }

    this.agents.set(entry.choiceId, {
      entry,
      vesselId,
      route,
      totalLengthM: dims.totalLengthM,
      beamM: dims.beamM,
      maxDraftM: dims.maxDraftM,
      blockCoeff: dims.blockCoeff,
      maxRudderRad: dims.maxRudderRad,
      stuckTimerS: 0,
      sunkTimerS: 0,
      whistleRemS: 0,
      whistleCooldownS: 0,
      sweepPhase: slot * 1.73,
      avoidTurnSign: 0,
      avoidHoldS: 0,
      avoidTargetId: null,
      avoidReason: 'none',
      prevRudderCmd: 0,
      transitFinished: false,
    });
  }

  update(dt: number, host: NpcWorldHost): void {
    if ((!this.recEnabled && this.agents.size === 0 && this.recreationalAgents.size === 0) || dt <= 0) return;
    this.aiAccumS += dt;
    if (this.aiAccumS < AI_TICK_INTERVAL_S) return;
    const stepDt = this.aiAccumS;
    this.aiAccumS = 0;

    this.syncRecreationalFleet(host);
    if (this.agents.size === 0 && this.recreationalAgents.size === 0) return;

    const refPlayer = findReferencePlayer(host);
    const atmo = host.env.getAtmosphere(host.time);
    const searchlightActive = atmo.navLightFactor > 0.35;
    const baseThrottle = Math.min(
      weatherThrottleScale(host.env.preset.id),
      host.lake === 'soo' ? 0.52 : 0.68,
    );
    const toRecycle: NpcAgent[] = [];
    const recToRecycle: NpcAgent[] = [];

    const allLists: [Iterable<NpcAgent>, NpcAgent[], boolean][] = [
      [this.agents.values(), toRecycle, false],
      [this.recreationalAgents.values(), recToRecycle, true],
    ];
    for (const [iter, recycleBucket, isRec] of allLists) {
      for (const agent of iter) {
        const tug = host.vessels.get(agent.vesselId);
        if (!tug) continue;
        const unit = host.units.get(agent.vesselId);
        const navHull = unit?.isNotchCoupled ? unit.barge : tug;

        if (agent.avoidHoldS > 0) {
          agent.avoidHoldS = Math.max(0, agent.avoidHoldS - stepDt);
          if (agent.avoidHoldS === 0) {
            agent.avoidTurnSign = 0;
            agent.avoidTargetId = null;
            agent.avoidReason = 'none';
          }
        }

        if (agent.whistleRemS > 0) {
          agent.whistleRemS = Math.max(0, agent.whistleRemS - stepDt);
        } else if (agent.whistleCooldownS > 0) {
          agent.whistleCooldownS = Math.max(0, agent.whistleCooldownS - stepDt);
        }

        if (!isRec && !tug.damage.isSunk && agent.whistleCooldownS <= 0 && agent.whistleRemS <= 0) {
          const tVe = tug.state.u * Math.sin(tug.state.psi) + tug.state.v * Math.cos(tug.state.psi);
          const tVn = tug.state.u * Math.cos(tug.state.psi) - tug.state.v * Math.sin(tug.state.psi);
          for (const other of host.vessels.values()) {
            if (other.id === tug.id || other.id === unit?.bargeId || other.damage.isSunk) continue;
            const dE = other.state.east - navHull.state.east;
            const dN = other.state.north - navHull.state.north;
            const dist = Math.hypot(dE, dN);
            if (dist > WHISTLE_RANGE_M || dist < 1e-3) continue;
            const oVe = other.state.u * Math.sin(other.state.psi) + other.state.v * Math.cos(other.state.psi);
            const oVn = other.state.u * Math.cos(other.state.psi) - other.state.v * Math.sin(other.state.psi);
            const closingSpeed = ((tVe - oVe) * dE + (tVn - oVn) * dN) / dist;
            if (closingSpeed > 0.4) {
              agent.whistleRemS = 1.4;
              agent.whistleCooldownS = WHISTLE_COOLDOWN_S;
              break;
            }
          }
        }

        tug.hornActive = !isRec && agent.whistleRemS > 0 && !tug.damage.isSunk;
        if (!isRec && searchlightActive && !tug.damage.isSunk && tug.def.id !== 'great-lakes-barge') {
          tug.searchlightOn = true;
          tug.searchlightYawRad = Math.sin(host.time * 0.22 + agent.sweepPhase) * 0.42;
          tug.searchlightPitchRad = -0.02;
        } else {
          tug.searchlightOn = false;
          tug.searchlightYawRad = 0;
          tug.searchlightPitchRad = 0;
        }

        const speedMs = Math.hypot(tug.state.u, tug.state.v);
        const isAnyGrounded = tug.damage.isGrounded || Boolean(unit?.barge.damage.isGrounded);
        const isAnyBroken = tug.damage.isBroken || Boolean(unit?.barge.damage.isBroken);
        const isAnySunk = tug.damage.isSunk || Boolean(unit?.barge.damage.isSunk);
        const isCouplingLost = Boolean(unit && !isCouplingActive(unit.coupling.status));
        const isActivelyFlooding =
          tug.damage.extraBreachArea > 0 ||
          Boolean(unit?.barge.damage.extraBreachArea && unit.barge.damage.extraBreachArea > 0);
        const isHeavilyFlooded =
          tug.damage.floodFraction > 0.25 ||
          Boolean(unit?.barge.damage.floodFraction && unit.barge.damage.floodFraction > 0.25);

        if (isAnySunk) {
          agent.sunkTimerS += stepDt;
        } else {
          agent.sunkTimerS = 0;
        }
        if (!isAnySunk && isActivelyFlooding) {
          agent.stuckTimerS = 0;
        } else if (isCouplingLost) {
          agent.stuckTimerS += stepDt * 3;
        } else if (speedMs < 0.35 || isAnyGrounded || isAnyBroken) {
          agent.stuckTimerS += stepDt;
        } else {
          agent.stuckTimerS = Math.max(0, agent.stuckTimerS - stepDt);
        }

        const maxDist = isRec ? RECYCLE_REC_MAX_DIST_M : RECYCLE_MAX_DIST_M;
        const tooFar =
          refPlayer !== undefined &&
          Math.hypot(tug.state.east - refPlayer.state.east, tug.state.north - refPlayer.state.north) > maxDist;
        if (
          agent.transitFinished ||
          tooFar ||
          agent.stuckTimerS >= RECYCLE_STUCK_S ||
          agent.sunkTimerS >= RECYCLE_SUNK_S
        ) {
          recycleBucket.push(agent);
          continue;
        }

        if (isAnySunk || isAnyBroken || isHeavilyFlooded) {
          if (!isRec && !isAnySunk && tug.damage.torpedoHits > 0 && agent.whistleRemS <= 0 && agent.whistleCooldownS <= 0) {
            agent.whistleRemS = 2.5;
            agent.whistleCooldownS = 20;
          }
          host.setControls(agent.vesselId, { throttle: 0, rudder: 0, thruster: 0 });
          continue;
        }

        this.guideAgent(agent, tug, unit, navHull, host, baseThrottle, stepDt);
      }
    }

    for (const agent of toRecycle) {
      this.despawnByChoice(agent.entry.choiceId, host);
      this.spawnDiscarded(agent.entry, host, this.channelWaypoints);
    }
    if (recToRecycle.length > 0) {
      for (const agent of recToRecycle) {
        host.despawnVesselOrUnit(agent.vesselId);
        this.recreationalAgents.delete(agent.entry.choiceId);
      }
      this.syncRecreationalFleet(host);
    }
  }

  private isNearBerthQuay(host: NpcWorldHost, se: number, sn: number): boolean {
    const berths = host.berthSystem?.berths;
    if (!berths || berths.length === 0) return false;
    for (let i = 0; i < berths.length; i++) {
      const b = berths[i]!;
      const reach = b.spec.lengthM * 0.6 + 120;
      const dE = se - b.frame.originEast;
      const dN = sn - b.frame.originNorth;
      if (dE * dE + dN * dN > reach * reach) continue;
      const [bs, bt] = worldToLockWithFrame(se, sn, b.frame);
      if (Math.abs(bs) <= b.spec.lengthM * 0.5 + 25) {
        const waterDist = bt * b.spec.waterNormalSide;
        if (waterDist <= 15 && waterDist >= -60) return true;
      }
    }
    return false;
  }

  private evalArcSafety(
    agent: NpcAgent,
    host: NpcWorldHost,
    e: number,
    n: number,
    psi: number,
    candPsi: number,
    evalSpeedMs: number,
    minSafeDepth: number,
    distHorizon: number,
    lateralPad: number,
  ): ArcSafetyResult {
    const df = host.depthField;
    const hasBerths = Boolean(host.berthSystem && host.berthSystem.berths.length > 0);
    const L = agent.totalLengthM;
    const B = agent.beamM;
    const steps = 8;
    const startDist = 0.5 * L + 12;
    const endDist = Math.max(startDist + 40, distHorizon);
    const ds = (endDist - startDist) / steps;
    const effSpeed = Math.max(evalSpeedMs, 2.0);
    const dtStep = ds / effSpeed;
    const maxOmega = clamp((0.11 * effSpeed) / Math.max(L, 10), 0.0016, 0.3);
    const halfSpan = 0.55 * B + lateralPad;

    let pe = e;
    let pn = n;
    let pPsi = psi;
    // Advance from midship to bow along current heading first.
    pe += Math.sin(pPsi) * startDist;
    pn += Math.cos(pPsi) * startDist;

    let firstUnsafeDistM = Infinity;
    let minDepth = 999;
    let minMargin = 999;
    let unloadedHit = false;

    for (let i = 0; i <= steps; i++) {
      const dist = startDist + i * ds;
      const rightE = Math.cos(pPsi);
      const rightN = -Math.sin(pPsi);

      for (const lat of [0, -halfSpan, halfSpan]) {
        const se = pe + rightE * lat;
        const sn = pn + rightN * lat;
        if (isLockExclusionPoint(host.lake, se, sn, true) || (hasBerths && this.isNearBerthQuay(host, se, sn))) {
          if (dist < firstUnsafeDistM) firstUnsafeDistM = dist;
          minDepth = Math.min(minDepth, -5);
          minMargin = Math.min(minMargin, -10);
          continue;
        }
        if (df) {
          const h = df.sampleDepthLocal(host.geo, se, sn);
          if (h === null) {
            unloadedHit = true;
            if (dist < firstUnsafeDistM) firstUnsafeDistM = dist;
            minMargin = Math.min(minMargin, -2);
          } else {
            if (h < minDepth) minDepth = h;
            const margin = h - minSafeDepth;
            if (margin < minMargin) minMargin = margin;
            if (h < minSafeDepth && dist < firstUnsafeDistM) {
              firstUnsafeDistM = dist;
            }
          }
        }
      }

      if (i < steps) {
        const err = wrapPi(candPsi - pPsi);
        const turn = clamp(err, -maxOmega * dtStep, maxOmega * dtStep);
        pPsi = wrapPi(pPsi + turn);
        pe += Math.sin(pPsi) * ds;
        pn += Math.cos(pPsi) * ds;
      }
    }

    return { firstUnsafeDistM, minDepth, minMargin, unloadedHit };
  }

  private guideGroundingRecovery(
    agent: NpcAgent,
    ctrl: Vessel,
    navHull: Vessel,
    host: NpcWorldHost,
  ): void {
    const e = navHull.state.east;
    const n = navHull.state.north;
    const psi = navHull.state.psi;
    let escapePsi = wrapPi(psi + Math.PI);

    if (host.depthField) {
      const df = host.depthField;
      const [ge, gn] = df.sampleGradientLocal(host.geo, e, n, Math.max(25, agent.beamM));
      let bestDepth = -999;
      let bestAng = escapePsi;
      const probeDist = Math.max(40, agent.totalLengthM * 0.55);
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const se = e + probeDist * Math.sin(ang);
        const sn = n + probeDist * Math.cos(ang);
        if (isLockExclusionPoint(host.lake, se, sn, true)) continue;
        const d = df.sampleDepthLocal(host.geo, se, sn);
        if (d !== null && d > bestDepth) {
          bestDepth = d;
          bestAng = ang;
        }
      }
      if (bestDepth > -900) {
        escapePsi = bestAng;
      } else if (Math.hypot(ge, gn) > 1e-4) {
        escapePsi = Math.atan2(ge, gn);
      }
    }

    const err = wrapPi(escapePsi - psi);
    if (Math.cos(err) < -0.2) {
      host.setControls(agent.vesselId, {
        throttle: -0.75,
        rudder: 0,
        thruster: err === 0 ? 0 : Math.sign(err) * 0.8,
      });
    } else {
      host.setControls(agent.vesselId, {
        throttle: 0.28,
        rudder: clamp(Math.sign(err) * agent.maxRudderRad, -agent.maxRudderRad, agent.maxRudderRad),
        thruster: Math.abs(ctrl.state.u) < 2.2 ? Math.sign(err) * 0.8 : 0,
      });
    }
    agent.prevRudderCmd = 0;
  }

  private collectThreats(
    agent: NpcAgent,
    ctrl: Vessel,
    unit: TugBargeUnit | undefined,
    navHull: Vessel,
    host: NpcWorldHost,
    isRec: boolean,
    isNarrow: boolean,
  ): ThreatTarget[] {
    const e = navHull.state.east;
    const n = navHull.state.north;
    const psi = navHull.state.psi;
    const L = agent.totalLengthM;
    const B = agent.beamM;
    const ownVe = ctrl.state.u * Math.sin(ctrl.state.psi) + ctrl.state.v * Math.cos(ctrl.state.psi);
    const ownVn = ctrl.state.u * Math.cos(ctrl.state.psi) - ctrl.state.v * Math.sin(ctrl.state.psi);
    const maxTcpa = isRec ? 90 : 180;
    const baseDetectRange = isRec ? 1400 : Math.max(2400, L * 4.5);

    const threats: ThreatTarget[] = [];

    const evalCandidate = (
      id: string,
      isHuman: boolean,
      oE: number,
      oN: number,
      oPsi: number,
      oVe: number,
      oVn: number,
      oL: number,
      oB: number,
    ): void => {
      const dE = oE - e;
      const dN = oN - n;
      const range = Math.hypot(dE, dN);
      const detectRange = isHuman
        ? Math.max(baseDetectRange, (L + oL) * 4.5) * 1.3
        : Math.max(baseDetectRange, (L + oL) * 4.5);
      if (range > detectRange || range < 1e-3) return;

      const rvx = oVe - ownVe;
      const rvy = oVn - ownVn;
      const rv2 = rvx * rvx + rvy * rvy;
      const tCpaUnclamped = rv2 > 1e-4 ? -(dE * rvx + dN * rvy) / rv2 : 0;
      const tCpa = clamp(tCpaUnclamped, 0, maxTcpa);

      const currentGap = capsuleGapAtOffset(e, n, psi, L, B, oE, oN, oPsi, oL, oB);
      let minGap = currentGap;
      if (tCpa > 0.1) {
        const halfT = tCpa * 0.5;
        const midGap = capsuleGapAtOffset(
          e + ownVe * halfT,
          n + ownVn * halfT,
          psi,
          L,
          B,
          oE + oVe * halfT,
          oN + oVn * halfT,
          oPsi,
          oL,
          oB,
        );
        const cpaGap = capsuleGapAtOffset(
          e + ownVe * tCpa,
          n + ownVn * tCpa,
          psi,
          L,
          B,
          oE + oVe * tCpa,
          oN + oVn * tCpa,
          oPsi,
          oL,
          oB,
        );
        minGap = Math.min(currentGap, midGap, cpaGap);
      }

      const desiredGapM = isNarrow
        ? isHuman
          ? Math.max(55, 1.3 * (B + oB))
          : Math.max(38, 0.95 * (B + oB))
        : isHuman
          ? isRec
            ? 220
            : Math.max(240, 0.75 * Math.max(L, oL))
          : isRec
            ? 130
            : Math.max(165, 0.5 * Math.max(L, oL));

      const relBrg = wrapPi(Math.atan2(dE, dN) - psi);
      const otherSpeed = Math.hypot(oVe, oVn);
      const hdgDiff = Math.abs(wrapPi(oPsi - psi));
      const closingSpeed = ((ownVe - oVe) * dE + (ownVn - oVn) * dN) / range;

      // Ignore vessels comfortably astern and opening/stationary.
      if (Math.abs(relBrg) > 125 * DEG && currentGap > desiredGapM * 0.7 && closingSpeed <= 0.2) return;

      // Classify COLREGs preferred passing side (+1 starboard turn, -1 port turn).
      let colregSide: -1 | 0 | 1 = 1;
      let isBowCross = false;
      let forbidPort = false;
      const isNearHeadOn = Math.abs(relBrg) < 35 * DEG && hdgDiff > 125 * DEG;
      if (otherSpeed <= 0.6 || hdgDiff < 35 * DEG) {
        // Overtaking or stationary: pass around on the clear/natural side.
        colregSide = relBrg > 8 * DEG ? -1 : relBrg < -8 * DEG ? 1 : 1;
      } else if (isNearHeadOn) {
        // Head-on / near-head-on (Rule 14): both alter course to starboard (port-to-port pass).
        colregSide = 1;
        forbidPort = true;
      } else if (relBrg >= 10 * DEG && relBrg <= 115 * DEG) {
        // Crossing — other on starboard bow (Rule 15 give-way): turn STARBOARD to pass astern.
        colregSide = 1;
        isBowCross = true;
        forbidPort = true;
      } else if (relBrg <= -10 * DEG && relBrg >= -115 * DEG) {
        // Crossing — other on port bow (Rule 17(c)): do not alter course to port for a vessel on port side.
        colregSide = 1;
        isBowCross = isHuman;
        forbidPort = true;
      }

      const wasHeldTarget = agent.avoidTargetId === id && agent.avoidHoldS > 0;
      const engaged =
        minGap < desiredGapM && (closingSpeed > -0.15 || currentGap < desiredGapM * 1.15);
      const stayHeld =
        wasHeldTarget && !(minGap > desiredGapM * 1.55 || (tCpaUnclamped <= -3 && currentGap > desiredGapM * 1.05));

      // Stand-on relief for NPC-vs-NPC crossing unless near-head-on or very close.
      const isStandOnHoldOff =
        !isHuman &&
        !wasHeldTarget &&
        !isNearHeadOn &&
        otherSpeed > 0.6 &&
        relBrg <= -15 * DEG &&
        relBrg >= -105 * DEG &&
        minGap > desiredGapM * 0.65 &&
        tCpa > 35;

      const active = (engaged || stayHeld) && !isStandOnHoldOff;
      if (!active) return;

      threats.push({
        id,
        isHuman,
        east: oE,
        north: oN,
        ve: oVe,
        vn: oVn,
        psi: oPsi,
        speedMs: otherSpeed,
        L: oL,
        B: oB,
        desiredGapM,
        relBrg,
        currentGap,
        minGap,
        tCpa,
        tCpaUnclamped,
        colregSide,
        isBowCross,
        forbidPort,
        closingSpeed,
        active,
      });
    };

    for (const other of host.vessels.values()) {
      if (other.id === ctrl.id || other.id === unit?.bargeId || other.damage.isSunk) continue;
      const oVe = other.state.u * Math.sin(other.state.psi) + other.state.v * Math.cos(other.state.psi);
      const oVn = other.state.u * Math.cos(other.state.psi) - other.state.v * Math.sin(other.state.psi);
      evalCandidate(
        other.id,
        isHumanVesselId(other.id),
        other.state.east,
        other.state.north,
        other.state.psi,
        oVe,
        oVn,
        other.L,
        other.B,
      );
    }

    // Add virtual midpoint threat for any other vessel's active hawser towline so NPCs never cut between tug & barge.
    for (const otherUnit of host.units.values()) {
      if (otherUnit.id === unit?.id) continue;
      if (otherUnit.couplingType !== 'hawser' || !isCouplingActive(otherUnit.coupling.status)) continue;
      if (otherUnit.tug.damage.isSunk || otherUnit.barge.damage.isSunk) continue;
      const midE = 0.5 * (otherUnit.tug.state.east + otherUnit.barge.state.east);
      const midN = 0.5 * (otherUnit.tug.state.north + otherUnit.barge.state.north);
      const tVe =
        otherUnit.tug.state.u * Math.sin(otherUnit.tug.state.psi) +
        otherUnit.tug.state.v * Math.cos(otherUnit.tug.state.psi);
      const tVn =
        otherUnit.tug.state.u * Math.cos(otherUnit.tug.state.psi) -
        otherUnit.tug.state.v * Math.sin(otherUnit.tug.state.psi);
      const span = Math.hypot(
        otherUnit.tug.state.east - otherUnit.barge.state.east,
        otherUnit.tug.state.north - otherUnit.barge.state.north,
      );
      const wirePsi = Math.atan2(
        otherUnit.tug.state.east - otherUnit.barge.state.east,
        otherUnit.tug.state.north - otherUnit.barge.state.north,
      );
      evalCandidate(
        `${otherUnit.id}:hawser-span`,
        isHumanVesselId(otherUnit.id),
        midE,
        midN,
        wirePsi,
        tVe,
        tVn,
        Math.max(span, otherUnit.tug.L + otherUnit.barge.L),
        Math.max(otherUnit.tug.B, otherUnit.barge.B) + 12,
      );
    }

    return threats;
  }

  private guideAgent(
    agent: NpcAgent,
    ctrl: Vessel,
    unit: TugBargeUnit | undefined,
    navHull: Vessel,
    host: NpcWorldHost,
    baseThrottle: number,
    stepDt: number,
  ): void {
    const isAnyGrounded = ctrl.damage.isGrounded || Boolean(unit?.barge.damage.isGrounded);
    if (isAnyGrounded) {
      this.guideGroundingRecovery(agent, ctrl, navHull, host);
      return;
    }

    const { route } = agent;
    const wps = route.waypoints;
    const nWps = wps.length;
    if (nWps < 2) return;

    const e = navHull.state.east;
    const n = navHull.state.north;
    const psi = navHull.state.psi;
    const L = agent.totalLengthM;
    const isRec = isRecreationalNpcVesselId(agent.vesselId);
    const isNarrow = Boolean(route.isNarrowChannel);

    const targetIdx = clamp(route.wpIndex, 0, nWps - 1);
    const prevIdx =
      route.loopMode === 'loop'
        ? (targetIdx - 1 + nWps) % nWps
        : clamp(targetIdx - route.direction, 0, nWps - 1);
    const [ax, ay] = wps[prevIdx]!;
    const [bx, by] = wps[targetIdx]!;

    const dx = bx - ax;
    const dy = by - ay;
    const segLen = Math.hypot(dx, dy);
    const tx = segLen > 1e-3 ? dx / segLen : Math.sin(psi);
    const ty = segLen > 1e-3 ? dy / segLen : Math.cos(psi);
    const sProj = segLen > 1e-3 ? ((e - ax) * dx + (n - ay) * dy) / segLen : 0;
    const xte = segLen > 1e-3 ? (e - ax) * ty - (n - ay) * tx : 0;

    const acceptR = isRec
      ? Math.max(45, L * 3.5)
      : isNarrow
        ? Math.max(120, Math.min(220, L * 0.8))
        : Math.max(200, L * 1.1);
    const atEndOfSeg = Math.hypot(bx - e, by - n) <= acceptR || (segLen > 1 && sProj >= segLen - acceptR * 0.4);
    if (atEndOfSeg) {
      if (route.loopMode === 'loop') {
        route.wpIndex = (targetIdx + 1) % nWps;
      } else if (route.loopMode === 'transit') {
        const nextIdx = targetIdx + route.direction;
        if (nextIdx >= nWps || nextIdx < 0) {
          agent.transitFinished = true;
          host.setControls(agent.vesselId, { throttle: 0, rudder: 0, thruster: 0 });
          return;
        }
        route.wpIndex = nextIdx;
      } else {
        const nextIdx = targetIdx + route.direction;
        if (nextIdx >= nWps) {
          route.direction = -1;
          route.wpIndex = Math.max(0, nWps - 2);
        } else if (nextIdx < 0) {
          route.direction = 1;
          route.wpIndex = Math.min(nWps - 1, 1);
        } else {
          route.wpIndex = nextIdx;
        }
      }
    }

    // Fossen LOS heading + damped leeway/crab compensation
    const segPsi = Math.atan2(tx, ty);
    const lookahead = isRec
      ? clamp(L * 4.0, 50, 110)
      : isNarrow
        ? clamp(L * 0.9, 100, 240)
        : clamp(L * 1.7, 220, 500);
    const crabComp = clamp(-0.6 * Math.atan2(navHull.state.v, Math.max(navHull.state.u, 1.0)), -15 * DEG, 15 * DEG);
    const routePsi = wrapPi(segPsi + Math.atan2(-xte, lookahead) + crabComp);

    // Upcoming bend detection for speed moderation
    let bendAngle = 0;
    const lookWpIdx =
      route.loopMode === 'loop' ? (route.wpIndex + 1) % nWps : clamp(route.wpIndex + route.direction, 0, nWps - 1);
    if (lookWpIdx !== route.wpIndex) {
      const [cx, cy] = wps[route.wpIndex]!;
      const [nx, ny] = wps[lookWpIdx]!;
      const nextLen = Math.hypot(nx - cx, ny - cy);
      if (nextLen > 10 && Math.hypot(cx - e, cy - n) < lookahead * 2.4) {
        bendAngle = Math.abs(wrapPi(Math.atan2(nx - cx, ny - cy) - segPsi));
      }
    }

    const isPlaning = effectiveHullRegime(ctrl.def) === 'planing';
    const isDeepStClair = host.lake === 'stclair' && agent.maxDraftM > 7.2;
    let baseVesselThrottle = isRec
      ? Math.min(weatherThrottleScale(host.env.preset.id), isPlaning ? 0.52 : 0.72)
      : Math.min(
          baseThrottle,
          isDeepStClair ? 0.55 : 1,
          isPlaning ? (isNarrow ? 0.28 : 0.38) : 1,
        );
    if (host.lake === 'welland') {
      baseVesselThrottle = Math.min(baseVesselThrottle, isPlaning ? 0.26 : 0.52);
    }
    if (bendAngle > 18 * DEG) {
      baseVesselThrottle = Math.min(baseVesselThrottle, isRec ? 0.5 : 0.44);
    }

    // Live Squat/UKC governor
    const speedFwd = Math.max(ctrl.state.u, 0);
    if (navHull.depth !== null && !isPlaning) {
      const staticUkc = navHull.depth - agent.maxDraftM;
      const targetMinUkc = isNarrow ? 0.65 : isRec ? 1.0 : 1.2;
      if (navHull.ukc !== null && navHull.ukc < targetMinUkc) {
        const sq = computeSquat(speedFwd, navHull.depth, agent.maxDraftM, agent.blockCoeff, L);
        if (sq.maxBowSquat > staticUkc * 0.45 || navHull.ukc < (isNarrow ? 0.45 : 0.85)) {
          const factor = clamp((navHull.ukc - 0.15) / targetMinUkc, 0.28, 0.85);
          baseVesselThrottle = Math.min(baseVesselThrottle, factor * (isNarrow ? 0.55 : 0.65));
        }
      }
    }

    const estCruiseSpeedMs = Math.max(speedFwd, route.speedKn * KNOT * 0.7, 2.5);
    const estSquat =
      navHull.depth !== null && !isPlaning
        ? computeSquat(estCruiseSpeedMs, navHull.depth, agent.maxDraftM, agent.blockCoeff, L).maxBowSquat
        : 0;
    const minSafeDepth = isRec
      ? Math.max(agent.maxDraftM + 1.2, 2.8)
      : isNarrow
        ? agent.maxDraftM + estSquat + 0.35
        : agent.maxDraftM + estSquat + 1.4;
    const distHorizon = isRec
      ? clamp(L * 7.5 + estCruiseSpeedMs * 22, 100, 260)
      : isNarrow
        ? clamp(L * 2.2 + estCruiseSpeedMs * 32, 260, 720)
        : clamp(L * 2.8 + estCruiseSpeedMs * 42, 340, 1050);
    const lateralPad = isNarrow ? 6 : isRec ? 8 : 14;

    const threats = this.collectThreats(agent, ctrl, unit, navHull, host, isRec, isNarrow);
    const routeArc = this.evalArcSafety(
      agent,
      host,
      e,
      n,
      psi,
      routePsi,
      estCruiseSpeedMs,
      minSafeDepth,
      distHorizon,
      lateralPad,
    );

    let desiredPsi = routePsi;
    let desiredThrottle = baseVesselThrottle;

    const hasStaticHazard =
      routeArc.firstUnsafeDistM < Infinity || (!routeArc.unloadedHit && routeArc.minMargin <= 0.4);
    const hasVesselThreat = threats.length > 0;

    if (!hasStaticHazard && !hasVesselThreat && agent.avoidHoldS <= 0) {
      // Fast path: clear water and no vessel conflicts.
      agent.avoidTurnSign = 0;
      agent.avoidTargetId = null;
      agent.avoidReason = 'none';
    } else {
      // Also limit speed when following another vessel in a narrow channel so fast ships never rear-end slow ships.
      if (isNarrow) {
        const leader = threats.find(
          (th) => Math.abs(th.relBrg) < 35 * DEG && th.currentGap < Math.max(280, L * 2.5),
        );
        if (leader) {
          const stopGap = Math.max(95, L * 0.7);
          if (leader.currentGap <= stopGap) {
            baseVesselThrottle = Math.min(baseVesselThrottle, 0);
          } else {
            const followFrac = clamp((leader.currentGap - stopGap) / Math.max(160, L * 1.4), 0.12, 0.85);
            baseVesselThrottle = Math.min(baseVesselThrottle, followFrac * 0.5);
          }
        }
      }
      const offsets = isNarrow ? NARROW_CANDIDATE_OFFSETS_DEG : COMMERCIAL_CANDIDATE_OFFSETS_DEG;
      const speedFactors = hasVesselThreat ? CANDIDATE_SPEED_FACTORS_THREAT : CANDIDATE_SPEED_FACTORS_CLEAR;

      let bestScore = Infinity;
      let bestPsi = routePsi;
      let bestSpeedFactor = 1.0;
      let bestArc = routeArc;
      let bestMinVesselGap = Infinity;
      let bestOffsetSign: -1 | 0 | 1 = 0;
      let bestReason: 'none' | 'vessel' | 'shoal' = 'none';

      const arcCache = new Map<number, ArcSafetyResult>();
      for (const offDeg of offsets) {
        const candPsi = wrapPi(routePsi + offDeg * DEG);
        const turnFromBow = wrapPi(candPsi - psi);
        const offSign: -1 | 0 | 1 = offDeg === 0 ? 0 : offDeg > 0 ? 1 : -1;

        for (const sf of speedFactors) {
          const candSpeedMs = estCruiseSpeedMs * sf;
          let arc = arcCache.get(offDeg);
          if (!arc) {
            arc =
              offDeg === 0
                ? routeArc
                : this.evalArcSafety(
                    agent,
                    host,
                    e,
                    n,
                    psi,
                    candPsi,
                    estCruiseSpeedMs,
                    minSafeDepth,
                    distHorizon,
                    lateralPad,
                  );
            arcCache.set(offDeg, arc);
          }

          // 1. Static hazard cost (dominant — COLREGs never overrides shoal/lock/quay safety).
          let staticCost = 0;
          if (arc.firstUnsafeDistM < Infinity) {
            const closeness = 1 - clamp(arc.firstUnsafeDistM / Math.max(distHorizon, 1), 0, 1);
            staticCost += 5000 + closeness * 15000;
          } else if (arc.minMargin < 0.8) {
            staticCost += (0.8 - arc.minMargin) * 400;
          }
          if (arc.unloadedHit) {
            staticCost += 8000;
          }

          // 2. Vessel collision cost (Priority #2 — evaluates all active threats simultaneously).
          let vesselCost = 0;
          let worstGap = Infinity;
          let colregBonus = 0;
          if (hasVesselThreat) {
            const rolloutSpeedMs = 0.55 * Math.max(speedFwd, 1.5) + 0.45 * candSpeedMs;
            const rudAuthScale = clamp(0.45 + 0.55 * sf, 0.45, 1.0);
            const maxTurnOmega = clamp((0.15 * rolloutSpeedMs * rudAuthScale) / Math.max(L, 10), 0.0018, 0.28);
            for (const th of threats) {
              const tHorizon = Math.max(20, Math.min(th.tCpa > 1 ? th.tCpa * 1.15 : 60, isRec ? 75 : 150));
              let candMinGap = th.currentGap;
              let simE = e;
              let simN = n;
              let simPsi = psi;
              const dtRoll = tHorizon / 4;
              for (let k = 1; k <= 4; k++) {
                const tk = dtRoll * k;
                const hdgDiff = wrapPi(candPsi - simPsi);
                simPsi = wrapPi(simPsi + clamp(hdgDiff, -maxTurnOmega * dtRoll, maxTurnOmega * dtRoll));
                simE += rolloutSpeedMs * Math.sin(simPsi) * dtRoll;
                simN += rolloutSpeedMs * Math.cos(simPsi) * dtRoll;
                const gap = capsuleGapAtOffset(
                  simE,
                  simN,
                  simPsi,
                  L,
                  agent.beamM,
                  th.east + th.ve * tk,
                  th.north + th.vn * tk,
                  th.psi,
                  th.L,
                  th.B,
                );
                if (gap < candMinGap) candMinGap = gap;
              }
              if (candMinGap < worstGap) worstGap = candMinGap;

              const humanWeight = th.isHuman ? 1.8 : 1.0;
              if (candMinGap < th.desiredGapM) {
                const deficit = th.desiredGapM - candMinGap;
                vesselCost += humanWeight * (deficit * 8.0 + (candMinGap <= 0 ? 4500 : 0));
                if (candMinGap < th.desiredGapM * 0.4) {
                  vesselCost += humanWeight * 2200;
                }
              }
              // Strongly discourage port turns in Rule 14 / 15 / 17(c) encounters (still below land/collision costs).
              if (th.forbidPort && offDeg < -8) {
                vesselCost += humanWeight * 4000;
              }
              if (th.colregSide !== 0 && offSign === th.colregSide && Math.abs(offDeg) >= 15) {
                colregBonus -= 55 * humanWeight;
              }
            }
          }

          // 3. Turn commitment hysteresis to prevent left/right chattering.
          let hystCost = 0;
          if (agent.avoidTurnSign !== 0) {
            if (offSign === agent.avoidTurnSign) hystCost -= 110;
            else if (offSign === -agent.avoidTurnSign) hystCost += 180;
            else if (hasVesselThreat && offSign === 0) hystCost += 80;
          }

          // 4. Route & speed deviation cost (Priority #3).
          const routeDevCost = Math.abs(offDeg) * (isNarrow ? 2.4 : 1.35);
          const speedDevCost = (1 - sf) * (hasVesselThreat ? 80 : 140);
          const totalScore = staticCost + vesselCost + colregBonus + hystCost + routeDevCost + speedDevCost;

          if (totalScore < bestScore) {
            bestScore = totalScore;
            bestPsi = candPsi;
            bestSpeedFactor = sf;
            bestArc = arc;
            bestMinVesselGap = worstGap;
            bestOffsetSign = offSign;
            bestReason = staticCost >= vesselCost && staticCost > 0 ? 'shoal' : hasVesselThreat ? 'vessel' : 'none';
          }
        }
      }

      desiredPsi = bestPsi;
      desiredThrottle = baseVesselThrottle * bestSpeedFactor;

      if (bestReason !== 'none') {
        agent.avoidReason = bestReason;
        if (bestOffsetSign !== 0) {
          agent.avoidTurnSign = bestOffsetSign;
        }
        agent.avoidHoldS = AVOID_HOLD_S;
        if (hasVesselThreat) {
          // Track highest-priority active threat for hysteresis release.
          threats.sort((a, b) => {
            if (a.isHuman !== b.isHuman) return a.isHuman ? -1 : 1;
            return a.minGap - b.minGap;
          });
          agent.avoidTargetId = threats[0]!.id;
        }
      }

      // Emergency crash-stop / backing if best candidate still hits an imminent hazard or vessel ahead.
      const imminentStaticDist = isNarrow ? Math.max(85, L * (L > 250 ? 1.35 : 1.1)) : Math.max(85, L * 0.85);
      const imminentStatic = bestArc.firstUnsafeDistM < imminentStaticDist;
      const aheadThreat = threats.find(
        (th) => Math.abs(th.relBrg) < 55 * DEG && th.closingSpeed > 0.25 && th.currentGap < Math.max(200, L * 1.25),
      );
      const giveWayCloseCross = Boolean(
        aheadThreat &&
          aheadThreat.isBowCross &&
          aheadThreat.relBrg > 5 * DEG &&
          bestMinVesselGap < Math.max(80, agent.beamM * 2.5) &&
          aheadThreat.currentGap < Math.max(260, L * 0.9),
      );
      const imminentVessel = isNarrow
        ? Boolean(
            giveWayCloseCross ||
              (aheadThreat &&
                (bestMinVesselGap < Math.max(70, agent.beamM * 2.2) ||
                  aheadThreat.currentGap < Math.max(130, L * 0.55))),
          )
        : Boolean(
            aheadThreat &&
              ((Math.abs(aheadThreat.relBrg) < 35 * DEG && aheadThreat.currentGap < Math.max(95, L * 0.42)) ||
                (giveWayCloseCross && aheadThreat.currentGap < Math.max(160, L * 0.55))),
          );

      if (imminentStatic || imminentVessel) {
        if (ctrl.state.u > 0.35) {
          desiredThrottle = imminentStatic || (aheadThreat && aheadThreat.currentGap < Math.max(85, L * 0.55)) ? -0.95 : -0.75;
        } else {
          // Once nearly stopped clear of a blocking vessel/shoal, hold station instead of backing blindly.
          desiredThrottle = imminentVessel ? 0 : -0.45;
        }
      } else if (
        !isNarrow &&
        bestOffsetSign !== 0 &&
        bestArc.firstUnsafeDistM > distHorizon * 0.7 &&
        hasVesselThreat &&
        !threats.some((t) => t.isBowCross && t.relBrg > 10 * DEG)
      ) {
        desiredThrottle = Math.max(desiredThrottle, Math.min(baseVesselThrottle, 0.48));
      } else if (
        aheadThreat &&
        aheadThreat.currentGap < Math.max(220, L * 1.05) &&
        (isNarrow || bestMinVesselGap < Math.max(120, agent.beamM * 3.5))
      ) {
        desiredThrottle = Math.min(desiredThrottle, 0.25);
      } else if (bestArc.firstUnsafeDistM < distHorizon * 0.7) {
        desiredThrottle = Math.min(desiredThrottle, isNarrow && L > 220 ? 0.22 : 0.35);
      }
    }

    // Physics-scaled PD steering matching Autopilot.ts
    const headingErr = wrapPi(desiredPsi - psi);
    const speedMag = Math.max(Math.abs(ctrl.state.u), 1.8);
    const tau = clamp(L / speedMag, 1.8, 65);
    let kp: number;
    let kd: number;
    let rudLimit: number;
    if (isPlaning) {
      const speedScale = clamp(7.5 / Math.max(speedMag, 7.5), 0.25, 1.0);
      kp = 1.2 * speedScale;
      kd = clamp(0.28 * tau, 0.8, 4.5) * speedScale;
      rudLimit = agent.maxRudderRad * (speedMag > 10 ? 0.5 : 0.85);
    } else {
      kp = 1.65;
      kd = clamp(0.55 * tau, 1.1, 30.0);
      rudLimit = agent.maxRudderRad;
    }

    let rudderCmd = 0;
    if (ctrl.state.u >= -0.25) {
      const rawRudder = clamp(kp * headingErr - kd * ctrl.state.r, -rudLimit, rudLimit);
      const slewRate = isPlaning ? 50 * DEG : 24 * DEG;
      rudderCmd = approach(agent.prevRudderCmd, rawRudder, slewRate * stepDt);
    }
    agent.prevRudderCmd = rudderCmd;

    const needsThruster =
      (Math.abs(ctrl.state.u) < 2.2 && (Math.abs(headingErr) > 22 * DEG || agent.avoidReason !== 'none')) ||
      (Math.abs(ctrl.state.u) < 3.8 && (agent.avoidReason === 'shoal' || desiredThrottle < 0));
    const thruster = needsThruster && Math.abs(headingErr) > 8 * DEG ? Math.sign(headingErr) * 0.75 : 0;

    host.setControls(agent.vesselId, { throttle: desiredThrottle, rudder: rudderCmd, thruster });
  }
}
