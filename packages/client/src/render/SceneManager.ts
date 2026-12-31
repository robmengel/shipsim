// Builds the scene graph and maps sim snapshots onto meshes.
// Coordinate mapping: sim ENU (east, north, up) -> three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { AtmosphereState, ChallengeGateVisualSpec } from '@shipsim/sim-core';
import type {
  CouplingSnapshot,
  HarborStateSnapshot,
  LockComplexSnapshot,
  TorpedoExplosionSnapshot,
  TorpedoSnapshot,
  VesselSnapshot,
} from '@shipsim/sim-core/shared/types';
import type { DepthField, GridBounds } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import type { WaveComponent } from '@shipsim/sim-core/sim/environment/Waves';
import {
  CHICAGO_AXIS_E,
  CHICAGO_AXIS_N,
  CHICAGO_LOCK_ORIGIN_E,
  CHICAGO_LOCK_ORIGIN_N,
  CHICAGO_RIVER_POOL_M,
  isChicagoRiverPool,
  worldToChicagoLock,
} from '@shipsim/sim-core/sim/locks/ChicagoLockSpec';
import { SOO_AXIS_E, SOO_AXIS_N, SOO_UPPER_POOL_M, worldToLock } from '@shipsim/sim-core/sim/locks/SooLocksSpec';
import { buildWakeSourcesFromSnapshots } from '@shipsim/sim-core/sim/hydro/WakePhysics';
import { BARGE_BOW_FRAC, TUG_BITT_FRAC } from '@shipsim/sim-core/sim/tugbarge/couplings/Hawser';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { buildLakeBridges } from './landmarks/Bridges';
import { BerthVisuals } from './berths/BerthVisuals';
import { buildLakeBuildings } from './landmarks/Buildings';
import {
  augmentStClairShorelineForBelleIsle,
  belleIsleTerrainCap,
  buildBelleIsleVisuals,
  isInBelleIsleLagoonWallMask,
} from './landmarks/BelleIsleVisuals';
import {
  buildChicagoRiverVisuals,
  chicagoMainStemTerrainCap,
  isInChicagoMainStemShoreWallMask,
} from './landmarks/ChicagoRiverVisuals';
import { buildDetroitRiverLight, isDetroitRiverLightMarker } from './landmarks/DetroitRiverLight';
import {
  buildDetroitRiverfrontVisuals,
  detroitRiverfrontTerrainCap,
} from './landmarks/DetroitRiverfrontVisuals';
import { buildMarinaBoatsGroup, type MarinaBoatsHandle } from './landmarks/MarinaBoats';
import { ShorelineBuildingStreamer } from './landmarks/ShorelineBuildings';
import { ShorelineRoadStreamer } from './landmarks/ShorelineRoads';
import { ShorelineSurfaceStreamer } from './landmarks/ShorelineSurfaces';
import {
  WELLAND_LOCK_IDS,
  WELLAND_LOCK_SPECS,
  WELLAND_STEP_PLANES,
  queryWellandWorldPoolSurfaceY,
} from '@shipsim/sim-core/sim/locks/WellandLocksSpec';
import { ChicagoLockVisual, type LockVisual, SooLocksVisual, WellandLocksVisual } from './locks/LockMesh';
import { HAZE_COLOR, Sky } from './sky/Sky';
import {
  buildShorelineClip,
  buildShorelineDeckMask,
  buildShorelineStructureMask,
  type PolygonMask,
  type ShorelineClip,
} from './terrain/ShorelineClip';
import { ShorelineGrass } from './terrain/ShorelineGrass';
import {
  buildShorelineGroup,
  DECK_TOP_M,
  type EncNavMarker,
  type ShorelineData,
} from './terrain/ShorelineMesh';
import { buildTerrainMeshWithDraper, type TerrainPoolSplit, type TerrainRefine } from './terrain/Terrain';
import { buildVesselMesh, type VesselMeshInfo } from './vessels/VesselMesh';
import type { TowingLightMode } from './vessels/NavLights';
import { PilothouseInterior, type PilothouseInteriorOptions } from './vessels/PilothouseInterior';
import { getPilothouseSpec } from './vessels/pilothouseSpec';
import type { PilothouseControlVisualState } from './vessels/pilothouseControls';
import type { PilothouseDisplayInput } from './vessels/PilothouseDisplays';
import type { CameraMode } from './camera/CameraRig';
import { Ocean } from './water/Ocean';
import { WaveSpray } from './water/WaveSpray';
import { TorpedoVisuals } from './weapons/TorpedoVisuals';

const HAWSER_SEGS = 24;
const MAX_SPOTLIGHTS = 3;

/** Lat/lon boxes (inside a loaded harbor inset) where the terrain grid is subdivided. */
const TERRAIN_REFINE_BOXES: Partial<Record<LakeId, readonly { insetId: string; south: number; north: number; west: number; east: number }[]>> = {
  // Chicago River Main Stem + lower branches (Lake Shore Dr -> Orleans/Halsted): 60 m-wide river.
  michigan: [
    { insetId: 'chicago-river', south: 41.870, north: 41.900, west: -87.650, east: -87.608 },
    { insetId: 'ludington-harbor', south: 43.934, north: 43.959, west: -86.475, east: -86.435 },
  ],
};

/** Reversed Chicago River pool sits 0.9 m below Lake Michigan; only the bed follows it. */
function chicagoRiverBedLift(east: number, north: number): number {
  const [s, t] = worldToChicagoLock(east, north);
  return isChicagoRiverPool(s, t) ? CHICAGO_RIVER_POOL_M : 0;
}

interface LanternInstance {
  pos: [number, number, number];
  yOffset: number;
  color: string;
  rhythm?: string;
  period?: number;
}

