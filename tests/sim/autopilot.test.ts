import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HeadingAutopilot } from '@shipsim/sim-core/sim/nav/Autopilot';
import { DEG, radToDeg } from '@shipsim/sim-core/shared/units';
import { wrapPi } from '@shipsim/sim-core/sim/core/math';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

function loadVesselDef(name: string): VesselDefinition {
  return JSON.parse(readFileSync(new URL(`../../public/data/vessels/${name}.json`, import.meta.url), 'utf8'));
}

const DT = 1 / 60;

describe('HeadingAutopilot unit logic', () => {
  it('toggles STBY to rounded whole-degree HDG and wraps nudges cleanly across 0/360', () => {
    const ap = new HeadingAutopilot({ lengthM: 222, maxRudderRad: 35 * DEG, isPlaning: false });
    expect(ap.getMode()).toBe('stby');

    const mode = ap.toggleHeadingHold(359.6 * DEG);
    expect(mode).toBe('hdg');
    expect(ap.getTargetHeadingDeg()).toBeCloseTo(0, 4);

    ap.nudgeTargetHeadingDeg(-1);
    expect(ap.getTargetHeadingDeg()).toBeCloseTo(359, 4);

    ap.nudgeTargetHeadingDeg(10);
    expect(ap.getTargetHeadingDeg()).toBeCloseTo(9, 4);

    expect(ap.toggleHeadingHold(9 * DEG)).toBe('stby');
  });

  it('commands shortest-arc starboard or port rudder across north', () => {
    const ap = new HeadingAutopilot({ lengthM: 200, maxRudderRad: 35 * DEG, isPlaning: false });
    ap.engageHeading(10 * DEG);
    const stbd = ap.step(
      { headingRad: 350 * DEG, yawRateRadS: 0, surgeMs: 6, throttle: 0.7 },
      DT,
    );
    expect(stbd.status).toBe('engaged');
    expect(stbd.rudderCmdRad).toBeGreaterThan(0);

    ap.engageHeading(350 * DEG);
    const port = ap.step(
      { headingRad: 10 * DEG, yawRateRadS: 0, surgeMs: 6, throttle: 0.7 },
      DT,
    );
    expect(port.status).toBe('engaged');
    expect(port.rudderCmdRad).toBeLessThan(0);
  });

  it('auto-disengages when inhibited and guards astern / dead-in-water states', () => {
    const ap = new HeadingAutopilot({ lengthM: 125, maxRudderRad: 35 * DEG, isPlaning: false });
    ap.engageHeading(90 * DEG);
    const inh = ap.step(
      { headingRad: 80 * DEG, yawRateRadS: 0, surgeMs: 4, throttle: 0.5, inhibited: true },
      DT,
    );
    expect(inh.mode).toBe('stby');
    expect(inh.status).toBe('unavailable');
    expect(inh.rudderCmdRad).toBe(0);

    ap.engageHeading(90 * DEG);
    const ast = ap.step(
      { headingRad: 80 * DEG, yawRateRadS: 0, surgeMs: -1.5, throttle: -0.4 },
      DT,
    );
    expect(ast.mode).toBe('hdg');
    expect(ast.status).toBe('astern');
    expect(ast.rudderCmdRad).toBe(0);

    const low = ap.step(
      { headingRad: 80 * DEG, yawRateRadS: 0, surgeMs: 0.05, throttle: 0 },
      DT,
    );
    expect(low.mode).toBe('hdg');
    expect(low.status).toBe('low_speed');
    expect(low.rudderCmdRad).toBe(0);
  });

  it('follows external trackTargetHeadingRad dynamically in track mode', () => {
    const ap = new HeadingAutopilot({ lengthM: 150, maxRudderRad: 35 * DEG, isPlaning: false });
    ap.engageTrack(0);
    const snap = ap.step(
      {
        headingRad: 0,
        yawRateRadS: 0,
        surgeMs: 6,
        throttle: 0.6,
        trackTargetHeadingRad: 25 * DEG,
      },
      DT,
    );
    expect(snap.mode).toBe('track');
    expect(snap.status).toBe('engaged');
    expect(snap.targetHeadingDeg).toBeCloseTo(25, 3);
    expect(snap.rudderCmdRad).toBeGreaterThan(0);
  });
});

