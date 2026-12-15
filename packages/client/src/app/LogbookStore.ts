// Persistent Captain's Log store (localStorage + 15 s dirty flush + opt-in $0 KV sync).

import {
  LOGBOOK_BACKUP_PREFIX,
  LOGBOOK_STORAGE_KEY,
  LOGBOOK_SYNCKEY_STORAGE_KEY,
  createEmptyCaptainsLog,
  mergeCaptainsLogs,
  sanitizeCallsign,
  sanitizeCaptainsLog,
  type CaptainsLog,
} from '@shipsim/sim-core';

const AUTO_FLUSH_INTERVAL_MS = 15_000;
const AUTO_CLOUD_SYNC_MIN_INTERVAL_MS = 10 * 60 * 1000;
const MANUAL_CLOUD_SYNC_COOLDOWN_MS = 30_000;
const BASE32_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomHex16(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateSyncKey(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => BASE32_ALPHABET[b & 31]!);
  return `SS-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}`;
}

function normalizeSyncKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 64);
}

interface CloudSyncStatus {
  ok: boolean;
  message: string;
  skipped?: boolean;
}

function loadCaptainsLogFromStorage(
  storage: Storage | null,
  defaultCallsign = '',
  nowMs = Date.now(),
): CaptainsLog {
  if (storage) {
    try {
      const raw = storage.getItem(LOGBOOK_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        const clean = sanitizeCaptainsLog(parsed);
        if (clean) {
          if (!clean.callsign && defaultCallsign) {
            clean.callsign = sanitizeCallsign(defaultCallsign);
          }
          return clean;
        }
        storage.setItem(`${LOGBOOK_BACKUP_PREFIX}${nowMs}`, raw);
      }
    } catch {
      try {
        const raw = storage.getItem(LOGBOOK_STORAGE_KEY);
        if (raw) storage.setItem(`${LOGBOOK_BACKUP_PREFIX}${nowMs}`, raw);
      } catch {
        // Ignore private-mode storage quota failures.
      }
    }
  }
  return createEmptyCaptainsLog(randomHex16(), defaultCallsign, nowMs);
}

function saveCaptainsLogToStorage(storage: Storage | null, log: CaptainsLog): boolean {
  if (!storage) return false;
  try {
    storage.setItem(LOGBOOK_STORAGE_KEY, JSON.stringify(log));
    return true;
  } catch {
    return false;
  }
}

export class LogbookStore {
  private log: CaptainsLog;
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private syncInFlight: Promise<CloudSyncStatus> | null = null;
  private lastManualSyncAttemptMs = 0;
  private lastAutoSyncAttemptMs = 0;
  private lastSyncMessage = '';
  private readonly listeners = new Set<(log: CaptainsLog) => void>();

