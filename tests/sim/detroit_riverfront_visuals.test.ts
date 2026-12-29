import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  DETROIT_RIVERFRONT_LANDMARKS,
  buildDetroitRiverfrontVisuals,
  detroitRiverfrontTerrainCap,
  isInDetroitRiverfrontBuildingMask,
  isInDetroitRiverfrontGrassMask,
  isInDetroitRiverfrontRoadMask,
  isInDetroitRiverfrontSurfaceMask,
  latLonToSeawallSD,
} from '../../packages/client/src/render/landmarks/DetroitRiverfrontVisuals';
import { Geo, LAKE_ORIGINS } from '@shipsim/sim-core/sim/world/Geo';

describe('Detroit riverfront visuals: Water Square, JW Marriott, and Hart Plaza', () => {
  it('builds a low-draw-call landmark group quickly with finite positions and unit normals', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const t0 = performance.now();
    const group = buildDetroitRiverfrontVisuals(geo, { value: 0 });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(250);
    expect(group.name).toBe('detroit-riverfront-visuals');

    let meshCount = 0;
    let totalTris = 0;
    const heights = new Map<string, number>();

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      meshCount++;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
      const idx = m.geometry.index;
      totalTris += idx ? idx.count / 3 : pos.count / 3;
      expect(pos.count).toBeGreaterThan(0);

      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
        const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
        expect(nLen).toBeGreaterThanOrEqual(0.95);
        expect(nLen).toBeLessThanOrEqual(1.05);

        const ll = geo.toLatLon(x, -z);
        for (const lm of DETROIT_RIVERFRONT_LANDMARKS) {
          const de = Math.hypot((ll.lat - lm.lat) * 111_195, (ll.lon - lm.lon) * 82_200);
          if (de <= 42) {
            heights.set(lm.id, Math.max(heights.get(lm.id) ?? -Infinity, y));
          }
        }
      }
      m.geometry.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
      else m.material.dispose();
    });

    expect(meshCount).toBeGreaterThan(0);
    expect(meshCount).toBeLessThanOrEqual(18);
    expect(totalTris).toBeGreaterThan(1500);

    expect(heights.get('residences-water-square') ?? 0).toBeGreaterThanOrEqual(92);
    expect(heights.get('jw-marriott-water-square') ?? 0).toBeGreaterThanOrEqual(94);
    expect(heights.get('water-square-skybridge') ?? 0).toBeGreaterThanOrEqual(15.5);
    expect(heights.get('hart-plaza-dodge-fountain') ?? 0).toBeGreaterThanOrEqual(16.5);
    expect(heights.get('hart-plaza-pylon') ?? 0).toBeGreaterThanOrEqual(44);
    expect(heights.get('hart-plaza-transcending') ?? 0).toBeGreaterThanOrEqual(26);
    expect(heights.get('hart-plaza-gateway') ?? 0).toBeGreaterThanOrEqual(7);
  });

  it('keeps every vertex strictly landward of the Detroit River seawall and skybridge elevated over Second Ave', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const group = buildDetroitRiverfrontVisuals(geo, { value: 0 });
    let minD = Infinity;
    let skybridgeMaxS = -Infinity;
    let skybridgeLowSecondAve = Infinity;

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ll = geo.toLatLon(x, -z);
        const [s, d] = latLonToSeawallSD(ll.lat, ll.lon);
        if (d < minD) minD = d;
        // Every vertex stays strictly landward (north) of seawall line A->B (d >= 2.0 m)
        expect(d, `vertex (${ll.lat.toFixed(5)}, ${ll.lon.toFixed(5)}) s=${s.toFixed(1)} d=${d.toFixed(1)}`).toBeGreaterThanOrEqual(2.0);
        // Track Second Ave skybridge span reaching Huntington Place west wall (s >= 291 m)
        if (s >= 245 && s <= 298 && d >= 96 && d <= 108 && y >= 11.0 && y <= 17.0) {
          if (s > skybridgeMaxS) skybridgeMaxS = s;
          if (s >= 254 && s <= 268 && y < skybridgeLowSecondAve) skybridgeLowSecondAve = y;
        }
      }
      m.geometry.dispose();
      if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
      else m.material.dispose();
    });

    expect(minD).toBeGreaterThanOrEqual(2.0);
    expect(skybridgeMaxS).toBeGreaterThanOrEqual(291);
    expect(skybridgeLowSecondAve).toBeGreaterThanOrEqual(11.0);
  });

  it('masks old Water Square boxes and Hart Plaza low clutter without touching Veterans Memorial, RenCen, or Belle Isle', () => {
    // Old Water Square buildings replaced
    expect(isInDetroitRiverfrontBuildingMask(42.32509, -83.05195, 88.0)).toBe(true);
    expect(isInDetroitRiverfrontBuildingMask(42.32505, -83.05125, 11.9)).toBe(true);

    // Hart Plaza low pavilions masked, tall landmarks preserved
    expect(isInDetroitRiverfrontBuildingMask(42.32663, -83.04494, 5.6)).toBe(true);
    expect(isInDetroitRiverfrontBuildingMask(42.32857, -83.04385, 4.3)).toBe(true);
    expect(isInDetroitRiverfrontBuildingMask(42.32699, -83.04575, 47.2)).toBe(false); // Veterans Memorial
    expect(isInDetroitRiverfrontBuildingMask(42.32831, -83.04240, 16.2)).toBe(false); // Tunnel Plaza
    expect(isInDetroitRiverfrontBuildingMask(42.32891, -83.04547, 130.0)).toBe(false); // One Woodward
    expect(isInDetroitRiverfrontBuildingMask(42.32895, -83.03985, 221.5)).toBe(false); // RenCen

    // Surface, grass, and non-elevated road masks
    expect(isInDetroitRiverfrontSurfaceMask(42.32700, -83.04436, 7)).toBe(true);
    expect(isInDetroitRiverfrontSurfaceMask(42.32700, -83.04436, 0)).toBe(false);
    expect(isInDetroitRiverfrontGrassMask(42.32700, -83.04436)).toBe(true);
    expect(isInDetroitRiverfrontGrassMask(42.32545, -83.05030)).toBe(true);
    expect(isInDetroitRiverfrontRoadMask(42.32700, -83.04436, false)).toBe(true);
    expect(isInDetroitRiverfrontRoadMask(42.32700, -83.04436, true)).toBe(false);

    // Outside Detroit riverfront stays unmasked
    expect(isInDetroitRiverfrontSurfaceMask(42.340, -82.980, 7)).toBe(false); // Belle Isle
    expect(isInDetroitRiverfrontGrassMask(42.320, -83.040)).toBe(false); // Windsor
    expect(detroitRiverfrontTerrainCap(42.32545, -83.05030)).toBeCloseTo(2.65, 2);
    expect(detroitRiverfrontTerrainCap(42.32700, -83.04436)).toBeCloseTo(5.25, 2);
    expect(detroitRiverfrontTerrainCap(42.32783, -83.04453)).toBeCloseTo(8.25, 2);
    expect(detroitRiverfrontTerrainCap(42.340, -82.980)).toBeNull();
  });
});
