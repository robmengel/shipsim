import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  METERS_PER_NM,
  RoutePlanner,
  buildChannelRouteWaypoints,
  formatEtaShort,
} from '@shipsim/sim-core/sim/nav/RoutePlanner';
import { HeadingAutopilot } from '@shipsim/sim-core/sim/nav/Autopilot';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';
import {
  loadPersistedSession,
  savePersistedSession,
  type PersistedSession,
} from '../../packages/client/src/app/SessionStore';

function loadVesselDef(name: string): VesselDefinition {
  return JSON.parse(readFileSync(new URL(`../../public/data/vessels/${name}.json`, import.meta.url), 'utf8'));
}

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

const DT = 1 / 60;
const geo = new Geo(LAKE_ORIGINS.superior);

describe('RoutePlanner unit logic', () => {
  it('formats ETA strings cleanly', () => {
    expect(formatEtaShort(null)).toBe('--');
    expect(formatEtaShort(-5)).toBe('--');
    expect(formatEtaShort(35)).toBe('<1m');
    expect(formatEtaShort(14 * 60)).toBe('14m');
    expect(formatEtaShort(84 * 60)).toBe('1h 24m');
  });

  it('computes signed XTE accurately on North, East, and diagonal legs', () => {
    const planner = new RoutePlanner();
    const p0 = geo.toLatLon(0, 0);
    const p1 = geo.toLatLon(0, 2000);
    planner.setWaypoints([p0, p1], 1);

    // 100 m east of a North-bound leg -> +100 m (starboard)
    const stbd = planner.evaluate({ east: 100, north: 500, headingRad: 0, sogMs: 5, vesselLengthM: 100, geo });
    expect(stbd.xteM).toBeCloseTo(100, 1);
    expect(stbd.legBearingDeg).toBeCloseTo(0, 1);

    // 80 m west of a North-bound leg -> -80 m (port)
    const port = planner.evaluate({ east: -80, north: 500, headingRad: 0, sogMs: 5, vesselLengthM: 100, geo });
    expect(port.xteM).toBeCloseTo(-80, 1);

    // East-bound leg: south is starboard (+)
    const e0 = geo.toLatLon(0, 0);
    const e1 = geo.toLatLon(2000, 0);
    planner.setWaypoints([e0, e1], 1);
    const eastStbd = planner.evaluate({ east: 500, north: -60, headingRad: 90 * DEG, sogMs: 5, vesselLengthM: 100, geo });
    expect(eastStbd.xteM).toBeCloseTo(60, 1);
    expect(eastStbd.legBearingDeg).toBeCloseTo(90, 1);

    // Diagonal NE (045°) leg: offset SE (+d, -d) is starboard (+)
    const d0 = geo.toLatLon(0, 0);
    const d1 = geo.toLatLon(1000, 1000);
    planner.setWaypoints([d0, d1], 1);
    const diag = planner.evaluate({ east: 550, north: 450, headingRad: 45 * DEG, sogMs: 5, vesselLengthM: 100, geo });
    expect(diag.xteM).toBeCloseTo(Math.SQRT1_2 * 100, 1);
    expect(diag.legBearingDeg).toBeCloseTo(45, 1);
  });

  it('computes leg metrics, single-waypoint Go To, sequencing, and mutators', () => {
    const planner = new RoutePlanner();
    const w0 = geo.toLatLon(0, 0);
    const w1 = geo.toLatLon(0, METERS_PER_NM);
    const w2 = geo.toLatLon(METERS_PER_NM, METERS_PER_NM);
    planner.setWaypoints([w0, w1, w2], 0);

    const legs = planner.getLegMetrics(geo);
    expect(legs).toHaveLength(2);
    expect(legs[0]!.distanceNm).toBeCloseTo(1, 2);
    expect(legs[0]!.bearingDeg).toBeCloseTo(0, 1);
    expect(legs[1]!.bearingDeg).toBeCloseTo(90, 1);

    // Advance from w0 -> w1 -> w2 -> completed
    const adv0 = planner.evaluate({ east: 0, north: 10, headingRad: 0, sogMs: 5, vesselLengthM: 100, geo });
    expect(adv0.advancedThisStep).toBe(true);
    expect(adv0.activeIndex).toBe(1);

    const adv1 = planner.evaluate({ east: 0, north: METERS_PER_NM - 50, headingRad: 0, sogMs: 5, vesselLengthM: 100, geo });
    expect(adv1.advancedThisStep).toBe(true);
    expect(adv1.activeIndex).toBe(2);

    const done = planner.evaluate({
      east: METERS_PER_NM - 40,
      north: METERS_PER_NM,
      headingRad: 90 * DEG,
      sogMs: 5,
      vesselLengthM: 100,
      geo,
    });
    expect(done.completedThisStep).toBe(true);
    expect(done.completed).toBe(true);
    expect(done.active).toBe(false);

    // Reverse resets active index & completed flag
    planner.reverse();
    expect(planner.getActiveIndex()).toBe(0);
    expect(planner.isCompleted()).toBe(false);
    expect(planner.getWaypoints()[0]!.lat).toBeCloseTo(w2.lat, 5);

    // Move & remove & setActiveIndex
    const moved = geo.toLatLon(500, 500);
    planner.moveWaypoint(1, moved.lat, moved.lon);
    expect(planner.getWaypoints()[1]!.lat).toBeCloseTo(moved.lat, 6);
    planner.setActiveIndex(2);
    planner.removeWaypoint(0);
    expect(planner.getActiveIndex()).toBe(1);
    expect(planner.getWaypoints()).toHaveLength(2);

    // Single-waypoint direct Go To
    planner.setWaypoints([w1], 0);
    const goTo = planner.evaluate({ east: 0, north: 0, headingRad: 0, sogMs: 5, vesselLengthM: 100, geo });
    expect(goTo.active).toBe(true);
    expect(goTo.distToWptNm).toBeCloseTo(1, 2);
  });

  it('builds channel auto-routes forward and reversed', () => {
    const channel = [0, 1000, 2000, 3000, 4000, 5000].map((n) => geo.toLatLon(0, n));
    const fwd = buildChannelRouteWaypoints(
      channel,
      geo.toLatLon(0, 50),
      geo.toLatLon(200, 5200),
      'North Dock',
      geo,
    );
    expect(fwd.length).toBeGreaterThanOrEqual(4);
    expect(fwd[fwd.length - 1]!.name).toBe('North Dock');
    expect(fwd[0]!.lat).toBeLessThan(fwd[fwd.length - 1]!.lat);

    const rev = buildChannelRouteWaypoints(
      channel,
      geo.toLatLon(0, 4950),
      geo.toLatLon(200, -200),
      'South Dock',
      geo,
    );
    expect(rev[rev.length - 1]!.name).toBe('South Dock');
    expect(rev[0]!.lat).toBeGreaterThan(rev[rev.length - 1]!.lat);
  });
});

