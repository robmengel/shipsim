// GPU ocean surface with 16-component Gerstner/Airy waves matching sim/environment/Waves.ts,
// radially-warped high-density grid (1.2 m center cells, 40 km horizon), WakeField FBO sampling
// for curved persistent interactive boat wakes, wind-aligned multi-scale ripples, open-water /
// shoreline / wave-wake breaking with lacy cellular foam, SSS, turquoise aerated bubble glow,
// shoreline attenuation, bathymetry shoal tint, inland discard, and logarithmic depth compatibility.

import * as THREE from 'three';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { N_WAVE_COMPONENTS, type WaveComponent } from '@shipsim/sim-core/sim/environment/Waves';
import { computeWaveShelterScale } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { isInBelleIsleLagoonWaterPadded } from '../landmarks/BelleIsleVisuals';
import { WakeField } from './WakeField';

const DEPTH_ENCODING_MAX_M = 12;

const vert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
#define MAX_WAVES 16
uniform float uTime;
uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES]; // (dirEast, dirNorth, amp, k)
uniform vec4 uWaveB[MAX_WAVES]; // (omega, phase, steepness, unused)
uniform sampler2D uWakeTex;
uniform vec4 uWakeBounds; // (xMin, zMin, invW, invD)
uniform float uWakeFloatMode;
uniform float uHasWake;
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
varying vec2 vUndispEnu;
varying float vEta;
varying float vWakeEta;
varying float vFold;
varying float vBathyDepth;

float decodeWakeEta(vec4 w) {
  return uWakeFloatMode > 0.5 ? w.r : (w.r - w.g) * 2.5;
}

void main() {
  vec4 baseWp = modelMatrix * vec4(position, 1.0);

  float bedAtten = 1.0;
  float shoreAtten = 1.0;
  float depthM = 12.0;
  if (uHasBathy > 0.5) {
    vec2 buv = (baseWp.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      depthM = bathy.r * 12.0;
      bedAtten = smoothstep(0.3, 2.2, depthM) * (1.0 - bathy.g);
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
  float fold = 0.0;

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
      fold += q * wa.w * a * s;
    }
  }

  float wakeEta = 0.0;
  if (uHasWake > 0.5 && bedAtten * distAtten > 0.001) {
    vec2 wuv = (baseWp.xz - uWakeBounds.xy) * uWakeBounds.zw;
    if (wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0) {
      float edge = smoothstep(0.0, 0.06, wuv.x) * (1.0 - smoothstep(0.94, 1.0, wuv.x)) *
                   smoothstep(0.0, 0.06, wuv.y) * (1.0 - smoothstep(0.94, 1.0, wuv.y));
      wakeEta = decodeWakeEta(texture2D(uWakeTex, wuv)) * edge * bedAtten * distAtten;
      disp.y += wakeEta;
    }
  }

  vec4 wp = baseWp + vec4(disp, 0.0);
  vWorld = wp.xyz;
  vUndispEnu = enu;
  vEta = disp.y - wakeEta;
  vWakeEta = wakeEta;
  vFold = clamp(fold, 0.0, 1.2);
  vBathyDepth = depthM;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const frag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
#define MAX_WAVES 16
uniform float uTime;
uniform int uWaveCount;
uniform float uHs;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];
uniform vec2 uWaveDir;
uniform float uWindDrive;
uniform sampler2D uWakeTex;
uniform vec4 uWakeBounds;
uniform float uWakeRes;
uniform float uWakeFloatMode;
uniform float uHasWake;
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
varying vec2 vUndispEnu;
varying float vEta;
varying float vWakeEta;
varying float vFold;
varying float vBathyDepth;

