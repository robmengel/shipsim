// Aggregates wind, waves, and weather state; queried by both physics and renderer.

import { DEG, KNOT } from '../../shared/units';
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

export class Environment {
  preset: WeatherPreset;
  seed: number;
  lake?: LakeId;
  waveComponents: WaveComponent[] = [];
  wakeSources: VesselWakeSource[] = [];

  constructor(weatherId: WeatherId = 'moderate', seed = 20261204, lake?: LakeId) {
    this.seed = seed;
    this.lake = lake;
    this.preset = resolveLakeWeather(weatherId, seed, lake);
    this.rebuildWaves();
  }

  setWeather(weatherId: WeatherId, seed = this.seed, lake = this.lake): void {
    this.seed = seed;
    this.lake = lake;
    this.preset = resolveLakeWeather(weatherId, seed, this.lake);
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
