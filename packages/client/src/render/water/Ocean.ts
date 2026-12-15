// GPU ocean surface with 16-component Gerstner/Airy waves matching sim/environment/Waves.ts,
// radially-warped grid (dense near camera, 40 km to horizon), shoreline attenuation, whitecaps,
// bathymetry shoal tint, inland discard, and logarithmic depth compatibility.

import * as THREE from 'three';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { N_WAVE_COMPONENTS, type WaveComponent } from '@shipsim/sim-core/sim/environment/Waves';
import { computeWaveShelterScale } from '@shipsim/sim-core/sim/environment/Weather';
import { MAX_WAKE_SOURCES, type VesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';

const DEPTH_ENCODING_MAX_M = 12;

const vert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
#define MAX_WAVES 16
#define MAX_WAKES 8
uniform float uTime;
uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES]; // (dirEast, dirNorth, amp, k)
uniform vec4 uWaveB[MAX_WAVES]; // (omega, phase, steepness, unused)
uniform int uWakeCount;
uniform vec4 uWakePose[MAX_WAKES];     // (east, north, sinPsi, cosPsi)
uniform vec4 uWakeHull[MAX_WAKES];     // (lengthM, beamM, wakeAngleRad, waveAmpM)
uniform vec4 uWakeParams[MAX_WAKES];   // (uMs, rRadS, transverseRatio, propWashSpeedMs)
uniform vec4 uWakeThruster[MAX_WAKES]; // (thrusterXM, thrusterJetVelMs, planingFactor, suppressBowWave)
uniform sampler2D uBathyTex;
uniform vec4 uBathyBounds; // (xMin, zMin, invWidth, invDepth)
uniform float uHasBathy;
uniform float uPoolSplitActive;
uniform vec2 uPoolOrigin;
uniform vec4 uPoolAxis;   // (axisE, axisN, upperElevM, 0)
uniform vec4 uPoeCutout;  // (sMin, sMax, tMin, tMax)
uniform vec4 uMacCutout;  // (sMin, sMax, tMin, tMax)
uniform int uWellandStepCount;
uniform vec4 uWellandStepPos[8];  // (originE, originN, axisE, axisN)
uniform float uWellandStepDelta[8];
varying vec3 vWorld;
varying float vEta;

float evalWakeHeight(vec2 enu, float t) {
  float totalEta = 0.0;
  for (int i = 0; i < MAX_WAKES; i++) {
    if (i >= uWakeCount) break;
    vec4 wp = uWakePose[i];
    vec4 wh = uWakeHull[i];
    vec4 wpr = uWakeParams[i];
    vec4 wt = uWakeThruster[i];

    float L = wh.x;
    float B = wh.y;
    float maxReach = max(L * 4.2, 160.0);
    vec2 d = enu - wp.xy;
    if (dot(d, d) > maxReach * maxReach) continue;

    float x = d.x * wp.z + d.y * wp.w;
    float y = d.x * wp.w - d.y * wp.z;

    float insideHull = (1.0 - smoothstep(0.38 * L, 0.44 * L, abs(x))) *
                       (1.0 - smoothstep(0.38 * B, 0.46 * B, abs(y)));

    float uMs = wpr.x;
    float rRadS = wpr.y;
    float transRatio = wpr.z;
    float propWash = wpr.w;
    float wakeAngle = wh.z;
    float waveAmp = wh.w;
    float planingF = wt.z;
    float suppressBow = wt.w;

    float speed = abs(uMs);
    if (waveAmp > 0.004 && speed > 0.25) {
      float dirSign = uMs >= 0.0 ? 1.0 : -1.0;
      float s = dirSign * (dirSign * 0.48 * L - x);
      if (s > -0.15 * L && s < L * 4.0) {
        float sPlus = max(s, 0.0);
        float yCurve = clamp(0.5 * rRadS * sPlus * sPlus / max(speed, 1.0), -0.75 * sPlus, 0.75 * sPlus);
        float yRel = y - yCurve;
        float absY = abs(yRel);

        float tanA = tan(wakeAngle);
        float y0 = 0.36 * B * (1.0 - 0.55 * planingF);
        float armY = y0 + sPlus * tanA;
        float dArm = absY - armY;

        float longDecay = 1.0 / sqrt(1.0 + sPlus / max(L * 0.9, 12.0));
        float startRamp = smoothstep(-0.12 * L, 0.08 * L, s);
        float armSigma = max(B * 0.34, 1.6) + 0.075 * sPlus;
        float bowMask = suppressBow > 0.5 ? smoothstep(0.32 * L, 0.72 * L, s) : 1.0;

        float armEnv = waveAmp * longDecay * startRamp * bowMask *
                       exp(-(dArm * dArm) / (2.0 * armSigma * armSigma));
        float crestK = 6.283185 / clamp(B * 0.8 + 0.14 * sPlus, 3.2, 34.0);
        float wakeEta = armEnv * cos(crestK * dArm);

        float wedgeMask = 1.0 - smoothstep(armY - 0.15 * armSigma, armY + 0.65 * armSigma, absY);
        if (transRatio > 0.01 && s > 0.35 * L && wedgeMask > 0.005) {
          float lambdaT = clamp(6.283185 * speed * speed / 9.80665, B * 0.65, L * 0.7);
          float kT = 6.283185 / lambdaT;
          float tEnv = 0.52 * waveAmp * transRatio * longDecay *
                       smoothstep(0.35 * L, 0.9 * L, s) * wedgeMask;
          wakeEta += tEnv * sin(kT * sPlus);
        }

        if (planingF > 0.02 && s > 0.72 * L && absY < 0.7 * B) {
          float sStern = s - 0.95 * L;
          float sw = max(0.28 * B + 0.04 * max(sStern, 0.0), 0.8);
          float latG = exp(-(yRel * yRel) / (2.0 * sw * sw));
          float rW = max(0.32 * L, 3.0);
          float hW = max(0.22 * L, 2.0);
          float roosterG = exp(-((sStern - 0.45 * L) / rW) * ((sStern - 0.45 * L) / rW));
          float hollowG = exp(-(sStern / hW) * (sStern / hW));
          wakeEta += waveAmp * planingF * latG * (1.25 * roosterG - 0.75 * hollowG);
        }

        totalEta += wakeEta * (1.0 - insideHull);
      }
    }

    float washMag = abs(propWash);
    if (washMag > 0.35) {
      float xProp = -0.49 * L;
      bool aheadWash = propWash > 0.0;
      float sWash = aheadWash ? (xProp - x) : (x - (xProp - 0.1 * L));
      float maxWashLen = aheadWash ? clamp(washMag * 15.0, 30.0, L * 2.1) : clamp(washMag * 8.0, 20.0, L * 0.75);
      if (sWash > -3.0 && sWash < maxWashLen) {
        float sP = max(sWash, 0.0);
        float yCurveW = aheadWash ? clamp(0.5 * rRadS * sP * sP / max(speed, 1.5), -0.65 * sP, 0.65 * sP) : 0.0;
        float dyW = y - yCurveW;
        float sigW = (aheadWash ? max(0.26 * B, 1.4) + 0.08 * sP : max(0.46 * B, 2.2) + 0.16 * sP);
        float latM = aheadWash
          ? exp(-(dyW * dyW) / (2.0 * sigW * sigW))
          : exp(-(((abs(dyW) - 0.42 * B) / (0.65 * sigW)) * ((abs(dyW) - 0.42 * B) / (0.65 * sigW))));
        float axD = smoothstep(-2.5, 2.0, sWash) * exp(-sP / (0.55 * maxWashLen));
        totalEta += 0.045 * clamp(washMag / 5.0, 0.2, 1.3) * latM * axD * sin(0.95 * sP - 5.2 * t);
      }
    }

    float btJet = wt.y;
    float btMag = abs(btJet);
    if (btMag > 0.25) {
      float jetDir = btJet >= 0.0 ? 1.0 : -1.0;
      float latDist = (y - jetDir * 0.47 * B) * jetDir;
      float jetReach = clamp(btMag * 11.0, 20.0, max(B * 4.5, 42.0));
      if (latDist > -2.5 && latDist < jetReach) {
        float latP = max(latDist, 0.0);
        float advect = clamp(uMs / max(btMag, 1.0), -0.8, 1.2);
        float dxJ = x - (wt.x - advect * 0.55 * latP);
        float wJ = max(1.5, 0.08 * B) + 0.24 * latP;
        float jEnv = smoothstep(-1.5, 1.4, latDist) * exp(-(dxJ * dxJ) / (2.0 * wJ * wJ)) * exp(-latP / (0.52 * jetReach));
        float rAmp = (0.04 + 0.03 * clamp(btMag / 4.0, 0.0, 1.5)) * jEnv;
        totalEta += rAmp * (0.35 + sin(0.72 * latP - 4.4 * t));
      }
    }
  }
  return totalEta;
}

