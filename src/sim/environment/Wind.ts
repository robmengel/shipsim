// Mean wind + gusts and aerodynamic windage forces on high-sided Great Lakes vessels.

import { DEG } from '../../shared/units';
import type { VesselDefinition } from '../vessel/VesselDefinition';

const RHO_AIR = 1.225; // kg/m^3

export interface WindConfig {
  speedMs: number;
  /** Meteorological direction wind blows FROM (deg clockwise from north). */
  dirFromDeg: number;
  gustFactor: number;
}

export interface WindSample {
  speedMs: number;
  fromRad: number;
  eastMs: number;
  northMs: number;
}

export function sampleWind(cfg: WindConfig, simTime: number): WindSample {
  const fromRad = cfg.dirFromDeg * DEG;
  if (cfg.speedMs <= 0) return { speedMs: 0, fromRad, eastMs: 0, northMs: 0 };

  const gust =
    1 +
    cfg.gustFactor *
      (0.55 * Math.sin(0.23 * simTime + 0.4) +
        0.3 * Math.sin(0.59 * simTime + 1.9) +
        0.15 * Math.sin(1.13 * simTime + 3.1));
  const speedMs = Math.max(0, cfg.speedMs * gust);
  // Meteorological "from" direction -> vector blows toward (fromRad + PI).
  const eastMs = -Math.sin(fromRad) * speedMs;
  const northMs = -Math.cos(fromRad) * speedMs;
  return { speedMs, fromRad, eastMs, northMs };
}

export function windForces(
  def: VesselDefinition,
  headingRad: number,
  u: number,
  v: number,
  windEastMs: number,
  windNorthMs: number,
): { X: number; Y: number; N: number } {
  if (windEastMs === 0 && windNorthMs === 0) return { X: 0, Y: 0, N: 0 };

  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const freeboard = Math.max(D - T, 1);

  const sinH = Math.sin(headingRad);
  const cosH = Math.cos(headingRad);
  const ve = u * sinH + v * cosH;
  const vn = u * cosH - v * sinH;

  const awe = windEastMs - ve;
  const awn = windNorthMs - vn;
  const awx = awe * sinH + awn * cosH;
  const awy = awe * cosH - awn * sinH;
  const vr = Math.hypot(awx, awy);
  if (vr < 1e-3) return { X: 0, Y: 0, N: 0 };

  const Af = def.windage?.frontalArea ?? 0.85 * B * (freeboard + 6);
  const Al = def.windage?.lateralArea ?? 0.9 * L * freeboard + 120;

  const X = 0.5 * RHO_AIR * 0.85 * Af * vr * awx;
  const Y = 0.5 * RHO_AIR * 1.15 * Al * vr * awy;
  const N = -0.03 * L * Y;
  return { X, Y, N };
}
