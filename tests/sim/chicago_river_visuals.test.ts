import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildChicagoRiverVisuals,
  CHICAGO_MAIN_STEM_BRIDGES,
  chicagoMainStemChartSegments,
  chicagoMainStemTerrainCap,
  isInChicagoMainStemBridgehouseMask,
  isInChicagoMainStemGrassMask,
  isInChicagoMainStemRoadMask,
  isInChicagoMainStemShoreWallMask,
} from '../../packages/client/src/render/landmarks/ChicagoRiverVisuals';
import {
  buildBuildingChunkMesh,
  createBuildingMaterial,
  parseBuildingChunk,
} from '../../packages/client/src/render/landmarks/ShorelineBuildings';
import {
  buildRoadChunkMesh,
  parseRoadChunk,
  ROAD_FLAG_ELEVATED_DECK,
} from '../../packages/client/src/render/landmarks/ShorelineRoads';
import { buildShorelineClip } from '../../packages/client/src/render/terrain/ShorelineClip';
import type { ShorelineData } from '../../packages/client/src/render/terrain/ShorelineMesh';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

function loadMichiganShoreline(): ShorelineData {
  return JSON.parse(
    readFileSync(new URL('../../public/data/shorelines/michigan.json', import.meta.url), 'utf8'),
  ) as ShorelineData;
}

