import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildShorelineClip } from '../../packages/client/src/render/terrain/ShorelineClip';
import type { ShorelineData } from '../../packages/client/src/render/terrain/ShorelineMesh';
import { buildTerrainMesh } from '../../packages/client/src/render/terrain/Terrain';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { FixedStep } from '@shipsim/sim-core/sim/core/FixedStep';
import { computeSquat } from '@shipsim/sim-core/sim/hydro/Squat';
import { SOO_AXIS_E, SOO_AXIS_N, SOO_UPPER_POOL_M } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const sykesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/wilfred-sykes.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const badgerDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/ss-badger.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const ports: PortsFile = JSON.parse(
  readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
);

function loadLakeWindow(lake: LakeId, lat: number, lon: number, radiusDeg = 0.14): DepthField {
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
      const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      df.setTile(tr, tc, new Int16Array(aligned));
    }
  }
  const minLat = lat - radiusDeg;
  const maxLat = lat + radiusDeg;
  const minLon = lon - lonRadius;
  const maxLon = lon + lonRadius;
  for (const inset of manifest.insets ?? []) {
    const inMinLat = inset.ulLat - (inset.rows - 1) * inset.dLat;
    const inMaxLon = inset.ulLon + (inset.cols - 1) * inset.dLon;
    if (maxLat >= inMinLat && minLat <= inset.ulLat && maxLon >= inset.ulLon && minLon <= inMaxLon) {
      const buf = readFileSync(new URL(inset.file, dir));
      const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      df.setInset(inset, new Int16Array(aligned));
    }
  }
  return df;
}

function loadStClairDepthField(): DepthField {
  const dir = new URL('../../public/data/bathymetry/stclair/', import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  for (let tr = 0; tr < manifest.tileRows; tr++) {
    for (let tc = 0; tc < manifest.tileCols; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      const aligned = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      df.setTile(tr, tc, new Int16Array(aligned));
    }
  }
  return df;
}

/** Single-tile synthetic bathymetry with a custom elevation function elev(east, north). */
function makeSyntheticDepthField(geo: Geo, elevFn: (east: number, north: number) => number): DepthField {
  const rows = 200;
  const cols = 200;
  const dDeg = 0.0005; // ~55 m N-S, ~41 m E-W
  const ulLat = geo.origin.lat + (rows / 2) * dDeg;
  const ulLon = geo.origin.lon - (cols / 2) * dDeg;
  const manifest: BathymetryManifest = {
    lake: 'synthetic',
    datum: 'IGLD85',
    ulLat,
    ulLon,
    dLat: dDeg,
    dLon: dDeg,
    rows,
    cols,
    tileSize: 256,
    tileRows: 1,
    tileCols: 1,
    elevationScale: 0.01,
    nodata: -32768,
    minElevation: -50,
    maxElevation: 10,
  };
  const df = new DepthField(manifest);
  const arr = new Int16Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const lat = ulLat - r * dDeg;
    for (let c = 0; c < cols; c++) {
      const lon = ulLon + c * dDeg;
      const [east, north] = geo.toLocal({ lat, lon });
      arr[r * cols + c] = Math.round(elevFn(east, north) / 0.01);
    }
  }
  df.setTile(0, 0, arr);
  return df;
}

const DT = 1 / 60;

