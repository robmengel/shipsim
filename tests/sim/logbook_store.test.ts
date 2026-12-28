import { describe, expect, it } from 'vitest';
import {
  LOGBOOK_BACKUP_PREFIX,
  LOGBOOK_STORAGE_KEY,
  MAX_LEDGER_ENTRIES,
  createEmptyCaptainsLog,
  createEmptyVesselStats,
  mergeCaptainsLogs,
  type CaptainsLog,
} from '@shipsim/sim-core';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { LogbookStore } from '../../packages/client/src/app/LogbookStore';
import { LogTracker } from '../../packages/client/src/app/LogTracker';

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
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeSnapshot(overrides: {
  east?: number;
  north?: number;
  sog?: number;
  hsM?: number;
  windKn?: number;
  timeScale?: number;
  paused?: boolean;
  isGrounded?: boolean;
  isSunk?: boolean;
  locks?: WorldSnapshot['locks'];
} = {}): { world: WorldSnapshot; player: VesselSnapshot } {
  const player: VesselSnapshot = {
    id: 'player',
    defId: 'wilfred-sykes',
    lengthM: 207,
    beamM: 21.3,
    east: overrides.east ?? 0,
    north: overrides.north ?? 0,
    lat: 42.35,
    lon: -82.93,
    heading: 0,
    u: overrides.sog ?? 5,
    v: 0,
    r: 0,
    sog: overrides.sog ?? 5,
    cog: 0,
    heave: 0,
    surfaceY: 0,
    pitch: 0,
    roll: 0,
    draft: 7.47,
    depth: 12,
    ukc: 6.5,
    squat: 0.1,
    damage: {
      hullIntegrity: 100,
      floodFraction: 0,
      girderStress: 0.42,
      girderHogging: false,
      structuralFatigue: 0,
      isGrounded: overrides.isGrounded ?? false,
      isBroken: false,
      isSunk: overrides.isSunk ?? false,
    },
    rpm: [90],
    rudder: [0],
    thruster: 0,
    input: { throttle: 0.7, rudder: 0, thruster: 0 },
  };
  const world: WorldSnapshot = {
    simTime: 100,
    timeScale: overrides.timeScale ?? 1,
    paused: overrides.paused ?? false,
    weatherId: 'moderate',
    hsM: overrides.hsM ?? 0.5,
    windKn: overrides.windKn ?? 15,
    windFromDeg: 225,
    waterLevelM: 0,
    loadId: 'loaded',
    vessels: [player],
    couplings: [],
    ...(overrides.locks ? { locks: overrides.locks } : {}),
  };
  return { world, player };
}

