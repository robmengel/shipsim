// Autonomous AI pilots for non-player Great Lakes fleet traffic (LOS guidance, shoal whiskers, COLREGs CPA, recycling).

import type { NpcFleetEntry, SpawnSpec } from '../../shared/messages';
import type { ControlInput, CouplingType } from '../../shared/types';
import { DEG } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import { clamp, wrapPi } from '../core/math';
import type { Environment } from '../environment/Environment';
import { effectiveHullRegime } from '../hydro/WakePhysics';
import { worldToLock } from '../locks/SooLocksSpec';
import type { TugBargeUnit } from '../tugbarge/TugBargeUnit';
import type { Vessel } from '../vessel/Vessel';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { Geo, LakeId } from '../world/Geo';
import { buildNpcRouteForSlot, buildRecreationalNpcRouteForSlot, type NpcRoutePlan } from './NpcRoutes';
import {
  MODERATE_SEAWORTHY_REC_IDS,
  RECREATIONAL_NPC_VESSELS,
  isRecreationalNpcVesselId,
  targetRecreationalNpcCount,
} from './RecreationalVessels';

const AI_TICK_INTERVAL_S = 0.1;
const RECYCLE_MAX_DIST_M = 24_000;
const RECYCLE_STUCK_S = 45;
const RECYCLE_SUNK_S = 28;

