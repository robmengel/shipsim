// Sky dome + sun/moonlight + pre-baked PMREM env maps + stars + dynamic FogExp2 atmosphere.

import * as THREE from 'three';
import { Sky as SkyMesh } from 'three/examples/jsm/objects/Sky.js';
import type { AtmosphereState, CoreTimeOfDayId } from '@shipsim/sim-core';
import { clamp, lerp } from '@shipsim/sim-core/sim/core/math';

export const HAZE_COLOR = new THREE.Color('#aebfcc');
const DAY_CLEAR_FOG = new THREE.Color('#aebfcc');
const DAY_THICK_FOG = new THREE.Color('#c8d2db');
const DUSK_FOG = new THREE.Color('#665d6e');
const NIGHT_CLEAR_FOG = new THREE.Color('#07101b');
const NIGHT_THICK_FOG = new THREE.Color('#13202e');

const DAY_SUN_COL = new THREE.Color('#fff5e4');
const DUSK_SUN_COL = new THREE.Color('#ff9a52');
const NIGHT_MOON_COL = new THREE.Color('#9db6db');

const DAY_HEMI_SKY = new THREE.Color('#bcd4ea');
const DAY_HEMI_GND = new THREE.Color('#2a3a44');
const DUSK_HEMI_SKY = new THREE.Color('#7a687c');
const DUSK_HEMI_GND = new THREE.Color('#1a2432');
const NIGHT_HEMI_SKY = new THREE.Color('#182a42');
const NIGHT_HEMI_GND = new THREE.Color('#09111b');

export class Sky {
  readonly mesh: SkyMesh;
  readonly stars: THREE.Points;
  readonly sunDir = new THREE.Vector3();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fogColor = HAZE_COLOR.clone();
  readonly sunLightColor = DAY_SUN_COL.clone();

  private readonly envMaps: Record<CoreTimeOfDayId, THREE.Texture>;
  private readonly starMat: THREE.PointsMaterial;
  private readonly skyShaderUniforms = {
    uNightFactor: { value: 0 },
    uFogFade: { value: 0 },
    uFogColor: { value: this.fogColor },
  };
  private currentEnvKey: CoreTimeOfDayId | null = null;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const phi = THREE.MathUtils.degToRad(90 - 28);
    const theta = THREE.MathUtils.degToRad(200);
    this.sunDir.set(Math.sin(phi) * Math.sin(theta), Math.cos(phi), -Math.sin(phi) * Math.cos(theta)).normalize();

    this.mesh = makeSky(this.sunDir, 30_000, this.skyShaderUniforms);
    scene.add(this.mesh);

    this.stars = buildStarDome(26_000);
    this.starMat = this.stars.material as THREE.PointsMaterial;
    scene.add(this.stars);

    this.sunLight = new THREE.DirectionalLight('#fff3e0', 2.2);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(1000);
    scene.add(this.sunLight, this.sunLight.target);

    this.hemi = new THREE.HemisphereLight('#bcd4ea', '#2a3a44', 0.6);
    scene.add(this.hemi);

    // Pre-bake 3 small PMREM env maps once so dusk/night switches cause zero GPU stalls.
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envMaps = {
      day: bakeEnvMap(pmrem, this.sunDir, 0, 0),
      dusk: bakeEnvMap(
        pmrem,
        new THREE.Vector3(Math.sin(THREE.MathUtils.degToRad(87)) * Math.sin(THREE.MathUtils.degToRad(262)), Math.cos(THREE.MathUtils.degToRad(87)), -Math.sin(THREE.MathUtils.degToRad(87)) * Math.cos(THREE.MathUtils.degToRad(262))).normalize(),
        0.35,
        0.2,
      ),
      night: bakeEnvMap(
        pmrem,
        new THREE.Vector3(Math.sin(THREE.MathUtils.degToRad(66)) * Math.sin(THREE.MathUtils.degToRad(215)), Math.cos(THREE.MathUtils.degToRad(66)), -Math.sin(THREE.MathUtils.degToRad(66)) * Math.cos(THREE.MathUtils.degToRad(215))).normalize(),
        1,
        0,
      ),
    };
    pmrem.dispose();

