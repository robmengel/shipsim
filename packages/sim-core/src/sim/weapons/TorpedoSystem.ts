// Authoritative torpedo launcher, straight-running Mk 14 physics, swept capsule hit detection, and impact damage.

import type { SimEvent } from '../../shared/events';
import type {
  TorpedoExplosionSnapshot,
  TorpedoSnapshot,
  TorpedoStatusSnapshot,
  TorpedoTubeEnd,
} from '../../shared/types';
import type { DepthField } from '../bathymetry/DepthField';
import { clamp, wrap2Pi } from '../core/math';
import { applyWorldImpulse, closestPointsOnSegments } from '../damage/Collision';
import type { Vessel } from '../vessel/Vessel';
import type { TorpedoArmamentDef } from '../vessel/VesselDefinition';
import type { Geo } from '../world/Geo';

const EXPLOSION_LIFETIME_S = 5.5;
const TORPEDO_ACCEL_MS2 = 14;
const ARM_DIST_M = 10;
const SHOAL_DETONATE_DEPTH_M = 0.6;
const MAX_GYRO_OFFSET_RAD = Math.PI / 4;

export interface TorpedoFireResult {
  ok: boolean;
  reason?: string;
  torpedoId?: number;
  tubeNumber?: number;
  remainingAmmo?: number;
}

interface LauncherState {
  ownerId: string;
  spec: TorpedoArmamentDef;
  bowReady: number;
  sternReady: number;
  reserveAmmo: number;
  bowReloadTimerS: number;
  sternReloadTimerS: number;
  bowCooldownS: number;
  sternCooldownS: number;
  bowTubeCursor: number;
  sternTubeCursor: number;
  sunkCount: number;
}

interface ActiveTorpedo {
  id: number;
  ownerId: string;
  east: number;
  north: number;
  heading: number;
  speedMs: number;
  targetSpeedMs: number;
  depthM: number;
  maxRangeM: number;
  ageS: number;
  travelDistM: number;
  warheadBreachAreaM2: number;
  warheadHullDamage: number;
  warheadImpulseNs: number;
}

interface ActiveExplosion {
  id: number;
  east: number;
  north: number;
  hitVesselId?: string;
  intensity: number;
  ageS: number;
}

function createLauncherState(ownerId: string, spec: TorpedoArmamentDef): LauncherState {
  const bowReady = Math.min(spec.bowTubes, spec.totalAmmo);
  const sternReady = Math.min(spec.sternTubes, Math.max(0, spec.totalAmmo - bowReady));
  const reserveAmmo = Math.max(0, spec.totalAmmo - bowReady - sternReady);
  return {
    ownerId,
    spec,
    bowReady,
    sternReady,
    reserveAmmo,
    bowReloadTimerS: 0,
    sternReloadTimerS: 0,
    bowCooldownS: 0,
    sternCooldownS: 0,
    bowTubeCursor: 0,
    sternTubeCursor: 0,
    sunkCount: 0,
  };
}

export class TorpedoSystem {
  private readonly launchers = new Map<string, LauncherState>();
  private readonly activeTorpedoes: ActiveTorpedo[] = [];
  private readonly explosions: ActiveExplosion[] = [];
  private nextTorpedoId = 1;
  private nextExplosionId = 1;

  reset(): void {
    this.launchers.clear();
    this.activeTorpedoes.length = 0;
    this.explosions.length = 0;
  }

  removeActor(actorId: string): void {
    this.launchers.delete(actorId);
  }

  syncLauncher(vessel: Vessel): LauncherState | null {
    const spec = vessel.def.torpedoes;
    if (!spec) {
      this.launchers.delete(vessel.id);
      return null;
    }
    let st = this.launchers.get(vessel.id);
    if (!st || st.spec !== spec) {
      if (st && st.spec.totalAmmo === spec.totalAmmo && st.spec.bowTubes === spec.bowTubes && st.spec.sternTubes === spec.sternTubes) {
        st.spec = spec;
      } else {
        st = createLauncherState(vessel.id, spec);
        this.launchers.set(vessel.id, st);
      }
    }
    return st;
  }

