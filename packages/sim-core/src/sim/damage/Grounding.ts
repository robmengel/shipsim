// Multi-station keel contact detection against DepthField, friction, and slope repulsion.
//
// Body frame: x forward (+), y starboard (+).
// Attitude sign convention:
//   heave > 0 = lifted above still water
//   pitch < 0 = bow down  -> deeper at x > 0
//   roll  > 0 = stbd down -> deeper at y > 0
// Station keel depth below water surface = effectiveDraft - heave - x*pitch + y*roll.

import { G, RHO_FRESH } from '../../shared/units';
import type { DepthField } from '../bathymetry/DepthField';
import { clamp } from '../core/math';
import type { Geo } from '../world/Geo';

export const KEEL_STATIONS: ReadonlyArray<readonly [xFrac: number, yFrac: number]> = [
  [0.46, 0],
  [0.3, -0.42],
  [0.3, 0.42],
  [0, -0.48],
  [0, 0],
  [0, 0.48],
  [-0.3, -0.45],
  [-0.3, 0.45],
  [-0.46, 0],
];

export interface SampledStation {
  x: number;
  y: number;
  waterDepth: number;
  gradEast: number;
  gradNorth: number;
}

export interface GroundingSample {
  depthAtCenter: number | null;
  stations: SampledStation[];
}

export interface GroundingForces {
  X: number;
  Y: number;
  N: number;
  scrapePowerW: number;
  maxLocalSpeed: number;
}

export interface GroundingGeometry {
  minUkc: number | null;
  maxPen: number;
  groundLift: number;
  groundPitch: number;
  groundRoll: number;
}

const MU_BOTTOM = 0.28; // wet sand/mud/silt typical of Lake St. Clair

/** Sample depth + depth gradient at midship and 9 keel stations once per tick. */
export function sampleGrounding(
  df: DepthField,
  geo: Geo,
  east: number,
  north: number,
  psi: number,
  L: number,
  B: number,
  skipGradients = false,
  preSampledCenterDepth?: number | null,
): GroundingSample {
  const depthAtCenter =
    preSampledCenterDepth !== undefined ? preSampledCenterDepth : df.sampleDepthLocal(geo, east, north);
  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);
  const stations: SampledStation[] = [];

  for (const [xf, yf] of KEEL_STATIONS) {
    const x = xf * L;
    const y = yf * B;
    const se = east + x * sinP + y * cosP;
    const sn = north + x * cosP - y * sinP;
    const h = df.sampleDepthLocal(geo, se, sn);
    if (h === null) continue;
    if (skipGradients) {
      stations.push({ x, y, waterDepth: h, gradEast: 0, gradNorth: 0 });
    } else {
      const [ge, gn] = df.sampleGradientLocal(geo, se, sn, 30);
      stations.push({ x, y, waterDepth: h, gradEast: ge, gradNorth: gn });
    }
  }
  return { depthAtCenter, stations };
}

/** Kinematic UKC and vertical/attitude lift caused by keel-bottom contact. */
export function computeGroundingGeometry(
  sample: GroundingSample,
  effectiveDraft: number,
  squatMean: number,
  squatTrimRad: number,
  L: number,
  B: number,
  waveHeave = 0,
  wavePitch = 0,
  waveRoll = 0,
): GroundingGeometry {
  if (sample.stations.length === 0) {
    return { minUkc: null, maxPen: 0, groundLift: 0, groundPitch: 0, groundRoll: 0 };
  }

  let minUkc = Infinity;
  let maxPen = 0;
  let liftSum = 0;
  let pitchSum = 0;
  let rollSum = 0;
  let hits = 0;

  for (const s of sample.stations) {
    const keelDepth =
      effectiveDraft + squatMean - waveHeave - s.x * (squatTrimRad + wavePitch) + s.y * waveRoll;
    const ukc = s.waterDepth - keelDepth;
    if (ukc < minUkc) minUkc = ukc;
    if (ukc < 0) {
      const pen = -ukc;
      if (pen > maxPen) maxPen = pen;
      liftSum += pen;
      // Positive pen at bow (+x) lifts bow (+pitch); positive pen at stbd (+y) lifts stbd (-roll).
      pitchSum += (pen * (s.x / (0.5 * L))) / (0.5 * L);
      rollSum -= (pen * (s.y / (0.5 * B))) / (0.5 * B);
      hits++;
    }
  }

  if (hits === 0) {
    return { minUkc, maxPen: 0, groundLift: 0, groundPitch: 0, groundRoll: 0 };
  }

  return {
    minUkc,
    maxPen,
    groundLift: Math.min(0.45 * (liftSum / hits), 0.7 * effectiveDraft),
    groundPitch: clamp(0.35 * (pitchSum / hits), -0.06, 0.06),
    groundRoll: clamp(0.4 * (rollSum / hits), -0.15, 0.15),
  };
}

/** Horizontal friction + shoal-slope repulsion evaluated for RK4 substep kinematics. */
export function computeGroundingForces(
  sample: GroundingSample,
  psi: number,
  u: number,
  v: number,
  r: number,
  effectiveDraft: number,
  heave: number,
  pitch: number,
  roll: number,
  massKg: number,
  L: number,
  B: number,
): GroundingForces {
  if (sample.stations.length === 0) {
    return { X: 0, Y: 0, N: 0, scrapePowerW: 0, maxLocalSpeed: 0 };
  }

  // Soft waterplane spring; capped per-station so total normal force stays well inside RK4 stability.
  const kStation = (0.08 * RHO_FRESH * G * L * B) / KEEL_STATIONS.length;
  const maxFnStation = (0.5 * massKg * G) / KEEL_STATIONS.length;
  const sinP = Math.sin(psi);
  const cosP = Math.cos(psi);

  let X = 0;
  let Y = 0;
  let N = 0;
  let scrapePowerW = 0;
  let maxLocalSpeed = 0;

  for (const s of sample.stations) {
    const keelDepth = effectiveDraft - heave - s.x * pitch + s.y * roll;
    const pen = keelDepth - s.waterDepth;
    if (pen <= 0) continue;

    // Progressive bottom stiffness: gentle kiss (5 cm) is easy to back off,
    // while deep grounding or dry-shore contact ramps steeply to halt the hull.
    const effPen = pen + 2.0 * pen * pen;
    const Fn = Math.min(kStation * effPen, maxFnStation);

    // Local body-frame velocity at station (x, y).
    const ui = u - r * s.y;
    const vi = v + r * s.x;
    const speed = Math.hypot(ui, vi);
    if (speed > maxLocalSpeed) maxLocalSpeed = speed;

    const denom = Math.hypot(speed, 0.15);
    const fxFric = -MU_BOTTOM * Fn * (ui / denom);
    const fyFric = -MU_BOTTOM * Fn * (vi / denom);

    // Clamp world depth gradient magnitude so cliff edges don't inject spikes; project to body frame.
    const gMag = Math.hypot(s.gradEast, s.gradNorth);
    const gScale = gMag > 0.35 ? 0.35 / gMag : 1;
    const ge = s.gradEast * gScale;
    const gn = s.gradNorth * gScale;
    const gbx = ge * sinP + gn * cosP;
    const gby = ge * cosP - gn * sinP;

    const fxSlope = Fn * 4.0 * gbx;
    const fySlope = Fn * 4.0 * gby;

    const fx = fxFric + fxSlope;
    const fy = fyFric + fySlope;
    X += fx;
    Y += fy;
    N += s.x * fy - s.y * fx;
    scrapePowerW += MU_BOTTOM * Fn * speed;
  }

  return { X, Y, N, scrapePowerW, maxLocalSpeed };
}
