// Procedural Detroit riverfront landmarks anchored to NOAA/OSM coordinates in local ENU coordinates.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { LatLon } from './Bridges';

export interface BuildingLandmarkSpec {
  id: string;
  name: string;
  lakes: readonly LakeId[];
  center: LatLon;
  rotationYDeg: number;
}

export const GREAT_LAKES_BUILDINGS: readonly BuildingLandmarkSpec[] = [
  {
    id: 'detroit-rencen',
    name: 'GM Renaissance Center',
    lakes: ['stclair'],
    center: { lat: 42.32895, lon: -83.03985 },
    rotationYDeg: 19.4,
  },
  {
    id: 'detroit-cobo-hall',
    name: 'Cobo Hall (Huntington Place)',
    lakes: ['stclair'],
    center: { lat: 42.3263, lon: -83.0479 },
    rotationYDeg: 19.4,
  },
];

/** Builds flat-shaded merged BufferGeometry supporting both boxes and tapered cylinders. */
class BuildingBuf {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly idx: number[] = [];

  private pushQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ): void {
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2, ...p3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  private pushTri(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ): void {
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.idx.push(base, base + 1, base + 2);
  }

  private pushComputedQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ): void {
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0];
    const e2y = p2[1] - p0[1];
    const e2z = p2[2] - p0[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;
    this.pushQuad(p0, p1, p2, p3, nx, ny, nz);
  }

  addBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const ya = Math.min(y0, y1);
    const yb = Math.max(y0, y1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    if (xb - xa < 1e-4 || yb - ya < 1e-4 || zb - za < 1e-4) return;

    this.pushQuad([xb, ya, zb], [xb, ya, za], [xb, yb, za], [xb, yb, zb], 1, 0, 0);
    this.pushQuad([xa, ya, za], [xa, ya, zb], [xa, yb, zb], [xa, yb, za], -1, 0, 0);
    this.pushQuad([xa, yb, zb], [xb, yb, zb], [xb, yb, za], [xa, yb, za], 0, 1, 0);
    this.pushQuad([xa, ya, za], [xb, ya, za], [xb, ya, zb], [xa, ya, zb], 0, -1, 0);
    this.pushQuad([xa, ya, zb], [xb, ya, zb], [xb, yb, zb], [xa, yb, zb], 0, 0, 1);
    this.pushQuad([xb, ya, za], [xa, ya, za], [xa, yb, za], [xb, yb, za], 0, 0, -1);
  }

  addCylinder(
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    rBottom: number,
    rTop = rBottom,
    segs = 24,
  ): void {
    if (y1 - y0 < 1e-4 || (rBottom < 1e-4 && rTop < 1e-4)) return;
    const step = (Math.PI * 2) / segs;
    const topCenter: [number, number, number] = [cx, y1, cz];
    const botCenter: [number, number, number] = [cx, y0, cz];

    for (let i = 0; i < segs; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const b0: [number, number, number] = [cx + rBottom * c0, y0, cz + rBottom * s0];
      const b1: [number, number, number] = [cx + rBottom * c1, y0, cz + rBottom * s1];
      const t0: [number, number, number] = [cx + rTop * c0, y1, cz + rTop * s0];
      const t1: [number, number, number] = [cx + rTop * c1, y1, cz + rTop * s1];

      this.pushComputedQuad(b1, b0, t0, t1);
      if (rTop > 1e-3) this.pushTri(topCenter, t1, t0, 0, 1, 0);
      if (rBottom > 1e-3) this.pushTri(botCenter, b0, b1, 0, -1, 0);
    }
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geom.setIndex(this.idx);
    geom.computeBoundingSphere();
    return geom;
  }
}