  getStatusForVessel(vessel: Vessel | undefined): TorpedoStatusSnapshot | undefined {
    if (!vessel || !vessel.def.torpedoes) return undefined;
    const st = this.syncLauncher(vessel);
    if (!st) return undefined;
    const reloadS = Math.max(st.spec.reloadTimeS, 0.1);
    return {
      bowReady: st.bowReady,
      bowTubes: st.spec.bowTubes,
      sternReady: st.sternReady,
      sternTubes: st.spec.sternTubes,
      reserveAmmo: st.reserveAmmo,
      totalAmmo: st.spec.totalAmmo,
      bowReloadFrac: st.bowReloadTimerS > 0 ? clamp(1 - st.bowReloadTimerS / reloadS, 0, 1) : st.bowReady < st.spec.bowTubes && st.reserveAmmo > 0 ? 0 : 1,
      sternReloadFrac: st.sternReloadTimerS > 0 ? clamp(1 - st.sternReloadTimerS / reloadS, 0, 1) : st.sternReady < st.spec.sternTubes && st.reserveAmmo > 0 ? 0 : 1,
      bowCooldownS: st.bowCooldownS,
      sternCooldownS: st.sternCooldownS,
      sunkCount: st.sunkCount,
    };
  }

  fire(
    shooter: Vessel,
    _simTime: number,
    tubeEnd: TorpedoTubeEnd = 'bow',
    gyroOffsetRad = 0,
    emitEvent?: (ev: SimEvent) => void,
  ): TorpedoFireResult {
    const spec = shooter.def.torpedoes;
    if (!spec) {
      return { ok: false, reason: 'Vessel has no torpedo tubes' };
    }
    if (shooter.damage.isSunk || shooter.damage.isBroken) {
      return { ok: false, reason: 'Torpedo room disabled' };
    }
    const st = this.syncLauncher(shooter)!;
    const isBow = tubeEnd === 'bow';
    const ready = isBow ? st.bowReady : st.sternReady;
    const cooldown = isBow ? st.bowCooldownS : st.sternCooldownS;

    if (ready <= 0) {
      return { ok: false, reason: st.reserveAmmo > 0 ? 'Tubes reloading' : 'No torpedoes remaining' };
    }
    if (cooldown > 0.001) {
      return { ok: false, reason: 'Tube cycling' };
    }

    let tubeNumber: number;
    let latSign: number;
    let pairIdx: number;
    if (isBow) {
      st.bowReady -= 1;
      st.bowCooldownS = spec.fireIntervalS;
      const idx = st.bowTubeCursor % Math.max(1, spec.bowTubes);
      st.bowTubeCursor += 1;
      tubeNumber = idx + 1;
      latSign = idx % 2 === 0 ? -1 : 1;
      pairIdx = Math.floor(idx / 2);
      if (st.bowReloadTimerS <= 0 && st.reserveAmmo > 0 && st.bowReady < spec.bowTubes) {
        st.bowReloadTimerS = spec.reloadTimeS;
      }
    } else {
      st.sternReady -= 1;
      st.sternCooldownS = spec.fireIntervalS;
      const idx = st.sternTubeCursor % Math.max(1, spec.sternTubes);
      st.sternTubeCursor += 1;
      tubeNumber = idx + 1;
      latSign = idx % 2 === 0 ? -1 : 1;
      pairIdx = Math.floor(idx / 2);
      if (st.sternReloadTimerS <= 0 && st.reserveAmmo > 0 && st.sternReady < spec.sternTubes) {
        st.sternReloadTimerS = spec.reloadTimeS;
      }
    }

    const launchX = isBow ? spec.bowLaunchX : spec.sternLaunchX;
    const launchY = latSign * spec.tubeLateralM * (0.5 + 0.25 * pairIdx);
    const sinP = Math.sin(shooter.state.psi);
    const cosP = Math.cos(shooter.state.psi);
    const east = shooter.state.east + launchX * sinP + launchY * cosP;
    const north = shooter.state.north + launchX * cosP - launchY * sinP;

    const clampedGyro = clamp(Number.isFinite(gyroOffsetRad) ? gyroOffsetRad : 0, -MAX_GYRO_OFFSET_RAD, MAX_GYRO_OFFSET_RAD);
    const heading = wrap2Pi(shooter.state.psi + (isBow ? 0 : Math.PI) + clampedGyro);
    const initSpeed = Math.max(spec.speedMs * 0.65, Math.abs(shooter.state.u) + 5);
    const torpedoId = this.nextTorpedoId++;

    this.activeTorpedoes.push({
      id: torpedoId,
      ownerId: shooter.id,
      east,
      north,
      heading,
      speedMs: Math.min(initSpeed, spec.speedMs * 1.15),
      targetSpeedMs: spec.speedMs,
      depthM: spec.runDepthM,
      maxRangeM: spec.maxRangeM,
      ageS: 0,
      travelDistM: 0,
      warheadBreachAreaM2: spec.warheadBreachAreaM2,
      warheadHullDamage: spec.warheadHullDamage,
      warheadImpulseNs: spec.warheadImpulseNs,
    });

    // Impulse-flask recoil nudge on firing boat.
    shooter.state.u += isBow ? -0.06 : 0.06;

    const remainingAmmo = st.bowReady + st.sternReady + st.reserveAmmo;
    emitEvent?.({
      type: 'torpedo_launched',
      actorId: shooter.id,
      tubeEnd,
      tubeNumber,
      remainingAmmo,
    });

    return { ok: true, torpedoId, tubeNumber, remainingAmmo };
  }

