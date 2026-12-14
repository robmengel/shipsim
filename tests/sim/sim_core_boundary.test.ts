import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIM_CONSTANTS } from '@shipsim/sim-core/shared/constants';
import type { BathymetrySource } from '@shipsim/sim-core/sim/bathymetry/BathymetrySource';
import type { BathymetryInsetManifest, BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { TileLoader } from '@shipsim/sim-core/sim/bathymetry/TileLoader';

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

  it('packages/sim-core/src and packages/client/src/input have zero forbidden layer or browser/fetch globals', () => {
    const simCoreRoot = new URL('../../packages/sim-core/src/', import.meta.url).pathname;
    const inputRoot = new URL('../../packages/client/src/input/', import.meta.url).pathname;

    const simCoreFiles = walkTsFiles(simCoreRoot);
    expect(simCoreFiles.length).toBeGreaterThan(20);
    for (const file of simCoreFiles) {
      const text = readFileSync(file, 'utf8');
      expect(text, `${file} must not import client layers`).not.toMatch(
        /from\s+['"][^'"]*\/(render|ui|app|offline)\//,
      );
      expect(text, `${file} must not call fetch()`).not.toMatch(/\bfetch\s*\(/);
      expect(text, `${file} must not touch browser/DOM/worker globals`).not.toMatch(
        /\b(window|document|localStorage|console|performance|setTimeout)\b/,
      );
    }

    for (const file of walkTsFiles(inputRoot)) {
      const text = readFileSync(file, 'utf8');
      expect(text, `${file} must not import app/`).not.toMatch(/from\s+['"][^'"]*\/app\//);
    }

    expect(SIM_CONSTANTS.throttleStep).toBe(0.1);
    expect(SIM_CONSTANTS.rudderInputRateDeg).toBe(20);
  });
});