float decodeWakeEta(vec4 w) {
  return uWakeFloatMode > 0.5 ? w.r : (w.r - w.g) * 2.5;
}

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 i0 = mod(i, 256.0);
  vec2 i1 = mod(i + 1.0, 256.0);
  return mix(
    mix(hash21(vec2(i0.x, i0.y)), hash21(vec2(i1.x, i0.y)), u.x),
    mix(hash21(vec2(i0.x, i1.y)), hash21(vec2(i1.x, i1.y)), u.x),
    u.y
  );
}

// 2-tier wind-aligned detail wave stack: 6 directional wind-chop trochoidal wavelets + 4 sub-meter cat's-paw ripples.
vec2 windDetailSlope(vec2 enu, float t, float fw, float dist, float localHs) {
  vec2 sl = vec2(0.0);
  vec2 baseDir = uWaveDir;
  vec2 perpDir = vec2(-baseDir.y, baseDir.x);
  float chopScale = clamp(0.22 + 0.78 * (uWindDrive * (0.45 + 0.55 * clamp(localHs / max(uHs, 0.15), 0.0, 1.0))), 0.18, 1.0);

  // Stronger multi-scale domain warp breaks parallel corduroy interference into messy Great Lakes chop.
  vec2 warp = 2.9 * vec2(
    (vnoise(enu * 0.075 + vec2(t * 0.14, 1.3)) - 0.5) * 1.4 + 0.45 * sin(fract(enu.y * 0.0334) * 6.2831853 + t * 0.35),
    (vnoise(enu * 0.075 + vec2(4.7, -t * 0.12)) - 0.5) * 1.4 + 0.45 * cos(fract(enu.x * 0.0302) * 6.2831853 - t * 0.31)
  );
  vec2 wp = enu + warp;

  // Tier 1: directional wind-chop wavelets (lambda = 6.5 m .. 1.2 m) with wide natural spread.
  const float LAMBDA_1[6] = float[6](6.5, 4.7, 3.4, 2.5, 1.8, 1.2);
  const float ANG_1[6] = float[6](-0.78, 0.56, -0.26, 0.82, -0.49, 0.24);
  for (int i = 0; i < 6; i++) {
    float lam = LAMBDA_1[i];
    float k = 6.2831853 / lam;
    float nyq = 1.0 - smoothstep(0.55, 2.0, k * fw);
    if (nyq < 0.01) continue;
    float ang = ANG_1[i];
    vec2 d = baseDir * cos(ang) + perpDir * sin(ang);
    float w = sqrt(9.80665 * k);
    float ph = fract(dot(d, wp) / lam - (w / 6.2831853) * t) * 6.2831853 + float(i) * 1.93;
    float patchMod = 0.65 + 0.55 * vnoise(enu * (0.04 + 0.012 * float(i)) - baseDir * (t * 0.35));
    float amp = (0.028 * (lam / 6.5)) * chopScale * patchMod;
    // Slight trochoidal crest sharpening.
    float cs = cos(ph);
    float steep = 1.0 + 0.48 * sin(ph);
    sl += d * (amp * k * cs * steep * nyq);
  }

  // Tier 2: close-range sub-meter micro-ripples modulated by drifting wind-gust patches (within 260 m).
  float microDist = 1.0 - smoothstep(80.0, 260.0, dist);
  if (microDist > 0.01) {
    float gust = 0.45 + 0.55 * vnoise(enu * 0.052 - baseDir * (t * 0.85));
    const float LAMBDA_2[4] = float[4](0.85, 0.56, 0.36, 0.21);
    const float ANG_2[4] = float[4](0.64, -0.58, 0.32, -0.76);
    for (int i = 0; i < 4; i++) {
      float lam = LAMBDA_2[i];
      float k = 6.2831853 / lam;
      float nyq = 1.0 - smoothstep(0.5, 1.85, k * fw);
      if (nyq < 0.01) continue;
      float ang = ANG_2[i];
      vec2 d = baseDir * cos(ang) + perpDir * sin(ang);
      float w = sqrt(9.80665 * k);
      float ph = fract(dot(d, enu + warp * 0.35) / lam - (w / 6.2831853) * t) * 6.2831853 + float(i) * 2.71;
      float amp = (0.016 * (lam / 0.85)) * gust * (0.55 + 0.45 * chopScale);
      sl += d * (amp * k * cos(ph) * nyq * microDist);
    }
  }
  return sl;
}