describe('HeadingAutopilot closed-loop World physics', () => {
  const origin = LAKE_ORIGINS.superior;

  it('settles MV Paul R. Tregurtha on a 30° course change at 70% ahead', () => {
    const def = loadVesselDef('paul-r-tregurtha');
    const world = new World('superior', null, 'calm', 101);
    const v = world.spawnVessel('player', def, { lat: origin.lat, lon: origin.lon, headingDeg: 0, speedKn: 11 });
    v.act.rpm = def.driveUnits.map((d) => 0.7 * d.propeller.maxRpm);

    const maxRud = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: def.dimensions.length, maxRudderRad: maxRud, isPlaning: false });
    ap.engageHeading(30 * DEG);

    let maxOvershootDeg = 0;
    for (let i = 0; i < Math.round(320 / DT); i++) {
      const snap = ap.step(
        { headingRad: v.state.psi, yawRateRadS: v.state.r, surgeMs: v.state.u, throttle: 0.7 },
        DT,
      );
      world.setControls('player', { throttle: 0.7, rudder: snap.rudderCmdRad, thruster: 0 });
      world.step(DT);
      const overshoot = radToDeg(wrapPi(v.state.psi - 30 * DEG));
      if (overshoot > maxOvershootDeg) maxOvershootDeg = overshoot;
    }
    const errDeg = Math.abs(radToDeg(wrapPi(v.state.psi - 30 * DEG)));
    console.log(`[autopilot] Tregurtha 30°: err=${errDeg.toFixed(2)}° r=${v.state.r.toFixed(5)} ovs=${maxOvershootDeg.toFixed(2)}°`);
    expect(errDeg).toBeLessThan(2.5);
    expect(Math.abs(v.state.r)).toBeLessThan(0.002);
    expect(maxOvershootDeg).toBeLessThan(12);
  });

  it('holds SS Edmund Fitzgerald heading in rough beam wind with integral trim', () => {
    const def = loadVesselDef('edmund-fitzgerald');
    const world = new World('superior', null, 'rough', 202);
    const windFrom = world.env.preset.windFromDeg;
    const courseDeg = (windFrom + 90) % 360;
    const v = world.spawnVessel('player', def, { lat: origin.lat, lon: origin.lon, headingDeg: courseDeg, speedKn: 11 });
    v.act.rpm = def.driveUnits.map((d) => 0.75 * d.propeller.maxRpm);

    const maxRud = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: def.dimensions.length, maxRudderRad: maxRud, isPlaning: false });
    ap.engageHeading(courseDeg * DEG);

    let lastTrim = 0;
    for (let i = 0; i < Math.round(240 / DT); i++) {
      const snap = ap.step(
        { headingRad: v.state.psi, yawRateRadS: v.state.r, surgeMs: v.state.u, throttle: 0.75 },
        DT,
      );
      lastTrim = snap.trimRad;
      world.setControls('player', { throttle: 0.75, rudder: snap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    const errDeg = Math.abs(radToDeg(wrapPi(v.state.psi - courseDeg * DEG)));
    console.log(`[autopilot] Fitzgerald rough beam wind: err=${errDeg.toFixed(2)}° trim=${radToDeg(lastTrim).toFixed(2)}°`);
    expect(errDeg).toBeLessThan(3.5);
    expect(Math.abs(lastTrim)).toBeGreaterThan(0.003);
  });

  it('settles Tug Minnesota on a 45° course change cleanly', () => {
    const def = loadVesselDef('tug-minnesota');
    const world = new World('superior', null, 'calm', 303);
    const v = world.spawnVessel('player', def, { lat: origin.lat, lon: origin.lon, headingDeg: 0, speedKn: 9 });
    v.act.rpm = def.driveUnits.map((d) => 0.7 * d.propeller.maxRpm);

    const maxRud = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: def.dimensions.length, maxRudderRad: maxRud, isPlaning: false });
    ap.engageHeading(45 * DEG);

    for (let i = 0; i < Math.round(80 / DT); i++) {
      const snap = ap.step(
        { headingRad: v.state.psi, yawRateRadS: v.state.r, surgeMs: v.state.u, throttle: 0.7 },
        DT,
      );
      world.setControls('player', { throttle: 0.7, rudder: snap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    const errDeg = Math.abs(radToDeg(wrapPi(v.state.psi - 45 * DEG)));
    console.log(`[autopilot] Tug Minnesota 45°: err=${errDeg.toFixed(2)}° r=${v.state.r.toFixed(5)}`);
    expect(errDeg).toBeLessThan(2.0);
  });

  it('stabilizes high-speed Mark V SOC on a 25° turn without oscillation', () => {
    const def = loadVesselDef('mark-v-soc');
    const world = new World('superior', null, 'calm', 404);
    const v = world.spawnVessel('player', def, { lat: origin.lat, lon: origin.lon, headingDeg: 0, speedKn: 38 });
    v.act.rpm = def.driveUnits.map((d) => 0.85 * d.propeller.maxRpm);

    const maxRud = Math.max(...def.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: def.dimensions.length, maxRudderRad: maxRud, isPlaning: true });
    ap.engageHeading(25 * DEG);

    for (let i = 0; i < Math.round(45 / DT); i++) {
      const snap = ap.step(
        { headingRad: v.state.psi, yawRateRadS: v.state.r, surgeMs: v.state.u, throttle: 0.85 },
        DT,
      );
      world.setControls('player', { throttle: 0.85, rudder: snap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    const errDeg = Math.abs(radToDeg(wrapPi(v.state.psi - 25 * DEG)));
    console.log(`[autopilot] Mark V 25° at ${(v.state.u / 0.514444).toFixed(1)} kt: err=${errDeg.toFixed(2)}° r=${v.state.r.toFixed(5)}`);
    expect(errDeg).toBeLessThan(2.5);
  });

  it('settles coupled ATB Mackinac tug-barge on a 20° course change', () => {
    const tugDef = loadVesselDef('great-lakes-tug');
    const bargeDef = loadVesselDef('great-lakes-barge');
    const world = new World('superior', null, 'calm', 505);
    const unit = world.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: origin.lat,
      lon: origin.lon,
      headingDeg: 0,
      speedKn: 9,
    });
    unit.tug.act.rpm = tugDef.driveUnits.map((d) => 0.7 * d.propeller.maxRpm);

    const maxRud = Math.max(...tugDef.driveUnits.map((d) => d.rudder.maxAngleDeg)) * DEG;
    const ap = new HeadingAutopilot({ lengthM: 162, maxRudderRad: maxRud, isPlaning: false });
    ap.engageHeading(20 * DEG);

    for (let i = 0; i < Math.round(220 / DT); i++) {
      const snap = ap.step(
        { headingRad: unit.tug.state.psi, yawRateRadS: unit.tug.state.r, surgeMs: unit.tug.state.u, throttle: 0.7 },
        DT,
      );
      world.setControls('player', { throttle: 0.7, rudder: snap.rudderCmdRad, thruster: 0 });
      world.step(DT);
    }
    const errDeg = Math.abs(radToDeg(wrapPi(unit.tug.state.psi - 20 * DEG)));
    console.log(`[autopilot] ATB Mackinac 20°: err=${errDeg.toFixed(2)}° r=${unit.tug.state.r.toFixed(5)}`);
    expect(errDeg).toBeLessThan(3.0);
  });
});
