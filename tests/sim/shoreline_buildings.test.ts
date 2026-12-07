import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_CHUNK_MAGIC,
  buildBuildingChunkMesh,
  parseBuildingChunk,
  type BuildingManifest,
} from '../../src/render/landmarks/ShorelineBuildings';
import type { ShorelineData, ShorelinePolygon } from '../../src/render/terrain/ShorelineMesh';
import { DepthField, type BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { Geo, LAKE_ORIGINS, type LakeId } from '../../src/sim/world/Geo';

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

function encodeSyntheticChunk(
  centerLat: number,
  centerLon: number,
  buildings: Array<{
    baseY: number;
    height: number;
    style: number;
    verts: [number, number][];
  }>,
): ArrayBuffer {
  let byteLen = 16;
  for (const b of buildings) {
    byteLen += 6 + b.verts.length * 4;
  }
  const ab = new ArrayBuffer(byteLen);
  const view = new DataView(ab);
  view.setUint32(0, BUILDING_CHUNK_MAGIC, true);
  view.setUint32(4, buildings.length, true);
  view.setFloat32(8, centerLat, true);
  view.setFloat32(12, centerLon, true);

  let off = 16;
  for (const b of buildings) {
    view.setInt16(off, Math.round(b.baseY * 10), true);
    view.setUint16(off + 2, Math.round(b.height * 10), true);
    view.setUint8(off + 4, b.style);
    view.setUint8(off + 5, b.verts.length);
    off += 6;
    for (const [e, n] of b.verts) {
      view.setInt16(off, Math.round(e * 10), true);
      view.setInt16(off + 2, Math.round(n * 10), true);
      off += 4;
    }
  }
  return ab;
}

function loadBuildingManifest(lake: 'stclair' | 'erie'): BuildingManifest {
  return JSON.parse(
    readFileSync(new URL(`../../public/data/buildings/${lake}/manifest.json`, import.meta.url), 'utf8'),
  ) as BuildingManifest;
}

function loadBuildingChunk(lake: 'stclair' | 'erie', key: string) {
  const buf = readFileSync(new URL(`../../public/data/buildings/${lake}/c_${key}.bin`, import.meta.url));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return parseBuildingChunk(ab);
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

describe('Overture shoreline buildings pipeline & renderer', () => {
  it('round-trips synthetic binary chunks into valid merged Three.js meshes', () => {
    const ab = encodeSyntheticChunk(42.33, -83.04, [
      {
        baseY: 2.6,
        height: 18.4,
        style: 10,
        verts: [
          [-10, -10],
          [10, -10],
          [10, 10],
          [-10, 10],
        ],
      },
      {
        baseY: 3.1,
        height: 6.2,
        style: 1,
        verts: [
          [20, -5],
          [32, -5],
          [26, 7],
        ],
      },
    ]);

    const parsed = parseBuildingChunk(ab);
    expect(parsed.count).toBe(2);
    expect(parsed.buildings).toHaveLength(2);
    expect(parsed.buildings[0]!.baseY).toBeCloseTo(2.6, 1);
    expect(parsed.buildings[0]!.height).toBeCloseTo(18.4, 1);

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    const mesh = buildBuildingChunkMesh(parsed, geo, mat);
    expect(mesh).not.toBeNull();
    expect(mesh!.isMesh).toBe(true);

    const pos = mesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
    const norm = mesh!.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const color = mesh!.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(0);
    expect(norm.count).toBe(pos.count);
    expect(color.count).toBe(pos.count);
    for (let i = 0; i < pos.array.length; i++) {
      expect(Number.isFinite(pos.array[i])).toBe(true);
    }
    expect(mesh!.geometry.index).not.toBeNull();
    expect(mesh!.geometry.index!.count).toBeGreaterThan(0);

    mesh!.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh!);
    expect(box.min.y).toBeLessThan(2.6);
    expect(box.max.y).toBeCloseTo(2.6 + 18.4, 1);

    mesh!.geometry.dispose();
    mat.dispose();
  });

  it('builds valid chunk manifests and meshes for stclair and erie harbors', () => {
    const stclair = loadBuildingManifest('stclair');
    const erie = loadBuildingManifest('erie');

    expect(stclair.totalBuildings).toBeGreaterThanOrEqual(5_000);
    expect(erie.totalBuildings).toBeGreaterThanOrEqual(1_000);
    expect(stclair.chunks.length).toBeGreaterThan(20);
    expect(erie.chunks.length).toBeGreaterThan(5);

    const findNearestChunk = (manifest: BuildingManifest, lat: number, lon: number) => {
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

    const samples: Array<{ lake: 'stclair' | 'erie'; label: string; lat: number; lon: number }> = [
      { lake: 'stclair', label: 'Downtown Detroit', lat: 42.33, lon: -83.045 },
      { lake: 'stclair', label: 'Port Huron', lat: 42.98, lon: -82.42 },
      { lake: 'erie', label: 'Downtown Toledo', lat: 41.65, lon: -83.53 },
    ];

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true });
    for (const s of samples) {
      const manifest = s.lake === 'stclair' ? stclair : erie;
      const meta = findNearestChunk(manifest, s.lat, s.lon);
      const parsed = loadBuildingChunk(s.lake, meta.key);
      expect(parsed.count).toBe(meta.count);
      expect(parsed.buildings.length).toBe(meta.count);

      const mesh = buildBuildingChunkMesh(parsed, new Geo(LAKE_ORIGINS[s.lake]), mat);
      expect(mesh).not.toBeNull();
      expect(mesh!.geometry.index!.count).toBeGreaterThan(0);
      mesh!.geometry.dispose();
    }
    mat.dispose();
  });

  it('excludes handcrafted Detroit landmarks and avoids deep river channels', () => {
    const stclair = loadBuildingManifest('stclair');
    const erie = loadBuildingManifest('erie');

    const stGeo = new Geo(LAKE_ORIGINS.stclair);
    const [rcE, rcN] = stGeo.toLocal({ lat: 42.32895, lon: -83.03985 });
    const [chE, chN] = stGeo.toLocal({ lat: 42.3263, lon: -83.0479 });

    const detroitDf = loadBathyWindow('stclair', 42.33, -83.045, 0.08);
    const downtownChunks = stclair.chunks.filter((c) => {
      const [ce, cn] = stGeo.toLocal({ lat: c.lat, lon: c.lon });
      return Math.hypot(ce - rcE, cn - rcN) < 4_500;
    });
    expect(downtownChunks.length).toBeGreaterThan(0);

    for (const meta of downtownChunks) {
      const parsed = loadBuildingChunk('stclair', meta.key);
      const [chunkE, chunkN] = stGeo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const b of parsed.buildings) {
        let sumE = 0;
        let sumN = 0;
        for (const [ve, vn] of b.verts) {
          sumE += ve;
          sumN += vn;
        }
        const bE = chunkE + sumE / b.verts.length;
        const bN = chunkN + sumN / b.verts.length;

        expect(Math.hypot(bE - rcE, bN - rcN)).toBeGreaterThan(140);
        expect(Math.hypot(bE - chE, bN - chN)).toBeGreaterThan(110);

        const ll = stGeo.toLatLon(bE, bN);
        const depth = detroitDf.sampleDepth(ll.lat, ll.lon);
        expect(depth === null || depth <= 1.5).toBe(true);
      }
    }

    const erieGeo = new Geo(LAKE_ORIGINS.erie);
    const toledoDf = loadBathyWindow('erie', 41.655, -83.52, 0.08);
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
      const parsed = loadBuildingChunk('erie', meta.key);
      const [chunkE, chunkN] = erieGeo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const b of parsed.buildings) {
        let sumE = 0;
        let sumN = 0;
        for (const [ve, vn] of b.verts) {
          sumE += ve;
          sumN += vn;
        }
        const bE = chunkE + sumE / b.verts.length;
        const bN = chunkN + sumN / b.verts.length;
        const ll = erieGeo.toLatLon(bE, bN);
        const depth = toledoDf.sampleDepth(ll.lat, ll.lon);
        const onShoreDeck = pointOnShorelinePolys(erieLandPolys, ll.lat, ll.lon);
        expect(depth === null || depth <= 1.5 || onShoreDeck).toBe(true);
      }
    }
  });
});
