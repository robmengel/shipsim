// Transport-agnostic bathymetry source interface (HTTP in browser/worker, fs/SharedArrayBuffer on server).

import type { BathymetryInsetManifest, BathymetryManifest } from './DepthField';

export interface BathymetrySource {
  loadManifest(): Promise<BathymetryManifest>;
  loadTile(tr: number, tc: number): Promise<Int16Array>;
  loadInset(inset: BathymetryInsetManifest): Promise<Int16Array>;
}
