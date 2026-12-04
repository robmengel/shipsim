// Top-level orchestrator: owns renderer, input, UI, and the sim worker bridge.

import type { VesselDefinition } from '../sim/vessel/VesselDefinition';
import type { PortsFile } from '../sim/world/Ports';
import { Controls, type UiAction } from '../input/Controls';
import { CameraRig } from '../render/camera/CameraRig';
import { Renderer } from '../render/Renderer';
import { SceneManager } from '../render/SceneManager';
import { Hud } from '../ui/Hud';
import { DEG } from '../shared/units';
import { Geo, LAKE_ORIGINS } from '../sim/world/Geo';
import { CONFIG } from './config';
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
  private controls!: Controls;
  private hud!: Hud;
  private vessel!: VesselDefinition;
  private timeScaleIdx = 0;
  private paused = false;
  private waterTime = 0;
  private lastFrame = performance.now();

  constructor(private readonly container: HTMLElement) {
    this.renderer = new Renderer(container);
    this.scene = new SceneManager(this.renderer.gl);
    this.cameraRig = new CameraRig(this.renderer.camera, this.renderer.gl.domElement);
  }

  async start(): Promise<void> {
    const [vessel, ports] = await Promise.all([
      loadJson<VesselDefinition>(CONFIG.vesselFile),
      loadJson<PortsFile>(CONFIG.portsFile),
    ]);
    this.vessel = vessel;
    const spawn = ports.spawns.find((s) => s.id === CONFIG.spawnId) ?? ports.spawns[0];
    if (!spawn) throw new Error('No spawn points defined');

    this.scene.registerDefinition(vessel);
    const [east, north] = new Geo(LAKE_ORIGINS[spawn.lake]).toLocal(spawn);
    this.scene.addChannelBuoys(east, north, spawn.headingDeg);

    const maxRudder = Math.max(...vessel.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const maxRpm = Math.max(...vessel.driveUnits.map((d) => d.propeller.maxRpm));
    this.controls = new Controls(window, maxRudder);
    this.controls.onAction = (a) => this.onAction(a);
    this.hud = new Hud(this.container, maxRudder, maxRpm);

    await this.bridge.init(spawn.lake, vessel, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
    requestAnimationFrame((t) => this.frame(t));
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
        this.bridge.reset();
        break;
      case 'help':
        this.hud.toggleHelp();
        break;
    }
  }

  private frame(now: number): void {
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    if (!this.paused) this.waterTime += dt;

    if (this.controls.update(dt)) this.bridge.sendControls(this.controls.input);

    const vessels = this.bridge.interpolated(performance.now());
    const world = this.bridge.latest;
    this.scene.update(vessels, this.waterTime, this.renderer.camera);

    const player = this.scene.vesselObject('player');
    if (player) this.cameraRig.update(player.group, player.bridgeEye, dt);
    // Re-centre sky/water on the camera after it moved this frame.
    this.scene.sky.follow(this.renderer.camera);
    this.scene.ocean.update(this.waterTime, this.renderer.camera);

    this.hud.update(world, world?.vessels.find((v) => v.id === 'player'), this.cameraRig.mode, this.vessel.name);
    this.renderer.render(this.scene.scene);
    requestAnimationFrame((t) => this.frame(t));
  }
}
