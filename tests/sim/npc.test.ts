import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../packages/client/src/app/config';
import { extractSavedWorldState } from '../../packages/client/src/app/SessionStore';
import type { NpcFleetEntry } from '@shipsim/sim-core/shared/messages';
import { KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { collisionPairKey, resolveVesselCollisions } from '@shipsim/sim-core/sim/damage/Collision';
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
const DT = 1 / 60;

function spawnEntryTarget(entry: NpcFleetEntry) {
  return entry.tugBarge ? { tugBarge: entry.tugBarge } : { vessel: entry.vessel };
}

describe('NPC fleet traffic & vessel switching', () => {
  it('spawns every non-player ship as an NPC and omits only the active player vessel', () => {
    const spawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const df = loadLakeWindow('stclair', spawn.lat, spawn.lon);
    const w = new World('stclair', df, 'calm', 20261207);
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;
    w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
    w.spawnNpcFleet(fitz.choiceId, fleet);

    expect(w.npcManager.agentCount).toBe(fleet.length - 1);
    expect(w.npcManager.hasChoice('edmund-fitzgerald')).toBe(false);
    expect(w.vessels.has('npc:edmund-fitzgerald')).toBe(false);

    for (const entry of fleet) {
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
    expect(npcSnaps.length).toBeGreaterThanOrEqual(fleet.length - 1);

    // Persisted saved session should strip NPCs and NPC couplings cleanly
    const saved = extractSavedWorldState(snap);
    expect(saved.vessels.map((v) => v.id)).toEqual(['player']);
    expect(saved.coupling).toBeUndefined();
  });

  it('switchPlayerVessel despawns chosen NPC, spawns discarded ship elsewhere, and keeps all other NPCs undisturbed', () => {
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

    // Switch into and out of tug-barge combos without leaving orphan -barge hulls or couplings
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
    expect(w.npcManager.agentCount).toBe(fleet.length - 1);
  });

  it('guides NPCs safely across stclair, soo, and superior without grounding or entering the Soo Locks chamber', () => {
    const scenarios: { spawnId: string; checkSooExclusion?: boolean }[] = [
      { spawnId: 'stclair-midlake' },
      { spawnId: 'soo-west-approach', checkSooExclusion: true },
      { spawnId: 'superior-duluth' },
    ];

    for (const sc of scenarios) {
      const spawn = ports.spawns.find((s) => s.id === sc.spawnId)!;
      const channel = ports.channels?.find((c) => c.lake === spawn.lake);
      const df = loadLakeWindow(spawn.lake, spawn.lat, spawn.lon);
      const w = new World(spawn.lake, df, 'calm', 20261207);
      const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;

      w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
      w.spawnNpcFleet(fitz.choiceId, fleet, channel?.waypoints);

      for (let i = 0; i < Math.round(60 / DT); i++) {
        w.step(DT);
      }

      for (const [id, v] of w.vessels) {
        if (!id.startsWith('npc:')) continue;
        expect(v.damage.isGrounded).toBe(false);
        expect(v.damage.isBroken).toBe(false);
        expect(v.damage.isSunk).toBe(false);
        if (!id.endsWith('-barge')) {
          expect(Math.hypot(v.state.u, v.state.v)).toBeGreaterThan(1.5);
        }
        if (sc.checkSooExclusion) {
          const [ls] = worldToLock(v.state.east, v.state.north);
          expect(Math.abs(ls)).toBeGreaterThan(900);
        }
      }
    }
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
