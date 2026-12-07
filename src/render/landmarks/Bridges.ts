// Procedural 3D Great Lakes bridge landmarks & 2D chart centerlines anchored to NOAA S-57 ENC BRIDGE data.

import * as THREE from 'three';
import type { Geo, LakeId } from '../../sim/world/Geo';

export type BridgeKind = 'vertical-lift' | 'suspension' | 'cable-stayed' | 'concrete-arch';

export interface LatLon {
  lat: number;
  lon: number;
}

interface BridgeBaseSpec {
  id: string;
  name: string;
  lakes: readonly LakeId[];
  endA: LatLon;
  endB: LatLon;
  deckWidthM: number;
  clearanceM: number;
  towerHeightM: number;
}

export interface VerticalLiftBridgeSpec extends BridgeBaseSpec {
  kind: 'vertical-lift';
  mainSpanM: number;
  approachM: number;
}

export interface SuspensionBridgeSpec extends BridgeBaseSpec {
  kind: 'suspension';
  mainSpanM: number;
  sideSpanM: number;
  southApproachM: number;
  northApproachM: number;
  towerColor: string;
  trussColor: string;
  cableColor: string;
  concreteColor: string;
  roadColor: string;
}

export interface CableStayedBridgeSpec extends BridgeBaseSpec {
  kind: 'cable-stayed';
  mainSpanM: number;
  sideSpanM: number;
  approachM: number;
}

export interface ConcreteArchBridgeSpec extends BridgeBaseSpec {
  kind: 'concrete-arch';
  totalLengthM: number;
  archCount: number;
}

export type BridgeSpec =
  | VerticalLiftBridgeSpec
  | SuspensionBridgeSpec
  | CableStayedBridgeSpec
  | ConcreteArchBridgeSpec;

export const GREAT_LAKES_BRIDGES: readonly BridgeSpec[] = [
  {
    id: 'duluth-aerial-lift',
    name: 'Duluth Aerial Lift Bridge',
    kind: 'vertical-lift',
    lakes: ['superior'],
    // NOAA ENC US5DLHDF BRIDGE piers (SE Park Point -> NW Canal Park)
    endA: { lat: 46.778548, lon: -92.092577 },
    endB: { lat: 46.779375, lon: -92.093162 },
    mainSpanM: 118,
    approachM: 28,
    deckWidthM: 14,
    clearanceM: 41.5, // Fixed open/raised state (136 ft clearance)
    towerHeightM: 69,
  },
  {
    id: 'ambassador-bridge',
    name: 'Ambassador Bridge',
    kind: 'suspension',
    lakes: ['stclair'],
    // NOAA ENC US5DETHE BRIDGE centerline (Windsor -> Detroit)
    endA: { lat: 42.309423, lon: -83.072435 },
    endB: { lat: 42.314314, lon: -83.075602 },
    mainSpanM: 564,
    sideSpanM: 250,
    southApproachM: 170,
    northApproachM: 170,
    deckWidthM: 18,
    clearanceM: 46.5,
    towerHeightM: 118,
    towerColor: '#4b5f5b',
    trussColor: '#4b5f5b',
    cableColor: '#667375',
    concreteColor: '#a6aaa4',
    roadColor: '#383c40',
  },
  {
    id: 'gordie-howe-bridge',
    name: 'Gordie Howe International Bridge',
    kind: 'cable-stayed',
    lakes: ['stclair'],
    // NOAA ENC US5DETGE/US5DETGD BRIDGE centerline (Windsor -> Detroit)
    endA: { lat: 42.28522, lon: -83.094369 },
    endB: { lat: 42.289995, lon: -83.101486 },
    mainSpanM: 853,
    sideSpanM: 320,
    approachM: 180,
    deckWidthM: 36,
    clearanceM: 49.9,
    towerHeightM: 220,
  },
  {
    id: 'belle-isle-bridge',
    name: 'MacArthur / Belle Isle Bridge',
    kind: 'concrete-arch',
    lakes: ['stclair'],
    // NOAA ENC US5DETHF BRIDGE centerline (Belle Isle -> Detroit E. Jefferson)
    endA: { lat: 42.340042, lon: -82.996597 },
    endB: { lat: 42.345087, lon: -83.000398 },
    totalLengthM: 643,
    archCount: 19,
    deckWidthM: 26,
    clearanceM: 9.7,
    towerHeightM: 12,
  },
  {
    id: 'mackinac-bridge',
    name: 'Mackinac Bridge',
    kind: 'suspension',
    lakes: ['huron', 'michigan'],
    // NOAA ENC US4MI1ND main suspension towers (South -> North)
    endA: { lat: 45.810555, lon: -84.72889 },
    endB: { lat: 45.820716, lon: -84.72743 },
    mainSpanM: 1158,
    sideSpanM: 549,
    southApproachM: 1460,
    northApproachM: 840,
    deckWidthM: 22,
    clearanceM: 47.2,
    towerHeightM: 168,
    towerColor: '#ece9df',
    trussColor: '#2f5f47',
    cableColor: '#d8d5cc',
    concreteColor: '#c2c0b8',
    roadColor: '#3a3e42',
  },
];

