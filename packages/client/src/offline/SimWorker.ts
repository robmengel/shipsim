/// <reference lib="webworker" />
// Web Worker entry. Runs the World at a fixed timestep and posts snapshots ~60 Hz.

import {
  decodeControlIntent,
  encodeLocalSnapshot,
  OP_CONTROL_INTENT,
} from '@shipsim/sim-core';
import type {
  BinarySnapshotMeta,
  MainToWorker,
  NpcFleetEntry,
  SpawnSpec,
  TugBargeSpawnConfig,
  WorkerToMain,
} from '@shipsim/sim-core/shared/messages';
import type { LoadConditionId, SavedWorldState } from '@shipsim/sim-core/shared/types';
import { HttpBathymetrySource } from '../app/HttpBathymetrySource';
import { TileLoader } from '@shipsim/sim-core/sim/bathymetry/TileLoader';
import { FixedStep } from '@shipsim/sim-core/sim/core/FixedStep';
import type { WeatherId } from '@shipsim/sim-core/sim/environment/Weather';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';

const SIM_HZ = 60;
const POST_INTERVAL_MS = 1000 / 60;
const TILE_RADIUS_DEG = 0.28;

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: WorkerToMain, transfer?: Transferable[]): void =>
  transfer ? ctx.postMessage(msg, transfer) : ctx.postMessage(msg);

let serverTick = 0;
let lastAckSeq = 0;

let world: World | null = null;
let tileLoader: TileLoader | null = null;
let tilePrefetchTick = 0;
let initArgs: {
  lake: LakeId;
  playerChoiceId?: string;
  vessel?: VesselDefinition;
  tugBarge?: TugBargeSpawnConfig;
  fleet?: NpcFleetEntry[];
  channelWaypoints?: { lat: number; lon: number }[];
  spawn: SpawnSpec;
  bathymetryUrl?: string;
  weather: WeatherId;
  loadId: LoadConditionId;
  waterLevelM: number;
  seed: number;
} | null = null;
const stepper = new FixedStep(1 / SIM_HZ);
let timeScale = 1;
let paused = false;
let last = performance.now();

const PLAYER_ID = 'player';

function build(restoreState?: SavedWorldState): void {
  if (!initArgs) return;
  world = new World(
    initArgs.lake,
    tileLoader?.depthField ?? null,
    initArgs.weather,
    initArgs.seed,
    initArgs.waterLevelM,
    initArgs.loadId,
  );
  if (initArgs.tugBarge) {
    world.spawnTugBarge(
      PLAYER_ID,
      initArgs.tugBarge.tug,
      initArgs.tugBarge.barge,
      initArgs.tugBarge.coupling,
      initArgs.spawn,
      initArgs.tugBarge.hawserLengthM,
    );
  } else if (initArgs.vessel) {
    world.spawnVessel(PLAYER_ID, initArgs.vessel, initArgs.spawn);
  }
  if (restoreState) {
    world.restoreState(restoreState);
  }
  if (initArgs.fleet && initArgs.playerChoiceId) {
    world.spawnNpcFleet(initArgs.playerChoiceId, initArgs.fleet, initArgs.channelWaypoints);
  }
  stepper.reset();
}