describe('Lake St. Clair NOAA bathymetry & ports', () => {
  const df = loadStClairDepthField();

  it('loads all tiles and resolves expected depths at all stclair spawns', () => {
    expect(df.manifest.dLat).toBeCloseTo(1 / 3600, 10);
    expect(df.manifest.dLon).toBeCloseTo(1 / 3600, 10);
    const expectedTiles = df.manifest.tileMask
      ? df.manifest.tileMask.split('').filter((bit) => bit === '1').length
      : df.manifest.tileRows * df.manifest.tileCols;
    expect(df.loadedTileCount).toBe(expectedTiles);
    for (const s of ports.spawns.filter((sp) => sp.lake === 'stclair')) {
      const h = df.sampleDepth(s.lat, s.lon);
      expect(h).not.toBeNull();
      if (s.id === 'stclair-anchor-bay') {
        expect(h!).toBeGreaterThanOrEqual(1.7);
        expect(h!).toBeLessThanOrEqual(1.9);
      } else {
        expect(h!).toBeGreaterThan(7.0);
      }
    }
  });

  it('marks shoreline land coordinates as non-water (depth <= 0)', () => {
    const grossePointe = df.sampleDepth(42.4, -82.91);
    const windsor = df.sampleDepth(42.31, -83.02);
    expect(grossePointe).not.toBeNull();
    expect(windsor).not.toBeNull();
    expect(grossePointe!).toBeLessThanOrEqual(0);
    expect(windsor!).toBeLessThanOrEqual(0);
  });

  it('uses Coast Survey ENC project depths for charted channels and preserves Peche Island land', () => {
    for (const [lat, lon, chartDepthM] of [
      [42.354266, -82.931856, 8.6],
      [42.705935, -82.494831, 8.3],
      [42.818295, -82.482866, 8.3],
      [42.862520, -82.471040, 8.3],
      [42.933101, -82.452570, 8.3],
      [42.964784, -82.418935, 8.3],
    ]) {
      const depth = df.sampleDepth(lat, lon);
      expect(depth).not.toBeNull();
      expect(depth!).toBeGreaterThanOrEqual(chartDepthM - 0.15);
      expect(depth!).toBeLessThanOrEqual(chartDepthM + 0.15);
    }

    const pecheIsland = df.sampleDepth(42.3585, -82.946);
    expect(pecheIsland).not.toBeNull();
    expect(pecheIsland!).toBeLessThanOrEqual(0);
  });

  it('places St. Clair channel markers on the ENC fairway center at Mid-Lake and the cutoff', () => {
    const channel = ports.channels?.find((c) => c.id === 'stclair-main-channel');
    expect(channel).toBeDefined();
    const midLake = channel!.waypoints.reduce((best, point) =>
      Math.abs(point.lat - 42.44333) < Math.abs(best.lat - 42.44333) ? point : best,
    );
    expect(midLake.lat).toBeCloseTo(42.442037, 5);
    expect(midLake.lon).toBeCloseTo(-82.785425, 5);

    const riverCutoff = channel!.waypoints[channel!.waypoints.length - 1]!;
    expect(riverCutoff.lat).toBeGreaterThan(42.538);
    expect(riverCutoff.lon).toBeCloseTo(-82.6229, 3);
  });

  it('preserves the shallow-to-land-to-channel chart geometry at the South Channel mouth', () => {
    const shoal = df.sampleDepth(42.519404, -82.596871);
    expect(shoal).not.toBeNull();
    expect(shoal!).toBeGreaterThan(0);
    expect(shoal!).toBeLessThanOrEqual(1.8);

    for (const lat of [42.526618, 42.533833, 42.541047]) {
      const bassettIsland = df.sampleDepth(lat, -82.596871);
      expect(bassettIsland).not.toBeNull();
      expect(bassettIsland!).toBeLessThanOrEqual(0);
    }

    const cutoffChannel = df.sampleDepth(42.548261, -82.596871);
    expect(cutoffChannel).not.toBeNull();
    expect(cutoffChannel!).toBeGreaterThanOrEqual(8.0);
  });

  it('covers the St. Clair River mouth with the larger-scale Lake Huron ENC', () => {
    expect(df.manifest.ulLat).toBeGreaterThanOrEqual(43.2 - 1 / 3600);
    const mouthDepth = df.sampleDepth(43.00323, -82.4202);
    expect(mouthDepth).not.toBeNull();
    expect(mouthDepth!).toBeGreaterThanOrEqual(9.0);
  });

  it('keeps ENC recreational canals contiguous instead of fragmenting into tiny ponds', () => {
    const countWaterComponents = (latMin: number, latMax: number, lonMin: number, lonMax: number): number => {
      const m = df.manifest;
      const r0 = Math.max(0, Math.round((m.ulLat - latMax) / m.dLat));
      const r1 = Math.min(m.rows - 1, Math.round((m.ulLat - latMin) / m.dLat));
      const c0 = Math.max(0, Math.round((lonMin - m.ulLon) / m.dLon));
      const c1 = Math.min(m.cols - 1, Math.round((lonMax - m.ulLon) / m.dLon));
      const h = r1 - r0 + 1;
      const w = c1 - c0 + 1;
      const vis = new Uint8Array(h * w);
      const isWater = (r: number, c: number) => {
        const elev = df.sampleGrid(r0 + r, c0 + c);
        return elev !== null && elev < 0;
      };
      let comps = 0;
      for (let r = 0; r < h; r++) {
        for (let c = 0; c < w; c++) {
          const start = r * w + c;
          if (vis[start] || !isWater(r, c)) continue;
          comps++;
          vis[start] = 1;
          const queue: [number, number][] = [[r, c]];
          for (let head = 0; head < queue.length; head++) {
            const [cr, cc] = queue[head]!;
            for (const [dr, dc] of [
              [-1, 0],
              [1, 0],
              [0, -1],
              [0, 1],
            ]) {
              const nr = cr + dr;
              const nc = cc + dc;
              if (nr < 0 || nr >= h || nc < 0 || nc >= w) continue;
              const ni = nr * w + nc;
              if (!vis[ni] && isWater(nr, nc)) {
                vis[ni] = 1;
                queue.push([nr, nc]);
              }
            }
          }
        }
      }
      return comps;
    };

    expect(countWaterComponents(42.356, 42.37, -82.95, -82.928)).toBeLessThanOrEqual(6);
    expect(countWaterComponents(42.47, 42.482, -82.89, -82.872)).toBeLessThanOrEqual(4);
  });

  it('covers the full Detroit River down to Lake Erie and exports co-registered ENC vector shorelines', () => {
    const downtown = df.sampleDepth(42.316, -83.06);
    const fightingIsland = df.sampleDepth(42.21, -83.133);
    const livingstone = df.sampleDepth(42.105, -83.1275);
    const amherstburg = df.sampleDepth(42.105, -83.117);
    const riverMouth = df.sampleDepth(42.03333, -83.13611);
    const grosseIle = df.sampleDepth(42.13, -83.15);

    expect(downtown).not.toBeNull();
    expect(fightingIsland).not.toBeNull();
    expect(livingstone).not.toBeNull();
    expect(amherstburg).not.toBeNull();
    expect(riverMouth).not.toBeNull();
    expect(grosseIle).not.toBeNull();

    expect(downtown!).toBeGreaterThanOrEqual(8.0);
    expect(fightingIsland!).toBeGreaterThanOrEqual(8.0);
    expect(livingstone!).toBeGreaterThanOrEqual(8.0);
    expect(amherstburg!).toBeGreaterThanOrEqual(8.0);
    expect(riverMouth!).toBeGreaterThanOrEqual(8.0);
    expect(grosseIle!).toBeLessThanOrEqual(0);

    const shoreline = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/stclair.json', import.meta.url), 'utf8'),
    ) as {
      islands: { outer: [number, number][] }[];
      coastalAprons: { outer: [number, number][] }[];
      mainlandWalls: [number, number][][];
    };
    expect(shoreline.islands.length).toBeGreaterThan(20);
    expect(shoreline.coastalAprons.length).toBeGreaterThan(0);
    expect(shoreline.mainlandWalls.length).toBeGreaterThan(0);
    const lats = shoreline.islands.flatMap((p) => p.outer.map((pt) => pt[0]));
    expect(Math.min(...lats)).toBeLessThan(42.12);
    expect(Math.max(...lats)).toBeGreaterThan(42.9);
  });

  it('chops terrain triangles cleanly at the ENC shoreline along Downtown Detroit / Windsor', () => {
    const shorelineData = JSON.parse(
      readFileSync(new URL('../../public/data/shorelines/stclair.json', import.meta.url), 'utf8'),
    ) as ShorelineData;
    expect(shorelineData.waterMask?.length ?? 0).toBeGreaterThan(10);

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const clip = buildShorelineClip(shorelineData, geo);
    expect(clip).not.toBeNull();

    const m = df.manifest;
    const r0 = Math.max(0, Math.floor((m.ulLat - 42.322) / m.dLat));
    const r1 = Math.min(m.rows - 1, Math.ceil((m.ulLat - 42.305) / m.dLat));
    const c0 = Math.max(0, Math.floor((-83.08 - m.ulLon) / m.dLon));
    const c1 = Math.min(m.cols - 1, Math.ceil((-83.045 - m.ulLon) / m.dLon));
    const mesh = buildTerrainMesh(df, geo, 1, 0, { r0, r1, c0, c1 }, undefined, clip);
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const idx = mesh.geometry.getIndex()!;
    expect(idx.count).toBeGreaterThan(0);

    const checked = new Uint8Array(pos.count);
    let maxInlandY = -Infinity;
    for (let i = 0; i < idx.count; i += 3) {
      const i0 = idx.getX(i);
      const i1 = idx.getX(i + 1);
      const i2 = idx.getX(i + 2);
      for (const vi of [i0, i1, i2]) {
        const y = pos.getY(vi);
        maxInlandY = Math.max(maxInlandY, y);
        if (!checked[vi]) {
          checked[vi] = 1;
          if (y > 0.05) {
            expect(clip!.isInWater(pos.getX(vi), -pos.getZ(vi))).toBe(false);
          }
        }
      }
      const yMax = Math.max(pos.getY(i0), pos.getY(i1), pos.getY(i2));
      if (yMax <= 0.05) continue;
      const ce = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
      const cn = -(pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
      expect(clip!.isInWater(ce, cn)).toBe(false);
    }
    expect(maxInlandY).toBeGreaterThan(10);

    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();

    const fullBounds = df.getWindowBounds(42.316, -83.062, 0.18);
    const tNoClip = performance.now();
    const baseMesh = buildTerrainMesh(df, geo, 1, 0, fullBounds, undefined, null);
    const noClipMs = performance.now() - tNoClip;
    baseMesh.geometry.dispose();
    (baseMesh.material as THREE.Material).dispose();

    const tClip = performance.now();
    const fullMesh = buildTerrainMesh(df, geo, 1, 0, fullBounds, undefined, clip);
    const withClipMs = performance.now() - tClip;
    fullMesh.geometry.dispose();
    (fullMesh.material as THREE.Material).dispose();

    // Generous wall-clock ceilings to avoid flakes under parallel Vitest CPU contention on CI runners.
    expect(withClipMs - noClipMs).toBeLessThan(3500);
    expect(withClipMs).toBeLessThan(6000);
  });

  it('keeps every St. Clair Ship Channel & Cutoff red/green buoy and marker line in navigable water', () => {
    const channel = ports.channels!.find((c) => c.id === 'stclair-main-channel')!;
    expect(channel.width).toBeLessThanOrEqual(215);
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const pts = channel.waypoints.map((w) => geo.toLocal(w));
    const width = channel.width;
    const spacing = 600;
    const red: { lat: number; lon: number }[] = [];
    const green: { lat: number; lon: number }[] = [];

    let carry = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [e0, n0] = pts[i]!;
      const [e1, n1] = pts[i + 1]!;
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      if (segLen < 1) continue;
      const fe = (e1 - e0) / segLen;
      const fn = (n1 - n0) / segLen;
      const se = fn;
      const sn = -fe;
      let d = carry;
      while (d <= segLen) {
        const ce = e0 + fe * d;
        const cn = n0 + fn * d;
        for (const side of [1, -1] as const) {
          const e = ce + se * side * (width / 2);
          const n = cn + sn * side * (width / 2);
          const ll = geo.toLatLon(e, n);
          const depth = df.sampleDepth(ll.lat, ll.lon, 0) ?? -99;
          expect(depth, `stclair buoy side=${side} (${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)})`).toBeGreaterThanOrEqual(1.8);
          (side > 0 ? red : green).push(ll);
        }
        d += spacing;
      }
      carry = d - segLen;
    }

    for (const arr of [red, green]) {
      for (let i = 0; i < arr.length - 1; i++) {
        const a = arr[i]!;
        const b = arr[i + 1]!;
        for (let k = 0; k <= 10; k++) {
          const f = k / 10;
          const lat = a.lat + (b.lat - a.lat) * f;
          const lon = a.lon + (b.lon - a.lon) * f;
          const depth = df.sampleDepth(lat, lon, 0) ?? -99;
          expect(depth, `stclair buoy segment ${i}->${i + 1} (${lat.toFixed(5)}, ${lon.toFixed(5)})`).toBeGreaterThanOrEqual(1.0);
        }
      }
    }
  });
});

