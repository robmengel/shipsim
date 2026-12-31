/// <reference lib="webworker" />
// Web Worker entry. Runs the World at a fixed timestep and posts snapshots ~60 Hz.

import {
  ChallengeEvaluator,
  FLAG_HORN_ACTIVE,
  FLAG_SEARCHLIGHT_ON,
  FLAG_SUBMERGE,
  OP_CONTROL_INTENT,
  couplingSnapshotToWireRecord,
  decodeControlIntent,
  encodeLocalSnapshot,
  vesselSnapshotToLocalRecord,
  type ChallengeSpec,
  type FogVisibilityId,
  type TimeOfDayId,
} from '@shipsim/sim-core';
import type {
  BinarySnapshotMeta,
  MainToWorker,
  NpcFleetEntry,
  SpawnSpec,
  TugBargeSpawnConfig,
  WorkerToMain,
} from '@shipsim/sim-core/shared/messages';
import type { SimEvent } from '@shipsim/sim-core/shared/events';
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
let pendingEvents: SimEvent[] = [];
let challengeEvaluator: ChallengeEvaluator | null = null;
let activeChallenge: {
  spec: ChallengeSpec;
  vessel?: VesselDefinition;
  tugBarge?: TugBargeSpawnConfig;
  fleet: NpcFleetEntry[];
} | null = null;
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
  timeOfDayId: TimeOfDayId;
  fogId: FogVisibilityId;
  loadId: LoadConditionId;
  waterLevelM: number;
  seed: number;
} | null = null;
const stepper = new FixedStep(1 / SIM_HZ);
let timeScale = 1;
let paused = false;
let last = performance.now();

const PLAYER_ID = 'player';

function preSpoolPlayer(throttle: number): void {
  if (!world) return;
  const clamped = Math.max(-1, Math.min(1, throttle));
  const unit = world.units.get(PLAYER_ID);
  const v = unit ? unit.tug : world.vessels.get(PLAYER_ID);
  if (!v) return;
  v.setInput({ throttle: clamped, rudder: 0, thruster: 0 });
  v.act.rpm = v.def.driveUnits.map((d) => clamped * d.propeller.maxRpm);
}

function buildChallenge(): void {
  if (!activeChallenge) return;
  const { spec, vessel, tugBarge, fleet } = activeChallenge;
  pendingEvents = [];
  timeScale = 1;
  paused = false;

  world = new World(
    spec.lake,
    tileLoader?.depthField ?? null,
    spec.weather.presetId,
    spec.weather.waveSeed,
    spec.waterLevelM,
    spec.loadId,
  );
  if (spec.weather.override) {
    world.env.applyOverride(spec.weather.override);
  }
  if (spec.atmosphere) {
    world.setAtmosphere({
      timeOfDayId: spec.atmosphere.timeOfDay ?? 'day',
      fogId: spec.atmosphere.visibility ?? 'clear',
      ...(spec.atmosphere.timeOfDayHours !== undefined ? { customSolarHour: spec.atmosphere.timeOfDayHours } : {}),
      ...(spec.atmosphere.visibilityKm !== undefined ? { customVisibilityKm: spec.atmosphere.visibilityKm } : {}),
      locked: true,
    });
  } else {
    world.setAtmosphere({ timeOfDayId: 'day', fogId: 'clear', locked: true });
  }
  world.autoPrepareLocksOnSpawn = true;

  if (tugBarge) {
    world.spawnTugBarge(
      PLAYER_ID,
      tugBarge.tug,
      tugBarge.barge,
      tugBarge.coupling,
      spec.spawn,
      tugBarge.hawserLengthM,
      spec.loadId,
    );
  } else if (vessel) {
    world.spawnVessel(PLAYER_ID, vessel, spec.spawn, spec.loadId);
  }
  if (spec.spawn.initialThrottle !== undefined && spec.spawn.initialThrottle !== 0) {
    preSpoolPlayer(spec.spawn.initialThrottle);
  }

  for (const obj of spec.objectives) {
    if (obj.kind === 'lock_moor') {
      world.handleLockAction('request', obj.lockId, PLAYER_ID);
    }
  }

  const evaluator = new ChallengeEvaluator(spec, world);
  evaluator.spawnScriptedTraffic(fleet);
  challengeEvaluator = evaluator;
  world.onSimEvent = (ev) => {
    evaluator.onSimEvent(ev);
    if (ev.actorId === PLAYER_ID) {
      pendingEvents.push(ev);
    }
  };
  stepper.reset();
}