// Organic cellular/lacy foam texture (seamless float32-safe domain-warped ridged multi-octave noise).
float foamLace(vec2 enu, vec2 driftDir, float t, float fw) {
  vec2 p = mod(enu * 0.25, 256.0) - driftDir * (t * 0.25);
  vec2 warp = vec2(
    vnoise(p * 0.5 + vec2(3.1, 1.7)),
    vnoise(p * 0.5 + vec2(8.3, 4.2))
  );
  vec2 q = p + 1.05 * (warp - 0.5);

  float f1 = 1.0 - smoothstep(0.25, 1.2, fw * 0.32);
  float f2 = 1.0 - smoothstep(0.25, 1.2, fw * 0.74);
  float f3 = 1.0 - smoothstep(0.25, 1.2, fw * 1.5);

  float n1 = mix(0.60, 1.0 - abs(vnoise(q * 1.0) * 2.0 - 1.0), f1);
  float n2 = mix(0.55, 1.0 - abs(vnoise(q * 2.5 + vec2(t * 0.09, -t * 0.07)) * 2.0 - 1.0), f2);
  float n3 = mix(0.55, vnoise(q * 6.0 - driftDir * (t * 0.18)), f3);

  float web = pow(clamp(n1, 0.0, 1.0), 1.65) * 0.52 + pow(clamp(n2, 0.0, 1.0), 1.3) * 0.32 + n3 * 0.16;
  return clamp(smoothstep(0.26, 0.86, web), 0.0, 1.0);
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
  float depthM = vBathyDepth;
  if (uHasBathy > 0.5) {
    vec2 buv = (vWorld.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      if (bathy.g > 0.95) discard;
      depthM = bathy.r * 12.0;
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
  vec2 enu = vUndispEnu;
  float waveDistFade = 1.0 - smoothstep(1600.0, 3800.0, dist);
  float localHs = uHs * shelterB;

  // Open-water 16-component JONSWAP wave slope with Gerstner crest sharpening.
  vec2 waveSl = vec2(0.0);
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
    waveSl *= 1.0 / max(1.0 - vFold * 0.55, 0.42);
  }

  // Sample persistent curved WakeField FBO with 4-tap central-difference normals.
  vec2 slWake = vec2(0.0);
  float wakeSlick = 0.0;
  float wakeFoam = 0.0;
  float wakeBreak = 0.0;
  float wakeEtaSample = vWakeEta;
  if (uHasWake > 0.5 && bedAtten * waveDistFade > 0.001) {
    vec2 wuv = (vec2(enu.x, -enu.y) - uWakeBounds.xy) * uWakeBounds.zw;
    if (wuv.x > 0.0 && wuv.x < 1.0 && wuv.y > 0.0 && wuv.y < 1.0) {
      float edge = smoothstep(0.0, 0.06, wuv.x) * (1.0 - smoothstep(0.94, 1.0, wuv.x)) *
                   smoothstep(0.0, 0.06, wuv.y) * (1.0 - smoothstep(0.94, 1.0, wuv.y));
      vec4 wc = texture2D(uWakeTex, wuv);
      wakeEtaSample = decodeWakeEta(wc) * edge * bedAtten * waveDistFade;
      wakeSlick = (uWakeFloatMode > 0.5 ? wc.g : wc.a) * edge;
      wakeFoam = clamp(wc.b * edge, 0.0, 1.0);
      wakeBreak = clamp((uWakeFloatMode > 0.5 ? wc.a : wc.b * 0.8) * edge, 0.0, 1.0);

      float du = 1.0 / uWakeRes;
      float texelM = 1.0 / (uWakeBounds.z * uWakeRes);
      float hR = decodeWakeEta(texture2D(uWakeTex, wuv + vec2(du, 0.0)));
      float hL = decodeWakeEta(texture2D(uWakeTex, wuv - vec2(du, 0.0)));
      // +v in uWakeTex is +Z = -north, so dEta/dNorth = (hU - hD) / (2 * texelM).
      float hD = decodeWakeEta(texture2D(uWakeTex, wuv + vec2(0.0, du)));
      float hU = decodeWakeEta(texture2D(uWakeTex, wuv - vec2(0.0, du)));
      float inv2t = 0.5 / max(texelM, 0.1);
      slWake = vec2((hR - hL) * inv2t, (hU - hD) * inv2t) * edge * bedAtten * waveDistFade;
      // Soft-limit steep wake slopes so glossy specular never clips into white metal bands.
      slWake /= (1.0 + length(slWake) * 1.4);
    }
  }

  float rippleFade = (1.0 - smoothstep(220.0, 2200.0, dist)) * (0.4 + 0.6 * shoreAtten);
  vec2 ripSl = windDetailSlope(enu, uTime, fw, dist, localHs) * rippleFade;
  // Turbulent wake scars flatten short capillary ripples just like real propeller slicks.
  ripSl *= (1.0 - 0.72 * clamp(wakeSlick, 0.0, 1.0));
  vec2 totalSl = waveSl + slWake + ripSl;

  // In Three world space: east = +x, north = -z => d(eta)/dx = sl.x, d(eta)/dz = -sl.y.
  vec3 N = normalize(vec3(-totalSl.x, 1.0, totalSl.y));
  vec3 R = reflect(-V, N);
  float ry = clamp(R.y, 0.0, 1.0);
  vec3 skyCol = mix(uHorizon, uZenith, pow(ry, 0.6));

  float cosT = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);

  vec3 waterCol = mix(waterDeep, skyCol, fres);

  // Subsurface emerald-teal scatter through thin sunlit wave crests.
  float sssDot = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 3.0);
  float sss = clamp(max(0.0, vEta) * 0.55 + max(0.0, vFold) * 0.65, 0.0, 1.0) *
              (0.28 + 0.72 * sssDot) * (1.0 - uNightFactor * 0.85) * shoreAtten * waveDistFade;
  waterCol += vec3(0.04, 0.22, 0.21) * uSunColor * sss * 0.65;

  // Procedural lacy cellular foam used across all breaking regimes.
  float lace = foamLace(enu, uWaveDir, uTime, fw);
  float wakeFoamDistFade = 1.0 - smoothstep(1400.0, 3400.0, dist);

  // 1. Open-water crest breaking + downwind trailing spume lace (starts at localHs > 0.45 m).
  float crestFoam = 0.0;
  if (localHs > 0.45 && shoreAtten * waveDistFade > 0.001) {
    float crestDrive = smoothstep(0.24 * localHs, 0.62 * localHs, vEta);
    float foldDrive = smoothstep(0.18, 0.58, vFold);
    float steepDrive = smoothstep(0.18, 0.48, length(waveSl));
    float breakAmt = clamp(max(crestDrive * 0.72, foldDrive * 0.9) * 0.58 + steepDrive * 0.62, 0.0, 1.0) *
                     smoothstep(0.45, 2.2, localHs);
    float spumeLace = foamLace(enu - uWaveDir * 3.5, uWaveDir, uTime * 0.65, fw);
    float spume = smoothstep(0.18 * localHs, 0.45 * localHs, vEta) * smoothstep(1.0, 3.0, localHs) * spumeLace * 0.34;
    crestFoam = max(breakAmt * (0.48 + 0.72 * lace), spume) * shoreAtten * waveDistFade;
  }

  // 2. Shoreline & shoal surf breaking + calm shoreline lap edge.
  float shoreFoam = 0.0;
  if (uHasBathy > 0.5 && depthM < 4.2 && depthM > 0.04) {
    float surfOuter = clamp(localHs * 2.4, 0.9, 3.8);
    float shoalBand = smoothstep(surfOuter, 0.32, depthM) * smoothstep(0.08, 0.3, depthM);
    float surfWave = 0.5 + 0.5 * sin(depthM * 5.2 + uTime * 2.1 + vnoise(enu * 0.06) * 2.4);
    float surf = shoalBand * smoothstep(0.18, 0.75, localHs) * (0.35 + 0.65 * pow(surfWave, 2.2)) * (0.4 + 0.8 * lace);
    float lap = (1.0 - smoothstep(0.12, 0.85, depthM)) * smoothstep(0.04, 0.16, depthM) *
                (0.18 + 0.25 * clamp(localHs, 0.0, 1.0)) * (0.45 + 0.55 * lace);
    shoreFoam = clamp(max(surf * 0.88, lap), 0.0, 0.92) * waveDistFade;
  }

  // 3. Wake foam, wave-wake / wake-wake constructive breaking, and wake-on-shore breaking.
  float combinedSlope = length(waveSl + slWake);
  float wakeSurfaceFoam = smoothstep(0.08, 0.92, wakeFoam * (0.35 + 0.95 * lace)) * bedAtten * wakeFoamDistFade;
  float interactBreak =
    smoothstep(0.32, 0.78, wakeBreak * 0.85 + max(0.0, combinedSlope - 0.24) * 1.5 * smoothstep(0.06, 0.2, length(waveSl))) *
    clamp(wakeFoam * 1.2 + abs(wakeEtaSample) * 1.8, 0.0, 1.0) * (0.42 + 0.82 * lace) * bedAtten * wakeFoamDistFade;
  float wakeShoal = uHasBathy > 0.5 ? (1.0 - smoothstep(0.6, 2.8, depthM)) * smoothstep(0.08, 0.28, depthM) : 0.0;
  float wakeShoreBreak = clamp(abs(wakeEtaSample) * 2.6 * wakeShoal * (0.55 + 0.65 * lace), 0.0, 0.9) * waveDistFade;

  float totalFoam = clamp(max(max(crestFoam, shoreFoam), max(wakeSurfaceFoam, max(interactBreak, wakeShoreBreak))), 0.0, 1.0);

  // 4. Turquoise aerated subsurface bubble cloud under wake slicks & low-density foam.
  float bubbleCloud = clamp(wakeSlick * 0.78 + smoothstep(0.04, 0.36, totalFoam) * 0.42, 0.0, 1.0) *
                      (1.0 - smoothstep(0.55, 0.95, totalFoam));
  vec3 bubbleCol = mix(vec3(0.08, 0.33, 0.35), vec3(0.28, 0.58, 0.59), bubbleCloud) * (1.0 - 0.58 * uNightFactor);
  waterCol = mix(waterCol, bubbleCol, bubbleCloud * 0.5 * bedAtten * wakeFoamDistFade);

  // Dual-lobe Fresnel-weighted sun specular (sharp mirror glint + broad soft shimmer) suppressed under matte foam.
  float foamAlpha = clamp(totalFoam * 0.88, 0.0, 0.92);
  float rDotL = max(dot(R, uSunDir), 0.0);
  float specSharp = min(pow(rDotL, uSpecPower) * uSpecGain, 2.0);
  float specBroad = min(pow(rDotL, max(uSpecPower * 0.16, 22.0)) * (uSpecGain * 0.025), 0.32);
  float specFres = 0.08 + 0.92 * fres;
  waterCol += uSunColor * (specSharp + specBroad) * specFres * (1.0 - foamAlpha * 0.85);

  // Physically lit matte surface foam (direct sun diffuse + sky ambient).
  float sunDiff = max(dot(N, uSunDir), 0.0);
  vec3 foamBase = mix(vec3(0.76, 0.85, 0.88), vec3(0.95, 0.97, 0.99), smoothstep(0.2, 0.85, totalFoam));
  vec3 foamAmbient = mix(uHorizon, uZenith, 0.35) * (0.48 - 0.2 * uNightFactor);
  vec3 foamSun = uSunColor * sunDiff * (0.58 - 0.35 * uNightFactor);
  vec3 foamLit = foamBase * (foamAmbient + foamSun) * (0.55 + 0.45 * uFoamGain);
  vec3 col = mix(waterCol, foamLit, foamAlpha);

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
      float wakeBoost = 1.0 + totalFoam * 2.2;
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

