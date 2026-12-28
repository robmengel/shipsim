import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, FOOT, KNOT, mToFt } from '@shipsim/sim-core/shared/units';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import {
  computeLocalWaveHsM,
  LAKE_MAX_HS_M,
  SHELTERED_MAX_HS_M,
  WEATHER_IDS,
  WEATHER_MENU_IDS,
  WEATHER_PRESETS,
} from '@shipsim/sim-core/sim/environment/Weather';
import { buildWaveComponents, sampleWave, shoreWaveAttenuation } from '@shipsim/sim-core/sim/environment/Waves';
import {
  computePlaningState,
  computeVesselWakeSource,
  computeWakeInteractionForces,
  sampleSingleWake,
} from '@shipsim/sim-core/sim/hydro/WakePhysics';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import { applyLoadCondition } from '@shipsim/sim-core/sim/vessel/Loading';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';

const sykesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/wilfred-sykes.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const minnesotaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/tug-minnesota.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

describe('Froude hull speed & 678-ft SS Wilfred Sykes', () => {
  it('SS Wilfred Sykes (678 ft) reaches faster calm-water full-ahead speed than 64-ft Tug Minnesota', () => {
    const runSteady = (def: VesselDefinition) => {
      const v = new Vessel('s', def, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
      v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
      for (let i = 0; i < 1200 / DT; i++) v.step(DT);
      return v.state.u / KNOT;
    };

    const sykesKn = runSteady(sykesDef);
    const minnesotaKn = runSteady(minnesotaDef);
    const fitzKn = runSteady(fitzDef);
    console.log(
      `[waves_girder] steady speeds: fitz=${fitzKn.toFixed(2)} kn, sykes=${sykesKn.toFixed(2)} kn, minnesota=${minnesotaKn.toFixed(2)} kn`,
    );
    expect(minnesotaKn).toBeGreaterThan(8);
    expect(minnesotaKn).toBeLessThan(13.5);
    expect(sykesKn).toBeGreaterThan(13.5);
    expect(sykesKn).toBeLessThan(16.5);
    expect(fitzKn).toBeGreaterThan(13.5);
    expect(fitzKn).toBeLessThan(15.5);
    expect(sykesKn).toBeGreaterThan(minnesotaKn + 1.5);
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
      const v = new Vessel('sea', sykesDef, {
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

  it('full ahead into extreme storm breaks the 678-ft hull in two, while slowing & quartering limits stress', () => {
    const envFull = new Environment('storm', 909);
    // Storm windFromDeg = 295 -> heading 295 is straight into head seas.
    const vFull = new Vessel('storm-full', sykesDef, {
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
    const vSlow = new Vessel('storm-slow', sykesDef, {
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
      // Hold steady 45 deg quartering course so windage does not weathervane bow head-on into seas.
      vSlow.state.psi = (295 + 45) * DEG;
      vSlow.state.r = 0;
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

  it('678-ft SS Wilfred Sykes is steady in 3.6-ft Moderate Chop and rolls far less than 125-ft Great Lakes Tug', () => {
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

    const sykesChannel = measureModerate(sykesDef, 42);
    const sykesBeam = measureModerate(sykesDef, 135);
    const tugBeam = measureModerate(tugDef, 135);
    console.log(
      `[waves_girder] moderate 3.6ft chop: sykes@42° roll=${sykesChannel.rmsRollDeg.toFixed(2)}° pitch=${sykesChannel.rmsPitchDeg.toFixed(2)}° | ` +
        `sykes@135° roll=${sykesBeam.rmsRollDeg.toFixed(2)}° | tug@135° roll=${tugBeam.rmsRollDeg.toFixed(2)}°`,
    );
    expect(sykesChannel.rmsRollDeg).toBeLessThan(0.35);
    expect(sykesChannel.rmsPitchDeg).toBeLessThan(0.4);
    expect(sykesBeam.rmsRollDeg).toBeLessThan(0.8);
    expect(tugBeam.rmsRollDeg).toBeGreaterThan(sykesBeam.rmsRollDeg * 2);
  });

  it('125-ft Great Lakes Tug rides full ahead into Moderate (3.6 ft) and Rough (8 ft) head seas without breaking up or sinking', () => {
    const runHeadSeas = (weatherId: 'moderate' | 'rough', vesselDef: VesselDefinition) => {
      const env = new Environment(weatherId, 515);
      const headDeg = env.preset.windFromDeg;
      const v = new Vessel(`tug-${weatherId}`, vesselDef, {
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

    const modLoaded = runHeadSeas('moderate', tugDef);
    const modBallast = runHeadSeas('moderate', applyLoadCondition(tugDef, 'ballast'));
    const roughLoaded = runHeadSeas('rough', tugDef);

    for (const res of [modLoaded, modBallast, roughLoaded]) {
      expect(res.isBroken).toBe(false);
      expect(res.isSunk).toBe(false);
      expect(res.fatigue).toBe(0);
      expect(res.hullIntegrity).toBe(100);
      expect(res.peakStress).toBeLessThan(0.85);
    }
  });
});

describe('smart lake weather & breakwall/river sheltering', () => {
  it('never generates 20-footers in Lake St. Clair and enforces per-lake open-water wave height caps', () => {
    const lakes = Object.keys(LAKE_MAX_HS_M) as LakeId[];
    for (const lake of lakes) {
      for (const id of WEATHER_MENU_IDS) {
        for (let i = 0; i < 40; i++) {
          const seed = 1000 + i * 7919;
          const env = new Environment(id, seed, lake);
          expect(env.preset.hsM).toBeGreaterThanOrEqual(0.08);
          expect(env.preset.hsM).toBeLessThanOrEqual(LAKE_MAX_HS_M[lake] + 1e-9);
        }
      }
    }

    // Specifically sweep 200 smart-random seeds on Lake St. Clair (always <= 6.0 ft) vs Lake Superior storms.
    let stcMinFt = Infinity;
    let stcMaxFt = 0;
    for (let i = 0; i < 200; i++) {
      const seed = (i + 1) * 2654435761;
      const stcAuto = new Environment('auto', seed, 'stclair');
      const ft = stcAuto.preset.hsM / FOOT;
      if (ft < stcMinFt) stcMinFt = ft;
      if (ft > stcMaxFt) stcMaxFt = ft;
      expect(ft).toBeLessThanOrEqual(6.05);
    }
    expect(stcMinFt).toBeLessThan(1.5);
    expect(stcMaxFt).toBeGreaterThan(3.5);
    expect(stcMaxFt).toBeLessThanOrEqual(6.05);

    const supStorm = new Environment('storm', 909, 'superior');
    expect(mToFt(supStorm.preset.hsM)).toBeGreaterThan(16);
    expect(mToFt(supStorm.preset.hsM)).toBeLessThanOrEqual(20.05);

    const sooStorm = new Environment('storm', 909, 'soo');
    expect(mToFt(sooStorm.preset.hsM)).toBeLessThanOrEqual(4.05);
  });

  it('keeps rivers and behind-breakwall harbors randomized between 0 and 4 ft across all lakes', () => {
    const shelteredPoints: { name: string; lake: LakeId; lat: number; lon: number }[] = [
      { name: 'Downtown Detroit / Ambassador Bridge', lake: 'stclair', lat: 42.31611, lon: -83.06194 },
      { name: 'Windmill Pt / Peche Island', lake: 'stclair', lat: 42.354266, lon: -82.931856 },
      { name: 'St. Clair Cutoff', lake: 'stclair', lat: 42.525148, lon: -82.661555 },
      { name: 'St. Clair River / Port Huron', lake: 'stclair', lat: 42.98167, lon: -82.41556 },
      { name: 'Soo Locks', lake: 'soo', lat: 46.5026, lon: -84.349 },
      { name: 'Toledo / Maumee River', lake: 'erie', lat: 41.695, lon: -83.46583 },
      { name: 'Cleveland Harbor behind breakwall', lake: 'erie', lat: 41.508, lon: -81.708 },
      { name: 'Buffalo Outer Harbor behind breakwall', lake: 'erie', lat: 42.868, lon: -78.888 },
      { name: 'Mackinac Island harbor', lake: 'huron', lat: 45.847, lon: -84.618 },
      { name: 'Chicago Harbor inside breakwall', lake: 'michigan', lat: 41.888, lon: -87.606 },
      { name: 'Milwaukee Harbor inside breakwall', lake: 'michigan', lat: 43.025, lon: -87.892 },
      { name: 'Ludington Harbor / Pere Marquette Lake (SS Badger dock)', lake: 'michigan', lat: 43.94929, lon: -86.45218 },
      { name: 'Ludington Outer Harbor inside arrowhead breakwaters', lake: 'michigan', lat: 43.95254, lon: -86.46645 },
      { name: 'Duluth-Superior Harbor inside Minnesota Pt', lake: 'superior', lat: 46.768, lon: -92.1 },
      { name: 'Toronto Inner Harbour', lake: 'ontario', lat: 43.635, lon: -79.375 },
    ];

    for (const pt of shelteredPoints) {
      let minM = Infinity;
      let maxM = 0;
      const openHsM = LAKE_MAX_HS_M[pt.lake];
      for (let i = 0; i < 100; i++) {
        const seed = 4242 + i * 104729;
        const localHs = computeLocalWaveHsM(pt.lake, pt.lat, pt.lon, openHsM, seed);
        expect(localHs, pt.name).toBeGreaterThanOrEqual(0);
        expect(localHs, pt.name).toBeLessThanOrEqual(SHELTERED_MAX_HS_M + 1e-6);
        if (localHs < minM) minM = localHs;
        if (localHs > maxM) maxM = localHs;
      }
      expect(maxM - minM, `${pt.name} random spread`).toBeGreaterThan(0.35);
    }
  });

  it('transitions smoothly from sheltered river/harbor to open lake and attenuates World wave physics & HUD Hs', () => {
    // Open Lake Erie outside Cleveland breakwall should carry full open-lake seas while inside stays <= 4 ft.
    const world = new World('erie', null, 'storm', 5151);
    const openHs = world.env.preset.hsM;
    expect(openHs).toBeGreaterThan(3.5);
    expect(openHs).toBeLessThanOrEqual(LAKE_MAX_HS_M.erie);

    const inside = computeLocalWaveHsM('erie', 41.508, -81.708, openHs, world.env.seed);
    const entrance = computeLocalWaveHsM('erie', 41.525, -81.712, openHs, world.env.seed);
    const openErie = computeLocalWaveHsM('erie', 41.54, -81.72, openHs, world.env.seed);
    expect(inside).toBeLessThanOrEqual(SHELTERED_MAX_HS_M + 1e-6);
    expect(entrance).toBeGreaterThan(inside);
    expect(openErie).toBeCloseTo(openHs, 4);

    // Spawn player inside Cleveland Harbor behind breakwall: HUD hsM and physical sampleWave must be sheltered.
    world.spawnVessel('player', sykesDef, { lat: 41.508, lon: -81.708, headingDeg: 0 });
    const snapIn = world.snapshot(1, false);
    expect(snapIn.hsM).toBeLessThanOrEqual(SHELTERED_MAX_HS_M + 1e-6);

    const [inE, inN] = world.geo.toLocal({ lat: 41.508, lon: -81.708 });
    const [outE, outN] = world.geo.toLocal({ lat: 41.6, lon: -81.7 });
    let inRms = 0;
    let outRms = 0;
    for (let i = 0; i < 120; i++) {
      const t = i * 0.25;
      const sIn = world.env.sampleWave(inE, inN, t, 12, 0, world.geo).eta;
      const sOut = world.env.sampleWave(outE, outN, t, 12, 0, world.geo).eta;
      inRms += sIn * sIn;
      outRms += sOut * sOut;
    }
    inRms = Math.sqrt(inRms / 120);
    outRms = Math.sqrt(outRms / 120);
    expect(inRms).toBeLessThan(outRms * 0.4);

    // Ludington Harbor (Pere Marquette Lake + outer arrowhead breakwater basin) on Lake Michigan:
    const michWorld = new World('michigan', null, 'storm', 5151);
    const openMich = michWorld.env.preset.hsM;
    expect(openMich).toBeGreaterThan(4.0);
    const ludInside = computeLocalWaveHsM('michigan', 43.94929, -86.45218, openMich, michWorld.env.seed);
    const ludEntrance = computeLocalWaveHsM('michigan', 43.953, -86.471, openMich, michWorld.env.seed);
    const ludOpenLake = computeLocalWaveHsM('michigan', 43.95357, -86.4765, openMich, michWorld.env.seed);
    expect(ludInside).toBeLessThanOrEqual(SHELTERED_MAX_HS_M + 1e-6);
    expect(ludEntrance).toBeGreaterThan(ludInside);
    expect(ludEntrance).toBeLessThan(openMich);
    expect(ludOpenLake).toBeCloseTo(openMich, 4);
  });
});

describe('vessel wakes, bow thruster jet wakes, and planing hull dynamics', () => {
  it('generates Kelvin V-arm wakes, transverse stern waves, and prop wash when underway and zero wake at rest', () => {
    const restSrc = computeVesselWakeSource('rest', 'rest', sykesDef, 0, 0, 0, 0, 0, [0], 0, 20);
    expect(restSrc.waveAmpM).toBe(0);
    expect(restSrc.propWashSpeedMs).toBe(0);
    expect(restSrc.thrusterJetVelMs).toBe(0);
    const restSample = sampleSingleWake(restSrc, 0, -90, 5);
    expect(restSample.eta).toBe(0);
    expect(restSample.foam).toBe(0);

    // Moving North (heading = 0) at 14.5 kn (~7.46 m/s) with ahead RPM in deep water vs shoal water.
    const u = 14.5 * KNOT;
    const movingSrc = computeVesselWakeSource(
      'huron',
      'huron',
      sykesDef,
      0,
      0,
      0,
      u,
      0,
      [sykesDef.driveUnits[0]!.propeller.maxRpm],
      0,
      300,
    );
    expect(movingSrc.waveAmpM).toBeGreaterThan(0.15);
    expect(movingSrc.wakeAngleRad / DEG).toBeCloseTo(19.47, 0);
    const shoalSrc = computeVesselWakeSource('huron-shoal', 'huron-shoal', sykesDef, 0, 0, 0, u, 0, [0], 0, 11);
    expect(shoalSrc.wakeAngleRad / DEG).toBeGreaterThan(23);
    expect(movingSrc.transverseRatio).toBeGreaterThan(0.9);
    expect(movingSrc.propWashSpeedMs).toBeGreaterThan(4.0);

    // Sample on the starboard Kelvin cusp line ~150 m astern of the bow (y ≈ y0 + s*tan(alpha)).
    const sBow = 150;
    const northArm = 0.48 * sykesDef.dimensions.length - sBow;
    const eastArm = 0.36 * sykesDef.dimensions.beam + sBow * Math.tan(movingSrc.wakeAngleRad);
    const armSample = sampleSingleWake(movingSrc, eastArm, northArm, 10);
    expect(Math.abs(armSample.eta) + Math.abs(armSample.slopeEast)).toBeGreaterThan(0.05);
    expect(armSample.foam).toBeGreaterThan(0.1);

    // Propeller slipstream directly astern pushes water southward (-north when heading 0).
    const propSample = sampleSingleWake(movingSrc, 0, -0.55 * sykesDef.dimensions.length - 15, 10);
    expect(propSample.jetNorthMs).toBeLessThan(-1.0);
    expect(propSample.foam).toBeGreaterThan(0.3);
  });

  it('generates Newton-3rd-law bow thruster lateral jet wakes, wave rings, and pushes nearby vessels', () => {
    // Pushing bow to starboard (thrusterCmd = +1) ejects jet out the PORT (-east at heading 0) side.
    const btX = sykesDef.bowThruster!.x;
    const srcPortJet = computeVesselWakeSource('bt', 'bt', sykesDef, 0, 0, 0, 0, 0, [0], 1.0, 20);
    expect(srcPortJet.thrusterJetVelMs).toBeLessThan(-2.0);

    const onPort = sampleSingleWake(srcPortJet, -18, btX, 4.0);
    const onStbd = sampleSingleWake(srcPortJet, 18, btX, 4.0);
    expect(onPort.jetEastMs).toBeLessThan(-1.0);
    expect(onPort.foam).toBeGreaterThan(0.25);
    expect(Math.hypot(onPort.slopeEast, onPort.slopeNorth)).toBeGreaterThan(0.01);
    expect(Math.abs(onStbd.jetEastMs)).toBeLessThan(0.05);

    // Opposite thruster command (-1 -> push bow port) ejects jet to STARBOARD (+east).
    const srcStbdJet = computeVesselWakeSource('bt2', 'bt2', sykesDef, 0, 0, 0, 0, 0, [0], -1.0, 20);
    expect(srcStbdJet.thrusterJetVelMs).toBeGreaterThan(2.0);
    const onStbdOpposite = sampleSingleWake(srcStbdJet, 18, btX, 4.0);
    expect(onStbdOpposite.jetEastMs).toBeGreaterThan(1.0);

    // A small craft positioned off the port bow feels a lateral westward (-X / -east) push from the jet.
    const forces = computeWakeInteractionForces(
      tugDef.dimensions.length,
      tugDef.dimensions.beam,
      tugDef.dimensions.draft,
      1_200_000,
      -20,
      btX,
      0,
      [srcPortJet],
      4.0,
      20,
      'other',
    );
    expect(forces.Y).toBeLessThan(-500);
  });

  it('inter-vessel Kelvin wake rocks a nearby ship in World without self-waking itself', () => {
    const world = new World('stclair', null, 'calm', 101);
    // Clear wind/wave preset components to isolate pure wake-induced motion.
    world.env.waveComponents = [];

    const big = world.spawnVessel('player', fitzDef, {
      lat: 42.442,
      lon: -82.785,
      headingDeg: 0,
      speedKn: 14,
    });
    big.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    big.act.rpm[0] = fitzDef.driveUnits[0]!.propeller.maxRpm;

    // Place small Great Lakes Tug nearby in the starboard aft Kelvin wedge of Fitzgerald (~130 m astern, ~48 m stbd).
    const smallLatLon = world.geo.toLatLon(big.state.east + 48, big.state.north - 130);
    const small = world.spawnNpcVessel('npc:wake-target', tugDef, {
      lat: smallLatLon.lat,
      lon: smallLatLon.lon,
      headingDeg: 0,
      speedKn: 0,
    });

    let maxRollDeg = 0;
    let maxHeaveM = 0;
    for (let i = 0; i < Math.round(8 / DT); i++) {
      world.step(DT);
      maxRollDeg = Math.max(maxRollDeg, Math.abs(small.roll) / DEG);
      maxHeaveM = Math.max(maxHeaveM, Math.abs(small.heave));
    }

    // Alone with no other vessels, self-wake exclusion must leave big ship completely level on calm water.
    expect(Math.abs(big.roll)).toBeLessThan(1e-5);
    expect(maxRollDeg).toBeGreaterThan(0.15);
    expect(maxHeaveM).toBeGreaterThan(0.008);
    expect(Math.hypot(small.state.u, small.state.v)).toBeGreaterThan(0.01);
  });

  it('transitions planing hulls onto plane with lift, bow-up trim, reduced drag, narrowed Mach wake, and suppressed transverse waves', () => {
    const planingRunabout: VesselDefinition = {
      ...tugDef,
      id: 'planing-runabout',
      name: 'Fast Patrol Planing Craft',
      hullType: 'planing',
      planing: {
        regime: 'planing',
        deadriseDeg: 16,
        chineBeamM: 3.1,
        liftFactor: 1.0,
      },
      dimensions: {
        length: 11.0,
        beam: 3.4,
        draft: 0.75,
        depth: 1.8,
        blockCoefficient: 0.42,
      },
      resistance: {
        wettedArea: 28,
        Ct: 0.0042,
        asternFactor: 1.8,
      },
      driveUnits: [
        {
          y: 0,
          propeller: {
            diameter: 0.55,
            maxRpm: 2400,
            rpmRate: 800,
            kt: [0.52, -0.35, -0.12],
            wakeFraction: 0.06,
            thrustDeduction: 0.08,
            asternFactor: 0.65,
          },
          rudder: tugDef.driveUnits[0]!.rudder,
        },
      ],
    };

    const dispState = computePlaningState(planingRunabout, 2.0, 0.75, 20);
    expect(dispState.fnL).toBeLessThan(0.25);
    expect(dispState.planingFactor).toBeLessThan(0.01);
    expect(dispState.transverseRatio).toBe(1);
    expect(dispState.wakeAngleRad / DEG).toBeCloseTo(19.47, 0);

    // At 30 knots (~15.43 m/s) on an 11 m hull -> Fn_L ≈ 1.48 > 1.0 -> fully on plane.
    const fastSpeed = 30 * KNOT;
    const planeState = computePlaningState(planingRunabout, fastSpeed, 0.75, 20);
    expect(planeState.fnL).toBeGreaterThan(1.0);
    expect(planeState.planingFactor).toBeGreaterThan(0.8);
    expect(planeState.dynamicLiftM).toBeGreaterThan(0.2);
    expect(planeState.planingTrimRad / DEG).toBeGreaterThan(1.5);
    expect(planeState.dragScale).toBeLessThan(0.75);
    expect(planeState.wakeAngleRad / DEG).toBeLessThan(12.0);
    expect(planeState.transverseRatio).toBeLessThan(0.15);
    expect(planeState.roosterTailStrength).toBeGreaterThan(0.7);

    // Step actual Vessel at planing speed and confirm positive upward heave lift and bow-up pitch.
    const boat = new Vessel('fast-boat', planingRunabout, {
      east: 0,
      north: 0,
      psi: 0,
      u: fastSpeed,
      v: 0,
      r: 0,
    });
    boat.setInput({ throttle: 0.85, rudder: 0, thruster: 0 });
    boat.act.rpm[0] = 2000;
    boat.step(DT);
    expect(boat.heave).toBeGreaterThan(0.2);
    expect(boat.pitch / DEG).toBeGreaterThan(1.5);
  });
});
