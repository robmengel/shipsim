// Port / spawn-point and channel definitions loaded from public/data/ports/ports.json.

import type { LakeId, LatLon } from './Geo';

export interface PortSpawn {
  id: string;
  name: string;
  lake: LakeId;
  lat: number;
  lon: number;
  headingDeg: number;
  notes?: string;
}

export interface ChannelDef {
  id: string;
  lake: LakeId;
  width: number;
  waypoints: LatLon[];
}

export interface PortsFile {
  spawns: PortSpawn[];
  channels?: ChannelDef[];
}
