// 11-station strip seakeeping: Smith-attenuated heave, pitch, multi-station roll,
// bilge-keel roll damping, wave added resistance, and forefoot/bow-flare slam.
//
// Attitude sign convention (matching SceneManager):
//   heave > 0 = lifted above still water
//   pitch > 0 = bow UP   (at x > 0)
//   roll  > 0 = starboard DOWN (at y > 0)

import { G, RHO_FRESH } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import { clamp, wrapPi } from '../core/math';
import type { Environment } from '../environment/Environment';
import {
  createPreparedWaveField,
  prepareWaveField,
  samplePreparedWaveEta,
  sampleWave,
} from '../environment/Waves';
import { sampleWakeField, type VesselWakeSource } from './WakePhysics';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { Geo } from '../world/Geo';

export const SEAKEEPING_STATIONS = 11;

/** Longitudinal station fractions [-0.48 .. +0.48] and matching laker beam factors. */
export const STATION_FRACS = [-0.48, -0.384, -0.288, -0.192, -0.096, 0, 0.096, 0.192, 0.288, 0.384, 0.48] as const;
export const STATION_BEAM_FACTORS = [0.45, 0.78, 0.96, 1.0, 1.0, 1.0, 1.0, 1.0, 0.96, 0.72, 0.35] as const;