void main() {
  vec4 baseWp = modelMatrix * vec4(position, 1.0);

  float bedAtten = 1.0;
  float shoreAtten = 1.0;
  if (uHasBathy > 0.5) {
    vec2 buv = (baseWp.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      bedAtten = smoothstep(0.3, 2.2, bathy.r * 12.0) * (1.0 - bathy.g);
      shoreAtten = bedAtten * bathy.b;
    }
  }

  vec2 enu = vec2(baseWp.x, -baseWp.z);
  if (uPoolSplitActive > 0.5) {
    if (uPoolSplitActive > 2.5) {
      for (int i = 0; i < 8; i++) {
        if (i >= uWellandStepCount) break;
        vec4 st = uWellandStepPos[i];
        float s = dot(enu - st.xy, st.zw);
        baseWp.y += uWellandStepDelta[i] * smoothstep(4.0, -4.0, s);
      }
      shoreAtten *= 0.12;
      bedAtten *= 0.25;
    } else {
      vec2 rel = enu - uPoolOrigin;
      float s = dot(rel, uPoolAxis.xy);
      float t = dot(rel, vec2(uPoolAxis.y, -uPoolAxis.x));
      if (uPoolSplitActive < 1.5) {
        baseWp.y += uPoolAxis.z * smoothstep(3.0, -3.0, s);
        if (abs(s) < 680.0 && t > -85.0 && t < 115.0) {
          shoreAtten *= 0.12;
          bedAtten *= 0.2;
        }
      } else {
        bool inMouth = s < 0.0 && s >= -320.0 && t > -95.0 && t < 38.0;
        bool inStem = s < -320.0 && s >= -2200.0 && t > -150.0 && t < 120.0;
        bool inBranches = s < (-1800.0 + min(0.0, t) * 0.55) && s > -12000.0 && t > -5000.0 && t < 5000.0;
        if (inMouth || inStem || inBranches) {
          baseWp.y += uPoolAxis.z * smoothstep(3.0, -3.0, s);
        }
        if (abs(s) < 350.0 && abs(t) < 95.0) {
          shoreAtten *= 0.12;
          bedAtten *= 0.2;
        }
      }
    }
  }

  float distCam = length(cameraPosition.xz - baseWp.xz);
  float distAtten = 1.0 - smoothstep(1600.0, 3800.0, distCam);
  float atten = shoreAtten * distAtten;

  vec3 disp = vec3(0.0);

  if (atten > 0.001) {
    for (int i = 0; i < MAX_WAVES; i++) {
      if (i >= uWaveCount) break;
      vec4 wa = uWaveA[i];
      vec4 wb = uWaveB[i];
      float ph = wa.w * dot(wa.xy, enu) - wb.x * uTime + wb.y;
      float s = sin(ph);
      float c = cos(ph);
      float a = wa.z * atten;
      float q = wb.z;
      disp.y += a * s;
      disp.x += wa.x * q * a * c;
      disp.z -= wa.y * q * a * c;
    }
  }

  if (uWakeCount > 0 && bedAtten * distAtten > 0.001) {
    disp.y += evalWakeHeight(enu, uTime) * bedAtten * distAtten;
  }

  vec4 wp = baseWp + vec4(disp, 0.0);
  vWorld = wp.xyz;
  vEta = disp.y;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const frag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
#define MAX_WAVES 16
#define MAX_WAKES 8
uniform float uTime;
uniform int uWaveCount;
uniform float uHs;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];
uniform int uWakeCount;
uniform vec4 uWakePose[MAX_WAKES];
uniform vec4 uWakeHull[MAX_WAKES];
uniform vec4 uWakeParams[MAX_WAKES];
uniform vec4 uWakeThruster[MAX_WAKES];
uniform vec3 uDeep;
uniform vec3 uMidShoal;
uniform vec3 uNearShore;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uSpecGain;
uniform float uSpecPower;
uniform float uFoamGain;
uniform float uNightFactor;
uniform int uSpotCount;
uniform vec3 uSpotPos[3];
uniform vec3 uSpotDir[3];
uniform float uGrid;
uniform sampler2D uBathyTex;
uniform vec4 uBathyBounds;
uniform float uHasBathy;
uniform float uPoolSplitActive;
uniform vec2 uPoolOrigin;
uniform vec4 uPoolAxis;
uniform vec4 uPoeCutout;
uniform vec4 uMacCutout;
uniform int uWellandCutoutCount;
uniform vec4 uWellandCutoutPos[11];   // (originE, originN, axisE, axisN)
uniform vec4 uWellandCutoutSize[11];  // (hs, tCenterM, hw, 0)
varying vec3 vWorld;
varying float vEta;

