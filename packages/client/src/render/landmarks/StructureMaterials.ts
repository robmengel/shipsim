// World-space triplanar procedural PBR materials for concrete piers/walls, limestone masonry,
// Riverwalk pavers, asphalt decks, marine timber, patinated copper, and riveted weathered steel
// with multi-layer chipping paint, exposed primer rims, and gravity-driven rust streaks.
//
// Float32 precision safety: periodic grids wrap with `mod(vStructWorldPos, 64.0)` using exact
// divisors of 64.0 (3.2, 1.6, 0.8, 2.0, 1.0, 0.5, 0.25 m) so joints stay seamless across the lakes.

import * as THREE from 'three';
import { GLSL_GRASS_BIOME_PARS } from '../terrain/GrassBiome';

const GLSL_TRIPLANAR_HELPERS = /* glsl */ `
${GLSL_GRASS_BIOME_PARS}

vec3 stTriWeights(vec3 wn) {
  vec3 aw = pow(max(abs(wn), vec3(1e-4)), vec3(4.0));
  return aw / max(aw.x + aw.y + aw.z, 1e-4);
}

float stTriNoise(vec3 p, vec3 w, float freq) {
  return gbNoise(p.zy * freq) * w.x
       + gbNoise(p.xz * freq + vec2(17.3, -9.1)) * w.y
       + gbNoise(p.xy * freq + vec2(-11.7, 23.4)) * w.z;
}

float stTriFbm(vec3 p, vec3 w, float freq) {
  return gbRotFbm(p.zy * freq) * w.x
       + gbRotFbm(p.xz * freq + vec2(13.1, -7.7)) * w.y
       + gbRotFbm(p.xy * freq + vec2(-5.9, 19.2)) * w.z;
}

float stEdgeBand(float u, float lo, float hi) {
  return clamp((1.0 - smoothstep(lo, hi, u)) + smoothstep(1.0 - hi, 1.0 - lo, u), 0.0, 1.0);
}
`;

