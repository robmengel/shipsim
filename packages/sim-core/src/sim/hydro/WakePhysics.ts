// Unified Kelvin & planing hull wake field, propeller wash, bow thruster lateral jet wakes,
// planing hydrodynamics (Savitsky-inspired lift, trim & drag transition), and inter-vessel wake forces.
//
// Body-frame convention (matching Vessel.ts & Maneuvering.ts):
//   x forward from midship (+ bow, - stern)
//   y starboard from centerline (+ stbd, - port)
//   psi clockwise from true north (east = x*sin(psi) + y*cos(psi), north = x*cos(psi) - y*sin(psi))

import type { CouplingSnapshot, VesselSnapshot } from '../../shared/types';
import { DEG, G, RHO_FRESH } from '../../shared/units';
import { clamp } from '../core/math';
import type { HullRegime, VesselDefinition } from '../vessel/VesselDefinition';
import type { Forces3 } from './Maneuvering';

export const MAX_WAKE_SOURCES = 8;

const KELVIN_DEEP_ANGLE_RAD = Math.asin(1 / 3); // ~19.47 deg

export interface PlaningHydroState {
  regime: HullRegime;
  fnL: number;
  fnB: number;
  fnV: number;
  fnH: number;
  /** 0 = pure displacement, 1 = fully on plane. */
  planingFactor: number;
  /** Peaks near pre-planing hump (~Fn_L 0.45-0.65). */
  humpFactor: number;
  /** Dynamic upward lift reducing submerged draft and squat (m). */
  dynamicLiftM: number;
  /** Bow-up running trim from hydrodynamic bottom pressure (rad). */
  planingTrimRad: number;
  /** Multiplier on hull resistance (reduces drag once lifted onto plane). */
  dragScale: number;
  /** Kelvin / Mach wake half-angle (rad). */
  wakeAngleRad: number;
  /** Relative strength of transverse waves (1 = displacement, ~0 = high-speed planing). */
  transverseRatio: number;
  /** Transom rooster-tail intensity (0..1). */
  roosterTailStrength: number;
}

export interface VesselWakeSource {
  id: string;
  groupId: string;
  east: number;
  north: number;
  headingRad: number;
  sinPsi: number;
  cosPsi: number;
  lengthM: number;
  beamM: number;
  draftM: number;
  uMs: number;
  rRadS: number;
  wakeAngleRad: number;
  waveAmpM: number;
  transverseRatio: number;
  planingFactor: number;
  /** Signed efflux jet speed (m/s): >0 = astern jet, <0 = backing forward wash. */
  propWashSpeedMs: number;
  suppressBowWave: boolean;
  /** Signed bow thruster command (-1..1). */
  thrusterCmd: number;
  /** Signed lateral jet exit velocity in +starboard direction (m/s). Negative pushes bow to starboard. */
  thrusterJetVelMs: number;
  thrusterXM: number;
}

export interface WakeSample {
  eta: number;
  slopeEast: number;
  slopeNorth: number;
  velUp: number;
  jetEastMs: number;
  jetNorthMs: number;
  foam: number;
}

const ZERO_WAKE: WakeSample = {
  eta: 0,
  slopeEast: 0,
  slopeNorth: 0,
  velUp: 0,
  jetEastMs: 0,
  jetNorthMs: 0,
  foam: 0,
};

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function effectiveHullRegime(def: VesselDefinition): HullRegime {
  return def.planing?.regime ?? def.hullType ?? 'displacement';
}

/**
 * Evaluates Froude regime, wake half-angle, dynamic lift, trim, and planing drag reduction.
 * Displacement freighters remain unchanged (`planingFactor = 0`, `dragScale = 1`) so all
 * existing displacement speed & resistance benchmarks hold identically.
 */
