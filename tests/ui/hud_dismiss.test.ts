import { describe, expect, it } from 'vitest';
import type {
  BerthClearanceSnapshot,
  CargoHoldSnapshot,
  LockChamberSnapshot,
  LockClearanceSnapshot,
} from '@shipsim/sim-core/shared/types';
import { formatDockingPill } from '../../packages/client/src/ui/DockingHud';
import { formatLockPill } from '../../packages/client/src/ui/LockHud';

function makeLockChamber(overrides: Partial<LockChamberSnapshot> = {}): LockChamberSnapshot {
  return {
    id: 'poe',
    name: 'Poe Lock',
    lengthM: 365.76,
    widthM: 33.53,
    sillDepthM: 9.75,
    tCenterM: 0,
    stopMarginM: 15,
    phase: 'idle',
    direction: 'downbound',
    waterElevationM: 0,
    westGateOpen: 0,
    eastGateOpen: 0,
    westSignal: 'red',
    eastSignal: 'red',
    progress: 0,
    remainingS: 0,
    moored: false,
    ...overrides,
  };
}

function makeLockClearance(overrides: Partial<LockClearanceSnapshot> = {}): LockClearanceSnapshot {
  return {
    lockId: 'poe',
    fits: true,
    sCenterM: 0,
    tOffsetM: 0,
    portClearanceM: 1.5,
    stbdClearanceM: 1.5,
    fwdStopMarginM: 10,
    aftStopMarginM: 10,
    insideChamber: false,
    insideStopBox: false,
    canMoor: false,
    canCastOff: false,
    approachSpeedMs: 0.5,
    wallContact: false,
    gateStrike: false,
    distToLockM: 640,
    ...overrides,
  };
}

function makeBerthClearance(overrides: Partial<BerthClearanceSnapshot> = {}): BerthClearanceSnapshot {
  return {
    berthId: 'ludington-badger-dock',
    berthName: 'SS Badger Carferry Dock',
    portName: 'Ludington',
    fits: true,
    foreQuayDistM: 12,
    aftQuayDistM: 14,
    sCenterM: 0,
    fwdMarginM: 8,
    aftMarginM: 8,
    lateralClosingMs: 0.05,
    surgeMs: 0.1,
    headingErrorRad: 0.03,
    insideBerthBox: false,
    canMoor: false,
    canCastOff: false,
    isMoored: false,
    maxLineLoadRatio: 0,
    lastTouchSpeedMs: 0,
    distToBerthM: 240,
    ...overrides,
  };
}

function makeCargo(overrides: Partial<CargoHoldSnapshot> = {}): CargoHoldSnapshot {
  return {
    eligible: true,
    vesselId: 'player',
    defId: 'edmund-fitzgerald',
    commodityId: 'taconite',
    fillFrac: 0.64,
    cargoTons: 12_800,
    capacityTons: 20_000,
    targetDraftFactor: 1,
    transferMode: 'idle',
    transferBerthId: null,
    transferRateTps: 250,
    ballastDraftM: 4.5,
    currentDraftM: 6.2,
    targetDraftM: 7.4,
    ukcM: 1.8,
    availableLoads: ['taconite'],
    availableUnloads: [],
    ...overrides,
  };
}

