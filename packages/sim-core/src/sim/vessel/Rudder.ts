// MMG rudder model: lift from effective inflow including propeller slipstream,
// so the rudder still bites at low speed when the prop is turning ahead.

import { RHO_FRESH } from '../../shared/units';
import type { RudderDef } from './VesselDefinition';

export interface RudderResult {
  X: number;
  Y: number;
  /** Yaw moment about midship (excluding lateral-offset X contribution). */
  N: number;
  normalForce: number;
  inflowSpeed: number;
}

/**
 * @param delta  rudder angle (rad, + starboard)
 * @param ua     propeller advance speed (m/s)
 * @param n      shaft speed (rev/s)
 * @param D      propeller diameter (m)
 * @param kt     propeller thrust coefficient at current J
 * @param v,r    hull sway (m/s) and yaw rate (rad/s)
 */
export function rudderForces(
  rd: RudderDef,
  L: number,
  delta: number,
  ua: number,
  n: number,
  D: number,
  kt: number,
  v: number,
  r: number,
): RudderResult {
  // Longitudinal inflow: blend of free stream and accelerated prop slipstream.
  const eta = Math.min(D / rd.span, 1);
  let uR: number;
  if (n > 0 && kt > 0) {
    const slip = Math.sqrt(ua * ua + (8 * kt * n * n * D * D) / Math.PI);
    uR = rd.epsilon * (eta * (ua + rd.kappa * (slip - ua)) + (1 - eta) * ua);
  } else {
    uR = rd.epsilon * ua;
  }

  // Lateral inflow, straightened by the hull (gammaR) and including yaw at the stern.
  const vR = rd.gammaR * (-v - rd.lR * r * L);

  const uAbs = Math.max(Math.abs(uR), 1e-3);
  const alpha = delta - Math.atan(vR / uAbs);
  const fAlpha = (6.13 * rd.aspectRatio) / (rd.aspectRatio + 2.25);
  let FN = 0.5 * RHO_FRESH * rd.area * fAlpha * (uR * uR + vR * vR) * Math.sin(alpha);
  if (uR < 0) FN *= -0.5; // reversed flow: weaker, opposite sense

  const cosD = Math.cos(delta);
  const xR = rd.xR * L;
  const xH = rd.xH * L;
  return {
    X: -(1 - rd.tR) * FN * Math.sin(delta),
    Y: -(1 + rd.aH) * FN * cosD,
    N: -(xR + rd.aH * xH) * FN * cosD,
    normalForce: FN,
    inflowSpeed: Math.hypot(uR, vR),
  };
}
