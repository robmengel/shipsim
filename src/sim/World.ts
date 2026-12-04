// Holds vessels and the geographic frame; advances everything one tick.
// Environment, bathymetry and damage will plug in here.

import type { SpawnSpec } from '../shared/messages';
import type { ControlInput, WorldSnapshot } from '../shared/types';
import { DEG, KNOT } from '../shared/units';
import { Vessel } from './vessel/Vessel';
import type { VesselDefinition } from './vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS, type LakeId } from './world/Geo';

export class World {
  time = 0;
  readonly geo: Geo;
  readonly vessels = new Map<string, Vessel>();

  constructor(readonly lake: LakeId) {
    this.geo = new Geo(LAKE_ORIGINS[lake]);
  }

  spawnVessel(id: string, def: VesselDefinition, spawn: SpawnSpec): Vessel {
    const [east, north] = this.geo.toLocal(spawn);
    const v = new Vessel(id, def, {
      east,
      north,
      psi: spawn.headingDeg * DEG,
      u: (spawn.speedKn ?? 0) * KNOT,
      v: 0,
      r: 0,
    });
    this.vessels.set(id, v);
    return v;
  }

  setControls(id: string, input: ControlInput): void {
    this.vessels.get(id)?.setInput(input);
  }

  step(dt: number): void {
    for (const v of this.vessels.values()) v.step(dt);
    this.time += dt;
  }

  snapshot(timeScale: number, paused: boolean): WorldSnapshot {
    return {
      simTime: this.time,
      timeScale,
      paused,
      vessels: [...this.vessels.values()].map((v) => v.snapshot(this.geo)),
    };
  }
}
