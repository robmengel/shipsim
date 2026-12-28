import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createTugMinnesota,
  type TugMinnesotaParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { getVesselCargoSpec } from '@shipsim/sim-core/sim/cargo/Commodities';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import { SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { WELLAND_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { propellerThrust } from '@shipsim/sim-core/sim/vessel/Propulsion';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const minnesotaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/tug-minnesota.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

function runVessel(v: Vessel, seconds: number, env?: Environment, geo?: Geo): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    v.step(DT, geo, null, env, i * DT);
  }
}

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
      } else {
        fin.copy(rel);
      }
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(fin);
        expect(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)).toBe(true);
        if (sign < 0) expect(v.z).toBeLessThanOrEqual(0.05);
        else expect(v.z).toBeGreaterThanOrEqual(-0.05);
      }
    }
  });
}

describe('Tug Minnesota (Damen Stan Tug 1907 ICE · Hull #GLS6508)', () => {
  it('builds valid geometry strictly split at z = 0 with GA-accurate dimensions and appendages', () => {
    const ship = createTugMinnesota();
    const parts = ship.userData.tugMinnesota as TugMinnesotaParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(2);
    expect(parts.propellers).toHaveLength(2);
    expect(parts.kortNozzles).toHaveLength(2);
    expect(parts.primaryRadar.children.length).toBeGreaterThan(0);
    expect(parts.mastFlags).toHaveLength(2);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(ship);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(7.4);
    expect(size.x).toBeLessThan(8.4);
    expect(size.z).toBeGreaterThan(19.2);
    expect(size.z).toBeLessThan(20.2);
    expect(box.min.y).toBeCloseTo(-2.95, 1);
    expect(box.max.y).toBeGreaterThanOrEqual(8.8);
    expect(box.max.y).toBeLessThanOrEqual(9.9);

    expect(parts.bridgeEye.y).toBeGreaterThanOrEqual(3.8);
    expect(parts.bridgeEye.y).toBeLessThanOrEqual(4.6);
    expect(parts.bridgeEye.z).toBeGreaterThanOrEqual(-4.2);
    expect(parts.bridgeEye.z).toBeLessThanOrEqual(-2.6);
    parts.dispose();
  });

  it('provides paired PBR maps, canonical shader attributes, finite UVs, and monotonic setWeathering', () => {
    const ship = createTugMinnesota({ weathering: 0 });
    const parts = ship.userData.tugMinnesota as TugMinnesotaParts;
    expect(typeof parts.setWeathering).toBe('function');

    const weatheredMats = new Set<THREE.MeshStandardMaterial>();
    let uvMeshCount = 0;
    let shaderMeshCount = 0;
    ship.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const raw of mats) {
        const mat = raw as THREE.MeshStandardMaterial;
        if (mat && mat.normalMap && mat.roughnessMap) {
          weatheredMats.add(mat);
          const uv = mesh.geometry.getAttribute('uv');
          expect(uv).toBeDefined();
          expect(uv.count).toBeGreaterThan(0);
          for (let i = 0; i < uv.count; i++) {
            expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
          }
          uvMeshCount++;
        }
        if (mat && mat.userData?.minnesotaWeatherShader === true) {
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
            expect(
              Number.isFinite(shipPos.getX(i)) &&
                Number.isFinite(shipPos.getY(i)) &&
                Number.isFinite(shipPos.getZ(i)),
            ).toBe(true);
            expect(
              Number.isFinite(shipNorm.getX(i)) &&
                Number.isFinite(shipNorm.getY(i)) &&
                Number.isFinite(shipNorm.getZ(i)),
            ).toBe(true);
          }
          shaderMeshCount++;
        }
      }
    });
    expect(uvMeshCount).toBeGreaterThan(40);
    expect(weatheredMats.size).toBeGreaterThanOrEqual(5);
    expect(shaderMeshCount).toBeGreaterThan(40);

    const before = new Map<THREE.MeshStandardMaterial, { r: number; n: number }>();
    for (const mat of weatheredMats) {
      before.set(mat, { r: mat.roughness, n: mat.normalScale.x });
    }
    parts.setWeathering(1);
    for (const mat of weatheredMats) {
      const b = before.get(mat)!;
      expect(mat.roughness).toBeGreaterThan(b.r);
      expect(mat.normalScale.x).toBeGreaterThan(b.n);
    }

    parts.dispose();
  });

  it('buildVesselMesh routes tug-minnesota style to dedicated builder with equipment rigs', () => {
    const info = buildVesselMesh(minnesotaDef);
    expect(info.defId).toBe('tug-minnesota');
    expect(info.group.userData.tugMinnesota).toBeTruthy();
    expect(info.rudders).toHaveLength(2);
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeTruthy();
    (info.group.userData.tugMinnesota as TugMinnesotaParts).dispose();
  });

  it('delivers Damen 1907 ICE bollard pull, ~11.4 kn speed, 45° helm agility, lock clearance, and rough-sea survival', () => {
    expect(minnesotaDef.bowThruster).toBeUndefined();
    expect(minnesotaDef.driveUnits).toHaveLength(2);
    expect(minnesotaDef.driveUnits[0]!.rudder.maxAngleDeg).toBe(45);
    expect(minnesotaDef.driveUnits[1]!.rudder.maxAngleDeg).toBe(45);

    // Zero-speed net bollard pull across twin Kort nozzles (~30 tonnes = ~294 kN)
    const bpTotalN = minnesotaDef.driveUnits.reduce((sum, du) => {
      const res = propellerThrust(du.propeller, du.propeller.maxRpm / 60, 0);
      return sum + res.thrust * (1 - du.propeller.thrustDeduction);
    }, 0);
    expect(bpTotalN / 1000).toBeGreaterThanOrEqual(260);
    expect(bpTotalN / 1000).toBeLessThanOrEqual(330);

    // Full-ahead steady speed
    const tug = new Vessel('mn', minnesotaDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    tug.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(tug, 120);
    const topKn = tug.state.u / KNOT;
    expect(topKn).toBeGreaterThanOrEqual(10.8);
    expect(topKn).toBeLessThanOrEqual(12.2);

    // Tight symmetric 45° rudder turns
    const stbd = new Vessel('mn-stbd', minnesotaDef, { east: 0, north: 0, psi: 0, u: 8 * KNOT, v: 0, r: 0 });
    stbd.act.rpm = [210, 210];
    stbd.setInput({ throttle: 0.75, rudder: 45 * DEG, thruster: 0 });
    runVessel(stbd, 20);
    expect(stbd.state.r).toBeGreaterThan(0.03);
    expect(stbd.state.east).toBeGreaterThan(10);

    const port = new Vessel('mn-port', minnesotaDef, { east: 0, north: 0, psi: 0, u: 8 * KNOT, v: 0, r: 0 });
    port.act.rpm = [210, 210];
    port.setInput({ throttle: 0.75, rudder: -45 * DEG, thruster: 0 });
    runVessel(port, 20);
    expect(port.state.r).toBeLessThan(-0.03);
    expect(port.state.east).toBeLessThan(-10);
    expect(Math.abs(stbd.state.r + port.state.r)).toBeLessThan(0.005);

    // Decisive astern backing
    const rev = new Vessel('mn-rev', minnesotaDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    rev.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(rev, 60);
    expect(rev.state.u / KNOT).toBeLessThan(-3.0);

    // Lock clearance across Great Lakes locks
    const soo = new LockSystem(SOO_LOCK_CONFIG);
    const welland = new LockSystem(WELLAND_LOCK_CONFIG);
    const chicago = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(soo.vesselFits('macarthur', minnesotaDef.dimensions.length, minnesotaDef.dimensions.beam).fits).toBe(true);
    expect(soo.vesselFits('poe', minnesotaDef.dimensions.length, minnesotaDef.dimensions.beam).fits).toBe(true);
    expect(welland.vesselFits('welland-1', minnesotaDef.dimensions.length, minnesotaDef.dimensions.beam).fits).toBe(true);
    expect(chicago.vesselFits('chicago', minnesotaDef.dimensions.length, minnesotaDef.dimensions.beam).fits).toBe(true);

    // Harbor tug is not bulk-cargo eligible
    expect(getVesselCargoSpec('tug-minnesota').eligible).toBe(false);

    // Survives rough Lake Superior weather
    const geo = new Geo(LAKE_ORIGINS.superior);
    const env = new Environment('rough', 20261228, 'superior');
    const rough = new Vessel('mn-rough', minnesotaDef, { east: 0, north: 0, psi: 0, u: 8 * KNOT, v: 0, r: 0 });
    rough.setInput({ throttle: 0.8, rudder: 0, thruster: 0 });
    runVessel(rough, 30, env, geo);
    expect(rough.damage.isBroken).toBe(false);
    expect(rough.damage.isSunk).toBe(false);
  });
});
