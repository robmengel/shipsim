import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_CHUNK_MAGIC,
  BUILDING_FLAG_GLASS_FACADE,
  BUILDING_FLAG_PITCHED_ROOF,
  BUILDING_FLAG_ROOF_MECH,
  BUILDING_FLAG_SILO_TANK,
  buildBuildingChunkMesh,
  createBuildingMaterial,
  parseBuildingChunk,
  type BuildingManifest,
} from '../../packages/client/src/render/landmarks/ShorelineBuildings';
import { buildShorelineClip } from '../../packages/client/src/render/terrain/ShorelineClip';
import type { ShorelineData, ShorelinePolygon } from '../../packages/client/src/render/terrain/ShorelineMesh';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';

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

function loadBuildingManifest(lake: LakeId): BuildingManifest {
  return JSON.parse(
    readFileSync(new URL(`../../public/data/buildings/${lake}/manifest.json`, import.meta.url), 'utf8'),
  ) as BuildingManifest;
}

function loadBuildingChunk(lake: LakeId, key: string) {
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

  it('builds valid chunk manifests and meshes across all 7 Great Lakes harbors', () => {
    const lakeMinimums: Partial<Record<LakeId, { buildings: number; chunks: number }>> = {
      stclair: { buildings: 5_000, chunks: 20 },
      soo: { buildings: 5_000, chunks: 8 },
      erie: { buildings: 20_000, chunks: 40 },
      huron: { buildings: 10_000, chunks: 25 },
      michigan: { buildings: 20_000, chunks: 40 },
      superior: { buildings: 10_000, chunks: 25 },
      ontario: { buildings: 10_000, chunks: 15 },
    };

    const manifests = new Map<LakeId, BuildingManifest>();
    for (const [lake, min] of Object.entries(lakeMinimums) as [LakeId, { buildings: number; chunks: number }][]) {
      const m = loadBuildingManifest(lake);
      expect(m.totalBuildings, `${lake} totalBuildings`).toBeGreaterThanOrEqual(min.buildings);
      expect(m.chunks.length, `${lake} chunks`).toBeGreaterThanOrEqual(min.chunks);
      manifests.set(lake, m);
    }

    const findNearestChunk = (manifest: BuildingManifest, label: string, lat: number, lon: number) => {
      let best = manifest.chunks[0]!;
      let bestD = Infinity;
      for (const c of manifest.chunks) {
        const d = Math.hypot(c.lat - lat, c.lon - lon);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      expect(bestD, `nearest building chunk for ${label}`).toBeLessThan(0.035);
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
      const parsed = loadBuildingChunk(s.lake, meta.key);
      expect(parsed.count).toBe(meta.count);
      expect(parsed.buildings.length).toBe(meta.count);

      const mesh = buildBuildingChunkMesh(parsed, new Geo(LAKE_ORIGINS[s.lake]), mat);
      expect(mesh, `mesh for ${s.label}`).not.toBeNull();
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

  it('keeps sampled harbor buildings out of ENC/OSM waterMask and clear of Soo Locks', () => {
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
      { clip: ReturnType<typeof buildShorelineClip>; landPolys: ShorelinePolygon[]; manifest: BuildingManifest }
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
          manifest: loadBuildingManifest(h.lake),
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
      expect(nearChunks.length, `${h.label} chunks`).toBeGreaterThan(0);

      for (const { c } of nearChunks) {
        const parsed = loadBuildingChunk(h.lake, c.key);
        const [chunkE, chunkN] = geo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
        for (const b of parsed.buildings) {
          let sumE = 0;
          let sumN = 0;
          for (const [ve, vn] of b.verts) {
            sumE += ve;
            sumN += vn;
          }
          const bE = chunkE + sumE / b.verts.length;
          const bN = chunkN + sumN / b.verts.length;
          if (entry.clip!.isInWater(bE, bN)) {
            const ll = geo.toLatLon(bE, bN);
            expect(pointOnShorelinePolys(entry.landPolys, ll.lat, ll.lon), `${h.label} waterMask`).toBe(true);
          }
          if (h.lake === 'soo') {
            const [s, t] = worldToLock(bE, bN);
            const inLockFootprint = s >= -645 && s <= 645 && t >= -475 && t <= 220;
            expect(inLockFootprint, 'building inside Soo lock chamber footprint').toBe(false);
          }
        }
      }
    }
  });

  it('builds pitched roofs, silos, parapets/penthouses, and facade attributes from packed style flags', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const mat = createBuildingMaterial();

    const makeSquare = (cx: number, cz: number, hw: number, hd: number): [number, number][] => [
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx + hw, cz + hd],
      [cx - hw, cz + hd],
    ];

    const pitchedBuf = encodeSyntheticChunk(42.33, -83.04, [
      {
        baseY: 2.6,
        height: 7.0,
        style: 0 | BUILDING_FLAG_PITCHED_ROOF,
        verts: makeSquare(0, 0, 5, 4),
      },
    ]);
    const pitchedMesh = buildBuildingChunkMesh(parseBuildingChunk(pitchedBuf), geo, mat)!;
    expect(pitchedMesh).not.toBeNull();
    for (const attrName of ['position', 'normal', 'color', 'aWallUV', 'aWallStyle'] as const) {
      const attr = pitchedMesh.geometry.getAttribute(attrName) as THREE.BufferAttribute;
      expect(attr, attrName).toBeDefined();
      for (let i = 0; i < attr.array.length; i++) {
        expect(Number.isFinite(attr.array[i])).toBe(true);
      }
    }
    pitchedMesh.updateMatrixWorld(true);
    const pitchedBox = new THREE.Box3().setFromObject(pitchedMesh);
    expect(pitchedBox.max.y).toBeGreaterThan(2.6 + 7.0 + 1.0);
    pitchedMesh.geometry.dispose();

    const mechBuf = encodeSyntheticChunk(42.33, -83.04, [
      {
        baseY: 2.6,
        height: 45.0,
        style: 12 | BUILDING_FLAG_GLASS_FACADE | BUILDING_FLAG_ROOF_MECH,
        verts: makeSquare(0, 0, 18, 14),
      },
      // L-shaped footprint whose centroid sits outside its own interior; should still build safely
      {
        baseY: 2.6,
        height: 22.0,
        style: 8 | BUILDING_FLAG_ROOF_MECH,
        verts: [
          [40, 0],
          [70, 0],
          [70, 10],
          [50, 10],
          [50, 30],
          [40, 30],
        ],
      },
    ]);
    const mechMesh = buildBuildingChunkMesh(parseBuildingChunk(mechBuf), geo, mat)!;
    expect(mechMesh).not.toBeNull();
    mechMesh.updateMatrixWorld(true);
    const mechBox = new THREE.Box3().setFromObject(mechMesh);
    expect(mechBox.max.y).toBeGreaterThan(2.6 + 45.0);
    mechMesh.geometry.dispose();

    const siloBuf = encodeSyntheticChunk(42.33, -83.04, [
      {
        baseY: 2.6,
        height: 22.0,
        style: 4 | BUILDING_FLAG_SILO_TANK,
        verts: makeSquare(0, 0, 6, 6),
      },
      {
        baseY: 2.6,
        height: 26.0,
        style: 5 | BUILDING_FLAG_SILO_TANK,
        verts: makeSquare(40, 0, 22, 6),
      },
    ]);
    const siloMesh = buildBuildingChunkMesh(parseBuildingChunk(siloBuf), geo, mat)!;
    expect(siloMesh).not.toBeNull();
    expect(siloMesh.geometry.index!.count).toBeGreaterThan(48 * 3);
    siloMesh.geometry.dispose();
    mat.dispose();

    let pitchedSeen = 0;
    let glassSeen = 0;
    let mechSeen = 0;
    const checks: Array<{ lake: LakeId; lat: number; lon: number }> = [
      { lake: 'stclair', lat: 42.33, lon: -83.045 },
      { lake: 'michigan', lat: 41.885, lon: -87.62 },
      { lake: 'superior', lat: 46.78, lon: -92.1 },
    ];
    for (const c of checks) {
      const m = loadBuildingManifest(c.lake);
      const nearest = m.chunks.reduce((best, cur) =>
        Math.hypot(cur.lat - c.lat, cur.lon - c.lon) < Math.hypot(best.lat - c.lat, best.lon - c.lon) ? cur : best,
      );
      const parsed = loadBuildingChunk(c.lake, nearest.key);
      for (const b of parsed.buildings) {
        if (b.style & BUILDING_FLAG_PITCHED_ROOF) pitchedSeen++;
        if (b.style & BUILDING_FLAG_GLASS_FACADE) glassSeen++;
        if (b.style & BUILDING_FLAG_ROOF_MECH) mechSeen++;
      }
    }
    expect(pitchedSeen).toBeGreaterThan(0);
    expect(glassSeen).toBeGreaterThan(0);
    expect(mechSeen).toBeGreaterThan(0);
  });
});