const FOUNDATION_DEPTH_M = -18;

/** Builds flat-shaded merged BufferGeometry so an entire bridge needs only a handful of draw calls. */
class MeshBuf {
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

  addAxisBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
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

  addStrut(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ru0: number,
    rv0 = ru0,
    ru1 = ru0,
    rv1 = rv0,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;

    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;

    const refX = Math.abs(fy) < 0.9 ? 0 : 1;
    const refY = Math.abs(fy) < 0.9 ? 1 : 0;
    const refZ = 0;

    let ux = refY * fz - refZ * fy;
    let uy = refZ * fx - refX * fz;
    let uz = refX * fy - refY * fx;
    const uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-6) return;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;

    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    const corner = (
      cx: number,
      cy: number,
      cz: number,
      su: number,
      sv: number,
    ): [number, number, number] => [cx + ux * su + vx * sv, cy + uy * su + vy * sv, cz + uz * su + vz * sv];

    const a0 = corner(ax, ay, az, -ru0, -rv0);
    const a1 = corner(ax, ay, az, ru0, -rv0);
    const a2 = corner(ax, ay, az, ru0, rv0);
    const a3 = corner(ax, ay, az, -ru0, rv0);

    const b0 = corner(bx, by, bz, -ru1, -rv1);
    const b1 = corner(bx, by, bz, ru1, -rv1);
    const b2 = corner(bx, by, bz, ru1, rv1);
    const b3 = corner(bx, by, bz, -ru1, rv1);

    this.pushComputedQuad(a0, a1, b1, b0);
    this.pushComputedQuad(a1, a2, b2, b1);
    this.pushComputedQuad(a2, a3, b3, b2);
    this.pushComputedQuad(a3, a0, b0, b3);
    this.pushComputedQuad(a0, a3, a2, a1);
    this.pushComputedQuad(b0, b1, b2, b3);
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setIndex(this.idx);
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}

function addPart(group: THREE.Group, buf: MeshBuf, material: THREE.Material): void {
  const mesh = buf.toMesh(material);
  if (mesh) group.add(mesh);
}

/** Bridge span bounds [minX, maxX] in bridge-local meters along the endA->endB centerline. */
export function bridgeSpanExtents(spec: BridgeSpec): [number, number] {
  switch (spec.kind) {
    case 'vertical-lift': {
      const half = spec.mainSpanM * 0.5 + spec.approachM;
      return [-half, half];
    }
    case 'suspension': {
      const halfSuspend = spec.mainSpanM * 0.5 + spec.sideSpanM;
      return [-(halfSuspend + spec.southApproachM), halfSuspend + spec.northApproachM];
    }
    case 'cable-stayed': {
      const half = spec.mainSpanM * 0.5 + spec.sideSpanM + spec.approachM;
      return [-half, half];
    }
    case 'concrete-arch': {
      const half = spec.totalLengthM * 0.5;
      return [-half, half];
    }
  }
}

export function bridgeChartSegmentLocal(spec: BridgeSpec, geo: Geo): [[number, number], [number, number]] {
  const [eA, nA] = geo.toLocal(spec.endA);
  const [eB, nB] = geo.toLocal(spec.endB);
  const dx = eB - eA;
  const dy = nB - nA;
  const len = Math.max(Math.hypot(dx, dy), 1e-6);
  const ux = dx / len;
  const uy = dy / len;
  const midE = 0.5 * (eA + eB);
  const midN = 0.5 * (nA + nB);
  const [minX, maxX] = bridgeSpanExtents(spec);
  return [
    [midE + minX * ux, midN + minX * uy],
    [midE + maxX * ux, midN + maxX * uy],
  ];
}

