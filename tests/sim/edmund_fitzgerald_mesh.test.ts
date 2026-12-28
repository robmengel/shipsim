import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createEdmundFitzgerald,
  type EdmundFitzgeraldParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);

/** Every vertex must be finite and lie on the correct side of the z = 0 midship break. */
function assertSplit(group: THREE.Object3D, sign: -1 | 1): void {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const rel = new THREE.Matrix4();
  const inst = new THREE.Matrix4();
  const fin = new THREE.Matrix4();
  const v = new THREE.Vector3();
  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.count === 0) return;
    rel.multiplyMatrices(inv, mesh.matrixWorld);
    const im = mesh as THREE.InstancedMesh;
    const n = im.isInstancedMesh ? im.count : 1;
    for (let k = 0; k < n; k++) {
      if (im.isInstancedMesh) {
        im.getMatrixAt(k, inst);
        fin.multiplyMatrices(rel, inst);
      } else fin.copy(rel);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(fin);
        expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
        if (sign < 0) expect(v.z).toBeLessThanOrEqual(0.05);
        else expect(v.z).toBeGreaterThanOrEqual(-0.05);
      }
    }
  });
}

describe('SS Edmund Fitzgerald mesh (GLEW Hull 301 drawings + photos)', () => {
  it('builds valid geometry split at midships with drawing-accurate principal dimensions', () => {
    const ship = createEdmundFitzgerald();
    const parts = ship.userData.edmundFitzgerald as EdmundFitzgeraldParts;
    expect(parts.rudders).toHaveLength(1);
    expect(parts.propeller.children.length).toBeGreaterThan(0);
    expect(parts.funnel.children.length).toBeGreaterThan(0);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    // Hull only (exclude bow spear pole which overhangs the stem).
    const size = new THREE.Box3().setFromObject(ship).getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(22.5); // 75 ft beam
    expect(size.x).toBeLessThan(23.6);
    expect(size.z).toBeGreaterThan(222.0); // 729 ft LOA (+ spear pole overhang)
    expect(size.z).toBeLessThan(230.0);

    // Pilothouse forward, about 10% of LOA aft of the stem; eye above the forecastle.
    expect(parts.bridgeEye.z).toBeLessThan(-95);
    expect(parts.bridgeEye.y).toBeGreaterThan(10);
    parts.dispose();
  });

  it('buildVesselMesh routes the fitzgerald style to the dedicated builder with equipment rigs', () => {
    const info = buildVesselMesh(fitzDef);
    expect(info.defId).toBe('edmund-fitzgerald');
    expect(info.group.userData.edmundFitzgerald).toBeTruthy();
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeTruthy();
  });

  it('provides PBR weathering maps, finite UVs on lofted/cabin meshes, and monotonic setWeathering', () => {
    const ship = createEdmundFitzgerald({ weathering: 0 });
    const parts = ship.userData.edmundFitzgerald as EdmundFitzgeraldParts;
    expect(typeof parts.setWeathering).toBe('function');

    const texturedMats = new Set<THREE.MeshStandardMaterial>();
    let uvMeshCount = 0;
    ship.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat && mat.normalMap && mat.roughnessMap) {
        texturedMats.add(mat);
        const uv = mesh.geometry.getAttribute('uv');
        expect(uv, `missing uv on mesh with color #${mat.color.getHexString()}`).toBeTruthy();
        for (let i = 0; i < uv.count; i++) {
          expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
        }
        uvMeshCount++;
      }
    });
    expect(uvMeshCount).toBeGreaterThan(20);
    expect(texturedMats.size).toBeGreaterThanOrEqual(8);

    const before = new Map<THREE.MeshStandardMaterial, { r: number; n: number }>();
    for (const mat of texturedMats) {
      before.set(mat, { r: mat.roughness, n: mat.normalScale.x });
    }

    parts.setWeathering(1);
    for (const mat of texturedMats) {
      const b = before.get(mat)!;
      expect(mat.roughness).toBeGreaterThan(b.r);
      expect(mat.normalScale.x).toBeGreaterThan(b.n);
    }

    parts.dispose();
  });
});
