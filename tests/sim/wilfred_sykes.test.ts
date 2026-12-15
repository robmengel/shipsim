import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildVesselMesh, createWilfredSykes, type WilfredSykesParts } from '../../packages/client/src/render/vessels/VesselMesh';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { getVesselCargoSpec } from '@shipsim/sim-core/sim/cargo/Commodities';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import { SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { applyLoadCondition } from '@shipsim/sim-core/sim/vessel/Loading';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const sykesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/wilfred-sykes.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

function runVessel(v: Vessel, seconds: number, env?: Environment, geo?: Geo): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    v.step(DT, geo, null, env, i * DT);
  }
}

function isUnderBoomPivot(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.name === 'DischargeBoomPivot') return true;
    cur = cur.parent;
  }
  return false;
}

function assertValidGeometriesAndZSplit(group: THREE.Object3D, expectedSign: -1 | 1): void {
  group.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const relMat = new THREE.Matrix4();
  const instMat = new THREE.Matrix4();
  const finalMat = new THREE.Matrix4();

  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute('position');
    const norm = mesh.geometry.getAttribute('normal');
    expect(pos).toBeDefined();
    expect(pos.count).toBeGreaterThan(0);
    if (norm) {
      for (let i = 0; i < norm.count; i++) {
        expect(Number.isFinite(norm.getX(i))).toBe(true);
        expect(Number.isFinite(norm.getY(i))).toBe(true);
        expect(Number.isFinite(norm.getZ(i))).toBe(true);
      }
    }

    relMat.multiplyMatrices(invRoot, mesh.matrixWorld);
    const inst = mesh as THREE.InstancedMesh;
    const instanceCount = inst.isInstancedMesh ? inst.count : 1;

    for (let k = 0; k < instanceCount; k++) {
      if (inst.isInstancedMesh) {
        inst.getMatrixAt(k, instMat);
        finalMat.multiplyMatrices(relMat, instMat);
      } else {
        finalMat.copy(relMat);
      }
      const onBoom = isUnderBoomPivot(mesh);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(finalMat);
        expect(Number.isFinite(v.x)).toBe(true);
        expect(Number.isFinite(v.y)).toBe(true);
        expect(Number.isFinite(v.z)).toBe(true);
        if (expectedSign < 0) {
          expect(v.z).toBeLessThanOrEqual(0.05);
        } else if (!onBoom) {
          expect(v.z).toBeGreaterThanOrEqual(-0.05);
        }
      }
    }
  });
}

