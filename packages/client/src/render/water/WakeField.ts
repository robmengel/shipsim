// Curved persistent vessel wake trail tracker and top-down GPU wake field FBO.
//
// Renders curved Kelvin echelon V-wakes, transverse arcs, planing rooster tails, persistent
// turbulent propeller wash slicks, tapered bow pressure collars, waterline friction foam,
// and bow thruster lateral jets into a zoom-adaptive render target sampled by Ocean.ts.

import * as THREE from 'three';
import { MAX_WAKE_SOURCES, type VesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';

const MAX_TRACKS = 12;
const MAX_NODES = 96;
const TRAIL_LIFETIME_S = 55;
const TELEPORT_DIST_M = 150;
const PRE_SEED_COUNT = 24;
const G_ACCEL = 9.80665;

interface WakeTrailNode {
  east: number;
  north: number;
  sinPsi: number;
  cosPsi: number;
  emitTime: number;
  arcS: number;
  speed: number;
  waveAmp: number;
  wakeAngleRad: number;
  transverseRatio: number;
  planingFactor: number;
  propWashSpeed: number;
  lengthM: number;
  beamM: number;
  suppressBow: boolean;
}

export interface WakeTrail {
  id: string;
  groupId: string;
  dirSign: 1 | -1;
  nodes: WakeTrailNode[]; // [0] = newest head (live origin when active), ascending index = older astern
  active: boolean;
  totalArcS: number;
  lastUpdateTime: number;
}

function makeNode(
  src: VesselWakeSource,
  east: number,
  north: number,
  sinPsi: number,
  cosPsi: number,
  emitTime: number,
  arcS: number,
): WakeTrailNode {
  return {
    east,
    north,
    sinPsi,
    cosPsi,
    emitTime,
    arcS,
    speed: Math.abs(src.uMs),
    waveAmp: src.waveAmpM,
    wakeAngleRad: src.wakeAngleRad,
    transverseRatio: src.transverseRatio,
    planingFactor: src.planingFactor,
    propWashSpeed: src.propWashSpeedMs,
    lengthM: src.lengthM,
    beamM: src.beamM,
    suppressBow: src.suppressBowWave,
  };
}

/**
 * Pure-TS curved wake breadcrumb tracker (no WebGL dependency; unit-testable in Node/Vitest).
 * Tracks the bow/stern cut point so Kelvin V-arms originate cleanly at the leading edge and
 * curve smoothly along turning histories even after vessels slow or stop.
 */
export class WakeTrailTracker {
  private readonly tracks = new Map<string, WakeTrail>();
  private lastSimTime = 0;
  private hasTime = false;

  getTrails(): readonly WakeTrail[] {
    return Array.from(this.tracks.values());
  }

  getTrail(id: string): WakeTrail | undefined {
    return this.tracks.get(id);
  }

  clear(): void {
    this.tracks.clear();
    this.lastSimTime = 0;
    this.hasTime = false;
  }

  private createSeededTrail(src: VesselWakeSource, simTime: number, dirSign: 1 | -1): WakeTrail {
    const headOffset = dirSign * 0.48 * src.lengthM;
    const headE = src.east + headOffset * src.sinPsi;
    const headN = src.north + headOffset * src.cosPsi;
    const speed = Math.abs(src.uMs);
    const nodes: WakeTrailNode[] = [makeNode(src, headE, headN, src.sinPsi, src.cosPsi, simTime, 0)];

    if (speed > 0.35) {
      const seedLen = Math.min(Math.max(src.lengthM * 3.5, 140), speed * 24);
      const step = seedLen / PRE_SEED_COUNT;
      const dtStep = step / Math.max(speed, 0.5);
      const rClamped = Math.max(-0.06, Math.min(0.06, src.rRadS));
      let psi = src.headingRad;
      let e = headE;
      let n = headN;
      for (let k = 1; k <= PRE_SEED_COUNT; k++) {
        psi -= rClamped * dtStep * 0.5;
        const delta = psi - src.headingRad;
        if (Math.abs(delta) > 1.2) psi = src.headingRad + Math.sign(delta) * 1.2;
        const sp = Math.sin(psi);
        const cp = Math.cos(psi);
        e -= dirSign * sp * step;
        n -= dirSign * cp * step;
        psi -= rClamped * dtStep * 0.5;
        nodes.push(makeNode(src, e, n, sp, cp, simTime - k * dtStep, -k * step));
      }
    }

    return {
      id: src.id,
      groupId: src.groupId,
      dirSign,
      nodes,
      active: true,
      totalArcS: 0,
      lastUpdateTime: simTime,
    };
  }

  update(sources: readonly VesselWakeSource[], simTime: number): void {
    if (this.hasTime && (simTime < this.lastSimTime - 0.25 || simTime - this.lastSimTime > 15)) {
      this.clear();
    }
    this.lastSimTime = simTime;
    this.hasTime = true;

    for (const trail of this.tracks.values()) {
      trail.active = false;
    }

    for (const src of sources) {
      const speed = Math.abs(src.uMs);
      const existing = this.tracks.get(src.id);
      const dirSign: 1 | -1 = src.uMs < -0.35 ? -1 : 1;
      const headOffset = dirSign * 0.48 * src.lengthM;
      const headE = src.east + headOffset * src.sinPsi;
      const headN = src.north + headOffset * src.cosPsi;

      if (!existing) {
        if (speed <= 0.25 && Math.abs(src.propWashSpeedMs) <= 0.35) continue;
        this.tracks.set(src.id, this.createSeededTrail(src, simTime, dirSign));
        continue;
      }

      // Teleport or direction reversal: detach old wake as fading track? Keep one track slot per id to stay bounded.
      const prevHead = existing.nodes[0];
      const movedFromHead = prevHead ? Math.hypot(headE - prevHead.east, headN - prevHead.north) : Infinity;
      const reversed =
        speed > 0.5 && prevHead !== undefined && prevHead.speed > 0.5 && dirSign !== existing.dirSign;

      if (!prevHead || movedFromHead > TELEPORT_DIST_M || reversed) {
        if (speed > 0.25 || Math.abs(src.propWashSpeedMs) > 0.35) {
          this.tracks.set(src.id, this.createSeededTrail(src, simTime, dirSign));
        }
        continue;
      }

      existing.active = true;
      existing.groupId = src.groupId;
      existing.lastUpdateTime = simTime;

      const anchor = existing.nodes.length >= 2 ? existing.nodes[1]! : existing.nodes[0]!;
      const distFromAnchor = Math.hypot(headE - anchor.east, headN - anchor.north);
      const spacing = Math.max(2.2, Math.min(6.0, src.lengthM * 0.05));
      const newArcS = anchor.arcS + distFromAnchor;

      // Only advance trail head while moving or actively pushing prop wash.
      if (speed > 0.15 || Math.abs(src.propWashSpeedMs) > 0.35) {
        const liveNode = makeNode(src, headE, headN, src.sinPsi, src.cosPsi, simTime, newArcS);
        if (existing.nodes.length === 1) {
          if (distFromAnchor >= spacing || simTime - anchor.emitTime >= 0.65) {
            existing.nodes.unshift(liveNode);
          } else {
            existing.nodes[0] = liveNode;
          }
        } else if (distFromAnchor >= spacing || simTime - anchor.emitTime >= 0.65) {
          existing.nodes.unshift(liveNode);
        } else {
          existing.nodes[0] = liveNode;
        }
        existing.totalArcS = existing.nodes[0]!.arcS;
      }

      if (existing.nodes.length > MAX_NODES) {
        existing.nodes.length = MAX_NODES;
      }
    }

    // Prune expired nodes and finished tracks.
    for (const [id, trail] of this.tracks) {
      const refNode = trail.nodes[0];
      if (!refNode) {
        this.tracks.delete(id);
        continue;
      }
      const maxArcLen = Math.max(refNode.lengthM * 4.8, 220);
      while (trail.nodes.length > 0) {
        const last = trail.nodes[trail.nodes.length - 1]!;
        const age = simTime - last.emitTime;
        const arcDist = trail.totalArcS - last.arcS;
        if (age > TRAIL_LIFETIME_S || arcDist > maxArcLen) {
          trail.nodes.pop();
        } else {
          break;
        }
      }
      if (!trail.active && (trail.nodes.length < 2 || simTime - trail.lastUpdateTime > TRAIL_LIFETIME_S)) {
        this.tracks.delete(id);
      } else if (trail.active && trail.nodes.length === 0) {
        this.tracks.delete(id);
      }
    }

    // Enforce bounded total track count (drop oldest inactive first).
    if (this.tracks.size > MAX_TRACKS) {
      const sorted = Array.from(this.tracks.values()).sort((a, b) => {
        if (a.active !== b.active) return a.active ? 1 : -1;
        return a.lastUpdateTime - b.lastUpdateTime;
      });
      const drop = sorted.length - MAX_TRACKS;
      for (let i = 0; i < drop; i++) {
        this.tracks.delete(sorted[i]!.id);
      }
    }
  }
}

const SHARED_HULL_MASK_GLSL = /* glsl */ `
float taperedHullMask(float x, float y, float L, float B) {
  float xn = x / max(0.5 * L, 1.0); // -1 stern .. +1 bow
  float hw = 0.5 * B;
  if (xn > 0.52) {
    float t = clamp((xn - 0.52) / 0.48, 0.0, 1.0);
    hw *= sqrt(max(0.0, 1.0 - t * t));
  } else if (xn < -0.62) {
    float t = clamp((-0.62 - xn) / 0.38, 0.0, 1.0);
    hw *= 1.0 - 0.42 * t * t;
  }
  float lonM = 1.0 - smoothstep(0.94, 1.03, abs(xn));
  float latM = 1.0 - smoothstep(max(hw * 0.80, 0.2), max(hw * 0.96, 0.5), abs(y));
  return lonM * latM;
}
`;

const trailVert = /* glsl */ `
attribute vec2 aEnu;
attribute float aSide;
attribute float aOwnerIdx;
attribute vec4 aKin;   // (sEff, age, speed, waveAmp)
attribute vec4 aHull;  // (lengthM, beamM, wakeAngleRad, transverseRatio)
attribute vec4 aExtra; // (planingFactor, propWashSpeed, suppressBow, fade)

uniform vec4 uWakeBounds; // (xMin, zMin, invW, invD) in Three (east, -north)

varying vec2 vEnu;
varying float vSide;
varying float vOwnerIdx;
varying vec4 vKin;
varying vec4 vHull;
varying vec4 vExtra;

void main() {
  vEnu = aEnu;
  vSide = aSide;
  vOwnerIdx = aOwnerIdx;
  vKin = aKin;
  vHull = aHull;
  vExtra = aExtra;
  vec2 xz = vec2(aEnu.x, -aEnu.y);
  vec2 uv = (xz - uWakeBounds.xy) * uWakeBounds.zw;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

const trailFrag = /* glsl */ `
#define MAX_ACTIVE ${MAX_WAKE_SOURCES}
uniform float uTime;
uniform float uFloatMode;
uniform int uActiveCount;
uniform vec4 uActivePose[MAX_ACTIVE]; // (east, north, sinPsi, cosPsi)
uniform vec2 uActiveDim[MAX_ACTIVE];  // (lengthM, beamM)

varying vec2 vEnu;
varying float vSide;
varying float vOwnerIdx;
varying vec4 vKin;
varying vec4 vHull;
varying vec4 vExtra;

${SHARED_HULL_MASK_GLSL}

void main() {
  float sEff = max(vKin.x, 0.0);
  float age = max(vKin.y, 0.0);
  float speed = vKin.z;
  float waveAmp = vKin.w;

  float L = max(vHull.x, 3.5);
  float B = max(vHull.y, 1.2);
  float smallS = clamp(L / 18.0, 0.22, 1.0);
  float wakeAngle = vHull.z;
  float transRatio = vHull.w;

  float planingF = vExtra.x;
  float propWash = vExtra.y;
  float suppressBow = vExtra.z;
  float trackFade = vExtra.w;

  float absY = abs(vSide);
  float eta = 0.0;
  float slick = 0.0;
  float foam = 0.0;
  float brk = 0.0;

  float ageFade = 1.0 - smoothstep(30.0, ${TRAIL_LIFETIME_S.toFixed(1)}, age);
  float hullVis = 1.0;
  if (vOwnerIdx >= -0.25) {
    for (int i = 0; i < MAX_ACTIVE; i++) {
      if (i >= uActiveCount) break;
      if (abs(float(i) - vOwnerIdx) < 0.25) {
        vec4 wp = uActivePose[i];
        vec2 dim = uActiveDim[i];
        vec2 d = vEnu - wp.xy;
        float lx = d.x * wp.z + d.y * wp.w;
        float ly = d.x * wp.w - d.y * wp.z;
        hullVis = 1.0 - taperedHullMask(lx, ly, dim.x, dim.y);
      }
    }
  }

  if (waveAmp > 0.004 && speed > 0.25) {
    float tanA = tan(wakeAngle);
    float y0 = 0.36 * B * (1.0 - 0.55 * planingF);
    float armY = y0 + sEff * tanA;
    float dArm = absY - armY;

    float longDecay = 1.0 / sqrt(1.0 + sEff / max(L * 0.9, 12.0));
    float startRamp = smoothstep(max(0.06 * L, 2.0 * smallS), max(0.22 * L, 6.0 * smallS), sEff);
    float armSigma = max(B * 0.34, 1.6 * smallS) + 0.075 * sEff;
    float bowMask = suppressBow > 0.5 ? smoothstep(0.32 * L, 0.72 * L, sEff) : 1.0;

    float armEnv = waveAmp * longDecay * startRamp * bowMask * ageFade * trackFade *
                   exp(-(dArm * dArm) / (2.0 * armSigma * armSigma));

    // Feathered Kelvin echelon wavelets atop a continuous leading cusp roller (d|y|/ds = sqrt(2)).
    float crestK = 6.283185 / clamp(B * 0.8 + 0.14 * sEff, 3.2, 34.0);
    float lambdaDiv = clamp(6.283185 * speed * speed / ${G_ACCEL.toFixed(5)} * 0.68, max(B * 0.65, 3.0), max(L * 0.42, 26.0)) *
                      (1.0 + 0.0015 * sEff);
    float kDiv = 6.283185 / lambdaDiv;
    float phDiv = kDiv * (0.612 * sEff - 0.577 * dArm);
    float divWave = cos(phDiv);
    eta += armEnv * (0.58 * cos(crestK * dArm) + 0.66 * divWave);

    // Crisp cusp crest breaking energy + feathery echelon foam.
    float cuspBand = exp(-(dArm * dArm) / (2.0 * max(armSigma * 0.48, 1.0) * max(armSigma * 0.48, 1.0)));
    float crestPeak = smoothstep(0.28, 0.88, divWave);
    float speedK = clamp(speed / 3.5, 0.0, 1.0);
    float bowBoost = 1.0 - smoothstep(0.25 * L, 1.4 * L, sEff);
    float echelonFoam = cuspBand * longDecay * startRamp * bowMask * ageFade * trackFade * speedK *
                        (0.42 + 0.65 * crestPeak) * (0.62 + 0.38 * bowBoost);
    foam = max(foam, echelonFoam * 0.96);
    brk = max(brk, cuspBand * crestPeak * longDecay * bowMask * ageFade * trackFade * speedK * (0.45 + 0.55 * bowBoost));
    slick = max(slick, echelonFoam * 0.42);

    // Curved transverse Kelvin waves meeting the cusp tangentially.
    float wedgeMask = 1.0 - smoothstep(armY - 0.15 * armSigma, armY + 0.65 * armSigma, absY);
    if (transRatio > 0.01 && sEff > 0.35 * L && wedgeMask > 0.005) {
      float lambdaT = clamp(6.283185 * speed * speed / ${G_ACCEL.toFixed(5)}, B * 0.65, L * 0.7);
      float kT = 6.283185 / lambdaT;
      float sTrans = sEff - 0.32 * (vSide * vSide) / max(armY, 1.0);
      float tEnv = 0.52 * waveAmp * transRatio * longDecay * ageFade * trackFade *
                   smoothstep(0.35 * L, 0.9 * L, sEff) * wedgeMask;
      eta += tEnv * sin(kT * sTrans);
    }

    // Planing transom hollow & centerline rooster tail plume.
    if (planingF > 0.02 && sEff > 0.72 * L && absY < 0.75 * B) {
      float sStern = sEff - 0.95 * L;
      float sw = max(0.28 * B + 0.04 * max(sStern, 0.0), 0.8 * smallS);
      float latG = exp(-(vSide * vSide) / (2.0 * sw * sw));
      float rW = max(0.32 * L, 3.0 * smallS);
      float hW = max(0.22 * L, 2.0 * smallS);
      float rG = exp(-((sStern - 0.45 * L) / rW) * ((sStern - 0.45 * L) / rW));
      float hG = exp(-(sStern / hW) * (sStern / hW));
      eta += waveAmp * planingF * latG * (1.25 * rG - 0.75 * hG) * ageFade * trackFade;
      foam = max(foam, clamp(planingF * latG * rG * 0.95 * ageFade * trackFade, 0.0, 0.98));
      brk = max(brk, clamp(planingF * latG * rG * 0.85 * ageFade * trackFade, 0.0, 0.95));
      slick = max(slick, clamp(planingF * latG * rG * 0.85 * ageFade * trackFade, 0.0, 0.95));
    }
  }

  // Persistent curved propeller wash scar & subsurface aerated slick astern of the stern.
  float washMag = abs(propWash);
  if (washMag > 0.35 && propWash > 0.0) {
    float sWash = sEff - 0.95 * L;
    float maxWashLen = max(L * 3.8, clamp(washMag * 28.0, 90.0, 520.0));
    if (sWash > -0.05 * L && sWash < maxWashLen) {
      float sP = max(sWash, 0.0);
      float sigSlick = max(0.30 * B, 1.8 * smallS) + 0.085 * sP;
      float sigFoam = max(0.22 * B, 1.3 * smallS) + 0.055 * sP;
      float latSlick = exp(-(vSide * vSide) / (2.0 * sigSlick * sigSlick));
      float latFoam = exp(-(vSide * vSide) / (2.0 * sigFoam * sigFoam));
      // Fade in past stern where the near-field hull quad hands off.
      float handoff = smoothstep(-0.04 * L, 0.22 * L, sWash);
      float wStr = clamp(washMag / 4.2, 0.25, 1.0);
      float axSlick = handoff * exp(-sP / (0.68 * maxWashLen)) * ageFade * trackFade;
      float axFoam = handoff * exp(-sP / (0.42 * maxWashLen)) * ageFade * trackFade;
      float twinVortex = 0.72 + 0.28 * exp(-((absY - 0.26 * B) * (absY - 0.26 * B)) / max(0.03 * B * B, 0.6));
      slick = max(slick, clamp(0.95 * latSlick * axSlick * wStr, 0.0, 0.95));
      foam = max(foam, clamp(0.84 * latFoam * axFoam * wStr * twinVortex, 0.0, 0.92));
      float boilRip = 0.014 * wStr * latFoam * axFoam *
                      sin(0.52 * sP - 4.2 * uTime + 0.72 * vSide) *
                      cos(0.68 * vSide - 0.28 * sP + 1.4 * uTime);
      eta += boilRip;
    }
  }

  eta *= hullVis;
  slick *= hullVis;
  foam *= hullVis;
  brk *= hullVis;

  if (uFloatMode > 0.5) {
    gl_FragColor = vec4(eta, slick, foam, brk);
  } else {
    gl_FragColor = vec4(clamp(eta * 0.4, 0.0, 1.0), clamp(-eta * 0.4, 0.0, 1.0), clamp(foam, 0.0, 1.0), clamp(slick, 0.0, 1.0));
  }
}
`;

const hullVert = /* glsl */ `
attribute vec2 aLocal;  // local hull-frame (x, y) in meters
attribute vec2 aEnu;    // world ENU
attribute vec4 aHull;   // (lengthM, beamM, waveAmpM, planingFactor)
attribute vec4 aParams; // (uMs, propWashSpeed, suppressBow, thrusterXM)
attribute float aBtJet; // signed bow thruster exit vel (+starboard)

uniform vec4 uWakeBounds;

varying vec2 vLocal;
varying vec4 vHull;
varying vec4 vParams;
varying float vBtJet;

void main() {
  vLocal = aLocal;
  vHull = aHull;
  vParams = aParams;
  vBtJet = aBtJet;
  vec2 xz = vec2(aEnu.x, -aEnu.y);
  vec2 uv = (xz - uWakeBounds.xy) * uWakeBounds.zw;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}
`;

const hullFrag = /* glsl */ `
uniform float uTime;
uniform float uHs;
uniform float uFloatMode;

varying vec2 vLocal;
varying vec4 vHull;
varying vec4 vParams;
varying float vBtJet;

${SHARED_HULL_MASK_GLSL}

// Half-width of the hull waterline at body coordinate x (meters).
float waterlineHalfWidth(float x, float L, float B) {
  float xn = x / max(0.5 * L, 1.0);
  float hw = 0.5 * B;
  if (xn > 0.52) {
    float t = clamp((xn - 0.52) / 0.48, 0.0, 1.0);
    hw *= sqrt(max(0.0, 1.0 - t * t));
  } else if (xn < -0.62) {
    float t = clamp((-0.62 - xn) / 0.38, 0.0, 1.0);
    hw *= 1.0 - 0.42 * t * t;
  }
  return hw;
}

void main() {
  float x = vLocal.x;
  float y = vLocal.y;
  float absY = abs(y);
  float L = max(vHull.x, 3.5);
  float B = max(vHull.y, 1.2);
  float smallS = clamp(L / 18.0, 0.22, 1.0);
  float waveAmp = vHull.z;
  float planingF = vHull.w;
  float uMs = vParams.x;
  float propWash = vParams.y;
  float suppressBow = vParams.z;
  float btX = vParams.w;
  float speed = abs(uMs);

  float hullVis = 1.0 - taperedHullMask(x, y, L, B);
  float eta = 0.0;
  float slick = 0.0;
  float foam = 0.0;
  float brk = 0.0;

  float hw = waterlineHalfWidth(x, L, B);
  float outsideDist = max(absY - hw, 0.0);

  // 1. Curved bow wave pileup & crisp breaking bow mustache wrapping tightly outside the bow flare.
  if (suppressBow < 0.5 && uMs > 0.25) {
    float speedK = clamp(uMs / 4.2, 0.0, 1.35);
    float sFromBow = 0.5 * L - x;
    if (sFromBow > -max(0.14 * L, 3.0 * smallS) && sFromBow < max(0.32 * L, 12.0 * smallS)) {
      float sPlus = max(sFromBow, 0.0);
      float bowSpread = max(0.14 * B, 1.1 * smallS) + 0.14 * sPlus;
      float dEdge = absY - (hw + 0.35 * smallS + 0.12 * sPlus);
      float alongEnv = smoothstep(-max(0.08 * L, 1.8 * smallS), max(0.03 * L, 1.2 * smallS), sFromBow) *
                       (1.0 - smoothstep(max(0.14 * L, 6.0 * smallS), max(0.32 * L, 12.0 * smallS), sFromBow));
      float latEnv = exp(-(dEdge * dEdge) / (2.0 * bowSpread * bowSpread));
      float waveBoost = 1.0 + clamp(uHs * 0.28, 0.0, 0.65);
      float collar = alongEnv * latEnv;
      eta += max(waveAmp, 0.08) * 0.72 * collar * waveBoost;
      float mustache = collar * clamp(speedK, 0.0, 1.0) * (0.85 + 0.15 * sin(0.9 * sPlus - 6.0 * uTime + 0.6 * absY));
      foam = max(foam, clamp(mustache * 0.96, 0.0, 0.98));
      brk = max(brk, clamp(mustache * 0.95, 0.0, 1.0));
      slick = max(slick, clamp(mustache * 0.7, 0.0, 0.95));
    }
  }

  // 2. Hull waterline contact & turbulent friction foam belt hugging port and starboard sides.
  if (speed > 0.35 && abs(x) < 0.52 * L) {
    float sideW = max(0.12 * B, 0.85 * smallS) + 0.06 * (0.5 * L - x);
    float sideEnv = exp(-(outsideDist * outsideDist) / (2.0 * sideW * sideW));
    float lonEnv = smoothstep(0.52 * L, 0.36 * L, x) * smoothstep(-0.54 * L, -0.32 * L, x);
    float fric = sideEnv * lonEnv * clamp(speed / 5.5, 0.0, 1.0) * (0.48 + 0.35 * planingF);
    foam = max(foam, clamp(fric * 0.72, 0.0, 0.85));
    slick = max(slick, clamp(fric * 0.82, 0.0, 0.9));
  }

  // 3. Near-stern propeller wash boil (ahead astern jet + backing forward flare around quarters; works at 0 kn!).
  float washMag = abs(propWash);
  if (washMag > 0.35) {
    float xProp = -0.49 * L;
    bool aheadWash = propWash > 0.0;
    float sWash = aheadWash ? (xProp - x) : (x - (xProp - 0.1 * L));
    float maxLen = aheadWash ? max(0.32 * L, clamp(washMag * 10.0, 26.0, 68.0)) : clamp(washMag * 9.0, 22.0, max(L * 0.78, 30.0));
    if (sWash > -3.0 * smallS && sWash < maxLen) {
      float sP = max(sWash, 0.0);
      float sigW = aheadWash ? max(0.28 * B, 1.5 * smallS) + 0.09 * sP : max(0.46 * B, 2.2 * smallS) + 0.16 * sP;
      float latM = aheadWash
        ? exp(-(y * y) / (2.0 * sigW * sigW))
        : exp(-(((absY - 0.44 * B) / (0.65 * sigW)) * ((absY - 0.44 * B) / (0.65 * sigW))));
      float axD = smoothstep(-2.5 * smallS, 1.8 * smallS, sWash) * (aheadWash ? (1.0 - smoothstep(0.55 * maxLen, maxLen, sP)) : exp(-sP / (0.55 * maxLen)));
      float boilEnv = latM * axD;
      if (boilEnv > 0.008) {
        float wStr = clamp(washMag / 4.2, 0.28, 1.1);
        float boilAmp = 0.018 * clamp(washMag / 5.0, 0.2, 1.35) * boilEnv;
        eta += boilAmp *
               sin(0.55 * sP - 4.6 * uTime + 0.85 * y) *
               cos(0.72 * y - 0.32 * sP + 1.6 * uTime);
        slick = max(slick, clamp(0.95 * boilEnv * wStr, 0.0, 0.96));
        foam = max(foam, clamp(0.92 * boilEnv * wStr, 0.0, 0.96));
        brk = max(brk, clamp(0.58 * boilEnv * wStr, 0.0, 0.85));
      }
    }
  }

  // 4. Bow thruster lateral water jet plume, radiating wave rings & opposite intake swirl (works at 0 kn!).
  float btMag = abs(vBtJet);
  if (btMag > 0.25) {
    float jetDir = vBtJet >= 0.0 ? 1.0 : -1.0;
    float latDist = (y - jetDir * 0.47 * B) * jetDir;
    float jetReach = clamp(btMag * 11.0, 20.0, max(B * 4.5, 42.0));
    if (latDist > -2.5 && latDist < jetReach) {
      float latP = max(latDist, 0.0);
      float advect = clamp(uMs / max(btMag, 1.0), -0.8, 1.2);
      float dxJ = x - (btX - advect * 0.55 * latP);
      float wJ = max(1.5, 0.08 * B) + 0.24 * latP;
      float jEnv = smoothstep(-1.5, 1.4, latDist) * exp(-(dxJ * dxJ) / (2.0 * wJ * wJ)) * exp(-latP / (0.52 * jetReach));
      if (jEnv > 0.005) {
        float rAmp = (0.045 + 0.032 * clamp(btMag / 4.0, 0.0, 1.5)) * jEnv;
        eta += rAmp * (0.35 + sin(0.72 * latP - 4.4 * uTime));
        slick = max(slick, clamp(0.92 * jEnv * clamp(btMag / 2.6, 0.35, 1.0), 0.0, 0.96));
        foam = max(foam, clamp(0.96 * jEnv * clamp(btMag / 2.6, 0.4, 1.0), 0.0, 0.98));
        brk = max(brk, clamp(0.72 * jEnv * clamp(btMag / 2.6, 0.35, 1.0), 0.0, 0.95));
      }
    }
    float latIn = (y - (-jetDir * 0.5 * B)) * -jetDir;
    float dxIn = x - btX;
    if (latIn > -1.0 && latIn < 10.0) {
      float inEnv = smoothstep(-0.8, 0.8, latIn) * exp(-(dxIn * dxIn) / 8.0) * exp(-max(latIn, 0.0) / 3.5);
      slick = max(slick, 0.5 * inEnv);
      foam = max(foam, 0.48 * inEnv);
    }
  }

  eta *= hullVis;
  slick *= hullVis;
  foam *= hullVis;
  brk *= hullVis;

  if (uFloatMode > 0.5) {
    gl_FragColor = vec4(eta, slick, foam, brk);
  } else {
    gl_FragColor = vec4(clamp(eta * 0.4, 0.0, 1.0), clamp(-eta * 0.4, 0.0, 1.0), clamp(foam, 0.0, 1.0), clamp(slick, 0.0, 1.0));
  }
}
`;

export class WakeField {
  readonly tracker = new WakeTrailTracker();
  readonly target: THREE.WebGLRenderTarget;
  readonly resolution: number;
  readonly bounds = new THREE.Vector4(0, 0, 1 / 400, 1 / 400);
  floatMode = true;

  private probed = false;
  private readonly wakeScene = new THREE.Scene();
  private readonly dummyCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly prevClearColor = new THREE.Color();

  // Trail ribbon buffers
  private readonly trailEnu: Float32Array;
  private readonly trailSide: Float32Array;
  private readonly trailOwner: Float32Array;
  private readonly trailKin: Float32Array;
  private readonly trailHull: Float32Array;
  private readonly trailExtra: Float32Array;
  private readonly trailGeo: THREE.BufferGeometry;
  private readonly trailMat: THREE.ShaderMaterial;

  // Hull near-field quad buffers
  private readonly hullLocal: Float32Array;
  private readonly hullEnu: Float32Array;
  private readonly hullAttr: Float32Array;
  private readonly hullParams: Float32Array;
  private readonly hullBt: Float32Array;
  private readonly hullGeo: THREE.BufferGeometry;
  private readonly hullMat: THREE.ShaderMaterial;

  private activeSources: readonly VesselWakeSource[] = [];
  private readonly activePoseArr = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector4());
  private readonly activeDimArr = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector2());
  private readonly tmpFocus = new THREE.Vector3();

  constructor(isCoarse = false) {
    this.resolution = isCoarse ? 384 : 512;
    this.target = new THREE.WebGLRenderTarget(this.resolution, this.resolution, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    });

    const maxTrailVerts = MAX_TRACKS * MAX_NODES * 2;
    const maxTrailIdx = MAX_TRACKS * (MAX_NODES - 1) * 6;
    this.trailEnu = new Float32Array(maxTrailVerts * 2);
    this.trailSide = new Float32Array(maxTrailVerts);
    this.trailOwner = new Float32Array(maxTrailVerts);
    this.trailKin = new Float32Array(maxTrailVerts * 4);
    this.trailHull = new Float32Array(maxTrailVerts * 4);
    this.trailExtra = new Float32Array(maxTrailVerts * 4);
    const trailIdx = new Uint32Array(maxTrailIdx);

    this.trailGeo = new THREE.BufferGeometry();
    this.trailGeo.setAttribute('aEnu', new THREE.BufferAttribute(this.trailEnu, 2));
    this.trailGeo.setAttribute('aSide', new THREE.BufferAttribute(this.trailSide, 1));
    this.trailGeo.setAttribute('aOwnerIdx', new THREE.BufferAttribute(this.trailOwner, 1));
    this.trailGeo.setAttribute('aKin', new THREE.BufferAttribute(this.trailKin, 4));
    this.trailGeo.setAttribute('aHull', new THREE.BufferAttribute(this.trailHull, 4));
    this.trailGeo.setAttribute('aExtra', new THREE.BufferAttribute(this.trailExtra, 4));
    this.trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxTrailVerts * 3), 3));
    this.trailGeo.setIndex(new THREE.BufferAttribute(trailIdx, 1));
    this.trailGeo.setDrawRange(0, 0);

    this.trailMat = new THREE.ShaderMaterial({
      vertexShader: trailVert,
      fragmentShader: trailFrag,
      uniforms: {
        uTime: { value: 0 },
        uFloatMode: { value: 1 },
        uWakeBounds: { value: this.bounds },
        uActiveCount: { value: 0 },
        uActivePose: { value: this.activePoseArr },
        uActiveDim: { value: this.activeDimArr },
      },
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const trailMesh = new THREE.Mesh(this.trailGeo, this.trailMat);
    trailMesh.frustumCulled = false;
    this.wakeScene.add(trailMesh);

    const maxHullVerts = MAX_WAKE_SOURCES * 4;
    const hullIdx = new Uint16Array(MAX_WAKE_SOURCES * 6);
    for (let i = 0; i < MAX_WAKE_SOURCES; i++) {
      const v = i * 4;
      const o = i * 6;
      hullIdx[o] = v;
      hullIdx[o + 1] = v + 1;
      hullIdx[o + 2] = v + 2;
      hullIdx[o + 3] = v;
      hullIdx[o + 4] = v + 2;
      hullIdx[o + 5] = v + 3;
    }
    this.hullLocal = new Float32Array(maxHullVerts * 2);
    this.hullEnu = new Float32Array(maxHullVerts * 2);
    this.hullAttr = new Float32Array(maxHullVerts * 4);
    this.hullParams = new Float32Array(maxHullVerts * 4);
    this.hullBt = new Float32Array(maxHullVerts);

    this.hullGeo = new THREE.BufferGeometry();
    this.hullGeo.setAttribute('aLocal', new THREE.BufferAttribute(this.hullLocal, 2));
    this.hullGeo.setAttribute('aEnu', new THREE.BufferAttribute(this.hullEnu, 2));
    this.hullGeo.setAttribute('aHull', new THREE.BufferAttribute(this.hullAttr, 4));
    this.hullGeo.setAttribute('aParams', new THREE.BufferAttribute(this.hullParams, 4));
    this.hullGeo.setAttribute('aBtJet', new THREE.BufferAttribute(this.hullBt, 1));
    this.hullGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxHullVerts * 3), 3));
    this.hullGeo.setIndex(new THREE.BufferAttribute(hullIdx, 1));
    this.hullGeo.setDrawRange(0, 0);

    this.hullMat = new THREE.ShaderMaterial({
      vertexShader: hullVert,
      fragmentShader: hullFrag,
      uniforms: {
        uTime: { value: 0 },
        uHs: { value: 0 },
        uFloatMode: { value: 1 },
        uWakeBounds: { value: this.bounds },
      },
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquationAlpha: THREE.AddEquation,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const hullMesh = new THREE.Mesh(this.hullGeo, this.hullMat);
    hullMesh.frustumCulled = false;
    this.wakeScene.add(hullMesh);
  }

  get hasContent(): boolean {
    return this.activeSources.length > 0 || this.tracker.getTrails().length > 0;
  }

  clear(): void {
    this.tracker.clear();
    this.activeSources = [];
    this.trailGeo.setDrawRange(0, 0);
    this.hullGeo.setDrawRange(0, 0);
  }

  updateSources(sources: readonly VesselWakeSource[], simTime: number): void {
    this.activeSources = sources;
    this.tracker.update(sources, simTime);
  }

  private ensureCapabilities(renderer: THREE.WebGLRenderer): void {
    if (this.probed) return;
    this.probed = true;
    const ok =
      renderer.capabilities.isWebGL2 &&
      (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));
    this.floatMode = ok;
    if (!ok) {
      this.target.texture.type = THREE.UnsignedByteType;
      this.target.texture.needsUpdate = true;
    }
    const fVal = ok ? 1 : 0;
    this.trailMat.uniforms['uFloatMode']!.value = fVal;
    this.hullMat.uniforms['uFloatMode']!.value = fVal;
  }

  render(
    renderer: THREE.WebGLRenderer,
    simTime: number,
    hsM: number,
    camera: THREE.Camera,
    focusPos?: THREE.Vector3,
  ): void {
    this.ensureCapabilities(renderer);

    const fx = focusPos ? focusPos.x : camera.position.x;
    const fz = focusPos ? focusPos.z : camera.position.z;
    const camAlt = Math.abs(camera.position.y);
    const camToFocus = this.tmpFocus.set(fx, 0, fz).distanceTo(camera.position);
    const halfSpan = Math.max(130, Math.min(850, Math.max(camAlt * 2.4, camToFocus * 2.1)));
    const fullSpan = 2 * halfSpan;
    const texelStep = (fullSpan / this.resolution) * 2;
    const cx = Math.round(fx / texelStep) * texelStep;
    const cz = Math.round(fz / texelStep) * texelStep;
    this.bounds.set(cx - halfSpan, cz - halfSpan, 1 / fullSpan, 1 / fullSpan);

    this.trailMat.uniforms['uTime']!.value = simTime;
    this.hullMat.uniforms['uTime']!.value = simTime;
    this.hullMat.uniforms['uHs']!.value = hsM;

    const ownerIdxById = new Map<string, number>();
    const activeCount = Math.min(this.activeSources.length, MAX_WAKE_SOURCES);
    this.trailMat.uniforms['uActiveCount']!.value = activeCount;
    for (let i = 0; i < activeCount; i++) {
      const s = this.activeSources[i]!;
      ownerIdxById.set(s.id, i);
      this.activePoseArr[i]!.set(s.east, s.north, s.sinPsi, s.cosPsi);
      this.activeDimArr[i]!.set(s.lengthM, s.beamM);
    }

    // Build curved trail ribbons.
    const trails = this.tracker.getTrails();
    const idxAttr = this.trailGeo.getIndex() as THREE.BufferAttribute;
    const idxArr = idxAttr.array as Uint32Array;
    let vCursor = 0;
    let iCursor = 0;

    for (const trail of trails) {
      const nodes = trail.nodes;
      const nCount = Math.min(nodes.length, MAX_NODES);
      if (nCount < 2) continue;

      const ownerIdx = ownerIdxById.get(trail.id) ?? -1;
      const baseV = vCursor;
      const refL = Math.max(nodes[0]!.lengthM, 5);
      const maxArcLen = Math.max(refL * 4.8, 220);

      for (let k = 0; k < nCount; k++) {
        const node = nodes[k]!;
        const prev = nodes[k > 0 ? k - 1 : k]!;
        const next = nodes[k < nCount - 1 ? k + 1 : k]!;

        // Tangent directed from newer head toward older stern; starboard right vector follows node heading.
        let stbdE = node.cosPsi;
        let stbdN = -node.sinPsi;
        const stLen = Math.hypot(stbdE, stbdN);
        if (stLen > 1e-4) {
          stbdE /= stLen;
          stbdN /= stLen;
        }

        const arcDist = Math.max(0, trail.totalArcS - node.arcS);
        const age = Math.max(0, simTime - node.emitTime);
        const sEff = Math.max(arcDist, node.speed * age * 0.85);
        const tanA = Math.tan(node.wakeAngleRad);
        const y0 = 0.36 * node.beamM * (1 - 0.55 * node.planingFactor);
        const armY = y0 + sEff * tanA;
        const armSigma = Math.max(node.beamM * 0.34, 1.6) + 0.075 * sEff;
        const outerW = Math.min(armY + 2.8 * armSigma, 240);

        // Clamp inner turn side to prevent ribbon self-folding on tight turns.
        let wLeft = outerW;
        let wRight = outerW;
        if (k > 0 && k < nCount - 1) {
          const ds = Math.max(1.0, Math.abs(prev.arcS - next.arcS));
          const dotN = prev.sinPsi * next.sinPsi + prev.cosPsi * next.cosPsi;
          // prev is ahead/newer than next: positive dPsi means turning right (starboard is inner side).
          const cross = prev.sinPsi * next.cosPsi - prev.cosPsi * next.sinPsi;
          const dPsi = Math.atan2(cross, dotN);
          const rTurn = 1 / Math.max(Math.abs(dPsi) / ds, 1e-4);
          const innerCap = Math.max(node.beamM * 1.1, 0.9 * rTurn);
          if (dPsi > 0.002) wRight = Math.min(outerW, innerCap);
          else if (dPsi < -0.002) wLeft = Math.min(outerW, innerCap);
        }

        const tailFade = 1 - Math.max(0, Math.min(1, (arcDist - maxArcLen * 0.72) / (maxArcLen * 0.28)));
        const headFade = trail.active ? 1 : Math.max(0, 1 - (simTime - trail.lastUpdateTime) / TRAIL_LIFETIME_S);
        const fade = tailFade * headFade;

        // Left (port, -wLeft) and Right (starboard, +wRight) vertices.
        for (let side = 0; side < 2; side++) {
          const yLat = side === 0 ? -wLeft : wRight;
          const vi = vCursor++;
          this.trailEnu[vi * 2] = node.east + stbdE * yLat;
          this.trailEnu[vi * 2 + 1] = node.north + stbdN * yLat;
          this.trailSide[vi] = yLat;
          this.trailOwner[vi] = ownerIdx;
          this.trailKin[vi * 4] = sEff;
          this.trailKin[vi * 4 + 1] = age;
          this.trailKin[vi * 4 + 2] = node.speed;
          this.trailKin[vi * 4 + 3] = node.waveAmp;
          this.trailHull[vi * 4] = node.lengthM;
          this.trailHull[vi * 4 + 1] = node.beamM;
          this.trailHull[vi * 4 + 2] = node.wakeAngleRad;
          this.trailHull[vi * 4 + 3] = node.transverseRatio;
          this.trailExtra[vi * 4] = node.planingFactor;
          this.trailExtra[vi * 4 + 1] = node.propWashSpeed;
          this.trailExtra[vi * 4 + 2] = node.suppressBow ? 1 : 0;
          this.trailExtra[vi * 4 + 3] = fade;
        }
      }

      for (let k = 0; k < nCount - 1; k++) {
        const b0 = baseV + k * 2;
        const b1 = b0 + 2;
        idxArr[iCursor++] = b0;
        idxArr[iCursor++] = b0 + 1;
        idxArr[iCursor++] = b1 + 1;
        idxArr[iCursor++] = b0;
        idxArr[iCursor++] = b1 + 1;
        idxArr[iCursor++] = b1;
      }
    }

    (this.trailGeo.getAttribute('aEnu') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('aSide') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('aOwnerIdx') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('aKin') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('aHull') as THREE.BufferAttribute).needsUpdate = true;
    (this.trailGeo.getAttribute('aExtra') as THREE.BufferAttribute).needsUpdate = true;
    idxAttr.needsUpdate = true;
    this.trailGeo.setDrawRange(0, iCursor);

    // Build hull near-field quads (bow pressure collar, side friction foam, near prop wash, thruster jet).
    let hv = 0;
    let hi = 0;
    for (let i = 0; i < activeCount; i++) {
      const s = this.activeSources[i]!;
      const L = Math.max(s.lengthM, 5);
      const B = Math.max(s.beamM, 1.5);
      const btReach = Math.abs(s.thrusterJetVelMs) > 0.25 ? Math.min(Math.max(Math.abs(s.thrusterJetVelMs) * 11, 20), Math.max(B * 4.5, 42)) : 0;
      const washBack = Math.abs(s.propWashSpeedMs) > 0.35 ? Math.max(0.32 * L, Math.min(68, Math.abs(s.propWashSpeedMs) * 10)) : 0;
      const xMax = 0.68 * L + 6;
      const xMin = -0.55 * L - Math.max(washBack, 10);
      const yHalf = Math.max(1.4 * B + 8, btReach + 0.6 * B + 4);

      const corners: [number, number][] = [
        [xMin, -yHalf],
        [xMax, -yHalf],
        [xMax, yHalf],
        [xMin, yHalf],
      ];
      for (const [lx, ly] of corners) {
        const vi = hv++;
        this.hullLocal[vi * 2] = lx;
        this.hullLocal[vi * 2 + 1] = ly;
        this.hullEnu[vi * 2] = s.east + lx * s.sinPsi + ly * s.cosPsi;
        this.hullEnu[vi * 2 + 1] = s.north + lx * s.cosPsi - ly * s.sinPsi;
        this.hullAttr[vi * 4] = L;
        this.hullAttr[vi * 4 + 1] = B;
        this.hullAttr[vi * 4 + 2] = s.waveAmpM;
        this.hullAttr[vi * 4 + 3] = s.planingFactor;
        this.hullParams[vi * 4] = s.uMs;
        this.hullParams[vi * 4 + 1] = s.propWashSpeedMs;
        this.hullParams[vi * 4 + 2] = s.suppressBowWave ? 1 : 0;
        this.hullParams[vi * 4 + 3] = s.thrusterXM;
        this.hullBt[vi] = s.thrusterJetVelMs;
      }
      hi += 6;
    }
    (this.hullGeo.getAttribute('aLocal') as THREE.BufferAttribute).needsUpdate = true;
    (this.hullGeo.getAttribute('aEnu') as THREE.BufferAttribute).needsUpdate = true;
    (this.hullGeo.getAttribute('aHull') as THREE.BufferAttribute).needsUpdate = true;
    (this.hullGeo.getAttribute('aParams') as THREE.BufferAttribute).needsUpdate = true;
    (this.hullGeo.getAttribute('aBtJet') as THREE.BufferAttribute).needsUpdate = true;
    this.hullGeo.setDrawRange(0, hi);

    // Save renderer state cleanly so main scene rendering is completely unaffected.
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.getClearColor(this.prevClearColor);
    const prevClearAlpha = renderer.getClearAlpha();

    renderer.setRenderTarget(this.target);
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, false, false);
    if (iCursor > 0 || hi > 0) {
      renderer.render(this.wakeScene, this.dummyCam);
    }

    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(this.prevClearColor, prevClearAlpha);
    renderer.autoClear = prevAutoClear;
  }

  dispose(): void {
    this.target.dispose();
    this.trailGeo.dispose();
    this.trailMat.dispose();
    this.hullGeo.dispose();
    this.hullMat.dispose();
  }
}