function buildDuluthAerialLift(spec: VerticalLiftBridgeSpec): THREE.Group {
  const group = new THREE.Group();
  const concrete = new MeshBuf();
  const steel = new MeshBuf();
  const cables = new MeshBuf();
  const road = new MeshBuf();
  const redLights = new MeshBuf();
  const greenLights = new MeshBuf();

  const hx = spec.mainSpanM * 0.5; // 59 m -> towers sit on Park Point & Canal Park piers
  const hz = spec.deckWidthM * 0.5; // 7 m

  // Concrete piers & low approach roadways on both canal walls.
  for (const sign of [-1, 1]) {
    const tx = sign * hx;
    concrete.addAxisBox(tx - 8, tx + 8, FOUNDATION_DEPTH_M, 4.5, -8.5, 8.5);
    const appOuter = sign * (hx + spec.approachM);
    const x0 = Math.min(tx + sign * 4, appOuter);
    const x1 = Math.max(tx + sign * 4, appOuter);
    concrete.addAxisBox(x0, x1, 2.2, 4.0, -hz, hz);
    road.addAxisBox(x0, x1, 4.0, 4.45, -(hz - 0.6), hz - 0.6);
    concrete.addAxisBox(x0, x1, 4.0, 5.1, -hz, -(hz - 0.5));
    concrete.addAxisBox(x0, x1, 4.0, 5.1, hz - 0.5, hz);
    // Approach abutment pedestals
    concrete.addAxisBox(appOuter - 1.5, appOuter + 1.5, FOUNDATION_DEPTH_M, 4.0, -hz, hz);

    // Concrete counterweight hanging LOW inside tower because lift span is fixed OPEN.
    concrete.addAxisBox(tx - 2.6, tx + 2.6, 8.0, 19.5, -5.2, 5.2);
  }

  // Twin tapered steel vertical-lift towers (base 14 m x 15 m tapering to 6 m x 15 m at y=66 m).
  const towerLevels = [4.5, 14.0, 26.0, 38.0, 50.0, 55.5, 66.0];
  const halfXAt = (y: number) => 7.0 - ((y - 4.5) / (66.0 - 4.5)) * 4.0;
  for (const sign of [-1, 1]) {
    const tx = sign * hx;
    for (let li = 0; li < towerLevels.length - 1; li++) {
      const y0 = towerLevels[li]!;
      const y1 = towerLevels[li + 1]!;
      const x0 = halfXAt(y0);
      const x1 = halfXAt(y1);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          steel.addStrut(tx + sx * x0, y0, sz * 7.5, tx + sx * x1, y1, sz * 7.5, 0.55);
        }
        // Portal X-bracing & horizontal struts on Z faces (facing lake/harbor)
        steel.addStrut(tx + sx * x1, y1, -7.5, tx + sx * x1, y1, 7.5, 0.36);
        steel.addStrut(tx + sx * x0, y0, -7.5, tx + sx * x1, y1, 7.5, 0.2);
        steel.addStrut(tx + sx * x0, y0, 7.5, tx + sx * x1, y1, -7.5, 0.2);
      }
      // X-faces (facing roadway/canal sides): keep bottom bay y=4.5..14 open for roadway portal!
      for (const sz of [-1, 1]) {
        steel.addStrut(tx - x1, y1, sz * 7.5, tx + x1, y1, sz * 7.5, 0.36);
        if (li >= 1) {
          steel.addStrut(tx - x0, y0, sz * 7.5, tx + x1, y1, sz * 7.5, 0.22);
          steel.addStrut(tx + x0, y0, sz * 7.5, tx - x1, y1, sz * 7.5, 0.22);
        }
      }
    }

    // Top sheave-wheel housings & sheaves (y = 65..69)
    for (const sz of [-1, 1]) {
      steel.addAxisBox(tx - 3.6, tx + 3.6, 65.5, 69.2, sz * 7.5 - 1.4, sz * 7.5 + 1.4);
    }
    steel.addAxisBox(tx - 3.0, tx + 3.0, 66.0, 67.2, -7.5, 7.5);

    // Red aviation beacon atop each tower
    redLights.addAxisBox(tx - 0.65, tx + 0.65, 69.2, 70.6, -0.65, 0.65);

    // Vertical hoist cables from sheaves (y=66.5) down to raised deck corners & counterweights
    for (const sz of [-6.8, 6.8]) {
      const innerEdge = tx - sign * 3.2;
      cables.addStrut(innerEdge, spec.clearanceM + 6.0, sz, innerEdge, 66.5, sz, 0.14);
      cables.addStrut(tx, 19.5, sz * 0.72, tx, 66.5, sz * 0.72, 0.16);
    }
  }

  // Curved-chord overhead truss spanning x = -hx .. +hx (bottom chord y=55.5, top chord y=59..69).
  const nPanels = 10;
  const topYAt = (x: number) => {
    const u = x / hx;
    return 69.0 - 10.0 * u * u;
  };
  for (let i = 0; i < nPanels; i++) {
    const xa = -hx + (i / nPanels) * (2 * hx);
    const xb = -hx + ((i + 1) / nPanels) * (2 * hx);
    const yaT = topYAt(xa);
    const ybT = topYAt(xb);
    const yBot = 55.5;
    for (const sz of [-6.8, 6.8]) {
      steel.addStrut(xa, yBot, sz, xb, yBot, sz, 0.34);
      steel.addStrut(xa, yaT, sz, xb, ybT, sz, 0.36);
      steel.addStrut(xb, yBot, sz, xb, ybT, sz, 0.24);
      // Alternating diagonals toward center
      if (i < nPanels / 2) {
        steel.addStrut(xa, yBot, sz, xb, ybT, sz, 0.22);
      } else {
        steel.addStrut(xa, yaT, sz, xb, yBot, sz, 0.22);
      }
    }
    // Overhead lateral cross struts
    steel.addStrut(xb, ybT, -6.8, xb, ybT, 6.8, 0.24);
    steel.addStrut(xa, yaT, -6.8, xb, ybT, 6.8, 0.14);
    steel.addStrut(xa, yaT, 6.8, xb, ybT, -6.8, 0.14);
  }

  // Raised movable lift roadway deck fixed OPEN at y = spec.clearanceM (41.5 m).
  const liftHalf = hx - 4.2; // 54.8 m so it clears inside the tower legs cleanly
  const yDeckBot = spec.clearanceM;
  const yTrussTop = yDeckBot + 6.5;
  road.addAxisBox(-liftHalf, liftHalf, yDeckBot + 0.45, yDeckBot + 1.0, -(hz - 0.6), hz - 0.6);
  steel.addAxisBox(-liftHalf, liftHalf, yDeckBot, yDeckBot + 0.45, -hz, hz);

  const deckPanels = 10;
  for (let i = 0; i < deckPanels; i++) {
    const xa = -liftHalf + (i / deckPanels) * (2 * liftHalf);
    const xb = -liftHalf + ((i + 1) / deckPanels) * (2 * liftHalf);
    for (const sz of [-6.8, 6.8]) {
      steel.addStrut(xa, yTrussTop, sz, xb, yTrussTop, sz, 0.28);
      steel.addStrut(xa, yDeckBot + 0.4, sz, xb, yDeckBot + 0.4, sz, 0.26);
      steel.addStrut(xb, yDeckBot + 0.4, sz, xb, yTrussTop, sz, 0.2);
      if (i % 2 === 0) {
        steel.addStrut(xa, yDeckBot + 0.4, sz, xb, yTrussTop, sz, 0.18);
      } else {
        steel.addStrut(xa, yTrussTop, sz, xb, yDeckBot + 0.4, sz, 0.18);
      }
    }
    steel.addStrut(xb, yTrussTop, -6.8, xb, yTrussTop, 6.8, 0.2);
  }

  // Green center-channel navigation clearance lights underneath raised span (both faces)
  for (const sz of [-hz - 0.35, hz + 0.35]) {
    greenLights.addAxisBox(-0.6, 0.6, yDeckBot - 0.6, yDeckBot + 0.2, sz - 0.35, sz + 0.35);
  }

  addPart(group, concrete, new THREE.MeshStandardMaterial({ color: '#b4b8b2', roughness: 0.9 }));
  addPart(group, steel, new THREE.MeshStandardMaterial({ color: '#6a7680', roughness: 0.58, metalness: 0.48 }));
  addPart(group, cables, new THREE.MeshStandardMaterial({ color: '#8d979f', roughness: 0.45, metalness: 0.65 }));
  addPart(group, road, new THREE.MeshStandardMaterial({ color: '#3a3e44', roughness: 0.88 }));
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  addPart(group, greenLights, new THREE.MeshBasicMaterial({ color: '#44ff77' }));
  return group;
}

