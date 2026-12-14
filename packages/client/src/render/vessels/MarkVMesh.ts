// Procedural 3D mesh for the US Navy Mark V Special Operations Craft (82 ft deep-V planing hull,
// twin KaMeWa K50S steerable waterjets, raked stealth pilothouse, radar/FLIR mast, and aft CRRC well).
// Ship-local coords: +x starboard, +y up (y=0 static waterline), -z bow, +z stern.
// Split cleanly at z = 0 into foreGroup (z <= 0) and aftGroup (z >= 0) for structural breakup animation.

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

interface HullStation {
  z: number;
  halfDeck: number;
  halfChine: number;
  yKeel: number;
  yChine: number;
  ySheer: number;
}

function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smooth(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** Parametric deep-V planing hull cross-section as a function of longitudinal coordinate `z` (-L/2 bow .. +L/2 stern). */
function evalHullStation(z: number, L: number, B: number, T: number, D: number, deadriseDeg: number): HullStation {
  const halfB = B * 0.5;
  const freeboard = D - T;
  const s = clamp01((z + L * 0.5) / L); // 0 = bow (-L/2), 1 = stern (+L/2)
  const deadriseSlope = Math.tan((deadriseDeg * Math.PI) / 180);

  // Planform width: razor-fine raked stem widening to full beam by ~45% L, slight transom taper aft.
  let halfDeck: number;
  if (s < 0.45) {
    const u = s / 0.45;
    halfDeck = halfB * Math.pow(Math.sin(u * Math.PI * 0.5), 1.15);
  } else {
    const aftT = (s - 0.45) / 0.55;
    halfDeck = halfB * (1 - 0.03 * aftT * aftT);
  }
  halfDeck = Math.max(halfDeck, 0.03);

  const halfChine = Math.max(halfDeck * (s < 0.25 ? 0.82 : 0.91), 0.02);

  // Keel rocker: deep straight planing V aft rising sharply in a wave-piercing bow forefoot.
  const forefootRise = s < 0.28 ? Math.pow((0.28 - s) / 0.28, 1.85) * (T + 0.55) : 0;
  const aftKeelLift = s > 0.72 ? Math.pow((s - 0.72) / 0.28, 1.5) * 0.16 : 0;
  const yKeel = -T + forefootRise + aftKeelLift;

  // 22-deg planing deadrise aft, steeper V forward.
  const localSlope = deadriseSlope * (1 + 0.85 * Math.pow(1 - smooth(s / 0.52), 1.4));
  const ySheer = freeboard - 0.05 + 0.48 * Math.pow(1 - s, 1.8);
  const yChine = Math.min(yKeel + halfChine * localSlope, ySheer - 0.18);

  return { z, halfDeck, halfChine, yKeel, yChine, ySheer };
}

/**
 * Generates an outward-wound, vertex-colored lofted hull shell (sides + bottom) plus solid deck/bulwark
 * geometry across an ascending `z` station array (`stations[0].z` forward to `stations[n-1].z` aft).
 */
function buildHullShell(
  stations: readonly HullStation[],
  bootY: number,
  cBottom: THREE.Color,
  cHull: THREE.Color,
  cStripe: THREE.Color,
): THREE.BufferGeometry {
  // 7 points around hull section from port sheer -> port chine -> port strake -> keel -> stbd strake -> stbd chine -> stbd sheer
  const ringPts = (st: HullStation): [number, number][] => [
    [-st.halfDeck, st.ySheer],
    [-st.halfChine, st.yChine],
    [-st.halfChine * 0.5, st.yKeel + (st.yChine - st.yKeel) * 0.44],
    [0, st.yKeel],
    [st.halfChine * 0.5, st.yKeel + (st.yChine - st.yKeel) * 0.44],
    [st.halfChine, st.yChine],
    [st.halfDeck, st.ySheer],
  ];

  const m = stations.length;
  const n = 7;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];

  for (let i = 0; i < m; i++) {
    const st = stations[i]!;
    const pts = ringPts(st);
    for (let j = 0; j < n; j++) {
      const [x, y] = pts[j]!;
      pos.push(x, y, st.z);
      const isStrake = j === 1 || j === 5;
      const c = y < bootY ? cBottom : isStrake && y < bootY + 0.14 ? cStripe : cHull;
      col.push(c.r, c.g, c.b);
    }
  }

  for (let i = 0; i < m - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      const b = i * n + j + 1;
      const c = (i + 1) * n + j;
      const d = (i + 1) * n + j + 1;
      idx.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** Builds a solid top-facing foredeck loft from `stations[0]` (bow) to `stations[last]` (`z = 0`). */
function buildForeDeckMesh(stations: readonly HullStation[], inset = 0.04, mat: THREE.Material): THREE.Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i]!;
    const hw = Math.max(st.halfDeck - inset, 0.01);
    const yEdge = st.ySheer - 0.02;
    const yCrown = yEdge + 0.07 * clamp01(hw / 2.2);
    pos.push(-hw, yEdge, st.z, 0, yCrown, st.z, hw, yEdge, st.z);
  }
  for (let i = 0; i < stations.length - 1; i++) {
    const b0 = i * 3;
    const b1 = (i + 1) * 3;
    // Deck faces upward (+y): at i->i+1 (+z), j moves -x->+x; (c-a) x (b-a) = (+z) x (+x) = +y
    idx.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
    idx.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Builds the aft recessed well deck, side walkways/coamings, inclined stern launch ramp, and closed transom. */
function buildAftWellAndTransom(
  stations: readonly HullStation[],
  L: number,
  hullMat: THREE.Material,
  deckMat: THREE.Material,
  trimMat: THREE.Material,
  aftGroup: THREE.Group,
): void {
  const n = stations.length;
  const wellHalfW = 1.62;
  const rampStartZ = L * 0.5 - 3.3;

  const coamingPos: number[] = [];
  const coamingIdx: number[] = [];
  const wellPos: number[] = [];
  const wellIdx: number[] = [];

  for (let i = 0; i < n; i++) {
    const st = stations[i]!;
    const hw = Math.max(st.halfDeck - 0.04, wellHalfW + 0.35);
    const inW = Math.min(wellHalfW, hw - 0.32);
    const tRamp = clamp01((st.z - rampStartZ) / (L * 0.5 - rampStartZ));
    const yWell = THREE.MathUtils.lerp(st.ySheer - 0.62, st.yChine * 0.35 + 0.14, smooth(tRamp));
    const ySheer = st.ySheer - 0.02;

    // 4 points port side: outer-top, inner-top, inner-well-lip, center -> mirror for stbd
    coamingPos.push(
      -hw, ySheer, st.z,
      -inW, ySheer + 0.08, st.z,
      -inW, yWell, st.z,
      inW, yWell, st.z,
      inW, ySheer + 0.08, st.z,
      hw, ySheer, st.z,
    );

    wellPos.push(-inW, yWell + 0.01, st.z, 0, yWell + 0.01, st.z, inW, yWell + 0.01, st.z);
  }

  for (let i = 0; i < n - 1; i++) {
    const a0 = i * 6;
    const b0 = (i + 1) * 6;
    // Port top gunwale walk: 0->1 (+x), port inner wall: 1->2 (-y), stbd inner wall: 3->4 (+y), stbd top walk: 4->5 (+x)
    for (const j of [0, 1, 3, 4]) {
      coamingIdx.push(a0 + j, b0 + j, a0 + j + 1, a0 + j + 1, b0 + j, b0 + j + 1);
    }
    const w0 = i * 3;
    const w1 = (i + 1) * 3;
    wellIdx.push(w0, w1, w0 + 1, w0 + 1, w1, w1 + 1);
    wellIdx.push(w0 + 1, w1 + 1, w0 + 2, w0 + 2, w1 + 1, w1 + 2);
  }

  const coamGeo = new THREE.BufferGeometry();
  coamGeo.setAttribute('position', new THREE.Float32BufferAttribute(coamingPos, 3));
  coamGeo.setIndex(coamingIdx);
  coamGeo.computeVertexNormals();
  aftGroup.add(new THREE.Mesh(coamGeo, hullMat));

  const wellGeo = new THREE.BufferGeometry();
  wellGeo.setAttribute('position', new THREE.Float32BufferAttribute(wellPos, 3));
  wellGeo.setIndex(wellIdx);
  wellGeo.computeVertexNormals();
  aftGroup.add(new THREE.Mesh(wellGeo, deckMat));

  // Transom bulkhead (+z face) at z = +L/2.
  const stern = stations[n - 1]!;
  const wellSternY = stern.yChine * 0.35 + 0.14;
  const inW = Math.min(wellHalfW, stern.halfDeck - 0.36);
  const trPts = new THREE.Shape();
  trPts.moveTo(-stern.halfDeck, stern.ySheer);
  trPts.lineTo(-inW, stern.ySheer + 0.06);
  trPts.lineTo(-inW, wellSternY);
  trPts.lineTo(inW, wellSternY);
  trPts.lineTo(inW, stern.ySheer + 0.06);
  trPts.lineTo(stern.halfDeck, stern.ySheer);
  trPts.lineTo(stern.halfChine, stern.yChine);
  trPts.lineTo(stern.halfChine * 0.5, stern.yKeel + (stern.yChine - stern.yKeel) * 0.44);
  trPts.lineTo(0, stern.yKeel);
  trPts.lineTo(-stern.halfChine * 0.5, stern.yKeel + (stern.yChine - stern.yKeel) * 0.44);
  trPts.lineTo(-stern.halfChine, stern.yChine);
  trPts.closePath();

  const trGeo = new THREE.ExtrudeGeometry(trPts, { depth: 0.14, bevelEnabled: false });
  trGeo.translate(0, 0, stern.z - 0.14);
  trGeo.computeVertexNormals();
  aftGroup.add(new THREE.Mesh(trGeo, hullMat));

  // Heavy-duty black D-fender rub-rail along port & stbd sheerlines for aft stations.
  for (const side of [-1, 1]) {
    for (let i = 0; i < n - 1; i++) {
      const a = stations[i]!;
      const b = stations[i + 1]!;
      const p0 = new THREE.Vector3(side * (a.halfDeck + 0.03), a.ySheer - 0.06, a.z);
      const p1 = new THREE.Vector3(side * (b.halfDeck + 0.03), b.ySheer - 0.06, b.z);
      aftGroup.add(strutBetween(p0, p1, 0.065, 0.065, trimMat, 6));
    }
  }
}

const UP_VEC = new THREE.Vector3(0, 1, 0);

function strutBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rBot: number,
  rTop: number,
  mat: THREE.Material,
  segs = 8,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, Math.max(dir.length(), 1e-4), segs), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_VEC, dir.normalize());
  return mesh;
}

function addBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  parent: THREE.Object3D,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y + h * 0.5, z);
  parent.add(m);
  return m;
}

function makeBowNumberDecal(text: string): THREE.Mesh | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#dde3e8';
    ctx.font = '700 72px system-ui,sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 66);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(2.1, 0.52),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
}

/** Builds a tactical weapon mount pedestal + cradle + barrel silhouette on deck at `(x, yBase, z)`. */
function addWeaponStation(
  x: number,
  yBase: number,
  z: number,
  aimForwardSign: -1 | 1,
  matDark: THREE.Material,
  parent: THREE.Group,
): void {
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.85, 10), matDark);
  ped.position.set(x, yBase + 0.425, z);
  parent.add(ped);

  const shield = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 0.08), matDark);
  shield.position.set(x, yBase + 0.92, z + aimForwardSign * 0.08);
  parent.add(shield);

  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.55), matDark);
  receiver.position.set(x, yBase + 0.94, z + aimForwardSign * 0.14);
  parent.add(receiver);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.92, 8), matDark);
  barrel.rotation.x = Math.PI * 0.5;
  barrel.position.set(x, yBase + 0.96, z + aimForwardSign * 0.65);
  parent.add(barrel);
}

/** Builds the carried Combat Rubber Raiding Craft (CRRC) on the aft well deck. */
function addCrrcBoat(zCenter: number, yDeck: number, matTube: THREE.Material, matDark: THREE.Material, parent: THREE.Group): void {
  const tubeR = 0.25;
  const halfW = 0.72;
  const halfL = 1.65;

  // Starboard & port sponson tubes + angled bow tubes
  for (const side of [-1, 1]) {
    const pStern = new THREE.Vector3(side * halfW, yDeck + tubeR, zCenter + halfL);
    const pMid = new THREE.Vector3(side * halfW, yDeck + tubeR, zCenter - halfL * 0.45);
    const pBow = new THREE.Vector3(0, yDeck + tubeR * 1.15, zCenter - halfL);
    parent.add(strutBetween(pStern, pMid, tubeR, tubeR, matTube, 10));
    parent.add(strutBetween(pMid, pBow, tubeR, tubeR * 0.82, matTube, 10));

    const cap = new THREE.Mesh(new THREE.SphereGeometry(tubeR, 10, 8), matTube);
    cap.position.copy(pStern);
    parent.add(cap);
  }
  const bowCap = new THREE.Mesh(new THREE.SphereGeometry(tubeR * 0.86, 10, 8), matTube);
  bowCap.position.set(0, yDeck + tubeR * 1.15, zCenter - halfL);
  parent.add(bowCap);

  // Dark slatted floor + stern transom + stowed outboard motor
  addBox(halfW * 1.85, 0.12, halfL * 1.5, matDark, 0, yDeck + 0.04, zCenter + 0.2, parent);
  addBox(halfW * 1.75, 0.42, 0.08, matDark, 0, yDeck + 0.08, zCenter + halfL - 0.12, parent);
  addBox(0.24, 0.45, 0.36, matDark, 0, yDeck + 0.25, zCenter + halfL + 0.08, parent);
}