export function computePlaningState(
  def: VesselDefinition,
  uMs: number,
  effectiveDraft: number,
  depthM: number | null,
): PlaningHydroState {
  const regime = effectiveHullRegime(def);
  const { length: L, beam: B, blockCoefficient: Cb } = def.dimensions;
  const chineBeam = def.planing?.chineBeamM ?? B * 0.92;
  const speed = Math.abs(uMs);

  const fnL = speed / Math.sqrt(G * Math.max(L, 1));
  const fnB = speed / Math.sqrt(G * Math.max(chineBeam, 0.5));
  const dispVol = Math.max(L * B * Math.max(effectiveDraft, 0.2) * Cb, 0.1);
  const fnV = speed / Math.sqrt(G * Math.cbrt(dispVol));
  const rawFnH = depthM !== null && depthM > 0.25 ? speed / Math.sqrt(G * depthM) : 0;
  // Bottom shallow-water wake modification fades once water depth exceeds ~1.4 hull lengths.
  const depthInfluence =
    depthM !== null && depthM > 0.25 ? 1 - smoothstep(0.55 * L, 1.45 * L, depthM) : 0;
  const fnH = rawFnH * depthInfluence;

  // Shallow-water Havelock wake widening below critical depth speed, tapering to Mach angle above.
  const subCritTan = Math.tan(KELVIN_DEEP_ANGLE_RAD) / Math.sqrt(Math.max(0.14, 1 - 0.85 * Math.min(fnH, 0.96) ** 2));
  const subCritAngle = Math.atan(subCritTan);
  const superCritAngle = fnH > 1.02 ? Math.asin(1 / Math.max(fnH, 1.05)) : subCritAngle;
  const depthBlend = smoothstep(0.85, 1.1, fnH);
  const baseDepthAngle = subCritAngle * (1 - depthBlend) + superCritAngle * depthBlend;

  // High length-Froude speeds narrow the wake cone into a V-shaped Mach wedge.
  const fastNarrow = Math.sqrt(1 + 6.5 * Math.max(0, fnL - 0.38) ** 2);
  const wakeAngleRad = clamp(Math.atan(Math.tan(baseDepthAngle) / fastNarrow), 0.08, 1.32);

  const transverseRatio = clamp(1 - smoothstep(0.45, 0.92, fnL), 0.02, 1);

  if (regime === 'displacement' || uMs <= 0) {
    return {
      regime,
      fnL,
      fnB,
      fnV,
      fnH,
      planingFactor: 0,
      humpFactor: 0,
      dynamicLiftM: 0,
      planingTrimRad: 0,
      dragScale: 1,
      wakeAngleRad,
      transverseRatio,
      roosterTailStrength: 0,
    };
  }

  const maxPlaning = regime === 'planing' ? 1.0 : 0.65;
  const rawPlane = smoothstep(0.42, 0.92, fnL) * smoothstep(0.9, 2.0, fnV);
  const planingFactor = maxPlaning * rawPlane;
  const humpFactor =
    (regime === 'planing' ? 1.0 : 0.6) * Math.exp(-(((fnL - 0.48) / 0.16) ** 2));

  const deadriseDeg = clamp(def.planing?.deadriseDeg ?? 14, 0, 30);
  const liftFactor = def.planing?.liftFactor ?? 1.0;
  const deadriseLiftFactor = (1 - 0.012 * deadriseDeg) * liftFactor;

  const dynamicLiftM = clamp(effectiveDraft * 0.62 * planingFactor * deadriseLiftFactor, 0, effectiveDraft * 0.72);
  const trimDeg = (4.8 * humpFactor + 3.2 * planingFactor) * smoothstep(0.5, 2.5, uMs);
  const planingTrimRad = trimDeg * DEG;

  const humpPenalty = 1 + 0.22 * humpFactor;
  const planeRelief = 1 - 0.62 * planingFactor - 0.25 * smoothstep(0.95, 1.6, fnL) * maxPlaning;
  const dragScale = clamp(humpPenalty * Math.max(0.2, planeRelief), 0.18, 1.25);
  const roosterTailStrength = clamp(planingFactor * (0.4 + 0.6 * smoothstep(0.6, 1.4, fnL)), 0, 1);

  return {
    regime,
    fnL,
    fnB,
    fnV,
    fnH,
    planingFactor,
    humpFactor,
    dynamicLiftM,
    planingTrimRad,
    dragScale,
    wakeAngleRad,
    transverseRatio,
    roosterTailStrength,
  };
}

