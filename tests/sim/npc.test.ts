import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../packages/client/src/app/config';
import { extractSavedWorldState } from '../../packages/client/src/app/SessionStore';
import type { NpcFleetEntry } from '@shipsim/sim-core/shared/messages';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { closestPointsOnSegments, collisionPairKey, resolveVesselCollisions } from '@shipsim/sim-core/sim/damage/Collision';
import { worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const loadPublicJson = <T>(urlPath: string): T => {
  const rel = urlPath.replace(/^\/+/, '');
  return JSON.parse(readFileSync(new URL(`../../public/${rel}`, import.meta.url), 'utf8')) as T;
};

const ports = loadPublicJson<PortsFile>('data/ports/ports.json');

function buildFleetFromConfig(): NpcFleetEntry[] {
  return CONFIG.vessels.map((c) => {
    if (c.tugBarge) {
      return {
        choiceId: c.id,
        tugBarge: {
          tug: loadPublicJson<VesselDefinition>(c.tugBarge.tugFile),
          barge: loadPublicJson<VesselDefinition>(c.tugBarge.bargeFile),
          coupling: c.tugBarge.coupling,
          hawserLengthM: c.tugBarge.hawserLengthM,
        },
      };
    }
    return {
      choiceId: c.id,
      vessel: loadPublicJson<VesselDefinition>(c.file!),
    };
  });
}

function loadLakeWindow(lake: LakeId, lat: number, lon: number, radiusDeg = 0.28): DepthField {
  const dir = new URL(`../../public/data/bathymetry/${lake}/`, import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  const b = df.getWindowBounds(lat, lon, radiusDeg, 1);
  const tr0 = Math.floor(b.r0 / manifest.tileSize);
  const tr1 = Math.floor(b.r1 / manifest.tileSize);
  const tc0 = Math.floor(b.c0 / manifest.tileSize);
  const tc1 = Math.floor(b.c1 / manifest.tileSize);
  for (let tr = tr0; tr <= tr1; tr++) {
    for (let tc = tc0; tc <= tc1; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  return df;
}

const fleet = buildFleetFromConfig();
const eligibleNpcFleet = fleet.filter((f) => f.tugBarge?.coupling !== 'hawser');
const DT = 1 / 60;

function spawnEntryTarget(entry: NpcFleetEntry) {
  return entry.tugBarge ? { tugBarge: entry.tugBarge } : { vessel: entry.vessel };
}

function setupOpenWaterEncounter(opts: {
  playerDef: VesselDefinition;
  pHdg: number;
  pSpeedKn: number;
  pThrottle: number;
  npcDef: VesselDefinition;
  nE: number;
  nN: number;
  nHdg: number;
  nSpeedKn: number;
  durationS?: number;
}) {
  const w = new World('superior', null, 'calm', 20261207);
  const p = w.spawnVessel('player', opts.playerDef, {
    lat: 47.0,
    lon: -87.0,
    headingDeg: opts.pHdg,
    speedKn: opts.pSpeedKn,
  });
  p.setInput({ throttle: opts.pThrottle, rudder: 0, thruster: 0 });
  p.act.rpm = p.def.driveUnits.map((d) => opts.pThrottle * d.propeller.maxRpm);

  w.spawnNpcFleet('player-dummy', [{ choiceId: opts.npcDef.id, vessel: opts.npcDef }]);
  const npc = w.vessels.get(`npc:${opts.npcDef.id}`)!;
  const agentMap = (w.npcManager as unknown as { agents: Map<string, { route: { waypoints: [number, number][]; wpIndex: number; direction: 1 | -1; loopMode: string } }> }).agents;
  const agent = agentMap.get(opts.npcDef.id)!;

  npc.state.east = p.state.east + opts.nE;
  npc.state.north = p.state.north + opts.nN;
  npc.state.psi = opts.nHdg * DEG;
  npc.state.u = opts.nSpeedKn * KNOT;
  npc.state.v = 0;
  npc.state.r = 0;
  const fE = Math.sin(npc.state.psi);
  const fN = Math.cos(npc.state.psi);
  agent.route.waypoints = [
    [npc.state.east - fE * 500, npc.state.north - fN * 500],
    [npc.state.east + fE * 6000, npc.state.north + fN * 6000],
  ];
  agent.route.wpIndex = 1;
  agent.route.direction = 1;
  agent.route.loopMode = 'pingpong';

  let minClearance = Infinity;
  let maxStarboardTurnDeg = 0;
  let maxPortTurnDeg = 0;
  let collided = false;
  const stepDt = 1 / 30;
  const steps = Math.round((opts.durationS ?? 300) / stepDt);

  for (let i = 0; i < steps; i++) {
    w.step(stepDt);
    const ha = Math.max(0, (npc.L - npc.B) * 0.5);
    const hb = Math.max(0, (p.L - p.B) * 0.5);
    const faE = Math.sin(npc.state.psi);
    const faN = Math.cos(npc.state.psi);
    const fbE = Math.sin(p.state.psi);
    const fbN = Math.cos(p.state.psi);
    const [caE, caN, cbE, cbN] = closestPointsOnSegments(
      npc.state.east - ha * faE,
      npc.state.north - ha * faN,
      npc.state.east + ha * faE,
      npc.state.north + ha * faN,
      p.state.east - hb * fbE,
      p.state.north - hb * fbN,
      p.state.east + hb * fbE,
      p.state.north + hb * fbN,
    );
    const clr = Math.hypot(caE - cbE, caN - cbN) - (npc.B + p.B) * 0.5;
    if (clr < minClearance) minClearance = clr;
    if (p.damage.hullIntegrity < 99.9 || npc.damage.hullIntegrity < 99.9) collided = true;
    const rawDev = (((npc.state.psi - opts.nHdg * DEG + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const devDeg = rawDev / DEG;
    if (devDeg > maxStarboardTurnDeg) maxStarboardTurnDeg = devDeg;
    if (-devDeg > maxPortTurnDeg) maxPortTurnDeg = -devDeg;
  }

  return {
    collided,
    minClearance,
    maxStarboardTurnDeg,
    maxPortTurnDeg,
    playerHi: p.damage.hullIntegrity,
    npcHi: npc.damage.hullIntegrity,
  };
}

describe('NPC fleet traffic & vessel switching', () => {
  it('spawns every eligible non-player ship as an NPC, omits player vessel, and never spawns hawser tow', () => {
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const df = loadLakeWindow('stclair', spawn.lat, spawn.lon);
    const w = new World('stclair', df, 'calm', 20261207);
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;
    w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
    w.spawnNpcFleet(fitz.choiceId, fleet);

    expect(w.npcManager.agentCount).toBe(eligibleNpcFleet.length - 1);
    expect(w.npcManager.hasChoice('edmund-fitzgerald')).toBe(false);
    expect(w.vessels.has('npc:edmund-fitzgerald')).toBe(false);
    expect(w.npcManager.hasChoice('hawser-mackinac')).toBe(false);
    expect(w.vessels.has('npc:hawser-mackinac')).toBe(false);
    expect(w.vessels.has('npc:hawser-mackinac-barge')).toBe(false);

    for (const entry of eligibleNpcFleet) {
      if (entry.choiceId === 'edmund-fitzgerald') continue;
      expect(w.npcManager.hasChoice(entry.choiceId)).toBe(true);
      expect(w.vessels.has(`npc:${entry.choiceId}`)).toBe(true);
      if (entry.tugBarge) {
        expect(w.vessels.has(`npc:${entry.choiceId}-barge`)).toBe(true);
        expect(w.units.has(`npc:${entry.choiceId}`)).toBe(true);
      }
    }

    const snap = w.snapshot(1, false);
    const playerSnap = snap.vessels.find((v) => v.id === 'player')!;
    expect(playerSnap.isNpc).toBeUndefined();
    const npcSnaps = snap.vessels.filter((v) => v.isNpc);
    expect(npcSnaps.length).toBeGreaterThanOrEqual(eligibleNpcFleet.length - 1);

    // Persisted saved session should strip NPCs and NPC couplings cleanly
    const saved = extractSavedWorldState(snap);
    expect(saved.vessels.map((v) => v.id)).toEqual(['player']);
    expect(saved.coupling).toBeUndefined();
  });

  it('switchPlayerVessel despawns chosen NPC, spawns discarded ship elsewhere, and never spawns hawser tow as NPC', () => {
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const df = loadLakeWindow('stclair', spawn.lat, spawn.lon);
    const w = new World('stclair', df, 'calm', 20261207);
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;
    const treg = fleet.find((f) => f.choiceId === 'paul-r-tregurtha')!;
    const atb = fleet.find((f) => f.choiceId === 'atb-mackinac')!;
    const hawser = fleet.find((f) => f.choiceId === 'hawser-mackinac')!;

    w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
    w.spawnNpcFleet(fitz.choiceId, fleet);

    // Record exact poses of all other NPCs before switching edmund-fitzgerald -> paul-r-tregurtha
    const otherBefore = new Map<string, { east: number; north: number; psi: number }>();
    for (const [id, v] of w.vessels) {
      if (id.startsWith('npc:') && id !== 'npc:paul-r-tregurtha') {
        otherBefore.set(id, { east: v.state.east, north: v.state.north, psi: v.state.psi });
      }
    }

    w.switchPlayerVessel(
      'edmund-fitzgerald',
      'paul-r-tregurtha',
      spawnEntryTarget(treg),
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      fleet,
    );

    expect(w.vessels.get('player')!.def.id).toBe(treg.vessel!.id);
    expect(w.vessels.has('npc:paul-r-tregurtha')).toBe(false);
    expect(w.npcManager.hasChoice('paul-r-tregurtha')).toBe(false);
    expect(w.vessels.has('npc:edmund-fitzgerald')).toBe(true);
    expect(w.npcManager.hasChoice('edmund-fitzgerald')).toBe(true);

    const npcFitz = w.vessels.get('npc:edmund-fitzgerald')!;
    const p = w.vessels.get('player')!;
    expect(Math.hypot(npcFitz.state.east - p.state.east, npcFitz.state.north - p.state.north)).toBeGreaterThanOrEqual(700);

    for (const [id, pose] of otherBefore) {
      const cur = w.vessels.get(id)!;
      expect(cur.state.east).toBeCloseTo(pose.east, 6);
      expect(cur.state.north).toBeCloseTo(pose.north, 6);
    }

    // Switch into ATB tug-barge combo without leaving orphan -barge hulls or couplings
    w.switchPlayerVessel(
      'paul-r-tregurtha',
      'atb-mackinac',
      spawnEntryTarget(atb),
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      fleet,
    );
    expect(w.vessels.has('npc:atb-mackinac')).toBe(false);
    expect(w.vessels.has('npc:atb-mackinac-barge')).toBe(false);
    expect(w.units.has('npc:atb-mackinac')).toBe(false);
    expect(w.vessels.has('player-barge')).toBe(true);
    expect(w.units.has('player')).toBe(true);
    expect(w.vessels.has('npc:paul-r-tregurtha')).toBe(true);

    // Persisted session on a tug-barge player extracts player coupling only
    const snapAtb = w.snapshot(1, false);
    const savedAtb = extractSavedWorldState(snapAtb);
    expect(savedAtb.vessels.map((v) => v.id).sort()).toEqual(['player', 'player-barge']);
    expect(savedAtb.coupling).toBeDefined();

    // Switch into hawser-mackinac (playable), then back out: hawser never spawns as an NPC.
    w.switchPlayerVessel(
      'atb-mackinac',
      'hawser-mackinac',
      spawnEntryTarget(hawser),
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      fleet,
    );
    expect(w.vessels.has('npc:hawser-mackinac')).toBe(false);
    expect(w.vessels.has('npc:hawser-mackinac-barge')).toBe(false);
    expect(w.vessels.has('npc:atb-mackinac')).toBe(true);
    expect(w.vessels.has('npc:atb-mackinac-barge')).toBe(true);
    expect(w.npcManager.agentCount).toBe(eligibleNpcFleet.length);

    w.switchPlayerVessel(
      'hawser-mackinac',
      'edmund-fitzgerald',
      spawnEntryTarget(fitz),
      { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg },
      fleet,
    );
    expect(w.npcManager.hasChoice('hawser-mackinac')).toBe(false);
    expect(w.vessels.has('npc:hawser-mackinac')).toBe(false);
    expect(w.vessels.has('npc:hawser-mackinac-barge')).toBe(false);
    expect(w.npcManager.agentCount).toBe(eligibleNpcFleet.length - 1);
  });

  it('guides NPCs safely across previously troublesome corridors, low water, and gale weather over 180 s', () => {
    const scenarios: {
      spawnId: string;
      weather?: 'calm' | 'gale';
      waterLevelM?: number;
      checkSooExclusion?: boolean;
    }[] = [
      { spawnId: 'stclair-midlake' },
      { spawnId: 'stclair-midlake', weather: 'gale' },
      { spawnId: 'stclair-midlake', waterLevelM: -0.35 },
      { spawnId: 'stclair-cutoff' },
      { spawnId: 'stclair-port-huron' },
      { spawnId: 'soo-west-approach', checkSooExclusion: true },
      { spawnId: 'huron-detour' },
      { spawnId: 'michigan-straits-west' },
      { spawnId: 'welland-bypass-allanburg' },
      { spawnId: 'superior-duluth' },
    ];
    const stepDt = 1 / 20;
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;

    for (const sc of scenarios) {
      const spawn = ports.spawns.find((s) => s.id === sc.spawnId)!;
      const channel = ports.channels?.find((c) => c.lake === spawn.lake);
      const df = loadLakeWindow(spawn.lake, spawn.lat, spawn.lon);
      const w = new World(spawn.lake, df, sc.weather ?? 'calm', 20261207, sc.waterLevelM ?? 0);

      w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
      w.spawnNpcFleet(fitz.choiceId, fleet, channel?.waypoints);

      expect(w.npcManager.hasChoice('hawser-mackinac')).toBe(false);

      const tag = `${sc.spawnId}/${sc.weather ?? 'calm'}/wl=${sc.waterLevelM ?? 0}`;
      for (let i = 0; i < Math.round(180 / stepDt); i++) {
        w.step(stepDt);
        if (i % 10 === 0) {
          for (const [id, v] of w.vessels) {
            if (!id.startsWith('npc:')) continue;
            expect(v.damage.isGrounded, `${tag} ${id} grounded at t=${w.time.toFixed(1)}s depth=${v.depth?.toFixed(2)}`).toBe(false);
            expect(v.damage.hullIntegrity, `${tag} ${id} hull damage at t=${w.time.toFixed(1)}s`).toBe(100);
          }
        }
      }

      for (const [id, v] of w.vessels) {
        if (!id.startsWith('npc:')) continue;
        expect(v.damage.isGrounded, `${tag} ${id} final grounded`).toBe(false);
        expect(v.damage.isBroken, `${tag} ${id} final broken`).toBe(false);
        expect(v.damage.isSunk, `${tag} ${id} final sunk`).toBe(false);
        expect(v.damage.hullIntegrity, `${tag} ${id} final hi`).toBe(100);
        if (sc.checkSooExclusion) {
          const [ls] = worldToLock(v.state.east, v.state.north);
          expect(Math.abs(ls), `${tag} ${id} entered Soo lock exclusion`).toBeGreaterThan(900);
        }
      }
    }
  });

  it('avoids the player in head-on, crossing, stationary, and overtaking encounters without colliding', () => {
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!.vessel!;
    const sykes = fleet.find((f) => f.choiceId === 'wilfred-sykes')!.vessel!;
    const badger = fleet.find((f) => f.choiceId === 'ss-badger')!.vessel!;
    const markV = fleet.find((f) => f.choiceId === 'mark-v-soc')!.vessel!;

    // 1. Head-on: NPC must turn starboard and clear cleanly
    const headOn = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 0,
      pSpeedKn: 10,
      pThrottle: 0.65,
      npcDef: sykes,
      nE: 0,
      nN: 1800,
      nHdg: 180,
      nSpeedKn: 10,
    });
    expect(headOn.collided, 'head-on collision').toBe(false);
    expect(headOn.minClearance, 'head-on clearance').toBeGreaterThan(100);
    expect(headOn.maxStarboardTurnDeg, 'head-on starboard alteration').toBeGreaterThan(10);

    // 2. Crossing give-way (player on NPC starboard bow): NPC turns starboard (not port!)
    const crossGiveWay = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 270,
      pSpeedKn: 10,
      pThrottle: 0.65,
      npcDef: sykes,
      nE: -1200,
      nN: -1200,
      nHdg: 0,
      nSpeedKn: 10,
    });
    expect(crossGiveWay.collided, 'crossing give-way collision').toBe(false);
    expect(crossGiveWay.minClearance, 'crossing give-way clearance').toBeGreaterThan(100);
    expect(crossGiveWay.maxStarboardTurnDeg, 'crossing give-way starboard turn').toBeGreaterThan(10);

    // 3. Crossing stand-on where player ignores Rule 15 (Rule 17b)
    const crossStandOn = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 90,
      pSpeedKn: 10,
      pThrottle: 0.65,
      npcDef: sykes,
      nE: 1200,
      nN: -1200,
      nHdg: 0,
      nSpeedKn: 10,
    });
    expect(crossStandOn.collided, 'crossing stand-on collision').toBe(false);
    expect(crossStandOn.minClearance, 'crossing stand-on clearance').toBeGreaterThan(80);

    // 4. Stationary player dead ahead
    const statAhead = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 90,
      pSpeedKn: 0,
      pThrottle: 0,
      npcDef: sykes,
      nE: 0,
      nN: -1600,
      nHdg: 0,
      nSpeedKn: 10,
    });
    expect(statAhead.collided, 'stationary ahead collision').toBe(false);
    expect(statAhead.minClearance, 'stationary ahead clearance').toBeGreaterThan(100);

    // 5. Stationary player at +20° starboard
    const statStbd = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 90,
      pSpeedKn: 0,
      pThrottle: 0,
      npcDef: sykes,
      nE: 350,
      nN: -1000,
      nHdg: 0,
      nSpeedKn: 10,
    });
    expect(statStbd.collided, 'stationary +20 stbd collision').toBe(false);
    expect(statStbd.minClearance, 'stationary +20 stbd clearance').toBeGreaterThan(80);

    // 6. Overtaking slow player
    const overtake = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 0,
      pSpeedKn: 4,
      pThrottle: 0.25,
      npcDef: badger,
      nE: 0,
      nN: -1000,
      nHdg: 0,
      nSpeedKn: 12,
    });
    expect(overtake.collided, 'overtaking collision').toBe(false);
    expect(overtake.minClearance, 'overtaking clearance').toBeGreaterThan(80);

    // 7. Fast Mark V vs stationary player
    const fastCraft = setupOpenWaterEncounter({
      playerDef: fitz,
      pHdg: 90,
      pSpeedKn: 0,
      pThrottle: 0,
      npcDef: markV,
      nE: 0,
      nN: -1400,
      nHdg: 0,
      nSpeedKn: 18,
    });
    expect(fastCraft.collided, 'fast Mark V collision').toBe(false);
    expect(fastCraft.minClearance, 'fast Mark V clearance').toBeGreaterThan(100);
  });

  it('avoids colliding or grounding when the player blocks a narrow shipping channel', () => {
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!.vessel!;
    const sykes = fleet.find((f) => f.choiceId === 'wilfred-sykes')!.vessel!;
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const df = loadLakeWindow('stclair', spawn.lat, spawn.lon);
    const w = new World('stclair', df, 'calm', 20261207);

    // Player stopped right across the midlake shipping channel
    w.spawnVessel('player', fitz, { lat: spawn.lat, lon: spawn.lon, headingDeg: (spawn.headingDeg + 90) % 360, speedKn: 0 });
    w.spawnNpcFleet('edmund-fitzgerald', [{ choiceId: 'wilfred-sykes', vessel: sykes }]);

    const npc = w.vessels.get('npc:wilfred-sykes')!;
    const p = w.vessels.get('player')!;
    const agent = (w.npcManager as unknown as { agents: Map<string, { route: { waypoints: [number, number][]; wpIndex: number; direction: 1 | -1; loopMode: string; isNarrowChannel?: boolean } }> }).agents.get('wilfred-sykes')!;

    // Place Sykes 950 m down-channel heading straight into the stationary player
    const chRad = spawn.headingDeg * DEG;
    npc.state.east = p.state.east - Math.sin(chRad) * 950;
    npc.state.north = p.state.north - Math.cos(chRad) * 950;
    npc.state.psi = chRad;
    npc.state.u = 7.5 * KNOT;
    npc.state.v = 0;
    npc.state.r = 0;
    agent.route.waypoints = [
      [npc.state.east - Math.sin(chRad) * 200, npc.state.north - Math.cos(chRad) * 200],
      [p.state.east + Math.sin(chRad) * 2500, p.state.north + Math.cos(chRad) * 2500],
    ];
    agent.route.wpIndex = 1;
    agent.route.direction = 1;
    agent.route.loopMode = 'transit';
    agent.route.isNarrowChannel = true;

    const stepDt = 1 / 30;
    for (let i = 0; i < Math.round(180 / stepDt); i++) {
      w.step(stepDt);
      expect(npc.damage.isGrounded, `blocked channel grounded at t=${w.time.toFixed(1)}s`).toBe(false);
      expect(npc.damage.hullIntegrity, `blocked channel npc collision at t=${w.time.toFixed(1)}s`).toBe(100);
      expect(p.damage.hullIntegrity, `blocked channel player collision at t=${w.time.toFixed(1)}s`).toBe(100);
    }
  });

  it('recovers a grounded NPC by backing/steering toward deeper water', () => {
    const sykes = fleet.find((f) => f.choiceId === 'wilfred-sykes')!.vessel!;
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const df = loadLakeWindow('stclair', spawn.lat, spawn.lon);
    const w = new World('stclair', df, 'calm', 20261207);

    // Place Sykes in a synthetic shallow patch surrounded by deeper water: use Anchor Bay edge?
    // Better: use a small synthetic DepthField with a shoal bank north and deep water south so recovery is deterministic.
    const manifest: BathymetryManifest = {
      lake: 'stclair',
      datum: 'IGLD85',
      ulLat: 42.55,
      ulLon: -82.85,
      dLat: 0.002,
      dLon: 0.002,
      rows: 80,
      cols: 80,
      tileSize: 80,
      tileRows: 1,
      tileCols: 1,
      elevationScale: 0.1,
      nodata: -32768,
      minElevation: -15,
      maxElevation: 5,
    };
    const synthDf = new DepthField(manifest);
    const data = new Int16Array(80 * 80);
    for (let r = 0; r < 80; r++) {
      for (let c = 0; c < 80; c++) {
        // Shallow shelf north (r < 40 -> elev -6.5 m -> depth 6.5 m), deeper south (r >= 40 -> elev -12.0 m -> depth 12.0 m)
        const depthM = r < 40 ? 6.5 + Math.max(0, r - 34) * 0.25 : 12.0;
        data[r * 80 + c] = Math.round(-depthM * 10);
      }
    }
    synthDf.setTile(0, 0, data);

    const ws = new World('stclair', synthDf, 'calm', 20261207);
    const centerLat = 42.55 - 40 * 0.002;
    const centerLon = -82.85 + 40 * 0.002;
    ws.spawnVessel('player', sykes, { lat: centerLat - 0.03, lon: centerLon, headingDeg: 90, speedKn: 0 });
    ws.spawnNpcFleet('edmund-fitzgerald', [{ choiceId: 'wilfred-sykes', vessel: sykes }]);

    // If synth map had no STCLAIR_CORRIDOR intersection, spawn directly and drive via npcManager.
    const npc = ws.vessels.get('npc:wilfred-sykes') ?? ws.spawnNpcVessel('npc:wilfred-sykes', sykes, {
      lat: centerLat + 0.001,
      lon: centerLon,
      headingDeg: 0,
      speedKn: 0,
    });
    const [shE, shN] = ws.geo.toLocal({ lat: centerLat + 0.001, lon: centerLon });
    npc.state.east = shE;
    npc.state.north = shN;
    npc.state.psi = 0; // Facing north into shallow shelf, deeper water is astern (south).
    npc.state.u = 0;
    npc.state.v = 0;
    npc.state.r = 0;
    npc.damage.isGrounded = true;
    npc.ukc = -0.3;

    // Ensure npcManager tracks this vessel even if initial route wasn't found.
    const agents = (ws.npcManager as unknown as { agents: Map<string, unknown> }).agents;
    if (!agents.has('wilfred-sykes')) {
      agents.set('wilfred-sykes', {
        entry: { choiceId: 'wilfred-sykes', vessel: sykes },
        vesselId: 'npc:wilfred-sykes',
        route: {
          east: shE,
          north: shN,
          headingDeg: 0,
          speedKn: 6,
          waypoints: [
            [shE, shN],
            [shE, shN + 1000],
          ],
          wpIndex: 1,
          direction: 1,
          loopMode: 'transit',
        },
        totalLengthM: sykes.dimensions.length,
        beamM: sykes.dimensions.beam,
        maxDraftM: sykes.dimensions.draft,
        blockCoeff: sykes.dimensions.blockCoefficient,
        maxRudderRad: 35 * DEG,
        stuckTimerS: 0,
        sunkTimerS: 0,
        whistleRemS: 0,
        whistleCooldownS: 0,
        sweepPhase: 0,
        avoidTurnSign: 0,
        avoidHoldS: 0,
        avoidTargetId: null,
        avoidReason: 'none',
        prevRudderCmd: 0,
        transitFinished: false,
      });
    }

    // Step first 1 s and confirm recovery commands astern toward deeper water south.
    for (let i = 0; i < 60; i++) ws.step(DT);
    expect(npc.input.throttle).toBeLessThan(0);

    // Continue stepping until ungrounded into deeper water.
    for (let i = 0; i < 60 * 35; i++) {
      ws.step(DT);
      if (!npc.damage.isGrounded && (npc.depth ?? 0) > sykes.dimensions.draft + 0.5) break;
    }
    expect(npc.damage.isGrounded).toBe(false);
    expect(npc.depth ?? 0).toBeGreaterThan(sykes.dimensions.draft + 0.5);
  });

  it('resolves head-on hull collisions with separation and damage while skipping coupled tug-barge pairs', () => {
    const badger = fleet.find((f) => f.choiceId === 'ss-badger')!.vessel!;
    const a = new Vessel('a', badger, { east: 0, north: 0, psi: 0, u: 5 * KNOT, v: 0, r: 0 });
    const b = new Vessel('b', badger, { east: 0, north: 122, psi: Math.PI, u: 5 * KNOT, v: 0, r: 0 });
    // Center distance = 122 m while L_a = L_b = 125.12 m -> 3.12 m bow-to-bow overlap.
    const vaBefore = a.state.u;
    const vbBefore = b.state.u;

    resolveVesselCollisions([a, b], new Set(), DT);
    expect(b.state.north - a.state.north).toBeGreaterThan(122);
    expect(a.state.u).toBeLessThan(vaBefore);
    expect(b.state.u).toBeLessThan(vbBefore);
    expect(a.damage.hullIntegrity).toBeLessThan(100);
    expect(b.damage.hullIntegrity).toBeLessThan(100);

    // Skipping the pair prevents any self-collision impulse or damage
    const a2 = new Vessel('a', badger, { east: 0, north: 0, psi: 0, u: 5 * KNOT, v: 0, r: 0 });
    const b2 = new Vessel('b', badger, { east: 0, north: 100, psi: 0, u: 5 * KNOT, v: 0, r: 0 });
    resolveVesselCollisions([a2, b2], new Set([collisionPairKey('a', 'b')]), DT);
    expect(b2.state.north).toBe(100);
    expect(a2.damage.hullIntegrity).toBe(100);
  });
});