function loadRoadChunk(key: string) {
  const buf = readFileSync(new URL(`../../public/data/roads/michigan/r_${key}.bin`, import.meta.url));
  return parseRoadChunk(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function loadBuildingChunk(key: string) {
  const buf = readFileSync(new URL(`../../public/data/buildings/michigan/c_${key}.bin`, import.meta.url));
  return parseBuildingChunk(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

describe('Chicago River Main Stem handcrafted visuals & raised bascule bridges', () => {
  it('orders all 10 bridges East -> West across the ENC waterMask with valid chart segments', () => {
    expect(CHICAGO_MAIN_STEM_BRIDGES).toHaveLength(10);
    expect(CHICAGO_MAIN_STEM_BRIDGES[0]!.id).toBe('chi-lakeshore-dr');
    expect(CHICAGO_MAIN_STEM_BRIDGES[9]!.id).toBe('chi-franklin-orleans');

    for (let i = 0; i < CHICAGO_MAIN_STEM_BRIDGES.length - 1; i++) {
      const aLon = 0.5 * (CHICAGO_MAIN_STEM_BRIDGES[i]!.endA.lon + CHICAGO_MAIN_STEM_BRIDGES[i]!.endB.lon);
      const bLon = 0.5 * (CHICAGO_MAIN_STEM_BRIDGES[i + 1]!.endA.lon + CHICAGO_MAIN_STEM_BRIDGES[i + 1]!.endB.lon);
      expect(aLon).toBeGreaterThan(bLon);
    }

    const geo = new Geo(LAKE_ORIGINS.michigan);
    const shore = loadMichiganShoreline();
    const clip = buildShorelineClip(shore, geo)!;
    expect(clip).not.toBeNull();

    const segments = chicagoMainStemChartSegments(geo);
    expect(segments).toHaveLength(10);
    for (let i = 0; i < CHICAGO_MAIN_STEM_BRIDGES.length; i++) {
      const spec = CHICAGO_MAIN_STEM_BRIDGES[i]!;
      const [eA, nA] = geo.toLocal(spec.endA);
      const [eB, nB] = geo.toLocal(spec.endB);
      const midE = 0.5 * (eA + eB);
      const midN = 0.5 * (nA + nB);
      expect(clip.isInWater(midE, midN), `${spec.id} midpoint in water`).toBe(true);

      const [sa, sb] = segments[i]!;
      for (const pt of [sa, sb]) {
        const ll = geo.toLatLon(pt[0], pt[1]);
        expect(ll.lat).toBeGreaterThanOrEqual(shore.bounds.south);
        expect(ll.lat).toBeLessThanOrEqual(shore.bounds.north);
        expect(ll.lon).toBeGreaterThanOrEqual(shore.bounds.west);
        expect(ll.lon).toBeLessThanOrEqual(shore.bounds.east);
      }
    }
  });

  it('builds a low-draw-call group with tall open leaves and zero center-channel obstruction', () => {
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const t0 = performance.now();
    const group = buildChicagoRiverVisuals(geo, { value: 0 });
    const buildMs = performance.now() - t0;
    expect(buildMs).toBeLessThan(1500);

    let meshCount = 0;
    let maxY = -Infinity;
    let lsdMaxY = -Infinity;

    const [lsdE, lsdN] = geo.toLocal({ lat: 41.8884, lon: -87.6141 });

    // Precompute bridge center-channel check frames
    const checks = CHICAGO_MAIN_STEM_BRIDGES.map((spec) => {
      const [eA, nA] = geo.toLocal(spec.endA);
      const [eB, nB] = geo.toLocal(spec.endB);
      const dx = eB - eA;
      const dn = nB - nA;
      const len = Math.hypot(dx, dn) || 1;
      const halfGap = Math.max(26, len * 0.5 - 3.5);
      return {
        id: spec.id,
        midE: 0.5 * (eA + eB),
        midN: 0.5 * (nA + nB),
        ux: dx / len,
        un: dn / len,
        rx: dn / len,
        rn: -dx / len,
        hz: spec.deckWidthM * 0.5 + 4,
        halfGap,
        deckWidthM: spec.deckWidthM,
        minLeafLz: Infinity,
        maxLeafLz: -Infinity,
      };
    });

    const violations: string[] = [];
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshCount++;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const idx = m.geometry.getIndex()!;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
        const nx = norm.getX(i);
        const ny = norm.getY(i);
        const nz = norm.getZ(i);
        expect(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)).toBe(true);
        const nLen = Math.hypot(nx, ny, nz);
        expect(nLen).toBeGreaterThanOrEqual(0.95);
        expect(nLen).toBeLessThanOrEqual(1.05);
        if (y > maxY) maxY = y;
        if (Math.hypot(x - lsdE, -z - lsdN) < 60 && y > lsdMaxY) lsdMaxY = y;

        // Track raised leaf width span across each bridge at y in [18, 28]
        if (y >= 18 && y <= 28) {
          const e = x;
          const n = -z;
          for (const ch of checks) {
            const de = e - ch.midE;
            const dn = n - ch.midN;
            const lx = de * ch.ux + dn * ch.un;
            const lz = de * ch.rx + dn * ch.rn;
            if (Math.abs(lx) <= ch.halfGap + 12 && Math.abs(lz) <= ch.deckWidthM * 0.5 + 6) {
              if (lz < ch.minLeafLz) ch.minLeafLz = lz;
              if (lz > ch.maxLeafLz) ch.maxLeafLz = lz;
            }
          }
        }
      }

      // Check every triangle centroid against every bridge's center channel (±18 m along span, y=0..25 m)
      for (let i = 0; i < idx.count; i += 3) {
        const i0 = idx.getX(i);
        const i1 = idx.getX(i + 1);
        const i2 = idx.getX(i + 2);
        const cy = (pos.getY(i0) + pos.getY(i1) + pos.getY(i2)) / 3;
        if (cy < 0 || cy > 25) continue;
        const ce = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
        const cn = -(pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
        for (const ch of checks) {
          const de = ce - ch.midE;
          const dn = cn - ch.midN;
          const lx = de * ch.ux + dn * ch.un;
          const lz = de * ch.rx + dn * ch.rn;
          if (Math.abs(lx) < 18 && Math.abs(lz) < ch.hz) {
            if (violations.length < 10) {
              violations.push(`${ch.id} blocked at lx=${lx.toFixed(1)} lz=${lz.toFixed(1)} y=${cy.toFixed(1)}`);
            }
          }
        }
      }
    });

    expect(meshCount).toBeGreaterThan(0);
    expect(meshCount).toBeLessThanOrEqual(16);
    expect(maxY).toBeGreaterThan(30);
    expect(lsdMaxY).toBeGreaterThan(40);
    expect(violations).toEqual([]);
    for (const ch of checks) {
      expect(ch.maxLeafLz - ch.minLeafLz, `${ch.id} raised leaf width span`).toBeGreaterThanOrEqual(ch.deckWidthM - 4);
    }

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
        else m.material.dispose();
      }
    });
  });

  it('suppresses all Main Stem elevated road decks and bank spaghetti while preserving outer streets & branch bridges', () => {
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const roadMat = new THREE.MeshStandardMaterial({ vertexColors: true });

    let removedElev = 0;
    let keptOuterElev = 0;
    for (const key of ['10_8', '10_9']) {
      const parsed = loadRoadChunk(key);
      const [chunkE, chunkN] = geo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const r of parsed.roads) {
        if ((r.tier & ROAD_FLAG_ELEVATED_DECK) === 0) continue;
        const pts = r.verts.map(([ve, vn]) => geo.toLatLon(chunkE + ve, chunkN + vn));
        const inMainStem = pts.some(
          (p) => p.lon >= -87.6370 && p.lon <= -87.6126 && p.lat >= 41.8861 && p.lat <= 41.8922,
        );
        const masked = pts.some((p) => isInChicagoMainStemRoadMask(p.lat, p.lon, true));
        if (inMainStem) {
          expect(masked).toBe(true);
          removedElev++;
        } else if (pts.some((p) => p.lat >= 41.8855 && p.lat <= 41.890 && p.lon >= -87.641 && p.lon <= -87.637)) {
          if (!masked) keptOuterElev++;
        }
      }
      const mesh = buildRoadChunkMesh(parsed, geo, roadMat, null, isInChicagoMainStemRoadMask);
      expect(mesh).not.toBeNull();
      mesh!.geometry.dispose();
    }
    expect(removedElev).toBeGreaterThanOrEqual(15);
    expect(keptOuterElev).toBeGreaterThanOrEqual(2); // South Branch & North Branch bridges beyond Wolf Point

    // Lake St (41.88575) and Kinzie St (41.88924 / 41.88951) remain visible
    expect(isInChicagoMainStemRoadMask(41.88575, -87.630, false)).toBe(false);
    expect(isInChicagoMainStemRoadMask(41.88924, -87.630, false)).toBe(false);
    expect(isInChicagoMainStemRoadMask(41.88951, -87.618, false)).toBe(false);
    // Wacker Drive spaghetti directly along south bank is suppressed
    expect(isInChicagoMainStemRoadMask(41.88695, -87.630, false)).toBe(true);
    // South Branch & North Branch bridges beyond Wolf Point remain visible
    expect(isInChicagoMainStemRoadMask(41.88573, -87.6377, true)).toBe(false);
    expect(isInChicagoMainStemRoadMask(41.88908, -87.6395, true)).toBe(false);

    roadMat.dispose();
  });

  it('removes only low bridgehouse/abutment stubs while keeping all skyscrapers intact', () => {
    const geo = new Geo(LAKE_ORIGINS.michigan);
    const mat = createBuildingMaterial();

    let keptSkyscrapers = 0;
    let removedStubs = 0;
    for (const key of ['10_8', '10_9']) {
      const parsed = loadBuildingChunk(key);
      const [chunkE, chunkN] = geo.toLocal({ lat: parsed.centerLat, lon: parsed.centerLon });
      for (const b of parsed.buildings) {
        let sumE = 0;
        let sumN = 0;
        for (const [ve, vn] of b.verts) {
          sumE += ve;
          sumN += vn;
        }
        const ll = geo.toLatLon(chunkE + sumE / b.verts.length, chunkN + sumN / b.verts.length);
        const masked = isInChicagoMainStemBridgehouseMask(ll.lat, ll.lon, b.height);
        if (b.height >= 35) {
          expect(masked).toBe(false);
          if (ll.lon >= -87.638 && ll.lon <= -87.613 && ll.lat >= 41.886 && ll.lat <= 41.890) keptSkyscrapers++;
        } else if (masked) {
          removedStubs++;
        }
      }
      const mesh = buildBuildingChunkMesh(parsed, geo, mat, isInChicagoMainStemBridgehouseMask);
      expect(mesh).not.toBeNull();
      mesh!.geometry.dispose();
    }
    expect(keptSkyscrapers).toBeGreaterThan(20);
    expect(removedStubs).toBeGreaterThan(0);

    mat.dispose();
  });

  it('keeps wall, grass, and terrain cap masks strictly clear of the Chicago Harbor Lock', () => {
    // Inside Main Stem corridor
    expect(isInChicagoMainStemShoreWallMask(41.8878, -87.628)).toBe(true);
    expect(isInChicagoMainStemGrassMask(41.8876, -87.628)).toBe(true);
    expect(chicagoMainStemTerrainCap(41.8874, -87.628)).toBeCloseTo(2.2, 2);

    // At Chicago Harbor Lock (lon = -87.60642) — completely untouched
    expect(isInChicagoMainStemShoreWallMask(41.8884, -87.6064)).toBe(false);
    expect(isInChicagoMainStemGrassMask(41.8884, -87.6064)).toBe(false);
    expect(isInChicagoMainStemRoadMask(41.8884, -87.6064, false)).toBe(false);
    expect(chicagoMainStemTerrainCap(41.8884, -87.6064)).toBeNull();
  });
});
