// Little-Endian binary wire codec for client <-> server / worker communication.
// Pure ES2022 DataView operations (zero DOM/Node dependencies).

import type { ControlInput, CouplingStatus, CouplingType } from '../shared/types';
import { clamp, wrap2Pi } from '../sim/core/math';
import type { LakeId } from '../sim/world/Geo';

export const OP_CONTROL_INTENT = 0x01;
export const OP_CLOCK_PING = 0x03;
export const OP_LOCAL_SNAPSHOT = 0x10;
export const OP_AIS_DIGEST = 0x11;
export const OP_CLOCK_PONG = 0x14;

export const LAKE_IDS: readonly LakeId[] = ['stclair', 'soo', 'erie', 'huron', 'michigan', 'superior', 'ontario'];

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
    dv.setInt16(off + 20, clamp(Math.round(v.surfaceY * 1000), -32767, 32767), true);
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
    dv.setUint32(off + 38, 0, true);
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
      surfaceY: dv.getInt16(off + 20, true) / 1000,
      pitch: dv.getInt16(off + 22, true) / 10_000,
      roll: dv.getInt16(off + 24, true) / 10_000,
      rpm0: dv.getInt16(off + 26, true),
      rpm1: dv.getInt16(off + 28, true),
      rudder0: dv.getInt16(off + 30, true) / 10_000,
      thruster: dv.getInt8(off + 32) / 100,
      cmdThrottle: dv.getInt8(off + 33) / 100,
      cmdRudderNorm: dv.getInt8(off + 34) / 127,
      stateFlags: dv.getUint8(off + 35),
      hullIntegrity: dv.getUint8(off + 36) / 2,
      floodFraction: ((packed >> 4) & 0x0f) / 15,
      girderStress: (packed & 0x0f) / 10,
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
