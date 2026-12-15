import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  DEFAULT_BERTHS,
  World,
  computeContractDispatchSpawn,
  computeContractSettlement,
  generateContractBoard,
  reprojectSavedWorldState,
  type ActiveContractState,
  type SimEvent,
} from '@shipsim/sim-core';
import { lockToWorldWithFrame } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Gateway } from '../../packages/server/src/Gateway';
import { ShardWorker } from '../../packages/server/src/ShardWorker';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);
const markVDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/mark-v-soc.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);

function connectWs(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitForJson(ws: WebSocket, predicate: (msg: any) => boolean, timeoutMs = 5000): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for JSON message'));
    }, timeoutMs);

    function onMsg(data: WebSocket.RawData, isBinary: boolean) {
      if (isBinary) return;
      const parsed = JSON.parse(data.toString());
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed);
      }
    }

    ws.on('message', onMsg);
  });
}

describe('Milestone 3: Cargo Contracts & Inter-Lake Handoffs', () => {
  const gateways: Gateway[] = [];
  const shards: ShardWorker[] = [];
  const sockets: WebSocket[] = [];

  afterEach(async () => {
    for (const s of sockets) {
      if (s.readyState === WebSocket.OPEN || s.readyState === WebSocket.CONNECTING) s.close();
    }
    sockets.length = 0;
    for (const sh of shards) sh.stop();
    shards.length = 0;
    for (const gw of gateways) await gw.stop();
    gateways.length = 0;
  });

  it('generates deterministic LOA-valid and berth-compatible contracts for every fleet vessel', () => {
    const berthById = new Map(DEFAULT_BERTHS.map((b) => [b.id, b]));
    for (const def of [tregurthaDef, fitzDef, huronDef, bargeDef, clairDef]) {
      const a = generateContractBoard(20261204, def.id, def.dimensions.length);
      const b = generateContractBoard(20261204, def.id, def.dimensions.length);
      expect(a).toEqual(b);
      expect(a.length).toBeGreaterThanOrEqual(4);
      expect(a.filter((c) => c.draftTier === 'heavy_draft').length).toBeGreaterThanOrEqual(2);

      for (const ctr of a) {
        const orig = berthById.get(ctr.originBerthId)!;
        const dest = berthById.get(ctr.destBerthId)!;
        expect(orig).toBeDefined();
        expect(dest).toBeDefined();
        expect(orig.loads).toContain(ctr.commodityId);
        expect(dest.unloads).toContain(ctr.commodityId);
        expect(def.dimensions.length).toBeLessThanOrEqual(orig.maxLoaM);
        expect(def.dimensions.length).toBeLessThanOrEqual(dest.maxLoaM);
      }
    }

    // Ineligible boats produce no contracts.
    expect(generateContractBoard(20261204, markVDef.id, markVDef.dimensions.length)).toEqual([]);
    expect(generateContractBoard(20261204, tugDef.id, tugDef.dimensions.length)).toEqual([]);
  });

  it('executes full load -> transit -> unload lifecycle and calculates Grade S & penalized payouts', () => {
    const world = new World('erie', null, 'calm', 20261204, 0, 'ballast');
    const events: SimEvent[] = [];
    world.onSimEvent = (ev) => events.push(ev);

    const dispatch = computeContractDispatchSpawn('cleveland-cuyahoga-bulk', huronDef.dimensions.beam)!;
    expect(dispatch.lake).toBe('erie');

    const v = world.spawnVessel('player', huronDef, dispatch.spawn);
    const board = world.snapshot(1, false, 'player').contracts?.board ?? [];
    const shuttle = board.find((c) => c.id === 'erie-salt-shuttle')!;
    expect(shuttle).toBeDefined();

    const accept = world.handleContractAction('accept', shuttle.id, 'player');
    expect(accept.ok).toBe(true);
    expect(world.snapshot(1, false, 'player').contracts?.active?.status).toBe('accepted');

    // Move smoothly alongside Cleveland quay and moor gently (0 kt).
    const origBerth = world.berthSystem.getBerth('cleveland-cuyahoga-bulk')!;
    const [oe, on] = lockToWorldWithFrame(
      0,
      origBerth.spec.waterNormalSide * (huronDef.dimensions.beam * 0.5 + 3.0),
      origBerth.frame,
    );
    v.state.east = oe;
    v.state.north = on;
    v.state.psi = origBerth.frame.headingDeg * (Math.PI / 180);
    v.state.u = 0;
    v.state.v = 0;

    world.handleBerthAction('toggleMoor', 'cleveland-cuyahoga-bulk', 'player');
    expect(world.handleCargoAction('startLoad', undefined, 'player').ok).toBe(true);
    for (let i = 0; i < 60 * 20; i++) world.step(1 / 60);
    expect(world.snapshot(1, false, 'player').contracts?.active?.status).toBe('loading');

    // Cast off -> transitions to in_transit.
    world.handleBerthAction('toggleMoor', 'cleveland-cuyahoga-bulk', 'player');
    world.step(1 / 60);
    expect(world.snapshot(1, false, 'player').contracts?.active?.status).toBe('in_transit');

    // Arrive gently at Toledo quay, moor, and unload to completion.
    const destBerth = world.berthSystem.getBerth('toledo-csx-coal')!;
    const [de, dn] = lockToWorldWithFrame(
      0,
      destBerth.spec.waterNormalSide * (huronDef.dimensions.beam * 0.5 + 3.0),
      destBerth.frame,
    );
    v.state.east = de;
    v.state.north = dn;
    v.state.psi = destBerth.frame.headingDeg * (Math.PI / 180);
    v.state.u = 0;
    v.state.v = 0;

    world.handleBerthAction('toggleMoor', 'toledo-csx-coal', 'player');
    expect(world.handleCargoAction('startUnload', undefined, 'player').ok).toBe(true);
    for (let i = 0; i < 60 * 25; i++) world.step(1 / 60);

    const completedEv = events.find((e) => e.type === 'contract_completed');
    expect(completedEv).toBeDefined();
    const receipt = world.snapshot(1, false, 'player').contracts?.latestReceipt;
    expect(receipt?.grade).toBe('S');
    expect(receipt!.zeroScrapeBonusUsd).toBeGreaterThan(0);
    expect(receipt!.dockingBonusUsd).toBeGreaterThan(0);
    expect(receipt!.damagePenaltyUsd).toBe(0);
    expect(world.snapshot(1, false, 'player').contracts?.active).toBeNull();

    // Verify heavy_draft +45% bonus vs hull damage & grounding penalty math.
    const sampleHeavy: ActiveContractState = {
      spec: {
        id: 'rouge-steel-duluth',
        title: 'Test Heavy Run',
        commodityId: 'taconite',
        originBerthId: 'duluth-cn-ore-dock',
        originLake: 'superior',
        destBerthId: 'detroit-zug-island',
        destLake: 'stclair',
        routeLakes: ['superior', 'soo', 'huron', 'stclair'],
        requiresLockage: ['soo'],
        distanceNm: 630,
        draftTier: 'heavy_draft',
        targetDraftFactor: 1.08,
        ratePerTonUsd: 32.71,
        advisoryMinWaterFt: 1.0,
      },
      status: 'unloading',
      assignedVesselDefId: 'paul-r-tregurtha',
      contractedTons: 68_000,
      loadedTons: 68_000,
      deliveredTons: 68_000,
      acceptedAtSimS: 0,
      distanceSailedNm: 630,
      locksTransited: ['soo'],
      groundingScrapeCount: 1,
      wallScrapeCount: 1,
      partedLineCount: 1,
      hullIntegrityAtAccept: 100,
      minUkcM: 0.12,
      peakGirderStress: 0.55,
      originTouchSpeedMs: 0.35,
      destTouchSpeedMs: 0.08,
    };
    const penalized = computeContractSettlement(sampleHeavy, 4000, 92);
    expect(penalized.heavyDraftBonusUsd).toBeGreaterThan(0);
    expect(penalized.zeroScrapeBonusUsd).toBe(0);
    expect(penalized.dockingBonusUsd).toBe(0);
    expect(penalized.damagePenaltyUsd).toBeGreaterThan(0);
    expect(penalized.grade).toBe('C');
  });

  it('preserves continuous cargo and active contract across SavedWorldState + reprojectSavedWorldState', () => {
    const supWorld = new World('superior', null, 'calm', 20261204, 0, 'ballast');
    const berth = supWorld.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const [e, n] = lockToWorldWithFrame(
      0,
      berth.spec.waterNormalSide * (huronDef.dimensions.beam * 0.5 + 3.0),
      berth.frame,
    );
    const ll = supWorld.geo.toLatLon(e, n);
    supWorld.spawnVessel('player', huronDef, {
      lat: ll.lat,
      lon: ll.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 0,
    });
    const heavyOre = supWorld
      .snapshot(1, false, 'player')
      .contracts!.board.find((c) => c.originBerthId === 'duluth-cn-ore-dock')!;
    supWorld.handleContractAction('accept', heavyOre.id, 'player');
    supWorld.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
    supWorld.handleCargoAction('startLoad', 'taconite', 'player');
    for (let i = 0; i < 60 * 9; i++) supWorld.step(1 / 60);

    const beforeDraft = supWorld.vessels.get('player')!.def.dimensions.draft;
    const saved = supWorld.extractActorSavedState('player');
    expect(saved.mooredBerthId).toBe('duluth-cn-ore-dock');
    expect(saved.activeContract?.spec.id).toBe(heavyOre.id);
    expect(saved.vessels[0]?.cargo?.fillFrac).toBeGreaterThan(0.4);

    const reprojected = reprojectSavedWorldState(saved, 'superior', 'soo');
    expect(reprojected.mooredBerthId).toBeUndefined();
    expect(reprojected.activeContract?.spec.id).toBe(heavyOre.id);

    const sooWorld = new World('soo', null, 'calm', 20261204, 0, 'ballast');
    sooWorld.spawnVessel('player', huronDef, { lat: 46.5, lon: -84.45, headingDeg: 95 });
    sooWorld.restoreActorState('player', reprojected);

    expect(sooWorld.vessels.get('player')!.def.dimensions.draft).toBeCloseTo(beforeDraft, 3);
    expect(sooWorld.snapshot(1, false, 'player').contracts?.active?.spec.id).toBe(heavyOre.id);
  });

  it('hands off player pose, damage, continuous cargo, and contract cleanly across Gateway shards', async () => {
    const gw = new Gateway({ port: 0, graceMs: 1000 });
    gateways.push(gw);

    const stClairShard = new ShardWorker({ lake: 'stclair', spawnNpcs: false, strictBathymetry: false });
    const erieShard = new ShardWorker({ lake: 'erie', spawnNpcs: false, strictBathymetry: false });
    shards.push(stClairShard, erieShard);

    await stClairShard.init();
    await erieShard.init();
    gw.registerShard('stclair', stClairShard);
    gw.registerShard('erie', erieShard);
    stClairShard.start();
    erieShard.start();

    const port = await gw.start();
    const url = `ws://127.0.0.1:${port}`;

    const ws1 = await connectWs(url);
    sockets.push(ws1);

    const pJoined1 = waitForJson(ws1, (m) => m.type === 'joined');
    const pContract1 = waitForJson(ws1, (m) => m.type === 'contractState');
    ws1.send(
      JSON.stringify({
        type: 'join',
        lake: 'stclair',
        defId: 'huron-carrier',
        loadId: 'ballast',
        username: 'LakesCaptain',
      }),
    );
    const joined1 = await pJoined1;
    const ctrMsg1 = await pContract1;
    const ctr = ctrMsg1.contracts.board[0];
    expect(ctr).toBeDefined();

    // Accept contract over JSON control channel
    const pAccepted = waitForJson(ws1, (m) => m.type === 'contractState' && m.contracts?.active?.spec?.id === ctr.id);
    ws1.send(JSON.stringify({ type: 'command', command: 'acceptContract', contractId: ctr.id }));
    await pAccepted;

    // Request handoff while still far from portal -> server must reject with PORTAL_OUT_OF_RANGE
    const pOutOfRange = waitForJson(ws1, (m) => m.type === 'error' && m.code === 'PORTAL_OUT_OF_RANGE');
    ws1.send(JSON.stringify({ type: 'command', command: 'requestPortalHandoff', toLake: 'erie' }));
    await pOutOfRange;

    // Place vessel into stclair -> erie portal zone with continuous 65% salt load and 93% hull integrity
    const actorVessel = stClairShard.world.vessels.get(joined1.actorId)!;
    const [pe, pn] = stClairShard.world.geo.toLocal({ lat: 41.93, lon: -83.12 });
    actorVessel.state.east = pe;
    actorVessel.state.north = pn;
    actorVessel.state.psi = 3.14;
    actorVessel.damage.hullIntegrity = 93;
    const [baseDef] = [huronDef];
    stClairShard.world.cargoSystem.restoreActorCargo(joined1.actorId, actorVessel, baseDef, {
      commodityId: 'salt',
      fillFrac: 0.65,
      targetDraftFactor: 1.0,
    });

    const pHandoffReady = waitForJson(ws1, (m) => m.type === 'portalHandoffReady');
    ws1.send(JSON.stringify({ type: 'command', command: 'requestPortalHandoff', toLake: 'erie' }));
    const ready = await pHandoffReady;
    expect(ready.toLake).toBe('erie');
    expect(typeof ready.handoffToken).toBe('string');

    // Join Erie shard with handoffToken
    const ws2 = await connectWs(url);
    sockets.push(ws2);
    const pJoined2 = waitForJson(ws2, (m) => m.type === 'joined');
    const pContract2 = waitForJson(ws2, (m) => m.type === 'contractState');
    ws2.send(JSON.stringify({ type: 'join', lake: 'erie', handoffToken: ready.handoffToken }));
    const joined2 = await pJoined2;
    const ctrMsg2 = await pContract2;

    expect(joined2.actorId).toBe(joined1.actorId);
    expect(joined2.lake).toBe('erie');
    expect(ctrMsg2.contracts.active?.spec.id).toBe(ctr.id);

    const erieVessel = erieShard.world.vessels.get(joined2.actorId)!;
    expect(erieVessel).toBeDefined();
    expect(erieVessel.damage.hullIntegrity).toBeCloseTo(93, 1);
    expect(erieVessel.cargoFillFrac).toBeCloseTo(0.65, 2);
    expect(erieVessel.commodityId).toBe('salt');

    // Reusing a consumed handoffToken must be rejected.
    const ws3 = await connectWs(url);
    sockets.push(ws3);
    const pBadToken = waitForJson(ws3, (m) => m.type === 'error' && m.code === 'INVALID_HANDOFF_TOKEN');
    ws3.send(JSON.stringify({ type: 'join', lake: 'erie', handoffToken: ready.handoffToken }));
    await pBadToken;
  });
});
