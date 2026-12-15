import { describe, expect, it } from 'vitest';
import {
  decodeAisDigest,
  decodeCatalogDelta,
  decodeClockPing,
  decodeClockPong,
  decodeCommand,
  decodeControlIntent,
  decodeEnvLockState,
  decodeHarborState,
  decodeLocalSnapshot,
  encodeAisDigest,
  encodeCatalogDelta,
  encodeClockPing,
  encodeClockPong,
  encodeCommand,
  encodeControlIntent,
  encodeEnvLockState,
  encodeHarborState,
  encodeLocalSnapshot,
  packCargoWireBytes,
  unpackCargoWireBytes,
  OP_AIS_DIGEST,
  OP_CATALOG_DELTA,
  OP_CLOCK_PING,
  OP_CLOCK_PONG,
  OP_COMMAND,
  OP_CONTROL_INTENT,
  OP_ENV_LOCK_STATE,
  OP_HARBOR_STATE,
  OP_LOCAL_SNAPSHOT,
} from '@shipsim/sim-core';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { ClockSync } from '../../packages/client/src/net/ClockSync';
import { SnapshotBuffer } from '../../packages/client/src/net/SnapshotBuffer';

describe('binary wire protocol codec & SnapshotBuffer (PR #4)', () => {
  it('round-trips C2S_CONTROL_INTENT (0x01, 12 bytes)', () => {
    const buf = encodeControlIntent(42_123, 987_654_321, { throttle: 0.7, rudder: -0.5585, thruster: 0.5 }, 0x03);
    expect(buf.byteLength).toBe(12);
    expect(new DataView(buf).getUint8(0)).toBe(OP_CONTROL_INTENT);

    const decoded = decodeControlIntent(buf);
    expect(decoded.flags).toBe(0x03);
    expect(decoded.seq).toBe(42_123);
    expect(decoded.clientTimeMs).toBe(987_654_321);
    expect(decoded.input.throttle).toBeCloseTo(0.7, 2);
    expect(decoded.input.rudder).toBeCloseTo(-0.5585, 4);
    expect(decoded.input.thruster).toBeCloseTo(0.5, 2);
  });

  it('round-trips C2S_CLOCK_PING (0x03) and S2C_CLOCK_PONG (0x14)', () => {
    const ping = encodeClockPing(123456.789);
    expect(ping.byteLength).toBe(9);
    expect(new DataView(ping).getUint8(0)).toBe(OP_CLOCK_PING);
    expect(decodeClockPing(ping)).toBeCloseTo(123456.789, 6);

    const pong = encodeClockPong(123456.789, 4321.25, 86_425);
    expect(pong.byteLength).toBe(21);
    expect(new DataView(pong).getUint8(0)).toBe(OP_CLOCK_PONG);
    const dPong = decodeClockPong(pong);
    expect(dPong.clientSendMs).toBeCloseTo(123456.789, 6);
    expect(dPong.serverSimTimeS).toBeCloseTo(4321.25, 6);
    expect(dPong.serverTick).toBe(86_425);
  });

  it('round-trips S2C_LOCAL_SNAPSHOT (0x10) including 50-kt planing vessel and couplings', () => {
    const buf = encodeLocalSnapshot({
      lake: 'superior',
      serverTick: 1200,
      simTimeMs: 60_000,
      lastAckSeq: 512,
      localHsM: 1.85,
      vessels: [
        {
          netId: 7,
          east: 184_231.45,
          north: -92_104.32,
          heading: 5.9,
          u: 25.72,
          v: -1.15,
          r: 0.18,
          heave: 0.62,
          surfaceY: 6.4,
          pitch: 0.056,
          roll: 0.24,
          rpm0: 2265,
          rpm1: 2265,
          rudder0: 0.55,
          thruster: 0,
          cmdThrottle: 1.0,
          cmdRudderNorm: 1.0,
          stateFlags: 0x09,
          hullIntegrity: 96.5,
          floodFraction: 0.2,
          girderStress: 0.7,
        },
        {
          netId: 8,
          east: -1200.1,
          north: 3400.2,
          heading: 1.57,
          u: 6.2,
          v: 0.05,
          r: -0.01,
          heave: -0.1,
          surfaceY: -0.9,
          pitch: -0.01,
          roll: 0.02,
          rpm0: 180,
          rpm1: 0,
          rudder0: -0.2,
          thruster: -0.5,
          cmdThrottle: 0.6,
          cmdRudderNorm: -0.5,
          stateFlags: 0,
          hullIntegrity: 100,
          floodFraction: 0,
          girderStress: 0.1,
        },
      ],
      couplings: [
        {
          tugNetId: 8,
          bargeNetId: 9,
          type: 'atb',
          status: 'warning',
          loadRatio: 0.85,
          relPitchRad: 0.032,
          fatigue: 12.34,
        },
      ],
    });

    expect(buf.byteLength).toBe(18 + 2 * 42 + 10);
    expect(new DataView(buf).getUint8(0)).toBe(OP_LOCAL_SNAPSHOT);

    const decoded = decodeLocalSnapshot(buf);
    expect(decoded.lake).toBe('superior');
    expect(decoded.serverTick).toBe(1200);
    expect(decoded.simTimeMs).toBe(60_000);
    expect(decoded.lastAckSeq).toBe(512);
    expect(decoded.localHsM).toBeCloseTo(1.85, 3);
    expect(decoded.vessels.length).toBe(2);

    const v0 = decoded.vessels[0]!;
    expect(v0.netId).toBe(7);
    expect(v0.east).toBeCloseTo(184_231.45, 2);
    expect(v0.north).toBeCloseTo(-92_104.32, 2);
    expect(v0.heading).toBeCloseTo(5.9, 3);
    expect(v0.u).toBeCloseTo(25.72, 2);
    expect(v0.rpm0).toBe(2265);
    expect(v0.surfaceY).toBeCloseTo(6.4, 3);
    expect(v0.roll).toBeCloseTo(0.24, 3);
    expect(v0.hullIntegrity).toBeCloseTo(96.5, 1);

    const c0 = decoded.couplings[0]!;
    expect(c0.type).toBe('atb');
    expect(c0.status).toBe('warning');
    expect(c0.loadRatio).toBeCloseTo(0.85, 2);
    expect(c0.fatigue).toBeCloseTo(12.34, 2);
  });

  it('round-trips S2C_AIS_DIGEST (0x11)', () => {
    const buf = encodeAisDigest({
      serverTick: 999,
      vessels: [
        { netId: 12, east: -54_321.4, north: 12_345.6, cog: 3.14, sog: 7.25, navFlags: 0x05 },
      ],
    });
    expect(buf.byteLength).toBe(8 + 16);
    expect(new DataView(buf).getUint8(0)).toBe(OP_AIS_DIGEST);

    const decoded = decodeAisDigest(buf);
    expect(decoded.serverTick).toBe(999);
    expect(decoded.vessels[0]!.netId).toBe(12);
    expect(decoded.vessels[0]!.east).toBeCloseTo(-54_321.4, 1);
    expect(decoded.vessels[0]!.sog).toBeCloseTo(7.25, 2);
  });

  it('round-trips S2C_CATALOG_DELTA (0x12) with ownerName (up to 16 chars) and isNpc entries', () => {
    const buf = encodeCatalogDelta({
      serverTick: 456,
      isBaseline: true,
      upserts: [
        {
          netId: 3,
          vesselId: 'a_1',
          ownerActorId: 'a_1',
          ownerName: 'Capt.Fitzgerald!',
          defId: 'edmund-fitzgerald',
          lengthM: 222.2,
          beamM: 22.9,
          draftM: 8.38,
          loadId: 'loaded',
          isNpc: false,
          coupling: 'atb',
          mateNetId: 4,
        },
        {
          netId: 10,
          vesselId: 'npc:huron-carrier',
          ownerActorId: '',
          defId: 'huron-carrier',
          lengthM: 190.5,
          beamM: 20.7,
          draftM: 7.6,
          loadId: 'half',
          isNpc: true,
        },
      ],
      removedNetIds: [99, 100],
    });

    expect(new DataView(buf).getUint8(0)).toBe(OP_CATALOG_DELTA);
    // 10B header + (21B + 17 + 3 + 3 + 16) + (21B + 13 + 17 + 0 + 0) + 4B removed = 10 + 60 + 51 + 4 = 125B
    expect(buf.byteLength).toBe(125);

    const decoded = decodeCatalogDelta(buf);
    expect(decoded.serverTick).toBe(456);
    expect(decoded.isBaseline).toBe(true);
    expect(decoded.upserts).toHaveLength(2);
    expect(decoded.removedNetIds).toEqual([99, 100]);

    const player = decoded.upserts[0]!;
    expect(player.netId).toBe(3);
    expect(player.vesselId).toBe('a_1');
    expect(player.ownerActorId).toBe('a_1');
    expect(player.ownerName).toBe('Capt.Fitzgerald!');
    expect(player.defId).toBe('edmund-fitzgerald');
    expect(player.lengthM).toBeCloseTo(222.2, 1);
    expect(player.beamM).toBeCloseTo(22.9, 1);
    expect(player.draftM).toBeCloseTo(8.38, 2);
    expect(player.loadId).toBe('loaded');
    expect(player.isNpc).toBe(false);
    expect(player.coupling).toBe('atb');
    expect(player.mateNetId).toBe(4);

    const npc = decoded.upserts[1]!;
    expect(npc.netId).toBe(10);
    expect(npc.vesselId).toBe('npc:huron-carrier');
    expect(npc.ownerActorId).toBe('');
    expect(npc.ownerName).toBeUndefined();
    expect(npc.defId).toBe('huron-carrier');
    expect(npc.isNpc).toBe(true);
    expect(npc.loadId).toBe('half');
  });

  it('SnapshotBuffer interpolates smoothly with Cubic Hermite and handles heading wrap-around', () => {
    const makeVessel = (east: number, north: number, heading: number, u: number): VesselSnapshot => ({
      id: 'player',
      defId: 'clair-runner',
      lengthM: 61,
      beamM: 12.8,
      east,
      north,
      lat: 42.45,
      lon: -82.7,
      heading,
      u,
      v: 0,
      r: 0,
      sog: u,
      cog: heading,
      heave: 0,
      surfaceY: 0,
      pitch: 0,
      roll: 0,
      draft: 1.83,
      depth: 10,
      ukc: 8,
      squat: 0,
      damage: {
        hullIntegrity: 100,
        floodFraction: 0,
        girderStress: 0,
        girderHogging: false,
        structuralFatigue: 0,
        isGrounded: false,
        isBroken: false,
        isSunk: false,
      },
      rpm: [200, 200],
      rudder: [0],
      thruster: 0,
      input: { throttle: 0.5, rudder: 0, thruster: 0 },
    });

    const makeWorld = (simTime: number, paused: boolean, v: VesselSnapshot): WorldSnapshot => ({
      simTime,
      timeScale: 1,
      paused,
      weatherId: 'calm',
      hsM: 0.1,
      windKn: 3,
      windFromDeg: 0,
      waterLevelM: 0,
      loadId: 'loaded',
      vessels: [v],
      couplings: [],
    });

    const sb = new SnapshotBuffer();
    sb.push(makeWorld(0, false, makeVessel(0, 0, (355 * Math.PI) / 180, 10)), 1000);
    sb.push(makeWorld(1, false, makeVessel(0, 10, (5 * Math.PI) / 180, 10)), 2000);

    // Midpoint (t = 0.5 at nowMs = 2500) -> north = 5 m, heading wraps cleanly through 0 rad
    const mid = sb.interpolated(2500)[0]!;
    expect(mid.north).toBeCloseTo(5.0, 2);
    expect(Math.abs(mid.heading) < 0.05 || Math.abs(mid.heading - Math.PI * 2) < 0.05).toBe(true);
    expect(sb.interpolatedSimTime(2500)).toBeCloseTo(0.5, 4);

    // Paused freezes simTime and returns latest vessel state directly
    sb.push(makeWorld(1, true, makeVessel(0, 10, 0.1, 10)), 3000);
    expect(sb.interpolatedSimTime(3500)).toBe(1);
    expect(sb.interpolated(3500)[0]!.heading).toBe(0.1);
  });

  it('round-trips S2C_ENV_LOCK_STATE (0x13) with 2x shard timeScale and lock chambers', () => {
    const buf = encodeEnvLockState({
      lake: 'soo',
      weatherId: 'moderate',
      waveSeed: 20261214,
      simTimeMs: 120_000,
      waterLevelM: 0.35,
      timeScale: 2,
      activeLockId: 'poe',
      serverTick: 1200,
      chambers: [
        {
          id: 'poe',
          phase: 'transferring',
          direction: 'upbound',
          waterElevationM: 3.2,
          westGateOpen: 0,
          eastGateOpen: 0,
          westSignal: 'red',
          eastSignal: 'red',
          progress: 0.5,
          remainingS: 30,
          moored: true,
        },
      ],
    });
    expect(buf.byteLength).toBe(16 + 22);
    expect(new DataView(buf).getUint8(0)).toBe(OP_ENV_LOCK_STATE);

    const decoded = decodeEnvLockState(buf);
    expect(decoded.lake).toBe('soo');
    expect(decoded.weatherId).toBe('moderate');
    expect(decoded.timeScale).toBe(2);
    expect(decoded.activeLockId).toBe('poe');
    expect(decoded.waterLevelM).toBeCloseTo(0.35, 3);
    expect(decoded.chambers[0]!.moored).toBe(true);
  });

  it('ClockSync tracks 2x global server simTime with zero drift across pongs', () => {
    const sync = new ClockSync();
    sync.setTimeScale(2);
    expect(sync.getTimeScale()).toBe(2);

    // At client t = 1000 ms -> recv at 1040 ms (40 ms RTT, 20 ms one-way = 0.04 s sim transit):
    // Server sampled simTime = 500.00 s at t = 1020 ms -> at t = 1040 ms server is at 500.04 s.
    sync.recordPong(1000, 500.0, 1040);
    expect(sync.getEstServerSimTime(1040)).toBeCloseTo(500.04, 6);

    // 2 wall-clock seconds later (t = 3040 ms), a 2x server has advanced by +4.00 sim seconds.
    expect(sync.getEstServerSimTime(3040)).toBeCloseTo(504.04, 6);

    // Second pong 2 s later confirms zero offset drift.
    sync.recordPong(3000, 504.0, 3040);
    expect(sync.getEstServerSimTime(3040)).toBeCloseTo(504.04, 6);
  });

  it('round-trips C2S_COMMAND (0x02) berthAction and S2C_HARBOR_STATE (0x15)', () => {
    const cmdWithIdx = encodeCommand({ kind: 'berthAction', action: 'toggleMoor', berthIdx: 9 });
    expect(cmdWithIdx.byteLength).toBe(4);
    expect(new DataView(cmdWithIdx).getUint8(0)).toBe(OP_COMMAND);
    expect(decodeCommand(cmdWithIdx)).toEqual({ kind: 'berthAction', action: 'toggleMoor', berthIdx: 9 });

    const cmdAuto = encodeCommand({ kind: 'berthAction', action: 'toggleMoor' });
    expect(decodeCommand(cmdAuto)).toEqual({ kind: 'berthAction', action: 'toggleMoor' });

    const harborBuf = encodeHarborState({
      lake: 'erie',
      serverTick: 4567,
      viewerBerthIdx: 9,
      occupied: [
        { berthIdx: 9, lineLoadRatio: 0.42, mooredNetId: 12, touchSpeedMs: 0.125 },
        { berthIdx: 10, lineLoadRatio: 0.88, mooredNetId: 15, touchSpeedMs: 0.24 },
      ],
    });
    expect(harborBuf.byteLength).toBe(8 + 2 * 8);
    expect(new DataView(harborBuf).getUint8(0)).toBe(OP_HARBOR_STATE);

    const decoded = decodeHarborState(harborBuf);
    expect(decoded.lake).toBe('erie');
    expect(decoded.serverTick).toBe(4567);
    expect(decoded.viewerBerthIdx).toBe(9);
    expect(decoded.occupied.length).toBe(2);
    expect(decoded.occupied[0]!.berthIdx).toBe(9);
    expect(decoded.occupied[0]!.lineLoadRatio).toBeCloseTo(0.42, 2);
    expect(decoded.occupied[0]!.mooredNetId).toBe(12);
    expect(decoded.occupied[0]!.touchSpeedMs).toBeCloseTo(0.125, 3);
  });

  it('round-trips C2S_COMMAND (0x02) cargoAction (kindCode 5) and 2-byte cargo payload in 0x10 keeping bytes 38..39 zero', () => {
    const startLoad = encodeCommand({ kind: 'cargoAction', action: 'startLoad', commodityId: 'taconite' });
    expect(startLoad.byteLength).toBe(4);
    expect(new DataView(startLoad).getUint8(1)).toBe(5);
    expect(decodeCommand(startLoad)).toEqual({
      kind: 'cargoAction',
      action: 'startLoad',
      commodityId: 'taconite',
    });

    const stopCmd = encodeCommand({ kind: 'cargoAction', action: 'stop' });
    expect(decodeCommand(stopCmd)).toEqual({ kind: 'cargoAction', action: 'stop' });

    const packed = packCargoWireBytes(0.62, 'grain', 'loading', undefined, 0.96);
    const buf = encodeLocalSnapshot({
      lake: 'superior',
      serverTick: 42,
      simTimeMs: 25_000,
      lastAckSeq: 9,
      localHsM: 0.4,
      vessels: [
        {
          netId: 3,
          east: 120.5,
          north: -88.25,
          heading: 1.2,
          u: 0,
          v: 0,
          r: 0,
          heave: 0,
          surfaceY: 0,
          pitch: 0,
          roll: 0,
          rpm0: 0,
          rpm1: 0,
          rudder0: 0,
          thruster: 0,
          cmdThrottle: 0,
          cmdRudderNorm: 0,
          stateFlags: 0x30,
          hullIntegrity: 100,
          floodFraction: 0,
          girderStress: 0,
          cargoFillQ: packed.cargoFillQ,
          cargoFlags: packed.cargoFlags,
        },
      ],
      couplings: [],
    });

    // Bytes off + 38..39 of the first vessel (offset 18 + 38 = 56..57) remain reserved 0 for Milestone 7.
    expect(new DataView(buf).getUint16(18 + 38, true)).toBe(0);

    const decoded = decodeLocalSnapshot(buf);
    const v0 = decoded.vessels[0]!;
    const unpacked = unpackCargoWireBytes(v0.cargoFillQ ?? 0, v0.cargoFlags ?? 0);
    expect(unpacked.commodityId).toBe('grain');
    expect(unpacked.transferMode).toBe('loading');
    expect(unpacked.pausedUkc).toBe(false);
    expect(unpacked.targetDraftFactor).toBeCloseTo(0.96, 2);
    expect(unpacked.fillFrac).toBeCloseTo(0.62, 2);
  });

  it('round-trips welland 99.30 m surfaceY and Lock 8 chamber state without clipping Int16', () => {
    const snapBuf = encodeLocalSnapshot({
      lake: 'welland',
      serverTick: 700,
      simTimeMs: 45_000,
      lastAckSeq: 12,
      localHsM: 0.25,
      vessels: [
        {
          netId: 5,
          east: -2100,
          north: -16800,
          heading: 0.16,
          u: 1.5,
          v: 0,
          r: 0,
          heave: 0.02,
          surfaceY: 99.3,
          pitch: 0,
          roll: 0,
          rpm0: 60,
          rpm1: 60,
          rudder0: 0,
          thruster: 0,
          cmdThrottle: 0.2,
          cmdRudderNorm: 0,
          stateFlags: 0,
          hullIntegrity: 100,
          floodFraction: 0,
          girderStress: 0,
        },
      ],
      couplings: [],
    });
    const snapDecoded = decodeLocalSnapshot(snapBuf);
    expect(snapDecoded.lake).toBe('welland');
    expect(snapDecoded.vessels[0]!.surfaceY).toBeCloseTo(99.3, 2);

    const envBuf = encodeEnvLockState({
      lake: 'welland',
      weatherId: 'calm',
      waveSeed: 12345,
      simTimeMs: 45_000,
      waterLevelM: 0,
      timeScale: 2,
      activeLockId: 'welland-8',
      serverTick: 700,
      chambers: [
        {
          id: 'welland-8',
          phase: 'transferring',
          direction: 'upbound',
          waterElevationM: 99.15,
          westGateOpen: 0,
          eastGateOpen: 0,
          westSignal: 'red',
          eastSignal: 'red',
          progress: 0.5,
          remainingS: 7,
          moored: true,
        },
      ],
    });
    const envDecoded = decodeEnvLockState(envBuf);
    expect(envDecoded.lake).toBe('welland');
    expect(envDecoded.activeLockId).toBe('welland-8');
    expect(envDecoded.chambers[0]!.id).toBe('welland-8');
    expect(envDecoded.chambers[0]!.waterElevationM).toBeCloseTo(99.15, 2);
  });
});
