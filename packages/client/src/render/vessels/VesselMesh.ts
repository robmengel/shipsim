// Procedural Great Lakes freighter hulls built from vessel dimensions, split cleanly into
// foreGroup (z <= 0) and aftGroup (z >= 0) so midship structural breakup animates seamlessly.
// Bow points to -Z (north at heading 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

import { buildMarkVMesh } from './MarkVMesh';
import { NavLightRig, createStandardNavLightDefs } from './NavLights';
import { SearchlightRig, WhistlePuffRig } from './SearchlightRig';
import { buildTregurthaMesh } from './TregurthaMesh';
import {
  buildWilfredSykesMesh,
  createWilfredSykes,
  type WilfredSykesParts,
} from './WilfredSykesMesh';
import {
  buildUssSilversidesMesh,
  createUssSilversides,
  type UssSilversidesParts,
} from './UssSilversidesMesh';

export {
  createWilfredSykes,
  createUssSilversides,
  type VesselMeshInfo,
  type WilfredSykesParts,
  type UssSilversidesParts,
};

interface VesselMeshInfo {
  defId: string;
  length: number;
  draft: number;
  group: THREE.Group;
  foreGroup: THREE.Group;
  aftGroup: THREE.Group;
  /** Eye position on the bridge in local coords. */
  bridgeEye: THREE.Vector3;
  rudders: THREE.Object3D[];
  navLights?: NavLightRig;
  searchlight?: SearchlightRig | null;
  whistlePuff?: WhistlePuffRig | null;
}

type RingPt = readonly [x: number, fwd: number];

interface BluffBowParams {
  hb: number;
  bowStart: number;
  bow: number;
  ctrl1Fwd: number;
  ctrl2X: number;
  ctrl2Fwd: number;
}

/** Shared bluff-shoulder, pointed-tip bow contour parameters used across hull, forecastle, bulwark, and fittings. */
function bluffBowParams(L: number, B: number, inset = 0): BluffBowParams {
  const hb = B / 2 - inset;
  const bowStart = L * 0.405;
  const bow = L / 2 - inset;
  const bowLen = bow - bowStart;
  return {
    hb,
    bowStart,
    bow,
    ctrl1Fwd: bowStart + bowLen * 0.66,
    ctrl2X: hb * 0.56,
    ctrl2Fwd: bow - bowLen * 0.21,
  };
}

function bluffBowCurve(L: number, B: number, inset = 0): THREE.CubicBezierCurve {
  const p = bluffBowParams(L, B, inset);
  return new THREE.CubicBezierCurve(
    new THREE.Vector2(p.hb, p.bowStart),
    new THREE.Vector2(p.hb, p.ctrl1Fwd),
    new THREE.Vector2(p.ctrl2X, p.ctrl2Fwd),
    new THREE.Vector2(0, p.bow),
  );
}

/** Fore hull shape; `bluffBow` / `'barge'` holds full beam to ~40.5% L; `'tug'` uses a rounded pusher bow. */
function foreHullShape(L: number, B: number, style: VesselDefinition['visual']['style'], inset = 0): THREE.Shape {
  const s = new THREE.Shape();
  if (style === 'fitzgerald' || style === 'barge') {
    const p = bluffBowParams(L, B, inset);
    s.moveTo(-p.hb, 0);
    s.lineTo(p.hb, 0);
    s.lineTo(p.hb, p.bowStart);
    s.bezierCurveTo(p.hb, p.ctrl1Fwd, p.ctrl2X, p.ctrl2Fwd, 0, p.bow);
    s.bezierCurveTo(-p.ctrl2X, p.ctrl2Fwd, -p.hb, p.ctrl1Fwd, -p.hb, p.bowStart);
    s.lineTo(-p.hb, 0);
    return s;
  }
  const hb = B / 2 - inset;
  const bow = L / 2 - inset;
  const isTug = style === 'tug';
  const bowStart = L * (isTug ? 0.30 : 0.28);
  const bowLen = bow - bowStart;
  const tipW = hb * (isTug ? 0.62 : 0.35);
  const ctrl1Fwd = bowStart + bowLen * (isTug ? 0.68 : 0.55);
  const ctrl2Fwd = isTug ? bow - bowLen * 0.06 : bow;
  s.moveTo(-hb, 0);
  s.lineTo(hb, 0);
  s.lineTo(hb, bowStart);
  s.bezierCurveTo(hb, ctrl1Fwd, tipW, ctrl2Fwd, 0, bow);
  s.bezierCurveTo(-tipW, ctrl2Fwd, -hb, ctrl1Fwd, -hb, bowStart);
  s.lineTo(-hb, 0);
  return s;
}

/** Bluff forecastle shell from `startFrac * L` to the bow, matching `foreHullShape(..., true)`. */
function bluffForecastleShape(L: number, B: number, startFrac: number, inset = 0): THREE.Shape {
  const p = bluffBowParams(L, B, inset);
  const start = L * startFrac;
  const s = new THREE.Shape();
  s.moveTo(-p.hb, start);
  s.lineTo(p.hb, start);
  s.lineTo(p.hb, p.bowStart);
  s.bezierCurveTo(p.hb, p.ctrl1Fwd, p.ctrl2X, p.ctrl2Fwd, 0, p.bow);
  s.bezierCurveTo(-p.ctrl2X, p.ctrl2Fwd, -p.hb, p.ctrl1Fwd, -p.hb, p.bowStart);
  s.lineTo(-p.hb, start);
  return s;
}

/** Open-backed solid white bow bulwark hugging the forward portion of the bluff bow curve. */
function bluffBowBulwarkShape(L: number, B: number, tStart = 0.28, wall = 0.28): THREE.Shape {
  const p = bluffBowParams(L, B);
  const stbdCurve = bluffBowCurve(L, B);
  const portCurve = new THREE.CubicBezierCurve(
    new THREE.Vector2(0, p.bow),
    new THREE.Vector2(-p.ctrl2X, p.ctrl2Fwd),
    new THREE.Vector2(-p.hb, p.ctrl1Fwd),
    new THREE.Vector2(-p.hb, p.bowStart),
  );

  const outer: THREE.Vector2[] = [];
  const N = 16;
  for (let i = 0; i <= N; i++) {
    outer.push(stbdCurve.getPoint(tStart + ((1 - tStart) * i) / N));
  }
  for (let i = 1; i <= N; i++) {
    outer.push(portCurve.getPoint(((1 - tStart) * i) / N));
  }

  // Offset inward along normal to each polyline point.
  const inner: THREE.Vector2[] = [];
  for (let i = outer.length - 1; i >= 0; i--) {
    const p = outer[i]!;
    const pPrev = outer[Math.max(0, i - 1)]!;
    const pNext = outer[Math.min(outer.length - 1, i + 1)]!;
    const tx = pNext.x - pPrev.x;
    const ty = pNext.y - pPrev.y;
    const len = Math.hypot(tx, ty) || 1;
    // Left-hand inward normal for CCW outer (stbd -> bow -> port): (-ty, tx).
    inner.push(new THREE.Vector2(p.x - (ty / len) * wall, p.y + (tx / len) * wall));
  }

  const s = new THREE.Shape();
  s.moveTo(outer[0]!.x, outer[0]!.y);
  for (let i = 1; i < outer.length; i++) s.lineTo(outer[i]!.x, outer[i]!.y);
  for (let i = 0; i < inner.length; i++) s.lineTo(inner[i]!.x, inner[i]!.y);
  s.closePath();
  return s;
}

