// Builds a 3D shoreline & lakebed mesh from quantized bathymetry tiles.

import * as THREE from 'three';
import type { DepthField, GridBounds } from '../../sim/bathymetry/DepthField';
import type { Geo } from '../../sim/world/Geo';

export interface TerrainPoolSplit {
  axisE: number;
  axisN: number;
  upperElevM: number;
}

export function buildTerrainMesh(
  df: DepthField,
  geo: Geo,
  stride = 2,
  waterLevelM = 0,
  bounds?: GridBounds,
  poolSplit?: TerrainPoolSplit,
): THREE.Mesh {
  const m = df.manifest;
  const b = bounds ?? { r0: 0, r1: m.rows - 1, c0: 0, c1: m.cols - 1 };
  const rowsList: number[] = [];
  for (let r = b.r0; r <= b.r1; r += stride) rowsList.push(r);
  if (rowsList[rowsList.length - 1] !== b.r1) rowsList.push(b.r1);

  const colsList: number[] = [];
  for (let c = b.c0; c <= b.c1; c += stride) colsList.push(c);
  if (colsList[colsList.length - 1] !== b.c1) colsList.push(b.c1);

  const nr = rowsList.length;
  const nc = colsList.length;
  const positions = new Float32Array(nr * nc * 3);
  const colors = new Float32Array(nr * nc * 3);

  const colBed = new THREE.Color('#1c2d2b');
  const colSand = new THREE.Color('#b9ae82');
  const colMarsh = new THREE.Color('#7e8c5c');
  const colGrass = new THREE.Color('#557248');
  const colUpland = new THREE.Color('#3f5939');
  const tmpCol = new THREE.Color();

  for (let ir = 0; ir < nr; ir++) {
    const r = rowsList[ir]!;
    const lat = m.ulLat - r * m.dLat;
    for (let ic = 0; ic < nc; ic++) {
      const c = colsList[ic]!;
      const lon = m.ulLon + c * m.dLon;
      const [east, north] = geo.toLocal({ lat, lon });
      const elev = df.sampleGrid(r, c) ?? -10.0;
      const relElev = elev - waterLevelM;

      // Keep dry land/marshes (relElev >= 0) cleanly above y=0 water, and lakebed cleanly below.
      let y = relElev >= 0 ? relElev + 0.35 : Math.min(relElev - 0.35, -0.6);

      if (poolSplit) {
        const s = east * poolSplit.axisE + north * poolSplit.axisN;
        const t = east * poolSplit.axisN - north * poolSplit.axisE;
        const u = Math.max(0, Math.min(1, (25 - s) / 50));
        y += poolSplit.upperElevM * u * u * (3 - 2 * u);
        if (
          (s >= -192 && s <= 192 && t >= -19 && t <= 71) ||
          (s >= -450 && s <= 450 && t >= -236 && t <= -124)
        ) {
          y = -15.0;
        } else if (s >= -575 && s <= 555 && t >= 74 && t <= 305) {
          y = Math.min(y, s < 175 ? 8.05 : 2.65);
        } else if (s >= -300 && s <= 300 && t >= -120 && t <= -23) {
          y = Math.min(y, s < 150 ? 8.05 : 2.65);
        } else if (s >= -325 && s <= 295 && t >= -372 && t <= -240) {
          y = Math.min(y, 3.4);
        } else if (s >= -615 && s <= 515 && t >= -635 && t <= -472) {
          y = Math.min(y, s < 50 ? 8.05 : 3.15);
        }
      }

      const idx = ir * nc + ic;
      positions[idx * 3] = east;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = -north;

      if (relElev < 0) {
        tmpCol.copy(colBed);
      } else if (relElev < 0.7) {
        tmpCol.copy(colSand).lerp(colMarsh, relElev / 0.7);
      } else {
        tmpCol.copy(colGrass).lerp(colUpland, Math.min((relElev - 0.7) / 10, 1));
      }
      colors[idx * 3] = tmpCol.r;
      colors[idx * 3 + 1] = tmpCol.g;
      colors[idx * 3 + 2] = tmpCol.b;
    }
  }

  const indices = new Uint32Array((nr - 1) * (nc - 1) * 6);
  let k = 0;
  for (let ir = 0; ir < nr - 1; ir++) {
    for (let ic = 0; ic < nc - 1; ic++) {
      const a = ir * nc + ic;
      const b = a + 1;
      const c = a + nc;
      const d = c + 1;
      // CCW winding from +Y: (a, c, b) and (b, c, d).
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}
