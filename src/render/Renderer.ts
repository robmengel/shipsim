// three.js renderer setup. WebGL2 for now (ShaderMaterial-based water/sky);
// WebGPU via three/webgpu + TSL is the planned upgrade path for v2 graphics.

import * as THREE from 'three';
import { CONFIG } from '../app/config';

export class Renderer {
  readonly gl: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;

  constructor(container: HTMLElement) {
    this.gl = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
    });
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.render.maxPixelRatio));
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.6;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.domElement.tabIndex = 0;
    this.gl.domElement.style.outline = 'none';
    // OrbitControls calls preventDefault() on pointerdown, which would keep HUD selects focused.
    this.gl.domElement.addEventListener(
      'pointerdown',
      () => {
        if (document.activeElement instanceof HTMLElement && document.activeElement !== this.gl.domElement) {
          document.activeElement.blur();
        }
        this.gl.domElement.focus({ preventScroll: true });
      },
      { capture: true },
    );
    container.appendChild(this.gl.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 1.5, CONFIG.render.far);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.gl.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render(scene: THREE.Scene): void {
    this.gl.render(scene, this.camera);
  }
}
