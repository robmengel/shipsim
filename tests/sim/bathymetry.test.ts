import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildTerrainMesh } from '../../src/render/terrain/Terrain';
import { DEG, KNOT } from '../../src/shared/units';
import { DepthField, type BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { FixedStep } from '../../src/sim/core/FixedStep';
import { computeSquat } from '../../src/sim/hydro/Squat';
import { Vessel } from '../../src/sim/vessel/Vessel';
import type { VesselDefinition } from '../../src/sim/vessel/VesselDefinition';
import { World } from '../../src/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '../../src/sim/world/Geo';
import type { PortsFile } from '../../src/sim/world/Ports';

const def: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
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
});

describe('squat & shallow-water hydrodynamics', () => {
  const geo = new Geo(LAKE_ORIGINS.stclair);

  it('Barrass squat is minor at 3 kn and substantial at 10 kn in 2.3 m depth', () => {
    const slow = computeSquat(3 * KNOT, 2.3, def.dimensions.draft, def.dimensions.blockCoefficient, def.dimensions.length);
    const fast = computeSquat(10 * KNOT, 2.3, def.dimensions.draft, def.dimensions.blockCoefficient, def.dimensions.length);
    expect(slow.maxBowSquat).toBeLessThan(0.1);
    expect(fast.maxBowSquat).toBeGreaterThan(0.55);
    expect(fast.trimRad).toBeLessThan(0); // bow down
  });

  it('shallow water (2.4 m) reduces steady speed and widens turning tactical diameter vs 50 m', () => {
    const runTrial = (depthM: number) => {
      const df = makeSyntheticDepthField(geo, () => -depthM);
      const v = new Vessel('t', def, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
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
      for (let i = 0; i < 400 / DT; i++) {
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
    const shallow = runTrial(2.4);
    expect(shallow.steadySpeed).toBeLessThan(deep.steadySpeed);
    expect(shallow.tactical).toBeGreaterThan(deep.tactical);
  });
});

describe('grounding, hull damage, and recovery', () => {
  const geo = new Geo(LAKE_ORIGINS.stclair);

  it('stops a vessel driven at 9 kn up a shoal slope, avoids dry land, and damages the hull', () => {
    // 5 m deep south of north=80 m, shoaling linearly to 0 m at north=280 m (and +3 m land beyond).
    const df = makeSyntheticDepthField(geo, (_e, n) => {
      if (n <= 80) return -5;
      return -5 + ((n - 80) / 200) * 5;
    });
    const v = new Vessel('g', def, { east: 0, north: 0, psi: 0, u: 9 * KNOT, v: 0, r: 0 });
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

  it('gentle 1.2 kn kiss on a 1.78 m flat shoal allows backing off cleanly without hull breach', () => {
    // Gentle transition from 2.2 m into a 1.78 m flat shoal (5 cm less than 1.83 m draft).
    const df = makeSyntheticDepthField(geo, (_e, n) => (n < -10 ? -2.2 : -1.78));
    const v = new Vessel('kiss', def, { east: 0, north: -32, psi: 0, u: 1.2 * KNOT, v: 0, r: 0 });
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
      expect(h!).toBeGreaterThanOrEqual(8.0);
      const geo = new Geo(LAKE_ORIGINS[s.lake]);
      const [e0, n0] = geo.toLocal({ lat: s.lat, lon: s.lon });
      const hdgRad = s.headingDeg * DEG;
      const ahead = geo.toLatLon(e0 + 1000 * Math.sin(hdgRad), n0 + 1000 * Math.cos(hdgRad));
      const aheadDepth = df.sampleDepth(ahead.lat, ahead.lon);
      expect(aheadDepth).not.toBeNull();
      expect(aheadDepth!).toBeGreaterThanOrEqual(7.0);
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
});