function addPart(group: THREE.Group, buf: BuildingBuf, material: THREE.Material): void {
  const geom = buf.toGeometry();
  if (!geom) return;
  const mesh = new THREE.Mesh(geom, material);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function buildRenaissanceCenter(): THREE.Group {
  const group = new THREE.Group();
  const concrete = new BuildingBuf();
  const glass = new BuildingBuf();
  const steelBands = new BuildingBuf();
  const crownGlow = new BuildingBuf();
  const redLights = new BuildingBuf();

  // Elevated concrete podium & east skyway connecting Towers 500/600
  concrete.addBox(-68, 68, -2, 18, -68, 60);
  concrete.addBox(68, 108, -2, 16, -42, 42);
  steelBands.addBox(-69, 69, 17, 19, -69, 61);

  // Riverfront Wintergarden atrium projecting toward Detroit River (+Z)
  concrete.addBox(-38, 38, -2, 4, 58, 86);
  glass.addBox(-34, 34, 4, 24, 54, 82);
  glass.addBox(-24, 24, 24, 29, 54, 72);
  steelBands.addBox(-34.5, 34.5, 23.5, 24.8, 53.5, 82.5);

  // Central 73-story cylindrical Marriott tower (221.5 m)
  glass.addCylinder(0, 0, 18, 216, 25, 25, 24);
  crownGlow.addCylinder(0, 0, 216, 221.5, 24.4, 24.4, 24);
  steelBands.addCylinder(0, 0, 221.0, 222.0, 22.0, 22.0, 24);
  for (const bandY of [20, 75, 145, 206, 215]) {
    steelBands.addCylinder(0, 0, bandY - 1.2, bandY + 1.2, 25.6, 25.6, 24);
  }
  for (const dx of [-14, 14]) {
    redLights.addBox(dx - 0.8, dx + 0.8, 221.5, 223.2, -0.8, 0.8);
  }

  // Four 39-story corner cylindrical towers (159 m, Towers 100-400) + elevator link shafts
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const tx = sx * 44;
      const tz = sz * 44;
      glass.addCylinder(tx, tz, 18, 159, 17.5, 17.5, 24);
      steelBands.addCylinder(tx, tz, 157.5, 159.8, 18.0, 18.0, 24);
      steelBands.addCylinder(tx, tz, 86, 89, 18.0, 18.0, 24);
      // Radial skywalk/elevator core cylinder linking corner tower to central core
      concrete.addCylinder(sx * 24, sz * 24, 18, 62, 6.5, 6.5, 12);
    }
  }

  // Two eastern 21-story cylindrical towers (103 m, Towers 500 & 600)
  for (const tz of [-24, 24]) {
    glass.addCylinder(96, tz, 16, 103, 15, 15, 24);
    steelBands.addCylinder(96, tz, 101.8, 103.8, 15.5, 15.5, 24);
    steelBands.addCylinder(96, tz, 56, 58, 15.4, 15.4, 24);
  }

  addPart(group, concrete, new THREE.MeshStandardMaterial({ color: '#b8b4aa', roughness: 0.84 }));
  addPart(
    group,
    glass,
    new THREE.MeshStandardMaterial({ color: '#223242', roughness: 0.22, metalness: 0.55 }),
  );
  addPart(
    group,
    steelBands,
    new THREE.MeshStandardMaterial({ color: '#8f9aa5', roughness: 0.42, metalness: 0.55 }),
  );
  addPart(
    group,
    crownGlow,
    new THREE.MeshStandardMaterial({
      color: '#bfe3f7',
      emissive: '#6cbbe0',
      emissiveIntensity: 0.7,
      roughness: 0.25,
      metalness: 0.35,
    }),
  );
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  return group;
}

