// Vessel-to-vessel 2D capsule collision resolution, angular/linear impulse response, and hull impact damage.

import { clamp } from '../core/math';
import type { Vessel } from '../vessel/Vessel';

const RESTITUTION = 0.15;
const FRICTION = 0.2;
const MIN_DAMAGE_SPEED_MS = 0.7;

export function collisionPairKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}|${idB}` : `${idB}|${idA}`;
}

export function closestPointsOnSegments(
  ax0: number,
  ay0: number,
  ax1: number,
  ay1: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
): [number, number, number, number] {
  const d1x = ax1 - ax0;
  const d1y = ay1 - ay0;
  const d2x = bx1 - bx0;
  const d2y = by1 - by0;
  const rx = ax0 - bx0;
  const ry = ay0 - by0;
  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;

  let s = 0;
  let t = 0;

  if (a <= 1e-6 && e <= 1e-6) {
    return [ax0, ay0, bx0, by0];
  }
  if (a <= 1e-6) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e <= 1e-6) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }

  return [ax0 + d1x * s, ay0 + d1y * s, bx0 + d2x * t, by0 + d2y * t];
}

export function applyWorldImpulse(
  vessel: Vessel,
  jx: number,
  jy: number,
  leverE: number,
  leverN: number,
  invM: number,
  invI: number,
): void {
  const dVe = jx * invM;
  const dVn = jy * invM;
  const sinP = Math.sin(vessel.state.psi);
  const cosP = Math.cos(vessel.state.psi);
  vessel.state.u += dVe * sinP + dVn * cosP;
  vessel.state.v += dVe * cosP - dVn * sinP;
  const tauCw = leverN * jx - leverE * jy;
  vessel.state.r += tauCw * invI;
}

function applyImpactDamage(vessel: Vessel, vApproach: number, massShare: number): void {
  const dmgScale = vessel.def.seaworthiness?.damageScale ?? 1;
  const dmg = clamp((vApproach - MIN_DAMAGE_SPEED_MS) * 6.0 * massShare * dmgScale, 0, 25);
  if (dmg <= 0) return;
  vessel.damage.hullIntegrity = clamp(vessel.damage.hullIntegrity - dmg, 0, 100);
  if (vessel.damage.hullIntegrity < 85 && !vessel.damage.isBroken && !vessel.def.seaworthiness?.unsinkable) {
    vessel.damage.breachArea = Math.max(
      vessel.damage.breachArea,
      0.015 * ((85 - vessel.damage.hullIntegrity) / 85) ** 1.5,
    );
  }
}

export function resolveVesselCollisions(
  vessels: Iterable<Vessel>,
  skipPairs: ReadonlySet<string>,
  _dt: number,
): void {
  const active: Vessel[] = [];
  for (const v of vessels) {
    if (!v.damage.isSunk) active.push(v);
  }
  const n = active.length;
  if (n < 2) return;

  for (let i = 0; i < n; i++) {
    const a = active[i]!;
    for (let j = i + 1; j < n; j++) {
      const b = active[j]!;
      if (skipPairs.has(collisionPairKey(a.id, b.id))) continue;

      const maxRange = (a.L + b.L) * 0.55;
      const dxC = a.state.east - b.state.east;
      const dyC = a.state.north - b.state.north;
      if (dxC * dxC + dyC * dyC > maxRange * maxRange) continue;

      const ha = Math.max(0, (a.L - a.B) * 0.5);
      const hb = Math.max(0, (b.L - b.B) * 0.5);
      const faE = Math.sin(a.state.psi);
      const faN = Math.cos(a.state.psi);
      const fbE = Math.sin(b.state.psi);
      const fbN = Math.cos(b.state.psi);

      const [caE, caN, cbE, cbN] = closestPointsOnSegments(
        a.state.east - ha * faE,
        a.state.north - ha * faN,
        a.state.east + ha * faE,
        a.state.north + ha * faN,
        b.state.east - hb * fbE,
        b.state.north - hb * fbN,
        b.state.east + hb * fbE,
        b.state.north + hb * fbN,
      );

      let ne = caE - cbE;
      let nn = caN - cbN;
      const dist = Math.hypot(ne, nn);
      const sumR = (a.B + b.B) * 0.5;
      if (dist >= sumR) continue;

      if (dist > 1e-4) {
        ne /= dist;
        nn /= dist;
      } else {
        const cLen = Math.hypot(dxC, dyC);
        if (cLen > 1e-4) {
          ne = dxC / cLen;
          nn = dyC / cLen;
        } else {
          ne = 1;
          nn = 0;
        }
      }

      const invMA = 1 / Math.max(a.mass + a.mxA * 0.3, 1);
      const invMB = 1 / Math.max(b.mass + b.mxA * 0.3, 1);
      const invIA = 1 / Math.max(a.Iz + a.JzA * 0.3, 1);
      const invIB = 1 / Math.max(b.Iz + b.JzA * 0.3, 1);
      const wSum = invMA + invMB;

      const pen = sumR - dist;
      a.state.east += ne * pen * (invMA / wSum);
      a.state.north += nn * pen * (invMA / wSum);
      b.state.east -= ne * pen * (invMB / wSum);
      b.state.north -= nn * pen * (invMB / wSum);

      const leA = caE - a.state.east;
      const lnA = caN - a.state.north;
      const leB = cbE - b.state.east;
      const lnB = cbN - b.state.north;

      const vaE = a.state.u * faE + a.state.v * faN + a.state.r * lnA;
      const vaN = a.state.u * faN - a.state.v * faE - a.state.r * leA;
      const vbE = b.state.u * fbE + b.state.v * fbN + b.state.r * lnB;
      const vbN = b.state.u * fbN - b.state.v * fbE - b.state.r * leB;

      const rvE = vaE - vbE;
      const rvN = vaN - vbN;
      const vApproach = -(rvE * ne + rvN * nn);
      if (vApproach <= 0) continue;

      const rCrossNA = lnA * ne - leA * nn;
      const rCrossNB = lnB * ne - leB * nn;
      const denomN = wSum + rCrossNA * rCrossNA * invIA + rCrossNB * rCrossNB * invIB;
      const jN = ((1 + RESTITUTION) * vApproach) / Math.max(denomN, 1e-9);

      const te = -nn;
      const tn = ne;
      const rvT = rvE * te + rvN * tn;
      const rCrossTA = lnA * te - leA * tn;
      const rCrossTB = lnB * te - leB * tn;
      const denomT = wSum + rCrossTA * rCrossTA * invIA + rCrossTB * rCrossTB * invIB;
      const jT = clamp(-rvT / Math.max(denomT, 1e-9), -FRICTION * jN, FRICTION * jN);

      const jx = jN * ne + jT * te;
      const jy = jN * nn + jT * tn;
      applyWorldImpulse(a, jx, jy, leA, lnA, invMA, invIA);
      applyWorldImpulse(b, -jx, -jy, leB, lnB, invMB, invIB);

      if (vApproach > MIN_DAMAGE_SPEED_MS) {
        applyImpactDamage(a, vApproach, invMA / wSum);
        applyImpactDamage(b, vApproach, invMB / wSum);
      }
    }
  }
}
