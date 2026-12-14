import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildRoadChunkMesh,
  parseRoadChunk,
  ROAD_CHUNK_MAGIC,
} from '../../packages/client/src/render/landmarks/ShorelineRoads';
import {
  buildSurfaceChunkMesh,
  createSurfaceMaterial,
  createTreeMaterial,
  parseSurfaceChunk,
  SURFACE_CHUNK_MAGIC,
  type SurfaceManifest,
} from '../../packages/client/src/render/landmarks/ShorelineSurfaces';
import { buildShorelineClip, buildShorelineDeckMask } from '../../packages/client/src/render/terrain/ShorelineClip';
import { DECK_TOP_M, type ShorelineData, type ShorelinePolygon } from '../../packages/client/src/render/terrain/ShorelineMesh';
import { buildTerrainMeshWithDraper } from '../../packages/client/src/render/terrain/Terrain';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { WATER_LEVEL_BY_ID } from '@shipsim/sim-core/sim/vessel/Loading';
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

function encodeSyntheticSurfaceChunk(
  centerLat: number,
  centerLon: number,
  polys: Array<{
    surfaceClass: number;
    outer: [number, number, number][];
    holes?: [number, number, number][][];
  }>,
): ArrayBuffer {
  let byteLen = 16;
  for (const p of polys) {
    byteLen += 4 + p.outer.length * 6;
    for (const h of p.holes ?? []) {
      byteLen += 2 + h.length * 6;
    }
  }
  const ab = new ArrayBuffer(byteLen);
  const view = new DataView(ab);
  view.setUint32(0, SURFACE_CHUNK_MAGIC, true);
  view.setUint32(4, polys.length, true);
  view.setFloat32(8, centerLat, true);
  view.setFloat32(12, centerLon, true);

  let off = 16;
  for (const p of polys) {
    const holes = p.holes ?? [];
    view.setUint8(off, p.surfaceClass);
    view.setUint8(off + 1, holes.length);
    view.setUint16(off + 2, p.outer.length, true);
    off += 4;
    for (const [e, n, y] of p.outer) {
      view.setInt16(off, Math.round(e * 10), true);
      view.setInt16(off + 2, Math.round(n * 10), true);
      view.setInt16(off + 4, Math.round(y * 10), true);
      off += 6;
    }
    for (const h of holes) {
      view.setUint16(off, h.length, true);
      off += 2;
      for (const [e, n, y] of h) {
        view.setInt16(off, Math.round(e * 10), true);
        view.setInt16(off + 2, Math.round(n * 10), true);
        view.setInt16(off + 4, Math.round(y * 10), true);
        off += 6;
      }
    }
  }
  return ab;
}

function loadSurfaceManifest(lake: LakeId): SurfaceManifest {
  return JSON.parse(
    readFileSync(new URL(`../../public/data/surfaces/${lake}/manifest.json`, import.meta.url), 'utf8'),
  ) as SurfaceManifest;
}

