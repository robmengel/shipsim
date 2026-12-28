// Little-Endian binary wire codec for client <-> server / worker communication.
// Pure ES2022 DataView operations (zero DOM/Node dependencies).

import type {
  ControlInput,
  CouplingSnapshot,
  CouplingStatus,
  CouplingType,
  LoadConditionId,
  LockDirection,
  LockId,
  LockPhase,
  LockSignal,
  TorpedoExplosionSnapshot,
  TorpedoSnapshot,
  TorpedoStatusSnapshot,
  TorpedoTubeEnd,
  VesselSnapshot,
} from '../shared/types';
import { packCargoWireBytes } from '../sim/cargo/Commodities';
import { clamp, wrap2Pi } from '../sim/core/math';
import {
  FOG_VISIBILITY_IDS,
  TIME_OF_DAY_IDS,
  type FogVisibilityId,
  type TimeOfDayId,
} from '../sim/environment/Environment';
import type { WeatherId } from '../sim/environment/Weather';
import type { LakeId } from '../sim/world/Geo';
import type { CommodityId } from '../sim/world/Ports';

export const OP_CONTROL_INTENT = 0x01;
export const OP_COMMAND = 0x02;
export const OP_CLOCK_PING = 0x03;
export const OP_LOCAL_SNAPSHOT = 0x10;
export const OP_AIS_DIGEST = 0x11;
export const OP_CATALOG_DELTA = 0x12;
export const OP_ENV_LOCK_STATE = 0x13;
export const OP_CLOCK_PONG = 0x14;
export const OP_HARBOR_STATE = 0x15;
export const OP_TORPEDO_STATE = 0x16;

export const LAKE_IDS: readonly LakeId[] = ['stclair', 'soo', 'erie', 'huron', 'michigan', 'superior', 'ontario', 'welland'];
export const WIRE_LOAD_IDS: readonly LoadConditionId[] = ['ballast', 'half', 'loaded', 'heavy'];
export const WIRE_WEATHER_IDS: readonly WeatherId[] = ['auto', 'calm', 'moderate', 'rough', 'gale', 'storm'];
export const WIRE_LOCK_IDS: readonly LockId[] = [
  'poe',
  'macarthur',
  'chicago',
  'welland-1',
  'welland-2',
  'welland-3',
  'welland-4w',
  'welland-4e',
  'welland-5w',
  'welland-5e',
  'welland-6w',
  'welland-6e',
  'welland-7',
  'welland-8',
];
export const WIRE_LOCK_ACTIONS = ['request', 'toggleMoor', 'select'] as const;
export type WireLockAction = (typeof WIRE_LOCK_ACTIONS)[number];
export const WIRE_BERTH_ACTIONS = ['toggleMoor', 'select'] as const;
export type WireBerthAction = (typeof WIRE_BERTH_ACTIONS)[number];
export const WIRE_CARGO_ACTIONS = ['startLoad', 'startUnload', 'stop'] as const;
export type WireCargoAction = (typeof WIRE_CARGO_ACTIONS)[number];
export const WIRE_COMMODITY_IDS: readonly CommodityId[] = ['taconite', 'coal', 'grain', 'limestone', 'salt'];
export const WIRE_LOCK_PHASES: readonly LockPhase[] = [
  'idle',
  'equalizing_entry',
  'opening_entry',
  'ready_enter',
  'closing_entry',
  'transferring',
  'opening_exit',
  'ready_exit',
];
export const WIRE_LOCK_SIGNALS: readonly LockSignal[] = ['red', 'amber', 'green'];
export const FLAG_HORN_ACTIVE = 0x04;
export const FLAG_SEARCHLIGHT_ON = 0x08;
export const FLAG_SUBMERGE = 0x10;
export const STATE_HORN_ACTIVE = 0x40;
export const STATE_SEARCHLIGHT_ON = 0x80;

const COUPLING_TYPES: readonly CouplingType[] = ['itb', 'atb', 'hawser'];
const COUPLING_STATUSES: readonly CouplingStatus[] = ['coupled', 'warning', 'disconnected', 'parted'];

const TWO_PI = Math.PI * 2;

export interface ControlIntentFrame {
  flags: number;
  seq: number;
  clientTimeMs: number;
  input: ControlInput;
}

export interface VesselLocalRecord {
  netId: number;
  east: number;
  north: number;
  heading: number;
  u: number;
  v: number;
  r: number;
  heave: number;
  surfaceY: number;
  pitch: number;
  roll: number;
  rpm0: number;
  rpm1: number;
  rudder0: number;
  thruster: number;
  cmdThrottle: number;
  cmdRudderNorm: number;
  stateFlags: number;
  hullIntegrity: number;
  floodFraction: number;
  girderStress: number;
  /** Quantized cargo hold fill fraction (0..255). */
  cargoFillQ?: number;
  /** Packed cargo flags: bits 0..2 commodityIdx, bits 3..4 mode, bits 5..7 draft tier. */
  cargoFlags?: number;
  /** Pilothouse searchlight aim relative to vessel heading (rad). */
  searchlightYawRad?: number;
  searchlightPitchRad?: number;
}

export interface CouplingWireRecord {
  tugNetId: number;
  bargeNetId: number;
  type: CouplingType;
  status: CouplingStatus;
  loadRatio: number;
  relPitchRad: number;
  fatigue: number;
}

export interface LocalSnapshotFrame {
  lake: LakeId;
  serverTick: number;
  simTimeMs: number;
  lastAckSeq: number;
  localHsM: number;
  vessels: VesselLocalRecord[];
  couplings: CouplingWireRecord[];
}

export interface AisWireRecord {
  netId: number;
  east: number;
  north: number;
  cog: number;
  sog: number;
  navFlags: number;
}

export interface AisDigestFrame {
  serverTick: number;
  vessels: AisWireRecord[];
}

export type ClientCommand =
  | { kind: 'setLoadCondition'; loadId: LoadConditionId }
  | { kind: 'lockAction'; action: WireLockAction; lockId?: LockId }
  | { kind: 'toggleCoupling' }
  | { kind: 'setSearchlightAim'; yawRad: number; pitchRad: number }
  | { kind: 'berthAction'; action: WireBerthAction; berthIdx?: number }
  | { kind: 'cargoAction'; action: WireCargoAction; commodityId?: CommodityId }
  | { kind: 'fireTorpedo'; tubeEnd: TorpedoTubeEnd; gyroOffsetRad?: number };

export interface HarborOccupiedWireRecord {
  berthIdx: number;
  lineLoadRatio: number;
  mooredNetId: number;
  touchSpeedMs: number;
}

export interface HarborStateFrame {
  lake: LakeId;
  serverTick: number;
  viewerBerthIdx?: number;
  occupied: HarborOccupiedWireRecord[];
}

