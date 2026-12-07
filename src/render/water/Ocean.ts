// GPU ocean surface with 16-component Gerstner/Airy waves matching sim/environment/Waves.ts,
// radially-warped grid (dense near camera, 40 km to horizon), shoreline attenuation, whitecaps,
// bathymetry shoal tint, inland discard, and logarithmic depth compatibility.

import * as THREE from 'three';
import type { DepthField, GridBounds } from '../../sim/bathymetry/DepthField';
import { N_WAVE_COMPONENTS, type WaveComponent } from '../../sim/environment/Waves';
import type { Geo } from '../../sim/world/Geo';

const DEPTH_ENCODING_MAX_M = 12;

const vert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
#define MAX_WAVES 16
uniform float uTime;
uniform int uWaveCount;
uniform vec4 uWaveA[MAX_WAVES]; // (dirEast, dirNorth, amp, k)
uniform vec4 uWaveB[MAX_WAVES]; // (omega, phase, steepness, unused)
uniform sampler2D uBathyTex;
uniform vec4 uBathyBounds; // (xMin, zMin, invWidth, invDepth)
uniform float uHasBathy;
uniform float uPoolSplitActive;
uniform vec4 uPoolAxis;   // (axisE, axisN, upperElevM, 0)
uniform vec4 uPoeCutout;  // (sMin, sMax, tMin, tMax)
uniform vec4 uMacCutout;  // (sMin, sMax, tMin, tMax)
varying vec3 vWorld;
varying float vEta;

