import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEG, KNOT } from '@shipsim/sim-core/shared/units';
import { clamp, wrapPi } from '@shipsim/sim-core/sim/core/math';
import { Environment } from '@shipsim/sim-core/sim/environment/Environment';
import { notchGeometry } from '@shipsim/sim-core/sim/tugbarge/couplings/RigidNotch';
import { BARGE_BOW_FRAC, TUG_BITT_FRAC } from '@shipsim/sim-core/sim/tugbarge/couplings/Hawser';
import { TugBargeUnit } from '@shipsim/sim-core/sim/tugbarge/TugBargeUnit';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;
const geo = new Geo(LAKE_ORIGINS.stclair);

function pinVerticalError(unit: TugBargeUnit): number {
  const geom = notchGeometry(unit.barge, unit.tug);
  const zBarge = unit.barge.heave + geom.xBargePin * unit.barge.pitch;
  const zTug = unit.tug.heave + geom.xTugPin * unit.tug.pitch;
  return Math.abs(zTug - zBarge);
}

describe('ITB (Rigid Notch) tug-barge combo', () => {
  it('reaches plausible full-ahead speed with zero notch drift or relative pitch in rough seas', () => {
    const unit = new TugBargeUnit('itb', tugDef, bargeDef, 'itb', { east: 0, north: 0, psi: 0, speedKn: 0 });
    unit.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(900 / DT); i++) unit.step(DT);

    const speedKn = unit.tug.state.u / KNOT;
    const geom = notchGeometry(unit.barge, unit.tug);
    const centerSep = Math.hypot(unit.barge.state.east - unit.tug.state.east, unit.barge.state.north - unit.tug.state.north);
    console.log(`[tugbarge] ITB calm full-ahead: speed=${speedKn.toFixed(2)} kn, sepErr=${Math.abs(centerSep - geom.centerDistM).toExponential(2)} m`);
    expect(speedKn).toBeGreaterThan(10.0);
    expect(speedKn).toBeLessThan(14.5);
    expect(Math.abs(centerSep - geom.centerDistM)).toBeLessThan(1e-3);

    // Rough seas head-on (rough windFromDeg = 245): rigid notch locks pitch/roll strictly.
    const env = new Environment('rough', 501);
    unit.tug.state.psi = 245 * DEG;
    unit.barge.state.psi = 245 * DEG;
    let maxRelPitch = 0;
    let maxRelRoll = 0;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      unit.step(DT, geo, null, env, i * DT);
      maxRelPitch = Math.max(maxRelPitch, Math.abs(unit.tug.pitch - unit.barge.pitch));
      maxRelRoll = Math.max(maxRelRoll, Math.abs(unit.tug.roll - unit.barge.roll));
    }
    expect(maxRelPitch).toBeLessThan(1e-4);
    expect(maxRelRoll).toBeLessThan(1e-4);
    expect(pinVerticalError(unit)).toBeLessThan(1e-3);
  });

  it('remote barge bow thruster turns the entire rigid ITB unit at rest', () => {
    const unit = new TugBargeUnit('itb-bt', tugDef, bargeDef, 'itb', { east: 0, north: 0, psi: 0, speedKn: 0 });
    unit.setInput({ throttle: 0, rudder: 0, thruster: 1 });
    for (let i = 0; i < Math.round(120 / DT); i++) unit.step(DT);

    const rotDegMin = (unit.tug.state.r / DEG) * 60;
    console.log(`[tugbarge] ITB bow thruster at rest: ROT=${rotDegMin.toFixed(1)} °/min, act=${unit.tug.act.thruster.toFixed(2)}`);
    expect(rotDegMin).toBeGreaterThan(15);
    expect(Math.abs(wrapPi(unit.tug.state.psi - unit.barge.state.psi))).toBeLessThan(1e-4);
  });
});