function buildCoboHall(): THREE.Group {
  const group = new THREE.Group();
  const precastConcrete = new BuildingBuf();
  const roofAsphalt = new BuildingBuf();
  const atriumGlass = new BuildingBuf();
  const atriumMullions = new BuildingBuf();

  // Main convention exhibition hall massing (210 m x 140 m x 23 m)
  precastConcrete.addBox(-105, 105, -2, 23, -70, 70);

  // Rhythmic vertical precast exterior facade fins along riverfront (+Z) & side elevations
  for (let x = -100; x <= 100; x += 10) {
    precastConcrete.addBox(x - 0.9, x + 0.9, 0, 23.4, 69.5, 72.0);
    precastConcrete.addBox(x - 0.9, x + 0.9, 0, 23.4, -72.0, -69.5);
  }
  for (let z = -64; z <= 64; z += 12) {
    precastConcrete.addBox(-107.0, -104.5, 0, 23.4, z - 0.9, z + 0.9);
  }

  // Dark rooftop parking deck & parapet rim + rooftop mechanical penthouses
  roofAsphalt.addBox(-102, 102, 23.0, 24.4, -67, 67);
  precastConcrete.addBox(-105, 105, 23.0, 24.8, 67, 70);
  precastConcrete.addBox(-105, 105, 23.0, 24.8, -70, -67);
  roofAsphalt.addBox(-46, 12, 24.4, 27.6, -24, 10);

  // Coiled concrete rooftop helix parking ramp cylinder on NW corner
  precastConcrete.addCylinder(-88, -42, -2, 24.2, 16, 16, 24);
  roofAsphalt.addCylinder(-88, -42, 24.2, 24.7, 14.5, 14.5, 24);

  // Cantilevered riverfront glass Grand Concourse / Atrium (+Z face)
  atriumGlass.addBox(-74, 48, 3, 21.5, 68, 79);
  for (let x = -72; x <= 48; x += 12) {
    atriumMullions.addBox(x - 0.45, x + 0.45, 2, 22.0, 78.6, 79.6);
  }
  atriumMullions.addBox(-75, 49, 21.2, 22.6, 68, 80.5);

  // Iconic circular Cobo Arena drum on SE riverfront corner (r = 40 m) with fluted columns
  precastConcrete.addCylinder(84, 36, -2, 25.0, 40, 40, 24);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const fx = 84 + 40.3 * Math.cos(a);
    const fz = 36 + 40.3 * Math.sin(a);
    precastConcrete.addBox(fx - 0.85, fx + 0.85, 0, 25.2, fz - 0.85, fz + 0.85);
  }
  roofAsphalt.addCylinder(84, 36, 25.0, 27.5, 38.5, 31.0, 24);
  roofAsphalt.addCylinder(84, 36, 27.5, 28.8, 31.0, 22.0, 24);

  addPart(group, precastConcrete, new THREE.MeshStandardMaterial({ color: '#cbc7be', roughness: 0.85 }));
  addPart(group, roofAsphalt, new THREE.MeshStandardMaterial({ color: '#393d42', roughness: 0.9 }));
  addPart(
    group,
    atriumGlass,
    new THREE.MeshStandardMaterial({ color: '#4d7894', roughness: 0.24, metalness: 0.48 }),
  );
  addPart(
    group,
    atriumMullions,
    new THREE.MeshStandardMaterial({ color: '#2b3238', roughness: 0.5, metalness: 0.45 }),
  );
  return group;
}

export function buildBuildingObject(spec: BuildingLandmarkSpec, geo: Geo): THREE.Group {
  const [east, north] = geo.toLocal(spec.center);
  let model: THREE.Group;
  switch (spec.id) {
    case 'detroit-rencen':
      model = buildRenaissanceCenter();
      break;
    case 'detroit-cobo-hall':
      model = buildCoboHall();
      break;
    default:
      model = new THREE.Group();
      break;
  }
  model.name = spec.id;
  model.position.set(east, 0, -north);
  model.rotation.y = (spec.rotationYDeg * Math.PI) / 180;
  return model;
}

export function buildLakeBuildings(lake: LakeId, geo: Geo): THREE.Group | null {
  const specs = GREAT_LAKES_BUILDINGS.filter((b) => b.lakes.includes(lake));
  if (specs.length === 0) return null;
  const group = new THREE.Group();
  group.name = `buildings-${lake}`;
  for (const spec of specs) {
    group.add(buildBuildingObject(spec, geo));
  }
  return group;
}
