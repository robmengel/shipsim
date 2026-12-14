// Towing on a wire hawser: continuous catenary + elastic snap load, projecting equal and
// opposite 3D tension onto tug stern H-bitt and barge bow fairlead.

import { clamp } from '../../core/math';
import type { Forces3 } from '../../hydro/Maneuvering';
import type { VesselDefinition } from '../../vessel/VesselDefinition';
import type { VesselState } from '../../vessel/Vessel';

export const TUG_BITT_FRAC = -0.09;
export const BARGE_BOW_FRAC = 0.48;

export interface HawserForceResult {
  tugForce: Forces3;
  bargeForce: Forces3;
  tensionN: number;
  loadRatio: number;
  spanM: number;
}

function projectToBody(
  fEast: number,
  fNorth: number,
  psi: number,
  armX: number,
): Forces3 {
  const s = Math.sin(psi);
  const c = Math.cos(psi);
  const X = fEast * s + fNorth * c;
  const Y = fEast * c - fNorth * s;
  return { X, Y, N: armX * Y };
}

export function computeHawserForces(
  tugState: VesselState,
  bargeState: VesselState,
  tugDef: VesselDefinition,
  bargeDef: VesselDefinition,
  tugHeave: number,
  tugPitch: number,
  bargeHeave: number,
  bargePitch: number,
  hawserLengthM: number,
  breakLoadN = 2_200_000,
  tugVz = 0,
  bargeVz = 0,
): HawserForceResult {
  const xT = TUG_BITT_FRAC * tugDef.dimensions.length;
  const xB = BARGE_BOW_FRAC * bargeDef.dimensions.length;

  const sT = Math.sin(tugState.psi);
  const cT = Math.cos(tugState.psi);
  const sB = Math.sin(bargeState.psi);
  const cB = Math.cos(bargeState.psi);

  const eT = tugState.east + xT * sT;
  const nT = tugState.north + xT * cT;
  const zT = tugDef.dimensions.depth - tugDef.dimensions.draft + 1.0 + tugHeave + xT * tugPitch;

  const eB = bargeState.east + xB * sB;
  const nB = bargeState.north + xB * cB;
  const zB = bargeDef.dimensions.depth - bargeDef.dimensions.draft + 0.8 + bargeHeave + xB * bargePitch;

  // Vector from barge fairlead -> tug bitt (direction of force pulling the barge).
  const de = eT - eB;
  const dn = nT - nB;
  const dz = zT - zB;
  const dH = Math.hypot(de, dn);
  const d3 = Math.hypot(dH, dz);

  // Fairlead ENU velocities to evaluate line opening speed & snap loads.
  const vYt = tugState.v + tugState.r * xT;
  const veT = tugState.u * sT + vYt * cT;
  const vnT = tugState.u * cT - vYt * sT;

  const vYb = bargeState.v + bargeState.r * xB;
  const veB = bargeState.u * sB + vYb * cB;
  const vnB = bargeState.u * cB - vYb * sB;

  const invD3 = d3 > 0.05 ? 1 / d3 : 0;
  const vOpen = d3 > 0.05 ? (de * (veT - veB) + dn * (vnT - vnB) + dz * (tugVz - bargeVz)) * invD3 : 0;

  // Heavy 2.25" steel wire catenary sag tension (~480 N/m submerged).
  const wSub = 480;
  const slack = Math.max(hawserLengthM - d3, 0);
  const sag = Math.sqrt(0.375 * hawserLengthM * slack + 1.35 * 1.35);
  const catFade = clamp(d3 / (0.25 * Math.max(hawserLengthM, 1)), 0, 1);
  const tCat = ((wSub * hawserLengthM * hawserLengthM) / (8 * sag)) * catFade;

  // Elastic wire + shock-pennant stretch & nonlinear snap damping when taut and opening.
  const ext = Math.max(d3 - hawserLengthM, 0);
  let tElastic = 0;
  if (ext > 0) {
    const kAxial = 2.4e5;
    const dampRamp = clamp(ext / 0.15, 0, 1);
    const vPos = Math.max(vOpen, 0);
    const cSnap = 2.2e5 * (1 + 1.2 * vPos) * dampRamp;
    tElastic = kAxial * ext + cSnap * vPos;
  }

  const tensionN = Math.max(0, tCat + tElastic);
  const tHoriz = tensionN * (dH * invD3);
  const invDH = dH > 0.05 ? 1 / dH : 0;
  const fEastBarge = tHoriz * de * invDH;
  const fNorthBarge = tHoriz * dn * invDH;

  return {
    bargeForce: projectToBody(fEastBarge, fNorthBarge, bargeState.psi, xB),
    tugForce: projectToBody(-fEastBarge, -fNorthBarge, tugState.psi, xT),
    tensionN,
    loadRatio: tensionN / breakLoadN,
    spanM: d3,
  };
}
