import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createSsChad,
  type SsChadParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { getVesselCargoSpec } from '@shipsim/sim-core/sim/cargo/Commodities';
import { resolveVesselCollisions } from '@shipsim/sim-core/sim/damage/Collision';
import { stepDamageModel } from '@shipsim/sim-core/sim/damage/DamageModel';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { computeVesselWakeSource } from '@shipsim/sim-core/sim/hydro/WakePhysics';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import { SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { WELLAND_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { applyLoadCondition } from '@shipsim/sim-core/sim/vessel/Loading';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { TorpedoSystem } from '@shipsim/sim-core/sim/weapons/TorpedoSystem';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const ssChadDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/ss-chad.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const subDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/uss-silversides.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

function runVessel(v: Vessel, seconds: number, env?: Environment, geo?: Geo, dt = DT): void {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    v.step(dt, geo, null, env, i * dt);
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

describe('The SS Chad (14 ft Michigan aluminum semi-V · white Chrysler outboard)', () => {
  it('builds valid geometry strictly split at z = 0 with Chrysler outboard, paired PBR maps, shader attrs, and monotonic weathering', () => {
    const boat = createSsChad({ weathering: 0 });
    const parts = boat.userData.ssChad as SsChadParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(1);
    expect(parts.outboardPivot).toBe(parts.rudders[0]);
    expect(parts.propeller).toBeDefined();
    expect(parts.propeller.children.length).toBeGreaterThanOrEqual(5);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(boat);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThanOrEqual(1.5);
    expect(size.x).toBeLessThanOrEqual(1.78);
    expect(size.z).toBeGreaterThanOrEqual(4.2);
    expect(size.z).toBeLessThanOrEqual(5.2);
    expect(box.min.y).toBeLessThanOrEqual(-0.2);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.58);

    const texturedMats = new Set<THREE.MeshStandardMaterial>();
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
          expect(uv).toBeDefined();
          for (let i = 0; i < uv.count; i++) {
            expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
          }
        }
        if (mat && mat.userData?.ssChadWeatherShader === true) {
          expect(typeof mat.customProgramCacheKey).toBe('function');
          expect(mat.customProgramCacheKey()).toBeTruthy();
          const pos = mesh.geometry.getAttribute('position');
          const shipPos = mesh.geometry.getAttribute('aShipPos');
          const shipNorm = mesh.geometry.getAttribute('aShipNorm');
          expect(shipPos).toBeDefined();
          expect(shipNorm).toBeDefined();
          expect(shipPos.count).toBe(pos.count);
          expect(shipNorm.count).toBe(pos.count);
          shaderMeshCount++;
        }
      }
    });
    expect(texturedMats.size).toBeGreaterThanOrEqual(4);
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

    parts.dispose();
  });

  it('buildVesselMesh routes ss-chad style to dedicated builder with small-boat equipment rigs', () => {
    const info = buildVesselMesh(ssChadDef);
    expect(info.defId).toBe('ss-chad');
    expect(info.group.userData.ssChad).toBeTruthy();
    expect(info.rudders).toHaveLength(1);
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeNull();
    (info.group.userData.ssChad as SsChadParts).dispose();
  });

  it('planes briskly, backs cleanly, carves symmetric turns, and stays RK4-stable at dt=1/60 and dt=1/20', () => {
    const boat = new Vessel('chad', ssChadDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    boat.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(boat, 30);
    const topKn = boat.state.u / KNOT;
    expect(topKn).toBeGreaterThanOrEqual(22);
    expect(topKn).toBeLessThanOrEqual(32);
    expect(boat.act.rpm).toHaveLength(1);
    expect(boat.act.rpm[0]).toBeCloseTo(2600, 1);
    expect(boat.heave).toBeGreaterThan(0.14);

    const wake = computeVesselWakeSource(
      boat.id,
      boat.wakeGroupId,
      ssChadDef,
      boat.state.east,
      boat.state.north,
      boat.state.psi,
      boat.state.u,
      boat.state.r,
      boat.act.rpm,
      boat.act.thruster,
      20,
    );
    expect(wake.waveAmpM).toBeLessThan(0.25);

    const rev = new Vessel('chad-rev', ssChadDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    rev.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(rev, 15);
    expect(rev.state.u / KNOT).toBeLessThan(-3.5);

    const stbd = new Vessel('chad-s', ssChadDef, { east: 0, north: 0, psi: 0, u: 16 * KNOT, v: 0, r: 0 });
    stbd.act.rpm = [2000];
    stbd.setInput({ throttle: 0.85, rudder: 30 * DEG, thruster: 0 });
    runVessel(stbd, 4);
    expect(stbd.state.r).toBeGreaterThan(0.1);
    expect(stbd.roll).toBeGreaterThan(0.02);

    const port = new Vessel('chad-p', ssChadDef, { east: 0, north: 0, psi: 0, u: 16 * KNOT, v: 0, r: 0 });
    port.act.rpm = [2000];
    port.setInput({ throttle: 0.85, rudder: -30 * DEG, thruster: 0 });
    runVessel(port, 4);
    expect(port.state.r).toBeLessThan(-0.1);
    expect(port.roll).toBeLessThan(-0.02);
    expect(Math.abs(stbd.state.r + port.state.r)).toBeLessThan(0.02);

    // Coarse dt=1/20 stability (used by headless tests & NPCs)
    const coarse = new Vessel('chad-coarse', ssChadDef, { east: 0, north: 0, psi: 0, u: 10 * KNOT, v: 0, r: 0 });
    coarse.setInput({ throttle: 1.0, rudder: 20 * DEG, thruster: 0 });
    runVessel(coarse, 20, undefined, undefined, 1 / 20);
    expect(Number.isFinite(coarse.state.east)).toBe(true);
    expect(Number.isFinite(coarse.state.north)).toBe(true);
    expect(Number.isFinite(coarse.state.u)).toBe(true);
    expect(Number.isFinite(coarse.state.r)).toBe(true);
  });

  it('is unreasonably seaworthy in 20 ft Lake Superior storm, collisions, grounding, and torpedo hits', () => {
    const geo = new Geo(LAKE_ORIGINS.superior);
    const storm = new Environment('storm', 20261230, 'superior');
    // Head into the storm waves
    const headRad = storm.waveDirTowardRad + Math.PI;
    const stormBoat = new Vessel('chad-storm', ssChadDef, { east: 0, north: 0, psi: headRad, u: 10 * KNOT, v: 0, r: 0 });
    stormBoat.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });

    let maxAbsRoll = 0;
    let maxAbsPitch = 0;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      stormBoat.step(DT, geo, null, storm, i * DT);
      maxAbsRoll = Math.max(maxAbsRoll, Math.abs(stormBoat.roll));
      maxAbsPitch = Math.max(maxAbsPitch, Math.abs(stormBoat.pitch));
    }

    expect(stormBoat.state.u / KNOT).toBeGreaterThan(18);
    expect(stormBoat.damage.girderStress).toBeLessThan(0.05);
    expect(stormBoat.damage.structuralFatigue).toBe(0);
    expect(stormBoat.damage.hullIntegrity).toBe(100);
    expect(stormBoat.damage.isBroken).toBe(false);
    expect(stormBoat.damage.isSunk).toBe(false);
    expect(maxAbsRoll).toBeLessThan(0.35);
    expect(maxAbsPitch).toBeLessThan(0.25);

    // Direct collision with SS Edmund Fitzgerald
    const fitz = new Vessel('fitz', fitzDef, { east: 0, north: 0, psi: 0, u: 8 * KNOT, v: 0, r: 0 });
    const chadCol = new Vessel('chad-col', ssChadDef, { east: 0, north: 5, psi: Math.PI, u: 8 * KNOT, v: 0, r: 0 });
    resolveVesselCollisions([fitz, chadCol], new Set(), DT);
    expect(chadCol.damage.hullIntegrity).toBe(100);
    expect(chadCol.damage.breachArea).toBe(0);
    expect(chadCol.damage.isBroken).toBe(false);
    expect(chadCol.damage.isSunk).toBe(false);

    // Severe grounding scrape
    stepDamageModel(
      chadCol.damage,
      5_000_000,
      10,
      -0.4,
      2.5,
      true,
      10,
      chadCol.mass,
      chadCol.L,
      chadCol.B,
      ssChadDef.dimensions.depth,
      ssChadDef.dimensions.draft,
      1.0,
      chadCol.def.seaworthiness,
    );
    expect(chadCol.damage.hullIntegrity).toBe(100);
    expect(chadCol.damage.isBroken).toBe(false);
    expect(chadCol.damage.isSunk).toBe(false);
    expect(chadCol.damage.floodFraction).toBe(0);

    // Direct torpedo hit from USS Silversides
    const torpSys = new TorpedoSystem();
    const shooter = new Vessel('sub', subDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    const fired = torpSys.fire(shooter, 0, 'bow', 0);
    expect(fired.ok).toBe(true);
    const launched = torpSys.torpedoSnapshots()[0]!;
    const target = new Vessel('chad-torp', ssChadDef, {
      east: launched.east,
      north: launched.north + 60,
      psi: Math.PI / 2,
      u: 0,
      v: 0,
      r: 0,
    });
    const vessels = [shooter, target];
    for (let i = 0; i < 600; i++) {
      torpSys.step(1 / 30, i / 30, vessels, geo, null);
    }
    expect(target.damage.torpedoHits).toBeGreaterThanOrEqual(1);
    expect(target.damage.hullIntegrity).toBe(100);
    expect(target.damage.isBroken).toBe(false);
    expect(target.damage.isSunk).toBe(false);
    expect(target.damage.floodFraction).toBe(0);

    // Constant draft across load conditions, non-cargo, fits all Great Lakes locks
    const ballast = applyLoadCondition(ssChadDef, 'ballast');
    const heavy = applyLoadCondition(ssChadDef, 'heavy');
    expect(ballast.dimensions.draft).toBe(ssChadDef.dimensions.draft);
    expect(heavy.dimensions.draft).toBe(ssChadDef.dimensions.draft);
    expect(getVesselCargoSpec('ss-chad').eligible).toBe(false);

    const soo = new LockSystem(SOO_LOCK_CONFIG);
    const welland = new LockSystem(WELLAND_LOCK_CONFIG);
    const chicago = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(soo.vesselFits('poe', ssChadDef.dimensions.length, ssChadDef.dimensions.beam).fits).toBe(true);
    expect(soo.vesselFits('macarthur', ssChadDef.dimensions.length, ssChadDef.dimensions.beam).fits).toBe(true);
    expect(welland.vesselFits('welland-1', ssChadDef.dimensions.length, ssChadDef.dimensions.beam).fits).toBe(true);
    expect(chicago.vesselFits('chicago', ssChadDef.dimensions.length, ssChadDef.dimensions.beam).fits).toBe(true);
  });
});