function buildWarpedOceanGeometry(segs = 260): THREE.BufferGeometry {
  const n = segs + 1;
  const positions = new Float32Array(n * n * 3);
  // 1.23 m cells at center (segs = 260), reaching exactly 40 km to horizon.
  const warp = (t: number) => {
    const a = Math.abs(t);
    return Math.sign(t) * (160 * a + 1540 * a * a + 38300 * a * a * a * a);
  };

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
  readonly wakeField: WakeField;
  private readonly isCoarse: boolean;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private bathyTex: THREE.DataTexture;
  private readonly waveA: THREE.Vector4[];
  private readonly waveB: THREE.Vector4[];
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpFocus = new THREE.Vector3();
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
    const isCoarse = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    this.isCoarse = isCoarse;
    this.wakeField = new WakeField(isCoarse);

    this.bathyTex = new THREE.DataTexture(new Uint8Array([255, 0, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.bathyTex.needsUpdate = true;

    this.waveA = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());
    this.waveB = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());

    this.uniforms = {
      uTime: { value: 0 },
      uWaveCount: { value: 0 },
      uHs: { value: 0 },
      uWaveA: { value: this.waveA },
      uWaveB: { value: this.waveB },
      uWaveDir: { value: new THREE.Vector2(0.707, 0.707) },
      uWindDrive: { value: 0.45 },
      uWakeTex: { value: this.wakeField.target.texture },
      uWakeBounds: { value: this.wakeField.bounds },
      uWakeRes: { value: this.wakeField.resolution },
      uWakeFloatMode: { value: 1 },
      uHasWake: { value: 0 },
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

    const geo = buildWarpedOceanGeometry(isCoarse ? 160 : 260);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  setWakeSources(sources: readonly VesselWakeSource[], simTime?: number): void {
    this.wakeField.updateSources(sources, simTime ?? (this.uniforms['uTime']!.value as number));
  }

  renderWakeField(renderer: THREE.WebGLRenderer, simTime: number, camera: THREE.Camera, focusPos?: THREE.Vector3): void {
    const has = this.wakeField.hasContent;
    this.uniforms['uHasWake']!.value = has ? 1 : 0;
    if (!has) return;
    this.wakeField.render(renderer, simTime, this.openHsM, camera, focusPos);
    this.uniforms['uWakeFloatMode']!.value = this.wakeField.floatMode ? 1 : 0;
  }

  clearBathymetryCache(): void {
    this.lastBathyArgs = null;
    this.wakeField.clear();
    this.uniforms['uHasWake']!.value = 0;
  }

  setWaveComponents(components: readonly WaveComponent[], hsM: number, seed?: number, lake?: LakeId): void {
    const count = Math.min(components.length, N_WAVE_COMPONENTS);
    this.uniforms['uWaveCount']!.value = count;
    this.uniforms['uHs']!.value = hsM;
    let sumE = 0;
    let sumN = 0;
    for (let i = 0; i < count; i++) {
      const c = components[i]!;
      this.waveA[i]!.set(c.dirEast, c.dirNorth, c.amp, c.k);
      this.waveB[i]!.set(c.omega, c.phase, c.steepness, 0);
      sumE += c.dirEast * c.amp;
      sumN += c.dirNorth * c.amp;
    }
    const len = Math.hypot(sumE, sumN);
    if (len > 1e-4) {
      (this.uniforms['uWaveDir']!.value as THREE.Vector2).set(sumE / len, sumN / len);
    }
    this.uniforms['uWindDrive']!.value = Math.min(1, Math.max(0.08, hsM / 2.8));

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
    const stride = this.isCoarse && rows * cols > 160_000 ? 2 : 1;
    const texRows = Math.max(2, Math.ceil(rows / stride));
    const texCols = Math.max(2, Math.ceil(cols / stride));
    const pixels = new Uint8Array(texCols * texRows * 4);
    for (let ir = 0; ir < texRows; ir++) {
      const r = Math.min(b.r1, b.r0 + ir * stride);
      const lat = m.ulLat - r * m.dLat;
      for (let ic = 0; ic < texCols; ic++) {
        const c = Math.min(b.c1, b.c0 + ic * stride);
        const vis = df.sampleCellForVisual(r, c, waterLevelM);
        const lon = m.ulLon + c * m.dLon;
        const inBelleLagoon = this.shelterLake === 'stclair' && isInBelleIsleLagoonWaterPadded(lat, lon);
        const depth = inBelleLagoon
          ? Math.max(1.8, vis.anyWater ? vis.maxWaterDepth : 0)
          : vis.anyWater
            ? vis.maxWaterDepth
            : 0;
        const enc = Math.round(Math.min(Math.max(depth / DEPTH_ENCODING_MAX_M, 0), 1) * 255);
        const shelterScale = computeWaveShelterScale(
          this.shelterLake,
          lat,
          lon,
          this.openHsM,
          this.weatherSeed,
        );
        const rawShelter = Math.round(Math.min(Math.max(shelterScale, 0), 1) * 255);
        const idx = (ir * texCols + ic) * 4;
        pixels[idx] = enc;
        pixels[idx + 1] = inBelleLagoon
          ? 0
          : !vis.anyWater && vis.elev !== null && vis.elev - waterLevelM > 0.55
            ? 255
            : 0;
        pixels[idx + 2] = inBelleLagoon ? Math.min(rawShelter, 26) : rawShelter;
        pixels[idx + 3] = 255;
      }
    }
    smoothWaterDepthPixels(pixels, texCols, texRows);
    this.bathyTex.dispose();
    this.bathyTex = new THREE.DataTexture(pixels, texCols, texRows, THREE.RGBAFormat);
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

  update(time: number, camera: THREE.Camera, focusPos?: THREE.Vector3): void {
    this.uniforms['uTime']!.value = time;
    let fx = camera.position.x;
    let fz = camera.position.z;
    if (focusPos) {
      let dx = focusPos.x - camera.position.x;
      let dz = focusPos.z - camera.position.z;
      const d = Math.hypot(dx, dz);
      if (d > 240) {
        const s = 240 / d;
        dx *= s;
        dz *= s;
      }
      fx = camera.position.x + dx;
      fz = camera.position.z + dz;
    } else {
      camera.getWorldDirection(this.tmpDir);
      if (this.tmpDir.y < -0.05) {
        const t = Math.min(220, -camera.position.y / this.tmpDir.y);
        if (t > 0) {
          fx = camera.position.x + this.tmpDir.x * t;
          fz = camera.position.z + this.tmpDir.z * t;
        }
      }
      this.tmpFocus.set(fx - camera.position.x, 0, fz - camera.position.z);
      if (this.tmpFocus.length() > 220) {
        this.tmpFocus.setLength(220);
        fx = camera.position.x + this.tmpFocus.x;
        fz = camera.position.z + this.tmpFocus.z;
      }
    }
    // Snap to 4 m grid so dense 1.2 m center tracks the vessel/camera without vertex swimming.
    const step = 4;
    this.mesh.position.set(Math.round(fx / step) * step, 0, Math.round(fz / step) * step);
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