// High-frequency cosmetic capillary ripples, attenuated before pixel Nyquist.
vec2 rippleSlope(vec2 enu, float t, float fw) {
  vec2 s = vec2(0.0);
  const int N = 5;
  for (int i = 0; i < N; i++) {
    float fi = float(i);
    float ang = fi * 2.399 + 0.6;
    vec2 d = vec2(cos(ang), sin(ang));
    float k = 0.7 * pow(1.6, fi);
    float w = sqrt(9.81 * k);
    float a = 0.025 / pow(1.6, fi);
    float ph = dot(d, enu) * k - w * t + fi * 1.7;
    float wFade = 1.0 - smoothstep(0.6, 2.2, k * fw);
    s += d * (a * k * cos(ph) * wFade);
  }
  return s;
}

// Returns vec3(slopeEast, slopeNorth, foamAmount) across all active vessel wakes.
vec3 evalWakeFrag(vec2 enu, float t, float fw) {
  vec2 slEnu = vec2(0.0);
  float foam = 0.0;
  for (int i = 0; i < MAX_WAKES; i++) {
    if (i >= uWakeCount) break;
    vec4 wp = uWakePose[i];
    vec4 wh = uWakeHull[i];
    vec4 wpr = uWakeParams[i];
    vec4 wt = uWakeThruster[i];

    float L = wh.x;
    float B = wh.y;
    float maxReach = max(L * 4.2, 160.0);
    vec2 d = enu - wp.xy;
    if (dot(d, d) > maxReach * maxReach) continue;

    float x = d.x * wp.z + d.y * wp.w;
    float y = d.x * wp.w - d.y * wp.z;

    float insideHull = (1.0 - smoothstep(0.38 * L, 0.44 * L, abs(x))) *
                       (1.0 - smoothstep(0.38 * B, 0.46 * B, abs(y)));

    float slX = 0.0;
    float slY = 0.0;
    float uMs = wpr.x;
    float rRadS = wpr.y;
    float transRatio = wpr.z;
    float propWash = wpr.w;
    float wakeAngle = wh.z;
    float waveAmp = wh.w;
    float planingF = wt.z;
    float suppressBow = wt.w;

    float speed = abs(uMs);
    if (waveAmp > 0.004 && speed > 0.25) {
      float dirSign = uMs >= 0.0 ? 1.0 : -1.0;
      float s = dirSign * (dirSign * 0.48 * L - x);
      if (s > -0.15 * L && s < L * 4.0) {
        float sPlus = max(s, 0.0);
        float yCurve = clamp(0.5 * rRadS * sPlus * sPlus / max(speed, 1.0), -0.75 * sPlus, 0.75 * sPlus);
        float yRel = y - yCurve;
        float absY = abs(yRel);
        float ySign = yRel >= 0.0 ? 1.0 : -1.0;

        float tanA = tan(wakeAngle);
        float y0 = 0.36 * B * (1.0 - 0.55 * planingF);
        float armY = y0 + sPlus * tanA;
        float dArm = absY - armY;

        float longDecay = 1.0 / sqrt(1.0 + sPlus / max(L * 0.9, 12.0));
        float startRamp = smoothstep(-0.12 * L, 0.08 * L, s);
        float armSigma = max(B * 0.34, 1.6) + 0.075 * sPlus;
        float bowMask = suppressBow > 0.5 ? smoothstep(0.32 * L, 0.72 * L, s) : 1.0;
        float hullVis = 1.0 - insideHull;

        float armEnv = waveAmp * longDecay * startRamp * bowMask * hullVis *
                       exp(-(dArm * dArm) / (2.0 * armSigma * armSigma));
        float crestK = 6.283185 / clamp(B * 0.8 + 0.14 * sPlus, 3.2, 34.0);
        float nyqArm = 1.0 - smoothstep(0.6, 2.2, crestK * fw);
        float phArm = crestK * dArm;
        float dArmSlope = armEnv * nyqArm * (-dArm / (armSigma * armSigma) * cos(phArm) - crestK * sin(phArm));
        slX += dArmSlope * (dirSign * tanA);
        slY += dArmSlope * ySign;

        float crestLace = 0.68 + 0.32 * sin(0.75 * sPlus - 1.4 * t + 0.4 * yRel);
        float bowFoam = smoothstep(0.0, 0.25 * L, s) * (1.0 - smoothstep(0.2 * L, 0.85 * L, s));
        float armNorm = clamp(armEnv / max(waveAmp, 0.1), 0.0, 1.0);
        float armFoam = armNorm * clamp(speed / 3.8, 0.0, 1.0) * (0.48 + 0.32 * bowFoam) * crestLace;
        foam = max(foam, armFoam * 0.78);

        float wedgeMask = 1.0 - smoothstep(armY - 0.15 * armSigma, armY + 0.65 * armSigma, absY);
        if (transRatio > 0.01 && s > 0.35 * L && wedgeMask > 0.005) {
          float lambdaT = clamp(6.283185 * speed * speed / 9.80665, B * 0.65, L * 0.7);
          float kT = 6.283185 / lambdaT;
          float nyqT = 1.0 - smoothstep(0.6, 2.2, kT * fw);
          float tEnv = 0.52 * waveAmp * transRatio * longDecay * hullVis *
                       smoothstep(0.35 * L, 0.9 * L, s) * wedgeMask * nyqT;
          slX += -dirSign * tEnv * kT * cos(kT * sPlus);
        }

        if (planingF > 0.02 && s > 0.72 * L && absY < 0.7 * B) {
          float sStern = s - 0.95 * L;
          float sw = max(0.28 * B + 0.04 * max(sStern, 0.0), 0.8);
          float latG = exp(-(yRel * yRel) / (2.0 * sw * sw));
          float rW = max(0.32 * L, 3.0);
          float rEnv = waveAmp * planingF * latG * exp(-((sStern - 0.45 * L) / rW) * ((sStern - 0.45 * L) / rW)) * hullVis;
          slY += -(yRel / (sw * sw)) * rEnv * 1.25;
          foam = max(foam, clamp(planingF * latG * exp(-((sStern - 0.45 * L) / rW) * ((sStern - 0.45 * L) / rW)) * 0.92, 0.0, 0.95));
        }
      }
    }

    // Propeller slipstream turbulent whitewater & vortex boil.
    float washMag = abs(propWash);
    if (washMag > 0.35) {
      float xProp = -0.49 * L;
      bool aheadWash = propWash > 0.0;
      float sWash = aheadWash ? (xProp - x) : (x - (xProp - 0.1 * L));
      float maxWashLen = aheadWash ? clamp(washMag * 15.0, 30.0, L * 2.1) : clamp(washMag * 8.0, 20.0, L * 0.75);
      if (sWash > -3.0 && sWash < maxWashLen) {
        float sP = max(sWash, 0.0);
        float yCurveW = aheadWash ? clamp(0.5 * rRadS * sP * sP / max(speed, 1.5), -0.65 * sP, 0.65 * sP) : 0.0;
        float dyW = y - yCurveW;
        float sigW = aheadWash ? max(0.26 * B, 1.4) + 0.08 * sP : max(0.46 * B, 2.2) + 0.16 * sP;
        float latM = aheadWash
          ? exp(-(dyW * dyW) / (2.0 * sigW * sigW))
          : exp(-(((abs(dyW) - 0.42 * B) / (0.65 * sigW)) * ((abs(dyW) - 0.42 * B) / (0.65 * sigW))));
        float axD = smoothstep(-2.5, 2.0, sWash) * exp(-sP / (0.55 * maxWashLen));
        float boilEnv = latM * axD;
        if (boilEnv > 0.01) {
          float boilAmp = 0.045 * clamp(washMag / 5.0, 0.2, 1.3) * boilEnv;
          float phB = 0.95 * sP - 5.2 * t;
          slX += (aheadWash ? -1.0 : 1.0) * boilAmp * 0.95 * cos(phB);
          slY += -0.35 * (dyW / (sigW * sigW)) * boilAmp * sin(phB + dyW * 0.6);
          float churn = 0.68 + 0.32 * sin(1.1 * sP - 6.0 * t + dyW * 0.8) * cos(0.85 * dyW + 3.2 * t);
          foam = max(foam, clamp(0.88 * boilEnv * clamp(washMag / 4.2, 0.28, 1.0) * churn, 0.0, 0.94));
        }
      }
    }

    // Bow thruster lateral water jet plume, radiated wave rings & opposite intake boil.
    float btJet = wt.y;
    float btMag = abs(btJet);
    if (btMag > 0.25) {
      float jetDir = btJet >= 0.0 ? 1.0 : -1.0;
      float latDist = (y - jetDir * 0.47 * B) * jetDir;
      float jetReach = clamp(btMag * 11.0, 20.0, max(B * 4.5, 42.0));
      if (latDist > -2.5 && latDist < jetReach) {
        float latP = max(latDist, 0.0);
        float advect = clamp(uMs / max(btMag, 1.0), -0.8, 1.2);
        float dxJ = x - (wt.x - advect * 0.55 * latP);
        float wJ = max(1.5, 0.08 * B) + 0.24 * latP;
        float jEnv = smoothstep(-1.5, 1.4, latDist) * exp(-(dxJ * dxJ) / (2.0 * wJ * wJ)) * exp(-latP / (0.52 * jetReach));
        if (jEnv > 0.005) {
          float rAmp = (0.04 + 0.03 * clamp(btMag / 4.0, 0.0, 1.5)) * jEnv;
          float phR = 0.72 * latP - 4.4 * t;
          slY += jetDir * rAmp * 0.72 * cos(phR);
          slX += -(dxJ / (wJ * wJ)) * rAmp * 0.35;
          float plumeTex = 0.68 + 0.32 * sin(1.3 * latP - 8.5 * t) * cos(1.6 * dxJ + 2.0 * sin(latP * 0.3));
          foam = max(foam, clamp(0.95 * jEnv * clamp(btMag / 2.6, 0.38, 1.0) * plumeTex, 0.0, 0.96));
        }
      }
      float latIn = (y - (-jetDir * 0.5 * B)) * (-jetDir);
      float dxIn = x - wt.x;
      if (latIn > -1.0 && latIn < 10.0) {
        float inEnv = smoothstep(-0.8, 0.8, latIn) * exp(-(dxIn * dxIn) / 8.0) * exp(-max(latIn, 0.0) / 3.5);
        foam = max(foam, 0.45 * inEnv);
      }
    }

    slEnu.x += slX * wp.z + slY * wp.w;
    slEnu.y += slX * wp.w - slY * wp.z;
  }
  return vec3(slEnu, clamp(foam, 0.0, 1.0));
}

