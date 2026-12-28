import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Environment,
  FLAG_HORN_ACTIVE,
  FLAG_SEARCHLIGHT_ON,
  NEUTRAL_INPUT,
  STATE_HORN_ACTIVE,
  STATE_SEARCHLIGHT_ON,
  decodeCommand,
  decodeControlIntent,
  decodeEnvLockState,
  decodeLocalSnapshot,
  encodeCommand,
  encodeControlIntent,
  encodeEnvLockState,
  encodeLocalSnapshot,
} from '@shipsim/sim-core';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { ShardWorker } from '../../packages/server/src/ShardWorker';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);

describe('Milestone 6-7 atmosphere, horn, searchlight, and wire extensions', () => {
  it('computes diurnal solar elevation, Koschmieder visibility, and Rule 19 navLightFactor', () => {
    const env = new Environment('moderate', 20261204, 'erie');

    // Clear noon day: nightFactor === 0, navLightFactor === 0
    env.setAtmosphere({ timeOfDayId: 'day', fogId: 'clear' });
    const dayClear = env.getAtmosphere(0);
    expect(dayClear.resolvedTimeOfDay).toBe('day');
    expect(dayClear.resolvedFog).toBe('clear');
    expect(dayClear.solarElevationDeg).toBeGreaterThan(25);
    expect(dayClear.visibilityM).toBe(22000);
    expect(dayClear.nightFactor).toBe(0);
    expect(dayClear.navLightFactor).toBe(0);

    // Daytime dense fog (COLREGs Rule 19): sky stays daytime (nightFactor === 0), nav lights on!
    env.setAtmosphere({ timeOfDayId: 'day', fogId: 'dense_fog' });
    const dayFog = env.getAtmosphere(0);
    expect(dayFog.resolvedTimeOfDay).toBe('day');
    expect(dayFog.resolvedFog).toBe('dense_fog');
    expect(dayFog.visibilityM).toBeGreaterThanOrEqual(260);
    expect(dayFog.visibilityM).toBeLessThanOrEqual(520);
    expect(dayFog.nightFactor).toBe(0);
    expect(dayFog.navLightFactor).toBe(1);

    // Night clear sky
    env.setAtmosphere({ timeOfDayId: 'night', fogId: 'clear' });
    const nightClear = env.getAtmosphere(0);
    expect(nightClear.resolvedTimeOfDay).toBe('night');
    expect(nightClear.nightFactor).toBe(1);
    expect(nightClear.navLightFactor).toBe(1);

    // Auto diurnal cycle progresses smoothly over time
    env.setAtmosphere({ timeOfDayId: 'auto', fogId: 'auto' });
    const t0 = env.getAtmosphere(0);
    const t1 = env.getAtmosphere(450);
    expect(t1.solarHour).not.toBeCloseTo(t0.solarHour, 2);
  });

  it('round-trips 0x01 horn/searchlight flags and 0x02 setSearchlightAim (kindCode 3)', () => {
    const ctrlBuf = encodeControlIntent(
      42,
      123456,
      { throttle: 0.4, rudder: -0.25, thruster: 0.5 },
      FLAG_HORN_ACTIVE | FLAG_SEARCHLIGHT_ON,
    );
    expect(ctrlBuf.byteLength).toBe(12);
    const ctrl = decodeControlIntent(ctrlBuf);
    expect(ctrl.seq).toBe(42);
    expect(ctrl.flags & FLAG_HORN_ACTIVE).toBe(FLAG_HORN_ACTIVE);
    expect(ctrl.flags & FLAG_SEARCHLIGHT_ON).toBe(FLAG_SEARCHLIGHT_ON);

    const aimBuf = encodeCommand({ kind: 'setSearchlightAim', yawRad: -1.12, pitchRad: 0.18 });
    expect(aimBuf.byteLength).toBe(4);
    expect(new DataView(aimBuf).getUint8(1)).toBe(3);
    const aimCmd = decodeCommand(aimBuf);
    expect(aimCmd.kind).toBe('setSearchlightAim');
    if (aimCmd.kind === 'setSearchlightAim') {
      expect(aimCmd.yawRad).toBeCloseTo(-1.12, 1);
      expect(aimCmd.pitchRad).toBeCloseTo(0.18, 1);
    }
  });

  it('round-trips 0x10 STATE_HORN/SEARCHLIGHT + aim bytes 38..39 (preserving 0 when neutral)', () => {
    const buf = encodeLocalSnapshot({
      lake: 'huron',
      serverTick: 100,
      simTimeMs: 5000,
      lastAckSeq: 7,
      localHsM: 1.2,
      vessels: [
        {
          netId: 5,
          east: 50,
          north: -20,
          heading: 0.8,
          u: 4.1,
          v: -0.2,
          r: 0.01,
          heave: 0.05,
          surfaceY: 0,
          pitch: 0.01,
          roll: -0.02,
          rpm0: 80,
          rpm1: 0,
          rudder0: 0.1,
          thruster: 0,
          cmdThrottle: 0.5,
          cmdRudderNorm: 0.2,
          stateFlags: STATE_HORN_ACTIVE | STATE_SEARCHLIGHT_ON,
          hullIntegrity: 100,
          floodFraction: 0,
          girderStress: 0.2,
          searchlightYawRad: 1.35,
          searchlightPitchRad: -0.32,
        },
      ],
      couplings: [],
    });

    const decoded = decodeLocalSnapshot(buf);
    const v0 = decoded.vessels[0]!;
    expect(v0.stateFlags & STATE_HORN_ACTIVE).toBe(STATE_HORN_ACTIVE);
    expect(v0.stateFlags & STATE_SEARCHLIGHT_ON).toBe(STATE_SEARCHLIGHT_ON);
    expect(v0.searchlightYawRad).toBeCloseTo(1.35, 1);
    expect(v0.searchlightPitchRad).toBeCloseTo(-0.32, 1);
  });

  it('preserves 0x13 legacy byteLength without atmosphere and round-trips +4B trailer when present', () => {
    const legacyBuf = encodeEnvLockState({
      lake: 'soo',
      weatherId: 'moderate',
      waveSeed: 99,
      simTimeMs: 4000,
      waterLevelM: 0,
      timeScale: 2,
      serverTick: 10,
      chambers: [],
    });
    expect(legacyBuf.byteLength).toBe(16);
    const legacyDecoded = decodeEnvLockState(legacyBuf);
    expect(legacyDecoded.timeOfDayId).toBeUndefined();

    const atmoBuf = encodeEnvLockState({
      lake: 'soo',
      weatherId: 'calm',
      waveSeed: 77,
      simTimeMs: 8000,
      waterLevelM: 0.2,
      timeScale: 2,
      serverTick: 20,
      chambers: [],
      timeOfDayId: 'dusk',
      fogId: 'dense_fog',
      solarHour: 19.35,
      atmosphereLocked: true,
    });
    expect(atmoBuf.byteLength).toBe(20);
    const atmoDecoded = decodeEnvLockState(atmoBuf);
    expect(atmoDecoded.timeOfDayId).toBe('dusk');
    expect(atmoDecoded.fogId).toBe('dense_fog');
    expect(atmoDecoded.solarHour).toBeCloseTo(19.35, 2);
    expect(atmoDecoded.atmosphereLocked).toBe(true);
  });

  it('enforces 12.0s horn cap + 2.0s cooldown and clears horn/searchlight on neutralizeActorControls', () => {
    const shard = new ShardWorker({ lake: 'erie', spawnNpcs: false });
    shard.world.spawnVessel('actor:1', fitzDef, { lat: 41.7, lon: -82.5, headingDeg: 0 });
    shard.registerClient({
      clientId: 'c1',
      actorId: 'actor:1',
      netIds: [1],
      lastAckSeq: 0,
      sendBinary: () => {},
    });

    // MP shard starts with 'auto'/'auto' atmosphere
    expect(shard.world.env.timeOfDayId).toBe('auto');
    expect(shard.world.env.fogId).toBe('auto');

    // Hold horn + turn searchlight on
    let seq = 1;
    shard.enqueueControlIntent('actor:1', seq++, NEUTRAL_INPUT, FLAG_HORN_ACTIVE | FLAG_SEARCHLIGHT_ON);
    shard.stepTick();
    const v = shard.world.vessels.get('actor:1')!;
    expect(v.hornActive).toBe(true);
    expect(v.searchlightOn).toBe(true);

    // Step through remaining ~11.95s (239 ticks @ 50 ms) while holding horn; should trip 12s cap!
    for (let i = 0; i < 245; i++) {
      shard.enqueueControlIntent('actor:1', seq++, NEUTRAL_INPUT, FLAG_HORN_ACTIVE | FLAG_SEARCHLIGHT_ON);
      shard.stepTick();
    }
    expect(v.hornActive).toBe(false);
    expect(v.searchlightOn).toBe(true);

    // Wait out the 2.0s cooldown (45 ticks > 40 ticks), then horn activates again
    for (let i = 0; i < 45; i++) {
      shard.enqueueControlIntent('actor:1', seq++, NEUTRAL_INPUT, FLAG_HORN_ACTIVE | FLAG_SEARCHLIGHT_ON);
      shard.stepTick();
    }
    expect(v.hornActive).toBe(true);

    // Disconnect neutralization clears both horn and searchlight
    shard.neutralizeActorControls('actor:1');
    expect(v.hornActive).toBe(false);
    expect(v.searchlightOn).toBe(false);
  });
});
