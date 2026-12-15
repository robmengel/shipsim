import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  World,
  getVesselCargoSpec,
  type SimEvent,
} from '@shipsim/sim-core';
import { DEG, FOOT } from '@shipsim/sim-core/shared/units';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { lockToWorldWithFrame } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

const huronDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/huron-carrier.json', import.meta.url), 'utf8'),
);
const fitzDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/edmund-fitzgerald.json', import.meta.url), 'utf8'),
);
const tregurthaDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/paul-r-tregurtha.json', import.meta.url), 'utf8'),
);
const bargeDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-barge.json', import.meta.url), 'utf8'),
);
const tugDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/great-lakes-tug.json', import.meta.url), 'utf8'),
);
const clairDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/clair-runner.json', import.meta.url), 'utf8'),
);
const markVDef: VesselDefinition = JSON.parse(
  readFileSync(new URL('../../public/data/vessels/mark-v-soc.json', import.meta.url), 'utf8'),
);

function makeUniformDepthField(depthM: number, waterLevelM = 0): DepthField {
  const manifest: BathymetryManifest = {
    lake: 'superior',
    datum: 'IGLD85',
    ulLat: 47.5,
    ulLon: -93.0,
    dLat: 0.03,
    dLon: 0.03,
    rows: 64,
    cols: 64,
    tileCols: 1,
    tileRows: 1,
    tileSize: 64,
    elevationScale: 0.01,
    nodata: -32768,
    minElevation: -depthM,
    maxElevation: -depthM,
  };
  const df = new DepthField(manifest);
  df.waterLevel = waterLevelM;
  const cells = new Int16Array(64 * 64);
  cells.fill(Math.round(-depthM / manifest.elevationScale));
  df.setTile(0, 0, cells);
  return df;
}