float gridLine(vec2 p, float spacing) {
  vec2 c = p / spacing;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
  if (uPoolSplitActive > 0.5) {
    if (uPoolSplitActive > 2.5) {
      vec2 enuC = vec2(vWorld.x, -vWorld.z);
      for (int i = 0; i < 11; i++) {
        if (i >= uWellandCutoutCount) break;
        vec4 cp = uWellandCutoutPos[i];
        vec4 cs = uWellandCutoutSize[i];
        vec2 rel = enuC - cp.xy;
        float fs = dot(rel, cp.zw);
        float ft = dot(rel, vec2(cp.w, -cp.z));
        if (abs(fs) < cs.x && abs(ft - cs.y) < cs.z) discard;
      }
    } else {
      vec2 wEnu = vec2(vWorld.x, -vWorld.z) - uPoolOrigin;
      float fs = dot(wEnu, uPoolAxis.xy);
      float ft = dot(wEnu, vec2(uPoolAxis.y, -uPoolAxis.x));
      bool inPoe = fs > uPoeCutout.x && fs < uPoeCutout.y && ft > uPoeCutout.z && ft < uPoeCutout.w;
      bool inMac = fs > uMacCutout.x && fs < uMacCutout.y && ft > uMacCutout.z && ft < uMacCutout.w;
      if (inPoe || inMac) discard;
    }
  }

  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  vec3 waterDeep = uDeep;
  float bedAtten = 1.0;
  float shoreAtten = 1.0;
  float shelterB = 1.0;
  if (uHasBathy > 0.5) {
    vec2 buv = (vWorld.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      if (bathy.g > 0.95) discard;
      float depthM = bathy.r * 12.0;
      shelterB = bathy.b;
      bedAtten = smoothstep(0.3, 2.2, depthM);
      shoreAtten = bedAtten * shelterB;
      float shallowMask = 1.0 - smoothstep(0.8, 7.2, depthM);
      float channelEdge = 1.0 - smoothstep(5.5, 9.2, depthM);
      float shoal = max(shallowMask, channelEdge * 0.38);
      vec3 shoalCol = mix(uMidShoal, uNearShore, 1.0 - smoothstep(0.8, 3.0, depthM));
      waterDeep = mix(uDeep, shoalCol, shoal);
    }
  }

  float fw = max(length(fwidth(vWorld.xz)), 1e-3);
  vec2 enu = vec2(vWorld.x, -vWorld.z);

  vec2 waveSl = vec2(0.0);
  float waveDistFade = 1.0 - smoothstep(1600.0, 3800.0, dist);
  if (shoreAtten * waveDistFade > 0.001) {
    for (int i = 0; i < MAX_WAVES; i++) {
      if (i >= uWaveCount) break;
      vec4 wa = uWaveA[i];
      vec4 wb = uWaveB[i];
      float ph = wa.w * dot(wa.xy, enu) - wb.x * uTime + wb.y;
      float nyq = 1.0 - smoothstep(0.6, 2.2, wa.w * fw);
      waveSl += wa.xy * (wa.z * wa.w * cos(ph) * nyq);
    }
    waveSl *= shoreAtten * waveDistFade;
  }

  vec3 wakeRes = vec3(0.0);
  if (uWakeCount > 0 && bedAtten * waveDistFade > 0.001) {
    wakeRes = evalWakeFrag(enu, uTime, fw);
    waveSl += wakeRes.xy * bedAtten * waveDistFade;
  }

  float rippleFade = (1.0 - smoothstep(160.0, 2200.0, dist)) * (0.4 + 0.6 * shoreAtten);
  vec2 ripSl = rippleSlope(enu, uTime, fw) * rippleFade;
  vec2 totalSl = waveSl + ripSl;

  // In Three world space: east = +x, north = -z => d(eta)/dx = sl.x, d(eta)/dz = -sl.y.
  vec3 N = normalize(vec3(-totalSl.x, 1.0, totalSl.y));

  vec3 R = reflect(-V, N);
  float ry = clamp(R.y, 0.0, 1.0);
  vec3 skyCol = mix(uHorizon, uZenith, pow(ry, 0.6));

  float cosT = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);

  vec3 col = mix(waterDeep, skyCol, fres);
  float spec = pow(max(dot(R, uSunDir), 0.0), uSpecPower);
  col += uSunColor * spec * uSpecGain;

  // Whitecaps on steep storm/gale crests.
  float localHs = uHs * shelterB;
  if (localHs > 1.0) {
    float crest = smoothstep(0.32 * localHs, 0.72 * localHs, vEta);
    float steep = smoothstep(0.24, 0.56, length(waveSl));
    float foam = clamp(crest * 0.65 + steep * 0.65, 0.0, 1.0) * smoothstep(1.0, 3.0, localHs);
    col = mix(col, vec3(0.91, 0.95, 0.97) * uFoamGain, foam * 0.72 * shoreAtten * waveDistFade);
  }

  // Aerated wake, prop wash & bow thruster whitewater foam.
  if (wakeRes.z > 0.005) {
    float wakeFoamDistFade = 1.0 - smoothstep(1400.0, 3400.0, dist);
    vec3 wakeCol = mix(vec3(0.75, 0.86, 0.89), vec3(0.93, 0.96, 0.98), wakeRes.z) * uFoamGain;
    col = mix(col, wakeCol, wakeRes.z * 0.78 * bedAtten * wakeFoamDistFade);
  }

  // Analytical searchlight scatter across water & wakes (max 3 pooled vessels).
  for (int i = 0; i < 3; i++) {
    if (i >= uSpotCount) break;
    vec3 toSurf = vWorld - uSpotPos[i];
    float range = length(toSurf);
    if (range > 1.0 && range < 420.0) {
      vec3 ray = toSurf / range;
      float cone = smoothstep(0.94, 0.988, dot(ray, uSpotDir[i]));
      float atten = (1.0 - smoothstep(140.0, 420.0, range)) * exp(-uFogDensity * uFogDensity * range * range * 0.25);
      float grazing = clamp(0.28 + 0.72 * (1.0 - cosT), 0.0, 1.0);
      float wakeBoost = 1.0 + wakeRes.z * 2.2;
      col += vec3(1.0, 0.96, 0.84) * cone * atten * (0.28 * grazing * wakeBoost);
    }
  }

  // Reference grid: 100 m minor, 1 km major; fades with distance.
  float gfade = (1.0 - smoothstep(300.0, 2500.0, dist)) * uGrid;
  float g = max(gridLine(vWorld.xz, 100.0) * 0.5, gridLine(vWorld.xz, 1000.0));
  col = mix(col, col * 1.25 + vec3(0.02, 0.03, 0.035), g * gfade * 0.6);

  float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, fog);

  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function smoothWaterDepthPixels(pixels: Uint8Array, width: number, height: number): void {
  const source = pixels.slice();
  for (let row = 1; row < height - 1; row++) {
    for (let col = 1; col < width - 1; col++) {
      const idx = (row * width + col) * 4;
      if (source[idx + 1] > 0) continue;

      let sumDepth = 0;
      let sumShelter = 0;
      let weight = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const neighbor = idx + (dr * width + dc) * 4;
          if (source[neighbor + 1] > 0) continue;
          const tapWeight = dr === 0 && dc === 0 ? 0.4 : dr === 0 || dc === 0 ? 0.08 : 0.07;
          sumDepth += source[neighbor] * tapWeight;
          sumShelter += source[neighbor + 2] * tapWeight;
          weight += tapWeight;
        }
      }
      pixels[idx] = Math.round(sumDepth / weight);
      pixels[idx + 2] = Math.round(sumShelter / weight);
    }
  }
}

