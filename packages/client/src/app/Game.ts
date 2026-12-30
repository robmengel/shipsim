// Top-level orchestrator: owns renderer, input, UI, bathymetry terrain/chart, waves, and worker bridge.

import { Controls, type UiAction } from '../input/Controls';
import { CameraRig } from '../render/camera/CameraRig';
import { Renderer } from '../render/Renderer';
import { SceneManager } from '../render/SceneManager';
import { computeBridgeWingHalfSpanM, getPilothouseSpec } from '../render/vessels/pilothouseSpec';
import {
  nextAutopilotModeFromSwitch,
  type PilothouseControlVisualState,
} from '../render/vessels/pilothouseControls';
import { PilothouseInteraction } from '../render/vessels/PilothouseInteraction';
import {
  WindshieldWeatherModel,
  cycleWiperMode,
  type WiperMode,
} from '../render/vessels/pilothouseWeather';
import type { PilothouseDisplayInput } from '../render/vessels/PilothouseDisplays';
import {
  DEFAULT_BERTHS,
  DepthSounderModel,
  EMPTY_ARPA_RESULT,
  EMPTY_ROUTE_GUIDANCE,
  EMPTY_SOUNDER_SNAPSHOT,
  EMPTY_VHF_SNAPSHOT,
  FLAG_HORN_ACTIVE,
  FLAG_SEARCHLIGHT_ON,
  FLAG_SUBMERGE,
  HeadingAutopilot,
  RECREATIONAL_NPC_VESSELS,
  RoutePlanner,
  VhfRadioModel,
  buildChannelRouteWaypoints,
  collectArpaContacts,
  computeContractDispatchSpawn,
  encodeChallengeShareToken,
  evaluateArpa,
  findNearestSpawnInLake,
  type ArpaEvaluationResult,
  type AutopilotSnapshot,
  type CargoContractSpec,
  type ChallengeSpec,
  type ChallengesFile,
  type FogVisibilityId,
  type RouteGuidanceSnapshot,
  type ShareTargetRecord,
  type SounderSnapshot,
  type TimeOfDayId,
  type VhfSnapshot,
} from '@shipsim/sim-core';
import { AudioEngine } from '../audio/AudioEngine';
import type { NpcFleetEntry } from '@shipsim/sim-core/shared/messages';
import type { VesselSnapshot, WorldSnapshot } from '@shipsim/sim-core/shared/types';
import { DEG } from '@shipsim/sim-core/shared/units';
import type { DepthField } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { TileLoader } from '@shipsim/sim-core/sim/bathymetry/TileLoader';
import { HttpBathymetrySource } from './HttpBathymetrySource';
import { WEATHER_MENU_IDS, WEATHER_PRESETS, type WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import {
  CHICAGO_RIVER_POOL_M,
  isChicagoRiverPool,
  worldToChicagoLock,
} from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { SOO_UPPER_POOL_M, worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { queryWellandWorldPoolSurfaceY } from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import {
  LOAD_IDS,
  LOAD_PRESETS,
  WATER_LEVEL_BY_ID,
  WATER_LEVEL_LIST,
  type LoadConditionId,
  type WaterLevelId,
} from '@shipsim/sim-core/sim/vessel/Loading';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import {
  checkLakeTransition,
  reprojectSavedWorldState,
  reprojectTrail,
} from '@shipsim/sim-core/sim/world/LakeTransitions';
import type { PortsFile, PortSpawn } from '@shipsim/sim-core/sim/world/Ports';
import { ChallengeHud } from '../ui/ChallengeHud';
import { HelmConsole } from '../helm/HelmConsole';
import { ChartOverlay } from '../ui/ChartOverlay';
import { ContractsModal } from '../ui/ContractsModal';
import { DockingHud } from '../ui/DockingHud';
import { Hud } from '../ui/Hud';
import { getSavedUsername, type GameLaunchOptions } from '../ui/LandingPage';
import { LockHud } from '../ui/LockHud';
import { LogbookModal } from '../ui/LogbookModal';
import { Menu } from '../ui/Menu';
import { ReportCardModal } from '../ui/ReportCardModal';
import { ShipLabels } from '../ui/ShipLabels';
import { assetUrl, bathymetryUrlForLake, CONFIG, LAKE_LABELS, type VesselChoice } from './config';
import type { ShorelineData } from '../render/terrain/ShorelineMesh';
import { LogbookStore } from './LogbookStore';
import { LogTracker } from './LogTracker';
import {
  clearPersistedSession,
  extractSavedWorldState,
  loadPersistedSession,
  savePersistedSession,
  type PersistedSession,
} from './SessionStore';
import { SimBridge, type VesselTarget } from './SimBridge';

const VISUAL_RADIUS_DEG = 0.28;
const RECENTER_DIST_M = 10_000;
const SAVE_INTERVAL_MS = 20_000;
const HEALTH_POLL_INTERVAL_MS = 30_000;

async function loadJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as T;
}

interface ResolvedVessel {
  target: VesselTarget;
  name: string;
  maxRudder: number;
  maxRpm: number;
  unitLength: number;
  tugLengthM: number;
  beamM: number;
  focusForwardM: number;
  isPlaning: boolean;
  isSubmersible: boolean;
  hasTorpedoes: boolean;
  hasBowThruster: boolean;
  shaftCount: number;
}

export class Game {
  private readonly renderer: Renderer;
  private readonly scene: SceneManager;
  private readonly cameraRig: CameraRig;
  private readonly bridge: SimBridge;
  private readonly logbookStore: LogbookStore;
  private readonly logTracker: LogTracker;
  private readonly vesselDefsByFile = new Map<string, VesselDefinition>();
  private readonly vesselDefsById = new Map<string, VesselDefinition>();
  private readonly resolvedChoices = new Map<string, ResolvedVessel>();
  private challengesCatalog: ChallengeSpec[] = [];
  private activeChallenge: {
    spec: ChallengeSpec;
    target: ShareTargetRecord | null;
    finishedHandled: boolean;
  } | null = null;
  private fleet: NpcFleetEntry[] = [];
  private controls!: Controls;
  private autopilot!: HeadingAutopilot;
  private readonly routePlanner = new RoutePlanner();
  private lastRouteSnap: RouteGuidanceSnapshot = EMPTY_ROUTE_GUIDANCE;
  private readonly manualArpaIds = new Set<string>();
  private readonly ackedDangerIds = new Set<string>();
  private arpaAutoGuard = true;
  private lastArpaEvalMs = -Infinity;
  private lastRadarAlarmMs = -Infinity;
  private lastArpaResult: ArpaEvaluationResult = EMPTY_ARPA_RESULT;
  private readonly sounderModel = new DepthSounderModel();
  private lastShoalAlarmMs = -Infinity;
  private lastSounderSnap: SounderSnapshot = EMPTY_SOUNDER_SNAPSHOT;
  private readonly vhfModel = new VhfRadioModel();
  private lastPlayedVhfId = 0;
  private lastCaptionVhfId = 0;
  private lastVhfSnap: VhfSnapshot = EMPTY_VHF_SNAPSHOT;
  private readonly windshieldWeather = new WindshieldWeatherModel();
  private wiperMode: WiperMode = 'off';
  private lastBridgeMfdMs = -Infinity;
  private lastPhThrottle = NaN;
  private currentBridgeWingHalfSpanM = 8;
  private pilothouseInteraction!: PilothouseInteraction;
  private helmConsole!: HelmConsole;
  private hud!: Hud;
  private lockHud!: LockHud;
  private dockingHud!: DockingHud;
  private contractsModal!: ContractsModal;
  private logbookModal!: LogbookModal;
  private challengeHud!: ChallengeHud;
  private reportCardModal!: ReportCardModal;
  private chart!: ChartOverlay;
  private shipLabels!: ShipLabels;
  private menu!: Menu;
  private healthPollTimer: number | null = null;
  private ports!: PortsFile;
  private currentChoice!: VesselChoice;
  private currentResolved!: ResolvedVessel;
  private currentSpawn!: PortSpawn;
  private currentGeo: Geo = new Geo(LAKE_ORIGINS[CONFIG.lake]);
  private currentWeatherId: WeatherId = CONFIG.defaultWeatherId;
  private currentWeatherSeed: number = (Math.floor(Math.random() * 0x7ffffffe) + 1) >>> 0;
  private currentTimeOfDayId: TimeOfDayId = 'day';
  private currentFogId: FogVisibilityId = 'clear';
  private currentLoadId: LoadConditionId = CONFIG.defaultLoadId;
  private currentWaterLevelId: WaterLevelId = CONFIG.defaultWaterLevelId;
  private currentWaterLevelM = WATER_LEVEL_BY_ID[CONFIG.defaultWaterLevelId].offsetM;
  private readonly audio = new AudioEngine();
  private readonly seenExplosionIds = new Set<number>();
  private lastSentFlags = 0;
  private lastAimSendMs = 0;
  private depthField: DepthField | null = null;
  private mainTileLoader: TileLoader | null = null;
  private windowCenter: { lat: number; lon: number } | null = null;
  private loadGen = 0;
  private refreshPending = false;
  private lakeTransitioning = false;
  private lastSaveMs = 0;
  private timeScaleIdx = 0;
  private paused = false;
  private lastFrame = performance.now();

  constructor(
    private readonly container: HTMLElement,
    private readonly launchOpts?: GameLaunchOptions,
  ) {
    this.renderer = new Renderer(container);
    this.scene = new SceneManager(this.renderer.gl);
    this.cameraRig = new CameraRig(this.renderer.camera, this.renderer.gl.domElement);
    const bridgeArg =
      launchOpts === undefined
        ? undefined
        : launchOpts.mode === 'online'
          ? (launchOpts.serverUrl ?? null)
          : null;
    const username = launchOpts?.username ?? getSavedUsername();
    this.bridge = new SimBridge(bridgeArg, username);
    this.logbookStore = new LogbookStore(
      typeof localStorage !== 'undefined' ? localStorage : null,
      username,
    );
    if (username) this.logbookStore.setCallsign(username);
    this.logTracker = new LogTracker(this.logbookStore);
  }

  async start(): Promise<void> {
    const fileUrls = new Set<string>();
    for (const v of CONFIG.vessels) {
      if (v.file) fileUrls.add(v.file);
      if (v.tugBarge) {
        fileUrls.add(v.tugBarge.tugFile);
        fileUrls.add(v.tugBarge.bargeFile);
      }
    }

    const [loadedDefs, ports, challenges] = await Promise.all([
      Promise.all([...fileUrls].map(async (url) => [url, await loadJson<VesselDefinition>(url)] as const)),
      this.launchOpts?.preloadedPorts
        ? Promise.resolve(this.launchOpts.preloadedPorts)
        : loadJson<PortsFile>(CONFIG.portsFile),
      this.launchOpts?.preloadedChallenges
        ? Promise.resolve(this.launchOpts.preloadedChallenges)
        : loadJson<ChallengesFile>(assetUrl('data/challenges.json'))
            .then((f) => f.challenges ?? [])
            .catch(() => [] as ChallengeSpec[]),
    ]);
    this.challengesCatalog = challenges;

    for (const [url, def] of loadedDefs) {
      this.vesselDefsByFile.set(url, def);
      this.vesselDefsById.set(def.id, def);
      this.scene.registerDefinition(def);
    }
    for (const def of RECREATIONAL_NPC_VESSELS) {
      this.vesselDefsById.set(def.id, def);
      this.scene.registerDefinition(def);
    }

    this.fleet = [];
    for (const choice of CONFIG.vessels) {
      if (choice.tugBarge) {
        const tug = this.vesselDefsByFile.get(choice.tugBarge.tugFile);
        const barge = this.vesselDefsByFile.get(choice.tugBarge.bargeFile);
        if (!tug || !barge) throw new Error(`Missing tug/barge files for ${choice.id}`);
        const prefix =
          choice.tugBarge.coupling === 'itb' ? 'ITB' : choice.tugBarge.coupling === 'atb' ? 'ATB' : 'Hawser';
        const isHawser = choice.tugBarge.coupling === 'hawser';
        const tugBargeTarget = {
          tug,
          barge,
          coupling: choice.tugBarge.coupling,
          hawserLengthM: choice.tugBarge.hawserLengthM,
        };
        this.fleet.push({ choiceId: choice.id, tugBarge: tugBargeTarget });
        this.resolvedChoices.set(choice.id, {
          target: tugBargeTarget,
          name: `${prefix} ${tug.name.replace(/^MV\s+/, '')} / ${barge.name.replace(/^Barge\s+/, '')}`,
          maxRudder: Math.max(...tug.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
          maxRpm: Math.max(...tug.driveUnits.map((d) => d.propeller.maxRpm)),
          unitLength: isHawser ? 185 : 162,
          tugLengthM: tug.dimensions.length,
          beamM: Math.max(tug.dimensions.beam, barge.dimensions.beam),
          focusForwardM: isHawser ? 0 : 45,
          isPlaning: false,
          isSubmersible: false,
          hasTorpedoes: false,
          hasBowThruster: Boolean(
            tug.bowThruster ||
              ((choice.tugBarge.coupling === 'itb' || choice.tugBarge.coupling === 'atb') && barge.bowThruster),
          ),
          shaftCount: tug.driveUnits.length,
        });
      } else if (choice.file) {
        const def = this.vesselDefsByFile.get(choice.file);
        if (!def) throw new Error(`Missing vessel file ${choice.file}`);
        this.fleet.push({ choiceId: choice.id, vessel: def });
        this.resolvedChoices.set(choice.id, {
          target: def,
          name: def.name,
          maxRudder: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
          maxRpm: Math.max(...def.driveUnits.map((d) => d.propeller.maxRpm)),
          unitLength: def.dimensions.length,
          tugLengthM: def.dimensions.length,
          beamM: def.dimensions.beam,
          focusForwardM: 0,
          isPlaning: def.hullType === 'planing' || def.planing?.regime === 'planing',
          isSubmersible: Boolean(def.submersible),
          hasTorpedoes: Boolean(def.torpedoes),
          hasBowThruster: Boolean(def.bowThruster),
          shaftCount: def.driveUnits.length,
        });
      }
    }

    if (this.launchOpts?.mode === 'solo' && this.launchOpts.resumeSaved === false) {
      clearPersistedSession();
    }
    const shouldRestore = !this.bridge.isOnline && (this.launchOpts?.resumeSaved ?? true);
    const restored = shouldRestore ? loadPersistedSession(CONFIG.vessels, ports.spawns) : null;

    const requestedVesselId = restored?.vesselChoiceId ?? this.launchOpts?.vesselChoiceId;
    const initialChoice =
      (requestedVesselId ? CONFIG.vessels.find((v) => v.id === requestedVesselId) : undefined) ??
      CONFIG.vessels.find((v) => v.id === CONFIG.defaultVesselId) ??
      CONFIG.vessels[0];
    const resolved = initialChoice ? this.resolvedChoices.get(initialChoice.id) : undefined;
    if (!initialChoice || !resolved) throw new Error('No vessel definitions loaded');
    this.currentChoice = initialChoice;
    this.currentResolved = resolved;

    const requestedSpawnId = restored?.spawnId ?? this.launchOpts?.spawnId;
    const spawn =
      (requestedSpawnId ? ports.spawns.find((s) => s.id === requestedSpawnId) : undefined) ??
      ports.spawns.find((s) => s.id === CONFIG.spawnId) ??
      ports.spawns[0];
    if (!spawn) throw new Error('No spawn points defined');
    this.ports = ports;
    this.currentSpawn = spawn;
    this.currentGeo = new Geo(LAKE_ORIGINS[spawn.lake]);

    if (restored) {
      this.currentWeatherId = restored.weatherId;
      if (restored.weatherSeed !== undefined) {
        this.currentWeatherSeed = restored.weatherSeed;
      }
      if (restored.timeOfDayId) this.currentTimeOfDayId = restored.timeOfDayId;
      if (restored.fogId) this.currentFogId = restored.fogId;
      this.currentLoadId = restored.loadId;
      this.currentWaterLevelId = restored.waterLevelId;
      this.currentWaterLevelM = WATER_LEVEL_BY_ID[restored.waterLevelId].offsetM;
    } else if (this.launchOpts?.loadId) {
      this.currentLoadId = this.launchOpts.loadId;
    }

    this.cameraRig.setVesselLength(resolved.unitLength);
    this.cameraRig.setVesselBeam(resolved.beamM);
    this.syncCameraBridgeSpecs(resolved);
    this.cameraRig.setFocusOffsetForward(resolved.focusForwardM);

    this.autopilot = new HeadingAutopilot({
      lengthM: resolved.tugLengthM,
      maxRudderRad: resolved.maxRudder,
      isPlaning: resolved.isPlaning,
    });
    this.controls = new Controls(window, resolved.maxRudder);
    this.controls.onAction = (a) => this.onAction(a);
    this.controls.onAudioGesture = () => this.audio.unlock();
    this.controls.onManualRudder = () => {
      if (this.autopilot.getMode() !== 'stby') {
        this.autopilot.disengage();
        this.hud.showNotice('Autopilot disengaged — manual helm', 2600);
      }
    };
    window.addEventListener('pointerdown', () => this.audio.unlock(), { passive: true });
    this.hud = new Hud(this.container, resolved.name, resolved.maxRudder, resolved.maxRpm, {
      onThrottle: (val) => this.controls.setThrottle(val),
      onRudder: (rad) => this.controls.setRudder(rad),
      onThruster: (val) => this.controls.setTouchThruster(val),
      onAction: (a) => this.controls.triggerAction(a),
      onContracts: () => this.contractsModal.toggle(),
      onLogbook: () => this.logbookModal.toggle(),
      onInvite: () => this.copyInviteLink(),
      onLobby: () => this.returnToLobby(),
      onHornHold: (held) => {
        this.audio.unlock();
        this.controls.setTouchHorn(held);
      },
      onSalute: (id) => this.audio.triggerSalute(id),
      onToggleSearchlight: () => {
        this.audio.unlock();
        this.controls.toggleSearchlight();
      },
      onToggleSubmerge: () => this.toggleSubmergeCommand(),
      onFireTorpedo: (end) => this.fireTorpedoCommand(end),
      onCenterSearchlight: () => this.controls.setSearchlightAim(0, 0),
      onAimNudge: (dYaw, dPitch) =>
        this.controls.setSearchlightAim(
          this.controls.searchlightYawRad + dYaw,
          this.controls.searchlightPitchRad + dPitch,
        ),
      onToggleMute: () => {
        this.audio.unlock();
        this.audio.setMuted(!this.audio.muted);
      },
      onVolumeChange: (vol) => {
        this.audio.unlock();
        this.audio.setMasterVolume(vol);
        if (vol > 0 && this.audio.muted) this.audio.setMuted(false);
      },
      onToggleHelm: () => this.helmConsole.toggle(),
      onToggleRadar: () => this.helmConsole.toggleTab('radar'),
      onToggleSounder: () => this.helmConsole.toggleTab('sounder'),
      onToggleVhf: () => this.helmConsole.toggleTab('vhf'),
      onToggleAutopilot: () => this.toggleAutopilot(),
      onApNudge: (deltaDeg) => this.nudgeApHeading(deltaDeg),
      onApDisengage: () => {
        if (this.autopilot.getMode() !== 'stby') {
          this.autopilot.disengage();
          this.controls.setAutopilotRudder(0, 0);
          this.hud.showNotice('Autopilot STANDBY', 2200);
        }
      },
    });
    this.pilothouseInteraction = new PilothouseInteraction(
      this.renderer.camera,
      this.renderer.gl.domElement,
      this.hud.root,
      {
        onRudder: (rad) => this.controls.setRudder(rad),
        onThrottle: (val) => {
          if (Math.abs(val - this.lastPhThrottle) >= 0.05) {
            this.lastPhThrottle = val;
            this.audio.triggerBridgeDetentClick('telegraph');
          }
          this.controls.setThrottle(val);
        },
        onThruster: (val) => this.controls.setTouchThruster(val),
        onHornHold: (held) => {
          this.audio.unlock();
          this.controls.setTouchHorn(held);
        },
        onToggleSearchlight: () => {
          this.audio.unlock();
          this.audio.triggerBridgeDetentClick('switch');
          this.controls.toggleSearchlight();
        },
        onSetSearchlightAim: (yaw, pitch) => this.controls.setSearchlightAim(yaw, pitch),
        onCycleAutopilot: () => {
          this.audio.unlock();
          this.audio.triggerBridgeDetentClick('switch');
          this.cycleAutopilotMode();
        },
        onFocusMfd: (mfd) => this.focusPilothouseMfd(mfd),
        onCycleWiper: () => this.cycleWiper(),
        onAudioGesture: () => this.audio.unlock(),
      },
    );
    this.cameraRig.setBridgePointerFilter(
      (e) => this.pilothouseInteraction.tryClaimPointerDown(e),
      () => this.pilothouseInteraction.isRecentControlClick(),
    );
    this.helmConsole = new HelmConsole(
      this.hud.root,
      resolved.maxRudder,
      resolved.maxRpm,
      resolved.hasBowThruster,
      {
        onThrottle: (val) => this.controls.setThrottle(val),
        onRudder: (rad) => this.controls.setRudder(rad),
        onThruster: (val) => this.controls.setTouchThruster(val),
        onApSetMode: (mode) => {
          if (mode === 'stby') {
            if (this.autopilot.getMode() !== 'stby') {
              this.autopilot.disengage();
              this.controls.setAutopilotRudder(0, 0);
              this.hud.showNotice('Autopilot STANDBY', 2200);
            }
            return;
          }
          if (mode === 'track') {
            this.engageTrackAutopilot();
            return;
          }
          const playerSnap = this.bridge.latest?.vessels.find((v) => v.id === 'player');
          if (!playerSnap || this.isAutopilotInhibited(this.bridge.latest, playerSnap)) {
            this.hud.showNotice('Autopilot unavailable while moored/grounded', 2600);
            return;
          }
          this.autopilot.engageHeading(playerSnap.heading);
          this.hud.showNotice(
            `Autopilot HDG ${String(Math.round(this.autopilot.getTargetHeadingDeg()) % 360).padStart(3, '0')}°`,
            2400,
          );
        },
        onApNudge: (deltaDeg) => this.nudgeApHeading(deltaDeg),
        onApSync: () => {
          const playerSnap = this.bridge.latest?.vessels.find((v) => v.id === 'player');
          if (!playerSnap) return;
          this.autopilot.setTargetHeadingDeg((playerSnap.heading * 180) / Math.PI);
        },
        onOpenRoutePlanner: () => this.chart.openRoutePlanner(),
        onBridgeStation: (station) => this.cameraRig.setBridgeStation(station),
        onBridgeRecenter: () => this.cameraRig.resetBridgeLook(),
        onCycleWiper: () => this.cycleWiper(),
        onToggleHorizonStab: () => this.toggleHorizonStabilized(),
        onOpenChanged: (open) => {
          this.hud.setCompactHelmHidden(open);
          this.hud.setHelmOpen(open);
        },
        onRadarToggleAcquire: (id) => {
          if (this.manualArpaIds.has(id)) {
            this.manualArpaIds.delete(id);
          } else {
            this.manualArpaIds.add(id);
          }
          this.lastArpaEvalMs = -Infinity;
        },
        onRadarAckAlarm: () => {
          for (const t of this.lastArpaResult.targets) {
            if (t.threat === 'danger') this.ackedDangerIds.add(t.id);
          }
        },
        onRadarAutoGuardChanged: (enabled) => {
          this.arpaAutoGuard = enabled;
          this.lastArpaEvalMs = -Infinity;
        },
        onSounderCycleRange: () => {
          this.sounderModel.cycleRangeMode();
        },
        onSounderStepThreshold: (dir) => {
          this.sounderModel.stepAlarmThreshold(dir);
        },
        onSounderAck: () => {
          this.sounderModel.ackAlarm();
        },
        onSounderClear: () => {
          this.sounderModel.clear();
          this.lastShoalAlarmMs = -Infinity;
        },
        onVhfSelectChannel: (ch) => {
          this.audio.unlock();
          this.vhfModel.setChannel(ch);
        },
        onVhfToggleDualWatch: () => {
          this.vhfModel.toggleDualWatch();
        },
        onVhfToggleSquelchMute: () => {
          this.vhfModel.toggleSquelchMute();
        },
        onVhfTransmitSecurity: () => {
          this.audio.unlock();
          this.vhfModel.transmitSecurityCall();
        },
        onVhfTransmitPassing: () => {
          this.audio.unlock();
          this.vhfModel.transmitPassingArrangement();
        },
        onVhfTransmitLockHail: () => {
          this.audio.unlock();
          this.vhfModel.transmitLockOrPortHail();
        },
        onVhfRequestWeather: () => {
          this.audio.unlock();
          this.vhfModel.requestWeatherBroadcast();
        },
        onVhfClearLog: () => {
          this.vhfModel.clearLog();
          this.hud.hideVhfCaption();
        },
      },
    );
    this.lockHud = new LockHud(this.hud.root, (action, lockId) => this.bridge.sendLockAction(action, lockId));
    this.dockingHud = new DockingHud(
      this.hud.root,
      (action, berthId) => this.bridge.sendBerthAction(action, berthId),
      (action, commodityId) => this.bridge.sendCargoAction(action, commodityId),
    );
    this.contractsModal = new ContractsModal(this.hud.root, {
      onAcceptHere: (contractId) => this.bridge.sendContractAction('accept', contractId),
      onAcceptAndDispatch: (spec) => void this.dispatchToContractOrigin(spec),
      onAbandon: () => this.bridge.sendContractAction('abandon'),
      onDismissReceipt: () => this.bridge.sendContractAction('clearReceipt'),
    });
    this.logbookModal = new LogbookModal(this.hud.root, this.logbookStore, {
      challenges: this.challengesCatalog,
      onLaunchChallenge: (spec) => void this.startChallenge(spec, null),
      onNotice: (txt) => this.hud.showNotice(txt),
    });
    this.challengeHud = new ChallengeHud(this.hud.root);
    this.reportCardModal = new ReportCardModal(this.hud.root, {
      onRetry: () => this.retryActiveChallenge(),
      onOpenLogbook: () => this.logbookModal.open('challenges'),
      onExit: () => void this.exitChallenge(),
      onNotice: (txt) => this.hud.showNotice(txt),
    });
    this.syncContractsModalVessel();
    this.shipLabels = new ShipLabels(this.hud.root);
    this.chart = new ChartOverlay(this.hud.root);
    this.chart.setVesselDefs(this.vesselDefsById);
    this.chart.setRouteCallbacks({
      onAddWaypoint: (lat, lon) => {
        this.routePlanner.addWaypoint(lat, lon);
        this.lastSaveMs = 0;
      },
      onMoveWaypoint: (idx, lat, lon) => {
        this.routePlanner.moveWaypoint(idx, lat, lon);
      },
      onRemoveWaypoint: (idx) => {
        this.routePlanner.removeWaypoint(idx);
        if (!this.routePlanner.hasActiveRoute() && this.autopilot.getMode() === 'track') {
          this.autopilot.disengage();
          this.controls.setAutopilotRudder(0, 0);
        }
        this.lastSaveMs = 0;
      },
      onSelectWaypoint: (idx) => {
        this.routePlanner.setActiveIndex(idx);
        this.lastSaveMs = 0;
      },
      onReverseRoute: () => {
        this.routePlanner.reverse();
        this.lastSaveMs = 0;
      },
      onClearRoute: () => {
        this.routePlanner.clear();
        if (this.autopilot.getMode() === 'track') {
          this.autopilot.disengage();
          this.controls.setAutopilotRudder(0, 0);
          this.hud.showNotice('Route cleared — autopilot STANDBY', 2200);
        }
        this.lastSaveMs = 0;
      },
      onAutoRouteChannel: () => this.autoRouteToChannel(),
      onAutoRouteContract: () => this.autoRouteToContract(),
      onEngageTrack: () => this.engageTrackAutopilot(),
    });
    if (window.innerWidth <= 600) this.chart.setVisible(false);
    this.helmConsole.setChartVisible(this.chart.isVisible());

    const weathers = WEATHER_MENU_IDS.map((id) => WEATHER_PRESETS[id]);
    const loads = LOAD_IDS.map((id) => LOAD_PRESETS[id]);
    this.menu = new Menu(
      this.hud.spawnSlot,
      CONFIG.vessels,
      initialChoice.id,
      ports.spawns,
      spawn.id,
      weathers,
      this.currentWeatherId,
      loads,
      this.currentLoadId,
      WATER_LEVEL_LIST,
      this.currentWaterLevelId,
      {
        onSelectVessel: (choice) => this.switchVessel(choice),
        onSelectSpawn: (s) => void this.respawn(s),
        onSelectWeather: (w) => {
          this.currentWeatherId = w.id;
          const seed = this.rollWeatherSeed();
          this.bridge.setWeather(w.id, seed);
          this.lastSaveMs = 0;
        },
        onSelectTimeOfDay: (id) => {
          this.currentTimeOfDayId = id;
          this.bridge.setAtmosphere({ timeOfDayId: id });
          this.lastSaveMs = 0;
        },
        onSelectFog: (id) => {
          this.currentFogId = id;
          this.bridge.setAtmosphere({ fogId: id });
          this.lastSaveMs = 0;
        },
        onSelectLoad: (l) => {
          this.currentLoadId = l.id;
          this.bridge.setLoad(l.id);
          this.lastSaveMs = 0;
        },
        onSelectWaterLevel: (wl) => {
          this.currentWaterLevelId = wl.id;
          this.currentWaterLevelM = wl.offsetM;
          if (this.depthField) this.depthField.waterLevel = wl.offsetM;
          this.bridge.setWaterLevel(wl.offsetM);
          this.scene.setWaterLevel(wl.offsetM);
          this.chart.setWaterLevel(wl.offsetM);
          this.lastSaveMs = 0;
        },
        onReset: () => this.resetVoyage(),
      },
      this.currentTimeOfDayId,
      this.currentFogId,
    );

    const syncOnlineUi = () => {
      const online = this.bridge.isOnline;
      this.hud.setOnlineMode(online);
      this.menu.setOnlineMode(online);
      this.syncHealthPolling(online);
    };
    syncOnlineUi();
    this.hud.setBowThrusterSupported(this.currentResolved.hasBowThruster);
    this.menu.setLoadSupported(!this.currentResolved.isPlaning && !this.currentResolved.isSubmersible);
    this.hud.setContractsSupported(
      !this.currentResolved.isPlaning &&
        !this.currentResolved.isSubmersible &&
        this.currentChoice.id !== 'great-lakes-tug' &&
        this.currentChoice.id !== 'tug-minnesota' &&
        this.currentChoice.id !== 'viking-octantis',
    );
    this.bridge.onModeChanged = (online) => {
      syncOnlineUi();
      if (!online) {
        this.hud.showNotice('Multiplayer server unreachable — switched to Single-Player');
      }
    };
    this.bridge.onPlayerEvent = (ev) => {
      const vesselName = this.vesselDefsById.get(ev.defId)?.name ?? ev.defId;
      if (ev.kind === 'join') {
        this.hud.showNotice(`● ${ev.username} joined (${vesselName})`);
      } else {
        this.hud.showNotice(`${ev.username} left`);
      }
    };

    window.addEventListener('pagehide', () => this.saveSessionNow());
    window.addEventListener('beforeunload', () => this.saveSessionNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.saveSessionNow();
    });

    this.bridge.onWaveField = (info) =>
      this.scene.setWaveField(info.waveComponents, info.hsM, info.seed, this.currentSpawn.lake);
    this.bridge.onSimEvent = (ev) => {
      if (ev.type === 'berth_moored') {
        this.audio.triggerBerthTouch(ev.touchSpeedMs);
      } else if (ev.type === 'berth_lines_parted') {
        this.audio.triggerMooringSnap();
      } else if (ev.type === 'torpedo_launched') {
        this.audio.triggerTorpedoLaunch(ev.tubeEnd === 'stern');
        const label = ev.tubeEnd === 'bow' ? 'Bow' : 'Stern';
        this.hud.showNotice(`${label} tube #${ev.tubeNumber} fired · ${ev.remainingAmmo} torpedoes left`, 2800);
      } else if (ev.type === 'torpedo_hit') {
        const name = this.vesselDefsById.get(ev.targetDefId)?.name ?? ev.targetDefId;
        const msg = ev.isBroken
          ? `TORPEDO HIT — ${name} broken in two!`
          : `TORPEDO HIT — ${name}! Hull ${Math.round(ev.hullIntegrity)}%`;
        this.hud.showNotice(msg, 4600);
      } else if (ev.type === 'vessel_sunk') {
        const name = this.vesselDefsById.get(ev.targetDefId)?.name ?? ev.targetDefId;
        this.hud.showNotice(`SUNK — ${name}!`, 5200);
      }
      this.logTracker.recordSimEvent(ev, {
        isOnline: this.bridge.isOnline,
        lake: this.currentSpawn.lake,
        choiceId: this.currentChoice.id,
        isChallengeActive: this.activeChallenge !== null,
      });
      this.vhfModel.onSimEvent(ev, this.bridge.latest?.simTime ?? 0, this.currentResolved.name);
    };

    if (this.logbookStore.getSyncKey()) {
      void this.logbookStore.syncWithCloud(false);
    }

    if (this.launchOpts?.mode === 'challenge' && this.launchOpts.challengeSpec) {
      await this.startChallenge(this.launchOpts.challengeSpec, this.launchOpts.challengeTarget ?? null);
    } else {
      await this.loadLake(spawn, restored ?? undefined);
    }

    requestAnimationFrame((t) => this.frame(t));
  }

  private syncCameraBridgeSpecs(resolved: ResolvedVessel): number {
    const playerDefId = 'coupling' in resolved.target ? resolved.target.tug.id : resolved.target.id;
    const wingHalfSpan = computeBridgeWingHalfSpanM(playerDefId, resolved.beamM);
    const eyeFwd = getPilothouseSpec(playerDefId).eyeForwardClearanceM;
    this.cameraRig.setBridgeWingHalfSpan(wingHalfSpan);
    this.cameraRig.setBridgeEyeForwardOffset(eyeFwd);
    this.currentBridgeWingHalfSpanM = wingHalfSpan;
    return wingHalfSpan;
  }

  private rollWeatherSeed(): number {
    this.currentWeatherSeed = (Math.floor(Math.random() * 0x7ffffffe) + 1) >>> 0;
    return this.currentWeatherSeed;
  }

  private async loadLake(
    spawn: PortSpawn,
    restore?: PersistedSession,
    seamless?: { oldGeo: Geo; oldE: number; oldN: number; oldSurfaceY: number },
  ): Promise<boolean> {
    const gen = ++this.loadGen;
    this.currentSpawn = spawn;
    this.currentGeo = new Geo(LAKE_ORIGINS[spawn.lake]);
    this.depthField = null;
    this.windowCenter = null;
    this.seenExplosionIds.clear();

    if (seamless) {
      const [newE, newN] = this.currentGeo.toLocal(seamless.oldGeo.toLatLon(seamless.oldE, seamless.oldN));
      const newSurfaceY =
        spawn.lake === 'soo' && worldToLock(newE, newN)[0] < 0
          ? SOO_UPPER_POOL_M
          : spawn.lake === 'michigan' && isChicagoRiverPool(...worldToChicagoLock(newE, newN))
            ? CHICAGO_RIVER_POOL_M
            : spawn.lake === 'welland'
              ? queryWellandWorldPoolSurfaceY(newE, newN)
              : 0;
      this.cameraRig.shiftOrigin(newE - seamless.oldE, seamless.oldN - newN, newSurfaceY - seamless.oldSurfaceY);
      this.routePlanner.resetLegAnchor();
      this.vhfModel.onLakeTransition(spawn.lake);
    } else {
      this.autopilot?.disengage();
      if (restore?.route && restore.route.length > 0) {
        this.routePlanner.setWaypoints(restore.route, restore.routeActiveIndex ?? 0);
      } else {
        this.routePlanner.clear();
      }
      this.controls.reset();
      this.sounderModel.clear();
      this.lastShoalAlarmMs = -Infinity;
      this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
      this.vhfModel.reset(spawn.lake);
      this.lastPlayedVhfId = 0;
      this.lastCaptionVhfId = 0;
      this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
      this.windshieldWeather.reset();
      this.lastBridgeMfdMs = -Infinity;
      this.hud.hideVhfCaption();
      const savedPlayer = restore?.world.vessels[0];
      if (savedPlayer) {
        this.controls.setThrottle(savedPlayer.input.throttle);
        this.controls.setRudder(savedPlayer.input.rudder);
      }
      this.cameraRig.resetTarget();
      this.chart.clearTrail();
      this.chart.setRangeIdx(spawn.lake === 'soo' || spawn.lake === 'welland' ? 0 : 2);
    }
    this.cameraRig.setFocusOffsetForward(this.currentResolved.focusForwardM);
    this.chart.setLakeName(LAKE_LABELS[spawn.lake]);
    this.chart.setShoreline(null, this.currentGeo);
    this.chart.setBridges(spawn.lake, this.currentGeo);
    this.helmConsole.setShoreline(null, this.currentGeo);
    this.helmConsole.setBridges(spawn.lake, this.currentGeo);
    this.helmConsole.setDefaultRadarRange(spawn.lake);
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.helmConsole.resetRadarState();
    if (restore?.trail) this.chart.setTrail(restore.trail);
    this.scene.setLake(spawn.lake);
    this.scene.setShoreline(null, this.currentGeo);
    this.scene.setShorelineSurfacesUrl(spawn.lake, assetUrl(`data/surfaces/${spawn.lake}`));
    this.scene.setShorelineBuildingsUrl(spawn.lake, assetUrl(`data/buildings/${spawn.lake}`));
    this.scene.setShorelineRoadsUrl(spawn.lake, assetUrl(`data/roads/${spawn.lake}`));

    const channel = this.ports.channels?.find((c) => c.lake === spawn.lake);
    const channelLocal: [number, number][] = channel ? channel.waypoints.map((w) => this.currentGeo.toLocal(w)) : [];
    this.scene.setChannelBuoys(
      channelLocal,
      channel?.width ?? 240,
      spawn.lake === 'soo' || spawn.lake === 'welland' ? 450 : 600,
    );
    this.chart.setChannel(channelLocal);

    const savedPlayer = restore?.world.vessels[0];
    const tileCenter = savedPlayer
      ? this.currentGeo.toLatLon(savedPlayer.east, savedPlayer.north)
      : { lat: spawn.lat, lon: spawn.lon };
    const bathyUrl = new URL(bathymetryUrlForLake(spawn.lake), window.location.href).href;
    const loader = new TileLoader(new HttpBathymetrySource(bathyUrl));
    loader.onTilesLoaded = () => this.scheduleWindowRefresh();
    loader.onLoadError = (err) => console.warn('[tile loader]', err);
    this.mainTileLoader = loader;

    const [waveInfo, depthField, shorelineData] = await Promise.all([
      this.bridge.init(
        spawn.lake,
        this.currentResolved.target,
        { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
        bathyUrl,
        this.currentWeatherId,
        this.currentLoadId,
        this.currentWaterLevelM,
        restore?.world,
        this.currentChoice.id,
        this.fleet,
        channel?.waypoints,
        this.currentWeatherSeed,
        spawn.id,
        { timeOfDayId: this.currentTimeOfDayId, fogId: this.currentFogId },
      ),
      loader.init(tileCenter.lat, tileCenter.lon, spawn.lake === 'stclair' ? 0.18 : VISUAL_RADIUS_DEG),
      loadJson<ShorelineData>(assetUrl(`data/shorelines/${spawn.lake}.json`)).catch(() => null),
    ]);

    if (gen !== this.loadGen) return false;

    this.depthField = depthField;
    this.depthField.waterLevel = this.currentWaterLevelM;
    this.scene.setWaveField(waveInfo.waveComponents, waveInfo.hsM, waveInfo.seed, spawn.lake);
    if (shorelineData) {
      this.scene.setShoreline(shorelineData, this.currentGeo);
      this.chart.setShoreline(shorelineData, this.currentGeo);
      this.helmConsole.setShoreline(shorelineData, this.currentGeo);
    }
    this.applyBathymetryWindow(tileCenter.lat, tileCenter.lon);
    this.lastSaveMs = performance.now();
    if (this.bridge.isOnline) void this.pollServerHealth();
    return true;
  }

  private async transitionToLake(targetLake: LakeId, world: WorldSnapshot, playerSnap: VesselSnapshot): Promise<void> {
    if (this.lakeTransitioning) return;
    this.lakeTransitioning = true;
    try {
      const fromLake = this.currentSpawn.lake;
      if (fromLake === targetLake) return;
      const oldGeo = this.currentGeo;
      const { lat, lon } = oldGeo.toLatLon(playerSnap.east, playerSnap.north);
      const targetSpawn = findNearestSpawnInLake(this.ports.spawns, targetLake, lat, lon);
      if (!targetSpawn) return;

      if (this.bridge.isOnline) {
        await this.bridge.prepareOnlinePortalHandoff(targetLake);
      }

      const reprojectedWorld = reprojectSavedWorldState(extractSavedWorldState(world), fromLake, targetLake);
      const reprojectedTrail = reprojectTrail(this.chart.getTrailSnapshot(250), fromLake, targetLake);
      const persisted: PersistedSession = {
        version: 1,
        savedAtMs: Date.now(),
        vesselChoiceId: this.currentChoice.id,
        spawnId: targetSpawn.id,
        lake: targetLake,
        weatherId: this.currentWeatherId,
        weatherSeed: this.currentWeatherSeed,
        timeOfDayId: this.currentTimeOfDayId,
        fogId: this.currentFogId,
        loadId: this.currentLoadId,
        waterLevelId: this.currentWaterLevelId,
        waterLevelM: this.currentWaterLevelM,
        world: reprojectedWorld,
        trail: reprojectedTrail,
        ...(this.routePlanner.getWaypoints().length > 0
          ? {
              route: this.routePlanner.exportSerialized(),
              routeActiveIndex: this.routePlanner.getActiveIndex(),
            }
          : {}),
      };
      const loaded = await this.loadLake(targetSpawn, persisted, {
        oldGeo,
        oldE: playerSnap.east,
        oldN: playerSnap.north,
        oldSurfaceY: playerSnap.surfaceY,
      });
      if (loaded) {
        this.menu.setSelectedSpawn(targetSpawn.id);
        this.hud.showNotice(`Entering ${LAKE_LABELS[targetLake]}`);
        this.logTracker.onSeamlessLakeTransition(fromLake, targetLake, this.bridge.isOnline, this.currentChoice.id);
        this.saveSessionNow();
      }
    } finally {
      this.lakeTransitioning = false;
    }
  }

  private visualRadiusDeg(df: DepthField | null = this.depthField): number {
    return df && df.manifest.dLat < 0.0005 ? 0.18 : VISUAL_RADIUS_DEG;
  }

  private recenterDistM(df: DepthField | null = this.depthField): number {
    return df && df.manifest.dLat < 0.0005 ? 6_000 : RECENTER_DIST_M;
  }

  private applyBathymetryWindow(lat: number, lon: number): void {
    if (!this.depthField) return;
    this.windowCenter = { lat, lon };
    const bounds = this.depthField.getWindowBounds(lat, lon, this.visualRadiusDeg());
    this.scene.setBathymetry(this.depthField, this.currentGeo, this.currentWaterLevelM, bounds);
    this.chart.setBathymetry(this.depthField, this.currentGeo, this.currentWaterLevelM, bounds);
  }

  private scheduleWindowRefresh(): void {
    if (this.refreshPending || !this.depthField || !this.windowCenter) return;
    this.refreshPending = true;
    queueMicrotask(() => {
      this.refreshPending = false;
      if (!this.depthField || !this.windowCenter) return;
      this.applyBathymetryWindow(this.windowCenter.lat, this.windowCenter.lon);
    });
  }

  private approxDistM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
    const [ae, an] = this.currentGeo.toLocal(a);
    const [be, bn] = this.currentGeo.toLocal(b);
    return Math.hypot(ae - be, an - bn);
  }

  private switchVessel(choice: VesselChoice): void {
    if (this.activeChallenge) return;
    const resolved = this.resolvedChoices.get(choice.id);
    if (!resolved) return;
    clearPersistedSession();
    this.logTracker.resetPositionAnchor();
    this.lastSaveMs = performance.now();
    this.currentChoice = choice;
    this.currentResolved = resolved;
    this.controls.setMaxRudder(resolved.maxRudder);
    if (!resolved.hasBowThruster) this.controls.setTouchThruster(null);
    this.hud.setVesselSpecs(resolved.name, resolved.maxRudder, resolved.maxRpm, resolved.hasBowThruster);
    this.menu.setLoadSupported(!resolved.isPlaning && !resolved.isSubmersible);
    this.syncContractsModalVessel();
    this.hud.setContractsSupported(
      !resolved.isPlaning &&
        !resolved.isSubmersible &&
        choice.id !== 'great-lakes-tug' &&
        choice.id !== 'tug-minnesota' &&
        choice.id !== 'viking-octantis',
    );
    this.cameraRig.setVesselLength(resolved.unitLength);
    this.cameraRig.setVesselBeam(resolved.beamM);
    this.syncCameraBridgeSpecs(resolved);
    this.cameraRig.setFocusOffsetForward(resolved.focusForwardM);
    this.autopilot.disengage();
    this.routePlanner.clear();
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.sounderModel.clear();
    this.lastShoalAlarmMs = -Infinity;
    this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
    this.vhfModel.reset(this.currentSpawn.lake);
    this.lastPlayedVhfId = 0;
    this.lastCaptionVhfId = 0;
    this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
    this.windshieldWeather.reset();
    this.lastBridgeMfdMs = -Infinity;
    this.hud.hideVhfCaption();
    this.helmConsole.resetRadarState();
    this.autopilot.setVesselProfile({
      lengthM: resolved.tugLengthM,
      maxRudderRad: resolved.maxRudder,
      isPlaning: resolved.isPlaning,
    });
    this.helmConsole.setVesselSpecs(resolved.maxRudder, resolved.maxRpm, resolved.hasBowThruster);
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.seenExplosionIds.clear();
    this.bridge.switchVessel(
      choice.id,
      { lat: this.currentSpawn.lat, lon: this.currentSpawn.lon, headingDeg: this.currentSpawn.headingDeg },
      resolved.target,
      this.currentLoadId,
      this.currentWaterLevelM,
      this.currentSpawn.id,
    );
  }

  private async respawn(spawn: PortSpawn): Promise<void> {
    if (this.activeChallenge) return;
    clearPersistedSession();
    this.logTracker.resetPositionAnchor();
    this.lastSaveMs = performance.now();
    this.rollWeatherSeed();
    if (spawn.lake !== this.currentSpawn.lake) {
      await this.loadLake(spawn);
      return;
    }
    this.currentSpawn = spawn;
    this.autopilot.disengage();
    this.routePlanner.clear();
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.sounderModel.clear();
    this.lastShoalAlarmMs = -Infinity;
    this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
    this.vhfModel.reset(spawn.lake);
    this.lastPlayedVhfId = 0;
    this.lastCaptionVhfId = 0;
    this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
    this.windshieldWeather.reset();
    this.lastBridgeMfdMs = -Infinity;
    this.hud.hideVhfCaption();
    this.helmConsole.resetRadarState();
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.cameraRig.setFocusOffsetForward(this.currentResolved.focusForwardM);
    this.chart.clearTrail();
    this.seenExplosionIds.clear();
    this.scene.setLake(spawn.lake);
    this.chart.setRangeIdx(spawn.lake === 'soo' || spawn.lake === 'welland' ? 0 : 2);
    this.bridge.respawn(
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      this.currentResolved.target,
      this.currentLoadId,
      this.currentWaterLevelM,
      this.currentChoice.id,
      this.currentWeatherSeed,
      spawn.id,
    );
    if (this.depthField?.isWindowed()) {
      const distM = this.windowCenter ? this.approxDistM(this.windowCenter, spawn) : Infinity;
      if (distM > Math.min(8_000, this.recenterDistM())) {
        const gen = this.loadGen;
        await this.mainTileLoader?.loadAround(spawn.lat, spawn.lon, this.visualRadiusDeg());
        if (gen === this.loadGen) {
          this.applyBathymetryWindow(spawn.lat, spawn.lon);
        }
      }
    }
  }

  private onAction(a: UiAction): void {
    switch (a) {
      case 'camera':
        this.cameraRig.cycle();
        this.helmConsole.onCameraModeChange(this.cameraRig.mode);
        break;
      case 'helmConsole':
        this.helmConsole.toggle();
        break;
      case 'radarToggle':
        this.helmConsole.toggleTab('radar');
        break;
      case 'sounderToggle':
        this.helmConsole.toggleTab('sounder');
        break;
      case 'vhfToggle':
        this.helmConsole.toggleTab('vhf');
        break;
      case 'autopilotToggle':
        this.toggleAutopilot();
        break;
      case 'autopilotTrack':
        if (this.autopilot.getMode() === 'track') {
          this.autopilot.disengage();
          this.controls.setAutopilotRudder(0, 0);
          this.hud.showNotice('Autopilot STANDBY', 2200);
        } else {
          this.engageTrackAutopilot();
        }
        break;
      case 'apHeadingLeft':
        this.nudgeApHeading(-1);
        break;
      case 'apHeadingRight':
        this.nudgeApHeading(1);
        break;
      case 'apHeadingLeftBig':
        this.nudgeApHeading(-10);
        break;
      case 'apHeadingRightBig':
        this.nudgeApHeading(10);
        break;
      case 'bridgeStationPort':
        if (this.cameraRig.mode === 'bridge') this.cameraRig.setBridgeStation('port');
        break;
      case 'bridgeStationCenter':
        if (this.cameraRig.mode === 'bridge') this.cameraRig.setBridgeStation('center');
        break;
      case 'bridgeStationStbd':
        if (this.cameraRig.mode === 'bridge') this.cameraRig.setBridgeStation('stbd');
        break;
      case 'toggleCoupling':
        this.bridge.toggleCoupling();
        break;
      case 'lockAction': {
        const locks = this.bridge.latest?.locks;
        const lockActive = Boolean(
          locks && (!locks.clearance || locks.clearance.distToLockM <= locks.hudRevealDistM),
        );
        const dockingWins = Boolean(
          this.dockingHud.isVisible() && !locks?.clearance?.insideChamber &&
          (!locks?.clearance ||
            this.bridge.latest?.harbor?.clearance?.isMoored ||
            (this.bridge.latest?.harbor?.clearance?.distToBerthM ?? Infinity) < locks.clearance.distToLockM),
        );
        if (dockingWins || !lockActive) {
          if (this.dockingHud.isVisible()) {
            this.bridge.sendBerthAction('toggleMoor', this.bridge.latest?.harbor?.clearance?.berthId);
          }
          break;
        }
        if (!locks) break;
        const activeCh = locks.locks.find((l) => l.id === locks.activeLockId);
        if (locks.clearance?.canCastOff || locks.clearance?.canMoor || activeCh?.moored) {
          this.bridge.sendLockAction('toggleMoor');
        } else {
          this.bridge.sendLockAction('request', locks.activeLockId);
        }
        break;
      }
      case 'timeUp':
      case 'timeDown': {
        if (this.activeChallenge) break;
        const n = CONFIG.timeScales.length;
        this.timeScaleIdx = Math.max(0, Math.min(n - 1, this.timeScaleIdx + (a === 'timeUp' ? 1 : -1)));
        this.bridge.setTimeScale(CONFIG.timeScales[this.timeScaleIdx]!);
        break;
      }
      case 'timeCycle': {
        if (this.activeChallenge) break;
        this.timeScaleIdx = (this.timeScaleIdx + 1) % CONFIG.timeScales.length;
        this.bridge.setTimeScale(CONFIG.timeScales[this.timeScaleIdx]!);
        break;
      }
      case 'pause':
        this.paused = !this.paused;
        this.bridge.setPaused(this.paused);
        break;
      case 'reset':
        this.resetVoyage();
        break;
      case 'help':
        this.hud.toggleHelp();
        break;
      case 'toggleSearchlight':
        this.controls.toggleSearchlight();
        break;
      case 'toggleSubmerge':
        this.toggleSubmergeCommand();
        break;
      case 'fireTorpedoBow':
        this.fireTorpedoCommand('bow');
        break;
      case 'fireTorpedoStern':
        this.fireTorpedoCommand('stern');
        break;
      case 'chart':
        if (this.dockingHud.isActiveForMooring()) {
          this.bridge.sendBerthAction('toggleMoor', this.bridge.latest?.harbor?.clearance?.berthId);
        } else {
          this.chart.toggle();
          this.helmConsole.setChartVisible(this.chart.isVisible());
        }
        break;
      case 'chartExpand':
        this.chart.toggleExpanded();
        break;
      case 'chartZoomIn':
        this.chart.zoomIn();
        break;
      case 'contracts':
        if (!this.activeChallenge) this.contractsModal.toggle();
        break;
      case 'logbook':
        this.logbookModal.toggle();
        break;
      case 'chartZoomOut':
        this.chart.zoomOut();
        break;
    }
  }

  private isAutopilotInhibited(world: WorldSnapshot | null | undefined, player: VesselSnapshot): boolean {
    return Boolean(
      player.damage.isGrounded ||
        player.damage.isBroken ||
        player.damage.isSunk ||
        world?.harbor?.clearance?.isMoored ||
        world?.locks?.locks.some((l) => l.moored),
    );
  }

  private toggleAutopilot(): void {
    const world = this.bridge.latest;
    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    if (this.autopilot.getMode() !== 'stby') {
      this.autopilot.disengage();
      this.controls.setAutopilotRudder(0, 0);
      this.hud.showNotice('Autopilot STANDBY', 2200);
      return;
    }
    if (!playerSnap || this.isAutopilotInhibited(world, playerSnap)) {
      this.hud.showNotice('Autopilot unavailable while moored/grounded', 2600);
      return;
    }
    this.autopilot.toggleHeadingHold(playerSnap.heading);
    const hdg = String(Math.round(this.autopilot.getTargetHeadingDeg()) % 360).padStart(3, '0');
    this.hud.showNotice(`Autopilot HDG ${hdg}°`, 2400);
  }

  private cycleAutopilotMode(): void {
    const next = nextAutopilotModeFromSwitch(
      this.autopilot.getMode(),
      this.routePlanner.hasActiveRoute(),
    );
    if (next === 'stby') {
      this.autopilot.disengage();
      this.controls.setAutopilotRudder(0, 0);
      this.hud.showNotice('Autopilot STANDBY', 2200);
      return;
    }
    if (next === 'hdg') {
      const world = this.bridge.latest;
      const playerSnap = world?.vessels.find((v) => v.id === 'player');
      if (!playerSnap || this.isAutopilotInhibited(world, playerSnap)) {
        this.hud.showNotice('Autopilot unavailable while moored/grounded', 2600);
        return;
      }
      this.autopilot.engageHeading(playerSnap.heading);
      const hdg = String(Math.round(this.autopilot.getTargetHeadingDeg()) % 360).padStart(3, '0');
      this.hud.showNotice(`Autopilot HDG ${hdg}°`, 2400);
      return;
    }
    this.engageTrackAutopilot();
  }

  private cycleWiper(): void {
    this.audio.unlock();
    this.audio.triggerBridgeDetentClick('switch');
    this.wiperMode = cycleWiperMode(this.wiperMode);
    this.hud.showNotice(`Wipers: ${this.wiperMode.toUpperCase()}`, 1800);
  }

  private toggleHorizonStabilized(): void {
    this.audio.unlock();
    this.audio.triggerBridgeDetentClick('switch');
    const next = !this.cameraRig.isHorizonStabilized();
    this.cameraRig.setHorizonStabilized(next);
    this.hud.showNotice(`Horizon stabilization: ${next ? 'ON' : 'OFF'}`, 2000);
  }

  private focusPilothouseMfd(mfd: 'radar' | 'sounder' | 'ecdis' | 'vhf'): void {
    this.audio.unlock();
    this.audio.triggerBridgeDetentClick('switch');
    if (mfd === 'ecdis') {
      this.chart.openRoutePlanner();
      return;
    }
    this.helmConsole.openTab(mfd);
  }

  private nudgeApHeading(deltaDeg: number): void {
    this.autopilot.nudgeTargetHeadingDeg(deltaDeg);
  }

  private engageTrackAutopilot(): void {
    const world = this.bridge.latest;
    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    if (!playerSnap || this.isAutopilotInhibited(world, playerSnap)) {
      this.hud.showNotice('Autopilot unavailable while moored/grounded', 2600);
      return;
    }
    if (!this.routePlanner.hasActiveRoute()) {
      this.hud.showNotice('Plot a route waypoint first (Tab → Plot)', 2600);
      return;
    }
    this.autopilot.engageTrack(this.lastRouteSnap.losHeadingRad ?? playerSnap.heading);
    const idx = this.routePlanner.getActiveIndex() + 1;
    const total = this.routePlanner.getWaypoints().length;
    this.hud.showNotice(`Autopilot TRACK · WPT ${idx}/${total}`, 2400);
  }

  private autoRouteToChannel(): void {
    const playerSnap = this.bridge.latest?.vessels.find((v) => v.id === 'player');
    const channel = this.ports.channels?.find((c) => c.lake === this.currentSpawn.lake);
    if (!playerSnap || !channel || channel.waypoints.length < 2) {
      this.hud.showNotice('No shipping channel defined for this lake', 2400);
      return;
    }
    const start = this.currentGeo.toLatLon(playerSnap.east, playerSnap.north);
    const wps = buildChannelRouteWaypoints(channel.waypoints, start, null, undefined, this.currentGeo);
    if (wps.length === 0) return;
    this.routePlanner.setWaypoints(wps, 0);
    this.lastSaveMs = 0;
    this.hud.showNotice(`Channel route plotted (${wps.length} waypoints)`, 2600);
  }

  private autoRouteToContract(): void {
    const world = this.bridge.latest;
    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    const ctr = world?.contracts?.active;
    if (!playerSnap || !ctr) {
      this.hud.showNotice('No active cargo contract', 2400);
      return;
    }
    const targetBerthId =
      ctr.status === 'accepted' || ctr.status === 'loading'
        ? ctr.spec.originBerthId
        : ctr.status === 'in_transit' || ctr.status === 'unloading'
          ? ctr.spec.destBerthId
          : null;
    if (!targetBerthId) {
      this.hud.showNotice('Contract has no pending berth target', 2400);
      return;
    }
    const berth = DEFAULT_BERTHS.find((b) => b.id === targetBerthId);
    if (!berth) return;

    const start = this.currentGeo.toLatLon(playerSnap.east, playerSnap.north);
    const channel = this.ports.channels?.find((c) => c.lake === this.currentSpawn.lake);
    if (berth.lake === this.currentSpawn.lake) {
      const [oe, on] = this.currentGeo.toLocal({ lat: berth.lat, lon: berth.lon });
      const rad = berth.headingDeg * DEG;
      const stE = Math.cos(rad);
      const stN = -Math.sin(rad);
      const appLatLon = this.currentGeo.toLatLon(
        oe + 120 * berth.waterNormalSide * stE,
        on + 120 * berth.waterNormalSide * stN,
      );
      const wps = buildChannelRouteWaypoints(
        channel?.waypoints ?? [],
        start,
        appLatLon,
        berth.berthName,
        this.currentGeo,
      );
      this.routePlanner.setWaypoints(wps, 0);
      this.lastSaveMs = 0;
      this.hud.showNotice(`Route plotted to ${berth.berthName}`, 2800);
      return;
    }
    if (world?.locks) {
      const lockLatLon = this.currentGeo.toLatLon(world.locks.originEast, world.locks.originNorth);
      const wps = buildChannelRouteWaypoints(
        channel?.waypoints ?? [],
        start,
        lockLatLon,
        world.locks.title,
        this.currentGeo,
      );
      this.routePlanner.setWaypoints(wps, 0);
      this.lastSaveMs = 0;
      this.hud.showNotice(`Route plotted via ${world.locks.title}`, 2800);
      return;
    }
    this.hud.showNotice('Contract berth is in another lake — transit portal first', 3000);
  }

  private toggleSubmergeCommand(): void {
    if (!this.currentResolved.isSubmersible) return;
    this.controls.toggleSubmerge();
    this.hud.showNotice(
      this.controls.submerge
        ? 'Flooding main ballast — diving to conning tower trim'
        : 'Blowing main ballast — surfacing',
    );
  }

  private fireTorpedoCommand(tubeEnd: 'bow' | 'stern'): void {
    if (!this.currentResolved.hasTorpedoes) return;
    this.audio.unlock();
    const st = this.bridge.latest?.torpedoStatus;
    if (st) {
      const ready = tubeEnd === 'bow' ? st.bowReady : st.sternReady;
      const cooldown = tubeEnd === 'bow' ? st.bowCooldownS : st.sternCooldownS;
      if (ready <= 0) {
        this.hud.showNotice(st.reserveAmmo > 0 ? 'Tubes reloading…' : 'No torpedoes remaining', 2400);
        return;
      }
      if (cooldown > 0.05) return;
    }
    this.bridge.fireTorpedo(tubeEnd);
  }

  private cargoDefForResolved(): { defId: string; beamM: number } {
    const t = this.currentResolved.target;
    if ('coupling' in t) {
      return { defId: t.barge.id, beamM: t.barge.dimensions.beam };
    }
    return { defId: t.id, beamM: t.dimensions.beam };
  }

  private syncContractsModalVessel(): void {
    this.contractsModal?.setVesselDefId(this.cargoDefForResolved().defId);
  }

  private async dispatchToContractOrigin(spec: CargoContractSpec): Promise<void> {
    if (this.activeChallenge) return;
    if (this.bridge.isOnline) {
      this.bridge.sendContractAction('accept', spec.id);
      return;
    }
    const { beamM } = this.cargoDefForResolved();
    const dispatch = computeContractDispatchSpawn(spec.originBerthId, beamM);
    if (!dispatch) return;

    clearPersistedSession();
    this.logTracker.resetPositionAnchor();
    this.lastSaveMs = performance.now();
    this.currentLoadId = 'ballast';
    this.menu.loadSelect.value = 'ballast';

    if (dispatch.lake !== this.currentSpawn.lake) {
      const baseSpawn =
        findNearestSpawnInLake(this.ports.spawns, dispatch.lake, dispatch.spawn.lat, dispatch.spawn.lon) ??
        this.currentSpawn;
      this.menu.setSelectedSpawn(baseSpawn.id);
      await this.loadLake({
        ...baseSpawn,
        lat: dispatch.spawn.lat,
        lon: dispatch.spawn.lon,
        headingDeg: dispatch.spawn.headingDeg,
      });
    } else {
      this.autopilot.disengage();
      this.routePlanner.clear();
      this.sounderModel.clear();
      this.lastShoalAlarmMs = -Infinity;
      this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
      this.vhfModel.reset(this.currentSpawn.lake);
      this.lastPlayedVhfId = 0;
      this.lastCaptionVhfId = 0;
      this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
      this.windshieldWeather.reset();
      this.lastBridgeMfdMs = -Infinity;
      this.hud.hideVhfCaption();
      this.controls.reset();
      this.cameraRig.resetTarget();
      this.chart.clearTrail();
      this.bridge.respawn(
        dispatch.spawn,
        this.currentResolved.target,
        'ballast',
        this.currentWaterLevelM,
        this.currentChoice.id,
        this.currentWeatherSeed,
        this.currentSpawn.id,
      );
    }
    this.bridge.sendContractAction('accept', spec.id);
    this.hud.showNotice(`Dispatched in ballast to ${spec.title}`);
  }

  private frame(now: number): void {
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;

    const inputsChanged = this.controls.update(dt);
    const world = this.bridge.latest;
    const couplings = world?.couplings ?? [];
    const activeNotch = couplings.find(
      (c) => c.tugId === 'player' && (c.type === 'itb' || c.type === 'atb') && (c.status === 'coupled' || c.status === 'warning'),
    );
    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    let routeSnap: RouteGuidanceSnapshot = EMPTY_ROUTE_GUIDANCE;
    if (playerSnap) {
      routeSnap = this.routePlanner.evaluate({
        east: playerSnap.east,
        north: playerSnap.north,
        headingRad: playerSnap.heading,
        sogMs: playerSnap.sog,
        vesselLengthM: activeNotch ? this.currentResolved.unitLength : this.currentResolved.tugLengthM,
        geo: this.currentGeo,
      });
      if (routeSnap.advancedThisStep) {
        this.hud.showNotice(
          `Next WPT ${routeSnap.activeIndex + 1}/${routeSnap.waypointCount}: ${routeSnap.activeWaypointName}`,
          2600,
        );
      } else if (routeSnap.completedThisStep) {
        if (this.autopilot.getMode() === 'track') {
          this.autopilot.engageHeading(playerSnap.heading);
          this.hud.showNotice('Route complete — holding final heading (HDG)', 3200);
        } else {
          this.hud.showNotice('Arrived at destination waypoint', 3000);
        }
      }
    }
    this.lastRouteSnap = routeSnap;

    let apChanged = false;
    let apSnap: AutopilotSnapshot;
    if (world && playerSnap) {
      this.autopilot.setVesselProfile({
        lengthM: activeNotch ? this.currentResolved.unitLength : this.currentResolved.tugLengthM,
        maxRudderRad: this.currentResolved.maxRudder,
        isPlaning: this.currentResolved.isPlaning,
      });
      const wasEngaged = this.autopilot.getMode() !== 'stby';
      const simDt = !world.paused ? dt * Math.max(1, world.timeScale) : 0;
      apSnap = this.autopilot.step(
        {
          headingRad: playerSnap.heading,
          yawRateRadS: playerSnap.r,
          surgeMs: playerSnap.u,
          throttle: this.controls.input.throttle,
          inhibited: this.isAutopilotInhibited(world, playerSnap),
          trackTargetHeadingRad: routeSnap.losHeadingRad,
        },
        simDt,
      );
      if (wasEngaged && apSnap.mode === 'stby') {
        apChanged = this.controls.setAutopilotRudder(0, 0);
        this.hud.showNotice(
          apSnap.status === 'unavailable' ? 'Autopilot disengaged — moored/grounded' : 'Autopilot disengaged',
          2600,
        );
      } else if (apSnap.mode !== 'stby') {
        apChanged = this.controls.setAutopilotRudder(apSnap.rudderCmdRad);
      }
    } else {
      apSnap = {
        mode: this.autopilot.getMode(),
        status: this.autopilot.getMode() === 'stby' ? 'standby' : 'engaged',
        targetHeadingDeg: this.autopilot.getTargetHeadingDeg(),
        targetHeadingRad: this.autopilot.getTargetHeadingRad(),
        headingErrorRad: 0,
        rudderCmdRad: 0,
        trimRad: 0,
      };
    }

    const effectiveHorn = this.controls.hornHeld || this.audio.saluteHornActive;
    const flags =
      (effectiveHorn ? FLAG_HORN_ACTIVE : 0) |
      (this.controls.searchlightOn ? FLAG_SEARCHLIGHT_ON : 0) |
      (this.currentResolved.isSubmersible && this.controls.submerge ? FLAG_SUBMERGE : 0);
    if (inputsChanged || apChanged || flags !== this.lastSentFlags) {
      this.bridge.sendControls(this.controls.input, flags);
      this.lastSentFlags = flags;
    }
    if (now - this.lastAimSendMs >= 65 && this.controls.consumeAimDirty()) {
      this.bridge.setSearchlightAim(this.controls.searchlightYawRad, this.controls.searchlightPitchRad);
      this.lastAimSendMs = now;
    }

    const interpNow = performance.now();
    const rawVessels = this.bridge.interpolated(interpNow);
    const vessels = rawVessels.map((v) =>
      v.id === 'player'
        ? {
            ...v,
            hornActive: effectiveHorn || Boolean(v.hornActive),
            searchlightOn: this.controls.searchlightOn || Boolean(v.searchlightOn),
            searchlightYawRad: this.controls.searchlightYawRad,
            searchlightPitchRad: this.controls.searchlightPitchRad,
            submergeActive: (this.currentResolved.isSubmersible && this.controls.submerge) || Boolean(v.submergeActive),
          }
        : v,
    );
    const simTime = this.bridge.interpolatedSimTime(interpNow);
    const torpedoes = this.bridge.interpolatedTorpedoes(interpNow);
    const explosions = world?.explosions ?? [];
    this.scene.update(
      vessels,
      couplings,
      simTime,
      this.renderer.camera,
      world?.locks,
      world?.harbor,
      world?.challenge?.activeGate,
      world?.atmosphere,
      dt,
      world?.timeScale ?? 1,
      torpedoes,
      explosions,
    );

    this.cameraRig.setFocusOffsetForward(activeNotch ? this.currentResolved.focusForwardM : 0);

    const playerTarget = this.currentResolved.target;
    const playerDefId = 'coupling' in playerTarget ? playerTarget.tug.id : playerTarget.id;
    const pilothouseControlState: PilothouseControlVisualState | undefined = playerSnap
      ? {
          rudderCmdRad: this.controls.input.rudder,
          rudderActRad:
            playerSnap.rudder.reduce((a, b) => a + b, 0) / Math.max(playerSnap.rudder.length, 1),
          maxRudderRad: this.currentResolved.maxRudder,
          throttleCmd: this.controls.input.throttle,
          rpmFrac: playerSnap.rpm.map((r) => r / Math.max(1, this.currentResolved.maxRpm)),
          thruster: this.controls.input.thruster,
          hornActive: effectiveHorn,
          searchlightOn: this.controls.searchlightOn,
          searchlightYawRad: this.controls.searchlightYawRad,
          searchlightPitchRad: this.controls.searchlightPitchRad,
          autopilotMode: apSnap.mode,
          hasRoute: this.routePlanner.hasActiveRoute(),
          wiperMode: this.wiperMode,
        }
      : undefined;
    let bridgeDisplayInput: PilothouseDisplayInput | undefined;
    if (this.cameraRig.mode === 'bridge' && world && playerSnap) {
      const weatherState = this.windshieldWeather.step({
        hsM: world.hsM,
        windKn: world.windKn,
        sogMs: playerSnap.sog,
        visibilityM: world.atmosphere?.visibilityM ?? 15000,
        pitchRad: playerSnap.pitch,
        isPlaning: this.currentResolved.isPlaning,
        isSubmerged: Boolean(playerSnap.submergeActive) && this.currentResolved.isSubmersible,
        realDt: world.paused ? 0 : dt,
        wiperMode: this.wiperMode,
      });
      if (weatherState.wiperSwishEdge && !world.paused) {
        this.audio.triggerWiperSwish(weatherState.wetness);
      }
      if (now - this.lastBridgeMfdMs >= 100) {
        this.lastBridgeMfdMs = now;
        const preUnackedDanger = this.lastArpaResult.targets.some(
          (t) => t.threat === 'danger' && !this.ackedDangerIds.has(t.id),
        );
        this.helmConsole.updateBridgeMfds({
          world,
          player: playerSnap,
          arpaResult: this.lastArpaResult,
          unackedDanger: preUnackedDanger,
          sounderSnap: this.lastSounderSnap,
          realDt: world.paused ? 0 : dt,
        });
      }
      const inst = this.helmConsole.getInstrumentCanvases();
      bridgeDisplayInput = {
        world,
        player: playerSnap,
        apSnap,
        routeSnap,
        arpaResult: this.lastArpaResult,
        sounderSnap: this.lastSounderSnap,
        vhfSnap: this.lastVhfSnap,
        weather: weatherState,
        nightFactor: world.atmosphere?.nightFactor ?? 0,
        maxRudderRad: this.currentResolved.maxRudder,
        useSpinScreen: getPilothouseSpec(playerDefId).archetype === 'classic_laker',
        sources: {
          radarCanvas: inst.radar,
          sounderCanvas: inst.sounder,
          chartCanvas: this.chart.getCanvas(),
        },
        nowMs: now,
      };
    }
    this.scene.updatePilothouse(
      playerDefId,
      this.cameraRig.mode,
      this.currentBridgeWingHalfSpanM,
      {
        shaftCount: this.currentResolved.shaftCount,
        hasBowThruster: this.currentResolved.hasBowThruster,
        hasSearchlight: playerDefId !== 'great-lakes-barge',
      },
      pilothouseControlState,
      dt,
      bridgeDisplayInput,
    );
    this.pilothouseInteraction.setContext({
      active: this.cameraRig.mode === 'bridge',
      pilothouse: this.scene.getPilothouse(),
      state: pilothouseControlState ?? null,
    });

    const playerObj = this.scene.vesselObject('player');
    if (playerObj) this.cameraRig.update(playerObj.group, playerObj.bridgeEye, dt);
    // Re-centre sky/water on the camera after it moved this frame.
    this.scene.sky.follow(this.renderer.camera);
    const focusPos = playerObj?.group.position;
    this.scene.ocean.update(simTime, this.renderer.camera, focusPos);
    this.scene.renderPrePass(this.renderer.camera, simTime, focusPos);

    if (playerSnap && world && this.depthField && !this.lakeTransitioning) {
      const posLatLon = this.currentGeo.toLatLon(playerSnap.east, playerSnap.north);
      const nextLake = this.activeChallenge
        ? null
        : checkLakeTransition(this.currentSpawn.lake, posLatLon.lat, posLatLon.lon);
      if (nextLake) {
        void this.transitionToLake(nextLake, world, playerSnap);
        this.renderer.render(this.scene.scene);
        requestAnimationFrame((t) => this.frame(t));
        return;
      }
      if (this.depthField.isWindowed() && this.windowCenter) {
        if (this.approxDistM(this.windowCenter, posLatLon) > this.recenterDistM()) {
          this.mainTileLoader?.ensureAround(posLatLon.lat, posLatLon.lon, this.visualRadiusDeg());
          this.applyBathymetryWindow(posLatLon.lat, posLatLon.lon);
        }
      }
    }
    if (playerSnap && world) {
      this.logTracker.sampleWorld({
        world,
        playerSnap,
        couplings,
        dtRealS: dt,
        isOnline: this.bridge.isOnline,
        choiceId: this.currentChoice.id,
        lake: this.currentSpawn.lake,
        isChallengeActive: this.activeChallenge !== null,
      });
    }
    const chalSnap = world?.challenge;
    if (this.activeChallenge && chalSnap) {
      this.challengeHud.update(
        chalSnap,
        this.activeChallenge.target,
        this.logbookStore.getLog().challenges[this.activeChallenge.spec.id],
      );
      if (
        !this.activeChallenge.finishedHandled &&
        (chalSnap.status === 'passed' || chalSnap.status === 'failed') &&
        chalSnap.reportCard
      ) {
        this.activeChallenge.finishedHandled = true;
        const card = chalSnap.reportCard;
        const spec = this.activeChallenge.spec;
        const callsign = this.logbookStore.getLog().callsign || getSavedUsername() || 'Captain';
        const shareToken = card.passed
          ? encodeChallengeShareToken({
              challengeId: spec.id,
              totalScore: card.totalScore,
              elapsedS: card.elapsedS,
              grade: card.grade,
              touchKn: card.touchSpeedKn,
              minHullPct: card.minHullIntegrity,
              cleanRun: card.minHullIntegrity >= 99.5 && !card.hadGrounding,
              callsign,
            })
          : null;
        const isPb = this.logTracker.recordChallengeResult(card, spec, shareToken);
        this.reportCardModal.show(card, spec, callsign, isPb, this.activeChallenge.target);
      }
    } else {
      this.challengeHud.update(undefined, null, undefined);
    }
    // Evaluate ARPA contacts at ~4 Hz
    if (world && playerSnap && now - this.lastArpaEvalMs >= 250) {
      this.lastArpaEvalMs = now;
      const contacts = collectArpaContacts(
        world,
        playerSnap,
        (defId) => this.vesselDefsById.get(defId)?.name ?? defId,
      );
      this.lastArpaResult = evaluateArpa(
        {
          east: playerSnap.east,
          north: playerSnap.north,
          headingRad: playerSnap.heading,
          cogRad: playerSnap.sog >= 0.25 ? playerSnap.cog : playerSnap.heading,
          sogMs: playerSnap.sog,
        },
        contacts,
        {
          maxRangeNm: 18,
          manualIds: this.manualArpaIds,
          autoGuard: this.arpaAutoGuard,
        },
      );
      const dangerIds = new Set(
        this.lastArpaResult.targets.filter((t) => t.threat === 'danger').map((t) => t.id),
      );
      for (const id of this.ackedDangerIds) {
        if (!dangerIds.has(id)) this.ackedDangerIds.delete(id);
      }
    }
    const unackedDanger = this.lastArpaResult.targets.some(
      (t) => t.threat === 'danger' && !this.ackedDangerIds.has(t.id),
    );
    if (unackedDanger && world && !world.paused && now - this.lastRadarAlarmMs >= 15_000) {
      this.audio.triggerRadarAlarm();
      this.lastRadarAlarmMs = now;
    }

    let sounderSnap: SounderSnapshot = EMPTY_SOUNDER_SNAPSHOT;
    if (world && playerSnap) {
      const coupling = couplings.find((c) => c.tugId === playerSnap.id);
      const bargeSnap = coupling ? world.vessels.find((x) => x.id === coupling.bargeId) : undefined;
      const bargeWorse = Boolean(
        bargeSnap && bargeSnap.ukc !== null && (playerSnap.ukc === null || bargeSnap.ukc < playerSnap.ukc),
      );
      const effDepthM = bargeWorse ? bargeSnap!.depth : playerSnap.depth;
      const effDraftM = bargeWorse ? bargeSnap!.draft : playerSnap.draft;
      const effSquatM = Math.max(playerSnap.squat, bargeSnap?.squat ?? 0);
      const effUkcM = bargeWorse ? bargeSnap!.ukc : playerSnap.ukc;
      const effGrounded = playerSnap.damage.isGrounded || Boolean(bargeSnap?.damage.isGrounded);
      sounderSnap = this.sounderModel.update({
        simTime,
        depthM: effDepthM,
        draftM: effDraftM,
        squatM: effSquatM,
        ukcM: effUkcM,
        isGrounded: effGrounded,
        east: playerSnap.east,
        north: playerSnap.north,
        headingRad: playerSnap.heading,
        lengthM: activeNotch ? this.currentResolved.unitLength : this.currentResolved.tugLengthM,
        waterLevelM: this.currentWaterLevelM,
        depthField: this.depthField,
        geo: this.currentGeo,
      });
      if (
        sounderSnap.unackedAlarm &&
        !world.paused &&
        (sounderSnap.alarmJustTriggered || now - this.lastShoalAlarmMs >= 12_000)
      ) {
        this.audio.triggerShoalAlarm();
        this.lastShoalAlarmMs = now;
      }
    }
    this.lastSounderSnap = sounderSnap;

    const vhfTabVisible =
      this.helmConsole.isOpen() && this.helmConsole.getActiveTab() === 'vhf';
    let vhfSnap: VhfSnapshot = EMPTY_VHF_SNAPSHOT;
    if (world && playerSnap) {
      vhfSnap = this.vhfModel.update({
        lake: this.currentSpawn.lake,
        vesselName: this.currentResolved.name,
        world,
        player: playerSnap,
        arpa: this.lastArpaResult,
        geo: this.currentGeo,
        realDt: dt,
        tabVisible: vhfTabVisible,
      });
      if (vhfSnap.lastMessageId > this.lastPlayedVhfId) {
        const newest = vhfSnap.messages[vhfSnap.messages.length - 1];
        if (newest && !vhfSnap.squelchMuted && !world.paused) {
          this.audio.triggerVhfSquelch(newest.priority, newest.fromSelf);
        }
        this.lastPlayedVhfId = vhfSnap.lastMessageId;
      }
      if (vhfSnap.lastMessageId > this.lastCaptionVhfId) {
        const newest = vhfSnap.messages[vhfSnap.messages.length - 1];
        if (newest && !newest.fromSelf && !vhfTabVisible) {
          this.hud.showVhfCaption(newest);
        }
        this.lastCaptionVhfId = vhfSnap.lastMessageId;
      }
    }
    this.lastVhfSnap = vhfSnap;

    this.hud.update(world, playerSnap, this.cameraRig.mode, this.bridge.getPingMs(), routeSnap);
    this.hud.syncAutopilotState(apSnap, routeSnap);
    this.hud.setRadarState(
      this.helmConsole.isOpen() && this.helmConsole.getActiveTab() === 'radar',
      this.lastArpaResult.dangerCount,
    );
    this.hud.setSounderState(
      this.helmConsole.isOpen() && this.helmConsole.getActiveTab() === 'sounder',
      sounderSnap.alarmState,
    );
    this.hud.setVhfState(vhfTabVisible, vhfSnap.unreadCount, vhfSnap.hasUrgentUnread);
    const look = this.cameraRig.getBridgeLookDeg();
    this.helmConsole.update({
      world,
      player: playerSnap,
      apSnap,
      routeSnap,
      arpaResult: this.lastArpaResult,
      unackedDanger,
      sounderSnap,
      vhfSnap,
      realDt: dt,
      cameraMode: this.cameraRig.mode,
      bridgeStation: look.station,
      bridgeLookYawDeg: look.yawDeg,
      wiperMode: this.wiperMode,
      horizonStabilized: this.cameraRig.isHorizonStabilized(),
    });
    this.hud.syncLightingAndAudioState({
      hornActive: effectiveHorn,
      searchlightOn: this.controls.searchlightOn,
      searchlightSupported: playerDefId !== 'great-lakes-barge',
      submergeSupported: this.currentResolved.isSubmersible,
      submergeActive: this.controls.submerge,
      muted: this.audio.muted,
      volume: this.audio.masterVolume,
    });
    this.hud.syncTorpedoState(this.currentResolved.hasTorpedoes, world?.torpedoStatus);
    const camMat = this.renderer.camera.matrixWorld.elements;
    const listenerEast = this.renderer.camera.position.x;
    const listenerNorth = -this.renderer.camera.position.z;
    const listenerRightEast = camMat[0] ?? 1;
    const listenerRightNorth = -(camMat[2] ?? 0);
    for (const exp of explosions) {
      if (!this.seenExplosionIds.has(exp.id)) {
        this.seenExplosionIds.add(exp.id);
        const dE = exp.east - listenerEast;
        const dN = exp.north - listenerNorth;
        const dist = Math.hypot(dE, dN);
        const pan = dist > 1 ? (dE * listenerRightEast + dN * listenerRightNorth) / dist : 0;
        this.audio.triggerTorpedoExplosion(dist, pan, exp.intensity);
      }
    }
    this.audio.update({
      snap: world
        ? { ...world, vessels: vessels.length > 0 ? vessels : world.vessels }
        : null,
      playerDefId,
      maxRpm: this.currentResolved.maxRpm,
      cameraMode: this.cameraRig.mode,
      listenerEast,
      listenerNorth,
      listenerRightEast,
      listenerRightNorth,
      playerHornOverride: effectiveHorn,
      paused: Boolean(world?.paused ?? this.paused),
      nowMs: now,
      realDt: dt,
    });
    const clrBerth = world?.harbor?.clearance;
    const clrLock = world?.locks?.clearance;
    const dockingWins = Boolean(
      clrBerth &&
        !clrLock?.insideChamber &&
        (!clrLock || clrBerth.isMoored || clrBerth.distToBerthM < clrLock.distToLockM),
    );
    this.lockHud.update(dockingWins ? undefined : world?.locks, playerSnap);
    this.dockingHud.update(
      world?.harbor,
      Boolean(clrLock?.insideChamber || (!dockingWins && clrLock && clrLock.distToLockM <= (world?.locks?.hudRevealDistM ?? 0))),
      world?.cargo,
      world?.contracts?.active,
    );
    this.contractsModal.update(world?.contracts, this.bridge.isOnline);
    const activeCtr = world?.contracts?.active;
    this.menu.setLoadLocked(
      Boolean(
        activeCtr &&
          activeCtr.status !== 'completed' &&
          activeCtr.status !== 'failed' &&
          activeCtr.status !== 'abandoned',
      ),
    );
    const hasContractTarget = Boolean(
      activeCtr &&
        (activeCtr.status === 'accepted' ||
          activeCtr.status === 'loading' ||
          activeCtr.status === 'in_transit' ||
          activeCtr.status === 'unloading'),
    );
    const hasChannel = Boolean(this.ports.channels?.some((c) => c.lake === this.currentSpawn.lake && c.waypoints.length >= 2));
    this.chart.setRouteState(this.routePlanner.getWaypoints(), routeSnap, apSnap.mode, {
      hasChannel,
      hasContractTarget,
    });
    this.chart.update(playerSnap, world ?? undefined);
    const vw = this.renderer.gl.domElement.clientWidth || window.innerWidth;
    const vh = this.renderer.gl.domElement.clientHeight || window.innerHeight;
    this.shipLabels.update(
      vessels,
      couplings,
      this.vesselDefsById,
      this.renderer.camera,
      vw,
      vh,
      vessels.find((v) => v.id === 'player') ?? playerSnap,
    );
    if (world && now - this.lastSaveMs >= SAVE_INTERVAL_MS) {
      this.saveSessionNow(now);
    }
    this.renderer.render(this.scene.scene);
    requestAnimationFrame((t) => this.frame(t));
  }

  private resetVoyage(): void {
    if (this.activeChallenge) {
      this.retryActiveChallenge();
      return;
    }
    clearPersistedSession();
    this.logTracker.resetPositionAnchor();
    this.lastSaveMs = performance.now();
    this.autopilot.disengage();
    this.routePlanner.clear();
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.sounderModel.clear();
    this.lastShoalAlarmMs = -Infinity;
    this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
    this.vhfModel.reset(this.currentSpawn.lake);
    this.lastPlayedVhfId = 0;
    this.lastCaptionVhfId = 0;
    this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
    this.windshieldWeather.reset();
    this.lastBridgeMfdMs = -Infinity;
    this.hud.hideVhfCaption();
    this.helmConsole.resetRadarState();
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.seenExplosionIds.clear();
    this.bridge.reset(this.rollWeatherSeed());
    if (this.depthField?.isWindowed() && this.windowCenter) {
      if (this.approxDistM(this.windowCenter, this.currentSpawn) > Math.min(8_000, this.recenterDistM())) {
        const gen = this.loadGen;
        void this.mainTileLoader?.loadAround(this.currentSpawn.lat, this.currentSpawn.lon, this.visualRadiusDeg()).then(() => {
          if (gen === this.loadGen) this.applyBathymetryWindow(this.currentSpawn.lat, this.currentSpawn.lon);
        });
      }
    }
  }

  private retryActiveChallenge(): void {
    if (!this.activeChallenge) return;
    const { spec } = this.activeChallenge;
    this.reportCardModal.close();
    this.activeChallenge.finishedHandled = false;
    this.logTracker.resetPositionAnchor();
    this.logTracker.recordChallengeAttempt(spec.id);
    this.autopilot.disengage();
    this.sounderModel.clear();
    this.lastShoalAlarmMs = -Infinity;
    this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
    this.vhfModel.reset(this.currentSpawn.lake);
    this.lastPlayedVhfId = 0;
    this.lastCaptionVhfId = 0;
    this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
    this.windshieldWeather.reset();
    this.lastBridgeMfdMs = -Infinity;
    this.hud.hideVhfCaption();
    this.controls.reset();
    if (spec.spawn.initialThrottle !== undefined) {
      this.controls.setThrottle(spec.spawn.initialThrottle);
    }
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.seenExplosionIds.clear();
    this.paused = false;
    this.bridge.reset(spec.weather.waveSeed);
  }

  private async startChallenge(spec: ChallengeSpec, target: ShareTargetRecord | null): Promise<void> {
    const choice = CONFIG.vessels.find((v) => v.id === spec.vesselChoiceId);
    const resolved = choice ? this.resolvedChoices.get(choice.id) : undefined;
    if (!choice || !resolved) {
      this.hud.showNotice(`Unavailable vessel for challenge: ${spec.vesselChoiceId}`);
      return;
    }

    const gen = ++this.loadGen;
    this.reportCardModal.close();
    this.contractsModal.close();
    this.logbookModal.close();
    this.activeChallenge = { spec, target, finishedHandled: false };
    this.logTracker.resetPositionAnchor();
    this.logTracker.recordChallengeAttempt(spec.id);

    this.currentChoice = choice;
    this.currentResolved = resolved;
    this.currentLoadId = spec.loadId;
    this.currentWaterLevelM = spec.waterLevelM;
    this.currentWaterLevelId =
      WATER_LEVEL_LIST.find((w) => Math.abs(w.offsetM - spec.waterLevelM) < 0.05)?.id ?? 'datum';
    this.timeScaleIdx = 0;
    this.paused = false;

    const baseSpawn = findNearestSpawnInLake(this.ports.spawns, spec.lake, spec.spawn.lat, spec.spawn.lon) ?? this.ports.spawns[0]!;
    this.currentSpawn = {
      ...baseSpawn,
      lake: spec.lake,
      lat: spec.spawn.lat,
      lon: spec.spawn.lon,
      headingDeg: spec.spawn.headingDeg,
    };
    this.currentGeo = new Geo(LAKE_ORIGINS[spec.lake]);
    this.depthField = null;
    this.windowCenter = null;
    this.seenExplosionIds.clear();

    this.hud.setVesselSpecs(resolved.name, resolved.maxRudder, resolved.maxRpm, resolved.hasBowThruster);
    this.hud.setContractsSupported(false);
    this.hud.setChallengeMode(true);
    this.menu.vesselSelect.value = choice.id;
    this.menu.setLoadSupported(!resolved.isPlaning);
    this.menu.loadSelect.value = spec.loadId;
    this.menu.weatherSelect.value = spec.weather.presetId;
    this.menu.timeOfDaySelect.value = spec.atmosphere?.timeOfDay ?? 'day';
    this.menu.fogSelect.value = spec.atmosphere?.visibility ?? 'clear';
    this.menu.waterLevelSelect.value = this.currentWaterLevelId;
    this.menu.setChallengeLocked(true, () => void this.exitChallenge());

    this.controls.setMaxRudder(resolved.maxRudder);
    this.autopilot.disengage();
    this.routePlanner.clear();
    this.sounderModel.clear();
    this.lastShoalAlarmMs = -Infinity;
    this.lastSounderSnap = EMPTY_SOUNDER_SNAPSHOT;
    this.vhfModel.reset(spec.lake);
    this.lastPlayedVhfId = 0;
    this.lastCaptionVhfId = 0;
    this.lastVhfSnap = EMPTY_VHF_SNAPSHOT;
    this.windshieldWeather.reset();
    this.lastBridgeMfdMs = -Infinity;
    this.hud.hideVhfCaption();
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.helmConsole.resetRadarState();
    this.autopilot.setVesselProfile({
      lengthM: resolved.tugLengthM,
      maxRudderRad: resolved.maxRudder,
      isPlaning: resolved.isPlaning,
    });
    this.helmConsole.setVesselSpecs(resolved.maxRudder, resolved.maxRpm, resolved.hasBowThruster);
    this.controls.reset();
    if (spec.spawn.initialThrottle !== undefined) {
      this.controls.setThrottle(spec.spawn.initialThrottle);
    }
    this.cameraRig.setVesselLength(resolved.unitLength);
    this.cameraRig.setVesselBeam(resolved.beamM);
    this.syncCameraBridgeSpecs(resolved);
    this.cameraRig.setFocusOffsetForward(resolved.focusForwardM);
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.chart.setRangeIdx(spec.lake === 'soo' || spec.lake === 'welland' ? 0 : 2);
    this.chart.setLakeName(LAKE_LABELS[spec.lake]);
    this.chart.setShoreline(null, this.currentGeo);
    this.chart.setBridges(spec.lake, this.currentGeo);
    this.helmConsole.setShoreline(null, this.currentGeo);
    this.helmConsole.setBridges(spec.lake, this.currentGeo);
    this.helmConsole.setDefaultRadarRange(spec.lake);
    this.manualArpaIds.clear();
    this.ackedDangerIds.clear();
    this.lastArpaResult = EMPTY_ARPA_RESULT;
    this.lastArpaEvalMs = -Infinity;
    this.helmConsole.resetRadarState();
    this.chart.setWaterLevel(spec.waterLevelM);
    this.scene.setLake(spec.lake);
    this.scene.setWaterLevel(spec.waterLevelM);
    this.scene.setShoreline(null, this.currentGeo);
    this.scene.setShorelineSurfacesUrl(spec.lake, assetUrl(`data/surfaces/${spec.lake}`));
    this.scene.setShorelineBuildingsUrl(spec.lake, assetUrl(`data/buildings/${spec.lake}`));
    this.scene.setShorelineRoadsUrl(spec.lake, assetUrl(`data/roads/${spec.lake}`));

    const channel = this.ports.channels?.find((c) => c.lake === spec.lake);
    const channelLocal: [number, number][] = channel ? channel.waypoints.map((w) => this.currentGeo.toLocal(w)) : [];
    this.scene.setChannelBuoys(
      channelLocal,
      channel?.width ?? 240,
      spec.lake === 'soo' || spec.lake === 'welland' ? 450 : 600,
    );
    this.chart.setChannel(channelLocal);

    const bathyUrl = new URL(bathymetryUrlForLake(spec.lake), window.location.href).href;
    const loader = new TileLoader(new HttpBathymetrySource(bathyUrl));
    loader.onTilesLoaded = () => this.scheduleWindowRefresh();
    loader.onLoadError = (err) => console.warn('[tile loader]', err);
    this.mainTileLoader = loader;

    const [waveInfo, depthField, shorelineData] = await Promise.all([
      this.bridge.initChallenge(spec, resolved.target, this.fleet, bathyUrl),
      loader.init(spec.spawn.lat, spec.spawn.lon, spec.lake === 'stclair' ? 0.18 : VISUAL_RADIUS_DEG),
      loadJson<ShorelineData>(assetUrl(`data/shorelines/${spec.lake}.json`)).catch(() => null),
    ]);
    if (gen !== this.loadGen) return;

    this.depthField = depthField;
    this.depthField.waterLevel = spec.waterLevelM;
    this.scene.setWaveField(waveInfo.waveComponents, waveInfo.hsM, waveInfo.seed, spec.lake);
    if (shorelineData) {
      this.scene.setShoreline(shorelineData, this.currentGeo);
      this.chart.setShoreline(shorelineData, this.currentGeo);
      this.helmConsole.setShoreline(shorelineData, this.currentGeo);
    }
    this.applyBathymetryWindow(spec.spawn.lat, spec.spawn.lon);
    this.hud.showNotice(`Challenge started: ${spec.title}`);
  }

  private async exitChallenge(): Promise<void> {
    if (!this.activeChallenge) return;
    const prevLake = this.currentSpawn.lake;
    this.activeChallenge = null;
    this.reportCardModal.close();
    this.challengeHud.update(undefined, null, undefined);
    this.menu.setChallengeLocked(false);
    this.menu.timeOfDaySelect.value = this.currentTimeOfDayId;
    this.menu.fogSelect.value = this.currentFogId;
    this.hud.setChallengeMode(false);
    this.hud.setContractsSupported(
      !this.currentResolved.isPlaning &&
        this.currentChoice.id !== 'great-lakes-tug' &&
        this.currentChoice.id !== 'tug-minnesota' &&
        this.currentChoice.id !== 'viking-octantis',
    );
    this.logTracker.resetPositionAnchor();

    const fallbackSpawn =
      this.ports.spawns.find((s) => s.lake === prevLake) ??
      this.ports.spawns.find((s) => s.id === CONFIG.spawnId) ??
      this.ports.spawns[0]!;
    this.menu.setSelectedSpawn(fallbackSpawn.id);
    this.autopilot.disengage();
    this.routePlanner.clear();
    window.history.replaceState(null, '', `${window.location.pathname}?solo=1`);
    await this.loadLake(fallbackSpawn);
  }

  private copyInviteLink(): void {
    const wsUrl = this.bridge.getActiveServerUrl();
    if (!wsUrl) {
      this.hud.showNotice('No active multiplayer server URL');
      return;
    }
    const shareBase = `${window.location.origin}${window.location.pathname}`;
    const link = `${shareBase}?server=${encodeURIComponent(wsUrl)}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(link)
        .then(() => this.hud.showNotice('Multiplayer invite link copied to clipboard'))
        .catch(() => this.hud.showNotice(`Invite URL: ${link}`, 7000));
    } else {
      this.hud.showNotice(`Invite URL: ${link}`, 7000);
    }
  }

  private syncHealthPolling(online: boolean): void {
    if (this.healthPollTimer !== null) {
      window.clearInterval(this.healthPollTimer);
      this.healthPollTimer = null;
    }
    if (!online) return;
    void this.pollServerHealth();
    this.healthPollTimer = window.setInterval(() => {
      void this.pollServerHealth();
    }, HEALTH_POLL_INTERVAL_MS);
  }

  private async pollServerHealth(): Promise<void> {
    if (!this.bridge.isOnline) return;
    const wsUrl = this.bridge.getActiveServerUrl();
    if (!wsUrl) return;
    let healthUrl: string;
    try {
      const u = new URL(wsUrl);
      u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
      u.pathname = '/health';
      u.search = '';
      u.hash = '';
      healthUrl = u.toString();
    } catch {
      return;
    }
    try {
      const res = await fetch(healthUrl, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as { playersByLake?: Partial<Record<LakeId, number>> };
      if (data.playersByLake && typeof data.playersByLake === 'object') {
        this.menu.setLakePlayerCounts(data.playersByLake);
      }
    } catch {
      // Non-fatal: server health poll can fail transiently during reconnects.
    }
  }

  private returnToLobby(): void {
    this.syncHealthPolling(false);
    if (this.bridge.isOnline) {
      this.bridge.leaveOnline();
    } else {
      this.saveSessionNow();
    }
    window.location.href = window.location.pathname;
  }

  private saveSessionNow(now = performance.now()): void {
    this.logbookStore.flushNow();
    if (this.bridge.isOnline || this.activeChallenge) return;
    const world = this.bridge.latest;
    if (!world || world.vessels.length === 0) return;
    const saved = savePersistedSession({
      version: 1,
      savedAtMs: Date.now(),
      vesselChoiceId: this.currentChoice.id,
      spawnId: this.currentSpawn.id,
      lake: this.currentSpawn.lake,
      weatherId: this.currentWeatherId,
      weatherSeed: this.currentWeatherSeed,
      timeOfDayId: this.currentTimeOfDayId,
      fogId: this.currentFogId,
      loadId: this.currentLoadId,
      waterLevelId: this.currentWaterLevelId,
      waterLevelM: this.currentWaterLevelM,
      world: extractSavedWorldState(world),
      trail: this.chart.getTrailSnapshot(120),
      ...(this.routePlanner.getWaypoints().length > 0
        ? {
            route: this.routePlanner.exportSerialized(),
            routeActiveIndex: this.routePlanner.getActiveIndex(),
          }
        : {}),
    });
    if (saved) this.lastSaveMs = now;
  }
}