/** Fitzgerald: full beam runs aft to this fraction of L, then the cruiser stern rounds off. */
const FITZ_STERN_TAPER = 0.37;

/** Half-width of the Fitzgerald aft hull (inset from the outer skin) at `zAft` metres aft of midships. */
function fitzSternHalfWidth(L: number, B: number, zAft: number, inset = 0): number {
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const taper = -L * FITZ_STERN_TAPER;
  const y = -zAft;
  if (y >= taper) return hb;
  const c = new THREE.CubicBezierCurve(
    new THREE.Vector2(hb, taper),
    new THREE.Vector2(hb, taper + (stern - taper) * 0.62),
    new THREE.Vector2(hb * 0.48, stern),
    new THREE.Vector2(0, stern),
  );
  let best = hb;
  let bestD = Infinity;
  for (let i = 0; i <= 200; i++) {
    const pt = c.getPoint(i / 200);
    const d = Math.abs(pt.y - y);
    if (d < bestD) {
      bestD = d;
      best = pt.x;
    }
  }
  return Math.max(best, 0.1);
}

/** Aft-house plan that follows the cruiser-stern hull (inset), from `zFrontAft` m aft of midships to the stern. */
function fitzAftHouseShape(L: number, B: number, zFrontAft: number, inset: number): THREE.Shape {
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const taper = -L * FITZ_STERN_TAPER;
  const curve = new THREE.CubicBezierCurve(
    new THREE.Vector2(hb, taper),
    new THREE.Vector2(hb, taper + (stern - taper) * 0.62),
    new THREE.Vector2(hb * 0.48, stern),
    new THREE.Vector2(0, stern),
  );
  const yFront = -zFrontAft;
  const right: THREE.Vector2[] = [new THREE.Vector2(hb, yFront)];
  for (let i = 0; i <= 24; i++) right.push(curve.getPoint(i / 24));
  const s = new THREE.Shape();
  s.moveTo(-hb, yFront);
  for (const p of right) s.lineTo(p.x, p.y);
  for (let i = right.length - 1; i >= 1; i--) s.lineTo(-right[i]!.x, right[i]!.y);
  s.closePath();
  return s;
}

function aftHullShape(
  L: number,
  B: number,
  cruiserStern: boolean,
  inset = 0,
  notch?: { depth: number; halfWidth: number },
  taperFrac = 0.34,
): THREE.Shape {
  const hb = B / 2 - inset;
  const stern = -L / 2 + inset;
  const s = new THREE.Shape();
  if (notch) {
    const nw = Math.min(notch.halfWidth + inset, hb - 0.5);
    const nFwd = stern + notch.depth;
    s.moveTo(-hb, 0);
    s.lineTo(hb, 0);
    s.lineTo(hb, stern + 1.6);
    s.quadraticCurveTo(hb, stern, hb - 1.6, stern);
    s.lineTo(nw, stern);
    s.lineTo(nw, nFwd - 1.2);
    s.quadraticCurveTo(nw, nFwd, nw - 1.2, nFwd);
    s.lineTo(-(nw - 1.2), nFwd);
    s.quadraticCurveTo(-nw, nFwd, -nw, nFwd - 1.2);
    s.lineTo(-nw, stern);
    s.lineTo(-(hb - 1.6), stern);
    s.quadraticCurveTo(-hb, stern, -hb, stern + 1.6);
    s.lineTo(-hb, 0);
  } else if (cruiserStern) {
    const taper = -L * taperFrac;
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

/** Smooth U-front CCW ring in (x = stbd, fwd = forward) for curved Texas & pilothouse tiers. */
function uHouseRing(
  centerFwd: number,
  halfW: number,
  aftOff: number,
  frontOff: number,
  noseDepth: number,
  arcSteps = 18,
): RingPt[] {
  const aft = centerFwd + aftOff;
  const arcCy = centerFwd + frontOff - noseDepth;
  const pts: RingPt[] = [
    [-halfW, aft],
    [halfW, aft],
  ];
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    pts.push([Math.cos(a) * halfW, arcCy + Math.sin(a) * noseDepth]);
  }
  return pts;
}

/** Open-backed U-shaped curved dodger wall around a curved deck apron. */
function uDodgerShape(
  centerFwd: number,
  halfW: number,
  sideBackOff: number,
  frontOff: number,
  noseDepth: number,
  wall = 0.2,
  arcSteps = 20,
): THREE.Shape {
  const back = centerFwd + sideBackOff;
  const arcCy = centerFwd + frontOff - noseDepth;
  const s = new THREE.Shape();
  s.moveTo(halfW, back);
  for (let i = 0; i <= arcSteps; i++) {
    const a = (i / arcSteps) * Math.PI;
    s.lineTo(Math.cos(a) * halfW, arcCy + Math.sin(a) * noseDepth);
  }
  s.lineTo(-halfW, back);
  const hwIn = halfW - wall;
  const ndIn = Math.max(noseDepth - wall, 0.2);
  s.lineTo(-hwIn, back);
  for (let i = arcSteps; i >= 0; i--) {
    const a = (i / arcSteps) * Math.PI;
    s.lineTo(Math.cos(a) * hwIn, arcCy + Math.sin(a) * ndIn);
  }
  s.lineTo(hwIn, back);
  s.closePath();
  return s;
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
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

function extrudeHull(shape: THREE.Shape, height: number, y0: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 24 });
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

const UP_AXIS = new THREE.Vector3(0, 1, 0);

function strutBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  rBot: number,
  rTop: number,
  mat: THREE.Material,
  segs = 8,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, dir.length(), segs), mat);
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, dir.normalize());
  return mesh;
}

