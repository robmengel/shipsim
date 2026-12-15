import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildRoadChunkMesh,
  parseRoadChunk,
  ROAD_CHUNK_MAGIC,
  ROAD_FLAG_ELEVATED_DECK,
  type RoadManifest,
} from '../../packages/client/src/render/landmarks/ShorelineRoads';
import { buildShorelineClip } from '../../packages/client/src/render/terrain/ShorelineClip';
import type { ShorelineData, ShorelinePolygon } from '../../packages/client/src/render/terrain/ShorelineMesh';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';

function encodeSyntheticRoadChunk(
  centerLat: number,
  centerLon: number,
  roads: Array<{
    tier: number;
    verts: [number, number, number][];
  }>,
): ArrayBuffer {
  let byteLen = 16;
  for (const r of roads) {
    byteLen += 2 + r.verts.length * 6;
  }
  const ab = new ArrayBuffer(byteLen);
  const view = new DataView(ab);
  view.setUint32(0, ROAD_CHUNK_MAGIC, true);
  view.setUint32(4, roads.length, true);
  view.setFloat32(8, centerLat, true);
  view.setFloat32(12, centerLon, true);

  let off = 16;
  for (const r of roads) {
    view.setUint8(off, r.tier);
    view.setUint8(off + 1, r.verts.length);
    off += 2;
    for (const [e, n, y] of r.verts) {
      view.setInt16(off, Math.round(e * 10), true);
      view.setInt16(off + 2, Math.round(n * 10), true);
      view.setInt16(off + 4, Math.round(y * 10), true);
      off += 6;
    }
  }
  return ab;
}

function pointInRing(lon: number, lat: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]!;
    const [yj, xj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointOnShorelinePolys(polys: readonly ShorelinePolygon[], lat: number, lon: number): boolean {
  for (const poly of polys) {
    if (!pointInRing(lon, lat, poly.outer)) continue;
    let inHole = false;
    for (const hole of poly.holes ?? []) {
      if (pointInRing(lon, lat, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

function loadRoadManifest(lake: LakeId): RoadManifest {
  return JSON.parse(
    readFileSync(new URL(`../../public/data/roads/${lake}/manifest.json`, import.meta.url), 'utf8'),
  ) as RoadManifest;
}

function loadRoadChunk(lake: LakeId, key: string) {
  const buf = readFileSync(new URL(`../../public/data/roads/${lake}/r_${key}.bin`, import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseRoadChunk(ab);
}

function loadBathyWindow(lake: LakeId, lat: number, lon: number, radiusDeg = 0.08): DepthField {
  const dir = new URL(`../../public/data/bathymetry/${lake}/`, import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  const lonRadius = radiusDeg / Math.max(Math.cos((lat * Math.PI) / 180), 0.3);
  const rMin = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat + radiusDeg)) / manifest.dLat)));
  const rMax = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat - radiusDeg)) / manifest.dLat)));
  const cMin = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon - lonRadius - manifest.ulLon) / manifest.dLon)));
  const cMax = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon + lonRadius - manifest.ulLon) / manifest.dLon)));
  const tr0 = Math.floor(rMin / manifest.tileSize);
  const tr1 = Math.floor(rMax / manifest.tileSize);
  const tc0 = Math.floor(cMin / manifest.tileSize);
  const tc1 = Math.floor(cMax / manifest.tileSize);
  for (let tr = tr0; tr <= tr1; tr++) {
    for (let tc = tc0; tc <= tc1; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      df.setTile(tr, tc, new Int16Array(ab));
    }
  }
  return df;
}

