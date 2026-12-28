import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import {
  computeVesselWakeSource,
  sampleSingleWake,
  sampleWakeField,
  type VesselWakeSource,
} from '@shipsim/sim-core/sim/hydro/WakePhysics';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { WakeTrailTracker } from '../../packages/client/src/render/water/WakeField';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);

function makeMovingSource(
  id: string,
  east: number,
  north: number,
  headingDeg: number,
  speedKn: number,
  rRadS = 0,
  def: VesselDefinition = huronDef,
  suppressBowWave = false,
): VesselWakeSource {
  const u = speedKn * KNOT;
  return computeVesselWakeSource(
    id,
    id,
    def,
    east,
    north,
    headingDeg * DEG,
    u,
    rRadS,
    [def.driveUnits[0]!.propeller.maxRpm * 0.8],
    0,
    25,
    suppressBowWave,
  );
}

describe('WakeTrailTracker (curved persistent wakes)', () => {
  it('pre-seeds an underway vessel trail immediately on first sighting', () => {
    const tracker = new WakeTrailTracker();
    const src = makeMovingSource('ship-a', 0, 0, 0, 14);
    tracker.update([src], 10);

    const trail = tracker.getTrail('ship-a');
    expect(trail).toBeDefined();
    expect(trail!.active).toBe(true);
    expect(trail!.nodes.length).toBeGreaterThanOrEqual(20);
    // Head sits at bow (+0.48*L north), tail trails astern southward.
    expect(trail!.nodes[0]!.north).toBeCloseTo(0.48 * huronDef.dimensions.length, 1);
    expect(trail!.nodes[trail!.nodes.length - 1]!.north).toBeLessThan(0);
  });

  it('records curved breadcrumb positions during turns and keeps fading after stop/departure', () => {
    const tracker = new WakeTrailTracker();
    let east = 0;
    let north = 0;
    let hdgDeg = 0;
    let t = 0;
    const speedKn = 14;
    const speedMs = speedKn * KNOT;
    const dt = 0.5;

    for (let i = 0; i < 40; i++) {
      hdgDeg += 2.2 * dt; // steady starboard turn
      const psi = hdgDeg * DEG;
      east += Math.sin(psi) * speedMs * dt;
      north += Math.cos(psi) * speedMs * dt;
      t += dt;
      tracker.update([makeMovingSource('turner', east, north, hdgDeg, speedKn, 2.2 * DEG)], t);
    }

    const trail = tracker.getTrail('turner')!;
    expect(trail.nodes.length).toBeGreaterThan(20);
    const head = trail.nodes[0]!;
    const tail = trail.nodes[trail.nodes.length - 1]!;
    // Heading rotated significantly eastward along the curved track.
    expect(head.sinPsi).toBeGreaterThan(tail.sinPsi + 0.25);
    expect(head.east).toBeGreaterThan(tail.east + 20);

    // Departing vessel leaves trail alive & fading until TRAIL_LIFETIME_S expires.
    tracker.update([], t + 10);
    expect(tracker.getTrail('turner')).toBeDefined();
    expect(tracker.getTrail('turner')!.active).toBe(false);

    // Advancing past lifetime (in small steps to avoid jump reset) prunes the expired trail.
    for (let s = 1; s <= 5; s++) {
      tracker.update([], t + 10 + s * 10);
    }
    expect(tracker.getTrail('turner')).toBeUndefined();
  });

  it('resets trails on teleport, backward clock jump, and keeps multiple vessels independent', () => {
    const tracker = new WakeTrailTracker();
    const a = makeMovingSource('a', 0, 0, 0, 12);
    const b = makeMovingSource('b', 300, 100, 90, 10, 0, clairDef);
    tracker.update([a, b], 10);
    expect(tracker.getTrails()).toHaveLength(2);

    // Teleport ship 'a' > 150 m while keeping ship 'b' continuous.
    const aTele = makeMovingSource('a', 1000, 1000, 45, 12);
    const bNext = makeMovingSource('b', 305, 100, 90, 10, 0, clairDef);
    tracker.update([aTele, bNext], 11);
    const trailA = tracker.getTrail('a')!;
    const trailB = tracker.getTrail('b')!;
    expect(trailA.nodes[0]!.east).toBeGreaterThan(950);
    expect(trailA.nodes[trailA.nodes.length - 1]!.east).toBeGreaterThan(700);
    expect(trailB.nodes[0]!.east).toBeGreaterThan(trailB.nodes[trailB.nodes.length - 1]!.east);

    // Backward time jump clears all tracks cleanly.
    tracker.update([], 0);
    expect(tracker.getTrails()).toHaveLength(0);
  });
});

describe('WakePhysics feathered Kelvin echelons, bow pressure wave, and breaking boost', () => {
  it('oscillates along the Kelvin cusp line with feathered echelon wavelets', () => {
    const src = makeMovingSource('echelon', 0, 0, 0, 14.5);
    const tanA = Math.tan(src.wakeAngleRad);
    const y0 = 0.36 * huronDef.dimensions.beam;
    const etas: number[] = [];
    for (let s = 40; s <= 180; s += 5) {
      const north = 0.48 * huronDef.dimensions.length - s;
      const east = y0 + s * tanA;
      etas.push(sampleSingleWake(src, east, north, 5).eta);
    }
    const maxEta = Math.max(...etas);
    const minEta = Math.min(...etas);
    expect(maxEta).toBeGreaterThan(0.15);
    expect(maxEta - minEta).toBeGreaterThan(0.12);
  });

  it('produces bow shoulder pressure wave and respects suppressBowWave', () => {
    const normal = makeMovingSource('bow-on', 0, 0, 0, 14, 0, huronDef, false);
    const suppressed = makeMovingSource('bow-off', 0, 0, 0, 14, 0, huronDef, true);
    // Just off the starboard bow shoulder (s = 0.08 * L behind bow, y ≈ 0.49 * B).
    const e = 0.49 * huronDef.dimensions.beam;
    const n = 0.4 * huronDef.dimensions.length;
    const sOn = sampleSingleWake(normal, e, n, 2);
    const sOff = sampleSingleWake(suppressed, e, n, 2);
    expect(sOn.eta).toBeGreaterThan(sOff.eta + 0.05);
    expect(sOn.foam).toBeGreaterThan(sOff.foam);
  });

  it('boosts breaking foam when two wakes constructively superpose', () => {
    const s1 = makeMovingSource('w1', 0, 0, 0, 14.5);
    const s2 = makeMovingSource('w2', 0, 0, 0, 14.5);
    // Find a high-crest point on s1's cusp line.
    const tanA = Math.tan(s1.wakeAngleRad);
    const y0 = 0.36 * huronDef.dimensions.beam;
    let bestE = 0;
    let bestN = 0;
    let bestEta = -Infinity;
    for (let s = 30; s <= 120; s += 2) {
      const n = 0.48 * huronDef.dimensions.length - s;
      const e = y0 + s * tanA;
      const v = sampleSingleWake(s1, e, n, 5).eta;
      if (v > bestEta) {
        bestEta = v;
        bestE = e;
        bestN = n;
      }
    }
    const solo = sampleWakeField([s1], bestE, bestN, 5);
    const combined = sampleWakeField([s1, s2], bestE, bestN, 5);
    expect(Math.abs(combined.eta)).toBeGreaterThan(Math.abs(solo.eta) * 1.8);
    expect(combined.foam).toBeGreaterThanOrEqual(solo.foam);
    expect(combined.foam).toBeGreaterThan(0.4);
  });
});
