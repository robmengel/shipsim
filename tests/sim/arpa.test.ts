import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARPA_GUARD,
  collectArpaContacts,
  computeArpaTarget,
  evaluateArpa,
  type ArpaOwnShip,
} from '@shipsim/sim-core/sim/nav/Arpa';
import { METERS_PER_NM } from '@shipsim/sim-core/sim/nav/RoutePlanner';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';

function makeVessel(overrides: Partial<VesselSnapshot>): VesselSnapshot {
  return {
    id: 'v',
    defId: 'tug-minnesota',
    lengthM: 20,
    beamM: 8,
    east: 0,
    north: 0,
    lat: 47,
    lon: -91,
    heading: 0,
    u: 5,
    v: 0,
    r: 0,
    sog: 5,
    cog: 0,
    heave: 0,
    surfaceY: 0,
    pitch: 0,
    roll: 0,
    draft: 4,
    depth: 20,
    ukc: 16,
    squat: 0,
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
    rpm: [100],
    rudder: [0],
    thruster: 0,
    input: { throttle: 0.5, rudder: 0, thruster: 0 },
    ...overrides,
  };
}

describe('ARPA CPA/TCPA/BCR/BCT math', () => {
  const own: ArpaOwnShip = { east: 0, north: 0, headingRad: 0, cogRad: 0, sogMs: 5 };

  it('computes head-on collision course accurately', () => {
    const t = computeArpaTarget(own, {
      id: 'npc:1',
      defId: 'edmund-fitzgerald',
      label: 'Edmund Fitzgerald',
      isNpc: true,
      east: 0,
      north: 3000,
      cogRad: Math.PI,
      sogMs: 5,
      lengthM: 222,
      beamM: 23,
    });
    expect(t.closing).toBe(true);
    expect(t.cpaM).toBeCloseTo(0, 1);
    expect(t.tcpaS).toBeCloseTo(300, 1);
    expect(t.threat).toBe('danger');
    expect(t.acquired).toBe(true);
    expect(t.bearingDeg).toBeCloseTo(0, 1);
  });

  it('computes starboard crossing CPA, TCPA, BCR, and BCT analytically', () => {
    const t = computeArpaTarget(own, {
      id: 'npc:2',
      defId: 'ss-badger',
      label: 'SS Badger',
      isNpc: true,
      east: 1000,
      north: 1300,
      cogRad: 270 * DEG,
      sogMs: 5,
      lengthM: 125,
      beamM: 18,
    });
    // relV = (-5, -5); crosses own heading line at t = 200 s at forward = 300 m.
    // CPA at t = 230 s: (-150, +150) -> distance = 150 * sqrt(2) = 212.13 m.
    expect(t.closing).toBe(true);
    expect(t.bctS).not.toBeNull();
    expect(t.bcrM).not.toBeNull();
    expect(t.bctS!).toBeCloseTo(200, 1);
    expect(t.bcrM!).toBeCloseTo(300, 1);
    expect(t.tcpaS).toBeCloseTo(230, 1);
    expect(t.cpaM).toBeCloseTo(Math.SQRT2 * 150, 1);
    expect(t.threat).toBe('danger');
  });

  it('handles overtaking, diverging, stationary, and parallel targets', () => {
    const overtake = computeArpaTarget(own, {
      id: 'npc:ot',
      defId: 'tug-minnesota',
      label: 'Slow Tug',
      isNpc: true,
      east: 0,
      north: 600,
      cogRad: 0,
      sogMs: 2,
      lengthM: 20,
      beamM: 8,
    });
    expect(overtake.closing).toBe(true);
    expect(overtake.tcpaS).toBeCloseTo(200, 1);
    expect(overtake.cpaM).toBeCloseTo(0, 1);

    const diverge = computeArpaTarget(own, {
      id: 'npc:div',
      defId: 'tug-minnesota',
      label: 'Astern Tug',
      isNpc: true,
      east: 0,
      north: -800,
      cogRad: Math.PI,
      sogMs: 5,
      lengthM: 20,
      beamM: 8,
    });
    expect(diverge.closing).toBe(false);
    expect(diverge.tcpaS).toBeLessThan(0);
    expect(diverge.cpaM).toBeCloseTo(diverge.rangeM, 1);
    expect(diverge.threat).toBe('none');

    const statAhead = computeArpaTarget(own, {
      id: 'npc:st',
      defId: 'wilfred-sykes',
      label: 'Stopped Laker',
      isNpc: true,
      east: 0,
      north: 1000,
      cogRad: 0,
      sogMs: 0,
      lengthM: 206,
      beamM: 21,
    });
    expect(statAhead.closing).toBe(true);
    expect(statAhead.tcpaS).toBeCloseTo(200, 1);
    expect(statAhead.cpaM).toBeCloseTo(0, 1);

    const statAbeam = computeArpaTarget(own, {
      id: 'npc:ab',
      defId: 'wilfred-sykes',
      label: 'Abeam Laker',
      isNpc: true,
      east: 1200,
      north: 0,
      cogRad: 0,
      sogMs: 0,
      lengthM: 206,
      beamM: 21,
    });
    expect(statAbeam.closing).toBe(false);
    expect(statAbeam.cpaM).toBeCloseTo(1200, 1);

    const parallel = computeArpaTarget(own, {
      id: 'npc:par',
      defId: 'ss-badger',
      label: 'Parallel Ship',
      isNpc: true,
      east: 500,
      north: 0,
      cogRad: 0,
      sogMs: 5,
      lengthM: 125,
      beamM: 18,
    });
    expect(parallel.closing).toBe(false);
    expect(parallel.tcpaS).toBe(0);
    expect(parallel.cpaM).toBeCloseTo(500, 1);
    expect(parallel.threat).toBe('none');
  });

  it('deduplicates world.vessels + aisContacts and excludes own ship, coupled barge, and sunk vessels', () => {
    const player = makeVessel({ id: 'player', east: 0, north: 0 });
    const ownBarge = makeVessel({ id: 'player-barge', east: 0, north: -90 });
    const otherPlayer = makeVessel({ id: 'net:7', ownerName: 'Capt. Bob', east: 1000, north: 0 });
    const sunkNpc = makeVessel({
      id: 'npc:sunk',
      isNpc: true,
      east: 500,
      north: 500,
      damage: { ...player.damage, isSunk: true },
    });
    const world = {
      simTime: 0,
      timeScale: 1,
      paused: false,
      weatherId: 'calm',
      hsM: 0.2,
      windKn: 5,
      windFromDeg: 0,
      waterLevelM: 0,
      loadId: 'loaded',
      vessels: [player, ownBarge, otherPlayer, sunkNpc],
      couplings: [
        {
          type: 'atb',
          status: 'coupled',
          tugId: 'player',
          bargeId: 'player-barge',
          loadRatio: 0.1,
          forceN: 100,
          relPitchRad: 0,
          fatigue: 0,
        },
      ],
      aisContacts: [
        { id: 'player', defId: 'tug-minnesota', isSelf: true, east: 0, north: 0, cog: 0, sog: 5, lengthM: 20, beamM: 8 },
        { id: 'dup-bob', netId: 7, defId: 'tug-minnesota', ownerName: 'Capt. Bob', east: 1000, north: 0, cog: 0, sog: 5, lengthM: 20, beamM: 8 },
        { id: 'ais:remote', netId: 9, defId: 'paul-r-tregurtha', isNpc: true, east: 6000, north: 0, cog: 0, sog: 6, lengthM: 309, beamM: 32 },
        { id: 'ais:barge', isBarge: true, defId: 'great-lakes-barge', east: 6000, north: -90, cog: 0, sog: 6, lengthM: 140, beamM: 20 },
      ],
    } as unknown as WorldSnapshot;

    const contacts = collectArpaContacts(world, player, (id) => `NAME:${id}`);
    expect(contacts.map((c) => c.id)).toEqual(['net:7', 'ais:remote']);
    expect(contacts[0]!.label).toBe('Capt. Bob');
    expect(contacts[1]!.label).toBe('NAME:paul-r-tregurtha');
  });

  it('sorts threats, handles manual acquisition and guard ring auto-acquire', () => {
    const res = evaluateArpa(
      own,
      [
        {
          id: 'far',
          defId: 'tug-minnesota',
          label: 'Far Ship',
          isNpc: true,
          east: 5 * METERS_PER_NM,
          north: 0,
          cogRad: 0,
          sogMs: 5,
          lengthM: 20,
          beamM: 8,
        },
        {
          id: 'caution',
          defId: 'ss-badger',
          label: 'Caution Ship',
          isNpc: true,
          east: 0.35 * METERS_PER_NM,
          north: 2 * METERS_PER_NM,
          cogRad: Math.PI,
          sogMs: 5,
          lengthM: 125,
          beamM: 18,
        },
        {
          id: 'danger',
          defId: 'edmund-fitzgerald',
          label: 'Danger Ship',
          isNpc: true,
          east: 0,
          north: 2 * METERS_PER_NM,
          cogRad: Math.PI,
          sogMs: 5,
          lengthM: 222,
          beamM: 23,
        },
      ],
      {
        guard: DEFAULT_ARPA_GUARD,
        manualIds: new Set(['far']),
        autoGuard: false,
      },
    );
    expect(res.dangerCount).toBe(1);
    expect(res.cautionCount).toBe(1);
    expect(res.mostCriticalId).toBe('danger');
    expect(res.targets.map((t) => t.id)).toEqual(['danger', 'caution', 'far']);
    expect(res.targets.find((t) => t.id === 'far')?.acquired).toBe(true);
    expect(res.targets.find((t) => t.id === 'caution')?.acquired).toBe(false);
  });
});
