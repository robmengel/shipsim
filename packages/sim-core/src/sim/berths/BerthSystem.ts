// Headless per-lake harbor berth geometry, dredged slip depths, 4-line mooring solver, and single-occupant authority.

import type { SimEvent } from '../../shared/events';
import type {
  BerthClearanceSnapshot,
  BerthOccupancySnapshot,
  HarborStateSnapshot,
} from '../../shared/types';
import { DEG, KNOT, msToKn } from '../../shared/units';
import { clamp, wrapPi } from '../core/math';
import type { Forces3 } from '../hydro/Maneuvering';
import {
  makeSegment,
  worldToLockWithFrame,
  type LockFrame,
  type WallSegment,
} from '../locks/SooLocksSpec';
import {
  computeMooringLineForces,
  computeQuayWallForces,
  createFourPointMooringLines,
  type MooringLineSpec,
} from '../mooring/MooringPhysics';
import { DEFAULT_BERTHS, getBerthsForLake, type PortBerthSpec } from '../world/Ports';
import type { Geo, LakeId } from '../world/Geo';

export interface BerthVesselPose {
  id: string;
  east: number;
  north: number;
  psi: number;
  u: number;
  v: number;
  r: number;
  L: number;
  B: number;
  massKg: number;
  surfaceY: number;
  heave: number;
  wallScraped?: boolean;
  setThrottle?: (throttle: number) => void;
}

export interface BerthRuntime {
  spec: PortBerthSpec;
  frame: LockFrame;
  walls: WallSegment[];
  mooredActorId: string | null;
  mooredVesselId: string | null;
  occupiedByName?: string;
  refMassKg: number;
  lines: MooringLineSpec[];
  lineSegments: [number, number, number, number, number, number, number][];
  maxLineLoadRatio: number;
  overloadTimerS: number;
  touchSpeedMs: number;
}

export interface BerthForceResult {
  forces: Forces3;
  impactPowerW: number;
  wallContact: boolean;
  moored: boolean;
}

export interface BerthMoorResult {
  ok: boolean;
  moored: boolean;
  berthId: string;
  reason?: string;
}

const DEFAULT_REVEAL_DIST_M = 900;
const MAX_TIEUP_SPEED_MS = 0.45;
const MAX_TIEUP_CLOSING_MS = 0.25;
const MAX_TIEUP_HEADING_ERR_RAD = 10 * DEG;
const LINE_OVERLOAD_TIME_S = 1.2;
const LINE_INSTANT_PART_RATIO = 1.35;

export class BerthSystem {
  readonly berths: BerthRuntime[];
  private readonly byId = new Map<string, BerthRuntime>();
  private readonly actorSelectedBerth = new Map<string, string>();
  private readonly lastTouchSpeedByVessel = new Map<string, number>();

  constructor(
    readonly lake: LakeId,
    readonly geo: Geo,
    catalog: readonly PortBerthSpec[] = DEFAULT_BERTHS,
  ) {
    const lakeBerths = getBerthsForLake(lake, catalog);
    this.berths = lakeBerths.map((spec) => {
      const [originEast, originNorth] = geo.toLocal({ lat: spec.lat, lon: spec.lon });
      const rad = spec.headingDeg * DEG;
      const axisE = Math.sin(rad);
      const axisN = Math.cos(rad);
      const stbdE = Math.cos(rad);
      const stbdN = -Math.sin(rad);
      const hs = spec.lengthM / 2;
      const tWater = spec.waterNormalSide * (spec.boxWidthM + 40);
      const frame: LockFrame = {
        originEast,
        originNorth,
        axisE,
        axisN,
        stbdE,
        stbdN,
        headingDeg: spec.headingDeg,
        boundsS: hs,
        boundsTMin: Math.min(-24, tWater),
        boundsTMax: Math.max(24, tWater),
      };
      const walls: WallSegment[] = spec.omitQuayWallCollider
        ? []
        : [makeSegment(-hs, 0, hs, 0, 0, spec.waterNormalSide * 20, 'fender')];
      const rt: BerthRuntime = {
        spec,
        frame,
        walls,
        mooredActorId: null,
        mooredVesselId: null,
        refMassKg: 0,
        lines: [],
        lineSegments: [],
        maxLineLoadRatio: 0,
        overloadTimerS: 0,
        touchSpeedMs: 0,
      };
      this.byId.set(spec.id, rt);
      return rt;
    });
  }

  getBerth(berthId: string): BerthRuntime | undefined {
    return this.byId.get(berthId);
  }

