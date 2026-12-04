// Aggregates wind, waves, and weather state; queried by both physics and renderer.

import { DEG, KNOT } from '../../shared/units';
import { buildWaveComponents, sampleWave, type WaveComponent, type WaveSample } from './Waves';
import { WEATHER_PRESETS, type WeatherId, type WeatherPreset } from './Weather';
import { sampleWind, type WindSample } from './Wind';

export class Environment {
  preset: WeatherPreset;
  seed: number;
  waveComponents: WaveComponent[] = [];

  constructor(weatherId: WeatherId = 'moderate', seed = 20261204) {
    this.seed = seed;
    this.preset = WEATHER_PRESETS[weatherId];
    this.rebuildWaves();
  }

  setWeather(weatherId: WeatherId, seed = this.seed): void {
    this.preset = WEATHER_PRESETS[weatherId];
    this.seed = seed;
    this.rebuildWaves();
  }

  private rebuildWaves(): void {
    const dirTowardRad = (this.preset.windFromDeg + 180) * DEG;
    this.waveComponents = buildWaveComponents(this.preset.hsM, this.preset.tpS, dirTowardRad, this.seed);
  }

  /** Wave propagation direction TOWARD (rad clockwise from north). */
  get waveDirTowardRad(): number {
    return ((this.preset.windFromDeg + 180) % 360) * DEG;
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

  sampleWave(east: number, north: number, simTime: number, depthM: number | null = null, smithDepthM = 0): WaveSample {
    return sampleWave(this.waveComponents, east, north, simTime, depthM, smithDepthM);
  }
}
