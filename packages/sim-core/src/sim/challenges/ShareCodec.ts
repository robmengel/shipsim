// Runtime-agnostic Base64URL binary codec for Captain's Challenge "Beat My Run" share links.

import { sanitizeCallsign, type ChallengeGrade } from '../../shared/logbook';
import { clamp } from '../core/math';
import { gradeForTotalScore } from './ChallengeScoring';
import type { ShareTargetRecord } from './ChallengeTypes';

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const GRADE_TO_BITS: Record<ChallengeGrade, number> = { C: 0, B: 1, A: 2, S: 3 };
const BITS_TO_GRADE: readonly ChallengeGrade[] = ['C', 'B', 'A', 'S'];

const DEC_MAP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64URL.length; i++) {
  DEC_MAP[B64URL.charCodeAt(i)] = i;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64URL[(triplet >>> 18) & 0x3f]!;
    out += B64URL[(triplet >>> 12) & 0x3f]!;
    if (has1) out += B64URL[(triplet >>> 6) & 0x3f]!;
    if (has2) out += B64URL[triplet & 0x3f]!;
  }
  return out;
}

function decodeBase64Url(str: string): Uint8Array | null {
  if (!str || str.length < 18 || str.length > 64) return null;
  const rem = str.length % 4;
  if (rem === 1) return null;
  const outLen = Math.floor((str.length * 3) / 4);
  const out = new Uint8Array(outLen);
  let oi = 0;
  for (let i = 0; i < str.length; i += 4) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = i + 2 < str.length ? str.charCodeAt(i + 2) : -1;
    const c3 = i + 3 < str.length ? str.charCodeAt(i + 3) : -1;
    if (c0 >= 128 || c1 >= 128 || c2 >= 128 || c3 >= 128) return null;
    const v0 = DEC_MAP[c0]!;
    const v1 = DEC_MAP[c1]!;
    const v2 = c2 >= 0 ? DEC_MAP[c2]! : 0;
    const v3 = c3 >= 0 ? DEC_MAP[c3]! : 0;
    if (v0 < 0 || v1 < 0 || (c2 >= 0 && v2 < 0) || (c3 >= 0 && v3 < 0)) return null;
    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[oi++] = (triplet >>> 16) & 0xff;
    if (c2 >= 0 && oi < outLen) out[oi++] = (triplet >>> 8) & 0xff;
    if (c3 >= 0 && oi < outLen) out[oi++] = triplet & 0xff;
  }
  return out;
}

function encodeAsciiCallsign(raw: string): Uint8Array {
  const clean = sanitizeCallsign(raw);
  const bytes: number[] = [];
  for (let i = 0; i < clean.length && bytes.length < 16; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    }
  }
  return Uint8Array.from(bytes);
}

function decodeAsciiCallsign(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b >= 0x20 && b <= 0x7e) s += String.fromCharCode(b);
  }
  return sanitizeCallsign(s);
}

/** Deterministic FNV-1a 16-bit folded hash over ASCII string. */
export function fnv1a16String(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 16) ^ (h & 0xffff)) & 0xffff;
}

/** Salted FNV-1a 16-bit checksum over byte slice. */
function saltedChecksum16(bytes: Uint8Array, endExclusive: number, challengeId: string): number {
  let h = 0x811c9dc5 ^ 0x5348;
  const tag = `shipsim-challenge-v1:${challengeId}`;
  for (let i = 0; i < tag.length; i++) {
    h ^= tag.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  for (let i = 0; i < endExclusive; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return ((h >>> 16) ^ (h & 0xffff)) & 0xffff;
}

export function encodeChallengeShareToken(record: Omit<ShareTargetRecord, 'version'>): string {
  const nameBytes = encodeAsciiCallsign(record.callsign);
  const totalLen = 11 + nameBytes.length + 2;
  const buf = new Uint8Array(totalLen);
  const dv = new DataView(buf.buffer);

  const totalScore = Math.round(clamp(record.totalScore, 0, 1000));
  const elapsedDeciS = Math.round(clamp(record.elapsedS * 10, 1, 65_535));
  const gradeBits = GRADE_TO_BITS[record.grade] & 0x03;
  const touchVal6 =
    record.touchKn === null ? 63 : Math.round(clamp(record.touchKn * 100, 0, 62));
  const minHullQ = Math.round(clamp(record.minHullPct, 0, 100) * 2.55);

  buf[0] = 1;
  dv.setUint16(1, fnv1a16String(record.challengeId), true);
  dv.setUint16(3, totalScore, true);
  dv.setUint16(5, elapsedDeciS, true);
  buf[7] = (gradeBits << 6) | (touchVal6 & 0x3f);
  buf[8] = minHullQ;
  buf[9] = record.cleanRun ? 0x01 : 0x00;
  buf[10] = nameBytes.length;
  buf.set(nameBytes, 11);

  const checksum = saltedChecksum16(buf, 11 + nameBytes.length, record.challengeId);
  dv.setUint16(11 + nameBytes.length, checksum, true);

  return encodeBase64Url(buf);
}

export function decodeChallengeShareToken(
  token: string,
  expectedChallengeId: string,
  minPossibleTimeS = 15,
): ShareTargetRecord | null {
  if (typeof token !== 'string' || !expectedChallengeId) return null;
  const buf = decodeBase64Url(token.trim());
  if (!buf || buf.length < 13 || buf.length > 29) return null;

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf[0] !== 1) return null;

  const nameLen = buf[10]!;
  if (nameLen > 16 || buf.length !== 13 + nameLen) return null;

  const expectedHash = fnv1a16String(expectedChallengeId);
  const actualHash = dv.getUint16(1, true);
  if (actualHash !== expectedHash) return null;

  const actualChecksum = dv.getUint16(11 + nameLen, true);
  const computedChecksum = saltedChecksum16(buf, 11 + nameLen, expectedChallengeId);
  if (actualChecksum !== computedChecksum) return null;

  const totalScore = dv.getUint16(3, true);
  if (totalScore > 1000) return null;

  const elapsedS = +(dv.getUint16(5, true) / 10).toFixed(1);
  if (elapsedS < minPossibleTimeS) return null;

  const packedGradeTouch = buf[7]!;
  const grade = BITS_TO_GRADE[(packedGradeTouch >>> 6) & 0x03]!;
  if (gradeForTotalScore(totalScore) !== grade) return null;

  const touchVal6 = packedGradeTouch & 0x3f;
  const touchKn = touchVal6 === 63 ? null : +(touchVal6 / 100).toFixed(2);
  const minHullPct = +(buf[8]! / 2.55).toFixed(1);
  const flags = buf[9]!;
  if (flags > 1) return null;

  const callsign = decodeAsciiCallsign(buf.subarray(11, 11 + nameLen));

  return {
    version: 1,
    challengeId: expectedChallengeId,
    totalScore,
    elapsedS,
    grade,
    touchKn,
    minHullPct,
    cleanRun: (flags & 0x01) !== 0,
    callsign: callsign || 'Captain',
  };
}