  isVesselMoored(vesselId: string): boolean {
    for (const b of this.berths) {
      if (b.mooredVesselId === vesselId) return true;
    }
    return false;
  }

  getMooredBerthIdForActor(actorId: string): string | null {
    for (const b of this.berths) {
      if (b.mooredActorId === actorId) return b.spec.id;
    }
    return null;
  }

  getMooredBerthForVessel(vesselId: string): BerthRuntime | null {
    for (const b of this.berths) {
      if (b.mooredVesselId === vesselId) return b;
    }
    return null;
  }

  selectBerth(actorId: string, berthId: string): boolean {
    if (!this.byId.has(berthId)) return false;
    this.actorSelectedBerth.set(actorId, berthId);
    return true;
  }

  releaseActor(actorId: string): void {
    this.actorSelectedBerth.delete(actorId);
    for (const b of this.berths) {
      if (b.mooredActorId === actorId) {
        if (b.mooredVesselId) this.lastTouchSpeedByVessel.delete(b.mooredVesselId);
        this.clearBerthMooring(b);
      }
    }
  }

  private clearBerthMooring(b: BerthRuntime): void {
    b.mooredActorId = null;
    b.mooredVesselId = null;
    b.occupiedByName = undefined;
    b.refMassKg = 0;
    b.lines = [];
    b.lineSegments = [];
    b.maxLineLoadRatio = 0;
    b.overloadTimerS = 0;
  }

  /** Dredged harbor slip water depth floor so coarse coastal tiles near vertical seawalls don't falsely ground vessels. */
  hasNearbyInteraction(
    vesselId: string,
    east: number,
    north: number,
    L: number,
    B: number,
    marginM = 25,
  ): boolean {
    if (this.isVesselMoored(vesselId)) return true;
    const halfL = 0.5 * L + 50 + marginM;
    const r2 = B + 40 + marginM;
    const r2Sq = r2 * r2;
    for (const b of this.berths) {
      if (b.walls.length === 0) continue;
      const de = east - b.frame.originEast;
      const dn = north - b.frame.originNorth;
      const r1 = b.frame.boundsS + halfL;
      if (de * de + dn * dn <= r1 * r1 + r2Sq) return true;
    }
    return false;
  }

  queryWaterDepth(
    east: number,
    north: number,
    sampledDepthM: number | null,
    waterLevelM: number,
  ): number | null {
    for (const b of this.berths) {
      const [s, t] = worldToLockWithFrame(east, north, b.frame);
      if (Math.abs(s) > b.spec.lengthM / 2 + 35) continue;
      const tOut = t * b.spec.waterNormalSide;
      if (tOut < -2 || tOut > b.spec.boxWidthM + 22) continue;
      const floorDepth = b.spec.dredgedDepthM + waterLevelM;
      return sampledDepthM === null ? floorDepth : Math.max(sampledDepthM, floorDepth);
    }
    return null;
  }

