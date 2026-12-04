// Builds the scene graph and maps sim snapshots onto meshes.
// Coordinate mapping: sim ENU (east, north, up) -> three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { VesselSnapshot } from '../shared/types';
import type { DepthField } from '../sim/bathymetry/DepthField';
import type { Geo } from '../sim/world/Geo';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import { HAZE_COLOR, Sky } from './sky/Sky';
import { buildTerrainMesh } from './terrain/Terrain';
import { buildVesselMesh, type VesselMeshInfo } from './vessels/VesselMesh';
import { Ocean } from './water/Ocean';

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly sky: Sky;
  readonly ocean: Ocean;
  private readonly vessels = new Map<string, VesselMeshInfo>();
  private readonly defs = new Map<string, VesselDefinition>();
  private readonly buoyGroup = new THREE.Group();
  private terrainMesh: THREE.Mesh | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.sky = new Sky(this.scene, renderer);
    const fog = this.scene.fog as THREE.FogExp2;
    this.ocean = new Ocean(this.scene, this.sky.sunDir, HAZE_COLOR, fog.density);
    this.scene.add(this.buoyGroup);
  }

  registerDefinition(def: VesselDefinition): void {
    this.defs.set(def.id, def);
  }

  setBathymetry(df: DepthField, geo: Geo): void {
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
    }
    this.terrainMesh = buildTerrainMesh(df, geo);
    this.scene.add(this.terrainMesh);
    this.ocean.setBathymetry(df, geo);
  }

  /** Places gated red nun / green can buoys along a channel polyline in local ENU coords. */
  setChannelBuoys(waypointsLocal: [number, number][], width = 240, spacing = 600): void {
    this.buoyGroup.clear();
    if (waypointsLocal.length < 2) return;

    const red = new THREE.MeshStandardMaterial({ color: '#c0281e', roughness: 0.6 });
    const green = new THREE.MeshStandardMaterial({ color: '#1f8a3b', roughness: 0.6 });
    const can = new THREE.CylinderGeometry(0.9, 0.9, 3.2, 16);
    const nun = new THREE.ConeGeometry(1.0, 3.6, 16);

    let carry = 0;
    for (let i = 0; i < waypointsLocal.length - 1; i++) {
      const [e0, n0] = waypointsLocal[i]!;
      const [e1, n1] = waypointsLocal[i + 1]!;
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      if (segLen < 1) continue;

      const fe = (e1 - e0) / segLen;
      const fn = (n1 - n0) / segLen;
      // Starboard normal (clockwise 90 deg from forward in ENU): (+fn, -fe).
      const se = fn;
      const sn = -fe;

      let d = carry;
      while (d <= segLen) {
        const ce = e0 + fe * d;
        const cn = n0 + fn * d;
        for (const side of [1, -1]) {
          const e = ce + se * side * (width / 2);
          const n = cn + sn * side * (width / 2);
          const m = new THREE.Mesh(side > 0 ? nun : can, side > 0 ? red : green);
          m.position.set(e, side > 0 ? 1.4 : 1.2, -n);
          this.buoyGroup.add(m);
        }
        d += spacing;
      }
      carry = d - segLen;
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
