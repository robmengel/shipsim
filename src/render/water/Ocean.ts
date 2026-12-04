// Water surface. Evaluates cosmetic ripples (Nyquist-filtered), Fresnel sky reflection,
// sun glint, speed-reference grid, and shoal-water depth tint from loaded bathymetry.

import * as THREE from 'three';
import type { DepthField } from '../../sim/bathymetry/DepthField';
import type { Geo } from '../../sim/world/Geo';

const vert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  #include <logdepthbuf_vertex>
}`;

const frag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uGrid;
uniform sampler2D uBathyTex;
uniform vec4 uBathyBounds; // (xMin, zMin, invWidth, invDepth)
uniform float uHasBathy;
varying vec3 vWorld;

// Cosmetic ripple slope field: a few directional sines, attenuated before pixel Nyquist.
vec2 rippleSlope(vec2 p, float t, float fw) {
  vec2 s = vec2(0.0);
  const int N = 6;
  for (int i = 0; i < N; i++) {
    float fi = float(i);
    float ang = fi * 2.399 + 0.6;
    vec2 d = vec2(cos(ang), sin(ang));
    float k = 0.35 * pow(1.55, fi);           // wavenumber (rad/m)
    float w = sqrt(9.81 * k);                  // deep-water dispersion
    float a = 0.035 / pow(1.55, fi);           // amplitude
    float ph = dot(d, p) * k - w * t + fi * 1.7;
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
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;

  // Fade ripples with distance and fragment footprint to avoid moire aliasing.
  float fw = max(length(fwidth(vWorld.xz)), 1e-3);
  float rippleFade = 1.0 - smoothstep(200.0, 3000.0, dist);
  vec2 sl = rippleSlope(vWorld.xz, uTime, fw) * rippleFade;
  vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));

  vec3 R = reflect(-V, N);
  float ry = clamp(R.y, 0.0, 1.0);
  vec3 skyCol = mix(uHorizon, uZenith, pow(ry, 0.6));

  float cosT = clamp(dot(N, V), 0.0, 1.0);
  float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);

  vec3 waterDeep = uDeep;
  if (uHasBathy > 0.5) {
    vec2 buv = (vWorld.xz - uBathyBounds.xy) * uBathyBounds.zw;
    if (buv.x >= 0.0 && buv.x <= 1.0 && buv.y >= 0.0 && buv.y <= 1.0) {
      vec4 bathy = texture2D(uBathyTex, buv);
      if (bathy.g > 0.95) discard;
      float depthM = bathy.r * 10.0;
      float shoal = 1.0 - smoothstep(1.2, 6.5, depthM);
      vec3 midShoal = vec3(0.122, 0.278, 0.267);  // #1f4744
      vec3 nearShore = vec3(0.220, 0.345, 0.271); // #385845
      vec3 shoalCol = mix(midShoal, nearShore, clamp((3.0 - depthM) / 1.8, 0.0, 1.0));
      waterDeep = mix(uDeep, shoalCol, shoal);
    }
  }

  vec3 col = mix(waterDeep, skyCol, fres);
  float spec = pow(max(dot(R, uSunDir), 0.0), 350.0);
  col += uSunColor * spec * 6.0;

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

export class Ocean {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private bathyTex: THREE.DataTexture;

  constructor(scene: THREE.Scene, sunDir: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
    this.bathyTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    this.bathyTex.needsUpdate = true;

    this.uniforms = {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color('#0d2a36') },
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
    };
    const geo = new THREE.PlaneGeometry(80_000, 80_000, 128, 128);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  setBathymetry(df: DepthField, geo: Geo): void {
    const m = df.manifest;
    const pixels = new Uint8Array(m.cols * m.rows * 4);
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        const elev = df.sampleGrid(r, c);
        const depth = elev === null ? 10 : Math.max(0, -elev);
        const enc = Math.round(Math.min(Math.max(depth / 10, 0), 1) * 255);
        const idx = (r * m.cols + c) * 4;
        pixels[idx] = enc;
        pixels[idx + 1] = elev !== null && elev > 0.8 ? 255 : 0;
        pixels[idx + 2] = enc;
        pixels[idx + 3] = 255;
      }
    }
    this.bathyTex.dispose();
    this.bathyTex = new THREE.DataTexture(pixels, m.cols, m.rows, THREE.RGBAFormat);
    this.bathyTex.magFilter = THREE.LinearFilter;
    this.bathyTex.minFilter = THREE.LinearFilter;
    this.bathyTex.wrapS = THREE.ClampToEdgeWrapping;
    this.bathyTex.wrapT = THREE.ClampToEdgeWrapping;
    this.bathyTex.needsUpdate = true;

    const [westE, northN] = geo.toLocal({ lat: m.ulLat, lon: m.ulLon });
    const [eastE, southN] = geo.toLocal({
      lat: m.ulLat - (m.rows - 1) * m.dLat,
      lon: m.ulLon + (m.cols - 1) * m.dLon,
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
    // Snap mesh XZ to its 625 m vertex grid so water triangles stay fixed in world space.
    const step = 625;
    this.mesh.position.set(
      Math.round(camera.position.x / step) * step,
      0,
      Math.round(camera.position.z / step) * step,
    );
  }

  setGrid(on: boolean): void {
    this.uniforms['uGrid']!.value = on ? 1 : 0;
  }
}