  /**
   * Computes quay fender contact + active 4-line mooring forces for one vessel at the current substep.
   * Parts lines automatically if tension exceeds T_max for > 1.2 s or spikes >= 1.35x T_max.
   */
  computeVesselBerthForces(
    vessel: BerthVesselPose,
    dt = 0,
    onEvent?: (ev: SimEvent) => void,
  ): BerthForceResult {
    let totalX = 0;
    let totalY = 0;
    let totalN = 0;
    let impactPowerW = 0;
    let wallContact = false;

    for (const b of this.berths) {
      if (b.walls.length === 0) continue;
      const [cs, ct] = worldToLockWithFrame(vessel.east, vessel.north, b.frame);
      const reach = 0.5 * vessel.L + 50;
      if (Math.abs(cs) > b.frame.boundsS + reach || Math.abs(ct) > vessel.B + 40) continue;

      const qRes = computeQuayWallForces(
        vessel.east,
        vessel.north,
        vessel.psi,
        vessel.u,
        vessel.v,
        vessel.r,
        vessel.massKg,
        vessel.L,
        vessel.B,
        b.walls,
        b.frame,
      );
      if (qRes.wallContact) {
        wallContact = true;
        totalX += qRes.X;
        totalY += qRes.Y;
        totalN += qRes.N;
        if (qRes.impactPowerW > impactPowerW) impactPowerW = qRes.impactPowerW;
        if (qRes.normalImpactSpeedMs > 0.02) {
          const prev = this.lastTouchSpeedByVessel.get(vessel.id) ?? 0;
          if (qRes.normalImpactSpeedMs > prev) {
            this.lastTouchSpeedByVessel.set(vessel.id, qRes.normalImpactSpeedMs);
          }
        }
      }
    }

    const mooredBerth = this.getMooredBerthForVessel(vessel.id);
    if (!mooredBerth) {
      return { forces: { X: totalX, Y: totalY, N: totalN }, impactPowerW, wallContact, moored: false };
    }

    const mRes = computeMooringLineForces(
      vessel.east,
      vessel.north,
      vessel.psi,
      vessel.u,
      vessel.v,
      vessel.r,
      mooredBerth.spec.surfaceYM ?? vessel.surfaceY,
      vessel.heave,
      vessel.L,
      vessel.B,
      mooredBerth.refMassKg > 0 ? mooredBerth.refMassKg : vessel.massKg,
      mooredBerth.frame,
      mooredBerth.lines,
    );
    totalX += mRes.X;
    totalY += mRes.Y;
    totalN += mRes.N;
    mooredBerth.lineSegments = mRes.lineSegments;
    mooredBerth.maxLineLoadRatio = mRes.maxLoadRatio;

    if (dt > 0) {
      if (mRes.maxLoadRatio >= 1.0) {
        mooredBerth.overloadTimerS += dt;
      } else {
        mooredBerth.overloadTimerS = Math.max(0, mooredBerth.overloadTimerS - 2 * dt);
      }
      if (mRes.maxLoadRatio >= LINE_INSTANT_PART_RATIO || mooredBerth.overloadTimerS >= LINE_OVERLOAD_TIME_S) {
        const actorId = mooredBerth.mooredActorId ?? vessel.id;
        const berthId = mooredBerth.spec.id;
        const peakLoadRatio = mRes.maxLoadRatio;
        this.clearBerthMooring(mooredBerth);
        onEvent?.({ type: 'berth_lines_parted', actorId, berthId, peakLoadRatio });
        return { forces: { X: totalX, Y: totalY, N: totalN }, impactPowerW, wallContact, moored: false };
      }
    }

    return { forces: { X: totalX, Y: totalY, N: totalN }, impactPowerW, wallContact, moored: true };
  }