export interface CatalogEntryWireRecord {
  netId: number;
  vesselId: string;
  ownerActorId: string;
  ownerName?: string;
  defId: string;
  lengthM: number;
  beamM: number;
  draftM: number;
  loadId: LoadConditionId;
  isNpc: boolean;
  coupling?: CouplingType;
  mateNetId?: number;
}

export interface CatalogDeltaFrame {
  serverTick: number;
  isBaseline: boolean;
  upserts: CatalogEntryWireRecord[];
  removedNetIds: number[];
}

export interface EnvLockChamberWireRecord {
  id: LockId;
  phase: LockPhase;
  direction: LockDirection;
  waterElevationM: number;
  westGateOpen: number;
  eastGateOpen: number;
  westSignal: LockSignal;
  eastSignal: LockSignal;
  progress: number;
  remainingS: number;
  moored: boolean;
  ownerNetId?: number;
  mooredNetId?: number;
}

export interface EnvLockStateFrame {
  lake: LakeId;
  weatherId: WeatherId;
  waveSeed: number;
  simTimeMs: number;
  waterLevelM: number;
  timeScale?: number;
  activeLockId?: LockId;
  serverTick: number;
  chambers: EnvLockChamberWireRecord[];
  timeOfDayId?: TimeOfDayId;
  fogId?: FogVisibilityId;
  solarHour?: number;
  atmosphereLocked?: boolean;
}

function encodeUtf8(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        i++;
      }
    }
    const charLen = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes.length + charLen > 255) break;
    if (charLen === 1) {
      bytes.push(code);
    } else if (charLen === 2) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (charLen === 3) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

function decodeUtf8(bytes: Uint8Array, offset: number, length: number): string {
  const end = offset + length;
  let out = '';
  let i = offset;
  while (i < end) {
    const b0 = bytes[i++]!;
    if ((b0 & 0x80) === 0) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < end) {
      const b1 = bytes[i++]! & 0x3f;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | b1);
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < end) {
      const b1 = bytes[i++]! & 0x3f;
      const b2 = bytes[i++]! & 0x3f;
      out += String.fromCharCode(((b0 & 0x0f) << 12) | (b1 << 6) | b2);
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < end) {
      const b1 = bytes[i++]! & 0x3f;
      const b2 = bytes[i++]! & 0x3f;
      const b3 = bytes[i++]! & 0x3f;
      const cp = (((b0 & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

export function encodeControlIntent(
  seq: number,
  clientTimeMs: number,
  input: ControlInput,
  flags = 0,
): ArrayBuffer {
  const buf = new ArrayBuffer(12);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_CONTROL_INTENT);
  dv.setUint8(1, flags & 0xff);
  dv.setUint16(2, seq & 0xffff, true);
  dv.setUint32(4, clientTimeMs >>> 0, true);
  dv.setInt8(8, Math.round(clamp(input.throttle, -1, 1) * 100));
  dv.setInt16(9, clamp(Math.round(input.rudder * 10_000), -32767, 32767), true);
  dv.setInt8(11, Math.round(clamp(input.thruster, -1, 1) * 100));
  return buf;
}

export function decodeControlIntent(buf: ArrayBuffer): ControlIntentFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 12 || dv.getUint8(0) !== OP_CONTROL_INTENT) {
    throw new Error(`Invalid C2S_CONTROL_INTENT frame (len=${dv.byteLength})`);
  }
  return {
    flags: dv.getUint8(1),
    seq: dv.getUint16(2, true),
    clientTimeMs: dv.getUint32(4, true),
    input: {
      throttle: dv.getInt8(8) / 100,
      rudder: dv.getInt16(9, true) / 10_000,
      thruster: dv.getInt8(11) / 100,
    },
  };
}

export function encodeCommand(cmd: ClientCommand): ArrayBuffer {
  const buf = new ArrayBuffer(4);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_COMMAND);
  if (cmd.kind === 'setLoadCondition') {
    const loadIdx = WIRE_LOAD_IDS.indexOf(cmd.loadId);
    dv.setUint8(1, 0);
    dv.setUint8(2, loadIdx >= 0 ? loadIdx : 2);
    dv.setUint8(3, 0);
  } else if (cmd.kind === 'lockAction') {
    const actionIdx = WIRE_LOCK_ACTIONS.indexOf(cmd.action);
    const lockByte = cmd.lockId ? WIRE_LOCK_IDS.indexOf(cmd.lockId) + 1 : 0;
    dv.setUint8(1, 1);
    dv.setUint8(2, actionIdx >= 0 ? actionIdx : 0);
    dv.setUint8(3, lockByte >= 0 ? lockByte : 0);
  } else if (cmd.kind === 'berthAction') {
    const actionIdx = WIRE_BERTH_ACTIONS.indexOf(cmd.action);
    dv.setUint8(1, 4);
    dv.setUint8(2, actionIdx >= 0 ? actionIdx : 0);
    dv.setUint8(3, cmd.berthIdx !== undefined ? cmd.berthIdx & 0xff : 255);
  } else if (cmd.kind === 'cargoAction') {
    const actionIdx = WIRE_CARGO_ACTIONS.indexOf(cmd.action);
    const commByte = cmd.commodityId ? WIRE_COMMODITY_IDS.indexOf(cmd.commodityId) + 1 : 0;
    dv.setUint8(1, 5);
    dv.setUint8(2, actionIdx >= 0 ? actionIdx : 2);
    dv.setUint8(3, commByte > 0 ? commByte : 0);
  } else if (cmd.kind === 'setSearchlightAim') {
    dv.setUint8(1, 3);
    dv.setInt8(2, Math.round(clamp(cmd.yawRad / Math.PI, -1, 1) * 127));
    dv.setInt8(3, Math.round(clamp(cmd.pitchRad / 0.8, -1, 1) * 127));
  } else if (cmd.kind === 'fireTorpedo') {
    dv.setUint8(1, 6);
    dv.setUint8(2, cmd.tubeEnd === 'stern' ? 1 : 0);
    const maxGyro = Math.PI / 4;
    dv.setInt8(3, Math.round(clamp((cmd.gyroOffsetRad ?? 0) / maxGyro, -1, 1) * 127));
  } else {
    dv.setUint8(1, 2);
    dv.setUint8(2, 0);
    dv.setUint8(3, 0);
  }
  return buf;
}