function parseRhythmSpec(rhythm: string | undefined, period: number | undefined, isBuoy: boolean): { periodS: number; duty: number } {
  const code = (rhythm ?? '').trim().toUpperCase();
  const basePeriod = period && period > 0 ? period : isBuoy ? 4.0 : 2.5;
  if (code.startsWith('F') && !code.startsWith('FL')) return { periodS: 1, duty: 1 };
  if (code.startsWith('VQ')) return { periodS: period ?? 0.6, duty: 0.45 };
  if (code.startsWith('Q')) return { periodS: period ?? 1.0, duty: 0.48 };
  if (code.startsWith('ISO')) return { periodS: basePeriod, duty: 0.5 };
  if (code.startsWith('OC')) return { periodS: basePeriod, duty: 0.72 };
  return { periodS: basePeriod, duty: 0.22 };
}

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly sky: Sky;
  readonly ocean: Ocean;
  private readonly waveSpray: WaveSpray;
  private readonly torpedoVisuals: TorpedoVisuals;
  private waveComponents: readonly WaveComponent[] = [];
  private openHsM = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly spotLights: THREE.SpotLight[] = [];
  private readonly spotPosTmp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private readonly spotDirTmp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private readonly beaconUniforms = {
    uNavClockS: { value: 0 },
    uNavLightFactor: { value: 0 },
    uFogColor: { value: HAZE_COLOR.clone() },
    uFogDensity: { value: 0.00009 },
  };
  private currentNightFactor = 0;
  private currentFogBoost = 0;
  private currentNavLightFactor = 0;
  private readonly vessels = new Map<string, VesselMeshInfo>();
  private readonly defs = new Map<string, VesselDefinition>();
  private pilothouse: PilothouseInterior | null = null;
  private readonly bridgeCabinLight = new THREE.PointLight(0xff3822, 0, 9, 1.7);
  private readonly tmpLampWorld = new THREE.Vector3();
  private readonly buoyGroup = new THREE.Group();
  private readonly shorelineSurfaces = new ShorelineSurfaceStreamer();
  private readonly shorelineBuildings = new ShorelineBuildingStreamer();
  private readonly shorelineRoads = new ShorelineRoadStreamer();
  private readonly shorelineGrass: ShorelineGrass;
  private terrainMesh: THREE.Mesh | null = null;
  private shorelineGroup: THREE.Group | null = null;
  private marinaBoats: MarinaBoatsHandle | null = null;
  private shorelineClip: ShorelineClip | null = null;
  private shorelineDeckMask: PolygonMask | null = null;
  private shorelineStructureMask: PolygonMask | null = null;
  private bridgeGroup: THREE.Group | null = null;
  private buildingGroup: THREE.Group | null = null;
  private chicagoRiverGroup: THREE.Group | null = null;
  private readonly chicagoRiverNightUniform = { value: 0 };
  private belleIsleGroup: THREE.Group | null = null;
  private readonly belleIsleNightUniform = { value: 0 };
  private detroitRiverfrontGroup: THREE.Group | null = null;
  private detroitRiverLightGroup: THREE.Group | null = null;
  private bridgesBuiltForLake: LakeId | null = null;
  private depthField: DepthField | null = null;
  private geo: Geo | null = null;
  private waterLevelM = 0;
  private bathyBounds: GridBounds | undefined;
  private lake: LakeId = 'stclair';
  private encMarkers: EncNavMarker[] = [];
  private encMarkersGeo: Geo | null = null;
  private fallbackChannel: { waypointsLocal: [number, number][]; width: number; spacing: number } | null = null;
  private lockVisual: LockVisual | null = null;
  private lockVisualLake: LakeId | null = null;
  private berthVisuals: BerthVisuals | null = null;
  private berthVisualsLake: LakeId | null = null;
  private readonly hawserLines = new Map<
    string,
    { line: THREE.Line; mat: THREE.LineBasicMaterial; pos: Float32Array }
  >();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private challengeGateGroup: THREE.Group | null = null;
  private challengePortBuoy: THREE.Mesh | null = null;
  private challengeStbdBuoy: THREE.Mesh | null = null;
  private challengeRibbon: THREE.Mesh | null = null;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    this.sky = new Sky(this.scene, renderer);
    const fog = this.scene.fog as THREE.FogExp2;
    const isCoarse = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    this.ocean = new Ocean(this.scene, this.sky.sunDir, HAZE_COLOR, fog.density);
    this.waveSpray = new WaveSpray(this.scene, isCoarse);
    this.torpedoVisuals = new TorpedoVisuals();
    this.scene.add(this.torpedoVisuals.group);
    this.shorelineGrass = new ShorelineGrass(isCoarse);
    for (let i = 0; i < MAX_SPOTLIGHTS; i++) {
      const spot = new THREE.SpotLight(0xfff4d8, 12, 420, 0.28, 0.45, 1.35);
      spot.castShadow = false;
      spot.visible = false;
      this.scene.add(spot, spot.target);
      this.spotLights.push(spot);
    }
    this.scene.add(this.buoyGroup);
    this.scene.add(this.shorelineSurfaces.group);
    this.scene.add(this.shorelineRoads.group);
    this.scene.add(this.shorelineBuildings.group);
    this.scene.add(this.shorelineGrass.group);
    this.bridgeCabinLight.castShadow = false;
    this.bridgeCabinLight.intensity = 0;
    this.scene.add(this.bridgeCabinLight);
  }

  private updateAtmosphere(atmo: AtmosphereState, simTime: number, timeScale: number): void {
    this.currentNightFactor = atmo.nightFactor;
    this.currentFogBoost = atmo.fogLightBoost;
    this.currentNavLightFactor = atmo.navLightFactor;
    this.sky.updateAtmosphere(this.scene, this.renderer, atmo);
    const fog = this.scene.fog as THREE.FogExp2;
    const density = fog?.density ?? 0.00009;
    this.ocean.setAtmosphere(
      this.sky.sunDir,
      this.sky.sunLightColor,
      this.sky.fogColor,
      density,
      atmo.nightFactor,
    );
    this.waveSpray.setAtmosphere(
      this.sky.sunLightColor,
      this.sky.fogColor,
      density,
      atmo.nightFactor,
    );
    this.shorelineBuildings.setNightFactor(atmo.nightFactor);
    this.chicagoRiverNightUniform.value = atmo.nightFactor;
    this.belleIsleNightUniform.value = atmo.nightFactor;
    this.berthVisuals?.setNightFactor(atmo.nightFactor);
    this.beaconUniforms.uNavClockS.value = simTime / Math.max(1, timeScale);
    this.beaconUniforms.uNavLightFactor.value = atmo.navLightFactor;
    this.beaconUniforms.uFogColor.value.copy(this.sky.fogColor);
    this.beaconUniforms.uFogDensity.value = density;
  }

  registerDefinition(def: VesselDefinition): void {
    this.defs.set(def.id, def);
  }

  setBathymetry(df: DepthField, geo: Geo, waterLevelM = 0, bounds?: GridBounds): void {
    this.depthField = df;
    this.geo = geo;
    this.waterLevelM = waterLevelM;
    this.bathyBounds = bounds;
    this.shorelineSurfaces.setWaterLevel(waterLevelM);
    this.shorelineBuildings.setWaterLevel(waterLevelM);
    this.shorelineRoads.setWaterLevel(waterLevelM);
    this.shorelineGrass.setWaterLevel(waterLevelM);
    if (this.shorelineGroup) {
      this.shorelineGroup.position.y = -waterLevelM;
    }
    if (this.chicagoRiverGroup) {
      this.chicagoRiverGroup.position.y = -waterLevelM;
    }
    if (this.belleIsleGroup) {
      this.belleIsleGroup.position.y = -waterLevelM;
    }
    if (this.detroitRiverfrontGroup) {
      this.detroitRiverfrontGroup.position.y = -waterLevelM;
    }
    if (this.detroitRiverLightGroup) {
      this.detroitRiverLightGroup.position.y = -waterLevelM;
    }
    this.rebuildBathymetryVisuals();
  }

  private disposeGroupResources(group: THREE.Object3D): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) geos.add(m.geometry);
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mt) => mats.add(mt));
        else mats.add(m.material);
      }
    });
    geos.forEach((g) => g.dispose());
    mats.forEach((m) => m.dispose());
  }

  setShoreline(data: ShorelineData | null, geo: Geo): void {
    if (this.shorelineGroup) {
      this.scene.remove(this.shorelineGroup);
      this.disposeGroupResources(this.shorelineGroup);
      this.shorelineGroup = null;
    }
    if (this.marinaBoats) {
      this.scene.remove(this.marinaBoats.group);
      this.marinaBoats.dispose();
      this.marinaBoats = null;
    }
    const effectiveData = data && this.lake === 'stclair' ? augmentStClairShorelineForBelleIsle(data) : data;
    this.shorelineClip = effectiveData ? buildShorelineClip(effectiveData, geo) : null;
    this.shorelineDeckMask = effectiveData ? buildShorelineDeckMask(effectiveData, geo) : null;
    this.shorelineStructureMask = effectiveData ? buildShorelineStructureMask(effectiveData, geo) : null;
    this.encMarkers = effectiveData?.markers ?? [];
    this.encMarkersGeo = effectiveData ? geo : null;
    if (effectiveData) {
      const poolSplit =
        this.lake === 'soo'
          ? { axisE: SOO_AXIS_E, axisN: SOO_AXIS_N, upperElevM: SOO_UPPER_POOL_M }
          : this.lake === 'welland'
            ? { evalSurfaceY: queryWellandWorldPoolSurfaceY }
            : undefined;
      this.shorelineGroup = buildShorelineGroup(
        effectiveData,
        geo,
        poolSplit,
        this.lake === 'michigan'
          ? isInChicagoMainStemShoreWallMask
          : this.lake === 'stclair'
            ? isInBelleIsleLagoonWallMask
            : undefined,
      );
      this.shorelineGroup.position.y = -this.waterLevelM;
      this.scene.add(this.shorelineGroup);
      this.marinaBoats = buildMarinaBoatsGroup(effectiveData, geo, poolSplit);
      this.scene.add(this.marinaBoats.group);
    }
    this.rebuildMarkers();
    if (this.depthField && this.geo) {
      this.rebuildBathymetryVisuals();
    }
  }

  setShorelineSurfacesUrl(lake: LakeId, baseUrl: string | null): void {
    this.shorelineSurfaces.setLake(lake, new Geo(LAKE_ORIGINS[lake]), baseUrl);
  }

  setShorelineBuildingsUrl(lake: LakeId, baseUrl: string | null): void {
    this.shorelineBuildings.setLake(lake, new Geo(LAKE_ORIGINS[lake]), baseUrl);
  }

  setShorelineRoadsUrl(lake: LakeId, baseUrl: string | null): void {
    this.shorelineRoads.setLake(lake, new Geo(LAKE_ORIGINS[lake]), baseUrl);
  }

  setWaterLevel(waterLevelM: number): void {
    this.waterLevelM = waterLevelM;
    this.berthVisuals?.setWaterLevel(waterLevelM);
    this.shorelineSurfaces.setWaterLevel(waterLevelM);
    this.shorelineBuildings.setWaterLevel(waterLevelM);
    this.shorelineRoads.setWaterLevel(waterLevelM);
    this.shorelineGrass.setWaterLevel(waterLevelM);
    if (this.shorelineGroup) {
      this.shorelineGroup.position.y = -waterLevelM;
    }
    if (this.chicagoRiverGroup) {
      this.chicagoRiverGroup.position.y = -waterLevelM;
    }
    if (this.belleIsleGroup) {
      this.belleIsleGroup.position.y = -waterLevelM;
    }
    if (this.detroitRiverfrontGroup) {
      this.detroitRiverfrontGroup.position.y = -waterLevelM;
    }
    if (this.detroitRiverLightGroup) {
      this.detroitRiverLightGroup.position.y = -waterLevelM;
    }
    this.rebuildBathymetryVisuals();
  }

  setLake(lake: LakeId): void {
    const wantLockLake: LakeId | null =
      lake === 'soo' || lake === 'michigan' || lake === 'welland' ? lake : null;
    if (this.lake === lake && this.lockVisualLake === wantLockLake && this.bridgesBuiltForLake === lake) return;
    if (this.lake !== lake) {
      this.ocean.clearBathymetryCache();
      this.waveSpray.clear();
      this.torpedoVisuals.clear();
    }
    this.lake = lake;
    if (this.lockVisualLake !== wantLockLake) {
      if (this.lockVisual) {
        this.scene.remove(this.lockVisual.group);
        this.lockVisual.dispose();
        this.lockVisual = null;
      }
      if (wantLockLake === 'soo') {
        this.lockVisual = new SooLocksVisual();
        this.scene.add(this.lockVisual.group);
      } else if (wantLockLake === 'michigan') {
        this.lockVisual = new ChicagoLockVisual();
        this.scene.add(this.lockVisual.group);
      } else if (wantLockLake === 'welland') {
        this.lockVisual = new WellandLocksVisual();
        this.scene.add(this.lockVisual.group);
      }
      this.lockVisualLake = wantLockLake;
    }
    if (this.berthVisualsLake !== lake) {
      if (this.berthVisuals) {
        this.scene.remove(this.berthVisuals.group);
        this.berthVisuals.dispose();
        this.berthVisuals = null;
      }
      this.berthVisuals = new BerthVisuals(lake, new Geo(LAKE_ORIGINS[lake]));
      this.berthVisuals.setWaterLevel(this.waterLevelM);
      this.scene.add(this.berthVisuals.group);
      this.berthVisualsLake = lake;
    }
    if (lake === 'soo') {
      this.ocean.setPoolSplit({
        mode: 1,
        axisE: SOO_AXIS_E,
        axisN: SOO_AXIS_N,
        upperElevM: SOO_UPPER_POOL_M,
        poeCutout: [-183.2, 183.2, -16.8, 16.8],
        macCutout: [-122.2, 122.2, 44.7, 69.2],
      });
    } else if (lake === 'michigan') {
      this.ocean.setPoolSplit({
        mode: 2,
        origin: [CHICAGO_LOCK_ORIGIN_E, CHICAGO_LOCK_ORIGIN_N],
        axisE: CHICAGO_AXIS_E,
        axisN: CHICAGO_AXIS_N,
        upperElevM: CHICAGO_RIVER_POOL_M,
        poeCutout: [-103.8, 103.8, -12.2, 12.2],
        macCutout: [0, 0, 0, 0],
      });
    } else if (lake === 'welland') {
      this.ocean.setPoolSplit({
        mode: 3,
        wellandSteps: WELLAND_STEP_PLANES,
        wellandCutouts: WELLAND_LOCK_IDS.map((id) => {
          const sp = WELLAND_LOCK_SPECS[id];
          const fr = sp.frame!;
          return {
            originEast: fr.originEast,
            originNorth: fr.originNorth,
            axisE: fr.axisE,
            axisN: fr.axisN,
            hs: sp.lengthM / 2 + 0.4,
            tCenterM: sp.tCenterM,
            hw: sp.widthM / 2 + 0.1,
          };
        }),
      });
    } else {
      this.ocean.setPoolSplit(null);
    }
    if (this.bridgesBuiltForLake !== lake) {
      const lakeGeo = new Geo(LAKE_ORIGINS[lake]);
      if (this.bridgeGroup) {
        this.scene.remove(this.bridgeGroup);
        this.disposeGroupResources(this.bridgeGroup);
        this.bridgeGroup = null;
      }
      this.bridgeGroup = buildLakeBridges(lake, lakeGeo);
      if (this.bridgeGroup) {
        this.scene.add(this.bridgeGroup);
      }
      if (this.buildingGroup) {
        this.scene.remove(this.buildingGroup);
        this.disposeGroupResources(this.buildingGroup);
        this.buildingGroup = null;
      }
      this.buildingGroup = buildLakeBuildings(lake, lakeGeo);
      if (this.buildingGroup) {
        this.scene.add(this.buildingGroup);
      }
      if (this.chicagoRiverGroup) {
        this.scene.remove(this.chicagoRiverGroup);
        this.disposeGroupResources(this.chicagoRiverGroup);
        this.chicagoRiverGroup = null;
      }
      if (lake === 'michigan') {
        this.chicagoRiverGroup = buildChicagoRiverVisuals(lakeGeo, this.chicagoRiverNightUniform);
        this.chicagoRiverGroup.position.y = -this.waterLevelM;
        this.scene.add(this.chicagoRiverGroup);
      }
      if (this.belleIsleGroup) {
        this.scene.remove(this.belleIsleGroup);
        this.disposeGroupResources(this.belleIsleGroup);
        this.belleIsleGroup = null;
      }
      if (lake === 'stclair') {
        this.belleIsleGroup = buildBelleIsleVisuals(lakeGeo, this.belleIsleNightUniform);
        this.belleIsleGroup.position.y = -this.waterLevelM;
        this.scene.add(this.belleIsleGroup);
      }
      if (this.detroitRiverfrontGroup) {
        this.scene.remove(this.detroitRiverfrontGroup);
        this.disposeGroupResources(this.detroitRiverfrontGroup);
        this.detroitRiverfrontGroup = null;
      }
      if (lake === 'stclair') {
        this.detroitRiverfrontGroup = buildDetroitRiverfrontVisuals(lakeGeo, this.belleIsleNightUniform);
        this.detroitRiverfrontGroup.position.y = -this.waterLevelM;
        this.scene.add(this.detroitRiverfrontGroup);
      }
      if (this.detroitRiverLightGroup) {
        this.scene.remove(this.detroitRiverLightGroup);
        this.disposeGroupResources(this.detroitRiverLightGroup);
        this.detroitRiverLightGroup = null;
      }
      if (lake === 'stclair' || lake === 'erie') {
        this.detroitRiverLightGroup = buildDetroitRiverLight(
          lakeGeo,
          this.beaconUniforms.uNavClockS,
          this.beaconUniforms.uNavLightFactor,
        );
        this.detroitRiverLightGroup.position.y = -this.waterLevelM;
        this.scene.add(this.detroitRiverLightGroup);
      }
      this.bridgesBuiltForLake = lake;
    }
    this.rebuildBathymetryVisuals();
  }

  /** Densify terrain over narrow downtown rivers whose 0.5" insets are finer than the parent grid. */
  private terrainRefineFor(df: DepthField, isCoarse: boolean): TerrainRefine | undefined {
    const m = df.manifest;
    const boxes: GridBounds[] = [];
    for (const box of TERRAIN_REFINE_BOXES[this.lake] ?? []) {
      if (!df.hasInset(box.insetId)) continue;
      boxes.push({
        r0: (m.ulLat - box.north) / m.dLat,
        r1: (m.ulLat - box.south) / m.dLat,
        c0: (box.west - m.ulLon) / m.dLon,
        c1: (box.east - m.ulLon) / m.dLon,
      });
    }
    return boxes.length > 0 ? { boxes, subdiv: isCoarse ? 2 : 4 } : undefined;
  }

  private rebuildBathymetryVisuals(): void {
    if (!this.depthField || !this.geo) return;
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
    }
    const poolSplit: TerrainPoolSplit | undefined =
      this.lake === 'soo'
        ? { axisE: SOO_AXIS_E, axisN: SOO_AXIS_N, upperElevM: SOO_UPPER_POOL_M }
        : this.lake === 'welland'
          ? { evalSurfaceY: queryWellandWorldPoolSurfaceY }
          : this.lake === 'michigan'
            ? { evalSurfaceY: chicagoRiverBedLift, bedOnly: true, capDryElevM: chicagoMainStemTerrainCap }
            : this.lake === 'stclair'
              ? {
                  capDryElevM: (lat: number, lon: number) =>
                    belleIsleTerrainCap(lat, lon) ?? detroitRiverfrontTerrainCap(lat, lon),
                }
              : undefined;
    const isCoarse = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const refine = this.terrainRefineFor(this.depthField, isCoarse);
    const stride =
      this.lake === 'soo' || this.lake === 'welland'
        ? this.depthField.manifest.dLat < 0.0005
          ? isCoarse
            ? 2
            : 1
          : 0.5
        : this.lake === 'stclair'
          ? isCoarse
            ? 2
            : 1
          : isCoarse
            ? 1.5
            : 1;
    const { mesh, draper } = buildTerrainMeshWithDraper(
      this.depthField,
      this.geo,
      stride,
      this.waterLevelM,
      this.bathyBounds,
      poolSplit,
      this.shorelineClip,
      this.shorelineDeckMask,
      refine,
    );
    this.terrainMesh = mesh;
    this.scene.add(this.terrainMesh);
    this.shorelineSurfaces.setTerrainDraper(draper);
    this.shorelineRoads.setTerrainDraper(draper);
    this.shorelineGrass.setTerrain(draper, this.lake, this.geo, this.shorelineStructureMask);
    this.ocean.setBathymetry(this.depthField, this.geo, this.waterLevelM, this.bathyBounds, this.lake);
    this.rebuildMarkers();
  }

  setWaveField(components: readonly WaveComponent[], hsM: number, seed?: number, lake?: LakeId): void {
    this.waveComponents = components;
    this.openHsM = hsM;
    this.ocean.setWaveComponents(components, hsM, seed, lake ?? this.lake);
  }

  /** Renders the top-down GPU wake field pre-pass before the main scene pass. */
  renderPrePass(camera: THREE.Camera, simTime: number, focusPos?: THREE.Vector3): void {
    this.ocean.renderWakeField(this.renderer, simTime, camera, focusPos);
  }

  /** Stores fallback fairway buoy polyline and rebuilds aids to navigation (preferring ENC markers when loaded). */
  setChannelBuoys(waypointsLocal: [number, number][], width = 240, spacing = 600): void {
    this.fallbackChannel = waypointsLocal.length >= 2 ? { waypointsLocal, width, spacing } : null;
    this.rebuildMarkers();
  }

  private clearBuoyGroup(): void {
    const oldGeos = new Set<THREE.BufferGeometry>();
    const oldMats = new Set<THREE.Material>();
    this.buoyGroup.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) oldGeos.add(mesh.geometry);
      if (mesh.material) {
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => oldMats.add(m));
        else oldMats.add(mesh.material);
      }
    });
    oldGeos.forEach((g) => g.dispose());
    oldMats.forEach((m) => m.dispose());
    this.buoyGroup.clear();
  }

  private addFlashingLanterns(lanterns: readonly LanternInstance[]): void {
    if (lanterns.length === 0) return;
    const geo = new THREE.SphereGeometry(0.62, 10, 8);
    const count = lanterns.length;
    const periods = new Float32Array(count);
    const duties = new Float32Array(count);
    const phases = new Float32Array(count);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.beaconUniforms,
      vertexShader: /* glsl */ `
        attribute float aPeriod;
        attribute float aDuty;
        attribute float aPhase;
        uniform float uNavClockS;
        uniform float uNavLightFactor;
        varying vec3 vCol;
        varying float vPulse;
        varying float vDist;
        void main() {
          #ifdef USE_INSTANCING_COLOR
            vCol = instanceColor;
          #else
            vCol = vec3(1.0);
          #endif
          float ph = fract(uNavClockS / max(aPeriod, 0.25) + aPhase);
          float flash = aDuty >= 0.99
            ? 1.0
            : smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(aDuty - 0.05, aDuty + 0.03, ph));
          vPulse = (0.10 + 0.90 * flash) * (0.28 + 0.85 * uNavLightFactor);
          vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vDist = length(mv.xyz);
          float expand = 1.0 + clamp(vDist * 0.0018, 0.0, 3.5) * vPulse;
          vec4 mvScaled = modelViewMatrix * instanceMatrix * vec4(position * expand, 1.0);
          gl_Position = projectionMatrix * mvScaled;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vCol;
        varying float vPulse;
        varying float vDist;
        void main() {
          vec3 col = vCol * (0.45 + 1.45 * vPulse);
          float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist * 0.45);
          col = mix(col, uFogColor, fog * 0.85);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const im = new THREE.InstancedMesh(geo, mat, count);
    im.frustumCulled = false;
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const l = lanterns[i]!;
      const [x, y, z] = l.pos;
      dummy.position.set(x, y + l.yOffset, z);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      im.setColorAt(i, c.set(l.color));
      const parsed = parseRhythmSpec(l.rhythm, l.period, l.yOffset === 0);
      periods[i] = parsed.periodS;
      duties[i] = parsed.duty;
      const hash = Math.abs(Math.sin(x * 0.017 + z * 0.031) * 43758.5453);
      phases[i] = hash - Math.floor(hash);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    geo.setAttribute('aPeriod', new THREE.InstancedBufferAttribute(periods, 1));
    geo.setAttribute('aDuty', new THREE.InstancedBufferAttribute(duties, 1));
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    this.buoyGroup.add(im);
  }

  private addInstancedMarkers(
    coords: readonly [number, number, number][],
    geomFactory: () => THREE.BufferGeometry,
    matFactory: () => THREE.Material,
    yOffset: number,
  ): void {
    if (coords.length === 0) return;
    const im = new THREE.InstancedMesh(geomFactory(), matFactory(), coords.length);
    im.frustumCulled = false;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < coords.length; i++) {
      const [x, y, z] = coords[i]!;
      dummy.position.set(x, y + yOffset, z);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    this.buoyGroup.add(im);
  }

  private rebuildMarkers(): void {
    this.clearBuoyGroup();

    if (this.encMarkers.length > 0 && this.encMarkersGeo) {
      const geo = this.encMarkersGeo;
      const buoysRed: [number, number, number][] = [];
      const buoysGreen: [number, number, number][] = [];
      const buoysSpecial: [number, number, number][] = [];

      const beaconsBase: [number, number, number][] = [];
      const beaconsRed: [number, number, number][] = [];
      const beaconsGreen: [number, number, number][] = [];
      const beaconsWhite: [number, number, number][] = [];
      const beaconsYellow: [number, number, number][] = [];
      const lanterns: LanternInstance[] = [];

      const colorHex = (c: EncNavMarker['color'], isBeacon: boolean): string => {
        if (c === 'red') return '#ff5247';
        if (c === 'green') return '#55ff88';
        if (c === 'yellow') return '#ffe46b';
        return isBeacon ? '#fff8e2' : '#ffe46b';
      };

      for (const m of this.encMarkers) {
        if (
          (this.lake === 'stclair' || this.lake === 'erie') &&
          m.kind === 'beacon' &&
          isDetroitRiverLightMarker(m.lat, m.lon)
        ) {
          continue;
        }
        const [e, n] = geo.toLocal({ lat: m.lat, lon: m.lon });
        let poolLift = 0;
        if (this.lake === 'soo') {
          const [ls, lt] = worldToLock(e, n);
          if (m.kind === 'buoy' && Math.abs(ls) < 650 && lt > -85 && lt < 115) continue;
          if (ls < 0) poolLift = SOO_UPPER_POOL_M;
        } else if (this.lake === 'michigan') {
          const [ls, lt] = worldToChicagoLock(e, n);
          if (m.kind === 'buoy' && Math.abs(ls) < 120 && Math.abs(lt) < 18) continue;
          if (isChicagoRiverPool(ls, lt)) poolLift = CHICAGO_RIVER_POOL_M;
        }

        if (m.kind === 'buoy') {
          const pos: [number, number, number] = [e, poolLift, -n];
          const lPos: [number, number, number] = [e, poolLift + (m.color === 'red' ? 4.9 : 4.4), -n];
          if (m.color === 'red') buoysRed.push(pos);
          else if (m.color === 'green') buoysGreen.push(pos);
          else buoysSpecial.push(pos);
          if (m.lit) {
            lanterns.push({
              pos: lPos,
              yOffset: 0,
              color: colorHex(m.lightColor ?? m.color, false),
              rhythm: m.rhythm,
              period: m.period,
            });
          }
          continue;
        }

        const elev = this.depthField?.sampleElevation(m.lat, m.lon) ?? null;
        const onDeck = this.shorelineDeckMask?.isInside(e, n) ?? false;
        const landY = Math.max(
          0,
          onDeck ? DECK_TOP_M - this.waterLevelM : 0,
          elev !== null && elev > 0 ? elev - this.waterLevelM : 0,
        );
        const pos: [number, number, number] = [e, poolLift + landY, -n];
        beaconsBase.push(pos);
        if (m.color === 'red') beaconsRed.push(pos);
        else if (m.color === 'green') beaconsGreen.push(pos);
        else if (m.color === 'yellow') beaconsYellow.push(pos);
        else beaconsWhite.push(pos);

        if (m.lit) {
          lanterns.push({
            pos,
            yOffset: 6.35,
            color: colorHex(m.lightColor ?? m.color, true),
            rhythm: m.rhythm,
            period: m.period,
          });
        }
      }

      // Floating buoys
      this.addInstancedMarkers(
        buoysGreen,
        () => new THREE.CylinderGeometry(1.35, 1.65, 4.2, 12),
        () => new THREE.MeshStandardMaterial({ color: '#1e9e44', roughness: 0.45 }),
        1.7,
      );
      this.addInstancedMarkers(
        buoysRed,
        () => new THREE.ConeGeometry(1.6, 4.8, 12),
        () => new THREE.MeshStandardMaterial({ color: '#d92b21', roughness: 0.45 }),
        2.0,
      );
      this.addInstancedMarkers(
        buoysSpecial,
        () => new THREE.CylinderGeometry(1.2, 1.45, 3.8, 10),
        () => new THREE.MeshStandardMaterial({ color: '#e5bd2c', roughness: 0.45 }),
        1.5,
      );

      // Fixed channel beacons, dike crib lights, pierhead lights, and ranges
      this.addInstancedMarkers(
        beaconsBase,
        () => new THREE.CylinderGeometry(1.5, 1.9, 3.2, 8),
        () => new THREE.MeshStandardMaterial({ color: '#8f9491', roughness: 0.85 }),
        -0.4,
      );
      this.addInstancedMarkers(
        beaconsBase,
        () => new THREE.CylinderGeometry(0.42, 0.68, 4.8, 8),
        () => new THREE.MeshStandardMaterial({ color: '#dde3e8', roughness: 0.55 }),
        3.6,
      );
      this.addInstancedMarkers(
        beaconsRed,
        () => new THREE.CylinderGeometry(0.9, 0.9, 1.35, 6),
        () => new THREE.MeshStandardMaterial({ color: '#d92b21', roughness: 0.45 }),
        5.1,
      );
      this.addInstancedMarkers(
        beaconsGreen,
        () => new THREE.CylinderGeometry(0.9, 0.9, 1.35, 6),
        () => new THREE.MeshStandardMaterial({ color: '#1e9e44', roughness: 0.45 }),
        5.1,
      );
      this.addInstancedMarkers(
        beaconsWhite,
        () => new THREE.CylinderGeometry(0.85, 0.85, 1.3, 6),
        () => new THREE.MeshStandardMaterial({ color: '#f2f5f7', roughness: 0.45 }),
        5.1,
      );
      this.addInstancedMarkers(
        beaconsYellow,
        () => new THREE.CylinderGeometry(0.85, 0.85, 1.3, 6),
        () => new THREE.MeshStandardMaterial({ color: '#e5bd2c', roughness: 0.45 }),
        5.1,
      );
      this.addFlashingLanterns(lanterns);
      return;
    }

    if (!this.fallbackChannel) return;
    const { waypointsLocal, width, spacing } = this.fallbackChannel;
    const redCoords: [number, number, number][] = [];
    const greenCoords: [number, number, number][] = [];

    let carry = 0;
    for (let i = 0; i < waypointsLocal.length - 1; i++) {
      const [e0, n0] = waypointsLocal[i]!;
      const [e1, n1] = waypointsLocal[i + 1]!;
      const segLen = Math.hypot(e1 - e0, n1 - n0);
      if (segLen < 1) continue;

      const fe = (e1 - e0) / segLen;
      const fn = (n1 - n0) / segLen;
      const se = fn;
      const sn = -fe;

      let d = carry;
      while (d <= segLen) {
        const ce = e0 + fe * d;
        const cn = n0 + fn * d;
        for (const side of [1, -1]) {
          const e = ce + se * side * (width / 2);
          const n = cn + sn * side * (width / 2);
          let yLift = 0;
          if (this.lake === 'soo') {
            const [ls] = worldToLock(e, n);
            if (Math.abs(ls) < 700) continue;
            if (ls < 0) yLift = SOO_UPPER_POOL_M;
          }
          if (side > 0) redCoords.push([e, yLift, -n]);
          else greenCoords.push([e, yLift, -n]);
        }
        d += spacing;
      }
      carry = d - segLen;
    }

    this.addInstancedMarkers(
      greenCoords,
      () => new THREE.CylinderGeometry(1.4, 1.7, 4.4, 12),
      () => new THREE.MeshStandardMaterial({ color: '#1e9e44', roughness: 0.45 }),
      1.8,
    );
    this.addInstancedMarkers(
      redCoords,
      () => new THREE.ConeGeometry(1.65, 5.0, 12),
      () => new THREE.MeshStandardMaterial({ color: '#d92b21', roughness: 0.45 }),
      2.1,
    );
    this.addFlashingLanterns([
      ...greenCoords.map((pos): LanternInstance => ({ pos, yOffset: 4.4, color: '#55ff88', rhythm: 'Fl', period: 4 })),
      ...redCoords.map((pos): LanternInstance => ({ pos, yOffset: 4.9, color: '#ff5247', rhythm: 'Fl', period: 4 })),
    ]);
  }

  update(
    vessels: VesselSnapshot[],
    couplings: readonly CouplingSnapshot[],
    simTime: number,
    camera: THREE.Camera,
    locks?: LockComplexSnapshot,
    harbor?: HarborStateSnapshot,
    challengeGate?: ChallengeGateVisualSpec,
    atmosphere?: AtmosphereState,
    realDt = 1 / 60,
    timeScale = 1,
    torpedoes: readonly TorpedoSnapshot[] = [],
    explosions: readonly TorpedoExplosionSnapshot[] = [],
  ): void {
    if (atmosphere) {
      this.updateAtmosphere(atmosphere, simTime, timeScale);
    } else {
      this.beaconUniforms.uNavClockS.value = simTime / Math.max(1, timeScale);
    }
    const activeIds = new Set(vessels.map((v) => v.id));
    for (const [id, info] of this.vessels) {
      if (!activeIds.has(id)) {
        if (id === 'player') this.disposePilothouse();
        this.scene.remove(info.group);
        info.group.traverse((o) => {
          const geomObj = o as THREE.Mesh | THREE.Line;
          if (geomObj.geometry) geomObj.geometry.dispose();
        });
        this.vessels.delete(id);
      }
    }

    for (const v of vessels) {
      let info = this.vessels.get(v.id);
      if (info && info.defId !== v.defId) {
        if (v.id === 'player') this.disposePilothouse();
        this.scene.remove(info.group);
        info.group.traverse((o) => {
          const geomObj = o as THREE.Mesh | THREE.Line;
          if (geomObj.geometry) geomObj.geometry.dispose();
        });
        this.vessels.delete(v.id);
        info = undefined;
      }
      if (!info) {
        const def = this.defs.get(v.defId);
        if (!def) continue;
        const designDraft = def.dimensions.designDraft ?? def.dimensions.draft;
        const buildDef =
          Math.abs(designDraft - def.dimensions.draft) > 1e-3
            ? { ...def, dimensions: { ...def.dimensions, draft: designDraft, designDraft } }
            : def;
        info = buildVesselMesh(buildDef);
        this.vessels.set(v.id, info);
        this.scene.add(info.group);
      }

      const g = info.group;
      const draftShift = info.draft - v.draft;
      g.position.set(v.east, v.surfaceY + v.heave + draftShift, -v.north);
      g.rotation.set(v.pitch, -v.heading, -v.roll, 'YXZ');
      info.rudders.forEach((r, i) => (r.rotation.y = v.rudder[i] ?? 0));

      const fitzParts = g.userData.edmundFitzgerald as
        | {
            propeller?: THREE.Object3D;
            radarScanner?: THREE.Object3D;
            auxRadarScanner?: THREE.Object3D;
          }
        | undefined;
      if (fitzParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        if (fitzParts.propeller) fitzParts.propeller.rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
        if (fitzParts.radarScanner) fitzParts.radarScanner.rotation.y += realDt * 1.45;
        if (fitzParts.auxRadarScanner) fitzParts.auxRadarScanner.rotation.y += realDt * 2.1;
      }

      const subParts = g.userData.silversides as
        | {
            propellers?: THREE.Object3D[];
            sjRadar?: THREE.Object3D;
            setBowPlanesStowed?: (stowed: boolean) => void;
          }
        | undefined;
      if (subParts) {
        if (!v.damage.isSunk) {
          const rpm0 = v.rpm[0] ?? 0;
          const rpm1 = v.rpm[1] ?? rpm0;
          const props = subParts.propellers;
          if (props?.[0]) props[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
          if (props?.[1]) props[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.35;
          if (subParts.sjRadar) subParts.sjRadar.rotation.y += realDt * 1.25;
        }
        if (subParts.setBowPlanesStowed) {
          const diving = Boolean(v.submergeActive) || v.heave < -0.25;
          const surfaced = !v.submergeActive && v.heave > -0.15;
          if (diving) subParts.setBowPlanesStowed(false);
          else if (surfaced) subParts.setBowPlanesStowed(true);
        }
      }

      const badgerParts = g.userData.ssBadger as
        | {
            propellers?: THREE.Object3D[];
            primaryRadar?: THREE.Object3D;
            auxRadar?: THREE.Object3D;
          }
        | undefined;
      if (badgerParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        const rpm1 = v.rpm[1] ?? rpm0;
        const props = badgerParts.propellers;
        if (props?.[0]) props[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
        if (props?.[1]) props[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.35;
        if (badgerParts.primaryRadar) badgerParts.primaryRadar.rotation.y += realDt * 1.45;
        if (badgerParts.auxRadar) badgerParts.auxRadar.rotation.y += realDt * 2.1;
      }

      const tregParts = g.userData.paulRTregurtha as
        | {
            propellers?: THREE.Object3D[];
            primaryRadar?: THREE.Object3D;
            auxRadar?: THREE.Object3D;
            fwdRadar?: THREE.Object3D;
          }
        | undefined;
      if (tregParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        const rpm1 = v.rpm[1] ?? rpm0;
        const props = tregParts.propellers;
        if (props?.[0]) props[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
        if (props?.[1]) props[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.35;
        if (tregParts.primaryRadar) tregParts.primaryRadar.rotation.y += realDt * 1.4;
        if (tregParts.auxRadar) tregParts.auxRadar.rotation.y += realDt * 2.0;
        if (tregParts.fwdRadar) tregParts.fwdRadar.rotation.y += realDt * 1.85;
      }

      const markVParts = g.userData.markV as
        | {
            primaryRadar?: THREE.Object3D;
            impellers?: THREE.Object3D[];
            mastFlag?: THREE.Object3D;
            setReverseBucket?: (amount: number | [number, number]) => void;
          }
        | undefined;
      if (markVParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        const rpm1 = v.rpm[1] ?? rpm0;
        if (markVParts.primaryRadar) markVParts.primaryRadar.rotation.y += realDt * 2.1;
        if (markVParts.impellers?.[0]) markVParts.impellers[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.15;
        if (markVParts.impellers?.[1]) markVParts.impellers[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.15;
        if (markVParts.setReverseBucket) {
          const rev0 = THREE.MathUtils.clamp((-rpm0 - 40) / 380, 0, 1);
          const rev1 = THREE.MathUtils.clamp((-rpm1 - 40) / 380, 0, 1);
          markVParts.setReverseBucket([rev0, rev1]);
        }
        if (markVParts.mastFlag) {
          const speedBoost = THREE.MathUtils.clamp(Math.abs(v.sog ?? 0) / 20, 0, 1);
          markVParts.mastFlag.rotation.y = Math.sin(performance.now() * (0.006 + speedBoost * 0.008)) * (0.06 + speedBoost * 0.07);
        }
      }

      const mnParts = g.userData.tugMinnesota as
        | {
            propellers?: THREE.Object3D[];
            primaryRadar?: THREE.Object3D;
            mastFlags?: THREE.Object3D[];
          }
        | undefined;
      if (mnParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        const rpm1 = v.rpm[1] ?? rpm0;
        const props = mnParts.propellers;
        if (props?.[0]) props[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
        if (props?.[1]) props[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.35;
        if (mnParts.primaryRadar) mnParts.primaryRadar.rotation.y += realDt * 2.2;
        if (mnParts.mastFlags && mnParts.mastFlags.length > 0) {
          const speedBoost = THREE.MathUtils.clamp(Math.abs(v.sog ?? 0) / 6, 0, 1);
          const now = performance.now();
          mnParts.mastFlags.forEach((flag, idx) => {
            flag.rotation.y =
              Math.sin(now * (0.0045 + speedBoost * 0.005) + idx * 0.9) * (0.07 + speedBoost * 0.08);
          });
        }
      }

      const voParts = g.userData.vikingOctantis as
        | {
            propellers?: THREE.Object3D[];
            primaryRadar?: THREE.Object3D;
            auxRadar?: THREE.Object3D;
            mastFlags?: THREE.Object3D[];
          }
        | undefined;
      if (voParts && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        const rpm1 = v.rpm[1] ?? rpm0;
        const props = voParts.propellers;
        if (props?.[0]) props[0].rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.35;
        if (props?.[1]) props[1].rotation.z += ((rpm1 * Math.PI * 2) / 60) * realDt * 0.35;
        if (voParts.primaryRadar) voParts.primaryRadar.rotation.y += realDt * 1.55;
        if (voParts.auxRadar) voParts.auxRadar.rotation.y += realDt * 2.15;
        if (voParts.mastFlags && voParts.mastFlags.length > 0) {
          const speedBoost = THREE.MathUtils.clamp(Math.abs(v.sog ?? 0) / 8, 0, 1);
          const now = performance.now();
          voParts.mastFlags.forEach((flag, idx) => {
            flag.rotation.y =
              Math.sin(now * (0.004 + speedBoost * 0.005) + idx * 1.1) * (0.06 + speedBoost * 0.08);
          });
        }
      }

      const ssChadParts = g.userData.ssChad as { propeller?: THREE.Object3D } | undefined;
      if (ssChadParts?.propeller && !v.damage.isSunk) {
        const rpm0 = v.rpm[0] ?? 0;
        ssChadParts.propeller.rotation.z -= ((rpm0 * Math.PI * 2) / 60) * realDt * 0.18;
      }

      if (v.damage.isBroken) {
        const f = v.damage.floodFraction;
        const angle = 0.22 + 0.26 * f;
        info.foreGroup.rotation.set(angle, 0, 0.12);
        info.aftGroup.rotation.set(-angle, 0, -0.09);
        info.foreGroup.position.set(0, -1.5 - 6 * f, -1.5);
        info.aftGroup.position.set(0, -1.5 - 6 * f, 1.5);
      } else {
        info.foreGroup.rotation.set(0, 0, 0);
        info.aftGroup.rotation.set(0, 0, 0);
        info.foreGroup.position.set(0, 0, 0);
        info.aftGroup.position.set(0, 0, 0);
      }
      g.updateMatrixWorld(true);
    }

    // Update COLREGs NavLights, Searchlights, Whistle puffs & pooled SpotLights (max 3).
    const mooredVesselIds = new Set<string>();
    if (harbor?.berths) {
      for (const b of harbor.berths) {
        if (b.mooredVesselId) mooredVesselIds.add(b.mooredVesselId);
      }
    }
    const towingModeByVessel = new Map<string, TowingLightMode>();
    for (const c of couplings) {
      if (c.status === 'parted' || c.status === 'disconnected') continue;
      if (c.type === 'itb' || c.type === 'atb') {
        towingModeByVessel.set(c.tugId, 'notch_tug');
        towingModeByVessel.set(c.bargeId, 'coupled_barge');
      } else {
        towingModeByVessel.set(c.tugId, (c.hawserLengthM ?? 120) > 200 ? 'long_tow' : 'hawser_tug');
        towingModeByVessel.set(c.bargeId, 'barge');
      }
    }

    const fogDensity = (this.scene.fog as THREE.FogExp2)?.density ?? 0.00009;
    const spotCandidates: { v: VesselSnapshot; info: VesselMeshInfo; distSq: number }[] = [];
    for (const v of vessels) {
      const info = this.vessels.get(v.id);
      if (!info) continue;
      const mode: TowingLightMode =
        towingModeByVessel.get(v.id) ?? (v.defId.includes('barge') ? 'barge' : 'none');
      const moored = !v.damage.isSunk && mooredVesselIds.has(v.id);
      info.navLights?.setOperatingState({
        intensity: v.damage.isSunk ? 0 : this.currentNavLightFactor,
        fogDensity,
        moored,
        towingMode: mode,
      });
      info.whistlePuff?.update(Boolean(v.hornActive) && !v.damage.isSunk, realDt);
      if (info.searchlight) {
        const slOn = Boolean(v.searchlightOn) && !v.damage.isSunk;
        info.searchlight.update({
          on: slOn,
          yawRad: v.searchlightYawRad ?? 0,
          pitchRad: v.searchlightPitchRad ?? 0,
          nightFactor: this.currentNightFactor,
          fogBoost: this.currentFogBoost,
          fogDensity,
        });
        if (slOn) {
          const dx = info.group.position.x - camera.position.x;
          const dz = info.group.position.z - camera.position.z;
          spotCandidates.push({ v, info, distSq: v.id === 'player' ? -1 : dx * dx + dz * dz });
        }
      }
    }

    spotCandidates.sort((a, b) => a.distSq - b.distSq);
    const activeSpotCount = Math.min(MAX_SPOTLIGHTS, spotCandidates.length);
    for (let i = 0; i < MAX_SPOTLIGHTS; i++) {
      const spot = this.spotLights[i]!;
      if (i >= activeSpotCount) {
        spot.visible = false;
        continue;
      }
      const cand = spotCandidates[i]!;
      cand.info.searchlight!.getWorldBeam(this.spotPosTmp[i]!, this.spotDirTmp[i]!);
      spot.position.copy(this.spotPosTmp[i]!);
      spot.target.position.copy(this.spotPosTmp[i]!).addScaledVector(this.spotDirTmp[i]!, 100);
      spot.target.updateMatrixWorld();
      spot.intensity = 10 + 18 * Math.max(this.currentNightFactor, this.currentFogBoost);
      spot.visible = true;
    }
    this.ocean.setSpotlights(activeSpotCount, this.spotPosTmp, this.spotDirTmp);

    this.lockVisual?.update(locks, simTime);
    this.berthVisuals?.update(harbor, this.waterLevelM, camera, vessels, simTime);
    const wakeSources = buildWakeSourcesFromSnapshots(
      vessels,
      couplings,
      this.defs,
      camera.position.x,
      -camera.position.z,
    );
    this.ocean.setWakeSources(wakeSources, simTime);
    this.waveSpray.update(wakeSources, this.waveComponents, this.openHsM, simTime, realDt, camera);
    this.shorelineSurfaces.updateCamera(camera);
    this.shorelineRoads.updateCamera(camera);
    this.shorelineBuildings.updateCamera(camera);
    this.shorelineGrass.update(
      camera,
      simTime / Math.max(1, timeScale),
      this.openHsM,
      this.shorelineSurfaces,
      this.shorelineRoads,
      this.shorelineBuildings,
      false,
      timeScale,
    );
    this.marinaBoats?.update(simTime / Math.max(1, timeScale), this.openHsM);
    this.updateHawserVisual(couplings);
    this.updateChallengeGateVisual(challengeGate, simTime);
    this.torpedoVisuals.update(torpedoes, explosions, vessels, simTime, realDt);
  }

  private ensureChallengeGateVisual(): void {
    if (this.challengeGateGroup) return;
    const grp = new THREE.Group();
    const sparGeo = new THREE.CylinderGeometry(0.9, 1.35, 7.5, 10);
    const portMat = new THREE.MeshStandardMaterial({
      color: 0xff8c2b,
      emissive: 0x552200,
      roughness: 0.45,
      metalness: 0.15,
    });
    const stbdMat = new THREE.MeshStandardMaterial({
      color: 0x35e09b,
      emissive: 0x0b402a,
      roughness: 0.45,
      metalness: 0.15,
    });
    const portBuoy = new THREE.Mesh(sparGeo, portMat);
    const stbdBuoy = new THREE.Mesh(sparGeo, stbdMat);
    const ribGeo = new THREE.PlaneGeometry(1, 5.5);
    ribGeo.rotateX(-Math.PI / 2);
    const ribMat = new THREE.MeshBasicMaterial({
      color: 0xffc64d,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ribbon = new THREE.Mesh(ribGeo, ribMat);
    grp.add(portBuoy, stbdBuoy, ribbon);
    grp.visible = false;
    this.scene.add(grp);
    this.challengeGateGroup = grp;
    this.challengePortBuoy = portBuoy;
    this.challengeStbdBuoy = stbdBuoy;
    this.challengeRibbon = ribbon;
  }

  private updateChallengeGateVisual(gate: ChallengeGateVisualSpec | undefined, simTime: number): void {
    if (!gate) {
      if (this.challengeGateGroup) this.challengeGateGroup.visible = false;
      return;
    }
    this.ensureChallengeGateVisual();
    const grp = this.challengeGateGroup!;
    grp.visible = true;
    const rad = THREE.MathUtils.degToRad(gate.headingDeg);
    const stbdE = Math.cos(rad);
    const stbdN = -Math.sin(rad);
    const yBase = this.waterLevelM;
    const bob = Math.sin(simTime * 2.2) * 0.18;

    this.challengePortBuoy!.position.set(
      gate.east - stbdE * gate.halfWidthM,
      yBase + 2.2 + bob,
      -(gate.north - stbdN * gate.halfWidthM),
    );
    this.challengeStbdBuoy!.position.set(
      gate.east + stbdE * gate.halfWidthM,
      yBase + 2.2 - bob,
      -(gate.north + stbdN * gate.halfWidthM),
    );
    this.challengeRibbon!.position.set(gate.east, yBase + 0.35, -gate.north);
    this.challengeRibbon!.rotation.y = -rad;
    this.challengeRibbon!.scale.set(gate.halfWidthM * 2, 1, 1);
    const mat = this.challengeRibbon!.material as THREE.MeshBasicMaterial;
    mat.color.setHex(gate.kind === 'haven' ? 0x45e69f : 0xffc64d);
  }

  private updateHawserVisual(couplings: readonly CouplingSnapshot[]): void {
    const activeIds = new Set<string>();
    for (const hawser of couplings) {
      if (hawser.type !== 'hawser' || (hawser.status !== 'coupled' && hawser.status !== 'warning')) {
        continue;
      }
      const tugInfo = this.vessels.get(hawser.tugId);
      const bargeInfo = this.vessels.get(hawser.bargeId);
      const tugDef = tugInfo ? this.defs.get(tugInfo.defId) : undefined;
      const bargeDef = bargeInfo ? this.defs.get(bargeInfo.defId) : undefined;
      if (!tugInfo || !bargeInfo || !tugDef || !bargeDef) continue;

      activeIds.add(hawser.tugId);
      let entry = this.hawserLines.get(hawser.tugId);
      if (!entry) {
        const pos = new Float32Array((HAWSER_SEGS + 1) * 3);
        const hGeo = new THREE.BufferGeometry();
        hGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const mat = new THREE.LineBasicMaterial({ color: '#c8d0d8' });
        const line = new THREE.Line(hGeo, mat);
        line.frustumCulled = false;
        this.scene.add(line);
        entry = { line, mat, pos };
        this.hawserLines.set(hawser.tugId, entry);
      }

      const tugY = tugDef.dimensions.depth - tugInfo.draft + 1.15;
      const bargeY = bargeDef.dimensions.depth - bargeInfo.draft + 2.45;
      const a = tugInfo.group.localToWorld(this.tmpA.set(0, tugY, -TUG_BITT_FRAC * tugInfo.length));
      const b = bargeInfo.group.localToWorld(this.tmpB.set(0, bargeY, -BARGE_BOW_FRAC * bargeInfo.length));

      const wireLen = hawser.hawserLengthM ?? 90;
      const dist = a.distanceTo(b);
      const slack = Math.max(wireLen - dist, 0);
      const sag = Math.sqrt(Math.max(0.375 * wireLen * slack, 0));

      const waterFloor = Math.min(tugInfo.group.position.y, bargeInfo.group.position.y) + 0.12;
      for (let i = 0; i <= HAWSER_SEGS; i++) {
        const s = i / HAWSER_SEGS;
        const px = THREE.MathUtils.lerp(a.x, b.x, s);
        const pz = THREE.MathUtils.lerp(a.z, b.z, s);
        const py = Math.max(THREE.MathUtils.lerp(a.y, b.y, s) - 4 * sag * s * (1 - s), waterFloor);
        entry.pos[i * 3] = px;
        entry.pos[i * 3 + 1] = py;
        entry.pos[i * 3 + 2] = pz;
      }

      const attr = entry.line.geometry.getAttribute('position') as THREE.BufferAttribute;
      attr.needsUpdate = true;
      entry.mat.color.set(hawser.loadRatio >= 0.9 ? '#ff5b52' : hawser.loadRatio >= 0.7 ? '#ffd257' : '#d0d7df');
      entry.line.visible = true;
    }

    for (const [id, entry] of this.hawserLines) {
      if (!activeIds.has(id)) {
        this.scene.remove(entry.line);
        entry.line.geometry.dispose();
        entry.mat.dispose();
        this.hawserLines.delete(id);
      }
    }
  }

  private disposePilothouse(): void {
    if (!this.pilothouse) return;
    this.pilothouse.group.parent?.remove(this.pilothouse.group);
    this.pilothouse.dispose();
    this.pilothouse = null;
    this.bridgeCabinLight.intensity = 0;
  }

  getPilothouse(): PilothouseInterior | null {
    return this.pilothouse;
  }

  updatePilothouse(
    playerDefId: string | undefined,
    cameraMode: CameraMode,
    wingHalfSpanM: number,
    opts?: PilothouseInteriorOptions,
    controlState?: PilothouseControlVisualState,
    realDt = 1 / 60,
    displayInput?: PilothouseDisplayInput,
  ): void {
    if (!playerDefId || cameraMode !== 'bridge') {
      this.pilothouse?.update(false, this.currentNightFactor);
      this.bridgeCabinLight.intensity = 0;
      return;
    }
    if (getPilothouseSpec(playerDefId).skipInteriorMesh) {
      this.disposePilothouse();
      return;
    }
    const playerInfo = this.vessels.get('player');
    if (!playerInfo) {
      this.bridgeCabinLight.intensity = 0;
      return;
    }
    const wantShafts = Math.max(1, opts?.shaftCount ?? 1);
    const wantThruster = opts?.hasBowThruster ?? true;
    const wantSearchlight = opts?.hasSearchlight ?? true;
    if (
      !this.pilothouse ||
      this.pilothouse.defId !== playerDefId ||
      Math.abs(this.pilothouse.wingHalfSpanM - wingHalfSpanM) > 0.25 ||
      this.pilothouse.shaftCount !== wantShafts ||
      this.pilothouse.hasBowThruster !== wantThruster ||
      this.pilothouse.hasSearchlight !== wantSearchlight
    ) {
      this.disposePilothouse();
      const next = new PilothouseInterior(playerDefId, wingHalfSpanM, {
        shaftCount: wantShafts,
        hasBowThruster: wantThruster,
        hasSearchlight: wantSearchlight,
      });
      next.group.position.set(
        playerInfo.bridgeEye.x,
        playerInfo.bridgeEye.y,
        playerInfo.bridgeEye.z - next.spec.eyeForwardClearanceM,
      );
      const mountParent = playerInfo.bridgeEye.z < 0 ? playerInfo.foreGroup : playerInfo.aftGroup;
      mountParent.add(next.group);
      this.pilothouse = next;
    }
    const lighting = this.pilothouse.update(true, this.currentNightFactor);
    if (controlState) {
      this.pilothouse.updateControls(controlState, realDt);
    }
    if (displayInput) {
      this.pilothouse.updateDisplaysAndWeather(displayInput);
    }
    this.pilothouse.group.updateMatrixWorld(true);
    this.tmpLampWorld.copy(this.pilothouse.anchors.chartLampPos).applyMatrix4(this.pilothouse.group.matrixWorld);
    this.bridgeCabinLight.position.copy(this.tmpLampWorld);
    this.bridgeCabinLight.color.setHex(lighting.lampHex);
    this.bridgeCabinLight.intensity = lighting.chartLampIntensity;
  }

  vesselObject(id: string): VesselMeshInfo | undefined {
    return this.vessels.get(id);
  }
}
