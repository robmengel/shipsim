import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../../packages/client/src/app/config';
import {
  MARINA_MAX_FILL_RATIO,
  buildMarinaBoatsGroup,
} from '../../packages/client/src/render/landmarks/MarinaBoats';
import {
  buildShorelineGroup,
  narrowTimberDockContour,
  resolveTimberDockContour,
  type ShorelineData,
} from '../../packages/client/src/render/terrain/ShorelineMesh';
import {
  RECREATIONAL_BOAT_ARCHETYPES,
  buildRecreationalBoatGeometries,
} from '../../packages/client/src/render/vessels/RecreationalBoats';
import { buildVesselMesh } from '../../packages/client/src/render/vessels/VesselMesh';
import type { NpcFleetEntry } from '@shipsim/sim-core/shared/messages';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import {
  MODERATE_SEAWORTHY_REC_IDS,
  RECREATIONAL_NPC_VESSELS,
  isRecreationalNpcVesselId,
} from '@shipsim/sim-core/sim/npc/RecreationalVessels';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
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

function stripWidth(pts: readonly THREE.Vector2[]): number {
  let area2 = 0;
  let perim = 0;
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[i]!;
    const p1 = pts[(i + 1) % pts.length]!;
    area2 += p0.x * p1.y - p1.x * p0.y;
    perim += Math.hypot(p1.x - p0.x, p1.y - p0.y);
  }
  const area = Math.abs(area2) * 0.5;
  return (perim - Math.sqrt(Math.max(0, perim * perim - 16 * area))) * 0.25;
}

