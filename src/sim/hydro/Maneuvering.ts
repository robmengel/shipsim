// MMG-style 3DOF hull forces (surge / sway / yaw) at midship.
//
// The classic MMG non-dimensionalisation divides by U^2 and blows up near zero speed
// (harbour manoeuvring, thruster-only turns). We nondimensionalise with an effective
// speed that includes the rotational velocity at the ends, Ueff = sqrt(u^2 + v^2 + (rL/2)^2),
// which keeps v' and r' bounded and degrades gracefully into cross-flow drag at rest.

import { RHO_FRESH } from '../../shared/units';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import { DEEP_WATER_MULTIPLIERS, type ShallowMultipliers } from './ShallowWater';

export interface Forces3 {
  X: number;
  Y: number;
  N: number;
}

const U_MIN = 0.05;

export function hullForces(
  def: VesselDefinition,
  u: number,
  v: number,
  r: number,
  shallow: ShallowMultipliers = DEEP_WATER_MULTIPLIERS,
): Forces3 {
  const { length: L, draft: d } = def.dimensions;
  const c = def.mmg;

  const Ueff = Math.max(Math.sqrt(u * u + v * v + 0.25 * r * r * L * L), U_MIN);
  const vp = v / Ueff;
  const rp = (r * L) / Ueff;
  const q = 0.5 * RHO_FRESH * L * d * Ueff * Ueff;

  const vp2 = vp * vp;
  const rp2 = rp * rp;

  // Resistance on wetted area (more physical than R'0 for shallow, beamy hulls),
  // plus a small linear term so the hull eventually comes to rest.
  const res = def.resistance;
  const k = 0.5 * RHO_FRESH * res.wettedArea * res.Ct * (u < 0 ? res.asternFactor : 1) * shallow.resistanceMult;
  const resistance = k * u * Math.abs(u) + k * 0.1 * u;

  const X = q * (c.Xvv * vp2 + c.Xvr * vp * rp + c.Xrr * rp2 + c.Xvvvv * vp2 * vp2) - resistance;

  const Y =
    q *
    (c.Yv * shallow.yvMult * vp +
      c.Yr * rp +
      c.Yvvv * vp2 * vp +
      c.Yvvr * vp2 * rp +
      c.Yvrr * vp * rp2 +
      c.Yrrr * rp2 * rp);

  const N =
    q *
    L *
    (c.Nv * shallow.nvMult * vp +
      c.Nr * shallow.nrMult * rp +
      c.Nvvv * vp2 * vp +
      c.Nvvr * vp2 * rp +
      c.Nvrr * vp * rp2 +
      c.Nrrr * rp2 * rp);

  return { X, Y, N };
}
