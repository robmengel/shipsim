import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../packages/client/src/app/config';
import {
  extractSavedWorldState,
  loadPersistedSession,
  savePersistedSession,
} from '../../packages/client/src/app/SessionStore';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import {
  CHICAGO_LAKE_POOL_M,
  CHICAGO_LOCK_CONFIG,
  CHICAGO_RIVER_POOL_M,
  CHICAGO_TRANSFER_DURATION_S,
  worldToChicagoLock,
} from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const silversidesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/uss-silversides.json', import.meta.url), 'utf8'),
);
const badgerDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/ss-badger.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);
const ports: PortsFile = JSON.parse(readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'));

function loadChicagoWindow(lat = 41.8884, lon = -87.6064, radiusDeg = 0.08): DepthField {
  const dir = new URL('../../public/data/bathymetry/michigan/', import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  const lonRadius = radiusDeg / Math.max(Math.cos((lat * Math.PI) / 180), 0.3);
  const rMin = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat + radiusDeg)) / manifest.dLat)));
  const rMax = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat - radiusDeg)) / manifest.dLat)));
  const cMin = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon - lonRadius - manifest.ulLon) / manifest.dLon)));
  const cMax = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon + lonRadius - manifest.ulLon) / manifest.dLon)));
  for (let tr = Math.floor(rMin / manifest.tileSize); tr <= Math.floor(rMax / manifest.tileSize); tr++) {
    for (let tc = Math.floor(cMin / manifest.tileSize); tc <= Math.floor(cMax / manifest.tileSize); tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  const chicagoInset = manifest.insets?.find((i) => i.id === 'chicago-river');
  if (chicagoInset) {
    const buf = readFileSync(new URL(chicagoInset.file, dir));
    df.setInset(chicagoInset, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
  }
  return df;
}

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return [...map.keys()][i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, v);
    },
  };
}

const DT = 1 / 60;

