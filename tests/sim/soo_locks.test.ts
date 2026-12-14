import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildTerrainMesh } from '../../packages/client/src/render/terrain/Terrain';
import { FOOT, KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { LockSystem } from '@shipsim/sim-core/sim/locks/LockSystem';
import {
  lockToWorld,
  SOO_AXIS_E,
  SOO_AXIS_N,
  SOO_LOWER_POOL_M,
  SOO_TRANSFER_DURATION_S,
  SOO_UPPER_POOL_M,
  worldToLock,
} from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);

function loadSooDepthField(): DepthField {
  const dir = new URL('../../public/data/bathymetry/soo/', import.meta.url);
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

describe('Soo Locks (Poe & MacArthur)', () => {
  it('loads soo bathymetry tiles with >= 29 ft navigable canals and dry land on both banks', () => {
    const df = loadSooDepthField();
    const westDepthFt = (df.sampleDepth(46.50309, -84.3572) ?? 0) / FOOT;
    const centerDepthFt = (df.sampleDepth(46.5026, -84.349) ?? 0) / FOOT;
    const eastDepthFt = (df.sampleDepth(46.50211, -84.3408) ?? 0) / FOOT;

    console.log(
      `[soo] depths: west=${westDepthFt.toFixed(1)}ft, chamber=${centerDepthFt.toFixed(1)}ft, east=${eastDepthFt.toFixed(1)}ft`,
    );
    expect(westDepthFt).toBeGreaterThan(29);
    expect(centerDepthFt).toBeGreaterThan(25);
    expect(eastDepthFt).toBeGreaterThan(29);

    const geo = new Geo(LAKE_ORIGINS.soo);
    for (const [label, s, t] of [
      ['Michigan South Bank', 0, 110],
      ['North Lock Island', 0, -70],
      ['Whitefish Island', 0, -300],
      ['Ontario North Bank', 0, -520],
    ] as const) {
      const [e, n] = lockToWorld(s, t);
      const depthM = df.sampleDepthLocal(geo, e, n, 0) ?? 99;
      expect(depthM, `${label} should be dry land`).toBeLessThanOrEqual(0);
    }
  });

  it('checks vessel dimensions: Tregurtha fits Poe Lock only; Fitzgerald fits both Poe & MacArthur', () => {
    const ls = new LockSystem();
    expect(ls.vesselFits('poe', tregurthaDef.dimensions.length, tregurthaDef.dimensions.beam).fits).toBe(true);
    expect(ls.vesselFits('macarthur', tregurthaDef.dimensions.length, tregurthaDef.dimensions.beam).fits).toBe(false);
    expect(ls.vesselFits('poe', fitzDef.dimensions.length, fitzDef.dimensions.beam).fits).toBe(true);
    expect(ls.vesselFits('macarthur', fitzDef.dimensions.length, fitzDef.dimensions.beam).fits).toBe(true);
  });

  it('slides cleanly along approach pier fenders and halts on closed miter gate impact', () => {
    const df = loadSooDepthField();
    // Test 1: graze the West Center Pier (t=+16.77) at a shallow 5 deg angle at 1.5 kn
    const worldSlide = new World('soo', df, 'calm', 101, 0, 'loaded');
    const slideVessel = worldSlide.spawnVessel('player', tregurthaDef, {
      lat: 46.50304,
      lon: -84.3548,
      headingDeg: 100, // Gentle 5 deg convergence toward West Center Pier
      speedKn: 1.5,
    });
    worldSlide.setControls('player', { throttle: 0.25, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(30 / DT); i++) {
      worldSlide.step(DT);
    }

    const [, tSlide] = worldToLock(slideVessel.state.east, slideVessel.state.north);
    expect(slideVessel.damage.hullIntegrity).toBeCloseTo(100, 1);
    expect(tSlide).toBeLessThan(1.2); // Deflected cleanly north of the pier without snagging or breaking
    expect(tSlide).toBeGreaterThan(-16); // Cushioned along pier rather than punting across basin

    // Test 2: switch to MacArthur so Poe's west gate closes at s = -182.88, then drive straight into it at 4 kn
    const worldGate = new World('soo', df, 'calm', 102, 0, 'loaded');
    const gateVessel = worldGate.spawnVessel('player', fitzDef, {
      lat: 46.50288,
      lon: -84.3538,
      headingDeg: 95,
      speedKn: 4.0,
    });
    worldGate.handleLockAction('select', 'macarthur');
    worldGate.setControls('player', { throttle: 0.4, rudder: 0, thruster: 0 });
    let sawGateStrike = false;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      worldGate.step(DT);
      if (gateVessel.damage.hullIntegrity < 99.9) sawGateStrike = true;
    }

    const [sFinal] = worldToLock(gateVessel.state.east, gateVessel.state.north);
    const maxBowPos = sFinal + fitzDef.dimensions.length / 2;
    console.log(
      `[soo] gate barrier: bowMaxS=${maxBowPos.toFixed(1)}m (gate=-182.9m), hull=${gateVessel.damage.hullIntegrity.toFixed(1)}%`,
    );
    expect(maxBowPos).toBeLessThan(-177); // Did not clip through closed west gate
    expect(sawGateStrike).toBe(true);
  });

  it('completes a full Downbound Poe Lock transit with MV Paul R. Tregurtha (21 ft drop in 30s sim)', () => {
    const df = loadSooDepthField();
    const world = new World('soo', df, 'calm', 42, 0, 'loaded');
    const v = world.spawnVessel('player', tregurthaDef, {
      lat: 46.5026,
      lon: -84.349,
      headingDeg: 95,
      speedKn: 0.2,
    });

    // Centered inside Poe Lock (105 ft beam in 110 ft chamber -> 2.5 ft clearance each side)
    const initSnap = world.snapshot(1, false);
    const clr = initSnap.locks?.clearance;
    expect(clr).toBeTruthy();
    expect(clr!.fits).toBe(true);
    expect(clr!.insideStopBox).toBe(true);
    expect(clr!.portClearanceM / FOOT).toBeCloseTo(2.5, 0);
    expect(clr!.stbdClearanceM / FOOT).toBeCloseTo(2.5, 0);
    expect(v.surfaceY).toBeCloseTo(SOO_UPPER_POOL_M, 2);

    // One-button tie lines -> closes west gate (6s), drains 21 ft (30s), opens east gate (6s)
    world.handleLockAction('toggleMoor');
    expect(world.lockSystem!.isVesselMoored('player')).toBe(true);

    // Step through gate closing + 21-ft dump + exit gate opening (44 s)
    for (let i = 0; i < Math.round((SOO_TRANSFER_DURATION_S + 14) / DT); i++) {
      world.step(DT);
    }

    const readySnap = world.snapshot(1, false);
    const poe = readySnap.locks!.locks.find((l) => l.id === 'poe')!;
    expect(poe.phase).toBe('ready_exit');
    expect(poe.waterElevationM).toBeCloseTo(SOO_LOWER_POOL_M, 2);
    expect(poe.westGateOpen).toBe(0);
    expect(poe.eastGateOpen).toBeCloseTo(1, 3);
    expect(v.surfaceY).toBeCloseTo(SOO_LOWER_POOL_M, 2);
    expect(v.damage.isGrounded).toBe(false);
    expect(readySnap.locks!.mooringLines.length).toBe(4);

    // Cast off lines and steam out east into Lower St. Marys River
    world.handleLockAction('toggleMoor');
    expect(world.lockSystem!.isVesselMoored('player')).toBe(false);
    world.setControls('player', { throttle: 0.9, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(240 / DT); i++) {
      world.step(DT);
    }

    const [sOut] = worldToLock(v.state.east, v.state.north);
    const finalSnap = world.snapshot(1, false);
    const poeAfter = finalSnap.locks!.locks.find((l) => l.id === 'poe')!;
    console.log(
      `[soo] downbound Tregurtha exit: s=${sOut.toFixed(1)}m, surfaceY=${v.surfaceY.toFixed(2)}m, speed=${(v.state.u / KNOT).toFixed(1)}kn, phase=${poeAfter.phase}`,
    );
    expect(sOut).toBeGreaterThan(220);
    expect(v.surfaceY).toBeCloseTo(SOO_LOWER_POOL_M, 2);
    expect(v.damage.isGrounded).toBe(false);
    expect(poeAfter.phase).toBe('idle');
  });

  it('completes an Upbound MacArthur Lock transit with SS Edmund Fitzgerald (0 -> +21 ft)', () => {
    const df = loadSooDepthField();
    // Spawn just east of MacArthur East approach (s = +340, t = +56.96)
    const world = new World('soo', df, 'calm', 77, 0, 'loaded');
    const v = world.spawnVessel('player', fitzDef, {
      lat: 46.5019,
      lon: -84.3446,
      headingDeg: 275,
      speedKn: 0.2,
    });
    // Place precisely on MacArthur centerline (s = 0, t = +56.96) as if entered cleanly
    const [eCenter, nCenter] = world.geo.toLocal({ lat: 46.5026, lon: -84.349 });
    const axRad = (95 * Math.PI) / 180;
    const tMac = 56.96;
    v.state.east = eCenter + tMac * Math.cos(axRad);
    v.state.north = nCenter - tMac * Math.sin(axRad);
    v.state.psi = (275 * Math.PI) / 180;
    v.state.u = 0;

    // Request MacArthur Lock upbound -> equalizes/opens east gate if needed
    world.handleLockAction('select', 'macarthur');
    for (let i = 0; i < Math.round(20 / DT); i++) world.step(DT);
    expect(v.surfaceY).toBeCloseTo(SOO_LOWER_POOL_M, 2);

    // Tie lines -> lifts 21 ft upbound -> West gate opens
    world.handleLockAction('toggleMoor');
    for (let i = 0; i < Math.round(45 / DT); i++) world.step(DT);

    const upSnap = world.snapshot(1, false);
    const mac = upSnap.locks!.locks.find((l) => l.id === 'macarthur')!;
    expect(mac.phase).toBe('ready_exit');
    expect(mac.waterElevationM).toBeCloseTo(SOO_UPPER_POOL_M, 2);
    expect(mac.westGateOpen).toBeCloseTo(1, 3);
    expect(v.surfaceY).toBeCloseTo(SOO_UPPER_POOL_M, 2);

    // Cast off & sail west into Lake Superior upper approach
    world.handleLockAction('toggleMoor');
    world.setControls('player', { throttle: 0.9, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(220 / DT); i++) world.step(DT);

    const [sWest] = worldToLock(v.state.east, v.state.north);
    console.log(
      `[soo] upbound Fitzgerald exit: s=${sWest.toFixed(1)}m, surfaceY=${v.surfaceY.toFixed(2)}m, grounded=${v.damage.isGrounded}`,
    );
    expect(sWest).toBeLessThan(-180);
    expect(v.surfaceY).toBeCloseTo(SOO_UPPER_POOL_M, 2);
    expect(v.damage.isGrounded).toBe(false);
  });

  it('provides continuous navigable depth (>= 8.5 m outside piers) along the entire St. Marys River channel to Whitefish Bay', () => {
    const df = loadSooDepthField();
    const geo = new Geo(LAKE_ORIGINS.soo);
    const ports: PortsFile = JSON.parse(
      readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
    );
    const channel = ports.channels?.find((c) => c.id === 'soo-approach-channel');
    expect(channel).toBeDefined();
    const waypoints = channel!.waypoints;
    expect(waypoints.length).toBeGreaterThanOrEqual(20);

    const westEnd = waypoints[waypoints.length - 1]!;
    expect(westEnd.lon).toBeLessThanOrEqual(-84.58);
    expect(df.sampleDepth(westEnd.lat, westEnd.lon) ?? 0).toBeGreaterThanOrEqual(9.0);

    const locks = new LockSystem();
    let minRiverDepthM = Infinity;
    let totalSamples = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      const [e0, n0] = geo.toLocal(waypoints[i]!);
      const [e1, n1] = geo.toLocal(waypoints[i + 1]!);
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      const fe = (e1 - e0) / Math.max(segLen, 1e-6);
      const fn = (n1 - n0) / Math.max(segLen, 1e-6);
      const se = fn;
      const sn = -fe;
      const steps = Math.max(1, Math.ceil(segLen / 250));
      for (let k = 0; k <= steps; k++) {
        const frac = k / steps;
        const ce = e0 + (e1 - e0) * frac;
        const cn = n0 + (n1 - n0) * frac;
        const [ls] = worldToLock(ce, cn);
        const cDepth = df.sampleDepthLocal(geo, ce, cn, 0);
        expect(cDepth).not.toBeNull();
        const effDepth = locks.queryWater(ce, cn, cDepth, 0).waterDepthM ?? 0;
        expect(effDepth).toBeGreaterThanOrEqual(8.5);
        totalSamples++;
        if (Math.abs(ls) > 1300) {
          expect(cDepth!).toBeGreaterThanOrEqual(8.5);
          minRiverDepthM = Math.min(minRiverDepthM, cDepth!);
          for (const offsetM of [-60, 60]) {
            const sideDepth = df.sampleDepthLocal(geo, ce + se * offsetM, cn + sn * offsetM, 0);
            expect(sideDepth).not.toBeNull();
            expect(sideDepth!).toBeGreaterThanOrEqual(8.5);
            minRiverDepthM = Math.min(minRiverDepthM, sideDepth!);
          }
        }
      }
    }
    console.log(`[soo] river channel verified: ${totalSamples} center steps, min river/shoulder depth=${minRiverDepthM.toFixed(2)}m`);
  });

  it('recovers cleanly after a fast upbound Poe Lock gate strike, reverses into stop box, and completes mooring', () => {
    const df = loadSooDepthField();
    const world = new World('soo', df, 'calm', 88, 0, 'loaded');
    // Spawn east of s = 25 so autoPrepareForSpawn opens Poe Lock UPBOUND (east gate open, west gate closed)
    const [eStart, nStart] = lockToWorld(42, 0);
    const llStart = world.geo.toLatLon(eStart, nStart);
    const v = world.spawnVessel('player', tregurthaDef, {
      lat: llStart.lat,
      lon: llStart.lon,
      headingDeg: 275.8,
      speedKn: 5.5,
    });

    // Drive ahead into the closed West Gate while grazing the chamber side wall
    world.setControls('player', { throttle: 0.6, rudder: 0, thruster: 0 });
    let hitGate = false;
    let minS = Infinity;
    for (let i = 0; i < Math.round(35 / DT); i++) {
      world.step(DT);
      const [sNow] = worldToLock(v.state.east, v.state.north);
      minS = Math.min(minS, sNow);
      const clr = world.snapshot(1, false).locks!.clearance!;
      if (clr.gateStrike) hitGate = true;
      if (hitGate && v.state.u <= 0.05) break;
    }

    const impactSnap = world.snapshot(1, false).locks!;
    const poeImpact = impactSnap.locks.find((l) => l.id === 'poe')!;
    const clrImpact = impactSnap.clearance!;
    const sBowAtImpact = clrImpact.sCenterM - 0.5 * v.L;
    console.log(
      `[soo] fast gate impact: sCenter=${clrImpact.sCenterM.toFixed(1)}m, sBow=${sBowAtImpact.toFixed(1)}m, fwdStop=${clrImpact.fwdStopMarginM.toFixed(1)}m, u=${(v.state.u / KNOT).toFixed(2)}kn`,
    );
    expect(hitGate).toBe(true);
    expect(sBowAtImpact).toBeGreaterThan(-186);
    expect(poeImpact.phase).toBe('ready_enter');
    expect(clrImpact.insideChamber).toBe(true);

    // Reverse off the gate (starts at full astern -1) and smoothly settle near sCenter = 0 inside stop box
    for (let i = 0; i < Math.round(90 / DT); i++) {
      const clr = world.snapshot(1, false).locks!.clearance!;
      const speed = Math.hypot(v.state.u, v.state.v);
      if (clr.insideStopBox && speed < 0.35) break;
      // Upbound (+u moves -s): negative sCenter needs negative u (astern)
      const targetU = Math.max(-0.9, Math.min(0.9, clr.sCenterM * 0.04));
      const nextThrottle = Math.max(-1, Math.min(1, (targetU - v.state.u) * 1.8));
      world.setControls('player', { throttle: nextThrottle, rudder: 0, thruster: 0 });
      world.step(DT);
    }

    const clrBox = world.snapshot(1, false).locks!.clearance!;
    console.log(
      `[soo] reversed to box: sCenter=${clrBox.sCenterM.toFixed(1)}m, fwdStop=${clrBox.fwdStopMarginM.toFixed(1)}m, aftStop=${clrBox.aftStopMarginM.toFixed(1)}m, speed=${clrBox.approachSpeedMs.toFixed(2)}m/s, canMoor=${clrBox.canMoor}`,
    );
    expect(clrBox.sCenterM).toBeGreaterThan(minS + 5);
    expect(clrBox.fwdStopMarginM).toBeGreaterThanOrEqual(0);
    expect(clrBox.aftStopMarginM).toBeGreaterThanOrEqual(0);
    expect(clrBox.insideStopBox).toBe(true);
    expect(clrBox.canMoor).toBe(true);

    world.handleLockAction('toggleMoor');
    const mooredSnap = world.snapshot(1, false).locks!.locks.find((l) => l.id === 'poe')!;
    expect(mooredSnap.moored).toBe(true);
    expect(mooredSnap.phase).toBe('closing_entry');
  });

  it('keeps 3D terrain mesh triangles completely clear of Poe/MacArthur lock chambers and approach canals', () => {
    const df = loadSooDepthField();
    const geo = new Geo(LAKE_ORIGINS.soo);
    const stride = df.manifest.dLat < 0.0005 ? 1 : 0.5;
    const bounds = df.getWindowBounds(46.5026, -84.349, 0.04);
    const mesh = buildTerrainMesh(df, geo, stride, 0, bounds, {
      axisE: SOO_AXIS_E,
      axisN: SOO_AXIS_N,
      upperElevM: SOO_UPPER_POOL_M,
    });
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const index = mesh.geometry.getIndex()!;
    expect(index.count).toBeGreaterThan(0);

    let maxPoeY = -Infinity;
    let maxMacY = -Infinity;
    let maxWestY = -Infinity;
    let maxEastY = -Infinity;

    for (let i = 0; i < index.count; i += 3) {
      const i0 = index.getX(i);
      const i1 = index.getX(i + 1);
      const i2 = index.getX(i + 2);
      const [s0, t0] = worldToLock(pos.getX(i0), -pos.getZ(i0));
      const [s1, t1] = worldToLock(pos.getX(i1), -pos.getZ(i1));
      const [s2, t2] = worldToLock(pos.getX(i2), -pos.getZ(i2));

      const sMin = Math.min(s0, s1, s2);
      const sMax = Math.max(s0, s1, s2);
      const tMin = Math.min(t0, t1, t2);
      const tMax = Math.max(t0, t1, t2);
      const yMax = Math.max(pos.getY(i0), pos.getY(i1), pos.getY(i2));

      if (sMax >= -183 && sMin <= 183 && tMax >= -16.8 && tMin <= 16.8) {
        maxPoeY = Math.max(maxPoeY, yMax);
      }
      if (sMax >= -122 && sMin <= 122 && tMax >= 44.8 && tMin <= 69.2) {
        maxMacY = Math.max(maxMacY, yMax);
      }
      if (sMax >= -600 && sMin <= -183 && tMax >= -16.8 && tMin <= 69.2) {
        maxWestY = Math.max(maxWestY, yMax);
      }
      if (sMax >= 183 && sMin <= 600 && tMax >= -16.8 && tMin <= 69.2) {
        maxEastY = Math.max(maxEastY, yMax);
      }
    }

    expect(maxPoeY).toBeLessThanOrEqual(-14.5);
    expect(maxMacY).toBeLessThanOrEqual(-14.5);
    expect(maxWestY).toBeLessThanOrEqual(-3.0);
    expect(maxEastY).toBeLessThanOrEqual(-9.0);

    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  it('uses 1-arcsecond NOAA ENC charts and keeps every Soo channel buoy and line between markers in navigable water', () => {
    const df = loadSooDepthField();
    expect(df.manifest.dLat).toBeCloseTo(1 / 3600, 6);
    expect(df.manifest.dLon).toBeCloseTo(1 / 3600, 6);

    const shorelineUrl = new URL('../../public/data/shorelines/soo.json', import.meta.url);
    expect(existsSync(shorelineUrl)).toBe(true);
    const shoreline = JSON.parse(readFileSync(shorelineUrl, 'utf8')) as {
      lake: string;
      islands?: { outer: [number, number][] }[];
      coastalAprons?: { outer: [number, number][] }[];
      mainlandWalls?: [number, number][][];
    };
    expect(shoreline.lake).toBe('soo');
    expect((shoreline.coastalAprons?.length ?? 0) + (shoreline.islands?.length ?? 0)).toBeGreaterThan(20);
    expect(shoreline.mainlandWalls?.length ?? 0).toBeGreaterThan(5);

    const geo = new Geo(LAKE_ORIGINS.soo);
    for (const poly of shoreline.islands ?? []) {
      for (const [lat, lon] of poly.outer) {
        const [e, n] = geo.toLocal({ lat, lon });
        const [s, t] = worldToLock(e, n);
        expect(Math.abs(s) <= 185 && t >= -18 && t <= 72).toBe(false);
      }
    }

    const ports: PortsFile = JSON.parse(
      readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
    );
    const channel = ports.channels!.find((c) => c.id === 'soo-approach-channel')!;
    const width = channel.width;
    const spacing = 450;
    const red: { lat: number; lon: number; ls: number }[] = [];
    const green: { lat: number; lon: number; ls: number }[] = [];

    let carry = 0;
    const pts = channel.waypoints.map((w) => geo.toLocal(w));
    for (let i = 0; i < pts.length - 1; i++) {
      const [e0, n0] = pts[i]!;
      const [e1, n1] = pts[i + 1]!;
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      if (segLen < 1) continue;
      const fe = (e1 - e0) / segLen;
      const fn = (n1 - n0) / segLen;
      const se = fn;
      const sn = -fe;
      let d = carry;
      while (d <= segLen) {
        const ce = e0 + fe * d;
        const cn = n0 + fn * d;
        for (const side of [1, -1] as const) {
          const e = ce + se * side * (width / 2);
          const n = cn + sn * side * (width / 2);
          const [ls] = worldToLock(e, n);
          if (Math.abs(ls) < 700) continue;
          const ll = geo.toLatLon(e, n);
          const depth = df.sampleDepth(ll.lat, ll.lon, 0) ?? -99;
          expect(depth, `buoy side=${side} ls=${ls.toFixed(0)}m`).toBeGreaterThan(1.5);
          (side > 0 ? red : green).push({ lat: ll.lat, lon: ll.lon, ls });
        }
        d += spacing;
      }
      carry = d - segLen;
    }

    for (const arr of [red, green]) {
      for (let i = 0; i < arr.length - 1; i++) {
        const a = arr[i]!;
        const b = arr[i + 1]!;
        if (a.ls * b.ls < 0) continue; // Separate approach sides across the lock chambers
        for (let k = 0; k <= 20; k++) {
          const f = k / 20;
          const lat = a.lat + (b.lat - a.lat) * f;
          const lon = a.lon + (b.lon - a.lon) * f;
          const depth = df.sampleDepth(lat, lon, 0) ?? -99;
          expect(depth, `buoy segment ${i}->${i + 1} f=${f.toFixed(2)} (${lat.toFixed(5)}, ${lon.toFixed(5)})`).toBeGreaterThan(0.5);
        }
      }
    }
  });
});
