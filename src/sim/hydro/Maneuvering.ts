// MMG-style 3DOF hull forces (surge / sway / yaw) at midship.
//
// The classic MMG non-dimensionalisation divides by U^2 and blows up near zero speed
// (harbour manoeuvring, thruster-only turns). We nondimensionalise with an effective
// speed that includes the rotational velocity at the ends, Ueff = sqrt(u^2 + v^2 + (rL/2)^2),
// which keeps v' and r' bounded and degrades gracefully into cross-flow drag at rest.

import { G, RHO_FRESH } from '../../shared/units';
import { clamp } from '../core/math';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import { DEEP_WATER_MULTIPLIERS, type ShallowMultipliers } from './ShallowWater';
import { effectiveHullRegime } from './WakePhysics';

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

  // Wetted-area frictional resistance plus Froude-number wave-making ("hull speed") drag.
  const res = def.resistance;
  const Fn = Math.abs(u) / Math.sqrt(G * Math.max(L, 1));
  const smooth = (e0: number, e1: number, x: number): number => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const regime = effectiveHullRegime(def);
  let cw: number;
  if (regime === 'displacement' || u <= 0) {
    const FnCrit = Math.max(0.16, 0.5 - 0.33 * def.dimensions.blockCoefficient);
    cw =
      0.0012 * (Fn / FnCrit) ** 4 +
      0.012 * Math.max(0, (Fn - FnCrit) / Math.max(0.4 - FnCrit, 0.08)) ** 3;
  } else {
    const humpPeak = regime === 'planing' ? 0.0014 : 0.0038;
    const hump = humpPeak * Math.exp(-(((Fn - 0.48) / 0.2) ** 2)) * smooth(0.15, 0.35, Fn);
    const subHump = 0.0006 * (Math.min(Fn, 0.42) / 0.42) ** 3;
    const spray = (regime === 'planing' ? 0.0008 : 0.002) * smooth(0.65, 1.35, Fn);
    cw = subHump + hump + spray;
  }
  const ctEff = res.Ct + cw;
  const k = 0.5 * RHO_FRESH * res.wettedArea * ctEff * (u < 0 ? res.asternFactor : 1) * shallow.resistanceMult;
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