    scene.environment = this.envMaps.day;
    this.currentEnvKey = 'day';
    scene.fog = new THREE.FogExp2(this.fogColor, 0.00009);
    scene.background = this.fogColor;
  }

  /** Keep the sky and star domes centred on the camera. */
  follow(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
    this.stars.position.copy(camera.position);
  }

  updateAtmosphere(scene: THREE.Scene, renderer: THREE.WebGLRenderer, atmo: AtmosphereState): void {
    const night = atmo.nightFactor;
    const solarEl = atmo.solarElevationDeg;
    const fogDense = clamp((3000 - atmo.visibilityM) / 2600, 0, 1);

    // Azimuth measured clockwise from north (-Z), matching ShipSim ENU convention.
    const dayAzDeg = 95 + clamp((atmo.solarHour - 6) / 14, 0, 1) * 175;
    const activeEl = night > 0.72 ? THREE.MathUtils.degToRad(26) : THREE.MathUtils.degToRad(Math.max(solarEl, 0.5));
    const activeAz = THREE.MathUtils.degToRad(night > 0.72 ? 215 : dayAzDeg);
    const phi = Math.PI / 2 - activeEl;
    this.sunDir
      .set(Math.sin(phi) * Math.sin(activeAz), Math.cos(phi), -Math.sin(phi) * Math.cos(activeAz))
      .normalize();
    this.sunLight.position.copy(this.sunDir).multiplyScalar(1000);

    const skyU = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    if (skyU['sunPosition']) {
      (skyU['sunPosition'].value as THREE.Vector3).copy(this.sunDir);
    }

    const duskPeak = clamp(1 - Math.abs(solarEl - 2) / 10, 0, 1) * (1 - night * 0.65);

    const fogDensity = 1.978 / Math.max(120, atmo.visibilityM);
    const dayFog = DAY_CLEAR_FOG.clone().lerp(DAY_THICK_FOG, fogDense);
    const nightFog = NIGHT_CLEAR_FOG.clone().lerp(NIGHT_THICK_FOG, fogDense);
    this.fogColor.copy(dayFog).lerp(DUSK_FOG, duskPeak * 0.8).lerp(nightFog, night);

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(this.fogColor);
      scene.fog.density = fogDensity;
    }
    scene.background = this.fogColor;

    this.skyShaderUniforms.uNightFactor.value = night;
    this.skyShaderUniforms.uFogFade.value = clamp(
      fogDense * 0.88 + (atmo.resolvedFog === 'haze' ? 0.16 : 0),
      0,
      0.94,
    );

    const starVis = clamp((night - 0.35) / 0.55, 0, 1) * (1 - fogDense * 0.96);
    this.starMat.opacity = starVis * 0.88;
    this.stars.visible = starVis > 0.02;

    const dayCol = DAY_SUN_COL.clone().lerp(DUSK_SUN_COL, duskPeak * 0.92);
    this.sunLightColor.copy(dayCol).lerp(NIGHT_MOON_COL, night);
    this.sunLight.color.copy(this.sunLightColor);
    const fogSunAtten = 1 - fogDense * 0.55;
    this.sunLight.intensity = lerp(lerp(2.2, 1.45, duskPeak), 0.48, night) * fogSunAtten;

    this.hemi.color.copy(DAY_HEMI_SKY).lerp(DUSK_HEMI_SKY, duskPeak).lerp(NIGHT_HEMI_SKY, night);
    this.hemi.groundColor.copy(DAY_HEMI_GND).lerp(DUSK_HEMI_GND, duskPeak).lerp(NIGHT_HEMI_GND, night);
    this.hemi.intensity = lerp(lerp(0.6, 0.48, duskPeak), 0.36, night);

    if (this.currentEnvKey !== atmo.resolvedTimeOfDay) {
      this.currentEnvKey = atmo.resolvedTimeOfDay;
      scene.environment = this.envMaps[atmo.resolvedTimeOfDay];
    }

    renderer.toneMappingExposure = lerp(0.6, 0.8, night);
  }
}

function bakeEnvMap(
  pmrem: THREE.PMREMGenerator,
  sunDir: THREE.Vector3,
  nightFactor: number,
  fogFade: number,
): THREE.Texture {
  const envScene = new THREE.Scene();
  const u = {
    uNightFactor: { value: nightFactor },
    uFogFade: { value: fogFade },
    uFogColor: { value: DAY_CLEAR_FOG.clone().lerp(NIGHT_CLEAR_FOG, nightFactor) },
  };
  envScene.add(makeSky(sunDir, 50, u));
  const tex = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
  return tex;
}

function buildStarDome(radius: number): THREE.Points {
  const count = 1200;
  const pos = new Float32Array(count * 3);
  let seed = 0x51a7b39d;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const y = Math.abs(u) * 0.98 + 0.02;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    pos[i * 3] = r * Math.cos(theta) * radius;
    pos[i * 3 + 1] = y * radius;
    pos[i * 3 + 2] = r * Math.sin(theta) * radius;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: '#dce8fa',
    size: 1.6,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = -999;
  pts.frustumCulled = false;
  return pts;
}

function makeSky(
  sunDir: THREE.Vector3,
  scale: number,
  uniformsOut: {
    uNightFactor: { value: number };
    uFogFade: { value: number };
    uFogColor: { value: THREE.Color };
  },
): SkyMesh {
  const sky = new SkyMesh();
  sky.scale.setScalar(scale);
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  sky.material.depthWrite = false;
  sky.material.depthTest = false;
  const u = sky.material.uniforms;
  u['turbidity']!.value = 4;
  u['rayleigh']!.value = 1.6;
  u['mieCoefficient']!.value = 0.005;
  u['mieDirectionalG']!.value = 0.8;
  (u['sunPosition']!.value as THREE.Vector3).copy(sunDir);

  const mat = sky.material as THREE.ShaderMaterial;
  mat.uniforms.uNightFactor = uniformsOut.uNightFactor;
  mat.uniforms.uFogFade = uniformsOut.uFogFade;
  mat.uniforms.uFogColor = uniformsOut.uFogColor;
  mat.fragmentShader =
    `uniform float uNightFactor;\nuniform float uFogFade;\nuniform vec3 uFogColor;\n` +
    mat.fragmentShader.replace(
      'gl_FragColor = vec4( retColor, 1.0 );',
      `vec3 dayRgb = retColor * (1.0 - uNightFactor * 0.92) + vec3(0.015, 0.028, 0.052) * uNightFactor;
       gl_FragColor = vec4(mix(dayRgb, uFogColor, uFogFade), 1.0);`,
    );
  return sky;
}