void main() {
  vec4 baseWp = modelMatrix * vec4(position, 1.0);

  float shoreAtten = 1.0;
  if (uHasBathy > 0.5) {
    vec2 buv = (baseWp.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      shoreAtten = smoothstep(0.3, 2.2, bathy.r * 12.0) * (1.0 - bathy.g);
    }
  }

  vec2 enu = vec2(baseWp.x, -baseWp.z);
  if (uPoolSplitActive > 0.5) {
    float s = dot(enu, uPoolAxis.xy);
    float t = dot(enu, vec2(uPoolAxis.y, -uPoolAxis.x));
    baseWp.y += uPoolAxis.z * smoothstep(3.0, -3.0, s);
    if (abs(s) < 680.0 && t > -85.0 && t < 115.0) {
      shoreAtten *= 0.12;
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
uniform float uTime;
uniform int uWaveCount;
uniform float uHs;
uniform vec4 uWaveA[MAX_WAVES];
uniform vec4 uWaveB[MAX_WAVES];
uniform vec3 uDeep;
uniform vec3 uMidShoal;
uniform vec3 uNearShore;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uGrid;
uniform sampler2D uBathyTex;
uniform vec4 uBathyBounds;
uniform float uHasBathy;
uniform float uPoolSplitActive;
uniform vec4 uPoolAxis;
uniform vec4 uPoeCutout;
uniform vec4 uMacCutout;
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

float gridLine(vec2 p, float spacing) {
  vec2 c = p / spacing;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  return 1.0 - min(min(g.x, g.y), 1.0);
}

void main() {
  if (uPoolSplitActive > 0.5) {
    vec2 wEnu = vec2(vWorld.x, -vWorld.z);
    float fs = dot(wEnu, uPoolAxis.xy);
    float ft = dot(wEnu, vec2(uPoolAxis.y, -uPoolAxis.x));
    bool inPoe = fs > uPoeCutout.x && fs < uPoeCutout.y && ft > uPoeCutout.z && ft < uPoeCutout.w;
    bool inMac = fs > uMacCutout.x && fs < uMacCutout.y && ft > uMacCutout.z && ft < uMacCutout.w;
    if (inPoe || inMac) discard;
  }

  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  vec3 waterDeep = uDeep;
  float shoreAtten = 1.0;
  if (uHasBathy > 0.5) {
    vec2 buv = (vWorld.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      if (bathy.g > 0.95) discard;
      float depthM = bathy.r * 12.0;
      shoreAtten = smoothstep(0.3, 2.2, depthM);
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
  float spec = pow(max(dot(R, uSunDir), 0.0), 350.0);
  col += uSunColor * spec * 6.0;

  // Whitecaps on steep storm/gale crests.
  if (uHs > 1.0) {
    float crest = smoothstep(0.32 * uHs, 0.72 * uHs, vEta);
    float steep = smoothstep(0.24, 0.56, length(waveSl));
    float foam = clamp(crest * 0.65 + steep * 0.65, 0.0, 1.0) * smoothstep(1.0, 3.0, uHs);
    col = mix(col, vec3(0.91, 0.95, 0.97), foam * 0.72 * shoreAtten * waveDistFade);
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

      let sum = 0;
      let weight = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const neighbor = idx + (dr * width + dc) * 4;
          if (source[neighbor + 1] > 0) continue;
          const tapWeight = dr === 0 && dc === 0 ? 0.4 : dr === 0 || dc === 0 ? 0.08 : 0.07;
          sum += source[neighbor] * tapWeight;
          weight += tapWeight;
        }
      }
      const depth = Math.round(sum / weight);
      pixels[idx] = depth;
      pixels[idx + 2] = depth;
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

  constructor(scene: THREE.Scene, sunDir: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
    this.bathyTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this.bathyTex.needsUpdate = true;

    this.waveA = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());
    this.waveB = Array.from({ length: N_WAVE_COMPONENTS }, () => new THREE.Vector4());

    this.uniforms = {
      uTime: { value: 0 },
      uWaveCount: { value: 0 },
      uHs: { value: 0 },
      uWaveA: { value: this.waveA },
      uWaveB: { value: this.waveB },
      uDeep: { value: new THREE.Color('#0d2d3b') },
      uMidShoal: { value: new THREE.Color('#194a52') },
      uNearShore: { value: new THREE.Color('#2f5c4e') },
      uHorizon: { value: new THREE.Color('#b8c8d4') },
      uZenith: { value: new THREE.Color('#4f7fa8') },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color('#fff1d6') },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uGrid: { value: 1 },
      uBathyTex: { value: this.bathyTex },
      uBathyBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
      uHasBathy: { value: 0 },
      uPoolSplitActive: { value: 0 },
      uPoolAxis: { value: new THREE.Vector4(1, 0, 0, 0) },
      uPoeCutout: { value: new THREE.Vector4(0, 0, 0, 0) },
      uMacCutout: { value: new THREE.Vector4(0, 0, 0, 0) },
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

  setWaveComponents(components: readonly WaveComponent[], hsM: number): void {
    const count = Math.min(components.length, N_WAVE_COMPONENTS);
    this.uniforms['uWaveCount']!.value = count;
    this.uniforms['uHs']!.value = hsM;
    for (let i = 0; i < count; i++) {
      const c = components[i]!;
      this.waveA[i]!.set(c.dirEast, c.dirNorth, c.amp, c.k);
      this.waveB[i]!.set(c.omega, c.phase, c.steepness, 0);
    }
  }

  setBathymetry(df: DepthField, geo: Geo, waterLevelM = 0, bounds?: GridBounds): void {
    const m = df.manifest;
    const b = bounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
    const rows = b.r1 - b.r0 + 1;
    const cols = b.c1 - b.c0 + 1;
    const pixels = new Uint8Array(cols * rows * 4);
    for (let ir = 0; ir < rows; ir++) {
      const r = b.r0 + ir;
      for (let ic = 0; ic < cols; ic++) {
        const c = b.c0 + ic;
        const elev = df.sampleGrid(r, c);
        const depth = elev === null ? DEPTH_ENCODING_MAX_M : Math.max(0, waterLevelM - elev);
        const enc = Math.round(Math.min(Math.max(depth / DEPTH_ENCODING_MAX_M, 0), 1) * 255);
        const idx = (ir * cols + ic) * 4;
        pixels[idx] = enc;
        pixels[idx + 1] = elev !== null && elev - waterLevelM > 0.55 ? 255 : 0;
        pixels[idx + 2] = enc;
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

  setGrid(on: boolean): void {
    this.uniforms['uGrid']!.value = on ? 1 : 0;
  }

  setPoolSplit(
    config: {
      axisE: number;
      axisN: number;
      upperElevM: number;
      poeCutout: [number, number, number, number];
      macCutout: [number, number, number, number];
    } | null,
  ): void {
    if (!config) {
      this.uniforms['uPoolSplitActive']!.value = 0;
      return;
    }
    this.uniforms['uPoolSplitActive']!.value = 1;
    (this.uniforms['uPoolAxis']!.value as THREE.Vector4).set(config.axisE, config.axisN, config.upperElevM, 0);
    (this.uniforms['uPoeCutout']!.value as THREE.Vector4).set(...config.poeCutout);
    (this.uniforms['uMacCutout']!.value as THREE.Vector4).set(...config.macCutout);
  }
}
