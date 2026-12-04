// 11-station strip seakeeping: heave, pitch, resonant roll, wave added resistance, and forefoot slam.
//
// Attitude sign convention (matching SceneManager):
//   heave > 0 = lifted above still water
//   pitch > 0 = bow UP   (at x > 0)
//   roll  > 0 = starboard DOWN (at y > 0)

import { G, RHO_FRESH } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import { clamp, wrapPi } from '../core/math';
import type { Environment } from '../environment/Environment';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { Geo } from '../world/Geo';

export const SEAKEEPING_STATIONS = 11;

/** Longitudinal station fractions [-0.48 .. +0.48] and matching laker beam factors. */
export const STATION_FRACS = [-0.48, -0.384, -0.288, -0.192, -0.096, 0, 0.096, 0.192, 0.288, 0.384, 0.48] as const;
export const STATION_BEAM_FACTORS = [0.45, 0.78, 0.96, 1.0, 1.0, 1.0, 1.0, 1.0, 0.96, 0.72, 0.35] as const;

export interface SeakeepingState {
  heave: number;
  heaveVel: number;
  pitch: number;
  pitchVel: number;
  roll: number;
  rollVel: number;
  wasForefootEmerged: boolean;
  slamSpeed: number;
}

export function createSeakeepingState(): SeakeepingState {
  return {
    heave: 0,
    heaveVel: 0,
    pitch: 0,
    pitchVel: 0,
    roll: 0,
    rollVel: 0,
    wasForefootEmerged: false,
    slamSpeed: 0,
  };
}

export interface SeakeepingStepResult {
  heave: number;
  pitch: number;
  roll: number;
  stationEta: number[];
  bowSlamSpeed: number;
  addedResistanceX: number;
}