/**
 * Estimates signed propeller slipstream jet speed (m/s) from RPM and propeller geometry,
 * plus Newton's 3rd law bow thruster lateral jet speed (+ starboard exit / - port exit).
 */
export function computeVesselWakeSource(
  id: string,
  groupId: string,
  def: VesselDefinition,
  east: number,
  north: number,
  headingRad: number,
  uMs: number,
  rRadS: number,
  rpm: readonly number[],
  thrusterCmd: number,
  depthM: number | null,
  suppressBowWave = false,
): VesselWakeSource {
  const { length: L, beam: B, draft: d, blockCoefficient: Cb } = def.dimensions;
  const planing = computePlaningState(def, uMs, d, depthM);
  const speed = Math.abs(uMs);

  // Wave-making amplitude: scales with speed^2, beam & fullness (bluff lakers push fuller waves), tapered on plane.
  const fnForAmp = Math.min(planing.fnL, 1.2);
  const fullness = clamp(0.62 + 0.55 * Cb, 0.68, 1.18);
  const smallCraftScale = clamp((B * d) / (5.33 * 1.3), 0.14, 1.0);
  const baseAmp =
    (0.15 + 0.38 * Math.min(B / 22, 1.2)) *
    fullness *
    (fnForAmp / 0.22) ** 1.65 *
    (1 - 0.45 * planing.planingFactor) *
    smallCraftScale;
  const hullWaveAmp = speed > 0.25 ? clamp(baseAmp * smoothstep(0.25, 1.8, speed), 0, 1.15) : 0;

  // Propeller slipstream efflux speed across drive units.
  let weightedWash = 0;
  let totalWeight = 0;
  for (let i = 0; i < def.driveUnits.length; i++) {
    const du = def.driveUnits[i]!;
    const p = du.propeller;
    const n = (rpm[i] ?? 0) / 60;
    if (Math.abs(n) < 0.05) continue;
    const nAbs = Math.abs(n);
    const ua = uMs * (1 - p.wakeFraction);
    const J = clamp((n > 0 ? ua : -ua) / (nAbs * p.diameter), -1, 2);
    const kt = clamp(p.kt[0] + p.kt[1] * J + p.kt[2] * J * J, 0.05, 0.8);
    const vJet = Math.sign(n) * 1.18 * nAbs * p.diameter * Math.sqrt(kt);
    const w = p.diameter * p.diameter;
    weightedWash += vJet * w;
    totalWeight += w;
  }
  const propWashSpeedMs = totalWeight > 0 ? weightedWash / totalWeight : 0;

  // Bow thruster lateral jet: pushing bow starboard (+cmd) ejects water port (-y).
  const bt = def.bowThruster;
  const effThruster = bt && Math.abs(thrusterCmd) > 0.02 ? clamp(thrusterCmd, -1, 1) : 0;
  const jetMaxMs = bt
    ? clamp(Math.sqrt(bt.maxThrust / (RHO_FRESH * Math.max(d * 0.45, 0.8) ** 2)) * 0.54, 2.8, 8.5)
    : 0;
  const fade = bt ? 1 / (1 + (Math.abs(uMs) / bt.fadeSpeed) ** 1.5) : 0;
  const thrusterJetVelMs = bt && effThruster !== 0 ? -effThruster * jetMaxMs * (0.35 + 0.65 * fade) : 0;
  const thrusterXM = bt ? bt.x : L * 0.42;

  return {
    id,
    groupId,
    east,
    north,
    headingRad,
    sinPsi: Math.sin(headingRad),
    cosPsi: Math.cos(headingRad),
    lengthM: L,
    beamM: B,
    draftM: d,
    uMs,
    rRadS,
    wakeAngleRad: planing.wakeAngleRad,
    waveAmpM: hullWaveAmp,
    transverseRatio: planing.transverseRatio,
    planingFactor: planing.planingFactor,
    propWashSpeedMs,
    suppressBowWave,
    thrusterCmd: effThruster,
    thrusterJetVelMs,
    thrusterXM,
  };
}