describe('Milestone 4: Persistent Captain Log & Tracker', () => {
  it('performs idempotent CRDT max-register merge for same profileId', () => {
    const a = createEmptyCaptainsLog('prof-1', 'CaptRob', 1000);
    a.revision = 5;
    a.stats.nmSolo = 42.5;
    a.stats.cleanLockages.soo = 2;
    a.vessels['wilfred-sykes'] = {
      ...createEmptyVesselStats('wilfred-sykes'),
      nmSailed: 42.5,
      helmHours: 3.1,
      bestTouchKn: 0.22,
    };

    const b: CaptainsLog = JSON.parse(JSON.stringify(a));
    b.revision = 7;
    b.stats.nmSolo = 48.0;
    b.stats.bestBerthTouchKn = 0.14;

    const merged = mergeCaptainsLogs(a, b, { additiveCrossProfile: false, nowMs: 2000 });
    expect(merged.stats.nmSolo).toBe(48.0);
    expect(merged.stats.cleanLockages.soo).toBe(2);
    expect(merged.stats.bestBerthTouchKn).toBe(0.14);

    // Re-merging identical snapshot must stay idempotent without inflating revision or counters.
    const repeat = mergeCaptainsLogs(merged, merged, { additiveCrossProfile: false, nowMs: 3000 });
    expect(repeat.stats.nmSolo).toBe(48.0);
    expect(repeat.revision).toBe(merged.revision);
  });

  it('merges distinct profiles additively while deduplicating & capping ledger at 100 entries', () => {
    const local = createEmptyCaptainsLog('prof-a', 'Rob', 1000);
    local.stats.nmSolo = 30;
    local.stats.contractsCompleted = 2;
    for (let i = 0; i < 70; i++) {
      local.ledger.push({
        id: `entry-${i}`,
        recordedAtMs: 1000 + i,
        mode: 'solo',
        kind: 'cargo_unloaded',
        lake: 'superior',
        vesselChoiceId: 'wilfred-sykes',
        summary: `Entry ${i}`,
      });
    }

    const remote = createEmptyCaptainsLog('prof-b', 'Rob2', 2000);
    remote.stats.nmSolo = 25;
    remote.stats.contractsCompleted = 3;
    for (let i = 50; i < 120; i++) {
      remote.ledger.push({
        id: `entry-${i}`,
        recordedAtMs: 1000 + i,
        mode: 'online',
        kind: 'cargo_unloaded',
        lake: 'erie',
        vesselChoiceId: 'paul-r-tregurtha',
        summary: `Entry ${i}`,
      });
    }

    const merged = mergeCaptainsLogs(local, remote, { additiveCrossProfile: true, nowMs: 5000 });
    expect(merged.stats.nmSolo).toBe(55);
    expect(merged.stats.contractsCompleted).toBe(5);
    expect(merged.ledger.length).toBe(MAX_LEDGER_ENTRIES);
    expect(merged.ledger[0]!.id).toBe('entry-119');
  });

  it('backs up corrupt storage JSON and supports export/import round-trip', () => {
    const storage = createMemoryStorage();
    storage.setItem(LOGBOOK_STORAGE_KEY, '{corrupt json!!!');

    const store = new LogbookStore(storage, 'CaptTest');
    expect(store.getLog().version).toBe(1);
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)!);
    expect(keys.some((k) => k.startsWith(LOGBOOK_BACKUP_PREFIX))).toBe(true);

    store.mutate((d) => {
      d.stats.nmOnline = 19.4;
      d.stats.contractsCompleted = 4;
    }, true);
    const exported = store.exportCaptainsLogJson();

    const store2 = new LogbookStore(createMemoryStorage(), 'CaptTest');
    const res = store2.importCaptainsLogJson(exported, 'replace');
    expect(res.ok).toBe(true);
    expect(store2.getLog().stats.nmOnline).toBeCloseTo(19.4, 3);
    expect(store2.getLog().stats.contractsCompleted).toBe(4);
  });

  it('enforces teleport guard, clean lockage FSM, 180s storm latch, and challenge isolation', () => {
    const store = new LogbookStore(createMemoryStorage(), 'CaptTracker');
    const tracker = new LogTracker(store);

    // 1. Seed initial anchor & sail 185.2 m (0.10 nm), then teleport 500 m (must be ignored)
    const s0 = makeSnapshot({ east: 0, north: 0, sog: 5 });
    tracker.sampleWorld({
      world: s0.world,
      playerSnap: s0.player,
      couplings: [],
      dtRealS: 1.0,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'stclair',
      isChallengeActive: false,
      nowMs: 1000,
    });
    const s1 = makeSnapshot({ east: 185.2, north: 0, sog: 5 });
    tracker.sampleWorld({
      world: s1.world,
      playerSnap: s1.player,
      couplings: [],
      dtRealS: 1.0,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'stclair',
      isChallengeActive: false,
      nowMs: 2000,
    });
    expect(store.getLog().stats.nmSolo).toBeCloseTo(0.1, 3);

    const sTeleport = makeSnapshot({ east: 700, north: 0, sog: 5 });
    tracker.sampleWorld({
      world: sTeleport.world,
      playerSnap: sTeleport.player,
      couplings: [],
      dtRealS: 1.0,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'stclair',
      isChallengeActive: false,
      nowMs: 3000,
    });
    expect(store.getLog().stats.nmSolo).toBeCloseTo(0.1, 3);

    // Challenge active must NOT mutate career nm
    const sChal = makeSnapshot({ east: 800, north: 0, sog: 5 });
    tracker.sampleWorld({
      world: sChal.world,
      playerSnap: sChal.player,
      couplings: [],
      dtRealS: 1.0,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'stclair',
      isChallengeActive: true,
      nowMs: 4000,
    });
    expect(store.getLog().stats.nmSolo).toBeCloseTo(0.1, 3);

    // 2. Clean lockage FSM through Poe Lock
    const makeLockState = (inside: boolean, phase: 'transferring' | 'ready_exit', distM: number, wallContact = false): WorldSnapshot['locks'] => ({
      complexId: 'soo',
      title: 'Soo Locks',
      irlNote: '',
      originEast: 0,
      originNorth: 0,
      originHeadingDeg: 95,
      westPoolM: 6.4,
      eastPoolM: 0,
      upperPoolM: 6.4,
      lowerPoolM: 0,
      posDirLabel: 'Downbound',
      negDirLabel: 'Upbound',
      hudRevealDistM: 1500,
      transferDurationS: 120,
      activeLockId: 'poe',
      locks: [
        {
          id: 'poe',
          name: 'Poe Lock',
          lengthM: 365.8,
          widthM: 33.5,
          sillDepthM: 9.75,
          tCenterM: 0,
          stopMarginM: 15,
          phase,
          direction: 'downbound',
          waterElevationM: 3.2,
          westGateOpen: 0,
          eastGateOpen: phase === 'ready_exit' ? 1 : 0,
          westSignal: 'red',
          eastSignal: phase === 'ready_exit' ? 'green' : 'red',
          progress: 0.5,
          remainingS: 10,
          moored: phase === 'transferring',
        },
      ],
      clearance: {
        lockId: 'poe',
        fits: true,
        sCenterM: 0,
        tOffsetM: 0,
        portClearanceM: 2,
        stbdClearanceM: 2,
        fwdStopMarginM: 20,
        aftStopMarginM: 20,
        insideChamber: inside,
        insideStopBox: inside,
        canMoor: false,
        canCastOff: false,
        approachSpeedMs: 0.2,
        wallContact,
        gateStrike: false,
        distToLockM: distM,
      },
      mooringLines: [],
    });

    const lEnter = makeSnapshot({ locks: makeLockState(true, 'transferring', 10, false) });
    tracker.sampleWorld({
      world: lEnter.world,
      playerSnap: lEnter.player,
      couplings: [],
      dtRealS: 0.5,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'soo',
      isChallengeActive: false,
    });
    const lExit = makeSnapshot({ locks: makeLockState(false, 'ready_exit', 320, false) });
    tracker.sampleWorld({
      world: lExit.world,
      playerSnap: lExit.player,
      couplings: [],
      dtRealS: 0.5,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'soo',
      isChallengeActive: false,
    });
    expect(store.getLog().stats.cleanLockages.soo).toBe(1);

    // 3. 180s storm survival latch -> credits only when returning to calm water <= 1.25 m
    for (let t = 0; t < 190; t++) {
      const storm = makeSnapshot({ hsM: 4.5, windKn: 48, timeScale: 1 });
      tracker.sampleWorld({
        world: storm.world,
        playerSnap: storm.player,
        couplings: [],
        dtRealS: 1.0,
        isOnline: false,
        choiceId: 'wilfred-sykes',
        lake: 'superior',
        isChallengeActive: false,
      });
    }
    expect(store.getLog().stats.stormsSurvived).toBe(0);
    const haven = makeSnapshot({ hsM: 0.9, windKn: 14, timeScale: 1 });
    tracker.sampleWorld({
      world: haven.world,
      playerSnap: haven.player,
      couplings: [],
      dtRealS: 1.0,
      isOnline: false,
      choiceId: 'wilfred-sykes',
      lake: 'superior',
      isChallengeActive: false,
    });
    expect(store.getLog().stats.stormsSurvived).toBe(1);
    expect(store.getLog().stats.worstStormSurvived?.hsM).toBe(4.5);
  });
});