describe('Milestone 2: Cargo Loading & Unloading', () => {
  it('marks displacement freighters & barges eligible and excludes planing craft and solo tugs', () => {
    for (const def of [tregurthaDef, fitzDef, huronDef, bargeDef, clairDef]) {
      expect(getVesselCargoSpec(def.id).eligible).toBe(true);
    }
    expect(getVesselCargoSpec(markVDef.id).eligible).toBe(false);
    expect(getVesselCargoSpec(tugDef.id).eligible).toBe(false);

    const world = new World('superior', null, 'calm', 1, 0, 'ballast');
    const berth = world.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const [e, n] = lockToWorldWithFrame(0, berth.spec.waterNormalSide * 8, berth.frame);
    const ll = world.geo.toLatLon(e, n);

    world.spawnVessel('markv', markVDef, {
      lat: ll.lat,
      lon: ll.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 0,
    });
    const resMarkV = world.handleCargoAction('startLoad', 'taconite', 'markv');
    expect(resMarkV.ok).toBe(false);

    world.spawnVessel('tug', tugDef, {
      lat: ll.lat,
      lon: ll.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 0,
    });
    const resTug = world.handleCargoAction('startLoad', 'taconite', 'tug');
    expect(resTug.ok).toBe(false);
  });

  it('continuously loads in ballast and unloads back to ballast with zero Vessel reallocation and 2x dt invariance', () => {
    const runLoadSimulation = (dt: number) => {
      const world = new World('superior', null, 'calm', 42, 0, 'ballast');
      const events: SimEvent[] = [];
      world.onSimEvent = (ev) => events.push(ev);

      const berth = world.berthSystem.getBerth('duluth-cn-ore-dock')!;
      const [e, n] = lockToWorldWithFrame(
        0,
        berth.spec.waterNormalSide * (huronDef.dimensions.beam * 0.5 + 3.0),
        berth.frame,
      );
      const ll = world.geo.toLatLon(e, n);
      const vessel = world.spawnVessel('player', huronDef, {
        lat: ll.lat,
        lon: ll.lon,
        headingDeg: berth.spec.headingDeg,
        speedKn: 0,
      });

      const moor = world.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
      expect(typeof moor === 'object' && moor.moored).toBe(true);

      const initialDraft = vessel.def.dimensions.draft;
      const initialMass = vessel.mass;
      const startRes = world.handleCargoAction('startLoad', 'taconite', 'player');
      expect(startRes.ok).toBe(true);

      const steps = Math.round(16 / dt);
      for (let i = 0; i < steps; i++) {
        world.step(dt);
        // Vessel instance in World must be mutated in place without reallocation.
        expect(world.vessels.get('player')).toBe(vessel);
      }

      const snap = world.snapshot(1, false, 'player');
      return {
        finalDraft: vessel.def.dimensions.draft,
        finalMass: vessel.mass,
        initialDraft,
        initialMass,
        snap,
        events,
      };
    };

    const run1x = runLoadSimulation(1 / 60);
    const run2x = runLoadSimulation(1 / 30);

    expect(run1x.finalDraft).toBeGreaterThan(run1x.initialDraft + 1.5);
    expect(run1x.finalMass).toBeGreaterThan(run1x.initialMass * 1.35);
    expect(run1x.finalDraft).toBeCloseTo(huronDef.dimensions.draft * 1.08, 2);
    expect(run1x.events.some((e) => e.type === 'cargo_transfer_completed' && e.direction === 'load')).toBe(true);
    // Same elapsed sim time produces nearly identical draft/mass regardless of 1x vs 2x step chunking.
    expect(run2x.finalDraft).toBeCloseTo(run1x.finalDraft, 2);

    // Now test unloading back to ballast on Detroit Zug Island bulk slip
    const erieWorld = new World('stclair', null, 'calm', 7, 0, 'loaded');
    const erieEvents: SimEvent[] = [];
    erieWorld.onSimEvent = (ev) => erieEvents.push(ev);
    const erieBerth = erieWorld.berthSystem.getBerth('detroit-zug-island')!;
    const [ee, en] = lockToWorldWithFrame(
      0,
      erieBerth.spec.waterNormalSide * (huronDef.dimensions.beam * 0.5 + 3.0),
      erieBerth.frame,
    );
    const ell = erieWorld.geo.toLatLon(ee, en);
    const erieVessel = erieWorld.spawnVessel('player', huronDef, {
      lat: ell.lat,
      lon: ell.lon,
      headingDeg: erieBerth.spec.headingDeg,
      speedKn: 0,
    });
    erieWorld.handleBerthAction('toggleMoor', 'detroit-zug-island', 'player');
    const unloadRes = erieWorld.handleCargoAction('startUnload', undefined, 'player');
    expect(unloadRes.ok).toBe(true);
    for (let i = 0; i < 60 * 30; i++) {
      erieWorld.step(1 / 60);
    }
    expect(erieVessel.def.dimensions.draft).toBeCloseTo(huronDef.dimensions.draft * 0.64, 2);
    expect(erieEvents.some((e) => e.type === 'cargo_transfer_completed' && e.direction === 'unload')).toBe(true);
  });

  it('auto-pauses loading at min UKC (<= 0.08 m) under low water without grounding', () => {
    // Tregurtha designDraft = 7.62 m -> taconite full target = 8.23 m.
    // At Duluth CN Ore Dock #6 (dredgedDepthM = 9.1 m) with -1.5 m low water -> available depth = 7.6 m!
    const df = makeUniformDepthField(9.1, -1.5);
    const world = new World('superior', df, 'calm', 10, -1.5, 'ballast');
    const berth = world.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const [e, n] = lockToWorldWithFrame(
      0,
      berth.spec.waterNormalSide * (tregurthaDef.dimensions.beam * 0.5 + 3.0),
      berth.frame,
    );
    const ll = world.geo.toLatLon(e, n);
    const v = world.spawnVessel('player', tregurthaDef, {
      lat: ll.lat,
      lon: ll.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 0,
    });
    world.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
    const res = world.handleCargoAction('startLoad', 'taconite', 'player');
    expect(res.ok).toBe(true);

    for (let i = 0; i < 60 * 80; i++) {
      world.step(1 / 60);
    }

    const snap = world.snapshot(1, false, 'player');
    expect(snap.cargo?.transferMode).toBe('loading');
    expect(snap.cargo?.pausedReason).toBe('MIN UKC REACHED');
    expect(v.ukc).not.toBeNull();
    expect(v.ukc!).toBeLessThanOrEqual(0.085);
    expect(v.damage.isGrounded).toBe(false);
    expect(v.def.dimensions.draft).toBeLessThan(8.23);
  });

  it('loads tug-barge units on barge hull only and aborts active transfer when cast off or lines part', () => {
    const world = new World('superior', null, 'calm', 5, 0, 'ballast');
    const berth = world.berthSystem.getBerth('duluth-cn-ore-dock')!;
    const [e, n] = lockToWorldWithFrame(
      0,
      berth.spec.waterNormalSide * (bargeDef.dimensions.beam * 0.5 + 3.0),
      berth.frame,
    );
    const ll = world.geo.toLatLon(e, n);
    const unit = world.spawnTugBarge('player', tugDef, bargeDef, 'atb', {
      lat: ll.lat,
      lon: ll.lon,
      headingDeg: berth.spec.headingDeg,
      speedKn: 0,
    });
    // Ensure initial barge + tug drafts reflect ballast cargo start cleanly
    const initialTugDraft = unit.tug.def.dimensions.draft;
    const initialBargeDraft = unit.barge.def.dimensions.draft;

    const moor = world.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
    expect(typeof moor === 'object' && moor.moored).toBe(true);
    expect(world.handleCargoAction('startLoad', 'taconite', 'player').ok).toBe(true);

    for (let i = 0; i < 60 * 3; i++) {
      world.step(1 / 60);
    }

    expect(unit.barge.def.dimensions.draft).toBeGreaterThan(initialBargeDraft + 0.15);
    expect(unit.tug.def.dimensions.draft).toBeCloseTo(initialTugDraft, 4);
    expect(world.snapshot(1, false, 'player').cargo?.transferMode).toBe('loading');

    // Cast off mid-transfer -> immediately aborts loading
    world.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
    world.step(1 / 60);
    expect(world.snapshot(1, false, 'player').cargo?.transferMode).toBe('idle');

    // Re-moor and surge full ahead until mooring lines part -> also aborts loading
    unit.barge.state.psi = berth.spec.headingDeg * DEG;
    unit.tug.state.psi = berth.spec.headingDeg * DEG;
    unit.barge.state.u = 0;
    unit.tug.state.u = 0;
    unit.barge.state.v = 0;
    unit.tug.state.v = 0;
    const reMoor = world.handleBerthAction('toggleMoor', 'duluth-cn-ore-dock', 'player');
    expect(typeof reMoor === 'object' && reMoor.moored).toBe(true);
    expect(world.handleCargoAction('startLoad', 'taconite', 'player').ok).toBe(true);
    unit.setInput({ throttle: 1.0, rudder: 0, thruster: 0 });
    let abortedByBreak = false;
    for (let i = 0; i < 60 * 40; i++) {
      world.step(1 / 60);
      if (world.snapshot(1, false, 'player').cargo?.transferMode === 'idle') {
        abortedByBreak = true;
        break;
      }
    }
    expect(abortedByBreak).toBe(true);
  });
});