ctx.onmessage = async (e: MessageEvent<MainToWorker | ArrayBuffer>) => {
  if (e.data instanceof ArrayBuffer) {
    const dv = new DataView(e.data);
    if (dv.byteLength >= 12 && dv.getUint8(0) === OP_CONTROL_INTENT) {
      const intent = decodeControlIntent(e.data);
      lastAckSeq = intent.seq;
      world?.setControls(PLAYER_ID, intent.input);
    }
    return;
  }
  const msg = e.data;
  try {
    switch (msg.type) {
      case 'init': {
        world = null;
        initArgs = {
          lake: msg.lake,
          playerChoiceId: msg.playerChoiceId,
          vessel: msg.vessel,
          tugBarge: msg.tugBarge,
          fleet: msg.fleet,
          channelWaypoints: msg.channelWaypoints,
          spawn: msg.spawn,
          bathymetryUrl: msg.bathymetryUrl,
          weather: msg.weather ?? 'moderate',
          loadId: msg.loadId ?? 'loaded',
          waterLevelM: msg.waterLevelM ?? 0,
          seed: msg.seed ?? 20261204,
        };
        const v0 = msg.restoreState?.vessels.find((v) => v.id === PLAYER_ID) ?? msg.restoreState?.vessels[0];
        const initCenter = v0
          ? new Geo(LAKE_ORIGINS[msg.lake]).toLatLon(v0.east, v0.north)
          : { lat: msg.spawn.lat, lon: msg.spawn.lon };
        if (msg.bathymetryUrl) {
          tileLoader = new TileLoader(new HttpBathymetrySource(msg.bathymetryUrl));
          tileLoader.onLoadError = (err) => console.warn('[tile loader]', err);
          await tileLoader.init(initCenter.lat, initCenter.lon, TILE_RADIUS_DEG);
        } else {
          tileLoader = null;
        }
        build(msg.restoreState);
        post({
          type: 'ready',
          waveComponents: world!.env.waveComponents,
          hsM: world!.env.preset.hsM,
          seed: world!.env.seed,
        });
        break;
      }
      case 'respawn': {
        if (initArgs) {
          initArgs.spawn = msg.spawn;
          if (msg.playerChoiceId !== undefined) initArgs.playerChoiceId = msg.playerChoiceId;
          if (msg.loadId !== undefined) initArgs.loadId = msg.loadId;
          if (msg.waterLevelM !== undefined) initArgs.waterLevelM = msg.waterLevelM;
          if (msg.seed !== undefined) initArgs.seed = msg.seed;
          if (msg.tugBarge) {
            initArgs.tugBarge = msg.tugBarge;
            initArgs.vessel = undefined;
          } else if (msg.vessel) {
            initArgs.vessel = msg.vessel;
            initArgs.tugBarge = undefined;
          }
          await tileLoader?.loadAround(msg.spawn.lat, msg.spawn.lon, TILE_RADIUS_DEG);
          build();
          post({
            type: 'waveField',
            waveComponents: world!.env.waveComponents,
            hsM: world!.env.preset.hsM,
            seed: world!.env.seed,
          });
        }
        break;
      }
      case 'switchVessel': {
        if (initArgs) {
          const oldChoiceId = initArgs.playerChoiceId;
          initArgs.playerChoiceId = msg.choiceId;
          initArgs.spawn = msg.spawn;
          if (msg.loadId !== undefined) initArgs.loadId = msg.loadId;
          if (msg.waterLevelM !== undefined) initArgs.waterLevelM = msg.waterLevelM;
          if (msg.tugBarge) {
            initArgs.tugBarge = msg.tugBarge;
            initArgs.vessel = undefined;
          } else if (msg.vessel) {
            initArgs.vessel = msg.vessel;
            initArgs.tugBarge = undefined;
          }
          await tileLoader?.loadAround(msg.spawn.lat, msg.spawn.lon, TILE_RADIUS_DEG);
          if (world && initArgs.fleet && oldChoiceId) {
            world.switchPlayerVessel(
              oldChoiceId,
              msg.choiceId,
              { vessel: msg.vessel, tugBarge: msg.tugBarge },
              msg.spawn,
              initArgs.fleet,
              msg.loadId,
              msg.waterLevelM,
              initArgs.channelWaypoints,
            );
          } else {
            build();
          }
        }
        break;
      }
      case 'setWeather': {
        if (initArgs && world) {
          initArgs.weather = msg.weather;
          if (msg.seed !== undefined) initArgs.seed = msg.seed;
          world.env.setWeather(initArgs.weather, initArgs.seed, world.lake);
          post({
            type: 'waveField',
            waveComponents: world.env.waveComponents,
            hsM: world.env.preset.hsM,
            seed: world.env.seed,
          });
        }
        break;
      }
      case 'setLoad':
        if (initArgs && world) {
          initArgs.loadId = msg.loadId;
          world.setLoadCondition(msg.loadId);
        }
        break;
      case 'setWaterLevel':
        if (initArgs && world) {
          initArgs.waterLevelM = msg.waterLevelM;
          world.setWaterLevel(msg.waterLevelM);
        }
        break;
      case 'controls':
        world?.setControls(msg.vesselId === 'player' ? PLAYER_ID : msg.vesselId, msg.input);
        break;
      case 'toggleCoupling':
        world?.toggleCoupling(PLAYER_ID);
        break;
      case 'lockAction':
        world?.handleLockAction(msg.action, msg.lockId);
        break;
      case 'setTimeScale':
        timeScale = msg.timeScale;
        break;
      case 'setPaused':
        paused = msg.paused;
        break;
      case 'reset':
        if (initArgs) {
          if (msg.seed !== undefined) initArgs.seed = msg.seed;
          await tileLoader?.loadAround(initArgs.spawn.lat, initArgs.spawn.lon, TILE_RADIUS_DEG);
          build();
          post({
            type: 'waveField',
            waveComponents: world!.env.waveComponents,
            hsM: world!.env.preset.hsM,
            seed: world!.env.seed,
          });
        }
        break;
    }
  } catch (err) {
    post({ type: 'error', message: String(err) });
  }
};