describe('Chicago Harbor Lock (Chicago River <-> Lake Michigan)', () => {
  it('initializes on Lake Michigan with -0.90 m river pool, 0 m lake pool, and deep inset chamber slot', () => {
    const df = loadChicagoWindow();
    const world = new World('michigan', df, 'calm', 42, 0, 'loaded');
    expect(world.lockSystem).not.toBeNull();

    const snap = world.snapshot(1, false);
    expect(snap.locks?.complexId).toBe('chicago');
    expect(snap.locks?.westPoolM).toBeCloseTo(CHICAGO_RIVER_POOL_M, 2);
    expect(snap.locks?.eastPoolM).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);
    expect(snap.locks?.locks.length).toBe(1);
    expect(snap.locks?.locks[0]!.id).toBe('chicago');

    // Inset depth inside Chicago Lock chamber & approaches
    expect(df.sampleDepth(41.88843, -87.60642)!).toBeGreaterThanOrEqual(6.5);
    expect(df.sampleDepth(41.88834, -87.61153)!).toBeGreaterThanOrEqual(6.5);
    expect(df.sampleDepth(41.88853, -87.6002)!).toBeGreaterThanOrEqual(6.3);
  });

  it('enforces 600 x 80 ft chamber size limits across fleet vessels', () => {
    const ls = new LockSystem(CHICAGO_LOCK_CONFIG);
    expect(ls.vesselFits('chicago', silversidesDef.dimensions.length, silversidesDef.dimensions.beam).fits).toBe(true);
    expect(ls.vesselFits('chicago', badgerDef.dimensions.length, badgerDef.dimensions.beam).fits).toBe(true);
    expect(ls.vesselFits('chicago', tugDef.dimensions.length + bargeDef.dimensions.length, bargeDef.dimensions.beam).fits).toBe(
      true,
    );

    const fitzFit = ls.vesselFits('chicago', fitzDef.dimensions.length, fitzDef.dimensions.beam);
    expect(fitzFit.fits).toBe(false);
    expect(fitzFit.reason).toContain('Chicago Harbor Lock');

    const tregFit = ls.vesselFits('chicago', tregurthaDef.dimensions.length, tregurthaDef.dimensions.beam);
    expect(tregFit.fits).toBe(false);
  });

  it('physically blocks entry when the east gate is closed', () => {
    const df = loadChicagoWindow();
    const world = new World('michigan', df, 'calm', 99, 0, 'loaded');
    // Spawn on Lake Michigan side as Edmund Fitzgerald (too long for lock, so gates stay closed)
    const v = world.spawnVessel('player', fitzDef, {
      lat: 41.88853,
      lon: -87.6002,
      headingDeg: 268.7,
      speedKn: 3.5,
    });
    const initCh = world.snapshot(1, false).locks!.locks[0]!;
    expect(initCh.eastGateOpen).toBe(0);

    world.setControls('player', { throttle: 0.45, rudder: 0, thruster: 0 });
    let sawStrike = false;
    for (let i = 0; i < Math.round(70 / DT); i++) {
      world.step(DT);
      if (v.damage.hullIntegrity < 99.9) sawStrike = true;
    }

    const [sCenter] = worldToChicagoLock(v.state.east, v.state.north);
    const minBowS = sCenter - fitzDef.dimensions.length / 2;
    expect(minBowS).toBeGreaterThan(96); // Stopped outside closed East Gate at s = +103.5 m
    expect(sawStrike).toBe(true);
  });

  it('completes a full Lakebound transit (Chicago River -> Lake Michigan) with 410.5-ft SS Badger', () => {
    const df = loadChicagoWindow();
    const riverSpawn = ports.spawns.find((s) => s.id === 'michigan-chicago-river')!;
    expect(riverSpawn).toBeDefined();

    const world = new World('michigan', df, 'calm', 42, 0, 'loaded');
    const ship = world.spawnVessel('player', badgerDef, {
      lat: riverSpawn.lat,
      lon: riverSpawn.lon,
      headingDeg: riverSpawn.headingDeg,
      speedKn: 2.8,
    });
    expect(ship.surfaceY).toBeCloseTo(CHICAGO_RIVER_POOL_M, 2);

    // Sail eastbound through open West Gate into chamber (PD target s ~ 0, t ~ 0)
    const baseEastPsi = (88.68 * Math.PI) / 180;
    for (let i = 0; i < Math.round(360 / DT); i++) {
      const [s, t] = worldToChicagoLock(ship.state.east, ship.state.north);
      const errS = 0 - s;
      const throttle = Math.max(-0.6, Math.min(0.55, errS * 0.012 - ship.state.u * 0.55));
      const targetPsi = baseEastPsi - Math.max(-0.15, Math.min(0.15, t * 0.015));
      const psiErr = Math.atan2(Math.sin(targetPsi - ship.state.psi), Math.cos(targetPsi - ship.state.psi));
      const rudder = Math.max(-0.35, Math.min(0.35, psiErr * 2.5 - ship.state.r * 1.5));
      world.setControls('player', { throttle, rudder, thruster: 0 });
      world.step(DT);
      if (i % 10 === 0 && world.snapshot(1, false).locks!.clearance!.canMoor) {
        world.setControls('player', { throttle: 0, rudder: 0, thruster: 0 });
        break;
      }
    }

    const preMoor = world.snapshot(1, false).locks!.clearance!;
    expect(preMoor.insideStopBox).toBe(true);
    expect(preMoor.canMoor).toBe(true);

    // Tie lines -> closes West Gate, fills chamber from -0.90 m up to 0.0 m, opens East Gate
    world.handleLockAction('toggleMoor');
    expect(world.lockSystem!.isVesselMoored('player')).toBe(true);

    for (let i = 0; i < Math.round((CHICAGO_TRANSFER_DURATION_S + 14) / DT); i++) {
      world.step(DT);
    }

    const readySnap = world.snapshot(1, false);
    const ch = readySnap.locks!.locks[0]!;
    expect(ch.phase).toBe('ready_exit');
    expect(ch.waterElevationM).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);
    expect(ch.westGateOpen).toBe(0);
    expect(ch.eastGateOpen).toBeCloseTo(1, 3);
    expect(ship.surfaceY).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);

    // Cast off and sail out past the East Guide Pier into Lake Michigan
    world.handleLockAction('toggleMoor');
    expect(world.lockSystem!.isVesselMoored('player')).toBe(false);
    for (let i = 0; i < Math.round(220 / DT); i++) {
      const [s, t] = worldToChicagoLock(ship.state.east, ship.state.north);
      const targetPsi = baseEastPsi - Math.max(-0.15, Math.min(0.15, t * 0.015));
      const psiErr = Math.atan2(Math.sin(targetPsi - ship.state.psi), Math.cos(targetPsi - ship.state.psi));
      const rudder = Math.max(-0.35, Math.min(0.35, psiErr * 2.5 - ship.state.r * 1.5));
      world.setControls('player', { throttle: 0.65, rudder, thruster: 0 });
      world.step(DT);
      if (s > 220 && world.snapshot(1, false).locks!.locks[0]!.phase === 'idle') break;
    }

    const [sOut] = worldToChicagoLock(ship.state.east, ship.state.north);
    expect(sOut).toBeGreaterThan(220);
    expect(ship.surfaceY).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);
    expect(ship.damage.isGrounded).toBe(false);
    expect(ship.ukc).not.toBeNull();
    expect(ship.ukc!).toBeGreaterThan(0.5);
    expect(world.snapshot(1, false).locks!.locks[0]!.phase).toBe('idle');
  });

  it('completes a full Riverbound transit (Lake Michigan -> Chicago River) with USS Silversides', () => {
    const df = loadChicagoWindow();
    const lakeSpawn = ports.spawns.find((s) => s.id === 'michigan-chicago-lock-lake')!;
    expect(lakeSpawn).toBeDefined();

    const world = new World('michigan', df, 'calm', 77, 0, 'loaded');
    const boat = world.spawnVessel('player', silversidesDef, {
      lat: lakeSpawn.lat,
      lon: lakeSpawn.lon,
      headingDeg: lakeSpawn.headingDeg,
      speedKn: 3.5,
    });
    expect(boat.surfaceY).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);
    expect(world.snapshot(1, false).locks!.locks[0]!.eastGateOpen).toBeCloseTo(1, 3);

    // Sail westbound into the chamber through the open East Gate (PD target s ~ 0, t ~ 0)
    const baseWestPsi = (268.68 * Math.PI) / 180;
    for (let i = 0; i < Math.round(360 / DT); i++) {
      const [s, t] = worldToChicagoLock(boat.state.east, boat.state.north);
      const errS = s - 0;
      const throttle = Math.max(-0.6, Math.min(0.55, errS * 0.012 - boat.state.u * 0.55));
      const targetPsi = baseWestPsi + Math.max(-0.15, Math.min(0.15, t * 0.015));
      const psiErr = Math.atan2(Math.sin(targetPsi - boat.state.psi), Math.cos(targetPsi - boat.state.psi));
      const rudder = Math.max(-0.35, Math.min(0.35, psiErr * 2.5 - boat.state.r * 1.5));
      world.setControls('player', { throttle, rudder, thruster: 0 });
      world.step(DT);
      if (i % 10 === 0 && world.snapshot(1, false).locks!.clearance!.canMoor) {
        world.setControls('player', { throttle: 0, rudder: 0, thruster: 0 });
        break;
      }
    }

    expect(world.snapshot(1, false).locks!.clearance!.canMoor).toBe(true);
    world.handleLockAction('toggleMoor');

    for (let i = 0; i < Math.round((CHICAGO_TRANSFER_DURATION_S + 14) / DT); i++) {
      world.step(DT);
    }

    const lockedSnap = world.snapshot(1, false);
    expect(lockedSnap.locks!.locks[0]!.phase).toBe('ready_exit');
    expect(lockedSnap.locks!.locks[0]!.waterElevationM).toBeCloseTo(CHICAGO_RIVER_POOL_M, 2);
    expect(lockedSnap.locks!.locks[0]!.westGateOpen).toBeCloseTo(1, 3);
    expect(boat.surfaceY).toBeCloseTo(CHICAGO_RIVER_POOL_M, 2);

    // Cast off and sail into the Chicago River main stem
    world.handleLockAction('toggleMoor');
    for (let i = 0; i < Math.round(220 / DT); i++) {
      const [s, t] = worldToChicagoLock(boat.state.east, boat.state.north);
      const targetPsi = baseWestPsi + Math.max(-0.15, Math.min(0.15, t * 0.015));
      const psiErr = Math.atan2(Math.sin(targetPsi - boat.state.psi), Math.cos(targetPsi - boat.state.psi));
      const rudder = Math.max(-0.35, Math.min(0.35, psiErr * 2.5 - boat.state.r * 1.5));
      world.setControls('player', { throttle: 0.65, rudder, thruster: 0 });
      world.step(DT);
      if (s < -180 && world.snapshot(1, false).locks!.locks[0]!.phase === 'idle') break;
    }
    const [sWest] = worldToChicagoLock(boat.state.east, boat.state.north);
    expect(sWest).toBeLessThan(-180);
    expect(boat.surfaceY).toBeCloseTo(CHICAGO_RIVER_POOL_M, 2);
    expect(boat.damage.isGrounded).toBe(false);
  });

  it('stays hidden in standby when spawning elsewhere on Lake Michigan and persists lock state across reload', () => {
    const milw = ports.spawns.find((s) => s.id === 'michigan-milwaukee')!;
    const dfMilw = loadChicagoWindow(milw.lat, milw.lon, 0.1);
    const wFar = new World('michigan', dfMilw, 'calm', 11, 0, 'loaded');
    const farShip = wFar.spawnVessel('player', badgerDef, {
      lat: milw.lat,
      lon: milw.lon,
      headingDeg: milw.headingDeg,
    });
    const farSnap = wFar.snapshot(1, false);
    expect(farShip.surfaceY).toBe(0);
    expect(farSnap.locks!.locks[0]!.phase).toBe('idle');
    expect(farSnap.locks!.clearance!.distToLockM).toBeGreaterThan(farSnap.locks!.hudRevealDistM);

    // Persistence round-trip mid-transfer in Chicago Harbor Lock
    const storage = createMemoryStorage();
    const dfChi = loadChicagoWindow();
    const chiSpawn = ports.spawns.find((s) => s.id === 'michigan-chicago-river')!;
    const w1 = new World('michigan', dfChi, 'calm', 42, 0, 'loaded');
    w1.spawnVessel('player', silversidesDef, { lat: 41.88843, lon: -87.60642, headingDeg: 88.7, speedKn: 0 });
    w1.handleLockAction('toggleMoor');
    for (let i = 0; i < Math.round(12 / DT); i++) w1.step(DT);
    const snap1 = w1.snapshot(1, false);
    expect(snap1.locks!.locks[0]!.phase).toBe('transferring');

    savePersistedSession(
      {
        version: 1,
        savedAtMs: Date.now(),
        vesselChoiceId: 'uss-silversides',
        spawnId: chiSpawn.id,
        lake: 'michigan',
        weatherId: 'calm',
        loadId: 'loaded',
        waterLevelId: 'datum',
        waterLevelM: 0,
        world: extractSavedWorldState(snap1),
      },
      storage,
    );

    const loaded = loadPersistedSession(CONFIG.vessels, ports.spawns, storage);
    expect(loaded).not.toBeNull();
    const w2 = new World('michigan', dfChi, 'calm', 42, 0, 'loaded');
    w2.spawnVessel('player', silversidesDef, { lat: chiSpawn.lat, lon: chiSpawn.lon, headingDeg: chiSpawn.headingDeg });
    w2.restoreState(loaded!.world);

    for (let i = 0; i < Math.round((CHICAGO_TRANSFER_DURATION_S + 8) / DT); i++) w2.step(DT);
    const snap2 = w2.snapshot(1, false);
    expect(snap2.locks!.locks[0]!.phase).toBe('ready_exit');
    expect(snap2.locks!.locks[0]!.waterElevationM).toBeCloseTo(CHICAGO_LAKE_POOL_M, 2);
  });
});
