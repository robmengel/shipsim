import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BUILDING_CHUNK_MAGIC,
  BUILDING_FLAG_PITCHED_ROOF,
  BUILDING_FLAG_ROOF_MECH,
  BUILDING_FLAG_SILO_TANK,
  buildBuildingChunkMesh,
  createBuildingMaterial,
  parseBuildingChunk,
  type ParsedBuildingChunk,
} from '../../packages/client/src/render/landmarks/ShorelineBuildings';
import type { ParsedRoadChunk } from '../../packages/client/src/render/landmarks/ShorelineRoads';
import {
  buildSurfaceChunkMesh,
  createSurfaceMaterial,
  createTreeMaterial,
  type ParsedSurfaceChunk,
} from '../../packages/client/src/render/landmarks/ShorelineSurfaces';
import {
  sampleGrassBiomeCpu,
  sampleGrassTuftColorCpu,
  type GrassTuftMode,
} from '../../packages/client/src/render/terrain/GrassBiome';
import {
  buildShorelineClip,
  buildShorelineDeckMask,
  buildShorelineStructureMask,
} from '../../packages/client/src/render/terrain/ShorelineClip';
import {
  buildGrassTuftGeometry,
  createGrassTuftMaterial,
  ShorelineGrass,
  type ParsedChunkSource,
} from '../../packages/client/src/render/terrain/ShorelineGrass';
import {
  buildShorelineGroup,
  createPierConcreteMaterial,
  createSeawallMaterial,
  DECK_TOP_M,
  type ShorelineData,
} from '../../packages/client/src/render/terrain/ShorelineMesh';
import { applyOrganicGrain, buildTerrainMeshWithDraper } from '../../packages/client/src/render/terrain/Terrain';
import { DepthField, type BathymetryManifest } from '@shipsim/sim-core/sim/bathymetry/DepthField';
import { Geo, LAKE_ORIGINS, type LakeId } from '@shipsim/sim-core/sim/world/Geo';
import { DEFAULT_BERTHS } from '@shipsim/sim-core/sim/world/Ports';

function compileMockStandard(mat: THREE.MeshStandardMaterial): { vertexShader: string; fragmentShader: string } {
  const shader: THREE.WebGLProgramParametersWithUniforms = {
    shaderID: 'standard',
    shaderName: 'MeshStandardMaterial',
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
    defines: {},
  } as THREE.WebGLProgramParametersWithUniforms;
  mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return { vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader };
}

function encodeSyntheticBuildings(
  centerLat: number,
  centerLon: number,
  buildings: Array<{ baseY: number; height: number; style: number; verts: [number, number][] }>,
): ArrayBuffer {
  let byteLen = 16;
  for (const b of buildings) byteLen += 6 + b.verts.length * 4;
  const ab = new ArrayBuffer(byteLen);
  const view = new DataView(ab);
  view.setUint32(0, BUILDING_CHUNK_MAGIC, true);
  view.setUint32(4, buildings.length, true);
  view.setFloat32(8, centerLat, true);
  view.setFloat32(12, centerLon, true);
  let off = 16;
  for (const b of buildings) {
    view.setInt16(off, Math.round(b.baseY * 10), true);
    view.setUint16(off + 2, Math.round(b.height * 10), true);
    view.setUint8(off + 4, b.style);
    view.setUint8(off + 5, b.verts.length);
    off += 6;
    for (const [e, n] of b.verts) {
      view.setInt16(off, Math.round(e * 10), true);
      view.setInt16(off + 2, Math.round(n * 10), true);
      off += 4;
    }
  }
  return ab;
}

function staticSource<T>(key: string, east: number, north: number, parsed: T): ParsedChunkSource<T> {
  return {
    getLoadedRevision: () => 1,
    getLoadedParsedChunks: () => [{ key, east, north, parsed }],
  };
}