export function stepSeakeeping(
  state: SeakeepingState,
  def: VesselDefinition,
  env: Environment,
  geo: Geo | undefined,
  depthField: DepthField | null | undefined,
  east: number,
  north: number,
  heading: number,
  uMs: number,
  effectiveDraft: number,
  simTime: number,
  dt: number,
): SeakeepingStepResult {
  const { length: L, beam: B } = def.dimensions;
  if (env.waveComponents.length === 0) {
    state.heave = 0;
    state.heaveVel = 0;
    state.pitch = 0;
    state.pitchVel = 0;
    state.roll = 0;
    state.rollVel = 0;
    state.wasForefootEmerged = false;
    state.slamSpeed = 0;
    return {
      heave: 0,
      pitch: 0,
      roll: 0,
      stationEta: new Array(SEAKEEPING_STATIONS).fill(0),
      bowSlamSpeed: 0,
      addedResistanceX: 0,
    };
  }

  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);

  const stationEta: number[] = new Array(SEAKEEPING_STATIONS);
  let wSum = 0;
  let wEtaSum = 0;
  let wX2Sum = 0;
  let wXEtaSum = 0;
  let forefootVelUp = 0;
  let forefootSlopeLong = 0;

  for (let i = 0; i < SEAKEEPING_STATIONS; i++) {
    const x = STATION_FRACS[i]! * L;
    const bf = STATION_BEAM_FACTORS[i]!;
    const se = east + x * sinH;
    const sn = north + x * cosH;
    const h = depthField && geo ? depthField.sampleDepthLocal(geo, se, sn) : null;
    const w = env.sampleWave(se, sn, simTime, h);
    stationEta[i] = w.eta;

    wSum += bf;
    wEtaSum += bf * w.eta;
    wX2Sum += bf * x * x;
    wXEtaSum += bf * x * w.eta;
    if (i === SEAKEEPING_STATIONS - 2) {
      forefootVelUp = w.velUp;
      // Positive longitudinal slope means wave surface rises ahead of the bow.
      forefootSlopeLong = w.slopeEast * sinH + w.slopeNorth * cosH;
    }
  }

  const etaEff = wEtaSum / wSum;
  // Bow (+x) lifted by positive eta -> pitch > 0.
  const pitchWave = wXEtaSum / Math.max(wX2Sum, 1);

  // Port (-0.42 B) vs Starboard (+0.42 B) wave elevation -> roll > 0 when port crest > stbd crest (stbd down).
  const yOff = 0.42 * B;
  const pe = east - yOff * cosH;
  const pn = north + yOff * sinH;
  const se = east + yOff * cosH;
  const sn = north - yOff * sinH;
  const hPort = depthField && geo ? depthField.sampleDepthLocal(geo, pe, pn) : null;
  const hStbd = depthField && geo ? depthField.sampleDepthLocal(geo, se, sn) : null;
  const etaPort = env.sampleWave(pe, pn, simTime, hPort).eta;
  const etaStbd = env.sampleWave(se, sn, simTime, hStbd).eta;
  const rollWave = Math.atan2(etaPort - etaStbd, 2 * yOff);

  // Natural frequencies & damping ratios.
  const dEff = Math.max(effectiveDraft, 0.5);
  const wZ = Math.sqrt(G / (1.8 * dEff));
  const zZ = 0.4;
  const wTheta = Math.sqrt(G / (1.9 * dEff));
  const zTheta = 0.36;
  const tRoll = (0.78 * B) / Math.sqrt(G * 0.12 * B);
  const wRoll = (2 * Math.PI) / Math.max(tRoll, 2.5);
  const zRoll = 0.11;

  // Substep oscillators if dt is large so resonance stays unconditionally accurate.
  const nSub = Math.max(1, Math.ceil(dt / 0.02));
  const subDt = dt / nSub;
  for (let s = 0; s < nSub; s++) {
    const az = wZ * wZ * (etaEff - state.heave) - 2 * zZ * wZ * state.heaveVel;
    state.heaveVel += az * subDt;
    state.heave += state.heaveVel * subDt;

    const at = wTheta * wTheta * (pitchWave - state.pitch) - 2 * zTheta * wTheta * state.pitchVel;
    state.pitchVel += at * subDt;
    state.pitch += state.pitchVel * subDt;

    const ar = wRoll * wRoll * (rollWave - state.roll) - 2 * zRoll * wRoll * state.rollVel;
    state.rollVel += ar * subDt;
    state.roll += state.rollVel * subDt;
  }

  state.pitch = clamp(state.pitch, -0.35, 0.35);
  state.roll = clamp(state.roll, -0.65, 0.65);

  // Forefoot emergence + bow-flare wave impact at station -2 (0.384 L forward).
  const xFf = STATION_FRACS[SEAKEEPING_STATIONS - 2]! * L;
  const etaFf = stationEta[SEAKEEPING_STATIONS - 2]!;
  const relZ = state.heave + xFf * state.pitch - etaFf - dEff;
  const emerged = relZ > 0;
  state.slamSpeed *= Math.exp(-dt / 0.45);
  const bowFlareImpact =
    -(state.heaveVel + xFf * state.pitchVel - forefootVelUp) + Math.max(uMs, 0) * Math.max(forefootSlopeLong, 0);
  if ((state.wasForefootEmerged && !emerged) || (etaFf > -0.4 && forefootSlopeLong > 0.06 && bowFlareImpact > 2.1)) {
    if (bowFlareImpact > 1.8) {
      state.slamSpeed = Math.max(state.slamSpeed, bowFlareImpact);
    }
  }
  state.wasForefootEmerged = emerged;

  // Added wave resistance opposing forward motion, stronger in head/bow seas.
  const waveComingFrom = wrapPi(env.waveDirTowardRad + Math.PI);
  const encounterAngle = wrapPi(waveComingFrom - heading);
  const hs = env.preset.hsM;
  const speedScale = Math.tanh(Math.abs(uMs) / 0.8) * Math.sign(uMs);
  const addedResistanceX =
    -0.35 *
    RHO_FRESH *
    G *
    ((B * B) / Math.max(L, 1)) *
    hs *
    hs *
    (0.4 + 0.6 * Math.max(0, Math.cos(encounterAngle))) *
    speedScale;

  return {
    heave: state.heave,
    pitch: state.pitch,
    roll: state.roll,
    stationEta,
    bowSlamSpeed: state.slamSpeed,
    addedResistanceX,
  };
}
