import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  augmentStClairShorelineForBelleIsle,
  BELLE_ISLE_LAGOONS,
  BELLE_ISLE_LANDMARKS,
  belleIsleTerrainCap,
  buildBelleIsleVisuals,
  isInBelleIsleBuildingMask,
  isInBelleIsleGrassMask,
  isInBelleIsleLagoonWallMask,
  isInBelleIsleLagoonWater,
  isInBelleIsleLagoonWaterPadded,
  isInBelleIsleRoadMask,
  isInBelleIsleSurfaceMask,
} from '../../packages/client/src/render/landmarks/BelleIsleVisuals';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';
import { buildShorelineClip } from '../../packages/client/src/render/terrain/ShorelineClip';
import { buildShorelineGroup, DECK_TOP_M, type ShorelineData } from '../../packages/client/src/render/terrain/ShorelineMesh';

function loadStClairShoreline(): ShorelineData {
  return JSON.parse(
    readFileSync(new URL('../../public/data/shorelines/stclair.json', import.meta.url), 'utf8'),
  ) as ShorelineData;
}

function pointInRing(lat: number, lon: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]!;
    const [yj, xj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function signedArea(ring: readonly [number, number][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j]![1] * ring[i]![0] - ring[i]![1] * ring[j]![0];
  }
  return a * 0.5;
}

function segsCross(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number],
): boolean {
  const ccw = (p: readonly [number, number], q: readonly [number, number], r: readonly [number, number]) =>
    (r[0] - p[0]) * (q[1] - p[1]) > (q[0] - p[0]) * (r[1] - p[1]);
  return ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
}

