// Procedural Great Lakes freighter hulls built from vessel dimensions, split cleanly into
// foreGroup (z <= 0) and aftGroup (z >= 0) so midship structural breakup animates seamlessly.
// Bow points to -Z (north at heading 0).

import * as THREE from 'three';
import type { VesselDefinition } from '../../sim/vessel/VesselDefinition';

export interface VesselMeshInfo {
  defId: string;
  group: THREE.Group;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  /** Eye position on the bridge in local coords. */
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
}

type RingPt = readonly [x: number, fwd: number];

function bowTaperShape(L: number, B: number, startFrac: number, inset = 0): THREE.Shape {
  const hb = B / 2 - inset;
  const start = L * startFrac;
  const bow = L / 2 - inset;
  const s = new THREE.Shape();
  s.moveTo(-hb, start);
  s.lineTo(hb, start);
  s.bezierCurveTo(hb, start + (bow - start) * 0.55, hb * 0.35, bow, 0, bow);
  s.bezierCurveTo(-hb * 0.35, bow, -hb, start + (bow - start) * 0.55, -hb, start);
  return s;
}

/** Open U-shaped bow bulwark rail (no wall across the aft break). */
function bowBulwarkShape(L: number, B: number, startFrac: number, wall = 0.28): THREE.Shape {
  const hb = B / 2;
  const hbIn = hb - wall;
  const start = L * startFrac;
  const bow = L / 2;
  const bowIn = bow - wall * 1.4;
  const s = new THREE.Shape();
  s.moveTo(-hb, start);
  s.bezierCurveTo(-hb, start + (bow - start) * 0.55, -hb * 0.35, bow, 0, bow);
  s.bezierCurveTo(hb * 0.35, bow, hb, start + (bow - start) * 0.55, hb, start);
  s.lineTo(hbIn, start);
  s.bezierCurveTo(hbIn, start + (bowIn - start) * 0.55, hbIn * 0.35, bowIn, 0, bowIn);
  s.bezierCurveTo(-hbIn * 0.35, bowIn, -hbIn, start + (bowIn - start) * 0.55, -hbIn, start);
  s.closePath();
  return s;
}

function foreHullShape(L: number, B: number, inset = 0): THREE.Shape {
  const hb = B / 2 - inset;
  const bowStart = L * 0.28;
  const bow = L / 2 - inset;
  const s = new THREE.Shape();
  s.moveTo(-hb, 0);
  s.lineTo(hb, 0);
  s.lineTo(hb, bowStart);
  s.bezierCurveTo(hb, bowStart + (bow - bowStart) * 0.55, hb * 0.35, bow, 0, bow);
  s.bezierCurveTo(-hb * 0.35, bow, -hb, bowStart + (bow - bowStart) * 0.55, -hb, bowStart);
  s.lineTo(-hb, 0);
  return s;
}

function aftHullShape(L: number, B: number, cruiserStern: boolean, inset = 0): THREE.Shape {
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const s = new THREE.Shape();
  if (cruiserStern) {
    const taper = -L * 0.34;
    s.moveTo(-hb, 0);
    s.lineTo(hb, 0);
    s.lineTo(hb, taper);
    s.bezierCurveTo(hb, taper + (stern - taper) * 0.62, hb * 0.48, stern, 0, stern);
    s.bezierCurveTo(-hb * 0.48, stern, -hb, taper + (stern - taper) * 0.62, -hb, taper);
    s.lineTo(-hb, 0);
  } else {
    s.moveTo(-hb * 0.92, stern);
    s.lineTo(hb * 0.92, stern);
    s.quadraticCurveTo(hb, stern, hb, stern + 2);
    s.lineTo(hb, 0);
    s.lineTo(-hb, 0);
    s.lineTo(-hb, stern + 2);
    s.quadraticCurveTo(-hb, stern, -hb * 0.92, stern);
  }
  return s;
}

/** CCW ring in (x = stbd, fwd = forward) for a faceted V-front lake-carrier house. */
function facetedHouseRing(
  centerFwd: number,
  halfW: number,
  aftOff: number,
  shoulderOff: number,
  cheekOff: number,
  noseOff: number,
  noseHalfW: number,
): RingPt[] {
  return [
    [-halfW, centerFwd + aftOff],
    [halfW, centerFwd + aftOff],
    [halfW, centerFwd + shoulderOff],
    [halfW * 0.72, centerFwd + cheekOff],
    [noseHalfW, centerFwd + noseOff],
    [-noseHalfW, centerFwd + noseOff],
    [-halfW * 0.72, centerFwd + cheekOff],
    [-halfW, centerFwd + shoulderOff],
  ];
}