export function decodeCommand(buf: ArrayBuffer): ClientCommand {
  const dv = new DataView(buf);
  if (dv.byteLength < 4 || dv.getUint8(0) !== OP_COMMAND) {
    throw new Error(`Invalid C2S_COMMAND frame (len=${dv.byteLength})`);
  }
  const kindCode = dv.getUint8(1);
  const arg0 = dv.getUint8(2);
  const arg1 = dv.getUint8(3);
  if (kindCode === 0) {
    const loadId = WIRE_LOAD_IDS[arg0];
    if (!loadId) throw new Error(`Invalid C2S_COMMAND loadId code: ${arg0}`);
    return { kind: 'setLoadCondition', loadId };
  }
  if (kindCode === 1) {
    const action = WIRE_LOCK_ACTIONS[arg0];
    if (!action) throw new Error(`Invalid C2S_COMMAND lockAction code: ${arg0}`);
    if (arg1 === 0) {
      if (action === 'select') {
        throw new Error('Invalid C2S_COMMAND: lockAction select requires lockId');
      }
      return { kind: 'lockAction', action };
    }
    const lockId = WIRE_LOCK_IDS[arg1 - 1];
    if (!lockId) throw new Error(`Invalid C2S_COMMAND lockId code: ${arg1}`);
    return { kind: 'lockAction', action, lockId };
  }
  if (kindCode === 2) {
    return { kind: 'toggleCoupling' };
  }
  if (kindCode === 3) {
    return {
      kind: 'setSearchlightAim',
      yawRad: (dv.getInt8(2) / 127) * Math.PI,
      pitchRad: (dv.getInt8(3) / 127) * 0.8,
    };
  }
  if (kindCode === 4) {
    const action = WIRE_BERTH_ACTIONS[arg0];
    if (!action) throw new Error(`Invalid C2S_COMMAND berthAction code: ${arg0}`);
    return {
      kind: 'berthAction',
      action,
      ...(arg1 !== 255 ? { berthIdx: arg1 } : {}),
    };
  }
  if (kindCode === 5) {
    const action = WIRE_CARGO_ACTIONS[arg0];
    if (!action) throw new Error(`Invalid C2S_COMMAND cargoAction code: ${arg0}`);
    if (arg1 === 0) {
      return { kind: 'cargoAction', action };
    }
    const commodityId = WIRE_COMMODITY_IDS[arg1 - 1];
    if (!commodityId) throw new Error(`Invalid C2S_COMMAND commodityId code: ${arg1}`);
    return { kind: 'cargoAction', action, commodityId };
  }
  if (kindCode === 6) {
    const tubeEnd: TorpedoTubeEnd = arg0 === 1 ? 'stern' : 'bow';
    const gyroOffsetRad = (dv.getInt8(3) / 127) * (Math.PI / 4);
    return { kind: 'fireTorpedo', tubeEnd, gyroOffsetRad };
  }
  throw new Error(`Invalid C2S_COMMAND kind code: ${kindCode}`);
}

export function encodeClockPing(clientSendMs: number): ArrayBuffer {
  const buf = new ArrayBuffer(9);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_CLOCK_PING);
  dv.setFloat64(1, clientSendMs, true);
  return buf;
}

export function decodeClockPing(buf: ArrayBuffer): number {
  const dv = new DataView(buf);
  if (dv.byteLength < 9 || dv.getUint8(0) !== OP_CLOCK_PING) {
    throw new Error('Invalid C2S_CLOCK_PING frame');
  }
  return dv.getFloat64(1, true);
}

export function encodeClockPong(clientSendMs: number, serverSimTimeS: number, serverTick: number): ArrayBuffer {
  const buf = new ArrayBuffer(21);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_CLOCK_PONG);
  dv.setFloat64(1, clientSendMs, true);
  dv.setFloat64(9, serverSimTimeS, true);
  dv.setUint32(17, serverTick >>> 0, true);
  return buf;
}

export function decodeClockPong(buf: ArrayBuffer): {
  clientSendMs: number;
  serverSimTimeS: number;
  serverTick: number;
} {
  const dv = new DataView(buf);
  if (dv.byteLength < 21 || dv.getUint8(0) !== OP_CLOCK_PONG) {
    throw new Error('Invalid S2C_CLOCK_PONG frame');
  }
  return {
    clientSendMs: dv.getFloat64(1, true),
    serverSimTimeS: dv.getFloat64(9, true),
    serverTick: dv.getUint32(17, true),
  };
}

export function encodeLocalSnapshot(frame: LocalSnapshotFrame): ArrayBuffer {
  const vCount = Math.min(frame.vessels.length, 255);
  const cCount = Math.min(frame.couplings.length, 255);
  const buf = new ArrayBuffer(18 + vCount * 42 + cCount * 10);
  const dv = new DataView(buf);

  const lakeIdx = Math.max(0, LAKE_IDS.indexOf(frame.lake));
  dv.setUint8(0, OP_LOCAL_SNAPSHOT);
  dv.setUint8(1, lakeIdx);
  dv.setUint32(2, frame.serverTick >>> 0, true);
  dv.setUint32(6, frame.simTimeMs >>> 0, true);
  dv.setUint16(10, frame.lastAckSeq & 0xffff, true);
  dv.setUint16(12, clamp(Math.round(frame.localHsM * 1000), 0, 65535), true);
  dv.setUint8(14, vCount);
  dv.setUint8(15, cCount);
  dv.setUint16(16, 0, true);

  const elevScale = frame.lake === 'welland' ? 250 : 1000;
  let off = 18;
  for (let i = 0; i < vCount; i++) {
    const v = frame.vessels[i]!;
    dv.setUint16(off, v.netId & 0xffff, true);
    dv.setInt32(off + 2, Math.round(v.east * 100), true);
    dv.setInt32(off + 6, Math.round(v.north * 100), true);
    dv.setUint16(off + 10, Math.round((wrap2Pi(v.heading) / TWO_PI) * 65535) & 0xffff, true);
    dv.setInt16(off + 12, clamp(Math.round(v.u * 100), -32767, 32767), true);
    dv.setInt16(off + 14, clamp(Math.round(v.v * 100), -32767, 32767), true);
    dv.setInt16(off + 16, clamp(Math.round(v.r * 10_000), -32767, 32767), true);
    dv.setInt16(off + 18, clamp(Math.round(v.heave * 1000), -32767, 32767), true);
    dv.setInt16(off + 20, clamp(Math.round(v.surfaceY * elevScale), -32767, 32767), true);
    dv.setInt16(off + 22, clamp(Math.round(v.pitch * 10_000), -32767, 32767), true);
    dv.setInt16(off + 24, clamp(Math.round(v.roll * 10_000), -32767, 32767), true);
    dv.setInt16(off + 26, clamp(Math.round(v.rpm0), -32767, 32767), true);
    dv.setInt16(off + 28, clamp(Math.round(v.rpm1), -32767, 32767), true);
    dv.setInt16(off + 30, clamp(Math.round(v.rudder0 * 10_000), -32767, 32767), true);
    dv.setInt8(off + 32, Math.round(clamp(v.thruster, -1, 1) * 100));
    dv.setInt8(off + 33, Math.round(clamp(v.cmdThrottle, -1, 1) * 100));
    dv.setInt8(off + 34, Math.round(clamp(v.cmdRudderNorm, -1, 1) * 127));
    dv.setUint8(off + 35, v.stateFlags & 0xff);
    dv.setUint8(off + 36, clamp(Math.round(v.hullIntegrity * 2), 0, 200));
    const floodNibble = clamp(Math.round(v.floodFraction * 15), 0, 15);
    const stressNibble = clamp(Math.round(v.girderStress * 10), 0, 15);
    dv.setUint8(off + 37, (floodNibble << 4) | stressNibble);
    dv.setInt8(off + 38, Math.round(clamp((v.searchlightYawRad ?? 0) / Math.PI, -1, 1) * 127));
    dv.setInt8(off + 39, Math.round(clamp((v.searchlightPitchRad ?? 0) / 0.8, -1, 1) * 127));
    dv.setUint8(off + 40, clamp(Math.round(v.cargoFillQ ?? 0), 0, 255));
    dv.setUint8(off + 41, (v.cargoFlags ?? 0) & 0xff);
    off += 42;
  }

  for (let i = 0; i < cCount; i++) {
    const c = frame.couplings[i]!;
    dv.setUint16(off, c.tugNetId & 0xffff, true);
    dv.setUint16(off + 2, c.bargeNetId & 0xffff, true);
    const typeBits = Math.max(0, COUPLING_TYPES.indexOf(c.type)) & 0x03;
    const statusBits = Math.max(0, COUPLING_STATUSES.indexOf(c.status)) & 0x03;
    dv.setUint8(off + 4, (statusBits << 2) | typeBits);
    dv.setUint8(off + 5, clamp(Math.round(c.loadRatio * 100), 0, 255));
    dv.setInt16(off + 6, clamp(Math.round(c.relPitchRad * 10_000), -32767, 32767), true);
    dv.setUint16(off + 8, clamp(Math.round(c.fatigue * 100), 0, 10000), true);
    off += 10;
  }

  return buf;
}