/**
 * Builds up to `MAX_WAKE_SOURCES` wake descriptors from renderer/worker snapshots,
 * sorted nearest to camera (or all active vessels) and suppressing a coupled tug's
 * redundant bow wave when nestled into a barge's stern notch.
 */
export function buildWakeSourcesFromSnapshots(
  vessels: readonly VesselSnapshot[],
  couplings: readonly CouplingSnapshot[],
  defs: ReadonlyMap<string, VesselDefinition>,
  camEast = 0,
  camNorth = 0,
  maxSources = MAX_WAKE_SOURCES,
): VesselWakeSource[] {
  const suppressedBowIds = new Set<string>();
  for (const c of couplings) {
    if ((c.type === 'itb' || c.type === 'atb') && (c.status === 'coupled' || c.status === 'warning')) {
      suppressedBowIds.add(c.tugId);
    }
  }

  const scored: { distSq: number; src: VesselWakeSource }[] = [];
  for (const v of vessels) {
    if (v.damage.isSunk) continue;
    const def = defs.get(v.defId);
    if (!def) continue;

    const src = computeVesselWakeSource(
      v.id,
      v.id.replace(/-barge$/, ''),
      def,
      v.east,
      v.north,
      v.heading,
      v.u,
      v.r,
      v.rpm,
      v.thruster,
      v.depth,
      suppressedBowIds.has(v.id),
    );
    const hasProp = Math.abs(src.propWashSpeedMs) > 0.35;
    const hasThruster = Math.abs(src.thrusterJetVelMs) > 0.25;
    if (src.waveAmpM < 0.005 && !hasProp && !hasThruster) continue;

    const dx = v.east - camEast;
    const dy = v.north - camNorth;
    scored.push({ distSq: dx * dx + dy * dy, src });
  }

  scored.sort((a, b) => a.distSq - b.distSq);
  return scored.slice(0, maxSources).map((s) => s.src);
}

/**
 * Evaluates a single vessel's Kelvin wake, propeller wash, and bow thruster jet wake
 * at world point `(east, north)` matching the GLSL equations in `Ocean.ts`.
 */