  private resolveTargetBerth(actorId: string, vessel: BerthVesselPose, explicitId?: string): BerthRuntime | null {
    if (explicitId) {
      const b = this.byId.get(explicitId);
      if (b) return b;
    }
    const moored = this.getMooredBerthIdForActor(actorId);
    if (moored) {
      const b = this.byId.get(moored);
      if (b) return b;
    }

    // Prefer nearest berth within its reveal radius.
    let best: BerthRuntime | null = null;
    let bestDist = Infinity;
    for (const b of this.berths) {
      const [s, t] = worldToLockWithFrame(vessel.east, vessel.north, b.frame);
      const tOut = Math.max(0, t * b.spec.waterNormalSide);
      const sEdge = Math.max(0, Math.abs(s) - b.spec.lengthM * 0.5);
      const d = Math.hypot(sEdge, tOut);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    const selectedId = this.actorSelectedBerth.get(actorId);
    if (selectedId) {
      const sel = this.byId.get(selectedId);
      if (sel) {
        const [s, t] = worldToLockWithFrame(vessel.east, vessel.north, sel.frame);
        const dSel = Math.hypot(Math.max(0, Math.abs(s) - sel.spec.lengthM * 0.5), Math.max(0, t * sel.spec.waterNormalSide));
        if (dSel <= (sel.spec.hudRevealDistM ?? DEFAULT_REVEAL_DIST_M)) return sel;
      }
    }
    return best;
  }

  evaluateClearance(
    actorId: string,
    vessel: BerthVesselPose,
    berthId?: string,
    isHawserBarge = false,
  ): BerthClearanceSnapshot | null {
    const rt = this.resolveTargetBerth(actorId, vessel, berthId);
    if (!rt) return null;

    const { spec, frame } = rt;
    const [cs, ct] = worldToLockWithFrame(vessel.east, vessel.north, frame);
    const tOut = ct * spec.waterNormalSide;
    const sEdge = Math.max(0, Math.abs(cs) - spec.lengthM * 0.5);
    const distToBerthM = Math.hypot(sEdge, Math.max(0, tOut));

    // Align against +s (headingDeg) or -s (headingDeg + 180) when bidirectional.
    const fwdHdgRad = spec.headingDeg * DEG;
    const errFwd = wrapPi(vessel.psi - fwdHdgRad);
    const errRev = wrapPi(vessel.psi - (fwdHdgRad + Math.PI));
    const useRev = spec.bidirectional && Math.abs(errRev) < Math.abs(errFwd);
    const headingErrorRad = useRev ? errRev : errFwd;

    const sinP = Math.sin(vessel.psi);
    const cosP = Math.cos(vessel.psi);
    const ve = vessel.u * sinP + vessel.v * cosP;
    const vn = vessel.u * cosP - vessel.v * sinP;
    const vs = ve * frame.axisE + vn * frame.axisN;
    const vt = ve * frame.stbdE + vn * frame.stbdN;

    const dirSign = useRev ? -1 : 1;
    const surgeMs = vs * dirSign;
    // Positive lateralClosingMs means closing INWARD toward the quay wall (t = 0).
    const lateralClosingMs = -vt * spec.waterNormalSide;

    // Evaluate bow shoulder (+0.36 L) & stern quarter (-0.36 L) clearances from quay face (t = 0).
    const tBowCenter = ct + Math.sin(headingErrorRad) * (dirSign * 0.36 * vessel.L) * (useRev ? -1 : 1);
    const tSternCenter = ct - Math.sin(headingErrorRad) * (dirSign * 0.36 * vessel.L) * (useRev ? -1 : 1);
    // Compute actual world bow/stern ENU shoulders directly so rotation convention is exact.
    const bowE = vessel.east + 0.36 * vessel.L * sinP;
    const bowN = vessel.north + 0.36 * vessel.L * cosP;
    const sternE = vessel.east - 0.36 * vessel.L * sinP;
    const sternN = vessel.north - 0.36 * vessel.L * cosP;
    const [, tBow] = worldToLockWithFrame(bowE, bowN, frame);
    const [, tStern] = worldToLockWithFrame(sternE, sternN, frame);
    void tBowCenter;
    void tSternCenter;

    const halfBeamProj = 0.5 * vessel.B * Math.abs(Math.cos(headingErrorRad));
    const foreQuayDistM = tBow * spec.waterNormalSide - halfBeamProj;
    const aftQuayDistM = tStern * spec.waterNormalSide - halfBeamProj;

    const overhangMaxM = Math.max(12, 0.14 * spec.lengthM);
    const halfBoxLen = spec.lengthM * 0.5 + overhangMaxM;
    const fwdMarginM = halfBoxLen - (cs + (dirSign === 1 ? 0.5 * vessel.L : 0.5 * vessel.L));
    const aftMarginM = halfBoxLen - (-cs + 0.5 * vessel.L);
    const effBoxWidth = spec.boxWidthM + (isHawserBarge ? 4 : 0);

    const fitsLoa = vessel.L <= spec.maxLoaM;
    const fits = fitsLoa;
    const fitReason = fitsLoa ? undefined : `LOA ${Math.round(vessel.L)}m exceeds ${spec.maxLoaM}m limit`;

    const insideS = Math.abs(cs) <= spec.lengthM * 0.5 + 8;
    const insideBerthBox =
      fits &&
      insideS &&
      foreQuayDistM >= -1.2 &&
      aftQuayDistM >= -1.2 &&
      foreQuayDistM <= effBoxWidth &&
      aftQuayDistM <= effBoxWidth;

    const isMoored = rt.mooredActorId === actorId && rt.mooredVesselId === vessel.id;
    const occupiedByOther = rt.mooredActorId !== null && rt.mooredActorId !== actorId;
    const speed = Math.hypot(vessel.u, vessel.v);
    const canMoor =
      !isMoored &&
      !occupiedByOther &&
      insideBerthBox &&
      Math.abs(headingErrorRad) <= MAX_TIEUP_HEADING_ERR_RAD &&
      speed <= MAX_TIEUP_SPEED_MS &&
      Math.abs(lateralClosingMs) <= MAX_TIEUP_CLOSING_MS;

    const lastTouchSpeedMs = isMoored
      ? rt.touchSpeedMs
      : (this.lastTouchSpeedByVessel.get(vessel.id) ?? 0);

    return {
      berthId: spec.id,
      berthName: spec.berthName,
      portName: spec.portName,
      fits,
      ...(fitReason ? { fitReason } : {}),
      foreQuayDistM,
      aftQuayDistM,
      sCenterM: cs,
      fwdMarginM: Math.min(halfBoxLen - cs, halfBoxLen + cs),
      aftMarginM: Math.min(fwdMarginM, aftMarginM),
      lateralClosingMs,
      surgeMs,
      headingErrorRad,
      insideBerthBox,
      canMoor,
      canCastOff: isMoored,
      isMoored,
      ...(occupiedByOther && rt.occupiedByName ? { occupiedByName: rt.occupiedByName } : {}),
      maxLineLoadRatio: isMoored ? rt.maxLineLoadRatio : 0,
      lastTouchSpeedMs,
      distToBerthM,
    };
  }

  toggleMoor(
    actorId: string,
    vessel: BerthVesselPose,
    berthId?: string,
    ownerName?: string,
    isHawserBarge = false,
    onEvent?: (ev: SimEvent) => void,
  ): BerthMoorResult {
    const existingId = this.getMooredBerthIdForActor(actorId);
    if (existingId && (!berthId || berthId === existingId)) {
      const b = this.byId.get(existingId)!;
      this.clearBerthMooring(b);
      this.lastTouchSpeedByVessel.delete(vessel.id);
      return { ok: true, moored: false, berthId: existingId };
    }

    const clr = this.evaluateClearance(actorId, vessel, berthId, isHawserBarge);
    if (!clr) {
      return { ok: false, moored: false, berthId: berthId ?? '', reason: 'No berth in lake' };
    }
    const rt = this.byId.get(clr.berthId)!;
    if (rt.mooredActorId && rt.mooredActorId !== actorId) {
      return { ok: false, moored: false, berthId: clr.berthId, reason: 'Berth occupied' };
    }
    if (!clr.fits) {
      return { ok: false, moored: false, berthId: clr.berthId, reason: clr.fitReason ?? 'Vessel does not fit' };
    }
    if (!clr.insideBerthBox) {
      return { ok: false, moored: false, berthId: clr.berthId, reason: 'Move inside berth box' };
    }
    if (Math.abs(clr.headingErrorRad) > MAX_TIEUP_HEADING_ERR_RAD) {
      return { ok: false, moored: false, berthId: clr.berthId, reason: 'Align heading within ±10°' };
    }
    const speed = Math.hypot(vessel.u, vessel.v);
    if (speed > MAX_TIEUP_SPEED_MS || Math.abs(clr.lateralClosingMs) > MAX_TIEUP_CLOSING_MS) {
      return { ok: false, moored: false, berthId: clr.berthId, reason: 'Reduce speed below 0.8 kt' };
    }

    // Determine which side of vessel faces quay walls (-1 port, +1 starboard).
    const sinP = Math.sin(vessel.psi);
    const cosP = Math.cos(vessel.psi);
    const vesselStbdE = cosP;
    const vesselStbdN = -sinP;
    const waterNormalE = rt.spec.waterNormalSide * rt.frame.stbdE;
    const waterNormalN = rt.spec.waterNormalSide * rt.frame.stbdN;
    // Outward from quay into water points from quay toward vessel -> dockside faces opposite direction.
    const dotStbdWater = vesselStbdE * waterNormalE + vesselStbdN * waterNormalN;
    const docksideYSign: -1 | 1 = dotStbdWater >= 0 ? -1 : 1;

    const touchSpeedMs = Math.max(
      this.lastTouchSpeedByVessel.get(vessel.id) ?? 0,
      Math.max(0, clr.lateralClosingMs),
    );
    rt.mooredActorId = actorId;
    rt.mooredVesselId = vessel.id;
    rt.occupiedByName = ownerName;
    rt.refMassKg = vessel.massKg;
    rt.touchSpeedMs = touchSpeedMs;
    rt.overloadTimerS = 0;
    rt.lines = createFourPointMooringLines(
      vessel.east,
      vessel.north,
      vessel.psi,
      rt.spec.surfaceYM ?? vessel.surfaceY,
      vessel.L,
      vessel.B,
      docksideYSign,
      rt.spec.waterNormalSide,
      rt.spec.deckHeightM ?? 2.6,
      rt.frame,
    );
    const initForces = computeMooringLineForces(
      vessel.east,
      vessel.north,
      vessel.psi,
      vessel.u,
      vessel.v,
      vessel.r,
      rt.spec.surfaceYM ?? vessel.surfaceY,
      vessel.heave,
      vessel.L,
      vessel.B,
      rt.refMassKg,
      rt.frame,
      rt.lines,
    );
    rt.lineSegments = initForces.lineSegments;
    rt.maxLineLoadRatio = initForces.maxLoadRatio;
    vessel.setThrottle?.(0);

    onEvent?.({
      type: 'berth_moored',
      actorId,
      berthId: rt.spec.id,
      berthName: rt.spec.berthName,
      lake: rt.spec.lake,
      touchSpeedMs,
      touchSpeedKn: msToKn(touchSpeedMs),
      headingErrDeg: clr.headingErrorRad / DEG,
      hullScraped: Boolean(vessel.wallScraped),
    });

    return { ok: true, moored: true, berthId: rt.spec.id };
  }

  /** Syncs authoritative server 0x15 S2C_HARBOR_STATE occupancy records into a client mirror BerthSystem. */
  applyExternalOccupancy(
    records: readonly {
      berthId: string;
      actorId: string | null;
      vesselId: string | null;
      ownerName?: string;
      maxLineLoadRatio?: number;
      touchSpeedMs?: number;
    }[],
  ): void {
    const byBerth = new Map(records.map((r) => [r.berthId, r]));
    for (const b of this.berths) {
      const rec = byBerth.get(b.spec.id);
      if (!rec || !rec.vesselId) {
        this.clearBerthMooring(b);
      } else {
        b.mooredActorId = rec.actorId;
        b.mooredVesselId = rec.vesselId;
        b.occupiedByName = rec.ownerName;
        if (rec.maxLineLoadRatio !== undefined) {
          b.maxLineLoadRatio = rec.maxLineLoadRatio;
        }
        if (rec.touchSpeedMs !== undefined) {
          b.touchSpeedMs = rec.touchSpeedMs;
        }
      }
    }
  }

  /** Rebuilds 3D mooring lines for any moored vessel (e.g. client-side mirror from 20 Hz snapshots). */
  rebuildExternalLines(vessels: readonly BerthVesselPose[]): void {
    const byId = new Map(vessels.map((v) => [v.id, v]));
    for (const b of this.berths) {
      if (!b.mooredVesselId) {
        b.lineSegments = [];
        continue;
      }
      const v = byId.get(b.mooredVesselId);
      if (!v) {
        b.lineSegments = [];
        continue;
      }
      const sinP = Math.sin(v.psi);
      const cosP = Math.cos(v.psi);
      const dotStbdWater =
        (cosP * b.frame.stbdE - sinP * b.frame.stbdN) * b.spec.waterNormalSide;
      const docksideYSign: -1 | 1 = dotStbdWater >= 0 ? -1 : 1;
      const specs = createFourPointMooringLines(
        v.east,
        v.north,
        v.psi,
        b.spec.surfaceYM ?? v.surfaceY,
        v.L,
        v.B,
        docksideYSign,
        b.spec.waterNormalSide,
        b.spec.deckHeightM ?? 2.6,
        b.frame,
      );
      const res = computeMooringLineForces(
        v.east,
        v.north,
        v.psi,
        0,
        0,
        0,
        b.spec.surfaceYM ?? v.surfaceY,
        v.heave,
        v.L,
        v.B,
        v.massKg,
        b.frame,
        specs,
      );
      const ratio = b.maxLineLoadRatio;
      b.lineSegments = res.lineSegments.map((seg) => [
        seg[0],
        seg[1],
        seg[2],
        seg[3],
        seg[4],
        seg[5],
        ratio > 0 ? ratio : seg[6],
      ]);
    }
  }

  snapshotForActor(
    actorId: string,
    viewerVessel: BerthVesselPose | undefined,
    isHawserBarge = false,
  ): HarborStateSnapshot {
    const berths: BerthOccupancySnapshot[] = this.berths.map((b) => ({
      berthId: b.spec.id,
      mooredVesselId: b.mooredVesselId,
      ...(b.occupiedByName ? { occupiedByName: b.occupiedByName } : {}),
      ...(b.mooredVesselId ? { maxLineLoadRatio: b.maxLineLoadRatio } : {}),
    }));

    const clearance = viewerVessel
      ? this.evaluateClearance(actorId, viewerVessel, undefined, isHawserBarge)
      : null;

    const revealDist = this.byId.get(clearance?.berthId ?? '')?.spec.hudRevealDistM ?? DEFAULT_REVEAL_DIST_M;
    const filteredClearance =
      clearance && (clearance.isMoored || clearance.distToBerthM <= revealDist) ? clearance : null;

    const mooringLines: [number, number, number, number, number, number, number][] = [];
    for (const b of this.berths) {
      if (b.lineSegments.length > 0) {
        mooringLines.push(...b.lineSegments);
      }
    }

    return {
      berths,
      clearance: filteredClearance,
      mooringLines,
    };
  }
}
