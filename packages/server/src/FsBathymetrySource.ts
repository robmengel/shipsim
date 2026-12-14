import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { BathymetrySource } from '@shipsim/sim-core/sim/bathymetry/BathymetrySource';
import type { BathymetryInsetManifest, BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';

function toInt16Array(buf: Buffer): Int16Array {
  if (buf.byteOffset % 2 === 0) {
    return new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2));
  }
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Int16Array(copy.buffer);
}

/**
 * Node.js filesystem implementation of BathymetrySource reading from
 * `public/data/bathymetry/<lake>` (or a custom base directory).
 */
export class FsBathymetrySource implements BathymetrySource {
  private readonly baseDir: string;

  constructor(lake: LakeId, dataRoot = resolve(process.cwd(), 'public/data/bathymetry')) {
    this.baseDir = join(dataRoot, lake);
  }

  async loadManifest(): Promise<BathymetryManifest> {
    const raw = await readFile(join(this.baseDir, 'manifest.json'), 'utf8');
    return JSON.parse(raw) as BathymetryManifest;
  }

  async loadTile(tr: number, tc: number): Promise<Int16Array> {
    const buf = await readFile(join(this.baseDir, `t_${tr}_${tc}.bin`));
    return toInt16Array(buf);
  }

  async loadInset(inset: BathymetryInsetManifest): Promise<Int16Array> {
    const buf = await readFile(join(this.baseDir, inset.file));
    return toInt16Array(buf);
  }
}