function pointInPts(x: number, y: number, pts: readonly { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-18) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function boatObbOverlap(
  a: { east: number; north: number; psi: number; length: number; beam: number },
  b: { east: number; north: number; psi: number; length: number; beam: number },
): boolean {
  const dx = b.east - a.east;
  const dy = b.north - a.north;
  const afx = Math.sin(a.psi);
  const afy = Math.cos(a.psi);
  const arx = Math.cos(a.psi);
  const ary = -Math.sin(a.psi);
  const bfx = Math.sin(b.psi);
  const bfy = Math.cos(b.psi);
  const brx = Math.cos(b.psi);
  const bry = -Math.sin(b.psi);
  const axes: [number, number][] = [
    [afx, afy],
    [arx, ary],
    [bfx, bfy],
    [brx, bry],
  ];
  for (const [ax, ay] of axes) {
    const dist = Math.abs(dx * ax + dy * ay);
    const ra =
      a.length * 0.5 * Math.abs(afx * ax + afy * ay) +
      a.beam * 0.5 * Math.abs(arx * ax + ary * ay);
    const rb =
      b.length * 0.5 * Math.abs(bfx * ax + bfy * ay) +
      b.beam * 0.5 * Math.abs(brx * ax + bry * ay);
    if (dist >= ra + rb) return false;
  }
  return true;
}

const fleet = buildFleetFromConfig();
const DT = 1 / 60;

describe('recreational harbors: narrowed docks, moored boats, and weather-gated NPCs', () => {
  it('tags 2D-polygon timber docks as exactWidth and narrows estimated-width timber docks by ~25%', () => {
    const lakes: LakeId[] = ['stclair', 'erie', 'huron', 'michigan', 'ontario', 'superior'];
    const expectedExact: Record<string, number> = {
      stclair: 4,
      erie: 2,
      huron: 1,
      michigan: 3,
      ontario: 1,
      superior: 1,
    };

    for (const lake of lakes) {
      const data = loadPublicJson<ShorelineData>(`data/shorelines/${lake}.json`);
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const timbers = (data.structures ?? []).filter((s) => s.kind === 'timber');
      let exactCount = 0;
      const ratios: number[] = [];

      for (const dock of timbers) {
        const rawPts = dock.outer.map(([lat, lon]) => {
          const [e, n] = geo.toLocal({ lat, lon });
          return new THREE.Vector2(e, n);
        });
        if (rawPts.length >= 2 && rawPts[0]!.distanceTo(rawPts[rawPts.length - 1]!) < 1e-3) {
          rawPts.pop();
        }
        const resolved = resolveTimberDockContour(dock, geo);
        expect(resolved.length).toBe(rawPts.length);

        const rawW = stripWidth(rawPts);
        const resW = stripWidth(resolved);
        if (dock.exactWidth) {
          exactCount++;
          expect(resW / rawW).toBeCloseTo(1.0, 5);
        } else {
          const narrowed = narrowTimberDockContour(rawPts, 0.25);
          expect(narrowed.length).toBe(rawPts.length);
          expect(THREE.ShapeUtils.triangulateShape(narrowed, []).length).toBeGreaterThanOrEqual(
            narrowed.length - 2,
          );
          if (rawW > 0.5) {
            ratios.push(resW / rawW);
          }
        }
      }

      expect(exactCount, `${lake} exactWidth count`).toBe(expectedExact[lake]);
      const avgRatio = ratios.reduce((s, r) => s + r, 0) / Math.max(1, ratios.length);
      expect(avgRatio, `${lake} mean narrowed dock width ratio`).toBeGreaterThanOrEqual(0.72);
      expect(avgRatio, `${lake} mean narrowed dock width ratio`).toBeLessThanOrEqual(0.78);
    }

    for (const lake of ['stclair', 'erie'] as const) {
      const data = loadPublicJson<ShorelineData>(`data/shorelines/${lake}.json`);
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const group = buildShorelineGroup(data, geo);
      for (const name of ['shoreline-timber-deck', 'shoreline-timber-fascia', 'shoreline-timber-pilings']) {
        const mesh = group.getObjectByName(name) as THREE.Mesh | undefined;
        expect(mesh, `${lake} ${name}`).toBeDefined();
        const pos = mesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
        const norm = mesh!.geometry.getAttribute('normal') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i))).toBe(true);
          const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
          expect(nLen).toBeGreaterThanOrEqual(0.95);
          expect(nLen).toBeLessThanOrEqual(1.05);
        }
      }
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
          else m.material.dispose();
        }
      });
    }
  });

  it('builds all 8 recreational boat archetypes and vessel meshes with valid geometry and unit normals', () => {
    expect(RECREATIONAL_BOAT_ARCHETYPES.length).toBe(8);
    expect(RECREATIONAL_NPC_VESSELS.length).toBe(8);

    for (const id of RECREATIONAL_BOAT_ARCHETYPES) {
      const { accentGeo, trimGeo, underwaySailsGeo } = buildRecreationalBoatGeometries(id);
      const geos = [accentGeo, trimGeo, ...(underwaySailsGeo ? [underwaySailsGeo] : [])];
      if (id === 'rec-sloop' || id === 'rec-ketch') {
        expect(underwaySailsGeo, `${id} underway sails`).not.toBeNull();
      } else {
        expect(underwaySailsGeo, `${id} no sails`).toBeNull();
      }
      for (const g of geos) {
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const norm = g.getAttribute('normal') as THREE.BufferAttribute;
        expect(pos.count).toBeGreaterThan(24);
        expect(pos.count % 3).toBe(0);
        for (let i = 0; i < pos.count; i++) {
          expect(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i))).toBe(true);
          const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
          expect(nLen).toBeGreaterThanOrEqual(0.98);
          expect(nLen).toBeLessThanOrEqual(1.02);
        }
        g.dispose();
      }
    }

    for (const def of RECREATIONAL_NPC_VESSELS) {
      const info = buildVesselMesh(def);
      expect(info.defId).toBe(def.id);
      expect(info.navLights).toBeDefined();
      expect(info.searchlight).toBeNull();
      expect(info.whistlePuff).toBeNull();
      info.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
          else m.material.dispose();
        }
      });
    }
  });

  it('populates moored marina boats <= 80% full with zero overlaps and low draw calls across all recreational lakes', () => {
    const lakes: LakeId[] = ['stclair', 'erie', 'huron', 'michigan', 'ontario', 'superior'];

    for (const lake of lakes) {
      const data = loadPublicJson<ShorelineData>(`data/shorelines/${lake}.json`);
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const t0 = performance.now();
      const handle = buildMarinaBoatsGroup(data, geo);
      const elapsedMs = performance.now() - t0;

      expect(handle.stats.placedCount, `${lake} placed moored boats`).toBeGreaterThan(0);
      expect(handle.stats.fillRatio, `${lake} global fillRatio`).toBeLessThanOrEqual(MARINA_MAX_FILL_RATIO + 1e-9);
      expect(
        handle.stats.maxMultiSlipDockFill,
        `${lake} max multi-slip dock fill`,
      ).toBeLessThanOrEqual(MARINA_MAX_FILL_RATIO + 1e-9);

      let meshCount = 0;
      handle.group.traverse((o) => {
        if ((o as THREE.InstancedMesh).isInstancedMesh) meshCount++;
      });
      expect(meshCount).toBeLessThanOrEqual(16);

      if (lake === 'stclair') {
        expect(elapsedMs, 'stclair marina build ms').toBeLessThan(1000);
        const presentArchs = Object.values(handle.stats.archetypeCounts).filter((n) => n > 0).length;
        expect(presentArchs).toBeGreaterThanOrEqual(6);
      }

      // Check zero boat-to-boat overlap
      const placed = handle.placements;
      for (let i = 0; i < placed.length; i++) {
        const a = placed[i]!;
        for (let j = i + 1; j < placed.length; j++) {
          const b = placed[j]!;
          if (Math.hypot(a.east - b.east, a.north - b.north) > 18) continue;
          expect(boatObbOverlap(a, b), `${lake} boat overlap ${i}/${j}`).toBe(false);
        }
      }

      // Check zero moored boat center/bow/stern overlap inside islands, aprons, concrete piers, or narrowed timber docks
      const obstaclePolys: { pts: { x: number; y: number }[]; minX: number; maxX: number; minY: number; maxY: number }[] = [];
      const pushPts = (pts: { x: number; y: number }[]) => {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        obstaclePolys.push({ pts, minX, maxX, minY, maxY });
      };
      for (const poly of [...(data.islands ?? []), ...(data.coastalAprons ?? [])]) {
        pushPts(
          poly.outer.map(([lat, lon]) => {
            const [e, n] = geo.toLocal({ lat, lon });
            return { x: e, y: n };
          }),
        );
      }
      for (const s of data.structures ?? []) {
        if (s.kind === 'timber') {
          pushPts(resolveTimberDockContour(s, geo).map((v) => ({ x: v.x, y: v.y })));
        } else {
          pushPts(
            s.outer.map(([lat, lon]) => {
              const [e, n] = geo.toLocal({ lat, lon });
              return { x: e, y: n };
            }),
          );
        }
      }
      for (const b of placed) {
        const fx = Math.sin(b.psi);
        const fy = Math.cos(b.psi);
        const pts: [number, number][] = [
          [b.east, b.north],
          [b.east + fx * b.length * 0.48, b.north + fy * b.length * 0.48],
          [b.east - fx * b.length * 0.48, b.north - fy * b.length * 0.48],
        ];
        for (const [px, py] of pts) {
          for (const op of obstaclePolys) {
            if (px < op.minX || px > op.maxX || py < op.minY || py > op.maxY) continue;
            expect(pointInPts(px, py, op.pts), `${lake} boat clipped into obstacle`).toBe(false);
          }
        }
      }

      handle.dispose();
    }
  });

  it('weather-gates recreational NPCs across calm/moderate vs rough/gale/storm and welland', () => {
    const stSpawn = ports.spawns.find((s) => s.id === 'stclair-midlake')!;
    const stDf = loadLakeWindow('stclair', stSpawn.lat, stSpawn.lon);
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;

    // Calm: 6 recreational NPCs
    const w = new World('stclair', stDf, 'calm', 20261207);
    w.spawnVessel('player', fitz.vessel!, { lat: stSpawn.lat, lon: stSpawn.lon, headingDeg: stSpawn.headingDeg });
    w.spawnNpcFleet(fitz.choiceId, fleet);
    expect(w.npcManager.agentCount).toBe(fleet.filter((f) => f.tugBarge?.coupling !== 'hawser').length - 1);
    expect(w.npcManager.recreationalAgentCount).toBe(6);

    // Calm -> Moderate: 4 seaworthy recreational NPCs
    w.setWeather('moderate');
    expect(w.npcManager.recreationalAgentCount).toBe(4);
    for (const [id, v] of w.vessels) {
      if (isRecreationalNpcVesselId(id)) {
        expect(MODERATE_SEAWORTHY_REC_IDS.has(v.def.id)).toBe(true);
      }
    }

    // Moderate -> Rough / Gale / Storm: 0 recreational NPCs
    for (const roughId of ['rough', 'gale', 'storm'] as const) {
      w.setWeather(roughId);
      expect(w.npcManager.recreationalAgentCount, `stclair ${roughId}`).toBe(0);
      expect([...w.vessels.keys()].filter(isRecreationalNpcVesselId).length).toBe(0);
    }

    // Rough -> Calm: spawns back to 6
    w.setWeather('calm');
    expect(w.npcManager.recreationalAgentCount).toBe(6);

    // Fetch-capped Soo in rough/gale/storm still blocks recreational NPCs due to wind threshold
    const sooSpawn = ports.spawns.find((s) => s.id === 'soo-west-approach')!;
    const sooDf = loadLakeWindow('soo', sooSpawn.lat, sooSpawn.lon);
    const sooChannel = ports.channels?.find((c) => c.lake === 'soo');
    const wSoo = new World('soo', sooDf, 'rough', 20261207);
    wSoo.spawnVessel('player', fitz.vessel!, { lat: sooSpawn.lat, lon: sooSpawn.lon, headingDeg: sooSpawn.headingDeg });
    wSoo.spawnNpcFleet(fitz.choiceId, fleet, sooChannel?.waypoints);
    expect(wSoo.npcManager.recreationalAgentCount).toBe(0);

    // Welland always has 0 recreational NPCs even in calm
    const welSpawn = ports.spawns.find((s) => s.lake === 'welland')!;
    const welDf = loadLakeWindow('welland', welSpawn.lat, welSpawn.lon);
    const wWel = new World('welland', welDf, 'calm', 20261207);
    wWel.spawnVessel('player', fleet.find((f) => f.choiceId === 'tug-minnesota')!.vessel!, {
      lat: welSpawn.lat,
      lon: welSpawn.lon,
      headingDeg: welSpawn.headingDeg,
    });
    wWel.spawnNpcFleet('tug-minnesota', fleet);
    expect(wWel.npcManager.recreationalAgentCount).toBe(0);
  });

  it('keeps recreational NPCs stable, ungrounded, moving > 1.5 m/s, and clear of Soo Locks over 60 sim seconds', () => {
    const scenarios: { spawnId: string; weather: 'calm' | 'moderate'; checkSoo?: boolean }[] = [
      { spawnId: 'stclair-midlake', weather: 'calm' },
      { spawnId: 'stclair-midlake', weather: 'moderate' },
      { spawnId: 'soo-west-approach', weather: 'calm', checkSoo: true },
      { spawnId: 'erie-cleveland', weather: 'calm' },
    ];
    const fitz = fleet.find((f) => f.choiceId === 'edmund-fitzgerald')!;

    for (const sc of scenarios) {
      const spawn = ports.spawns.find((s) => s.id === sc.spawnId) ?? ports.spawns.find((s) => s.lake === 'erie')!;
      const channel = ports.channels?.find((c) => c.lake === spawn.lake);
      const df = loadLakeWindow(spawn.lake, spawn.lat, spawn.lon);
      const w = new World(spawn.lake, df, sc.weather, 20261207);
      w.spawnVessel('player', fitz.vessel!, { lat: spawn.lat, lon: spawn.lon, headingDeg: spawn.headingDeg });
      w.spawnNpcFleet(fitz.choiceId, fleet, channel?.waypoints);

      expect(w.npcManager.recreationalAgentCount).toBeGreaterThan(0);

      for (let i = 0; i < Math.round(60 / DT); i++) {
        w.step(DT);
      }

      for (const [id, v] of w.vessels) {
        if (!isRecreationalNpcVesselId(id)) continue;
        expect(Number.isFinite(v.state.east) && Number.isFinite(v.state.north)).toBe(true);
        expect(Number.isFinite(v.roll) && Number.isFinite(v.pitch)).toBe(true);
        expect(Math.abs(v.roll)).toBeLessThan(0.65);
        expect(Math.abs(v.pitch)).toBeLessThan(0.5);
        expect(v.damage.isGrounded, `${sc.spawnId}/${sc.weather} ${id} grounded`).toBe(false);
        expect(v.damage.isBroken, `${sc.spawnId}/${sc.weather} ${id} broken`).toBe(false);
        expect(v.damage.isSunk, `${sc.spawnId}/${sc.weather} ${id} sunk`).toBe(false);
        expect(Math.hypot(v.state.u, v.state.v), `${sc.spawnId}/${sc.weather} ${id} speed`).toBeGreaterThan(1.5);
        if (sc.checkSoo) {
          const [ls] = worldToLock(v.state.east, v.state.north);
          expect(Math.abs(ls)).toBeGreaterThan(900);
        }
      }
    }
  });
});