function ringToShape(pts: readonly RingPt[]): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0]![0], pts[0]![1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i]![0], pts[i]![1]);
  s.closePath();
  return s;
}

/** Lofted side-wall shell between two matching CCW rings at y0 -> y1 (for forward-raked glass). */
function loftedFrustum(
  lower: readonly RingPt[],
  upper: readonly RingPt[],
  y0: number,
  y1: number,
  mat: THREE.Material,
): THREE.Mesh {
  const n = lower.length;
  const positions = new Float32Array(n * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const [x00, f00] = lower[i]!;
    const [x10, f10] = lower[j]!;
    const [x01, f01] = upper[i]!;
    const [x11, f11] = upper[j]!;

    const base = i * 4;
    const verts: Array<[number, number, number]> = [
      [x00, y0, -f00],
      [x10, y0, -f10],
      [x01, y1, -f01],
      [x11, y1, -f11],
    ];
    verts.forEach(([vx, vy, vz], k) => {
      positions[(base + k) * 3] = vx;
      positions[(base + k) * 3 + 1] = vy;
      positions[(base + k) * 3 + 2] = vz;
    });
    // Outward CCW winding when ring is CCW in (x, fwd) -> Three (x, -z).
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Places angled/vertical mullion posts along specific edges of a lofted window band. */
function addMullions(
  lower: readonly RingPt[],
  upper: readonly RingPt[],
  y0: number,
  y1: number,
  edgeCounts: Record<number, number>,
  mat: THREE.Material,
  parent: THREE.Group,
  thickness = 0.14,
): void {
  const n = lower.length;
  const pLo = new THREE.Vector3();
  const pHi = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  for (const [edgeStr, count] of Object.entries(edgeCounts)) {
    const i = Number(edgeStr);
    const j = (i + 1) % n;
    const [lx0, lf0] = lower[i]!;
    const [lx1, lf1] = lower[j]!;
    const [ux0, uf0] = upper[i]!;
    const [ux1, uf1] = upper[j]!;

    for (let s = 0; s <= count; s++) {
      const t = s / count;
      pLo.set(lx0 + (lx1 - lx0) * t, y0, -(lf0 + (lf1 - lf0) * t));
      pHi.set(ux0 + (ux1 - ux0) * t, y1, -(uf0 + (uf1 - uf0) * t));
      dir.subVectors(pHi, pLo);
      const len = dir.length();
      const post = new THREE.Mesh(new THREE.BoxGeometry(thickness, len, thickness), mat);
      post.position.copy(pLo).addScaledVector(dir, 0.5);
      post.quaternion.setFromUnitVectors(up, dir.normalize());
      parent.add(post);
    }
  }
}

function extrudeHull(shape: THREE.Shape, height: number, y0: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 16 });
  geo.rotateX(-Math.PI / 2); // shape +y (forward) -> -z ; extrusion -> +y
  geo.translate(0, y0, 0);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

export function buildVesselMesh(def: VesselDefinition): VesselMeshInfo {
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const vis = def.visual;
  const isFitz = vis.style === 'fitzgerald';
  const freeboard = D - T;
  const std = (c: string, rough = 0.7, metal = 0.2) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

  const mHull = std(vis.hullColor, 0.6, 0.3);
  const mBottom = std(vis.bottomColor, 0.7, 0.2);
  const mDeck = std(vis.deckColor, 0.85, 0.1);
  const mHouse = std(vis.houseColor, 0.5, 0.1);
  const mTrim = std(vis.trimColor ?? vis.houseColor, 0.45, 0.1);
  const mGlass = std('#1a2632', 0.12, 0.65);
  const mStack = std(vis.stackColor, 0.5, 0.2);
  const mBand = std(vis.stackBandColor ?? '#8c1d18', 0.5, 0.2);
  const mBlack = std('#16181a', 0.6, 0.2);
  const mRoof = std('#2e363e', 0.8, 0.15);
  const mHatch = std('#7a4a35', 0.75, 0.2);

  const g = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  g.add(foreGroup, aftGroup);

  const boot = 0.35;
  const parts: Array<[THREE.Group, THREE.Shape, THREE.Shape]> = [
    [foreGroup, foreHullShape(L, B), foreHullShape(L, B, 0.25)],
    [aftGroup, aftHullShape(L, B, isFitz), aftHullShape(L, B, isFitz, 0.25)],
  ];
  for (const [part, outer, inner] of parts) {
    part.add(extrudeHull(outer, T + boot, -T, mBottom));
    part.add(extrudeHull(outer, freeboard - boot, boot, mHull));
    part.add(extrudeHull(inner, 0.06, freeboard, mDeck));
  }

  const deckY = freeboard;
  let bridgeEye: THREE.Vector3;

  if (isFitz) {
    bridgeEye = populateFitzgerald(
      L,
      B,
      deckY,
      vis.hatchCount ?? 21,
      foreGroup,
      aftGroup,
      { mHull, mDeck, mHouse, mTrim, mGlass, mStack, mBand, mBlack, mRoof, mHatch },
    );
  } else {
    bridgeEye = populateStandardLaker(
      L,
      B,
      D,
      deckY,
      foreGroup,
      aftGroup,
      { mHouse, mGlass, mStack, mBlack, mHatch },
    );
  }

  // Rudders (aftGroup).
  const rudders: THREE.Object3D[] = def.driveUnits.map((du) => {
    const pivot = new THREE.Object3D();
    pivot.position.set(du.y, -T + du.rudder.span / 2, L / 2 - (isFitz ? 2.5 : 0.6));
    const chord = du.rudder.area / du.rudder.span;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, du.rudder.span, chord), mBlack);
    blade.position.z = chord / 2;
    pivot.add(blade);
    aftGroup.add(pivot);
    return pivot;
  });

  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return { defId: def.id, group: g, foreGroup, aftGroup, bridgeEye, rudders };
}