export function decodeLocalSnapshot(buf: ArrayBuffer): LocalSnapshotFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 18 || dv.getUint8(0) !== OP_LOCAL_SNAPSHOT) {
    throw new Error(`Invalid S2C_LOCAL_SNAPSHOT frame (len=${dv.byteLength})`);
  }
  const lake = LAKE_IDS[dv.getUint8(1)] ?? 'stclair';
  const serverTick = dv.getUint32(2, true);
  const simTimeMs = dv.getUint32(6, true);
  const lastAckSeq = dv.getUint16(10, true);
  const localHsM = dv.getUint16(12, true) / 1000;
  const vCount = dv.getUint8(14);
  const cCount = dv.getUint8(15);
  if (dv.byteLength < 18 + vCount * 42 + cCount * 10) {
    throw new Error(`Truncated S2C_LOCAL_SNAPSHOT frame (len=${dv.byteLength})`);
  }

  const elevScale = lake === 'welland' ? 250 : 1000;
  const vessels: VesselLocalRecord[] = new Array(vCount);
  let off = 18;
  for (let i = 0; i < vCount; i++) {
    const packed = dv.getUint8(off + 37);
    vessels[i] = {
      netId: dv.getUint16(off, true),
      east: dv.getInt32(off + 2, true) / 100,
      north: dv.getInt32(off + 6, true) / 100,
      heading: (dv.getUint16(off + 10, true) / 65535) * TWO_PI,
      u: dv.getInt16(off + 12, true) / 100,
      v: dv.getInt16(off + 14, true) / 100,
      r: dv.getInt16(off + 16, true) / 10_000,
      heave: dv.getInt16(off + 18, true) / 1000,
      surfaceY: dv.getInt16(off + 20, true) / elevScale,
      pitch: dv.getInt16(off + 22, true) / 10_000,
      roll: dv.getInt16(off + 24, true) / 10_000,
      rpm0: dv.getInt16(off + 26, true),
      rpm1: dv.getInt16(off + 28, true),
      rudder0: dv.getInt16(off + 30, true) / 10_000,
      thruster: dv.getInt8(off + 32) / 100,
      cmdThrottle: dv.getInt8(off + 33) / 100,
      cmdRudderNorm: clamp(dv.getInt8(off + 34) / 127, -1, 1),
      stateFlags: dv.getUint8(off + 35),
      hullIntegrity: dv.getUint8(off + 36) / 2,
      floodFraction: ((packed >> 4) & 0x0f) / 15,
      girderStress: (packed & 0x0f) / 10,
      searchlightYawRad: (dv.getInt8(off + 38) / 127) * Math.PI,
      searchlightPitchRad: (dv.getInt8(off + 39) / 127) * 0.8,
      cargoFillQ: dv.getUint8(off + 40),
      cargoFlags: dv.getUint8(off + 41),
    };
    off += 42;
  }

  const couplings: CouplingWireRecord[] = new Array(cCount);
  for (let i = 0; i < cCount; i++) {
    const flags = dv.getUint8(off + 4);
    couplings[i] = {
      tugNetId: dv.getUint16(off, true),
      bargeNetId: dv.getUint16(off + 2, true),
      type: COUPLING_TYPES[flags & 0x03] ?? 'hawser',
      status: COUPLING_STATUSES[(flags >> 2) & 0x03] ?? 'coupled',
      loadRatio: dv.getUint8(off + 5) / 100,
      relPitchRad: dv.getInt16(off + 6, true) / 10_000,
      fatigue: dv.getUint16(off + 8, true) / 100,
    };
    off += 10;
  }

  return { lake, serverTick, simTimeMs, lastAckSeq, localHsM, vessels, couplings };
}

export function encodeAisDigest(digest: AisDigestFrame): ArrayBuffer {
  const count = digest.vessels.length;
  const buf = new ArrayBuffer(8 + count * 16);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_AIS_DIGEST);
  dv.setUint8(1, 0);
  dv.setUint16(2, count & 0xffff, true);
  dv.setUint32(4, digest.serverTick >>> 0, true);

  let off = 8;
  for (let i = 0; i < count; i++) {
    const v = digest.vessels[i]!;
    dv.setUint16(off, v.netId & 0xffff, true);
    dv.setInt32(off + 2, Math.round(v.east * 10), true); // decimetres
    dv.setInt32(off + 6, Math.round(v.north * 10), true);
    dv.setUint16(off + 10, Math.round((wrap2Pi(v.cog) / TWO_PI) * 65535) & 0xffff, true);
    dv.setUint16(off + 12, clamp(Math.round(v.sog * 100), 0, 65535), true);
    dv.setUint16(off + 14, v.navFlags & 0xffff, true);
    off += 16;
  }
  return buf;
}