  step(
    dt: number,
    _simTime: number,
    vesselsIterable: Iterable<Vessel>,
    geo: Geo,
    depthField: DepthField | null,
    emitEvent?: (ev: SimEvent) => void,
  ): void {
    if (dt <= 0) return;

    // 1. Step launcher cooldowns and automatic reloads.
    for (const st of this.launchers.values()) {
      if (st.bowCooldownS > 0) st.bowCooldownS = Math.max(0, st.bowCooldownS - dt);
      if (st.sternCooldownS > 0) st.sternCooldownS = Math.max(0, st.sternCooldownS - dt);

      if (st.bowReloadTimerS > 0) {
        st.bowReloadTimerS -= dt;
        if (st.bowReloadTimerS <= 0) {
          if (st.reserveAmmo > 0 && st.bowReady < st.spec.bowTubes) {
            st.bowReady += 1;
            st.reserveAmmo -= 1;
          }
          st.bowReloadTimerS =
            st.reserveAmmo > 0 && st.bowReady < st.spec.bowTubes ? st.spec.reloadTimeS : 0;
        }
      } else if (st.reserveAmmo > 0 && st.bowReady < st.spec.bowTubes) {
        st.bowReloadTimerS = st.spec.reloadTimeS;
      }

      if (st.sternReloadTimerS > 0) {
        st.sternReloadTimerS -= dt;
        if (st.sternReloadTimerS <= 0) {
          if (st.reserveAmmo > 0 && st.sternReady < st.spec.sternTubes) {
            st.sternReady += 1;
            st.reserveAmmo -= 1;
          }
          st.sternReloadTimerS =
            st.reserveAmmo > 0 && st.sternReady < st.spec.sternTubes ? st.spec.reloadTimeS : 0;
        }
      } else if (st.reserveAmmo > 0 && st.sternReady < st.spec.sternTubes) {
        st.sternReloadTimerS = st.spec.reloadTimeS;
      }
    }

    // 2. Age and prune active explosions.
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const exp = this.explosions[i]!;
      exp.ageS += dt;
      if (exp.ageS >= EXPLOSION_LIFETIME_S) {
        this.explosions.splice(i, 1);
      }
    }

    const vessels = Array.isArray(vesselsIterable) ? vesselsIterable : [...vesselsIterable];

