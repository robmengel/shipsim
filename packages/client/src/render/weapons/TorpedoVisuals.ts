// 3D visuals for running Mk 14 torpedoes, surface bubble wakes, impact geysers/explosions, and sinking vessel smoke/boil.

import * as THREE from 'three';
import type {
  TorpedoExplosionSnapshot,
  TorpedoSnapshot,
  VesselSnapshot,
} from '@shipsim/sim-core/shared/types';

const MAX_TRAIL_PTS = 72;
const TRAIL_SAMPLE_DIST_M = 2.4;
const EXPLOSION_VISUAL_LIFETIME_S = 5.5;
const DAMAGE_PARTICLE_CAP = 120;

interface TrailSample {
  x: number;
  z: number;
  rx: number;
  rz: number;
  distM: number;
}

interface TorpedoMeshState {
  group: THREE.Group;
  propA: THREE.Object3D;
  propB: THREE.Object3D;
  churnMesh: THREE.Mesh;
  trailMesh: THREE.Mesh;
  trailPos: Float32Array;
  trailCol: Float32Array;
  trailAlpha: Float32Array;
  samples: TrailSample[];
  totalDistM: number;
  lastX: number;
  lastZ: number;
}

interface ExplosionEffect {
  id: number;
  group: THREE.Group;
  coreGeyser: THREE.Mesh;
  outerMist: THREE.Mesh;
  flash: THREE.Mesh;
  shockRing: THREE.Mesh;
  smokePuffs: { mesh: THREE.Mesh; vx: number; vy: number; vz: number; baseScale: number }[];
  intensity: number;
  ageS: number;
}

interface DamageParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vx: number;
  vy: number;
  vz: number;
  ageS: number;
  lifeS: number;
  baseScale: number;
  isSmoke: boolean;
}

