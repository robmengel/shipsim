import { describe, expect, it } from 'vitest';
import { formatTelegraphOrder, TELEGRAPH_DETENTS } from '../../packages/client/src/helm/controls/EngineTelegraph';
import { getHelmPalette, resolveHelmNightBlend } from '../../packages/client/src/helm/helmTheme';

describe('formatTelegraphOrder', () => {
  it('formats all standard Great Lakes detents', () => {
    for (const d of TELEGRAPH_DETENTS) {
      const res = formatTelegraphOrder(d.throttle);
      expect(res.label).toBe(d.label);
      expect(res.shortLabel).toBe(d.shortLabel);
      expect(res.zone).toBe(d.zone);
      expect(res.pctText).toBe(d.zone === 'stop' ? '0%' : `${Math.round(Math.abs(d.throttle) * 100)}%`);
    }
  });

  it('formats intermediate 10% steps and clamps out-of-range orders', () => {
    expect(formatTelegraphOrder(0.8)).toEqual({
      label: '80% AHD',
      shortLabel: '80% AHD',
      zone: 'ahead',
      pctText: '80%',
    });
    expect(formatTelegraphOrder(-0.5)).toEqual({
      label: '50% AST',
      shortLabel: '50% AST',
      zone: 'astern',
      pctText: '50%',
    });
    expect(formatTelegraphOrder(1.5).label).toBe('FULL AHD');
    expect(formatTelegraphOrder(-1.5).label).toBe('FULL AST');
  });
});

describe('helmTheme night dimming', () => {
  it('resolves day, night, and auto illumination blends', () => {
    expect(resolveHelmNightBlend('day', 1)).toBe(0);
    expect(resolveHelmNightBlend('night', 0)).toBe(1);
    expect(resolveHelmNightBlend('auto', 0.1)).toBe(0);
    expect(resolveHelmNightBlend('auto', 0.5)).toBeCloseTo(0.5, 4);
    expect(resolveHelmNightBlend('auto', 0.9)).toBe(1);
  });

  it('switches palette flag and colors cleanly between day and night', () => {
    const day = getHelmPalette(0);
    const night = getHelmPalette(1);
    expect(day.isNight).toBe(false);
    expect(night.isNight).toBe(true);
    expect(day.bg).not.toBe(night.bg);
    expect(day.accent).not.toBe(night.accent);
    expect(night.text).toBe('rgb(255,166,138)');
  });
});