let scratchWaveField = createPreparedWaveField(32);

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
  excludeWakeGroupId?: string,
): SeakeepingStepResult {
  const { length: L, beam: B } = def.dimensions;
  if (env.waveComponents.length === 0 && env.wakeSources.length === 0) {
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

  const sw = def.seaworthiness;
  const surfaceTracking = clamp(sw?.surfaceTracking ?? 0, 0, 0.95);
  const motionAtten = sw?.motionAttenuation ?? 1;
  const dEff = Math.max(effectiveDraft, 0.5);
  const smithDepth = 0.65 * dEff * (1 - surfaceTracking);
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const shelterScale = env.lake && geo ? env.shelterScaleAt(geo, east, north) : 1;
  scratchWaveField = prepareWaveField(env.waveComponents, simTime, smithDepth, scratchWaveField);

  let nearbyWakes: VesselWakeSource[] | null = null;
  if (env.wakeSources.length > 0) {
    const vesselPad = 0.5 * L + 0.5 * B + 2;
    for (let wi = 0; wi < env.wakeSources.length; wi++) {
      const src = env.wakeSources[wi]!;
      if (excludeWakeGroupId && src.groupId === excludeWakeGroupId) continue;
      const reach = Math.max(src.lengthM * 4.2, 160) + vesselPad;
      const de = east - src.east;
      const dn = north - src.north;
      if (de * de + dn * dn <= reach * reach) {
        if (!nearbyWakes) nearbyWakes = [];
        nearbyWakes.push(src);
      }
    }
  }

  const stationEta: number[] = new Array(SEAKEEPING_STATIONS);
  let wSum = 0;
  let wEtaSum = 0;
  let wX2Sum = 0;
  let wXEtaSum = 0;
  let wB3Sum = 0;
  let wRollSum = 0;
  let forefootVelUp = 0;
  let forefootSlopeLong = 0;
  let forefootSurfaceEta = 0;

  for (let i = 0; i < SEAKEEPING_STATIONS; i++) {
    const x = STATION_FRACS[i]! * L;
    const bf = STATION_BEAM_FACTORS[i]!;
    const cx = east + x * sinH;
    const cy = north + x * cosH;

    // Sample port (-yOff) and starboard (+yOff) across every hull station so short chop averages out.
    const yOff = Math.max(0.42 * B * bf, 1.0);
    const pe = cx - yOff * cosH;
    const pn = cy + yOff * sinH;
    const se = cx + yOff * cosH;
    const sn = cy - yOff * sinH;

    const hPort = depthField && geo ? depthField.sampleDepthLocal(geo, pe, pn) : null;
    const hStbd = depthField && geo ? depthField.sampleDepthLocal(geo, se, sn) : null;
    let etaPort = samplePreparedWaveEta(scratchWaveField, pe, pn, hPort) * shelterScale;
    let etaStbd = samplePreparedWaveEta(scratchWaveField, se, sn, hStbd) * shelterScale;
    if (nearbyWakes) {
      etaPort += sampleWakeField(nearbyWakes, pe, pn, simTime, hPort, smithDepth).eta;
      etaStbd += sampleWakeField(nearbyWakes, se, sn, simTime, hStbd, smithDepth).eta;
    }
    const etaCenter = 0.5 * (etaPort + etaStbd);

    stationEta[i] = etaCenter;
    wSum += bf;
    wEtaSum += bf * etaCenter;
    wX2Sum += bf * x * x;
    wXEtaSum += bf * x * etaCenter;

    const b3 = bf * bf * bf;
    wB3Sum += b3;
    wRollSum += b3 * Math.atan2(etaPort - etaStbd, 2 * yOff);

    if (i === SEAKEEPING_STATIONS - 2) {
      const hCenter = depthField && geo ? depthField.sampleDepthLocal(geo, cx, cy) : null;
      const wBase = sampleWave(env.waveComponents, cx, cy, simTime, hCenter, 0);
      forefootSurfaceEta = wBase.eta * shelterScale;
      forefootVelUp = wBase.velUp * shelterScale;
      let slE = wBase.slopeEast * shelterScale;
      let slN = wBase.slopeNorth * shelterScale;
      if (nearbyWakes) {
        const wake = sampleWakeField(nearbyWakes, cx, cy, simTime, hCenter, 0);
        forefootSurfaceEta += wake.eta;
        forefootVelUp += wake.velUp;
        slE += wake.slopeEast;
        slN += wake.slopeNorth;
      }
      forefootSlopeLong = slE * sinH + slN * cosH;
    }
  }

  const hs = env.preset.hsM * shelterScale;
  const crestLift = (sw?.buoyantCrestBias ?? 0) > 0 ? clamp(hs * sw!.buoyantCrestBias!, 0, 0.28) : 0;
  const etaEff = wEtaSum / wSum;
  const etaTarget = etaEff + crestLift;
  // Bow (+x) lifted by positive eta -> pitch > 0.
  const pitchWave = (wXEtaSum / Math.max(wX2Sum, 1)) * motionAtten;
  // Port wave > stbd wave -> stbd rolls down (+roll).
  const rollWave = (wRollSum / Math.max(wB3Sum, 1e-6)) * motionAtten;

  // Natural periods & damping ratios calibrated to flat-bottomed Great Lakes hulls.
  const dHeave =
    surfaceTracking > 0
      ? dEff * (1 - surfaceTracking) + Math.max(effectiveDraft, 0.16) * surfaceTracking
      : dEff;
  const wZ = Math.sqrt(G / (2.35 * dHeave));
  const zZ = 0.45 + 0.35 * surfaceTracking;
  const wTheta = Math.sqrt(G / (2.4 * dHeave));
  const zTheta = 0.42 + 0.32 * surfaceTracking;

  const gmT = Math.max(0.1 * B, 0.5);
  const kxx = 0.39 * B;
  const tRoll = (2 * Math.PI * kxx) / Math.sqrt(G * gmT);
  const wRoll = (2 * Math.PI) / Math.max(tRoll, 4.0);
  const zRoll = 0.18 + (sw?.extraRollDamping ?? 0);

  // Substep oscillators if dt is large so resonance stays unconditionally accurate.
  const nSub = Math.max(1, Math.ceil(dt / 0.02));
  const subDt = dt / nSub;
  for (let s = 0; s < nSub; s++) {
    const az = wZ * wZ * (etaTarget - state.heave) - 2 * zZ * wZ * state.heaveVel;
    state.heaveVel += az * subDt;
    state.heave += state.heaveVel * subDt;

    const at = wTheta * wTheta * (pitchWave - state.pitch) - 2 * zTheta * wTheta * state.pitchVel;
    state.pitchVel += at * subDt;
    state.pitch += state.pitchVel * subDt;

    const ar =
      wRoll * wRoll * (rollWave - state.roll) -
      2 * zRoll * wRoll * state.rollVel -
      1.2 * state.rollVel * Math.abs(state.rollVel);
    state.rollVel += ar * subDt;
    state.roll += state.rollVel * subDt;
  }

  state.pitch = clamp(state.pitch, -0.35, 0.35);
  state.roll = clamp(state.roll, -0.65, 0.65);

  // Forefoot emergence + bow-flare wave impact at station -2 (0.384 L forward).
  const xFf = STATION_FRACS[SEAKEEPING_STATIONS - 2]! * L;
  const relZ = state.heave + xFf * state.pitch - forefootSurfaceEta - dEff;
  const emerged = relZ > 0;
  state.slamSpeed *= Math.exp(-dt / 0.45);
  const bowFlareImpact =
    -(state.heaveVel + xFf * state.pitchVel - forefootVelUp) + Math.max(uMs, 0) * Math.max(forefootSlopeLong, 0);
  if (
    (state.wasForefootEmerged && !emerged) ||
    (forefootSurfaceEta > -0.4 && forefootSlopeLong > 0.06 && bowFlareImpact > 2.1)
  ) {
    if (bowFlareImpact > 1.8) {
      state.slamSpeed = Math.max(state.slamSpeed, bowFlareImpact);
    }
  }
  state.wasForefootEmerged = emerged;

  // Added wave resistance opposing forward motion, stronger in head/bow seas.
  const waveComingFrom = wrapPi(env.waveDirTowardRad + Math.PI);
  const encounterAngle = wrapPi(waveComingFrom - heading);
  const speedScale = Math.tanh(Math.abs(uMs) / 0.8) * Math.sign(uMs);
  const addedResistanceX =
    -0.35 *
    RHO_FRESH *
    G *
    ((B * B) / Math.max(L, 1)) *
    hs *
    hs *
    (0.4 + 0.6 * Math.max(0, Math.cos(encounterAngle))) *
    speedScale *
    (sw?.waveResistanceScale ?? 1);

  return {
    heave: state.heave,
    pitch: state.pitch,
    roll: state.roll,
    stationEta,
    bowSlamSpeed: state.slamSpeed,
    addedResistanceX,
  };
}
