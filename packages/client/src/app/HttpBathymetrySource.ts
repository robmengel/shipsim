// Browser/Worker HTTP implementation of BathymetrySource backed by fetch().

import type { BathymetrySource } from '@shipsim/sim-core/sim/bathymetry/BathymetrySource';
import type { BathymetryInsetManifest, BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';

export class HttpBathymetrySource implements BathymetrySource {
  constructor(private readonly baseUrl: string) {}

  async loadManifest(): Promise<BathymetryManifest> {
    const res = await fetch(`${this.baseUrl}/manifest.json`);
    if (!res.ok) throw new Error(`Failed to load bathymetry manifest: ${res.status}`);
    return (await res.json()) as BathymetryManifest;
  }

  async loadTile(tr: number, tc: number): Promise<Int16Array> {
    const res = await fetch(`${this.baseUrl}/t_${tr}_${tc}.bin`);
    if (!res.ok) throw new Error(`HTTP ${res.status} loading tile (${tr},${tc})`);
    return new Int16Array(await res.arrayBuffer());
  }

  async loadInset(inset: BathymetryInsetManifest): Promise<Int16Array> {
    const res = await fetch(`${this.baseUrl}/${inset.file}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} loading inset ${inset.id}`);
    return new Int16Array(await res.arrayBuffer());
  }
}