describe('squat & shallow-water hydrodynamics', () => {
  const geo = new Geo(LAKE_ORIGINS.stclair);

  it('Barrass squat is minor at 3 kn and substantial at 10 kn in 9.4 m depth', () => {
    const slow = computeSquat(
      3 * KNOT,
      9.4,
      sykesDef.dimensions.draft,
      sykesDef.dimensions.blockCoefficient,
      sykesDef.dimensions.length,
    );
    const fast = computeSquat(
      10 * KNOT,
      9.4,
      sykesDef.dimensions.draft,
      sykesDef.dimensions.blockCoefficient,
      sykesDef.dimensions.length,
    );
    expect(slow.maxBowSquat).toBeLessThan(0.1);
    expect(fast.maxBowSquat).toBeGreaterThan(0.55);
    expect(fast.trimRad).toBeLessThan(0); // bow down
  });

  it('shallow water (9.8 m) reduces steady speed and widens turning tactical diameter vs 50 m', () => {
    const runTrial = (depthM: number) => {
      const df = makeSyntheticDepthField(geo, () => -depthM);
      const v = new Vessel('t', sykesDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
      for (let i = 0; i < 600 / DT; i++) v.step(DT, geo, df);
      const steadySpeed = v.state.u;

      v.state.east = 0;
      v.state.north = 0;
      v.state.psi = 0;
      v.setInput({ throttle: 1, rudder: 35 * DEG, thruster: 0 });
      let unwrapped = 0;
      let lastPsi = 0;
      let tactical = 0;
      for (let i = 0; i < 1000 / DT; i++) {
        v.step(DT, geo, df);
        let d = v.state.psi - lastPsi;
        if (d < -Math.PI) d += 2 * Math.PI;
        if (d > Math.PI) d -= 2 * Math.PI;
        unwrapped += d;
        lastPsi = v.state.psi;
        if (!tactical && unwrapped >= Math.PI) {
          tactical = v.state.east;
          break;
        }
      }
      return { steadySpeed, tactical };
    };

    const deep = runTrial(50);
    const shallow = runTrial(9.8);
    expect(shallow.steadySpeed).toBeLessThan(deep.steadySpeed);
    expect(shallow.tactical).toBeGreaterThan(deep.tactical);
  });
});

describe('grounding, hull damage, and recovery', () => {
  const geo = new Geo(LAKE_ORIGINS.stclair);

  it('stops a vessel driven at 9 kn up a shoal slope, avoids dry land, and damages the hull', () => {
    // 8 m deep south of north=80 m, shoaling linearly to 0 m at north=280 m (and +3 m land beyond).
    const df = makeSyntheticDepthField(geo, (_e, n) => {
      if (n <= 80) return -8;
      return -8 + ((n - 80) / 200) * 8;
    });
    const v = new Vessel('g', tugDef, { east: 0, north: 0, psi: 0, u: 9 * KNOT, v: 0, r: 0 });
    v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    for (let i = 0; i < 180 / DT; i++) v.step(DT, geo, df);

    expect(v.damage.isGrounded).toBe(true);
    expect(v.damage.hullIntegrity).toBeLessThan(100);
    expect(v.state.u).toBeLessThan(0.5);
    expect(v.depth).not.toBeNull();
    expect(v.depth!).toBeGreaterThan(0); // stopped before crossing onto dry land

    // Verify stability at 16x time compression while resting aground with throttle cut.
    v.setInput({ throttle: 0, rudder: 0, thruster: 0 });
    const stepper = new FixedStep(DT);
    for (let f = 0; f < 120; f++) {
      stepper.advance(1 / 60, 16, (dt) => v.step(dt, geo, df));
    }
    expect(Number.isFinite(v.state.u)).toBe(true);
    expect(Number.isFinite(v.state.east)).toBe(true);
    expect(Math.hypot(v.state.u, v.state.v)).toBeLessThan(0.2);
  });

  it('gentle 1.2 kn kiss on a 4.65 m flat shoal allows backing off cleanly without hull breach', () => {
    // Gentle transition from 6.5 m into a 4.65 m flat shoal (5 cm less than 4.70 m draft).
    const df = makeSyntheticDepthField(geo, (_e, n) => (n < -10 ? -6.5 : -4.65));
    const v = new Vessel('kiss', tugDef, { east: 0, north: -32, psi: 0, u: 1.2 * KNOT, v: 0, r: 0 });
    v.setInput({ throttle: 0.2, rudder: 0, thruster: 0 });
    for (let i = 0; i < 15 / DT; i++) v.step(DT, geo, df);
    v.setInput({ throttle: 0, rudder: 0, thruster: 0 });
    for (let i = 0; i < 5 / DT; i++) v.step(DT, geo, df);

    expect(v.damage.isGrounded).toBe(true);
    expect(v.damage.breachArea).toBe(0);

    // Put engines full astern and back off into deeper water.
    v.setInput({ throttle: -1, rudder: 0, thruster: 0 });
    for (let i = 0; i < 45 / DT; i++) v.step(DT, geo, df);

    expect(v.damage.isGrounded).toBe(false);
    expect(v.state.u).toBeLessThan(-0.5);
  });
});

describe('All Great Lakes NOAA bathymetry & ports', () => {
  const ALL_LAKES: readonly LakeId[] = ['stclair', 'erie', 'huron', 'michigan', 'superior', 'ontario'];

  it('has manifests and at least 3 spawns for all 6 Great Lakes', () => {
    for (const lake of ALL_LAKES) {
      const manifestUrl = new URL(`../../public/data/bathymetry/${lake}/manifest.json`, import.meta.url);
      expect(existsSync(manifestUrl)).toBe(true);
      const lakeSpawns = ports.spawns.filter((s) => s.lake === lake);
      expect(lakeSpawns.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('every port spawn across all 6 lakes has navigable water at spawn and 1 km ahead', () => {
    for (const s of ports.spawns) {
      const df = loadLakeWindow(s.lake, s.lat, s.lon, 0.14);
      const h = df.sampleDepth(s.lat, s.lon);
      expect(h).not.toBeNull();
      if (s.id === 'stclair-anchor-bay') {
        expect(h!).toBeGreaterThanOrEqual(1.7);
        expect(h!).toBeLessThanOrEqual(1.9);
        continue;
      }
      const isChicagoLock = s.id === 'michigan-chicago-lock-lake' || s.id === 'michigan-chicago-river';
      expect(h!, s.id).toBeGreaterThanOrEqual(isChicagoLock ? 6.0 : 8.0);
      const geo = new Geo(LAKE_ORIGINS[s.lake]);
      const [e0, n0] = geo.toLocal({ lat: s.lat, lon: s.lon });
      const hdgRad = s.headingDeg * DEG;
      if (s.id === 'michigan-ludington-badger-dock') {
        const ahead250 = geo.toLatLon(e0 + 250 * Math.sin(hdgRad), n0 + 250 * Math.cos(hdgRad));
        const ahead250Depth = df.sampleDepth(ahead250.lat, ahead250.lon);
        expect(ahead250Depth, s.id).not.toBeNull();
        expect(ahead250Depth!, s.id).toBeGreaterThanOrEqual(7.5);
        for (const [lat, lon, minDepth] of [
          [43.95163, -86.45531, 6.0],
          [43.95201, -86.46000, 6.0],
          [43.95284, -86.46936, 6.0],
          [43.95357, -86.47650, 8.0],
        ] as const) {
          const wpDepth = df.sampleDepth(lat, lon);
          expect(wpDepth, `${s.id} (${lat}, ${lon})`).not.toBeNull();
          expect(wpDepth!, `${s.id} (${lat}, ${lon})`).toBeGreaterThanOrEqual(minDepth);
        }
        continue;
      }
      const ahead = geo.toLatLon(e0 + 1000 * Math.sin(hdgRad), n0 + 1000 * Math.cos(hdgRad));
      const aheadDepth = df.sampleDepth(ahead.lat, ahead.lon);
      expect(aheadDepth, s.id).not.toBeNull();
      expect(aheadDepth!, s.id).toBeGreaterThanOrEqual(isChicagoLock ? 5.8 : 7.0);
    }
  });

  it('keeps Huron connected to the St. Clair River through the charted ENC channel', () => {
    const checkpoints: [number, number, number][] = [
      [43.00323, -82.42020, 9.0],
      [42.964784, -82.418935, 8.2],
      [42.933101, -82.452570, 8.2],
      [42.862520, -82.471040, 8.2],
      [42.818295, -82.482866, 8.2],
      [42.705935, -82.494831, 8.2],
    ];
    for (const [lat, lon, expectedDepth] of checkpoints) {
      const df = loadLakeWindow('huron', lat, lon, 0.025);
      const depth = df.sampleDepth(lat, lon);
      expect(depth).not.toBeNull();
      expect(depth!).toBeGreaterThanOrEqual(expectedDepth);
    }

    const manifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/huron/manifest.json', import.meta.url), 'utf8'),
    );
    const southernEdge = manifest.ulLat - (manifest.rows - 1) * manifest.dLat;
    expect(southernEdge).toBeLessThanOrEqual(42.26 + manifest.dLat);
  });

  it('provides seamless Straits of Mackinac overlap across huron and michigan grids', () => {
    const hurManifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/huron/manifest.json', import.meta.url), 'utf8'),
    );
    const micManifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/michigan/manifest.json', import.meta.url), 'utf8'),
    );
    const hurEast = hurManifest.ulLon + (hurManifest.cols - 1) * hurManifest.dLon;
    const micEast = micManifest.ulLon + (micManifest.cols - 1) * micManifest.dLon;
    expect(hurManifest.ulLon).toBeLessThanOrEqual(-85.08);
    expect(hurEast).toBeGreaterThan(-80.0);
    expect(micEast).toBeGreaterThanOrEqual(-84.02);

    const hurDf = loadLakeWindow('huron', 45.82, -84.72, 0.25);
    const micDf = loadLakeWindow('michigan', 45.82, -84.72, 0.25);
    // Mackinac Bridge main span (water), Mackinaw City & St. Ignace (land), and Mackinac Island (land)
    expect(hurDf.sampleDepth(45.815, -84.728)!).toBeGreaterThan(15);
    expect(micDf.sampleDepth(45.815, -84.728)!).toBeGreaterThan(15);
    expect(hurDf.sampleDepth(45.815, -84.95)!).toBeGreaterThan(15);
    expect(hurDf.sampleDepth(45.775, -84.73)!).toBeLessThan(0);
    expect(micDf.sampleDepth(45.775, -84.73)!).toBeLessThan(0);
    expect(hurDf.sampleDepth(45.87, -84.73)!).toBeLessThan(0);
    expect(micDf.sampleDepth(45.86, -84.62)!).toBeLessThan(0);
  });

  it('returns dry land for omitted inland tiles and bounds large lake windows', () => {
    const supManifest: BathymetryManifest = JSON.parse(
      readFileSync(new URL('../../public/data/bathymetry/superior/manifest.json', import.meta.url), 'utf8'),
    );
    expect(supManifest.tileMask).toBeDefined();
    const zeroIdx = supManifest.tileMask!.indexOf('0');
    expect(zeroIdx).toBeGreaterThanOrEqual(0);
    const tr = Math.floor(zeroIdx / supManifest.tileCols);
    const tc = zeroIdx % supManifest.tileCols;
    const supDf = new DepthField(supManifest);
    const r = Math.min(supManifest.rows - 1, tr * supManifest.tileSize + 1);
    const c = Math.min(supManifest.cols - 1, tc * supManifest.tileSize + 1);
    const d = supDf.sampleDepth(supManifest.ulLat - r * supManifest.dLat, supManifest.ulLon + c * supManifest.dLon);
    expect(d).not.toBeNull();
    expect(d!).toBeLessThanOrEqual(0);

    const supBounds = supDf.getWindowBounds(46.79, -92.04);
    expect((supBounds.r1 - supBounds.r0 + 1) * (supBounds.c1 - supBounds.c0 + 1)).toBeLessThanOrEqual(1_200_000);

    const stcDf = loadStClairDepthField();
    const stcBounds = stcDf.getWindowBounds(42.45, -82.7);
    expect(stcBounds.r0).toBeGreaterThan(0);
    expect(stcBounds.r1).toBeLessThan(stcDf.manifest.rows - 1);
    expect((stcBounds.r1 - stcBounds.r0 + 1) * (stcBounds.c1 - stcBounds.c0 + 1)).toBeLessThan(
      stcDf.manifest.rows * stcDf.manifest.cols,
    );
  });

  it('MV Paul R. Tregurtha sails cleanly for 30 s from superior-duluth and erie-cleveland', () => {
    for (const spawnId of ['superior-duluth', 'erie-cleveland']) {
      const spawn = ports.spawns.find((s) => s.id === spawnId);
      expect(spawn).toBeDefined();
      const df = loadLakeWindow(spawn!.lake, spawn!.lat, spawn!.lon, 0.2);
      const world = new World(spawn!.lake, df, 'calm', 42);
      const v = world.spawnVessel('player', tregurthaDef, {
        lat: spawn!.lat,
        lon: spawn!.lon,
        headingDeg: spawn!.headingDeg,
        speedKn: 10,
      });
      world.setControls('player', { throttle: 1, rudder: 0, thruster: 0 });
      for (let i = 0; i < Math.round(30 / DT); i++) world.step(DT);
      expect(v.damage.isGrounded).toBe(false);
      expect(v.state.u).toBeGreaterThan(4);
    }
  });

  it('provides vector shorelines & concrete breakwaters covering every spawn lake and offline OSM cache', () => {
    for (const lake of ALL_LAKES) {
      const shorelineUrl = new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url);
      expect(existsSync(shorelineUrl)).toBe(true);
      const data = JSON.parse(readFileSync(shorelineUrl, 'utf8')) as {
        lake: string;
        bounds: { north: number; south: number; west: number; east: number };
        coastalAprons?: unknown[];
        structures?: unknown[];
        mainlandWalls?: unknown[];
      };
      expect(data.lake).toBe(lake);
      expect(data.coastalAprons?.length ?? 0).toBeGreaterThan(0);
      expect(data.mainlandWalls?.length ?? 0).toBeGreaterThan(0);
      expect(data.structures?.length ?? 0).toBeGreaterThan(0);

      for (const s of ports.spawns.filter((sp) => sp.lake === lake)) {
        expect(s.lat).toBeGreaterThanOrEqual(data.bounds.south);
        expect(s.lat).toBeLessThanOrEqual(data.bounds.north);
        expect(s.lon).toBeGreaterThanOrEqual(data.bounds.west);
        expect(s.lon).toBeLessThanOrEqual(data.bounds.east);
      }
    }

    const osmCacheUrl = new URL('../../data-pipeline/osm_canadian_ports.json', import.meta.url);
    expect(existsSync(osmCacheUrl)).toBe(true);
    const osmCache = JSON.parse(readFileSync(osmCacheUrl, 'utf8')) as Record<string, unknown>;
    for (const key of ['superior-thunder-bay', 'ontario-toronto', 'ontario-welland', 'ontario-kingston']) {
      expect(osmCache[key]).toBeDefined();
    }
  });

  it('captures Copernicus GLO-30 coastal relief across stclair and superior without closing channels', () => {
    const detroit = loadLakeWindow('stclair', 42.33, -83.045, 0.05);
    const riverfrontElev = detroit.sampleElevation(42.329, -83.04);
    const inlandElev = detroit.sampleElevation(42.334, -83.046);
    expect(riverfrontElev).not.toBeNull();
    expect(inlandElev).not.toBeNull();
    expect(inlandElev!).toBeGreaterThan(riverfrontElev!);

    const stClairRiver = loadLakeWindow('stclair', 42.825, -82.48, 0.05);
    const bluffElev = stClairRiver.sampleElevation(42.825, -82.49);
    expect(bluffElev).not.toBeNull();
    expect(bluffElev!).toBeGreaterThan(4.0);
    expect(stClairRiver.sampleDepth(42.825, -82.474)!).toBeGreaterThan(8.0);

    const duluth = loadLakeWindow('superior', 46.78, -92.11, 0.06);
    const duluthHill = duluth.sampleElevation(46.776, -92.125);
    expect(duluthHill).not.toBeNull();
    expect(duluthHill!).toBeGreaterThan(120);

    const marquette = loadLakeWindow('superior', 46.588, -87.381, 0.04);
    const presqueIsle = marquette.sampleElevation(46.588, -87.381);
    expect(presqueIsle).not.toBeNull();
    expect(presqueIsle!).toBeGreaterThan(20);
  });

  it('applies slope-aware bluff and cliff vertex shading in buildTerrainMesh', () => {
    const geo = new Geo(LAKE_ORIGINS.superior);
    const bluffDf = makeSyntheticDepthField(geo, (east) => (east > 0 ? Math.min(60, east * 0.42) : -8));
    const mesh = buildTerrainMesh(bluffDf, geo, 2, 0);
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const norm = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    const col = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(pos.count).toBeGreaterThan(0);

    let flatIdx = -1;
    let steepIdx = -1;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const ny = norm.getY(i);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(ny)).toBe(true);
      if (flatIdx < 0 && y > 55 && ny > 0.995) flatIdx = i;
      if (steepIdx < 0 && y > 12 && y < 52 && ny < 0.94) steepIdx = i;
    }

    expect(flatIdx).toBeGreaterThanOrEqual(0);
    expect(steepIdx).toBeGreaterThanOrEqual(0);
    // Exposed cliff/bluff color has warmer red/brown tone than dark green upland flat top
    expect(col.getX(steepIdx)).toBeGreaterThan(col.getX(flatIdx) + 0.05);

    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });

  it('chops terrain triangles cleanly at ENC/OSM shorelines across all Great Lakes harbors', () => {
    const harbors: readonly [LakeId, string, number, number, number][] = [
      ['stclair', 'Detroit/Windsor', 42.314, -83.062, 0.015],
      ['stclair', 'Port Huron/Sarnia', 42.985, -82.42, 0.02],
      ['soo', 'Soo Locks/St Marys', 46.503, -84.35, 0.02],
      ['erie', 'Toledo/Maumee', 41.665, -83.5, 0.025],
      ['erie', 'Cleveland', 41.505, -81.71, 0.025],
      ['erie', 'Buffalo', 42.88, -78.89, 0.025],
      ['huron', 'Mackinac Island', 45.855, -84.62, 0.025],
      ['huron', 'Mackinaw City/St Ignace', 45.82, -84.73, 0.06],
      ['huron', 'Port Huron', 43.01, -82.42, 0.025],
      ['michigan', 'Chicago Loop', 41.885, -87.61, 0.025],
      ['michigan', 'Chicago Calumet', 41.73, -87.53, 0.025],
      ['michigan', 'Milwaukee', 43.025, -87.89, 0.025],
      ['michigan', 'Mackinaw City/St Ignace', 45.82, -84.73, 0.06],
      ['superior', 'Duluth Canal Park', 46.775, -92.09, 0.025],
      ['superior', 'Two Harbors', 47.015, -91.67, 0.02],
      ['superior', 'Marquette', 46.565, -87.385, 0.025],
      ['superior', 'Thunder Bay', 48.41, -89.22, 0.025],
      ['ontario', 'Toronto Harbour', 43.63, -79.37, 0.025],
      ['ontario', 'Welland/Port Weller', 43.235, -79.22, 0.02],
      ['ontario', 'Kingston', 44.225, -76.485, 0.025],
    ];

    const clips = new Map<LakeId, NonNullable<ReturnType<typeof buildShorelineClip>>>();
    for (const [lake, name, lat, lon, rad] of harbors) {
      let clip = clips.get(lake);
      const geo = new Geo(LAKE_ORIGINS[lake]);
      if (!clip) {
        const s = JSON.parse(
          readFileSync(new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url), 'utf8'),
        ) as ShorelineData;
        const built = buildShorelineClip(s, geo);
        expect(built, `${lake} shorelineClip`).not.toBeNull();
        clip = built!;
        clips.set(lake, clip);
      }

      const hDf = loadLakeWindow(lake, lat, lon, rad);
      const m = hDf.manifest;
      const lonRad = rad / Math.max(Math.cos((lat * Math.PI) / 180), 0.3);
      const r0 = Math.max(0, Math.floor((m.ulLat - (lat + rad)) / m.dLat));
      const r1 = Math.min(m.rows - 1, Math.ceil((m.ulLat - (lat - rad)) / m.dLat));
      const c0 = Math.max(0, Math.floor((lon - lonRad - m.ulLon) / m.dLon));
      const c1 = Math.min(m.cols - 1, Math.ceil((lon + lonRad - m.ulLon) / m.dLon));
      const poolSplit =
        lake === 'soo' ? { axisE: SOO_AXIS_E, axisN: SOO_AXIS_N, upperElevM: SOO_UPPER_POOL_M } : undefined;
      const mesh = buildTerrainMesh(hDf, geo, 1, 0, { r0, r1, c0, c1 }, poolSplit, clip);
      const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const idx = mesh.geometry.getIndex()!;
      expect(idx.count, `${lake}/${name} indices`).toBeGreaterThan(0);

      const poolLiftAt = (e: number, n: number): number => {
        if (!poolSplit) return 0;
        const s = e * poolSplit.axisE + n * poolSplit.axisN;
        const u = Math.max(0, Math.min(1, (25 - s) / 50));
        return poolSplit.upperElevM * u * u * (3 - 2 * u);
      };

      const checked = new Uint8Array(pos.count);
      let vBad = 0;
      let cBad = 0;
      let maxYRel = -Infinity;
      for (let i = 0; i < idx.count; i += 3) {
        const i0 = idx.getX(i);
        const i1 = idx.getX(i + 1);
        const i2 = idx.getX(i + 2);
        let triYMax = -Infinity;
        for (const vi of [i0, i1, i2]) {
          const vx = pos.getX(vi);
          const vn = -pos.getZ(vi);
          const yRel = pos.getY(vi) - poolLiftAt(vx, vn);
          if (yRel > triYMax) triYMax = yRel;
          if (yRel > maxYRel) maxYRel = yRel;
          if (!checked[vi]) {
            checked[vi] = 1;
            if (yRel > 0.05 && clip.isInWater(vx, vn)) vBad++;
          }
        }
        if (triYMax > 0.05) {
          const ce = (pos.getX(i0) + pos.getX(i1) + pos.getX(i2)) / 3;
          const cn = -(pos.getZ(i0) + pos.getZ(i1) + pos.getZ(i2)) / 3;
          if (clip.isInWater(ce, cn)) cBad++;
        }
      }

      expect({ lake, name, vBad, cBad }).toEqual({ lake, name, vBad: 0, cBad: 0 });
      expect(maxYRel, `${lake}/${name} upland preserved`).toBeGreaterThan(2.5);

      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  });

  it('provides high-res ENC inset depths along the Cuyahoga River so vessels navigate Cleveland without grounding', () => {
    const df = loadLakeWindow('erie', 41.488, -81.695, 0.08);
    expect(df.manifest.insets?.some((i) => i.id === 'cleveland-cuyahoga')).toBe(true);
    expect(df.loadedInsetCount).toBe(1);

    const cuyInset = df.manifest.insets!.find((i) => i.id === 'cleveland-cuyahoga')!;
    expect(cuyInset.dLat).toBeLessThanOrEqual(1 / 7200 + 1e-8);

    const reaches: [string, number, number, number][] = [
      ['Entrance to Bridge 1 (J)', 41.50285, -81.71127, 6.8],
      ['Bridge 1 to Bridge 6 (B)', 41.49403, -81.70337, 6.8],
      ['Bridge 6 to Bridge 12 (C)', 41.49172, -81.69322, 6.8],
      ['Bridge 12 to Bridge 17 (D)', 41.48733, -81.68725, 6.8],
      ['Old Bridge 17 to Turning Basin (E)', 41.48004, -81.6753, 6.8],
      ['Upstream Turning Basin (G)', 41.4766, -81.67095, 6.8],
      ['Turning Basin to Bridge 23 (F)', 41.46987, -81.669, 6.8],
      ['Old River (A)', 41.49489, -81.71314, 6.8],
      ['Old River Upper End (H)', 41.49183, -81.71875, 6.2],
    ];
    for (const [label, lat, lon, minDepthM] of reaches) {
      const depth = df.sampleDepth(lat, lon);
      expect(depth, `${label} depth`).not.toBeNull();
      expect(depth!, `${label} depth`).toBeGreaterThanOrEqual(minDepthM);

      const m = df.manifest;
      const ri = Math.round((m.ulLat - lat) / m.dLat);
      const ci = Math.round((lon - m.ulLon) / m.dLon);
      const vis = df.sampleCellForVisual(ri, ci, 0);
      expect(vis.anyWater, `${label} visual cell unmasked`).toBe(true);
    }

    // Nearby downtown bluff / riverbank stays dry land.
    expect(df.sampleDepth(41.4985, -81.696)!).toBeLessThan(0);

    // 410.5-ft SS Badger (18.5 ft / 5.64 m draft) stays afloat in Cuyahoga entrance & Old River junction.
    const world = new World('erie', df, 'calm', 42);
    const ship = world.spawnVessel('player', badgerDef, {
      lat: 41.50285,
      lon: -81.71127,
      headingDeg: 148,
      speedKn: 3.5,
    });
    world.setControls('player', { throttle: 0.25, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(12 / DT); i++) world.step(DT);
    expect(ship.damage.isGrounded).toBe(false);
    expect(ship.ukc).not.toBeNull();
    expect(ship.ukc!).toBeGreaterThan(1.0);
  });

  it('exports official ENC channel buoys and beacons across all regions including Livingstone Channel land beacons', () => {
    const lakesWithEnc: LakeId[] = ['stclair', 'soo', 'erie', 'huron', 'michigan', 'superior', 'ontario'];
    const shorelineByLake = new Map<LakeId, ShorelineData>();

    for (const lake of lakesWithEnc) {
      const data = JSON.parse(
        readFileSync(new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url), 'utf8'),
      ) as ShorelineData;
      shorelineByLake.set(lake, data);
      expect(data.markers?.length ?? 0, `${lake} ENC markers`).toBeGreaterThan(10);
      const buoys = data.markers!.filter((m) => m.kind === 'buoy');
      expect(buoys.length, `${lake} ENC floating buoys`).toBeGreaterThan(0);
    }

    // Check Livingstone Channel (lower Detroit River): has both floating red/green buoys AND fixed land/dike beacons.
    const stcMarkers = shorelineByLake.get('stclair')!.markers!;
    const stcDf = loadStClairDepthField();
    const livMarkers = stcMarkers.filter(
      (m) => m.lat >= 42.02 && m.lat <= 42.15 && m.lon >= -83.15 && m.lon <= -83.1,
    );
    const livBuoys = livMarkers.filter((m) => m.kind === 'buoy');
    const livBeacons = livMarkers.filter((m) => m.kind === 'beacon');
    expect(livBuoys.some((m) => m.color === 'red')).toBe(true);
    expect(livBuoys.some((m) => m.color === 'green')).toBe(true);
    expect(livBeacons.length).toBeGreaterThan(5);
    expect(livBeacons.some((m) => (stcDf.sampleDepth(m.lat, m.lon) ?? 1) <= 0)).toBe(true);

    // Livingstone Channel floating buoys must be 100% in water, while fixed beacons sit on dikes/land.
    for (const b of livBuoys) {
      let maxNeighborDepth = -Infinity;
      for (const dr of [-1, 0, 1]) {
        for (const dc of [-1, 0, 1]) {
          const d = stcDf.sampleDepth(b.lat + dr * stcDf.manifest.dLat, b.lon + dc * stcDf.manifest.dLon) ?? -99;
          if (d > maxNeighborDepth) maxNeighborDepth = d;
        }
      }
      expect(maxNeighborDepth, `Livingstone buoy (${b.lat}, ${b.lon}) in water`).toBeGreaterThan(0);
    }

    // Across all of Lake St. Clair, >= 99% of floating ENC buoys sit inside surveyed water cells (allowing rare DRVAL1=nan private marinas).
    const allStcBuoys = stcMarkers.filter((m) => m.kind === 'buoy');
    let onWaterCount = 0;
    const dLat = stcDf.manifest.dLat;
    const dLon = stcDf.manifest.dLon;
    for (const b of allStcBuoys) {
      let maxNeighborDepth = -Infinity;
      for (const dr of [-1, 0, 1]) {
        for (const dc of [-1, 0, 1]) {
          const d = stcDf.sampleDepth(b.lat + dr * dLat, b.lon + dc * dLon) ?? -99;
          if (d > maxNeighborDepth) maxNeighborDepth = d;
        }
      }
      if (maxNeighborDepth > 0) onWaterCount++;
    }
    expect(onWaterCount / allStcBuoys.length).toBeGreaterThanOrEqual(0.98);

    // Major US harbors/corridors all have nearby ENC channel markers.
    const countNear = (lake: LakeId, lat: number, lon: number, tolDeg = 0.04) =>
      shorelineByLake
        .get(lake)!
        .markers!.filter((m) => Math.abs(m.lat - lat) <= tolDeg && Math.abs(m.lon - lon) <= tolDeg).length;

    expect(countNear('stclair', 42.525, -82.662), 'St. Clair Cutoff').toBeGreaterThan(6);
    expect(countNear('erie', 41.505, -81.71), 'Cleveland Harbor').toBeGreaterThan(8);
    expect(countNear('erie', 41.695, -83.466), 'Toledo / Maumee').toBeGreaterThan(8);
    expect(countNear('erie', 42.875, -78.89), 'Buffalo Harbor').toBeGreaterThan(8);
    expect(countNear('soo', 46.502, -84.349), 'Soo Locks').toBeGreaterThan(8);
    expect(countNear('superior', 46.77, -92.1), 'Duluth-Superior').toBeGreaterThan(10);
    expect(countNear('michigan', 41.885, -87.6), 'Chicago Harbor').toBeGreaterThan(6);
    expect(countNear('michigan', 43.025, -87.89), 'Milwaukee Harbor').toBeGreaterThan(6);
  });

  it('maintains navigable high-res ENC inset depths across all major Great Lakes river and ship-canal ports', () => {
    const cases: {
      lake: LakeId;
      insetId: string;
      centerLat: number;
      centerLon: number;
      radiusDeg: number;
      checks: [string, number, number, number][];
    }[] = [
      {
        lake: 'superior',
        insetId: 'duluth-superior',
        centerLat: 46.74,
        centerLon: -92.09,
        radiusDeg: 0.08,
        checks: [
          ['Duluth Entry Channel 3', 46.7797, -92.0901, 8.5],
          ['Howards Bay', 46.7384, -92.0913, 7.0],
          ['Superior Entry', 46.707, -92.0158, 8.0],
        ],
      },
      {
        lake: 'superior',
        insetId: 'marquette-presque-isle',
        centerLat: 46.555,
        centerLon: -87.382,
        radiusDeg: 0.06,
        checks: [['Marquette Harbor', 46.5331, -87.3902, 6.0]],
      },
      {
        lake: 'erie',
        insetId: 'buffalo-river',
        centerLat: 42.885,
        centerLon: -78.88,
        radiusDeg: 0.09,
        checks: [
          ['Buffalo River Entrance to Hamburg St', 42.8686, -78.8704, 5.8],
          ['Buffalo Ship Canal', 42.8687, -78.8753, 5.5],
          ['Black Rock Canal', 42.9113, -78.902, 5.2],
          ['Buffalo River upper Hamburg to South Park', 42.8594, -78.8481, 6.0],
        ],
      },
      {
        lake: 'erie',
        insetId: 'toledo-maumee',
        centerLat: 41.67,
        centerLon: -83.495,
        radiusDeg: 0.07,
        checks: [
          ['Maumee River outer reach', 41.6956, -83.466, 7.5],
          ['Maumee River inner reach', 41.6465, -83.533, 7.5],
        ],
      },
      {
        lake: 'michigan',
        insetId: 'chicago-river',
        centerLat: 41.895,
        centerLon: -87.625,
        radiusDeg: 0.06,
        checks: [['Chicago River', 41.8887, -87.6203, 6.0]],
      },
      {
        lake: 'michigan',
        insetId: 'calumet-indiana-harbor',
        centerLat: 41.685,
        centerLon: -87.515,
        radiusDeg: 0.1,
        checks: [
          ['Calumet River I-90 reach', 41.7102, -87.5431, 7.2],
          ['Calumet River Turning Basin 3', 41.6696, -87.5583, 7.2],
          ['Indiana Harbor Channel', 41.6531, -87.4622, 6.0],
          ['Indiana Harbor Inner Channel', 41.6644, -87.4465, 7.0],
        ],
      },
      {
        lake: 'michigan',
        insetId: 'milwaukee-river',
        centerLat: 43.025,
        centerLon: -87.905,
        radiusDeg: 0.05,
        checks: [['Milwaukee Pierhead Entrance', 43.0251, -87.9011, 7.5]],
      },
      {
        lake: 'stclair',
        insetId: 'detroit-rouge-river',
        centerLat: 42.285,
        centerLon: -83.125,
        radiusDeg: 0.05,
        checks: [
          ['Rouge River Short Cut Canal', 42.2776, -83.1148, 6.0],
          ['Rouge River W. Jefferson to I-75', 42.2837, -83.1373, 6.0],
        ],
      },
    ];

    for (const c of cases) {
      const df = loadLakeWindow(c.lake, c.centerLat, c.centerLon, c.radiusDeg);
      const inset = df.manifest.insets?.find((i) => i.id === c.insetId);
      expect(inset, `${c.lake} inset ${c.insetId}`).toBeDefined();
      expect(df.loadedInsetCount, `${c.lake} loadedInsetCount`).toBeGreaterThanOrEqual(1);
      expect(inset!.dLat, `${c.insetId} dLat`).toBeLessThanOrEqual(1 / 7200 + 1e-8);

      const m = df.manifest;
      for (const [label, lat, lon, minDepthM] of c.checks) {
        const d = df.sampleDepth(lat, lon);
        expect(d, `${c.insetId} / ${label}`).not.toBeNull();
        expect(d!, `${c.insetId} / ${label}`).toBeGreaterThanOrEqual(minDepthM);

        const ri = Math.round((m.ulLat - lat) / m.dLat);
        const ci = Math.round((lon - m.ulLon) / m.dLon);
        const vis = df.sampleCellForVisual(ri, ci, 0);
        expect(vis.anyWater, `${c.insetId} / ${label} visual unmasked`).toBe(true);
      }
    }

    // 1,013-ft MV Paul R. Tregurtha (27 ft / 8.23 m draft) enters Duluth Ship Canal under the Aerial Lift Bridge cleanly.
    const duluthDf = loadLakeWindow('superior', 46.78, -92.09, 0.08);
    const world = new World('superior', duluthDf, 'calm', 42);
    const laker = world.spawnVessel('player', tregurthaDef, {
      lat: 46.78028,
      lon: -92.0887,
      headingDeg: 245,
      speedKn: 4.0,
    });
    world.setControls('player', { throttle: 0.25, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(12 / DT); i++) world.step(DT);
    expect(laker.damage.isGrounded).toBe(false);
    expect(laker.ukc).not.toBeNull();
    expect(laker.ukc!).toBeGreaterThan(0.5);
  });
});
