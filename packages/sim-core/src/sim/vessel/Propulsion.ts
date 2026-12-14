// Propeller thrust from an open-water KT(J) curve, with a simple astern model.

import { RHO_FRESH } from '../../shared/units';
import { clamp } from '../core/math';
import type { PropellerDef } from './VesselDefinition';

export interface PropellerResult {
  /** Gross propeller thrust (N), + ahead. Apply (1 - t) for net force on the hull. */
  thrust: number;
  kt: number;
  /** Advance speed at the propeller disc (m/s). */
  ua: number;
}

/**
 * @param n   shaft speed (rev/s), negative = astern
 * @param uP  local surge velocity at the propeller (m/s)
 */
export function propellerThrust(p: PropellerDef, n: number, uP: number): PropellerResult {
  const D = p.diameter;
  const ua = uP * (1 - p.wakeFraction);
  const [k0, k1, k2] = p.kt;

  if (Math.abs(n) < 1e-3) return { thrust: 0, kt: 0, ua };

  const nAbs = Math.abs(n);
  // For astern rotation, treat the prop as reversed: positive "J" when moving astern.
  const J = clamp((n > 0 ? ua : -ua) / (nAbs * D), -1, 2);
  let kt = k0 + k1 * J + k2 * J * J;
  if (n < 0) kt *= p.asternFactor;
  kt = Math.max(kt, -0.3);

  const mag = RHO_FRESH * nAbs * nAbs * D * D * D * D * kt;
  return { thrust: n > 0 ? mag : -mag, kt, ua };
}
