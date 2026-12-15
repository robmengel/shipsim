import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  buildVesselMesh,
  createUssSilversides,
  type UssSilversidesParts,
} from '../../packages/client/src/render/vessels/VesselMesh';
import {
  FLAG_SUBMERGE,
  decodeControlIntent,
  encodeControlIntent,
} from '@shipsim/sim-core/protocol/wire';
import { DepthField } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { Vessel } from '@shipsim/sim-core/sim/vessel/Vessel';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

const silversidesDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/uss-silversides.json', import.meta.url), 'utf8'),
);

const DT = 1 / 60;

function runVessel(v: Vessel, seconds: number, depthField: DepthField | null = null): void {
  const geo = new Geo(LAKE_ORIGINS.stclair);
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    v.step(DT, geo, depthField, undefined, i * DT);
  }
}

function makeFlatDepthField(depthM: number): DepthField {
  const origin = LAKE_ORIGINS.stclair;
  const cols = 5;
  const rows = 5;
  const elevationScale = 0.01;
  const field = new DepthField({
    lake: 'stclair',
    datum: 'LWD',
    ulLat: origin.lat + 0.1,
    ulLon: origin.lon - 0.1,
    dLat: 0.05,
    dLon: 0.05,
    rows,
    cols,
    tileSize: 5,
    tileRows: 1,
    tileCols: 1,
    elevationScale,
    nodata: -32768,
    minElevation: -50,
    maxElevation: 10,
  });
  field.setTile(0, 0, new Int16Array(rows * cols).fill(Math.round(-depthM / elevationScale)));
  return field;
}

describe('USS Silversides (SS-236 · Mare Island Gato-class)', () => {
  it('createUssSilversides and buildVesselMesh produce valid procedural geometry and parts', () => {
    const sub = createUssSilversides({ lod: true });
    expect(sub).toBeInstanceOf(THREE.Group);
    const parts = sub.userData.silversides as UssSilversidesParts;
    expect(parts.rudders).toHaveLength(1);
    expect(parts.propellers).toHaveLength(2);
    expect(parts.bowPlanes).toHaveLength(2);
    expect(parts.bridgeEye.y).toBeGreaterThan(5.0);
    expect(parts.bridgeEye.y).toBeLessThan(7.0);
    parts.setBowPlanesStowed(false);
    expect(Math.abs(parts.bowPlanes[0]!.rotation.z)).toBeLessThan(0.01);
    parts.setBowPlanesStowed(true);
    expect(Math.abs(parts.bowPlanes[0]!.rotation.z)).toBeGreaterThan(1.3);
    parts.dispose();

    const meshInfo = buildVesselMesh(silversidesDef);
    expect(meshInfo.defId).toBe('uss-silversides');
    expect(meshInfo.rudders).toHaveLength(1);
    expect(meshInfo.searchlight).toBeTruthy();
    expect(meshInfo.navLights).toBeTruthy();
    expect(meshInfo.whistlePuff).toBeNull();
    (meshInfo.group.userData.silversides as UssSilversidesParts).dispose();
  });

  it('submerges smoothly to conning-tower trim (-3.55 m) in deep water and surfaces back to 0 m', () => {
    const v = new Vessel('player', silversidesDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    const deepField = makeFlatDepthField(40);

    runVessel(v, 0.5, deepField);
    expect(v.heave).toBeCloseTo(0, 2);

    v.submergeCommand = true;
    runVessel(v, 15, deepField);
    expect(v.submergeDepthM).toBeCloseTo(3.55, 2);
    expect(v.heave).toBeCloseTo(-3.55, 2);
    expect(v.damage.floodFraction).toBe(0);
    expect(v.damage.isSunk).toBe(false);
    expect(v.damage.isGrounded).toBe(false);
    expect(v.snapshot(new Geo(LAKE_ORIGINS.stclair)).submergeActive).toBe(true);

    v.submergeCommand = false;
    runVessel(v, 15, deepField);
    expect(v.submergeDepthM).toBeCloseTo(0, 2);
    expect(v.heave).toBeCloseTo(0, 2);
    expect(v.snapshot(new Geo(LAKE_ORIGINS.stclair)).submergeActive).toBeUndefined();
  });

  it('clamps submergence safely in shallow water so keel does not slam the bottom', () => {
    const v = new Vessel('player', silversidesDef, { east: 0, north: 0, psi: 0, u: 0, v: 0, r: 0 });
    const shallowField = makeFlatDepthField(6.5); // 4.65 m draft -> max safe sinkage ~1.35 m

    v.submergeCommand = true;
    runVessel(v, 12, shallowField);
    expect(v.submergeDepthM).toBeLessThanOrEqual(1.36);
    expect(v.submergeDepthM).toBeGreaterThan(1.2);
    expect(v.damage.isGrounded).toBe(false);
    expect(v.damage.isSunk).toBe(false);
  });

  it('preserves FLAG_SUBMERGE across encodeControlIntent / decodeControlIntent', () => {
    const buf = encodeControlIntent(42, 123456, { throttle: 0.4, rudder: -0.2, thruster: 0 }, FLAG_SUBMERGE);
    const decoded = decodeControlIntent(buf);
    expect(decoded.seq).toBe(42);
    expect((decoded.flags & FLAG_SUBMERGE) !== 0).toBe(true);
  });
});
