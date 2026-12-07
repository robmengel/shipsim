import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, KNOT } from '../../src/shared/units';
import { Environment } from '../../src/sim/environment/Environment';
import { WEATHER_IDS, WEATHER_PRESETS } from '../../src/sim/environment/Weather';
import { buildWaveComponents, sampleWave, shoreWaveAttenuation } from '../../src/sim/environment/Waves';
import { Vessel } from '../../src/sim/vessel/Vessel';
import { applyLoadCondition } from '../../src/sim/vessel/Loading';
import type { VesselDefinition } from '../../src/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '../../src/sim/world/Geo';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

describe('Froude hull speed & 500-ft MV Huron Carrier', () => {
  it('MV Huron Carrier (500 ft) reaches faster calm-water full-ahead speed (13.5-16.5 kn) than 200-ft Clair Runner', () => {
    const runSteady = (def: VesselDefinition) => {
      const v = new Vessel('s', def, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
      for (let i = 0; i < 1200 / DT; i++) v.step(DT);
      return v.state.u / KNOT;
    };

    const huronKn = runSteady(huronDef);
    const clairKn = runSteady(clairDef);
    const fitzKn = runSteady(fitzDef);
    console.log(
      `[waves_girder] steady speeds: fitz=${fitzKn.toFixed(2)} kn, huron=${huronKn.toFixed(2)} kn, clair=${clairKn.toFixed(2)} kn`,
    );
    expect(clairKn).toBeGreaterThan(8);
    expect(clairKn).toBeLessThan(12);
    expect(huronKn).toBeGreaterThan(13.5);
    expect(huronKn).toBeLessThan(16.5);
    expect(fitzKn).toBeGreaterThan(13.5);
    expect(fitzKn).toBeLessThan(15.5);
    expect(huronKn).toBeGreaterThan(clairKn + 3.5);
  });
});

describe('JONSWAP directional wave field', () => {
  it('is seed-deterministic, scales monotonically across weather presets, and damps near shore', () => {
    const a = buildWaveComponents(2.4, 6.2, 0.5, 42);
    const b = buildWaveComponents(2.4, 6.2, 0.5, 42);
    expect(a).toEqual(b);

    // Check RMS surface elevation grows monotonically across presets.
    const rmsList = WEATHER_IDS.map((id) => {
      const p = WEATHER_PRESETS[id];
      const comps = buildWaveComponents(p.hsM, p.tpS, 0, 1234);
      let s2 = 0;
      const N = 400;
      for (let i = 0; i < N; i++) {
        const w = sampleWave(comps, i * 3.1, i * 2.7, i * 0.35);
        s2 += w.eta * w.eta;
      }
      return Math.sqrt(s2 / N);
    });
    for (let i = 1; i < rmsList.length; i++) {
      expect(rmsList[i]!).toBeGreaterThan(rmsList[i - 1]!);
    }

    // Shore attenuation damps waves to zero in < 0.3 m water.
    const comps = buildWaveComponents(4.2, 7.8, 0, 99);
    const deep = sampleWave(comps, 100, 200, 10, 15);
    const shoal = sampleWave(comps, 100, 200, 10, 0.2);
    expect(shoreWaveAttenuation(0.2)).toBe(0);
    expect(shoal.eta).toBe(0);
    expect(Math.abs(deep.eta) + Math.abs(deep.slopeEast)).toBeGreaterThan(0);
  });
});

describe('seakeeping & hull-girder breakup', () => {
  const geo = new Geo(LAKE_ORIGINS.stclair);

  it('produces stronger roll in beam seas and stronger pitch in head seas', () => {
    const measureRms = (headingDeg: number) => {
      const env = new Environment('storm', 777);
      const v = new Vessel('sea', huronDef, {
        east: 0,
        north: 0,
        psi: headingDeg * DEG,
        u: 6 * KNOT,
        v: 0,
        r: 0,
      });
      v.setInput({ throttle: 0.4, rudder: 0, thruster: 0 });
      let r2 = 0;
      let p2 = 0;
      let count = 0;
      const steps = Math.round(60 / DT);
      for (let i = 0; i < steps; i++) {
        v.step(DT, geo, null, env, i * DT);
        // Hold steady course relative to waves to isolate pure head vs beam response.
        v.state.psi = headingDeg * DEG;
        v.state.r = 0;
        if (i >= steps / 3) {
          r2 += v.roll * v.roll;
          p2 += v.pitch * v.pitch;
          count++;
        }
      }
      return { rmsRoll: Math.sqrt(r2 / count), rmsPitch: Math.sqrt(p2 / count) };
    };

    // Storm preset windFromDeg = 295 -> head seas = 295 deg, beam seas = 25 deg.
    const head = measureRms(295);
    const beam = measureRms(25);
    console.log(
      `[waves_girder] head pitch=${(head.rmsPitch / DEG).toFixed(2)}° roll=${(head.rmsRoll / DEG).toFixed(2)}° | ` +
        `beam pitch=${(beam.rmsPitch / DEG).toFixed(2)}° roll=${(beam.rmsRoll / DEG).toFixed(2)}°`,
    );
    expect(beam.rmsRoll).toBeGreaterThan(head.rmsRoll * 1.5);
    expect(head.rmsPitch).toBeGreaterThan(beam.rmsPitch * 1.3);
  });

  it('full ahead into extreme storm breaks the 500-ft hull in two, while slowing & quartering limits stress', () => {
    const envFull = new Environment('storm', 909);
    // Storm windFromDeg = 295 -> heading 295 is straight into head seas.
    const vFull = new Vessel('storm-full', huronDef, {
      east: 0,
      north: 0,
      psi: 295 * DEG,
      u: 14.5 * KNOT,
      v: 0,
      r: 0,
    });
    vFull.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    let peakStressFull = 0;
    for (let i = 0; i < 180 / DT; i++) {
      vFull.step(DT, geo, null, envFull, i * DT);
      if (vFull.damage.girderStress > peakStressFull) peakStressFull = vFull.damage.girderStress;
    }

    const envSlow = new Environment('storm', 909);
    const vSlow = new Vessel('storm-slow', huronDef, {
      east: 0,
      north: 0,
      psi: (295 + 45) * DEG, // 45 deg quartering course
      u: 3 * KNOT,
      v: 0,
      r: 0,
    });
    vSlow.setInput({ throttle: 0.25, rudder: 0, thruster: 0 });
    let peakStressSlow = 0;
    for (let i = 0; i < 180 / DT; i++) {
      vSlow.step(DT, geo, null, envSlow, i * DT);
      if (vSlow.damage.girderStress > peakStressSlow) peakStressSlow = vSlow.damage.girderStress;
    }

    console.log(
      `[waves_girder] storm full ahead: peakStress=${(peakStressFull * 100).toFixed(0)}%, fat=${vFull.damage.structuralFatigue.toFixed(1)}%, broken=${vFull.damage.isBroken}, ` +
        `flood=${(vFull.damage.floodFraction * 100).toFixed(0)}%, u=${(vFull.state.u / KNOT).toFixed(1)}kn | ` +
        `slow quartering: peakStress=${(peakStressSlow * 100).toFixed(0)}%, fat=${vSlow.damage.structuralFatigue.toFixed(1)}%, broken=${vSlow.damage.isBroken}`,
    );
    expect(peakStressFull).toBeGreaterThan(1.0);
    expect(vFull.damage.isBroken).toBe(true);
    expect(peakStressSlow).toBeLessThan(peakStressFull * 0.85);
    expect(vSlow.damage.isBroken).toBe(false);
  });

  it('500-ft MV Huron Carrier is steady in 3.6-ft Moderate Chop and rolls far less than 200-ft Clair Runner', () => {
    const measureModerate = (def: VesselDefinition, headingDeg: number) => {
      const env = new Environment('moderate', 404);
      const v = new Vessel('chop', def, {
        east: 0,
        north: 0,
        psi: headingDeg * DEG,
        u: 0,
        v: 0,
        r: 0,
      });
      let r2 = 0;
      let p2 = 0;
      let count = 0;
      const steps = Math.round(60 / DT);
      for (let i = 0; i < steps; i++) {
        v.step(DT, geo, null, env, i * DT);
        v.state.psi = headingDeg * DEG;
        v.state.r = 0;
        if (i >= steps / 3) {
          r2 += v.roll * v.roll;
          p2 += v.pitch * v.pitch;
          count++;
        }
      }
      return { rmsRollDeg: Math.sqrt(r2 / count) / DEG, rmsPitchDeg: Math.sqrt(p2 / count) / DEG };
    };

    const huronChannel = measureModerate(huronDef, 42);
    const huronBeam = measureModerate(huronDef, 135);
    const clairBeam = measureModerate(clairDef, 135);
    console.log(
      `[waves_girder] moderate 3.6ft chop: huron@42° roll=${huronChannel.rmsRollDeg.toFixed(2)}° pitch=${huronChannel.rmsPitchDeg.toFixed(2)}° | ` +
        `huron@135° roll=${huronBeam.rmsRollDeg.toFixed(2)}° | clair@135° roll=${clairBeam.rmsRollDeg.toFixed(2)}°`,
    );
    expect(huronChannel.rmsRollDeg).toBeLessThan(0.35);
    expect(huronChannel.rmsPitchDeg).toBeLessThan(0.4);
    expect(huronBeam.rmsRollDeg).toBeLessThan(0.8);
    expect(clairBeam.rmsRollDeg).toBeGreaterThan(huronBeam.rmsRollDeg * 2);
  });

  it('200-ft MV Clair Runner rides full ahead into Moderate (3.6 ft) and Rough (8 ft) head seas without breaking up or sinking', () => {
    const runHeadSeas = (weatherId: 'moderate' | 'rough', vesselDef: VesselDefinition) => {
      const env = new Environment(weatherId, 515);
      const headDeg = env.preset.windFromDeg;
      const v = new Vessel(`clair-${weatherId}`, vesselDef, {
        east: 0,
        north: 0,
        psi: headDeg * DEG,
        u: 9.5 * KNOT,
        v: 0,
        r: 0,
      });
      v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
      let peakStress = 0;
      for (let i = 0; i < 180 / DT; i++) {
        v.step(DT, geo, null, env, i * DT);
        if (v.damage.girderStress > peakStress) peakStress = v.damage.girderStress;
      }
      return {
        peakStress,
        fatigue: v.damage.structuralFatigue,
        hullIntegrity: v.damage.hullIntegrity,
        isBroken: v.damage.isBroken,
        isSunk: v.damage.isSunk,
      };
    };

    const modLoaded = runHeadSeas('moderate', clairDef);
    const modBallast = runHeadSeas('moderate', applyLoadCondition(clairDef, 'ballast'));
    const roughLoaded = runHeadSeas('rough', clairDef);

    for (const res of [modLoaded, modBallast, roughLoaded]) {
      expect(res.isBroken).toBe(false);
      expect(res.isSunk).toBe(false);
      expect(res.fatigue).toBe(0);
      expect(res.hullIntegrity).toBe(100);
      expect(res.peakStress).toBeLessThan(0.85);
    }
  });
});