export function buildMarkVMesh(def: VesselDefinition): VesselMeshInfo {
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const deadriseDeg = def.planing?.deadriseDeg ?? 22;
  const vis = def.visual;

  const std = (c: THREE.ColorRepresentation, rough = 0.65, metal = 0.25) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

  const cHull = new THREE.Color(vis.hullColor);
  const cBottom = new THREE.Color(vis.bottomColor);
  const cStripe = new THREE.Color('#1a1e22');

  const mHull = std(vis.hullColor, 0.56, 0.32);
  const mHullVertex = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.28 });
  const mDeck = std(vis.deckColor, 0.88, 0.08);
  const mHouse = std(vis.houseColor, 0.52, 0.28);
  const mTrim = std(vis.trimColor ?? '#202428', 0.62, 0.22);
  const mGlass = std('#101922', 0.08, 0.72);
  const mBlack = std('#16191c', 0.65, 0.25);
  const mTube = std('#292d31', 0.75, 0.08);
  const mRadome = std('#d8dde2', 0.38, 0.12);

  const designT = def.dimensions.designDraft ?? T;
  const bootY = Math.max(0.12, designT - T + 0.12);

  const g = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  g.add(foreGroup, aftGroup);

  // Sample hull stations densely near bow (-L/2), guaranteed exact split station at z = 0, and aft to +L/2.
  const zAll: number[] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const z = -L * 0.5 + L * (0.5 - 0.5 * Math.cos(Math.PI * t));
    if (Math.abs(z) > 0.01) zAll.push(z);
  }
  const foreStations = [...zAll.filter((z) => z < 0), 0].map((z) => evalHullStation(z, L, B, T, D, deadriseDeg));
  const aftStations = [0, ...zAll.filter((z) => z > 0)].map((z) => evalHullStation(z, L, B, T, D, deadriseDeg));

  // Hull shell + foredeck (foreGroup) + aft mission well/transom (aftGroup).
  foreGroup.add(new THREE.Mesh(buildHullShell(foreStations, bootY, cBottom, cHull, cStripe), mHullVertex));
  foreGroup.add(buildForeDeckMesh(foreStations, 0.04, mDeck));
  aftGroup.add(new THREE.Mesh(buildHullShell(aftStations, bootY, cBottom, cHull, cStripe), mHullVertex));
  buildAftWellAndTransom(aftStations, L, mHull, mDeck, mBlack, aftGroup);

  // Fore gunwale rubber D-fender rub-rail & low black bow stanchion rails.
  for (const side of [-1, 1]) {
    for (let i = 0; i < foreStations.length - 1; i++) {
      const a = foreStations[i]!;
      const b = foreStations[i + 1]!;
      const p0 = new THREE.Vector3(side * (a.halfDeck + 0.03), a.ySheer - 0.06, a.z);
      const p1 = new THREE.Vector3(side * (b.halfDeck + 0.03), b.ySheer - 0.06, b.z);
      foreGroup.add(strutBetween(p0, p1, 0.06, 0.06, mBlack, 6));
      if (a.z >= -L * 0.45 && b.z <= -4.9 && i % 2 === 0) {
        const r0 = new THREE.Vector3(side * Math.max(a.halfDeck - 0.14, 0.1), a.ySheer + 0.42, a.z);
        const r1 = new THREE.Vector3(side * Math.max(b.halfDeck - 0.14, 0.1), b.ySheer + 0.42, b.z);
        foreGroup.add(strutBetween(r0, r1, 0.024, 0.024, mBlack, 6));
        foreGroup.add(
          strutBetween(new THREE.Vector3(r0.x, a.ySheer - 0.02, a.z), r0, 0.02, 0.02, mBlack, 6),
        );
      }
    }
  }

  // Foredeck hardware: anchor cleat, low hatch, forward 50-cal pedestal gun mount, and hull markings.
  const stBow = evalHullStation(-9.6, L, B, T, D, deadriseDeg);
  const stGun = evalHullStation(-7.8, L, B, T, D, deadriseDeg);
  addBox(0.55, 0.12, 0.45, mBlack, 0, stBow.ySheer + 0.02, -9.8, foreGroup);
  addBox(1.15, 0.14, 1.05, mTrim, 0, stBow.ySheer + 0.01, -9.0, foreGroup);
  addWeaponStation(0, stGun.ySheer + 0.02, -7.8, -1, mBlack, foreGroup);

  const stLabel = evalHullStation(-8.2, L, B, T, D, deadriseDeg);
  for (const side of [-1, 1]) {
    const decal = makeBowNumberDecal('MK V');
    if (decal) {
      const dx = side * (stLabel.halfDeck * 0.92 + 0.08);
      decal.position.set(dx, stLabel.ySheer - 0.38, -8.2);
      decal.rotation.y = side * (Math.PI * 0.5 - 0.24);
      foreGroup.add(decal);
    }
  }

  // Stealth raked tactical pilothouse (foreGroup: z = -5.2 .. -0.04, plus open aft crew shelter extension z = 0 .. +1.05 in aftGroup).
  const houseBaseY = evalHullStation(-2.2, L, B, T, D, deadriseDeg).ySheer - 0.04;
  const houseH = 1.65;
  const baseHalfW = 1.72;
  const topHalfW = 1.48;
  const zNoseBot = -5.25;
  const zNoseTop = -3.95;
  const zAftFore = -0.02;

  // Main aluminum house cabin (lofted angular stealth prism so front bulkhead rakes crisply aft).
  const housePos = new Float32Array([
    // Port outer wall
    -baseHalfW, houseBaseY, zNoseBot,
    -baseHalfW, houseBaseY, zAftFore,
    -topHalfW, houseBaseY + houseH, zAftFore,
    -topHalfW, houseBaseY + houseH, zNoseTop,
    // Starboard outer wall
    baseHalfW, houseBaseY, zAftFore,
    baseHalfW, houseBaseY, zNoseBot,
    topHalfW, houseBaseY + houseH, zNoseTop,
    topHalfW, houseBaseY + houseH, zAftFore,
    // Raked front windshield/brow lower coaming + upper glass slope
    -baseHalfW, houseBaseY, zNoseBot,
    baseHalfW, houseBaseY, zNoseBot,
    topHalfW, houseBaseY + houseH, zNoseTop,
    -topHalfW, houseBaseY + houseH, zNoseTop,
    // Flat roof
    -topHalfW, houseBaseY + houseH, zNoseTop,
    topHalfW, houseBaseY + houseH, zNoseTop,
    topHalfW, houseBaseY + houseH, zAftFore,
    -topHalfW, houseBaseY + houseH, zAftFore,
  ]);
  const houseIdx = [
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
    8, 10, 9, 8, 11, 10,
    12, 14, 13, 12, 15, 14,
  ];
  const houseGeo = new THREE.BufferGeometry();
  houseGeo.setAttribute('position', new THREE.BufferAttribute(housePos, 3));
  houseGeo.setIndex(houseIdx);
  houseGeo.computeVertexNormals();
  foreGroup.add(new THREE.Mesh(houseGeo, mHouse));

  // Raked tinted armored windshield overlay panes + vertical mullions.
  const wsLowY = houseBaseY + 0.56;
  const wsHighY = houseBaseY + houseH - 0.16;
  const zWsLo = THREE.MathUtils.lerp(zNoseBot, zNoseTop, 0.56 / houseH) - 0.03;
  const zWsHi = THREE.MathUtils.lerp(zNoseBot, zNoseTop, (houseH - 0.16) / houseH) - 0.03;
  const hwWsLo = THREE.MathUtils.lerp(baseHalfW, topHalfW, 0.56 / houseH) * 0.9;
  const hwWsHi = THREE.MathUtils.lerp(baseHalfW, topHalfW, (houseH - 0.16) / houseH) * 0.9;
  const wsGeo = new THREE.BufferGeometry();
  wsGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -hwWsLo, wsLowY, zWsLo,
        hwWsLo, wsLowY, zWsLo,
        hwWsHi, wsHighY, zWsHi,
        -hwWsHi, wsHighY, zWsHi,
      ],
      3,
    ),
  );
  wsGeo.setIndex([0, 2, 1, 0, 3, 2]);
  wsGeo.computeVertexNormals();
  foreGroup.add(new THREE.Mesh(wsGeo, mGlass));

  for (const frac of [-0.92, -0.32, 0.32, 0.92]) {
    const pLo = new THREE.Vector3(frac * hwWsLo, wsLowY, zWsLo - 0.015);
    const pHi = new THREE.Vector3(frac * hwWsHi, wsHighY, zWsHi - 0.015);
    foreGroup.add(strutBetween(pLo, pHi, 0.045, 0.045, mTrim, 6));
  }

  // Side tactical cabin windows & roof grab-rails.
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 2.35), mGlass);
    sideGlass.position.set(side * (THREE.MathUtils.lerp(baseHalfW, topHalfW, 0.65) + 0.01), houseBaseY + 1.08, -2.0);
    sideGlass.rotation.z = -side * 0.14;
    foreGroup.add(sideGlass);
    addBox(0.05, 0.06, 3.6, mBlack, side * (topHalfW - 0.12), houseBaseY + houseH + 0.02, -2.0, foreGroup);
  }

  // Aft open troop-shelter canopy & shock-seat coaming (aftGroup: z = 0.02 .. +1.25).
  addBox(topHalfW * 2, 0.14, 1.25, mHouse, 0, houseBaseY + houseH - 0.14, 0.64, aftGroup);
  for (const side of [-1, 1]) {
    addBox(0.24, houseH - 0.14, 1.25, mHouse, side * (baseHalfW - 0.14), houseBaseY, 0.64, aftGroup);
    // Side engine-room air intake louver pods
    addBox(0.22, 0.55, 1.9, mTrim, side * (baseHalfW + 0.06), houseBaseY + 0.08, 2.4, aftGroup);
    // Mid-aft gunwale weapon stations (port & starboard)
    const stMid = evalHullStation(2.8, L, B, T, D, deadriseDeg);
    addWeaponStation(side * (stMid.halfDeck - 0.34), stMid.ySheer + 0.08, 2.8, 1, mBlack, aftGroup);
  }

  // Aft-raked stealth aluminum tactical mast on pilothouse roof (foreGroup, z = -1.65 m).
  const roofY = houseBaseY + houseH;
  const mastBaseZ = -1.65;
  const mastTopY = roofY + 2.65;
  const mastTopZ = -0.65;
  for (const side of [-1, 1]) {
    const pFoot = new THREE.Vector3(side * 0.88, roofY, mastBaseZ);
    const pTop = new THREE.Vector3(side * 0.42, mastTopY, mastTopZ);
    const pStay = new THREE.Vector3(side * 0.72, roofY, mastBaseZ + 1.35);
    const pMid = pFoot.clone().lerp(pTop, 0.55);
    foreGroup.add(strutBetween(pFoot, pTop, 0.055, 0.042, mHouse, 8));
    foreGroup.add(strutBetween(pStay, pMid, 0.036, 0.032, mHouse, 6));
    // Slender whip antennas angled aft
    const pAntBase = new THREE.Vector3(side * 0.66, roofY, -0.35);
    const pAntTip = new THREE.Vector3(side * 0.78, roofY + 3.4, 0.55);
    foreGroup.add(strutBetween(pAntBase, pAntTip, 0.018, 0.006, mBlack, 6));
  }
  // Mast yardarm, radar scanner bar, FLIR turret ball, SATCOM radome, and navigation lights.
  addBox(1.55, 0.07, 0.24, mHouse, 0, mastTopY - 0.85, mastBaseZ + 0.52, foreGroup);
  addBox(0.95, 0.08, 0.55, mHouse, 0, mastTopY - 0.04, mastTopZ, foreGroup);
  addBox(1.22, 0.14, 0.22, mRadome, 0, mastTopY + 0.1, mastTopZ, foreGroup); // Furuno radar scanner

  const flir = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), mBlack);
  flir.position.set(0, mastTopY - 0.62, mastBaseZ + 0.34);
  foreGroup.add(flir);

  const satcom = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.28, 12), mRadome);
  satcom.position.set(0, roofY + 0.14, -2.95);
  foreGroup.add(satcom);

  const navPort = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff3838' }));
  navPort.position.set(-0.82, mastTopY - 0.78, mastBaseZ + 0.44);
  const navStbd = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#38ff7a' }));
  navStbd.position.set(0.82, mastTopY - 0.78, mastBaseZ + 0.44);
  const navMast = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), new THREE.MeshBasicMaterial({ color: '#fff7d6' }));
  navMast.position.set(0, mastTopY + 0.36, mastTopZ);
  foreGroup.add(navPort, navStbd, navMast);

  // Carried CRRC / Zodiac inflatable inside the open aft well deck (aftGroup, z = +5.8 m).
  const wellFloorY = evalHullStation(5.8, L, B, T, D, deadriseDeg).ySheer - 0.61;
  addCrrcBoat(5.8, wellFloorY, mTube, mBlack, aftGroup);

  // Twin transom KaMeWa K50S steerable waterjet nozzles (`rudders[]` animate visually with rudder angle).
  const sternSt = aftStations[aftStations.length - 1]!;
  const jetY = -0.18;
  const jetZ = sternSt.z + 0.04;
  const rudders: THREE.Object3D[] = def.driveUnits.map((du) => {
    // Fixed hull transom intake flange
    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.28, 14), mTrim);
    flange.rotation.x = Math.PI * 0.5;
    flange.position.set(du.y, jetY, sternSt.z - 0.06);
    aftGroup.add(flange);

    // Rotating steering nozzle & reverse bucket
    const pivot = new THREE.Object3D();
    pivot.position.set(du.y, jetY, jetZ);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.29, 0.78, 12), mHull);
    nozzle.rotation.x = Math.PI * 0.5;
    nozzle.position.z = 0.38;
    pivot.add(nozzle);

    const bucket = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, 0.34), mBlack);
    bucket.position.set(0, 0.2, 0.62);
    pivot.add(bucket);

    aftGroup.add(pivot);
    return pivot;
  });

  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  const bridgeBaseY = evalHullStation(-5.4, L, B, T, D, deadriseDeg).ySheer;
  const bridgeEye = new THREE.Vector3(0, bridgeBaseY + 1.56, -5.45);

  return { defId: def.id, length: L, draft: T, group: g, foreGroup, aftGroup, bridgeEye, rudders };
}