export function decodeAisDigest(buf: ArrayBuffer): AisDigestFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 8 || dv.getUint8(0) !== OP_AIS_DIGEST) {
    throw new Error('Invalid S2C_AIS_DIGEST frame');
  }
  const count = dv.getUint16(2, true);
  if (dv.byteLength < 8 + count * 16) {
    throw new Error(`Truncated S2C_AIS_DIGEST frame (len=${dv.byteLength})`);
  }
  const serverTick = dv.getUint32(4, true);
  const vessels: AisWireRecord[] = new Array(count);
  let off = 8;
  for (let i = 0; i < count; i++) {
    vessels[i] = {
      netId: dv.getUint16(off, true),
      east: dv.getInt32(off + 2, true) / 10,
      north: dv.getInt32(off + 6, true) / 10,
      cog: (dv.getUint16(off + 10, true) / 65535) * TWO_PI,
      sog: dv.getUint16(off + 12, true) / 100,
      navFlags: dv.getUint16(off + 14, true),
    };
    off += 16;
  }
  return { serverTick, vessels };
}

export function encodeCatalogDelta(frame: CatalogDeltaFrame): ArrayBuffer {
  const upserts = frame.upserts.slice(0, 65535);
  const removed = frame.removedNetIds.slice(0, 65535);
  const encodedStrings = upserts.map((u) => ({
    defBytes: encodeUtf8(u.defId),
    vesselBytes: encodeUtf8(u.vesselId),
    ownerBytes: encodeUtf8(u.ownerActorId),
    ownerNameBytes: encodeUtf8(u.ownerName ?? ''),
  }));

  let totalLen = 10 + removed.length * 2;
  for (const s of encodedStrings) {
    totalLen += 21 + s.defBytes.length + s.vesselBytes.length + s.ownerBytes.length + s.ownerNameBytes.length;
  }

  const buf = new ArrayBuffer(totalLen);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  dv.setUint8(0, OP_CATALOG_DELTA);
  dv.setUint8(1, frame.isBaseline ? 1 : 0);
  dv.setUint32(2, frame.serverTick >>> 0, true);
  dv.setUint16(6, upserts.length, true);
  dv.setUint16(8, removed.length, true);

  let off = 10;
  for (let i = 0; i < upserts.length; i++) {
    const entry = upserts[i]!;
    const strs = encodedStrings[i]!;
    const loadIdx = Math.max(0, WIRE_LOAD_IDS.indexOf(entry.loadId)) & 0x03;
    const couplingCode = entry.coupling ? (COUPLING_TYPES.indexOf(entry.coupling) + 1) & 0x07 : 0;
    const entryFlags = loadIdx | (entry.isNpc ? 0x04 : 0) | (couplingCode << 3);

    dv.setUint16(off, entry.netId & 0xffff, true);
    dv.setUint16(off + 2, (entry.mateNetId ?? 0) & 0xffff, true);
    dv.setFloat32(off + 4, entry.lengthM, true);
    dv.setFloat32(off + 8, entry.beamM, true);
    dv.setFloat32(off + 12, entry.draftM, true);
    dv.setUint8(off + 16, entryFlags);
    dv.setUint8(off + 17, strs.defBytes.length);
    dv.setUint8(off + 18, strs.vesselBytes.length);
    dv.setUint8(off + 19, strs.ownerBytes.length);
    dv.setUint8(off + 20, strs.ownerNameBytes.length);
    off += 21;

    u8.set(strs.defBytes, off);
    off += strs.defBytes.length;
    u8.set(strs.vesselBytes, off);
    off += strs.vesselBytes.length;
    u8.set(strs.ownerBytes, off);
    off += strs.ownerBytes.length;
    u8.set(strs.ownerNameBytes, off);
    off += strs.ownerNameBytes.length;
  }

  for (let i = 0; i < removed.length; i++) {
    dv.setUint16(off, removed[i]! & 0xffff, true);
    off += 2;
  }
  return buf;
}

export function decodeCatalogDelta(buf: ArrayBuffer): CatalogDeltaFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 10 || dv.getUint8(0) !== OP_CATALOG_DELTA) {
    throw new Error(`Invalid S2C_CATALOG_DELTA frame (len=${dv.byteLength})`);
  }
  const u8 = new Uint8Array(buf);
  const isBaseline = (dv.getUint8(1) & 0x01) !== 0;
  const serverTick = dv.getUint32(2, true);
  const upsertCount = dv.getUint16(6, true);
  const removedCount = dv.getUint16(8, true);

  const upserts: CatalogEntryWireRecord[] = new Array(upsertCount);
  let off = 10;
  for (let i = 0; i < upsertCount; i++) {
    if (off + 21 > dv.byteLength) {
      throw new Error('Truncated S2C_CATALOG_DELTA record header');
    }
    const netId = dv.getUint16(off, true);
    const mateRaw = dv.getUint16(off + 2, true);
    const lengthM = dv.getFloat32(off + 4, true);
    const beamM = dv.getFloat32(off + 8, true);
    const draftM = dv.getFloat32(off + 12, true);
    const entryFlags = dv.getUint8(off + 16);
    const defLen = dv.getUint8(off + 17);
    const vesselLen = dv.getUint8(off + 18);
    const ownerLen = dv.getUint8(off + 19);
    const ownerNameLen = dv.getUint8(off + 20);
    off += 21;

    if (off + defLen + vesselLen + ownerLen + ownerNameLen > dv.byteLength) {
      throw new Error('Truncated S2C_CATALOG_DELTA string payload');
    }
    const defId = decodeUtf8(u8, off, defLen);
    off += defLen;
    const vesselId = decodeUtf8(u8, off, vesselLen);
    off += vesselLen;
    const ownerActorId = decodeUtf8(u8, off, ownerLen);
    off += ownerLen;
    const ownerName = ownerNameLen > 0 ? decodeUtf8(u8, off, ownerNameLen) : undefined;
    off += ownerNameLen;

    const loadId = WIRE_LOAD_IDS[entryFlags & 0x03] ?? 'loaded';
    const isNpc = (entryFlags & 0x04) !== 0;
    const couplingCode = (entryFlags >> 3) & 0x07;
    const coupling = couplingCode > 0 ? COUPLING_TYPES[couplingCode - 1] : undefined;

    upserts[i] = {
      netId,
      vesselId,
      ownerActorId,
      ...(ownerName ? { ownerName } : {}),
      defId,
      lengthM,
      beamM,
      draftM,
      loadId,
      isNpc,
      ...(coupling ? { coupling } : {}),
      ...(mateRaw > 0 ? { mateNetId: mateRaw } : {}),
    };
  }

  if (off + removedCount * 2 > dv.byteLength) {
    throw new Error('Truncated S2C_CATALOG_DELTA removedNetIds');
  }
  const removedNetIds: number[] = new Array(removedCount);
  for (let i = 0; i < removedCount; i++) {
    removedNetIds[i] = dv.getUint16(off, true);
    off += 2;
  }

  return { serverTick, isBaseline, upserts, removedNetIds };
}

