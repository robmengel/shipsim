import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, FOOT, KNOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { applyLoadCondition, LOAD_IDS, WATER_LEVEL_BY_ID } from '@shipsim/sim-core/sim/vessel/Loading';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const ports: PortsFile = JSON.parse(readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'));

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

const DT = 1 / 60;

describe('load conditions & water level offsets', () => {
  it('scales draft and wetted area monotonically across load presets while keeping loaded baseline exact', () => {
    const defs = LOAD_IDS.map((id) => applyLoadCondition(fitzDef, id));
    for (let i = 1; i < defs.length; i++) {
      expect(defs[i]!.dimensions.draft).toBeGreaterThan(defs[i - 1]!.dimensions.draft);
      expect(defs[i]!.resistance.wettedArea).toBeGreaterThan(defs[i - 1]!.resistance.wettedArea);
      expect(defs[i]!.dimensions.designDraft).toBe(fitzDef.dimensions.draft);
    }

    const loaded = applyLoadCondition(fitzDef, 'loaded');
    expect(loaded.dimensions.draft).toBe(fitzDef.dimensions.draft);
    expect(loaded.dimensions.blockCoefficient).toBe(fitzDef.dimensions.blockCoefficient);
    expect(loaded.resistance.wettedArea).toBe(fitzDef.resistance.wettedArea);
  });

  it('Edmund Fitzgerald runs faster in ballast than heavily loaded', () => {
    const steadyKn = (def: VesselDefinition) => {
      const v = new Vessel('fitz', def, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
      for (let i = 0; i < Math.round(900 / DT); i++) v.step(DT);
      return v.state.u / KNOT;
    };
    const ballastKn = steadyKn(applyLoadCondition(fitzDef, 'ballast'));
    const heavyKn = steadyKn(applyLoadCondition(fitzDef, 'heavy'));
    console.log(`[loading] Fitzgerald calm steady speeds: ballast=${ballastKn.toFixed(2)} kn, heavy=${heavyKn.toFixed(2)} kn`);
    expect(ballastKn).toBeGreaterThan(heavyKn + 0.5);
  });

  it('World.setLoadCondition updates barge draft and preserves tug draft in tug-barge combos', () => {
    const world = new World('stclair', null, 'calm', 10);
    world.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: 42.35833,
      lon: -82.92,
      headingDeg: 42,
      speedKn: 5,
    });
    const baseTugDraft = world.vessels.get('player')!.def.dimensions.draft;
    const baseBargeDraft = world.vessels.get('player-barge')!.def.dimensions.draft;

    world.setLoadCondition('ballast');
    expect(world.vessels.get('player')!.def.dimensions.draft).toBeCloseTo(baseTugDraft, 6);
    expect(world.vessels.get('player-barge')!.def.dimensions.draft).toBeLessThan(baseBargeDraft * 0.7);
    expect(world.vessels.get('player')!.state.u / KNOT).toBeCloseTo(5, 1);

    world.setLoadCondition('heavy');
    expect(world.vessels.get('player-barge')!.def.dimensions.draft).toBeGreaterThan(baseBargeDraft * 1.05);
  });

  it('ENC-charted Fleming Channel keeps Edmund Fitzgerald afloat in heavy, summer, and ballast conditions', () => {
    const windmillSpawn = ports.spawns.find((s) => s.id === 'stclair-windmill-pt');
    expect(windmillSpawn).toBeDefined();
    const spawn = { lat: windmillSpawn!.lat, lon: windmillSpawn!.lon, headingDeg: 67.5, speedKn: 7.5 };
    const runPass = (loadId: (typeof LOAD_IDS)[number], waterLevelM: number) => {
      const df = loadStClairDepthField();
      const world = new World('stclair', df, 'calm', 42, waterLevelM, loadId);
      const fitz = world.spawnVessel('player', fitzDef, spawn);
      world.setControls('player', { throttle: 0.5, rudder: 0, thruster: 0 });
      let minUkc = Infinity;
      for (let i = 0; i < Math.round(45 / DT); i++) {
        world.step(DT);
        if (fitz.ukc !== null && fitz.ukc < minUkc) minUkc = fitz.ukc;
      }
      return {
        draftFt: fitz.def.dimensions.draft / FOOT,
        depthFt: (fitz.depth ?? 0) / FOOT,
        minUkcFt: minUkc / FOOT,
        grounded: fitz.damage.isGrounded,
      };
    };

    const dfCheck = loadStClairDepthField();
    const datumDepth = dfCheck.sampleDepth(spawn.lat, spawn.lon, 0)!;
    dfCheck.waterLevel = WATER_LEVEL_BY_ID.summer.offsetM;
    expect(dfCheck.sampleDepth(spawn.lat, spawn.lon)! - datumDepth).toBeCloseTo(2 * FOOT, 4);

    const datumHeavy = runPass('heavy', WATER_LEVEL_BY_ID.datum.offsetM);
    const summerLoaded = runPass('loaded', WATER_LEVEL_BY_ID.summer.offsetM);
    const datumBallast = runPass('ballast', WATER_LEVEL_BY_ID.datum.offsetM);

    console.log(
      `[loading] Windmill Pt @ 7.5kn: ` +
        `datum+heavy(draft=${datumHeavy.draftFt.toFixed(1)}ft, depth=${datumHeavy.depthFt.toFixed(1)}ft, minUkc=${datumHeavy.minUkcFt.toFixed(1)}ft, grounded=${datumHeavy.grounded}) | ` +
        `summer+loaded(draft=${summerLoaded.draftFt.toFixed(1)}ft, depth=${summerLoaded.depthFt.toFixed(1)}ft, minUkc=${summerLoaded.minUkcFt.toFixed(1)}ft, grounded=${summerLoaded.grounded}) | ` +
        `datum+ballast(draft=${datumBallast.draftFt.toFixed(1)}ft, minUkc=${datumBallast.minUkcFt.toFixed(1)}ft, grounded=${datumBallast.grounded})`,
    );

    expect(datumHeavy.grounded).toBe(false);
    expect(datumHeavy.minUkcFt).toBeGreaterThan(0);
    expect(summerLoaded.grounded).toBe(false);
    expect(summerLoaded.minUkcFt).toBeGreaterThan(1.0);
    expect(datumBallast.grounded).toBe(false);
    expect(datumBallast.minUkcFt).toBeGreaterThan(7.5);
  });
});

