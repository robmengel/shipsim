import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { extractSavedWorldState } from '../../packages/client/src/app/SessionStore';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { World } from '@shipsim/sim-core/sim/World';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import {
  checkLakeTransition,
  findNearestSpawnInLake,
  reprojectSavedWorldState,
  reprojectTrail,
} from '@shipsim/sim-core/sim/world/LakeTransitions';
import type { PortsFile } from '@shipsim/sim-core/sim/world/Ports';

const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);
const ports: PortsFile = JSON.parse(
  readFileSync(new URL('../../public/data/ports/ports.json', import.meta.url), 'utf8'),
);

function loadLakeWindow(lake: LakeId, lat: number, lon: number, radiusDeg = 0.14): DepthField {
  const dir = new URL(`../../public/data/bathymetry/${lake}/`, import.meta.url);
  const manifest: BathymetryManifest = JSON.parse(readFileSync(new URL('manifest.json', dir), 'utf8'));
  const df = new DepthField(manifest);
  const lonRadius = radiusDeg / Math.max(Math.cos((lat * Math.PI) / 180), 0.3);
  const rMin = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat + radiusDeg)) / manifest.dLat)));
  const rMax = Math.max(0, Math.min(manifest.rows - 1, Math.floor((manifest.ulLat - (lat - radiusDeg)) / manifest.dLat)));
  const cMin = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon - lonRadius - manifest.ulLon) / manifest.dLon)));
  const cMax = Math.max(0, Math.min(manifest.cols - 1, Math.floor((lon + lonRadius - manifest.ulLon) / manifest.dLon)));
  const tr0 = Math.floor(rMin / manifest.tileSize);
  const tr1 = Math.floor(rMax / manifest.tileSize);
  const tc0 = Math.floor(cMin / manifest.tileSize);
  const tc1 = Math.floor(cMax / manifest.tileSize);
  for (let tr = tr0; tr <= tr1; tr++) {
    for (let tc = tc0; tc <= tc1; tc++) {
      if (df.isTileOmitted(tr, tc)) continue;
      const buf = readFileSync(new URL(`t_${tr}_${tc}.bin`, dir));
      df.setTile(tr, tc, new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
    }
  }
  return df;
}

describe('Inter-lake seamless transitions', () => {
  it('detects all 5 bidirectional portals and maintains hysteresis against oscillation', () => {
    const cases: [LakeId, LakeId, number, number][] = [
      ['erie', 'stclair', 41.98, -83.12],
      ['stclair', 'erie', 41.93, -83.12],
      ['stclair', 'huron', 43.10, -82.41],
      ['huron', 'stclair', 43.03, -82.41],
      ['huron', 'michigan', 45.815, -84.77],
      ['michigan', 'huron', 45.815, -84.68],
      ['soo', 'superior', 46.50, -84.60],
      ['superior', 'soo', 46.50, -84.54],
      ['soo', 'huron', 46.415, -84.245],
      ['huron', 'soo', 46.44, -84.255],
      ['ontario', 'welland', 43.24, -79.2167],
      ['welland', 'ontario', 43.258, -79.2167],
      ['erie', 'welland', 42.87, -79.252],
      ['welland', 'erie', 42.852, -79.256],
    ];
    for (const [fromLake, toLake, lat, lon] of cases) {
      expect(checkLakeTransition(fromLake, lat, lon)).toBe(toLake);
      // Once swapped into toLake at the exact same position, immediately stay in toLake (hysteresis).
      expect(checkLakeTransition(toLake, lat, lon)).toBeNull();
    }
  });

  it('never triggers an immediate transition at any configured port spawn', () => {
    for (const spawn of ports.spawns) {
      expect(checkLakeTransition(spawn.lake, spawn.lat, spawn.lon), spawn.id).toBeNull();
    }
  });

  it('reprojects single-vessel pose & wake trail cleanly from Lake Erie into Lake St. Clair', () => {
    const crossLat = 41.982;
    const crossLon = -83.132;
    const erieDf = loadLakeWindow('erie', crossLat, crossLon, 0.14);
    const wErie = new World('erie', erieDf, 'calm', 42);
    wErie.spawnVessel('player', fitzDef, { lat: crossLat, lon: crossLon, headingDeg: 5, speedKn: 11 });
    for (let i = 0; i < 30; i++) wErie.step(1 / 60);

    const erieSnap = wErie.snapshot(1, false);
    const saved = extractSavedWorldState(erieSnap);
    const reprojected = reprojectSavedWorldState(saved, 'erie', 'stclair');

    const stcDf = loadLakeWindow('stclair', crossLat, crossLon, 0.14);
    const wStc = new World('stclair', stcDf, 'calm', 42);
    wStc.spawnVessel('player', fitzDef, { lat: crossLat, lon: crossLon, headingDeg: 5 });
    wStc.restoreState(reprojected);

    const pErie = wErie.vessels.get('player')!;
    const pStc = wStc.vessels.get('player')!;
    const llErie = wErie.geo.toLatLon(pErie.state.east, pErie.state.north);
    const llStc = wStc.geo.toLatLon(pStc.state.east, pStc.state.north);

    expect(llStc.lat).toBeCloseTo(llErie.lat, 6);
    expect(llStc.lon).toBeCloseTo(llErie.lon, 6);
    expect(pStc.state.psi).toBeCloseTo(pErie.state.psi, 5);
    expect(pStc.state.u).toBeCloseTo(pErie.state.u, 4);
    expect(pStc.damage.isGrounded).toBe(false);

    const trailOut = reprojectTrail([[pErie.state.east, pErie.state.north]], 'erie', 'stclair');
    expect(trailOut[0]![0]).toBeCloseTo(pStc.state.east, 2);
    expect(trailOut[0]![1]).toBeCloseTo(pStc.state.north, 2);

    const nearest = findNearestSpawnInLake(ports.spawns, 'stclair', crossLat, crossLon);
    expect(nearest?.id).toBe('stclair-lower-detroit');
  });

  it('preserves ATB tug-barge coupling alignment across the Huron-Michigan Straits handoff', () => {
    const lat = 45.815;
    const lon = -84.765;
    const hurDf = loadLakeWindow('huron', lat, lon, 0.14);
    const wHur = new World('huron', hurDf, 'calm', 99);
    const unitHur = wHur.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat,
      lon,
      headingDeg: 275,
      speedKn: 10,
    });
    for (let i = 0; i < 60; i++) wHur.step(1 / 60);
    const origDx = unitHur.barge.state.east - unitHur.tug.state.east;
    const origDy = unitHur.barge.state.north - unitHur.tug.state.north;

    const saved = extractSavedWorldState(wHur.snapshot(1, false));
    const reprojected = reprojectSavedWorldState(saved, 'huron', 'michigan');

    const micDf = loadLakeWindow('michigan', lat, lon, 0.14);
    const wMic = new World('michigan', micDf, 'calm', 99);
    const unitMic = wMic.spawnTugBarge('player', tugDef, bargeDef, 'atb', { lat, lon, headingDeg: 275 });
    wMic.restoreState(reprojected);
    for (let i = 0; i < 60; i++) wMic.step(1 / 60);

    expect(unitMic.coupling.status).toBe('coupled');
    expect(unitMic.barge.state.east - unitMic.tug.state.east).toBeCloseTo(origDx, 0);
    expect(unitMic.barge.state.north - unitMic.tug.state.north).toBeCloseTo(origDy, 0);
    expect(unitMic.tug.damage.isGrounded).toBe(false);
    expect(unitMic.barge.damage.isGrounded).toBe(false);
  });
});
