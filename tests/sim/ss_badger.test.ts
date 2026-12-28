import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createSsBadger,
  type SsBadgerParts,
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

const badgerDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/ss-badger.json', import.meta.url), 'utf8'),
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

describe('SS Badger (1953 Christy Corp. Hull No. 370 · real-photo model)', () => {
  it('builds valid geometry strictly split at z = 0 with photo-accurate dimensions and articulated sea gate', () => {
    const ship = createSsBadger({ seaGateOpen: 0 });
    const parts = ship.userData.ssBadger as SsBadgerParts;
    expect(parts).toBeDefined();
    expect(parts.rudders).toHaveLength(1);
    expect(parts.propellers).toHaveLength(2);
    expect(parts.primaryRadar.children.length).toBeGreaterThan(0);
    expect(parts.auxRadar.children.length).toBeGreaterThan(0);
    expect(parts.funnelFore.children.length).toBeGreaterThan(0);
    expect(parts.funnelAft.children.length).toBeGreaterThan(0);

    // Sea gate toggle verification:
    const closedRot = parts.seaGatePivot.rotation.x;
    parts.setSeaGateOpen(1);
    const openRot = parts.seaGatePivot.rotation.x;
    expect(Math.abs(openRot - closedRot)).toBeGreaterThan(0.7);
    parts.setSeaGateOpen(0);
    expect(parts.seaGatePivot.rotation.x).toBeCloseTo(closedRot, 5);

    assertSplit(parts.foreGroup, -1);
    assertSplit(parts.aftGroup, 1);

    // Every textured PBR mesh must carry valid finite UVs and paired normal/roughness maps on core surfaces:
    let normalMappedCount = 0;
    let roughMappedCount = 0;
    let albedoMappedCount = 0;
    ship.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const hasTex = mats.some((mt) => {
        const s = mt as THREE.MeshStandardMaterial;
        if (s.map) albedoMappedCount++;
        if (s.normalMap) normalMappedCount++;
        if (s.roughnessMap) roughMappedCount++;
        return Boolean(s.map || s.normalMap || s.roughnessMap);
      });
      if (hasTex) {
        const uv = mesh.geometry.getAttribute('uv');
        expect(uv).toBeDefined();
        expect(uv.count).toBeGreaterThan(0);
        for (let i = 0; i < uv.count; i++) {
          expect(Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i))).toBe(true);
        }
      }
    });
    expect(albedoMappedCount).toBeGreaterThan(50);
    expect(normalMappedCount).toBeGreaterThan(50);
    expect(roughMappedCount).toBeGreaterThan(50);

    // Every topside weathered shader mesh must carry finite canonical aShipPos/aShipNorm attributes and a cache key:
    let topsideShaderMeshCount = 0;
    ship.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.geometry) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const shaderMat = mats.find((mt) => mt && mt.userData?.badgerTopsideShader === true);
      if (!shaderMat) return;
      topsideShaderMeshCount++;
      expect(typeof shaderMat.customProgramCacheKey).toBe('function');
      expect(shaderMat.customProgramCacheKey()).toBeTruthy();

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
    });
    expect(topsideShaderMeshCount).toBeGreaterThan(40);

    const box = new THREE.Box3().setFromObject(ship);
    const size = box.getSize(new THREE.Vector3());
    expect(size.x).toBeGreaterThan(18.0);
    expect(size.x).toBeLessThan(20.0);
    expect(size.z).toBeGreaterThan(124.5);
    expect(size.z).toBeLessThan(132.0);
    expect(box.min.y).toBeCloseTo(-5.64, 1);
    expect(box.max.y).toBeGreaterThan(24.0);
    expect(box.max.y).toBeLessThan(27.5);

    expect(parts.bridgeEye.z).toBeLessThan(-33);
    expect(parts.bridgeEye.y).toBeGreaterThan(15);
    parts.dispose();
  });

  it('buildVesselMesh routes ss-badger to the dedicated builder with equipment rigs', () => {
    const info = buildVesselMesh(badgerDef);
    expect(info.defId).toBe('ss-badger');
    expect(info.group.userData.ssBadger).toBeTruthy();
    expect(info.rudders).toHaveLength(1);
    expect(info.navLights).toBeTruthy();
    expect(info.searchlight).toBeTruthy();
    expect(info.whistlePuff).toBeTruthy();
    (info.group.userData.ssBadger as SsBadgerParts).dispose();
  });

  it('achieves realistic twin-screw steam speed with no bow thruster, turns, reverses, fits locks, and survives rough seas', () => {
    expect(badgerDef.bowThruster).toBeUndefined();
    expect(badgerDef.driveUnits).toHaveLength(2);

    const ship = new Vessel('badger', badgerDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    ship.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    runVessel(ship, 600);
    const topKn = ship.state.u / KNOT;
    expect(topKn).toBeGreaterThanOrEqual(15.0);
    expect(topKn).toBeLessThanOrEqual(17.5);

    // Starboard & port helm response
    const stbd = new Vessel('badger-stbd', badgerDef, {
      east: 0, north: 0, psi: 0, u: 12 * KNOT, v: 0, r: 0,
    });
    stbd.act.rpm = [100, 100];
    stbd.setInput({ throttle: 0.8, rudder: 30 * DEG, thruster: 0 });
    runVessel(stbd, 60);
    expect(stbd.state.r).toBeGreaterThan(0.005);
    expect(stbd.state.east).toBeGreaterThan(15);

    const port = new Vessel('badger-port', badgerDef, {
      east: 0, north: 0, psi: 0, u: 12 * KNOT, v: 0, r: 0,
    });
    port.act.rpm = [100, 100];
    port.setInput({ throttle: 0.8, rudder: -30 * DEG, thruster: 0 });
    runVessel(port, 60);
    expect(port.state.r).toBeLessThan(-0.005);
    expect(port.state.east).toBeLessThan(-15);

    // Decisive astern reversal
    const rev = new Vessel('badger-rev', badgerDef, {
      east: 0, north: 0, psi: 0, u: 10 * KNOT, v: 0, r: 0,
    });
    rev.setInput({ throttle: -1.0, rudder: 0, thruster: 0 });
    runVessel(rev, 240);
    expect(rev.state.u / KNOT).toBeLessThan(-1.0);

    // Lock sizing
    const soo = new LockSystem(SOO_LOCK_CONFIG);
    const welland = new LockSystem(WELLAND_LOCK_CONFIG);
    const chicago = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(soo.vesselFits('macarthur', badgerDef.dimensions.length, badgerDef.dimensions.beam).fits).toBe(true);
    expect(soo.vesselFits('poe', badgerDef.dimensions.length, badgerDef.dimensions.beam).fits).toBe(true);
    expect(welland.vesselFits('welland-1', badgerDef.dimensions.length, badgerDef.dimensions.beam).fits).toBe(true);
    expect(chicago.vesselFits('chicago', badgerDef.dimensions.length, badgerDef.dimensions.beam).fits).toBe(true);

    // Cargo ineligible (passenger/car ferry)
    expect(getVesselCargoSpec('ss-badger').eligible).toBe(false);

    // Rough weather survivability
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const env = new Environment('rough', 20261227, 'michigan');
    const rough = new Vessel('badger-rough', badgerDef, {
      east: 0, north: 0, psi: 0, u: 12 * KNOT, v: 0, r: 0,
    });
    rough.setInput({ throttle: 0.85, rudder: 0, thruster: 0 });
    runVessel(rough, 30, env, geo);
    expect(rough.damage.isBroken).toBe(false);
    expect(rough.damage.isSunk).toBe(false);
  });

  it('spawns afloat and departs cleanly from Ludington SS Badger Carferry Dock', () => {
    const ports: PortsFile = JSON.parse(
      readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
    );
    const spawn = ports.spawns.find((s) => s.id === 'michigan-ludington-badger-dock');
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
    const ludInset = manifest.insets?.find((i) => i.id === 'ludington-harbor');
    expect(ludInset).toBeDefined();
    const insetBuf = readFileSync(new URL(ludInset!.file, dir));
    df.setInset(
      ludInset!,
      new Int16Array(insetBuf.buffer.slice(insetBuf.byteOffset, insetBuf.byteOffset + insetBuf.byteLength)),
    );

    const world = new World('michigan', df, 'calm', 42);
    const ship = world.spawnVessel('player', badgerDef, {
      lat: spawn!.lat,
      lon: spawn!.lon,
      headingDeg: spawn!.headingDeg,
      speedKn: 0,
    });
    world.step(DT);
    expect(ship.damage.isGrounded).toBe(false);

    // Must remain afloat even at -0.5 m low water
    const lowWorld = new World('michigan', df, 'calm', 42, -0.5);
    const lowShip = lowWorld.spawnVessel('player', badgerDef, {
      lat: spawn!.lat,
      lon: spawn!.lon,
      headingDeg: spawn!.headingDeg,
      speedKn: 0,
    });
    lowWorld.step(DT);
    expect(lowShip.damage.isGrounded).toBe(false);

    // Depart slip toward Pere Marquette Lake at moderate ahead throttle (20 s + 40 s -> stays afloat)
    world.setControls('player', { throttle: 0.55, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(20 / DT); i++) world.step(DT);
    expect(ship.damage.isGrounded).toBe(false);
    expect(ship.damage.hullIntegrity).toBe(100);
    expect(ship.state.u).toBeGreaterThan(0.5);
    for (let i = 0; i < Math.round(40 / DT); i++) world.step(DT);
    expect(ship.damage.isGrounded).toBe(false);
    expect(ship.damage.hullIntegrity).toBe(100);
    expect(ship.state.u).toBeGreaterThan(1.5);
  });
});