describe('TRACK autopilot closed-loop World physics', () => {
  it('converges MV Paul R. Tregurtha onto Leg 1 from 120m offset and tracks Leg 2', () => {
    const def = loadVesselDef('paul-r-tregurtha');
    const world = new World('superior', null, 'calm', 101);
    const startLL = geo.toLatLon(120, 0);
    const v = world.spawnVessel('player', def, { lat: startLL.lat, lon: startLL.lon, headingDeg: 0, speedKn: 11 });
    v.act.rpm = def.driveUnits.map((d) => 0.7 * d.propeller.maxRpm);

    const planner = new RoutePlanner();
    planner.setWaypoints(
      [geo.toLatLon(0, 0), geo.toLatLon(0, 2400), geo.toLatLon(2000, 3800)],
      1,
    );

    const maxRud = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: def.dimensions.length, maxRudderRad: maxRud, isPlaning: false });
    ap.engageTrack(0);

    let leg1FinalXte = Infinity;
    let sawLeg2 = false;
    let leg2FinalXte = Infinity;
    for (let i = 0; i < Math.round(900 / DT); i++) {
      const rSnap = planner.evaluate({
        east: v.state.east,
        north: v.state.north,
        headingRad: v.state.psi,
        sogMs: Math.hypot(v.state.u, v.state.v),
        vesselLengthM: def.dimensions.length,
        geo,
      });
      if (rSnap.activeIndex === 1) leg1FinalXte = Math.abs(rSnap.xteM);
      if (rSnap.activeIndex === 2) {
        sawLeg2 = true;
        leg2FinalXte = Math.abs(rSnap.xteM);
      }
      if (rSnap.completed) break;

      const apSnap = ap.step(
        {
          headingRad: v.state.psi,
          yawRateRadS: v.state.r,
          surgeMs: v.state.u,
          throttle: 0.7,
          trackTargetHeadingRad: rSnap.losHeadingRad,
        },
        DT,
      );
      world.setControls('player', { throttle: 0.7, rudder: apSnap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    expect(sawLeg2).toBe(true);
    expect(leg1FinalXte).toBeLessThan(25);
    expect(leg2FinalXte).toBeLessThan(35);
  });

  it('tracks and completes a 2-leg 45° route with Tug Minnesota', () => {
    const def = loadVesselDef('tug-minnesota');
    const world = new World('superior', null, 'calm', 303);
    const startLL = geo.toLatLon(0, 0);
    const v = world.spawnVessel('player', def, { lat: startLL.lat, lon: startLL.lon, headingDeg: 0, speedKn: 8 });
    v.act.rpm = def.driveUnits.map((d) => 0.7 * d.propeller.maxRpm);

    const planner = new RoutePlanner();
    planner.setWaypoints(
      [geo.toLatLon(0, 0), geo.toLatLon(0, 600), geo.toLatLon(550, 1150)],
      1,
    );
    const ap = new HeadingAutopilot({
      lengthM: def.dimensions.length,
      maxRudderRad: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
      isPlaning: false,
    });
    ap.engageTrack(0);

    let completed = false;
    for (let i = 0; i < Math.round(400 / DT); i++) {
      const rSnap = planner.evaluate({
        east: v.state.east,
        north: v.state.north,
        headingRad: v.state.psi,
        sogMs: Math.hypot(v.state.u, v.state.v),
        vesselLengthM: def.dimensions.length,
        geo,
      });
      if (rSnap.completed) {
        completed = true;
        break;
      }
      const apSnap = ap.step(
        {
          headingRad: v.state.psi,
          yawRateRadS: v.state.r,
          surgeMs: v.state.u,
          throttle: 0.7,
          trackTargetHeadingRad: rSnap.losHeadingRad,
        },
        DT,
      );
      world.setControls('player', { throttle: 0.7, rudder: apSnap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    expect(completed).toBe(true);
  });

  it('tracks and completes a high-speed 2-leg route with Mark V SOC', () => {
    const def = loadVesselDef('mark-v-soc');
    const world = new World('superior', null, 'calm', 404);
    const startLL = geo.toLatLon(0, 0);
    const v = world.spawnVessel('player', def, { lat: startLL.lat, lon: startLL.lon, headingDeg: 0, speedKn: 36 });
    v.act.rpm = def.driveUnits.map((d) => 0.85 * d.propeller.maxRpm);

    const planner = new RoutePlanner();
    planner.setWaypoints(
      [geo.toLatLon(0, 0), geo.toLatLon(0, 1200), geo.toLatLon(900, 2200)],
      1,
    );
    const ap = new HeadingAutopilot({
      lengthM: def.dimensions.length,
      maxRudderRad: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
      isPlaning: true,
    });
    ap.engageTrack(0);

    let completed = false;
    for (let i = 0; i < Math.round(220 / DT); i++) {
      const rSnap = planner.evaluate({
        east: v.state.east,
        north: v.state.north,
        headingRad: v.state.psi,
        sogMs: Math.hypot(v.state.u, v.state.v),
        vesselLengthM: def.dimensions.length,
        geo,
      });
      if (rSnap.completed) {
        completed = true;
        break;
      }
      const apSnap = ap.step(
        {
          headingRad: v.state.psi,
          yawRateRadS: v.state.r,
          surgeMs: v.state.u,
          throttle: 0.85,
          trackTargetHeadingRad: rSnap.losHeadingRad,
        },
        DT,
      );
      world.setControls('player', { throttle: 0.85, rudder: apSnap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    expect(completed).toBe(true);
  });
});

describe('SessionStore route persistence', () => {
  const vessels = [{ id: 'tug-minnesota', label: 'Tug Minnesota' }] as any;
  const spawns = [{ id: 's1', name: 'Test', lake: 'superior', lat: 47, lon: -91, headingDeg: 0 }] as any;
  const baseSession: PersistedSession = {
    version: 1,
    savedAtMs: 12345,
    vesselChoiceId: 'tug-minnesota',
    spawnId: 's1',
    lake: 'superior',
    weatherId: 'calm',
    loadId: 'loaded',
    waterLevelId: 'datum',
    waterLevelM: 0,
    world: {
      simTime: 10,
      vessels: [
        {
          id: 'player',
          east: 0,
          north: 0,
          psi: 0,
          u: 0,
          v: 0,
          r: 0,
          rpm: [0],
          rudder: [0],
          thruster: 0,
          input: { throttle: 0, rudder: 0, thruster: 0 },
          damage: {
            hullIntegrity: 100,
            floodFraction: 0,
            girderStress: 0,
            girderHogging: true,
            structuralFatigue: 0,
            isGrounded: false,
            isBroken: false,
            isSunk: false,
          },
        },
      ],
    },
  };

  it('round-trips route and active index while remaining backward-compatible without route', () => {
    const storage = makeMemoryStorage();
    expect(savePersistedSession(baseSession, storage)).toBe(true);
    const legacyLoaded = loadPersistedSession(vessels, spawns, storage);
    expect(legacyLoaded?.route).toBeUndefined();

    expect(
      savePersistedSession(
        {
          ...baseSession,
          route: [
            { lat: 47.01, lon: -91.02, name: 'WPT A' },
            { lat: 47.05, lon: -91.08, name: 'Dock' },
          ],
          routeActiveIndex: 1,
        },
        storage,
      ),
    ).toBe(true);
    const withRoute = loadPersistedSession(vessels, spawns, storage);
    expect(withRoute?.route).toEqual([
      { lat: 47.01, lon: -91.02, name: 'WPT A' },
      { lat: 47.05, lon: -91.08, name: 'Dock' },
    ]);
    expect(withRoute?.routeActiveIndex).toBe(1);
  });
});