    // 3. Advance active torpedoes and check collisions / shoal detonation / expiry.
    for (let i = this.activeTorpedoes.length - 1; i >= 0; i--) {
      const torp = this.activeTorpedoes[i]!;
      const prevE = torp.east;
      const prevN = torp.north;

      if (torp.speedMs < torp.targetSpeedMs) {
        torp.speedMs = Math.min(torp.targetSpeedMs, torp.speedMs + TORPEDO_ACCEL_MS2 * dt);
      } else if (torp.speedMs > torp.targetSpeedMs) {
        torp.speedMs = Math.max(torp.targetSpeedMs, torp.speedMs - TORPEDO_ACCEL_MS2 * 0.5 * dt);
      }

      const stepDist = torp.speedMs * dt;
      torp.east += Math.sin(torp.heading) * stepDist;
      torp.north += Math.cos(torp.heading) * stepDist;
      torp.travelDistM += stepDist;
      torp.ageS += dt;

      // Shoal / shoreline detonation.
      if (depthField) {
        const depth = depthField.sampleDepthLocal(geo, torp.east, torp.north);
        if (depth !== null && depth < SHOAL_DETONATE_DEPTH_M) {
          this.explosions.push({
            id: this.nextExplosionId++,
            east: torp.east,
            north: torp.north,
            intensity: 0.65,
            ageS: 0,
          });
          this.activeTorpedoes.splice(i, 1);
          continue;
        }
      }

      // Swept segment vs vessel 2D capsule collision.
      let hitTarget: Vessel | null = null;
      let hitE = torp.east;
      let hitN = torp.north;
      let hitLongFrac = 0;
      let hitSideSign = 1;
      let bestDistSq = Infinity;

      for (const v of vessels) {
        if (v.damage.isSunk) continue;
        if (v.id === torp.ownerId) {
          if (torp.travelDistM < ARM_DIST_M) continue;
          const distOwner = Math.hypot(torp.east - v.state.east, torp.north - v.state.north);
          if (distOwner < v.L * 0.55) continue;
          continue;
        }

        const broadR = v.L * 0.6 + stepDist + 10;
        const dEC = torp.east - v.state.east;
        const dNC = torp.north - v.state.north;
        if (dEC * dEC + dNC * dNC > broadR * broadR) continue;

        const h = Math.max(0, (v.L - v.B) * 0.5);
        const fE = Math.sin(v.state.psi);
        const fN = Math.cos(v.state.psi);
        const [ptTE, ptTN, ptVE, ptVN] = closestPointsOnSegments(
          prevE,
          prevN,
          torp.east,
          torp.north,
          v.state.east - h * fE,
          v.state.north - h * fN,
          v.state.east + h * fE,
          v.state.north + h * fN,
        );
        const dx = ptTE - ptVE;
        const dy = ptTN - ptVN;
        const distSq = dx * dx + dy * dy;
        const hitR = v.B * 0.5 + 0.65;
        if (distSq <= hitR * hitR) {
          const travelSq = (ptTE - prevE) * (ptTE - prevE) + (ptTN - prevN) * (ptTN - prevN);
          if (travelSq < bestDistSq) {
            bestDistSq = travelSq;
            hitTarget = v;
            hitE = ptTE;
            hitN = ptTN;
            const relE = ptTE - v.state.east;
            const relN = ptTN - v.state.north;
            const longM = relE * fE + relN * fN;
            hitLongFrac = clamp(longM / Math.max(v.L * 0.5, 1), -1, 1);
            // Right/starboard vector for clockwise heading psi is (cos psi, -sin psi).
            const latM = relE * fN - relN * fE;
            hitSideSign = latM >= 0 ? 1 : -1;
          }
        }
      }

      if (hitTarget) {
        this.applyTorpedoImpact(hitTarget, torp, hitE, hitN, hitLongFrac, hitSideSign, emitEvent);
        this.explosions.push({
          id: this.nextExplosionId++,
          east: hitE,
          north: hitN,
          hitVesselId: hitTarget.id,
          intensity: 1.0,
          ageS: 0,
        });
        this.activeTorpedoes.splice(i, 1);
        continue;
      }

      if (torp.travelDistM >= torp.maxRangeM) {
        this.activeTorpedoes.splice(i, 1);
      }
    }

