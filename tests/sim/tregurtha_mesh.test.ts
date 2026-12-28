import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createPaulRTregurtha,
  type TregurthaParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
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
    const mesh = o as THREE.Mesh | THREE.LineSegments;
    if (!(mesh as THREE.Mesh).isMesh && !(mesh as THREE.LineSegments).isLineSegments) return;
    if (!mesh.geometry) return;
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

describe('MV Paul R. Tregurtha mesh (1,013.5 ft thousand-footer · photo-tuned model)', () => {
  it('builds valid geometry strictly split at z = 0 with photo-accurate principal dimensions', () => {
    const ship = createPaulRTregurtha();
    const parts = ship.userData.paulRTregurtha as TregurthaParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(2);
    expect(parts.propellers).toHaveLength(2);
    expect(parts.funnels.children.length).toBeGreaterThan(4);
    expect(parts.boom.children.length).toBeGreaterThan(40);
    expect(parts.hatchCrane.children.length).toBeGreaterThan(5);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(ship);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(31.5); // 105 ft beam (+ flare)
    expect(size.x).toBeLessThan(35.0);
    expect(size.z).toBeGreaterThan(308.0); // 1,013.5 ft LOA
    expect(size.z).toBeLessThan(314.0);
    expect(box.min.y).toBeCloseTo(-7.62, 1);
    expect(box.max.y).toBeGreaterThan(30.0);

    // Stern-ender pilothouse positioned aft looking down 36 hatches
    expect(parts.bridgeEye.z).toBeGreaterThan(110);
    expect(parts.bridgeEye.y).toBeGreaterThan(20);
    parts.dispose();
  });

  it('buildVesselMesh routes tregurtha style to dedicated builder with equipment rigs', () => {
    const info = buildVesselMesh(tregurthaDef);
    expect(info.defId).toBe('paul-r-tregurtha');
    expect(info.group.userData.paulRTregurtha).toBeTruthy();
    expect(info.rudders).toHaveLength(2);
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeTruthy();
    expect(tregurthaDef.visual.hatchCount).toBe(36);
    (info.group.userData.paulRTregurtha as TregurthaParts).dispose();
  });

  it('provides PBR weathering maps, canonical shader attributes, finite UVs, and monotonic setWeathering', () => {
    const ship = createPaulRTregurtha({ weathering: 0 });
    const parts = ship.userData.paulRTregurtha as TregurthaParts;
    expect(typeof parts.setWeathering).toBe('function');

    const texturedMats = new Set<THREE.MeshStandardMaterial>();
    let uvMeshCount = 0;
    let shaderMeshCount = 0;
    ship.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const raw of mats) {
        const mat = raw as THREE.MeshStandardMaterial;
        if (mat && mat.normalMap && mat.roughnessMap) {
          texturedMats.add(mat);
          const uv = mesh.geometry.getAttribute('uv');
          expect(uv, `missing uv on mesh with color #${mat.color.getHexString()}`).toBeTruthy();
          for (let i = 0; i < uv.count; i++) {
            expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
          }
          uvMeshCount++;
        }
        if (mat && mat.userData?.tregurthaWeatherShader === true) {
          expect(typeof mat.customProgramCacheKey).toBe('function');
          expect(mat.customProgramCacheKey()).toBeTruthy();
          const pos = mesh.geometry.getAttribute('position');
          const shipPos = mesh.geometry.getAttribute('aShipPos');
          const shipNorm = mesh.geometry.getAttribute('aShipNorm');
          expect(shipPos).toBeDefined();
          expect(shipNorm).toBeDefined();
          expect(shipPos.count).toBe(pos.count);
          expect(shipNorm.count).toBe(pos.count);
          for (let i = 0; i < shipPos.count; i++) {
            expect(Number.isFinite(shipPos.getX(i)) && Number.isFinite(shipPos.getY(i)) && Number.isFinite(shipPos.getZ(i))).toBe(true);
            expect(Number.isFinite(shipNorm.getX(i)) && Number.isFinite(shipNorm.getY(i)) && Number.isFinite(shipNorm.getZ(i))).toBe(true);
          }
          shaderMeshCount++;
        }
      }
    });
    expect(uvMeshCount).toBeGreaterThan(80);
    expect(texturedMats.size).toBeGreaterThanOrEqual(8);
    expect(shaderMeshCount).toBeGreaterThan(25);

    const before = new Map<THREE.MeshStandardMaterial, { r: number; n: number }>();
    for (const mat of texturedMats) {
      before.set(mat, { r: mat.roughness, n: mat.normalScale.x });
    }

    parts.setWeathering(1);
    for (const mat of texturedMats) {
      if (mat.color.getHexString() === '9da3a8' || mat.color.getHexString() === '7d858c' || mat.color.getHexString() === '292d32' || mat.color.getHexString() === '1c1f23') continue;
      const b = before.get(mat)!;
      expect(mat.roughness).toBeGreaterThan(b.r);
      expect(mat.normalScale.x).toBeGreaterThan(b.n);
    }

    parts.dispose();
  });
});
