import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  bridgeChartSegmentLocal,
  buildLakeBridges,
  GREAT_LAKES_BRIDGES,
} from '../../packages/client/src/render/landmarks/Bridges';
import { buildLakeBuildings } from '../../packages/client/src/render/landmarks/Buildings';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';

describe('Great Lakes 3D bridges & chart landmarks', () => {
  it('registers all 14 Great Lakes & Welland bridges with accurate navigational clearances', () => {
    const byId = new Map(GREAT_LAKES_BRIDGES.map((b) => [b.id, b]));
    expect([...byId.keys()]).toEqual([
      'duluth-aerial-lift',
      'ambassador-bridge',
      'gordie-howe-bridge',
      'belle-isle-bridge',
      'mackinac-bridge',
      'blue-water-north',
      'blue-water-south',
      'toledo-veterans-skyway',
      'toledo-craig-memorial',
      'toledo-mlk-bridge',
      'toledo-anthony-wayne',
      'welland-garden-city-skyway',
      'welland-bridge-11-allanburg',
      'welland-bridge-19-port-colborne',
    ]);

    for (const id of [
      'duluth-aerial-lift',
      'ambassador-bridge',
      'gordie-howe-bridge',
      'mackinac-bridge',
      'blue-water-north',
      'blue-water-south',
    ]) {
      expect(byId.get(id)!.clearanceM).toBeGreaterThanOrEqual(40);
    }
    expect(byId.get('blue-water-south')!.clearanceM).toBeGreaterThanOrEqual(45);
    expect(byId.get('toledo-veterans-skyway')!.clearanceM).toBeGreaterThanOrEqual(37);
    expect(byId.get('toledo-anthony-wayne')!.clearanceM).toBeGreaterThanOrEqual(32);
    expect(byId.get('belle-isle-bridge')!.clearanceM).toBeCloseTo(9.7, 1);
  });

  it('builds merged low-draw-call bridge groups with exact world-space tower heights and null for unbridged lakes', () => {
    const checkBridgeHeight = (lake: LakeId, bridgeId: string, expectedMinY: number, expectedMaxY: number) => {
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const group = buildLakeBridges(lake, geo);
      expect(group).not.toBeNull();
      group!.updateMatrixWorld(true);
      const child = group!.children.find((c) => c.name === bridgeId);
      expect(child).toBeDefined();
      const box = new THREE.Box3().setFromObject(child!);
      expect(Number.isFinite(box.min.x)).toBe(true);
      expect(Number.isFinite(box.max.y)).toBe(true);
      expect(box.min.y).toBeLessThanOrEqual(-15);
      expect(box.max.y).toBeGreaterThanOrEqual(expectedMinY);
      expect(box.max.y).toBeLessThanOrEqual(expectedMaxY);
    };

    for (const lake of ['superior', 'stclair', 'huron', 'michigan', 'erie', 'welland'] as const) {
      const group = buildLakeBridges(lake, new Geo(LAKE_ORIGINS[lake]));
      expect(group).not.toBeNull();
      let meshCount = 0;
      group!.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshCount++;
      });
      expect(meshCount).toBeGreaterThan(0);
      expect(meshCount).toBeLessThanOrEqual(45);
    }

    for (const lake of ['soo', 'ontario'] as const) {
      expect(buildLakeBridges(lake, new Geo(LAKE_ORIGINS[lake]))).toBeNull();
    }

    checkBridgeHeight('superior', 'duluth-aerial-lift', 68, 72);
    checkBridgeHeight('stclair', 'gordie-howe-bridge', 219, 224);
    checkBridgeHeight('stclair', 'ambassador-bridge', 117, 122);
    checkBridgeHeight('stclair', 'belle-isle-bridge', 14, 18);
    checkBridgeHeight('stclair', 'blue-water-north', 67, 72);
    checkBridgeHeight('stclair', 'blue-water-south', 85, 90);
    checkBridgeHeight('michigan', 'mackinac-bridge', 167, 172);
    checkBridgeHeight('huron', 'mackinac-bridge', 167, 172);
    checkBridgeHeight('huron', 'blue-water-north', 67, 72);
    checkBridgeHeight('huron', 'blue-water-south', 85, 90);
    checkBridgeHeight('erie', 'toledo-veterans-skyway', 121, 126);
    checkBridgeHeight('erie', 'toledo-craig-memorial', 37, 44);
    checkBridgeHeight('erie', 'toledo-mlk-bridge', 33, 40);
    checkBridgeHeight('erie', 'toledo-anthony-wayne', 65, 70);
  });

  it('builds merged low-draw-call Detroit riverfront buildings on stclair and returns null elsewhere', () => {
    const stclairBuildings = buildLakeBuildings('stclair', new Geo(LAKE_ORIGINS.stclair));
    expect(stclairBuildings).not.toBeNull();
    stclairBuildings!.updateMatrixWorld(true);

    let meshCount = 0;
    stclairBuildings!.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshCount++;
    });
    expect(meshCount).toBeGreaterThan(0);
    expect(meshCount).toBeLessThanOrEqual(25);

    const renCen = stclairBuildings!.children.find((c) => c.name === 'detroit-rencen');
    const cobo = stclairBuildings!.children.find((c) => c.name === 'detroit-cobo-hall');
    expect(renCen).toBeDefined();
    expect(cobo).toBeDefined();

    const renBox = new THREE.Box3().setFromObject(renCen!);
    expect(renBox.max.y).toBeGreaterThanOrEqual(220);
    expect(renBox.max.y).toBeLessThanOrEqual(225);

    const coboBox = new THREE.Box3().setFromObject(cobo!);
    expect(coboBox.max.y).toBeGreaterThanOrEqual(26);
    expect(coboBox.max.y).toBeLessThanOrEqual(32);

    for (const lake of ['superior', 'huron', 'michigan', 'erie', 'soo', 'ontario'] as const) {
      expect(buildLakeBuildings(lake, new Geo(LAKE_ORIGINS[lake]))).toBeNull();
    }
  });

  it('computes ENU chart centerlines aligned with each bridge endpoint and inside its lake shoreline bounds', () => {
    for (const spec of GREAT_LAKES_BRIDGES) {
      for (const lake of spec.lakes) {
        const geo = new Geo(LAKE_ORIGINS[lake]);
        const [a, b] = bridgeChartSegmentLocal(spec, geo);
        const [eA, nA] = geo.toLocal(spec.endA);
        const [eB, nB] = geo.toLocal(spec.endB);
        const midChart = [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1])];
        // Note Mackinac approaches are asymmetric (1460 m south vs 840 m north), so direction matches exact axis
        const dSegE = b[0] - a[0];
        const dSegN = b[1] - a[1];
        const segLen = Math.hypot(dSegE, dSegN);
        const dEndE = eB - eA;
        const dEndN = nB - nA;
        const endLen = Math.hypot(dEndE, dEndN);
        const dot = (dSegE * dEndE + dSegN * dEndN) / (segLen * endLen);
        expect(dot).toBeCloseTo(1.0, 5);
        expect(Number.isFinite(midChart[0])).toBe(true);

        const shoreline = JSON.parse(
          readFileSync(new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url), 'utf8'),
        ) as { bounds: { north: number; south: number; west: number; east: number } };
        const llA = geo.toLatLon(a[0], a[1]);
        const llB = geo.toLatLon(b[0], b[1]);
        for (const pt of [llA, llB]) {
          expect(pt.lat).toBeGreaterThanOrEqual(shoreline.bounds.south);
          expect(pt.lat).toBeLessThanOrEqual(shoreline.bounds.north);
          expect(pt.lon).toBeGreaterThanOrEqual(shoreline.bounds.west);
          expect(pt.lon).toBeLessThanOrEqual(shoreline.bounds.east);
        }
      }
    }
  });
});