function injectTriplanarVertex(vertexShader: string): string {
  return vertexShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vStructWorldPos;
      varying vec3 vStructWorldNorm;
      varying vec3 vStructViewX;
      varying vec3 vStructViewY;
      varying vec3 vStructViewZ;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vStructWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vec3 swn = mat3(modelMatrix) * objectNormal;
      float swnLen = length(swn);
      vStructWorldNorm = swnLen > 1e-4 ? swn / swnLen : vec3(0.0, 1.0, 0.0);
      vStructViewX = (viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      vStructViewY = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      vStructViewZ = (viewMatrix * vec4(0.0, 0.0, 1.0, 0.0)).xyz;`,
    );
}

function injectFragmentCommon(fragmentShader: string, extraUniformDecls = ''): string {
  return fragmentShader.replace(
    '#include <common>',
    `#include <common>
    varying vec3 vStructWorldPos;
    varying vec3 vStructWorldNorm;
    varying vec3 vStructViewX;
    varying vec3 vStructViewY;
    varying vec3 vStructViewZ;
    ${extraUniformDecls}
    ${GLSL_TRIPLANAR_HELPERS}`,
  );
}

function injectStandardFooter(fragmentShader: string): string {
  return fragmentShader
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      roughnessFactor = clamp(stRoughFactor, 0.25, 1.0);`,
    )
    .replace(
      '#include <metalnessmap_fragment>',
      `#include <metalnessmap_fragment>
      metalnessFactor = clamp(stMetalFactor, 0.0, 1.0);`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      if (dot(stBumpW, stBumpW) > 1e-7) {
        vec3 stBumpV = stBumpW.x * vStructViewX + stBumpW.y * vStructViewY + stBumpW.z * vStructViewZ;
        normal = normalize(normal - stBumpV);
      }`,
    );
}

export interface ConcreteMaterialOptions {
  color: THREE.ColorRepresentation;
  variant?: 'marine' | 'architectural' | 'sidewalk';
  roughness?: number;
  metalness?: number;
  waterlineY?: number;
  weathering?: number;
}

export function createWeatheredConcreteMaterial(opts: ConcreteMaterialOptions): THREE.MeshStandardMaterial {
  const variant = opts.variant ?? 'marine';
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.89,
    metalness: opts.metalness ?? 0.02,
  });
  const uWaterlineY = { value: opts.waterlineY ?? -999.0 };
  const uWeathering = { value: opts.weathering ?? 1.0 };

  mat.customProgramCacheKey = () => `shipsim-struct-concrete-${variant}-v1`;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.uniforms.uWeathering = uWeathering;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(
      shader.fragmentShader,
      `uniform float uWaterlineY;
      uniform float uWeathering;`,
    );

    if (variant === 'sidewalk') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 stWn = normalize(vStructWorldNorm);
        vec3 stW = stTriWeights(stWn);
        vec3 stLp = mod(vStructWorldPos, 64.0);
        vec3 stNp = mod(vStructWorldPos, 512.0);
        float stFw = length(fwidth(vStructWorldPos));
        float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
        float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);

        float stRoughFactor = roughness;
        float stMetalFactor = metalness;
        vec3 stBumpW = vec3(0.0);

        // Expansion/control joints: 2.0 m grid on horizontal tops, 3.2 m vertical joints on barriers.
        vec2 swTop = fract(stLp.xz / 2.0);
        float swJointTop = max(stEdgeBand(swTop.x, 0.004, 0.022), stEdgeBand(swTop.y, 0.004, 0.022));
        float swSideU = stW.x > stW.z ? fract(stLp.z / 3.2) : fract(stLp.x / 3.2);
        float swJointSide = stEdgeBand(swSideU, 0.004, 0.020);
        float swJoint = mix(swJointSide, swJointTop, stW.y) * stDetail;

        float swMacro = stTriFbm(vStructWorldPos, stW, 0.085);
        float swBroom = stTriNoise(stNp, stW, 4.2) * 0.55 + stTriNoise(stNp * 1.9 + vec3(3.1, 0.0, 5.4), stW, 3.6) * 0.45;
        float swSalt = smoothstep(0.62, 0.86, stTriNoise(stNp + vec3(11.3, 4.2, -7.8), stW, 1.35)) * uWeathering;
        float swCurbGrime = (1.0 - stW.y) * smoothstep(0.35, 0.0, fract(stLp.y / 1.6)) * 0.16 * uWeathering;

        vec3 swBase = diffuseColor.rgb * (0.90 + 0.18 * swMacro);
        swBase = mix(swBase, swBase * vec3(1.10, 1.09, 1.06), swSalt * 0.28 * stDetail);
        swBase *= 1.0 + (swBroom - 0.5) * 0.10 * stFine;
        swBase *= 1.0 - 0.30 * swJoint - swCurbGrime;
        diffuseColor.rgb = swBase;

        // Subtle broom-finish & joint normal bevel.
        float swGrad = (stTriNoise(stNp + vec3(0.06, 0.0, 0.0), stW, 4.2) - stTriNoise(stNp - vec3(0.06, 0.0, 0.0), stW, 4.2)) * 0.08 * stFine;
        float swGradZ = (stTriNoise(stNp + vec3(0.0, 0.0, 0.06), stW, 4.2) - stTriNoise(stNp - vec3(0.0, 0.0, 0.06), stW, 4.2)) * 0.08 * stFine;
        stBumpW = vec3(swGrad, 0.0, swGradZ) * stW.y;
        stRoughFactor = clamp(0.78 + 0.16 * swMacro + 0.08 * swJoint - 0.06 * swSalt, 0.72, 0.96);`,
      );
    } else {
      const grimeGain = variant === 'architectural' ? '0.65' : '1.0';
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 stWn = normalize(vStructWorldNorm);
        vec3 stW = stTriWeights(stWn);
        vec3 stLp = mod(vStructWorldPos, 64.0);
        vec3 stNp = mod(vStructWorldPos, 512.0);
        float stFw = length(fwidth(vStructWorldPos));
        float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
        float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);
        float stWeath = uWeathering * ${grimeGain};
        float stVertMask = 1.0 - stW.y;

        float stRoughFactor = roughness;
        float stMetalFactor = metalness;
        vec3 stBumpW = vec3(0.0);

        // Formwork panels: 3.2 m wide x 1.6 m tall on vertical faces, 3.2 x 3.2 m slabs on tops.
        vec2 cUvX = vec2(stLp.z / 3.2, stLp.y / 1.6);
        vec2 cUvY = stLp.xz / 3.2;
        vec2 cUvZ = vec2(stLp.x / 3.2, stLp.y / 1.6);
        vec2 cUv = stW.x > max(stW.y, stW.z) ? cUvX : (stW.z > stW.y ? cUvZ : cUvY);
        vec2 cCell = floor(cUv);
        vec2 cF = fract(cUv);

        float panelTone = (gbHash12(cCell + vec2(stWn.x * 7.0 + stWn.z * 13.0, stWn.y * 5.0)) - 0.5) * 0.11 * stWeath;
        float jointU = stEdgeBand(cF.x, 0.004, 0.022);
        float jointV = stEdgeBand(cF.y, 0.006, 0.028);
        float pourJoint = max(jointU, jointV) * stDetail;

        // Recessed tie-rod cone dimples on 0.8 m sub-grid inside vertical formwork panels.
        vec2 tF = fract((stW.x > stW.z ? vec2(stLp.z, stLp.y) : vec2(stLp.x, stLp.y)) / 0.8) - 0.5;
        float tieDist = length(tF);
        float tieHole = (1.0 - smoothstep(0.032, 0.068, tieDist)) * stVertMask * stFine;

        // Macro pour-batch blotching, pebble aggregate, and hairline vertical shrinkage cracks.
        float cMacro = stTriFbm(vStructWorldPos, stW, 0.09);
        float cAgg = stTriNoise(stNp, stW, 2.2) * 0.58 + stTriNoise(stNp + vec3(9.4, 3.7, -6.2), stW, 5.4) * 0.42;
        float cCrackCoord = (stW.x > stW.z ? stNp.z : stNp.x) * 0.85 + gbNoise(vec2(stNp.y * 0.7, cCell.x)) * 0.45;
        float cCrack = smoothstep(0.955, 0.992, 1.0 - abs(sin(cCrackCoord * 3.14159))) * smoothstep(0.58, 0.80, cMacro) * stVertMask * stFine;

        // Rainwater runoff streaks & pale calcium efflorescence dripping below lift joints.
        float streakAxis = stW.x > stW.z ? stNp.z : stNp.x;
        float streakField = gbRotFbm(vec2(streakAxis * 1.45, stNp.y * 0.14));
        float liftDrop = smoothstep(0.98, 0.25, cF.y);
        float runoff = smoothstep(0.48, 0.82, streakField) * liftDrop * stVertMask * stWeath;
        float efflor = smoothstep(0.68, 0.90, gbNoise(vec2(streakAxis * 2.1 + 5.7, stNp.y * 0.22))) * smoothstep(1.0, 0.52, cF.y) * stVertMask * stWeath;

        vec3 cCol = diffuseColor.rgb * (0.86 + 0.24 * cMacro + panelTone);
        cCol *= 1.0 + (cAgg - 0.5) * 0.16 * stDetail;
        cCol *= 1.0 - 0.34 * pourJoint - 0.48 * tieHole - 0.38 * cCrack;
        cCol = mix(cCol, cCol * vec3(0.72, 0.70, 0.65), runoff * 0.46);
        cCol = mix(cCol, vec3(0.84, 0.83, 0.79), efflor * 0.26 * stDetail);

        // Live waterline algae & damp capillary splash band when uWaterlineY > -500.
        float wlActive = step(-500.0, uWaterlineY);
        float hWater = vStructWorldPos.y - uWaterlineY;
        float subBand = (1.0 - smoothstep(0.05, 0.28, hWater)) * wlActive;
        float dampNoise = 0.62 + 0.38 * gbNoise(vec2(streakAxis * 0.75, hWater * 2.2));
        float splashBand = (1.0 - smoothstep(0.25, 1.30, hWater)) * dampNoise * wlActive;
        vec3 algaeCol = cCol * vec3(0.36, 0.48, 0.30);
        cCol = mix(cCol, algaeCol, subBand * 0.80);
        cCol = mix(cCol, cCol * vec3(0.64, 0.61, 0.55), splashBand * 0.52 * (1.0 - subBand * 0.5));
        diffuseColor.rgb = cCol;

        // World-space bevel & micro-aggregate normal relief.
        float bU = (smoothstep(0.96, 0.996, cF.x) - (1.0 - smoothstep(0.004, 0.04, cF.x))) * 0.28 * stDetail;
        float bV = (smoothstep(0.96, 0.996, cF.y) - (1.0 - smoothstep(0.004, 0.04, cF.y))) * 0.28 * stDetail;
        float aggG = (stTriNoise(stNp + vec3(0.09, 0.0, 0.0), stW, 2.6) - stTriNoise(stNp - vec3(0.09, 0.0, 0.0), stW, 2.6)) * 0.14 * stFine;
        vec3 tangU = stW.x > max(stW.y, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
        vec3 tangV = stW.y > max(stW.x, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
        stBumpW = tangU * (bU + aggG + tF.x * tieHole * 3.8) + tangV * (bV + tF.y * tieHole * 3.8);

        stRoughFactor = clamp(0.84 + 0.12 * cMacro + 0.06 * pourJoint, 0.72, 0.98);
        stRoughFactor = mix(stRoughFactor, 0.58, splashBand * 0.75);
        stRoughFactor = mix(stRoughFactor, 0.36, subBand * 0.90);`,
      );
    }

    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface LimestoneMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  waterlineY?: number;
  sootAmount?: number;
}

export function createLimestoneMasonryMaterial(opts: LimestoneMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.84,
    metalness: 0.02,
  });
  const uWaterlineY = { value: opts.waterlineY ?? -999.0 };
  const uSootAmount = { value: opts.sootAmount ?? 0.7 };

  mat.customProgramCacheKey = () => 'shipsim-struct-limestone-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.uniforms.uSootAmount = uSootAmount;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(
      shader.fragmentShader,
      `uniform float uWaterlineY;
      uniform float uSootAmount;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);
      float stVertMask = 1.0 - stW.y;

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // Running-bond Indiana limestone ashlar (1.6 m x 0.5 m) on vertical faces, 1.0 x 1.0 m slabs on tops.
      float vU = stW.x > stW.z ? stLp.z : stLp.x;
      float rowIdx = floor(stLp.y / 0.5);
      float rowStagger = fract(rowIdx * 0.5) * 0.8;
      vec2 vGrid = vec2((vU + rowStagger) / 1.6, stLp.y / 0.5);
      vec2 hGrid = stLp.xz / 1.0;
      vec2 lmUv = stW.y > max(stW.x, stW.z) ? hGrid : vGrid;
      vec2 lmCell = floor(lmUv);
      vec2 lmF = fract(lmUv);

      float blkHash = gbHash12(lmCell + vec2(stWn.x * 11.0 + stWn.y * 3.0, stWn.z * 7.0));
      vec3 buffTint = mix(vec3(0.92, 0.90, 0.86), vec3(1.06, 1.02, 0.94), blkHash);
      vec3 coolTint = vec3(0.89, 0.91, 0.92);
      vec3 blockTone = mix(buffTint, coolTint, smoothstep(0.72, 0.98, blkHash) * 0.65);

      float mortarU = stEdgeBand(lmF.x, 0.006, 0.032);
      float mortarV = stEdgeBand(lmF.y, 0.012, 0.052);
      float mortar = max(mortarU, mortarV) * stDetail;

      // Sedimentary horizontal bedding veins & fine stone grain.
      float vein = gbNoise(vec2(vU * 0.65, stNp.y * 5.2)) * 0.6 + gbNoise(vec2(vU * 1.9, stNp.y * 11.0)) * 0.4;
      float grain = stTriNoise(stNp, stW, 3.6);
      float macro = stTriFbm(vStructWorldPos, stW, 0.08);

      // Beaux-Arts soot & rainwater streaks underneath stone courses.
      float sootNoise = gbRotFbm(vec2(vU * 1.25 + 4.3, stNp.y * 0.16));
      float sootDrip = smoothstep(0.45, 0.85, sootNoise) * smoothstep(0.95, 0.18, lmF.y) * stVertMask * uSootAmount;

      vec3 lmCol = diffuseColor.rgb * blockTone * (0.90 + 0.18 * macro);
      lmCol *= 1.0 + (vein - 0.5) * 0.09 * stVertMask * stFine + (grain - 0.5) * 0.08 * stFine;
      lmCol = mix(lmCol, lmCol * vec3(0.68, 0.66, 0.62), sootDrip * 0.45);
      lmCol = mix(lmCol, vec3(0.44, 0.42, 0.38), mortar * 0.62);

      // Optional waterline splash darkening.
      float wlActive = step(-500.0, uWaterlineY);
      float hWater = vStructWorldPos.y - uWaterlineY;
      float splash = (1.0 - smoothstep(0.15, 1.05, hWater)) * wlActive;
      lmCol = mix(lmCol, lmCol * vec3(0.65, 0.62, 0.56), splash * 0.48);
      diffuseColor.rgb = lmCol;

      float mBevelU = (smoothstep(0.95, 0.994, lmF.x) - (1.0 - smoothstep(0.006, 0.05, lmF.x))) * 0.28 * stDetail;
      float mBevelV = (smoothstep(0.94, 0.992, lmF.y) - (1.0 - smoothstep(0.008, 0.06, lmF.y))) * 0.28 * stDetail;
      vec3 tangU = stW.x > max(stW.y, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 tangV = stW.y > max(stW.x, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      stBumpW = tangU * mBevelU + tangV * mBevelV;

      stRoughFactor = clamp(0.79 + 0.14 * macro + 0.10 * mortar - 0.16 * splash, 0.55, 0.96);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface PaverMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
}

export function createRiverwalkPaverMaterial(opts: PaverMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.84,
    metalness: 0.02,
  });
  mat.customProgramCacheKey = () => 'shipsim-struct-paver-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(shader.fragmentShader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // Staggered 1.0 x 0.5 m bluestone/granite pavers on tops; coursed curb trim on sides.
      float pRow = floor(stLp.z / 0.5);
      float pStag = fract(pRow * 0.5) * 0.5;
      vec2 hPaver = vec2((stLp.x + pStag) / 1.0, stLp.z / 0.5);
      float sU = stW.x > stW.z ? stLp.z : stLp.x;
      vec2 vCurb = vec2(sU / 1.0, stLp.y / 0.5);
      vec2 pvUv = stW.y > 0.5 ? hPaver : vCurb;
      vec2 pvCell = floor(pvUv);
      vec2 pvF = fract(pvUv);

      float pvHash = gbHash12(pvCell + vec2(3.1, 7.9));
      vec3 pvCool = vec3(0.86, 0.90, 0.95);
      vec3 pvWarm = vec3(1.06, 1.00, 0.92);
      vec3 pvTone = mix(pvCool, pvWarm, pvHash);

      float groutU = stEdgeBand(pvF.x, 0.008, 0.036);
      float groutV = stEdgeBand(pvF.y, 0.014, 0.056);
      float grout = max(groutU, groutV) * stDetail;

      float pvMacro = stTriFbm(vStructWorldPos, stW, 0.075);
      float pvGrain = stTriNoise(stNp, stW, 3.8);
      float centerWear = (1.0 - clamp(length(pvF - 0.5) * 1.45, 0.0, 1.0)) * 0.14;

      vec3 pvCol = diffuseColor.rgb * pvTone * (0.88 + 0.22 * pvMacro);
      pvCol *= 1.0 + (pvGrain - 0.5) * 0.11 * stFine;
      pvCol = mix(pvCol, vec3(0.32, 0.31, 0.29), grout * 0.72);
      diffuseColor.rgb = pvCol;

      float gBevX = (smoothstep(0.94, 0.992, pvF.x) - (1.0 - smoothstep(0.008, 0.06, pvF.x))) * 0.25 * stDetail;
      float gBevZ = (smoothstep(0.92, 0.990, pvF.y) - (1.0 - smoothstep(0.010, 0.08, pvF.y))) * 0.25 * stDetail;
      stBumpW = vec3(gBevX, 0.0, gBevZ) * stW.y;

      stRoughFactor = clamp(0.80 - centerWear + 0.18 * grout + 0.08 * pvMacro, 0.72, 0.94);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface BridgeSteelMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  rustAmount?: number;
  chipAmount?: number;
  primerColor?: THREE.ColorRepresentation;
  waterlineY?: number;
}

