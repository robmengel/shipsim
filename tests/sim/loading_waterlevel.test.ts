import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FOOT, KNOT } from '../../src/shared/units';
import { DepthField, type BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { applyLoadCondition, LOAD_IDS, WATER_LEVEL_BY_ID } from '../../src/sim/vessel/Loading';
import { Vessel } from '../../src/sim/vessel/Vessel';
import type { VesselDefinition } from '../../src/sim/vessel/VesselDefinition';
import { World } from '../../src/sim/World';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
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

  it('Summer +2.0 ft LWD water and Ballast loading keep Edmund Fitzgerald clear in Windmill Pt channel where Datum + Heavy grounds', () => {
    // Follow the 067.5 deg Fleming Channel leg from Windmill Pt toward Lake St. Clair.
    const spawn = { lat: 42.35833, lon: -82.92, headingDeg: 67.5, speedKn: 7.5 };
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

    expect(datumHeavy.grounded).toBe(true);
    expect(summerLoaded.grounded).toBe(false);
    expect(summerLoaded.minUkcFt).toBeGreaterThan(1.0);
    expect(datumBallast.grounded).toBe(false);
    expect(datumBallast.minUkcFt).toBeGreaterThan(7.5);
  });
});
