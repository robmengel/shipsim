// Procedural Great Lakes freighter hulls built from vessel dimensions, split cleanly into
// foreGroup (z <= 0) and aftGroup (z >= 0) so midship structural breakup animates seamlessly.
// Bow points to -Z (north at heading 0).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';

import { buildMarkVMesh, createMarkV, type MarkVParts } from './MarkVMesh';
import { NavLightRig, createStandardNavLightDefs } from './NavLights';
import { SearchlightRig, WhistlePuffRig } from './SearchlightRig';
import {
  buildTregurthaMesh,
  createPaulRTregurtha,
  type TregurthaParts,
} from './TregurthaMesh';
import {
  buildEdmundFitzgeraldMesh,
  createEdmundFitzgerald,
  type EdmundFitzgeraldParts,
} from './EdmundFitzgeraldMesh';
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
import {
  buildSsBadgerMesh,
  createSsBadger,
  type SsBadgerParts,
} from './SsBadgerMesh';
import {
  buildTugMinnesotaMesh,
  createTugMinnesota,
  type TugMinnesotaParts,
} from './TugMinnesotaMesh';
import {
  buildVikingOctantisMesh,
  createVikingOctantis,
  type VikingOctantisParts,
} from './VikingOctantisMesh';
import {
  buildSsChadMesh,
  createSsChad,
  type SsChadParts,
} from './SsChadMesh';
import {
  buildRecreationalVesselMesh,
  isRecreationalVesselStyle,
} from './RecreationalBoats';