describe('ATB (Pinned Notch) tug-barge combo', () => {
  it('holds exact pin coincidence, articulates independently in rough seas, and stays safe in moderate chop', () => {
    // 1. Calm steady speed & exact pin coincidence.
    const calmUnit = new TugBargeUnit('atb', tugDef, bargeDef, 'atb', { east: 0, north: 0, psi: 245 * DEG, speedKn: 8 });
    calmUnit.setInput({ throttle: 0.7, rudder: 0, thruster: 0 });
    const modEnv = new Environment('moderate', 602);
    for (let i = 0; i < Math.round(90 / DT); i++) {
      calmUnit.step(DT, geo, null, modEnv, i * DT);
      expect(pinVerticalError(calmUnit)).toBeLessThan(1e-3);
    }
    console.log(`[tugbarge] ATB moderate chop status=${calmUnit.coupling.status}, maxLoad=${(calmUnit.coupling.loadRatio * 100).toFixed(1)}%`);
    expect(calmUnit.coupling.status).toBe('coupled');

    // 2. Rough head seas produce genuine relative pitch about the pins while staying coupled/warning.
    const roughEnv = new Environment('rough', 602);
    const roughUnit = new TugBargeUnit('atb-rough', tugDef, bargeDef, 'atb', {
      east: 0,
      north: 0,
      psi: roughEnv.preset.windFromDeg * DEG,
      speedKn: 9,
    });
    roughUnit.setInput({ throttle: 0.65, rudder: 0, thruster: 0 });
    let maxRelPitchDeg = 0;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      roughUnit.step(DT, geo, null, roughEnv, i * DT);
      maxRelPitchDeg = Math.max(maxRelPitchDeg, Math.abs(roughUnit.tug.pitch - roughUnit.barge.pitch) / DEG);
      if (roughUnit.coupling.status === 'coupled' || roughUnit.coupling.status === 'warning') {
        expect(pinVerticalError(roughUnit)).toBeLessThan(1e-3);
      }
    }
    console.log(`[tugbarge] ATB rough head seas: maxRelPitch=${maxRelPitchDeg.toFixed(2)}°, status=${roughUnit.coupling.status}`);
    expect(maxRelPitchDeg).toBeGreaterThan(1.5);
    expect(roughUnit.coupling.status).not.toBe('disconnected');
  });

  it('disconnects pins when pushed hard into 20-ft Extreme Storm head seas, and manual toggleCoupling uncouples/recouples', () => {
    const stormEnv = new Environment('storm', 909);
    const stormUnit = new TugBargeUnit('atb-storm', tugDef, bargeDef, 'atb', {
      east: 0,
      north: 0,
      psi: stormEnv.preset.windFromDeg * DEG,
      speedKn: 11.5,
    });
    stormUnit.setInput({ throttle: 1, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(90 / DT); i++) {
      stormUnit.step(DT, geo, null, stormEnv, i * DT);
    }
    console.log(`[tugbarge] ATB storm failure: status=${stormUnit.coupling.status}, fatigue=${stormUnit.coupling.fatigue.toFixed(1)}%`);
    expect(stormUnit.coupling.status).toBe('disconnected');

    // Manual uncouple via toggleCoupling() disables barge thruster and lets tug back clear.
    const world = new World('stclair', null, 'calm', 12);
    const unit = world.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: 42.44167,
      lon: -82.78667,
      headingDeg: 41,
      speedKn: 0,
    });
    world.setControls('player', { throttle: 0, rudder: 0, thruster: 1 });
    for (let i = 0; i < Math.round(5 / DT); i++) world.step(DT);
    expect(unit.barge.act.thruster).toBeGreaterThan(0.5);

    expect(world.toggleCoupling('player')).toBe(true);
    expect(unit.coupling.status).toBe('disconnected');
    world.setControls('player', { throttle: -0.5, rudder: 0, thruster: 1 });
    for (let i = 0; i < Math.round(8 / DT); i++) world.step(DT);
    expect(unit.barge.act.thruster).toBe(0);
    expect(unit.tug.act.thruster).toBe(0);
    const geom = notchGeometry(unit.barge, unit.tug);
    const sep = Math.hypot(unit.barge.state.east - unit.tug.state.east, unit.barge.state.north - unit.tug.state.north);
    expect(sep).toBeGreaterThan(geom.centerDistM + 3);
  });
});

