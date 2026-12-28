// Shared GPU GLSL and CPU botanical biome helpers so procedural ground shaders
// and 3D instanced grass tufts share identical world-space grass/reed patches.

export type GrassTuftMode = 'meadow' | 'lawn' | 'wetland' | 'forest' | 'dune' | 'weed';

/**
 * Precision-safe sin-free hashing, rotated FBM, multi-scale Great Lakes grass
 * evaluation (chromatic patches, thatch/clover clumps, anisotropic micro-blade
 * normal relief), and grazing-angle botanical velvet sheen.
 */
export const GLSL_GRASS_BIOME_PARS = /* glsl */ `
float gbHash12(vec2 p) {
  p = mod(p, 4096.0);
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float gbNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(gbHash12(i), gbHash12(i + vec2(1.0, 0.0)), u.x),
    mix(gbHash12(i + vec2(0.0, 1.0)), gbHash12(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float gbRotFbm(vec2 p) {
  const mat2 R = mat2(0.80, -0.60, 0.60, 0.80);
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * gbNoise(p);
    p = R * p * 2.03 + vec2(13.7, -9.1);
    a *= 0.5;
  }
  return v;
}

float gbBladeField(vec2 wp, float detailFade, float bladeFade) {
  float clump = gbNoise(wp * 0.12) * 0.55 + gbNoise(wp * 0.34 + vec2(7.3, -4.1)) * 0.45;
  vec2 bCoord = vec2(wp.x * 2.4 + wp.y * 0.65, wp.y * 1.45 - wp.x * 0.45);
  float blade = gbNoise(bCoord) * 0.6 + gbNoise(bCoord * 2.3 + vec2(3.1, 11.4)) * 0.4;
  return mix(0.5, clump, detailFade) * 0.48 + mix(0.5, blade, bladeFade) * 0.52;
}

vec3 gbEvaluateGrass(
  vec2 wp,
  vec3 baseCol,
  float detailFade,
  float bladeFade,
  float strength,
  out vec2 slopeXZ,
  out float roughDelta,
  out float dryness
) {
  vec2 warp = vec2(gbNoise(wp * 0.0045 + vec2(1.9, 6.2)), gbNoise(wp * 0.0045 + vec2(8.3, -2.7))) - 0.5;
  float macro = gbRotFbm((wp + warp * 42.0) * 0.011);
  float meso = gbNoise(wp * 0.09 + vec2(4.2, -3.5));
  float fine = gbNoise(wp * 0.32 + vec2(-6.1, 9.4));

  dryness = smoothstep(0.32, 0.80, macro * 0.78 + meso * 0.22);

  // Chromatic Great Lakes palette: lush fescue/clover -> coastal meadow -> sun-cured olive-gold.
  vec3 colLush = vec3(0.21, 0.38, 0.17);
  vec3 colMeadow = vec3(0.31, 0.45, 0.23);
  vec3 colGolden = vec3(0.49, 0.49, 0.25);
  vec3 colThatch = vec3(0.39, 0.33, 0.24);

  vec3 biomeCol = macro < 0.5
    ? mix(colLush, colMeadow, macro * 2.0)
    : mix(colMeadow, colGolden, (macro - 0.5) * 2.0);

  // Shift vertex/material base color toward the world-space biome without washing out its class identity.
  vec3 target = mix(baseCol, biomeCol * (0.76 + 0.56 * dot(baseCol, vec3(0.299, 0.587, 0.114))), clamp(strength * 0.62, 0.0, 0.78));

  // Meso tuft clumps and subtle warm soil/thatch pockets where turf thins.
  float clumpMask = meso * 0.62 + fine * 0.38;
  float thatchAmt = smoothstep(0.34, 0.14, clumpMask) * (0.28 + 0.42 * dryness) * detailFade * strength;
  target = mix(target, colThatch, thatchAmt);
  float tuftLift = 1.0 + (clumpMask - 0.5) * (0.14 + 0.12 * detailFade) * strength;

  // Micro fibrous wind-streaked blades at close range.
  vec2 bCoord = vec2(wp.x * 2.4 + wp.y * 0.65, wp.y * 1.45 - wp.x * 0.45);
  float blade = gbNoise(bCoord) * 0.62 + gbNoise(bCoord * 2.35 + vec2(3.1, 11.4)) * 0.38;
  float bladeTone = 1.0 + (blade - 0.5) * 0.22 * bladeFade * strength;
  target *= tuftLift * bladeTone;

  // Central-difference world-XZ height gradient for directional sun micro-normals.
  if (detailFade > 0.01) {
    float eps = bladeFade > 0.05 ? 0.26 : 1.15;
    float hx = gbBladeField(wp + vec2(eps, 0.0), detailFade, bladeFade) - gbBladeField(wp - vec2(eps, 0.0), detailFade, bladeFade);
    float hz = gbBladeField(wp + vec2(0.0, eps), detailFade, bladeFade) - gbBladeField(wp - vec2(0.0, eps), detailFade, bladeFade);
    float normGain = (0.20 * bladeFade + 0.07 * detailFade) * strength;
    slopeXZ = vec2(hx, hz) * (normGain / max(eps, 0.1));
  } else {
    slopeXZ = vec2(0.0);
  }

  roughDelta = mix(-0.06, 0.05, dryness * 0.65 + thatchAmt) * strength;
  return target;
}

vec3 gbBotanicalSheen(vec3 viewNormal, vec3 viewPos, float dryness, float strength) {
  vec3 sheenTint = mix(vec3(0.34, 0.50, 0.19), vec3(0.52, 0.48, 0.24), dryness);
  float ndv = clamp(dot(normalize(viewNormal), normalize(viewPos)), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 2.6);
  return sheenTint * (0.14 * fres * strength);
}
`;

