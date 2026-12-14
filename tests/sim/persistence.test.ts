import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../packages/client/src/app/config';
import {
  clearPersistedSession,
  extractSavedWorldState,
  loadPersistedSession,
  savePersistedSession,
  SESSION_STORAGE_KEY,
} from '../../packages/client/src/app/SessionStore';
import { FOOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { WATER_LEVEL_BY_ID } from '@shipsim/sim-core/sim/vessel/Loading';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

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

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function loadLakeField(lake: LakeId): DepthField {
  const dir = new URL(`../../public/data/bathymetry/${lake}/`, import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  for (let tr = 0; tr < manifest.tileRows; tr++) {
    for (let tc = 0; tc < manifest.tileCols; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  return df;
}

const DT = 1 / 60;

describe('Voyage session persistence', () => {
  it('round-trips single vessel pose, controls, sea state, load, water level, and continuing hull breach flooding', () => {
    const storage = createMemoryStorage();
    const df1 = loadLakeField('stclair');
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const summerM = WATER_LEVEL_BY_ID.summer.offsetM;

    const w1 = new World('stclair', df1, 'gale', 20261204, summerM, 'heavy');
    const v1 = w1.spawnVessel('player', fitzDef, {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
      speedKn: 10,
    });
    w1.setControls('player', { throttle: 0.7, rudder: 0.08, thruster: 0 });
    for (let i = 0; i < Math.round(15 / DT); i++) w1.step(DT);

    // Inject hull breach below 85% integrity and active flooding
    v1.damage.hullIntegrity = 62;
    v1.damage.breachArea = 0.015 * ((85 - 62) / 85) ** 1.5;
    v1.damage.floodFraction = 0.28;
    v1.damage.structuralFatigue = 44;

    const snap1 = w1.snapshot(1, false);
    const saved = savePersistedSession(
      {
        version: 1,
        savedAtMs: Date.now(),
        vesselChoiceId: 'edmund-fitzgerald',
        spawnId: spawn.id,
        lake: 'stclair',
        weatherId: 'gale',
        loadId: 'heavy',
        waterLevelId: 'summer',
        waterLevelM: summerM,
        world: extractSavedWorldState(snap1),
        trail: [
          [v1.state.east - 120, v1.state.north - 140],
          [v1.state.east, v1.state.north],
        ],
      },
      storage,
    );
    expect(saved).toBe(true);

    const loaded = loadPersistedSession(CONFIG.vessels, ports.spawns, storage);
    expect(loaded).not.toBeNull();
    expect(loaded!.weatherId).toBe('gale');
    expect(loaded!.loadId).toBe('heavy');
    expect(loaded!.waterLevelId).toBe('summer');
    expect(loaded!.trail?.length).toBe(2);

    const df2 = loadLakeField('stclair');
    const w2 = new World('stclair', df2, loaded!.weatherId, 20261204, loaded!.waterLevelM, loaded!.loadId);
    const v2 = w2.spawnVessel('player', fitzDef, {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
    });
    w2.restoreState(loaded!.world);

    expect(v2.state.east).toBeCloseTo(v1.state.east, 1);
    expect(v2.state.north).toBeCloseTo(v1.state.north, 1);
    expect(v2.state.psi).toBeCloseTo(v1.state.psi, 3);
    expect(v2.state.u).toBeCloseTo(v1.state.u, 2);
    expect(v2.input.throttle).toBeCloseTo(0.7, 2);
    expect(v2.damage.hullIntegrity).toBeCloseTo(62, 1);
    expect(v2.damage.breachArea).toBeGreaterThan(0);
    expect(v2.damage.floodFraction).toBeCloseTo(0.28, 3);
    expect(v2.damage.structuralFatigue).toBeCloseTo(44, 1);
    expect(w2.env.preset.id).toBe('gale');
    expect(w2.waterLevelM).toBeCloseTo(2 * FOOT, 3);

    // Confirm hull breach continues flooding when stepping restored world
    for (let i = 0; i < Math.round(5 / DT); i++) w2.step(DT);
    expect(v2.damage.floodFraction).toBeGreaterThan(0.28);
  });

  it('round-trips a coupled ATB tug-barge unit with zero pose discontinuity', () => {
    const storage = createMemoryStorage();
    const df1 = loadLakeField('stclair');
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;

    const w1 = new World('stclair', df1, 'rough', 20261204, 0, 'loaded');
    const u1 = w1.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
      speedKn: 8,
    });
    w1.setControls('player', { throttle: 0.8, rudder: -0.05, thruster: 0 });
    for (let i = 0; i < Math.round(10 / DT); i++) w1.step(DT);
    u1.coupling.fatigue = 18.5;

    const tugBefore = { ...u1.tug.state };
    const bargeBefore = { ...u1.barge.state };

    savePersistedSession(
      {
        version: 1,
        savedAtMs: Date.now(),
        vesselChoiceId: 'atb-mackinac',
        spawnId: spawn.id,
        lake: 'stclair',
        weatherId: 'rough',
        loadId: 'loaded',
        waterLevelId: 'datum',
        waterLevelM: 0,
        world: extractSavedWorldState(w1.snapshot(1, false)),
      },
      storage,
    );

    const loaded = loadPersistedSession(CONFIG.vessels, ports.spawns, storage)!;
    const df2 = loadLakeField('stclair');
    const w2 = new World('stclair', df2, loaded.weatherId, 20261204, loaded.waterLevelM, loaded.loadId);
    const u2 = w2.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
    });
    w2.restoreState(loaded.world);

    expect(Math.hypot(u2.tug.state.east - tugBefore.east, u2.tug.state.north - tugBefore.north)).toBeLessThan(0.05);
    expect(Math.hypot(u2.barge.state.east - bargeBefore.east, u2.barge.state.north - bargeBefore.north)).toBeLessThan(
      0.05,
    );
    expect(u2.coupling.status).toBe(u1.coupling.status);
    expect(u2.coupling.fatigue).toBeCloseTo(18.5, 1);

    // Step one tick and confirm no artificial pin spike or jump
    w2.step(DT);
    expect(u2.coupling.status).toBe('coupled');
    expect(Math.hypot(u2.tug.state.east - tugBefore.east, u2.tug.state.north - tugBefore.north)).toBeLessThan(0.25);
  });

  it('round-trips a moored Soo Locks vessel mid-transfer and finishes locking to exit', () => {
    const storage = createMemoryStorage();
    const df1 = loadLakeField('soo');
    const spawn = ports.spawns.find((s) => s.id === 'soo-poe-chamber')!;

    const w1 = new World('soo', df1, 'calm', 20261204, 0, 'loaded');
    w1.spawnVessel('player', tregurthaDef, {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
    });
    w1.handleLockAction('toggleMoor');
    for (let i = 0; i < Math.round(18 / DT); i++) w1.step(DT);

    const midSnap = w1.snapshot(1, false);
    const midPoe = midSnap.locks!.locks.find((l) => l.id === 'poe')!;
    const midElev = midPoe.waterElevationM;
    expect(midPoe.phase).toBe('transferring');
    expect(midPoe.moored).toBe(true);
    expect(midElev).toBeGreaterThan(0.5);
    expect(midElev).toBeLessThan(6.0);

    savePersistedSession(
      {
        version: 1,
        savedAtMs: Date.now(),
        vesselChoiceId: 'paul-r-tregurtha',
        spawnId: spawn.id,
        lake: 'soo',
        weatherId: 'calm',
        loadId: 'loaded',
        waterLevelId: 'datum',
        waterLevelM: 0,
        world: extractSavedWorldState(midSnap),
      },
      storage,
    );

    const loaded = loadPersistedSession(CONFIG.vessels, ports.spawns, storage)!;
    const df2 = loadLakeField('soo');
    const w2 = new World('soo', df2, loaded.weatherId, 20261204, loaded.waterLevelM, loaded.loadId);
    const v2 = w2.spawnVessel('player', tregurthaDef, {
      lat: spawn.lat,
      lon: spawn.lon,
      headingDeg: spawn.headingDeg,
    });
    w2.restoreState(loaded.world);

    const restoredPoe = w2.snapshot(1, false).locks!.locks.find((l) => l.id === 'poe')!;
    expect(restoredPoe.moored).toBe(true);
    expect(restoredPoe.phase).toBe('transferring');
    expect(restoredPoe.waterElevationM).toBeCloseTo(midElev, 2);
    expect(v2.surfaceY).toBeCloseTo(midElev, 2);

    // Finish transfer + exit gate opening cleanly
    for (let i = 0; i < Math.round(30 / DT); i++) w2.step(DT);
    const readyPoe = w2.snapshot(1, false).locks!.locks.find((l) => l.id === 'poe')!;
    expect(readyPoe.phase).toBe('ready_exit');
    expect(readyPoe.eastGateOpen).toBeCloseTo(1, 2);
    expect(v2.surfaceY).toBeCloseTo(0, 2);

    w2.handleLockAction('toggleMoor');
    expect(w2.snapshot(1, false).locks!.locks.find((l) => l.id === 'poe')!.moored).toBe(false);
  });

  it('clears saved sessions on reset and rejects corrupt or mismatched storage payloads', () => {
    const storage = createMemoryStorage();
    const df = loadLakeField('stclair');
    const spawn = ports.spawns.find((s) => s.id === 'stclair-windmill-pt')!;
    const w = new World('stclair', df, 'moderate', 1, 0, 'loaded');
    w.spawnVessel('player', fitzDef, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });

    const validSession = {
      version: 1 as const,
      savedAtMs: Date.now(),
      vesselChoiceId: 'edmund-fitzgerald',
      spawnId: spawn.id,
      lake: 'stclair' as const,
      weatherId: 'moderate' as const,
      loadId: 'loaded' as const,
      waterLevelId: 'datum' as const,
      waterLevelM: 0,
      world: extractSavedWorldState(w.snapshot(1, false)),
    };

    savePersistedSession(validSession, storage);
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).not.toBeNull();
    clearPersistedSession(storage);
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();

    storage.setItem(SESSION_STORAGE_KEY, '{bad json');
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();

    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...validSession, version: 2 }));
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();

    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...validSession, vesselChoiceId: 'nonexistent' }));
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();

    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...validSession, lake: 'erie' }));
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();

    const nanWorld = extractSavedWorldState(w.snapshot(1, false));
    nanWorld.vessels[0]!.east = Number.NaN;
    storage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...validSession, world: nanWorld }));
    expect(loadPersistedSession(CONFIG.vessels, ports.spawns, storage)).toBeNull();
  });
});
