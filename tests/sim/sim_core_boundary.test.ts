import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIM_CONSTANTS } from '../../src/shared/constants';
import type { BathymetrySource } from '../../src/sim/bathymetry/BathymetrySource';
import type { BathymetryInsetManifest, BathymetryManifest } from '../../src/sim/bathymetry/DepthField';
import { TileLoader } from '../../src/sim/bathymetry/TileLoader';

function walkTsFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      files.push(...walkTsFiles(full));
    } else if (full.endsWith('.ts')) {
      files.push(full);
    }
  }
  return files;
}

describe('sim-core headless boundary (PR #1)', () => {
  it('TileLoader operates headlessly through an injected BathymetrySource without fetch()', async () => {
    const tileLoads: string[] = [];
    const insetLoads: string[] = [];
    const manifest: BathymetryManifest = {
      lake: 'testlake',
      datum: 'IGLD85',
      ulLat: 42.5,
      ulLon: -83.0,
      dLat: 0.01,
      dLon: 0.01,
      rows: 4,
      cols: 4,
      tileSize: 2,
      tileRows: 2,
      tileCols: 2,
      elevationScale: 0.1,
      nodata: -32768,
      minElevation: -20,
      maxElevation: 10,
      tileMask: '1011',
      omittedElevation: 12,
      insets: [
        {
          id: 'channel-a',
          file: 'insets/channel_a.bin',
          ulLat: 42.5,
          ulLon: -83.0,
          dLat: 0.005,
          dLon: 0.005,
          rows: 5,
          cols: 5,
          elevationScale: 0.1,
          nodata: -32768,
        },
      ],
    };

    const source: BathymetrySource = {
      async loadManifest() {
        return manifest;
      },
      async loadTile(tr, tc) {
        tileLoads.push(`${tr},${tc}`);
        return new Int16Array([-80, -80, -80, -80]);
      },
      async loadInset(inset: BathymetryInsetManifest) {
        insetLoads.push(inset.id);
        return new Int16Array(25).fill(-95);
      },
    };

    const loader = new TileLoader(source);
    const df = await loader.init();
    expect(tileLoads).toEqual(['0,0', '1,0', '1,1']);
    expect(insetLoads).toEqual(['channel-a']);
    // Omitted tile (0,1) returns manifest.omittedElevation without loading
    expect(df.sampleGrid(0, 3)).toBe(12);
    // Inset interior cell (edgeDist = 2) returns -9.5 m elevation (depth +9.5 m)
    expect(df.sampleDepth(42.49, -82.99, 0)).toBeCloseTo(9.5, 4);
  });

  it('src/sim (excluding SimWorker.ts), src/shared, and src/input have zero forbidden layer or fetch couplings', () => {
    const simRoot = new URL('../../src/sim/', import.meta.url).pathname;
    const sharedRoot = new URL('../../src/shared/', import.meta.url).pathname;
    const inputRoot = new URL('../../src/input/', import.meta.url).pathname;

    const simFiles = walkTsFiles(simRoot).filter((p) => !p.endsWith('/SimWorker.ts'));
    for (const file of simFiles) {
      const text = readFileSync(file, 'utf8');
      expect(text, `${file} must not import render/ui/app`).not.toMatch(/from\s+['"][^'"]*\/(render|ui|app)\//);
      expect(text, `${file} must not call fetch()`).not.toMatch(/\bfetch\s*\(/);
      expect(text, `${file} must not touch window/document/localStorage`).not.toMatch(
        /\b(window|document|localStorage)\b/,
      );
    }

    for (const file of [...walkTsFiles(sharedRoot), ...walkTsFiles(inputRoot)]) {
      const text = readFileSync(file, 'utf8');
      expect(text, `${file} must not import src/app/`).not.toMatch(/from\s+['"][^'"]*\/app\//);
    }

    expect(SIM_CONSTANTS.throttleStep).toBe(0.1);
    expect(SIM_CONSTANTS.rudderInputRateDeg).toBe(20);
  });
});
