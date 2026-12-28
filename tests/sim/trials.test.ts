// Headless sea trials for the test vessel. These double as regression tests and as a
// quick way to sanity-check hydro coefficients (run `npx vitest run -t trials` to see the log).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const def: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/wilfred-sykes.json', import.meta.url), 'utf8'),
);
const DT = 1 / 60;

function newVessel(speedMs = 0): Vessel {
  return new Vessel('test', def, { east: 0, north: 0, psi: 0, u: speedMs, v: 0, r: 0 });
}

function run(v: Vessel, seconds: number, each?: (t: number) => void): void {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) {
    v.step(DT);
    each?.(i * DT);
  }
}

function steadyAhead(): Vessel {
  const v = newVessel();
  v.setInput({ throttle: 1, rudder: 0, thruster: 0 });
  run(v, 900);
  return v;
}

describe('sea trials: wilfred-sykes', () => {
  it('stays put with no input', () => {
    const v = newVessel();
    run(v, 120);
    expect(Math.hypot(v.state.east, v.state.north)).toBeLessThan(1e-6);
  });

  it('reaches a plausible full-ahead speed (13.5-16.5 kn)', () => {
    const v = steadyAhead();
    const kn = v.state.u / KNOT;
    console.log(`[trials] full ahead steady speed: ${kn.toFixed(2)} kn`);
    expect(kn).toBeGreaterThan(13.5);
    expect(kn).toBeLessThan(16.5);
  });

  it('35° turning circle has a plausible tactical diameter (1.5-5 L)', () => {
    const v = steadyAhead();
    v.state.east = 0;
    v.state.north = 0;
    v.state.psi = 0;
    v.setInput({ throttle: 1, rudder: 35 * DEG, thruster: 0 });
    let advance = 0;
    let tactical = 0;
    let unwrapped = 0;
    let lastPsi = 0;
    let t90 = 0;
    run(v, 600, (t) => {
      let d = v.state.psi - lastPsi;
      if (d < -Math.PI) d += 2 * Math.PI;
      if (d > Math.PI) d -= 2 * Math.PI;
      unwrapped += d;
      lastPsi = v.state.psi;
      if (!t90 && unwrapped >= Math.PI / 2) {
        advance = v.state.north;
        t90 = t;
      }
      if (!tactical && unwrapped >= Math.PI) tactical = v.state.east;
    });
    const L = def.dimensions.length;
    const steadyKn = v.state.u / KNOT;
    const rotDegMin = (v.state.r / DEG) * 60;
    console.log(
      `[trials] turn 35° stbd: advance ${(advance / L).toFixed(2)} L, tactical dia ${(tactical / L).toFixed(2)} L, ` +
        `t90 ${t90.toFixed(0)} s, steady ${steadyKn.toFixed(1)} kn, ROT ${rotDegMin.toFixed(0)} °/min, drift ${(
          Math.atan2(-v.state.v, v.state.u) / DEG
        ).toFixed(1)}°`,
    );
    expect(tactical / L).toBeGreaterThan(1.5);
    expect(tactical / L).toBeLessThan(5);
  });

  it('turns are symmetric port/starboard', () => {
    const a = steadyAhead();
    const b = steadyAhead();
    a.setInput({ throttle: 1, rudder: 20 * DEG, thruster: 0 });
    b.setInput({ throttle: 1, rudder: -20 * DEG, thruster: 0 });
    run(a, 120);
    run(b, 120);
    expect(a.state.r).toBeCloseTo(-b.state.r, 6);
  });

  it('10/10 zig-zag first overshoot is reasonable', () => {
    const w = steadyAhead();
    w.state.psi = 0;
    w.setInput({ throttle: 1, rudder: 10 * DEG, thruster: 0 });
    let switched = false;
    let maxH = 0;
    run(w, 200, () => {
      const h = w.state.psi > Math.PI ? w.state.psi - 2 * Math.PI : w.state.psi;
      if (!switched && h >= 10 * DEG) {
        switched = true;
        w.setInput({ throttle: 1, rudder: -10 * DEG, thruster: 0 });
      }
      if (switched) maxH = Math.max(maxH, h);
    });
    const os = maxH / DEG - 10;
    console.log(`[trials] 10/10 zig-zag first overshoot: ${os.toFixed(1)}°`);
    expect(os).toBeGreaterThan(0);
    expect(os).toBeLessThan(25);
  });

  it('crash stop distance is plausible', () => {
    const v = steadyAhead();
    v.state.north = 0;
    v.setInput({ throttle: -1, rudder: 0, thruster: 0 });
    let dist = 0;
    let time = 0;
    run(v, 600, (t) => {
      if (!dist && v.state.u <= 0) {
        dist = v.state.north;
        time = t;
      }
    });
    console.log(`[trials] crash stop: ${(dist / def.dimensions.length).toFixed(1)} L in ${time.toFixed(0)} s`);
    expect(dist).toBeGreaterThan(0);
    expect(dist / def.dimensions.length).toBeLessThan(15);
  });

  it('bow thruster turns the boat at rest', () => {
    const v = newVessel();
    v.setInput({ throttle: 0, rudder: 0, thruster: 1 });
    run(v, 120);
    console.log(`[trials] bow thruster at rest: ${((v.state.r / DEG) * 60).toFixed(0)} °/min after 120 s`);
    expect(v.state.r).toBeGreaterThan(0);
  });
});
