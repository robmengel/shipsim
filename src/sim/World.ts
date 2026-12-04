// Holds vessels, geographic frame, bathymetry, and weather environment; advances everything one tick.

import type { SpawnSpec } from '../shared/messages';
import type { ControlInput, WorldSnapshot } from '../shared/types';
import { DEG, KNOT } from '../shared/units';
import type { DepthField } from './bathymetry/DepthField';
import { Environment } from './environment/Environment';
import type { WeatherId } from './environment/Weather';
import { Vessel } from './vessel/Vessel';
import type { VesselDefinition } from './vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS, type LakeId } from './world/Geo';

export class World {
  time = 0;
  readonly geo: Geo;
  readonly vessels = new Map<string, Vessel>();
  depthField: DepthField | null = null;
  readonly env: Environment;

  constructor(
    readonly lake: LakeId,
    depthField: DepthField | null = null,
    weather: WeatherId = 'moderate',
    seed = 20261204,
  ) {
    this.geo = new Geo(LAKE_ORIGINS[lake]);
    this.depthField = depthField;
    this.env = new Environment(weather, seed);
  }

  setDepthField(df: DepthField | null): void {
    this.depthField = df;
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
    if (this.depthField) {
      // Populate initial depth/UKC immediately for the first snapshot.
      v.step(0, this.geo, this.depthField, this.env, this.time);
    }
    this.vessels.set(id, v);
    return v;
  }

  setControls(id: string, input: ControlInput): void {
    this.vessels.get(id)?.setInput(input);
  }

  step(dt: number): void {
    for (const v of this.vessels.values()) {
      v.step(dt, this.geo, this.depthField, this.env, this.time);
    }
    this.time += dt;
  }

  snapshot(timeScale: number, paused: boolean): WorldSnapshot {
    return {
      simTime: this.time,
      timeScale,
      paused,
      weatherId: this.env.preset.id,
      hsM: this.env.preset.hsM,
      windKn: this.env.preset.windKn,
      windFromDeg: this.env.preset.windFromDeg,
      vessels: [...this.vessels.values()].map((v) => v.snapshot(this.geo)),
    };
  }
}
