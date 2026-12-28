// Close-range pooled 3D spray & mist particles for bow waves, planing chines/rooster tails,
// and steep breaking open-water wave crests.

import * as THREE from 'three';
import { sampleWave, type WaveComponent } from '@shipsim/sim-core/sim/environment/Waves';
import type { VesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';

const sprayVert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
attribute float aAlpha;
uniform float uPixelRatio;
varying float vAlpha;
varying float vDist;

void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vAlpha = aAlpha;
  vDist = length(mv.xyz);
  gl_PointSize = clamp(aSize * 460.0 * uPixelRatio / max(-mv.z, 1.5), 1.5, 42.0);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}
`;

const sprayFrag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying float vAlpha;
varying float vDist;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 c = gl_PointCoord - vec2(0.5);
  float r2 = dot(c, c);
  if (r2 > 0.25) discard;
  float soft = pow(max(0.0, 1.0 - r2 * 4.0), 1.65);
  float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
  vec3 col = mix(uColor, uFogColor, fog);
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(col, soft * vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class WaveSpray {
  readonly points: THREE.Points;
  private readonly maxCount: number;
  private readonly positions: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly velX: Float32Array;
  private readonly velY: Float32Array;
  private readonly velZ: Float32Array;
  private readonly ages: Float32Array;
  private readonly lives: Float32Array;
  private readonly baseSizes: Float32Array;
  private readonly baseAlphas: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private readonly alphaAttr: THREE.BufferAttribute;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private cursor = 0;
  private rngState = 0x5f3759df;
  private windDirE = 0.7;
  private windDirN = 0.7;

  constructor(scene: THREE.Scene, isCoarse = false) {
    this.maxCount = isCoarse ? 200 : 480;
    this.positions = new Float32Array(this.maxCount * 3);
    this.sizes = new Float32Array(this.maxCount);
    this.alphas = new Float32Array(this.maxCount);
    this.velX = new Float32Array(this.maxCount);
    this.velY = new Float32Array(this.maxCount);
    this.velZ = new Float32Array(this.maxCount);
    this.ages = new Float32Array(this.maxCount);
    this.lives = new Float32Array(this.maxCount);
    this.baseSizes = new Float32Array(this.maxCount);
    this.baseAlphas = new Float32Array(this.maxCount);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);

    const pr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, isCoarse ? 1.5 : 2) : 1;
    this.uniforms = {
      uPixelRatio: { value: pr },
      uColor: { value: new THREE.Color('#eef5f8') },
      uFogColor: { value: new THREE.Color('#b8c8d4') },
      uFogDensity: { value: 0.00009 },
    };

    const mat = new THREE.ShaderMaterial({
      vertexShader: sprayVert,
      fragmentShader: sprayFrag,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  private spawn(
    east: number,
    y: number,
    north: number,
    ve: number,
    vy: number,
    vn: number,
    size: number,
    alpha: number,
    life: number,
  ): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    this.positions[i * 3] = east;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = -north;
    this.velX[i] = ve;
    this.velY[i] = vy;
    this.velZ[i] = -vn;
    this.ages[i] = 0;
    this.lives[i] = life;
    this.baseSizes[i] = size;
    this.baseAlphas[i] = alpha;
    this.sizes[i] = size;
    this.alphas[i] = alpha;
  }

  setAtmosphere(
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    fogDensity: number,
    nightFactor: number,
  ): void {
    const col = this.uniforms['uColor']!.value as THREE.Color;
    col.set('#eef5f8').multiplyScalar(1 - 0.62 * nightFactor).lerp(sunColor, 0.14 * (1 - nightFactor));
    (this.uniforms['uFogColor']!.value as THREE.Color).copy(fogColor);
    this.uniforms['uFogDensity']!.value = fogDensity;
  }

  clear(): void {
    this.lives.fill(0);
    this.alphas.fill(0);
    this.alphaAttr.needsUpdate = true;
  }

  update(
    sources: readonly VesselWakeSource[],
    waveComponents: readonly WaveComponent[],
    hsM: number,
    simTime: number,
    realDt: number,
    camera: THREE.Camera,
  ): void {
    const dt = Math.min(Math.max(realDt, 0), 0.08);
    if (dt <= 0) return;

    // Update dominant wind/wave direction for downwind drift.
    if (waveComponents.length > 0) {
      let wx = 0;
      let wy = 0;
      for (let i = 0; i < waveComponents.length; i++) {
        const c = waveComponents[i]!;
        wx += c.dirEast * c.amp;
        wy += c.dirNorth * c.amp;
      }
      const wl = Math.hypot(wx, wy);
      if (wl > 1e-4) {
        this.windDirE = wx / wl;
        this.windDirN = wy / wl;
      }
    }

    // Step existing droplets.
    const windSpeed = 1.2 + Math.min(hsM, 5) * 1.4;
    const wvx = this.windDirE * windSpeed;
    const wvz = -this.windDirN * windSpeed;
    const drag = Math.exp(-1.7 * dt);
    let anyAlive = false;

    for (let i = 0; i < this.maxCount; i++) {
      const life = this.lives[i]!;
      if (life <= 0) continue;
      const age = this.ages[i]! + dt;
      if (age >= life) {
        this.lives[i] = 0;
        this.alphas[i] = 0;
        continue;
      }
      anyAlive = true;
      this.ages[i] = age;
      const t = age / life;

      let vx = this.velX[i]!;
      let vy = this.velY[i]!;
      let vz = this.velZ[i]!;
      vx = wvx + (vx - wvx) * drag;
      vz = wvz + (vz - wvz) * drag;
      vy = vy * drag - 6.2 * dt;
      this.velX[i] = vx;
      this.velY[i] = vy;
      this.velZ[i] = vz;

      const py = Math.max(-0.2, this.positions[i * 3 + 1]! + vy * dt);
      this.positions[i * 3] = this.positions[i * 3]! + vx * dt;
      this.positions[i * 3 + 1] = py;
      this.positions[i * 3 + 2] = this.positions[i * 3 + 2]! + vz * dt;

      const fadeIn = Math.min(1, t * 7);
      const fadeOut = (1 - t) * (1 - t);
      this.sizes[i] = this.baseSizes[i]! * (0.75 + 1.55 * t);
      this.alphas[i] = this.baseAlphas[i]! * fadeIn * fadeOut;
    }

    const camE = camera.position.x;
    const camN = -camera.position.z;

    // Emit bow shoulder, chine, and rooster-tail spray for nearby active vessels.
    for (let sIdx = 0; sIdx < sources.length; sIdx++) {
      const s = sources[sIdx]!;
      const speed = Math.abs(s.uMs);
      if (speed < 1.2) continue;
      const distCam = Math.hypot(s.east - camE, s.north - camN);
      if (distCam > 320 + s.lengthM * 0.6) continue;

      const L = s.lengthM;
      const B = s.beamM;
      const sp = s.sinPsi;
      const cp = s.cosPsi;

      // Port & starboard bow shoulders.
      if (!s.suppressBowWave && s.uMs > 1.2) {
        const rate = Math.min(60, (5 + speed * 2.2) * (0.65 + Math.min(hsM, 4) * 0.35));
        const expected = rate * dt;
        const count = Math.floor(expected) + (this.rand() < expected % 1 ? 1 : 0);
        for (let k = 0; k < count; k++) {
          const side = this.rand() < 0.5 ? -1 : 1;
          const lx = (0.31 + this.rand() * 0.16) * L;
          const taper = Math.max(0.18, Math.sqrt(Math.max(0, 1 - ((lx / (0.5 * L) - 0.52) / 0.48) ** 2)));
          const ly = side * (0.48 * B * taper + 0.35);
          const pe = s.east + lx * sp + ly * cp;
          const pn = s.north + lx * cp - ly * sp;
          const outV = side * (1.2 + speed * 0.36 + this.rand() * 1.4);
          const fwdV = speed * (0.18 + this.rand() * 0.25);
          const upV = 1.6 + speed * 0.22 + Math.min(hsM, 4) * 0.55 + this.rand() * 1.6;
          this.spawn(
            pe,
            0.35 + this.rand() * 0.45,
            pn,
            fwdV * sp + outV * cp,
            upV,
            fwdV * cp - outV * sp,
            1.5 + Math.min(B * 0.1, 2.2) + this.rand() * 1.3,
            0.48 + Math.min(speed / 14, 0.34),
            0.7 + this.rand() * 0.75,
          );
          anyAlive = true;
        }
      }

      // Planing hull chine spray & transom rooster-tail mist.
      if (s.planingFactor > 0.1 && s.uMs > 3.0) {
        const expected = (12 + 24 * s.planingFactor) * dt;
        const count = Math.floor(expected) + (this.rand() < expected % 1 ? 1 : 0);
        for (let k = 0; k < count; k++) {
          const isRooster = this.rand() < 0.45;
          if (isRooster) {
            const lx = (-0.52 - this.rand() * 0.3) * L;
            const ly = (this.rand() - 0.5) * 0.32 * B;
            const pe = s.east + lx * sp + ly * cp;
            const pn = s.north + lx * cp - ly * sp;
            const outV = (this.rand() - 0.5) * 2.2;
            const backV = -speed * 0.12;
            this.spawn(
              pe,
              0.45 + this.rand() * 0.4,
              pn,
              backV * sp + outV * cp,
              2.2 + s.planingFactor * 2.4 + this.rand() * 1.6,
              backV * cp - outV * sp,
              2.0 + this.rand() * 1.8,
              0.56,
              0.8 + this.rand() * 0.75,
            );
          } else {
            const side = this.rand() < 0.5 ? -1 : 1;
            const lx = (-0.1 + this.rand() * 0.45) * L;
            const ly = side * (0.48 * B + 0.3);
            const pe = s.east + lx * sp + ly * cp;
            const pn = s.north + lx * cp - ly * sp;
            const outV = side * (2.6 + speed * 0.25 + this.rand() * 1.5);
            this.spawn(
              pe,
              0.25 + this.rand() * 0.2,
              pn,
              outV * cp,
              1.3 + this.rand() * 1.6,
              -outV * sp,
              0.9 + this.rand() * 0.9,
              0.3,
              0.55 + this.rand() * 0.45,
            );
          }
          anyAlive = true;
        }
      }
    }

    // Emit wind-driven mist off steep nearby open-water wave crests.
    if (hsM > 1.3 && waveComponents.length > 0 && camera.position.y < 140) {
      const crestTrials = Math.min(8, Math.round(2 + (hsM - 1.3) * 1.8));
      for (let i = 0; i < crestTrials; i++) {
        if (this.rand() > 0.45) continue;
        const ang = this.rand() * Math.PI * 2;
        const rad = 18 + this.rand() * 185;
        const e = camE + Math.cos(ang) * rad;
        const n = camN + Math.sin(ang) * rad;
        const w = sampleWave(waveComponents, e, n, simTime);
        const slope = Math.hypot(w.slopeEast, w.slopeNorth);
        if (w.eta > 0.42 * hsM && slope > 0.14) {
          this.spawn(
            e + (this.rand() - 0.5) * 3,
            w.eta + 0.15,
            n + (this.rand() - 0.5) * 3,
            this.windDirE * (windSpeed + 1.5) + (this.rand() - 0.5) * 1.2,
            1.2 + Math.min(hsM, 5) * 0.35 + this.rand() * 0.9,
            this.windDirN * (windSpeed + 1.5) + (this.rand() - 0.5) * 1.2,
            1.5 + Math.min(hsM * 0.45, 2.2) + this.rand() * 1.2,
            0.22 + Math.min((hsM - 1.3) * 0.06, 0.2),
            0.85 + this.rand() * 0.75,
          );
          anyAlive = true;
        }
      }
    }

    if (anyAlive) {
      this.posAttr.needsUpdate = true;
      this.sizeAttr.needsUpdate = true;
      this.alphaAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