export {
  createEdmundFitzgerald,
  createWilfredSykes,
  createUssSilversides,
  createSsBadger,
  createTugMinnesota,
  createVikingOctantis,
  createSsChad,
  createPaulRTregurtha,
  createMarkV,
  type VesselMeshInfo,
  type EdmundFitzgeraldParts,
  type WilfredSykesParts,
  type UssSilversidesParts,
  type SsBadgerParts,
  type TugMinnesotaParts,
  type VikingOctantisParts,
  type SsChadParts,
  type TregurthaParts,
  type MarkVParts,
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

interface BluffBowParams {
  hb: number;
  bowStart: number;
  bow: number;
  ctrl1Fwd: number;
  ctrl2X: number;
  ctrl2Fwd: number;
}

/** Shared bluff-shoulder, pointed-tip bow contour parameters used across barge hull and forecastle. */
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

/** Fore hull shape; `'barge'` holds full beam to ~40.5% L; `'tug'` uses a rounded pusher bow. */
function foreHullShape(L: number, B: number, style: VesselDefinition['visual']['style'], inset = 0): THREE.Shape {
  const s = new THREE.Shape();
  if (style === 'barge') {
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

/** Bluff forecastle shell from `startFrac * L` to the bow, matching `foreHullShape(..., 'barge')`. */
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

function attachVesselEquipment(info: VesselMeshInfo, def: VesselDefinition): VesselMeshInfo {
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const style = def.visual.style;
  const deckY = Math.max(1.0, D - T);
  const eye = info.bridgeEye;
  const isBarge = style === 'barge';
  const isPlaning = style === 'mark-v';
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

  const fitzParts = info.group.userData.edmundFitzgerald as EdmundFitzgeraldParts | undefined;
  if (fitzParts) {
    const eq = fitzParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      mastAftY: eq.mastAftY,
      mastAftZ: eq.mastAftZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), info.foreGroup, 1.0);
    info.whistlePuff = new WhistlePuffRig(eq.whistleOrigin.clone(), info.aftGroup, 1.0);
    return info;
  }

  const badgerParts = info.group.userData.ssBadger as SsBadgerParts | undefined;
  if (badgerParts) {
    const eq = badgerParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      mastAftY: eq.mastAftY,
      mastAftZ: eq.mastAftZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    const puffGroup = eq.whistleOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 0.95);
    info.whistlePuff = new WhistlePuffRig(eq.whistleOrigin.clone(), puffGroup, 1.0);
    return info;
  }

  const tregParts = info.group.userData.paulRTregurtha as TregurthaParts | undefined;
  if (tregParts) {
    const eq = tregParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      mastAftY: eq.mastAftY,
      mastAftZ: eq.mastAftZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    const puffGroup = eq.whistleOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 1.0);
    info.whistlePuff = new WhistlePuffRig(eq.whistleOrigin.clone(), puffGroup, 1.05);
    return info;
  }

  const markVParts = info.group.userData.markV as MarkVParts | undefined;
  if (markVParts) {
    const eq = markVParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 0.48);
    info.whistlePuff = null;
    return info;
  }

  const mnParts = info.group.userData.tugMinnesota as TugMinnesotaParts | undefined;
  if (mnParts) {
    const eq = mnParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    const puffGroup = eq.whistleOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 0.62);
    info.whistlePuff = new WhistlePuffRig(eq.whistleOrigin.clone(), puffGroup, 0.45);
    return info;
  }

  const voParts = info.group.userData.vikingOctantis as VikingOctantisParts | undefined;
  if (voParts) {
    const eq = voParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      mastAftY: eq.mastAftY,
      mastAftZ: eq.mastAftZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    const puffGroup = eq.whistleOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 0.95);
    info.whistlePuff = new WhistlePuffRig(eq.whistleOrigin.clone(), puffGroup, 0.85);
    return info;
  }

  const ssChadParts = info.group.userData.ssChad as SsChadParts | undefined;
  if (ssChadParts) {
    const eq = ssChadParts.equipment;
    const defs = createStandardNavLightDefs({
      beamM: eq.sideSpanM / 0.96,
      lengthM: L,
      sideZ: eq.sideZ,
      sideY: eq.sideY,
      mastForeY: eq.mastForeY,
      mastForeZ: eq.mastForeZ,
      sternY: eq.sternY,
      sternZ: eq.sternZ,
      sizeScale: 0.35,
    });
    info.navLights = new NavLightRig(defs, info.foreGroup, info.aftGroup);
    const slGroup = eq.searchlightOrigin.z < 0 ? info.foreGroup : info.aftGroup;
    info.searchlight = new SearchlightRig(eq.searchlightOrigin.clone(), slGroup, 0.22);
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
  if (isRecreationalVesselStyle(def.visual.style)) return buildRecreationalVesselMesh(def);
  if (def.visual.style === 'fitzgerald') return attachVesselEquipment(buildEdmundFitzgeraldMesh(def), def);
  if (def.visual.style === 'tregurtha') return attachVesselEquipment(buildTregurthaMesh(def), def);
  if (def.visual.style === 'mark-v') return attachVesselEquipment(buildMarkVMesh(def), def);
  if (def.visual.style === 'wilfred-sykes') return attachVesselEquipment(buildWilfredSykesMesh(def), def);
  if (def.visual.style === 'silversides') return attachVesselEquipment(buildUssSilversidesMesh(def), def);
  if (def.visual.style === 'ss-badger') return attachVesselEquipment(buildSsBadgerMesh(def), def);
  if (def.visual.style === 'tug-minnesota') return attachVesselEquipment(buildTugMinnesotaMesh(def), def);
  if (def.visual.style === 'viking-octantis') return attachVesselEquipment(buildVikingOctantisMesh(def), def);
  if (def.visual.style === 'ss-chad') return attachVesselEquipment(buildSsChadMesh(def), def);
  const { length: L, beam: B, draft: T, depth: D } = def.dimensions;
  const vis = def.visual;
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
  const mHatch = std('#853d27', 0.75, 0.2);
  const mOrange = std('#d46a28', 0.55, 0.25);

  const g = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  g.add(foreGroup, aftGroup);

  const designT = def.dimensions.designDraft ?? T;
  const bootTop = Math.min(Math.max(0.35, designT - T + 0.35), Math.max(freeboard - 0.15, 0.35));
  const notch = vis.notch;
  const cruiserStern = vis.style === 'tug';
  const parts: Array<[THREE.Group, THREE.Shape, THREE.Shape]> = [
    [foreGroup, foreHullShape(L, B, vis.style), foreHullShape(L, B, vis.style, 0.25)],
    [
      aftGroup,
      aftHullShape(L, B, cruiserStern, 0, notch, 0.34),
      aftHullShape(L, B, cruiserStern, 0.25, notch, 0.34),
    ],
  ];
  for (const [part, outer, inner] of parts) {
    part.add(extrudeHull(outer, T + bootTop, -T, mBottom));
    part.add(extrudeHull(outer, Math.max(freeboard - bootTop, 0.1), bootTop, mHull));
    part.add(extrudeHull(inner, 0.06, freeboard, mDeck));
  }

  const deckY = freeboard;
  let bridgeEye: THREE.Vector3;

  if (vis.style === 'tug') {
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
    pivot.position.set(du.y, -T + du.rudder.span / 2, L / 2 - (vis.style === 'tug' ? 1.8 : 0.6));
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
