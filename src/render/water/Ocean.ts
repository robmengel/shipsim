// Water surface. Step 1: physically flat water with cosmetic ripple normals, a fresnel
// sky reflection, sun glint, and a faint world-space grid so you can perceive speed.
// Later this will evaluate the SAME spectral wave components as sim/environment/Waves.

import * as THREE from 'three';

const vert = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const frag = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uGrid;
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

  vec3 col = mix(uDeep, skyCol, fres);
  float spec = pow(max(dot(R, uSunDir), 0.0), 350.0);
  col += uSunColor * spec * 6.0;

  // Reference grid: 100 m minor, 1 km major; fades with distance.
  float gfade = (1.0 - smoothstep(300.0, 2500.0, dist)) * uGrid;
  float g = max(gridLine(vWorld.xz, 100.0) * 0.5, gridLine(vWorld.xz, 1000.0));
  col = mix(col, col * 1.25 + vec3(0.02, 0.03, 0.035), g * gfade * 0.6);

  float fog = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  col = mix(col, uFogColor, fog);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Ocean {
  readonly mesh: THREE.Mesh;
  private readonly uniforms: Record<string, THREE.IUniform>;

  constructor(scene: THREE.Scene, sunDir: THREE.Vector3, fogColor: THREE.Color, fogDensity: number) {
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
    };
    const geo = new THREE.PlaneGeometry(80_000, 80_000, 1, 1);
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

  update(time: number, camera: THREE.Camera): void {
    this.uniforms['uTime']!.value = time;
    // Follow the camera in XZ; the shader works in world space so nothing swims.
    this.mesh.position.set(camera.position.x, 0, camera.position.z);
  }

  setGrid(on: boolean): void {
    this.uniforms['uGrid']!.value = on ? 1 : 0;
  }
}