function makeSoftCircleTexture(innerHex: string, outerRgba: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, innerHex);
  grad.addColorStop(0.55, innerHex);
  grad.addColorStop(1, outerRgba);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class TorpedoVisuals {
  readonly group = new THREE.Group();
  private readonly torpedoes = new Map<number, TorpedoMeshState>();
  private readonly explosions: ExplosionEffect[] = [];
  private readonly seenExplosionIds = new Set<number>();
  private readonly damageParticles: DamageParticle[] = [];
  private readonly damageEmitAccum = new Map<string, number>();

  // Shared geometries & materials
  private readonly bodyGeo: THREE.CylinderGeometry;
  private readonly noseGeo: THREE.SphereGeometry;
  private readonly tailGeo: THREE.CylinderGeometry;
  private readonly finGeo: THREE.BoxGeometry;
  private readonly propBladeGeo: THREE.BoxGeometry;
  private readonly churnGeo: THREE.PlaneGeometry;
  private readonly geyserCoreGeo: THREE.CylinderGeometry;
  private readonly geyserMistGeo: THREE.CylinderGeometry;
  private readonly flashGeo: THREE.SphereGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly puffGeo: THREE.SphereGeometry;

  private readonly bodyMat: THREE.MeshStandardMaterial;
  private readonly noseMat: THREE.MeshStandardMaterial;
  private readonly brassMat: THREE.MeshStandardMaterial;
  private readonly churnMat: THREE.MeshBasicMaterial;
  private readonly smokePoolGeo: THREE.SphereGeometry;
  private readonly foamTex: THREE.CanvasTexture | null;

  constructor() {
    this.bodyGeo = new THREE.CylinderGeometry(0.38, 0.38, 4.4, 12);
    this.bodyGeo.rotateX(Math.PI / 2);
    this.noseGeo = new THREE.SphereGeometry(0.38, 12, 10);
    this.tailGeo = new THREE.CylinderGeometry(0.38, 0.14, 1.5, 10);
    this.tailGeo.rotateX(Math.PI / 2);
    this.finGeo = new THREE.BoxGeometry(1.15, 0.08, 0.72);
    this.propBladeGeo = new THREE.BoxGeometry(0.95, 0.14, 0.08);
    this.churnGeo = new THREE.PlaneGeometry(3.2, 7.6);
    this.churnGeo.rotateX(-Math.PI / 2);
    this.geyserCoreGeo = new THREE.CylinderGeometry(1.2, 4.4, 1, 14, 1, true);
    this.geyserMistGeo = new THREE.CylinderGeometry(3.2, 6.2, 1, 14, 1, true);
    this.flashGeo = new THREE.SphereGeometry(1, 12, 10);
    this.ringGeo = new THREE.RingGeometry(0.72, 1.0, 32);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.puffGeo = new THREE.SphereGeometry(1, 8, 6);
    this.smokePoolGeo = new THREE.SphereGeometry(1, 7, 5);

    this.bodyMat = new THREE.MeshStandardMaterial({
      color: '#4c5442',
      roughness: 0.42,
      metalness: 0.55,
    });
    this.noseMat = new THREE.MeshStandardMaterial({
      color: '#b8843f',
      roughness: 0.35,
      metalness: 0.65,
    });
    this.brassMat = new THREE.MeshStandardMaterial({
      color: '#d4a64a',
      roughness: 0.28,
      metalness: 0.8,
    });
    this.foamTex = makeSoftCircleTexture('rgba(242,250,255,0.92)', 'rgba(242,250,255,0)');
    this.churnMat = new THREE.MeshBasicMaterial({
      color: 0xf4fbff,
      map: this.foamTex ?? undefined,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
  }

  private createTorpedoState(t: TorpedoSnapshot): TorpedoMeshState {
    const grp = new THREE.Group();
    const hull = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    const nose = new THREE.Mesh(this.noseGeo, this.noseMat);
    nose.position.set(0, 0, -2.2);
    const tail = new THREE.Mesh(this.tailGeo, this.bodyMat);
    tail.position.set(0, 0, 2.95);
    const finH = new THREE.Mesh(this.finGeo, this.bodyMat);
    finH.position.set(0, 0, 3.0);
    const finV = new THREE.Mesh(this.finGeo, this.bodyMat);
    finV.rotation.z = Math.PI / 2;
    finV.position.set(0, 0, 3.0);
    const propA = new THREE.Mesh(this.propBladeGeo, this.brassMat);
    propA.position.set(0, 0, 3.55);
    const propB = new THREE.Mesh(this.propBladeGeo, this.brassMat);
    propB.position.set(0, 0, 3.74);
    propB.rotation.z = Math.PI / 2;

    const churnMesh = new THREE.Mesh(this.churnGeo, this.churnMat);
    churnMesh.position.set(0, 1.32, 1.4);
    grp.add(hull, nose, tail, finH, finV, propA, propB, churnMesh);

    const vertCount = MAX_TRAIL_PTS * 2;
    const trailPos = new Float32Array(vertCount * 3);
    const trailCol = new Float32Array(vertCount * 3);
    const trailAlpha = new Float32Array(vertCount);
    const trailIndices: number[] = [];
    for (let i = 0; i < MAX_TRAIL_PTS - 1; i++) {
      const a = i * 2;
      trailIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
    trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlpha, 1));
    trailGeo.setIndex(trailIndices);
    trailGeo.setDrawRange(0, 0);

    const trailMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexColors: true,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = aAlpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          gl_FragColor = vec4(vColor, vAlpha);
        }
      `,
    });
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.frustumCulled = false;

    this.group.add(grp, trailMesh);

    const x = t.east;
    const z = -t.north;
    const rx = Math.cos(t.heading);
    const rz = Math.sin(t.heading);
    return {
      group: grp,
      propA,
      propB,
      churnMesh,
      trailMesh,
      trailPos,
      trailCol,
      trailAlpha,
      samples: [{ x, z, rx, rz, distM: 0 }],
      totalDistM: 0,
      lastX: x,
      lastZ: z,
    };
  }

  private updateTrailMesh(st: TorpedoMeshState, t: TorpedoSnapshot): void {
    const x = t.east;
    const z = -t.north;
    const rx = Math.cos(t.heading);
    const rz = Math.sin(t.heading);
    const backE = -Math.sin(t.heading);
    const backZ = Math.cos(t.heading);
    const tailX = x + backE * 3.2;
    const tailZ = z + backZ * 3.2;

    const stepDist = Math.hypot(x - st.lastX, z - st.lastZ);
    if (stepDist >= TRAIL_SAMPLE_DIST_M) {
      st.totalDistM += stepDist;
      st.lastX = x;
      st.lastZ = z;
      st.samples.unshift({ x: tailX, z: tailZ, rx, rz, distM: st.totalDistM });
      if (st.samples.length > MAX_TRAIL_PTS) {
        st.samples.pop();
      }
    } else if (st.samples.length > 0) {
      const head = st.samples[0]!;
      head.x = tailX;
      head.z = tailZ;
      head.rx = rx;
      head.rz = rz;
    }

    const n = st.samples.length;
    if (n < 2) {
      st.trailMesh.geometry.setDrawRange(0, 0);
      return;
    }
    const maxLenM = 175;
    for (let i = 0; i < n; i++) {
      const s = st.samples[i]!;
      const ageDist = Math.max(0, st.totalDistM - s.distM);
      const frac = Math.min(1, i === 0 ? 0 : ageDist / maxLenM);
      const halfW = 0.55 + 1.9 * Math.sqrt(frac);
      const alpha = (1 - frac) * (1 - frac * 0.4) * 0.78;
      const vi = i * 2;
      const pOff = vi * 3;
      st.trailPos[pOff] = s.x - s.rx * halfW;
      st.trailPos[pOff + 1] = 0.16;
      st.trailPos[pOff + 2] = s.z - s.rz * halfW;
      st.trailPos[pOff + 3] = s.x + s.rx * halfW;
      st.trailPos[pOff + 4] = 0.16;
      st.trailPos[pOff + 5] = s.z + s.rz * halfW;

      const bright = 0.94 - 0.14 * frac;
      st.trailCol[pOff] = bright;
      st.trailCol[pOff + 1] = 0.98 - 0.08 * frac;
      st.trailCol[pOff + 2] = 1.0;
      st.trailCol[pOff + 3] = bright;
      st.trailCol[pOff + 4] = 0.98 - 0.08 * frac;
      st.trailCol[pOff + 5] = 1.0;

      st.trailAlpha[vi] = alpha;
      st.trailAlpha[vi + 1] = alpha;
    }
    const geo = st.trailMesh.geometry;
    (geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    (geo.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    geo.setDrawRange(0, (n - 1) * 6);
  }

  private spawnExplosionEffect(exp: TorpedoExplosionSnapshot): void {
    const grp = new THREE.Group();
    grp.position.set(exp.east, 0, -exp.north);

    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xf4faff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coreGeyser = new THREE.Mesh(this.geyserCoreGeo, coreMat);
    const mistMat = new THREE.MeshBasicMaterial({
      color: 0xdcebf5,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerMist = new THREE.Mesh(this.geyserMistGeo, mistMat);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffb852,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(this.flashGeo, flashMat);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf0f9ff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shockRing = new THREE.Mesh(this.ringGeo, ringMat);
    shockRing.position.y = 0.22;

    grp.add(coreGeyser, outerMist, flash, shockRing);

    const smokePuffs: ExplosionEffect['smokePuffs'] = [];
    const puffCount = exp.intensity >= 0.9 ? 7 : 4;
    for (let i = 0; i < puffCount; i++) {
      const ang = (i / puffCount) * Math.PI * 2 + (exp.id * 1.37);
      const spd = 2.0 + (i % 3) * 1.3;
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x2a2f36 : 0x49515c,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.puffGeo, mat);
      mesh.position.set(Math.cos(ang) * 2.2, 2.5 + i * 1.4, Math.sin(ang) * 2.2);
      grp.add(mesh);
      smokePuffs.push({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 5.5 + (i % 4) * 2.1,
        vz: Math.sin(ang) * spd,
        baseScale: (3.6 + (i % 3) * 1.8) * exp.intensity,
      });
    }

    this.group.add(grp);
    this.explosions.push({
      id: exp.id,
      group: grp,
      coreGeyser,
      outerMist,
      flash,
      shockRing,
      smokePuffs,
      intensity: exp.intensity,
      ageS: exp.ageS,
    });
  }

  private disposeExplosion(eff: ExplosionEffect): void {
    this.group.remove(eff.group);
    (eff.coreGeyser.material as THREE.Material).dispose();
    (eff.outerMist.material as THREE.Material).dispose();
    (eff.flash.material as THREE.Material).dispose();
    (eff.shockRing.material as THREE.Material).dispose();
    for (const p of eff.smokePuffs) {
      (p.mesh.material as THREE.Material).dispose();
    }
  }

  private spawnDamageParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    lifeS: number,
    baseScale: number,
    isSmoke: boolean,
  ): void {
    if (this.damageParticles.length >= DAMAGE_PARTICLE_CAP) {
      const oldest = this.damageParticles.shift()!;
      this.group.remove(oldest.mesh);
      oldest.mat.dispose();
    }
    const mat = new THREE.MeshBasicMaterial({
      color: isSmoke ? 0x30363e : 0xeef7fc,
      transparent: true,
      opacity: isSmoke ? 0.45 : 0.6,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.smokePoolGeo, mat);
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(baseScale);
    this.group.add(mesh);
    this.damageParticles.push({
      mesh,
      mat,
      vx,
      vy,
      vz,
      ageS: 0,
      lifeS,
      baseScale,
      isSmoke,
    });
  }

  update(
    torpedoes: readonly TorpedoSnapshot[],
    explosions: readonly TorpedoExplosionSnapshot[],
    vessels: readonly VesselSnapshot[],
    _simTime: number,
    realDt: number,
  ): void {
    const dt = Math.max(0, Math.min(realDt, 0.1));

    // 1. Sync active Mk 14 torpedoes & wake ribbons.
    const activeIds = new Set<number>();
    for (const t of torpedoes) {
      activeIds.add(t.id);
      let st = this.torpedoes.get(t.id);
      if (!st) {
        st = this.createTorpedoState(t);
        this.torpedoes.set(t.id, st);
      }
      st.group.position.set(t.east, -1.1, -t.north);
      st.group.rotation.set(0, -t.heading, 0);
      st.propA.rotation.z += dt * 32;
      st.propB.rotation.z -= dt * 32;
      st.churnMesh.scale.set(0.9 + Math.sin(t.ageS * 19) * 0.12, 1, 0.92 + Math.cos(t.ageS * 15) * 0.1);
      this.updateTrailMesh(st, t);
    }
    for (const [id, st] of this.torpedoes) {
      if (!activeIds.has(id)) {
        this.group.remove(st.group, st.trailMesh);
        st.trailMesh.geometry.dispose();
        (st.trailMesh.material as THREE.Material).dispose();
        this.torpedoes.delete(id);
      }
    }

    // 2. Spawn new impact explosions and animate active plumes.
    for (const exp of explosions) {
      if (!this.seenExplosionIds.has(exp.id)) {
        this.seenExplosionIds.add(exp.id);
        this.spawnExplosionEffect(exp);
      }
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const eff = this.explosions[i]!;
      eff.ageS += dt;
      if (eff.ageS >= EXPLOSION_VISUAL_LIFETIME_S) {
        this.disposeExplosion(eff);
        this.explosions.splice(i, 1);
        continue;
      }
      const a = eff.ageS;
      const peakH = (eff.intensity >= 0.9 ? 31 : 15) * eff.intensity;
      const riseT = Math.min(1, a / 1.05);
      const fallT = Math.max(0, (a - 1.05) / 3.45);
      const height = Math.max(0.2, peakH * Math.sin(riseT * Math.PI * 0.5) * Math.max(0, 1 - fallT * fallT * 0.95));
      const spread = 1 + a * 0.48;

      eff.coreGeyser.scale.set(spread * 0.9, height, spread * 0.9);
      eff.coreGeyser.position.y = height * 0.5;
      (eff.coreGeyser.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.92 * (1 - a / 4.2));

      eff.outerMist.scale.set(spread * 1.25, height * 0.78, spread * 1.25);
      eff.outerMist.position.y = height * 0.39;
      (eff.outerMist.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.62 * (1 - a / 4.8));

      const flashAlpha = a < 0.45 ? (1 - a / 0.45) * 0.95 : 0;
      eff.flash.visible = flashAlpha > 0.01;
      if (eff.flash.visible) {
        const fs = (4.5 + a * 18) * eff.intensity;
        eff.flash.scale.setScalar(fs);
        eff.flash.position.y = 2.0 + a * 8;
        (eff.flash.material as THREE.MeshBasicMaterial).opacity = flashAlpha;
      }

      const ringT = Math.min(1, a / 2.2);
      const ringR = (2.2 + ringT * 32) * eff.intensity;
      eff.shockRing.visible = a < 2.3;
      if (eff.shockRing.visible) {
        eff.shockRing.scale.set(ringR, ringR, 1);
        (eff.shockRing.material as THREE.MeshBasicMaterial).opacity = (1 - ringT) * 0.85;
      }

      for (const p of eff.smokePuffs) {
        const sa = Math.max(0, a - 0.18);
        p.mesh.visible = a >= 0.18;
        if (!p.mesh.visible) continue;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt * Math.max(0.25, 1 - sa * 0.14);
        p.mesh.position.z += p.vz * dt;
        p.mesh.scale.setScalar(p.baseScale * (1 + sa * 0.45));
        const fade = Math.min(1, sa / 0.45) * Math.max(0, 1 - sa / 5.2);
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = fade * 0.52;
      }
    }

    // 3. Emit smoke & boil puffs on heavily flooded / broken vessels.
    const seenVessels = new Set<string>();
    for (const v of vessels) {
      if (v.damage.isSunk || (v.damage.floodFraction <= 0.15 && !v.damage.isBroken)) continue;
      seenVessels.add(v.id);
      const acc = (this.damageEmitAccum.get(v.id) ?? 0) + dt;
      if (acc >= 0.24) {
        this.damageEmitAccum.set(v.id, acc - 0.24);
        const jitterE = (Math.random() - 0.5) * Math.min(v.beamM * 0.7, 10);
        const jitterN = (Math.random() - 0.5) * Math.min(v.lengthM * 0.25, 18);
        const wx = v.east + jitterE;
        const wz = -(v.north + jitterN);
        this.spawnDamageParticle(
          wx,
          v.surfaceY + 1.4,
          wz,
          (Math.random() - 0.5) * 1.4,
          2.8 + Math.random() * 2.2,
          (Math.random() - 0.5) * 1.4,
          3.4,
          1.4 + Math.random() * 1.4,
          true,
        );
        this.spawnDamageParticle(
          wx + (Math.random() - 0.5) * 4,
          v.surfaceY + 0.25,
          wz + (Math.random() - 0.5) * 4,
          (Math.random() - 0.5) * 2.2,
          0.35 + Math.random() * 0.6,
          (Math.random() - 0.5) * 2.2,
          1.6,
          1.1 + Math.random() * 1.5,
          false,
        );
      } else {
        this.damageEmitAccum.set(v.id, acc);
      }
    }
    for (const id of [...this.damageEmitAccum.keys()]) {
      if (!seenVessels.has(id)) this.damageEmitAccum.delete(id);
    }

    for (let i = this.damageParticles.length - 1; i >= 0; i--) {
      const dp = this.damageParticles[i]!;
      dp.ageS += dt;
      if (dp.ageS >= dp.lifeS) {
        this.group.remove(dp.mesh);
        dp.mat.dispose();
        this.damageParticles.splice(i, 1);
        continue;
      }
      const f = dp.ageS / dp.lifeS;
      dp.mesh.position.x += dp.vx * dt;
      dp.mesh.position.y += dp.vy * dt;
      dp.mesh.position.z += dp.vz * dt;
      dp.mesh.scale.setScalar(dp.baseScale * (1 + f * (dp.isSmoke ? 2.2 : 1.5)));
      dp.mat.opacity = (dp.isSmoke ? 0.42 : 0.58) * (1 - f);
    }
  }

  clear(): void {
    for (const st of this.torpedoes.values()) {
      this.group.remove(st.group, st.trailMesh);
      st.trailMesh.geometry.dispose();
      (st.trailMesh.material as THREE.Material).dispose();
    }
    this.torpedoes.clear();
    for (const eff of this.explosions) {
      this.disposeExplosion(eff);
    }
    this.explosions.length = 0;
    this.seenExplosionIds.clear();
    for (const dp of this.damageParticles) {
      this.group.remove(dp.mesh);
      dp.mat.dispose();
    }
    this.damageParticles.length = 0;
    this.damageEmitAccum.clear();
  }

  dispose(): void {
    this.clear();
    this.bodyGeo.dispose();
    this.noseGeo.dispose();
    this.tailGeo.dispose();
    this.finGeo.dispose();
    this.propBladeGeo.dispose();
    this.churnGeo.dispose();
    this.geyserCoreGeo.dispose();
    this.geyserMistGeo.dispose();
    this.flashGeo.dispose();
    this.ringGeo.dispose();
    this.puffGeo.dispose();
    this.smokePoolGeo.dispose();
    this.bodyMat.dispose();
    this.noseMat.dispose();
    this.brassMat.dispose();
    this.churnMat.dispose();
    this.foamTex?.dispose();
  }
}
