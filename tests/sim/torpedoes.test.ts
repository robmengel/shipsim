import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  decodeCommand,
  decodeTorpedoState,
  encodeCommand,
  encodeTorpedoState,
} from '@shipsim/sim-core/protocol/wire';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
import { DepthField } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const silversidesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/uss-silversides.json', import.meta.url), 'utf8'),
);
const fitzgeraldDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const markVDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/mark-v-soc.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

function stepWorld(world: World, seconds: number): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    world.step(DT);
  }
}

function makeFlatDepthField(depthM: number): DepthField {
  const origin = LAKE_ORIGINS.superior;
  const cols = 5;
  const rows = 5;
  const elevationScale = 0.01;
  const field = new DepthField({
    lake: 'superior',
    datum: 'LWD',
    ulLat: origin.lat + 0.1,
    ulLon: origin.lon - 0.1,
    dLat: 0.05,
    dLon: 0.05,
    rows,
    cols,
    tileSize: 5,
    tileRows: 1,
    tileCols: 1,
    elevationScale,
    nodata: -32768,
    minElevation: -120,
    maxElevation: 20,
  });
  field.setTile(0, 0, new Int16Array(rows * cols).fill(Math.round(-depthM / elevationScale)));
  return field;
}

describe('USS Silversides (SS-236) Torpedoes', () => {
  it('loads historical SS-236 Mk 14 torpedo armament from JSON', () => {
    expect(silversidesDef.torpedoes).toBeDefined();
    expect(silversidesDef.torpedoes?.bowTubes).toBe(6);
    expect(silversidesDef.torpedoes?.sternTubes).toBe(4);
    expect(silversidesDef.torpedoes?.totalAmmo).toBe(24);
  });

  it('rejects unarmed vessels, enforces cooldown, reloads from reserve, and exhausts ammo', () => {
    const world = new World('superior', makeFlatDepthField(60), 'calm');
    const unarmedEvents: SimEvent[] = [];
    world.onSimEvent = (ev) => unarmedEvents.push(ev);

    world.spawnVessel('unarmed', fitzgeraldDef, {
      lat: LAKE_ORIGINS.superior.lat,
      lon: LAKE_ORIGINS.superior.lon,
      headingDeg: 0,
    });
    expect(world.fireTorpedo('unarmed', 'bow').ok).toBe(false);
    expect(unarmedEvents).toHaveLength(0);

    world.spawnVessel('player', silversidesDef, {
      lat: LAKE_ORIGINS.superior.lat,
      lon: LAKE_ORIGINS.superior.lon,
      headingDeg: 0,
    });

    const initialStatus = world.snapshot(1, false, 'player').torpedoStatus!;
    expect(initialStatus.bowReady).toBe(6);
    expect(initialStatus.sternReady).toBe(4);
    expect(initialStatus.reserveAmmo).toBe(14);

    // Fire bow tube #1 -> cooldown blocks immediate follow-up
    const r1 = world.fireTorpedo('player', 'bow');
    expect(r1.ok).toBe(true);
    expect(r1.tubeNumber).toBe(1);
    expect(r1.remainingAmmo).toBe(23);
    expect(world.fireTorpedo('player', 'bow').ok).toBe(false);

    // Stern bank is independent and can fire immediately
    const rs = world.fireTorpedo('player', 'stern');
    expect(rs.ok).toBe(true);
    expect(rs.tubeNumber).toBe(1);
    expect(rs.remainingAmmo).toBe(22);

    // Advance past reload time: bow & stern tubes reload from reserve
    stepWorld(world, 13.0);
    const reloaded = world.snapshot(1, false, 'player').torpedoStatus!;
    expect(reloaded.bowReady).toBe(6);
    expect(reloaded.sternReady).toBe(4);
    expect(reloaded.reserveAmmo).toBe(12);

    // Fire all remaining torpedoes down to 0
    let fired = 2;
    for (let i = 0; i < 40 && fired < 24; i++) {
      const rb = world.fireTorpedo('player', 'bow');
      if (rb.ok) fired++;
      const ra = world.fireTorpedo('player', 'stern');
      if (ra.ok) fired++;
      stepWorld(world, 1.5);
    }
    stepWorld(world, 15);
    for (let i = 0; i < 40 && fired < 24; i++) {
      const rb = world.fireTorpedo('player', 'bow');
      if (rb.ok) fired++;
      const ra = world.fireTorpedo('player', 'stern');
      if (ra.ok) fired++;
      stepWorld(world, 1.5);
    }
    expect(fired).toBe(24);
    const emptyStatus = world.snapshot(1, false, 'player').torpedoStatus!;
    expect(emptyStatus.bowReady + emptyStatus.sternReady + emptyStatus.reserveAmmo).toBe(0);
    expect(world.fireTorpedo('player', 'bow').ok).toBe(false);
    expect(world.fireTorpedo('player', 'stern').ok).toBe(false);
  });

  it('expires running torpedoes past maxRangeM and detonates on shoals', () => {
    const deepWorld = new World('superior', makeFlatDepthField(60), 'calm');
    deepWorld.spawnVessel('player', silversidesDef, {
      lat: LAKE_ORIGINS.superior.lat,
      lon: LAKE_ORIGINS.superior.lon,
      headingDeg: 0,
    });
    expect(deepWorld.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(deepWorld, 20);
    expect(deepWorld.torpedoSystem.torpedoSnapshots().length).toBe(1);
    stepWorld(deepWorld, 180);
    expect(deepWorld.torpedoSystem.torpedoSnapshots().length).toBe(0);

    // Shoal detonation when depth < 0.6 m
    const shoalWorld = new World('superior', makeFlatDepthField(0.3), 'calm');
    shoalWorld.spawnVessel('player', silversidesDef, {
      lat: LAKE_ORIGINS.superior.lat,
      lon: LAKE_ORIGINS.superior.lon,
      headingDeg: 0,
    });
    expect(shoalWorld.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(shoalWorld, 0.2);
    expect(shoalWorld.torpedoSystem.torpedoSnapshots().length).toBe(0);
    expect(shoalWorld.torpedoSystem.explosionSnapshots().length).toBe(1);
    expect(shoalWorld.torpedoSystem.explosionSnapshots()[0]!.intensity).toBeLessThan(1);
  });

  it('hits, breaks, floods, and fully sinks SS Edmund Fitzgerald in 60 m deep water', () => {
    const world = new World('superior', makeFlatDepthField(60), 'calm');
    const events: SimEvent[] = [];
    world.onSimEvent = (ev) => events.push(ev);

    const origin = LAKE_ORIGINS.superior;
    // Place Silversides pointing east (heading 90) directly at broadside Fitzgerald ~300 m east.
    world.spawnVessel('player', silversidesDef, { lat: origin.lat, lon: origin.lon, headingDeg: 90 });
    const targetLatLon = world.geo.toLatLon(300, 0);
    const target = world.spawnVessel('target', fitzgeraldDef, {
      lat: targetLatLon.lat,
      lon: targetLatLon.lon,
      headingDeg: 0,
    });

    expect(world.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(world, 15);

    // First hit damages plating, seeds deep-water breach & flooding without grounding
    expect(target.damage.torpedoHits).toBe(1);
    expect(target.damage.extraBreachArea).toBeGreaterThan(10);
    expect(target.damage.hullIntegrity).toBeLessThan(60);
    expect(target.damage.isGrounded).toBe(false);
    expect(target.damage.floodFraction).toBeGreaterThan(0.05);
    expect(events.some((e) => e.type === 'torpedo_hit' && e.targetVesselId === 'target')).toBe(true);

    // Second torpedo breaks the hull and accelerates sinking
    expect(world.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(world, 15);
    expect(target.damage.torpedoHits).toBe(2);
    expect(target.damage.isBroken).toBe(true);

    // Allow flooding to complete and sunken wreck to settle beneath the surface
    stepWorld(world, 60);
    expect(target.damage.isSunk).toBe(true);
    expect(target.heave).toBeLessThan(-12);
    expect(events.some((e) => e.type === 'vessel_sunk' && e.targetVesselId === 'target')).toBe(true);
    expect(world.snapshot(1, false, 'player').torpedoStatus?.sunkCount).toBe(1);
  });

  it('breaks and sinks small craft (Mark V SOC) with a single torpedo hit', () => {
    const world = new World('superior', makeFlatDepthField(60), 'calm');
    const origin = LAKE_ORIGINS.superior;
    world.spawnVessel('player', silversidesDef, { lat: origin.lat, lon: origin.lon, headingDeg: 90 });
    const targetLL = world.geo.toLatLon(180, 0);
    const target = world.spawnVessel('target', markVDef, {
      lat: targetLL.lat,
      lon: targetLL.lon,
      headingDeg: 0,
    });

    expect(world.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(world, 25);
    expect(target.damage.torpedoHits).toBe(1);
    expect(target.damage.isBroken).toBe(true);
    expect(target.damage.isSunk).toBe(true);
  });

  it('cuts NPC throttle when torpedoed and does not prematurely recycle while sinking', () => {
    const world = new World('superior', makeFlatDepthField(60), 'calm');
    const origin = LAKE_ORIGINS.superior;
    world.spawnVessel('player', silversidesDef, { lat: origin.lat, lon: origin.lon, headingDeg: 90 });
    world.spawnNpcFleet('uss-silversides', [{ choiceId: 'edmund-fitzgerald', vessel: fitzgeraldDef }]);

    const npc = world.vessels.get('npc:edmund-fitzgerald')!;
    // Move NPC squarely across bow torpedo line 240 m east with zero speed
    npc.state.east = 240;
    npc.state.north = 0;
    npc.state.psi = 0;
    npc.state.u = 0;
    npc.state.v = 0;

    expect(world.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(world, 10);
    expect(npc.damage.torpedoHits).toBeGreaterThanOrEqual(1);
    expect(world.fireTorpedo('player', 'bow').ok).toBe(true);
    stepWorld(world, 15);
    expect(npc.damage.isBroken).toBe(true);
    expect(npc.input.throttle).toBe(0);
    // NPC vessel instance should still be the same stricken ship (not prematurely recycled by stuckTimerS)
    expect(world.vessels.get('npc:edmund-fitzgerald')).toBe(npc);
  });

  it('round-trips fireTorpedo command and OP_TORPEDO_STATE binary codec', () => {
    const bowBuf = encodeCommand({ kind: 'fireTorpedo', tubeEnd: 'bow', gyroOffsetRad: 0.25 });
    const bowCmd = decodeCommand(bowBuf);
    expect(bowCmd.kind).toBe('fireTorpedo');
    if (bowCmd.kind === 'fireTorpedo') {
      expect(bowCmd.tubeEnd).toBe('bow');
      expect(bowCmd.gyroOffsetRad).toBeCloseTo(0.25, 1);
    }

    const sternBuf = encodeCommand({ kind: 'fireTorpedo', tubeEnd: 'stern', gyroOffsetRad: -0.4 });
    const sternCmd = decodeCommand(sternBuf);
    expect(sternCmd.kind).toBe('fireTorpedo');
    if (sternCmd.kind === 'fireTorpedo') {
      expect(sternCmd.tubeEnd).toBe('stern');
      expect(sternCmd.gyroOffsetRad).toBeCloseTo(-0.4, 1);
    }

    const stateBuf = encodeTorpedoState({
      serverTick: 1234,
      torpedoes: [
        {
          id: 7,
          ownerId: 'player',
          east: 120.5,
          north: -45.25,
          heading: 1.57,
          speedMs: 23.66,
          depthM: 2.4,
          ageS: 4.5,
          travelDistM: 106.47,
        },
      ],
      explosions: [
        {
          id: 3,
          east: 300.25,
          north: 12.75,
          intensity: 1.0,
          ageS: 0.8,
        },
      ],
      status: {
        bowReady: 5,
        bowTubes: 6,
        sternReady: 3,
        sternTubes: 4,
        reserveAmmo: 14,
        totalAmmo: 24,
        bowReloadFrac: 0.5,
        sternReloadFrac: 0.25,
        bowCooldownS: 0.8,
        sternCooldownS: 0.3,
        sunkCount: 2,
      },
    });
    const decoded = decodeTorpedoState(stateBuf);
    expect(decoded.serverTick).toBe(1234);
    expect(decoded.torpedoes).toHaveLength(1);
    expect(decoded.torpedoes[0]!.id).toBe(7);
    expect(decoded.torpedoes[0]!.east).toBeCloseTo(120.5, 2);
    expect(decoded.explosions).toHaveLength(1);
    expect(decoded.explosions[0]!.id).toBe(3);
    expect(decoded.status?.bowReady).toBe(5);
    expect(decoded.status?.sunkCount).toBe(2);

    const noStatusBuf = encodeTorpedoState({
      serverTick: 1235,
      torpedoes: [],
      explosions: [],
    });
    const decodedNoStatus = decodeTorpedoState(noStatusBuf);
    expect(decodedNoStatus.status).toBeUndefined();
    expect(decodedNoStatus.torpedoes).toHaveLength(0);
    expect(decodedNoStatus.explosions).toHaveLength(0);
  });
});
