// Sky dome + sun light + environment map.

import * as THREE from 'three';
import { Sky as SkyMesh } from 'three/examples/jsm/objects/Sky.js';

export const SUN_ELEVATION_DEG = 28;
export const SUN_AZIMUTH_DEG = 200;
export const HAZE_COLOR = new THREE.Color('#aebfcc');

export class Sky {
  readonly mesh: SkyMesh;
  readonly sunDir = new THREE.Vector3();
  readonly sunLight: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    const phi = THREE.MathUtils.degToRad(90 - SUN_ELEVATION_DEG);
    // Azimuth measured clockwise from north (-Z).
    const theta = THREE.MathUtils.degToRad(SUN_AZIMUTH_DEG);
    this.sunDir.set(Math.sin(phi) * Math.sin(theta), Math.cos(phi), -Math.sin(phi) * Math.cos(theta)).normalize();

    this.mesh = makeSky(this.sunDir, 30_000);
    scene.add(this.mesh);

    this.sunLight = new THREE.DirectionalLight('#fff3e0', 2.2);
    this.sunLight.position.copy(this.sunDir).multiplyScalar(1000);
    scene.add(this.sunLight, this.sunLight.target);

    this.hemi = new THREE.HemisphereLight('#bcd4ea', '#2a3a44', 0.6);
    scene.add(this.hemi);

    // Pre-filtered environment map from a small copy of the sky, for PBR materials.
    const envScene = new THREE.Scene();
    envScene.add(makeSky(this.sunDir, 50));
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
    pmrem.dispose();

    scene.fog = new THREE.FogExp2(HAZE_COLOR, 0.00007);
  }

  /** Keep the dome centred on the camera. */
  follow(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
  }
}

function makeSky(sunDir: THREE.Vector3, scale: number): SkyMesh {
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
  u['sunPosition']!.value.copy(sunDir);
  return sky;
}