describe('Overture shoreline roads pipeline & renderer', () => {
  it('round-trips synthetic binary road chunks with proper +Y normals and tier layering', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });

    const abBoth = encodeSyntheticRoadChunk(42.33, -83.04, [
      {
        tier: 0,
        verts: [
          [-20, 0, 3.0],
          [0, 0, 3.0],
          [20, 10, 3.0],
        ],
      },
      {
        tier: 4,
        verts: [
          [-15, 20, 3.0],
          [15, 20, 3.0],
        ],
      },
    ]);

    const parsed = parseRoadChunk(abBoth);
    expect(parsed.count).toBe(2);
    expect(parsed.roads).toHaveLength(2);
    expect(parsed.roads[0]!.tier).toBe(0);
    expect(parsed.roads[1]!.tier).toBe(4);

    const mesh = buildRoadChunkMesh(parsed, geo, mat);
    expect(mesh).not.toBeNull();
    expect(mesh!.isMesh).toBe(true);

    const pos = mesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
    const norm = mesh!.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const col = mesh!.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(0);
    expect(norm.count).toBe(pos.count);
    expect(col.count).toBe(pos.count);
    for (let i = 0; i < pos.array.length; i++) {
      expect(Number.isFinite(pos.array[i])).toBe(true);
    }
    for (let i = 0; i < norm.count; i++) {
      expect(norm.getX(i)).toBe(0);
      expect(norm.getY(i)).toBe(1);
      expect(norm.getZ(i)).toBe(0);
    }

    // Check tier 0 (with stripe) sits higher than tier 4 at same baseY
    const abT0 = encodeSyntheticRoadChunk(42.33, -83.04, [{ tier: 0, verts: [[-10, 0, 3.0], [10, 0, 3.0]] }]);
    const abT4 = encodeSyntheticRoadChunk(42.33, -83.04, [{ tier: 4, verts: [[-10, 0, 3.0], [10, 0, 3.0]] }]);
    const mT0 = buildRoadChunkMesh(parseRoadChunk(abT0), geo, mat)!;
    const mT4 = buildRoadChunkMesh(parseRoadChunk(abT4), geo, mat)!;
    const bT0 = new THREE.Box3().setFromObject(mT0);
    const bT4 = new THREE.Box3().setFromObject(mT4);
    expect(bT0.max.y).toBeGreaterThan(bT4.max.y);

    mesh!.geometry.dispose();
    mT0.geometry.dispose();
    mT4.geometry.dispose();
    mat.dispose();
  });

  it('builds valid road manifests and meshes across all 7 Great Lakes harbors', () => {
    const lakeMinimums: Partial<Record<LakeId, { roads: number; chunks: number }>> = {
      stclair: { roads: 2_000, chunks: 20 },
      soo: { roads: 500, chunks: 8 },
      erie: { roads: 2_000, chunks: 30 },
      huron: { roads: 500, chunks: 15 },
      michigan: { roads: 2_000, chunks: 30 },
      superior: { roads: 500, chunks: 15 },
      ontario: { roads: 500, chunks: 15 },
    };

    const manifests = new Map<LakeId, RoadManifest>();
    for (const [lake, min] of Object.entries(lakeMinimums) as [LakeId, { roads: number; chunks: number }][]) {
      const m = loadRoadManifest(lake);
      expect(m.totalRoads, `${lake} totalRoads`).toBeGreaterThanOrEqual(min.roads);
      expect(m.chunks.length, `${lake} chunks`).toBeGreaterThanOrEqual(min.chunks);
      manifests.set(lake, m);
    }

    const findNearestChunk = (manifest: RoadManifest, label: string, lat: number, lon: number) => {
      let best = manifest.chunks[0]!;
      let bestD = Infinity;
      for (const c of manifest.chunks) {
        const d = Math.hypot(c.lat - lat, c.lon - lon);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      expect(bestD, `nearest road chunk for ${label}`).toBeLessThan(0.035);
      return best;
    };

    const samples: Array<{ lake: LakeId; label: string; lat: number; lon: number }> = [
      { lake: 'stclair', label: 'Downtown Detroit', lat: 42.33, lon: -83.045 },
      { lake: 'stclair', label: 'Port Huron', lat: 42.98, lon: -82.42 },
      { lake: 'soo', label: 'Sault Ste. Marie', lat: 46.5, lon: -84.35 },
      { lake: 'erie', label: 'Downtown Toledo', lat: 41.65, lon: -83.53 },
      { lake: 'erie', label: 'Cleveland', lat: 41.505, lon: -81.695 },
      { lake: 'erie', label: 'Buffalo', lat: 42.88, lon: -78.88 },
      { lake: 'huron', label: 'Mackinac Island', lat: 45.85, lon: -84.62 },
      { lake: 'huron', label: 'Mackinaw City', lat: 45.78, lon: -84.728 },
      { lake: 'huron', label: 'St. Ignace', lat: 45.868, lon: -84.725 },
      { lake: 'huron', label: 'Port Huron (Huron)', lat: 42.99, lon: -82.425 },
      { lake: 'michigan', label: 'Chicago Loop', lat: 41.885, lon: -87.62 },
      { lake: 'michigan', label: 'Chicago Calumet', lat: 41.73, lon: -87.54 },
      { lake: 'michigan', label: 'Milwaukee', lat: 43.035, lon: -87.905 },
      { lake: 'michigan', label: 'St. Ignace (Michigan)', lat: 45.868, lon: -84.725 },
      { lake: 'superior', label: 'Duluth', lat: 46.78, lon: -92.1 },
      { lake: 'superior', label: 'Two Harbors', lat: 47.02, lon: -91.67 },
      { lake: 'superior', label: 'Marquette', lat: 46.55, lon: -87.39 },
      { lake: 'superior', label: 'Thunder Bay', lat: 48.42, lon: -89.22 },
      { lake: 'ontario', label: 'Toronto', lat: 43.64, lon: -79.38 },
      { lake: 'ontario', label: 'Welland / Port Weller', lat: 43.22, lon: -79.22 },
      { lake: 'ontario', label: 'Kingston', lat: 44.23, lon: -76.485 },
    ];

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    for (const s of samples) {
      const manifest = manifests.get(s.lake)!;
      const meta = findNearestChunk(manifest, s.label, s.lat, s.lon);
      const parsed = loadRoadChunk(s.lake, meta.key);
      expect(parsed.count).toBe(meta.count);
      expect(parsed.roads.length).toBe(meta.count);

      const mesh = buildRoadChunkMesh(parsed, new Geo(LAKE_ORIGINS[s.lake]), mat);
      expect(mesh, `road mesh for ${s.label}`).not.toBeNull();
      expect(mesh!.geometry.index!.count).toBeGreaterThan(0);
      mesh!.geometry.dispose();
    }
    mat.dispose();
  });

  it('excludes Detroit landmarks and keeps road vertices out of deep open channels', () => {
    const stclair = loadRoadManifest('stclair');
    const erie = loadRoadManifest('erie');

    const stGeo = new Geo(LAKE_ORIGINS.stclair);
    const [rcE, rcN] = stGeo.toLocal({ lat: 42.32895, lon: -83.03985 });
    const [chE, chN] = stGeo.toLocal({ lat: 42.3263, lon: -83.0479 });

    const stDf = loadBathyWindow('stclair', 42.33, -83.045, 0.08);
    const stShore = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/stclair.json', import.meta.url), 'utf8'),
    ) as ShorelineData;
    const stLandPolys: ShorelinePolygon[] = [
      ...(stShore.islands ?? []),
      ...(stShore.coastalAprons ?? []),
      ...(stShore.structures ?? []),
    ];

    const downtownChunks = stclair.chunks.filter((c) => {
      const [ce, cn] = stGeo.toLocal({ lat: c.lat, lon: c.lon });
      return Math.hypot(ce - rcE, cn - rcN) < 4_500;
    });
    expect(downtownChunks.length).toBeGreaterThan(0);

    for (const meta of downtownChunks) {
      const parsed = loadRoadChunk('stclair', meta.key);
      const [chunkE, chunkN] = stGeo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const r of parsed.roads) {
        for (const [ve, vn] of r.verts) {
          const rE = chunkE + ve;
          const rN = chunkN + vn;
          expect(Math.hypot(rE - rcE, rN - rcN)).toBeGreaterThan(140);
          expect(Math.hypot(rE - chE, rN - chN)).toBeGreaterThan(110);

          const ll = stGeo.toLatLon(rE, rN);
          const depth = stDf.sampleDepth(ll.lat, ll.lon);
          const onShore = pointOnShorelinePolys(stLandPolys, ll.lat, ll.lon);
          expect(depth === null || depth <= 1.5 || onShore).toBe(true);
        }
      }
    }

    const erieGeo = new Geo(LAKE_ORIGINS.erie);
    const erieDf = loadBathyWindow('erie', 41.655, -83.52, 0.08);
    const erieShore = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/erie.json', import.meta.url), 'utf8'),
    ) as ShorelineData;
    const erieLandPolys: ShorelinePolygon[] = [
      ...(erieShore.islands ?? []),
      ...(erieShore.coastalAprons ?? []),
      ...(erieShore.structures ?? []),
    ];
    const [tolE, tolN] = erieGeo.toLocal({ lat: 41.655, lon: -83.52 });
    const toledoChunks = erie.chunks.filter((c) => {
      const [ce, cn] = erieGeo.toLocal({ lat: c.lat, lon: c.lon });
      return Math.hypot(ce - tolE, cn - tolN) < 4_500;
    });
    expect(toledoChunks.length).toBeGreaterThan(0);

    for (const meta of toledoChunks) {
      const parsed = loadRoadChunk('erie', meta.key);
      const [chunkE, chunkN] = erieGeo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const r of parsed.roads) {
        for (const [ve, vn] of r.verts) {
          const rE = chunkE + ve;
          const rN = chunkN + vn;
          const ll = erieGeo.toLatLon(rE, rN);
          const depth = erieDf.sampleDepth(ll.lat, ll.lon);
          const onShore = pointOnShorelinePolys(erieLandPolys, ll.lat, ll.lon);
          expect(depth === null || depth <= 1.5 || onShore).toBe(true);
        }
      }
    }
  });

  it('keeps sampled harbor roads out of ENC/OSM waterMask and clear of Soo Locks', () => {
    const harbors: Array<{ lake: LakeId; label: string; lat: number; lon: number }> = [
      { lake: 'michigan', label: 'Chicago Loop', lat: 41.885, lon: -87.62 },
      { lake: 'superior', label: 'Duluth', lat: 46.78, lon: -92.1 },
      { lake: 'ontario', label: 'Toronto', lat: 43.64, lon: -79.38 },
      { lake: 'erie', label: 'Cleveland', lat: 41.505, lon: -81.695 },
      { lake: 'erie', label: 'Buffalo', lat: 42.88, lon: -78.88 },
      { lake: 'michigan', label: 'Milwaukee', lat: 43.035, lon: -87.905 },
      { lake: 'huron', label: 'Mackinac Island', lat: 45.85, lon: -84.62 },
      { lake: 'huron', label: 'Mackinaw City', lat: 45.78, lon: -84.728 },
      { lake: 'huron', label: 'St. Ignace', lat: 45.868, lon: -84.725 },
      { lake: 'soo', label: 'Soo Locks', lat: 46.5026, lon: -84.349 },
    ];

    const shoreCache = new Map<
      LakeId,
      { clip: ReturnType<typeof buildShorelineClip>; landPolys: ShorelinePolygon[]; manifest: RoadManifest }
    >();

    for (const h of harbors) {
      const geo = new Geo(LAKE_ORIGINS[h.lake]);
      let entry = shoreCache.get(h.lake);
      if (!entry) {
        const rawShore = JSON.parse(
          readFileSync(new URL(`../../public/data/shorelines/${h.lake}.json`, import.meta.url), 'utf8'),
        ) as ShorelineData;
        entry = {
          clip: buildShorelineClip(rawShore, geo),
          landPolys: [
            ...(rawShore.islands ?? []),
            ...(rawShore.coastalAprons ?? []),
            ...(rawShore.structures ?? []),
          ],
          manifest: loadRoadManifest(h.lake),
        };
        shoreCache.set(h.lake, entry);
      }
      expect(entry.clip).not.toBeNull();

      const [tE, tN] = geo.toLocal({ lat: h.lat, lon: h.lon });
      const nearChunks = entry.manifest.chunks
        .map((c) => {
          const [ce, cn] = geo.toLocal({ lat: c.lat, lon: c.lon });
          return { c, dist: Math.hypot(ce - tE, cn - tN) };
        })
        .filter((x) => x.dist < 3_500)
        .sort((a, b) => a.dist - b.dist);
      expect(nearChunks.length, `${h.label} road chunks`).toBeGreaterThan(0);

      for (const { c } of nearChunks) {
        const parsed = loadRoadChunk(h.lake, c.key);
        const [chunkE, chunkN] = geo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
        for (const r of parsed.roads) {
          for (const [ve, vn] of r.verts) {
            const rE = chunkE + ve;
            const rN = chunkN + vn;
            if (entry.clip!.isInWater(rE, rN) && (r.tier & ROAD_FLAG_ELEVATED_DECK) === 0) {
              const ll = geo.toLatLon(rE, rN);
              expect(pointOnShorelinePolys(entry.landPolys, ll.lat, ll.lon), `${h.label} waterMask`).toBe(true);
            }
            if (h.lake === 'soo') {
              const [s, t] = worldToLock(rE, rN);
              const inLockFootprint = s >= -645 && s <= 645 && t >= -475 && t <= 220;
              expect(inLockFootprint, 'road vertex inside Soo lock chamber footprint').toBe(false);
            }
          }
        }
      }
    }
  });

  it('renders elevated bridge decks at baked height with fascia skirts and a soffit', () => {
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    const deckY = 6.7;
    const ab = encodeSyntheticRoadChunk(41.888, -87.63, [
      { tier: 2 | ROAD_FLAG_ELEVATED_DECK, verts: [[0, -40, deckY], [0, 0, deckY], [0, 40, deckY]] },
    ]);
    const parsed = parseRoadChunk(ab);
    expect(parsed.roads[0]!.tier & 0x1f).toBe(2);
    const mesh = buildRoadChunkMesh(parsed, geo, mat)!;
    const box = new THREE.Box3().setFromObject(mesh);
    expect(box.max.y).toBeGreaterThan(deckY);
    expect(box.max.y).toBeLessThan(deckY + 0.5);
    expect(box.min.y).toBeCloseTo(deckY + 0.19 - 1.0, 1);
    const norm = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    let up = 0;
    let down = 0;
    let side = 0;
    for (let i = 0; i < norm.count; i++) {
      if (norm.getY(i) > 0.9) up++;
      else if (norm.getY(i) < -0.9) down++;
      else if (Math.abs(norm.getX(i)) > 0.9) side++;
    }
    expect(up).toBeGreaterThan(0);
    expect(down).toBeGreaterThan(0);
    expect(side).toBeGreaterThan(0);
    mesh.geometry.dispose();
    mat.dispose();
  });

  it('keeps Chicago River bridges continuous across the water at realistic clearances', () => {
    const manifest = loadRoadManifest('michigan');
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const shore = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/michigan.json', import.meta.url), 'utf8'),
    ) as ShorelineData;
    const clip = buildShorelineClip(shore, geo)!;
    const decks: Array<{ lon: number; maxY: number; overWaterMinY: number }> = [];
    for (const c of manifest.chunks) {
      if (Math.abs(c.lat - 41.888) > 0.03 || Math.abs(c.lon + 87.63) > 0.04) continue;
      const parsed = loadRoadChunk('michigan', c.key);
      const [chunkE, chunkN] = geo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const r of parsed.roads) {
        if ((r.tier & ROAD_FLAG_ELEVATED_DECK) === 0) continue;
        let maxY = -Infinity;
        let overWaterMinY = Infinity;
        for (const [ve, vn, vy] of r.verts) {
          maxY = Math.max(maxY, vy);
          if (clip.isInWater(chunkE + ve, chunkN + vn)) overWaterMinY = Math.min(overWaterMinY, vy);
        }
        const mid = r.verts[r.verts.length >> 1]!;
        decks.push({ lon: geo.toLatLon(chunkE + mid[0], chunkN + mid[1]).lon, maxY, overWaterMinY });
      }
    }
    // Lake Shore Dr through Orleans + branch crossings, each direction often a separate run.
    expect(decks.length).toBeGreaterThanOrEqual(15);
    for (const d of decks) {
      if (Number.isFinite(d.overWaterMinY)) expect(d.overWaterMinY).toBeGreaterThan(4.5);
    }
    const lsd = decks.filter((d) => d.lon > -87.619);
    expect(lsd.length).toBeGreaterThan(0);
    expect(Math.max(...lsd.map((d) => d.maxY))).toBeGreaterThan(13.5);
  });

  it('flattens downtown Chicago rooftop-DSM hills to realistic street grade', () => {
    const df = loadBathyWindow('michigan', 41.888, -87.626, 0.03);
    let landSamples = 0;
    for (let lat = 41.885; lat <= 41.891; lat += 0.0002) {
      for (let lon = -87.639; lon <= -87.612; lon += 0.0002) {
        const z = df.sampleElevation(lat, lon);
        if (z === null || z < 0) continue;
        landSamples++;
        expect(z, `terrain at ${lat.toFixed(4)},${lon.toFixed(4)}`).toBeLessThan(8.5);
      }
    }
    expect(landSamples).toBeGreaterThan(100);
  });
});
