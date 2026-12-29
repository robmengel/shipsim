import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createVikingOctantis,
  type VikingOctantisParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { getVesselCargoSpec } from '@shipsim/sim-core/sim/cargo/Commodities';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import { SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { WELLAND_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const octantisDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/viking-octantis.json', import.meta.url), 'utf8'),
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

describe('Viking Octantis (VARD Polar Class 6 · IMO 9863194 · real-photo model)', () => {
  it('builds valid geometry strictly split at z = 0 with photo-accurate dimensions, twin Azipods, and articulated Hangar door', () => {
    const ship = createVikingOctantis({ hangarDoorOpen: 0 });
    const parts = ship.userData.vikingOctantis as VikingOctantisParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(2);
    expect(parts.propellers).toHaveLength(2);
    expect(parts.primaryRadar.children.length).toBeGreaterThan(0);
    expect(parts.auxRadar.children.length).toBeGreaterThan(0);
    expect(parts.mastFlags.length).toBeGreaterThanOrEqual(1);

    // Articulated stern Hangar door toggle
    const closedRot = parts.hangarDoorPivot.rotation.x;
    parts.setHangarDoorOpen(1);
    const openRot = parts.hangarDoorPivot.rotation.x;
    expect(Math.abs(openRot - closedRot)).toBeGreaterThan(1.2);
    parts.setHangarDoorOpen(0);
    expect(parts.hangarDoorPivot.rotation.x).toBeCloseTo(closedRot, 5);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    const box = new THREE.Box3().setFromObject(ship);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThanOrEqual(23.5);
    expect(size.x).toBeLessThanOrEqual(30.0);
    expect(size.z).toBeGreaterThanOrEqual(204.0);
    expect(size.z).toBeLessThanOrEqual(208.0);
    expect(box.min.y).toBeCloseTo(-6.0, 0);
    expect(Math.abs(box.min.y + 6.0)).toBeLessThanOrEqual(0.25);
    expect(box.max.y).toBeGreaterThanOrEqual(33.0);
    expect(box.max.y).toBeLessThanOrEqual(36.0);

    expect(parts.bridgeEye.z).toBeLessThan(-55);
    expect(parts.bridgeEye.y).toBeGreaterThanOrEqual(20.0);
    expect(parts.bridgeEye.y).toBeLessThanOrEqual(23.0);
    parts.dispose();
  });

  it('provides paired PBR maps, canonical shader attributes, finite UVs, and monotonic setWeathering', () => {
    const ship = createVikingOctantis({ weathering: 0 });
    const parts = ship.userData.vikingOctantis as VikingOctantisParts;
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
        if (mat && mat.userData?.vikingOctantisWeatherShader === true) {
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

  it('buildVesselMesh routes viking-octantis style to dedicated builder with equipment rigs', () => {
    const info = buildVesselMesh(octantisDef);
    expect(info.defId).toBe('viking-octantis');
    expect(info.group.userData.vikingOctantis).toBeTruthy();
    expect(info.rudders).toHaveLength(2);
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeTruthy();
    (info.group.userData.vikingOctantis as VikingOctantisParts).dispose();
  });

  it('delivers ~18 kn twin-Azipod speed, symmetric 45° helm agility, bow thruster yaw, astern backing, Seawaymax locks, and rough-sea survival', () => {
    expect(octantisDef.driveUnits).toHaveLength(2);
    expect(octantisDef.bowThruster).toBeDefined();
    expect(octantisDef.bowThruster!.maxThrust).toBeGreaterThanOrEqual(200_000);

    // Full-ahead steady speed
    const ship = new Vessel('vo', octantisDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    ship.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(ship, 600);
    const topKn = ship.state.u / KNOT;
    expect(topKn).toBeGreaterThanOrEqual(17.0);
    expect(topKn).toBeLessThanOrEqual(19.0);

    // Symmetric 45° helm turns
    const stbd = new Vessel('vo-stbd', octantisDef, { east: 0, north: 0, psi: 0, u: 14 * KNOT, v: 0, r: 0 });
    stbd.act.rpm = [120, 120];
    stbd.setInput({ throttle: 0.78, rudder: 45 * DEG, thruster: 0 });
    runVessel(stbd, 45);
    expect(stbd.state.r).toBeGreaterThan(0.008);

    const port = new Vessel('vo-port', octantisDef, { east: 0, north: 0, psi: 0, u: 14 * KNOT, v: 0, r: 0 });
    port.act.rpm = [120, 120];
    port.setInput({ throttle: 0.78, rudder: -45 * DEG, thruster: 0 });
    runVessel(port, 45);
    expect(port.state.r).toBeLessThan(-0.008);
    expect(Math.abs(stbd.state.r + port.state.r)).toBeLessThan(0.003);

    // Stationary bow thruster authority
    const thr = new Vessel('vo-thr', octantisDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    thr.setInput({ throttle: 0, rudder: 0, thruster: 1.0 });
    runVessel(thr, 25);
    expect(thr.state.r).toBeGreaterThan(0.003);
    expect(thr.state.east).toBeGreaterThan(1.0);

    // Decisive astern reversal
    const rev = new Vessel('vo-rev', octantisDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    rev.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(rev, 180);
    expect(rev.state.u / KNOT).toBeLessThan(-4.0);

    // Lock compatibility: fits Soo MacArthur, Soo Poe, Welland; rejected by Chicago Harbor Lock
    const soo = new LockSystem(SOO_LOCK_CONFIG);
    const welland = new LockSystem(WELLAND_LOCK_CONFIG);
    const chicago = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(soo.vesselFits('macarthur', octantisDef.dimensions.length, octantisDef.dimensions.beam).fits).toBe(true);
    expect(soo.vesselFits('poe', octantisDef.dimensions.length, octantisDef.dimensions.beam).fits).toBe(true);
    expect(welland.vesselFits('welland-1', octantisDef.dimensions.length, octantisDef.dimensions.beam).fits).toBe(true);
    expect(chicago.vesselFits('chicago', octantisDef.dimensions.length, octantisDef.dimensions.beam).fits).toBe(false);

    // Passenger expedition ship is not bulk-cargo eligible
    expect(getVesselCargoSpec('viking-octantis').eligible).toBe(false);

    // Survives rough Lake Superior weather
    const geo = new Geo(LAKE_ORIGINS.superior);
    const env = new Environment('rough', 20261228, 'superior');
    const rough = new Vessel('vo-rough', octantisDef, { east: 0, north: 0, psi: 0, u: 12 * KNOT, v: 0, r: 0 });
    rough.setInput({ throttle: 0.8, rudder: 0, thruster: 0 });
    runVessel(rough, 30, env, geo);
    expect(rough.damage.isBroken).toBe(false);
    expect(rough.damage.isSunk).toBe(false);
  });

  it('spawns afloat with positive UKC at Milwaukee Harbor Approach', () => {
    const ports: PortsFile = JSON.parse(
      readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
    );
    const spawn = ports.spawns.find((s) => s.id === 'michigan-milwaukee');
    expect(spawn).toBeDefined();
    expect(spawn!.lake).toBe('michigan');

    const dir = new URL('../../public/data/bathymetry/michigan/', import.meta.url);
    const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
    const df = new DepthField(manifest);
    const b = df.getWindowBounds(spawn!.lat, spawn!.lon, 0.08, 1);
    for (let tr = Math.floor(b.r0 / manifest.tileSize); tr <= Math.floor(b.r1 / manifest.tileSize); tr++) {
      for (let tc = Math.floor(b.c0 / manifest.tileSize); tc <= Math.floor(b.c1 / manifest.tileSize); tc++) {
        if (df.isTileOmitted(tr, tc)) continue;
        const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
        df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
      }
    }

    const world = new World('michigan', df, 'calm', 42);
    const ship = world.spawnVessel('player', octantisDef, {
      lat: spawn!.lat,
      lon: spawn!.lon,
      headingDeg: spawn!.headingDeg,
      speedKn: 0,
    });
    world.step(DT);
    expect(ship.damage.isGrounded).toBe(false);
    expect(ship.ukc).not.toBeNull();
    expect(ship.ukc!).toBeGreaterThan(2.0);
  });
});
