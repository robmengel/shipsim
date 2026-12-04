// Port / spawn-point definitions loaded from public/data/ports/ports.json.

import type { LakeId } from './Geo';

export interface PortSpawn {
  id: string;
  name: string;
  lake: LakeId;
  lat: number;
  lon: number;
  headingDeg: number;
  notes?: string;
}

export interface PortsFile {
  spawns: PortSpawn[];
}