export interface NpcWorldHost {
  readonly lake: LakeId;
  readonly time: number;
  readonly geo: Geo;
  readonly depthField: DepthField | null;
  readonly env: Environment;
  readonly vessels: ReadonlyMap<string, Vessel>;
  readonly units: ReadonlyMap<string, TugBargeUnit>;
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

interface NpcAgent {
  entry: NpcFleetEntry;
  vesselId: string;
  route: NpcRoutePlan;
  totalLengthM: number;
  maxDraftM: number;
  maxRudderRad: number;
  stuckTimerS: number;
  sunkTimerS: number;
  whistleRemS: number;
  whistleCooldownS: number;
  sweepPhase: number;
}

function preSpoolUnderway(v: Vessel, throttle: number): void {
  v.setInput({ throttle, rudder: 0, thruster: 0 });
  v.act.rpm = v.def.driveUnits.map((d) => throttle * d.propeller.maxRpm);
}

function entryDimensions(entry: NpcFleetEntry): {
  totalLengthM: number;
  maxDraftM: number;
  maxRudderRad: number;
} {
  if (entry.tugBarge) {
    const tug = entry.tugBarge.tug;
    const barge = entry.tugBarge.barge;
    return {
      totalLengthM: tug.dimensions.length + barge.dimensions.length,
      maxDraftM: Math.max(tug.dimensions.draft, barge.dimensions.draft),
      maxRudderRad: Math.max(...tug.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
    };
  }
  const v = entry.vessel!;
  return {
    totalLengthM: v.dimensions.length,
    maxDraftM: v.dimensions.draft,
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

  private spawnRecreationalEntry(
    choiceKey: string,
    def: VesselDefinition,
    slot: number,
    host: NpcWorldHost,
  ): boolean {
    const player = host.vessels.get('player');
    const playerEast = player?.state.east ?? 0;
    const playerNorth = player?.state.north ?? 0;
    const playerPsi = player?.state.psi ?? 0;

    const existingPositions: [number, number][] = [];
    for (const other of this.agents.values()) {
      const ov = host.vessels.get(other.vesselId);
      if (ov) existingPositions.push([ov.state.east, ov.state.north]);
    }
    for (const other of this.recreationalAgents.values()) {
      const ov = host.vessels.get(other.vesselId);
      if (ov) existingPositions.push([ov.state.east, ov.state.north]);
    }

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
    );
    if (!route) return false;

    if (host.depthField) {
      const spawnDepth = host.depthField.sampleDepthLocal(host.geo, route.east, route.north);
      if (spawnDepth !== null && spawnDepth < def.dimensions.draft + 0.6) {
        return false;
      }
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
      maxDraftM: def.dimensions.draft,
      maxRudderRad: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
      stuckTimerS: 0,
      sunkTimerS: 0,
      whistleRemS: 0,
      whistleCooldownS: 0,
      sweepPhase: slot * 2.17,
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
    if (!entry.vessel && !entry.tugBarge) return;
    if (host.lake === 'welland' && entry.vessel && entry.vessel.dimensions.length > 225.55) return;
    const player = host.vessels.get('player');
    const playerEast = player?.state.east ?? 0;
    const playerNorth = player?.state.north ?? 0;
    const playerPsi = player?.state.psi ?? 0;

    const existingPositions: [number, number][] = [];
    for (const other of this.agents.values()) {
      const ov = host.vessels.get(other.vesselId);
      if (ov) existingPositions.push([ov.state.east, ov.state.north]);
    }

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
    );

    if (host.depthField) {
      const spawnDepth = host.depthField.sampleDepthLocal(host.geo, route.east, route.north);
      if (spawnDepth !== null && spawnDepth < dims.maxDraftM + 0.3) {
        return;
      }
    }

    const { lat, lon } = host.geo.toLatLon(route.east, route.north);
    const spawnSpec: SpawnSpec = {
      lat,
      lon,
      headingDeg: route.headingDeg,
      speedKn: host.lake === 'soo' || host.lake === 'welland' ? Math.min(route.speedKn, 6.5) : route.speedKn,
    };

    const vesselId = `npc:${entry.choiceId}`;
    const isPlaning = Boolean(entry.vessel && effectiveHullRegime(entry.vessel) === 'planing');
    const isDeepStClair = host.lake === 'stclair' && dims.maxDraftM > 7.2;
    const initThrottle = Math.min(
      weatherThrottleScale(host.env.preset.id),
      host.lake === 'soo' || host.lake === 'welland' ? 0.5 : 0.68,
      isDeepStClair ? 0.55 : 1,
      isPlaning ? 0.38 : 1,
    );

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
      maxDraftM: dims.maxDraftM,
      maxRudderRad: dims.maxRudderRad,
      stuckTimerS: 0,
      sunkTimerS: 0,
      whistleRemS: 0,
      whistleCooldownS: 0,
      sweepPhase: slot * 1.73,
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

    const player = host.vessels.get('player');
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
            if (dist > 480 || dist < 1e-3) continue;
            const oVe = other.state.u * Math.sin(other.state.psi) + other.state.v * Math.cos(other.state.psi);
            const oVn = other.state.u * Math.cos(other.state.psi) - other.state.v * Math.sin(other.state.psi);
            const closingSpeed = ((tVe - oVe) * dE + (tVn - oVn) * dN) / dist;
            if (closingSpeed > 0.4) {
              agent.whistleRemS = 1.4;
              agent.whistleCooldownS = 180;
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
        const isActivelyFlooding =
          tug.damage.extraBreachArea > 0 || Boolean(unit?.barge.damage.extraBreachArea && unit.barge.damage.extraBreachArea > 0);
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
        } else if (speedMs < 0.35 || isAnyGrounded || isAnyBroken) {
          agent.stuckTimerS += stepDt;
        } else {
          agent.stuckTimerS = Math.max(0, agent.stuckTimerS - stepDt);
        }

        if (player) {
          const maxDist = isRec ? 14_000 : RECYCLE_MAX_DIST_M;
          const distPlayer = Math.hypot(tug.state.east - player.state.east, tug.state.north - player.state.north);
          if (
            distPlayer > maxDist ||
            agent.stuckTimerS >= RECYCLE_STUCK_S ||
            agent.sunkTimerS >= RECYCLE_SUNK_S
          ) {
            recycleBucket.push(agent);
            continue;
          }
        }

        if (isAnySunk || isAnyBroken || isHeavilyFlooded) {
          if (!isRec && !isAnySunk && tug.damage.torpedoHits > 0 && agent.whistleRemS <= 0 && agent.whistleCooldownS <= 0) {
            agent.whistleRemS = 2.5;
            agent.whistleCooldownS = 20;
          }
          host.setControls(agent.vesselId, { throttle: 0, rudder: 0, thruster: 0 });
          continue;
        }

        this.guideAgent(agent, tug, unit, navHull, host, baseThrottle);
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

  private guideAgent(
    agent: NpcAgent,
    ctrl: Vessel,
    unit: TugBargeUnit | undefined,
    navHull: Vessel,
    host: NpcWorldHost,
    baseThrottle: number,
  ): void {
    const { route } = agent;
    const wps = route.waypoints;
    const nWps = wps.length;
    if (nWps < 2) return;

    const e = navHull.state.east;
    const n = navHull.state.north;
    const psi = navHull.state.psi;
    const L = agent.totalLengthM;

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

    const isRec = isRecreationalNpcVesselId(agent.vesselId);
    const acceptR = isRec ? Math.max(45, L * 3.5) : Math.max(200, L * 1.1);
    if (Math.hypot(bx - e, by - n) <= acceptR || (segLen > 1 && sProj >= segLen - acceptR * 0.5)) {
      if (route.loopMode === 'loop') {
        route.wpIndex = (targetIdx + 1) % nWps;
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

    const lookahead = isRec ? Math.max(70, L * 5.0) : Math.max(240, L * 1.9);
    const aimS = segLen > 1e-3 ? Math.min(segLen, Math.max(sProj, 0) + lookahead) : 0;
    const aimE = segLen > 1e-3 ? ax + tx * aimS : bx;
    const aimN = segLen > 1e-3 ? ay + ty * aimS : by;
    let desiredPsi = Math.atan2(aimE - e, aimN - n);
    const isPlaning = effectiveHullRegime(ctrl.def) === 'planing';
    const isDeepStClair = host.lake === 'stclair' && agent.maxDraftM > 7.2;
    let throttle = isRec
      ? Math.min(weatherThrottleScale(host.env.preset.id), isPlaning ? 0.52 : 0.72)
      : Math.min(baseThrottle, isDeepStClair ? 0.55 : 1, isPlaning ? 0.38 : 1);

    // Forward shoal / shoreline whiskers + Soo Locks exclusion awareness
    if (host.depthField) {
      const minSafeDepth = isRec
        ? Math.max(agent.maxDraftM + 1.2, 2.8)
        : host.lake === 'stclair'
          ? agent.maxDraftM + 0.55
          : agent.maxDraftM + 1.4;
      const dNear = isRec ? Math.max(60, L * 4.0) : Math.max(180, L * 1.3);
      const dFar = isRec ? Math.max(150, L * 10.0) : Math.max(420, L * 2.8);
      const sampleMinAlong = (ang: number): number => {
        const ae = Math.sin(ang);
        const an = Math.cos(ang);
        let worst = 999;
        for (const d of [dNear, dFar]) {
          const se = e + d * ae;
          const sn = n + d * an;
          if (host.lake === 'soo' && Math.abs(worldToLock(se, sn)[0]) < 1200) {
            return -5;
          }
          const h = host.depthField!.sampleDepthLocal(host.geo, se, sn);
          if (h !== null && h < worst) worst = h;
        }
        return worst;
      };

      const cDepth = sampleMinAlong(psi);
      if (cDepth < minSafeDepth) {
        let bestOffset = 0;
        let bestDepth = cDepth;
        for (const offDeg of [28, -28, 55, -55, 85, -85]) {
          const d = sampleMinAlong(psi + offDeg * DEG);
          if (d > bestDepth) {
            bestDepth = d;
            bestOffset = offDeg * DEG;
          }
        }
        if (bestOffset !== 0) {
          desiredPsi = psi + bestOffset;
          throttle = Math.min(throttle, 0.42);
        }
      } else {
        const leftD = sampleMinAlong(psi - 32 * DEG);
        const rightD = sampleMinAlong(psi + 32 * DEG);
        if (leftD < minSafeDepth + 0.6 && rightD >= minSafeDepth + 1.5) {
          desiredPsi = psi + 16 * DEG;
        } else if (rightD < minSafeDepth + 0.6 && leftD >= minSafeDepth + 1.5) {
          desiredPsi = psi - 16 * DEG;
        }
      }
    }

    // COLREGs closest-point-of-approach vessel avoidance
    const ownVe = ctrl.state.u * Math.sin(ctrl.state.psi) + ctrl.state.v * Math.cos(ctrl.state.psi);
    const ownVn = ctrl.state.u * Math.cos(ctrl.state.psi) - ctrl.state.v * Math.sin(ctrl.state.psi);
    for (const other of host.vessels.values()) {
      if (other.id === ctrl.id || other.id === unit?.bargeId || other.damage.isSunk) continue;
      const dE = other.state.east - e;
      const dN = other.state.north - n;
      const range = Math.hypot(dE, dN);
      if (range > 1600) continue;

      const relBrg = wrapPi(Math.atan2(dE, dN) - psi);
      if (Math.abs(relBrg) > 105 * DEG) continue;

      const oVe = other.state.u * Math.sin(other.state.psi) + other.state.v * Math.cos(other.state.psi);
      const oVn = other.state.u * Math.cos(other.state.psi) - other.state.v * Math.sin(other.state.psi);
      const rvx = oVe - ownVe;
      const rvy = oVn - ownVn;
      const rv2 = rvx * rvx + rvy * rvy;
      const tCpa = rv2 > 1e-4 ? clamp(-(dE * rvx + dN * rvy) / rv2, 0, 90) : 0;
      const cpaDist = Math.hypot(dE + rvx * tCpa, dN + rvy * tCpa);
      const safeDist = (L + other.L) * 0.55 + Math.max(ctrl.B, other.B) + (isRec ? 55 : 90);

      if (cpaDist < safeDist || range < safeDist) {
        // Favor starboard pass per COLREGs Rules 14/15; reverse briefly if dangerously close dead ahead.
        const avoidSign = relBrg > 35 * DEG ? -1 : 1;
        desiredPsi = psi + avoidSign * 30 * DEG;
        if (range < safeDist * 1.15 && Math.abs(relBrg) < 40 * DEG) {
          throttle = range < (L + other.L) * 0.6 ? -0.35 : Math.min(throttle, 0.25);
        } else {
          throttle = Math.min(throttle, 0.48);
        }
        break;
      }
    }

    const headingErr = wrapPi(desiredPsi - psi);
    const rudder = clamp(1.6 * headingErr - 8.0 * ctrl.state.r, -agent.maxRudderRad, agent.maxRudderRad);
    const thruster = Math.abs(ctrl.state.u) < 1.2 && Math.abs(headingErr) > 35 * DEG ? Math.sign(headingErr) * 0.5 : 0;
    host.setControls(agent.vesselId, { throttle, rudder, thruster });
  }
}