  constructor(
    private readonly storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null,
    defaultCallsign = '',
  ) {
    this.log = loadCaptainsLogFromStorage(this.storage, defaultCallsign, Date.now());
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.flushNow());
      window.addEventListener('beforeunload', () => this.flushNow());
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') this.flushNow();
      });
    }
  }

  getLog(): CaptainsLog {
    return this.log;
  }

  getLastSyncMessage(): string {
    return this.lastSyncMessage;
  }

  subscribe(cb: (log: CaptainsLog) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify(): void {
    for (const cb of this.listeners) cb(this.log);
  }

  setCallsign(callsign: string): void {
    const clean = sanitizeCallsign(callsign);
    if (!clean || clean === this.log.callsign) return;
    this.mutate((draft) => {
      draft.callsign = clean;
      return true;
    }, true);
  }

  mutate(fn: (draft: CaptainsLog) => boolean | void, immediate = false, nowMs = Date.now()): void {
    const changed = fn(this.log);
    if (changed === false) return;
    this.log.revision += 1;
    this.log.updatedAtMs = nowMs;
    this.dirty = true;
    this.notify();
    if (immediate) {
      this.flushNow();
    } else if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        this.flushNow();
      }, AUTO_FLUSH_INTERVAL_MS);
    }
  }

  flushNow(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    if (saveCaptainsLogToStorage(this.storage, this.log)) {
      this.dirty = false;
    }
  }

  getSyncKey(): string | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(LOGBOOK_SYNCKEY_STORAGE_KEY);
      if (!raw) return null;
      const clean = normalizeSyncKey(raw);
      return clean.length >= 16 ? clean : null;
    } catch {
      return null;
    }
  }

  setSyncKey(key: string | null): void {
    const clean = key ? normalizeSyncKey(key) : '';
    if (this.storage) {
      try {
        if (clean.length >= 16) {
          this.storage.setItem(LOGBOOK_SYNCKEY_STORAGE_KEY, clean);
        } else {
          this.storage.removeItem(LOGBOOK_SYNCKEY_STORAGE_KEY);
        }
      } catch {
        // Ignore storage restrictions.
      }
    }
    this.mutate((draft) => {
      draft.sync.enabled = clean.length >= 16;
      return true;
    }, true);
  }

  exportCaptainsLogJson(): string {
    this.flushNow();
    return JSON.stringify(this.log, null, 2);
  }

  importCaptainsLogJson(
    rawJson: string,
    strategy: 'merge' | 'replace',
    nowMs = Date.now(),
  ): { ok: boolean; error?: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { ok: false, error: 'Invalid JSON file' };
    }
    const clean = sanitizeCaptainsLog(parsed);
    if (!clean) {
      return { ok: false, error: 'Unsupported or corrupted Captain’s Log schema' };
    }
    if (strategy === 'replace') {
      clean.revision = Math.max(clean.revision, this.log.revision) + 1;
      clean.updatedAtMs = nowMs;
      this.log = clean;
    } else {
      this.log = mergeCaptainsLogs(this.log, clean, {
        additiveCrossProfile: clean.profileId !== this.log.profileId,
        nowMs,
      });
    }
    this.dirty = true;
    this.flushNow();
    this.notify();
    return { ok: true };
  }

  scheduleBackgroundSync(): void {
    const syncKey = this.getSyncKey();
    if (!syncKey || !this.log.sync.enabled || typeof fetch === 'undefined') return;
    const now = Date.now();
    if (now - this.lastAutoSyncAttemptMs < AUTO_CLOUD_SYNC_MIN_INTERVAL_MS) return;
    this.lastAutoSyncAttemptMs = now;
    void this.syncWithCloud(false);
  }

  async syncWithCloud(manual = false): Promise<CloudSyncStatus> {
    if (this.syncInFlight) return this.syncInFlight;
    const syncKey = this.getSyncKey();
    if (!syncKey) {
      const res = { ok: false, message: 'Cloud sync key not configured' };
      this.lastSyncMessage = res.message;
      return res;
    }
    if (typeof fetch === 'undefined') {
      return { ok: false, message: 'Offline environment' };
    }
    const now = Date.now();
    if (manual && now - this.lastManualSyncAttemptMs < MANUAL_CLOUD_SYNC_COOLDOWN_MS) {
      const waitS = Math.ceil((MANUAL_CLOUD_SYNC_COOLDOWN_MS - (now - this.lastManualSyncAttemptMs)) / 1000);
      const res = { ok: false, skipped: true, message: `Cooldown (${waitS}s)` };
      this.lastSyncMessage = res.message;
      return res;
    }
    if (manual) this.lastManualSyncAttemptMs = now;

    this.syncInFlight = (async (): Promise<CloudSyncStatus> => {
      this.flushNow();
      let remoteRev = 0;
      let remoteLog: CaptainsLog | null = null;
      try {
        const getRes = await fetch('/api/logbook', {
          method: 'GET',
          headers: { authorization: `Bearer ${syncKey}` },
          cache: 'no-store',
        });
        if (getRes.ok) {
          const data = (await getRes.json()) as { log?: unknown };
          remoteLog = sanitizeCaptainsLog(data.log);
          if (remoteLog) {
            remoteRev = remoteLog.revision;
            const merged = mergeCaptainsLogs(this.log, remoteLog, {
              additiveCrossProfile: false,
              nowMs: Date.now(),
            });
            if (merged.revision !== this.log.revision || JSON.stringify(merged) !== JSON.stringify(this.log)) {
              this.log = merged;
              this.dirty = true;
              this.flushNow();
              this.notify();
            }
          }
        } else if (getRes.status === 401) {
          this.lastSyncMessage = 'Sync key rejected (401)';
          return { ok: false, message: this.lastSyncMessage };
        } else if (getRes.status !== 404) {
          this.lastSyncMessage = 'Sync unavailable (offline-safe)';
          return { ok: false, message: this.lastSyncMessage };
        }

        if (this.log.revision <= remoteRev && remoteLog) {
          this.log.sync.lastSyncedAtMs = Date.now();
          this.log.sync.lastSyncedRevision = this.log.revision;
          this.dirty = true;
          this.flushNow();
          this.notify();
          this.lastSyncMessage = `Up to date (rev ${this.log.revision})`;
          return { ok: true, skipped: true, message: this.lastSyncMessage };
        }

        const putRes = await fetch('/api/logbook', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${syncKey}`,
          },
          body: JSON.stringify({ log: this.log }),
        });
        if (!putRes.ok) {
          this.lastSyncMessage =
            putRes.status === 429 || putRes.status === 503
              ? 'Sync queued (offline-safe)'
              : `Sync failed (${putRes.status})`;
          return { ok: false, message: this.lastSyncMessage };
        }
        this.log.sync.enabled = true;
        this.log.sync.lastSyncedAtMs = Date.now();
        this.log.sync.lastSyncedRevision = this.log.revision;
        this.dirty = true;
        this.flushNow();
        this.notify();
        this.lastSyncMessage = `Synced (rev ${this.log.revision})`;
        return { ok: true, message: this.lastSyncMessage };
      } catch {
        this.lastSyncMessage = 'Sync queued (offline-safe)';
        return { ok: false, message: this.lastSyncMessage };
      } finally {
        this.syncInFlight = null;
      }
    })();

    return this.syncInFlight;
  }
}
