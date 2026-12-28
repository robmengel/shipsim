import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import {
  buildDetroitRiverLight,
  createDetroitRiverBeaconMaterial,
  DETROIT_RIVER_LIGHT_POS,
  isDetroitRiverLightMarker,
} from '../../packages/client/src/render/landmarks/DetroitRiverLight';
import {
  createWeatheredGraniteCribMaterial,
  createWeatheredLighthouseIronMaterial,
} from '../../packages/client/src/render/landmarks/StructureMaterials';
import type { ShorelineData } from '../../packages/client/src/render/terrain/ShorelineMesh';

function compileMockStandard(mat: THREE.MeshStandardMaterial): { vertexShader: string; fragmentShader: string; uniforms: Record<string, unknown> } {
  const shader: THREE.WebGLProgramParametersWithUniforms = {
    shaderID: 'standard',
    shaderName: 'MeshStandardMaterial',
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    defines: {},
  } as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return { vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader, uniforms: shader.uniforms };
}

describe('Detroit River Light (1885 Bar Point Shoal sparkplug lighthouse)', () => {
  it('builds low-draw-call weathered lighthouse accurately in both stclair and erie', () => {
    for (const lake of ['stclair', 'erie'] as const satisfies readonly LakeId[]) {
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const [expectedE, expectedN] = geo.toLocal(DETROIT_RIVER_LIGHT_POS);
      const t0 = performance.now();
      const group = buildDetroitRiverLight(geo, { value: 0 }, { value: 0 });
      const buildMs = performance.now() - t0;

      expect(buildMs, `${lake} build time`).toBeLessThan(500);
      expect(group.position.x).toBeCloseTo(expectedE, 2);
      expect(group.position.z).toBeCloseTo(-expectedN, 2);

      let meshCount = 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let hasBeaconCore = false;
      let hasBeaconHalo = false;

      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        meshCount++;
        if (m.name === 'detroit-river-light-beacon') hasBeaconCore = true;
        if (m.name === 'detroit-river-light-halo') {
          hasBeaconHalo = true;
          const hm = m.material as THREE.ShaderMaterial;
          expect(hm.transparent).toBe(true);
          expect(hm.depthWrite).toBe(false);
          expect(hm.blending).toBe(THREE.AdditiveBlending);
        }

        const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
        const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
        expect(pos.count).toBeGreaterThan(0);
        expect(norm.count).toBe(pos.count);

        const ox = m.position.x;
        const oy = m.position.y;
        const oz = m.position.z;
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i) + ox;
          const y = pos.getY(i) + oy;
          const z = pos.getZ(i) + oz;
          expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
          const nx = norm.getX(i);
          const ny = norm.getY(i);
          const nz = norm.getZ(i);
          const nLen = Math.hypot(nx, ny, nz);
          expect(Number.isFinite(nLen) && nLen >= 0.95 && nLen <= 1.05).toBe(true);

          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
          expect(Math.hypot(x, z), `${lake} vertex distance from center`).toBeLessThanOrEqual(22);
        }
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      });

      expect(meshCount).toBeGreaterThan(0);
      expect(meshCount).toBeLessThanOrEqual(12);
      expect(hasBeaconCore).toBe(true);
      expect(hasBeaconHalo).toBe(true);
      expect(minY).toBeLessThanOrEqual(-7.5);
      expect(maxY).toBeGreaterThanOrEqual(19.5);
      expect(maxY).toBeLessThanOrEqual(21.0);
      expect(maxZ - minZ, `${lake} N-S pier span`).toBeGreaterThanOrEqual(26);
      expect(maxX - minX, `${lake} E-W pier span`).toBeGreaterThanOrEqual(13);
    }
  });

  it('compiles weathered lighthouse iron, granite crib, and Fl (2) W 6s beacon shaders with expected uniforms', () => {
    const ironMat = createWeatheredLighthouseIronMaterial({
      color: '#e2dcd0',
      rustAmount: 0.88,
      chipAmount: 0.72,
      seamPitchY: 1.6,
      waterlineY: 0,
    });
    const ironShader = compileMockStandard(ironMat);
    expect(ironShader.uniforms.uRustAmount).toBeDefined();
    expect(ironShader.uniforms.uChipAmount).toBeDefined();
    expect(ironShader.uniforms.uSeamPitchY).toBeDefined();
    expect(ironShader.uniforms.uWaterlineY).toBeDefined();
    expect(ironShader.fragmentShader).toContain('mod(vStructWorldPos, 64.0)');
    expect(ironShader.fragmentShader).toContain('uRustAmount');
    expect(ironShader.fragmentShader).toContain('uChipAmount');
    ironMat.dispose();

    const cribMat = createWeatheredGraniteCribMaterial({ color: '#8f887d', waterlineY: 0 });
    const cribShader = compileMockStandard(cribMat);
    expect(cribShader.uniforms.uWaterlineY).toBeDefined();
    expect(cribShader.fragmentShader).toContain('mod(vStructWorldPos, 64.0)');
    expect(cribShader.fragmentShader).toContain('ironRunoff');
    cribMat.dispose();

    const beaconMat = createDetroitRiverBeaconMaterial({ value: 0 }, { value: 1 }, false);
    expect(beaconMat.uniforms.uNavClockS).toBeDefined();
    expect(beaconMat.uniforms.uNavLightFactor).toBeDefined();
    expect(beaconMat.vertexShader).toContain('mod(uNavClockS, 6.0)');
    beaconMat.dispose();
  });

  it('matches the Detroit River Light ENC beacon in both stclair.json and erie.json without hiding channel buoys', () => {
    for (const lake of ['stclair', 'erie'] as const) {
      const data = JSON.parse(
        readFileSync(new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url), 'utf8'),
      ) as ShorelineData;
      const markers = data.markers ?? [];
      const matched = markers.filter((m) => m.kind === 'beacon' && isDetroitRiverLightMarker(m.lat, m.lon));
      expect(matched.length, `${lake} matches DRL beacon`).toBe(1);

      const buoys = markers.filter((m) => m.kind === 'buoy' && Math.abs(m.lat - DETROIT_RIVER_LIGHT_POS.lat) < 0.02);
      expect(buoys.length, `${lake} has nearby channel buoys`).toBeGreaterThan(0);
      for (const b of buoys) {
        expect(isDetroitRiverLightMarker(b.lat, b.lon), `${lake} keeps buoy (${b.lat},${b.lon})`).toBe(false);
      }
    }
  });
});