function populateStandardLaker(
  L: number,
  B: number,
  D: number,
  deckY: number,
  foreGroup: THREE.Group,
  aftGroup: THREE.Group,
  m: Record<'mHouse' | 'mGlass' | 'mStack' | 'mBlack' | 'mHatch', THREE.Material>,
): THREE.Vector3 {
  const fwdHouseL = THREE.MathUtils.clamp(L * 0.08, 6, 12);
  const aftHouseL = THREE.MathUtils.clamp(L * 0.11, 9, 17);
  const fwdHouseZ = -(L / 2 - (fwdHouseL * 0.8 + 4));
  const aftHouseZ = L / 2 - (aftHouseL * 0.55 + 2);
  const deckH = THREE.MathUtils.clamp(D * 0.45, 2.4, 3.6);

  foreGroup.add(box(B * 0.72, deckH, fwdHouseL, m.mHouse, 0, deckY, fwdHouseZ + 0.5));
  foreGroup.add(box(B * 0.62, deckH, fwdHouseL * 0.75, m.mHouse, 0, deckY + deckH, fwdHouseZ));
  foreGroup.add(box(B * 0.625, deckH * 0.38, fwdHouseL * 0.76, m.mGlass, 0, deckY + deckH * 1.42, fwdHouseZ));
  foreGroup.add(box(B * 0.66, 0.18, fwdHouseL * 0.8, m.mBlack, 0, deckY + deckH * 2, fwdHouseZ));
  const mastH = THREE.MathUtils.clamp(L * 0.06, 4.5, 9);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, mastH, 8), m.mBlack);
  mast.position.set(0, deckY + deckH * 2 + mastH / 2, fwdHouseZ + 1.5);
  foreGroup.add(mast);

  const stackR = THREE.MathUtils.clamp(B * 0.095, 1.0, 1.8);
  const stackH = THREE.MathUtils.clamp(D * 0.65, 3.8, 6.2);
  aftGroup.add(box(B * 0.86, deckH * 1.15, aftHouseL, m.mHouse, 0, deckY, aftHouseZ));
  aftGroup.add(box(B * 0.52, deckH * 0.85, aftHouseL * 0.55, m.mHouse, 0, deckY + deckH * 1.15, aftHouseZ + 1));
  const stackBaseY = deckY + deckH * 2;
  const stack = new THREE.Mesh(new THREE.CylinderGeometry(stackR * 0.85, stackR, stackH, 20), m.mStack);
  stack.position.set(0, stackBaseY + stackH / 2, aftHouseZ + 2);
  aftGroup.add(stack);
  const stackTop = new THREE.Mesh(new THREE.CylinderGeometry(stackR * 0.87, stackR * 0.87, 0.7, 20), m.mBlack);
  stackTop.position.set(0, stackBaseY + stackH - 0.34, aftHouseZ + 2);
  aftGroup.add(stackTop);

  const hatchStart = fwdHouseZ + fwdHouseL * 0.6 + 2;
  const hatchEnd = aftHouseZ - aftHouseL * 0.55 - 2;
  const n = Math.max(2, Math.floor((hatchEnd - hatchStart) / 6.0));
  const pitch = (hatchEnd - hatchStart) / n;
  for (let i = 0; i < n; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    (z < 0 ? foreGroup : aftGroup).add(box(B * 0.62, 0.5, pitch * 0.72, m.mHatch, 0, deckY, z));
  }

  return new THREE.Vector3(0, deckY + deckH * 1.62, fwdHouseZ - fwdHouseL * 0.32);
}