function buildSuspensionBridge(spec: SuspensionBridgeSpec): THREE.Group {
  const group = new THREE.Group();
  const concrete = new MeshBuf();
  const towers = new MeshBuf();
  const truss = new MeshBuf();
  const cables = new MeshBuf();
  const road = new MeshBuf();
  const redLights = new MeshBuf();
  const greenLights = new MeshBuf();

  const tx = spec.mainSpanM * 0.5;
  const anchX = tx + spec.sideSpanM;
  const startX = -(anchX + spec.southApproachM);
  const endX = anchX + spec.northApproachM;
  const hz = spec.deckWidthM * 0.5;

  const isMackinac = spec.id === 'mackinac-bridge';
  const yMid = spec.clearanceM + (isMackinac ? 6.5 : 3.8);
  const yTowerDeck = yMid - (isMackinac ? 6.0 : 3.5);
  const yEndDeck = isMackinac ? 15.0 : 12.0;

  const deckTopY = (x: number): number => {
    const ax = Math.abs(x);
    if (ax <= tx) {
      const u = ax / tx;
      return yMid - (yMid - yTowerDeck) * u * u;
    }
    const appMax = x < 0 ? Math.abs(startX) : endX;
    const u = Math.min((ax - tx) / Math.max(appMax - tx, 1), 1);
    return yTowerDeck - (yTowerDeck - yEndDeck) * u;
  };

  // Towers & main water/shore pedestals
  const pierTopY = isMackinac ? 6.0 : 5.0;
  const cablePeakY = spec.towerHeightM - 1.5;
  const sagMidY = yMid + (isMackinac ? 4.2 : 3.0);

  for (const sign of [-1, 1]) {
    const xT = sign * tx;
    const pedX = isMackinac ? 16 : 11;
    const pedZ = hz + 4.5;
    concrete.addAxisBox(xT - pedX, xT + pedX, FOUNDATION_DEPTH_M, pierTopY, -pedZ, pedZ);

    // Massive concrete cable anchorages
    const xA = sign * anchX;
    const yA = deckTopY(xA);
    const anchLen = isMackinac ? 28 : 20;
    concrete.addAxisBox(xA - anchLen, xA + anchLen, FOUNDATION_DEPTH_M, yA + 4.0, -(hz + 4.0), hz + 4.0);

    // Tapered twin-leg steel suspension tower with cross portals & X-bracing
    const segs = isMackinac ? [pierTopY, 34, yTowerDeck - 2, 72, 106, 138, spec.towerHeightM] : [pierTopY, 26, yTowerDeck - 2, 68, 94, spec.towerHeightM];
    const legHalfZ = hz + 1.8;
    const legColX0 = isMackinac ? 5.2 : 3.6;
    const legColX1 = isMackinac ? 2.4 : 1.9;
    const zInAt = (y: number) => legHalfZ - ((y - pierTopY) / (spec.towerHeightM - pierTopY)) * (isMackinac ? 2.0 : 1.0);
    const xColAt = (y: number) => legColX0 - ((y - pierTopY) / (spec.towerHeightM - pierTopY)) * (legColX0 - legColX1);

    for (let i = 0; i < segs.length - 1; i++) {
      const y0 = segs[i]!;
      const y1 = segs[i + 1]!;
      const z0 = zInAt(y0);
      const z1 = zInAt(y1);
      const rx0 = xColAt(y0);
      const rx1 = xColAt(y1);
      for (const sz of [-1, 1]) {
        towers.addStrut(xT, y0, sz * z0, xT, y1, sz * z1, isMackinac ? 2.8 : 2.1, rx0, isMackinac ? 1.8 : 1.4, rx1);
      }
      // Horizontal portal strut between legs (skip right at roadway deck height; place support girder right under truss)
      if (i > 0 && Math.abs(y1 - yTowerDeck) > 5) {
        towers.addStrut(xT, y1 - 1.5, -z1, xT, y1 - 1.5, z1, 1.5, 2.0, 1.5, 2.0);
      }
      if (i >= 2) {
        towers.addStrut(xT, y0, -z0, xT, y1, z1, 0.55);
        towers.addStrut(xT, y0, z0, xT, y1, -z1, 0.55);
      }
    }
    // Cross-girder supporting main stiffening truss at tower
    const yDeckSupport = yTowerDeck - (isMackinac ? 7.4 : 4.8);
    towers.addAxisBox(xT - 2.6, xT + 2.6, yDeckSupport - 2.0, yDeckSupport + 0.5, -zInAt(yDeckSupport), zInAt(yDeckSupport));
    // Red aviation beacons atop tower legs
    const topZ = zInAt(spec.towerHeightM);
    for (const sz of [-topZ, topZ]) {
      redLights.addAxisBox(xT - 0.8, xT + 0.8, spec.towerHeightM, spec.towerHeightM + 2.0, sz - 0.8, sz + 0.8);
    }
  }

  // Suspended truss + roadway across main & side spans
  const trussDepth = isMackinac ? 6.8 : 4.2;
  const suspendSegs = 48;
  for (let i = 0; i < suspendSegs; i++) {
    const xa = -anchX + (i / suspendSegs) * (2 * anchX);
    const xb = -anchX + ((i + 1) / suspendSegs) * (2 * anchX);
    const ya = deckTopY(xa);
    const yb = deckTopY(xb);
    road.addStrut(xa, ya, 0, xb, yb, 0, hz - 0.6, 0.35, hz - 0.6, 0.35);
    // Stiffening truss chords & web verticals
    for (const sz of [-(hz - 0.2), hz - 0.2]) {
      truss.addStrut(xa, ya - 0.3, sz, xb, yb - 0.3, sz, 0.38);
      truss.addStrut(xa, ya - trussDepth, sz, xb, yb - trussDepth, sz, 0.38);
      truss.addStrut(xb, yb - trussDepth, sz, xb, yb - 0.3, sz, 0.25);
      if (i % 2 === 0) {
        truss.addStrut(xa, ya - trussDepth, sz, xb, yb - 0.3, sz, 0.2);
      } else {
        truss.addStrut(xa, ya - 0.3, sz, xb, yb - trussDepth, sz, 0.2);
      }
    }
  }

  // Approach deck trusses & paired concrete viaduct piers to both shores
  for (const [aX, bX] of [
    [startX, -anchX],
    [anchX, endX],
  ] as const) {
    const appLen = bX - aX;
    const nApp = Math.max(3, Math.round(appLen / 110));
    const appTrussDepth = isMackinac ? 8.5 : 4.0;
    for (let i = 0; i < nApp; i++) {
      const xa = aX + (i / nApp) * appLen;
      const xb = aX + ((i + 1) / nApp) * appLen;
      const ya = deckTopY(xa);
      const yb = deckTopY(xb);
      road.addStrut(xa, ya, 0, xb, yb, 0, hz - 0.5, 0.4, hz - 0.5, 0.4);
      for (const sz of [-(hz - 0.4), hz - 0.4]) {
        truss.addStrut(xa, ya - 0.4, sz, xb, yb - 0.4, sz, 0.38);
        truss.addStrut(xa, ya - appTrussDepth, sz, xb, yb - appTrussDepth, sz, 0.38);
        truss.addStrut(xb, yb - appTrussDepth, sz, xb, yb - 0.4, sz, 0.3);
        truss.addStrut(xa, ya - appTrussDepth, sz, xb, yb - 0.4, sz, 0.24);
      }
      // Approach piers at interior panel joints
      if (i > 0 && Math.abs(xa) < anchX - 18 && Math.abs(xa) > startX + 10) {
        for (const sz of [-(hz - 1.5), hz - 1.5]) {
          concrete.addAxisBox(xa - 2.6, xa + 2.6, FOUNDATION_DEPTH_M, ya - appTrussDepth + 0.3, sz - 2.2, sz + 2.2);
        }
        concrete.addAxisBox(xa - 2.0, xa + 2.0, ya - appTrussDepth - 1.5, ya - appTrussDepth + 0.3, -(hz - 1), hz - 1);
      }
    }
    concrete.addAxisBox(
      aX === startX ? startX - 4 : endX - 4,
      aX === startX ? startX + 4 : endX + 4,
      FOUNDATION_DEPTH_M,
      yEndDeck,
      -(hz + 1),
      hz + 1,
    );
  }

  // Parabolic main suspension cables + vertical suspenders across main & side spans
  const mainCableY = (x: number): number => {
    const ax = Math.abs(x);
    if (ax <= tx) {
      const u = ax / tx;
      return sagMidY + (cablePeakY - sagMidY) * u * u;
    }
    const u = Math.min((ax - tx) / spec.sideSpanM, 1);
    const anchY = deckTopY(anchX) + 3.5;
    return cablePeakY - (cablePeakY - anchY) * (0.72 * u + 0.28 * u * u);
  };

  const cableSegs = isMackinac ? 64 : 44;
  const cabZ = hz + (isMackinac ? 0.4 : 1.0);
  for (let i = 0; i < cableSegs; i++) {
    const xa = -anchX + (i / cableSegs) * (2 * anchX);
    const xb = -anchX + ((i + 1) / cableSegs) * (2 * anchX);
    const ya = mainCableY(xa);
    const yb = mainCableY(xb);
    for (const sz of [-cabZ, cabZ]) {
      cables.addStrut(xa, ya, sz, xb, yb, sz, isMackinac ? 0.55 : 0.42);
      if (Math.abs(Math.abs(xa) - tx) > 12 && Math.abs(xa) < anchX - 10) {
        cables.addStrut(xa, ya, sz, xa, deckTopY(xa) - 0.3, sz, 0.14);
      }
    }
  }

  // Green center-channel navigation light under mid-span
  for (const sz of [-(hz + 0.4), hz + 0.4]) {
    greenLights.addAxisBox(-1.4, 1.4, spec.clearanceM - 0.6, spec.clearanceM + 0.6, sz - 0.5, sz + 0.5);
  }

  addPart(group, concrete, new THREE.MeshStandardMaterial({ color: spec.concreteColor, roughness: 0.9 }));
  addPart(group, towers, new THREE.MeshStandardMaterial({ color: spec.towerColor, roughness: 0.55, metalness: 0.35 }));
  addPart(group, truss, new THREE.MeshStandardMaterial({ color: spec.trussColor, roughness: 0.62, metalness: 0.35 }));
  addPart(group, cables, new THREE.MeshStandardMaterial({ color: spec.cableColor, roughness: 0.48, metalness: 0.5 }));
  addPart(group, road, new THREE.MeshStandardMaterial({ color: spec.roadColor, roughness: 0.88 }));
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  addPart(group, greenLights, new THREE.MeshBasicMaterial({ color: '#44ff77' }));
  return group;
}