/** Encodes 0x13 S2C_ENV_LOCK_STATE (16 B header + 22 B per lock chamber + optional 4 B atmosphere trailer). */
export function encodeEnvLockState(frame: EnvLockStateFrame): ArrayBuffer {
  const cCount = Math.min(frame.chambers.length, 255);
  const hasAtmo =
    frame.timeOfDayId !== undefined ||
    frame.fogId !== undefined ||
    frame.solarHour !== undefined ||
    frame.atmosphereLocked !== undefined;
  const buf = new ArrayBuffer(16 + cCount * 22 + (hasAtmo ? 4 : 0));
  const dv = new DataView(buf);

  const lakeIdx = Math.max(0, LAKE_IDS.indexOf(frame.lake)) & 0x0f;
  const weatherIdx = Math.max(0, WIRE_WEATHER_IDS.indexOf(frame.weatherId)) & 0x0f;
  const activeLockCode = (frame.activeLockId ? Math.max(0, WIRE_LOCK_IDS.indexOf(frame.activeLockId) + 1) : 0) & 0x0f;
  const timeScaleCode = clamp(Math.round(frame.timeScale ?? 1), 1, 15) & 0x0f;

  dv.setUint8(0, OP_ENV_LOCK_STATE);
  dv.setUint8(1, lakeIdx | (weatherIdx << 4));
  dv.setUint32(2, frame.waveSeed >>> 0, true);
  dv.setUint32(6, frame.simTimeMs >>> 0, true);
  dv.setInt16(10, clamp(Math.round(frame.waterLevelM * 1000), -32767, 32767), true);
  dv.setUint8(12, activeLockCode | (timeScaleCode << 4));
  dv.setUint8(13, cCount);
  dv.setUint16(14, frame.serverTick & 0xffff, true);

  const elevScale = frame.lake === 'welland' ? 250 : 1000;
  let off = 16;
  for (let i = 0; i < cCount; i++) {
    const ch = frame.chambers[i]!;
    const lockIdx = Math.max(0, WIRE_LOCK_IDS.indexOf(ch.id)) & 0xff;
    const phaseIdx = Math.max(0, WIRE_LOCK_PHASES.indexOf(ch.phase)) & 0x0f;
    const dirBit = ch.direction === 'upbound' ? 0x10 : 0;
    const moorBit = ch.moored ? 0x20 : 0;
    const westSig = Math.max(0, WIRE_LOCK_SIGNALS.indexOf(ch.westSignal)) & 0x03;
    const eastSig = Math.max(0, WIRE_LOCK_SIGNALS.indexOf(ch.eastSignal)) & 0x03;

    dv.setUint8(off, lockIdx);
    dv.setUint8(off + 1, phaseIdx | dirBit | moorBit);
    dv.setUint8(off + 2, westSig | (eastSig << 2));
    dv.setUint8(off + 3, 0);
    dv.setInt16(off + 4, clamp(Math.round(ch.waterElevationM * elevScale), -32767, 32767), true);
    dv.setUint16(off + 6, clamp(Math.round(ch.westGateOpen * 65535), 0, 65535), true);
    dv.setUint16(off + 8, clamp(Math.round(ch.eastGateOpen * 65535), 0, 65535), true);
    dv.setUint16(off + 10, clamp(Math.round(ch.progress * 65535), 0, 65535), true);
    dv.setFloat32(off + 12, ch.remainingS, true);
    dv.setUint16(off + 16, (ch.ownerNetId ?? 0) & 0xffff, true);
    dv.setUint16(off + 18, (ch.mooredNetId ?? 0) & 0xffff, true);
    dv.setUint16(off + 20, 0, true);
    off += 22;
  }

  if (hasAtmo) {
    const todIdx = frame.timeOfDayId ? Math.max(0, TIME_OF_DAY_IDS.indexOf(frame.timeOfDayId)) & 0x0f : 0;
    const fogIdx = frame.fogId ? Math.max(0, FOG_VISIBILITY_IDS.indexOf(frame.fogId)) & 0x0f : 0;
    dv.setUint8(off, todIdx | (fogIdx << 4));
    dv.setUint8(off + 1, frame.atmosphereLocked ? 1 : 0);
    const wrappedHour = (((frame.solarHour ?? 12) % 24) + 24) % 24;
    dv.setUint16(off + 2, clamp(Math.round((wrappedHour / 24) * 65535), 0, 65535), true);
  }

  return buf;
}