function loadSurfaceChunk(lake: LakeId, key: string) {
  const buf = readFileSync(new URL(`../../public/data/surfaces/${lake}/s_${key}.bin`, import.meta.url));
  return parseSurfaceChunk(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function loadRoadChunk(lake: LakeId, key: string) {
  const buf = readFileSync(new URL(`../../public/data/roads/${lake}/r_${key}.bin`, import.meta.url));
  return parseRoadChunk(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function loadBathyWindow(lake: LakeId, south: number, north: number, west: number, east: number): {
  df: DepthField;
  bounds: { r0: number; r1: number; c0: number; c1: number };
} {
  const dir = new URL(`../../public/data/bathymetry/${lake}/`, import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  const r0 = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - north) / manifest.dLat)));
  const r1 = Math.max(0, Math.min(manifest.rows - 1, Math.ceil((manifest.ulLat - south) / manifest.dLat)));
  const c0 = Math.max(0, Math.min(manifest.cols - 1, Math.floor((west - manifest.ulLon) / manifest.dLon)));
  const c1 = Math.max(0, Math.min(manifest.cols - 1, Math.ceil((east - manifest.ulLon) / manifest.dLon)));
  const tr0 = Math.floor(r0 / manifest.tileSize);
  const tr1 = Math.floor(r1 / manifest.tileSize);
  const tc0 = Math.floor(c0 / manifest.tileSize);
  const tc1 = Math.floor(c1 / manifest.tileSize);
  for (let tr = tr0; tr <= tr1; tr++) {
    for (let tc = tc0; tc <= tc1; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  return { df, bounds: { r0, r1, c0, c1 } };
}

function encodeSyntheticRoadChunk(
  centerLat: number,
  centerLon: number,
  roads: Array<{ tier: number; verts: [number, number, number][] }>,
): ArrayBuffer {
  let byteLen = 16;
  for (const r of roads) byteLen += 2 + r.verts.length * 6;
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

describe('Overture shoreline surfaces & tree clusters', () => {
  it('round-trips synthetic surface chunks with holes and forested tree geometry', () => {
    const ab = encodeSyntheticSurfaceChunk(42.33, -83.04, [
      {
        surfaceClass: 12, // parking
        outer: [
          [-40, -40, 3.0],
          [40, -40, 3.0],
          [40, 40, 3.0],
          [-40, 40, 3.0],
        ],
        holes: [
          [
            [-10, -10, 3.0],
            [-10, 10, 3.0],
            [10, 10, 3.0],
            [10, -10, 3.0],
          ],
        ],
      },
      {
        surfaceClass: 8, // forest -> generates low-poly trees
        outer: [
          [60, -40, 4.0],
          [160, -40, 4.0],
          [160, 60, 4.0],
          [60, 60, 4.0],
        ],
      },
    ]);

    const parsed = parseSurfaceChunk(ab);
    expect(parsed.count).toBe(2);
    expect(parsed.polygons).toHaveLength(2);
    expect(parsed.polygons[0]!.holes).toHaveLength(1);

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();
    const grp = buildSurfaceChunkMesh(parsed, geo, surfMat, treeMat);
    expect(grp).not.toBeNull();

    const ground = grp!.getObjectByName('surface-ground') as THREE.Mesh | undefined;
    const trees = grp!.getObjectByName('surface-trees') as THREE.Mesh | undefined;
    expect(ground).toBeDefined();
    expect(trees).toBeDefined();

    for (const m of [ground!, trees!]) {
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const col = m.geometry.getAttribute('color') as THREE.BufferAttribute;
      expect(pos.count).toBeGreaterThan(0);
      expect(norm.count).toBe(pos.count);
      expect(col.count).toBe(pos.count);
      for (let i = 0; i < pos.array.length; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
      }
      expect(m.geometry.index!.count).toBeGreaterThan(0);
    }

    const gPos = ground!.geometry.getAttribute('position') as THREE.BufferAttribute;
    let minGroundY = Infinity;
    for (let i = 0; i < gPos.count; i++) {
      minGroundY = Math.min(minGroundY, gPos.getY(i));
    }
    expect(minGroundY).toBeGreaterThanOrEqual(3.0 + 0.025);

    ground!.geometry.dispose();
    trees!.geometry.dispose();
    surfMat.dispose();
    treeMat.dispose();
  });

  it('builds rich multi-class ground surfaces across all 7 Great Lakes harbors', () => {
    const lakes: readonly LakeId[] = ['stclair', 'soo', 'erie', 'huron', 'michigan', 'superior', 'ontario'];
    const manifests = new Map<LakeId, SurfaceManifest>();

    for (const lake of lakes) {
      const m = loadSurfaceManifest(lake);
      expect(m.totalPolygons, `${lake} totalPolygons`).toBeGreaterThan(50);
      expect(m.chunks.length, `${lake} surface chunks`).toBeGreaterThan(5);
      manifests.set(lake, m);
    }

    for (const richLake of ['stclair', 'michigan'] as const) {
      const classes = manifests.get(richLake)!.classes ?? {};
      const activeClasses = Object.values(classes).filter((n) => n > 0).length;
      expect(activeClasses, `${richLake} active surface classes`).toBeGreaterThanOrEqual(6);
    }

    const harbors: Array<{ lake: LakeId; label: string; lat: number; lon: number }> = [
      { lake: 'stclair', label: 'Downtown Detroit', lat: 42.33, lon: -83.045 },
      { lake: 'stclair', label: 'Windsor', lat: 42.316, lon: -83.05 },
      { lake: 'soo', label: 'Sault Ste. Marie', lat: 46.5, lon: -84.35 },
      { lake: 'erie', label: 'Cleveland', lat: 41.505, lon: -81.695 },
      { lake: 'erie', label: 'Buffalo', lat: 42.88, lon: -78.88 },
      { lake: 'huron', label: 'Mackinac Island', lat: 45.85, lon: -84.62 },
      { lake: 'huron', label: 'Mackinaw City', lat: 45.78, lon: -84.728 },
      { lake: 'huron', label: 'St. Ignace', lat: 45.868, lon: -84.725 },
      { lake: 'michigan', label: 'Chicago Loop', lat: 41.885, lon: -87.62 },
      { lake: 'michigan', label: 'Milwaukee', lat: 43.035, lon: -87.905 },
      { lake: 'superior', label: 'Duluth', lat: 46.78, lon: -92.1 },
      { lake: 'ontario', label: 'Toronto', lat: 43.64, lon: -79.38 },
    ];

    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();
    for (const h of harbors) {
      const m = manifests.get(h.lake)!;
      const meta = m.chunks.reduce((best, cur) =>
        Math.hypot(cur.lat - h.lat, cur.lon - h.lon) < Math.hypot(best.lat - h.lat, best.lon - h.lon) ? cur : best,
      );
      expect(Math.hypot(meta.lat - h.lat, meta.lon - h.lon), `nearest surface chunk for ${h.label}`).toBeLessThan(0.04);

      const parsed = loadSurfaceChunk(h.lake, meta.key);
      expect(parsed.count).toBe(meta.count);
      const grp = buildSurfaceChunkMesh(parsed, new Geo(LAKE_ORIGINS[h.lake]), surfMat, treeMat);
      expect(grp, `surface group for ${h.label}`).not.toBeNull();
      grp!.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
    }
    surfMat.dispose();
    treeMat.dispose();
  });

  it('keeps harbor surfaces out of waterMask and clear of Soo Locks', () => {
    const harbors: Array<{ lake: LakeId; label: string; lat: number; lon: number }> = [
      { lake: 'stclair', label: 'Downtown Detroit / Windsor', lat: 42.32, lon: -83.05 },
      { lake: 'michigan', label: 'Chicago Loop', lat: 41.885, lon: -87.62 },
      { lake: 'superior', label: 'Duluth', lat: 46.78, lon: -92.1 },
      { lake: 'ontario', label: 'Toronto', lat: 43.64, lon: -79.38 },
      { lake: 'erie', label: 'Cleveland', lat: 41.505, lon: -81.695 },
      { lake: 'huron', label: 'Mackinac Island', lat: 45.85, lon: -84.62 },
      { lake: 'soo', label: 'Soo Locks', lat: 46.5026, lon: -84.349 },
    ];

    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();
    const cache = new Map<
      LakeId,
      { clip: ReturnType<typeof buildShorelineClip>; landPolys: ShorelinePolygon[]; manifest: SurfaceManifest }
    >();

    for (const h of harbors) {
      const geo = new Geo(LAKE_ORIGINS[h.lake]);
      let entry = cache.get(h.lake);
      if (!entry) {
        const rawShore = JSON.parse(
          readFileSync(new URL(`../../public/data/shorelines/${h.lake}.json`, import.meta.url), 'utf8'),
        ) as ShorelineData;
        entry = {
          clip: buildShorelineClip(rawShore, geo),
          landPolys: [...(rawShore.islands ?? []), ...(rawShore.coastalAprons ?? [])],
          manifest: loadSurfaceManifest(h.lake),
        };
        cache.set(h.lake, entry);
      }
      expect(entry.clip).not.toBeNull();

      const [tE, tN] = geo.toLocal({ lat: h.lat, lon: h.lon });
      const nearChunks = entry.manifest.chunks
        .filter((c) => {
          const [ce, cn] = geo.toLocal({ lat: c.lat, lon: c.lon });
          return Math.hypot(ce - tE, cn - tN) < 3_500;
        })
        .slice(0, 3);
      expect(nearChunks.length, `${h.label} surface chunks`).toBeGreaterThan(0);

      for (const c of nearChunks) {
        const parsed = loadSurfaceChunk(h.lake, c.key);
        const grp = buildSurfaceChunkMesh(parsed, geo, surfMat, treeMat)!;
        expect(grp).not.toBeNull();
        const ground = grp.getObjectByName('surface-ground') as THREE.Mesh;
        const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
        const idx = ground.geometry.getIndex()!;
        const offE = grp.position.x;
        const offN = -grp.position.z;

        for (let i = 0; i < idx.count; i += 3) {
          const i0 = idx.getX(i);
          const i1 = idx.getX(i + 1);
          const i2 = idx.getX(i + 2);
          const ce = offE + (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
          const cn = offN - (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
          if (entry.clip!.isInWater(ce, cn)) {
            const ll = geo.toLatLon(ce, cn);
            expect(pointOnShorelinePolys(entry.landPolys, ll.lat, ll.lon), `${h.label} waterMask`).toBe(true);
          }
          if (h.lake === 'soo') {
            const [s, t] = worldToLock(ce, cn);
            const inLock = s >= -644 && s <= 644 && t >= -474 && t <= 219;
            expect(inLock, 'surface triangle inside Soo Lock chamber').toBe(false);
          }
        }
        grp.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
        });
      }
    }
    surfMat.dispose();
    treeMat.dispose();
  });

  it('drapes surfaces and roads onto synthetic ridges, apron decks, and sloping shorelines', () => {
    const manifest: BathymetryManifest = {
      lake: 'synthetic',
      datum: 'IGLD85',
      ulLat: 42.34,
      ulLon: -83.05,
      dLat: 0.0005,
      dLon: 0.0005,
      rows: 12,
      cols: 12,
      tileSize: 12,
      tileRows: 1,
      tileCols: 1,
      elevationScale: 0.1,
      nodata: -32768,
      minElevation: -2,
      maxElevation: 12,
    };
    const df = new DepthField(manifest);
    const tile = new Int16Array(144);
    for (let r = 0; r < 12; r++) {
      for (let c = 0; c < 12; c++) {
        // Steep hill/valley across rows 0..8, sloping below water in rows 9..11.
        let elevM = 1.5;
        if (r === 2 || r === 3) elevM = 8.0;
        else if (r === 5 || r === 6) elevM = 0.8;
        else if (r === 8) elevM = 1.2;
        else if (r >= 9) elevM = -2.0;
        if (c >= 4 && c <= 6 && r < 7) elevM += 3.5;
        tile[r * 12 + c] = Math.round(elevM / manifest.elevationScale);
      }
    }
    df.setTile(0, 0, tile);

    const shoreData: ShorelineData = {
      lake: 'synthetic',
      bounds: { north: 42.34, south: 42.334, west: -83.05, east: -83.044 },
      coastalAprons: [
        {
          outer: [
            [42.338, -83.049],
            [42.338, -83.046],
            [42.336, -83.046],
            [42.336, -83.049],
          ],
        },
      ],
      waterMask: [
        {
          outer: [
            [42.3356, -83.051],
            [42.3356, -83.043],
            [42.3335, -83.043],
            [42.3335, -83.051],
          ],
        },
      ],
    };

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const clip = buildShorelineClip(shoreData, geo);
    const deckMask = buildShorelineDeckMask(shoreData, geo);
    const wl = WATER_LEVEL_BY_ID.summer.offsetM;
    const { mesh: terrainMesh, draper } = buildTerrainMeshWithDraper(
      df,
      geo,
      1,
      wl,
      undefined,
      undefined,
      clip,
      deckMask,
    );

    const centerLat = 42.337;
    const centerLon = -83.0475;
    const surfChunk = parseSurfaceChunk(
      encodeSyntheticSurfaceChunk(centerLat, centerLon, [
        {
          surfaceClass: 12, // parking spanning hill, valley, apron, and shoreline
          outer: [
            [-140, -140, 1.0],
            [140, -140, 1.0],
            [140, 180, 1.0],
            [-140, 180, 1.0],
          ],
        },
      ]),
    );
    const roadChunk = parseRoadChunk(
      encodeSyntheticRoadChunk(centerLat, centerLon, [
        {
          tier: 0,
          verts: [
            [-120, -120, 1.0],
            [0, 20, 1.0],
            [120, 160, 1.0],
          ],
        },
      ]),
    );

    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();
    const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true });

    const surfGrp = buildSurfaceChunkMesh(surfChunk, geo, surfMat, treeMat, draper)!;
    const roadMesh = buildRoadChunkMesh(roadChunk, geo, roadMat, draper)!;
    expect(surfGrp).not.toBeNull();
    expect(roadMesh).not.toBeNull();

    const ground = surfGrp.getObjectByName('surface-ground') as THREE.Mesh;
    const sPos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
    const sIdx = ground.geometry.getIndex()!;
    const surfViolations: string[] = [];
    let surfMaxClearance = -Infinity;
    for (let i = 0; i < sIdx.count; i += 3) {
      const i0 = sIdx.getX(i);
      const i1 = sIdx.getX(i + 1);
      const i2 = sIdx.getX(i + 2);
      const ce = surfGrp.position.x + (sPos.getX(i0) + sPos.getX(i1) + sPos.getX(i2)) / 3;
      const cn = -surfGrp.position.z - (sPos.getZ(i0) + sPos.getZ(i1) + sPos.getZ(i2)) / 3;
      const worldY = (sPos.getY(i0) + sPos.getY(i1) + sPos.getY(i2)) / 3 - wl;
      const eff = draper.sampleEffectiveWorldHeight(ce, cn);
      if (eff !== null && eff >= 0.2) {
        const diff = worldY - eff;
        surfMaxClearance = Math.max(surfMaxClearance, diff);
        if (diff < 0.015 || diff > 0.065 || (eff >= 0.9 && (diff < 0.045 || diff > 0.055))) {
          surfViolations.push(`eff=${eff.toFixed(3)} diff=${diff.toFixed(4)}`);
        }
      }
    }
    expect(surfViolations).toEqual([]);
    expect(surfMaxClearance).toBeGreaterThan(0.04);

    const rPos = roadMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const rIdx = roadMesh.geometry.getIndex()!;
    const roadViolations: string[] = [];
    let maxRoadY = -Infinity;
    for (let i = 0; i < rIdx.count; i += 3) {
      const i0 = rIdx.getX(i);
      const i1 = rIdx.getX(i + 1);
      const i2 = rIdx.getX(i + 2);
      const ce = roadMesh.position.x + (rPos.getX(i0) + rPos.getX(i1) + rPos.getX(i2)) / 3;
      const cn = -roadMesh.position.z - (rPos.getZ(i0) + rPos.getZ(i1) + rPos.getZ(i2)) / 3;
      const triY = (rPos.getY(i0) + rPos.getY(i1) + rPos.getY(i2)) / 3;
      maxRoadY = Math.max(maxRoadY, triY);
      const worldY = triY - wl;
      const eff = draper.sampleEffectiveWorldHeight(ce, cn);
      if (eff !== null && eff >= 0.2) {
        const diff = worldY - eff;
        if (diff < 0.085 || diff > 0.32 || (eff >= 0.9 && (diff < 0.24 || diff > 0.31))) {
          roadViolations.push(`eff=${eff.toFixed(3)} diff=${diff.toFixed(4)}`);
        }
      }
    }
    expect(roadViolations).toEqual([]);
    expect(maxRoadY).toBeGreaterThan(DECK_TOP_M);

    terrainMesh.geometry.dispose();
    (terrainMesh.material as THREE.Material).dispose();
    ground.geometry.dispose();
    roadMesh.geometry.dispose();
    surfMat.dispose();
    treeMat.dispose();
    roadMat.dispose();
  });

  it('eliminates shallow-water pavement/forest polygons at Windmill Point and across all 7 lakes', () => {
    const regions: Array<{
      lake: LakeId;
      label: string;
      south: number;
      north: number;
      west: number;
      east: number;
    }> = [
      { lake: 'stclair', label: 'Windmill Point / Peche Island', south: 42.33, north: 42.375, west: -82.965, east: -82.89 },
      { lake: 'erie', label: 'Toledo / Maumee Bay', south: 41.67, north: 41.73, west: -83.5, east: -83.42 },
      { lake: 'superior', label: 'Duluth / Superior Harbor', south: 46.72, north: 46.8, west: -92.14, east: -92.05 },
      { lake: 'michigan', label: 'Chicago Loop Harbor', south: 41.86, north: 41.91, west: -87.64, east: -87.6 },
      { lake: 'huron', label: 'Mackinac Island', south: 45.84, north: 45.87, west: -84.64, east: -84.6 },
      { lake: 'soo', label: 'Sault Ste. Marie', south: 46.49, north: 46.52, west: -84.38, east: -84.32 },
      { lake: 'ontario', label: 'Toronto Harbor', south: 43.62, north: 43.66, west: -79.41, east: -79.35 },
    ];

    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();

    for (const reg of regions) {
      const rawShore = JSON.parse(
        readFileSync(new URL(`../../public/data/shorelines/${reg.lake}.json`, import.meta.url), 'utf8'),
      ) as ShorelineData;
      const landPolys = [...(rawShore.islands ?? []), ...(rawShore.coastalAprons ?? [])];
      const geo = new Geo(LAKE_ORIGINS[reg.lake]);
      const clip = buildShorelineClip(rawShore, geo);
      const deckMask = buildShorelineDeckMask(rawShore, geo);
      const { df, bounds } = loadBathyWindow(reg.lake, reg.south - 0.01, reg.north + 0.01, reg.west - 0.01, reg.east + 0.01);
      const { mesh: tMesh, draper } = buildTerrainMeshWithDraper(df, geo, 1, 0, bounds, undefined, clip, deckMask);

      const manifest = loadSurfaceManifest(reg.lake);
      const near = manifest.chunks
        .filter((c) => c.lat >= reg.south && c.lat <= reg.north && c.lon >= reg.west && c.lon <= reg.east)
        .slice(0, 6);
      expect(near.length, `${reg.label} chunks`).toBeGreaterThan(0);

      const wetViolations: string[] = [];
      for (const c of near) {
        const parsed = loadSurfaceChunk(reg.lake, c.key);
        const grp = buildSurfaceChunkMesh(parsed, geo, surfMat, treeMat, draper);
        if (!grp) continue;
        const ground = grp.getObjectByName('surface-ground') as THREE.Mesh;
        const pos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
        const idx = ground.geometry.getIndex()!;
        for (let i = 0; i < idx.count; i += 3) {
          const i0 = idx.getX(i);
          const i1 = idx.getX(i + 1);
          const i2 = idx.getX(i + 2);
          const ce = grp.position.x + (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
          const cn = -grp.position.z - (pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
          const eff = draper.sampleEffectiveWorldHeight(ce, cn);
          if (eff !== null && eff < -0.02) {
            const ll = geo.toLatLon(ce, cn);
            if (!pointOnShorelinePolys(landPolys, ll.lat, ll.lon) && wetViolations.length < 10) {
              wetViolations.push(`${reg.label} (${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}) eff=${eff.toFixed(3)}`);
            }
          }
        }
        grp.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
        });
      }
      expect(wetViolations, `${reg.label} shallow-water violations`).toEqual([]);
      tMesh.geometry.dispose();
      (tMesh.material as THREE.Material).dispose();
    }

    surfMat.dispose();
    treeMat.dispose();
  });

  it('conforms surfaces and roads across Ambassador Bridge US interchange without terrain or surface burying', () => {
    const rawShore = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/stclair.json', import.meta.url), 'utf8'),
    ) as ShorelineData;
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const clip = buildShorelineClip(rawShore, geo);
    const deckMask = buildShorelineDeckMask(rawShore, geo);
    const { df, bounds } = loadBathyWindow('stclair', 42.305, 42.33, -83.092, -83.062);

    const surfChunk = loadSurfaceChunk('stclair', '16_4');
    const roadChunk = loadRoadChunk('stclair', '16_4');
    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();
    const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true });

    for (const wl of [0, WATER_LEVEL_BY_ID.summer.offsetM]) {
      const { mesh: tMesh, draper } = buildTerrainMeshWithDraper(df, geo, 1, wl, bounds, undefined, clip, deckMask);
      const surfGrp = buildSurfaceChunkMesh(surfChunk, geo, surfMat, treeMat, draper)!;
      const roadMesh = buildRoadChunkMesh(roadChunk, geo, roadMat, draper)!;
      expect(surfGrp).not.toBeNull();
      expect(roadMesh).not.toBeNull();

      const ground = surfGrp.getObjectByName('surface-ground') as THREE.Mesh;
      const sPos = ground.geometry.getAttribute('position') as THREE.BufferAttribute;
      const sIdx = ground.geometry.getIndex()!;
      const surfViolations: string[] = [];
      let checkedSurf = 0;
      for (let i = 0; i < sIdx.count; i += 3) {
        const i0 = sIdx.getX(i);
        const i1 = sIdx.getX(i + 1);
        const i2 = sIdx.getX(i + 2);
        const ce = surfGrp.position.x + (sPos.getX(i0) + sPos.getX(i1) + sPos.getX(i2)) / 3;
        const cn = -surfGrp.position.z - (sPos.getZ(i0) + sPos.getZ(i1) + sPos.getZ(i2)) / 3;
        const ll = geo.toLatLon(ce, cn);
        if (ll.lat < 42.313 || ll.lat > 42.323 || ll.lon < -83.084 || ll.lon > -83.068) continue;
        const eff = draper.sampleEffectiveWorldHeight(ce, cn);
        if (eff === null || eff < 0.25) continue;
        const worldY = (sPos.getY(i0) + sPos.getY(i1) + sPos.getY(i2)) / 3 - wl;
        const diff = worldY - eff;
        if (diff < 0.025 || diff > 0.08) {
          if (surfViolations.length < 10) {
            surfViolations.push(`(${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}) wl=${wl} diff=${diff.toFixed(4)}`);
          }
        }
        checkedSurf++;
      }
      expect(surfViolations, `Ambassador surf violations wl=${wl}`).toEqual([]);
      expect(checkedSurf).toBeGreaterThan(200);

      const rPos = roadMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const rIdx = roadMesh.geometry.getIndex()!;
      const roadViolations: string[] = [];
      let checkedRoad = 0;
      for (let i = 0; i < rIdx.count; i += 3) {
        const i0 = rIdx.getX(i);
        const i1 = rIdx.getX(i + 1);
        const i2 = rIdx.getX(i + 2);
        const ce = roadMesh.position.x + (rPos.getX(i0) + rPos.getX(i1) + rPos.getX(i2)) / 3;
        const cn = -roadMesh.position.z - (rPos.getZ(i0) + rPos.getZ(i1) + rPos.getZ(i2)) / 3;
        const ll = geo.toLatLon(ce, cn);
        if (ll.lat < 42.313 || ll.lat > 42.323 || ll.lon < -83.084 || ll.lon > -83.068) continue;
        const eff = draper.sampleEffectiveWorldHeight(ce, cn);
        if (eff === null || eff < 0.25) continue;
        const worldY = (rPos.getY(i0) + rPos.getY(i1) + rPos.getY(i2)) / 3 - wl;
        const diff = worldY - eff;
        if (diff < 0.11 || diff > 0.32) {
          if (roadViolations.length < 10) {
            roadViolations.push(`(${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}) wl=${wl} diff=${diff.toFixed(4)}`);
          }
        }
        checkedRoad++;
      }
      expect(roadViolations, `Ambassador road violations wl=${wl}`).toEqual([]);
      expect(checkedRoad).toBeGreaterThan(200);

      tMesh.geometry.dispose();
      (tMesh.material as THREE.Material).dispose();
      surfGrp.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      roadMesh.geometry.dispose();
    }

    surfMat.dispose();
    treeMat.dispose();
    roadMat.dispose();
  });
});