describe('Hawser Tow tug-barge combo', () => {
  it('pulls the 460-ft barge smoothly up to towing speed (7-12 kn) and tracks a turn without parting', () => {
    const unit = new TugBargeUnit('tow', tugDef, bargeDef, 'hawser', { east: 0, north: 0, psi: 0, speedKn: 0 }, 90);
    unit.setInput({ throttle: 0.9, rudder: 0, thruster: 0 });
    for (let i = 0; i < Math.round(450 / DT); i++) unit.step(DT);

    const towKn = unit.barge.state.u / KNOT;
    const snap = unit.couplingSnapshot();
    console.log(
      `[tugbarge] hawser straight tow: speed=${towKn.toFixed(2)} kn, tension=${(snap.forceN / 1000).toFixed(0)} kN, span=${snap.hawserSpanM?.toFixed(2)} m, status=${snap.status}`,
    );
    expect(snap.status === 'coupled' || snap.status === 'warning').toBe(true);
    expect(towKn).toBeGreaterThan(7.0);
    expect(towKn).toBeLessThan(12.0);
    expect(snap.forceN).toBeGreaterThan(150_000);

    // Course change to 060° using proportional helm: tug leads 460-ft barge smoothly onto new course.
    const startPsi = unit.tug.state.psi;
    const targetPsi = 60 * DEG;
    for (let i = 0; i < Math.round(180 / DT); i++) {
      const hdgErr = wrapPi(targetPsi - unit.tug.state.psi);
      const rudderCmd = clamp(hdgErr * 0.6 - unit.tug.state.r * 8, -12 * DEG, 12 * DEG);
      unit.setInput({ throttle: 0.9, rudder: rudderCmd, thruster: 0 });
      unit.step(DT);
    }
    const tugDeltaPsi = Math.abs(wrapPi(unit.tug.state.psi - startPsi)) / DEG;
    const bargeDeltaPsi = Math.abs(wrapPi(unit.barge.state.psi - startPsi)) / DEG;
    const hdgDiff = Math.abs(wrapPi(unit.tug.state.psi - unit.barge.state.psi)) / DEG;
    console.log(
      `[tugbarge] hawser turn: tugTurn=${tugDeltaPsi.toFixed(1)}°, bargeTurn=${bargeDeltaPsi.toFixed(1)}°, ` +
        `hdgDiff=${hdgDiff.toFixed(1)}°, status=${unit.coupling.status}`,
    );
    expect(unit.coupling.status).not.toBe('parted');
    expect(tugDeltaPsi).toBeGreaterThan(45);
    expect(bargeDeltaPsi).toBeGreaterThan(40);
    expect(hdgDiff).toBeLessThan(20);
  });

  it('parts the hawser under severe snap overload, leaving barge adrift while tug stays powered', () => {
    const unit = new TugBargeUnit('snap', tugDef, bargeDef, 'hawser', { east: 0, north: 0, psi: 0, speedKn: 0 }, 90);
    // Create large excess slack (28 m), then punch Full Ahead straight out to snap-load the wire.
    const cDist = -TUG_BITT_FRAC * tugDef.dimensions.length + (90 - 28) + BARGE_BOW_FRAC * bargeDef.dimensions.length;
    unit.barge.state.north = unit.tug.state.north - cDist;
    unit.setInput({ throttle: 1, rudder: 0, thruster: 0 });

    let partedAt = -1;
    for (let i = 0; i < Math.round(60 / DT); i++) {
      unit.step(DT);
      if (partedAt < 0 && unit.coupling.status === 'parted') {
        partedAt = i * DT;
      }
    }
    console.log(`[tugbarge] hawser snap test: status=${unit.coupling.status} at t=${partedAt.toFixed(1)} s, tugU=${(unit.tug.state.u / KNOT).toFixed(1)} kn, bargeU=${(unit.barge.state.u / KNOT).toFixed(1)} kn`);
    expect(unit.coupling.status).toBe('parted');
    expect(partedAt).toBeGreaterThan(0);

    // After parting, force drops to zero and barge loses way while tug stays powered ahead.
    expect(unit.coupling.forceN).toBe(0);
    expect(unit.tug.state.u).toBeGreaterThan(unit.barge.state.u + 3 * KNOT);
  });
});