describe('Belle Isle lagoons & handcrafted architectural landmarks', () => {
  it('places all 4 non-overlapping lagoon rings strictly inside stclair Belle Isle polygon', () => {
    expect(BELLE_ISLE_LAGOONS).toHaveLength(4);
    const shore = loadStClairShoreline();
    const belleIsle = shore.islands!.find((isl) => isl.outer.length >= 20 && pointInRing(42.342, -82.978, isl.outer));
    expect(belleIsle).toBeDefined();

    for (const lag of BELLE_ISLE_LAGOONS) {
      expect(Math.abs(signedArea(lag.ring)), `${lag.id} non-zero area`).toBeGreaterThan(1e-7);
      expect(pointInRing(lag.center.lat, lag.center.lon, lag.ring), `${lag.id} center inside ring`).toBe(true);
      for (let i = 0; i < lag.ring.length; i++) {
        const [lat, lon] = lag.ring[i]!;
        expect(pointInRing(lat, lon, belleIsle!.outer), `${lag.id}[${i}] (${lat},${lon}) inside island`).toBe(true);
      }
      // Self-intersection check
      const n = lag.ring.length;
      for (let i = 0; i < n; i++) {
        const a = lag.ring[i]!;
        const b = lag.ring[(i + 1) % n]!;
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const c = lag.ring[j]!;
          const d = lag.ring[(j + 1) % n]!;
          expect(segsCross(a, b, c, d), `${lag.id} self-intersection ${i}-${j}`).toBe(false);
        }
      }
    }

    // No vertex of one lagoon inside another lagoon
    for (let i = 0; i < BELLE_ISLE_LAGOONS.length; i++) {
      for (let j = 0; j < BELLE_ISLE_LAGOONS.length; j++) {
        if (i === j) continue;
        for (const [lat, lon] of BELLE_ISLE_LAGOONS[i]!.ring) {
          expect(
            pointInRing(lat, lon, BELLE_ISLE_LAGOONS[j]!.ring),
            `${BELLE_ISLE_LAGOONS[i]!.id} overlaps ${BELLE_ISLE_LAGOONS[j]!.id}`,
          ).toBe(false);
        }
      }
    }
  });

  it('augments stclair shoreline non-mutatingly with waterMask holes and triangulates cleanly', () => {
    const shore = loadStClairShoreline();
    const biIdx = shore.islands!.findIndex((isl) => isl.outer.length >= 20 && pointInRing(42.342, -82.978, isl.outer));
    const origHoleCount = shore.islands![biIdx]!.holes?.length ?? 0;
    const origMaskCount = shore.waterMask?.length ?? 0;

    const augmented = augmentStClairShorelineForBelleIsle(shore);
    // Original object untouched
    expect(shore.islands![biIdx]!.holes?.length ?? 0).toBe(origHoleCount);
    expect(shore.waterMask?.length ?? 0).toBe(origMaskCount);
    // Augmented object has all 4 lagoon holes + waterMask polygons
    expect(augmented.islands![biIdx]!.holes!.length).toBe(origHoleCount + 4);
    expect(augmented.waterMask!.length).toBe(origMaskCount + 4);

    // Idempotent if invoked twice
    const twice = augmentStClairShorelineForBelleIsle(augmented);
    expect(twice.islands![biIdx]!.holes!.length).toBe(origHoleCount + 4);

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const clip = buildShorelineClip(augmented, geo)!;
    for (const [name, lat, lon] of [
      ['Blue Heron Lagoon', 42.34685, -82.95829],
      ['Lake Okonoka', 42.34113, -82.96215],
      ['Lake Muskoday', 42.34840, -82.96790],
      ['Lake Tacoma', 42.33442, -82.98905],
    ] as const) {
      const [e, n] = geo.toLocal({ lat, lon });
      expect(clip.isInWater(e, n), `${name} in waterMask`).toBe(true);
    }

    // Dry Belle Isle landmarks remain land
    for (const [name, lat, lon] of [
      ['Conservatory', 42.33726, -82.98420],
      ['Casino', 42.33457, -82.99545],
      ['Livingstone Lighthouse', 42.34702, -82.95430],
    ] as const) {
      const [e, n] = geo.toLocal({ lat, lon });
      expect(clip.isInWater(e, n), `${name} dry land`).toBe(false);
    }

    // Verify ShorelineMesh triangulates the hole-punched island cleanly
    const biOnly: ShorelineData = {
      lake: augmented.lake,
      bounds: augmented.bounds,
      islands: [augmented.islands![biIdx]!],
    };
    const group = buildShorelineGroup(biOnly, geo, undefined, isInBelleIsleLagoonWallMask);
    let meshCount = 0;
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshCount++;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i))).toBe(true);
      }
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    expect(meshCount).toBeGreaterThan(0);
  });

  it('builds a low-draw-call Belle Isle landmark group with tall sculpted monuments and valid normals', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const t0 = performance.now();
    const group = buildBelleIsleVisuals(geo, { value: 0 });
    const buildMs = performance.now() - t0;
    expect(buildMs).toBeLessThan(1500);

    let meshCount = 0;
    const heights = new Map<string, number>();
    const hitLandmarks = new Set<string>();
    const landmarkLocal = BELLE_ISLE_LANDMARKS.map((lm) => ({
      id: lm.id,
      enu: geo.toLocal({ lat: lm.lat, lon: lm.lon }),
    }));

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshCount++;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
        const nx = norm.getX(i);
        const ny = norm.getY(i);
        const nz = norm.getZ(i);
        const nLen = Math.hypot(nx, ny, nz);
        expect(Number.isFinite(nLen) && nLen >= 0.95 && nLen <= 1.05).toBe(true);
        const n = -z;
        for (const lm of landmarkLocal) {
          if (Math.hypot(x - lm.enu[0], n - lm.enu[1]) < 45) {
            hitLandmarks.add(lm.id);
            heights.set(lm.id, Math.max(heights.get(lm.id) ?? -Infinity, y));
          }
        }
      }
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });

    expect(meshCount).toBeGreaterThan(0);
    expect(meshCount).toBeLessThanOrEqual(17);
    expect(hitLandmarks.size).toBe(BELLE_ISLE_LANDMARKS.length);
    expect(heights.get('whitcomb-conservatory') ?? 0).toBeGreaterThan(24);
    expect(heights.get('livingstone-lighthouse') ?? 0).toBeGreaterThan(20);
    expect(heights.get('detroit-yacht-club') ?? 0).toBeGreaterThan(16.5);
    expect(heights.get('detroit-yacht-club') ?? 0).toBeLessThan(20.5);
  });

  it('keeps DYC geometry inside island[249] without overlapping real docks and renders stclair marina docks as timber', () => {
    const shore = loadStClairShoreline();
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const structures = shore.structures!;

    // Universal classifier in stclair.json tags all 9 DYC (180..186) & Boat Club (150..151) docks as timber
    const dockIndices = [150, 151, 180, 181, 182, 183, 184, 185, 186];
    for (const idx of dockIndices) {
      expect(structures[idx]!.kind, `struct[${idx}] classified as timber`).toBe('timber');
    }
    for (const concreteIdx of [149, 152, 168]) {
      expect(structures[concreteIdx]!.kind, `struct[${concreteIdx}] stays concrete`).not.toBe('timber');
    }

    // All DYC clubhouse & harbor-patio vertices sit strictly inside island[249],
    // and zero Belle Isle landmark vertices overlap the real DYC or Boat Club dock polygons.
    const dycIsland = shore.islands![249]!.outer;
    const dockPolys = dockIndices.map((idx) => structures[idx]!.outer);
    const dycCenter = geo.toLocal({ lat: 42.34893, lon: -82.97360 });
    const group = buildBelleIsleVisuals(geo, { value: 0 });
    let dycVertsChecked = 0;

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const n = -pos.getZ(i);
        const { lat, lon } = geo.toLatLon(x, n);
        if (Math.hypot(x - dycCenter[0], n - dycCenter[1]) <= 75) {
          dycVertsChecked++;
          expect(pointInRing(lat, lon, dycIsland), `DYC vertex (${lat.toFixed(5)},${lon.toFixed(5)}) inside island[249]`).toBe(true);
        }
        for (let d = 0; d < dockPolys.length; d++) {
          expect(
            pointInRing(lat, lon, dockPolys[d]!),
            `landmark vertex (${lat.toFixed(5)},${lon.toFixed(5)}) overlaps dock struct[${dockIndices[d]}]`,
          ).toBe(false);
        }
      }
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    });
    expect(dycVertsChecked).toBeGreaterThan(0);

    // ShorelineMesh automatically renders kind === 'timber' structures as weathered wood deck + fascia + pilings
    const augmented = augmentStClairShorelineForBelleIsle(shore);
    const shGroup = buildShorelineGroup(augmented, geo, undefined, isInBelleIsleLagoonWallMask);
    let timberDeck: THREE.Mesh | null = null;
    let timberFascia: THREE.Mesh | null = null;
    let timberPilings: THREE.Mesh | null = null;
    let hasConcreteStructures = false;

    shGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.name === 'shoreline-timber-deck') timberDeck = m;
      else if (m.name === 'shoreline-timber-fascia') timberFascia = m;
      else if (m.name === 'shoreline-timber-pilings') timberPilings = m;
      else if (!m.geometry.getAttribute('aSeawallUV')) {
        const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.count; i++) {
          if (pos.getY(i) > DECK_TOP_M + 0.02) {
            hasConcreteStructures = true;
            break;
          }
        }
      }
    });

    expect(timberDeck).not.toBeNull();
    expect(timberFascia).not.toBeNull();
    expect(timberPilings).not.toBeNull();
    expect(hasConcreteStructures).toBe(true);

    const checkMeshAttrs = (mesh: THREE.Mesh, requiredAttrs: string[]) => {
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const norm = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
      expect(pos.count).toBeGreaterThan(0);
      expect(norm.count).toBe(pos.count);
      for (const attrName of requiredAttrs) {
        const attr = mesh.geometry.getAttribute(attrName) as THREE.BufferAttribute;
        expect(attr, `${mesh.name} has ${attrName}`).toBeDefined();
        expect(attr.count).toBe(pos.count);
        for (let i = 0; i < attr.count; i++) {
          expect(Number.isFinite(attr.getX(i)) && Number.isFinite(attr.getY(i))).toBe(true);
        }
      }
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i))).toBe(true);
        const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
        expect(Number.isFinite(nLen) && nLen >= 0.95 && nLen <= 1.05).toBe(true);
      }
    };

    checkMeshAttrs(timberDeck!, ['aTimberUV', 'aTimberDir']);
    checkMeshAttrs(timberFascia!, ['aTimberWallUV']);
    checkMeshAttrs(timberPilings!, []);

    const tdPos = timberDeck!.geometry.getAttribute('position') as THREE.BufferAttribute;
    let tdMaxY = -Infinity;
    for (let i = 0; i < tdPos.count; i++) {
      tdMaxY = Math.max(tdMaxY, tdPos.getY(i));
    }
    expect(tdMaxY).toBeLessThan(DECK_TOP_M);
    expect(tdMaxY).toBeGreaterThan(1.0);

    shGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
        else m.material.dispose();
      }
    });
  });

  it('masks lagoon surfaces/roads/grass and landmark boxes without touching Detroit mainland or river channel', () => {
    // Blue Heron Lagoon water & urban slab suppression
    expect(isInBelleIsleLagoonWater(42.34685, -82.95829)).toBe(true);
    expect(isInBelleIsleLagoonWaterPadded(42.34685, -82.95829)).toBe(true);
    expect(isInBelleIsleSurfaceMask(42.3472, -82.9580, 0)).toBe(true);
    expect(isInBelleIsleSurfaceMask(42.3472, -82.9580, 8)).toBe(true);
    expect(isInBelleIsleRoadMask(42.34685, -82.95829, false)).toBe(true);
    expect(isInBelleIsleGrassMask(42.34685, -82.95829)).toBe(true);
    expect(belleIsleTerrainCap(42.34685, -82.95829)).toBeCloseTo(-1.1, 2);

    // Landmark building boxes suppressed
    expect(isInBelleIsleBuildingMask(42.34886, -82.97362, 11)).toBe(true); // DYC
    expect(isInBelleIsleBuildingMask(42.34018, -82.99382, 12)).toBe(true); // Boat Club
    expect(isInBelleIsleBuildingMask(42.33726, -82.98420, 6)).toBe(true); // Conservatory
    expect(isInBelleIsleBuildingMask(42.33486, -82.98326, 13)).toBe(true); // Dossin
    expect(isInBelleIsleBuildingMask(42.34702, -82.95430, 24)).toBe(true); // Livingstone Light

    // Detroit mainland (RenCen) & shipping channel completely untouched
    expect(isInBelleIsleBuildingMask(42.32895, -83.03985, 221)).toBe(false);
    expect(isInBelleIsleLagoonWaterPadded(42.332, -82.985)).toBe(false);
    expect(isInBelleIsleSurfaceMask(42.332, -82.985, 0)).toBe(false);
    expect(belleIsleTerrainCap(42.332, -82.985)).toBeNull();
  });

  it('keeps DepthField bathymetry physics non-navigable in Blue Heron Lagoon', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/stclair/manifest.json', import.meta.url), 'utf8'),
    ) as BathymetryManifest;
    const df = new DepthField(manifest);
    const tr = Math.floor((manifest.ulLat - 42.34685) / manifest.dLat / manifest.tileSize);
    const tc = Math.floor((-82.95829 - manifest.ulLon) / manifest.dLon / manifest.tileSize);
    for (const dr of [0, 1]) {
      for (const dc of [0, 1]) {
        const raw = readFileSync(new URL(`../../public/data/bathymetry/stclair/t_${tr + dr}_${tc + dc}.bin`, import.meta.url));
        df.setTile(tr + dr, tc + dc, new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2));
      }
    }

    // Still dry / non-navigable in sim-core DepthField
    expect(df.sampleElevation(42.34685, -82.95829)!).toBeGreaterThan(0);
    expect(df.sampleDepth(42.34685, -82.95829)!).toBeLessThanOrEqual(0);
  });
});
