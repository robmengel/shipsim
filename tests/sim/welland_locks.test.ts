import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import {
  WELLAND_ERIE_POOL_M,
  WELLAND_LOCK_CONFIG,
  WELLAND_LOCK_IDS,
  WELLAND_LOCK_SPECS,
  WELLAND_ONTARIO_POOL_M,
  queryWellandWorldPoolSurfaceY,
} from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { lockToWorldWithFrame } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';
import { generateContractBoard } from '@shipsim/sim-core/sim/contracts/ContractGenerator';

const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);

function loadWellandDepthField(): DepthField {
  const dir = new URL('../../public/data/bathymetry/welland/', import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  for (let tr = 0; tr < manifest.tileRows; tr++) {
    for (let tc = 0; tc < manifest.tileCols; tc++) {
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      df.setTile(tr, tc, new Int16Array(aligned));
    }
  }
  return df;
}

const DT = 1 / 60;

describe('Welland Canal Locks (Locks 1–8) & Entrance ENC Data', () => {
  it('loads welland, port-weller (ontario), and port-colborne (erie) bathymetry with >= 27 ft fairway', () => {
    const df = loadWellandDepthField();
    expect(df.manifest.insets?.length).toBe(3);

    const samples: [string, number, number, number][] = [
      ['Port Weller Outer', 43.248, -79.2167, 27],
      ['Lock 1 Chamber', 43.21743, -79.21344, 29],
      ['Thorold Flight Locks', 43.134, -79.1924, 29],
      ['Welland By-Pass', 43.04, -79.2126, 27],
      ['Guard Lock 8 Chamber', 42.8989, -79.24601, 29],
      ['Port Colborne Outer', 42.855, -79.255, 27],
    ];
    for (const [label, lat, lon, minFt] of samples) {
      const depthFt = (df.sampleDepth(lat, lon) ?? 0) / FOOT;
      expect(depthFt, `${label} depth`).toBeGreaterThanOrEqual(minFt);
    }

    const ontarioManifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/ontario/manifest.json', import.meta.url), 'utf8'),
    );
    expect(ontarioManifest.insets?.some((i) => i.id === 'port-weller')).toBe(true);

    const erieManifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/erie/manifest.json', import.meta.url), 'utf8'),
    );
    expect(erieManifest.insets?.some((i) => i.id === 'port-colborne')).toBe(true);
  });

  it('enforces authentic Seawaymax limits across all 11 chambers and filters Welland contracts', () => {
    const ls = new LockSystem(WELLAND_LOCK_CONFIG);
    expect(WELLAND_LOCK_IDS).toHaveLength(11);

    for (const id of WELLAND_LOCK_IDS) {
      // Edmund Fitzgerald (729 x 75 ft) fits all 11 Welland chambers with tight Seawaymax clearance
      expect(ls.vesselFits(id, fitzDef.dimensions.length, fitzDef.dimensions.beam).fits, `${id} fitz`).toBe(true);
      // Huron Carrier (500 x 56 ft) fits all 11 chambers
      expect(ls.vesselFits(id, huronDef.dimensions.length, huronDef.dimensions.beam).fits, `${id} huron`).toBe(true);
      // 1,000-footer Paul R. Tregurtha (1,013.5 x 105 ft) is barred from Welland
      expect(ls.vesselFits(id, tregurthaDef.dimensions.length, tregurthaDef.dimensions.beam).fits, `${id} tregurtha`).toBe(false);
    }

    const tregContracts = generateContractBoard(42, 'paul-r-tregurtha', tregurthaDef.dimensions.length);
    expect(tregContracts.some((c) => c.requiresLockage.includes('welland'))).toBe(false);
  });

  it('computes exact 9-pool stepped elevations from Lake Ontario (0 m) to Lake Erie (+99.3 m)', () => {
    const geo = new Geo(LAKE_ORIGINS.welland);
    const [wellerE, wellerN] = geo.toLocal({ lat: 43.245, lon: -79.2167 });
    expect(queryWellandWorldPoolSurfaceY(wellerE, wellerN)).toBeCloseTo(WELLAND_ONTARIO_POOL_M, 3);

    const [colborneE, colborneN] = geo.toLocal({ lat: 42.865, lon: -79.252 });
    expect(queryWellandWorldPoolSurfaceY(colborneE, colborneN)).toBeCloseTo(WELLAND_ERIE_POOL_M, 3);

    // Between Lock 3 (42.6 m) and Lock 4 (42.6..56.8 m)
    const [mid34E, mid34N] = geo.toLocal({ lat: 43.145, lon: -79.1922 });
    expect(queryWellandWorldPoolSurfaceY(mid34E, mid34N)).toBeCloseTo(42.6, 2);

    // Summit Welland By-Pass between Lock 7 (99.0 m) and Guard Lock 8 (99.0..99.3 m)
    const [bypassE, bypassN] = geo.toLocal({ lat: 43.04, lon: -79.2126 });
    expect(queryWellandWorldPoolSurfaceY(bypassE, bypassN)).toBeCloseTo(99.0, 2);
  });

  it('completes a full upbound Lock 1 lift (0 -> +14.2 m) for SS Edmund Fitzgerald', () => {
    const df = loadWellandDepthField();
    const world = new World('welland', df, 'calm', 303, 0, 'loaded');
    const sp1 = WELLAND_LOCK_SPECS['welland-1'];
    const [ce, cn] = lockToWorldWithFrame(0, 0, sp1.frame!);
    const { lat, lon } = world.geo.toLatLon(ce, cn);

    const vessel = world.spawnVessel('player', fitzDef, {
      lat,
      lon,
      headingDeg: (sp1.frame!.headingDeg + 180) % 360,
      speedKn: 0,
    });
    world.handleLockAction('select', 'welland-1');
    world.lockSystem!.requestLock('welland-1', ce, cn, fitzDef.dimensions.length, fitzDef.dimensions.beam, vessel.state.psi);

    // Step through equalize + gate open (ready_enter)
    for (let i = 0; i < Math.round(18 / DT); i++) world.step(DT);
    let snap = world.snapshot(1, false);
    const ch1Init = snap.locks!.locks.find((l) => l.id === 'welland-1')!;
    expect(ch1Init.phase).toBe('ready_enter');
    expect(ch1Init.direction).toBe('upbound');
    expect(snap.locks!.clearance?.canMoor).toBe(true);
    expect(snap.locks!.clearance?.portClearanceM).toBeGreaterThan(0.5);

    // Moor & lock through (6s close + 28s lift + 6s exit open)
    world.handleLockAction('toggleMoor');
    expect(world.snapshot(1, false).locks!.locks.find((l) => l.id === 'welland-1')!.moored).toBe(true);
    for (let i = 0; i < Math.round(42 / DT); i++) world.step(DT);

    snap = world.snapshot(1, false);
    const ch1Done = snap.locks!.locks.find((l) => l.id === 'welland-1')!;
    expect(ch1Done.phase).toBe('ready_exit');
    expect(ch1Done.waterElevationM).toBeCloseTo(14.2, 2);
    expect(ch1Done.westGateOpen).toBeCloseTo(1, 2);
    expect(vessel.surfaceY).toBeCloseTo(14.2, 2);
  });

  it('pre-equalizes and opens shared flight-lock gate from 4W upbound into 5W', () => {
    const df = loadWellandDepthField();
    const world = new World('welland', df, 'calm', 404, 0, 'loaded');
    const sp4w = WELLAND_LOCK_SPECS['welland-4w'];
    const [e4, n4] = lockToWorldWithFrame(0, sp4w.tCenterM, sp4w.frame!);
    const ll4 = world.geo.toLatLon(e4, n4);
    const vessel = world.spawnVessel('player', huronDef, {
      lat: ll4.lat,
      lon: ll4.lon,
      headingDeg: (sp4w.frame!.headingDeg + 180) % 360,
      speedKn: 0,
    });
    world.handleLockAction('select', 'welland-4w');
    world.lockSystem!.requestLock('welland-4w', e4, n4, huronDef.dimensions.length, huronDef.dimensions.beam, vessel.state.psi);
    for (let i = 0; i < Math.round(18 / DT); i++) world.step(DT);

    world.handleLockAction('toggleMoor');
    expect(world.snapshot(1, false).locks!.locks.find((l) => l.id === 'welland-4w')!.moored).toBe(true);
    for (let i = 0; i < Math.round(42 / DT); i++) world.step(DT);

    const snap = world.snapshot(1, false);
    const ch4w = snap.locks!.locks.find((l) => l.id === 'welland-4w')!;
    const ch5w = snap.locks!.locks.find((l) => l.id === 'welland-5w')!;
    expect(ch4w.phase).toBe('ready_exit');
    expect(ch4w.waterElevationM).toBeCloseTo(56.8, 2);
    // Neighbor 5W automatically matched 56.8 m and opened its north entry gate synchronously
    expect(ch5w.waterElevationM).toBeCloseTo(56.8, 2);
    expect(ch5w.phase).toBe('ready_enter');
    expect(ch5w.eastGateOpen).toBeCloseTo(1, 2);
  });
});