function buildGordieHowe(spec: CableStayedBridgeSpec): THREE.Group {
  const group = new THREE.Group();
  const pylonConcrete = new MeshBuf();
  const deckGirder = new MeshBuf();
  const road = new MeshBuf();
  const stays = new MeshBuf();
  const redLights = new MeshBuf();
  const greenLights = new MeshBuf();

  const tx = spec.mainSpanM * 0.5; // 426.5 m
  const totalHalf = tx + spec.sideSpanM + spec.approachM; // 926.5 m
  const hz = spec.deckWidthM * 0.5; // 18 m

  const deckTopY = (x: number): number => {
    const ax = Math.abs(x);
    if (ax <= tx) {
      const u = ax / tx;
      return spec.clearanceM + 3.2 - 3.6 * u * u;
    }
    const u = Math.min((ax - tx) / (spec.sideSpanM + spec.approachM), 1);
    return spec.clearanceM - 0.4 - 30.0 * u;
  };

  // Twin 220 m white architectural inverted-Y concrete pylons + fan stays
  for (const sign of [-1, 1]) {
    const xT = sign * tx;
    // Heavy base pedestal & lower portal legs straddling 36 m wide deck
    pylonConcrete.addAxisBox(xT - 12, xT + 12, FOUNDATION_DEPTH_M, 5.5, -29, 29);
    for (const sz of [-1, 1]) {
      // Lower leg: y=5.5..48 (z=+-25 -> +-23.5, clearing +-18 m deck edge cleanly)
      pylonConcrete.addStrut(xT, 5.5, sz * 25, xT, 48, sz * 23.5, 4.0, 5.6, 3.6, 5.2);
      // Wishbone converging leg: y=48..138 (z=+-23.5 -> +-3.2)
      pylonConcrete.addStrut(xT, 48, sz * 23.5, xT, 138, sz * 3.2, 3.5, 5.0, 3.0, 4.4);
    }
    // Cross-beam under deck at y=43.5..48.0
    pylonConcrete.addAxisBox(xT - 4.2, xT + 4.2, 43.5, 48.0, -23.5, 23.5);
    // Single tapered upper pylon mast: y=138..220
    pylonConcrete.addStrut(xT, 138, 0, xT, spec.towerHeightM, 0, 4.0, 5.5, 2.6, 3.5);
    // Red aviation beacon atop upper mast
    redLights.addAxisBox(xT - 0.9, xT + 0.9, spec.towerHeightM, spec.towerHeightM + 2.4, -0.9, 0.9);

    // 16 fan stay cables per side per edge (main span inward + back span outward)
    const numStays = 16;
    for (let k = 0; k < numStays; k++) {
      const frac = k / (numStays - 1);
      const yMast = 150 + frac * 64;
      const xMain = xT - sign * (45 + k * 23.0);
      const xBack = xT + sign * (35 + k * 17.5);
      for (const sz of [-(hz - 0.8), hz - 0.8]) {
        stays.addStrut(xT, yMast, sz > 0 ? 2.6 : -2.6, xMain, deckTopY(xMain) - 0.2, sz, 0.16);
        stays.addStrut(xT, yMast, sz > 0 ? 2.6 : -2.6, xBack, deckTopY(xBack) - 0.2, sz, 0.16);
      }
    }
  }

  // Sleek aerodynamic box girder deck & asphalt across full 1,853 m length + approach piers
  const segs = 44;
  for (let i = 0; i < segs; i++) {
    const xa = -totalHalf + (i / segs) * (2 * totalHalf);
    const xb = -totalHalf + ((i + 1) / segs) * (2 * totalHalf);
    const ya = deckTopY(xa);
    const yb = deckTopY(xb);
    road.addStrut(xa, ya + 0.2, 0, xb, yb + 0.2, 0, hz - 1.2, 0.4, hz - 1.2, 0.4);
    deckGirder.addStrut(xa, ya - 1.8, 0, xb, yb - 1.8, 0, hz, 1.8, hz, 1.8);
  }

  for (const sign of [-1, 1]) {
    for (const dx of [tx + 170, tx + spec.sideSpanM, tx + spec.sideSpanM + 95, totalHalf - 12]) {
      const px = sign * dx;
      const py = deckTopY(px) - 3.0;
      for (const sz of [-13, 13]) {
        pylonConcrete.addAxisBox(px - 2.6, px + 2.6, FOUNDATION_DEPTH_M, py, sz - 2.6, sz + 2.6);
      }
      pylonConcrete.addAxisBox(px - 2.2, px + 2.2, py - 2.8, py, -15, 15);
    }
  }

  for (const sz of [-(hz + 0.4), hz + 0.4]) {
    greenLights.addAxisBox(-1.5, 1.5, spec.clearanceM - 0.8, spec.clearanceM + 0.5, sz - 0.5, sz + 0.5);
  }

  addPart(group, pylonConcrete, new THREE.MeshStandardMaterial({ color: '#dce1de', roughness: 0.78 }));
  addPart(group, deckGirder, new THREE.MeshStandardMaterial({ color: '#b7beb9', roughness: 0.72 }));
  addPart(group, road, new THREE.MeshStandardMaterial({ color: '#3a3f44', roughness: 0.88 }));
  addPart(group, stays, new THREE.MeshStandardMaterial({ color: '#e8eef2', roughness: 0.4, metalness: 0.45 }));
  addPart(group, redLights, new THREE.MeshBasicMaterial({ color: '#ff3b30' }));
  addPart(group, greenLights, new THREE.MeshBasicMaterial({ color: '#44ff77' }));
  return group;
}

