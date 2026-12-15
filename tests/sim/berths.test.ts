import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BERTHS,
  Geo,
  LAKE_ORIGINS,
  World,
  getBerthsForLake,
  type LakeId,
  type SimEvent,
} from '@shipsim/sim-core';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { lockToWorldWithFrame } from '@shipsim/sim-core/sim/locks/SooLocksSpec';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);

describe('Milestone 1: Precision Docking Zones & Mooring', () => {
  it('defines 16 valid Great Lakes berths spanning all 8 regions', () => {
    expect(DEFAULT_BERTHS.length).toBe(16);
    const lakes: LakeId[] = ['superior', 'soo', 'huron', 'stclair', 'erie', 'welland', 'michigan', 'ontario'];
    for (const lake of lakes) {
      expect(getBerthsForLake(lake).length).toBeGreaterThanOrEqual(1);
    }
    const ids = new Set(DEFAULT_BERTHS.map((b) => b.id));
    expect(ids.size).toBe(16);
  });

  it('enforces dredged slip water depth floor while reflecting seasonal water levels', () => {
    const world = new World('superior');
    const berth = world.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const [e, n] = lockToWorldWithFrame(0, berth.spec.waterNormalSide * 4, berth.frame);

    expect(world.berthSystem.queryWaterDepth(e, n, 4.0, 0)).toBeCloseTo(berth.spec.dredgedDepthM, 3);
    expect(world.berthSystem.queryWaterDepth(e, n, 12.0, 0)).toBeCloseTo(12.0, 3);
    // Low water level (-0.5 m) reduces available slip depth
    expect(world.berthSystem.queryWaterDepth(e, n, 4.0, -0.5)).toBeCloseTo(berth.spec.dredgedDepthM - 0.5, 3);
  });

  it('rejects oversized, fast, or misaligned vessels and accepts aligned low-speed tie-up', () => {
    // 1,013.5 ft Tregurtha should be rejected at Chicago Inner South Guide Quay (maxLoaM = 205)
    const chicagoWorld = new World('michigan');
    const navyPier = chicagoWorld.berthSystem.getBerth('chicago-navy-pier-south')!;
    const [ne, nn] = lockToWorldWithFrame(0, navyPier.spec.waterNormalSide * 18, navyPier.frame);
    const npLatLon = chicagoWorld.geo.toLatLon(ne, nn);
    chicagoWorld.spawnVessel('big-laker', tregurthaDef, {
      lat: npLatLon.lat,
      lon: npLatLon.lon,
      headingDeg: navyPier.spec.headingDeg,
      speedKn: 0,
    });
    const tooBig = chicagoWorld.berthSystem.toggleMoor(
      'big-laker',
      chicagoWorld.vessels.get('big-laker')!.toBerthPose(),
      'chicago-navy-pier-south',
    );
    expect(tooBig.ok).toBe(false);
    expect(tooBig.reason).toContain('exceeds');

    // Huron Carrier alongside Duluth CN Ore Dock #6
    const supWorld = new World('superior');
    const berth = supWorld.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const halfB = huronDef.dimensions.beam * 0.5;
    const [be, bn] = lockToWorldWithFrame(0, berth.spec.waterNormalSide * (halfB + 3.0), berth.frame);
    const latLon = supWorld.geo.toLatLon(be, bn);
    const v = supWorld.spawnVessel('p1', huronDef, {
      lat: latLon.lat,
      lon: latLon.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 1.5, // Too fast (> 0.45 m/s)
    });

    const fastRes = supWorld.berthSystem.toggleMoor('p1', v.toBerthPose(), 'duluth-cn-ore-dock');
    expect(fastRes.ok).toBe(false);

    // Skewed heading (> 10 deg) at rest
    v.state.u = 0;
    v.state.psi = (berth.spec.headingDeg + 18) * DEG;
    const skewedRes = supWorld.berthSystem.toggleMoor('p1', v.toBerthPose(), 'duluth-cn-ore-dock');
    expect(skewedRes.ok).toBe(false);

    // Aligned and slow -> moors cleanly and zeroes throttle
    v.state.psi = berth.spec.headingDeg * DEG;
    v.input.throttle = 0.2;
    const events: SimEvent[] = [];
    supWorld.onSimEvent = (ev) => events.push(ev);
    const okRes = supWorld.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'p1', 'CaptRob');
    expect(typeof okRes === 'object' && okRes.ok && okRes.moored).toBe(true);
    expect(v.input.throttle).toBe(0);
    expect(events.some((e) => e.type === 'berth_moored' && e.berthId === 'duluth-cn-ore-dock')).toBe(true);
  });

  it('parts mooring lines on sustained full-ahead throttle surge and enforces single-occupant authority', () => {
    const world = new World('erie');
    const berth = world.berthSystem.getBerth('cleveland-cuyahoga-bulk')!;
    const halfB = huronDef.dimensions.beam * 0.5;
    const [e1, n1] = lockToWorldWithFrame(0, berth.spec.waterNormalSide * (halfB + 2.5), berth.frame);
    const ll1 = world.geo.toLatLon(e1, n1);

    const events: SimEvent[] = [];
    world.onSimEvent = (ev) => events.push(ev);

    const v1 = world.spawnVessel('a1', huronDef, {
      lat: ll1.lat,
      lon: ll1.lon,
      headingDeg: berth.spec.headingDeg,
    });
    const v2 = world.spawnVessel('a2', huronDef, {
      lat: ll1.lat,
      lon: ll1.lon,
      headingDeg: berth.spec.headingDeg,
    });

    const m1 = world.handleBerthAction('toggleMoor', 'cleveland-cuyahoga-bulk', 'a1', 'Alpha');
    expect(typeof m1 === 'object' && m1.ok && m1.moored).toBe(true);

    // Second player cannot steal an occupied berth
    const m2Blocked = world.handleBerthAction('toggleMoor', 'cleveland-cuyahoga-bulk', 'a2', 'Bravo');
    expect(typeof m2Blocked === 'object' && !m2Blocked.ok && m2Blocked.reason === 'Berth occupied').toBe(true);
    world.despawnVesselOrUnit('a2');

    // Drive a1 full-ahead against mooring lines until overload (> 1.2s at >= Tmax or 1.35x) parts them
    world.setControls('a1', { throttle: 1.0, rudder: 0, thruster: 0 });
    for (let i = 0; i < 60 * 30; i++) {
      world.step(1 / 60);
      if (!world.berthSystem.isVesselMoored('a1')) break;
    }
    expect(world.berthSystem.isVesselMoored('a1')).toBe(false);
    expect(events.some((e) => e.type === 'berth_lines_parted' && e.actorId === 'a1')).toBe(true);

    // Clear a1 and verify another vessel at the berth can now moor cleanly
    world.despawnVesselOrUnit('a1');
    const v2Fresh = world.spawnVessel('a2', huronDef, {
      lat: ll1.lat,
      lon: ll1.lon,
      headingDeg: berth.spec.headingDeg,
    });
    const m2Ok = world.handleBerthAction('toggleMoor', 'cleveland-cuyahoga-bulk', 'a2', 'Bravo');
    expect(typeof m2Ok === 'object' && m2Ok.ok && m2Ok.moored).toBe(true);
    void v1;
    void v2;
    void v2Fresh;
    void Geo;
    void LAKE_ORIGINS;
    void KNOT;
  });
});
