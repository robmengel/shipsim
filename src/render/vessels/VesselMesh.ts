// Procedural laker hull built from vessel dimensions, split cleanly into foreGroup (z <= 0)
// and aftGroup (z >= 0) so midship structural breakup animates realistically. Bow points to -Z.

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

function aftHullShape(L: number, B: number, inset = 0): THREE.Shape {
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const s = new THREE.Shape();
  s.moveTo(-hb * 0.92, stern);
  s.lineTo(hb * 0.92, stern);
  s.quadraticCurveTo(hb, stern, hb, stern + 2);
  s.lineTo(hb, 0);
  s.lineTo(-hb, 0);
  s.lineTo(-hb, stern + 2);
  s.quadraticCurveTo(-hb, stern, -hb * 0.92, stern);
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
  const freeboard = D - T;
  const std = (c: string, rough = 0.7, metal = 0.2) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

  const mHull = std(vis.hullColor, 0.6, 0.3);
  const mBottom = std(vis.bottomColor, 0.7, 0.2);
  const mDeck = std(vis.deckColor, 0.85, 0.1);
  const mHouse = std(vis.houseColor, 0.5, 0.1);
  const mGlass = std('#1b2630', 0.15, 0.6);
  const mStack = std(vis.stackColor, 0.5, 0.2);
  const mBlack = std('#16181a', 0.6, 0.2);
  const mHatch = std('#7a4a35', 0.75, 0.2);

  const g = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  g.add(foreGroup, aftGroup);

  const boot = 0.35;
  for (const [part, shapeFn] of [
    [foreGroup, foreHullShape],
    [aftGroup, aftHullShape],
  ] as const) {
    part.add(extrudeHull(shapeFn(L, B), T + boot, -T, mBottom));
    part.add(extrudeHull(shapeFn(L, B), freeboard - boot, boot, mHull));
    part.add(extrudeHull(shapeFn(L, B, 0.25), 0.05, freeboard, mDeck));
  }

  const deckY = freeboard;
  const fwdHouseL = THREE.MathUtils.clamp(L * 0.08, 6, 12);
  const aftHouseL = THREE.MathUtils.clamp(L * 0.11, 9, 17);
  const fwdHouseZ = -(L / 2 - (fwdHouseL * 0.8 + 4));
  const aftHouseZ = L / 2 - (aftHouseL * 0.55 + 2);
  const deckH = THREE.MathUtils.clamp(D * 0.45, 2.4, 3.6);

  // Forward pilothouse (foreGroup).
  foreGroup.add(box(B * 0.72, deckH, fwdHouseL, mHouse, 0, deckY, fwdHouseZ + 0.5));
  foreGroup.add(box(B * 0.62, deckH, fwdHouseL * 0.75, mHouse, 0, deckY + deckH, fwdHouseZ));
  foreGroup.add(box(B * 0.625, deckH * 0.38, fwdHouseL * 0.76, mGlass, 0, deckY + deckH * 1.42, fwdHouseZ));
  foreGroup.add(box(B * 0.66, 0.18, fwdHouseL * 0.8, mBlack, 0, deckY + deckH * 2, fwdHouseZ));
  const mastH = THREE.MathUtils.clamp(L * 0.06, 4.5, 9);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, mastH, 8), mBlack);
  mast.position.set(0, deckY + deckH * 2 + mastH / 2, fwdHouseZ + 1.5);
  foreGroup.add(mast);

  // Aft engine house + stack (aftGroup).
  const stackR = THREE.MathUtils.clamp(B * 0.095, 1.0, 1.8);
  const stackH = THREE.MathUtils.clamp(D * 0.65, 3.8, 6.2);
  aftGroup.add(box(B * 0.86, deckH * 1.15, aftHouseL, mHouse, 0, deckY, aftHouseZ));
  aftGroup.add(box(B * 0.52, deckH * 0.85, aftHouseL * 0.55, mHouse, 0, deckY + deckH * 1.15, aftHouseZ + 1));
  const stackBaseY = deckY + deckH * 2;
  const stack = new THREE.Mesh(new THREE.CylinderGeometry(stackR * 0.85, stackR, stackH, 20), mStack);
  stack.position.set(0, stackBaseY + stackH / 2, aftHouseZ + 2);
  aftGroup.add(stack);
  const stackTop = new THREE.Mesh(new THREE.CylinderGeometry(stackR * 0.87, stackR * 0.87, 0.7, 20), mBlack);
  stackTop.position.set(0, stackBaseY + stackH - 0.34, aftHouseZ + 2);
  aftGroup.add(stackTop);

  // Hatch covers between houses, assigned to foreGroup (z < 0) or aftGroup (z >= 0).
  const hatchStart = fwdHouseZ + fwdHouseL * 0.6 + 2;
  const hatchEnd = aftHouseZ - aftHouseL * 0.55 - 2;
  const n = Math.max(2, Math.floor((hatchEnd - hatchStart) / 6.0));
  const pitch = (hatchEnd - hatchStart) / n;
  for (let i = 0; i < n; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    const parent = z < 0 ? foreGroup : aftGroup;
    parent.add(box(B * 0.62, 0.5, pitch * 0.72, mHatch, 0, deckY, z));
  }

  // Rudders (aftGroup).
  const rudders: THREE.Object3D[] = def.driveUnits.map((du) => {
    const pivot = new THREE.Object3D();
    pivot.position.set(du.y, -T + du.rudder.span / 2, L / 2 - 0.6);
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

  return {
    defId: def.id,
    group: g,
    foreGroup,
    aftGroup,
    bridgeEye: new THREE.Vector3(0, deckY + deckH * 1.62, fwdHouseZ - fwdHouseL * 0.32),
    rudders,
  };
}