function populateFitzgerald(
  L: number,
  B: number,
  deckY: number,
  hatchCount: number,
  foreGroup: THREE.Group,
  aftGroup: THREE.Group,
  m: Record<
    'mHull' | 'mDeck' | 'mHouse' | 'mTrim' | 'mGlass' | 'mStack' | 'mBand' | 'mBlack' | 'mRoof' | 'mHatch',
    THREE.Material
  >,
): THREE.Vector3 {
  // 1. Raised forecastle (forward 35% -> stem) with hollow white bow bulwark, windlass & jackstaff.
  const fcH = 3.0;
  foreGroup.add(extrudeHull(bowTaperShape(L, B, 0.35), fcH, deckY, m.mHull));
  foreGroup.add(extrudeHull(bowTaperShape(L, B, 0.35, 0.25), 0.08, deckY + fcH, m.mDeck));

  const fcY = deckY + fcH;
  foreGroup.add(extrudeHull(bowBulwarkShape(L, B, 0.35, 0.28), 1.05, fcY, m.mTrim));
  foreGroup.add(box(3.4, 1.3, 2.2, m.mBlack, 0, fcY, -(L / 2 - 7.5))); // anchor windlass

  const jackstaff = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 5.4, 8), m.mTrim);
  jackstaff.position.set(0, fcY + 2.7, -L / 2 + 1.0);
  foreGroup.add(jackstaff);

  // 2. Single streamlined V-front Texas deckhouse with mullioned panoramic windows + forward deck dodger.
  const fwdCenterFwd = L / 2 - 21.5; // positive forward coordinate -> z = -fwdCenterFwd
  const fwdZ = -fwdCenterFwd;
  const txH = 2.95;
  const txRing = facetedHouseRing(fwdCenterFwd, B * 0.35, -6.5, 1.5, 4.5, 6.2, B * 0.13);
  const txShape = ringToShape(txRing);
  foreGroup.add(extrudeHull(txShape, txH, fcY, m.mHouse));
  // Texas-deck window band + vertical mullions across the 5 forward facets & aft sides.
  const txWinRing = facetedHouseRing(fwdCenterFwd, B * 0.353, -6.55, 1.5, 4.53, 6.25, B * 0.132);
  foreGroup.add(loftedFrustum(txWinRing, txWinRing, fcY + 1.25, fcY + 2.15, m.mGlass));
  addMullions(txWinRing, txWinRing, fcY + 1.25, fcY + 2.15, { 1: 4, 2: 2, 3: 3, 4: 4, 5: 3, 6: 2, 7: 4 }, m.mTrim, foreGroup);
  // Roof overhang & Texas forward walk-around dodger rail.
  const txRoofRing = facetedHouseRing(fwdCenterFwd, B * 0.368, -6.7, 1.6, 4.65, 6.45, B * 0.138);
  foreGroup.add(extrudeHull(ringToShape(txRoofRing), 0.18, fcY + txH - 0.06, m.mTrim));
  foreGroup.add(extrudeHull(ringToShape(txRoofRing), 0.06, fcY + txH + 0.12, m.mRoof));
  foreGroup.add(
    extrudeHull(
      bowBulwarkShape(L * 0.94, B * 0.88, 0.36, 0.22),
      0.85,
      fcY,
      m.mTrim,
    ),
  );

  // 3. Forward-raked Pilothouse (sill -> outward-slanted glass frustum -> overhanging sunvisor + dark roof).
  const phY = fcY + txH + 0.15;
  const sillH = 1.22;
  const glassH = 1.1;
  const phFwd = fwdCenterFwd + 0.4;

  const phSillRing = facetedHouseRing(phFwd, B * 0.23, -4.4, 0.6, 2.7, 3.8, B * 0.095);
  foreGroup.add(extrudeHull(ringToShape(phSillRing), sillH, phY, m.mHouse));

  // Upper glass ring flares OUTWARD (+0.38 m forward, +0.20 m lateral) -> authentic forward window rake!
  const phTopGlassRing = facetedHouseRing(phFwd, B * 0.23 + 0.2, -4.4, 0.72, 2.95, 4.18, B * 0.095 + 0.12);
  foreGroup.add(loftedFrustum(phSillRing, phTopGlassRing, phY + sillH, phY + sillH + glassH, m.mGlass));
  addMullions(
    phSillRing,
    phTopGlassRing,
    phY + sillH,
    phY + sillH + glassH,
    { 1: 3, 2: 2, 3: 3, 4: 4, 5: 3, 6: 2, 7: 3 },
    m.mTrim,
    foreGroup,
    0.13,
  );

  // Overhanging sunvisor ("eyebrow") shading the forward-raked glass + roof searchlight & RDF pedestal.
  const visorRing = facetedHouseRing(phFwd, B * 0.23 + 0.45, -4.55, 0.85, 3.35, 4.72, B * 0.095 + 0.25);
  const visorY = phY + sillH + glassH;
  foreGroup.add(extrudeHull(ringToShape(visorRing), 0.24, visorY, m.mTrim));
  const roofRing = facetedHouseRing(phFwd, B * 0.23 + 0.22, -4.4, 0.72, 2.95, 4.18, B * 0.095 + 0.12);
  foreGroup.add(extrudeHull(ringToShape(roofRing), 0.08, visorY + 0.24, m.mRoof));
  foreGroup.add(box(0.75, 0.65, 0.75, m.mTrim, 0, visorY + 0.32, -(phFwd + 2.7))); // searchlight/RDF

  // 4. Hollow Full-Beam Cantilevered Bridge Wings with angled support struts & Port/Stbd nav lights.
  const wingSpan = B * 0.485;
  const wingIn = B * 0.23;
  const wingW = wingSpan - wingIn;
  const wingZ = -(phFwd + 0.2);
  const wingD = 2.4;
  const mPortRed = new THREE.MeshStandardMaterial({ color: '#c92a2a', emissive: '#550909', roughness: 0.4 });
  const mStbdGrn = new THREE.MeshStandardMaterial({ color: '#1f9442', emissive: '#08421a', roughness: 0.4 });

  for (const side of [-1, 1]) {
    const wx = side * (wingIn + wingW / 2);
    foreGroup.add(box(wingW, 0.18, wingD, m.mRoof, wx, phY, wingZ)); // wing deck
    // Hollow 3-sided open-top white dodger walls (front, outer tip, aft).
    foreGroup.add(box(wingW, 1.12, 0.15, m.mTrim, wx, phY + 0.18, wingZ - wingD / 2 + 0.08));
    foreGroup.add(box(wingW, 1.12, 0.15, m.mTrim, wx, phY + 0.18, wingZ + wingD / 2 - 0.08));
    foreGroup.add(box(0.16, 1.12, wingD, m.mTrim, side * (wingSpan - 0.08), phY + 0.18, wingZ));
    // Navigation running-light board at outer tip.
    foreGroup.add(
      box(0.35, 0.55, 0.9, side < 0 ? mPortRed : mStbdGrn, side * (wingSpan + 0.1), phY + 0.65, wingZ - 0.2),
    );
    // Angled steel under-wing support bracket against the Texas house.
    const strut = new THREE.Mesh(new THREE.BoxGeometry(wingW * 0.95, 0.2, 0.25), m.mTrim);
    strut.position.set(side * (wingIn + wingW * 0.45), phY - 0.75, wingZ);
    strut.rotation.z = side * 0.45;
    foreGroup.add(strut);
  }

  // 5. Aft-raked forward radar mast with crosstree yardarm and dual marine radar scanners.
  const mastPivot = new THREE.Group();
  mastPivot.position.set(0, visorY + 0.28, -(phFwd - 3.0));
  mastPivot.rotation.x = 0.06;
  const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, 11.2, 10), m.mTrim);
  fwdMast.position.y = 5.6;
  mastPivot.add(fwdMast);
  mastPivot.add(box(6.8, 0.2, 0.22, m.mTrim, 0, 7.2, 0)); // crosstree yardarm
  mastPivot.add(box(3.4, 0.26, 0.34, m.mBlack, 0, 9.6, -0.35)); // S-band radar scanner
  mastPivot.add(box(2.2, 0.2, 0.28, m.mBlack, 0, 11.3, 0)); // X-band top scanner
  foreGroup.add(mastPivot);

  // 6. 21 one-piece ore carrier hatch covers along the spar deck + forward travelling hatch crane.
  const hatchStart = -L * 0.35 + 4.5;
  const hatchEnd = L * 0.33 - 4.0;
  const pitch = (hatchEnd - hatchStart) / hatchCount;
  for (let i = 0; i < hatchCount; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    (z < 0 ? foreGroup : aftGroup).add(box(B * 0.68, 0.58, pitch * 0.62, m.mHatch, 0, deckY, z));
  }

  const craneMat = new THREE.MeshStandardMaterial({ color: '#d97828', roughness: 0.6, metalness: 0.25 });
  const craneZ = hatchStart + pitch * 1.6;
  foreGroup.add(box(0.55, 3.3, 1.4, craneMat, -B * 0.37, deckY, craneZ));
  foreGroup.add(box(0.55, 3.3, 1.4, craneMat, B * 0.37, deckY, craneZ));
  foreGroup.add(box(B * 0.78, 0.7, 1.6, craneMat, 0, deckY + 3.2, craneZ));
  foreGroup.add(box(2.2, 1.1, 1.8, m.mHouse, 0, deckY + 3.9, craneZ));

  // 7. Aft quarters, upper boat deck, white lifeboats, and raked Columbia crimson-banded funnel.
  const aftZ = L / 2 - 20.5;
  aftGroup.add(box(B * 0.8, 3.2, 20.0, m.mHouse, 0, deckY, aftZ));
  aftGroup.add(box(B * 0.805, 0.75, 20.05, m.mGlass, 0, deckY + 1.4, aftZ));
  aftGroup.add(box(B * 0.58, 2.7, 13.5, m.mHouse, 0, deckY + 3.2, aftZ + 0.8));
  aftGroup.add(box(B * 0.585, 0.7, 13.55, m.mGlass, 0, deckY + 4.3, aftZ + 0.8));
  aftGroup.add(box(B * 0.62, 0.2, 14.0, m.mTrim, 0, deckY + 5.9, aftZ + 0.8));

  const boatGeo = new THREE.CapsuleGeometry(0.85, 3.8, 4, 10);
  boatGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const boat = new THREE.Mesh(boatGeo, m.mTrim);
    boat.position.set(side * (B * 0.36), deckY + 4.2, aftZ + 1.5);
    aftGroup.add(boat);
  }

  const aftMast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 8.5, 8), m.mTrim);
  aftMast.position.set(0, deckY + 6.0 + 4.25, aftZ - 4.0);
  aftGroup.add(aftMast);

  const stackPivot = new THREE.Group();
  stackPivot.position.set(0, deckY + 6.0, aftZ + 3.2);
  stackPivot.rotation.x = 0.08;
  const lower = new THREE.Mesh(new THREE.CylinderGeometry(1.98, 2.22, 2.4, 24), m.mStack);
  lower.position.y = 1.2;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.88, 1.98, 1.25, 24), m.mBand);
  band.position.y = 3.02;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.78, 1.88, 1.05, 24), m.mBlack);
  cap.position.y = 4.17;
  stackPivot.add(lower, band, cap);
  aftGroup.add(stackPivot);

  // Eye right outside the center forward-raked window under the sunvisor.
  return new THREE.Vector3(0, phY + sillH + glassH * 0.48, -(phFwd + 4.85));
}
