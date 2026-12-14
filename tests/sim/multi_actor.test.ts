import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { lockToWorld, SOO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);

function loadSooDepthField(): DepthField {
  const dir = new URL('../../public/data/bathymetry/soo/', import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  for (let tr = 0; tr < manifest.tileRows; tr++) {
    for (let tc = 0; tc < manifest.tileCols; tc++) {
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  return df;
}

const DT = 1 / 60;

describe('multi-actor World & LockSystem isolation (PR #2)', () => {
  it('maintains independent controls, per-actor loadId, and per-viewer snapshots', () => {
    const world = new World('stclair', null, 'calm', 42, 0, 'loaded');
    world.autoPrepareLocksOnSpawn = false;

    const p1 = world.spawnVessel('p1', huronDef, { lat: 42.45, lon: -82.7, headingDeg: 0 }, 'ballast');
    const p2 = world.spawnVessel('p2', huronDef, { lat: 42.46, lon: -82.68, headingDeg: 180 }, 'heavy');

    expect(p1.def.dimensions.draft).toBeLessThan(p2.def.dimensions.draft);

    world.setControls('p1', { throttle: 0.8, rudder: 0, thruster: 0 });
    world.setControls('p2', { throttle: -0.6, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(25 / DT); i++) world.step(DT);

    expect(world.vessels.get('p1')!.state.u).toBeGreaterThan(0.5);
    expect(world.vessels.get('p2')!.state.u).toBeLessThan(-0.1);

    // Changing load condition for p1 leaves p2 untouched
    world.setLoadCondition('loaded', 'p1');
    const p1DraftAfter = world.vessels.get('p1')!.def.dimensions.draft;
    const p2DraftAfter = world.vessels.get('p2')!.def.dimensions.draft;
    expect(p1DraftAfter).toBeCloseTo(huronDef.dimensions.draft, 4);
    expect(p2DraftAfter).toBeGreaterThan(huronDef.dimensions.draft);

    const snap1 = world.snapshot(1, false, 'p1');
    const snap2 = world.snapshot(1, false, 'p2');
    expect(snap1.loadId).toBe('loaded');
    expect(snap2.loadId).toBe('heavy');
  });

  it('supports concurrent independent Poe & MacArthur Lock transits, chamber isolation, and clean despawn release', () => {
    const df = loadSooDepthField();
    const world = new World('soo', df, 'calm', 77, 0, 'loaded');
    world.autoPrepareLocksOnSpawn = false;

    const [poeE, poeN] = lockToWorld(0, SOO_LOCK_CONFIG.specs.poe!.tCenterM);
    const [macE, macN] = lockToWorld(0, SOO_LOCK_CONFIG.specs.macarthur!.tCenterM);
    const poeLL = world.geo.toLatLon(poeE, poeN);
    const macLL = world.geo.toLatLon(macE, macN);

    world.spawnVessel('p1', clairDef, { lat: poeLL.lat, lon: poeLL.lon, headingDeg: SOO_LOCK_CONFIG.headingDeg });
    world.spawnVessel('p2', clairDef, { lat: macLL.lat, lon: macLL.lon, headingDeg: SOO_LOCK_CONFIG.headingDeg });

    // Claim & open both chambers independently
    world.handleLockAction('select', 'poe', 'p1');
    world.handleLockAction('request', 'poe', 'p1');
    world.handleLockAction('select', 'macarthur', 'p2');
    world.handleLockAction('request', 'macarthur', 'p2');

    for (let i = 0; i < Math.round(32 / DT); i++) world.step(DT);

    // p2 must NOT be able to steal p1's active Poe chamber while it is owned & ready_enter
    const stolen = world.lockSystem!.requestLock('poe', macE, macN, clairDef.dimensions.length, clairDef.dimensions.beam, 0, 'p2');
    expect(stolen).toBe(false);

    world.handleLockAction('toggleMoor', undefined, 'p1');
    world.handleLockAction('toggleMoor', undefined, 'p2');
    expect(world.lockSystem!.isVesselMoored('p1')).toBe(true);
    expect(world.lockSystem!.isVesselMoored('p2')).toBe(true);

    // Per-viewer snapshots report each player's own active chamber
    const snap1 = world.snapshot(1, false, 'p1');
    const snap2 = world.snapshot(1, false, 'p2');
    expect(snap1.locks!.activeLockId).toBe('poe');
    expect(snap2.locks!.activeLockId).toBe('macarthur');

    // Stepping 2 s holds both moored ships, populates all 8 mooring lines, and starts closing both entry gates
    for (let i = 0; i < Math.round(2 / DT); i++) world.step(DT);
    const snap1Stepped = world.snapshot(1, false, 'p1');
    const chPoe = snap1Stepped.locks!.locks.find((l) => l.id === 'poe')!;
    const chMac = world.snapshot(1, false, 'p2').locks!.locks.find((l) => l.id === 'macarthur')!;
    expect(snap1Stepped.locks!.mooringLines.length).toBe(8);
    expect(chPoe.phase).toBe('closing_entry');
    expect(chMac.phase).toBe('closing_entry');

    // Despawning p1 releases Poe Lock cleanly so another player can subsequently request it
    world.despawnVesselOrUnit('p1');
    expect(world.lockSystem!.isVesselMoored('p1')).toBe(false);
    const chPoeAfter = world.snapshot(1, false, 'p2').locks!.locks.find((l) => l.id === 'poe')!;
    expect(chPoeAfter.phase).toBe('idle');
    expect(chPoeAfter.moored).toBe(false);
  });

  it('prevents closing entry gates onto a second vessel straddling the gate sill', () => {
    const df = loadSooDepthField();
    const world = new World('soo', df, 'calm', 88, 0, 'loaded');
    world.autoPrepareLocksOnSpawn = false;

    const poeSpec = SOO_LOCK_CONFIG.specs.poe!;
    const [inE, inN] = lockToWorld(0, poeSpec.tCenterM);
    const [gateE, gateN] = lockToWorld(-poeSpec.lengthM / 2, poeSpec.tCenterM);
    const inLL = world.geo.toLatLon(inE, inN);
    const gateLL = world.geo.toLatLon(gateE, gateN);

    world.spawnVessel('p1', clairDef, { lat: inLL.lat, lon: inLL.lon, headingDeg: SOO_LOCK_CONFIG.headingDeg });
    world.spawnVessel('p2', clairDef, { lat: gateLL.lat, lon: gateLL.lon, headingDeg: SOO_LOCK_CONFIG.headingDeg });

    world.handleLockAction('select', 'poe', 'p1');
    world.handleLockAction('request', 'poe', 'p1');
    for (let i = 0; i < Math.round(32 / DT); i++) world.step(DT);

    // Moor p1 inside Poe -> closing_entry starts, but p2 sits directly across the west gate sill
    world.handleLockAction('toggleMoor', undefined, 'p1');
    for (let i = 0; i < Math.round(10 / DT); i++) world.step(DT);

    const lockedOpen = world.snapshot(1, false, 'p1').locks!.locks.find((l) => l.id === 'poe')!;
    expect(lockedOpen.phase).toBe('closing_entry');
    expect(lockedOpen.westGateOpen).toBeGreaterThan(0.95);

    // Move p2 well clear west of the gate sill -> entry gate closes smoothly and begins transferring
    const [clearE, clearN] = lockToWorld(-poeSpec.lengthM / 2 - 120, poeSpec.tCenterM);
    world.vessels.get('p2')!.state.east = clearE;
    world.vessels.get('p2')!.state.north = clearN;

    for (let i = 0; i < Math.round(32 / DT); i++) world.step(DT);
    const closingAfterClear = world.snapshot(1, false, 'p1').locks!.locks.find((l) => l.id === 'poe')!;
    expect(closingAfterClear.westGateOpen).toBe(0);
    expect(closingAfterClear.phase).toBe('transferring');
  });

  it('resolves collisions and impact damage between two player-controlled vessels', () => {
    const world = new World('stclair', null, 'calm', 99, 0, 'loaded');
    world.autoPrepareLocksOnSpawn = false;

    const p1 = world.spawnVessel('p1', clairDef, { lat: 42.45, lon: -82.7, headingDeg: 0, speedKn: 6 });
    const [e2, n2] = world.geo.toLatLon(0, 62) ? [0, 62] : [0, 62];
    const ll2 = world.geo.toLatLon(e2, n2);
    const p2 = world.spawnVessel('p2', clairDef, { lat: ll2.lat, lon: ll2.lon, headingDeg: 180, speedKn: 6 });
    p2.state.east = p1.state.east;
    p2.state.north = p1.state.north + 62; // 62 m center spacing for 61 m hulls -> collides within 1 s

    for (let i = 0; i < Math.round(2 / DT); i++) world.step(DT);

    expect(p1.damage.hullIntegrity).toBeLessThan(100);
    expect(p2.damage.hullIntegrity).toBeLessThan(100);
    expect(p2.state.north - p1.state.north).toBeGreaterThan(55);
  });
});
