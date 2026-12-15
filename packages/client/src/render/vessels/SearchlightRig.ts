// Pilothouse searchlight drum, volumetric Tyndall scatter cone, and horn whistle steam puff.

import * as THREE from 'three';

const CONE_LEN_M = 240;
const MOUNT_DEP_RAD = 0.06;

const BEAM_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vCamDist;

void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = -mv.xyz;
  vNormalView = normalize(normalMatrix * normal);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vCamDist = distance(cameraPosition, worldPos.xyz);
  gl_Position = projectionMatrix * mv;
}
`;

const BEAM_FRAGMENT = /* glsl */ `
uniform float uGain;
uniform float uFogDensity;

varying vec2 vUv;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying float vCamDist;

void main() {
  if (uGain <= 0.005) discard;
  // Cylinder vUv.y runs 1.0 at apex -> 0.0 at far end of cone.
  float t = clamp(1.0 - vUv.y, 0.0, 1.0);
  float axial = pow(1.0 - t, 1.9);
  vec3 n = normalize(vNormalView);
  vec3 v = normalize(vViewPos);
  float limb = pow(abs(dot(n, v)), 1.65);
  float nearFade = smoothstep(2.5, 16.0, vCamDist);
  float fogFade = exp(-uFogDensity * uFogDensity * (t * 240.0) * (t * 240.0) * 0.25);
  float alpha = clamp(axial * limb * nearFade * fogFade * uGain * 0.34, 0.0, 0.55);
  if (alpha <= 0.002) discard;
  vec3 col = vec3(1.0, 0.96, 0.85) * alpha;
  gl_FragColor = vec4(col, alpha);
}
`;

export class SearchlightRig {
  readonly mount = new THREE.Group();
  private readonly yawGroup = new THREE.Group();
  private readonly pitchGroup = new THREE.Group();
  private readonly beamMesh: THREE.Mesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly lensMat: THREE.MeshBasicMaterial;
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpOrigin = new THREE.Vector3();

  constructor(originLocal: THREE.Vector3, attachGroup: THREE.Group, scale = 1) {
    this.mount.position.copy(originLocal);
    attachGroup.add(this.mount);
    this.mount.add(this.yawGroup);
    this.yawGroup.add(this.pitchGroup);

    const drumMat = new THREE.MeshStandardMaterial({ color: '#1b2128', roughness: 0.45, metalness: 0.6 });
    const drumGeo = new THREE.CylinderGeometry(0.24 * scale, 0.24 * scale, 0.64 * scale, 12);
    drumGeo.rotateX(Math.PI / 2);
    const drum = new THREE.Mesh(drumGeo, drumMat);
    this.pitchGroup.add(drum);

    this.lensMat = new THREE.MeshBasicMaterial({ color: '#383834' });
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.21 * scale, 12), this.lensMat);
    lens.position.set(0, 0, -0.33 * scale);
    lens.rotation.y = Math.PI;
    this.pitchGroup.add(lens);

    // Open-ended cone extending along -Z from drum lens out 240 m.
    const coneGeo = new THREE.CylinderGeometry(0.22 * scale, 22.0, CONE_LEN_M, 20, 1, true);
    coneGeo.translate(0, -CONE_LEN_M * 0.5, 0);
    coneGeo.rotateX(-Math.PI / 2);

    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      uniforms: {
        uGain: { value: 0 },
        uFogDensity: { value: 0.00007 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.beamMesh = new THREE.Mesh(coneGeo, this.beamMat);
    this.beamMesh.position.set(0, 0, -0.34 * scale);
    this.beamMesh.visible = false;
    this.beamMesh.renderOrder = 5;
    this.beamMesh.frustumCulled = false;
  }

  update(opts: {
    on: boolean;
    yawRad: number;
    pitchRad: number;
    nightFactor: number;
    fogBoost: number;
    fogDensity: number;
  }): void {
    this.yawGroup.rotation.y = -opts.yawRad;
    this.pitchGroup.rotation.x = opts.pitchRad - MOUNT_DEP_RAD;

    if (!opts.on) {
      if (this.beamMesh.parent) this.pitchGroup.remove(this.beamMesh);
      this.beamMesh.visible = false;
      this.beamMat.uniforms.uGain!.value = 0;
      this.lensMat.color.setHex(0x383834);
      return;
    }

    if (!this.beamMesh.parent) this.pitchGroup.add(this.beamMesh);
    const visBoost = 0.25 + 0.75 * Math.max(opts.nightFactor, opts.fogBoost);
    this.beamMesh.visible = true;
    this.beamMat.uniforms.uGain!.value = visBoost;
    this.beamMat.uniforms.uFogDensity!.value = opts.fogDensity;
    this.lensMat.color.setHex(0xfff6d8);
  }

  /** World-space origin and unit beam direction for SpotLight / ocean beam scatter. */
  getWorldBeam(outOrigin: THREE.Vector3, outDir: THREE.Vector3): void {
    this.pitchGroup.updateWorldMatrix(true, false);
    this.tmpOrigin.set(0, 0, -0.35).applyMatrix4(this.pitchGroup.matrixWorld);
    this.tmpDir.set(0, 0, -1).transformDirection(this.pitchGroup.matrixWorld).normalize();
    outOrigin.copy(this.tmpOrigin);
    outDir.copy(this.tmpDir);
  }
}

export class WhistlePuffRig {
  private readonly group = new THREE.Group();
  private readonly puffs: THREE.Mesh[] = [];
  private readonly mats: THREE.MeshBasicMaterial[] = [];
  private phase = 0;
  private activeTime = 0;

  constructor(originLocal: THREE.Vector3, attachGroup: THREE.Group, scale = 1) {
    this.group.position.copy(originLocal);
    this.group.visible = false;
    attachGroup.add(this.group);

    const geo = new THREE.SphereGeometry(0.65 * scale, 10, 8);
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f3f7fa',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      this.group.add(m);
      this.puffs.push(m);
      this.mats.push(mat);
    }
  }

  update(active: boolean, dt: number): void {
    if (!active) {
      this.activeTime = 0;
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    this.activeTime += Math.max(0.01, dt);
    this.phase = (this.phase + Math.max(0.01, dt) * 2.1) % 1;
    for (let i = 0; i < this.puffs.length; i++) {
      const t = (this.phase + i / this.puffs.length) % 1;
      const puff = this.puffs[i]!;
      const mat = this.mats[i]!;
      puff.position.set(0, 0.8 + t * 4.5, t * 2.8);
      const s = 0.75 + t * 2.1;
      puff.scale.set(s, s * 0.9, s);
      const env = Math.min(1, this.activeTime * 4) * Math.sin(t * Math.PI);
      mat.opacity = 0.42 * env;
    }
  }
}