function buildWarpedOceanGeometry(segs = 220): THREE.BufferGeometry {
  const n = segs + 1;
  const positions = new Float32Array(n * n * 3);
  const warp = (t: number) => Math.sign(t) * (700 * Math.abs(t) + 39300 * Math.abs(t) ** 3);

  for (let r = 0; r < n; r++) {
    const z = warp(-1 + (2 * r) / segs);
    for (let c = 0; c < n; c++) {
      const x = warp(-1 + (2 * c) / segs);
      const idx = (r * n + c) * 3;
      positions[idx] = x;
      positions[idx + 1] = 0;
      positions[idx + 2] = z;
    }
  }

  const indices = new Uint32Array(segs * segs * 6);
  let k = 0;
  for (let r = 0; r < segs; r++) {
    for (let c = 0; c < segs; c++) {
      const a = r * n + c;
      const b = a + 1;
      const cc = a + n;
      const d = cc + 1;
      indices[k++] = a;
      indices[k++] = cc;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = cc;
      indices[k++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private bathyTex: THREE.DataTexture;
  private readonly waveA: THREE.Vector4[];
  private readonly waveB: THREE.Vector4[];
  private readonly wakePose: THREE.Vector4[];
  private readonly wakeHull: THREE.Vector4[];
  private readonly wakeParams: THREE.Vector4[];
  private readonly wakeThruster: THREE.Vector4[];
  private shelterLake: LakeId = 'stclair';
  private openHsM = 1.1;
  private weatherSeed = 20261204;
  private lastBathyArgs: {
    df: DepthField;
    geo: Geo;
    waterLevelM: number;
    bounds?: GridBounds;
  } | null = null;

  constructor(scene: THREE.Scene, sunDir: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
    this.bathyTex = new THREE.DataTexture(new Uint8Array([255, 0, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.bathyTex.needsUpdate = true;

    this.waveA = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());
    this.waveB = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());
    this.wakePose = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector4());
    this.wakeHull = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector4());
    this.wakeParams = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector4());
    this.wakeThruster = Array.from({ length: MAX_WAKE_SOURCES }, () => new THREE.Vector4());

    this.uniforms = {
      uTime: { value: 0 },
      uWaveCount: { value: 0 },
      uHs: { value: 0 },
      uWaveA: { value: this.waveA },
      uWaveB: { value: this.waveB },
      uWakeCount: { value: 0 },
      uWakePose: { value: this.wakePose },
      uWakeHull: { value: this.wakeHull },
      uWakeParams: { value: this.wakeParams },
      uWakeThruster: { value: this.wakeThruster },
      uDeep: { value: new THREE.Color('#0d2d3b') },
      uMidShoal: { value: new THREE.Color('#194a52') },
      uNearShore: { value: new THREE.Color('#2f5c4e') },
      uHorizon: { value: new THREE.Color('#b8c8d4') },
      uZenith: { value: new THREE.Color('#4f7fa8') },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color('#fff1d6') },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uSpecGain: { value: 6.0 },
      uSpecPower: { value: 350.0 },
      uFoamGain: { value: 1.0 },
      uNightFactor: { value: 0 },
      uSpotCount: { value: 0 },
      uSpotPos: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
      uSpotDir: { value: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, -1)] },
      uGrid: { value: 1 },
      uBathyTex: { value: this.bathyTex },
      uBathyBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uHasBathy: { value: 0 },
      uPoolSplitActive: { value: 0 },
      uPoolOrigin: { value: new THREE.Vector2(0, 0) },
      uPoolAxis: { value: new THREE.Vector4(1, 0, 0, 0) },
      uPoeCutout: { value: new THREE.Vector4(0, 0, 0, 0) },
      uMacCutout: { value: new THREE.Vector4(0, 0, 0, 0) },
      uWellandStepCount: { value: 0 },
      uWellandStepPos: { value: Array.from({ length: 8 }, () => new THREE.Vector4()) },
      uWellandStepDelta: { value: new Array(8).fill(0) },
      uWellandCutoutCount: { value: 0 },
      uWellandCutoutPos: { value: Array.from({ length: 11 }, () => new THREE.Vector4()) },
      uWellandCutoutSize: { value: Array.from({ length: 11 }, () => new THREE.Vector4()) },
    };

    const isCoarse = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const geo = buildWarpedOceanGeometry(isCoarse ? 140 : 220);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  setWakeSources(sources: readonly VesselWakeSource[]): void {
    const count = Math.min(sources.length, MAX_WAKE_SOURCES);
    this.uniforms['uWakeCount']!.value = count;
    for (let i = 0; i < count; i++) {
      const w = sources[i]!;
      this.wakePose[i]!.set(w.east, w.north, w.sinPsi, w.cosPsi);
      this.wakeHull[i]!.set(w.lengthM, w.beamM, w.wakeAngleRad, w.waveAmpM);
      this.wakeParams[i]!.set(w.uMs, w.rRadS, w.transverseRatio, w.propWashSpeedMs);
      this.wakeThruster[i]!.set(
        w.thrusterXM,
        w.thrusterJetVelMs,
        w.planingFactor,
        w.suppressBowWave ? 1 : 0,
      );
    }
  }

  clearBathymetryCache(): void {
    this.lastBathyArgs = null;
  }

  setWaveComponents(components: readonly WaveComponent[], hsM: number, seed?: number, lake?: LakeId): void {
    const count = Math.min(components.length, N_WAVE_COMPONENTS);
    this.uniforms['uWaveCount']!.value = count;
    this.uniforms['uHs']!.value = hsM;
    for (let i = 0; i < count; i++) {
      const c = components[i]!;
      this.waveA[i]!.set(c.dirEast, c.dirNorth, c.amp, c.k);
      this.waveB[i]!.set(c.omega, c.phase, c.steepness, 0);
    }
    const shelterChanged =
      Math.abs(this.openHsM - hsM) > 1e-4 ||
      (seed !== undefined && this.weatherSeed !== seed) ||
      (lake !== undefined && this.shelterLake !== lake);
    this.openHsM = hsM;
    if (seed !== undefined) this.weatherSeed = seed;
    if (lake !== undefined) this.shelterLake = lake;
    if (shelterChanged && this.lastBathyArgs) {
      const { df, geo, waterLevelM, bounds } = this.lastBathyArgs;
      this.setBathymetry(df, geo, waterLevelM, bounds, this.shelterLake);
    }
  }

  setBathymetry(df: DepthField, geo: Geo, waterLevelM = 0, bounds?: GridBounds, lake?: LakeId): void {
    if (lake !== undefined) this.shelterLake = lake;
    this.lastBathyArgs = { df, geo, waterLevelM, bounds };
    const m = df.manifest;
    const b = bounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    const rows = b.r1 - b.r0 + 1;
    const cols = b.c1 - b.c0 + 1;
    const pixels = new Uint8Array(cols * rows * 4);
    for (let ir = 0; ir < rows; ir++) {
      const r = b.r0 + ir;
      const lat = m.ulLat - r * m.dLat;
      for (let ic = 0; ic < cols; ic++) {
        const c = b.c0 + ic;
        const vis = df.sampleCellForVisual(r, c, waterLevelM);
        const depth = vis.anyWater ? vis.maxWaterDepth : 0;
        const enc = Math.round(Math.min(Math.max(depth / DEPTH_ENCODING_MAX_M, 0), 1) * 255);
        const lon = m.ulLon + c * m.dLon;
        const shelterScale = computeWaveShelterScale(
          this.shelterLake,
          lat,
          lon,
          this.openHsM,
          this.weatherSeed,
        );
        const encShelter = Math.round(Math.min(Math.max(shelterScale, 0), 1) * 255);
        const idx = (ir * cols + ic) * 4;
        pixels[idx] = enc;
        pixels[idx + 1] = !vis.anyWater && vis.elev !== null && vis.elev - waterLevelM > 0.55 ? 255 : 0;
        pixels[idx + 2] = encShelter;
        pixels[idx + 3] = 255;
      }
    }
    smoothWaterDepthPixels(pixels, cols, rows);
    this.bathyTex.dispose();
    this.bathyTex = new THREE.DataTexture(pixels, cols, rows, THREE.RGBAFormat);
    this.bathyTex.magFilter = THREE.LinearFilter;
    this.bathyTex.minFilter = THREE.LinearFilter;
    this.bathyTex.wrapS = THREE.ClampToEdgeWrapping;
    this.bathyTex.wrapT = THREE.ClampToEdgeWrapping;
    this.bathyTex.needsUpdate = true;

    const [westE, northN] = geo.toLocal({ lat: m.ulLat - b.r0 * m.dLat, lon: m.ulLon + b.c0 * m.dLon });
    const [eastE, southN] = geo.toLocal({
      lat: m.ulLat - b.r1 * m.dLat,
      lon: m.ulLon + b.c1 * m.dLon,
    });
    const xMin = westE;
    const zMin = -northN;
    const invW = 1 / Math.max(eastE - westE, 1);
    const invD = 1 / Math.max(-southN - zMin, 1);

    this.uniforms['uBathyTex']!.value = this.bathyTex;
    (this.uniforms['uBathyBounds']!.value as THREE.Vector4).set(xMin, zMin, invW, invD);
    this.uniforms['uHasBathy']!.value = 1;
  }

  update(time: number, camera: THREE.Camera): void {
    this.uniforms['uTime']!.value = time;
    // Snap to 25 m grid so dense center tracks camera while world-space waves never swim.
    const step = 25;
    this.mesh.position.set(
      Math.round(camera.position.x / step) * step,
      0,
      Math.round(camera.position.z / step) * step,
    );
  }

  setAtmosphere(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    nightFactor: number,
  ): void {
    (this.uniforms['uSunDir']!.value as THREE.Vector3).copy(sunDir);
    (this.uniforms['uSunColor']!.value as THREE.Color).copy(sunColor);
    (this.uniforms['uFogColor']!.value as THREE.Color).copy(fogColor);
    this.uniforms['uFogDensity']!.value = fogDensity;
    this.uniforms['uNightFactor']!.value = nightFactor;
    this.uniforms['uSpecGain']!.value = 6.0 - 3.8 * nightFactor;
    this.uniforms['uSpecPower']!.value = 350.0 - 130.0 * nightFactor;
    this.uniforms['uFoamGain']!.value = 1.0 - 0.62 * nightFactor;
    (this.uniforms['uDeep']!.value as THREE.Color).set('#0d2d3b').lerp(new THREE.Color('#040d16'), nightFactor);
    (this.uniforms['uMidShoal']!.value as THREE.Color).set('#194a52').lerp(new THREE.Color('#071822'), nightFactor);
    (this.uniforms['uNearShore']!.value as THREE.Color).set('#2f5c4e').lerp(new THREE.Color('#0d2022'), nightFactor);
    (this.uniforms['uHorizon']!.value as THREE.Color).copy(fogColor);
    (this.uniforms['uZenith']!.value as THREE.Color).set('#4f7fa8').lerp(new THREE.Color('#07111e'), nightFactor);
  }

  setSpotlights(count: number, positions: readonly THREE.Vector3[], dirs: readonly THREE.Vector3[]): void {
    const c = Math.min(3, count);
    this.uniforms['uSpotCount']!.value = c;
    const posArr = this.uniforms['uSpotPos']!.value as THREE.Vector3[];
    const dirArr = this.uniforms['uSpotDir']!.value as THREE.Vector3[];
    for (let i = 0; i < c; i++) {
      posArr[i]!.copy(positions[i]!);
      dirArr[i]!.copy(dirs[i]!);
    }
  }

  setGrid(on: boolean): void {
    this.uniforms['uGrid']!.value = on ? 1 : 0;
  }

  setPoolSplit(
    config: {
      mode?: 1 | 2 | 3;
      origin?: [number, number];
      axisE?: number;
      axisN?: number;
      upperElevM?: number;
      poeCutout?: [number, number, number, number];
      macCutout?: [number, number, number, number];
      wellandSteps?: readonly {
        originEast: number;
        originNorth: number;
        axisE: number;
        axisN: number;
        deltaM: number;
      }[];
      wellandCutouts?: readonly {
        originEast: number;
        originNorth: number;
        axisE: number;
        axisN: number;
        hs: number;
        tCenterM: number;
        hw: number;
      }[];
    } | null,
  ): void {
    if (!config) {
      this.uniforms['uPoolSplitActive']!.value = 0;
      return;
    }
    this.uniforms['uPoolSplitActive']!.value = config.mode ?? 1;
    if (config.mode === 3) {
      const steps = config.wellandSteps ?? [];
      const cuts = config.wellandCutouts ?? [];
      this.uniforms['uWellandStepCount']!.value = Math.min(steps.length, 8);
      const stepPos = this.uniforms['uWellandStepPos']!.value as THREE.Vector4[];
      const stepDelta = this.uniforms['uWellandStepDelta']!.value as number[];
      for (let i = 0; i < Math.min(steps.length, 8); i++) {
        const s = steps[i]!;
        stepPos[i]!.set(s.originEast, s.originNorth, s.axisE, s.axisN);
        stepDelta[i] = s.deltaM;
      }
      this.uniforms['uWellandCutoutCount']!.value = Math.min(cuts.length, 11);
      const cutPos = this.uniforms['uWellandCutoutPos']!.value as THREE.Vector4[];
      const cutSize = this.uniforms['uWellandCutoutSize']!.value as THREE.Vector4[];
      for (let i = 0; i < Math.min(cuts.length, 11); i++) {
        const c = cuts[i]!;
        cutPos[i]!.set(c.originEast, c.originNorth, c.axisE, c.axisN);
        cutSize[i]!.set(c.hs, c.tCenterM, c.hw, 0);
      }
      return;
    }
    (this.uniforms['uPoolOrigin']!.value as THREE.Vector2).set(config.origin?.[0] ?? 0, config.origin?.[1] ?? 0);
    (this.uniforms['uPoolAxis']!.value as THREE.Vector4).set(
      config.axisE ?? 1,
      config.axisN ?? 0,
      config.upperElevM ?? 0,
      0,
    );
    (this.uniforms['uPoeCutout']!.value as THREE.Vector4).set(...(config.poeCutout ?? [0, 0, 0, 0]));
    (this.uniforms['uMacCutout']!.value as THREE.Vector4).set(...(config.macCutout ?? [0, 0, 0, 0]));
  }
}