export function decodeEnvLockState(buf: ArrayBuffer): EnvLockStateFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 16 || dv.getUint8(0) !== OP_ENV_LOCK_STATE) {
    throw new Error(`Invalid S2C_ENV_LOCK_STATE frame (len=${dv.byteLength})`);
  }
  const lakeWeather = dv.getUint8(1);
  const lake = LAKE_IDS[lakeWeather & 0x0f] ?? 'stclair';
  const weatherId = WIRE_WEATHER_IDS[(lakeWeather >> 4) & 0x0f] ?? 'moderate';
  const waveSeed = dv.getUint32(2, true);
  const simTimeMs = dv.getUint32(6, true);
  const waterLevelM = dv.getInt16(10, true) / 1000;
  const lockAndScale = dv.getUint8(12);
  const activeLockCode = lockAndScale & 0x0f;
  const activeLockId = activeLockCode > 0 ? WIRE_LOCK_IDS[activeLockCode - 1] : undefined;
  const rawScale = (lockAndScale >> 4) & 0x0f;
  const timeScale = rawScale > 0 ? rawScale : 1;
  const cCount = dv.getUint8(13);
  const serverTick = dv.getUint16(14, true);

  if (dv.byteLength < 16 + cCount * 22) {
    throw new Error(`Truncated S2C_ENV_LOCK_STATE frame (len=${dv.byteLength})`);
  }

  const elevScale = lake === 'welland' ? 250 : 1000;
  const chambers: EnvLockChamberWireRecord[] = new Array(cCount);
  let off = 16;
  for (let i = 0; i < cCount; i++) {
    const id = WIRE_LOCK_IDS[dv.getUint8(off)] ?? 'poe';
    const phaseFlags = dv.getUint8(off + 1);
    const sigFlags = dv.getUint8(off + 2);
    const ownerRaw = dv.getUint16(off + 16, true);
    const mooredRaw = dv.getUint16(off + 18, true);
    chambers[i] = {
      id,
      phase: WIRE_LOCK_PHASES[phaseFlags & 0x0f] ?? 'idle',
      direction: (phaseFlags & 0x10) !== 0 ? 'upbound' : 'downbound',
      moored: (phaseFlags & 0x20) !== 0,
      westSignal: WIRE_LOCK_SIGNALS[sigFlags & 0x03] ?? 'red',
      eastSignal: WIRE_LOCK_SIGNALS[(sigFlags >> 2) & 0x03] ?? 'red',
      waterElevationM: dv.getInt16(off + 4, true) / elevScale,
      westGateOpen: dv.getUint16(off + 6, true) / 65535,
      eastGateOpen: dv.getUint16(off + 8, true) / 65535,
      progress: dv.getUint16(off + 10, true) / 65535,
      remainingS: dv.getFloat32(off + 12, true),
      ...(ownerRaw > 0 ? { ownerNetId: ownerRaw } : {}),
      ...(mooredRaw > 0 ? { mooredNetId: mooredRaw } : {}),
    };
    off += 22;
  }

  const hasAtmoTrailer = dv.byteLength >= off + 4;
  let atmoFields: Partial<Pick<EnvLockStateFrame, 'timeOfDayId' | 'fogId' | 'solarHour' | 'atmosphereLocked'>> = {};
  if (hasAtmoTrailer) {
    const packedAtmo = dv.getUint8(off);
    const timeOfDayId = TIME_OF_DAY_IDS[packedAtmo & 0x0f] ?? 'auto';
    const fogId = FOG_VISIBILITY_IDS[(packedAtmo >> 4) & 0x0f] ?? 'auto';
    const atmosphereLocked = (dv.getUint8(off + 1) & 0x01) !== 0;
    const solarHour = (dv.getUint16(off + 2, true) / 65535) * 24;
    atmoFields = { timeOfDayId, fogId, solarHour, atmosphereLocked };
  }

  return {
    lake,
    weatherId,
    waveSeed,
    simTimeMs,
    waterLevelM,
    timeScale,
    ...(activeLockId ? { activeLockId } : {}),
    serverTick,
    chambers,
    ...atmoFields,
  };
}

export function encodeHarborState(frame: HarborStateFrame): ArrayBuffer {
  const count = Math.min(frame.occupied.length, 255);
  const buf = new ArrayBuffer(8 + count * 8);
  const dv = new DataView(buf);
  const lakeIdx = Math.max(0, LAKE_IDS.indexOf(frame.lake)) & 0xff;
  dv.setUint8(0, OP_HARBOR_STATE);
  dv.setUint8(1, lakeIdx);
  dv.setUint8(2, count);
  dv.setUint8(3, frame.viewerBerthIdx !== undefined ? frame.viewerBerthIdx & 0xff : 255);
  dv.setUint32(4, frame.serverTick >>> 0, true);

  let off = 8;
  for (let i = 0; i < count; i++) {
    const rec = frame.occupied[i]!;
    dv.setUint8(off, rec.berthIdx & 0xff);
    dv.setUint8(off + 1, clamp(Math.round(rec.lineLoadRatio * 100), 0, 255));
    dv.setUint16(off + 2, rec.mooredNetId & 0xffff, true);
    dv.setUint16(off + 4, clamp(Math.round(rec.touchSpeedMs * 1000), 0, 65535), true);
    dv.setUint16(off + 6, 0, true);
    off += 8;
  }
  return buf;
}

export function decodeHarborState(buf: ArrayBuffer): HarborStateFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 8 || dv.getUint8(0) !== OP_HARBOR_STATE) {
    throw new Error(`Invalid S2C_HARBOR_STATE frame (len=${dv.byteLength})`);
  }
  const lake = LAKE_IDS[dv.getUint8(1)] ?? 'stclair';
  const count = dv.getUint8(2);
  const viewerRaw = dv.getUint8(3);
  const serverTick = dv.getUint32(4, true);
  if (dv.byteLength < 8 + count * 8) {
    throw new Error(`Truncated S2C_HARBOR_STATE frame (len=${dv.byteLength})`);
  }
  const occupied: HarborOccupiedWireRecord[] = new Array(count);
  let off = 8;
  for (let i = 0; i < count; i++) {
    occupied[i] = {
      berthIdx: dv.getUint8(off),
      lineLoadRatio: dv.getUint8(off + 1) / 100,
      mooredNetId: dv.getUint16(off + 2, true),
      touchSpeedMs: dv.getUint16(off + 4, true) / 1000,
    };
    off += 8;
  }
  return {
    lake,
    serverTick,
    ...(viewerRaw !== 255 ? { viewerBerthIdx: viewerRaw } : {}),
    occupied,
  };
}

export interface TorpedoStateFrame {
  serverTick: number;
  torpedoes: TorpedoSnapshot[];
  explosions: TorpedoExplosionSnapshot[];
  status?: TorpedoStatusSnapshot;
}

export function encodeTorpedoState(frame: TorpedoStateFrame): ArrayBuffer {
  const hasStatus = frame.status !== undefined;
  const torps = frame.torpedoes.slice(0, 255);
  const exps = frame.explosions.slice(0, 255);
  const byteLen = 8 + (hasStatus ? 12 : 0) + torps.length * 24 + exps.length * 20;
  const buf = new ArrayBuffer(byteLen);
  const dv = new DataView(buf);
  dv.setUint8(0, OP_TORPEDO_STATE);
  dv.setUint8(1, hasStatus ? 0x01 : 0x00);
  dv.setUint8(2, torps.length);
  dv.setUint8(3, exps.length);
  dv.setUint32(4, frame.serverTick >>> 0, true);
  let off = 8;
  if (hasStatus && frame.status) {
    const st = frame.status;
    dv.setUint8(off, clamp(st.bowReady, 0, 255));
    dv.setUint8(off + 1, clamp(st.bowTubes, 0, 255));
    dv.setUint8(off + 2, clamp(st.sternReady, 0, 255));
    dv.setUint8(off + 3, clamp(st.sternTubes, 0, 255));
    dv.setUint8(off + 4, clamp(st.reserveAmmo, 0, 255));
    dv.setUint8(off + 5, clamp(st.totalAmmo, 0, 255));
    dv.setUint8(off + 6, Math.round(clamp(st.bowReloadFrac, 0, 1) * 255));
    dv.setUint8(off + 7, Math.round(clamp(st.sternReloadFrac, 0, 1) * 255));
    dv.setUint8(off + 8, Math.round(clamp(st.bowCooldownS * 10, 0, 255)));
    dv.setUint8(off + 9, Math.round(clamp(st.sternCooldownS * 10, 0, 255)));
    dv.setUint16(off + 10, clamp(st.sunkCount, 0, 65535), true);
    off += 12;
  }
  for (const t of torps) {
    dv.setUint32(off, t.id >>> 0, true);
    dv.setFloat32(off + 4, t.east, true);
    dv.setFloat32(off + 8, t.north, true);
    dv.setFloat32(off + 12, t.heading, true);
    dv.setFloat32(off + 16, t.speedMs, true);
    dv.setFloat32(off + 20, t.ageS, true);
    off += 24;
  }
  for (const e of exps) {
    dv.setUint32(off, e.id >>> 0, true);
    dv.setFloat32(off + 4, e.east, true);
    dv.setFloat32(off + 8, e.north, true);
    dv.setFloat32(off + 12, e.intensity, true);
    dv.setFloat32(off + 16, e.ageS, true);
    off += 20;
  }
  return buf;
}

