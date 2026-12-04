// Builds the scene graph and maps sim snapshots onto meshes.
// Coordinate mapping: sim ENU (east, north, up) -> three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { VesselSnapshot } from '../shared/types';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import { Ocean } from './water/Ocean';
import { HAZE_COLOR, Sky } from './sky/Sky';
import { buildVesselMesh, type VesselMeshInfo } from './vessels/VesselMesh';

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly sky: Sky;
  readonly ocean: Ocean;
  private readonly vessels = new Map<string, VesselMeshInfo>();
  private readonly defs = new Map<string, VesselDefinition>();

  constructor(renderer: THREE.WebGLRenderer) {
    this.sky = new Sky(this.scene, renderer);
    const fog = this.scene.fog as THREE.FogExp2;
    this.ocean = new Ocean(this.scene, this.sky.sunDir, HAZE_COLOR, fog.density);
  }

  registerDefinition(def: VesselDefinition): void {
    this.defs.set(def.id, def);
  }

  /** Placeholder channel buoys (red/green pairs) so there's something to steer by. */
  addChannelBuoys(east: number, north: number, headingDeg: number, pairs = 30, spacing = 400, width = 240): void {
    const red = new THREE.MeshStandardMaterial({ color: '#c0281e', roughness: 0.6 });
    const green = new THREE.MeshStandardMaterial({ color: '#1f8a3b', roughness: 0.6 });
    const can = new THREE.CylinderGeometry(0.9, 0.9, 3.2, 16);
    const nun = new THREE.ConeGeometry(1.0, 3.6, 16);
    const h = THREE.MathUtils.degToRad(headingDeg);
    const fwd = new THREE.Vector2(Math.sin(h), Math.cos(h)); // (east, north)
    const stbd = new THREE.Vector2(Math.cos(h), -Math.sin(h));
    for (let i = 1; i <= pairs; i++) {
      for (const side of [1, -1]) {
        const e = east + fwd.x * i * spacing + stbd.x * side * (width / 2);
        const n = north + fwd.y * i * spacing + stbd.y * side * (width / 2);
        // Upbound (toward Lake Huron): red to starboard.
        const m = new THREE.Mesh(side > 0 ? nun : can, side > 0 ? red : green);
        m.position.set(e, side > 0 ? 1.4 : 1.2, -n);
        this.scene.add(m);
      }
    }
  }

  update(vessels: VesselSnapshot[], time: number, camera: THREE.Camera): void {
    for (const v of vessels) {
      let info = this.vessels.get(v.id);
      if (!info) {
        const def = this.defs.get(v.defId);
        if (!def) continue;
        info = buildVesselMesh(def);
        this.vessels.set(v.id, info);
        this.scene.add(info.group);
      }
      const g = info.group;
      g.position.set(v.east, v.heave, -v.north);
      // Heading clockwise from north -> rotation about +Y is -heading. Then pitch/roll.
      g.rotation.set(v.pitch, -v.heading, -v.roll, 'YXZ');
      // Blade trails aft (+Z local); +delta swings the trailing edge to starboard (+X).
      info.rudders.forEach((r, i) => (r.rotation.y = v.rudder[i] ?? 0));
    }
    this.sky.follow(camera);
    this.ocean.update(time, camera);
  }

  vesselObject(id: string): VesselMeshInfo | undefined {
    return this.vessels.get(id);
  }
}
