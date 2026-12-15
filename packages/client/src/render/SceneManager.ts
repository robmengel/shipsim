// Builds the scene graph and maps sim snapshots onto meshes.
// Coordinate mapping: sim ENU (east, north, up) -> three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { CouplingSnapshot, HarborStateSnapshot, LockComplexSnapshot, VesselSnapshot } from '@shipsim/sim-core/shared/types';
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
import { ShorelineBuildingStreamer } from './landmarks/ShorelineBuildings';
import { ShorelineRoadStreamer } from './landmarks/ShorelineRoads';
import { ShorelineSurfaceStreamer } from './landmarks/ShorelineSurfaces';
import { ChicagoLockVisual, type LockVisual, SooLocksVisual } from './locks/LockMesh';
import { HAZE_COLOR, Sky } from './sky/Sky';
import { buildShorelineClip, buildShorelineDeckMask, type PolygonMask, type ShorelineClip } from './terrain/ShorelineClip';
import {
  buildShorelineGroup,
  DECK_TOP_M,
  type EncNavMarker,
  type ShorelineData,
} from './terrain/ShorelineMesh';
import { buildTerrainMeshWithDraper } from './terrain/Terrain';
import { buildVesselMesh, type VesselMeshInfo } from './vessels/VesselMesh';
import { Ocean } from './water/Ocean';