function buildBelleIsleBridge(spec: ConcreteArchBridgeSpec): THREE.Group {
  const group = new THREE.Group();
  const limestone = new MeshBuf();
  const road = new MeshBuf();
  const lamps = new MeshBuf();

  const halfLen = spec.totalLengthM * 0.5; // 321.5 m
  const spanLen = spec.totalLengthM / spec.archCount;
  const hz = spec.deckWidthM * 0.5; // 13 m

  const deckTopY = (x: number): number => {
    const u = Math.min(Math.abs(x) / halfLen, 1);
    return 12.2 - 5.4 * u * u;
  };

  for (let i = 0; i <= spec.archCount; i++) {
    const xP = -halfLen + i * spanLen;
    const yDeck = deckTopY(xP);
    limestone.addAxisBox(xP - 1.65, xP + 1.65, FOUNDATION_DEPTH_M, yDeck - 0.4, -(hz + 0.5), hz + 0.5);
    // Warm limestone lampposts on both parapets
    for (const sz of [-(hz - 0.4), hz - 0.4]) {
      limestone.addAxisBox(xP - 0.18, xP + 0.18, yDeck + 0.9, yDeck + 3.8, sz - 0.18, sz + 0.18);
      lamps.addAxisBox(xP - 0.35, xP + 0.35, yDeck + 3.8, yDeck + 4.3, sz - 0.35, sz + 0.35);
    }
  }

  for (let i = 0; i < spec.archCount; i++) {
    const xa = -halfLen + i * spanLen;
    const xb = xa + spanLen;
    const xm = 0.5 * (xa + xb);
    const yDeckM = deckTopY(xm);
    // Roadway slab & outer stone balustrades
    limestone.addStrut(xa, deckTopY(xa) - 0.45, 0, xb, deckTopY(xb) - 0.45, 0, hz, 0.45, hz, 0.45);
    road.addStrut(xa, deckTopY(xa), 0, xb, deckTopY(xb), 0, hz - 1.2, 0.2, hz - 1.2, 0.2);
    for (const sz of [-(hz - 0.35), hz - 0.35]) {
      limestone.addStrut(xa, deckTopY(xa) + 0.55, sz, xb, deckTopY(xb) + 0.55, sz, 0.35, 0.55, 0.35, 0.55);
    }

    // Segmental concrete arch ribs (6 piecewise parabolic segments per span)
    const archRise = 3.2;
    const springY = yDeckM - 2.3 - archRise;
    const subSegs = 6;
    const halfSpan = spanLen * 0.5 - 1.2;
    for (let s = 0; s < subSegs; s++) {
      const u0 = -1 + (s / subSegs) * 2;
      const u1 = -1 + ((s + 1) / subSegs) * 2;
      const x0 = xm + u0 * halfSpan;
      const x1 = xm + u1 * halfSpan;
      const y0 = springY + archRise * (1 - u0 * u0);
      const y1 = springY + archRise * (1 - u1 * u1);
      // Pair of wide arch barrel ribs across bridge width
      for (const sz of [-hz * 0.48, hz * 0.48]) {
        limestone.addStrut(x0, y0, sz, x1, y1, sz, hz * 0.45, 0.65, hz * 0.45, 0.65);
      }
      // Spandrel wall columns connecting arch to deck
      const xc = 0.5 * (x0 + x1);
      const yc = 0.5 * (y0 + y1);
      for (const sz of [-(hz - 0.8), hz - 0.8]) {
        limestone.addAxisBox(xc - 0.55, xc + 0.55, yc, deckTopY(xc) - 0.5, sz - 0.45, sz + 0.45);
      }
    }
  }

  addPart(group, limestone, new THREE.MeshStandardMaterial({ color: '#cbc4b4', roughness: 0.88 }));
  addPart(group, road, new THREE.MeshStandardMaterial({ color: '#45484c', roughness: 0.9 }));
  addPart(group, lamps, new THREE.MeshBasicMaterial({ color: '#ffe4a8' }));
  return group;
}