describe('MV Paul R. Tregurtha (1,013.5 ft)', () => {
  it('reaches steady full-ahead speed (13.0-15.5 kn) and runs faster in ballast', () => {
    const loadedDef = applyLoadCondition(tregurthaDef, 'loaded');
    const ballastDef = applyLoadCondition(tregurthaDef, 'ballast');

    const loaded = new Vessel('tregurtha-loaded', loadedDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    const ballast = new Vessel('tregurtha-ballast', ballastDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    loaded.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    ballast.setInput({ throttle: 1, rudder: 0, thruster: 0 });

    const steps = Math.round(1200 / DT);
    for (let i = 0; i < steps; i++) {
      loaded.step(DT);
      ballast.step(DT);
    }

    const loadedKn = loaded.state.u / KNOT;
    const ballastKn = ballast.state.u / KNOT;
    console.log(`[tregurtha] steady speeds: loaded=${loadedKn.toFixed(2)} kn, ballast=${ballastKn.toFixed(2)} kn`);
    expect(loadedKn).toBeGreaterThanOrEqual(13.0);
    expect(loadedKn).toBeLessThanOrEqual(15.5);
    expect(ballastKn).toBeGreaterThan(loadedKn);
  });

  it('completes a twin-rudder turning circle and turns at rest under bow thruster', () => {
    const turner = new Vessel('tregurtha-turn', tregurthaDef, { east: 0, north: 0, psi: 0, u: 7.3, v: 0, r: 0 });
    turner.setInput({ throttle: 1, rudder: 35 * DEG, thruster: 0 });
    let tactical = 0;
    let unwrapped = 0;
    let lastPsi = 0;
    const steps = Math.round(900 / DT);
    for (let i = 0; i < steps; i++) {
      turner.step(DT);
      let d = turner.state.psi - lastPsi;
      if (d < -Math.PI) d += 2 * Math.PI;
      if (d > Math.PI) d -= 2 * Math.PI;
      unwrapped += d;
      lastPsi = turner.state.psi;
      if (!tactical && unwrapped >= Math.PI) tactical = turner.state.east;
    }
    const L = tregurthaDef.dimensions.length;
    console.log(`[tregurtha] 35° tactical dia=${(tactical / L).toFixed(2)} L`);
    expect(tactical / L).toBeGreaterThan(1.5);
    expect(tactical / L).toBeLessThan(5.0);

    const thrusterOnly = new Vessel('tregurtha-thruster', tregurthaDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    thrusterOnly.setInput({ throttle: 0, rudder: 0, thruster: 1 });
    for (let i = 0; i < Math.round(60 / DT); i++) {
      thrusterOnly.step(DT);
    }
    expect(thrusterOnly.state.psi).toBeGreaterThan(0.01);
    expect(thrusterOnly.state.r).toBeGreaterThan(0);
  });

  it('clears Windmill Pt at 25 ft under +2.0 ft summer water and ballast, while datum + heavy grounds', () => {
    const spawn = { lat: 42.35833, lon: -82.92, headingDeg: 67.5, speedKn: 7.5 };
    const runPass = (loadId: (typeof LOAD_IDS)[number], waterLevelM: number) => {
      const df = loadStClairDepthField();
      const world = new World('stclair', df, 'calm', 42, waterLevelM, loadId);
      const v = world.spawnVessel('player', tregurthaDef, spawn);
      world.setControls('player', { throttle: 0.5, rudder: 0, thruster: 0 });
      let minUkc = Infinity;
      for (let i = 0; i < Math.round(45 / DT); i++) {
        world.step(DT);
        if (v.ukc !== null && v.ukc < minUkc) minUkc = v.ukc;
      }
      return {
        draftFt: v.def.dimensions.draft / FOOT,
        depthFt: (v.depth ?? 0) / FOOT,
        minUkcFt: minUkc / FOOT,
        grounded: v.damage.isGrounded,
      };
    };

    const datumHeavy = runPass('heavy', WATER_LEVEL_BY_ID.datum.offsetM);
    const summerLoaded = runPass('loaded', WATER_LEVEL_BY_ID.summer.offsetM);
    const datumBallast = runPass('ballast', WATER_LEVEL_BY_ID.datum.offsetM);

    console.log(
      `[tregurtha] Windmill Pt @ 7.5kn: ` +
        `datum+heavy(draft=${datumHeavy.draftFt.toFixed(1)}ft, depth=${datumHeavy.depthFt.toFixed(1)}ft, minUkc=${datumHeavy.minUkcFt.toFixed(1)}ft, grounded=${datumHeavy.grounded}) | ` +
        `summer+loaded(draft=${summerLoaded.draftFt.toFixed(1)}ft, depth=${summerLoaded.depthFt.toFixed(1)}ft, minUkc=${summerLoaded.minUkcFt.toFixed(1)}ft, grounded=${summerLoaded.grounded}) | ` +
        `datum+ballast(draft=${datumBallast.draftFt.toFixed(1)}ft, minUkc=${datumBallast.minUkcFt.toFixed(1)}ft, grounded=${datumBallast.grounded})`,
    );

    expect(datumHeavy.grounded).toBe(true);
    expect(summerLoaded.grounded).toBe(false);
    expect(summerLoaded.minUkcFt).toBeGreaterThan(0.3);
    expect(datumBallast.grounded).toBe(false);
    expect(datumBallast.minUkcFt).toBeGreaterThan(7.0);
  });
});