function build(restoreState?: SavedWorldState): void {
  if (!initArgs) return;
  challengeEvaluator = null;
  activeChallenge = null;
  pendingEvents = [];
  world = new World(
    initArgs.lake,
    tileLoader?.depthField ?? null,
    initArgs.weather,
    initArgs.seed,
    initArgs.waterLevelM,
    initArgs.loadId,
  );
  world.setAtmosphere({
    timeOfDayId: initArgs.timeOfDayId,
    fogId: initArgs.fogId,
    locked: false,
  });
  world.onSimEvent = (ev) => {
    if (ev.actorId === PLAYER_ID) {
      pendingEvents.push(ev);
    }
  };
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
      world?.setHornAndSearchlight(
        PLAYER_ID,
        (intent.flags & FLAG_HORN_ACTIVE) !== 0,
        (intent.flags & FLAG_SEARCHLIGHT_ON) !== 0,
      );
      world?.setSubmerge(PLAYER_ID, (intent.flags & FLAG_SUBMERGE) !== 0);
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
          timeOfDayId: msg.timeOfDayId ?? 'day',
          fogId: msg.fogId ?? 'clear',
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
      case 'initChallenge': {
        world = null;
        initArgs = null;
        activeChallenge = {
          spec: msg.spec,
          vessel: msg.vessel,
          tugBarge: msg.tugBarge,
          fleet: msg.fleet ?? [],
        };
        if (msg.bathymetryUrl) {
          tileLoader = new TileLoader(new HttpBathymetrySource(msg.bathymetryUrl));
          tileLoader.onLoadError = (err) => console.warn('[tile loader]', err);
          await tileLoader.init(msg.spec.spawn.lat, msg.spec.spawn.lon, TILE_RADIUS_DEG);
        } else {
          tileLoader = null;
        }
        buildChallenge();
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
          world.setWeather(initArgs.weather, initArgs.seed);
          post({
            type: 'waveField',
            waveComponents: world.env.waveComponents,
            hsM: world.env.preset.hsM,
            seed: world.env.seed,
          });
        }
        break;
      }
      case 'setAtmosphere':
        if (challengeEvaluator) break;
        if (initArgs) {
          if (msg.timeOfDayId !== undefined) initArgs.timeOfDayId = msg.timeOfDayId;
          if (msg.fogId !== undefined) initArgs.fogId = msg.fogId;
        }
        world?.setAtmosphere({
          ...(msg.timeOfDayId !== undefined ? { timeOfDayId: msg.timeOfDayId } : {}),
          ...(msg.fogId !== undefined ? { fogId: msg.fogId } : {}),
          ...(msg.customSolarHour !== undefined ? { customSolarHour: msg.customSolarHour } : {}),
          ...(msg.customVisibilityKm !== undefined ? { customVisibilityKm: msg.customVisibilityKm } : {}),
        });
        break;
      case 'controls': {
        const vid = msg.vesselId === 'player' ? PLAYER_ID : msg.vesselId;
        world?.setControls(vid, msg.input);
        if (msg.hornActive !== undefined || msg.searchlightOn !== undefined) {
          const cur = world?.vessels.get(vid);
          world?.setHornAndSearchlight(
            vid,
            msg.hornActive ?? cur?.hornActive ?? false,
            msg.searchlightOn ?? cur?.searchlightOn ?? false,
          );
        }
        if (msg.submergeActive !== undefined) {
          world?.setSubmerge(vid, msg.submergeActive);
        }
        break;
      }
      case 'setSearchlightAim':
        world?.setSearchlightAim(PLAYER_ID, msg.yawRad, msg.pitchRad);
        break;
      case 'toggleCoupling':
        world?.toggleCoupling(PLAYER_ID);
        break;
      case 'lockAction':
        world?.handleLockAction(msg.action, msg.lockId);
        break;
      case 'berthAction':
        world?.handleBerthAction(msg.action, msg.berthId);
        break;
      case 'cargoAction':
        world?.handleCargoAction(msg.action, msg.commodityId);
        break;
      case 'contractAction':
        world?.handleContractAction(msg.action, msg.contractId);
        break;
      case 'fireTorpedo':
        world?.fireTorpedo(PLAYER_ID, msg.tubeEnd ?? 'bow', msg.gyroOffsetRad ?? 0);
        break;
      case 'setTimeScale':
        if (challengeEvaluator) break;
        timeScale = msg.timeScale;
        break;
      case 'setPaused':
        paused = msg.paused;
        break;
      case 'reset':
        if (activeChallenge) {
          await tileLoader?.loadAround(activeChallenge.spec.spawn.lat, activeChallenge.spec.spawn.lon, TILE_RADIUS_DEG);
          buildChallenge();
          post({
            type: 'waveField',
            waveComponents: world!.env.waveComponents,
            hsM: world!.env.preset.hsM,
            seed: world!.env.seed,
          });
        } else if (initArgs) {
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
  const maxRealDt = timeScale >= 16 ? 0.035 : timeScale >= 8 ? 0.05 : 0.12;
  const realDt = Math.min((now - last) / 1000, maxRealDt);
  last = now;
  if (world) {
    if (!paused) {
      stepper.advance(realDt, timeScale, (dt) => {
        world!.step(dt);
        challengeEvaluator?.step(dt);
      });
    }
    const player = world.vessels.get(PLAYER_ID);
    if (player && tileLoader && ++tilePrefetchTick % 30 === 0) {
      const { lat, lon } = world.geo.toLatLon(player.state.east, player.state.north);
      tileLoader.ensureAround(lat, lon, TILE_RADIUS_DEG);
    }
    const snap = world.snapshot(timeScale, paused);
    const challengeSnap = challengeEvaluator?.snapshot();
    const idToNetId = new Map<string, number>();
    const wireVessels = snap.vessels.map((v, idx) => {
      const netId = idx + 1;
      idToNetId.set(v.id, netId);
      return vesselSnapshotToLocalRecord(netId, v, 1, false);
    });
    const wireCouplings = snap.couplings.map((c) =>
      couplingSnapshotToWireRecord(idToNetId.get(c.tugId) ?? 0, idToNetId.get(c.bargeId) ?? 0, c),
    );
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
        shaftCount: v.rpm.length,
      })),
      couplings: snap.couplings.map((c) => ({
        forceN: c.forceN,
        ...(c.hawserLengthM !== undefined ? { hawserLengthM: c.hawserLengthM } : {}),
        ...(c.hawserSpanM !== undefined ? { hawserSpanM: c.hawserSpanM } : {}),
      })),
      ...(snap.locks ? { locks: snap.locks } : {}),
      ...(snap.harbor ? { harbor: snap.harbor } : {}),
      ...(snap.cargo ? { cargo: snap.cargo } : {}),
      ...(snap.contracts ? { contracts: snap.contracts } : {}),
      ...(pendingEvents.length > 0 ? { events: pendingEvents.splice(0) } : {}),
      ...(challengeSnap ? { challenge: challengeSnap } : {}),
      ...(snap.atmosphere ? { atmosphere: snap.atmosphere } : {}),
      ...(snap.torpedoes ? { torpedoes: snap.torpedoes } : {}),
      ...(snap.explosions ? { explosions: snap.explosions } : {}),
      ...(snap.torpedoStatus ? { torpedoStatus: snap.torpedoStatus } : {}),
    };
    post({ type: 'binarySnapshot', frame, meta }, [frame]);
  }
  const elapsedMs = performance.now() - now;
  setTimeout(loop, Math.max(1, POST_INTERVAL_MS - elapsedMs));
}
loop();