export function buildBridgeObject(spec: BridgeSpec, geo: Geo): THREE.Group {
  const [eA, nA] = geo.toLocal(spec.endA);
  const [eB, nB] = geo.toLocal(spec.endB);

  let model: THREE.Group;
  switch (spec.kind) {
    case 'vertical-lift':
      model = buildDuluthAerialLift(spec);
      break;
    case 'suspension':
      model = buildSuspensionBridge(spec);
      break;
    case 'cable-stayed':
      model = buildGordieHowe(spec);
      break;
    case 'concrete-arch':
      model = buildBelleIsleBridge(spec);
      break;
  }

  model.name = spec.id;
  model.position.set(0.5 * (eA + eB), 0, -0.5 * (nA + nB));
  // Local +X runs endA->endB; rotation.y = theta maps (1,0,0) -> (cos(theta), 0, -sin(theta)) = (e, n).
  model.rotation.y = Math.atan2(nB - nA, eB - eA);
  return model;
}

export function buildLakeBridges(lake: LakeId, geo: Geo): THREE.Group | null {
  const specs = GREAT_LAKES_BRIDGES.filter((b) => b.lakes.includes(lake));
  if (specs.length === 0) return null;
  const group = new THREE.Group();
  group.name = `bridges-${lake}`;
  for (const spec of specs) {
    group.add(buildBridgeObject(spec, geo));
  }
  return group;
}