export function sampleSingleWake(
  src: VesselWakeSource,
  east: number,
  north: number,
  simTime: number,
  smithDepthM = 0,
): WakeSample {
  const maxReach = Math.max(src.lengthM * 4.2, 160);
  const de = east - src.east;
  const dn = north - src.north;
  if (de * de + dn * dn > maxReach * maxReach) return ZERO_WAKE;

  const x = de * src.sinPsi + dn * src.cosPsi;
  const y = de * src.cosPsi - dn * src.sinPsi;

  let eta = 0;
  let slX = 0;
  let slY = 0;
  let velUp = 0;
  let jetU = 0;
  let jetV = 0;
  let foam = 0;

  const speed = Math.abs(src.uMs);
  if (src.waveAmpM > 0.004 && speed > 0.25) {
    const dirSign = src.uMs >= 0 ? 1 : -1;
    const s = dirSign * (dirSign * 0.48 * src.lengthM - x);
    if (s > -0.15 * src.lengthM && s < src.lengthM * 4.0) {
      const sPlus = Math.max(s, 0);
      const yCurve = clamp(
        (0.5 * src.rRadS * sPlus * sPlus) / Math.max(speed, 1.0),
        -0.75 * sPlus,
        0.75 * sPlus,
      );
      const yRel = y - yCurve;
      const absY = Math.abs(yRel);
      const ySign = yRel >= 0 ? 1 : -1;

      const tanA = Math.tan(src.wakeAngleRad);
      const y0 = 0.36 * src.beamM * (1 - 0.55 * src.planingFactor);
      const armY = y0 + sPlus * tanA;
      const dArm = absY - armY;

      const smithAtten = smithDepthM > 0 ? Math.exp(-0.18 * smithDepthM) : 1;
      const longitudinalDecay = 1 / Math.sqrt(1 + sPlus / Math.max(src.lengthM * 0.9, 12));
      const startRamp = smoothstep(0.06 * src.lengthM, 0.22 * src.lengthM, s);
      const armSigma = Math.max(src.beamM * 0.34, 1.6) + 0.075 * sPlus;

      // 1. Kelvin divergent V-arms: continuous leading cusp roller + feathered echelon wavelets (d|y|/ds = sqrt(2)).
      const bowMask = src.suppressBowWave ? smoothstep(0.32 * src.lengthM, 0.72 * src.lengthM, s) : 1;
      const armEnv =
        src.waveAmpM * smithAtten * longitudinalDecay * startRamp * bowMask * Math.exp(-(dArm * dArm) / (2 * armSigma * armSigma));

      const crestK = (2 * Math.PI) / clamp(src.beamM * 0.8 + 0.14 * sPlus, 3.2, 34);
      const crestPhase = crestK * dArm;
      const crestCos = Math.cos(crestPhase);
      const crestSin = Math.sin(crestPhase);

      const lambdaDiv =
        clamp(((2 * Math.PI * speed * speed) / G) * 0.68, Math.max(src.beamM * 0.65, 3.0), Math.max(src.lengthM * 0.42, 26)) *
        (1 + 0.0015 * sPlus);
      const kDiv = (2 * Math.PI) / lambdaDiv;
      const dPh_ds = 0.612 * kDiv;
      const dPh_dArm = -0.577 * kDiv;
      const phDiv = kDiv * (0.612 * sPlus - 0.577 * dArm);
      const divCos = Math.cos(phDiv);
      const divSin = Math.sin(phDiv);

      const dArm_dY = ySign;
      const dArm_dX = dirSign * tanA;
      const waveSum = 0.75 * crestCos + 0.50 * divCos;
      eta += armEnv * waveSum;
      const dEta_dArm =
        armEnv * ((-dArm / (armSigma * armSigma)) * waveSum - 0.75 * crestK * crestSin - 0.50 * dPh_dArm * divSin);
      const dEta_ds = armEnv * (-0.50 * dPh_ds * divSin);
      slX += dEta_dArm * dArm_dX + dEta_ds * -dirSign;
      slY += dEta_dArm * dArm_dY;
      velUp += armEnv * speed * 0.35 * (0.75 * crestSin + 0.50 * divSin);
      foam = Math.max(foam, clamp((armEnv / Math.max(src.waveAmpM, 0.1)) * clamp(speed / 4.0, 0, 1) * 0.68, 0, 0.85));

      // 1b. Bow shoulder pressure wave & breaking bow foam (suppressed for notched tug).
      if (!src.suppressBowWave && s > -0.1 * src.lengthM && s < 0.35 * src.lengthM) {
        const sB = s - 0.08 * src.lengthM;
        const sBW = Math.max(0.11 * src.lengthM, 2.0);
        const yBow = 0.48 * src.beamM + sPlus * 0.22;
        const dBowY = absY - yBow;
        const yBW = Math.max(0.18 * src.beamM, 1.2);
        const bowEnv =
          src.waveAmpM *
          smithAtten *
          0.65 *
          Math.exp(-((sB / sBW) ** 2)) *
          Math.exp(-(dBowY * dBowY) / (2 * yBW * yBW));
        if (bowEnv > 0.002) {
          eta += bowEnv;
          const dBow_ds = bowEnv * ((-2 * sB) / (sBW * sBW) + (s > 0 ? (0.22 * dBowY) / (yBW * yBW) : 0));
          const dBow_dAbsY = bowEnv * (-dBowY / (yBW * yBW));
          slX += dBow_ds * -dirSign;
          slY += dBow_dAbsY * ySign;
          foam = Math.max(foam, clamp((bowEnv / Math.max(src.waveAmpM, 0.1)) * clamp(speed / 3.0, 0, 1) * 0.9, 0, 0.95));
        }
      }

      // 2. Curved transverse Kelvin arcs meeting the cusp tangentially (strong on displacement, faint on plane).
      const wedgeMask = 1 - smoothstep(armY - 0.15 * armSigma, armY + 0.65 * armSigma, absY);
      if (src.transverseRatio > 0.01 && s > 0.35 * src.lengthM && wedgeMask > 0.005) {
        const lambdaT = clamp((2 * Math.PI * speed * speed) / G, src.beamM * 0.65, src.lengthM * 0.7);
        const kT = (2 * Math.PI) / lambdaT;
        const armDenom = Math.max(armY, 1.0);
        const sTrans = sPlus - (0.32 * yRel * yRel) / armDenom;
        const tEnv =
          0.52 *
          src.waveAmpM *
          src.transverseRatio *
          smithAtten *
          longitudinalDecay *
          smoothstep(0.35 * src.lengthM, 0.9 * src.lengthM, s) *
          wedgeMask;
        const phT = kT * sTrans;
        const cosT = Math.cos(phT);
        eta += tEnv * Math.sin(phT);
        slX += -dirSign * tEnv * kT * cosT;
        slY += -tEnv * kT * ((0.64 * yRel) / armDenom) * cosT;
        velUp += tEnv * speed * kT * 0.45 * cosT;
      }

      // 3. Planing transom hollow & centerline rooster-tail hump.
      if (src.planingFactor > 0.02 && s > 0.72 * src.lengthM && absY < 0.7 * src.beamM) {
        const sStern = s - 0.95 * src.lengthM;
        const sternWidth = Math.max(0.28 * src.beamM + 0.04 * Math.max(sStern, 0), 0.8);
        const latG = Math.exp(-(yRel * yRel) / (2 * sternWidth * sternWidth));
        const roosterG = Math.exp(-(((sStern - 0.45 * src.lengthM) / Math.max(0.32 * src.lengthM, 3.0)) ** 2));
        const hollowG = Math.exp(-((sStern / Math.max(0.22 * src.lengthM, 2.0)) ** 2));
        const rEta = src.waveAmpM * src.planingFactor * latG * (1.25 * roosterG - 0.75 * hollowG);
        eta += rEta;
        slY += -(yRel / (sternWidth * sternWidth)) * rEta;
        foam = Math.max(foam, clamp(src.planingFactor * latG * roosterG * 0.95, 0, 1));
      }
    }
  }

  // 4. Propeller slipstream wash astern of stern (or flared around stern quarters when backing).
  const washMag = Math.abs(src.propWashSpeedMs);
  if (washMag > 0.35) {
    const xProp = -0.49 * src.lengthM;
    const isAheadWash = src.propWashSpeedMs > 0;
    const sWash = isAheadWash ? xProp - x : x - (xProp - 0.1 * src.lengthM);
    const maxWashLen = isAheadWash
      ? clamp(washMag * 15, 30, src.lengthM * 2.1)
      : clamp(washMag * 8, 20, src.lengthM * 0.75);
    if (sWash > -3 && sWash < maxWashLen) {
      const sP = Math.max(sWash, 0);
      const yWashCurve = isAheadWash
        ? clamp((0.5 * src.rRadS * sP * sP) / Math.max(Math.abs(src.uMs), 1.5), -0.65 * sP, 0.65 * sP)
        : 0;
      const dyW = y - yWashCurve;
      const spreadSigma = isAheadWash
        ? Math.max(0.26 * src.beamM, 1.4) + 0.08 * sP
        : Math.max(0.46 * src.beamM, 2.2) + 0.16 * sP;
      const latMask = isAheadWash
        ? Math.exp(-(dyW * dyW) / (2 * spreadSigma * spreadSigma))
        : Math.exp(-(((Math.abs(dyW) - 0.42 * src.beamM) / (0.65 * spreadSigma)) ** 2));
      const axialDecay = smoothstep(-2.5, 2.0, sWash) * Math.exp(-sP / (0.55 * maxWashLen));
      const boilEnv = latMask * axialDecay;
      if (boilEnv > 0.01) {
        const boilAmp = 0.045 * clamp(washMag / 5, 0.2, 1.3) * boilEnv;
        const phB = 0.95 * sP - 5.2 * simTime;
        eta += boilAmp * Math.sin(phB);
        slX += (isAheadWash ? -1 : 1) * boilAmp * 0.95 * Math.cos(phB);
        const jetV = (isAheadWash ? -1 : 1) * washMag * 0.48 * boilEnv;
        jetU += jetV;
        foam = Math.max(foam, clamp(0.85 * boilEnv * clamp(washMag / 4.5, 0.25, 1), 0, 0.95));
      }
    }
  }

  // 5. Bow thruster lateral water jet + radiating wave rings.
  const btJetMag = Math.abs(src.thrusterJetVelMs);
  if (btJetMag > 0.25) {
    const jetDirY = src.thrusterJetVelMs >= 0 ? 1 : -1;
    const yExit = jetDirY * 0.47 * src.beamM;
    const latDist = (y - yExit) * jetDirY;
    const jetReach = clamp(btJetMag * 11, 20, Math.max(src.beamM * 4.5, 42));
    if (latDist > -2.5 && latDist < jetReach) {
      const latP = Math.max(latDist, 0);
      const advectSlope = clamp(src.uMs / Math.max(btJetMag, 1.0), -0.8, 1.2);
      const dxJet = x - (src.thrusterXM - advectSlope * 0.55 * latP);
      const jetWidth = Math.max(1.5, 0.08 * src.beamM) + 0.24 * latP;
      const jetEnv =
        smoothstep(-1.5, 1.4, latDist) *
        Math.exp(-(dxJet * dxJet) / (2 * jetWidth * jetWidth)) *
        Math.exp(-latP / (0.52 * jetReach));

      if (jetEnv > 0.005) {
        const ringAmp = (0.04 + 0.03 * clamp(btJetMag / 4, 0, 1.5)) * jetEnv;
        const phR = 0.72 * latP - 4.4 * simTime;
        eta += ringAmp * (0.35 + Math.sin(phR));
        const dEta_dLat = ringAmp * 0.72 * Math.cos(phR);
        slY += jetDirY * dEta_dLat;
        slX += -(dxJet / (jetWidth * jetWidth)) * ringAmp * 0.35;
        velUp += -ringAmp * 4.4 * Math.cos(phR);
        jetV += src.thrusterJetVelMs * jetEnv;
        jetU += -src.uMs * 0.25 * jetEnv;
        foam = Math.max(foam, clamp(0.95 * jetEnv * clamp(btJetMag / 2.8, 0.35, 1), 0, 0.98));
      }
    }

    // Subtle suction boil at opposite intake side of the tunnel.
    const intakeY = -jetDirY * 0.5 * src.beamM;
    const latIn = (y - intakeY) * -jetDirY;
    const dxIn = x - src.thrusterXM;
    if (latIn > -1 && latIn < 10) {
      const inEnv = smoothstep(-0.8, 0.8, latIn) * Math.exp(-(dxIn * dxIn) / 8) * Math.exp(-Math.max(latIn, 0) / 3.5);
      foam = Math.max(foam, 0.45 * inEnv);
    }
  }

  // Transform body-frame derivatives (slX, slY) and jet velocities (jetU, jetV) to world ENU.
  const slopeEast = slX * src.sinPsi + slY * src.cosPsi;
  const slopeNorth = slX * src.cosPsi - slY * src.sinPsi;
  const jetEastMs = jetU * src.sinPsi + jetV * src.cosPsi;
  const jetNorthMs = jetU * src.cosPsi - jetV * src.sinPsi;

  return { eta, slopeEast, slopeNorth, velUp, jetEastMs, jetNorthMs, foam };
}

