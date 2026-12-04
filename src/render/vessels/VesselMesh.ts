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
  const mGlass = std('#1b2630', 0.15, 0.6);
  const mStack = std(vis.stackColor, 0.5, 0.2);
  const mBand = std(vis.stackBandColor ?? '#8c1d18', 0.5, 0.2);
  const mBlack = std('#16181a', 0.6, 0.2);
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
      { mHull, mDeck, mHouse, mTrim, mGlass, mStack, mBand, mBlack, mHatch },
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
    'mHull' | 'mDeck' | 'mHouse' | 'mTrim' | 'mGlass' | 'mStack' | 'mBand' | 'mBlack' | 'mHatch',
    THREE.Material
  >,
): THREE.Vector3 {
  // Raised forecastle (forward 35% -> bow) with white sheer trim & bow jackstaff.
  const fcH = 3.1;
  const fcShape = bowTaperShape(L, B, 0.35);
  foreGroup.add(extrudeHull(fcShape, fcH, deckY, m.mHull));
  foreGroup.add(extrudeHull(bowTaperShape(L, B, 0.35, 0.25), 0.08, deckY + fcH, m.mDeck));
  foreGroup.add(extrudeHull(fcShape, 0.32, deckY + fcH - 0.28, m.mTrim));

  const fcY = deckY + fcH;
  const jackstaff = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5.2, 8), m.mTrim);
  jackstaff.position.set(0, fcY + 2.6, -L / 2 + 1.0);
  foreGroup.add(jackstaff);

  // Forward Texas deckhouse + stepped observation tier + octagonal pilothouse & bridge wings.
  const fwdZ = -(L / 2 - 22.5);
  foreGroup.add(box(B * 0.68, 2.8, 12.5, m.mHouse, 0, fcY, fwdZ + 1.0));
  foreGroup.add(box(B * 0.685, 0.8, 12.55, m.mGlass, 0, fcY + 1.1, fwdZ + 1.0));
  foreGroup.add(box(B * 0.56, 2.5, 9.5, m.mHouse, 0, fcY + 2.8, fwdZ + 0.2));
  foreGroup.add(box(B * 0.565, 0.8, 9.55, m.mGlass, 0, fcY + 3.8, fwdZ + 0.2));

  const phY = fcY + 5.3;
  const phR = B * 0.23;
  const ph = new THREE.Mesh(new THREE.CylinderGeometry(phR * 0.94, phR, 2.8, 8), m.mHouse);
  ph.rotation.y = Math.PI / 8;
  ph.scale.set(1.12, 1, 0.92);
  ph.position.set(0, phY + 1.4, fwdZ - 0.5);
  foreGroup.add(ph);

  const phGlass = new THREE.Mesh(new THREE.CylinderGeometry(phR * 0.96, phR * 0.98, 1.05, 8), m.mGlass);
  phGlass.rotation.y = Math.PI / 8;
  phGlass.scale.set(1.12, 1, 0.92);
  phGlass.position.set(0, phY + 1.65, fwdZ - 0.5);
  foreGroup.add(phGlass);

  const phCap = new THREE.Mesh(new THREE.CylinderGeometry(phR * 1.05, phR * 1.02, 0.24, 8), m.mBlack);
  phCap.rotation.y = Math.PI / 8;
  phCap.scale.set(1.12, 1, 0.92);
  phCap.position.set(0, phY + 2.88, fwdZ - 0.5);
  foreGroup.add(phCap);

  // Open bridge wings spanning near full beam.
  foreGroup.add(box(B * 0.94, 1.05, 2.1, m.mTrim, 0, phY, fwdZ - 0.3));

  // Forward radar mast + crossbar + scanner bars.
  const fwdMast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 11.5, 8), m.mTrim);
  fwdMast.position.set(0, phY + 2.9 + 5.75, fwdZ + 2.2);
  foreGroup.add(fwdMast);
  foreGroup.add(box(6.2, 0.2, 0.2, m.mTrim, 0, phY + 9.8, fwdZ + 2.2));
  foreGroup.add(box(2.8, 0.22, 0.28, m.mBlack, 0, phY + 12.2, fwdZ + 2.2));

  // 21 one-piece ore carrier hatch covers along the spar deck.
  const hatchStart = -L * 0.35 + 4.5;
  const hatchEnd = L * 0.33 - 4.0;
  const pitch = (hatchEnd - hatchStart) / hatchCount;
  for (let i = 0; i < hatchCount; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    (z < 0 ? foreGroup : aftGroup).add(box(B * 0.68, 0.58, pitch * 0.62, m.mHatch, 0, deckY, z));
  }

  // Travelling hatch crane straddling the forward hatches.
  const craneMat = new THREE.MeshStandardMaterial({ color: '#d97828', roughness: 0.6, metalness: 0.25 });
  const craneZ = hatchStart + pitch * 1.6;
  foreGroup.add(box(0.55, 3.3, 1.4, craneMat, -B * 0.37, deckY, craneZ));
  foreGroup.add(box(0.55, 3.3, 1.4, craneMat, B * 0.37, deckY, craneZ));
  foreGroup.add(box(B * 0.78, 0.7, 1.6, craneMat, 0, deckY + 3.2, craneZ));
  foreGroup.add(box(2.2, 1.1, 1.8, m.mHouse, 0, deckY + 3.9, craneZ));

  // Aft quarters, upper boat deck, white lifeboats, and raked Columbia crimson-banded funnel.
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

  // Raked funnel with buff base, Columbia crimson center band, and black smoke cap.
  const stackPivot = new THREE.Group();
  stackPivot.position.set(0, deckY + 6.0, aftZ + 3.2);
  stackPivot.rotation.x = 0.08; // tilt slightly aft (+Z)
  const lower = new THREE.Mesh(new THREE.CylinderGeometry(1.98, 2.22, 2.4, 24), m.mStack);
  lower.position.y = 1.2;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(1.88, 1.98, 1.25, 24), m.mBand);
  band.position.y = 3.02;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.78, 1.88, 1.05, 24), m.mBlack);
  cap.position.y = 4.17;
  stackPivot.add(lower, band, cap);
  aftGroup.add(stackPivot);

  // Position bridge camera just forward of the octagonal pilothouse glass so nothing clips.
  return new THREE.Vector3(0, phY + 1.7, fwdZ - phR * 1.15);
}
