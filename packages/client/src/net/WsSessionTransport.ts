// Online SimSessionTransport over binary WebSocket using the shared @shipsim/sim-core wire codec.

import {
  BerthSystem,
  DEFAULT_BERTHS,
  Geo,
  LAKE_ORIGINS,
  OP_AIS_DIGEST,
  OP_CATALOG_DELTA,
  OP_CLOCK_PONG,
  OP_ENV_LOCK_STATE,
  OP_HARBOR_STATE,
  OP_LOCAL_SNAPSHOT,
  OP_TORPEDO_STATE,
  SIM_CONSTANTS,
  STATE_HORN_ACTIVE,
  STATE_SEARCHLIGHT_ON,
  computeCapacityTonsForDraftFactor,
  decodeAisDigest,
  decodeCatalogDelta,
  decodeClockPong,
  decodeEnvLockState,
  decodeHarborState,
  decodeLocalSnapshot,
  decodeTorpedoState,
  encodeClockPing,
  encodeCommand,
  encodeControlIntent,
  getVesselCargoSpec,
  unpackCargoWireBytes,
  type AisDigestFrame,
  type CatalogDeltaFrame,
  type CatalogEntryWireRecord,
  type ClientCommand,
  type EnvLockStateFrame,
  type HarborStateFrame,
  type LakeId,
  type LocalSnapshotFrame,
  type SimSessionTransport,
  type TorpedoStateFrame,
  type WaveFieldInfo,
} from '@shipsim/sim-core';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
import type {
  AisContactSnapshot,
  CargoHoldSnapshot,
  ContractsSnapshot,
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
import { WELLAND_LOCK_CONFIG } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { BALLAST_DRAFT_FACTOR } from '@shipsim/sim-core/sim/vessel/Loading';
import { ClockSync } from './ClockSync';

const CLOCK_PING_INTERVAL_MS = 2000;
const TWO_PI = Math.PI * 2;
const SINGLE_SHAFT_DEF_IDS = new Set(['edmund-fitzgerald', 'wilfred-sykes', 'ss-chad']);

export interface WsJoinOptions {
  lake?: LakeId;
  defId?: string;
  spawnId?: string;
  loadId?: LoadConditionId;
  sessionToken?: string;
  handoffToken?: string;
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
  private readonly berthSystems = new Map<LakeId, BerthSystem>();

  private sessionInfo: WsJoinedSessionInfo | null = null;
  private sessionToken: string | null = null;
  private lastJoinOptions: WsJoinOptions | null = null;
  private shardTimeScale = 2;
  private latestEnvLock: EnvLockStateFrame | null = null;
  private latestHarborState: HarborStateFrame | null = null;
  private latestTorpedoState: TorpedoStateFrame | null = null;
  private latestContracts: ContractsSnapshot | null = null;
  private latestAisDigest: AisDigestFrame | null = null;
  private readonly pendingHandoffResolvers = new Map<LakeId, ((token: string | null) => void)[]>();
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
  private simEventCb: (ev: SimEvent) => void = () => {};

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
      ...(opts.handoffToken ? { handoffToken: opts.handoffToken } : {}),
      ...(this.sessionToken ? { sessionToken: this.sessionToken } : {}),
    };
    this.sendOrQueue(JSON.stringify(payload));
  }

  sendJsonCommand(command: string, payload: Record<string, unknown> = {}): void {
    this.sendOrQueue(JSON.stringify({ type: 'command', command, ...payload }));
  }

  requestPortalHandoff(toLake: LakeId, timeoutMs = 4_000): Promise<string | null> {
    if (this.ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    return new Promise((resolve) => {
      const list = this.pendingHandoffResolvers.get(toLake) ?? [];
      const timer = setTimeout(() => {
        const cur = this.pendingHandoffResolvers.get(toLake);
        if (cur) {
          const idx = cur.indexOf(done);
          if (idx >= 0) cur.splice(idx, 1);
        }
        resolve(null);
      }, timeoutMs);
      const done = (token: string | null) => {
        clearTimeout(timer);
        resolve(token);
      };
      list.push(done);
      this.pendingHandoffResolvers.set(toLake, list);
      this.sendJsonCommand('requestPortalHandoff', { toLake });
    });
  }

  sendCommand(cmd: ClientCommand): void {
    this.sendOrQueue(encodeCommand(cmd));
  }

  sendControlIntent(seq: number, clientTimeMs: number, input: ControlInput, flags = 0): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    const buf = encodeControlIntent(seq, clientTimeMs, input, flags);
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

  onSimEvent(cb: (ev: SimEvent) => void): void {
    this.simEventCb = cb;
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

    if (msg.type === 'contractState' && msg.contracts && typeof msg.contracts === 'object') {
      this.latestContracts = msg.contracts as ContractsSnapshot;
      if (this.latestWorldSnapshot) {
        this.latestWorldSnapshot = { ...this.latestWorldSnapshot, contracts: this.latestContracts };
        if (this.hasFullSnapshotCb) {
          this.fullSnapshotCb(this.latestWorldSnapshot);
        }
      }
      return;
    }

    if (msg.type === 'simEvent' && msg.event && typeof msg.event === 'object') {
      this.simEventCb(msg.event as SimEvent);
      return;
    }

    if (msg.type === 'portalHandoffReady' && typeof msg.toLake === 'string') {
      const token = typeof msg.handoffToken === 'string' ? msg.handoffToken : null;
      const list = this.pendingHandoffResolvers.get(msg.toLake as LakeId);
      if (list) {
        this.pendingHandoffResolvers.delete(msg.toLake as LakeId);
        for (const fn of list) fn(token);
      }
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
          this.latestTorpedoState = null;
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
        if (this.latestEnvironment && envState.timeOfDayId !== undefined) {
          this.latestEnvironment.setAtmosphere({
            timeOfDayId: envState.timeOfDayId,
            fogId: envState.fogId ?? 'auto',
            ...(envState.solarHour !== undefined ? { customSolarHour: envState.solarHour } : {}),
            locked: envState.atmosphereLocked ?? true,
          });
        }
        this.envLockStateCb(envState);
        break;
      }
      case OP_CLOCK_PONG: {
        const { clientSendMs, serverSimTimeS } = decodeClockPong(buf);
        this.clockSync.recordPong(clientSendMs, serverSimTimeS);
        break;
      }
      case OP_HARBOR_STATE: {
        const harborState = decodeHarborState(buf);
        this.latestHarborState = harborState;
        break;
      }
      case OP_TORPEDO_STATE: {
        const torpState = decodeTorpedoState(buf);
        this.latestTorpedoState = torpState;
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

  private getBerthSystem(lake: LakeId): BerthSystem {
    let sys = this.berthSystems.get(lake);
    if (!sys) {
      sys = new BerthSystem(lake, this.getGeo(lake));
      this.berthSystems.set(lake, sys);
    }
    return sys;
  }

  private buildLockComplexSnapshot(lake: LakeId, envLock: EnvLockStateFrame): LockComplexSnapshot | undefined {
    const config: LockComplexConfig | null =
      lake === 'soo'
        ? SOO_LOCK_CONFIG
        : lake === 'michigan'
          ? CHICAGO_LOCK_CONFIG
          : lake === 'welland'
            ? WELLAND_LOCK_CONFIG
            : null;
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
        ...(spec?.frame
          ? {
              originEast: spec.frame.originEast,
              originNorth: spec.frame.originNorth,
              headingDeg: spec.frame.headingDeg,
            }
          : {}),
        ...(spec?.negPoolM !== undefined ? { negPoolM: spec.negPoolM } : {}),
        ...(spec?.posPoolM !== undefined ? { posPoolM: spec.posPoolM } : {}),
        ...(spec?.parallelGroupIds ? { parallelGroupIds: spec.parallelGroupIds } : {}),
      };
    });

    const activeLockId = envLock.activeLockId ?? config.defaultLockId;
    const activeSpec = config.specs[activeLockId];
    const activeFrame = activeSpec?.frame ?? config;
    const westPoolM = activeSpec?.negPoolM ?? config.westPoolM;
    const eastPoolM = activeSpec?.posPoolM ?? config.eastPoolM;

    return {
      complexId: config.complexId,
      title: config.complexId === 'welland' && activeSpec ? activeSpec.name : config.title,
      irlNote: config.irlNote,
      originEast: activeFrame.originEast,
      originNorth: activeFrame.originNorth,
      originHeadingDeg: activeFrame.headingDeg,
      westPoolM,
      eastPoolM,
      upperPoolM: Math.max(westPoolM, eastPoolM),
      lowerPoolM: Math.min(westPoolM, eastPoolM),
      posDirLabel: config.posDirLabel,
      negDirLabel: config.negDirLabel,
      hudRevealDistM: config.hudRevealDistM,
      transferDurationS: activeSpec?.transferDurationS ?? config.transferDurationS,
      activeLockId,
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

      const defId = cat?.defId ?? SIM_CONSTANTS.defaultVesselId;
      const cargoSpec = getVesselCargoSpec(defId);
      const hasCargoWire =
        cargoSpec.eligible && ((v.cargoFlags ?? 0) !== 0 || (v.cargoFillQ ?? 0) !== 0);
      const unpackedCargo = hasCargoWire
        ? unpackCargoWireBytes(v.cargoFillQ ?? 0, v.cargoFlags ?? 0)
        : null;
      const liveDraft = unpackedCargo
        ? +(
            cargoSpec.designDraftM *
            (BALLAST_DRAFT_FACTOR +
              (unpackedCargo.targetDraftFactor - BALLAST_DRAFT_FACTOR) * unpackedCargo.fillFrac)
          ).toFixed(4)
        : (cat?.draftM ?? 7.5);

      return {
        id,
        defId,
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
        draft: liveDraft,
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
        rpm:
          defId === 'great-lakes-barge'
            ? []
            : SINGLE_SHAFT_DEF_IDS.has(defId) || defId.startsWith('rec-')
              ? [v.rpm0]
              : [v.rpm0, v.rpm1],
        rudder: [v.rudder0],
        thruster: v.thruster,
        input: {
          throttle: v.cmdThrottle,
          rudder: v.cmdRudderNorm,
          thruster: v.thruster,
        },
        ...(unpackedCargo
          ? {
              cargoFillFrac: unpackedCargo.fillFrac,
              commodityId: unpackedCargo.commodityId,
              cargoTransferMode: unpackedCargo.transferMode,
              cargoTargetDraftFactor: unpackedCargo.targetDraftFactor,
              ...(unpackedCargo.pausedUkc ? { cargoPaused: true } : {}),
            }
          : {}),
        ...((v.stateFlags & STATE_HORN_ACTIVE) !== 0 ? { hornActive: true } : {}),
        ...((v.stateFlags & STATE_SEARCHLIGHT_ON) !== 0 ? { searchlightOn: true } : {}),
        ...(v.searchlightYawRad !== undefined ? { searchlightYawRad: v.searchlightYawRad } : {}),
        ...(v.searchlightPitchRad !== undefined ? { searchlightPitchRad: v.searchlightPitchRad } : {}),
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

    // Mirror authoritative 0x15 harbor occupancy & compute client-side clearance + 3D mooring lines.
    const berthSys = this.getBerthSystem(frame.lake);
    if (this.latestHarborState && this.latestHarborState.lake === frame.lake) {
      const occRecords = this.latestHarborState.occupied
        .map((rec) => {
          const spec = DEFAULT_BERTHS[rec.berthIdx];
          if (!spec) return null;
          const cat = this.catalog.get(rec.mooredNetId);
          return {
            berthId: spec.id,
            actorId: cat?.ownerActorId ?? null,
            vesselId: mapVesselId(rec.mooredNetId, cat?.vesselId),
            ownerName: cat?.ownerName,
            maxLineLoadRatio: rec.lineLoadRatio,
            touchSpeedMs: rec.touchSpeedMs,
          };
        })
        .filter((r): r is NonNullable<typeof r> => r !== null);
      berthSys.applyExternalOccupancy(occRecords);
    }

    const poses = vessels.map((v) => ({
      id: v.id,
      east: v.east,
      north: v.north,
      psi: v.heading,
      u: v.u,
      v: v.v,
      r: v.r,
      L: v.lengthM,
      B: v.beamM,
      massKg: Math.max(v.lengthM * v.beamM * v.draft * 800, 100_000),
      surfaceY: v.surfaceY,
      heave: v.heave,
    }));
    berthSys.rebuildExternalLines(poses);
    const viewerActorId = this.sessionInfo?.actorId ?? 'player';
    const viewerPose = poses.find((p) => p.id === 'player-barge') ?? poses.find((p) => p.id === 'player');
    const isHawserBarge = couplings.some((c) => c.tugId === 'player' && c.type === 'hawser');
    const harborSnap = berthSys.snapshotForActor(viewerActorId, viewerPose, isHawserBarge);
    const waterLevelM = envLock?.waterLevelM ?? 0;

    let cargoSnap: CargoHoldSnapshot | undefined;
    const cargoTargetSnap =
      vessels.find((v) => v.id === 'player-barge') ?? vessels.find((v) => v.id === 'player');
    if (cargoTargetSnap) {
      const cargoSpec = getVesselCargoSpec(cargoTargetSnap.defId);
      const fillFrac = cargoTargetSnap.cargoFillFrac ?? 0;
      const targetDraftFactor = cargoTargetSnap.cargoTargetDraftFactor ?? 1.0;
      const transferMode = cargoTargetSnap.cargoTransferMode ?? 'idle';
      const mooredBerth = harborSnap.clearance?.isMoored
        ? berthSys.getBerth(harborSnap.clearance.berthId)?.spec
        : undefined;
      const capacityTons = computeCapacityTonsForDraftFactor(cargoSpec, targetDraftFactor);
      const ballastDraftM = +(cargoSpec.designDraftM * BALLAST_DRAFT_FACTOR).toFixed(2);
      const targetDraftM =
        transferMode === 'unloading'
          ? ballastDraftM
          : +(cargoSpec.designDraftM * targetDraftFactor).toFixed(2);
      const estUkcM = mooredBerth ? +(mooredBerth.dredgedDepthM + waterLevelM - cargoTargetSnap.draft).toFixed(2) : null;
      cargoSnap = {
        eligible: cargoSpec.eligible,
        vesselId: cargoTargetSnap.id,
        defId: cargoTargetSnap.defId,
        commodityId: cargoTargetSnap.commodityId ?? null,
        fillFrac,
        cargoTons: Math.round(capacityTons * fillFrac),
        capacityTons,
        targetDraftFactor,
        transferMode,
        transferBerthId: transferMode !== 'idle' && mooredBerth ? mooredBerth.id : null,
        transferRateTps: mooredBerth?.transferRateTps ?? 0,
        ballastDraftM,
        currentDraftM: cargoTargetSnap.draft,
        targetDraftM,
        ukcM: estUkcM,
        ...(cargoTargetSnap.cargoPaused ? { pausedReason: 'MIN UKC REACHED' } : {}),
        availableLoads: mooredBerth ? [...mooredBerth.loads] : [],
        availableUnloads: mooredBerth ? [...mooredBerth.unloads] : [],
      };
    }

    return {
      simTime: frame.simTimeMs / 1000,
      timeScale: this.shardTimeScale,
      paused: false,
      weatherId: env.preset.id,
      hsM: frame.localHsM,
      windKn: env.preset.windKn,
      windFromDeg: env.preset.windFromDeg,
      waterLevelM,
      loadId: primaryCat?.loadId ?? SIM_CONSTANTS.defaultLoadId,
      vessels,
      couplings,
      aisContacts,
      atmosphere: env.getAtmosphere(frame.simTimeMs / 1000),
      ...(lockSnap ? { locks: lockSnap } : {}),
      harbor: harborSnap,
      ...(cargoSnap ? { cargo: cargoSnap } : {}),
      ...(this.latestContracts ? { contracts: this.latestContracts } : {}),
      ...(this.latestTorpedoState && this.latestTorpedoState.torpedoes.length > 0
        ? { torpedoes: this.latestTorpedoState.torpedoes }
        : {}),
      ...(this.latestTorpedoState && this.latestTorpedoState.explosions.length > 0
        ? { explosions: this.latestTorpedoState.explosions }
        : {}),
      ...(this.latestTorpedoState?.status ? { torpedoStatus: this.latestTorpedoState.status } : {}),
    };
  }
}