function attachVesselEquipment(info: VesselMeshInfo, def: VesselDefinition): VesselMeshInfo {
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const style = def.visual.style;
  const deckY = Math.max(1.0, D - T);
  const eye = info.bridgeEye;
  const isBarge = style === 'barge';
  const isPlaning = style === 'mark-v' || def.id === 'clair-runner';
  const isTug = style === 'tug';
  const isSub = style === 'silversides';

  if (isBarge) {
    const defs = createStandardNavLightDefs({
      beamM: B,
      lengthM: L,
      sideZ: -L * 0.42,
      sideY: deckY + 2.5,
      mastForeY: deckY + 3.0,
      mastForeZ: -L * 0.43,
      sternY: deckY + 2.2,
      sternZ: L * 0.47,
      isBarge: true,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    info.searchlight = null;
    info.whistlePuff = null;
    return info;
  }

  const sideZ = isSub ? eye.z + 1.2 : isPlaning ? -L * 0.14 : isTug ? -L * 0.08 : eye.z;
  const sideY = isSub ? eye.y - 1.25 : isPlaning ? eye.y + 1.1 : eye.y + 0.35;
  const mastForeY = isSub ? eye.y + 3.45 : isPlaning ? eye.y + 2.25 : isTug ? eye.y + 3.8 : eye.y + 6.5;
  const mastForeZ = isSub ? eye.z + 1.1 : isPlaning ? sideZ + 0.5 : isTug ? eye.z + 1.2 : eye.z + 1.4;
  const mastAftY = eye.y + 7.5;
  const mastAftZ = L * 0.41;
  const sternY = isSub ? deckY + 1.0 : isPlaning ? deckY + 1.1 : isTug ? deckY + 2.8 : deckY + 5.2;
  const sternZ = isSub ? L * 0.39 : L * 0.48;

  const defs = createStandardNavLightDefs({
    beamM: isSub ? 3.0 : B,
    lengthM: L,
    sideZ,
    sideY,
    mastForeY,
    mastForeZ,
    ...(L >= 50 && style !== 'tregurtha' && style !== 'wilfred-sykes' && !isSub ? { mastAftY, mastAftZ } : {}),
    sternY,
    sternZ,
  });
  info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);

  const slOrigin = isSub
    ? new THREE.Vector3(0.32, eye.y + 0.12, eye.z - 0.4)
    : new THREE.Vector3(0, eye.y + (isPlaning ? 1.15 : 1.75), eye.z + (isPlaning ? 0.6 : 0.8));
  const slGroup = slOrigin.z < 0 || isSub ? info.foreGroup : info.aftGroup;
  info.searchlight = new SearchlightRig(slOrigin, slGroup, isSub ? 0.72 : isPlaning ? 0.55 : isTug ? 0.78 : 1.0);

  if (!isPlaning && !isSub) {
    const stackOrigin = new THREE.Vector3(
      0,
      isTug ? deckY + 6.4 : deckY + 11.2,
      isTug ? L * 0.12 : L * 0.42,
    );
    const puffGroup = stackOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.whistlePuff = new WhistlePuffRig(stackOrigin, puffGroup, isTug ? 0.65 : 1.0);
  } else {
    info.whistlePuff = null;
  }

  return info;
}

export function buildVesselMesh(def: VesselDefinition): VesselMeshInfo {
  if (def.visual.style === 'tregurtha') return attachVesselEquipment(buildTregurthaMesh(def), def);
  if (def.visual.style === 'mark-v') return attachVesselEquipment(buildMarkVMesh(def), def);
  if (def.visual.style === 'wilfred-sykes') return attachVesselEquipment(buildWilfredSykesMesh(def), def);
  if (def.visual.style === 'silversides') return attachVesselEquipment(buildUssSilversidesMesh(def), def);
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const vis = def.visual;
  const isFitz = vis.style === 'fitzgerald';
  const freeboard = D - T;
  const std = (c: string, rough = 0.7, metal = 0.2) =>
    new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

  const mHull = std(vis.hullColor, 0.6, 0.28);
  const mBottom = std(vis.bottomColor, 0.7, 0.2);
  const mDeck = std(vis.deckColor, 0.85, 0.1);
  const mHouse = std(vis.houseColor, 0.48, 0.1);
  const mTrim = std(vis.trimColor ?? vis.houseColor, 0.45, 0.1);
  const mGlass = std('#1a2632', 0.12, 0.65);
  const mStack = std(vis.stackColor, 0.5, 0.2);
  const mBlack = std('#181a1c', 0.6, 0.2);
  const mRoof = std('#cdd3d8', 0.75, 0.1);
  const mDarkDeck = std('#2b3239', 0.85, 0.1);
  const mHatch = std(isFitz ? vis.hullColor : '#853d27', 0.75, 0.2);
  const mOrange = std(isFitz ? '#c8321f' : '#d46a28', 0.55, 0.25);

  const g = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  g.add(foreGroup, aftGroup);

  const designT = def.dimensions.designDraft ?? T;
  const bootTop = Math.min(Math.max(0.35, designT - T + 0.35), Math.max(freeboard - 0.15, 0.35));
  const notch = vis.notch;
  const cruiserStern = isFitz || vis.style === 'tug';
  const parts: Array<[THREE.Group, THREE.Shape, THREE.Shape]> = [
    [foreGroup, foreHullShape(L, B, vis.style), foreHullShape(L, B, vis.style, 0.25)],
    [
      aftGroup,
      aftHullShape(L, B, cruiserStern, 0, notch, isFitz ? FITZ_STERN_TAPER : 0.34),
      aftHullShape(L, B, cruiserStern, 0.25, notch, isFitz ? FITZ_STERN_TAPER : 0.34),
    ],
  ];
  for (const [part, outer, inner] of parts) {
    part.add(extrudeHull(outer, T + bootTop, -T, mBottom));
    part.add(extrudeHull(outer, Math.max(freeboard - bootTop, 0.1), bootTop, mHull));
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
      { mDeck, mHull: mHatch, mHouse, mTrim, mGlass, mStack, mBlack, mRoof, mDarkDeck, mHatch, mOrange },
    );
  } else if (vis.style === 'tug') {
    bridgeEye = populateTug(
      L,
      B,
      deckY,
      foreGroup,
      aftGroup,
      { mHouse, mTrim, mGlass, mStack, mBlack, mRoof, mDarkDeck, mOrange },
    );
  } else if (vis.style === 'barge') {
    bridgeEye = populateBarge(
      L,
      B,
      deckY,
      vis.hatchCount ?? 14,
      notch,
      foreGroup,
      aftGroup,
      { mHouse, mTrim, mGlass, mBlack, mRoof, mDarkDeck, mHatch },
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
    pivot.position.set(du.y, -T + du.rudder.span / 2, L / 2 - (isFitz ? 2.5 : vis.style === 'tug' ? 1.8 : 0.6));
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

  return attachVesselEquipment(
    { defId: def.id, length: L, draft: T, group: g, foreGroup, aftGroup, bridgeEye, rudders },
    def,
  );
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
    'mDeck' | 'mHull' | 'mHouse' | 'mTrim' | 'mGlass' | 'mStack' | 'mBlack' | 'mRoof' | 'mDarkDeck' | 'mHatch' | 'mOrange',
    THREE.Material
  >,
): THREE.Vector3 {
  // 1. White-sided bluff forecastle (38.5% L -> stem) with anchor pockets, portholes, stepped bow bulwark & rails.
  const fcH = 3.4;
  foreGroup.add(extrudeHull(bluffForecastleShape(L, B, 0.385), fcH, deckY, m.mHouse));
  foreGroup.add(extrudeHull(bluffForecastleShape(L, B, 0.385, 0.26), 0.08, deckY + fcH, m.mRoof));

  const fcY = deckY + fcH;
  // Stepped solid white bow bulwark forward of ~43.5% L; open dark pipe rails along aft forecastle sides.
  foreGroup.add(extrudeHull(bluffBowBulwarkShape(L, B, 0.28, 0.26), 1.22, fcY, m.mTrim));
  const bowOuterCurve = bluffBowCurve(L, B);
  const bulwarkStayCurve = bluffBowCurve(L, B, 0.13);
  const pAnchor = bowOuterCurve.getPoint(0.44);
  const tAnchor = bowOuterCurve.getTangent(0.44);
  const yawAnchor = Math.atan2(-tAnchor.x, tAnchor.y);

  for (const side of [-1, 1]) {
    const xRail = side * (B / 2 - 0.18);
    const railZ0 = -L * 0.388;
    const railZ1 = -L * 0.432;
    foreGroup.add(box(0.1, 0.1, Math.abs(railZ1 - railZ0), m.mBlack, xRail, fcY + 0.92, 0.5 * (railZ0 + railZ1)));
    foreGroup.add(box(0.1, 0.08, Math.abs(railZ1 - railZ0), m.mBlack, xRail, fcY + 0.48, 0.5 * (railZ0 + railZ1)));
    for (const f of [0.39, 0.405, 0.42]) {
      foreGroup.add(box(0.09, 0.95, 0.09, m.mBlack, xRail, fcY, -L * f));
    }
    // Anchor hawse pocket + forecastle portholes following the bluff bow curve.
    const hawse = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.35, 1.9), m.mDarkDeck);
    hawse.position.set(side * pAnchor.x, deckY + 1.28, -pAnchor.y);
    hawse.rotation.y = side * yawAnchor;
    foreGroup.add(hawse);

    const aftPort = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.34), m.mGlass);
    aftPort.position.set(side * (B / 2), deckY + 1.82, -L * 0.396);
    foreGroup.add(aftPort);
    for (const tPort of [0.16, 0.36, 0.56]) {
      const pPort = bowOuterCurve.getPoint(tPort);
      const tanPort = bowOuterCurve.getTangent(tPort);
      const port = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 0.34), m.mGlass);
      port.position.set(side * pPort.x, deckY + 1.82, -pPort.y);
      port.rotation.y = side * Math.atan2(-tanPort.x, tanPort.y);
      foreGroup.add(port);
    }
  }

  foreGroup.add(box(2.4, 0.6, 1.6, m.mDarkDeck, 0, fcY, -(L / 2 - 7.8))); // bow windlass

  // Prominent Great Lakes angled bow steering pole (spear pole) projecting over the pointed stem.
  const poleStart = new THREE.Vector3(0, fcY + 1.1, -L / 2 + 2.2);
  const poleEnd = new THREE.Vector3(0, fcY + 6.8, -L / 2 - 5.2);
  const poleMid = poleStart.clone().lerp(poleEnd, 0.45);
  const poleStayAttach = poleStart.clone().lerp(poleEnd, 0.58);
  const poleCrossPos = poleStart.clone().lerp(poleEnd, 0.82);

  foreGroup.add(strutBetween(poleStart, poleMid, 0.14, 0.12, m.mBlack, 10));
  foreGroup.add(strutBetween(poleMid, poleEnd, 0.12, 0.09, m.mTrim, 10));

  const poleBall = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), m.mOrange);
  poleBall.position.copy(poleEnd);
  foreGroup.add(poleBall);

  const poleCross = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.09, 0.09), m.mBlack);
  poleCross.position.copy(poleCrossPos);
  foreGroup.add(poleCross);

  const stayShld = bulwarkStayCurve.getPoint(0.82);
  for (const side of [-1, 1]) {
    const stayFoot = new THREE.Vector3(side * stayShld.x, fcY + 1.2, -stayShld.y);
    foreGroup.add(strutBetween(stayFoot, poleStayAttach, 0.03, 0.03, m.mBlack, 6));
  }

  // 2. Curved U-front Texas deckhouse with portholes + wide walk-around Bridge Deck apron & curved front dodger.
  const fwdCenterFwd = L / 2 - 19.5;
  const txH = 3.1;
  const txHalfW = B * 0.33;
  const txRing = uHouseRing(fwdCenterFwd, txHalfW, -5.8, 5.6, B * 0.18);
  foreGroup.add(extrudeHull(ringToShape(txRing), txH, fcY, m.mHouse));

  // Portholes around the curved white Texas front + side doors.
  const arcCyTx = fwdCenterFwd + 5.6 - B * 0.18;
  for (let i = 1; i <= 7; i++) {
    const a = (i / 8) * Math.PI;
    const px = Math.cos(a) * (txHalfW + 0.03);
    const pz = -(arcCyTx + Math.sin(a) * (B * 0.18 + 0.03));
    const portHole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 10), m.mGlass);
    portHole.rotation.z = Math.PI / 2;
    portHole.rotation.y = a;
    portHole.position.set(px, fcY + 1.55, pz);
    foreGroup.add(portHole);
  }
  for (const side of [-1, 1]) {
    foreGroup.add(box(0.12, 1.85, 0.9, m.mDarkDeck, side * (txHalfW + 0.02), fcY + 0.15, -(fwdCenterFwd - 2.6)));
  }

  // Wide curved walk-around Bridge Deck apron + curved solid white front windbreak dodger.
  const brY = fcY + txH;
  const brHalfW = B * 0.365;
  const brRing = uHouseRing(fwdCenterFwd, brHalfW, -6.4, 6.5, B * 0.20);
  foreGroup.add(extrudeHull(ringToShape(brRing), 0.18, brY - 0.04, m.mTrim));
  foreGroup.add(extrudeHull(ringToShape(brRing), 0.06, brY + 0.14, m.mRoof));
  foreGroup.add(extrudeHull(uDodgerShape(fwdCenterFwd, brHalfW, -1.2, 6.5, B * 0.20, 0.2), 1.02, brY + 0.16, m.mTrim));
  foreGroup.add(extrudeHull(uDodgerShape(fwdCenterFwd, brHalfW + 0.04, -1.2, 6.54, B * 0.202, 0.24), 0.12, brY + 1.18, m.mBlack));
  // Aft pipe railing along the Bridge Deck apron.
  foreGroup.add(box(brHalfW * 2, 0.08, 0.08, m.mBlack, 0, brY + 1.05, -(fwdCenterFwd - 6.3)));

  // 3. Compact wingless rounded-front Pilothouse + outward-raked mullioned windows + raised roof housing + bell.
  const phY = brY + 0.18;
  const phFwd = fwdCenterFwd + 0.3;
  const phHalfW = B * 0.192;
  const phNoseD = B * 0.12;
  const sillH = 1.9;
  const glassH = 1.35;

  const phSillRing = uHouseRing(phFwd, phHalfW, -3.8, 3.6, phNoseD, 16);
  foreGroup.add(extrudeHull(ringToShape(phSillRing), sillH, phY, m.mHouse));

  const phTopRing = uHouseRing(phFwd, phHalfW + 0.16, -3.8, 3.92, phNoseD + 0.22, 16);
  foreGroup.add(loftedFrustum(phSillRing, phTopRing, phY + sillH, phY + sillH + glassH, m.mGlass));

  // Slanted white window mullions along the curved front arc.
  const arcCyLo = phFwd + 3.6 - phNoseD;
  const arcCyHi = phFwd + 3.92 - (phNoseD + 0.22);
  const pLo = new THREE.Vector3();
  const pHi = new THREE.Vector3();
  const mDir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    pLo.set(Math.cos(a) * phHalfW, phY + sillH, -(arcCyLo + Math.sin(a) * phNoseD));
    pHi.set(
      Math.cos(a) * (phHalfW + 0.16),
      phY + sillH + glassH,
      -(arcCyHi + Math.sin(a) * (phNoseD + 0.22)),
    );
    mDir.subVectors(pHi, pLo);
    const mul = new THREE.Mesh(new THREE.BoxGeometry(0.13, mDir.length(), 0.13), m.mTrim);
    mul.position.copy(pLo).addScaledVector(mDir, 0.5);
    mul.quaternion.setFromUnitVectors(up, mDir.normalize());
    foreGroup.add(mul);
  }

  // Neat curved white sunvisor + dark roof + raised rounded upper radar/compass housing + brass bell.
  const visorRing = uHouseRing(phFwd, phHalfW + 0.42, -3.95, 4.35, phNoseD + 0.45, 16);
  const visorY = phY + sillH + glassH;
  foreGroup.add(extrudeHull(ringToShape(visorRing), 0.22, visorY, m.mTrim));
  foreGroup.add(extrudeHull(ringToShape(phTopRing), 0.08, visorY + 0.22, m.mRoof));

  const capRing = uHouseRing(phFwd - 0.7, phHalfW * 0.64, -2.5, 2.3, phNoseD * 0.6, 12);
  foreGroup.add(extrudeHull(ringToShape(capRing), 0.92, visorY + 0.28, m.mHouse));
  foreGroup.add(extrudeHull(ringToShape(capRing), 0.08, visorY + 1.2, m.mRoof));
  const bellMat = new THREE.MeshStandardMaterial({ color: '#d8ad3b', roughness: 0.3, metalness: 0.75 });
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 0.38, 12), bellMat);
  bell.position.set(0, visorY + 0.6, -(phFwd + 2.5));
  foreGroup.add(bell);

  // 4. Radar mast: red/white lattice tower on the pilothouse roof with platform, rail and radar.
  const roofY = visorY + 1.28;
  const mastZ = -(phFwd - 0.9);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const foot = new THREE.Vector3(sx * 1.1, roofY, mastZ + sz * 0.9);
      const top = new THREE.Vector3(sx * 0.7, roofY + 4.6, mastZ + sz * 0.55);
      foreGroup.add(strutBetween(foot, top, 0.07, 0.06, m.mHull, 6));
    }
  }
  for (const hy of [1.3, 2.7, 4.0]) {
    const w = 1.1 - hy * 0.08;
    foreGroup.add(box(w * 2, 0.06, 0.06, m.mTrim, 0, roofY + hy, mastZ - 0.75 + hy * 0.05));
    foreGroup.add(box(w * 2, 0.06, 0.06, m.mTrim, 0, roofY + hy, mastZ + 0.75 - hy * 0.05));
    foreGroup.add(box(0.06, 0.06, 1.5, m.mTrim, -w, roofY + hy, mastZ));
    foreGroup.add(box(0.06, 0.06, 1.5, m.mTrim, w, roofY + hy, mastZ));
  }
  const platY = roofY + 4.6;
  foreGroup.add(box(2.1, 0.1, 1.5, m.mHull, 0, platY, mastZ));
  foreGroup.add(box(2.1, 0.06, 0.06, m.mTrim, 0, platY + 0.5, mastZ - 0.72));
  foreGroup.add(box(2.1, 0.06, 0.06, m.mTrim, 0, platY + 0.5, mastZ + 0.72));
  foreGroup.add(box(1.3, 0.07, 0.25, m.mBlack, 0, platY + 1.4, mastZ));
  foreGroup.add(strutBetween(new THREE.Vector3(0, platY, mastZ), new THREE.Vector3(0, platY + 1.6, mastZ), 0.05, 0.04, m.mTrim, 6));

  // Stairs + lifebuoys on the forward house (both sides).
  const lifebuoyGeo = new THREE.TorusGeometry(0.28, 0.09, 8, 16);
  for (const side of [-1, 1]) {
    const x0 = side * (brHalfW - 0.9);
    const x1 = side * (txHalfW + 0.2);
    const stairLo = new THREE.Vector3(x0, fcY + 0.05, -(fwdCenterFwd - 4.2));
    const stairHi = new THREE.Vector3(x1, brY, -(fwdCenterFwd - 1.2));
    foreGroup.add(strutBetween(stairLo, stairHi, 0.05, 0.05, m.mTrim, 6));
    const rl = stairLo.clone().add(new THREE.Vector3(0, 0.95, 0));
    const rh = stairHi.clone().add(new THREE.Vector3(0, 0.95, 0));
    foreGroup.add(strutBetween(rl, rh, 0.035, 0.035, m.mTrim, 6));
    for (const bz of [-(fwdCenterFwd - 5.6), -(fwdCenterFwd + 1.4)]) {
      const bu = new THREE.Mesh(lifebuoyGeo, m.mOrange);
      bu.rotation.y = Math.PI / 2;
      bu.position.set(side * (brHalfW + 0.1), brY + 0.65, bz);
      foreGroup.add(bu);
    }
  }

  // 5. 21 hatch covers (hull red) with raised coamings, side clamps, deck-edge rails and deck lights.
  const hatchStart = -L * 0.36 + 3.5;
  const hatchEnd = L * 0.34 - 3.5;
  const pitch = (hatchEnd - hatchStart) / hatchCount;
  const hw = B * 0.34;
  const clampGeo = new THREE.BoxGeometry(0.24, 0.5, 0.3);
  const clamps = new THREE.InstancedMesh(clampGeo, m.mBlack, hatchCount * 14);
  const mtx = new THREE.Matrix4();
  let ci = 0;
  for (let i = 0; i < hatchCount; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    const hl = pitch * 0.9;
    (z < 0 ? foreGroup : aftGroup).add(box(hw * 2, 0.62, hl, m.mHull, 0, deckY, z));
    for (const sd of [-1, 1]) {
      for (let k = 0; k < 7; k++) {
        mtx.makeTranslation(sd * (hw + 0.12), deckY + 0.3, z - hl / 2 + hl * ((k + 0.5) / 7));
        clamps.setMatrixAt(ci++, mtx);
      }
    }
  }
  foreGroup.add(clamps);

  const postGeo = new THREE.BoxGeometry(0.06, 1.0, 0.06);
  const railN = Math.floor((hatchEnd - hatchStart) / 2.6);
  const posts = new THREE.InstancedMesh(postGeo, m.mTrim, railN * 2);
  let pi = 0;
  const zs = hatchStart - 1.5;
  const ze = hatchEnd + 1.5;
  for (let i = 0; i < railN; i++) {
    const z = zs + ((ze - zs) * i) / (railN - 1);
    for (const sd of [-1, 1]) {
      mtx.makeTranslation(sd * (B / 2 - 0.12), deckY + 0.5, z);
      posts.setMatrixAt(pi++, mtx);
    }
  }
  foreGroup.add(posts);
  for (const sd of [-1, 1]) {
    const mid = (zs + ze) / 2;
    aftGroup.add(box(0.05, 0.05, ze - zs, m.mTrim, sd * (B / 2 - 0.12), deckY + 1.0, mid));
    aftGroup.add(box(0.04, 0.04, ze - zs, m.mTrim, sd * (B / 2 - 0.12), deckY + 0.55, mid));
    // deck light poles with curved arms
    for (let i = 1; i < hatchCount; i += 3) {
      const z = hatchStart + pitch * i;
      const grp = z < 0 ? foreGroup : aftGroup;
      grp.add(box(0.1, 3.4, 0.1, m.mTrim, sd * (B / 2 - 0.3), deckY, z));
      grp.add(box(0.8, 0.07, 0.07, m.mTrim, sd * (B / 2 - 0.7), deckY + 3.35, z));
      grp.add(box(0.26, 0.22, 0.3, m.mGlass, sd * (B / 2 - 1.1), deckY + 3.15, z));
    }
  }

  // Travelling hatch crane (cream gantry straddling the hatches).
  const craneZ = hatchStart + pitch * 8.5;
  const mCrane = m.mHouse;
  for (const sd of [-1, 1]) {
    foreGroup.add(box(0.45, 3.0, 1.1, mCrane, sd * (B * 0.4), deckY, craneZ));
    foreGroup.add(box(0.3, 0.3, 4.2, mCrane, sd * (B * 0.4), deckY + 2.9, craneZ));
  }
  foreGroup.add(box(B * 0.84, 0.5, 1.2, mCrane, 0, deckY + 3.0, craneZ));
  foreGroup.add(box(B * 0.84, 0.12, 0.12, m.mTrim, 0, deckY + 3.9, craneZ - 0.5));
  foreGroup.add(box(B * 0.84, 0.12, 0.12, m.mTrim, 0, deckY + 3.9, craneZ + 0.5));

  // Radar scanner disc and company/signal flags on the forward mast.
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.5, 0.22, 24), m.mTrim);
  disc.position.set(0, platY + 1.75, mastZ);
  foreGroup.add(disc);
  const flagMat = makeStarMaterial();
  for (const [fy, fz, fw] of [[0.9, 0.2, 1.1], [0.2, 1.0, 1.0]] as const) {
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(fw, fw * 0.7), new THREE.MeshBasicMaterial({ color: '#f4f2ee', side: THREE.DoubleSide }));
    flag.position.set(0, platY + fy + 0.7, mastZ - fz - fw / 2);
    flag.rotation.y = Math.PI / 2;
    foreGroup.add(flag);
    const star = new THREE.Mesh(new THREE.PlaneGeometry(fw * 0.5, fw * 0.5), flagMat);
    star.position.set(0.02, platY + fy + 0.7, mastZ - fz - fw / 2);
    star.rotation.y = Math.PI / 2;
    foreGroup.add(star);
  }

  // Hull name boards (black lettering on the white forecastle and aft cabin sides).
  const nameMat = makeNameMaterial('EDMUND FITZGERALD', '#14161a');
  for (const sd of [-1, 1]) {
    const bp = bowOuterCurve.getPoint(0.1);
    const bt = bowOuterCurve.getTangent(0.1);
    const bn = new THREE.Mesh(new THREE.PlaneGeometry(8, 0.9), nameMat);
    bn.position.set(sd * (bp.x + 0.08), deckY + 0.95, -bp.y);
    bn.rotation.y = sd > 0 ? Math.atan2(bt.y, bt.x) : -Math.atan2(bt.y, bt.x);
    foreGroup.add(bn);
  }

  // 6. Aft quarters: white two-deck house with portholes, boat deck, lifeboats, mast with stays and the stack.
  const aftZ = L / 2 - 20.5;
  const houseFront = aftZ - 10.0;
  aftGroup.add(extrudeHull(fitzAftHouseShape(L, B, houseFront, 1.0), 1.9, deckY, m.mHull)); // rust-red topsides
  aftGroup.add(extrudeHull(fitzAftHouseShape(L, B, houseFront, 1.0), 1.3, deckY + 1.9, m.mHouse)); // white name band
  aftGroup.add(extrudeHull(fitzAftHouseShape(L, B, houseFront - 0.2, 0.6), 0.18, deckY + 3.2, m.mHull)); // red roof deck
  const portGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10);
  portGeo.rotateZ(Math.PI / 2);
  const aftPorts = new THREE.InstancedMesh(portGeo, m.mGlass, 2 * 12);
  let ai = 0;
  for (const sd of [-1, 1]) {
    for (let k = 0; k < 12; k++) {
      const pz = aftZ - 9 + k * 1.2;
      mtx.makeTranslation(sd * (fitzSternHalfWidth(L, B, pz, 1.0) + 0.03), deckY + 2.55, pz);
      aftPorts.setMatrixAt(ai++, mtx);
    }
  }
  aftGroup.add(aftPorts);
  aftGroup.add(box(B * 0.58, 2.7, 13.5, m.mHouse, 0, deckY + 3.4, aftZ + 0.8));
  aftGroup.add(box(B * 0.585, 0.7, 13.55, m.mGlass, 0, deckY + 4.5, aftZ + 0.8));
  aftGroup.add(box(B * 0.62, 0.2, 14.0, m.mTrim, 0, deckY + 6.1, aftZ + 0.8));
  // Rails around the boat deck.
  for (const sd of [-1, 1]) {
    aftGroup.add(box(0.05, 0.05, 14.0, m.mTrim, sd * (B * 0.31), deckY + 7.2, aftZ + 0.8));
    aftGroup.add(box(0.05, 0.05, 14.0, m.mTrim, sd * (B * 0.31), deckY + 6.7, aftZ + 0.8));
  }
  aftGroup.add(box(B * 0.62, 0.05, 0.05, m.mTrim, 0, deckY + 7.2, aftZ + 7.8));
  for (const nm of [nameMat]) {
    for (const sd of [-1, 1]) {
      const an = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.0), nm);
      an.position.set(sd * (B / 2 - 1.0 + 0.1), deckY + 2.5, aftZ - 5.5);
      an.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
      aftGroup.add(an);
    }
  }

  const boatGeo = new THREE.CapsuleGeometry(0.85, 3.8, 4, 10);
  boatGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    const boat = new THREE.Mesh(boatGeo, m.mTrim);
    boat.position.set(side * (B * 0.33), deckY + 4.0, aftZ - 0.5);
    aftGroup.add(boat);
  }

  // Red ventilators on the aft roof deck beside the stack.
  for (const sd of [-1, 1]) {
    for (const vz of [aftZ - 4.5, aftZ + 4.5]) {
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 1.4, 12), m.mHull);
      vent.position.set(sd * B * 0.3, deckY + 3.2 + 0.18 + 0.7, vz);
      aftGroup.add(vent);
    }
  }

  // Aft mast with stays down to the house and the stern.
  const boatDeckY = deckY + 6.3;
  const aftMastZ = aftZ - 5.0;
  const mastTopA = new THREE.Vector3(0, boatDeckY + 12.5, aftMastZ);
  aftGroup.add(strutBetween(new THREE.Vector3(0, boatDeckY, aftMastZ), mastTopA, 0.16, 0.08, m.mHull, 8));
  aftGroup.add(box(2.4, 0.08, 0.08, m.mBlack, 0, boatDeckY + 11.5, aftMastZ));
  aftGroup.add(box(0.3, 0.1, 0.1, m.mBlack, 0, boatDeckY + 12.7, aftMastZ));
  const stayAttach = mastTopA.clone().setY(boatDeckY + 10.5);
  const stays: Array<[number, number, number]> = [
    [-B * 0.3, boatDeckY, aftZ - 7.2],
    [B * 0.3, boatDeckY, aftZ - 7.2],
    [-B * 0.3, boatDeckY, aftZ + 8],
    [B * 0.3, boatDeckY, aftZ + 8],
  ];
  for (const [sx, sy, sz] of stays) {
    aftGroup.add(strutBetween(new THREE.Vector3(sx, sy, sz), stayAttach, 0.02, 0.02, m.mBlack, 4));
  }

  // Stack: hull red, wide yellow band with red star emblem, black rain cap.
  const stackPivot = new THREE.Group();
  stackPivot.position.set(0, deckY + 6.2, aftZ + 3.8);
  stackPivot.rotation.x = 0.04;
  const sBase = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.2, 2.4, 28), m.mHull);
  sBase.position.y = 1.2;
  const sBand = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.1, 2.6, 28), m.mStack);
  sBand.position.y = 3.7;
  const sTop = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 2.0, 2.0, 28), m.mHull);
  sTop.position.y = 6.0;
  const sCap = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.9, 0.3, 28), m.mHull);
  sCap.position.y = 7.15;
  stackPivot.add(sBase, sBand, sTop, sCap);
  const starMat = makeStarMaterial();
  for (const sd of [-1, 1]) {
    const star = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.0), starMat);
    star.position.set(sd * 2.07, 3.7, 0);
    star.rotation.y = sd > 0 ? Math.PI / 2 : -Math.PI / 2;
    stackPivot.add(star);
  }
  aftGroup.add(stackPivot);

  // Bridge eye cleanly in front of the pilothouse glass under the sunvisor.
  return new THREE.Vector3(0, phY + sillH + glassH * 0.48, -(phFwd + 4.4));
}

