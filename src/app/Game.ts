// Top-level orchestrator: owns renderer, input, UI, bathymetry terrain/chart, waves, and worker bridge.

import { Controls, type UiAction } from '../input/Controls';
import { CameraRig } from '../render/camera/CameraRig';
import { Renderer } from '../render/Renderer';
import { SceneManager } from '../render/SceneManager';
import { DEG } from '../shared/units';
import type { DepthField } from '../sim/bathymetry/DepthField';
import { TileLoader } from '../sim/bathymetry/TileLoader';
import { WEATHER_IDS, WEATHER_PRESETS } from '../sim/environment/Weather';
import {
  LOAD_IDS,
  LOAD_PRESETS,
  WATER_LEVEL_BY_ID,
  WATER_LEVEL_LIST,
  type LoadConditionId,
} from '../sim/vessel/Loading';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '../sim/world/Geo';
import type { PortsFile, PortSpawn } from '../sim/world/Ports';
import { ChartOverlay } from '../ui/ChartOverlay';
import { Hud } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { CONFIG, type VesselChoice } from './config';
import { SimBridge, type VesselTarget } from './SimBridge';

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
  focusForwardM: number;
}

export class Game {
  private readonly renderer: Renderer;
  private readonly scene: SceneManager;
  private readonly cameraRig: CameraRig;
  private readonly bridge = new SimBridge();
  private readonly vesselDefsByFile = new Map<string, VesselDefinition>();
  private readonly resolvedChoices = new Map<string, ResolvedVessel>();
  private controls!: Controls;
  private hud!: Hud;
  private chart!: ChartOverlay;
  private currentChoice!: VesselChoice;
  private currentResolved!: ResolvedVessel;
  private currentSpawn!: PortSpawn;
  private currentLoadId: LoadConditionId = CONFIG.defaultLoadId;
  private currentWaterLevelM = WATER_LEVEL_BY_ID[CONFIG.defaultWaterLevelId].offsetM;
  private depthField: DepthField | null = null;
  private timeScaleIdx = 0;
  private paused = false;
  private lastFrame = performance.now();