describe('Shoreline realism, waving 3D grass, mixed trees, and building roof textures', () => {
  it('injects every custom GLSL hook cleanly into Three.js MeshStandardMaterial shaders', () => {
    const terrainMat = applyOrganicGrain(new THREE.MeshStandardMaterial({ vertexColors: true }), 0.1);
    const tCompiled = compileMockStandard(terrainMat);
    expect(tCompiled.vertexShader).toContain('vViewEast');
    expect(tCompiled.vertexShader).toContain('vViewSouth');
    expect(tCompiled.fragmentShader).toContain('gbEvaluateGrass');
    expect(tCompiled.fragmentShader).toContain('gbBotanicalSheen');
    expect(tCompiled.fragmentShader).toContain('tgSlopeXZ');
    terrainMat.dispose();

    const pierMat = createPierConcreteMaterial();
    const pCompiled = compileMockStandard(pierMat);
    expect(pCompiled.fragmentShader).toContain('pJoint');
    expect(pCompiled.fragmentShader).toContain('pSlope');
    pierMat.dispose();

    const wallMat = createSeawallMaterial();
    const wCompiled = compileMockStandard(wallMat);
    expect(wCompiled.vertexShader).toContain('vHeightAboveWater');
    expect(wCompiled.vertexShader).toContain('aSeawallUV');
    expect(wCompiled.vertexShader).toContain('aSeawallKind');
    expect(wCompiled.fragmentShader).toContain('isSheetPile');
    expect(wCompiled.fragmentShader).toContain('algaeCol');
    wallMat.dispose();

    const surfMat = createSurfaceMaterial();
    const sCompiled = compileMockStandard(surfMat);
    expect(sCompiled.vertexShader).toContain('vViewEast');
    expect(sCompiled.fragmentShader).toContain('gbEvaluateGrass');
    expect(sCompiled.fragmentShader).toContain('marshMacro');
    expect(sCompiled.fragmentShader).toContain('ssSlopeXZ');
    surfMat.dispose();

    const treeMat = createTreeMaterial();
    const trCompiled = compileMockStandard(treeMat);
    expect(trCompiled.vertexShader).toContain('vTreePos');
    expect(trCompiled.fragmentShader).toContain('leafN');
    treeMat.dispose();

    const grassMat = createGrassTuftMaterial();
    const gCompiled = compileMockStandard(grassMat);
    expect(gCompiled.vertexShader).toContain('aBladeTip');
    expect(gCompiled.vertexShader).toContain('uGrassTime');
    expect(gCompiled.vertexShader).toContain('gsGust');
    grassMat.dispose();

    const bldMat = createBuildingMaterial();
    const bCompiled = compileMockStandard(bldMat);
    expect(bCompiled.vertexShader).toContain('vRoofNormY');
    expect(bCompiled.fragmentShader).toContain('vWallStyle.x < -0.5');
    expect(bCompiled.fragmentShader).toContain('rCls < 1.5');
    expect(bCompiled.fragmentShader).toContain('rCls < 5.5');
    expect(bCompiled.fragmentShader).toContain('sbRoughTarget');
    expect(bCompiled.fragmentShader).toContain('sbMetalTarget');
    bldMat.dispose();
  });

  it('produces deterministic, precision-safe chromatic variation in GrassBiome CPU helpers', () => {
    const coords: Array<[number, number]> = [
      [0, 0],
      [180, -140],
      [-32_000, 31_500],
      [32_000, -30_250],
    ];
    for (const [e, n] of coords) {
      const a = sampleGrassBiomeCpu(e, n);
      const b = sampleGrassBiomeCpu(e, n);
      expect(a).toEqual(b);
      expect(Number.isFinite(a.macro)).toBe(true);
      expect(Number.isFinite(a.clump)).toBe(true);
      expect(Number.isFinite(a.dryness)).toBe(true);
      expect(a.macro).toBeGreaterThanOrEqual(0);
      expect(a.macro).toBeLessThanOrEqual(1);
    }

    const modes: readonly GrassTuftMode[] = ['meadow', 'lawn', 'wetland', 'forest', 'dune', 'weed'];
    const rgRatios = new Set<string>();
    for (const mode of modes) {
      const rgb = sampleGrassTuftColorCpu(120, 80, mode, 0.61);
      for (const ch of rgb) {
        expect(Number.isFinite(ch)).toBe(true);
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
      rgRatios.add((rgb[0] / Math.max(rgb[1], 1e-4)).toFixed(2));
    }
    expect(rgRatios.size).toBeGreaterThanOrEqual(3);

    const meadowColors = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const rgb = sampleGrassTuftColorCpu(i * 47, i * 29, 'meadow', 0.42);
      meadowColors.add((rgb[0] / Math.max(rgb[1], 1e-4)).toFixed(2));
    }
    expect(meadowColors.size).toBeGreaterThanOrEqual(3);
  });

  it('builds seawall UV/kind attributes and accurate structure masks in ShorelineMesh', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const data: ShorelineData = {
      lake: 'stclair',
      bounds: { north: 42.46, south: 42.44, west: -83.01, east: -82.99 },
      islands: [
        {
          outer: [
            [42.4502, -83.0005],
            [42.4502, -82.9995],
            [42.4508, -82.9995],
            [42.4508, -83.0005],
          ],
        },
      ],
      structures: [
        {
          outer: [
            [42.4492, -83.0005],
            [42.4492, -82.9995],
            [42.4498, -82.9995],
            [42.4498, -83.0005],
          ],
        },
      ],
    };

    const group = buildShorelineGroup(data, geo);
    let wallMesh: THREE.Mesh | null = null;
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && m.geometry.getAttribute('aSeawallUV')) wallMesh = m;
    });
    expect(wallMesh).not.toBeNull();
    const pos = wallMesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
    const uv = wallMesh!.geometry.getAttribute('aSeawallUV') as THREE.BufferAttribute;
    const kind = wallMesh!.geometry.getAttribute('aSeawallKind') as THREE.BufferAttribute;
    expect(uv.count).toBe(pos.count);
    expect(kind.count).toBe(pos.count);

    let sawNatural = false;
    let sawStructure = false;
    for (let i = 0; i < kind.count; i++) {
      expect(Number.isFinite(uv.getX(i))).toBe(true);
      expect(Number.isFinite(uv.getY(i))).toBe(true);
      if (kind.getX(i) < 0.5) sawNatural = true;
      else sawStructure = true;
    }
    expect(sawNatural).toBe(true);
    expect(sawStructure).toBe(true);

    const structMask = buildShorelineStructureMask(data, geo)!;
    const [piE, piN] = geo.toLocal({ lat: 42.4495, lon: -83.0 });
    const [isE, isN] = geo.toLocal({ lat: 42.4505, lon: -83.0 });
    const [waE, waN] = geo.toLocal({ lat: 42.448, lon: -83.0 });
    expect(structMask.isInside(piE, piN)).toBe(true);
    expect(structMask.isInside(isE, isN)).toBe(false);
    expect(structMask.isInside(waE, waN)).toBe(false);

    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) {
        if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
        else m.material.dispose();
      }
    });
  });

  it('places 3D waving grass tufts on grass/park/wetland/apron while excluding water, piers, roads, parking, cliffs, and buildings', () => {
    const geom = buildGrassTuftGeometry();
    expect(geom.getAttribute('position').count).toBe(25);
    expect(geom.index!.count).toBe(45);
    expect(geom.getAttribute('aBladeTip').count).toBe(25);
    geom.dispose();

    const geo = new Geo(LAKE_ORIGINS.stclair);
    const dDeg = 0.0004; // ~44 m N-S, ~33 m E-W
    const rows = 14;
    const cols = 14;
    const ulLat = geo.origin.lat + (rows * 0.5) * dDeg;
    const ulLon = geo.origin.lon - (cols * 0.5) * dDeg;
    const manifest: BathymetryManifest = {
      lake: 'synthetic',
      datum: 'IGLD85',
      ulLat,
      ulLon,
      dLat: dDeg,
      dLon: dDeg,
      rows,
      cols,
      tileSize: 16,
      tileRows: 1,
      tileCols: 1,
      elevationScale: 0.1,
      nodata: -32768,
      minElevation: -5,
      maxElevation: 40,
    };
    const df = new DepthField(manifest);
    const tile = new Int16Array(rows * cols);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let elev = 3.0;
        if (r >= 10) elev = -3.0; // South water strip
        else if (r <= 2 && c >= 9) elev = 38.0; // NE sheer cliff
        tile[r * cols + c] = Math.round(elev / 0.1);
      }
    }
    df.setTile(0, 0, tile);

    const pt = (e: number, n: number): [number, number] => {
      const ll = geo.toLatLon(e, n);
      return [ll.lat, ll.lon];
    };
    const rectPoly = (e0: number, e1: number, n0: number, n1: number) => ({
      outer: [pt(e0, n0), pt(e1, n0), pt(e1, n1), pt(e0, n1)],
    });

    const shoreData: ShorelineData = {
      lake: 'synthetic',
      bounds: { north: ulLat, south: ulLat - rows * dDeg, west: ulLon, east: ulLon + cols * dDeg },
      coastalAprons: [rectPoly(-120, -60, -100, -40)],
      structures: [rectPoly(60, 120, -100, -40)],
      waterMask: [rectPoly(-300, 300, -350, -135)],
    };

    const clip = buildShorelineClip(shoreData, geo);
    const deckMask = buildShorelineDeckMask(shoreData, geo);
    const structMask = buildShorelineStructureMask(shoreData, geo);
    const { mesh: tMesh, draper } = buildTerrainMeshWithDraper(df, geo, 1, 0, undefined, undefined, clip, deckMask);

    const surfChunk: ParsedSurfaceChunk = {
      count: 3,
      centerLat: geo.origin.lat,
      centerLon: geo.origin.lon,
      polygons: [
        // Parking lot (class 12): excluded
        {
          surfaceClass: 12,
          outer: [[-45, 20, 3], [5, 20, 3], [5, 70, 3], [-45, 70, 3]],
          holes: [],
        },
        // Park (class 7): allowed
        {
          surfaceClass: 7,
          outer: [[-130, 10, 3], [-55, 10, 3], [-55, 80, 3], [-130, 80, 3]],
          holes: [],
        },
        // Wetland (class 6): allowed
        {
          surfaceClass: 6,
          outer: [[20, 10, 3], [75, 10, 3], [75, 65, 3], [20, 65, 3]],
          holes: [],
        },
      ],
    };

    const roadChunk: ParsedRoadChunk = {
      count: 1,
      centerLat: geo.origin.lat,
      centerLon: geo.origin.lon,
      roads: [{ tier: 0, verts: [[-140, -15, 3], [140, -15, 3]] }],
    };

    const buildingChunk: ParsedBuildingChunk = {
      count: 1,
      centerLat: geo.origin.lat,
      centerLon: geo.origin.lon,
      buildings: [
        {
          baseY: 3,
          height: 10,
          style: 0,
          verts: [[-110, 100], [-60, 100], [-60, 140], [-110, 140]],
        },
      ],
    };

    const grass = new ShorelineGrass(false);
    grass.setTerrain(draper, 'stclair', geo, structMask);
    const cam = new THREE.PerspectiveCamera(55, 1, 1, 40_000);
    cam.position.set(0, 40, 0);
    grass.update(
      cam,
      1.2,
      0.8,
      staticSource('s0', 0, 0, surfChunk),
      staticSource('r0', 0, 0, roadChunk),
      staticSource('c0', 0, 0, buildingChunk),
      true,
    );

    expect(grass.mesh.count).toBeGreaterThan(200);
    const mat4 = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    let inPark = 0;
    let inWetland = 0;
    let inApron = 0;

    for (let i = 0; i < grass.mesh.count; i++) {
      grass.mesh.getMatrixAt(i, mat4);
      pos.setFromMatrixPosition(mat4);
      const e = pos.x;
      const n = -pos.z;

      // Never in open water strip
      expect(clip!.isInWater(e, n)).toBe(false);
      // Never on concrete structure pier
      expect(structMask!.isInside(e, n)).toBe(false);
      // Never on tier-0 road ribbon (halfW 7.0 + 1.25 m pad around n = -15)
      if (e >= -140 && e <= 140) {
        expect(Math.abs(n + 15)).toBeGreaterThan(7.5);
      }
      // Never in parking lot [-45..5, 20..70]
      expect(e > -45 && e < 5 && n > 20 && n < 70).toBe(false);
      // Never inside building footprint [-110..-60, 100..140]
      expect(e > -110 && e < -60 && n > 100 && n < 140).toBe(false);

      if (e > -125 && e < -60 && n > 15 && n < 75) inPark++;
      if (e > 25 && e < 70 && n > 15 && n < 60) inWetland++;
      if (e > -115 && e < -65 && n > -95 && n < -45) inApron++;
    }

    expect(inPark).toBeGreaterThan(5);
    expect(inWetland).toBeGreaterThan(5);
    expect(inApron).toBeGreaterThan(5);

    grass.dispose();
    tMesh.geometry.dispose();
    (tMesh.material as THREE.Material).dispose();
  });

  it('emits roof UVs, negative roof style classes, hipped/gable pitched roofs, silo caps, and mech louvers', () => {
    const geo = new Geo(LAKE_ORIGINS.stclair);
    const mat = createBuildingMaterial();

    const rect = (cx: number, cz: number, hw: number, hd: number): [number, number][] => [
      [cx - hw, cz - hd],
      [cx + hw, cz - hd],
      [cx + hw, cz + hd],
      [cx - hw, cz + hd],
    ];

    // Pick several origins so pitched roofs span both gable (seed <= 0.55) and hipped/metal (seed > 0.55/0.68).
    const buildings: Array<{ baseY: number; height: number; style: number; verts: [number, number][] }> = [
      { baseY: 2.6, height: 18.4, style: 10, verts: rect(-100, -100, 10, 10) }, // flat commercial, no flags
      { baseY: 2.6, height: 10.0, style: 4, verts: rect(-50, -100, 14, 9) }, // industrial flat
      { baseY: 2.6, height: 28.0, style: 12 | BUILDING_FLAG_ROOF_MECH, verts: rect(0, -100, 18, 14) }, // commercial mech
      { baseY: 2.6, height: 22.0, style: 4 | BUILDING_FLAG_SILO_TANK, verts: rect(55, -100, 7, 7) }, // silo cap
    ];
    for (let i = 0; i < 16; i++) {
      buildings.push({
        baseY: 2.6,
        height: 6.5,
        style: 0 | BUILDING_FLAG_PITCHED_ROOF,
        verts: rect(i * 22.3 - 150, 20 + (i % 5) * 19.7, 7, 5),
      });
    }

    const parsed = parseBuildingChunk(encodeSyntheticBuildings(42.33, -83.04, buildings));
    const mesh = buildBuildingChunkMesh(parsed, geo, mat)!;
    expect(mesh).not.toBeNull();

    const uv = mesh.geometry.getAttribute('aWallUV') as THREE.BufferAttribute;
    const style = mesh.geometry.getAttribute('aWallStyle') as THREE.BufferAttribute;
    const seenRoofClasses = new Set<number>();
    for (let i = 0; i < style.count; i++) {
      expect(Number.isFinite(uv.getX(i))).toBe(true);
      expect(Number.isFinite(uv.getY(i))).toBe(true);
      expect(Number.isFinite(style.getX(i))).toBe(true);
      const cls = Math.round(style.getX(i));
      if (cls < 0) seenRoofClasses.add(cls);
    }

    expect(seenRoofClasses.has(-1)).toBe(true); // dimensional shingles
    expect(seenRoofClasses.has(-2)).toBe(true); // standing-seam metal
    expect(seenRoofClasses.has(-3)).toBe(true); // industrial corrugated deck
    expect(seenRoofClasses.has(-4)).toBe(true); // commercial membrane
    expect(seenRoofClasses.has(-5)).toBe(true); // silo radial cap
    expect(seenRoofClasses.has(-6)).toBe(true); // mech penthouse louvers/fan grille

    // Non-flagged flat commercial building stays strictly at baseY + height.
    const flatParsed = parseBuildingChunk(
      encodeSyntheticBuildings(42.33, -83.04, [
        { baseY: 2.6, height: 18.4, style: 10, verts: rect(0, 0, 10, 10) },
      ]),
    );
    const flatMesh = buildBuildingChunkMesh(flatParsed, geo, mat)!;
    flatMesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(flatMesh);
    expect(box.max.y).toBeCloseTo(21.0, 2);

    mesh.geometry.dispose();
    flatMesh.geometry.dispose();
    mat.dispose();
  });

  it('generates mixed broadleaf and conifer trees across forest, park, residential, and wetland surfaces', () => {
    const geo = new Geo(LAKE_ORIGINS.superior);
    const surfMat = createSurfaceMaterial();
    const treeMat = createTreeMaterial();

    const makeSquare = (x0: number, z0: number, size: number): [number, number, number][] => [
      [x0, z0, 3],
      [x0 + size, z0, 3],
      [x0 + size, z0 + size, 3],
      [x0, z0 + size, 3],
    ];

    for (const cls of [1, 6, 7, 8]) {
      const chunk: ParsedSurfaceChunk = {
        count: 1,
        centerLat: 46.78,
        centerLon: -92.1,
        polygons: [{ surfaceClass: cls, outer: makeSquare(0, 0, 160), holes: [] }],
      };
      const grp = buildSurfaceChunkMesh(chunk, geo, surfMat, treeMat)!;
      const trees = grp.getObjectByName('surface-trees') as THREE.Mesh | undefined;
      expect(trees, `trees for surface class ${cls}`).toBeDefined();
      const pos = trees!.geometry.getAttribute('position') as THREE.BufferAttribute;
      expect(pos.count).toBeGreaterThan(0);
      for (let i = 0; i < pos.array.length; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
      }
      grp.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    }

    surfMat.dispose();
    treeMat.dispose();
  });

  it('classifies recreational timber docks vs commercial concrete quays universally across all 8 Great Lakes', () => {
    const allLakes: LakeId[] = ['stclair', 'soo', 'erie', 'huron', 'michigan', 'superior', 'ontario', 'welland'];
    const recLakes = new Set<LakeId>(['stclair', 'erie', 'huron', 'michigan', 'superior', 'ontario']);

    for (const lake of allLakes) {
      const data = JSON.parse(
        readFileSync(new URL(`../../public/data/shorelines/${lake}.json`, import.meta.url), 'utf8'),
      ) as ShorelineData;
      const geo = new Geo(LAKE_ORIGINS[lake]);
      const structs = data.structures ?? [];
      const lakeBerths = DEFAULT_BERTHS.filter((b) => b.lake === lake).map((b) => geo.toLocal({ lat: b.lat, lon: b.lon }));

      let timberCount = 0;
      let concreteCount = 0;
      for (const s of structs) {
        expect(s.kind === undefined || s.kind === 'concrete' || s.kind === 'timber').toBe(true);
        if (s.kind === 'timber') {
          timberCount++;
          for (const [lat, lon] of s.outer) {
            const [e, n] = geo.toLocal({ lat, lon });
            for (const [be, bn] of lakeBerths) {
              expect(Math.hypot(e - be, n - bn), `${lake} timber dock clear of commercial berth`).toBeGreaterThan(200);
            }
          }
        } else {
          concreteCount++;
        }
      }

      if (recLakes.has(lake)) {
        expect(timberCount, `${lake} has timber docks`).toBeGreaterThan(0);
        expect(concreteCount, `${lake} has concrete quays/breakwaters`).toBeGreaterThan(0);
      } else if (lake === 'welland') {
        expect(timberCount, 'welland stays all concrete').toBe(0);
      }

      if (lake === 'stclair' || lake === 'michigan') {
        const group = buildShorelineGroup(data, geo);
        let tdMesh: THREE.Mesh | null = null;
        let tfMesh: THREE.Mesh | null = null;
        let tpMesh: THREE.Mesh | null = null;
        group.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          if (m.name === 'shoreline-timber-deck') tdMesh = m;
          else if (m.name === 'shoreline-timber-fascia') tfMesh = m;
          else if (m.name === 'shoreline-timber-pilings') tpMesh = m;
        });
        expect(tdMesh, `${lake} emits timber deck`).not.toBeNull();
        expect(tfMesh, `${lake} emits timber fascia`).not.toBeNull();
        expect(tpMesh, `${lake} emits timber pilings`).not.toBeNull();

        for (const m of [tdMesh!, tfMesh!, tpMesh!]) {
          const pos = m.geometry.getAttribute('position') as THREE.BufferAttribute;
          const norm = m.geometry.getAttribute('normal') as THREE.BufferAttribute;
          for (let i = 0; i < pos.count; i++) {
            expect(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i))).toBe(true);
            const nLen = Math.hypot(norm.getX(i), norm.getY(i), norm.getZ(i));
            expect(Number.isFinite(nLen) && nLen >= 0.95 && nLen <= 1.05).toBe(true);
          }
        }

        const tdPos = tdMesh!.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < tdPos.count; i++) {
          expect(tdPos.getY(i)).toBeLessThan(DECK_TOP_M);
        }

        const tpTris = (tpMesh!.geometry.index?.count ?? 0) / 3;
        if (lake === 'stclair') {
          expect(tpTris, 'stclair piling triangle budget').toBeLessThanOrEqual(120_000);
        }

        group.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          if (m.material) {
            if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
            else m.material.dispose();
          }
        });
      }
    }
  });
});
