// Browser localStorage persistence for active voyage state (position, controls, damage, sea state, locks).

import {
  FOG_VISIBILITY_IDS,
  TIME_OF_DAY_IDS,
  isValidFogVisibilityId,
  isValidTimeOfDayId,
  type FogVisibilityId,
  type SerializedRouteWaypoint,
  type TimeOfDayId,
} from '@shipsim/sim-core';
import type { SavedWorldState, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { WEATHER_PRESETS, type WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import {
  LOAD_PRESETS,
  WATER_LEVEL_BY_ID,
  type LoadConditionId,
  type WaterLevelId,
} from '@shipsim/sim-core/sim/vessel/Loading';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortSpawn } from '@shipsim/sim-core/sim/world/Ports';
import type { VesselChoice } from './config';

export const SESSION_STORAGE_KEY = 'shipsim.session.v1';

export interface PersistedSession {
  version: 1;
  savedAtMs: number;
  vesselChoiceId: string;
  spawnId: string;
  lake: LakeId;
  weatherId: WeatherId;
  weatherSeed?: number;
  timeOfDayId?: TimeOfDayId;
  fogId?: FogVisibilityId;
  loadId: LoadConditionId;
  waterLevelId: WaterLevelId;
  waterLevelM: number;
  world: SavedWorldState;
  trail?: [number, number][];
  route?: SerializedRouteWaypoint[];
  routeActiveIndex?: number;
}

const VALID_COUPLING_STATUSES = new Set(['coupled', 'warning', 'disconnected', 'parted']);
const VALID_LOCK_IDS = new Set([
  'poe',
  'macarthur',
  'chicago',
  'welland-1',
  'welland-2',
  'welland-3',
  'welland-4w',
  'welland-4e',
  'welland-5w',
  'welland-5e',
  'welland-6w',
  'welland-6e',
  'welland-7',
  'welland-8',
]);
const VALID_LOCK_PHASES = new Set([
  'idle',
  'equalizing_entry',
  'opening_entry',
  'ready_enter',
  'closing_entry',
  'transferring',
  'opening_exit',
  'ready_exit',
]);
const VALID_LOCK_DIRS = new Set(['downbound', 'upbound']);

function round(v: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

function getDefaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function extractSavedWorldState(snap: WorldSnapshot): SavedWorldState {
  const vessels = snap.vessels
    .filter((v) => !v.isNpc && (v.id === 'player' || v.id === 'player-barge'))
    .map((v) => ({
      id: v.id,
      east: round(v.east, 2),
      north: round(v.north, 2),
      psi: round(v.heading, 5),
      u: round(v.u, 4),
      v: round(v.v, 4),
      r: round(v.r, 4),
      rpm: v.rpm.map((x) => round(x, 1)),
      rudder: v.rudder.map((x) => round(x, 4)),
      thruster: round(v.thruster, 3),
      input: {
        throttle: round(v.input.throttle, 2),
        rudder: round(v.input.rudder, 4),
        thruster: round(v.input.thruster, 3),
      },
      damage: {
        hullIntegrity: round(v.damage.hullIntegrity, 2),
        floodFraction: round(v.damage.floodFraction, 4),
        girderStress: round(v.damage.girderStress, 4),
        girderHogging: v.damage.girderHogging,
        structuralFatigue: round(v.damage.structuralFatigue, 2),
        isGrounded: v.damage.isGrounded,
        isBroken: v.damage.isBroken,
        isSunk: v.damage.isSunk,
      },
      ...(v.cargoFillFrac !== undefined
        ? {
            cargo: {
              commodityId: v.commodityId ?? null,
              fillFrac: round(v.cargoFillFrac, 4),
              targetDraftFactor: round(v.cargoTargetDraftFactor ?? 1, 3),
            },
          }
        : {}),
    }));

  const playerCoupling = snap.couplings.find((c) => c.tugId === 'player');
  const coupling = playerCoupling
    ? {
        status: playerCoupling.status,
        fatigue: round(playerCoupling.fatigue, 2),
      }
    : undefined;

  const locks = snap.locks
    ? {
        activeLockId: snap.locks.activeLockId,
        chambers: snap.locks.locks.map((ch) => ({
          id: ch.id,
          phase: ch.phase,
          direction: ch.direction,
          waterElevationM: round(ch.waterElevationM, 3),
          westGateOpen: round(ch.westGateOpen, 3),
          eastGateOpen: round(ch.eastGateOpen, 3),
          progress: round(ch.progress, 4),
          moored: ch.moored,
        })),
      }
    : undefined;

  const mooredBerthId = snap.harbor?.clearance?.isMoored ? snap.harbor.clearance.berthId : undefined;
  const activeContract = snap.contracts?.active ?? undefined;

  return {
    simTime: round(snap.simTime, 2),
    vessels,
    ...(coupling ? { coupling } : {}),
    ...(locks ? { locks } : {}),
    ...(mooredBerthId ? { mooredBerthId } : {}),
    ...(activeContract ? { activeContract } : {}),
  };
}

export function savePersistedSession(
  session: PersistedSession,
  storage: Storage | null = getDefaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function clearPersistedSession(storage: Storage | null = getDefaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors (private browsing / disabled storage).
  }
}

function isValidVessel(v: unknown): boolean {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  if (typeof s.id !== 'string' || !s.id) return false;
  for (const k of ['east', 'north', 'psi', 'u', 'v', 'r', 'thruster'] as const) {
    if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) return false;
  }
  if (!Array.isArray(s.rpm) || !s.rpm.every((x) => typeof x === 'number' && Number.isFinite(x))) return false;
  if (!Array.isArray(s.rudder) || !s.rudder.every((x) => typeof x === 'number' && Number.isFinite(x))) return false;
  const inp = s.input as Record<string, unknown> | undefined;
  if (
    !inp ||
    typeof inp !== 'object' ||
    typeof inp.throttle !== 'number' ||
    !Number.isFinite(inp.throttle) ||
    typeof inp.rudder !== 'number' ||
    !Number.isFinite(inp.rudder) ||
    typeof inp.thruster !== 'number' ||
    !Number.isFinite(inp.thruster)
  ) {
    return false;
  }
  const dmg = s.damage as Record<string, unknown> | undefined;
  if (
    !dmg ||
    typeof dmg !== 'object' ||
    typeof dmg.hullIntegrity !== 'number' ||
    !Number.isFinite(dmg.hullIntegrity) ||
    typeof dmg.floodFraction !== 'number' ||
    !Number.isFinite(dmg.floodFraction) ||
    typeof dmg.girderStress !== 'number' ||
    !Number.isFinite(dmg.girderStress) ||
    typeof dmg.structuralFatigue !== 'number' ||
    !Number.isFinite(dmg.structuralFatigue)
  ) {
    return false;
  }
  return true;
}

export function loadPersistedSession(
  vessels: readonly VesselChoice[],
  spawns: readonly PortSpawn[],
  storage: Storage | null = getDefaultStorage(),
): PersistedSession | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;

    if (!vessels.some((v) => v.id === parsed.vesselChoiceId)) return null;
    const spawn = spawns.find((s) => s.id === parsed.spawnId);
    if (!spawn || spawn.lake !== parsed.lake) return null;

    if (!parsed.weatherId || !(parsed.weatherId in WEATHER_PRESETS)) return null;
    if (!parsed.loadId || !(parsed.loadId in LOAD_PRESETS)) return null;
    if (!parsed.waterLevelId || !(parsed.waterLevelId in WATER_LEVEL_BY_ID)) return null;
    if (typeof parsed.waterLevelM !== 'number' || !Number.isFinite(parsed.waterLevelM)) return null;

    const w = parsed.world;
    if (!w || typeof w !== 'object' || typeof w.simTime !== 'number' || !Number.isFinite(w.simTime)) return null;
    if (!Array.isArray(w.vessels) || w.vessels.length === 0 || !w.vessels.every(isValidVessel)) return null;

    if (w.coupling !== undefined) {
      if (
        !w.coupling ||
        typeof w.coupling !== 'object' ||
        !VALID_COUPLING_STATUSES.has(w.coupling.status) ||
        typeof w.coupling.fatigue !== 'number' ||
        !Number.isFinite(w.coupling.fatigue)
      ) {
        return null;
      }
    }

    if (w.locks !== undefined) {
      if (
        !w.locks ||
        typeof w.locks !== 'object' ||
        !VALID_LOCK_IDS.has(w.locks.activeLockId) ||
        !Array.isArray(w.locks.chambers) ||
        !w.locks.chambers.every(
          (ch) =>
            ch &&
            typeof ch === 'object' &&
            VALID_LOCK_IDS.has(ch.id) &&
            VALID_LOCK_PHASES.has(ch.phase) &&
            VALID_LOCK_DIRS.has(ch.direction) &&
            typeof ch.waterElevationM === 'number' &&
            Number.isFinite(ch.waterElevationM) &&
            typeof ch.westGateOpen === 'number' &&
            Number.isFinite(ch.westGateOpen) &&
            typeof ch.eastGateOpen === 'number' &&
            Number.isFinite(ch.eastGateOpen) &&
            typeof ch.progress === 'number' &&
            Number.isFinite(ch.progress) &&
            typeof ch.moored === 'boolean',
        )
      ) {
        return null;
      }
    }

    if (w.mooredBerthId !== undefined && typeof w.mooredBerthId !== 'string') {
      delete w.mooredBerthId;
    }
    if (
      w.activeContract !== undefined &&
      (!w.activeContract ||
        typeof w.activeContract !== 'object' ||
        typeof w.activeContract.spec?.id !== 'string' ||
        typeof w.activeContract.status !== 'string')
    ) {
      delete w.activeContract;
    }

    let cleanTrail: [number, number][] | undefined;
    if (Array.isArray(parsed.trail)) {
      cleanTrail = parsed.trail
        .filter(
          (pt): pt is [number, number] =>
            Array.isArray(pt) &&
            pt.length >= 2 &&
            typeof pt[0] === 'number' &&
            Number.isFinite(pt[0]) &&
            typeof pt[1] === 'number' &&
            Number.isFinite(pt[1]),
        )
        .slice(-120)
        .map(([e, n]) => [e, n]);
    }

    const cleanWeatherSeed =
      typeof parsed.weatherSeed === 'number' && Number.isFinite(parsed.weatherSeed)
        ? (Math.floor(parsed.weatherSeed) >>> 0) || 1
        : undefined;
    const cleanTod =
      typeof parsed.timeOfDayId === 'string' && isValidTimeOfDayId(parsed.timeOfDayId)
        ? (parsed.timeOfDayId as TimeOfDayId)
        : undefined;
    const cleanFog =
      typeof parsed.fogId === 'string' && isValidFogVisibilityId(parsed.fogId)
        ? (parsed.fogId as FogVisibilityId)
        : undefined;
    void TIME_OF_DAY_IDS;
    void FOG_VISIBILITY_IDS;

    let cleanRoute: SerializedRouteWaypoint[] | undefined;
    let cleanRouteActiveIndex: number | undefined;
    if (Array.isArray(parsed.route)) {
      const valid: SerializedRouteWaypoint[] = [];
      for (const item of parsed.route) {
        if (!item || typeof item !== 'object') continue;
        const r = item as unknown as Record<string, unknown>;
        if (
          typeof r.lat !== 'number' ||
          !Number.isFinite(r.lat) ||
          typeof r.lon !== 'number' ||
          !Number.isFinite(r.lon)
        ) {
          continue;
        }
        const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 32) : undefined;
        valid.push({ lat: r.lat, lon: r.lon, ...(name ? { name } : {}) });
        if (valid.length >= 64) break;
      }
      if (valid.length > 0) {
        cleanRoute = valid;
        const rawIdx =
          typeof parsed.routeActiveIndex === 'number' && Number.isFinite(parsed.routeActiveIndex)
            ? Math.floor(parsed.routeActiveIndex)
            : 0;
        cleanRouteActiveIndex = Math.max(0, Math.min(valid.length - 1, rawIdx));
      }
    }

    return {
      version: 1,
      savedAtMs: typeof parsed.savedAtMs === 'number' && Number.isFinite(parsed.savedAtMs) ? parsed.savedAtMs : 0,
      vesselChoiceId: parsed.vesselChoiceId!,
      spawnId: parsed.spawnId!,
      lake: parsed.lake!,
      weatherId: parsed.weatherId,
      ...(cleanWeatherSeed !== undefined ? { weatherSeed: cleanWeatherSeed } : {}),
      ...(cleanTod ? { timeOfDayId: cleanTod } : {}),
      ...(cleanFog ? { fogId: cleanFog } : {}),
      loadId: parsed.loadId,
      waterLevelId: parsed.waterLevelId,
      waterLevelM: WATER_LEVEL_BY_ID[parsed.waterLevelId].offsetM,
      world: w,
      ...(cleanTrail ? { trail: cleanTrail } : {}),
      ...(cleanRoute ? { route: cleanRoute, routeActiveIndex: cleanRouteActiveIndex } : {}),
    };
  } catch {
    return null;
  }
}