function fract(x: number): number {
  return x - Math.floor(x);
}

function modPos(x: number, m: number): number {
  return ((x % m) + m) % m;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function gbHash12Cpu(x: number, y: number): number {
  const px = modPos(x, 4096.0);
  const py = modPos(y, 4096.0);
  let p3x = fract(px * 0.1031);
  let p3y = fract(py * 0.1030);
  let p3z = fract(px * 0.0973);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d;
  p3y += d;
  p3z += d;
  return fract((p3x + p3y) * p3z);
}

export function gbNoiseCpu(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = gbHash12Cpu(ix, iy);
  const b = gbHash12Cpu(ix + 1, iy);
  const c = gbHash12Cpu(ix, iy + 1);
  const d = gbHash12Cpu(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function gbRotFbmCpu(x: number, y: number): number {
  let px = x;
  let py = y;
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 3; i++) {
    v += a * gbNoiseCpu(px, py);
    const nx = (0.80 * px + 0.60 * py) * 2.03 + 13.7;
    const ny = (-0.60 * px + 0.80 * py) * 2.03 - 9.1;
    px = nx;
    py = ny;
    a *= 0.5;
  }
  return v;
}

/**
 * Samples the exact same world-space biome fields used by GLSL `gbEvaluateGrass`.
 * Note: Three.js fragment world `wp = vPos.xz = (east, -north)`, so pass `z = -north`.
 */
export function sampleGrassBiomeCpu(east: number, north: number): { macro: number; clump: number; dryness: number } {
  const wx = east;
  const wz = -north;
  const warpX = gbNoiseCpu(wx * 0.0045 + 1.9, wz * 0.0045 + 6.2) - 0.5;
  const warpZ = gbNoiseCpu(wx * 0.0045 + 8.3, wz * 0.0045 - 2.7) - 0.5;
  const macro = gbRotFbmCpu((wx + warpX * 42.0) * 0.011, (wz + warpZ * 42.0) * 0.011);
  const meso = gbNoiseCpu(wx * 0.09 + 4.2, wz * 0.09 - 3.5);
  const fine = gbNoiseCpu(wx * 0.32 - 6.1, wz * 0.32 + 9.4);
  const clump = meso * 0.62 + fine * 0.38;
  const dryness = smoothstep(0.32, 0.80, macro * 0.78 + meso * 0.22);
  return { macro, clump, dryness };
}

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

// Linear-space base tints matching the ground shader's Great Lakes palette.
const COL_LUSH: readonly [number, number, number] = [0.21, 0.38, 0.17];
const COL_MEADOW: readonly [number, number, number] = [0.31, 0.45, 0.23];
const COL_GOLDEN: readonly [number, number, number] = [0.49, 0.49, 0.25];
const COL_LAWN: readonly [number, number, number] = [0.20, 0.41, 0.16];
const COL_WETLAND_SEDGE: readonly [number, number, number] = [0.24, 0.35, 0.19];
const COL_WETLAND_PLUME: readonly [number, number, number] = [0.54, 0.50, 0.28];
const COL_FOREST: readonly [number, number, number] = [0.16, 0.29, 0.13];
const COL_DUNE_FRESH: readonly [number, number, number] = [0.35, 0.44, 0.23];
const COL_DUNE_DRY: readonly [number, number, number] = [0.56, 0.51, 0.29];
const COL_WEED_DRY: readonly [number, number, number] = [0.47, 0.43, 0.23];

/**
 * Returns linear RGB instance color for a 3D grass tuft / reed clump, matching
 * the underlying ground shader's world-space biome patch.
 */
export function sampleGrassTuftColorCpu(
  east: number,
  north: number,
  mode: GrassTuftMode,
  seed: number,
): [number, number, number] {
  const { macro, clump, dryness } = sampleGrassBiomeCpu(east, north);
  const jitter = 0.90 + fract(seed * 7.13) * 0.20;
  let rgb: [number, number, number];

  switch (mode) {
    case 'lawn': {
      const m = lerpRgb(COL_LAWN, COL_MEADOW, dryness * 0.45);
      rgb = [m[0], m[1], m[2]];
      break;
    }
    case 'wetland': {
      const reedMix = smoothstep(0.32, 0.78, fract(seed * 3.71) * 0.6 + dryness * 0.4);
      rgb = lerpRgb(COL_WETLAND_SEDGE, COL_WETLAND_PLUME, reedMix);
      break;
    }
    case 'forest': {
      rgb = lerpRgb(COL_FOREST, COL_MEADOW, macro * 0.42);
      break;
    }
    case 'dune': {
      const dMix = smoothstep(0.20, 0.85, dryness * 0.65 + fract(seed * 5.29) * 0.35);
      rgb = lerpRgb(COL_DUNE_FRESH, COL_DUNE_DRY, dMix);
      break;
    }
    case 'weed': {
      rgb = lerpRgb(COL_MEADOW, COL_WEED_DRY, 0.55 + dryness * 0.45);
      break;
    }
    case 'meadow':
    default: {
      rgb =
        macro < 0.5
          ? lerpRgb(COL_LUSH, COL_MEADOW, macro * 2.0)
          : lerpRgb(COL_MEADOW, COL_GOLDEN, (macro - 0.5) * 2.0);
      break;
    }
  }

  const lift = jitter * (0.94 + clump * 0.14);
  return [
    Math.min(1, Math.max(0, rgb[0] * lift)),
    Math.min(1, Math.max(0, rgb[1] * lift)),
    Math.min(1, Math.max(0, rgb[2] * lift)),
  ];
}