function makeNameMaterial(text: string, color: string): THREE.MeshBasicMaterial {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 114;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = color;
    g.font = '600 78px "Helvetica Neue", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text.split('').join(String.fromCharCode(8202)), 512, 60);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function makeStarMaterial(): THREE.MeshBasicMaterial {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#b3261e';
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 60 : 25;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      g.lineTo(64 + Math.cos(a) * r, 66 + Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

function tugBowFenderShape(L: number, B: number): THREE.Shape {
  const hb = B / 2;
  const bow = L / 2;
  const bowStart = L * 0.30;
  const bowLen = bow - bowStart;
  const tipW = hb * 0.62;
  const ctrl1Fwd = bowStart + bowLen * 0.68;
  const ctrl2Fwd = bow - bowLen * 0.06;

  const stbd = new THREE.CubicBezierCurve(
    new THREE.Vector2(hb, bowStart),
    new THREE.Vector2(hb, ctrl1Fwd),
    new THREE.Vector2(tipW, ctrl2Fwd),
    new THREE.Vector2(0, bow),
  );
  const port = new THREE.CubicBezierCurve(
    new THREE.Vector2(0, bow),
    new THREE.Vector2(-tipW, ctrl2Fwd),
    new THREE.Vector2(-hb, ctrl1Fwd),
    new THREE.Vector2(-hb, bowStart),
  );

  const pts: THREE.Vector2[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) pts.push(stbd.getPoint(0.2 + (0.8 * i) / N));
  for (let i = 1; i <= N; i++) pts.push(port.getPoint((0.8 * i) / N));

  const outer: THREE.Vector2[] = [];
  const inner: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const pPrev = pts[Math.max(0, i - 1)]!;
    const pNext = pts[Math.min(pts.length - 1, i + 1)]!;
    const tx = pNext.x - pPrev.x;
    const ty = pNext.y - pPrev.y;
    const len = Math.hypot(tx, ty) || 1;
    // Right-hand outward normal for CCW outer: (ty, -tx).
    const nx = ty / len;
    const ny = -tx / len;
    outer.push(new THREE.Vector2(p.x + nx * 0.24, p.y + ny * 0.24));
    inner.push(new THREE.Vector2(p.x - nx * 0.14, p.y - ny * 0.14));
  }
  const s = new THREE.Shape();
  s.moveTo(outer[0]!.x, outer[0]!.y);
  for (let i = 1; i < outer.length; i++) s.lineTo(outer[i]!.x, outer[i]!.y);
  for (let i = inner.length - 1; i >= 0; i--) s.lineTo(inner[i]!.x, inner[i]!.y);
  s.closePath();
  return s;
}

function populateTug(
  L: number,
  B: number,
  deckY: number,
  foreGroup: THREE.Group,
  aftGroup: THREE.Group,
  m: Record<'mHouse' | 'mTrim' | 'mGlass' | 'mStack' | 'mBlack' | 'mRoof' | 'mDarkDeck' | 'mOrange', THREE.Material>,
): THREE.Vector3 {
  const mSteel = new THREE.MeshStandardMaterial({ color: '#7f8992', roughness: 0.45, metalness: 0.65 });

  // 1. Heavy black rubber bow push fender, side rub-rails, and Intercon pin rams on forward shoulders.
  foreGroup.add(extrudeHull(tugBowFenderShape(L, B), 1.45, deckY - 0.35, m.mBlack));
  foreGroup.add(box(2.2, 0.9, 1.8, m.mBlack, 0, deckY, -(L / 2 - 5.2))); // forward capstan/winch

  const pinZ = -(L / 2 - 7.5);
  for (const side of [-1, 1]) {
    foreGroup.add(box(0.24, 0.42, L * 0.28, m.mBlack, side * (B / 2 - 0.02), deckY - 0.25, -L * 0.18));
    aftGroup.add(box(0.24, 0.42, L * 0.28, m.mBlack, side * (B / 2 - 0.02), deckY - 0.25, L * 0.22));
    // Intercon pin ram cylinder + square bolster housing aligned to barge notch height.
    foreGroup.add(box(0.65, 1.05, 1.35, m.mBlack, side * (B / 2 - 0.2), deckY + 0.35, pinZ));
    const pinRam = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.15, 12), mSteel);
    pinRam.rotation.z = Math.PI / 2;
    pinRam.position.set(side * (B / 2 + 0.12), deckY + 0.85, pinZ);
    foreGroup.add(pinRam);
  }

  // 2. Main lower deckhouse split across midship + upper house apron + portholes.
  const mainH = 2.9;
  const hw = B * 0.36;
  foreGroup.add(box(hw * 2, mainH, 9.6, m.mHouse, 0, deckY, -4.8));
  aftGroup.add(box(hw * 2, mainH, 2.2, m.mHouse, 0, deckY, 1.1));
  foreGroup.add(box(hw * 2 + 0.3, 0.18, 9.8, m.mRoof, 0, deckY + mainH, -4.9));
  aftGroup.add(box(hw * 2 + 0.3, 0.18, 2.4, m.mRoof, 0, deckY + mainH, 1.2));
  for (const side of [-1, 1]) {
    for (const pz of [-6.8, -3.6, -1.2]) {
      foreGroup.add(box(0.16, 0.42, 0.65, m.mGlass, side * (hw + 0.04), deckY + 1.45, pz));
    }
    aftGroup.add(box(0.16, 0.42, 0.65, m.mGlass, side * (hw + 0.04), deckY + 1.45, 1.1));
  }

  // 3. Elevated ATB tower trunk + upper wheelhouse (~12 m above waterline to see cleanly over the barge).
  const towerY = deckY + mainH + 0.18;
  const towerH = 5.4;
  foreGroup.add(box(4.4, towerH, 4.8, m.mHouse, 0, towerY, -2.5));
  const phY = towerY + towerH;
  const phH = 2.35;
  foreGroup.add(box(6.4, phH, 5.4, m.mHouse, 0, phY, -2.9));
  foreGroup.add(box(6.48, 0.88, 5.48, m.mGlass, 0, phY + 1.05, -2.9));
  foreGroup.add(box(7.1, 0.22, 6.2, m.mTrim, 0, phY + phH, -3.0));
  // Bridge wing dodger rails & radar mast on upper wheelhouse roof.
  const mastY = phY + phH + 0.22;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 4.8, 8), m.mOrange);
  mast.position.set(0, mastY + 2.4, -2.4);
  foreGroup.add(mast);
  foreGroup.add(box(2.8, 0.18, 0.28, m.mTrim, 0, mastY + 3.6, -2.5));

  // 4. Twin side-by-side angled stacks aft on lower deckhouse + stern towing winch & H-bitt.
  for (const side of [-1, 1]) {
    const stkPivot = new THREE.Group();
    stkPivot.position.set(side * 2.55, towerY, 1.4);
    stkPivot.rotation.x = 0.1;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 3.6, 16), m.mStack);
    body.position.y = 1.8;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.56, 0.85, 16), m.mBlack);
    cap.position.y = 4.0;
    stkPivot.add(body, cap);
    aftGroup.add(stkPivot);
  }

  // Stern towing winch drum & H-bitt just aft of deckhouse (hawser wire attaches at z = +0.09 * L).
  const winchZ = 0.068 * L;
  aftGroup.add(box(3.4, 1.35, 1.4, m.mBlack, 0, deckY, winchZ));
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 2.2, 14), mSteel);
  drum.rotation.z = Math.PI / 2;
  drum.position.set(0, deckY + 0.9, winchZ + 0.12);
  aftGroup.add(drum);

  const bittZ = 0.09 * L;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 1.65, 10), m.mBlack);
    post.position.set(side * 0.68, deckY + 0.82, bittZ);
    aftGroup.add(post);
  }
  aftGroup.add(box(2.1, 0.3, 0.34, m.mBlack, 0, deckY + 1.15, bittZ));

  // Elevated ATB eye directly behind the forward pilothouse windows, seeing clearly over barge hatches.
  return new THREE.Vector3(0, phY + 1.5, -5.8);
}

