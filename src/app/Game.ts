// Top-level orchestrator: owns renderer, input, UI, bathymetry terrain/chart, waves, and worker bridge.

import { Controls, type UiAction } from '../input/Controls';
import { CameraRig } from '../render/camera/CameraRig';
import { Renderer } from '../render/Renderer';
import { SceneManager } from '../render/SceneManager';
import { DEG } from '../shared/units';
import { TileLoader } from '../sim/bathymetry/TileLoader';
import { WEATHER_IDS, WEATHER_PRESETS } from '../sim/environment/Weather';
import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '../sim/world/Geo';
import type { PortsFile, PortSpawn } from '../sim/world/Ports';
import { ChartOverlay } from '../ui/ChartOverlay';
import { Hud } from '../ui/Hud';
import { Menu } from '../ui/Menu';
import { CONFIG, type VesselChoice } from './config';
import { SimBridge } from './SimBridge';

async function loadJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return (await res.json()) as T;
}

export class Game {
  private readonly renderer: Renderer;
  private readonly scene: SceneManager;
  private readonly cameraRig: CameraRig;
  private readonly bridge = new SimBridge();
  private readonly vesselDefs = new Map<string, VesselDefinition>();
  private controls!: Controls;
  private hud!: Hud;
  private chart!: ChartOverlay;
  private currentVessel!: VesselDefinition;
  private currentSpawn!: PortSpawn;
  private timeScaleIdx = 0;
  private paused = false;
  private lastFrame = performance.now();

  constructor(private readonly container: HTMLElement) {
    this.renderer = new Renderer(container);
    this.scene = new SceneManager(this.renderer.gl);
    this.cameraRig = new CameraRig(this.renderer.camera, this.renderer.gl.domElement);
  }

  async start(): Promise<void> {
    const [loadedVessels, ports] = await Promise.all([
      Promise.all(CONFIG.vessels.map((v) => loadJson<VesselDefinition>(v.file))),
      loadJson<PortsFile>(CONFIG.portsFile),
    ]);

    for (const def of loadedVessels) {
      this.vesselDefs.set(def.id, def);
      this.scene.registerDefinition(def);
    }

    const vessel = this.vesselDefs.get(CONFIG.defaultVesselId) ?? loadedVessels[0];
    if (!vessel) throw new Error('No vessel definitions loaded');
    this.currentVessel = vessel;

    const spawn = ports.spawns.find((s) => s.id === CONFIG.spawnId) ?? ports.spawns[0];
    if (!spawn) throw new Error('No spawn points defined');
    this.currentSpawn = spawn;

    const geo = new Geo(LAKE_ORIGINS[spawn.lake]);

    const channel = ports.channels?.find((c) => c.lake === spawn.lake);
    const channelLocal: [number, number][] = channel ? channel.waypoints.map((w) => geo.toLocal(w)) : [];
    if (channelLocal.length >= 2) {
      this.scene.setChannelBuoys(channelLocal, channel!.width, 600);
    }

    const maxRudder = Math.max(...vessel.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const maxRpm = Math.max(...vessel.driveUnits.map((d) => d.propeller.maxRpm));
    this.cameraRig.setVesselLength(vessel.dimensions.length);

    this.controls = new Controls(window, maxRudder);
    this.controls.onAction = (a) => this.onAction(a);
    this.hud = new Hud(this.container, vessel.name, maxRudder, maxRpm);
    this.chart = new ChartOverlay(this.hud.root);
    if (channelLocal.length >= 2) this.chart.setChannel(channelLocal);

    const weathers = WEATHER_IDS.map((id) => WEATHER_PRESETS[id]);
    new Menu(
      this.hud.spawnSlot,
      CONFIG.vessels,
      vessel.id,
      ports.spawns,
      spawn.id,
      weathers,
      CONFIG.defaultWeatherId,
      {
        onSelectVessel: (choice) => this.switchVessel(choice),
        onSelectSpawn: (s) => this.respawn(s),
        onSelectWeather: (w) => this.bridge.setWeather(w.id),
      },
    );

    this.bridge.onWaveField = (info) => this.scene.setWaveField(info.waveComponents, info.hsM);

    const loader = new TileLoader(CONFIG.bathymetryUrl);
    const [waveInfo, depthField] = await Promise.all([
      this.bridge.init(
        spawn.lake,
        vessel,
        { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
        CONFIG.bathymetryUrl,
        CONFIG.defaultWeatherId,
      ),
      loader.init(spawn.lat, spawn.lon),
    ]);

    this.scene.setBathymetry(depthField, geo);
    this.scene.setWaveField(waveInfo.waveComponents, waveInfo.hsM);
    this.chart.setBathymetry(depthField, geo);

    requestAnimationFrame((t) => this.frame(t));
  }

  private switchVessel(choice: VesselChoice): void {
    const def = this.vesselDefs.get(choice.id);
    if (!def) return;
    this.currentVessel = def;
    const maxRudder = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const maxRpm = Math.max(...def.driveUnits.map((d) => d.propeller.maxRpm));
    this.hud.setVesselSpecs(def.name, maxRudder, maxRpm);
    this.cameraRig.setVesselLength(def.dimensions.length);
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.bridge.respawn(
      { lat: this.currentSpawn.lat, lon: this.currentSpawn.lon, headingDeg: this.currentSpawn.headingDeg },
      def,
    );
  }

  private respawn(spawn: PortSpawn): void {
    this.currentSpawn = spawn;
    this.controls.reset();
    this.cameraRig.resetTarget();
    this.chart.clearTrail();
    this.bridge.respawn(
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      this.currentVessel,
    );
  }

  private onAction(a: UiAction): void {
    switch (a) {
      case 'camera':
        this.cameraRig.cycle();
        break;
      case 'timeUp':
      case 'timeDown': {
        const n = CONFIG.timeScales.length;
        this.timeScaleIdx = Math.max(0, Math.min(n - 1, this.timeScaleIdx + (a === 'timeUp' ? 1 : -1)));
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
    this.scene.update(vessels, simTime, this.renderer.camera);

    const playerObj = this.scene.vesselObject('player');
    if (playerObj) this.cameraRig.update(playerObj.group, playerObj.bridgeEye, dt);
    // Re-centre sky/water on the camera after it moved this frame.
    this.scene.sky.follow(this.renderer.camera);
    this.scene.ocean.update(simTime, this.renderer.camera);

    const playerSnap = world?.vessels.find((v) => v.id === 'player');
    this.hud.update(world, playerSnap, this.cameraRig.mode);
    this.chart.update(playerSnap);
    this.renderer.render(this.scene.scene);
    requestAnimationFrame((t) => this.frame(t));
  }
}
