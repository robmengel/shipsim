import { describe, expect, it } from 'vitest';
import { type ArpaEvaluationResult } from '@shipsim/sim-core/sim/nav/Arpa';
import {
  GREAT_LAKES_VHF_ZONES,
  VhfRadioModel,
  defaultVhfChannelForLake,
  formatBoundDirection,
} from '@shipsim/sim-core/sim/nav/VhfRadioModel';
import type { LockComplexSnapshot, VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

function makePlayer(overrides: Partial<VesselSnapshot> = {}): VesselSnapshot {
  return {
    id: 'player',
    defId: 'paul-r-tregurtha',
    lengthM: 309,
    beamM: 32,
    east: 0,
    north: 0,
    lat: 42.3119,
    lon: -83.074,
    heading: 0.9,
    u: 4.5,
    v: 0,
    r: 0,
    sog: 4.5,
    cog: 0.9,
    heave: 0,
    surfaceY: 0,
    pitch: 0,
    roll: 0,
    draft: 7.5,
    depth: 14,
    ukc: 6.5,
    squat: 0.2,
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
    rpm: [90, 90],
    rudder: [0],
    thruster: 0,
    input: { throttle: 0.5, rudder: 0, thruster: 0 },
    ...overrides,
  };
}

function makeWorld(overrides: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    simTime: 10,
    timeScale: 1,
    paused: false,
    weatherId: 'calm',
    hsM: 0.4,
    windKn: 8,
    windFromDeg: 225,
    waterLevelM: 0,
    loadId: 'loaded',
    vessels: [],
    couplings: [],
    ...overrides,
  };
}

const NO_ARPA: ArpaEvaluationResult = {
  targets: [],
  dangerCount: 0,
  cautionCount: 0,
  mostCriticalId: null,
};

function makeLockComplex(overrides: Partial<LockComplexSnapshot> = {}): LockComplexSnapshot {
  return {
    complexId: 'soo',
    title: 'Soo Locks',
    irlNote: '',
    originEast: 0,
    originNorth: 0,
    originHeadingDeg: 90,
    westPoolM: 6.4,
    eastPoolM: 0,
    upperPoolM: 6.4,
    lowerPoolM: 0,
    posDirLabel: 'Downbound',
    negDirLabel: 'Upbound',
    hudRevealDistM: 1200,
    transferDurationS: 120,
    activeLockId: 'poe',
    locks: [
      {
        id: 'poe',
        name: 'Poe Lock',
        lengthM: 365,
        widthM: 33.5,
        sillDepthM: 9.75,
        tCenterM: 0,
        stopMarginM: 15,
        phase: 'idle',
        direction: 'downbound',
        waterElevationM: 6.4,
        westGateOpen: 0,
        eastGateOpen: 0,
        westSignal: 'red',
        eastSignal: 'red',
        progress: 0,
        remainingS: 0,
        moored: false,
      },
    ],
    clearance: {
      lockId: 'poe',
      fits: true,
      sCenterM: -600,
      tOffsetM: 0,
      portClearanceM: 2,
      stbdClearanceM: 2,
      fwdStopMarginM: -200,
      aftStopMarginM: -200,
      insideChamber: false,
      insideStopBox: false,
      canMoor: false,
      canCastOff: false,
      approachSpeedMs: 1,
      wallContact: false,
      gateStrike: false,
      distToLockM: 800,
    },
    mooringLines: [],
    ...overrides,
  };
}

