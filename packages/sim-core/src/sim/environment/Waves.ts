// Fetch-limited JONSWAP directional wave field shared by CPU seakeeping/girder physics and GPU Ocean shader.

import { DEG, G } from '../../shared/units';
import { clamp } from '../core/math';
import { Rng } from '../core/Rng';

export const N_WAVE_COMPONENTS = 16;

export interface WaveComponent {
  /** Unit propagation vector (toward) in ENU. */
  dirEast: number;
  dirNorth: number;
  /** Amplitude (m). */
  amp: number;
  /** Wavenumber (rad/m). */
  k: number;
  /** Angular frequency (rad/s). */
  omega: number;
  /** Random initial phase (rad). */
  phase: number;
  /** Gerstner horizontal steepness factor (0..0.6). */
  steepness: number;
}

export interface WaveSample {
  eta: number;
  slopeEast: number;
  slopeNorth: number;
  velUp: number;
}

const ZERO_WAVE: WaveSample = { eta: 0, slopeEast: 0, slopeNorth: 0, velUp: 0 };

export function buildWaveComponents(
  hsM: number,
  tpS: number,
  dirTowardRad: number,
  seed: number,
): WaveComponent[] {
  if (hsM < 0.03 || tpS <= 0) return [];

  const rng = new Rng(seed);
  const wp = (2 * Math.PI) / tpS;
  const wMin = 0.58 * wp;
  const wMax = 1.95 * wp;
  const dw = (wMax - wMin) / N_WAVE_COMPONENTS;
  const gamma = 3.3; // fetch-limited Great Lakes steep seas

  const omegas: number[] = [];
  const rawEnergies: number[] = [];
  const dirs: number[] = [];

  for (let i = 0; i < N_WAVE_COMPONENTS; i++) {
    const w = wMin + (i + 0.5 + rng.range(-0.35, 0.35)) * dw;
    const sigma = w <= wp ? 0.07 : 0.09;
    const r = Math.exp(-(((w / wp - 1) / sigma) ** 2) / 2);
    const sJonswap = Math.pow(w, -5) * Math.exp(-1.25 * Math.pow(wp / w, 4)) * Math.pow(gamma, r);

    const spreadRad = rng.range(-22, 22) * DEG;
    const wDir = Math.cos(spreadRad * 3.0) ** 2;

    omegas.push(w);
    rawEnergies.push(Math.max(sJonswap * dw * wDir, 1e-12));
    dirs.push(dirTowardRad + spreadRad);
  }

  const totalE = rawEnergies.reduce((a, b) => a + b, 0);
  const targetM0 = (hsM * hsM) / 16; // H_s = 4 * sqrt(m0), and 0.5 * a_i^2 = E_i -> sum(a_i^2) = 2 * m0

  const out: WaveComponent[] = [];
  for (let i = 0; i < N_WAVE_COMPONENTS; i++) {
    const omega = omegas[i]!;
    const k = (omega * omega) / G;
    const ei = (rawEnergies[i]! / totalE) * targetM0;
    const amp = Math.sqrt(2 * ei);
    const theta = dirs[i]!;
    const steepness = Math.min(0.45 / (N_WAVE_COMPONENTS * k * Math.max(amp, 1e-4)), 0.6);

    out.push({
      dirEast: Math.sin(theta),
      dirNorth: Math.cos(theta),
      amp,
      k,
      omega,
      phase: rng.range(0, 2 * Math.PI),
      steepness,
    });
  }
  return out;
}

/** Smoothly damps wave amplitude to zero in shallow shoreline zones so water matches Ocean.ts. */
export function shoreWaveAttenuation(depthM: number | null): number {
  if (depthM === null) return 1;
  const t = clamp((depthM - 0.3) / (2.2 - 0.3), 0, 1);
  return t * t * (3 - 2 * t);
}

export function sampleWave(
  components: readonly WaveComponent[],
  east: number,
  north: number,
  time: number,
  depthM: number | null = null,
  smithDepthM = 0,
): WaveSample {
  if (components.length === 0) return ZERO_WAVE;
  const atten = shoreWaveAttenuation(depthM);
  if (atten <= 0) return ZERO_WAVE;

  let eta = 0;
  let slopeEast = 0;
  let slopeNorth = 0;
  let velUp = 0;

  for (let i = 0; i < components.length; i++) {
    const c = components[i]!;
    const smith = smithDepthM > 0 ? Math.exp(-c.k * smithDepthM) : 1;
    const amp = c.amp * smith;
    const ph = c.k * (c.dirEast * east + c.dirNorth * north) - c.omega * time + c.phase;
    const s = Math.sin(ph);
    const cs = Math.cos(ph);
    eta += amp * s;
    slopeEast += amp * c.k * c.dirEast * cs;
    slopeNorth += amp * c.k * c.dirNorth * cs;
    velUp += -amp * c.omega * cs;
  }

  return {
    eta: eta * atten,
    slopeEast: slopeEast * atten,
    slopeNorth: slopeNorth * atten,
    velUp: velUp * atten,
  };
}

export interface PreparedWaveField {
  count: number;
  readonly dirEast: Float64Array;
  readonly dirNorth: Float64Array;
  readonly k: Float64Array;
  readonly timePhase: Float64Array;
  readonly smithAmp: Float64Array;
}

export function createPreparedWaveField(capacity = N_WAVE_COMPONENTS): PreparedWaveField {
  const cap = Math.max(1, capacity);
  return {
    count: 0,
    dirEast: new Float64Array(cap),
    dirNorth: new Float64Array(cap),
    k: new Float64Array(cap),
    timePhase: new Float64Array(cap),
    smithAmp: new Float64Array(cap),
  };
}

/** Precomputes time phase offsets and Smith-attenuated amplitudes for fast multi-station eta sampling. */
export function prepareWaveField(
  components: readonly WaveComponent[],
  time: number,
  smithDepthM: number,
  out: PreparedWaveField,
): PreparedWaveField {
  const n = components.length;
  const target = out.dirEast.length >= n ? out : createPreparedWaveField(n);
  target.count = n;
  const useSmith = smithDepthM > 0;
  for (let i = 0; i < n; i++) {
    const c = components[i]!;
    target.dirEast[i] = c.dirEast;
    target.dirNorth[i] = c.dirNorth;
    target.k[i] = c.k;
    target.timePhase[i] = -c.omega * time + c.phase;
    target.smithAmp[i] = useSmith ? c.amp * Math.exp(-c.k * smithDepthM) : c.amp;
  }
  return target;
}

export function samplePreparedWaveEta(
  field: PreparedWaveField,
  east: number,
  north: number,
  depthM: number | null = null,
): number {
  const n = field.count;
  if (n === 0) return 0;
  const atten = shoreWaveAttenuation(depthM);
  if (atten <= 0) return 0;
  let eta = 0;
  for (let i = 0; i < n; i++) {
    const ph = field.k[i]! * (field.dirEast[i]! * east + field.dirNorth[i]! * north) + field.timePhase[i]!;
    eta += field.smithAmp[i]! * Math.sin(ph);
  }
  return eta * atten;
}