function loop(): void {
  const now = performance.now();
  const realDt = Math.min((now - last) / 1000, 0.25);
  last = now;
  if (world) {
    if (!paused) stepper.advance(realDt, timeScale, (dt) => world!.step(dt));
    const player = world.vessels.get(PLAYER_ID);
    if (player && tileLoader && ++tilePrefetchTick % 30 === 0) {
      const { lat, lon } = world.geo.toLatLon(player.state.east, player.state.north);
      tileLoader.ensureAround(lat, lon, TILE_RADIUS_DEG);
    }
    const snap = world.snapshot(timeScale, paused);
    const idToNetId = new Map<string, number>();
    const wireVessels = snap.vessels.map((v, idx) => {
      const netId = idx + 1;
      idToNetId.set(v.id, netId);
      const flags =
        (v.damage.isGrounded ? 0x01 : 0) |
        (v.damage.isBroken ? 0x02 : 0) |
        (v.damage.isSunk ? 0x04 : 0) |
        (v.damage.girderHogging ? 0x08 : 0);
      return {
        netId,
        east: v.east,
        north: v.north,
        heading: v.heading,
        u: v.u,
        v: v.v,
        r: v.r,
        heave: v.heave,
        surfaceY: v.surfaceY,
        pitch: v.pitch,
        roll: v.roll,
        rpm0: v.rpm[0] ?? 0,
        rpm1: v.rpm[1] ?? 0,
        rudder0: v.rudder[0] ?? 0,
        thruster: v.thruster,
        cmdThrottle: v.input.throttle,
        cmdRudderNorm: v.input.rudder,
        stateFlags: flags,
        hullIntegrity: v.damage.hullIntegrity,
        floodFraction: v.damage.floodFraction,
        girderStress: v.damage.girderStress,
      };
    });
    const wireCouplings = snap.couplings.map((c) => ({
      tugNetId: idToNetId.get(c.tugId) ?? 0,
      bargeNetId: idToNetId.get(c.bargeId) ?? 0,
      type: c.type,
      status: c.status,
      loadRatio: c.loadRatio,
      relPitchRad: c.relPitchRad,
      fatigue: c.fatigue,
    }));
    const frame = encodeLocalSnapshot({
      lake: world.lake,
      serverTick: ++serverTick,
      simTimeMs: Math.round(snap.simTime * 1000),
      lastAckSeq,
      localHsM: snap.hsM,
      vessels: wireVessels,
      couplings: wireCouplings,
    });
    const meta: BinarySnapshotMeta = {
      timeScale: snap.timeScale,
      paused: snap.paused,
      weatherId: snap.weatherId,
      windKn: snap.windKn,
      windFromDeg: snap.windFromDeg,
      waterLevelM: snap.waterLevelM,
      loadId: snap.loadId,
      vessels: snap.vessels.map((v, idx) => ({
        netId: idx + 1,
        id: v.id,
        defId: v.defId,
        lengthM: v.lengthM,
        beamM: v.beamM,
        ...(v.isNpc ? { isNpc: true } : {}),
        lat: v.lat,
        lon: v.lon,
        sog: v.sog,
        cog: v.cog,
        draft: v.draft,
        depth: v.depth,
        ukc: v.ukc,
        squat: v.squat,
        structuralFatigue: v.damage.structuralFatigue,
      })),
      couplings: snap.couplings.map((c) => ({
        forceN: c.forceN,
        ...(c.hawserLengthM !== undefined ? { hawserLengthM: c.hawserLengthM } : {}),
        ...(c.hawserSpanM !== undefined ? { hawserSpanM: c.hawserSpanM } : {}),
      })),
      ...(snap.locks ? { locks: snap.locks } : {}),
    };
    post({ type: 'binarySnapshot', frame, meta }, [frame]);
  }
  setTimeout(loop, POST_INTERVAL_MS);
}
loop();
