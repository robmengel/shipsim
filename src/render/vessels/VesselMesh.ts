// Procedural "mini laker" hull built from vessel dimensions: pilothouse forward,
// engine house + stack aft, hatch covers between. Bow points to -Z (north at heading 0).

import * as THREE from 'three';
import type { VesselDefinition } from '../../sim/vessel/VesselDefinition';

export interface VesselMeshInfo {
  group: THREE.Group;
  /** Eye position on the bridge in local coords. */
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
}

function hullShape(L: number, B: number, inset = 0): THREE.Shape {
  // Shape in (x = lateral, y = forward). Parallel midbody, tapered bow, flat transom.
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const bowStart = L * 0.28;
  const bow = L / 2 - inset;
  const s = new THREE.Shape();
  s.moveTo(-hb * 0.92, stern);
  s.lineTo(hb * 0.92, stern);
  s.quadraticCurveTo(hb, stern, hb, stern + 2);
  s.lineTo(hb, bowStart);
  s.bezierCurveTo(hb, bowStart + (bow - bowStart) * 0.55, hb * 0.35, bow, 0, bow);
  s.bezierCurveTo(-hb * 0.35, bow, -hb, bowStart + (bow - bowStart) * 0.55, -hb, bowStart);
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
  const boot = 0.35; // red boot-top showing above the waterline
  g.add(extrudeHull(hullShape(L, B), T + boot, -T, mBottom));
  g.add(extrudeHull(hullShape(L, B), freeboard - boot, boot, mHull));
  // Deck slab slightly inset, and a bulwark lip.
  g.add(extrudeHull(hullShape(L, B, 0.25), 0.05, freeboard, mDeck));

  const deckY = freeboard;
  const fwdHouseZ = -(L / 2 - 9);
  const aftHouseZ = L / 2 - 6.5;

  // Forward pilothouse (classic laker): two decks + wheelhouse with window band.
  g.add(box(B * 0.72, 2.6, 7, mHouse, 0, deckY, fwdHouseZ + 0.5));
  g.add(box(B * 0.62, 2.6, 5.2, mHouse, 0, deckY + 2.6, fwdHouseZ));
  g.add(box(B * 0.625, 1.0, 5.25, mGlass, 0, deckY + 3.7, fwdHouseZ));
  g.add(box(B * 0.66, 0.15, 5.6, mBlack, 0, deckY + 5.2, fwdHouseZ));
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 5, 8), mBlack);
  mast.position.set(0, deckY + 7.7, fwdHouseZ + 1.5);
  g.add(mast);

  // Aft engine house + stack.
  g.add(box(B * 0.86, 3.2, 10, mHouse, 0, deckY, aftHouseZ));
  g.add(box(B * 0.5, 2.2, 5, mHouse, 0, deckY + 3.2, aftHouseZ + 1));
  const stack = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 4.2, 20), mStack);
  stack.position.set(0, deckY + 3.2 + 2.2 + 2.1, aftHouseZ + 2);
  g.add(stack);
  const stackTop = new THREE.Mesh(new THREE.CylinderGeometry(1.12, 1.12, 0.6, 20), mBlack);
  stackTop.position.set(0, deckY + 3.2 + 2.2 + 4.2 - 0.3 + 0.01, aftHouseZ + 2);
  g.add(stackTop);

  // Hatch covers between houses.
  const hatchStart = fwdHouseZ + 6;
  const hatchEnd = aftHouseZ - 7;
  const n = Math.max(2, Math.floor((hatchEnd - hatchStart) / 4.5));
  const pitch = (hatchEnd - hatchStart) / n;
  for (let i = 0; i < n; i++) {
    g.add(box(B * 0.62, 0.45, pitch * 0.72, mHatch, 0, deckY, hatchStart + pitch * (i + 0.5)));
  }

  // Rudders (visible only from below/near; also handy for debugging).
  const rudders: THREE.Object3D[] = def.driveUnits.map((du) => {
    const pivot = new THREE.Object3D();
    pivot.position.set(du.y, -T + du.rudder.span / 2, L / 2 - 0.6);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.15, du.rudder.span, du.rudder.area / du.rudder.span), mBlack);
    blade.position.z = (du.rudder.area / du.rudder.span) / 2;
    pivot.add(blade);
    g.add(pivot);
    return pivot;
  });

  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });

  return {
    group: g,
    bridgeEye: new THREE.Vector3(0, deckY + 2.6 + 1.75, fwdHouseZ - 2.2),
    rudders,
  };
}
