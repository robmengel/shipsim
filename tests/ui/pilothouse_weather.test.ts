import { describe, expect, it } from 'vitest';
import {
  WindshieldWeatherModel,
  computeHorizonStabilizedCompensation,
  computeSprayRate,
  cycleWiperMode,
} from '../../packages/client/src/render/vessels/pilothouseWeather';

describe('pilothouseWeather', () => {
  it('cycles wiper modes off -> intermittent -> on -> off', () => {
    expect(cycleWiperMode('off')).toBe('intermittent');
    expect(cycleWiperMode('intermittent')).toBe('on');
    expect(cycleWiperMode('on')).toBe('off');
  });

  it('computes spray rate scaling with sea state, planing speed, fog, pitch slam, and submerge', () => {
    const calm = computeSprayRate({
      hsM: 0.2,
      windKn: 4,
      sogMs: 3,
      visibilityM: 15000,
      pitchRad: 0,
      isPlaning: false,
      isSubmerged: false,
      realDt: 0.05,
      wiperMode: 'off',
    });
    expect(calm).toBe(0);

    const storm = computeSprayRate({
      hsM: 3.0,
      windKn: 38,
      sogMs: 10,
      visibilityM: 600,
      pitchRad: -0.06,
      isPlaning: false,
      isSubmerged: false,
      realDt: 0.05,
      wiperMode: 'off',
    });
    expect(storm).toBeGreaterThan(0.65);

    const planing = computeSprayRate({
      hsM: 1.5,
      windKn: 14,
      sogMs: 12,
      visibilityM: 15000,
      pitchRad: 0,
      isPlaning: true,
      isSubmerged: false,
      realDt: 0.05,
      wiperMode: 'off',
    });
    const displacement = computeSprayRate({
      hsM: 1.5,
      windKn: 14,
      sogMs: 12,
      visibilityM: 15000,
      pitchRad: 0,
      isPlaning: false,
      isSubmerged: false,
      realDt: 0.05,
      wiperMode: 'off',
    });
    expect(planing).toBeGreaterThan(displacement);

    const sub = computeSprayRate({
      hsM: 0,
      windKn: 0,
      sogMs: 2,
      visibilityM: 15000,
      pitchRad: 0,
      isPlaning: false,
      isSubmerged: true,
      realDt: 0.05,
      wiperMode: 'off',
    });
    expect(sub).toBe(0.95);
  });

  it('builds wetness, clears with continuous wipers, triggers swish edge, and rotates spin screen', () => {
    const model = new WindshieldWeatherModel();
    const base = {
      hsM: 2.8,
      windKn: 34,
      sogMs: 9,
      visibilityM: 1000,
      pitchRad: -0.04,
      isPlaning: false,
      isSubmerged: false,
      realDt: 0.05,
    };

    let wetPeak = 0;
    for (let i = 0; i < 60; i++) {
      const s = model.step({ ...base, wiperMode: 'off' });
      wetPeak = Math.max(wetPeak, s.wetness);
      expect(s.wiperActive).toBe(false);
    }
    expect(wetPeak).toBeGreaterThan(0.5);

    let sawSwish = false;
    let spinDelta = 0;
    let prevSpin = 0;
    let lastWet = wetPeak;
    for (let i = 0; i < 80; i++) {
      const s = model.step({ ...base, wiperMode: 'on' });
      if (s.wiperSwishEdge) sawSwish = true;
      if (i === 0) prevSpin = s.spinScreenRad;
      else if (s.spinScreenRad !== prevSpin) spinDelta++;
      lastWet = s.wetness;
      expect(s.wiperActive).toBe(true);
    }
    expect(sawSwish).toBe(true);
    expect(spinDelta).toBeGreaterThan(10);
    expect(lastWet).toBeLessThan(wetPeak);

    // Turning off smoothly parks blade back at -0.68 rad
    let parked = 0;
    for (let i = 0; i < 40; i++) {
      parked = model.step({ ...base, hsM: 0, windKn: 0, sogMs: 0, wiperMode: 'off' }).wiperAngleRad;
    }
    expect(parked).toBeCloseTo(-0.68, 4);
  });

  it('triggers intermittent wiper sweep and parks between cycles', () => {
    const model = new WindshieldWeatherModel();
    let sawActive = false;
    let sawIdleAfterActive = false;
    for (let i = 0; i < 160; i++) {
      const s = model.step({
        hsM: 0.1,
        windKn: 3,
        sogMs: 2,
        visibilityM: 15000,
        pitchRad: 0,
        isPlaning: false,
        isSubmerged: false,
        realDt: 0.05,
        wiperMode: 'intermittent',
      });
      if (s.wiperActive) sawActive = true;
      else if (sawActive) sawIdleAfterActive = true;
    }
    expect(sawActive).toBe(true);
    expect(sawIdleAfterActive).toBe(true);
  });

  it('computes clamped counter-pitch/roll horizon stabilization compensation', () => {
    expect(computeHorizonStabilizedCompensation(0.1, -0.2, false)).toEqual({
      pitchCompRad: 0,
      rollCompRad: 0,
    });
    const mild = computeHorizonStabilizedCompensation(0.1, -0.2, true);
    expect(mild.pitchCompRad).toBeCloseTo(-0.055, 4);
    expect(mild.rollCompRad).toBeCloseTo(0.144, 4);

    const extreme = computeHorizonStabilizedCompensation(1.0, -1.0, true);
    expect(extreme.pitchCompRad).toBe(-0.16);
    expect(extreme.rollCompRad).toBe(0.28);
  });
});