const HAWSER_SEGS = 24;

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly sky: Sky;
  readonly ocean: Ocean;
  private readonly vessels = new Map<string, VesselMeshInfo>();
  private readonly defs = new Map<string, VesselDefinition>();
  private readonly buoyGroup = new THREE.Group();
  private readonly shorelineSurfaces = new ShorelineSurfaceStreamer();
  private readonly shorelineBuildings = new ShorelineBuildingStreamer();
  private readonly shorelineRoads = new ShorelineRoadStreamer();
  private terrainMesh: THREE.Mesh | null = null;
  private shorelineGroup: THREE.Group | null = null;
  private shorelineClip: ShorelineClip | null = null;
  private shorelineDeckMask: PolygonMask | null = null;
  private bridgeGroup: THREE.Group | null = null;
  private buildingGroup: THREE.Group | null = null;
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

  constructor(renderer: THREE.WebGLRenderer) {
    this.sky = new Sky(this.scene, renderer);
    const fog = this.scene.fog as THREE.FogExp2;
    this.ocean = new Ocean(this.scene, this.sky.sunDir, HAZE_COLOR, fog.density);
    this.scene.add(this.buoyGroup);
    this.scene.add(this.shorelineSurfaces.group);
    this.scene.add(this.shorelineRoads.group);
    this.scene.add(this.shorelineBuildings.group);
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
    if (this.shorelineGroup) {
      this.shorelineGroup.position.y = -waterLevelM;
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
    this.shorelineClip = data ? buildShorelineClip(data, geo) : null;
    this.shorelineDeckMask = data ? buildShorelineDeckMask(data, geo) : null;
    this.encMarkers = data?.markers ?? [];
    this.encMarkersGeo = data ? geo : null;
    if (data) {
      const poolSplit =
        this.lake === 'soo'
          ? { axisE: SOO_AXIS_E, axisN: SOO_AXIS_N, upperElevM: SOO_UPPER_POOL_M }
          : undefined;
      this.shorelineGroup = buildShorelineGroup(data, geo, poolSplit);
      this.shorelineGroup.position.y = -this.waterLevelM;
      this.scene.add(this.shorelineGroup);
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
    if (this.shorelineGroup) {
      this.shorelineGroup.position.y = -waterLevelM;
    }
    this.rebuildBathymetryVisuals();
  }

  setLake(lake: LakeId): void {
    const wantLockLake: LakeId | null = lake === 'soo' || lake === 'michigan' ? lake : null;
    if (this.lake === lake && this.lockVisualLake === wantLockLake && this.bridgesBuiltForLake === lake) return;
    if (this.lake !== lake) {
      this.ocean.clearBathymetryCache();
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
      this.bridgesBuiltForLake = lake;
    }
    this.rebuildBathymetryVisuals();
  }

  private rebuildBathymetryVisuals(): void {
    if (!this.depthField || !this.geo) return;
    if (this.terrainMesh) {
      this.scene.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
    }
    const poolSplit =
      this.lake === 'soo'
        ? { axisE: SOO_AXIS_E, axisN: SOO_AXIS_N, upperElevM: SOO_UPPER_POOL_M }
        : undefined;
    const isCoarse = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false);
    const stride =
      this.lake === 'soo'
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
    );
    this.terrainMesh = mesh;
    this.scene.add(this.terrainMesh);
    this.shorelineSurfaces.setTerrainDraper(draper);
    this.shorelineRoads.setTerrainDraper(draper);
    this.ocean.setBathymetry(this.depthField, this.geo, this.waterLevelM, this.bathyBounds, this.lake);
    this.rebuildMarkers();
  }

  setWaveField(components: readonly WaveComponent[], hsM: number, seed?: number, lake?: LakeId): void {
    this.ocean.setWaveComponents(components, hsM, seed, lake ?? this.lake);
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
      const buoyLightsRed: [number, number, number][] = [];
      const buoyLightsGreen: [number, number, number][] = [];
      const buoyLightsSpecial: [number, number, number][] = [];

      const beaconsBase: [number, number, number][] = [];
      const beaconsRed: [number, number, number][] = [];
      const beaconsGreen: [number, number, number][] = [];
      const beaconsWhite: [number, number, number][] = [];
      const beaconsYellow: [number, number, number][] = [];
      const beaconLightsRed: [number, number, number][] = [];
      const beaconLightsGreen: [number, number, number][] = [];
      const beaconLightsWhite: [number, number, number][] = [];
      const beaconLightsYellow: [number, number, number][] = [];

      for (const m of this.encMarkers) {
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
          if (m.color === 'red') {
            buoysRed.push(pos);
            if (m.lit) buoyLightsRed.push(lPos);
          } else if (m.color === 'green') {
            buoysGreen.push(pos);
            if (m.lit) buoyLightsGreen.push(lPos);
          } else {
            buoysSpecial.push(pos);
            if (m.lit) buoyLightsSpecial.push(lPos);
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
          const lCol = m.lightColor ?? m.color;
          if (lCol === 'red') beaconLightsRed.push(pos);
          else if (lCol === 'green') beaconLightsGreen.push(pos);
          else if (lCol === 'yellow') beaconLightsYellow.push(pos);
          else beaconLightsWhite.push(pos);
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
      this.addInstancedMarkers(
        buoyLightsGreen,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#55ff88' }),
        0,
      );
      this.addInstancedMarkers(
        buoyLightsRed,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#ff5247' }),
        0,
      );
      this.addInstancedMarkers(
        buoyLightsSpecial,
        () => new THREE.SphereGeometry(0.5, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#ffe46b' }),
        0,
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
      this.addInstancedMarkers(
        beaconLightsGreen,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#55ff88' }),
        6.35,
      );
      this.addInstancedMarkers(
        beaconLightsRed,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#ff5247' }),
        6.35,
      );
      this.addInstancedMarkers(
        beaconLightsYellow,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#ffe46b' }),
        6.35,
      );
      this.addInstancedMarkers(
        beaconLightsWhite,
        () => new THREE.SphereGeometry(0.55, 10, 8),
        () => new THREE.MeshBasicMaterial({ color: '#fff8e2' }),
        6.35,
      );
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
      greenCoords,
      () => new THREE.SphereGeometry(0.55, 10, 8),
      () => new THREE.MeshBasicMaterial({ color: '#55ff88' }),
      4.4,
    );
    this.addInstancedMarkers(
      redCoords,
      () => new THREE.ConeGeometry(1.65, 5.0, 12),
      () => new THREE.MeshStandardMaterial({ color: '#d92b21', roughness: 0.45 }),
      2.1,
    );
    this.addInstancedMarkers(
      redCoords,
      () => new THREE.SphereGeometry(0.55, 10, 8),
      () => new THREE.MeshBasicMaterial({ color: '#ff5247' }),
      4.9,
    );
  }

  update(
    vessels: VesselSnapshot[],
    couplings: readonly CouplingSnapshot[],
    simTime: number,
    camera: THREE.Camera,
    locks?: LockComplexSnapshot,
    harbor?: HarborStateSnapshot,
  ): void {
    const activeIds = new Set(vessels.map((v) => v.id));
    for (const [id, info] of this.vessels) {
      if (!activeIds.has(id)) {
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

    this.lockVisual?.update(locks, simTime);
    this.berthVisuals?.update(harbor, this.waterLevelM, camera, vessels, simTime);
    const wakeSources = buildWakeSourcesFromSnapshots(
      vessels,
      couplings,
      this.defs,
      camera.position.x,
      -camera.position.z,
    );
    this.ocean.setWakeSources(wakeSources);
    this.shorelineSurfaces.updateCamera(camera);
    this.shorelineRoads.updateCamera(camera);
    this.shorelineBuildings.updateCamera(camera);
    this.updateHawserVisual(couplings);
    this.sky.follow(camera);
    this.ocean.update(simTime, camera);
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

  vesselObject(id: string): VesselMeshInfo | undefined {
    return this.vessels.get(id);
  }
}
