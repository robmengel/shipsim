import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChallengeEvaluator,
  DEFAULT_BERTHS,
  TileLoader,
  World,
  buildChallengeReportCard,
  decodeChallengeShareToken,
  encodeChallengeShareToken,
  type ChallengesFile,
  type NpcFleetEntry,
} from '@shipsim/sim-core';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { FsBathymetrySource } from '../../packages/server/src/FsBathymetrySource';

const VESSEL_FILES: Record<string, string> = {
  'edmund-fitzgerald': 'edmund-fitzgerald.json',
  'wilfred-sykes': 'wilfred-sykes.json',
  'paul-r-tregurtha': 'paul-r-tregurtha.json',
  'great-lakes-tug': 'great-lakes-tug.json',
  'great-lakes-barge': 'great-lakes-barge.json',
  'mark-v-soc': 'mark-v-soc.json',
};

const DATA_ROOT = resolve(process.cwd(), 'public/data');
const BATHY_ROOT = resolve(process.cwd(), 'public/data/bathymetry');

function loadVesselDef(id: string): VesselDefinition {
  return JSON.parse(readFileSync(join(DATA_ROOT, 'vessels', VESSEL_FILES[id]!), 'utf8'));
}

const fleet: NpcFleetEntry[] = [
  { choiceId: 'edmund-fitzgerald', vessel: loadVesselDef('edmund-fitzgerald') },
  { choiceId: 'paul-r-tregurtha', vessel: loadVesselDef('paul-r-tregurtha') },
  { choiceId: 'wilfred-sykes', vessel: loadVesselDef('wilfred-sykes') },
  { choiceId: 'mark-v-soc', vessel: loadVesselDef('mark-v-soc') },
  {
    choiceId: 'atb-mackinac',
    tugBarge: {
      tug: loadVesselDef('great-lakes-tug'),
      barge: loadVesselDef('great-lakes-barge'),
      coupling: 'atb',
    },
  },
  {
    choiceId: 'hawser-mackinac',
    tugBarge: {
      tug: loadVesselDef('great-lakes-tug'),
      barge: loadVesselDef('great-lakes-barge'),
      coupling: 'hawser',
      hawserLengthM: 90,
    },
  },
];

const catalog: ChallengesFile = JSON.parse(
  readFileSync(join(DATA_ROOT, 'challenges.json'), 'utf8'),
);

