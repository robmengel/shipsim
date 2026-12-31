import { describe, expect, it } from 'vitest';
import {
  computeBridgeWingHalfSpanM,
  computePilothouseLighting,
  getPilothouseSpec,
  resolvePilothouseArchetype,
} from '../../packages/client/src/render/vessels/pilothouseSpec';

const FLEET_VESSELS: readonly { defId: string; beamM: number; archetype: string }[] = [
  { defId: 'edmund-fitzgerald', beamM: 22.9, archetype: 'classic_laker' },
  { defId: 'wilfred-sykes', beamM: 21.3, archetype: 'classic_laker' },
  { defId: 'ss-badger', beamM: 18.1, archetype: 'classic_laker' },
  { defId: 'paul-r-tregurtha', beamM: 32.0, archetype: 'modern_panoramic' },
  { defId: 'viking-octantis', beamM: 21.5, archetype: 'modern_panoramic' },
  { defId: 'tug-minnesota', beamM: 6.7, archetype: 'tug_360' },
  { defId: 'great-lakes-tug', beamM: 15.8, archetype: 'tug_360' },
  { defId: 'mark-v-soc', beamM: 5.3, archetype: 'naval_open' },
  { defId: 'uss-silversides', beamM: 8.3, archetype: 'conning_tower' },
  { defId: 'ss-chad', beamM: 1.56, archetype: 'naval_open' },
];

describe('pilothouseSpec (Milestone 10A)', () => {
  it('resolves all 10 player hull defs and fallback to the 5 cabin archetypes', () => {
    for (const v of FLEET_VESSELS) {
      expect(resolvePilothouseArchetype(v.defId)).toBe(v.archetype);
    }
    expect(resolvePilothouseArchetype('unknown-hull')).toBe('classic_laker');
  });

  it('maintains unobstructed eye-relative geometry invariants across every vessel', () => {
    for (const v of FLEET_VESSELS) {
      const spec = getPilothouseSpec(v.defId);
      expect(spec.floorY).toBeLessThan(spec.sillY);
      expect(spec.sillY).toBeLessThan(0);
      expect(spec.headerY).toBeGreaterThan(0);
      expect(spec.ceilingY).toBeGreaterThan(spec.headerY);
      expect(spec.frontZ).toBeLessThan(-0.5);
      expect(spec.aftZ).toBeGreaterThan(0.5);
      expect(spec.eyeForwardClearanceM).toBeGreaterThanOrEqual(0);
    }
    expect(getPilothouseSpec('mark-v-soc').glassRakeRad).toBeLessThan(0);
    expect(getPilothouseSpec('edmund-fitzgerald').glassRakeRad).toBeGreaterThan(0);
    expect(getPilothouseSpec('tug-minnesota').palette.accent).toBe('#b8322a');
    const ssChad = getPilothouseSpec('ss-chad');
    expect(ssChad.skipInteriorMesh).toBe(true);
    expect(ssChad.hasBridgeWings).toBe(false);
    expect(ssChad.eyeForwardClearanceM).toBe(0);
  });

  it('restricts cantilevered bridge wings to modern panoramic vessels and clamps wingless stations inside the cabin', () => {
    for (const v of FLEET_VESSELS) {
      const spec = getPilothouseSpec(v.defId);
      const wantWings = v.defId === 'paul-r-tregurtha' || v.defId === 'viking-octantis';
      expect(spec.hasBridgeWings).toBe(wantWings);
      const span = computeBridgeWingHalfSpanM(v.defId, v.beamM);
      if (wantWings) {
        expect(span).toBeCloseTo(v.beamM * 0.48 + 0.6, 5);
      } else {
        expect(span).toBeLessThan(spec.cabinHalfW);
        expect(span).toBeGreaterThanOrEqual(0.35);
      }
    }
  });

  it('interpolates day-to-night red chart lamp lighting and subtle glass opacity', () => {
    const day = computePilothouseLighting(0);
    const dusk = computePilothouseLighting(0.5);
    const night = computePilothouseLighting(1);

    expect(day.chartLampIntensity).toBeLessThan(dusk.chartLampIntensity);
    expect(dusk.chartLampIntensity).toBeLessThan(night.chartLampIntensity);
    expect(day.cabinFillIntensity).toBeGreaterThan(night.cabinFillIntensity);
    expect(day.instrumentBacklight).toBeLessThan(night.instrumentBacklight);
    expect(day.glassOpacity).toBeLessThanOrEqual(0.15);
    expect(night.glassOpacity).toBeLessThanOrEqual(0.15);
    expect(day.lampHex).toBe(0xffe1b8);
    expect(night.lampHex).toBe(0xff2c1a);
    expect(night.gaugeHex).toBe(0xff4e2a);
  });
});
