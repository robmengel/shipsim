// Cubic Hermite snapshot interpolation buffer for smooth C1 vessel motion across 20-60 Hz snapshots.

import type { TorpedoSnapshot, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { clamp, lerp, lerpAngle, wrap2Pi } from '@shipsim/sim-core/sim/core/math';

interface StampedSnapshot {
  snap: WorldSnapshot;
  at: number;
}

function hermite(p0: number, m0: number, p1: number, m1: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * m1;
}

export class SnapshotBuffer {
  private prev: StampedSnapshot | null = null;
  private curr: StampedSnapshot | null = null;

  clear(): void {
    this.prev = null;
    this.curr = null;
  }

  push(snap: WorldSnapshot, nowMs: number): void {
    this.prev = this.curr;
    this.curr = { snap, at: nowMs };
  }

  get latest(): WorldSnapshot | null {
    return this.curr?.snap ?? null;
  }

  interpolatedSimTime(nowMs: number): number {
    if (!this.curr) return 0;
    if (!this.prev || this.curr.snap.paused) return this.curr.snap.simTime;
    const span = this.curr.at - this.prev.at;
    const t = span > 0 ? clamp((nowMs - this.curr.at) / span, 0, 1) : 1;
    let simTime = lerp(this.prev.snap.simTime, this.curr.snap.simTime, t);
    if (span > 0 && span <= 250 && nowMs > this.curr.at + span) {
      const spanSimS = Math.max(this.curr.snap.simTime - this.prev.snap.simTime, 0);
      if (spanSimS > 0) {
        const overMs = clamp(nowMs - (this.curr.at + span), 0, Math.min(span * 0.5, 35));
        simTime += (overMs / span) * spanSimS;
      }
    }
    return simTime;
  }

  interpolated(nowMs: number): VesselSnapshot[] {
    if (!this.curr) return [];
    if (!this.prev || this.curr.snap.paused) return this.curr.snap.vessels;

    const spanMs = this.curr.at - this.prev.at;
    const t = spanMs > 0 ? clamp((nowMs - this.curr.at) / spanMs, 0, 1) : 1;
    const spanSimS = Math.max(this.curr.snap.simTime - this.prev.snap.simTime, 0);
    const overMs =
      spanMs > 0 && spanMs <= 250 && nowMs > this.curr.at + spanMs
        ? clamp(nowMs - (this.curr.at + spanMs), 0, Math.min(spanMs * 0.5, 35))
        : 0;
    const extraSimS = overMs > 0 && spanSimS > 0 ? (overMs / spanMs) * spanSimS : 0;
    const prevById = new Map<string, VesselSnapshot>();
    for (const v of this.prev.snap.vessels) prevById.set(v.id, v);

    return this.curr.snap.vessels.map((c) => {
      if (extraSimS > 0) {
        const cSin = Math.sin(c.heading);
        const cCos = Math.cos(c.heading);
        return {
          ...c,
          east: c.east + (c.u * cSin + c.v * cCos) * extraSimS,
          north: c.north + (c.u * cCos - c.v * cSin) * extraSimS,
          heading: wrap2Pi(c.heading + c.r * extraSimS),
        };
      }
      const p = prevById.get(c.id);
      if (!p) return c;

      let east: number;
      let north: number;
      if (spanSimS > 1e-4) {
        const pSin = Math.sin(p.heading);
        const pCos = Math.cos(p.heading);
        const cSin = Math.sin(c.heading);
        const cCos = Math.cos(c.heading);
        const peDot = p.u * pSin + p.v * pCos;
        const pnDot = p.u * pCos - p.v * pSin;
        const ceDot = c.u * cSin + c.v * cCos;
        const cnDot = c.u * cCos - c.v * cSin;
        east = hermite(p.east, peDot * spanSimS, c.east, ceDot * spanSimS, t);
        north = hermite(p.north, pnDot * spanSimS, c.north, cnDot * spanSimS, t);
      } else {
        east = lerp(p.east, c.east, t);
        north = lerp(p.north, c.north, t);
      }

      return {
        ...c,
        east,
        north,
        heading: lerpAngle(p.heading, c.heading, t),
        u: lerp(p.u, c.u, t),
        v: lerp(p.v, c.v, t),
        r: lerp(p.r, c.r, t),
        heave: lerp(p.heave, c.heave, t),
        surfaceY: lerp(p.surfaceY, c.surfaceY, t),
        pitch: lerp(p.pitch, c.pitch, t),
        roll: lerp(p.roll, c.roll, t),
        draft: lerp(p.draft, c.draft, t),
        thruster: lerp(p.thruster, c.thruster, t),
        rudder: c.rudder.map((r, i) => lerp(p.rudder[i] ?? r, r, t)),
        ...(c.searchlightYawRad !== undefined || p.searchlightYawRad !== undefined
          ? {
              searchlightYawRad: lerpAngle(p.searchlightYawRad ?? 0, c.searchlightYawRad ?? 0, t),
            }
          : {}),
        ...(c.searchlightPitchRad !== undefined || p.searchlightPitchRad !== undefined
          ? {
              searchlightPitchRad: lerp(p.searchlightPitchRad ?? 0, c.searchlightPitchRad ?? 0, t),
            }
          : {}),
      };
    });
  }

  interpolatedTorpedoes(nowMs: number): TorpedoSnapshot[] {
    if (!this.curr) return [];
    const currTorps = this.curr.snap.torpedoes ?? [];
    if (currTorps.length === 0) return [];
    if (!this.prev || this.curr.snap.paused) return currTorps;

    const spanMs = this.curr.at - this.prev.at;
    const t = spanMs > 0 ? clamp((nowMs - this.curr.at) / spanMs, 0, 1) : 1;
    const spanSimS = Math.max(this.curr.snap.simTime - this.prev.snap.simTime, 0);
    const overMs =
      spanMs > 0 && spanMs <= 250 && nowMs > this.curr.at + spanMs
        ? clamp(nowMs - (this.curr.at + spanMs), 0, Math.min(spanMs * 0.5, 35))
        : 0;
    const extraSimS = overMs > 0 && spanSimS > 0 ? (overMs / spanMs) * spanSimS : 0;

    const prevById = new Map<number, TorpedoSnapshot>();
    for (const tp of this.prev.snap.torpedoes ?? []) prevById.set(tp.id, tp);

    return currTorps.map((c) => {
      if (extraSimS > 0) {
        const d = c.speedMs * extraSimS;
        return {
          ...c,
          east: c.east + Math.sin(c.heading) * d,
          north: c.north + Math.cos(c.heading) * d,
          ageS: c.ageS + extraSimS,
          travelDistM: c.travelDistM + d,
        };
      }
      const p = prevById.get(c.id);
      if (!p) return c;
      return {
        ...c,
        east: lerp(p.east, c.east, t),
        north: lerp(p.north, c.north, t),
        heading: lerpAngle(p.heading, c.heading, t),
        speedMs: lerp(p.speedMs, c.speedMs, t),
        ageS: lerp(p.ageS, c.ageS, t),
        travelDistM: lerp(p.travelDistM, c.travelDistM, t),
      };
    });
  }
}
