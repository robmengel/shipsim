import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildVesselMesh, createMarkV, type MarkVParts } from '../../packages/client/src/render/vessels/VesselMesh';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { computePlaningState, computeVesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import { SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { applyLoadCondition } from '@shipsim/sim-core/sim/vessel/Loading';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const markVDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/mark-v-soc.json', import.meta.url), 'utf8'),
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

describe('US Navy Mark V SOC (82 ft · 50 kt Planing Hull)', () => {
  it('accelerates smoothly onto plane and reaches 50 kt calm-water top speed with Mach wake & rooster tail', () => {
    const boat = new Vessel('mk5', markVDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    boat.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(boat, 60);

    const speedKn = boat.state.u / KNOT;
    expect(speedKn).toBeGreaterThanOrEqual(49.0);
    expect(speedKn).toBeLessThanOrEqual(52.0);
    expect(boat.heave).toBeGreaterThan(0.45);
    expect(boat.pitch / DEG).toBeGreaterThan(2.5);
    expect(Math.abs(boat.roll)).toBeLessThan(0.02);

    const plane = computePlaningState(markVDef, boat.state.u, markVDef.dimensions.draft, 30);
    expect(plane.planingFactor).toBeGreaterThan(0.95);
    expect(plane.wakeAngleRad / DEG).toBeLessThan(11);
    expect(plane.transverseRatio).toBeLessThan(0.1);
    expect(plane.roosterTailStrength).toBeGreaterThan(0.85);

    const wake = computeVesselWakeSource(
      boat.id,
      boat.wakeGroupId,
      markVDef,
      boat.state.east,
      boat.state.north,
      boat.state.psi,
      boat.state.u,
      boat.state.r,
      boat.act.rpm,
      boat.act.thruster,
      30,
    );
    expect(wake.propWashSpeedMs).toBeGreaterThan(8);
  });

  it('progresses cleanly across throttle bands and decelerates rapidly under astern reversing buckets', () => {
    const steadySpeedKn = (throttle: number): number => {
      const b = new Vessel('mk5-thr', markVDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      b.setInput({ throttle, rudder: 0, thruster: 0 });
      runVessel(b, 60);
      return b.state.u / KNOT;
    };

    const s02 = steadySpeedKn(0.2);
    const s05 = steadySpeedKn(0.5);
    const s08 = steadySpeedKn(0.8);
    const s10 = steadySpeedKn(1.0);
    const sRev = steadySpeedKn(-1.0);

    expect(s02).toBeGreaterThan(3.5);
    expect(s02).toBeLessThan(7.0);
    expect(s05).toBeGreaterThan(9.5);
    expect(s05).toBeLessThan(14.5);
    expect(s08).toBeGreaterThan(26.0);
    expect(s10).toBeGreaterThan(s08);
    expect(sRev).toBeLessThan(-10.0);

    // Crash stop from 50 kt slows below 5 kt within 15 s
    const stopper = new Vessel('mk5-stop', markVDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 50 * KNOT,
      v: 0,
      r: 0,
    });
    stopper.act.rpm = markVDef.driveUnits.map((d) => d.propeller.maxRpm);
    stopper.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(stopper, 15);
    expect(stopper.state.u / KNOT).toBeLessThan(5.0);
  });

  it('carves agile high-speed turns with realistic inward banking and opposite port bank', () => {
    const stbdBoat = new Vessel('mk5-stbd', markVDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 50 * KNOT,
      v: 0,
      r: 0,
    });
    stbdBoat.act.rpm = markVDef.driveUnits.map((d) => d.propeller.maxRpm);
    stbdBoat.setInput({ throttle: 1.0, rudder: 32 * DEG, thruster: 0 });

    let maxStbdRoll = 0;
    let maxStbdRate = 0;
    let tacticalEast = Infinity;
    let crossed90 = false;
    for (let i = 0; i < Math.round(20 / DT); i++) {
      stbdBoat.step(DT);
      if (stbdBoat.roll > maxStbdRoll) maxStbdRoll = stbdBoat.roll;
      if (stbdBoat.state.r > maxStbdRate) maxStbdRate = stbdBoat.state.r;
      if (!crossed90 && stbdBoat.state.psi >= Math.PI * 0.5 && stbdBoat.state.psi < Math.PI) {
        crossed90 = true;
      } else if (crossed90 && stbdBoat.state.psi >= Math.PI && tacticalEast === Infinity) {
        tacticalEast = stbdBoat.state.east;
      }
    }

    expect(maxStbdRoll).toBeGreaterThan(0.12);
    expect(maxStbdRate / DEG).toBeGreaterThan(8.0);
    expect(tacticalEast).toBeLessThan(6.5 * markVDef.dimensions.length);

    // Mirror port turn -> negative inward bank (port rail down)
    const portBoat = new Vessel('mk5-port', markVDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 50 * KNOT,
      v: 0,
      r: 0,
    });
    portBoat.act.rpm = markVDef.driveUnits.map((d) => d.propeller.maxRpm);
    portBoat.setInput({ throttle: 1.0, rudder: -32 * DEG, thruster: 0 });

    let minPortRoll = 0;
    for (let i = 0; i < Math.round(10 / DT); i++) {
      portBoat.step(DT);
      if (portBoat.roll < minPortRoll) minPortRoll = portBoat.roll;
    }
    expect(minPortRoll).toBeLessThan(-0.12);
  });

  it('keeps design draft across load conditions, fits Chicago & Soo locks, survives rough waves, and builds valid 3D mesh', () => {
    const ballastDef = applyLoadCondition(markVDef, 'ballast');
    const loadedDef = applyLoadCondition(markVDef, 'loaded');
    const heavyDef = applyLoadCondition(markVDef, 'heavy');

    expect(ballastDef.dimensions.draft).toBe(markVDef.dimensions.draft);
    expect(loadedDef.dimensions.draft).toBe(markVDef.dimensions.draft);
    expect(heavyDef.dimensions.draft).toBe(markVDef.dimensions.draft);
    expect(ballastDef.dimensions.blockCoefficient).toBe(markVDef.dimensions.blockCoefficient);
    expect(heavyDef.dimensions.blockCoefficient).toBe(markVDef.dimensions.blockCoefficient);

    const runTopKn = (d: VesselDefinition): number => {
      const b = new Vessel(d.id, d, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      b.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
      runVessel(b, 60);
      return b.state.u / KNOT;
    };
    const ballastKn = runTopKn(ballastDef);
    const loadedKn = runTopKn(loadedDef);
    const heavyKn = runTopKn(heavyDef);
    expect(ballastKn).toBeCloseTo(loadedKn, 6);
    expect(heavyKn).toBeCloseTo(loadedKn, 6);

    const chicagoLocks = new LockSystem(CHICAGO_LOCK_CONFIG);
    const sooLocks = new LockSystem(SOO_LOCK_CONFIG);
    expect(chicagoLocks.vesselFits('chicago', markVDef.dimensions.length, markVDef.dimensions.beam).fits).toBe(true);
    expect(sooLocks.vesselFits('poe', markVDef.dimensions.length, markVDef.dimensions.beam).fits).toBe(true);
    expect(sooLocks.vesselFits('macarthur', markVDef.dimensions.length, markVDef.dimensions.beam).fits).toBe(true);

    // 30 s high-speed run in rough weather without breaking or sinking
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const env = new Environment('rough', 20261209, 'michigan');
    const waveBoat = new Vessel('mk5-rough', markVDef, {
      east: 0,
      north: 0,
      psi: 0,
      u: 25 * KNOT,
      v: 0,
      r: 0,
    });
    waveBoat.setInput({ throttle: 0.85, rudder: 0, thruster: 0 });
    runVessel(waveBoat, 30, env, geo);
    expect(waveBoat.damage.isBroken).toBe(false);
    expect(waveBoat.damage.isSunk).toBe(false);

    // Procedural 3D mesh builds cleanly in foreGroup / aftGroup split with twin waterjet pivots
    const meshInfo = buildVesselMesh(markVDef);
    expect(meshInfo.defId).toBe('mark-v-soc');
    expect(meshInfo.foreGroup.children.length).toBeGreaterThan(0);
    expect(meshInfo.aftGroup.children.length).toBeGreaterThan(0);
    expect(meshInfo.rudders.length).toBe(2);
    expect(meshInfo.bridgeEye.z).toBeLessThan(0);

    const box = new THREE.Box3().setFromObject(meshInfo.group);
    const size = new THREE.Vector3();
    box.getSize(size);
    expect(size.z).toBeGreaterThan(24.5);
    expect(size.z).toBeLessThan(27.0);
    expect(size.x).toBeGreaterThan(5.0);
    expect(size.x).toBeLessThan(6.0);
    expect(meshInfo.navLights).toBeTruthy();
    expect(meshInfo.searchlight).toBeTruthy();
    expect(meshInfo.whistlePuff).toBeNull();
    (meshInfo.group.userData.markV as MarkVParts).dispose();
  });

  it('builds photo-accurate high-fidelity mesh strictly split at z = 0 with PBR maps, splinter camo shader, and articulated waterjets', () => {
    const boat = createMarkV({ weathering: 0, camo: 0 });
    const parts = boat.userData.markV as MarkVParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(2);
    expect(parts.impellers).toHaveLength(2);
    expect(parts.reversingBuckets).toHaveLength(2);
    expect(parts.primaryRadar.children.length).toBeGreaterThan(0);
    expect(parts.flirTurret.children.length).toBeGreaterThan(0);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(boat);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(5.0);
    expect(size.x).toBeLessThan(6.0);
    expect(size.z).toBeGreaterThan(24.5);
    expect(size.z).toBeLessThan(27.0);
    expect(box.min.y).toBeCloseTo(-1.3, 1);
    expect(box.max.y).toBeGreaterThan(5.4);

    // Reversing bucket articulation
    const upRot = parts.reversingBuckets[0]!.rotation.x;
    parts.setReverseBucket(1);
    const downRot = parts.reversingBuckets[0]!.rotation.x;
    expect(Math.abs(downRot - upRot)).toBeGreaterThan(0.6);
    parts.setReverseBucket(0);
    expect(parts.reversingBuckets[0]!.rotation.x).toBeCloseTo(upRot, 5);

    const texturedMats = new Set<THREE.MeshStandardMaterial>();
    let uvMeshCount = 0;
    let shaderMeshCount = 0;
    boat.traverse((obj) => {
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
        if (mat && mat.userData?.markVWeatherShader === true) {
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
    expect(texturedMats.size).toBeGreaterThanOrEqual(6);
    expect(shaderMeshCount).toBeGreaterThan(20);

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

    parts.setCamo(1);
    parts.setCamo(0);
    parts.dispose();
  });
});
