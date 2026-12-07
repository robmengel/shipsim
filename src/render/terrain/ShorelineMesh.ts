// Builds merged 3D NOAA ENC / OSM shoreline islands, coastal aprons, concrete breakwaters/piers, and seawalls.

import * as THREE from 'three';
import type { Geo } from '../../sim/world/Geo';

export interface ShorelinePolygon {
  outer: [number, number][];
  holes?: [number, number][][];
}

export interface ShorelineData {
  lake: string;
  bounds: { north: number; south: number; west: number; east: number };
  islands?: ShorelinePolygon[];
  coastalAprons?: ShorelinePolygon[];
  structures?: ShorelinePolygon[];
  mainlandWalls?: [number, number][][];
}

const DECK_TOP_M = 2.55; // Clears ENC LNDARE >= 1.80 m (+0.28 m datum / 2.48 m at -0.4 m Low Water).
const STRUCT_TOP_M = 2.6; // Concrete piers/breakwaters sit 5 cm above green deck to prevent z-fighting.
const WALL_BOT_M = -1.4;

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

function appendPolygonDeck(
  poly: ShorelinePolygon,
  geo: Geo,
  topY: number,
  pos: number[],
  idx: number[],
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
    pos.push(p.x, topY, -p.y);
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
): void {
  if (ring.length < 2) return;
  const localPts = ring.map(([lat, lon]) => geo.toLocal({ lat, lon }));
  for (let i = 0; i < localPts.length - 1; i++) {
    const [e0, n0] = localPts[i]!;
    const [e1, n1] = localPts[i + 1]!;
    if (Math.hypot(e1 - e0, n1 - n0) < 0.5) continue;
    const wb = wallPos.length / 3;
    wallPos.push(e0, WALL_BOT_M, -n0, e1, WALL_BOT_M, -n1, e1, topY, -n1, e0, topY, -n0);
    wallIdx.push(wb, wb + 1, wb + 2, wb, wb + 2, wb + 3);
  }
}

export function buildShorelineGroup(data: ShorelineData, geo: Geo): THREE.Group {
  const group = new THREE.Group();
  const deckPos: number[] = [];
  const deckIdx: number[] = [];
  const structPos: number[] = [];
  const structIdx: number[] = [];
  const wallPos: number[] = [];
  const wallIdx: number[] = [];

  for (const island of data.islands ?? []) {
    appendPolygonDeck(island, geo, DECK_TOP_M, deckPos, deckIdx);
    appendWallPolyline(island.outer, geo, DECK_TOP_M, wallPos, wallIdx);
    for (const hole of island.holes ?? []) {
      appendWallPolyline(hole, geo, DECK_TOP_M, wallPos, wallIdx);
    }
  }

  for (const apron of data.coastalAprons ?? []) {
    appendPolygonDeck(apron, geo, DECK_TOP_M, deckPos, deckIdx);
  }

  for (const structure of data.structures ?? []) {
    appendPolygonDeck(structure, geo, STRUCT_TOP_M, structPos, structIdx);
    appendWallPolyline(structure.outer, geo, STRUCT_TOP_M, wallPos, wallIdx);
    for (const hole of structure.holes ?? []) {
      appendWallPolyline(hole, geo, STRUCT_TOP_M, wallPos, wallIdx);
    }
  }

  for (const wall of data.mainlandWalls ?? []) {
    appendWallPolyline(wall, geo, DECK_TOP_M, wallPos, wallIdx);
  }

  if (deckPos.length > 0 && deckIdx.length > 0) {
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    dGeo.setIndex(deckIdx);
    dGeo.computeVertexNormals();
    const dMat = new THREE.MeshStandardMaterial({ color: '#536d48', roughness: 0.92 });
    const dMesh = new THREE.Mesh(dGeo, dMat);
    dMesh.receiveShadow = true;
    group.add(dMesh);
  }

  if (structPos.length > 0 && structIdx.length > 0) {
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(structPos, 3));
    sGeo.setIndex(structIdx);
    sGeo.computeVertexNormals();
    const sMat = new THREE.MeshStandardMaterial({ color: '#959b97', roughness: 0.85 });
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
