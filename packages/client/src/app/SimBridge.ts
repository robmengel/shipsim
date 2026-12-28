// Main-thread bridge over SimSessionTransport + Cubic Hermite SnapshotBuffer.

import {
  getBerthIndexById,
  type ChallengeSpec,
  type FogVisibilityId,
  type TimeOfDayId,
  type WaveFieldInfo,
} from '@shipsim/sim-core';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
import type { MainToWorker, NpcFleetEntry, SpawnSpec, TugBargeSpawnConfig } from '@shipsim/sim-core/shared/messages';
import type {
  CargoActionKind,
  ContractActionKind,
  ControlInput,
  LoadConditionId,
  LockId,
  SavedWorldState,
  TorpedoSnapshot,
  TorpedoTubeEnd,
  VesselSnapshot,
  WorldSnapshot,
} from '@shipsim/sim-core/shared/types';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { CommodityId } from '@shipsim/sim-core/sim/world/Ports';
import { SnapshotBuffer } from '../net/SnapshotBuffer';
import { WorkerSessionTransport } from '../net/WorkerSessionTransport';
import { WsSessionTransport, type WsJoinOptions } from '../net/WsSessionTransport';

export type { WaveFieldInfo };
export type VesselTarget = VesselDefinition | TugBargeSpawnConfig;

function isTugBargeTarget(t: VesselTarget): t is TugBargeSpawnConfig {
  return 'coupling' in t;
}

const DISCOVERY_TIMEOUT_MS = 4_000;
const HANDSHAKE_TIMEOUT_MS = 6_000;
const RECONNECT_DELAYS_MS = [1_500, 3_000, 5_000, 8_000, 12_000] as const;
const MAX_RECONNECT_WINDOW_MS = 85_000;

interface MultiplayerIntent {
  enabled: boolean;
  explicitUrl: string | null;
}

interface SavedInitCall {
  lake: LakeId;
  target: VesselTarget;
  spawn: SpawnSpec;
  bathymetryUrl?: string;
  weather?: WeatherId;
  timeOfDayId?: TimeOfDayId;
  fogId?: FogVisibilityId;
  loadId?: LoadConditionId;
  waterLevelM?: number;
  restoreState?: SavedWorldState;
  playerChoiceId?: string;
  fleet?: NpcFleetEntry[];
  channelWaypoints?: { lat: number; lon: number }[];
  seed?: number;
}

function isLocalOrLanHost(host: string): boolean {
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
    return true;
  }
  if (/^10\.\d+\.\d+\.\d+$/.test(host) || /^192\.168\.\d+\.\d+$/.test(host)) {
    return true;
  }
  const m172 = /^172\.(\d+)\.\d+\.\d+$/.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

/** Parses ?mp=1 / ?mp=ws://... / ?server=wss://... without guessing :8080 on static HTTPS hosts. */
function resolveMultiplayerIntent(): MultiplayerIntent {
  if (typeof window === 'undefined') return { enabled: false, explicitUrl: null };
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('server') ?? params.get('mp') ?? params.get('multiplayer');
  if (!raw || raw === '0' || raw === 'false') return { enabled: false, explicitUrl: null };
  if (raw.startsWith('ws://') || raw.startsWith('wss://')) {
    return { enabled: true, explicitUrl: raw };
  }
  const host = window.location.hostname || 'localhost';
  if (window.location.protocol === 'http:' && isLocalOrLanHost(host)) {
    return { enabled: true, explicitUrl: `ws://${host}:8080` };
  }
  // Hosted HTTPS deployment (e.g. shipsim.pages.dev/?mp=1): discover active Quick Tunnel via /api/mp-server.
  return { enabled: true, explicitUrl: null };
}

const DEFAULT_STATIC_MP_URL = 'wss://shipsim-mp.tail93925b.ts.net';

async function discoverPublishedWsUrl(): Promise<string | null> {
  const envFallback =
    (import.meta.env?.VITE_MP_SERVER_URL as string | undefined)?.trim() || DEFAULT_STATIC_MP_URL;
  if (typeof fetch === 'undefined') return envFallback;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), DISCOVERY_TIMEOUT_MS);
  try {
    const res = await fetch('/api/mp-server', {
      cache: 'no-store',
      signal: ctrl.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as { wsUrl?: unknown; online?: unknown };
      if (typeof data.wsUrl === 'string' && (data.wsUrl.startsWith('wss://') || data.wsUrl.startsWith('ws://'))) {
        return data.wsUrl;
      }
    }
  } catch {
    // Discovery endpoint unavailable or timed out; try build-time env fallback if present.
  } finally {
    clearTimeout(timer);
  }
  return envFallback;
}