function populateBarge(
  L: number,
  B: number,
  deckY: number,
  hatchCount: number,
  notch: { depth: number; halfWidth: number } | undefined,
  foreGroup: THREE.Group,
  aftGroup: THREE.Group,
  m: Record<'mHouse' | 'mTrim' | 'mGlass' | 'mBlack' | 'mRoof' | 'mDarkDeck' | 'mHatch', THREE.Material>,
): THREE.Vector3 {
  const mSteel = new THREE.MeshStandardMaterial({ color: '#78828b', roughness: 0.5, metalness: 0.6 });

  // 1. Low-profile white forward bow thruster & machinery house + hawser towing chock/bitts.
  const fcH = 2.15;
  foreGroup.add(extrudeHull(bluffForecastleShape(L, B, 0.395), fcH, deckY, m.mHouse));
  foreGroup.add(extrudeHull(bluffForecastleShape(L, B, 0.395, 0.24), 0.08, deckY + fcH, m.mRoof));
  const fcTopY = deckY + fcH + 0.08;
  foreGroup.add(box(1.5, 0.65, 1.2, m.mBlack, 0, fcTopY, -0.48 * L)); // bow towing bullnose fairlead
  for (const side of [-1, 1]) {
    const bitt = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 1.0, 10), m.mBlack);
    bitt.position.set(side * 1.35, fcTopY + 0.5, -0.46 * L);
    foreGroup.add(bitt);
  }

  // 2. Cargo hatches along spar deck (split fore/aft at z = 0).
  const hatchStart = -L * 0.36;
  const hatchEnd = L * 0.35;
  const pitch = (hatchEnd - hatchStart) / hatchCount;
  for (let i = 0; i < hatchCount; i++) {
    const z = hatchStart + pitch * (i + 0.5);
    (z < 0 ? foreGroup : aftGroup).add(box(B * 0.68, 0.62, pitch * 0.66, m.mHatch, 0, deckY, z));
  }

  // 3. Stern notch vertical Intercon pin ladder racks + aft transom wing bollards.
  if (notch) {
    const rackZ = L / 2 - 8.5;
    const rackH = Math.max(deckY - 0.1, 3.0);
    for (const side of [-1, 1]) {
      const xWall = side * (notch.halfWidth - 0.12);
      aftGroup.add(box(0.32, rackH + 0.2, 2.2, m.mBlack, xWall, 0.1, rackZ));
      aftGroup.add(box(0.36, rackH, 0.9, mSteel, xWall - side * 0.08, 0.2, rackZ));
      aftGroup.add(box(1.6, 0.8, 1.4, m.mDarkDeck, side * (B / 2 - 1.9), deckY, L / 2 - 4.0));
    }
  }

  return new THREE.Vector3(0, fcTopY + 1.8, -L * 0.44);
}