describe('SS Wilfred Sykes (1949/1950 · 1975 Self-Unloader)', () => {
  it('createWilfredSykes builds valid 3-tier LOD procedural 3D model with clean z = 0 midship split', () => {
    const ship = createWilfredSykes();
    expect(ship).toBeInstanceOf(THREE.Group);

    const parts = ship.userData.wilfredSykes as WilfredSykesParts;
    expect(parts).toBeDefined();
    expect(parts.foreGroup.children.length).toBeGreaterThan(0);
    expect(parts.aftGroup.children.length).toBeGreaterThan(0);
    expect(parts.foreLod).toBeInstanceOf(THREE.LOD);
    expect(parts.aftLod).toBeInstanceOf(THREE.LOD);
    expect(parts.foreLod!.levels.map((l) => l.distance)).toEqual([0, 550, 1800]);
    expect(parts.aftLod!.levels.map((l) => l.distance)).toEqual([0, 550, 1800]);
    expect(parts.rudders.length).toBe(1);
    expect(parts.propeller.children.length).toBeGreaterThan(0);
    expect(parts.hatchCrane.children.length).toBeGreaterThan(0);
    expect(parts.radarScanner.children.length).toBeGreaterThan(0);
    expect(parts.dischargeBoom.children.length).toBeGreaterThan(0);
    expect(parts.bridgeEye.z).toBeLessThan(-70);
    expect(parts.bridgeEye.y).toBeGreaterThan(10);

    parts.setBoomPose(-65);
    expect(parts.dischargeBoom.rotation.y).toBeGreaterThan(1.0);
    parts.setBoomPose(0);
    parts.setWeathering(0.5);

    assertValidGeometriesAndZSplit(parts.foreGroup, -1);
    assertValidGeometriesAndZSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(ship);
    const size = new THREE.Vector3();
    box.getSize(size);
    expect(size.z).toBeGreaterThan(206.5);
    expect(size.z).toBeLessThan(217);
    expect(size.x).toBeGreaterThan(21.2);
    expect(size.x).toBeLessThan(21.8);
    expect(box.min.y).toBeCloseTo(-7.47, 1);

    // Custom options: lod = false, aft crane position, lights off, scaled
    const custom = createWilfredSykes({
      lod: false,
      craneHatchIndex: 14,
      lightsOn: false,
      scale: 0.5,
    });
    const customParts = custom.userData.wilfredSykes as WilfredSykesParts;
    expect(customParts.foreLod).toBeNull();
    expect(customParts.aftLod).toBeNull();
    expect(custom.scale.x).toBe(0.5);
    assertValidGeometriesAndZSplit(customParts.foreGroup, -1);
    assertValidGeometriesAndZSplit(customParts.aftGroup, 1);

    parts.dispose();
    customParts.dispose();
  });

  it('dispatches cleanly through buildVesselMesh(def)', () => {
    const meshInfo = buildVesselMesh(sykesDef);
    expect(meshInfo.defId).toBe('wilfred-sykes');
    expect(meshInfo.length).toBe(206.65);
    expect(meshInfo.draft).toBe(7.47);
    expect(meshInfo.rudders.length).toBe(1);
    expect(meshInfo.foreGroup.children.length).toBeGreaterThan(0);
    expect(meshInfo.aftGroup.children.length).toBeGreaterThan(0);
    (meshInfo.group.userData.wilfredSykes as WilfredSykesParts).dispose();
  });

  it('achieves ~14.3 kt service speed, turns under helm, backs astern, fits Soo Locks, and handles cargo/waves', () => {
    const ship = new Vessel('sykes', sykesDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    ship.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(ship, 900);

    const topKn = ship.state.u / KNOT;
    expect(topKn).toBeGreaterThanOrEqual(13.8);
    expect(topKn).toBeLessThanOrEqual(15.0);

    // Starboard and port helm response
    const stbdShip = new Vessel('sykes-stbd', sykesDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 12 * KNOT,
      v: 0,
      r: 0,
    });
    stbdShip.act.rpm = [sykesDef.driveUnits[0]!.propeller.maxRpm * 0.85];
    stbdShip.setInput({ throttle: 0.85, rudder: 30 * DEG, thruster: 0 });
    runVessel(stbdShip, 90);
    expect(stbdShip.state.r).toBeGreaterThan(0.005);
    expect(stbdShip.state.east).toBeGreaterThan(20);

    // Full astern deceleration
    const revShip = new Vessel('sykes-rev', sykesDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 10 * KNOT,
      v: 0,
      r: 0,
    });
    revShip.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(revShip, 300);
    expect(revShip.state.u / KNOT).toBeLessThan(0);

    // Lock sizing: built specifically to maximize 800 x 80 ft MacArthur Lock; excluded from Chicago Lock
    const sooLocks = new LockSystem(SOO_LOCK_CONFIG);
    const chicagoLocks = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(sooLocks.vesselFits('macarthur', sykesDef.dimensions.length, sykesDef.dimensions.beam).fits).toBe(true);
    expect(sooLocks.vesselFits('poe', sykesDef.dimensions.length, sykesDef.dimensions.beam).fits).toBe(true);
    expect(chicagoLocks.vesselFits('chicago', sykesDef.dimensions.length, sykesDef.dimensions.beam).fits).toBe(false);

    // Cargo spec & load conditions (as-built 1950 gearless straight-decker)
    const cargo = getVesselCargoSpec('wilfred-sykes');
    expect(cargo.eligible).toBe(true);
    expect(cargo.selfUnloader).toBe(false);
    expect(cargo.capacityTons100).toBe(20_500);
    expect(cargo.capacityTons108).toBe(22_100);

    const ballastDef = applyLoadCondition(sykesDef, 'ballast');
    const heavyDef = applyLoadCondition(sykesDef, 'heavy');
    expect(ballastDef.dimensions.draft).toBeLessThan(sykesDef.dimensions.draft);
    expect(heavyDef.dimensions.draft).toBeGreaterThan(sykesDef.dimensions.draft);

    // Rough weather survivability
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const env = new Environment('rough', 20261214, 'superior');
    const roughShip = new Vessel('sykes-rough', sykesDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 12 * KNOT,
      v: 0,
      r: 0,
    });
    roughShip.setInput({ throttle: 0.85, rudder: 0, thruster: 0 });
    runVessel(roughShip, 30, env, geo);
    expect(roughShip.damage.isBroken).toBe(false);
    expect(roughShip.damage.isSunk).toBe(false);
  });
});
