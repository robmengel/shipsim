// Extrudes crisp OpenStreetMap vector islands and concrete riverbank seawalls on top of bathymetry.

import * as THREE from 'three';
import type { Geo } from '../../sim/world/Geo';

export interface ShorelineData {
  lake: string;
  bounds: { north: number; south: number; west: number; east: number };
  waterOuter: [number, number][][];
  islands: [number, number][][];
}

function signedArea(pts: readonly [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    a += pts[i]![0] * pts[i + 1]![1] - pts[i + 1]![0] * pts[i]![1];
  }
  return 0.5 * a;
}

export function buildShorelineGroup(data: ShorelineData, geo: Geo): THREE.Group {
  const group = new THREE.Group();
  const grassMat = new THREE.MeshStandardMaterial({ color: '#4c6d41', roughness: 0.92 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#8e9490', roughness: 0.85 });
  const bankTopMat = new THREE.MeshStandardMaterial({ color: '#536d48', roughness: 0.92 });

  // 1. Extrude OSM islands (Belle Isle, Peche Island, etc.) with crisp seawall sides & park tops.
  for (const ring of data.islands) {
    if (ring.length < 4) continue;
    const pts = ring.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    const shape = new THREE.Shape();
    shape.moveTo(pts[0]![0], pts[0]![1]);
    for (let i = 1; i < pts.length; i++) {
      shape.lineTo(pts[i]![0], pts[i]![1]);
    }
    shape.closePath();

    const extrude = new THREE.ExtrudeGeometry(shape, { depth: 5.2, bevelEnabled: false });
    const mesh = new THREE.Mesh(extrude, [grassMat, wallMat]);
    // Rotate Shape (x=east, y=north, z=extrude) -> Three.js (x=east, y=up, z=-north)
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = -1.2;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 2. Build crisp vertical concrete seawall + 75m land apron along Detroit & Windsor riverbanks.
  const wallPos: number[] = [];
  const wallIdx: number[] = [];
  const apronPos: number[] = [];
  const apronIdx: number[] = [];
  const b = data.bounds;
  // Stop just west of the OSM multipolygon's artificial closing line across the river mouth (-82.942..-82.940)
  const maxLon = Math.min(b.east, -82.944);
  const yBot = -1.4;
  const yTop = 1.65;
  const apronW = 75;

  for (const ring of data.waterOuter) {
    if (ring.length < 4) continue;
    const localPts = ring.map(([lat, lon]) => geo.toLocal({ lat, lon }));
    // If CCW (area > 0), water is on the left; outward land normal is right = (dy, -dx).
    const ccw = signedArea(localPts) > 0;
    const nSign = ccw ? 1 : -1;

    for (let i = 0; i < ring.length - 1; i++) {
      const [lat0, lon0] = ring[i]!;
      const [lat1, lon1] = ring[i + 1]!;
      if (
        (lat0 < b.south && lat1 < b.south) ||
        (lat0 > b.north && lat1 > b.north) ||
        (lon0 < b.west && lon1 < b.west) ||
        (lon0 > maxLon && lon1 > maxLon)
      ) {
        continue;
      }

      const [e0, n0] = localPts[i]!;
      const [e1, n1] = localPts[i + 1]!;
      const de = e1 - e0;
      const dn = n1 - n0;
      const len = Math.hypot(de, dn);
      if (len < 0.5) continue;

      // Outward unit normal into dry land
      const ne = (dn / len) * nSign;
      const nn = (-de / len) * nSign;

      // Seawall quad (facing water)
      const wb = wallPos.length / 3;
      wallPos.push(e0, yBot, -n0, e1, yBot, -n1, e1, yTop, -n1, e0, yTop, -n0);
      wallIdx.push(wb, wb + 1, wb + 2, wb, wb + 2, wb + 3);

      // Bank apron quad extending outward onto dry land
      const ab = apronPos.length / 3;
      apronPos.push(
        e0,
        yTop,
        -n0,
        e1,
        yTop,
        -n1,
        e1 + ne * apronW,
        yTop,
        -(n1 + nn * apronW),
        e0 + ne * apronW,
        yTop,
        -(n0 + nn * apronW),
      );
      apronIdx.push(ab, ab + 1, ab + 2, ab, ab + 2, ab + 3);
    }
  }

  if (wallPos.length > 0) {
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wGeo.setIndex(wallIdx);
    wGeo.computeVertexNormals();
    const wMesh = new THREE.Mesh(wGeo, wallMat);
    wMesh.material.side = THREE.DoubleSide;
    group.add(wMesh);
  }

  if (apronPos.length > 0) {
    const aGeo = new THREE.BufferGeometry();
    aGeo.setAttribute('position', new THREE.Float32BufferAttribute(apronPos, 3));
    aGeo.setIndex(apronIdx);
    aGeo.computeVertexNormals();
    const aMesh = new THREE.Mesh(aGeo, bankTopMat);
    aMesh.material.side = THREE.DoubleSide;
    aMesh.receiveShadow = true;
    group.add(aMesh);
  }

  return group;
}