describe('VhfRadioModel', () => {
  it('assigns lake default channels, enforces dual-watch vs single-channel filtering, tracks unread, and caps log at 40', () => {
    expect(defaultVhfChannelForLake('stclair')).toBe(12);
    expect(defaultVhfChannelForLake('soo')).toBe(14);
    expect(defaultVhfChannelForLake('welland')).toBe(14);
    expect(defaultVhfChannelForLake('superior')).toBe(13);
    expect(formatBoundDirection('stclair', 60)).toBe('upbound');
    expect(formatBoundDirection('stclair', 220)).toBe('downbound');
    expect(formatBoundDirection('soo', 270)).toBe('upbound');
    expect(formatBoundDirection('welland', 180)).toBe('upbound');

    const model = new VhfRadioModel();
    model.reset('stclair');
    expect(model.getActiveChannel()).toBe(12);

    // Dual watch OFF: drops off-channel incoming messages
    expect(model.toggleDualWatch()).toBe(false);
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const dropped = model.onSimEvent(
      {
        type: 'berth_moored',
        actorId: 'player',
        berthId: 'b1',
        berthName: 'Zug Island',
        lake: 'stclair',
        touchSpeedMs: 0.1,
        touchSpeedKn: 0.2,
        headingErrDeg: 1.0,
        hullScraped: false,
      },
      10,
      'MV Paul R. Tregurtha',
    );
    expect(dropped).toBeNull();

    // Dual watch ON: receives Ch 13 and tracks unread until tabVisible / markRead()
    expect(model.toggleDualWatch()).toBe(true);
    const received = model.onSimEvent(
      {
        type: 'berth_lines_parted',
        actorId: 'player',
        berthId: 'duluth-cn-ore-dock',
        peakLoadRatio: 1.28,
      },
      11,
      'MV Paul R. Tregurtha',
    );
    expect(received).not.toBeNull();
    let snap = model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 11 }),
      player: makePlayer({ east: 99999, north: 99999, sog: 0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.1,
      tabVisible: false,
    });
    expect(snap.unreadCount).toBe(1);
    expect(snap.hasUrgentUnread).toBe(true);

    model.markRead();
    // 40-message cap
    for (let i = 0; i < 48; i++) {
      model.onSimEvent(
        {
          type: 'cargo_transfer_completed',
          actorId: 'player',
          berthId: 'b1',
          direction: 'load',
          commodityId: 'taconite',
          tonnes: 50000,
          finalDraftM: 8.2,
        },
        20 + i,
        'MV Paul R. Tregurtha',
      );
    }
    snap = model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 100 }),
      player: makePlayer({ east: 99999, north: 99999, sog: 0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.1,
      tabVisible: true,
    });
    expect(snap.messages).toHaveLength(40);
    expect(snap.unreadCount).toBe(0);
  });

  it('triggers CIP security call only when underway, delivers delayed ack, and enforces 360 s cooldown', () => {
    const model = new VhfRadioModel();
    model.reset('stclair');
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const zone = GREAT_LAKES_VHF_ZONES.find((z) => z.id === 'sc-ambassador')!;
    const [ze, zn] = geo.toLocal({ lat: zone.lat, lon: zone.lon });

    // Stopped vessel should NOT trigger security call
    let snap = model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 5 }),
      player: makePlayer({ east: ze, north: zn, sog: 0.3 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages).toHaveLength(0);

    // Underway triggers own-ship Security call
    snap = model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 6 }),
      player: makePlayer({ east: ze, north: zn, sog: 5.0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages).toHaveLength(1);
    expect(snap.messages[0]!.fromSelf).toBe(true);
    expect(snap.messages[0]!.text).toContain('Ambassador Bridge');

    // Deliver delayed station acknowledgment after 2.2 s real time
    for (let i = 0; i < 6; i++) {
      snap = model.update({
        lake: 'stclair',
        vesselName: 'MV Paul R. Tregurtha',
        world: makeWorld({ simTime: 8 + i }),
        player: makePlayer({ east: ze, north: zn, sog: 5.0 }),
        arpa: NO_ARPA,
        geo,
        realDt: 0.4,
        tabVisible: false,
      });
    }
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[1]!.sender).toBe('Sarnia Traffic');

    // Re-entering before 360 s cooldown does NOT re-trigger
    model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 100 }),
      player: makePlayer({ east: ze + 3000, north: zn, sog: 5.0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    snap = model.update({
      lake: 'stclair',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 120 }),
      player: makePlayer({ east: ze, north: zn, sog: 5.0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages).toHaveLength(2);
  });

  it('tracks lock phase transitions and oversize warnings without spurious initial-frame calls', () => {
    const model = new VhfRadioModel();
    model.reset('soo');
    const geo = new Geo(LAKE_ORIGINS.soo);
    const farPlayer = makePlayer({ east: 4000, north: 4000, sog: 0 });

    // Initial snapshot with ready_enter does NOT spam a phase transition message
    const lockReady = makeLockComplex();
    lockReady.locks[0]!.phase = 'ready_enter';
    let snap = model.update({
      lake: 'soo',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 1, locks: lockReady }),
      player: farPlayer,
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages).toHaveLength(0);

    // Transition to moored + oversize refusal near chamber
    const lockMoored = makeLockComplex();
    lockMoored.locks[0]!.phase = 'ready_exit';
    lockMoored.locks[0]!.moored = true;
    lockMoored.clearance!.distToLockM = 500;
    lockMoored.clearance!.fits = false;
    lockMoored.clearance!.fitReason = 'LOA exceeds 766 ft';
    snap = model.update({
      lake: 'soo',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 5, locks: lockMoored }),
      player: makePlayer({ east: 4000, north: 4000, sog: 1.0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages.some((m) => m.priority === 'urgent' && m.text.includes('LOA'))).toBe(true);
    expect(snap.messages.some((m) => m.text.includes('exit gates open'))).toBe(true);
    expect(snap.messages.some((m) => m.text.includes('lines fast inside'))).toBe(true);
  });

  it('handles ARPA passing arrangements, manual PTT, weather/grounding advisories, and seamless transition history', () => {
    const model = new VhfRadioModel();
    model.reset('superior');
    const geo = new Geo(LAKE_ORIGINS.superior);
    const arpa: ArpaEvaluationResult = {
      dangerCount: 1,
      cautionCount: 0,
      mostCriticalId: 'npc:1',
      targets: [
        {
          id: 'npc:1',
          defId: 'edmund-fitzgerald',
          label: 'SS Edmund Fitzgerald',
          isNpc: true,
          east: 0,
          north: 2000,
          lengthM: 222,
          beamM: 23,
          bearingDeg: 0,
          relBearingDeg: 5,
          rangeM: 2200,
          rangeNm: 1.2,
          courseDeg: 180,
          speedKn: 11,
          vxMs: 0,
          vyMs: -5.6,
          relVxMs: 0,
          relVyMs: -10,
          cpaM: 120,
          cpaNm: 0.06,
          tcpaS: 200,
          tcpaMin: 3.3,
          closing: true,
          bcrM: 100,
          bctS: 190,
          threat: 'danger',
          acquired: true,
        },
      ],
    };

    // Passing call + fog + gale + grounding Pan-Pan
    let snap = model.update({
      lake: 'superior',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({
        simTime: 10,
        windKn: 42,
        hsM: 4.1,
        atmosphere: {
          timeOfDayId: 'day',
          resolvedTimeOfDay: 'day',
          fogId: 'dense_fog',
          resolvedFog: 'dense_fog',
          solarHour: 12,
          solarElevationDeg: 20,
          visibilityM: 600,
          nightFactor: 0,
          fogLightBoost: 0.8,
          navLightFactor: 1,
        },
      }),
      player: makePlayer({
        east: 50000,
        north: 50000,
        sog: 5.0,
        damage: { ...makePlayer().damage, isGrounded: true },
      }),
      arpa,
      geo,
      realDt: 0.5,
      tabVisible: false,
    });
    expect(snap.messages.some((m) => m.sender === 'SS Edmund Fitzgerald')).toBe(true);
    expect(snap.messages.some((m) => m.category === 'distress' && m.text.includes('PAN-PAN'))).toBe(true);
    expect(snap.messages.some((m) => m.text.includes('Dense fog'))).toBe(true);
    expect(snap.messages.some((m) => m.text.includes('GALE WARNING'))).toBe(true);

    // Manual PTT actions
    expect(model.transmitSecurityCall()?.fromSelf).toBe(true);
    expect(model.transmitPassingArrangement()?.fromSelf).toBe(true);
    expect(model.transmitLockOrPortHail()?.fromSelf).toBe(true);
    expect(model.requestWeatherBroadcast()?.channel).toBe('WX');

    const countBeforePortal = model.update({
      lake: 'superior',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 15 }),
      player: makePlayer({ east: 50000, north: 50000, sog: 5.0 }),
      arpa: NO_ARPA,
      geo,
      realDt: 0.1,
      tabVisible: true,
    }).messages.length;
    expect(countBeforePortal).toBeGreaterThanOrEqual(8);

    // Seamless transition preserves log history and updates channel default
    model.onLakeTransition('soo');
    expect(model.getActiveChannel()).toBe(14);
    const afterPortal = model.update({
      lake: 'soo',
      vesselName: 'MV Paul R. Tregurtha',
      world: makeWorld({ simTime: 16 }),
      player: makePlayer({ east: 50000, north: 50000, sog: 0 }),
      arpa: NO_ARPA,
      geo: new Geo(LAKE_ORIGINS.soo),
      realDt: 0.1,
      tabVisible: true,
    });
    expect(afterPortal.messages.length).toBe(countBeforePortal);

    // Explicit reset clears log
    model.reset('superior');
    expect(model.getActiveChannel()).toBe(13);
    expect(
      model.update({
        lake: 'superior',
        vesselName: 'MV Paul R. Tregurtha',
        world: makeWorld({ simTime: 0 }),
        player: makePlayer({ east: 50000, north: 50000, sog: 0 }),
        arpa: NO_ARPA,
        geo,
        realDt: 0.1,
        tabVisible: true,
      }).messages,
    ).toHaveLength(0);
  });
});