/**
 * Superposes wake surface elevations, slopes, jet velocities, and foam from all active wakes,
 * excluding the querying vessel's own wakeGroupId (and attenuating in shallow < 0.3 m shoreline water).
 */
export function sampleWakeField(
  sources: readonly VesselWakeSource[],
  east: number,
  north: number,
  simTime: number,
  depthM: number | null = null,
  smithDepthM = 0,
  excludeGroupId?: string,
): WakeSample {
  if (sources.length === 0) return ZERO_WAKE;
  if (depthM !== null && depthM <= 0.3) return ZERO_WAKE;

  const atten =
    depthM === null
      ? 1
      : (() => {
          const t = clamp((depthM - 0.3) / (2.2 - 0.3), 0, 1);
          return t * t * (3 - 2 * t);
        })();

  let eta = 0;
  let slopeEast = 0;
  let slopeNorth = 0;
  let velUp = 0;
  let jetEastMs = 0;
  let jetNorthMs = 0;
  let foam = 0;

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i]!;
    if (excludeGroupId && src.groupId === excludeGroupId) continue;
    const s = sampleSingleWake(src, east, north, simTime, smithDepthM);
    eta += s.eta;
    slopeEast += s.slopeEast;
    slopeNorth += s.slopeNorth;
    velUp += s.velUp;
    jetEastMs += s.jetEastMs;
    jetNorthMs += s.jetNorthMs;
    foam = Math.max(foam, s.foam);
  }

  // Constructive multi-wake superposition breaking boost.
  const totalSlope = Math.hypot(slopeEast, slopeNorth);
  if (Math.abs(eta) > 0.35 || totalSlope > 0.18) {
    foam = Math.max(foam, clamp((Math.abs(eta) - 0.25) * 0.9 + totalSlope * 0.8, 0, 0.95));
  }

  return {
    eta: eta * atten,
    slopeEast: slopeEast * atten,
    slopeNorth: slopeNorth * atten,
    velUp: velUp * atten,
    jetEastMs: jetEastMs * atten,
    jetNorthMs: jetNorthMs * atten,
    foam: foam * atten,
  };
}