export function createWeatheredBridgeSteelMaterial(opts: BridgeSteelMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.58,
    metalness: opts.metalness ?? 0.36,
  });
  const primer = new THREE.Color(opts.primerColor ?? '#9c8c72');
  const uRustAmount = { value: opts.rustAmount ?? 0.65 };
  const uChipAmount = { value: opts.chipAmount ?? 0.60 };
  const uWaterlineY = { value: opts.waterlineY ?? -999.0 };
  const uPrimerColor = { value: new THREE.Vector3(primer.r, primer.g, primer.b) };

  mat.customProgramCacheKey = () => 'shipsim-struct-steel-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRustAmount = uRustAmount;
    shader.uniforms.uChipAmount = uChipAmount;
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.uniforms.uPrimerColor = uPrimerColor;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(
      shader.fragmentShader,
      `uniform float uRustAmount;
      uniform float uChipAmount;
      uniform float uWaterlineY;
      uniform vec3 uPrimerColor;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);
      float stVertMask = 1.0 - abs(stWn.y);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // Triplanar overlapping riveted steel plates: 2.0 m x 1.0 m exact divisors of 64.0 m.
      vec2 spX = vec2(stLp.z / 2.0, stLp.y / 1.0);
      vec2 spY = vec2(stLp.x / 2.0, stLp.z / 1.0);
      vec2 spZ = vec2(stLp.x / 2.0, stLp.y / 1.0);
      vec2 spUv = stW.x > max(stW.y, stW.z) ? spX : (stW.z > stW.y ? spZ : spY);
      vec2 spCell = floor(spUv);
      vec2 spF = fract(spUv);

      float plateHash = gbHash12(spCell + vec2(stWn.x * 5.0 + stWn.z * 9.0, stWn.y * 11.0));
      float seamU = stEdgeBand(spF.x, 0.004, 0.022);
      float seamV = stEdgeBand(spF.y, 0.008, 0.036);
      float plateSeam = max(seamU, seamV) * stDetail;
      float seamProximity = max(stEdgeBand(spF.x, 0.0, 0.085), stEdgeBand(spF.y, 0.0, 0.14));

      // Domed rivet rows: exact 0.25 m spacing (8 x 4 per plate) along plate perimeter bands.
      vec2 rivUv = spUv * vec2(8.0, 4.0);
      vec2 rivF = fract(rivUv) - 0.5;
      float rivDist = length(rivF);
      float onBorder = max(stEdgeBand(spF.x, 0.0, 0.12), stEdgeBand(spF.y, 0.0, 0.22));
      float rivet = (1.0 - smoothstep(0.16, 0.25, rivDist)) * onBorder * stFine;
      float rivetRing = (smoothstep(0.18, 0.25, rivDist) * (1.0 - smoothstep(0.25, 0.36, rivDist))) * onBorder * stFine;

      // Multi-layer chipping/flaking paint biased near plate seams, rivet bands, and river mist.
      float wlActive = step(-500.0, uWaterlineY);
      float hWater = vStructWorldPos.y - uWaterlineY;
      float mistBias = (1.0 - smoothstep(1.0, 6.5, hWater)) * wlActive * 0.20;
      float chipWarp = (stTriNoise(stNp + vec3(4.2, -3.1, 7.5), stW, 1.8) - 0.5) * 0.22;
      float chipNoise = stTriFbm(stNp + vec3(chipWarp * 1.6), stW, 0.78) * 0.62
                      + stTriNoise(stNp + vec3(-8.4, 2.9, 6.1), stW, 3.4) * 0.38;
      float chipScore = chipNoise + seamProximity * 0.24 + rivet * 0.18 + mistBias;
      float chipThresh = 1.0 - clamp(uChipAmount, 0.0, 1.0) * 0.52;
      float chipMask = smoothstep(chipThresh, chipThresh + 0.055, chipScore);
      float primerRim = smoothstep(chipThresh - 0.065, chipThresh - 0.012, chipScore) * (1.0 - chipMask);
      float oxideHalo = smoothstep(chipThresh - 0.18, chipThresh - 0.03, chipScore) * (1.0 - chipMask) * uRustAmount;

      // Gravity-driven vertical rust bleed streaks below horizontal seams, rivets, and rust patches.
      float streakU = stW.x > stW.z ? stNp.z : stNp.x;
      float streakN = gbRotFbm(vec2(streakU * 2.1 + 1.9, stNp.y * 0.22));
      float seamDrip = smoothstep(0.95, 0.15, spF.y) * smoothstep(0.42, 0.80, streakN);
      float rustStreak = seamDrip * stVertMask * uRustAmount;

      // Base sun-faded municipal bridge paint with subtle plate chalking.
      float chalk = stTriFbm(vStructWorldPos, stW, 0.14);
      vec3 paintCol = diffuseColor.rgb * (0.90 + 0.16 * chalk + (plateHash - 0.5) * 0.09);
      paintCol = mix(paintCol, paintCol * 1.08 + vec3(0.03), smoothstep(0.55, 0.90, chalk) * 0.35);
      paintCol *= 1.0 - 0.32 * plateSeam - 0.24 * rivetRing;
      paintCol *= 1.0 + 0.12 * rivet;

      // Exposed primer undercoat rim + interior bare steel / dark umber hematite / burnt-sienna rust.
      vec3 bareSteel = vec3(0.173, 0.188, 0.208);     // #2c3035
      vec3 hematite = vec3(0.290, 0.137, 0.078);      // #4a2314
      vec3 rustOrange = vec3(0.561, 0.243, 0.098);    // #8f3e19
      vec3 rustOchre = vec3(0.62, 0.39, 0.18);

      float pitN = stTriNoise(stNp + vec3(19.2, -5.4, 3.8), stW, 5.2);
      float rustFill = smoothstep(0.24, 0.72, pitN * 0.55 + uRustAmount * 0.65);
      vec3 rustMix = mix(hematite, rustOrange, smoothstep(0.32, 0.78, stTriNoise(stNp + vec3(-3.7, 9.1, -12.4), stW, 3.2)));
      vec3 chipInterior = mix(bareSteel, rustMix, rustFill);

      // Combine paint -> ochre halo -> exposed primer rim -> chipped bare steel/rust -> drip streaks.
      vec3 sCol = mix(paintCol, rustOchre, oxideHalo * 0.28);
      sCol = mix(sCol, uPrimerColor * (0.86 + 0.24 * pitN), primerRim * 0.88);
      sCol = mix(sCol, chipInterior, chipMask);
      sCol = mix(sCol, mix(hematite, rustOrange, 0.45), rustStreak * 0.52);

      // Dark wet splash band right near water level.
      float splash = (1.0 - smoothstep(0.10, 0.95, hWater)) * wlActive;
      sCol = mix(sCol, sCol * vec3(0.60, 0.56, 0.50), splash * 0.48);
      diffuseColor.rgb = sCol;

      // Crisp micro-normal relief for domed rivets, lap seams, and raised curling paint lip.
      float chipEdge = primerRim * (chipScore - (chipThresh - 0.04));
      float dRivU = -rivF.x * rivet * 1.4;
      float dRivV = -rivF.y * rivet * 1.4;
      float dSeamU = (smoothstep(0.96, 0.996, spF.x) - (1.0 - smoothstep(0.004, 0.04, spF.x))) * 0.30 * stDetail;
      float dSeamV = (smoothstep(0.95, 0.994, spF.y) - (1.0 - smoothstep(0.006, 0.05, spF.y))) * 0.30 * stDetail;
      vec3 tangU = stW.x > max(stW.y, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 tangV = stW.y > max(stW.x, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      float pitG = (stTriNoise(stNp + vec3(0.05, 0.0, 0.0), stW, 5.2) - stTriNoise(stNp - vec3(0.05, 0.0, 0.0), stW, 5.2)) * 0.25 * chipMask * stFine;
      stBumpW = tangU * (dRivU + dSeamU + chipEdge * 3.0 + pitG) + tangV * (dRivV + dSeamV + chipEdge * 2.5);

      // Coupled PBR roughness & metalness: matte crusted rust vs glossy bare pitted steel vs painted steel.
      float intRough = mix(0.44, mix(0.94, 0.92, 0.5), rustFill);
      float intMetal = mix(0.72, 0.06, rustFill);
      stRoughFactor = mix(roughness + 0.14 * chalk, 0.80, primerRim * 0.8);
      stRoughFactor = mix(stRoughFactor, intRough, chipMask);
      stRoughFactor = mix(stRoughFactor, 0.90, rustStreak * 0.45);
      stRoughFactor = mix(stRoughFactor, 0.40, splash * 0.65);

      stMetalFactor = mix(metalness, 0.12, primerRim * 0.8);
      stMetalFactor = mix(stMetalFactor, intMetal, chipMask);
      stMetalFactor = mix(stMetalFactor, 0.08, rustStreak * 0.45);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface AsphaltMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
}

export function createWeatheredAsphaltMaterial(opts: AsphaltMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.90,
    metalness: 0.02,
  });
  mat.customProgramCacheKey = () => 'shipsim-struct-asphalt-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(shader.fragmentShader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      float aMacro = stTriFbm(vStructWorldPos, stW, 0.06);
      float aAgg = stTriNoise(stNp, stW, 3.8) * 0.55 + stTriNoise(stNp + vec3(6.3, -4.1, 2.7), stW, 6.8) * 0.45;
      float crackNoise = 1.0 - abs(gbRotFbm(stNp.xz * 0.42 + vec2(3.7, -8.2)) * 2.0 - 1.0);
      float crack = smoothstep(0.93, 0.985, crackNoise) * stW.y * stDetail;
      float track = 0.5 + 0.5 * sin((stNp.x * 0.42 + stNp.z * 0.12) * 3.14159);
      float wear = smoothstep(0.45, 0.95, track) * stW.y;

      vec3 aCol = diffuseColor.rgb * (0.86 + 0.24 * aMacro);
      aCol *= 1.0 + (aAgg - 0.5) * 0.20 * stFine;
      aCol = mix(aCol, aCol * 0.52, crack * 0.72);
      aCol *= 1.0 + wear * 0.06;
      diffuseColor.rgb = aCol;

      float agX = (stTriNoise(stNp + vec3(0.05, 0.0, 0.0), stW, 5.2) - stTriNoise(stNp - vec3(0.05, 0.0, 0.0), stW, 5.2)) * 0.16 * stFine;
      float agZ = (stTriNoise(stNp + vec3(0.0, 0.0, 0.05), stW, 5.2) - stTriNoise(stNp - vec3(0.0, 0.0, 0.05), stW, 5.2)) * 0.16 * stFine;
      stBumpW = vec3(agX, 0.0, agZ) * stW.y;

      stRoughFactor = clamp(0.92 - 0.10 * wear - 0.12 * crack + 0.06 * aMacro, 0.78, 0.95);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface TimberMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  waterlineY?: number;
}

export function createMarineTimberMaterial(opts: TimberMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.88,
    metalness: 0.02,
  });
  const uWaterlineY = { value: opts.waterlineY ?? -999.0 };
  mat.customProgramCacheKey = () => 'shipsim-struct-timber-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(shader.fragmentShader, `uniform float uWaterlineY;`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // 0.25 m plank/fender seams (exact divisor of 64.0 m) + anisotropic wood fibers.
      float plankCoord = stW.y > 0.5 ? stLp.z / 0.25 : (stW.x > stW.z ? stLp.z / 0.25 : stLp.x / 0.25);
      float plankIdx = floor(plankCoord);
      float plankF = fract(plankCoord);
      float plank = stEdgeBand(plankF, 0.015, 0.075) * stDetail;
      float plankHash = gbHash12(vec2(plankIdx, floor(stLp.x * 0.5) + stWn.y * 7.0));
      float along = stW.y > 0.5 ? stNp.x : stNp.y;
      float fiber = gbNoise(vec2(along * 0.65, plankCoord * 3.8)) * 0.65 + gbNoise(vec2(along * 1.8, plankCoord * 8.5)) * 0.35;
      float drift = smoothstep(0.45, 0.85, gbRotFbm(vec2(along * 0.14, plankIdx * 0.37)));

      vec3 tCol = diffuseColor.rgb * (0.86 + 0.22 * plankHash) * (0.88 + 0.24 * fiber);
      tCol = mix(tCol, vec3(0.45, 0.43, 0.39), drift * 0.34);
      tCol *= 1.0 - 0.42 * plank;

      float wlActive = step(-500.0, uWaterlineY);
      float hWater = vStructWorldPos.y - uWaterlineY;
      float wet = (1.0 - smoothstep(0.05, 0.65, hWater)) * wlActive;
      tCol = mix(tCol, tCol * vec3(0.40, 0.48, 0.34), wet * 0.72);
      diffuseColor.rgb = tCol;

      float pBev = (smoothstep(0.92, 0.99, plankF) - (1.0 - smoothstep(0.01, 0.08, plankF))) * 0.28 * stFine;
      stBumpW = (stW.y > 0.5 ? vec3(0.0, 0.0, 1.0) : (stW.x > stW.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0))) * pBev;

      stRoughFactor = mix(clamp(0.84 + 0.10 * fiber, 0.76, 0.96), 0.42, wet * 0.85);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface CopperMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
}

export function createPatinaCopperMaterial(opts: CopperMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.56,
    metalness: opts.metalness ?? 0.34,
  });
  mat.customProgramCacheKey = () => 'shipsim-struct-copper-v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(shader.fragmentShader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // 0.5 m standing-seam copper ribs (exact divisor of 64.0 m) + verdigris/bronze mottling.
      float sCoord = stW.x > stW.z ? stLp.z / 0.5 : stLp.x / 0.5;
      float sF = fract(sCoord);
      float seam = stEdgeBand(sF, 0.015, 0.068) * stDetail;
      float mottle = stTriFbm(stNp, stW, 0.42);
      float streak = gbRotFbm(vec2((stW.x > stW.z ? stNp.z : stNp.x) * 1.6, stNp.y * 0.35));
      float verdigris = smoothstep(0.32, 0.78, mottle * 0.65 + streak * 0.35);

      vec3 bronzeCol = vec3(0.29, 0.25, 0.21);
      vec3 patinaCol = mix(diffuseColor.rgb, vec3(0.36, 0.56, 0.48), 0.45);
      vec3 cCol = mix(bronzeCol, patinaCol, verdigris);
      cCol *= 1.0 + 0.14 * seam;
      diffuseColor.rgb = cCol;

      float sRib = (smoothstep(0.92, 0.99, sF) - (1.0 - smoothstep(0.01, 0.08, sF))) * 0.38 * stDetail;
      stBumpW = (stW.x > stW.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)) * sRib;

      stRoughFactor = mix(0.46, 0.74, verdigris);
      stMetalFactor = mix(0.54, 0.24, verdigris);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface LighthouseIronMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  metalness?: number;
  rustAmount?: number;
  chipAmount?: number;
  primerColor?: THREE.ColorRepresentation;
  seamPitchY?: number;
  waterlineY?: number;
}

/** Cast-iron bolted plate lighthouse shell with blistering paint, exposed primer rims, and rust streaks. */
export function createWeatheredLighthouseIronMaterial(opts: LighthouseIronMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.72,
    metalness: opts.metalness ?? 0.24,
  });
  const primer = new THREE.Color(opts.primerColor ?? '#8b4a2b');
  const uRustAmount = { value: opts.rustAmount ?? 0.85 };
  const uChipAmount = { value: opts.chipAmount ?? 0.70 };
  const uSeamPitchY = { value: opts.seamPitchY ?? 1.6 };
  const uWaterlineY = { value: opts.waterlineY ?? -999.0 };
  const uPrimerColor = { value: new THREE.Vector3(primer.r, primer.g, primer.b) };

  mat.customProgramCacheKey = () => 'shipsim-struct-lh-iron-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRustAmount = uRustAmount;
    shader.uniforms.uChipAmount = uChipAmount;
    shader.uniforms.uSeamPitchY = uSeamPitchY;
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.uniforms.uPrimerColor = uPrimerColor;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(
      shader.fragmentShader,
      `uniform float uRustAmount;
      uniform float uChipAmount;
      uniform float uSeamPitchY;
      uniform float uWaterlineY;
      uniform vec3 uPrimerColor;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);
      float stVertMask = 1.0 - abs(stWn.y);

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // Horizontal bolted cast-iron plate courses (default 1.6 m, exact divisor of 64.0 m) + vertical seams.
      float seamPitch = max(uSeamPitchY, 0.25);
      float sideCoord = stW.x > stW.z ? stLp.z : stLp.x;
      vec2 lhUv = vec2(sideCoord / 1.6, stLp.y / seamPitch);
      vec2 lhCell = floor(lhUv);
      vec2 lhF = fract(lhUv);
      float lhTopSeam = max(stEdgeBand(fract(stLp.x / 1.6), 0.006, 0.024), stEdgeBand(fract(stLp.z / 1.6), 0.006, 0.024));
      float lhHSeam = stEdgeBand(lhF.y, 0.008, 0.032);
      float lhVSeam = stEdgeBand(lhF.x, 0.006, 0.024);
      float lhSeam = mix(max(lhHSeam, lhVSeam), lhTopSeam, stW.y) * stDetail;
      float seamProx = mix(max(stEdgeBand(lhF.y, 0.0, 0.14), stEdgeBand(lhF.x, 0.0, 0.09)), 0.0, stW.y);

      // Dome flange bolts along horizontal seams (0.20 m pitch).
      vec2 boltUv = vec2(sideCoord / 0.20, (stLp.y / seamPitch));
      vec2 boltF = fract(vec2(boltUv.x, lhF.y * 5.0)) - 0.5;
      float onFlange = stEdgeBand(lhF.y, 0.0, 0.16) * stVertMask;
      float bolt = (1.0 - smoothstep(0.18, 0.30, length(boltF))) * onFlange * stFine;

      // Spray-whipped lower-zone bias + multi-stage paint blistering/peeling.
      float wlActive = step(-500.0, uWaterlineY);
      float hWater = vStructWorldPos.y - uWaterlineY;
      float sprayBias = (1.0 - smoothstep(4.0, 10.5, hWater)) * wlActive * 0.22;
      float plateHash = gbHash12(lhCell + vec2(stWn.x * 7.0 + stWn.z * 11.0, 3.0));
      float warp = (stTriNoise(stNp + vec3(3.1, -5.2, 8.7), stW, 1.9) - 0.5) * 0.24;
      float chipNoise = stTriFbm(stNp + vec3(warp * 1.4), stW, 0.85) * 0.60
                      + stTriNoise(stNp + vec3(-7.3, 4.1, 2.9), stW, 3.8) * 0.40;
      float chipScore = chipNoise + seamProx * 0.28 + bolt * 0.20 + sprayBias;
      float chipThresh = 1.0 - clamp(uChipAmount, 0.0, 1.0) * 0.56;
      float chipMask = smoothstep(chipThresh, chipThresh + 0.055, chipScore);
      float primerRim = smoothstep(chipThresh - 0.070, chipThresh - 0.012, chipScore) * (1.0 - chipMask);
      float oxideHalo = smoothstep(chipThresh - 0.20, chipThresh - 0.03, chipScore) * (1.0 - chipMask) * uRustAmount;

      // Prominent gravity-driven vertical rust bleed streaks dripping below horizontal flanges.
      float streakAxis = stW.x > stW.z ? stNp.z : stNp.x;
      float streakN = gbRotFbm(vec2(streakAxis * 2.2 + 3.4, stNp.y * 0.18));
      float streakDetail = gbNoise(vec2(streakAxis * 5.8 - 1.7, stNp.y * 0.55));
      float drip = smoothstep(0.98, 0.08, lhF.y) * smoothstep(0.36, 0.78, streakN * 0.72 + streakDetail * 0.28);
      float rustStreak = drip * stVertMask * uRustAmount;

      // Sun-chalked marine paint base with uneven patch fading.
      float chalk = stTriFbm(vStructWorldPos, stW, 0.18);
      vec3 paintCol = diffuseColor.rgb * (0.86 + 0.18 * chalk + (plateHash - 0.5) * 0.10);
      paintCol = mix(paintCol, paintCol * 1.06 + vec3(0.02), smoothstep(0.55, 0.90, chalk) * 0.30);
      paintCol *= 1.0 - 0.36 * lhSeam + 0.10 * bolt;

      // Linearized bare iron (#282c30) & layered hematite / burnt-sienna / rust-orange oxidation.
      vec3 bareIron = vec3(0.021, 0.025, 0.030);
      vec3 hematite = vec3(0.068, 0.014, 0.005);
      vec3 burntSienna = vec3(0.320, 0.053, 0.009);
      vec3 rustOrange = vec3(0.550, 0.122, 0.018);
      vec3 rustOchre = vec3(0.420, 0.145, 0.028);

      float pitN = stTriNoise(stNp + vec3(15.2, -3.4, 7.1), stW, 5.6);
      float rustFill = smoothstep(0.18, 0.68, pitN * 0.50 + uRustAmount * 0.62);
      vec3 rustMix = mix(hematite, burntSienna, smoothstep(0.24, 0.72, pitN));
      rustMix = mix(rustMix, rustOrange, smoothstep(0.58, 0.90, stTriNoise(stNp + vec3(-4.1, 8.2, -9.3), stW, 3.6)));
      vec3 chipInterior = mix(bareIron, rustMix, rustFill);

      vec3 iCol = mix(paintCol, rustOchre, oxideHalo * 0.34);
      iCol = mix(iCol, uPrimerColor * (0.84 + 0.28 * pitN), primerRim * 0.90);
      iCol = mix(iCol, chipInterior, chipMask);
      iCol = mix(iCol, mix(burntSienna, rustOrange, 0.35), rustStreak * 0.62);
      diffuseColor.rgb = iCol;

      // Relief normals for plate seams, flange bolts, curling paint rim, and pitted rust.
      float dH = (smoothstep(0.95, 0.996, lhF.y) - (1.0 - smoothstep(0.004, 0.05, lhF.y))) * 0.34 * stDetail;
      float dV = (smoothstep(0.96, 0.996, lhF.x) - (1.0 - smoothstep(0.004, 0.04, lhF.x))) * 0.28 * stDetail;
      float chipEdge = primerRim * (chipScore - (chipThresh - 0.04));
      float pitG = (stTriNoise(stNp + vec3(0.05, 0.0, 0.0), stW, 5.6) - stTriNoise(stNp - vec3(0.05, 0.0, 0.0), stW, 5.6)) * 0.28 * chipMask * stFine;
      vec3 tangU = stW.x > max(stW.y, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 tangV = stW.y > max(stW.x, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      stBumpW = tangU * (dV - boltF.x * bolt * 1.6 + chipEdge * 3.2 + pitG)
              + tangV * (dH - boltF.y * bolt * 1.6 + chipEdge * 2.6);

      float intRough = mix(0.45, 0.93, rustFill);
      float intMetal = mix(0.62, 0.05, rustFill);
      stRoughFactor = mix(0.72 + 0.10 * chalk, 0.84, primerRim * 0.85);
      stRoughFactor = mix(stRoughFactor, intRough, chipMask);
      stRoughFactor = mix(stRoughFactor, 0.91, rustStreak * 0.55);

      stMetalFactor = mix(metalness, 0.10, primerRim * 0.85);
      stMetalFactor = mix(stMetalFactor, intMetal, chipMask);
      stMetalFactor = mix(stMetalFactor, 0.06, rustStreak * 0.55);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}

export interface GraniteCribMaterialOptions {
  color: THREE.ColorRepresentation;
  roughness?: number;
  waterlineY?: number;
}

/** Cyclopean cut-granite lighthouse crib pier with algae line, ice scour, efflorescence, and iron runoff. */
export function createWeatheredGraniteCribMaterial(opts: GraniteCribMaterialOptions): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color,
    roughness: opts.roughness ?? 0.88,
    metalness: 0.02,
  });
  const uWaterlineY = { value: opts.waterlineY ?? 0.0 };

  mat.customProgramCacheKey = () => 'shipsim-struct-granite-crib-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterlineY = uWaterlineY;
    shader.vertexShader = injectTriplanarVertex(shader.vertexShader);
    shader.fragmentShader = injectFragmentCommon(shader.fragmentShader, `uniform float uWaterlineY;`);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 stWn = normalize(vStructWorldNorm);
      vec3 stW = stTriWeights(stWn);
      vec3 stLp = mod(vStructWorldPos, 64.0);
      vec3 stNp = mod(vStructWorldPos, 512.0);
      float stFw = length(fwidth(vStructWorldPos));
      float stDetail = 1.0 - smoothstep(0.08, 0.85, stFw);
      float stFine = 1.0 - smoothstep(0.035, 0.32, stFw);
      float stVertMask = 1.0 - stW.y;

      float stRoughFactor = roughness;
      float stMetalFactor = metalness;
      vec3 stBumpW = vec3(0.0);

      // Running-bond cyclopean granite blocks (1.6 m x 0.64 m sides, 1.0 x 1.0 m top — divisors of 64.0 m).
      float vU = stW.x > stW.z ? stLp.z : stLp.x;
      float rowIdx = floor(stLp.y / 0.64);
      float rowOff = fract(rowIdx * 0.5) * 0.8;
      vec2 vGrid = vec2((vU + rowOff) / 1.6, stLp.y / 0.64);
      vec2 hGrid = stLp.xz / 1.0;
      vec2 gUv = stW.y > max(stW.x, stW.z) ? hGrid : vGrid;
      vec2 gCell = floor(gUv);
      vec2 gF = fract(gUv);

      float blkHash = gbHash12(gCell + vec2(stWn.x * 9.0 + stWn.z * 5.0, stWn.y * 3.0));
      vec3 gWarm = vec3(0.32, 0.25, 0.21);
      vec3 gMid = vec3(0.26, 0.25, 0.23);
      vec3 gDark = vec3(0.14, 0.14, 0.13);
      vec3 blkTint = blkHash < 0.45
        ? mix(gDark, gMid, blkHash / 0.45)
        : mix(gMid, gWarm, (blkHash - 0.45) / 0.55);

      float spallNoise = (stTriNoise(stNp + vec3(2.3, 6.7, -4.1), stW, 3.2) - 0.5) * 0.04;
      float mortarU = stEdgeBand(gF.x + spallNoise, 0.008, 0.042);
      float mortarV = stEdgeBand(gF.y + spallNoise, 0.016, 0.068);
      float mortar = max(mortarU, mortarV) * stDetail;

      float speckle = stTriNoise(stNp, stW, 6.5) * 0.55 + stTriNoise(stNp + vec3(7.1, -3.9, 5.2), stW, 12.0) * 0.45;
      float macro = stTriFbm(vStructWorldPos, stW, 0.11);

      vec3 gCol = mix(diffuseColor.rgb * 0.85, blkTint, 0.52) * (0.88 + 0.24 * macro);
      gCol *= 0.88 + 0.24 * speckle * stFine;
      gCol = mix(gCol, vec3(0.12, 0.11, 0.095), mortar * 0.78);

      // Live Lake Erie waterline weathering zones.
      float hWater = vStructWorldPos.y - uWaterlineY;
      float algae = (1.0 - smoothstep(0.18, 0.48, hWater)) * stVertMask;
      float splash = (1.0 - smoothstep(0.45, 2.20, hWater)) * (0.68 + 0.32 * gbNoise(vec2(vU * 0.75, hWater * 1.9))) * stVertMask;
      float efflor = smoothstep(2.55, 3.15, vStructWorldPos.y)
                   * smoothstep(0.55, 0.86, gbRotFbm(vec2(vU * 1.4, stNp.y * 0.6)))
                   * stVertMask;
      float ironRunoff = smoothstep(1.95, 3.95, vStructWorldPos.y)
                       * smoothstep(0.48, 0.82, gbRotFbm(vec2(vU * 1.9 + 5.1, stNp.y * 0.24)))
                       * stVertMask;

      gCol = mix(gCol, gCol * vec3(0.42, 0.52, 0.30), algae * 0.85);
      gCol = mix(gCol, gCol * vec3(0.56, 0.54, 0.50), splash * 0.58 * (1.0 - algae * 0.4));
      gCol = mix(gCol, vec3(0.76, 0.74, 0.68), efflor * 0.34 * stDetail);
      gCol = mix(gCol, vec3(0.36, 0.12, 0.03), ironRunoff * 0.45);
      diffuseColor.rgb = gCol;

      float bU = (smoothstep(0.93, 0.992, gF.x) - (1.0 - smoothstep(0.008, 0.07, gF.x))) * 0.35 * stDetail;
      float bV = (smoothstep(0.92, 0.990, gF.y) - (1.0 - smoothstep(0.010, 0.08, gF.y))) * 0.35 * stDetail;
      vec3 tangU = stW.x > max(stW.y, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
      vec3 tangV = stW.y > max(stW.x, stW.z) ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
      stBumpW = tangU * bU + tangV * bV;

      stRoughFactor = clamp(0.84 + 0.10 * macro + 0.08 * mortar, 0.74, 0.98);
      stRoughFactor = mix(stRoughFactor, 0.54, splash * 0.72);
      stRoughFactor = mix(stRoughFactor, 0.30, algae * 0.92);`,
    );
    shader.fragmentShader = injectStandardFooter(shader.fragmentShader);
  };
  return mat;
}