describe('Milestone 5: Captain Challenges, Determinism & ShareCodec', () => {
  it('ships 7 bathymetry-verified challenges with non-grounded t=0 spawns', async () => {
    expect(catalog.challenges.length).toBe(7);

    for (const spec of catalog.challenges) {
      const source = new FsBathymetrySource(spec.lake, BATHY_ROOT);
      const loader = new TileLoader(source);
      const df = await loader.init(spec.spawn.lat, spec.spawn.lon, 0.22);

      const world = new World(
        spec.lake,
        df,
        spec.weather.presetId,
        spec.weather.waveSeed,
        spec.waterLevelM,
        spec.loadId,
      );
      if (spec.weather.override) world.env.applyOverride(spec.weather.override);

      const fleetEntry = fleet.find((f) => f.choiceId === spec.vesselChoiceId);
      expect(fleetEntry).toBeDefined();

      if (fleetEntry?.tugBarge) {
        world.spawnTugBarge(
          'player',
          fleetEntry.tugBarge.tug,
          fleetEntry.tugBarge.barge,
          fleetEntry.tugBarge.coupling,
          spec.spawn,
          fleetEntry.tugBarge.hawserLengthM,
          spec.loadId,
        );
      } else {
        world.spawnVessel('player', fleetEntry!.vessel!, spec.spawn, spec.loadId);
      }

      const ev = new ChallengeEvaluator(spec, world);
      ev.spawnScriptedTraffic(fleet);

      for (const obj of spec.objectives) {
        if (obj.kind === 'berth_moor') {
          expect(DEFAULT_BERTHS.some((b) => b.id === obj.berthId)).toBe(true);
        }
      }

      for (const v of world.vessels.values()) {
        expect(v.depth, `${spec.id}:${v.id} missing bathymetry depth`).not.toBeNull();
        expect(v.depth!, `${spec.id}:${v.id} shallow depth`).toBeGreaterThan(v.def.dimensions.draft + 0.5);
        expect(v.damage.isGrounded, `${spec.id}:${v.id} grounded at t=0`).toBe(false);
      }
    }
  });

  it('produces bit-identical 60 Hz deterministic state across two seeded runs', async () => {
    const spec = catalog.challenges.find((c) => c.id === 'mark-v-channel-sprint')!;
    const source = new FsBathymetrySource(spec.lake, BATHY_ROOT);
    const df = await new TileLoader(source).init(spec.spawn.lat, spec.spawn.lon, 0.22);
    const def = loadVesselDef('mark-v-soc');

    const run = () => {
      const w = new World(spec.lake, df, spec.weather.presetId, spec.weather.waveSeed, spec.waterLevelM, spec.loadId);
      if (spec.weather.override) w.env.applyOverride(spec.weather.override);
      w.spawnVessel('player', def, spec.spawn, spec.loadId);
      const ev = new ChallengeEvaluator(spec, w);
      ev.spawnScriptedTraffic(fleet);
      w.setControls('player', { throttle: 0.75, rudder: 0.08, thruster: 0 });
      for (let i = 0; i < 300; i++) {
        w.step(1 / 60);
        ev.step(1 / 60);
      }
      return {
        v: w.vessels.get('player')!.state,
        snap: ev.snapshot(),
      };
    };

    const r1 = run();
    const r2 = run();
    expect(r1.v.east).toBe(r2.v.east);
    expect(r1.v.north).toBe(r2.v.north);
    expect(r1.v.psi).toBe(r2.v.psi);
    expect(r1.v.u).toBe(r2.v.u);
    expect(r1.snap).toEqual(r2.snap);
  });

  it('computes deterministic S/A/B/C Seamanship Report Cards & fail conditions', () => {
    const gradeS = buildChallengeReportCard({
      challengeId: 'duluth-thousand-footer-berth',
      passed: true,
      scoringProfile: 'docking',
      parTimeS: 660,
      maxTimeS: 1320,
      elapsedS: 590,
      minHullIntegrity: 100,
      peakStressRatio: 0.45,
      touchSpeedKn: 0.11,
      headingErrDeg: 0.8,
      hadGrounding: false,
      hadWallScrape: false,
      meanGateOffsetNorm: 0.05,
    });
    expect(gradeS.grade).toBe('S');
    expect(gradeS.totalScore).toBeGreaterThanOrEqual(900);

    const cappedOnGrounding = buildChallengeReportCard({
      challengeId: 'duluth-thousand-footer-berth',
      passed: true,
      scoringProfile: 'docking',
      parTimeS: 660,
      maxTimeS: 1320,
      elapsedS: 500,
      minHullIntegrity: 96,
      peakStressRatio: 0.4,
      touchSpeedKn: 0.12,
      headingErrDeg: 0.5,
      hadGrounding: true,
      hadWallScrape: false,
      meanGateOffsetNorm: 0,
    });
    expect(cappedOnGrounding.grade).not.toBe('S');

    // Evaluator timeout failure check
    const spec = catalog.challenges[0]!;
    const w = new World(spec.lake, null, spec.weather.presetId, spec.weather.waveSeed, spec.waterLevelM, spec.loadId);
    w.spawnVessel('player', loadVesselDef('edmund-fitzgerald'), spec.spawn, spec.loadId);
    w.time = spec.failConditions.maxTimeS + 1;
    const ev = new ChallengeEvaluator(spec, w);
    ev.step(1 / 60);
    expect(ev.status).toBe('failed');
    expect(ev.snapshot().reportCard?.passed).toBe(false);
  });

  it('encodes compact <=40 char share tokens and rejects tampered or mismatched links', () => {
    const token = encodeChallengeShareToken({
      challengeId: 'poe-lock-crosswind-approach',
      totalScore: 942,
      elapsedS: 228.4,
      grade: 'S',
      touchKn: 0.11,
      minHullPct: 100,
      cleanRun: true,
      callsign: '<script>Rob</script>',
    });
    expect(token.length).toBeLessThanOrEqual(40);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);

    const decoded = decodeChallengeShareToken(token, 'poe-lock-crosswind-approach', 75);
    expect(decoded).not.toBeNull();
    expect(decoded?.totalScore).toBe(942);
    expect(decoded?.elapsedS).toBeCloseTo(228.4, 1);
    expect(decoded?.grade).toBe('S');
    expect(decoded?.touchKn).toBeCloseTo(0.11, 2);
    expect(decoded?.callsign).not.toContain('<');

    // Reject cross-challenge splicing
    expect(decodeChallengeShareToken(token, 'gales-of-november-1975', 75)).toBeNull();

    // Reject impossible time
    expect(decodeChallengeShareToken(token, 'poe-lock-crosswind-approach', 300)).toBeNull();

    // Reject tampered checksum character
    const flipped = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect(decodeChallengeShareToken(flipped, 'poe-lock-crosswind-approach', 75)).toBeNull();
  });
});