export function decodeTorpedoState(buf: ArrayBuffer): TorpedoStateFrame {
  const dv = new DataView(buf);
  if (dv.byteLength < 8 || dv.getUint8(0) !== OP_TORPEDO_STATE) {
    throw new Error(`Invalid S2C_TORPEDO_STATE frame (len=${dv.byteLength})`);
  }
  const flags = dv.getUint8(1);
  const hasStatus = (flags & 0x01) !== 0;
  const torpCount = dv.getUint8(2);
  const expCount = dv.getUint8(3);
  const serverTick = dv.getUint32(4, true);
  let off = 8;
  const expectedLen = 8 + (hasStatus ? 12 : 0) + torpCount * 24 + expCount * 20;
  if (dv.byteLength < expectedLen) {
    throw new Error(`Truncated S2C_TORPEDO_STATE frame (len=${dv.byteLength}, expected=${expectedLen})`);
  }
  let status: TorpedoStatusSnapshot | undefined;
  if (hasStatus) {
    status = {
      bowReady: dv.getUint8(off),
      bowTubes: dv.getUint8(off + 1),
      sternReady: dv.getUint8(off + 2),
      sternTubes: dv.getUint8(off + 3),
      reserveAmmo: dv.getUint8(off + 4),
      totalAmmo: dv.getUint8(off + 5),
      bowReloadFrac: dv.getUint8(off + 6) / 255,
      sternReloadFrac: dv.getUint8(off + 7) / 255,
      bowCooldownS: dv.getUint8(off + 8) / 10,
      sternCooldownS: dv.getUint8(off + 9) / 10,
      sunkCount: dv.getUint16(off + 10, true),
    };
    off += 12;
  }
  const torpedoes: TorpedoSnapshot[] = new Array(torpCount);
  for (let i = 0; i < torpCount; i++) {
    const speedMs = dv.getFloat32(off + 16, true);
    const ageS = dv.getFloat32(off + 20, true);
    torpedoes[i] = {
      id: dv.getUint32(off, true),
      ownerId: '',
      east: dv.getFloat32(off + 4, true),
      north: dv.getFloat32(off + 8, true),
      heading: dv.getFloat32(off + 12, true),
      speedMs,
      depthM: 2.4,
      ageS,
      travelDistM: speedMs * ageS,
    };
    off += 24;
  }
  const explosions: TorpedoExplosionSnapshot[] = new Array(expCount);
  for (let i = 0; i < expCount; i++) {
    explosions[i] = {
      id: dv.getUint32(off, true),
      east: dv.getFloat32(off + 4, true),
      north: dv.getFloat32(off + 8, true),
      intensity: dv.getFloat32(off + 12, true),
      ageS: dv.getFloat32(off + 16, true),
    };
    off += 20;
  }
  return {
    serverTick,
    torpedoes,
    explosions,
    ...(status ? { status } : {}),
  };
}

export function vesselSnapshotToLocalRecord(
  netId: number,
  v: VesselSnapshot,
  maxRudderRad: number,
  isMoored = false,
  isBerthMoored = false,
): VesselLocalRecord {
  const safeMaxRudder = Math.max(0.01, maxRudderRad);
  const stateFlags =
    (v.damage.isGrounded ? 0x01 : 0) |
    (v.damage.isBroken ? 0x02 : 0) |
    (v.damage.isSunk ? 0x04 : 0) |
    (v.damage.girderHogging ? 0x08 : 0) |
    (isMoored || isBerthMoored ? 0x10 : 0) |
    (isBerthMoored ? 0x20 : 0) |
    (v.hornActive ? STATE_HORN_ACTIVE : 0) |
    (v.searchlightOn ? STATE_SEARCHLIGHT_ON : 0);

  const cargoWire =
    v.cargoFillFrac !== undefined || v.cargoTransferMode !== undefined || v.commodityId !== undefined
      ? packCargoWireBytes(
          v.cargoFillFrac ?? 0,
          v.commodityId ?? null,
          v.cargoTransferMode ?? 'idle',
          v.cargoPaused ? 'MIN UKC REACHED' : undefined,
          v.cargoTargetDraftFactor ?? 1.0,
        )
      : null;

  return {
    netId,
    east: v.east,
    north: v.north,
    heading: v.heading,
    u: v.u,
    v: v.v,
    r: v.r,
    heave: v.heave,
    surfaceY: v.surfaceY,
    pitch: v.pitch,
    roll: v.roll,
    rpm0: v.rpm[0] ?? 0,
    rpm1: v.rpm[1] ?? 0,
    rudder0: v.rudder[0] ?? 0,
    thruster: v.thruster,
    cmdThrottle: v.input.throttle,
    cmdRudderNorm: clamp(v.input.rudder / safeMaxRudder, -1, 1),
    stateFlags,
    hullIntegrity: v.damage.hullIntegrity,
    floodFraction: v.damage.floodFraction,
    girderStress: v.damage.girderStress,
    searchlightYawRad: v.searchlightYawRad ?? 0,
    searchlightPitchRad: v.searchlightPitchRad ?? 0,
    ...(cargoWire ?? {}),
  };
}

export function vesselSnapshotToAisRecord(netId: number, v: VesselSnapshot): AisWireRecord {
  return {
    netId,
    east: v.east,
    north: v.north,
    cog: v.cog,
    sog: v.sog,
    navFlags: v.damage.isGrounded ? 1 : 0,
  };
}

export function couplingSnapshotToWireRecord(
  tugNetId: number,
  bargeNetId: number,
  c: CouplingSnapshot,
): CouplingWireRecord {
  return {
    tugNetId,
    bargeNetId,
    type: c.type,
    status: c.status,
    loadRatio: c.loadRatio,
    relPitchRad: c.relPitchRad,
    fatigue: c.fatigue,
  };
}
