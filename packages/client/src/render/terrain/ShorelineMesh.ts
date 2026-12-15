// Builds merged 3D NOAA ENC / OSM shoreline islands, coastal aprons, concrete breakwaters/piers, and seawalls.

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { applyOrganicGrain, type TerrainPoolSplit } from './Terrain';

export interface ShorelinePolygon {
  outer: [number, number][];
  holes?: [number, number][][];
}

export type EncMarkerKind = 'buoy' | 'beacon';
export type EncMarkerColor = 'red' | 'green' | 'white' | 'yellow';

export interface EncNavMarker {
  lat: number;
  lon: number;
  kind: EncMarkerKind;
  color: EncMarkerColor;
  lit?: boolean;
  lightColor?: EncMarkerColor;
  shape?: 'can' | 'nun' | 'spar' | 'tower' | 'pole';
  rhythm?: string;
  period?: number;
}

export interface ShorelineData {
  lake: string;
  bounds: { north: number; south: number; west: number; east: number };
  islands?: ShorelinePolygon[];
  coastalAprons?: ShorelinePolygon[];
  structures?: ShorelinePolygon[];
  mainlandWalls?: [number, number][][];
  waterMask?: ShorelinePolygon[];
  markers?: EncNavMarker[];
}

export const DECK_TOP_M = 2.55; // Clears ENC LNDARE >= 1.80 m (+0.28 m datum / 2.48 m at -0.4 m Low Water).
const STRUCT_TOP_M = 2.6; // Concrete piers/breakwaters sit 5 cm above green deck to prevent z-fighting.
const WALL_BOT_M = -2.0;

function stripClosingPoint(ring: readonly [number, number][], geo: Geo): THREE.Vector2[] {
  const pts = ring.map(([lat, lon]) => {
    const [east, north] = geo.toLocal({ lat, lon });
    return new THREE.Vector2(east, north);
  });
  if (pts.length >= 2) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-3) {
      pts.pop();
    }
  }
  return pts;
}

function poolLiftY(east: number, north: number, poolSplit?: TerrainPoolSplit): number {
  if (!poolSplit) return 0;
  if (poolSplit.evalSurfaceY) return poolSplit.evalSurfaceY(east, north);
  const s = east * (poolSplit.axisE ?? 1) + north * (poolSplit.axisN ?? 0);
  const u = Math.max(0, Math.min(1, (25 - s) / 50));
  return (poolSplit.upperElevM ?? 0) * u * u * (3 - 2 * u);
}

function appendPolygonDeck(
  poly: ShorelinePolygon,
  geo: Geo,
  topY: number,
  pos: number[],
  idx: number[],
  poolSplit?: TerrainPoolSplit,
): void {
  const contour = stripClosingPoint(poly.outer, geo);
  if (contour.length < 3) return;
  const holes = (poly.holes ?? [])
    .map((h) => stripClosingPoint(h, geo))
    .filter((h) => h.length >= 3);
  const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  if (faces.length === 0) return;

  const allPts = contour.concat(...holes);
  const base = pos.length / 3;
  for (const p of allPts) {
    pos.push(p.x, topY + poolLiftY(p.x, p.y, poolSplit), -p.y);
  }
  for (const tri of faces) {
    const i0 = tri[0]!;
    const i1 = tri[1]!;
    const i2 = tri[2]!;
    const p0 = allPts[i0]!;
    const p1 = allPts[i1]!;
    const p2 = allPts[i2]!;
    // In world coords (x=east, y=up, z=-north), positive 2D cross product gives +Y upward normal.
    const crossY = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (crossY >= 0) {
      idx.push(base + i0, base + i1, base + i2);
    } else {
      idx.push(base + i0, base + i2, base + i1);
    }
  }
}

function appendWallPolyline(
  ring: readonly [number, number][],
  geo: Geo,
  topY: number,
  wallPos: number[],
  wallIdx: number[],
  poolSplit?: TerrainPoolSplit,
): void {
  if (ring.length < 2) return;
  const localPts = ring.map(([lat, lon]) => geo.toLocal({ lat, lon }));
  for (let i = 0; i < localPts.length - 1; i++) {
    const [e0, n0] = localPts[i]!;
    const [e1, n1] = localPts[i + 1]!;
    if (Math.hypot(e1 - e0, n1 - n0) < 0.5) continue;
    const l0 = poolLiftY(e0, n0, poolSplit);
    const l1 = poolLiftY(e1, n1, poolSplit);
    const wb = wallPos.length / 3;
    wallPos.push(
      e0,
      WALL_BOT_M + l0,
      -n0,
      e1,
      WALL_BOT_M + l1,
      -n1,
      e1,
      topY + l1,
      -n1,
      e0,
      topY + l0,
      -n0,
    );
    wallIdx.push(wb, wb + 1, wb + 2, wb, wb + 2, wb + 3);
  }
}

export function buildShorelineGroup(data: ShorelineData, geo: Geo, poolSplit?: TerrainPoolSplit): THREE.Group {
  const group = new THREE.Group();
  const deckPos: number[] = [];
  const deckIdx: number[] = [];
  const structPos: number[] = [];
  const structIdx: number[] = [];
  const wallPos: number[] = [];
  const wallIdx: number[] = [];

  for (const island of data.islands ?? []) {
    appendPolygonDeck(island, geo, DECK_TOP_M, deckPos, deckIdx, poolSplit);
    appendWallPolyline(island.outer, geo, DECK_TOP_M, wallPos, wallIdx, poolSplit);
    for (const hole of island.holes ?? []) {
      appendWallPolyline(hole, geo, DECK_TOP_M, wallPos, wallIdx, poolSplit);
    }
  }

  for (const apron of data.coastalAprons ?? []) {
    appendPolygonDeck(apron, geo, DECK_TOP_M, deckPos, deckIdx, poolSplit);
  }

  for (const structure of data.structures ?? []) {
    appendPolygonDeck(structure, geo, STRUCT_TOP_M, structPos, structIdx, poolSplit);
    appendWallPolyline(structure.outer, geo, STRUCT_TOP_M, wallPos, wallIdx, poolSplit);
    for (const hole of structure.holes ?? []) {
      appendWallPolyline(hole, geo, STRUCT_TOP_M, wallPos, wallIdx, poolSplit);
    }
  }

  for (const wall of data.mainlandWalls ?? []) {
    appendWallPolyline(wall, geo, DECK_TOP_M, wallPos, wallIdx, poolSplit);
  }

  if (deckPos.length > 0 && deckIdx.length > 0) {
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    const dMat = applyOrganicGrain(new THREE.MeshStandardMaterial({ color: '#536d48', roughness: 0.92 }), 0.09);
    const dMesh = new THREE.Mesh(dGeo, dMat);
    dMesh.receiveShadow = true;
    group.add(dMesh);
  }

  if (structPos.length > 0 && structIdx.length > 0) {
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(structPos, 3));
    sGeo.setIndex(structIdx);
    sGeo.computeVertexNormals();
    const sMat = applyOrganicGrain(new THREE.MeshStandardMaterial({ color: '#959b97', roughness: 0.85 }), 0.08);
    const sMesh = new THREE.Mesh(sGeo, sMat);
    sMesh.receiveShadow = true;
    group.add(sMesh);
  }

  if (wallPos.length > 0 && wallIdx.length > 0) {
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wGeo.setIndex(wallIdx);
    wGeo.computeVertexNormals();
    const wMat = new THREE.MeshStandardMaterial({
      color: '#8e9490',
      roughness: 0.85,
      side: THREE.DoubleSide,
    });
    group.add(new THREE.Mesh(wGeo, wMat));
  }

  return group;
}
