// Aggregates wind, waves, and weather state; queried by both physics and renderer.

import { DEG, KNOT } from '../../shared/units';
import { clamp } from '../core/math';
import { sampleWakeField, type VesselWakeSource } from '../hydro/WakePhysics';
import type { Geo, LakeId } from '../world/Geo';
import { buildWaveComponents, sampleWave, type WaveComponent, type WaveSample } from './Waves';
import {
  computeLocalWaveHsM,
  computeWaveShelterScale,
  resolveLakeWeather,
  type WeatherId,
  type WeatherPreset,
} from './Weather';
import { sampleWind, type WindSample } from './Wind';

export const TIME_OF_DAY_IDS = ['auto', 'day', 'dusk', 'night'] as const;
export type TimeOfDayId = (typeof TIME_OF_DAY_IDS)[number];
export type CoreTimeOfDayId = Exclude<TimeOfDayId, 'auto'>;

export const FOG_VISIBILITY_IDS = ['auto', 'clear', 'haze', 'dense_fog'] as const;
export type FogVisibilityId = (typeof FOG_VISIBILITY_IDS)[number];
export type CoreFogVisibilityId = Exclude<FogVisibilityId, 'auto'>;

export interface AtmosphereState {
  timeOfDayId: TimeOfDayId;
  resolvedTimeOfDay: CoreTimeOfDayId;
  fogId: FogVisibilityId;
  resolvedFog: CoreFogVisibilityId;
  solarHour: number;
  solarElevationDeg: number;
  visibilityM: number;
  nightFactor: number;
  fogLightBoost: number;
  navLightFactor: number;
  locked?: boolean;
}

export interface AtmosphereConfig {
  timeOfDayId?: TimeOfDayId;
  fogId?: FogVisibilityId;
  customSolarHour?: number;
  customVisibilityKm?: number;
  locked?: boolean;
}

export function isValidTimeOfDayId(value: string): value is TimeOfDayId {
  return (TIME_OF_DAY_IDS as readonly string[]).includes(value);
}

export function isValidFogVisibilityId(value: string): value is FogVisibilityId {
  return (FOG_VISIBILITY_IDS as readonly string[]).includes(value);
}

/** Deterministic local solar hour [0, 24) from preset or diurnal MP/auto cycle. */
export function computeSolarHour(
  timeOfDayId: TimeOfDayId,
  simTimeS: number,
  seed: number,
  customSolarHour?: number,
): number {
  if (customSolarHour !== undefined && Number.isFinite(customSolarHour)) {
    return ((customSolarHour % 24) + 24) % 24;
  }
  switch (timeOfDayId) {
    case 'day':
      return 13.5;
    case 'dusk':
      return 19.35;
    case 'night':
      return 23.5;
    case 'auto': {
      // 1 sim minute = 0.67 solar hours (~36-minute full diurnal loop), seeded afternoon start.
      const baseHour = 9.5 + ((seed >>> 0) % 7) * 0.75;
      const raw = baseHour + Math.max(0, simTimeS) / 90;
      return ((raw % 24) + 24) % 24;
    }
  }
}

/** Mid-latitude Great Lakes (~44.5N) solar elevation in degrees [-90, 90]. */
export function computeSolarElevationDeg(solarHour: number): number {
  const phase = ((solarHour - 12.5) / 24) * Math.PI * 2;
  const sinEl = clamp(0.18 + 0.65 * Math.cos(phase), -1, 1);
  return Math.asin(sinEl) * (180 / Math.PI);
}

export function computeNightFactor(solarElevationDeg: number): number {
  const t = clamp((8 - solarElevationDeg) / 14, 0, 1);
  return t * t * (3 - 2 * t);
}

export function resolveTimeOfDay(solarElevationDeg: number): CoreTimeOfDayId {
  if (solarElevationDeg >= 10) return 'day';
  if (solarElevationDeg >= -3) return 'dusk';
  return 'night';
}

