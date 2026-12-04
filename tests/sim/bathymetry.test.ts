import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, KNOT } from '../../src/shared/units';
import { DepthField, type BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { FixedStep } from '../../src/sim/core/FixedStep';
import { computeSquat } from '../../src/sim/hydro/Squat';
import { Vessel } from '../../src/sim/vessel/Vessel';
import type { VesselDefinition } from '../../src/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '../../src/sim/world/Geo';
import type { PortsFile } from '../../src/sim/world/Ports';

const def: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);
const ports: PortsFile = JSON.parse(
  readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
);

function loadStClairDepthField(): DepthField {
  const dir = new URL('../../public/data/bathymetry/stclair/', import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  for (let tr = 0; tr < manifest.tileRows; tr++) {
    for (let tc = 0; tc < manifest.tileCols; tc++) {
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

  it('loads all tiles and resolves expected depths at all 4 spawns', () => {
    expect(df.loadedTileCount).toBe(df.manifest.tileRows * df.manifest.tileCols);
    for (const s of ports.spawns) {
      const h = df.sampleDepth(s.lat, s.lon);
      expect(h).not.toBeNull();
      if (s.id === 'stclair-anchor-bay') {
        expect(h!).toBeGreaterThanOrEqual(2.0);
        expect(h!).toBeLessThanOrEqual(3.2);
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