/**
 * Computes 3DOF hydrodynamic forces on a vessel induced by OTHER vessels' wakes and thruster/prop jets
 * (Froude-Krylov wave-slope drift + cross-flow jet wash impulse across 3 hull stations).
 */
export function computeWakeInteractionForces(
  lengthM: number,
  beamM: number,
  draftM: number,
  massKg: number,
  east: number,
  north: number,
  psi: number,
  sources: readonly VesselWakeSource[],
  simTime: number,
  depthM: number | null,
  excludeGroupId?: string,
): Forces3 {
  if (sources.length === 0 || (depthM !== null && depthM < 0.3)) {
    return { X: 0, Y: 0, N: 0 };
  }

  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);
  const stationFracs = [-0.36, 0, 0.36] as const;

  let X = 0;
  let Y = 0;
  let N = 0;
  const stationMass = massKg / stationFracs.length;
  const lateralProjAreaPerStation = (lengthM / stationFracs.length) * draftM;
  const axialProjAreaPerStation = (beamM * draftM) / stationFracs.length;

  for (let i = 0; i < stationFracs.length; i++) {
    const x = stationFracs[i]! * lengthM;
    const se = east + x * sinP;
    const sn = north + x * cosP;
    const w = sampleWakeField(sources, se, sn, simTime, depthM, draftM * 0.4, excludeGroupId);

    // Body-frame wave slope (dEta/dx, dEta/dy) & jet velocity (jetU, jetV).
    const slX = w.slopeEast * sinP + w.slopeNorth * cosP;
    const slY = w.slopeEast * cosP - w.slopeNorth * sinP;
    const jetU = w.jetEastMs * sinP + w.jetNorthMs * cosP;
    const jetV = w.jetEastMs * cosP - w.jetNorthMs * sinP;

    // Slope hydrostatic gravity push (clamped for extreme steepness).
    const fxSlope = -stationMass * G * clamp(slX, -0.25, 0.25) * 0.45;
    const fySlope = -stationMass * G * clamp(slY, -0.25, 0.25) * 0.85;

    // Cross-flow & axial quadratic thruster/prop wash impulse.
    const fxJet = 0.5 * RHO_FRESH * axialProjAreaPerStation * 0.9 * jetU * Math.abs(jetU);
    const fyJet = 0.5 * RHO_FRESH * lateralProjAreaPerStation * 1.15 * jetV * Math.abs(jetV);

    const fx = fxSlope + fxJet;
    const fy = fySlope + fyJet;
    X += fx;
    Y += fy;
    N += x * fy;
  }

  return { X, Y, N };
}
