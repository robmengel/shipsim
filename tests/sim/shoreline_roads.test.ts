import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildRoadChunkMesh,
  parseRoadChunk,
  ROAD_CHUNK_MAGIC,
  type RoadManifest,
} from '../../src/render/landmarks/ShorelineRoads';
import type { ShorelineData, ShorelinePolygon } from '../../src/render/terrain/ShorelineMesh';
import { DepthField, type BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { Geo, LAKE_ORIGINS, type LakeId } from '../../src/sim/world/Geo';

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

function loadRoadManifest(lake: 'stclair' | 'erie'): RoadManifest {
  return JSON.parse(
    readFileSync(new URL(`../../public/data/roads/${lake}/manifest.json`, import.meta.url), 'utf8'),
  ) as RoadManifest;
}

function loadRoadChunk(lake: 'stclair' | 'erie', key: string) {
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

  it('builds valid road manifests and meshes for stclair and erie corridors', () => {
    const stclair = loadRoadManifest('stclair');
    const erie = loadRoadManifest('erie');

    expect(stclair.totalRoads).toBeGreaterThanOrEqual(2_000);
    expect(erie.totalRoads).toBeGreaterThanOrEqual(500);
    expect(stclair.chunks.length).toBeGreaterThan(20);
    expect(erie.chunks.length).toBeGreaterThan(5);

    const findNearestChunk = (manifest: RoadManifest, lat: number, lon: number) => {
      let best = manifest.chunks[0]!;
      let bestD = Infinity;
      for (const c of manifest.chunks) {
        const d = Math.hypot(c.lat - lat, c.lon - lon);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      expect(bestD).toBeLessThan(0.03);
      return best;
    };

    const samples: Array<{ lake: 'stclair' | 'erie'; lat: number; lon: number }> = [
      { lake: 'stclair', lat: 42.33, lon: -83.045 },
      { lake: 'stclair', lat: 42.98, lon: -82.42 },
      { lake: 'erie', lat: 41.65, lon: -83.53 },
    ];

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    for (const s of samples) {
      const manifest = s.lake === 'stclair' ? stclair : erie;
      const meta = findNearestChunk(manifest, s.lat, s.lon);
      const parsed = loadRoadChunk(s.lake, meta.key);
      expect(parsed.count).toBe(meta.count);
      expect(parsed.roads.length).toBe(meta.count);

      const mesh = buildRoadChunkMesh(parsed, new Geo(LAKE_ORIGINS[s.lake]), mat);
      expect(mesh).not.toBeNull();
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
});