describe('formatLockPill', () => {
  it('shows standby distance in meters and kilometers', () => {
    expect(formatLockPill(makeLockChamber(), makeLockClearance({ distToLockM: 640 }))).toEqual({
      text: 'POE · 640m',
      tone: 'idle',
    });
    expect(formatLockPill(makeLockChamber(), makeLockClearance({ distToLockM: 1520 }))).toEqual({
      text: 'POE · 1.5km',
      tone: 'idle',
    });
    expect(formatLockPill(makeLockChamber(), makeLockClearance({ distToLockM: 12_000 }))).toEqual({
      text: 'LOCK · POE',
      tone: 'idle',
    });
  });

  it('abbreviates Welland twin chamber names', () => {
    expect(
      formatLockPill(
        makeLockChamber({ id: 'welland-4e', name: 'Flight Lock 4E (Downbound)', phase: 'ready_enter' }),
        makeLockClearance({ lockId: 'welland-4e' }),
      ),
    ).toEqual({
      text: 'LOCK 4E · ENTER',
      tone: 'ok',
    });
  });

  it('formats actionable ready states', () => {
    expect(
      formatLockPill(
        makeLockChamber({ phase: 'ready_enter' }),
        makeLockClearance({ canMoor: true, insideStopBox: true }),
      ),
    ).toEqual({
      text: 'POE · TIE LINES',
      tone: 'ready',
    });

    expect(
      formatLockPill(
        makeLockChamber({ phase: 'ready_exit', moored: true }),
        makeLockClearance({ canCastOff: true }),
      ),
    ).toEqual({
      text: 'POE · CAST OFF',
      tone: 'ready',
    });
  });

  it('formats timed transfer/equalizing and slow-to-tie warning states', () => {
    expect(
      formatLockPill(
        makeLockChamber({ phase: 'equalizing_entry', remainingS: 18.2 }),
        makeLockClearance(),
      ),
    ).toEqual({
      text: 'POE · 19s',
      tone: 'warn',
    });

    expect(
      formatLockPill(
        makeLockChamber({ phase: 'transferring', moored: true, remainingS: 12.1 }),
        makeLockClearance(),
      ),
    ).toEqual({
      text: 'POE · 13s',
      tone: 'warn',
    });

    expect(
      formatLockPill(
        makeLockChamber({ phase: 'ready_enter' }),
        makeLockClearance({ insideStopBox: true, canMoor: false }),
      ),
    ).toEqual({
      text: 'POE · SLOW TO TIE',
      tone: 'warn',
    });
  });

  it('prioritizes gate strike and vessel-too-large faults', () => {
    expect(
      formatLockPill(
        makeLockChamber({ phase: 'ready_enter' }),
        makeLockClearance({ gateStrike: true, canMoor: true }),
      ),
    ).toEqual({
      text: 'POE · GATE STRIKE',
      tone: 'bad',
    });

    expect(
      formatLockPill(
        makeLockChamber({ id: 'macarthur', name: 'MacArthur Lock' }),
        makeLockClearance({ lockId: 'macarthur', fits: false }),
      ),
    ).toEqual({
      text: 'MAC · TOO LARGE',
      tone: 'bad',
    });
  });
});

describe('formatDockingPill', () => {
  it('shows approach distance, alignment warning, and moor-ready state', () => {
    expect(formatDockingPill(makeBerthClearance({ distToBerthM: 240.4 }))).toEqual({
      text: 'DOCK · 240m',
      tone: 'idle',
    });
    expect(formatDockingPill(makeBerthClearance({ insideBerthBox: true }))).toEqual({
      text: 'BERTH · ALIGN',
      tone: 'warn',
    });
    expect(formatDockingPill(makeBerthClearance({ insideBerthBox: true, canMoor: true }))).toEqual({
      text: 'MOOR READY',
      tone: 'ready',
    });
  });

  it('shows moored, cast-off, and cargo transfer progress', () => {
    expect(formatDockingPill(makeBerthClearance({ isMoored: true, canCastOff: true }))).toEqual({
      text: 'MOORED · CAST OFF',
      tone: 'ready',
    });
    expect(
      formatDockingPill(
        makeBerthClearance({ isMoored: true, canCastOff: true }),
        makeCargo({ transferMode: 'loading', fillFrac: 0.64 }),
      ),
    ).toEqual({
      text: 'LOAD · 64%',
      tone: 'ok',
    });
    expect(
      formatDockingPill(
        makeBerthClearance({ isMoored: true, canCastOff: true }),
        makeCargo({ transferMode: 'loading', fillFrac: 0.64, pausedReason: 'UKC LOW' }),
      ),
    ).toEqual({
      text: 'LOAD · 64%',
      tone: 'warn',
    });
    expect(
      formatDockingPill(
        makeBerthClearance({ isMoored: true, canCastOff: true }),
        makeCargo({ transferMode: 'unloading', fillFrac: 0.25 }),
      ),
    ).toEqual({
      text: 'UNLOAD · 25%',
      tone: 'ok',
    });
  });

  it('shows high line load, occupied, and too-long faults', () => {
    expect(formatDockingPill(makeBerthClearance({ isMoored: true, maxLineLoadRatio: 0.92 }))).toEqual({
      text: 'MOORED · LINE 92%',
      tone: 'bad',
    });
    expect(formatDockingPill(makeBerthClearance({ occupiedByName: 'Alice' }))).toEqual({
      text: 'BERTH · OCCUPIED',
      tone: 'bad',
    });
    expect(formatDockingPill(makeBerthClearance({ fits: false }))).toEqual({
      text: 'BERTH · TOO LONG',
      tone: 'bad',
    });
  });
});