    // 4. Credit newly sunk vessels that were last struck by a torpedo.
    for (const v of vessels) {
      if (v.damage.isSunk && v.damage.lastHitByActorId && !v.damage.sunkCredited) {
        v.damage.sunkCredited = true;
        const launcher = this.launchers.get(v.damage.lastHitByActorId);
        if (launcher) {
          launcher.sunkCount += 1;
        }
        emitEvent?.({
          type: 'vessel_sunk',
          actorId: v.damage.lastHitByActorId,
          targetVesselId: v.id,
          targetDefId: v.def.id,
          east: v.state.east,
          north: v.state.north,
        });
      }
    }
  }

  private applyTorpedoImpact(
    target: Vessel,
    torp: ActiveTorpedo,
    hitE: number,
    hitN: number,
    hitLongFrac: number,
    hitSideSign: number,
    emitEvent?: (ev: SimEvent) => void,
  ): void {
    const dmgScale = target.def.seaworthiness?.damageScale ?? 1;
    const unsinkable = Boolean(target.def.seaworthiness?.unsinkable);
    const hullDmg = clamp(torp.warheadHullDamage * Math.pow(160 / Math.max(target.L, 35), 0.45), 34, 95) * dmgScale;
    target.damage.hullIntegrity = clamp(target.damage.hullIntegrity - hullDmg, 0, 100);
    target.damage.torpedoHits += 1;
    target.damage.lastHitByActorId = torp.ownerId;

    const freeboard = Math.max(target.def.dimensions.depth - target.def.dimensions.draft, 0.5);
    const reserveVol = Math.max(0.35 * target.L * target.B * freeboard, 1);
    if (!unsinkable) {
      target.damage.extraBreachArea += (torp.warheadBreachAreaM2 + 0.00075 * reserveVol) * dmgScale;
      target.damage.floodFraction = Math.max(target.damage.floodFraction, 0.05);

      if (target.damage.hullIntegrity <= 15) {
        target.damage.isBroken = true;
        target.damage.structuralFatigue = 100;
        target.damage.extraBreachArea = Math.max(target.damage.extraBreachArea, 24 + 0.0011 * reserveVol);
      }

      target.damage.damageListRad = clamp(target.damage.damageListRad + hitSideSign * 0.22, -0.42, 0.42);
      // Struck forward (+hitLongFrac) tips bow down (negative pitch in vessel coords).
      target.damage.damageTrimRad = clamp(target.damage.damageTrimRad - hitLongFrac * 0.14, -0.2, 0.2);
    }

    const sizeFactor = 120 / Math.max(target.L, 40);
    const shockScale = unsinkable ? 0.35 : 1;
    target.damage.shockHeaveVel += clamp(2.8 * sizeFactor, 0.9, 4.5) * shockScale;
    target.damage.shockRollVel += hitSideSign * clamp(0.42 * sizeFactor, 0.14, 0.65) * shockScale;

    // Physical blast impulse along torpedo direction with velocity clamps for small craft.
    const effM = Math.max(target.mass + target.mxA * 0.3, 1);
    const effI = Math.max(target.Iz + target.JzA * 0.3, 1);
    const dirE = Math.sin(torp.heading);
    const dirN = Math.cos(torp.heading);
    const leverE = hitE - target.state.east;
    const leverN = hitN - target.state.north;
    const maxLinImpulse = 3.5 * effM;
    const tauUnit = leverN * dirE - leverE * dirN;
    const maxYawImpulse = Math.abs(tauUnit) > 1e-3 ? (0.35 * effI) / Math.abs(tauUnit) : Infinity;
    const jMag = Math.min(torp.warheadImpulseNs, maxLinImpulse, maxYawImpulse);
    applyWorldImpulse(target, dirE * jMag, dirN * jMag, leverE, leverN, 1 / effM, 1 / effI);

    emitEvent?.({
      type: 'torpedo_hit',
      actorId: torp.ownerId,
      targetVesselId: target.id,
      targetDefId: target.def.id,
      east: hitE,
      north: hitN,
      hullIntegrity: target.damage.hullIntegrity,
      isBroken: target.damage.isBroken,
      isSunk: target.damage.isSunk,
    });
  }

  torpedoSnapshots(): TorpedoSnapshot[] {
    return this.activeTorpedoes.map((t) => ({
      id: t.id,
      ownerId: t.ownerId,
      east: t.east,
      north: t.north,
      heading: t.heading,
      speedMs: t.speedMs,
      depthM: t.depthM,
      ageS: t.ageS,
      travelDistM: t.travelDistM,
    }));
  }

  explosionSnapshots(): TorpedoExplosionSnapshot[] {
    return this.explosions.map((e) => ({
      id: e.id,
      east: e.east,
      north: e.north,
      ...(e.hitVesselId ? { hitVesselId: e.hitVesselId } : {}),
      intensity: e.intensity,
      ageS: e.ageS,
    }));
  }
}