  constructor(private readonly container: HTMLElement) {
    this.renderer = new Renderer(container);
    this.scene = new SceneManager(this.renderer.gl);
    this.cameraRig = new CameraRig(this.renderer.camera, this.renderer.gl.domElement);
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

    const [loadedDefs, ports] = await Promise.all([
      Promise.all([...fileUrls].map(async (url) => [url, await loadJson<VesselDefinition>(url)] as const)),
      loadJson<PortsFile>(CONFIG.portsFile),
    ]);

    for (const [url, def] of loadedDefs) {
      this.vesselDefsByFile.set(url, def);
      this.scene.registerDefinition(def);
    }

    for (const choice of CONFIG.vessels) {
      if (choice.tugBarge) {
        const tug = this.vesselDefsByFile.get(choice.tugBarge.tugFile);
        const barge = this.vesselDefsByFile.get(choice.tugBarge.bargeFile);
        if (!tug || !barge) throw new Error(`Missing tug/barge files for ${choice.id}`);
        const prefix =
          choice.tugBarge.coupling === 'itb' ? 'ITB' : choice.tugBarge.coupling === 'atb' ? 'ATB' : 'Hawser';
        const isHawser = choice.tugBarge.coupling === 'hawser';
        this.resolvedChoices.set(choice.id, {
          target: {
            tug,
            barge,
            coupling: choice.tugBarge.coupling,
            hawserLengthM: choice.tugBarge.hawserLengthM,
          },
          name: `${prefix} ${tug.name.replace(/^MV\s+/, '')} / ${barge.name.replace(/^Barge\s+/, '')}`,
          maxRudder: Math.max(...tug.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
          maxRpm: Math.max(...tug.driveUnits.map((d) => d.propeller.maxRpm)),
          unitLength: isHawser ? 185 : 162,
          focusForwardM: isHawser ? 0 : 45,
        });
      } else if (choice.file) {
        const def = this.vesselDefsByFile.get(choice.file);
        if (!def) throw new Error(`Missing vessel file ${choice.file}`);
        this.resolvedChoices.set(choice.id, {
          target: def,
          name: def.name,
          maxRudder: Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG,
          maxRpm: Math.max(...def.driveUnits.map((d) => d.propeller.maxRpm)),
          unitLength: def.dimensions.length,
          focusForwardM: 0,
        });
      }
    }

    const defaultChoice = CONFIG.vessels.find((v) => v.id === CONFIG.defaultVesselId) ?? CONFIG.vessels[0];
    const resolved = defaultChoice ? this.resolvedChoices.get(defaultChoice.id) : undefined;
    if (!defaultChoice || !resolved) throw new Error('No vessel definitions loaded');
    this.currentChoice = defaultChoice;
    this.currentResolved = resolved;

    const spawn = ports.spawns.find((s) => s.id === CONFIG.spawnId) ?? ports.spawns[0];
    if (!spawn) throw new Error('No spawn points defined');
    this.currentSpawn = spawn;

    const geo = new Geo(LAKE_ORIGINS[spawn.lake]);

    const channel = ports.channels?.find((c) => c.lake === spawn.lake);
    const channelLocal: [number, number][] = channel ? channel.waypoints.map((w) => geo.toLocal(w)) : [];
    if (channelLocal.length >= 2) {
      this.scene.setChannelBuoys(channelLocal, channel!.width, 600);
    }

    this.cameraRig.setVesselLength(resolved.unitLength);
    this.cameraRig.setFocusOffsetForward(resolved.focusForwardM);

    this.controls = new Controls(window, resolved.maxRudder);
    this.controls.onAction = (a) => this.onAction(a);
    this.hud = new Hud(this.container, resolved.name, resolved.maxRudder, resolved.maxRpm, {
      onThrottle: (val) => this.controls.setThrottle(val),
      onRudder: (rad) => this.controls.setRudder(rad),
      onThruster: (val) => this.controls.setTouchThruster(val),
      onAction: (a) => this.controls.triggerAction(a),
    });
    this.chart = new ChartOverlay(this.hud.root);
    if (window.innerWidth <= 600) this.chart.setVisible(false);
    if (channelLocal.length >= 2) this.chart.setChannel(channelLocal);

    const weathers = WEATHER_IDS.map((id) => WEATHER_PRESETS[id]);
    const loads = LOAD_IDS.map((id) => LOAD_PRESETS[id]);
    new Menu(
      this.hud.spawnSlot,
      CONFIG.vessels,
      defaultChoice.id,
      ports.spawns,
      spawn.id,
      weathers,
      CONFIG.defaultWeatherId,
      loads,
      this.currentLoadId,
      WATER_LEVEL_LIST,
      CONFIG.defaultWaterLevelId,
      {
        onSelectVessel: (choice) => this.switchVessel(choice),
        onSelectSpawn: (s) => this.respawn(s),
        onSelectWeather: (w) => this.bridge.setWeather(w.id),
        onSelectLoad: (l) => {
          this.currentLoadId = l.id;
          this.bridge.setLoad(l.id);
        },
        onSelectWaterLevel: (wl) => {
          this.currentWaterLevelM = wl.offsetM;
          if (this.depthField) this.depthField.waterLevel = wl.offsetM;
          this.bridge.setWaterLevel(wl.offsetM);
          this.scene.setWaterLevel(wl.offsetM);
          this.chart.setWaterLevel(wl.offsetM);
        },
      },
    );

    this.bridge.onWaveField = (info) => this.scene.setWaveField(info.waveComponents, info.hsM);

    const bathymetryUrl = new URL(CONFIG.bathymetryUrl, window.location.href).href;
    const loader = new TileLoader(bathymetryUrl);
    const [waveInfo, depthField] = await Promise.all([
      this.bridge.init(
        spawn.lake,
        resolved.target,
        { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
        bathymetryUrl,
        CONFIG.defaultWeatherId,
        this.currentLoadId,
        this.currentWaterLevelM,
      ),
      loader.init(spawn.lat, spawn.lon),
    ]);

    this.depthField = depthField;
    this.depthField.waterLevel = this.currentWaterLevelM;
    this.scene.setBathymetry(depthField, geo, this.currentWaterLevelM);
    this.scene.setWaveField(waveInfo.waveComponents, waveInfo.hsM);
    this.chart.setBathymetry(depthField, geo, this.currentWaterLevelM);

    requestAnimationFrame((t) => this.frame(t));
  }

  private switchVessel(choice: VesselChoice): void {
    const resolved = this.resolvedChoices.get(choice.id);
    if (!resolved) return;
    this.currentChoice = choice;
    this.currentResolved = resolved;
    this.controls.setMaxRudder(resolved.maxRudder);
    this.hud.setVesselSpecs(resolved.name, resolved.maxRudder, resolved.maxRpm);
    this.cameraRig.setVesselLength(resolved.unitLength);
    this.cameraRig.setFocusOffsetForward(resolved.focusForwardM);
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.bridge.respawn(
      { lat: this.currentSpawn.lat, lon: this.currentSpawn.lon, headingDeg: this.currentSpawn.headingDeg },
      resolved.target,
      this.currentLoadId,
      this.currentWaterLevelM,
    );
  }

  private respawn(spawn: PortSpawn): void {
    this.currentSpawn = spawn;
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.cameraRig.setFocusOffsetForward(this.currentResolved.focusForwardM);
    this.chart.clearTrail();
    this.bridge.respawn(
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      this.currentResolved.target,
      this.currentLoadId,
      this.currentWaterLevelM,
    );
  }

  private onAction(a: UiAction): void {
    switch (a) {
      case 'camera':
        this.cameraRig.cycle();
        break;
      case 'toggleCoupling':
        this.bridge.toggleCoupling();
        break;
      case 'timeUp':
      case 'timeDown': {
        const n = CONFIG.timeScales.length;
        this.timeScaleIdx = Math.max(0, Math.min(n - 1, this.timeScaleIdx + (a === 'timeUp' ? 1 : -1)));
        this.bridge.setTimeScale(CONFIG.timeScales[this.timeScaleIdx]!);
        break;
      }
      case 'timeCycle': {
        this.timeScaleIdx = (this.timeScaleIdx + 1) % CONFIG.timeScales.length;
        this.bridge.setTimeScale(CONFIG.timeScales[this.timeScaleIdx]!);
        break;
      }
      case 'pause':
        this.paused = !this.paused;
        this.bridge.setPaused(this.paused);
        break;
      case 'reset':
        this.controls.reset();
        this.cameraRig.resetTarget();
        this.chart.clearTrail();
        this.bridge.reset();
        break;
      case 'help':
        this.hud.toggleHelp();
        break;
      case 'chart':
        this.chart.toggle();
        break;
      case 'chartZoomIn':
        this.chart.zoomIn();
        break;
      case 'chartZoomOut':
        this.chart.zoomOut();
        break;
    }
  }

  private frame(now: number): void {
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;

    if (this.controls.update(dt)) this.bridge.sendControls(this.controls.input);

    const interpNow = performance.now();
    const vessels = this.bridge.interpolated(interpNow);
    const simTime = this.bridge.interpolatedSimTime(interpNow);
    const world = this.bridge.latest;
    const couplings = world?.couplings ?? [];
    this.scene.update(vessels, couplings, simTime, this.renderer.camera);

    const activeNotch = couplings.find(
      (c) => (c.type === 'itb' || c.type === 'atb') && (c.status === 'coupled' || c.status === 'warning'),
    );
    this.cameraRig.setFocusOffsetForward(activeNotch ? this.currentResolved.focusForwardM : 0);

    const playerObj = this.scene.vesselObject('player');
    if (playerObj) this.cameraRig.update(playerObj.group, playerObj.bridgeEye, dt);
    // Re-centre sky/water on the camera after it moved this frame.
    this.scene.sky.follow(this.renderer.camera);
    this.scene.ocean.update(simTime, this.renderer.camera);

    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    this.hud.update(world, playerSnap, this.cameraRig.mode);
    this.chart.update(playerSnap, world ?? undefined);
    this.renderer.render(this.scene.scene);
    requestAnimationFrame((t) => this.frame(t));
  }
}