export class SimBridge {
  private mpEnabled: boolean;
  private readonly explicitWsUrl: string | null;
  private workerTransport: WorkerSessionTransport | null = null;
  private wsTransport: WsSessionTransport | null = null;
  private readonly buffer = new SnapshotBuffer();
  private controlSeq = 0;
  private onlineConnectGen = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private activeServerUrl: string | null = null;
  private onlineSessionToken: string | null = null;
  private onlineLake: LakeId = 'stclair';
  private onlineDefId?: string;
  private onlineSpawnId?: string;
  private onlineLoadId?: LoadConditionId;
  private onlineUsername?: string;
  private savedInit: SavedInitCall | null = null;
  private pendingPortalHandoff: { toLake: LakeId; handoffToken: string } | null = null;
  onWaveField: (info: WaveFieldInfo) => void = () => {};
  onModeChanged?: (isOnline: boolean) => void;
  onPlayerEvent?: (ev: { kind: 'join' | 'leave'; username: string; defId: string }) => void;
  onSimEvent?: (ev: SimEvent) => void;

  constructor(wsUrl?: string | null, username?: string) {
    if (username !== undefined) {
      this.setUsername(username);
    }
    if (wsUrl !== undefined) {
      this.mpEnabled = wsUrl !== null;
      this.explicitWsUrl = wsUrl;
    } else {
      const intent = resolveMultiplayerIntent();
      this.mpEnabled = intent.enabled;
      this.explicitWsUrl = intent.explicitUrl;
    }

    if (this.mpEnabled) {
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => {
          this.clearReconnectTimer();
          this.wsTransport?.leave();
          this.wsTransport = null;
        });
      }
    } else {
      this.ensureWorkerTransport();
    }
  }

  get isOnline(): boolean {
    return this.mpEnabled;
  }

  setUsername(username: string): void {
    const trimmed = username.trim().slice(0, 16);
    this.onlineUsername = trimmed || undefined;
  }

  getActiveServerUrl(): string | null {
    return this.activeServerUrl ?? this.explicitWsUrl;
  }

  getPingMs(): number {
    return this.wsTransport?.clockSync.getMinRttMs() ?? 0;
  }

  leaveOnline(): void {
    this.clearReconnectTimer();
    this.wsTransport?.leave();
    this.wsTransport = null;
    this.activeServerUrl = null;
  }

  private ensureWorkerTransport(): WorkerSessionTransport {
    if (!this.workerTransport) {
      this.workerTransport = new WorkerSessionTransport();
      this.workerTransport.onWaveField((info) => this.onWaveField(info));
      this.workerTransport.onFullSnapshot((snap) => this.buffer.push(snap, performance.now()));
      this.workerTransport.onSimEvent((ev) => this.onSimEvent?.(ev));
    }
    return this.workerTransport;
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async resolveWsUrl(): Promise<string | null> {
    if (this.explicitWsUrl) return this.explicitWsUrl;
    return discoverPublishedWsUrl();
  }

  private fallbackToOffline(reason: string): Promise<WaveFieldInfo> {
    console.warn(`[SimBridge] ${reason} — falling back to single-player offline mode.`);
    this.clearReconnectTimer();
    this.wsTransport?.disconnect();
    this.wsTransport = null;
    this.activeServerUrl = null;
    this.mpEnabled = false;
    this.onModeChanged?.(false);
    const worker = this.ensureWorkerTransport();
    if (!this.savedInit) {
      return Promise.resolve({ waveComponents: [], hsM: 0, seed: 0 });
    }
    return this.initOffline(worker, this.savedInit);
  }

  private initOffline(worker: WorkerSessionTransport, p: SavedInitCall): Promise<WaveFieldInfo> {
    this.buffer.clear();
    return new Promise((resolve) => {
      worker.onReady(resolve);
      this.send({
        type: 'init',
        lake: p.lake,
        ...(p.playerChoiceId ? { playerChoiceId: p.playerChoiceId } : {}),
        ...(isTugBargeTarget(p.target) ? { tugBarge: p.target } : { vessel: p.target }),
        ...(p.fleet ? { fleet: p.fleet } : {}),
        ...(p.channelWaypoints ? { channelWaypoints: p.channelWaypoints } : {}),
        spawn: p.spawn,
        bathymetryUrl: p.bathymetryUrl,
        weather: p.weather,
        ...(p.timeOfDayId ? { timeOfDayId: p.timeOfDayId } : {}),
        ...(p.fogId ? { fogId: p.fogId } : {}),
        loadId: p.loadId,
        waterLevelM: p.waterLevelM,
        ...(p.seed !== undefined ? { seed: p.seed } : {}),
        ...(p.restoreState ? { restoreState: p.restoreState } : {}),
      });
    });
  }

  private openOnlineAttempt(
    wsUrl: string,
    joinOpts: WsJoinOptions,
    gen: number,
  ): Promise<WaveFieldInfo | null> {
    return new Promise((resolve) => {
      let settled = false;
      const transport = new WsSessionTransport(wsUrl, joinOpts);
      this.wsTransport = transport;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        transport.disconnect();
        if (this.wsTransport === transport) this.wsTransport = null;
        resolve(null);
      }, HANDSHAKE_TIMEOUT_MS);

      transport.onJoined((info) => {
        if (info.sessionToken) {
          this.onlineSessionToken = info.sessionToken;
        }
      });

      transport.onFullSnapshot((snap) => this.buffer.push(snap, performance.now()));
      transport.onPlayerEvent((ev) => this.onPlayerEvent?.(ev));
      transport.onSimEvent((ev) => this.onSimEvent?.(ev));
      transport.onError((err) => console.warn('[SimBridge online error]', err.code ?? '', err.message));

      transport.onWaveField((info) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.activeServerUrl = wsUrl;
          resolve(info);
        }
        this.onWaveField(info);
      });

      transport.onClose((intentional) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (this.wsTransport === transport) this.wsTransport = null;
          resolve(null);
          return;
        }
        if (!intentional && gen === this.onlineConnectGen && this.mpEnabled) {
          const token = transport.getSessionInfo()?.sessionToken ?? this.onlineSessionToken;
          if (token) this.onlineSessionToken = token;
          console.warn('[SimBridge] Connection lost (possible IP/tunnel rotation); attempting auto-reconnect...');
          this.scheduleReconnect(gen, Date.now(), 0);
        }
      });
    });
  }

  private scheduleReconnect(gen: number, startedAtMs: number, attemptIdx: number): void {
    this.clearReconnectTimer();
    if (!this.mpEnabled || gen !== this.onlineConnectGen) return;
    if (Date.now() - startedAtMs > MAX_RECONNECT_WINDOW_MS) {
      void this.fallbackToOffline('Multiplayer reconnect grace window expired');
      return;
    }

    const delayMs = RECONNECT_DELAYS_MS[Math.min(attemptIdx, RECONNECT_DELAYS_MS.length - 1)]!;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.mpEnabled || gen !== this.onlineConnectGen) return;

      const freshUrl = await this.resolveWsUrl();
      if (!freshUrl || gen !== this.onlineConnectGen) {
        this.scheduleReconnect(gen, startedAtMs, attemptIdx + 1);
        return;
      }

      const info = await this.openOnlineAttempt(
        freshUrl,
        {
          lake: this.onlineLake,
          ...(this.onlineDefId ? { defId: this.onlineDefId } : {}),
          ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
          ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
          ...(this.onlineUsername ? { username: this.onlineUsername } : {}),
          ...(this.onlineSessionToken ? { sessionToken: this.onlineSessionToken } : {}),
        },
        gen,
      );

      if (!info && gen === this.onlineConnectGen && this.mpEnabled) {
        this.scheduleReconnect(gen, startedAtMs, attemptIdx + 1);
      } else if (info) {
        console.info('[SimBridge] Reconnected to multiplayer shard.');
      }
    }, delayMs);
  }

  private async connectOnline(joinOpts: WsJoinOptions, allowOfflineFallback: boolean): Promise<WaveFieldInfo> {
    const gen = ++this.onlineConnectGen;
    this.clearReconnectTimer();
    this.wsTransport?.leave();
    this.wsTransport = null;
    this.onlineSessionToken = joinOpts.sessionToken ?? null;
    this.buffer.clear();

    if (typeof document !== 'undefined' && (document as Document & { prerendering?: boolean }).prerendering) {
      await new Promise<void>((resolve) => {
        document.addEventListener('prerenderingchange', () => resolve(), { once: true });
      });
      if (gen !== this.onlineConnectGen) {
        return { waveComponents: [], hsM: 0, seed: 0 };
      }
    }

    const targetUrl = await this.resolveWsUrl();
    if (gen !== this.onlineConnectGen) {
      return { waveComponents: [], hsM: 0, seed: 0 };
    }
    if (!targetUrl) {
      if (allowOfflineFallback) {
        return this.fallbackToOffline('No active multiplayer tunnel found at /api/mp-server');
      }
      return { waveComponents: [], hsM: 0, seed: 0 };
    }

    const effectiveJoinOpts: WsJoinOptions = {
      ...joinOpts,
      ...(joinOpts.username ?? this.onlineUsername ? { username: joinOpts.username ?? this.onlineUsername } : {}),
    };
    const info = await this.openOnlineAttempt(targetUrl, effectiveJoinOpts, gen);
    if (info) return info;

    if (allowOfflineFallback && gen === this.onlineConnectGen) {
      return this.fallbackToOffline(`Multiplayer server unreachable at ${targetUrl}`);
    }
    return { waveComponents: [], hsM: 0, seed: 0 };
  }

  init(
    lake: LakeId,
    target: VesselTarget,
    spawn: SpawnSpec,
    bathymetryUrl?: string,
    weather?: WeatherId,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    restoreState?: SavedWorldState,
    playerChoiceId?: string,
    fleet?: NpcFleetEntry[],
    channelWaypoints?: { lat: number; lon: number }[],
    seed?: number,
    spawnId?: string,
    atmosphere?: { timeOfDayId?: TimeOfDayId; fogId?: FogVisibilityId },
  ): Promise<WaveFieldInfo> {
    this.savedInit = {
      lake,
      target,
      spawn,
      bathymetryUrl,
      weather,
      ...(atmosphere?.timeOfDayId ? { timeOfDayId: atmosphere.timeOfDayId } : {}),
      ...(atmosphere?.fogId ? { fogId: atmosphere.fogId } : {}),
      loadId,
      waterLevelM,
      restoreState,
      playerChoiceId,
      fleet,
      channelWaypoints,
      seed,
    };

    if (this.mpEnabled) {
      this.onlineLake = lake;
      this.onlineDefId = playerChoiceId;
      this.onlineSpawnId = spawnId;
      this.onlineLoadId = loadId;
      const handoff =
        this.pendingPortalHandoff?.toLake === lake ? this.pendingPortalHandoff : null;
      this.pendingPortalHandoff = null;
      return this.connectOnline(
        {
          lake,
          ...(handoff ? { handoffToken: handoff.handoffToken } : {}),
          ...(playerChoiceId ? { defId: playerChoiceId } : {}),
          ...(spawnId ? { spawnId } : {}),
          ...(loadId ? { loadId } : {}),
          ...(this.onlineUsername ? { username: this.onlineUsername } : {}),
        },
        true,
      );
    }

    return this.initOffline(this.ensureWorkerTransport(), this.savedInit);
  }

  initChallenge(
    spec: ChallengeSpec,
    target: VesselTarget,
    fleet: NpcFleetEntry[],
    bathymetryUrl?: string,
  ): Promise<WaveFieldInfo> {
    if (this.mpEnabled) {
      this.clearReconnectTimer();
      this.wsTransport?.leave();
      this.wsTransport = null;
      this.activeServerUrl = null;
      this.mpEnabled = false;
      this.onModeChanged?.(false);
    }
    this.savedInit = {
      lake: spec.lake,
      target,
      spawn: spec.spawn,
      bathymetryUrl,
      weather: spec.weather.presetId,
      loadId: spec.loadId,
      waterLevelM: spec.waterLevelM,
      playerChoiceId: spec.vesselChoiceId,
      fleet,
      seed: spec.weather.waveSeed,
    };
    const worker = this.ensureWorkerTransport();
    this.buffer.clear();
    return new Promise((resolve) => {
      worker.onReady(resolve);
      this.send({
        type: 'initChallenge',
        spec,
        ...(isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }),
        fleet,
        ...(bathymetryUrl ? { bathymetryUrl } : {}),
      });
    });
  }

  respawn(
    spawn: SpawnSpec,
    target?: VesselTarget,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    playerChoiceId?: string,
    seed?: number,
    spawnId?: string,
  ): void {
    if (this.savedInit) {
      this.savedInit = {
        ...this.savedInit,
        spawn,
        ...(target ? { target } : {}),
        ...(loadId ? { loadId } : {}),
        ...(waterLevelM !== undefined ? { waterLevelM } : {}),
        ...(playerChoiceId ? { playerChoiceId } : {}),
        ...(seed !== undefined ? { seed } : {}),
      };
    }

    if (this.mpEnabled) {
      this.onlineDefId = playerChoiceId ?? this.onlineDefId;
      this.onlineSpawnId = spawnId ?? this.onlineSpawnId;
      this.onlineLoadId = loadId ?? this.onlineLoadId;
      void this.connectOnline(
        {
          lake: this.onlineLake,
          ...(this.onlineDefId ? { defId: this.onlineDefId } : {}),
          ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
          ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
          ...(this.onlineUsername ? { username: this.onlineUsername } : {}),
        },
        false,
      );
      return;
    }

    this.buffer.clear();
    this.send({
      type: 'respawn',
      ...(playerChoiceId ? { playerChoiceId } : {}),
      spawn,
      ...(target ? (isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }) : {}),
      loadId,
      waterLevelM,
      ...(seed !== undefined ? { seed } : {}),
    });
  }

  switchVessel(
    choiceId: string,
    spawn: SpawnSpec,
    target: VesselTarget,
    loadId?: LoadConditionId,
    waterLevelM?: number,
    spawnId?: string,
  ): void {
    if (this.savedInit) {
      this.savedInit = {
        ...this.savedInit,
        playerChoiceId: choiceId,
        spawn,
        target,
        ...(loadId ? { loadId } : {}),
        ...(waterLevelM !== undefined ? { waterLevelM } : {}),
      };
    }

    if (this.mpEnabled) {
      this.onlineDefId = choiceId;
      this.onlineSpawnId = spawnId ?? this.onlineSpawnId;
      this.onlineLoadId = loadId ?? this.onlineLoadId;
      void this.connectOnline(
        {
          lake: this.onlineLake,
          defId: choiceId,
          ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
          ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
          ...(this.onlineUsername ? { username: this.onlineUsername } : {}),
        },
        false,
      );
      return;
    }

    this.buffer.clear();
    this.send({
      type: 'switchVessel',
      choiceId,
      spawn,
      ...(isTugBargeTarget(target) ? { tugBarge: target } : { vessel: target }),
      loadId,
      waterLevelM,
    });
  }

  setWeather(weather: WeatherId, seed?: number): void {
    if (this.mpEnabled) return;
    this.send({ type: 'setWeather', weather, ...(seed !== undefined ? { seed } : {}) });
  }

  setAtmosphere(config: { timeOfDayId?: TimeOfDayId; fogId?: FogVisibilityId }): void {
    if (this.mpEnabled) return;
    if (this.savedInit) {
      if (config.timeOfDayId) this.savedInit.timeOfDayId = config.timeOfDayId;
      if (config.fogId) this.savedInit.fogId = config.fogId;
    }
    this.send({
      type: 'setAtmosphere',
      ...(config.timeOfDayId !== undefined ? { timeOfDayId: config.timeOfDayId } : {}),
      ...(config.fogId !== undefined ? { fogId: config.fogId } : {}),
    });
  }

  setSearchlightAim(yawRad: number, pitchRad: number): void {
    if (this.mpEnabled) {
      this.wsTransport?.sendCommand({ kind: 'setSearchlightAim', yawRad, pitchRad });
      return;
    }
    this.send({ type: 'setSearchlightAim', yawRad, pitchRad });
  }

  setLoad(loadId: LoadConditionId): void {
    if (this.mpEnabled) {
      this.onlineLoadId = loadId;
      this.wsTransport?.sendCommand({ kind: 'setLoadCondition', loadId });
      return;
    }
    this.send({ type: 'setLoad', loadId });
  }

  setWaterLevel(waterLevelM: number): void {
    if (this.mpEnabled) return;
    this.send({ type: 'setWaterLevel', waterLevelM });
  }

  sendControls(input: ControlInput, flags = 0): void {
    this.controlSeq = (this.controlSeq + 1) & 0xffff;
    if (this.mpEnabled) {
      this.wsTransport?.sendControlIntent(this.controlSeq, performance.now(), input, flags);
      return;
    }
    this.workerTransport?.sendControlIntent(this.controlSeq, performance.now(), input, flags);
  }

  toggleCoupling(): void {
    if (this.mpEnabled) {
      this.wsTransport?.sendCommand({ kind: 'toggleCoupling' });
      return;
    }
    this.send({ type: 'toggleCoupling' });
  }

  fireTorpedo(tubeEnd: TorpedoTubeEnd = 'bow', gyroOffsetRad = 0): void {
    if (this.mpEnabled) {
      this.wsTransport?.sendCommand({ kind: 'fireTorpedo', tubeEnd, gyroOffsetRad });
      return;
    }
    this.send({ type: 'fireTorpedo', tubeEnd, gyroOffsetRad });
  }

  sendLockAction(action: 'request' | 'toggleMoor' | 'select', lockId?: LockId): void {
    if (this.mpEnabled) {
      this.wsTransport?.sendCommand({ kind: 'lockAction', action, ...(lockId ? { lockId } : {}) });
      return;
    }
    this.send({ type: 'lockAction', action, lockId });
  }

  sendBerthAction(action: 'toggleMoor' | 'select', berthId?: string): void {
    if (this.mpEnabled) {
      const idx = berthId ? getBerthIndexById(berthId) : -1;
      this.wsTransport?.sendCommand({
        kind: 'berthAction',
        action,
        ...(idx >= 0 ? { berthIdx: idx } : {}),
      });
      return;
    }
    this.send({ type: 'berthAction', action, ...(berthId ? { berthId } : {}) });
  }

  sendCargoAction(action: CargoActionKind, commodityId?: CommodityId): void {
    if (this.mpEnabled) {
      this.wsTransport?.sendCommand({
        kind: 'cargoAction',
        action,
        ...(commodityId ? { commodityId } : {}),
      });
      return;
    }
    this.send({ type: 'cargoAction', action, ...(commodityId ? { commodityId } : {}) });
  }

  sendContractAction(action: ContractActionKind, contractId?: string): void {
    if (this.mpEnabled) {
      const cmdMap: Record<ContractActionKind, string> = {
        accept: 'acceptContract',
        abandon: 'abandonContract',
        clearReceipt: 'clearContractReceipt',
      };
      this.wsTransport?.sendJsonCommand(cmdMap[action], contractId ? { contractId } : {});
      return;
    }
    this.send({ type: 'contractAction', action, ...(contractId ? { contractId } : {}) });
  }

  async prepareOnlinePortalHandoff(toLake: LakeId): Promise<boolean> {
    if (!this.mpEnabled || !this.wsTransport) return false;
    const token = await this.wsTransport.requestPortalHandoff(toLake);
    if (!token) return false;
    this.pendingPortalHandoff = { toLake, handoffToken: token };
    return true;
  }

  setTimeScale(timeScale: number): void {
    if (this.mpEnabled) return;
    this.send({ type: 'setTimeScale', timeScale });
  }

  setPaused(paused: boolean): void {
    if (this.mpEnabled) return;
    this.send({ type: 'setPaused', paused });
  }

  reset(seed?: number): void {
    if (this.mpEnabled) {
      void this.connectOnline(
        {
          lake: this.onlineLake,
          ...(this.onlineDefId ? { defId: this.onlineDefId } : {}),
          ...(this.onlineSpawnId ? { spawnId: this.onlineSpawnId } : {}),
          ...(this.onlineLoadId ? { loadId: this.onlineLoadId } : {}),
          ...(this.onlineUsername ? { username: this.onlineUsername } : {}),
        },
        false,
      );
      return;
    }
    this.buffer.clear();
    this.send({ type: 'reset', ...(seed !== undefined ? { seed } : {}) });
  }

  /** Latest raw snapshot (for HUD numbers). */
  get latest(): WorldSnapshot | null {
    return this.buffer.latest;
  }

  /** Interpolated simTime so GPU wave animation stays locked to physics across 1x..16x and PAUSE. */
  interpolatedSimTime(now: number): number {
    return this.buffer.interpolatedSimTime(now);
  }

  /** Cubic Hermite interpolated vessel states for rendering. */
  interpolated(now: number): VesselSnapshot[] {
    return this.buffer.interpolated(now);
  }

  /** Interpolated running torpedo states for rendering. */
  interpolatedTorpedoes(now: number): TorpedoSnapshot[] {
    return this.buffer.interpolatedTorpedoes(now);
  }

  private send(msg: MainToWorker): void {
    this.workerTransport?.sendMessage(msg);
  }
}
