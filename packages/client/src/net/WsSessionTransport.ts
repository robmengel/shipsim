// Online SimSessionTransport over binary WebSocket using the shared @shipsim/sim-core wire codec.

import {
  Geo,
  LAKE_ORIGINS,
  OP_AIS_DIGEST,
  OP_CATALOG_DELTA,
  OP_CLOCK_PONG,
  OP_ENV_LOCK_STATE,
  OP_LOCAL_SNAPSHOT,
  SIM_CONSTANTS,
  decodeAisDigest,
  decodeCatalogDelta,
  decodeClockPong,
  decodeEnvLockState,
  decodeLocalSnapshot,
  encodeClockPing,
  encodeCommand,
  encodeControlIntent,
  type AisDigestFrame,
  type CatalogDeltaFrame,
  type CatalogEntryWireRecord,
  type ClientCommand,
  type EnvLockStateFrame,
  type LakeId,
  type LocalSnapshotFrame,
  type SimSessionTransport,
  type WaveFieldInfo,
} from '@shipsim/sim-core';
import type {
  AisContactSnapshot,
  ControlInput,
  CouplingSnapshot,
  LoadConditionId,
  LockChamberSnapshot,
  LockComplexSnapshot,
  VesselSnapshot,
  WorldSnapshot,
} from '@shipsim/sim-core/shared/types';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { CHICAGO_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { SOO_LOCK_CONFIG, type LockComplexConfig } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { ClockSync } from './ClockSync';

const CLOCK_PING_INTERVAL_MS = 2000;
const TWO_PI = Math.PI * 2;

export interface WsJoinOptions {
  lake?: LakeId;
  defId?: string;
  spawnId?: string;
  loadId?: LoadConditionId;
  sessionToken?: string;
  username?: string;
}

interface PlayerEvent {
  kind: 'join' | 'leave';
  username: string;
  defId: string;
}

export interface WsJoinedSessionInfo {
  clientId: string;
  actorId: string;
  sessionToken: string;
  lake: LakeId;
  netIds: number[];
  timeScale: number;
}

export interface WsErrorInfo {
  code?: string;
  message: string;
}

export class WsSessionTransport implements SimSessionTransport {
  readonly mode = 'online' as const;
  readonly clockSync = new ClockSync();

  private readonly ws: WebSocket;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly pendingOutbound: (string | ArrayBuffer)[] = [];
  private readonly catalog = new Map<number, CatalogEntryWireRecord>();
  private readonly geoCache = new Map<LakeId, Geo>();

  private sessionInfo: WsJoinedSessionInfo | null = null;
  private sessionToken: string | null = null;
  private lastJoinOptions: WsJoinOptions | null = null;
  private shardTimeScale = 2;
  private latestEnvLock: EnvLockStateFrame | null = null;
  private latestAisDigest: AisDigestFrame | null = null;
  private latestEnvironment: Environment | null = null;
  private latestWaveKey = '';
  private latestWaveField: WaveFieldInfo | null = null;
  private latestWorldSnapshot: WorldSnapshot | null = null;
  private pendingBaselineHydration = false;
  private hasFullSnapshotCb = false;
  private closedByCaller = false;

  private localSnapshotCb: (frame: LocalSnapshotFrame) => void = () => {};
  private aisDigestCb: (digest: AisDigestFrame) => void = () => {};
  private waveFieldCb: (info: WaveFieldInfo) => void = () => {};
  private fullSnapshotCb: (snapshot: WorldSnapshot) => void = () => {};
  private catalogDeltaCb: (delta: CatalogDeltaFrame) => void = () => {};
  private envLockStateCb: (state: EnvLockStateFrame) => void = () => {};
  private joinedCb: (info: WsJoinedSessionInfo) => void = () => {};
  private errorCb: (err: WsErrorInfo) => void = () => {};
  private closeCb: (intentional: boolean) => void = () => {};
  private jsonMessageCb: (msg: Record<string, unknown>) => void = () => {};
  private playerEventCb: (ev: PlayerEvent) => void = () => {};

  constructor(wsUrl: string, joinOptions?: WsJoinOptions) {
    this.clockSync.setTimeScale(this.shardTimeScale);
    this.ws = new WebSocket(wsUrl);
    this.ws.binaryType = 'arraybuffer';

    if (joinOptions) {
      this.join(joinOptions);
    }

    this.ws.addEventListener('open', () => {
      this.flushPendingOutbound();
      this.sendClockPing();
      this.pingTimer = setInterval(() => this.sendClockPing(), CLOCK_PING_INTERVAL_MS);
    });

    this.ws.addEventListener('message', (e: MessageEvent) => {
      if (e.data instanceof ArrayBuffer) {
        this.handleBinaryMessage(e.data);
      } else if (ArrayBuffer.isView(e.data)) {
        const copy = new Uint8Array(e.data.byteLength);
        copy.set(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
        this.handleBinaryMessage(copy.buffer);
      } else if (typeof e.data === 'string') {
        this.handleTextMessage(e.data);
      }
    });

    this.ws.addEventListener('close', () => {
      this.stopPingTimer();
      this.closeCb(this.closedByCaller);
    });

    this.ws.addEventListener('error', (e) => {
      console.error('[ws transport] socket error', e);
    });
  }

  getSessionInfo(): WsJoinedSessionInfo | null {
    return this.sessionInfo;
  }

  getCatalog(): ReadonlyMap<number, CatalogEntryWireRecord> {
    return this.catalog;
  }

  join(opts: WsJoinOptions = {}): void {
    this.lastJoinOptions = { ...opts };
    if (opts.sessionToken) {
      this.sessionToken = opts.sessionToken;
    }
    const payload: Record<string, unknown> = {
      type: 'join',
      lake: opts.lake ?? SIM_CONSTANTS.defaultLake,
      ...(opts.defId ? { defId: opts.defId } : {}),
      ...(opts.spawnId ? { spawnId: opts.spawnId } : {}),
      ...(opts.loadId ? { loadId: opts.loadId } : {}),
      ...(opts.username ? { username: opts.username } : {}),
      ...(this.sessionToken ? { sessionToken: this.sessionToken } : {}),
    };
    this.sendOrQueue(JSON.stringify(payload));
  }

  sendCommand(cmd: ClientCommand): void {
    this.sendOrQueue(encodeCommand(cmd));
  }

  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const buf = encodeControlIntent(seq, clientTimeMs, input);
    this.ws.send(buf);
  }

  onLocalSnapshot(cb: (frame: LocalSnapshotFrame) => void): void {
    this.localSnapshotCb = cb;
  }

  onAisDigest(cb: (digest: AisDigestFrame) => void): void {
    this.aisDigestCb = cb;
  }

  onWaveField(cb: (info: WaveFieldInfo) => void): void {
    this.waveFieldCb = cb;
    if (this.latestWaveField) {
      cb(this.latestWaveField);
    }
  }

  onFullSnapshot(cb: (snapshot: WorldSnapshot) => void): void {
    this.fullSnapshotCb = cb;
    this.hasFullSnapshotCb = true;
    if (this.latestWorldSnapshot) {
      cb(this.latestWorldSnapshot);
    }
  }

  onCatalogDelta(cb: (delta: CatalogDeltaFrame) => void): void {
    this.catalogDeltaCb = cb;
  }

  onEnvLockState(cb: (state: EnvLockStateFrame) => void): void {
    this.envLockStateCb = cb;
  }

  onJoined(cb: (info: WsJoinedSessionInfo) => void): void {
    this.joinedCb = cb;
    if (this.sessionInfo) {
      cb(this.sessionInfo);
    }
  }

  onError(cb: (err: WsErrorInfo) => void): void {
    this.errorCb = cb;
  }

  onClose(cb: (intentional: boolean) => void): void {
    this.closeCb = cb;
  }

  onJsonMessage(cb: (msg: Record<string, unknown>) => void): void {
    this.jsonMessageCb = cb;
  }

  onPlayerEvent(cb: (ev: PlayerEvent) => void): void {
    this.playerEventCb = cb;
  }

  leave(): void {
    this.closedByCaller = true;
    this.stopPingTimer();
    this.pendingOutbound.length = 0;
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'leave' }));
      this.ws.close();
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }

  disconnect(): void {
    this.closedByCaller = true;
    this.stopPingTimer();
    this.pendingOutbound.length = 0;
    if (
      this.ws.readyState === WebSocket.OPEN ||
      this.ws.readyState === WebSocket.CONNECTING
    ) {
      this.ws.close();
    }
  }

  private sendOrQueue(frame: string | ArrayBuffer): void {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(frame);
    } else if (this.ws.readyState === WebSocket.CONNECTING) {
      this.pendingOutbound.push(frame);
    }
  }

  private flushPendingOutbound(): void {
    while (this.pendingOutbound.length > 0 && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(this.pendingOutbound.shift()!);
    }
  }

  private sendClockPing(): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(encodeClockPing(performance.now()));
  }

  private stopPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleTextMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      msg = parsed as Record<string, unknown>;
    } catch (err) {
      console.warn('[ws transport] ignoring malformed JSON frame:', err);
      return;
    }

    this.jsonMessageCb(msg);

    if (msg.type === 'joined') {
      const token = typeof msg.sessionToken === 'string' ? msg.sessionToken : (this.sessionToken ?? '');
      if (token) {
        this.sessionToken = token;
      }
      if (typeof msg.timeScale === 'number' && Number.isFinite(msg.timeScale) && msg.timeScale >= 1) {
        this.shardTimeScale = msg.timeScale;
        this.clockSync.setTimeScale(this.shardTimeScale);
      }
      const info: WsJoinedSessionInfo = {
        clientId: typeof msg.clientId === 'string' ? msg.clientId : '',
        actorId: typeof msg.actorId === 'string' ? msg.actorId : '',
        sessionToken: token,
        lake: (typeof msg.lake === 'string' ? msg.lake : SIM_CONSTANTS.defaultLake) as LakeId,
        netIds: Array.isArray(msg.netIds) ? msg.netIds.filter((n): n is number => typeof n === 'number') : [],
        timeScale: this.shardTimeScale,
      };
      this.sessionInfo = info;
      this.pendingBaselineHydration = true;
      this.joinedCb(info);
      return;
    }

    if (msg.type === 'error') {
      const code = typeof msg.code === 'string' ? msg.code : undefined;
      const message = typeof msg.message === 'string' ? msg.message : 'Server error';
      this.errorCb({ ...(code ? { code } : {}), message });

      // If a cached grace token expired after >90s, clear it and re-join cleanly.
      if (code === 'INVALID_SESSION_TOKEN' && this.sessionToken && this.lastJoinOptions) {
        this.sessionToken = null;
        const retryOpts = { ...this.lastJoinOptions };
        delete retryOpts.sessionToken;
        this.join(retryOpts);
      }
    }
  }

  private handleBinaryMessage(buf: ArrayBuffer): void {
    if (buf.byteLength < 1) return;
    const op = new Uint8Array(buf, 0, 1)[0];
    switch (op) {
      case OP_LOCAL_SNAPSHOT: {
        const frame = decodeLocalSnapshot(buf);
        this.localSnapshotCb(frame);
        if (this.pendingBaselineHydration || this.hasFullSnapshotCb) {
          const fullSnap = this.synthesizeWorldSnapshot(frame);
          this.latestWorldSnapshot = fullSnap;
          this.pendingBaselineHydration = false;
          if (this.hasFullSnapshotCb) {
            this.fullSnapshotCb(fullSnap);
          }
        }
        break;
      }
      case OP_AIS_DIGEST: {
        const digest = decodeAisDigest(buf);
        this.latestAisDigest = digest;
        this.aisDigestCb(digest);
        break;
      }
      case OP_CATALOG_DELTA: {
        const delta = decodeCatalogDelta(buf);
        const ownActorId = this.sessionInfo?.actorId;
        if (delta.isBaseline) {
          this.catalog.clear();
          this.latestAisDigest = null;
          this.pendingBaselineHydration = true;
        }
        const existedNetIds = new Set<number>();
        for (const entry of delta.upserts) {
          if (this.catalog.has(entry.netId)) {
            existedNetIds.add(entry.netId);
          }
          this.catalog.set(entry.netId, entry);
        }

        const removedEntries: CatalogEntryWireRecord[] = [];
        for (const netId of delta.removedNetIds) {
          const prev = this.catalog.get(netId);
          if (prev) removedEntries.push(prev);
        }

        const events: PlayerEvent[] = [];
        if (!delta.isBaseline) {
          const joinedActors = new Set<string>();
          for (const entry of delta.upserts) {
            if (
              !existedNetIds.has(entry.netId) &&
              !entry.isNpc &&
              entry.ownerActorId &&
              entry.ownerActorId !== ownActorId &&
              !this.isSecondaryBarge(entry, entry.netId) &&
              !joinedActors.has(entry.ownerActorId)
            ) {
              joinedActors.add(entry.ownerActorId);
              events.push({
                kind: 'join',
                username: entry.ownerName || 'Player',
                defId: entry.defId,
              });
            }
          }

          const leftActors = new Set<string>();
          for (const prev of removedEntries) {
            if (
              !prev.isNpc &&
              prev.ownerActorId &&
              prev.ownerActorId !== ownActorId &&
              !this.isSecondaryBarge(prev, prev.netId) &&
              !leftActors.has(prev.ownerActorId)
            ) {
              leftActors.add(prev.ownerActorId);
              events.push({
                kind: 'leave',
                username: prev.ownerName || 'Player',
                defId: prev.defId,
              });
            }
          }
        }

        for (const netId of delta.removedNetIds) {
          this.catalog.delete(netId);
        }

        for (const ev of events) {
          this.playerEventCb(ev);
        }
        this.catalogDeltaCb(delta);
        break;
      }
      case OP_ENV_LOCK_STATE: {
        const envState = decodeEnvLockState(buf);
        this.latestEnvLock = envState;
        if (envState.timeScale && envState.timeScale >= 1) {
          this.shardTimeScale = envState.timeScale;
          this.clockSync.setTimeScale(this.shardTimeScale);
        }
        this.pendingBaselineHydration = true;
        const waveKey = `${envState.lake}:${envState.weatherId}:${envState.waveSeed}`;
        if (waveKey !== this.latestWaveKey || !this.latestEnvironment) {
          this.latestWaveKey = waveKey;
          this.latestEnvironment = new Environment(envState.weatherId, envState.waveSeed, envState.lake);
          const waveInfo: WaveFieldInfo = {
            waveComponents: this.latestEnvironment.waveComponents,
            hsM: this.latestEnvironment.preset.hsM,
            seed: envState.waveSeed,
          };
          this.latestWaveField = waveInfo;
          this.waveFieldCb(waveInfo);
        }
        this.envLockStateCb(envState);
        break;
      }
      case OP_CLOCK_PONG: {
        const { clientSendMs, serverSimTimeS } = decodeClockPong(buf);
        this.clockSync.recordPong(clientSendMs, serverSimTimeS);
        break;
      }
      default:
        break;
    }
  }

  private getGeo(lake: LakeId): Geo {
    let geo = this.geoCache.get(lake);
    if (!geo) {
      geo = new Geo(LAKE_ORIGINS[lake]);
      this.geoCache.set(lake, geo);
    }
    return geo;
  }

  private buildLockComplexSnapshot(lake: LakeId, envLock: EnvLockStateFrame): LockComplexSnapshot | undefined {
    const config: LockComplexConfig | null =
      lake === 'soo' ? SOO_LOCK_CONFIG : lake === 'michigan' ? CHICAGO_LOCK_CONFIG : null;
    if (!config || envLock.chambers.length === 0) return undefined;

    const locks: LockChamberSnapshot[] = envLock.chambers.map((ch) => {
      const spec = config.specs[ch.id];
      return {
        id: ch.id,
        name: spec?.name ?? ch.id,
        lengthM: spec?.lengthM ?? 365.8,
        widthM: spec?.widthM ?? 33.5,
        sillDepthM: spec?.sillDepthM ?? 9.75,
        tCenterM: spec?.tCenterM ?? 0,
        stopMarginM: spec?.stopMarginM ?? 15,
        phase: ch.phase,
        direction: ch.direction,
        waterElevationM: ch.waterElevationM,
        westGateOpen: ch.westGateOpen,
        eastGateOpen: ch.eastGateOpen,
        westSignal: ch.westSignal,
        eastSignal: ch.eastSignal,
        progress: ch.progress,
        remainingS: ch.remainingS,
        moored: ch.moored,
      };
    });

    return {
      complexId: config.complexId,
      title: config.title,
      irlNote: config.irlNote,
      originEast: config.originEast,
      originNorth: config.originNorth,
      originHeadingDeg: config.headingDeg,
      westPoolM: config.westPoolM,
      eastPoolM: config.eastPoolM,
      upperPoolM: Math.max(config.westPoolM, config.eastPoolM),
      lowerPoolM: Math.min(config.westPoolM, config.eastPoolM),
      posDirLabel: config.posDirLabel,
      negDirLabel: config.negDirLabel,
      hudRevealDistM: config.hudRevealDistM,
      transferDurationS: config.transferDurationS,
      activeLockId: envLock.activeLockId ?? config.defaultLockId,
      locks,
      clearance: null,
      mooringLines: [],
    };
  }

  private isSecondaryBarge(
    cat: CatalogEntryWireRecord | undefined,
    netId: number,
    coupledBargeNetIds?: ReadonlySet<number>,
  ): boolean {
    const secondaryNetId = this.sessionInfo?.netIds[1];
    if (secondaryNetId !== undefined && netId === secondaryNetId) return true;
    if (coupledBargeNetIds?.has(netId)) return true;
    if (!cat) return false;
    if (cat.vesselId.endsWith('-barge') || cat.vesselId.endsWith(':barge')) return true;
    if (cat.coupling !== undefined && cat.mateNetId !== undefined) {
      if (cat.defId.includes('barge')) return true;
      const mate = this.catalog.get(cat.mateNetId);
      if (mate && cat.lengthM > mate.lengthM) return true;
    }
    return false;
  }

  private synthesizeWorldSnapshot(frame: LocalSnapshotFrame): WorldSnapshot {
    const geo = this.getGeo(frame.lake);
    const env = this.latestEnvironment ?? new Environment('moderate', 20261204, frame.lake);
    const envLock = this.latestEnvLock;
    const primaryNetId = this.sessionInfo?.netIds[0];
    const secondaryNetId = this.sessionInfo?.netIds[1];
    const primaryCat = primaryNetId !== undefined ? this.catalog.get(primaryNetId) : undefined;
    const coupledBargeNetIds = new Set<number>(frame.couplings.map((c) => c.bargeNetId));
    const mapVesselId = (netId: number, fallbackId?: string): string => {
      if (primaryNetId !== undefined && netId === primaryNetId) return 'player';
      if (secondaryNetId !== undefined && netId === secondaryNetId) return 'player-barge';
      return fallbackId ?? `net:${netId}`;
    };

    const aisMap = new Map<number, AisContactSnapshot>();
    if (this.latestAisDigest) {
      for (const ais of this.latestAisDigest.vessels) {
        const cat = this.catalog.get(ais.netId);
        if (this.catalog.size > 0 && !cat) continue;
        const isSelf = primaryNetId !== undefined && ais.netId === primaryNetId;
        const isBarge = this.isSecondaryBarge(cat, ais.netId, coupledBargeNetIds);
        aisMap.set(ais.netId, {
          id: mapVesselId(ais.netId, cat?.vesselId),
          netId: ais.netId,
          defId: cat?.defId ?? SIM_CONSTANTS.defaultVesselId,
          ...(cat?.ownerName ? { ownerName: cat.ownerName } : {}),
          ...(cat?.isNpc ? { isNpc: true } : {}),
          ...(isSelf ? { isSelf: true } : {}),
          ...(isBarge ? { isBarge: true } : {}),
          east: ais.east,
          north: ais.north,
          cog: ais.cog,
          sog: ais.sog,
          lengthM: cat?.lengthM ?? 222.2,
          beamM: cat?.beamM ?? 22.9,
          ...((ais.navFlags & 0x01) !== 0 ? { isGrounded: true } : {}),
        });
      }
    }

    const vessels: VesselSnapshot[] = frame.vessels.map((v) => {
      const cat = this.catalog.get(v.netId);
      const { lat, lon } = geo.toLatLon(v.east, v.north);
      const sinH = Math.sin(v.heading);
      const cosH = Math.cos(v.heading);
      const ve = v.u * sinH + v.v * cosH;
      const vn = v.u * cosH - v.v * sinH;
      const sog = Math.hypot(ve, vn);
      const cog = sog > 0.01 ? ((Math.atan2(ve, vn) % TWO_PI) + TWO_PI) % TWO_PI : v.heading;
      const id = mapVesselId(v.netId, cat?.vesselId);
      const isGrounded = (v.stateFlags & 0x01) !== 0;
      const isSelf = primaryNetId !== undefined && v.netId === primaryNetId;
      const isBarge = this.isSecondaryBarge(cat, v.netId, coupledBargeNetIds);

      aisMap.set(v.netId, {
        id,
        netId: v.netId,
        defId: cat?.defId ?? SIM_CONSTANTS.defaultVesselId,
        ...(cat?.ownerName ? { ownerName: cat.ownerName } : {}),
        ...(cat?.isNpc ? { isNpc: true } : {}),
        ...(isSelf ? { isSelf: true } : {}),
        ...(isBarge ? { isBarge: true } : {}),
        east: v.east,
        north: v.north,
        cog,
        sog,
        lengthM: cat?.lengthM ?? 222.2,
        beamM: cat?.beamM ?? 22.9,
        ...(isGrounded ? { isGrounded: true } : {}),
      });

      return {
        id,
        defId: cat?.defId ?? SIM_CONSTANTS.defaultVesselId,
        lengthM: cat?.lengthM ?? 222.2,
        beamM: cat?.beamM ?? 22.9,
        ...(cat?.isNpc ? { isNpc: true } : {}),
        ...(cat?.ownerName ? { ownerName: cat.ownerName } : {}),
        east: v.east,
        north: v.north,
        lat,
        lon,
        heading: v.heading,
        u: v.u,
        v: v.v,
        r: v.r,
        sog,
        cog,
        heave: v.heave,
        surfaceY: v.surfaceY,
        pitch: v.pitch,
        roll: v.roll,
        draft: cat?.draftM ?? 7.5,
        depth: null,
        ukc: null,
        squat: 0,
        damage: {
          hullIntegrity: v.hullIntegrity,
          floodFraction: v.floodFraction,
          girderStress: v.girderStress,
          girderHogging: (v.stateFlags & 0x08) !== 0,
          structuralFatigue: 0,
          isGrounded,
          isBroken: (v.stateFlags & 0x02) !== 0,
          isSunk: (v.stateFlags & 0x04) !== 0,
        },
        rpm: [v.rpm0, v.rpm1],
        rudder: [v.rudder0],
        thruster: v.thruster,
        input: {
          throttle: v.cmdThrottle,
          rudder: v.cmdRudderNorm,
          thruster: v.thruster,
        },
      };
    });

    const couplings: CouplingSnapshot[] = frame.couplings.map((c) => {
      const tugCat = this.catalog.get(c.tugNetId);
      const bargeCat = this.catalog.get(c.bargeNetId);
      return {
        type: c.type,
        status: c.status,
        tugId: mapVesselId(c.tugNetId, tugCat?.vesselId),
        bargeId: mapVesselId(c.bargeNetId, bargeCat?.vesselId),
        loadRatio: c.loadRatio,
        forceN: 0,
        relPitchRad: c.relPitchRad,
        fatigue: c.fatigue,
      };
    });

    const lockSnap = envLock ? this.buildLockComplexSnapshot(frame.lake, envLock) : undefined;
    const aisContacts: AisContactSnapshot[] = Array.from(aisMap.values());

    return {
      simTime: frame.simTimeMs / 1000,
      timeScale: this.shardTimeScale,
      paused: false,
      weatherId: env.preset.id,
      hsM: frame.localHsM,
      windKn: env.preset.windKn,
      windFromDeg: env.preset.windFromDeg,
      waterLevelM: envLock?.waterLevelM ?? 0,
      loadId: primaryCat?.loadId ?? SIM_CONSTANTS.defaultLoadId,
      vessels,
      couplings,
      aisContacts,
      ...(lockSnap ? { locks: lockSnap } : {}),
    };
  }
}