export function resolveFogCategory(
  fogId: FogVisibilityId,
  hsM: number,
  seed: number,
  solarHour: number,
): CoreFogVisibilityId {
  if (fogId !== 'auto') return fogId;
  const bucket = Math.floor(((solarHour % 24) + 24) % 24 / 3);
  let h = ((seed >>> 0) ^ Math.imul(bucket + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  const u = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  const earlyMorning = solarHour >= 4 && solarHour <= 8.5;
  if (earlyMorning && hsM <= 1.5) {
    if (u < 0.22) return 'dense_fog';
    if (u < 0.58) return 'haze';
    return 'clear';
  }
  if (hsM > 2.2) {
    if (u < 0.14) return 'dense_fog';
    if (u < 0.56) return 'haze';
    return 'clear';
  }
  if (u < 0.08) return 'dense_fog';
  if (u < 0.28) return 'haze';
  return 'clear';
}

/** Koschmieder meteorological optical range (m). FogExp2 density = 1.978 / visibilityM. */
export function computeVisibilityM(
  resolvedFog: CoreFogVisibilityId,
  hsM: number,
  customVisibilityKm?: number,
): number {
  if (customVisibilityKm !== undefined && Number.isFinite(customVisibilityKm)) {
    return clamp(customVisibilityKm * 1000, 120, 40000);
  }
  switch (resolvedFog) {
    case 'dense_fog':
      return clamp(380 + (hsM - 1) * 30, 260, 520);
    case 'haze':
      return clamp(3200 - hsM * 180, 1800, 4200);
    case 'clear':
      return 22000;
  }
}

export class Environment {
  preset: WeatherPreset;
  seed: number;
  lake?: LakeId;
  timeOfDayId: TimeOfDayId = 'day';
  fogId: FogVisibilityId = 'clear';
  customSolarHour?: number;
  customVisibilityKm?: number;
  atmosphereLocked = false;
  waveComponents: WaveComponent[] = [];
  wakeSources: VesselWakeSource[] = [];

  constructor(weatherId: WeatherId = 'moderate', seed = 20261204, lake?: LakeId) {
    this.seed = seed;
    this.lake = lake;
    this.preset = resolveLakeWeather(weatherId, seed, lake);
    this.rebuildWaves();
  }

  setAtmosphere(config: AtmosphereConfig): void {
    if (config.timeOfDayId !== undefined) this.timeOfDayId = config.timeOfDayId;
    if (config.fogId !== undefined) this.fogId = config.fogId;
    if ('customSolarHour' in config) this.customSolarHour = config.customSolarHour;
    if ('customVisibilityKm' in config) this.customVisibilityKm = config.customVisibilityKm;
    if (config.locked !== undefined) this.atmosphereLocked = config.locked;
  }

  getAtmosphere(simTimeS: number): AtmosphereState {
    const solarHour = computeSolarHour(
      this.timeOfDayId,
      simTimeS,
      this.seed,
      this.customSolarHour,
    );
    const solarElevationDeg = computeSolarElevationDeg(solarHour);
    const nightFactor = computeNightFactor(solarElevationDeg);
    const resolvedTimeOfDay = resolveTimeOfDay(solarElevationDeg);
    const resolvedFog = resolveFogCategory(
      this.fogId,
      this.preset.hsM,
      this.seed,
      solarHour,
    );
    const visibilityM = computeVisibilityM(
      resolvedFog,
      this.preset.hsM,
      this.customVisibilityKm,
    );
    // COLREGs Rule 19: enable navigation lights & flashing aids in restricted visibility.
    const fogLightBoost = clamp((3000 - visibilityM) / 2100, 0, 1);
    const navLightFactor = Math.max(nightFactor, fogLightBoost);
    return {
      timeOfDayId: this.timeOfDayId,
      resolvedTimeOfDay,
      fogId: this.fogId,
      resolvedFog,
      solarHour,
      solarElevationDeg,
      visibilityM,
      nightFactor,
      fogLightBoost,
      navLightFactor,
      ...(this.atmosphereLocked ? { locked: true } : {}),
    };
  }

  setWeather(weatherId: WeatherId, seed = this.seed, lake = this.lake): void {
    this.seed = seed;
    this.lake = lake;
    this.preset = resolveLakeWeather(weatherId, seed, this.lake);
    this.rebuildWaves();
  }

  applyOverride(override: {
    hsM?: number;
    tpS?: number;
    windKn?: number;
    windFromDeg?: number;
    gustFactor?: number;
  }): void {
    this.preset = {
      ...this.preset,
      ...(override.hsM !== undefined ? { hsM: override.hsM } : {}),
      ...(override.tpS !== undefined ? { tpS: override.tpS } : {}),
      ...(override.windKn !== undefined ? { windKn: override.windKn } : {}),
      ...(override.windFromDeg !== undefined ? { windFromDeg: override.windFromDeg } : {}),
      ...(override.gustFactor !== undefined ? { gustFactor: override.gustFactor } : {}),
    };
    this.rebuildWaves();
  }

  setWakeSources(sources: VesselWakeSource[]): void {
    this.wakeSources = sources;
  }

  private rebuildWaves(): void {
    const dirTowardRad = (this.preset.windFromDeg + 180) * DEG;
    this.waveComponents = buildWaveComponents(this.preset.hsM, this.preset.tpS, dirTowardRad, this.seed);
  }

  /** Wave propagation direction TOWARD (rad clockwise from north). */
  get waveDirTowardRad(): number {
    return ((this.preset.windFromDeg + 180) % 360) * DEG;
  }

  localHsM(geo: Geo | undefined, east: number, north: number): number {
    if (!this.lake || !geo) return this.preset.hsM;
    const { lat, lon } = geo.toLatLon(east, north);
    return computeLocalWaveHsM(this.lake, lat, lon, this.preset.hsM, this.seed);
  }

  shelterScaleAt(geo: Geo | undefined, east: number, north: number): number {
    if (!this.lake || !geo) return 1;
    const { lat, lon } = geo.toLatLon(east, north);
    return computeWaveShelterScale(this.lake, lat, lon, this.preset.hsM, this.seed);
  }

  sampleWind(simTime: number): WindSample {
    return sampleWind(
      {
        speedMs: this.preset.windKn * KNOT,
        dirFromDeg: this.preset.windFromDeg,
        gustFactor: this.preset.gustFactor,
      },
      simTime,
    );
  }

  sampleWave(
    east: number,
    north: number,
    simTime: number,
    depthM: number | null = null,
    smithDepthM = 0,
    geo?: Geo,
    excludeWakeGroupId?: string,
  ): WaveSample {
    let { eta, slopeEast, slopeNorth, velUp } = sampleWave(
      this.waveComponents,
      east,
      north,
      simTime,
      depthM,
      smithDepthM,
    );
    if (this.lake && geo) {
      const scale = this.shelterScaleAt(geo, east, north);
      if (scale < 0.9999) {
        eta *= scale;
        slopeEast *= scale;
        slopeNorth *= scale;
        velUp *= scale;
      }
    }
    if (this.wakeSources.length > 0) {
      const wake = sampleWakeField(
        this.wakeSources,
        east,
        north,
        simTime,
        depthM,
        smithDepthM,
        excludeWakeGroupId,
      );
      eta += wake.eta;
      slopeEast += wake.slopeEast;
      slopeNorth += wake.slopeNorth;
      velUp += wake.velUp;
    }
    return { eta, slopeEast, slopeNorth, velUp };
  }
}
