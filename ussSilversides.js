// Standalone procedural Three.js (ES module, r160+) 3D model of the World War II
// Gato-class fleet submarine USS Silversides (SS-236), built 1940-1941 at Mare Island
// Navy Yard, Vallejo, CA (commissioned 15 December 1941) and preserved as a National
// Historic Landmark at the USS Silversides Submarine Museum in Muskegon, Michigan.
//
// Modeled directly from official U.S. Navy Bureau of Ships (Government Yard) 311'-9"
// Fleet Submarine Booklet of General Plans (Plates 2, 3, 4, 5 & 8: General Dimensions,
// Outboard Profile, Inboard Profile, Main Deck & Typical Sections at Frames 10..128)
// and high-resolution photographs of USS Silversides (SS-236) in Muskegon, MI (including
// her October 2026 post-drydock return and close-up bridge/deck surveys):
//
//   - Principal dimensions (Plate No. 2 & Mare Island SS-236 register):
//       Length Overall (LOA):            311'-9"   (95.02 m)
//       Length Between Perpendiculars:   307'-0"   (93.57 m; +4'-8" stem projection fwd of FP)
//       Breadth, Extreme (saddle tanks): 27'-3.5"  (8.32 m; half-beam 4.16 m)
//       Pressure Hull Diameter:          16'-0.38" (4.89 m; axis 12'-0" / 3.66 m above keel)
//       Mean Surface Draft (DWL):        15'-3"    (4.65 m; y_keel = -4.65 m, y_DWL = 0.00 m)
//       Length of Straight Keel:         154'-7.6" (47.13 m)
//       Top of Strength Hull on CL:      20'-3"    above keel (+1.52 m above DWL)
//       Main Superstructure Deck Mid:    22'-4"    above keel (+2.16 m above DWL)
//       Conning Tower Plating / Bridge:  28'-4.25" / 29'-4.25" above keel (+3.99 / +4.30 m)
//       Top of Periscope Shears:         47'-3.5"  above keel (+9.77 m above DWL)
//       Highest Periscope Extended:      66'-9"    above keel (+15.70 m above DWL)
//   - Exact BuShips Frame-Station Spacing Table (Frames 0..137, 24" & 30" intervals).
//   - Photo-verified USS Silversides (SS-236) configuration:
//       * Mare Island Government-yard limber-hole pattern: 9 arched bow buoyancy flood
//         openings per side with paired upper bleed holes, 2 lower slots ahead of bow
//         planes, double-row oval/rounded-rect limber slots from Fr. 21 to Fr. 47, single
//         row from Fr. 48 to Fr. 107 (with 4-slot vertical stack at Fr. 78), and low
//         exhaust/flood ports along the matte-black anti-soot stern casing (Fr. 108..133).
//       * Starboard-only recessed stockless bow anchor at Fr. 13.5; port towing/mooring slot.
//       * Folding bow diving planes at Fr. 19 (stowed folded upward against superstructure
//         by default, or deployable horizontally).
//       * Late-war Mare Island cut-down stepped conning tower fairwater (Fr. 46..64) with
//         3 deck-edge gusset brackets per side, open cockpit bridge wind-deflector brow,
//         arched lookout cutouts, port & starboard sidelight boxes, 12" signal searchlight,
//         Mk 9 TBT pedestals, port bridge Japanese ship kill scoreboard & cartoon Silversides
//         torpedo-fish diamond emblem, and exposed 4-tier structural I-beam periscope shears
//         carrying SJ surface-search radar dish, SD mast, RDF loop, and Nos. 1 & 2 periscopes.
//       * Armament (photo-verified Muskegon layout):
//           - Forward cigarette deck (Fr. 48): 20mm Oerlikon Mk 4 AA cannon w/ twin shields;
//           - After cigarette deck (Fr. 61):   40mm Bofors Mk 1 wet-mount AA cannon;
//           - After main deck (Fr. 72.5):      4"/50 caliber Mk 9 wet-mount deck gun AFT of
//                                              the conning tower (no main gun forward);
//           - Forward torpedo loading skid w/ Mk 14 torpedo display cradle (Fr. 38..41);
//           - 10 x 21-inch torpedo tube outer shutters (6 bow, 4 stern).
//       * Underwater hull: 15-station lofted double-hull saddle tanks, 45-deg bilge keels
//         (Fr. 46..86), inverted-teardrop aft torpedo body & vertical centerline skeg,
//         twin diverging shafts (1 deg 39' outboard rake), A-frame struts, twin 4-blade
//         bronze propellers (18'-6" fwd of AP), guarded stern diving planes, and balanced
//         underhung rudder (10'-6" fwd of AP).
//
// Coordinate frame (1 unit = 1 meter at scale = 1):
//   Origin (0, 0, 0) at midships (LOA / 2) on the design surface waterline (y = 0).
//   +X = Starboard, -X = Port, +Y = Up, -Z = Bow (forward), +Z = Stern (aft).

import * as THREE from 'three';

const FT = 0.3048;
const IN = 0.0254;

export const SILVERSIDES_SPECS = {
  loa: (311 + 9 / 12) * FT, // 95.0214 m
  lbp: 307 * FT, // 93.5736 m
  fwdProj: (4 + 8 / 12) * FT, // 1.4224 m forward of F.P. (Frame 0)
  beamExtreme: (27 + 3.5 / 12) * FT, // 8.3185 m across saddle tanks
  beamPressure: (16 + 0.375 / 12) * FT, // 4.8863 m strength hull OD
  draft: (15 + 3 / 12) * FT, // 4.6482 m mean surface draft
  keelLength: (154 + 7.625 / 12) * FT, // 47.1328 m straight keel
};

const DEFAULT_PALETTE = {
  hazeGray: '#8b939b',
  mediumGray: '#6f7780',
  gunmetal: '#363c43',
  hullBlack: '#15181c',
  antiFoulingDark: '#1c1819',
  saddleDark: '#555d66',
  deckTeakBlack: '#1b1e23',
  deckSteelBlack: '#252a30',
  shearsGray: '#7e8790',
  chromeSteel: '#cfd7de',
  bronze: '#b48842',
  brass: '#d4ab40',
  whiteMark: '#f1f2ee',
  liferingOrange: '#d94e24',
  portRed: '#cc2929',
  stbdGreen: '#1fa65a',
  torpedoGreen: '#3b4f3f',
  torpedoWarhead: '#262b30',
  glassDark: '#12212e',
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(t) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

function smooth(t) {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Exact U.S. Navy BuShips Frame-to-Z coordinate conversion (Plate No. 2 General Dimensions).
 * Frame 0 = Forward Perpendicular (F.P.), located 4'-8" aft of extreme bow bullnose tip.
 * Bow tip = -LOA/2 (-47.5107 m), Stern tip = +LOA/2 (+47.5107 m).
 *
 * Spacing intervals:
 *   Fr.   0 ..  35 : 24" (2.0 ft) ->  70.0 ft
 *   Fr.  35 ..  62 : 30" (2.5 ft) -> 137.5 ft
 *   Fr.  62 ..  69 : 24" (2.0 ft) -> 151.5 ft
 *   Fr.  69 .. 103 : 30" (2.5 ft) -> 236.5 ft
 *   Fr. 103 .. 104 : 24" (2.0 ft) -> 238.5 ft
 *   Fr. 104 .. 106 : 30" (2.5 ft) -> 243.5 ft
 *   Fr. 106 .. 137 : 24" (2.0 ft) -> 305.5 ft (A.P. at 307.0 ft)
 */
export function frameToZ(frame) {
  const segs = [
    [0, 35, 2.0],
    [35, 62, 2.5],
    [62, 69, 2.0],
    [69, 103, 2.5],
    [103, 104, 2.0],
    [104, 106, 2.5],
    [106, 140, 2.0],
  ];
  let ftAftFp = 0;
  if (frame < 0) {
    ftAftFp = frame * 2.0;
  } else {
    for (const [f0, f1, sp] of segs) {
      if (frame <= f1) {
        ftAftFp += (frame - f0) * sp;
        break;
      }
      ftAftFp += (f1 - f0) * sp;
    }
  }
  const zBowTip = -SILVERSIDES_SPECS.loa * 0.5;
  return zBowTip + SILVERSIDES_SPECS.fwdProj + ftAftFp * FT;
}

/** Inverse lookup: longitudinal Z (meters) -> approximate BuShips frame station. */
export function zToFrame(z) {
  const zBowTip = -SILVERSIDES_SPECS.loa * 0.5;
  const ftAftFp = (z - zBowTip - SILVERSIDES_SPECS.fwdProj) / FT;
  if (ftAftFp <= 0) return ftAftFp / 2.0;
  const segs = [
    [0, 35, 2.0],
    [35, 62, 2.5],
    [62, 69, 2.0],
    [69, 103, 2.5],
    [103, 104, 2.0],
    [104, 106, 2.5],
    [106, 140, 2.0],
  ];
  let acc = 0;
  for (const [f0, f1, sp] of segs) {
    const span = (f1 - f0) * sp;
    if (ftAftFp <= acc + span) {
      return f0 + (ftAftFp - acc) / sp;
    }
    acc += span;
  }
  return 137 + (ftAftFp - acc) / 2.0;
}

/**
 * Merges an array of `{ geo, matrix }` or `THREE.BufferGeometry` items into one indexed
 * `THREE.BufferGeometry` to minimize real-time WebGL draw calls.
 */
function mergeGeometriesStatic(items) {
  let totalVerts = 0;
  let totalIdx = 0;
  const prepared = [];
  const normalMat = new THREE.Matrix3();

  for (const item of items) {
    if (!item) continue;
    const g = item.geo ? item.geo : item;
    const mtx = item.matrix || null;
    const pos = g.attributes.position;
    if (!pos) continue;
    if (!g.attributes.normal) g.computeVertexNormals();
    const norm = g.attributes.normal;
    const idx = g.index;
    prepared.push({ pos, norm, idx, mtx, vertOffset: totalVerts });
    totalVerts += pos.count;
    totalIdx += idx ? idx.count : pos.count;
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outIdx = totalVerts > 65535 ? new Uint32Array(totalIdx) : new Uint16Array(totalIdx);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  let vCursor = 0;
  let iCursor = 0;

  for (const p of prepared) {
    if (p.mtx) normalMat.getNormalMatrix(p.mtx);
    for (let i = 0; i < p.pos.count; i++) {
      v.fromBufferAttribute(p.pos, i);
      n.fromBufferAttribute(p.norm, i);
      if (p.mtx) {
        v.applyMatrix4(p.mtx);
        n.applyMatrix3(normalMat).normalize();
      }
      outPos[vCursor * 3] = v.x;
      outPos[vCursor * 3 + 1] = v.y;
      outPos[vCursor * 3 + 2] = v.z;
      outNorm[vCursor * 3] = n.x;
      outNorm[vCursor * 3 + 1] = n.y;
      outNorm[vCursor * 3 + 2] = n.z;
      vCursor++;
    }
    if (p.idx) {
      for (let i = 0; i < p.idx.count; i++) {
        outIdx[iCursor++] = p.idx.getX(i) + p.vertOffset;
      }
    } else {
      for (let i = 0; i < p.pos.count; i++) {
        outIdx[iCursor++] = i + p.vertOffset;
      }
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setIndex(new THREE.BufferAttribute(outIdx, 1));
  return merged;
}

function collapseGroupToSingleMesh(group, mat) {
  group.updateMatrixWorld(true);
  const items = [];
  const tempGeos = [];
  group.traverse((o) => {
    if (o.isMesh && o.geometry) {
      items.push({ geo: o.geometry, matrix: o.matrixWorld.clone() });
      tempGeos.push(o.geometry);
    }
  });
  if (items.length === 0) return new THREE.Group();
  const merged = mergeGeometriesStatic(items);
  tempGeos.forEach((g) => g.dispose());
  return new THREE.Mesh(merged, mat);
}

function addBox(w, h, d, mat, x, y, z, parent, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

function addCyl(rt, rb, h, segs, mat, x, y, z, parent, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, segs), mat);
  mesh.position.set(x, y, z);
  if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}

const _UP = new THREE.Vector3(0, 1, 0);
function strutBetween(p1, p2, r1, r2, mat, segs = 8) {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = dir.length();
  if (len < 1e-4) return new THREE.Group();
  const geo = new THREE.CylinderGeometry(r2, r1, len, segs);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(p1).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(_UP, dir.normalize());
  return mesh;
}

/** Builds a multi-bar tubular pipe railing along an ordered 3D polyline. */
function buildPipeRailing(pts, height, bars, postSpacing, mat, rPost = 0.024, rRail = 0.018) {
  const tmp = new THREE.Group();
  if (pts.length < 2) return tmp;

  // Rail bars
  for (let b = 1; b <= bars; b++) {
    const bh = (height * b) / bars;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = new THREE.Vector3(pts[i].x, pts[i].y + bh, pts[i].z);
      const c = new THREE.Vector3(pts[i + 1].x, pts[i + 1].y + bh, pts[i + 1].z);
      tmp.add(strutBetween(a, c, rRail, rRail, mat, 6));
    }
  }

  // Stanchion posts
  let carry = 0;
  for (let i = 0; i < pts.length; i++) {
    if (i === 0 || i === pts.length - 1) {
      const p0 = pts[i];
      tmp.add(strutBetween(p0, new THREE.Vector3(p0.x, p0.y + height, p0.z), rPost, rPost * 0.85, mat, 6));
    }
    if (i < pts.length - 1) {
      const seg = new THREE.Vector3().subVectors(pts[i + 1], pts[i]);
      const segLen = seg.length();
      let d = postSpacing - carry;
      while (d < segLen - 0.12) {
        const p = new THREE.Vector3().copy(pts[i]).addScaledVector(seg, d / segLen);
        tmp.add(strutBetween(p, new THREE.Vector3(p.x, p.y + height, p.z), rPost, rPost * 0.85, mat, 6));
        d += postSpacing;
      }
      carry = segLen - (d - postSpacing);
    }
  }
  return collapseGroupToSingleMesh(tmp, mat);
}

/**
 * Evaluates the exact Gato-class (BuShips Plate No. 3, 5 & 8) hull cross-section parameters
 * at longitudinal coordinate `z` (-47.51 m bow bullnose tip .. +47.51 m stern tail cone tip).
 *
 * Captures the distinct compound geometry shown on Plate No. 8 Typical Sections:
 *   1. Sharp V-stem & flared bullnose bow (Fr. -2.3 .. Fr. 16)
 *   2. Single-hull forward torpedo room w/ vertical superstructure sides (Fr. 16 .. Fr. 32)
 *   3. Swept double-hull Saddle Tanks (MBTs & Fuel Ballast Tanks, Fr. 32 .. Fr. 112) expanding
 *      to 27'-3.5" (8.32 m) beam at the waterline while the flat superstructure casing steps
 *      inward above the sloped saddle-tank top shoulder (~0.55 m above DWL)
 *   4. Inverted-teardrop After Torpedo Room circular upper body (housing 4 tubes in 2x2) +
 *      narrow vertical centerline fin skeg (Fr. 112 .. Fr. 134) & rounded stern cone (Fr. 134..137.8).
 */
export function evalHullStation(z) {
  const halfL = SILVERSIDES_SPECS.loa * 0.5;
  const T = SILVERSIDES_SPECS.draft; // 4.6482 m
  const fr = zToFrame(z);

  // 1. Keel / bottom profile (Plate No. 2 & Plate No. 3 Outboard Profile)
  // Straight keel runs ~154'-8" from Fr. 25 (-24.89 m) to Fr. 92 (+17.51 m) at y = -T.
  let yKeel = -T;
  if (fr < 25) {
    // Smooth forefoot rise from Fr. 25 up to the raked stem forefoot and bullnose tip (Fr. -2.33)
    if (fr > 2.5) {
      const t = clamp01((25 - fr) / 22.5);
      yKeel = -T + Math.pow(t, 2.8) * 1.05;
    } else {
      // Raked stem cut-up from forefoot (Fr. 2.5, y = -3.60 m) up to bullnose chin (Fr. -2.33, y = +2.82 m)
      const t = clamp01((2.5 - fr) / (2.5 + 2.333));
      yKeel = lerp(-T + 1.05, 2.75, Math.pow(t, 1.32));
    }
  } else if (fr > 92) {
    // Aft skeg baseline rises gently from Fr. 92 (-4.65 m) to Fr. 131 (-3.95 m), then steps up
    // ahead of the underhung balanced rudder (axis at Fr. 132.25) into the aft torpedo tail cone!
    if (fr <= 130.5) {
      const t = clamp01((fr - 92) / (130.5 - 92));
      yKeel = -T + Math.pow(t, 1.65) * 0.72;
    } else {
      // Skeg terminates at Fr. 130.8; aft of Fr. 130.8 is the rounded 4-tube tail cone above the rudder
      const t = smooth((fr - 130.5) / (137.75 - 130.5));
      yKeel = lerp(-1.35, -0.18, Math.pow(t, 0.85));
    }
  }

  // 2. Superstructure Deck sheer profile (Plate No. 3 Outboard Profile + Muskegon photos)
  // Amidships flat deck (Fr. 38 .. Fr. 98): y = +2.16 m (22'-4" above keel).
  // Forward sheer rises gracefully from Fr. 38 (+2.16 m) to bow bullnose crown (+3.32 m at Fr. -2.33).
  // Aft sheer slopes gently down from Fr. 96 (+2.16 m) to Fr. 124 (+1.28 m) and stern tip (+0.42 m).
  let yDeck = 2.16;
  if (fr < 40) {
    const t = clamp01((40 - fr) / (40 + 2.333));
    yDeck = 2.16 + Math.pow(t, 1.58) * 1.16;
  } else if (fr > 94) {
    if (fr <= 125) {
      const t = clamp01((fr - 94) / (125 - 94));
      yDeck = 2.16 - Math.pow(t, 1.55) * 0.86;
    } else {
      const t = clamp01((fr - 125) / (137.75 - 125));
      yDeck = lerp(1.30, 0.36, Math.pow(t, 1.45));
    }
  }
  if (yDeck < yKeel + 0.18) yDeck = yKeel + 0.18;

  // 3. Flat walking deck half-width (Plate No. 5 Main Deck Plan & Plate No. 8 Sections)
  // Note how narrow the flat superstructure walking deck is compared to the 8.32 m saddle tanks:
  // ~2.02 m half-width (13'-3" full deck width) amidships, tapering to rounded bullnose (0.34 m)
  // forward and narrow stern chock / tail cone aft.
  let halfDeck = 2.02;
  if (fr < 46) {
    const t = clamp01((fr + 2.333) / (46 + 2.333));
    halfDeck = 0.24 + 1.78 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.74);
  } else if (fr > 76) {
    const t = clamp01((137.75 - fr) / (137.75 - 76));
    halfDeck = 0.18 + 1.84 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.82);
  }

  // 4. Saddle-tank blister factor (0 = pure single hull fore/aft, 1 = full 27'-3.5" saddle tank amidships)
  // Plate No. 5 & photo_05 show the external saddle-tank blister emerging sharply behind the bow planes
  // from Fr. 29..38, holding full beam across Fr. 46..84, and fairing smoothly back in by Fr. 114.
  let saddleAmt = 0;
  if (fr > 28 && fr < 115) {
    const tIn = smooth((fr - 28) / 11.5);
    const tOut = 1 - smooth((fr - 84) / (115 - 84));
    saddleAmt = tIn * tOut;
  }

  // 5. Inner/lower single-hull half-breadth (without saddle blister)
  // Pressure hull radius = 2.443 m (diameter 4.886 m), centered at y = -0.99 m amidships, rising slightly aft
  // toward the 4-tube after torpedo room circle centered around y = -0.35 m at Fr. 125..128 (Plate No. 8).
  let singleHalfB = 2.46;
  if (fr < 34) {
    const t = clamp01((fr + 2.333) / (34 + 2.333));
    singleHalfB = 0.14 + 2.32 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.84);
  } else if (fr > 96) {
    const t = clamp01((137.75 - fr) / (137.75 - 96));
    singleHalfB = 0.22 + 2.24 * Math.pow(Math.sin(t * Math.PI * 0.5), 0.72);
  }

  // Extreme half-beam at maximum saddle-tank bulge (y ~ -0.75 m amidships)
  const saddleExtra = (SILVERSIDES_SPECS.beamExtreme * 0.5 - singleHalfB) * saddleAmt;
  const maxHalfBeam = singleHalfB + Math.max(0, saddleExtra);

  // Casing knuckle (where vertical/tumbled-in superstructure side meets top of saddle tank / single hull)
  const yCasingBase = lerp(0.42, 0.56, saddleAmt);
  const halfCasingBase = lerp(Math.max(halfDeck * 1.03, singleHalfB * 0.96), halfDeck + 0.34, saddleAmt);

  // Bow flare factor (Plate No. 8 Section at Fr. 10 shows flared upper bow cheeks above waterline)
  const bowFlare = fr < 18 ? (1 - clamp01((fr + 2.333) / 20.333)) : 0;

  // Aft fin-skeg factor (Plate No. 8 Sections at Fr. 113, 125, 128: circular upper tube body + thin keel skeg below)
  let aftSkegAmt = 0;
  if (fr > 105 && fr <= 130.6) {
    aftSkegAmt = smooth((fr - 105) / 11) * (1 - smooth((fr - 129.6) / 1.1));
  }

  return {
    z,
    fr,
    halfL,
    yKeel,
    yDeck,
    halfDeck,
    saddleAmt,
    singleHalfB,
    maxHalfBeam,
    yCasingBase,
    halfCasingBase,
    bowFlare,
    aftSkegAmt,
  };
}

/**
 * Evaluates half-breadth `x >= 0` and vertical coordinate `y` around a station's half-perimeter
 * parameterized by `u` in `[0 .. 1]` (`u = 0` bottom keel centerline -> `u = 1` top deck centerline).
 */
function sampleStationPoint(st, u) {
  // Split perimeter into 4 anatomical zones matching Plate No. 8 Typical Sections:
  //   [0.00 .. 0.48] : Keel -> lower bilge -> max saddle-tank / pressure-hull equator
  //   [0.48 .. 0.66] : Saddle-tank upper shoulder curving inward to casing base knuckle
  //   [0.66 .. 0.90] : Superstructure side plating (with slight inward tumblehome / bow flare)
  //   [0.90 .. 1.00] : Rounded deck gunwale edge -> flat cambered walking deck to centerline
  const yEq = lerp(-0.55, -0.78, st.saddleAmt) + (st.fr > 105 ? smooth((st.fr - 105) / 30) * 0.42 : 0);
  const yEqClamped = clamp(yEq, st.yKeel + 0.22, st.yDeck - 0.35);
  const yShoulderTop = clamp(st.yCasingBase, yEqClamped + 0.12, st.yDeck - 0.16);

  if (u <= 0.48) {
    const t = u / 0.48; // 0 at keel, 1 at equator
    const ang = t * Math.PI * 0.5;
    const sinA = Math.sin(ang);
    const cosA = Math.cos(ang);

    let y = yEqClamped - cosA * (yEqClamped - st.yKeel);
    let x;

    if (st.aftSkegAmt > 0.01) {
      // Plate No. 8 Fr. 125 & Fr. 128: circular upper torpedo-room body + narrow vertical fin skeg!
      const yCircleBot = lerp(st.yKeel, -1.62, st.aftSkegAmt);
      if (y < yCircleBot) {
        const skegT = clamp01((y - st.yKeel) / Math.max(0.05, yCircleBot - st.yKeel));
        const skegHalfW = lerp(0.11, 0.26, Math.pow(skegT, 1.4));
        x = lerp(Math.pow(sinA, 0.88) * st.maxHalfBeam, skegHalfW, st.aftSkegAmt);
      } else {
        const ct = clamp01((y - yCircleBot) / Math.max(0.1, yEqClamped - yCircleBot));
        const circX = Math.sqrt(Math.max(0, 1 - (1 - ct) * (1 - ct))) * st.maxHalfBeam;
        x = lerp(Math.pow(sinA, 0.88) * st.maxHalfBeam, Math.max(0.24, circX), st.aftSkegAmt);
      }
    } else if (st.bowFlare > 0.02) {
      // Plate No. 8 Fr. 10 & Fr. 17: sharp V-forefoot below waterline widening smoothly
      const vSharp = lerp(0.86, 1.55, st.bowFlare);
      x = Math.pow(sinA, vSharp) * st.maxHalfBeam;
    } else {
      // Full elliptical/circular lower saddle-tank & keel section (Plate No. 8 Fr. 45..95)
      const fullness = lerp(0.88, 0.78, st.saddleAmt);
      x = Math.pow(sinA, fullness) * st.maxHalfBeam;
    }
    return { x, y };
  }

  if (u <= 0.66) {
    // Saddle-tank upper shoulder / upper pressure-hull haunch curving inward to superstructure base
    const t = (u - 0.48) / 0.18;
    const s = smooth(t);
    const y = lerp(yEqClamped, yShoulderTop, t);
    // Outward rounded haunch of saddle tank before stepping into casing wall
    const shoulderArch = Math.cos(t * Math.PI * 0.5);
    const targetBase = st.bowFlare > 0.05
      ? lerp(st.maxHalfBeam, st.halfDeck * 1.03, t * 0.6)
      : st.halfCasingBase;
    const x = lerp(targetBase, st.maxHalfBeam, Math.pow(shoulderArch, lerp(1.1, 0.72, st.saddleAmt)));
    return { x: lerp(x, targetBase, s * 0.25), y };
  }

  if (u <= 0.90) {
    // Superstructure casing side wall (from yShoulderTop up to gunwale edge yDeck - 0.07)
    const t = (u - 0.66) / 0.24;
    const yGunwale = Math.max(yShoulderTop + 0.04, st.yDeck - 0.06);
    const y = lerp(yShoulderTop, yGunwale, t);
    const baseX = st.bowFlare > 0.05
      ? lerp(st.maxHalfBeam, st.halfDeck * 1.03, 0.6)
      : st.halfCasingBase;
    // Bow flares slightly outward toward the bullnose deck; midships has gentle inward tumblehome
    const curve = st.bowFlare > 0.05 ? Math.pow(t, 0.78) : smooth(t);
    const x = lerp(baseX, st.halfDeck, curve);
    return { x, y };
  }

  // [0.90 .. 1.00] : Gunwale radius -> flat cambered walking deck to centerline (x = 0)
  const t = (u - 0.90) / 0.10;
  const yGunwale = Math.max(yShoulderTop + 0.04, st.yDeck - 0.06);
  if (t < 0.25) {
    const gt = t / 0.25;
    const y = lerp(yGunwale, st.yDeck, Math.sin(gt * Math.PI * 0.5));
    const x = lerp(st.halfDeck, st.halfDeck * 0.96, 1 - Math.cos(gt * Math.PI * 0.5));
    return { x, y };
  }
  const dt = (t - 0.25) / 0.75;
  const x = lerp(st.halfDeck * 0.96, 0, dt);
  // Subtle 1.5" deck camber
  const y = st.yDeck + (1 - dt * dt) * 0.035;
  return { x, y };
}

/**
 * Builds the complete lofted hull & superstructure mesh split by accurate material zones so the
 * October 2026 USS Silversides Muskegon paint scheme renders crisply without UV distortion:
 *   - Anti-fouling / boot-top black below y = +0.26 m (~16'-1" draft mark, matching photo_05)
 *   - Dark charcoal wet apron on the lower saddle-tank outer curve (+0.26 m .. +0.52 m where saddleAmt > 0.2)
 *   - Matte anti-soot black on the aftermost stern superstructure casing (aft of Fr. 107.8, matching photo_05!)
 *   - Slatted black teak walking deck along the flat top deck (`u >= 0.925`)
 *   - U.S. Navy Haze Gray on the main bow, forward/mid/aft superstructure sides, and bullnose!
 */
function buildLoftedHullGroups(mats, detailTier = 0) {
  const halfL = SILVERSIDES_SPECS.loa * 0.5;
  const nz = detailTier === 0 ? 196 : detailTier === 1 ? 120 : 68;
  const nu = detailTier === 0 ? 44 : detailTier === 1 ? 28 : 18;

  // Non-uniform longitudinal sampling concentrated at the bullnose bow, saddle-tank transitions,
  // and aft skeg/tail-cone termination for razor-sharp curvature
  const zSamples = [];
  for (let i = 0; i <= nz; i++) {
    const t = i / nz;
    // Slight cosine clustering near bow & stern extremes
    const shaped = 0.5 - 0.5 * Math.cos(Math.PI * (0.12 * t + 0.88 * (0.5 - 0.5 * Math.cos(Math.PI * t)) * 0 + t));
    const z = lerp(-halfL, halfL, lerp(t, 0.5 - 0.5 * Math.cos(Math.PI * t), 0.28));
    zSamples.push(z);
  }
  // Ensure exact bow/stern endpoints & key transition frames
  zSamples[0] = -halfL;
  zSamples[zSamples.length - 1] = halfL;

  const stations = zSamples.map((z) => evalHullStation(z));

  // Precompute rings of full cross-section points (Starboard keel->deck + Port deck->keel)
  // Ring index j in [0 .. 2*nu]:
  //   j = 0 .. nu      : Starboard (+x), u = j / nu
  //   j = nu .. 2*nu   : Port (-x),      u = (2*nu - j) / nu
  const ringPts = stations.map((st) => {
    const ring = [];
    for (let j = 0; j <= nu; j++) {
      const p = sampleStationPoint(st, j / nu);
      ring.push({ x: p.x, y: p.y, z: st.z, u: j / nu });
    }
    for (let j = 1; j <= nu; j++) {
      const u = (nu - j) / nu;
      const p = sampleStationPoint(st, u);
      ring.push({ x: -p.x, y: p.y, z: st.z, u });
    }
    return ring;
  });

  const buckets = {
    lowerBlack: { pos: [], idx: [] },
    saddleApron: { pos: [], idx: [] },
    hazeGray: { pos: [], idx: [] },
    sternBlack: { pos: [], idx: [] },
    deckBlack: { pos: [], idx: [] },
  };

  function pushQuad(bucket, a, b, c, d) {
    const base = bucket.pos.length / 3;
    bucket.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    bucket.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const ringLen = 2 * nu + 1;
  for (let i = 0; i < stations.length - 1; i++) {
    const st0 = stations[i];
    const st1 = stations[i + 1];
    const r0 = ringPts[i];
    const r1 = ringPts[i + 1];
    const frMid = 0.5 * (st0.fr + st1.fr);
    const saddleMid = 0.5 * (st0.saddleAmt + st1.saddleAmt);

    for (let j = 0; j < ringLen - 1; j++) {
      const p00 = r0[j];
      const p10 = r1[j];
      const p11 = r1[j + 1];
      const p01 = r0[j + 1];

      const uMid = 0.5 * (p00.u + p01.u);
      const yMid = 0.25 * (p00.y + p10.y + p11.y + p01.y);

      let target = buckets.hazeGray;
      if (uMid >= 0.901 && frMid > -1.2 && frMid < 133.5) {
        target = buckets.deckBlack;
      } else if (yMid < 0.16) {
        target = buckets.lowerBlack;
      } else if (saddleMid > 0.18 && uMid < 0.615 && yMid < 0.36) {
        target = buckets.saddleApron;
      } else if (frMid >= 107.8) {
        target = buckets.sternBlack;
      }

      // Winding order: looking from outside (+X on stbd, -X on port):
      // As i increases, z increases (+Z aft). As j increases:
      //   on stbd (0..nu), y increases (+Y up); (p00 -> p10 -> p11 -> p01) has outward normal (+X)!
      //   on port (nu..2*nu), y decreases (-Y down) while x < 0; (p00 -> p10 -> p11 -> p01) ALSO has outward normal (-X)!
      pushQuad(target, p00, p10, p11, p01);
    }
  }

  // Close bow bullnose cap (i = 0) & stern tail cone tip (i = last)
  {
    const rBow = ringPts[0];
    const cBow = { x: 0, y: 0.5 * (stations[0].yKeel + stations[0].yDeck), z: stations[0].z - 0.04 };
    for (let j = 0; j < ringLen - 1; j++) {
      const a = rBow[j];
      const b = rBow[j + 1];
      const bucket = 0.5 * (a.y + b.y) < 0.25 ? buckets.lowerBlack : buckets.hazeGray;
      const base = bucket.pos.length / 3;
      bucket.pos.push(cBow.x, cBow.y, cBow.z, b.x, b.y, b.z, a.x, a.y, a.z);
      bucket.idx.push(base, base + 1, base + 2);
    }

    const last = stations.length - 1;
    const rStn = ringPts[last];
    const cStn = { x: 0, y: 0.5 * (stations[last].yKeel + stations[last].yDeck), z: stations[last].z + 0.05 };
    for (let j = 0; j < ringLen - 1; j++) {
      const a = rStn[j];
      const b = rStn[j + 1];
      const bucket = 0.5 * (a.y + b.y) < 0.25 ? buckets.lowerBlack : buckets.sternBlack;
      const base = bucket.pos.length / 3;
      bucket.pos.push(cStn.x, cStn.y, cStn.z, a.x, a.y, a.z, b.x, b.y, b.z);
      bucket.idx.push(base, base + 1, base + 2);
    }
  }

  const group = new THREE.Group();
  group.name = 'Hull_Envelope';

  const matMap = {
    lowerBlack: mats.hullBlack,
    saddleApron: mats.saddleDark,
    hazeGray: mats.hazeGray,
    sternBlack: mats.hullBlack,
    deckBlack: mats.deckSlatted,
  };

  for (const [key, b] of Object.entries(buckets)) {
    if (b.idx.length === 0) continue;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    geo.setIndex(b.idx);
    geo.computeVertexNormals();
    if (key === 'deckBlack') {
      // Planar world-XZ UVs for crisp longitudinal teak deck plank slats!
      const pos = geo.attributes.position;
      const uvs = new Float32Array(pos.count * 2);
      for (let k = 0; k < pos.count; k++) {
        uvs[k * 2] = pos.getX(k) * 2.5;
        uvs[k * 2 + 1] = pos.getZ(k) * 0.5;
      }
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    const mesh = new THREE.Mesh(geo, matMap[key]);
    mesh.name = `Hull_${key}`;
    group.add(mesh);
  }

  return group;
}

/**
 * Evaluates the superstructure side-wall outboard X and outward surface normal at `(z, y)`
 * so limber holes, hull numbers, draft marks, anchor pockets, and bow planes sit flush on the skin.
 */
function evalSideSkinAt(z, y) {
  const st = evalHullStation(z);
  let bestX = st.halfDeck;
  let bestDy = 1e9;
  for (let k = 12; k <= 38; k++) {
    const p = sampleStationPoint(st, k / 40);
    const dy = Math.abs(p.y - y);
    if (dy < bestDy) {
      bestDy = dy;
      bestX = p.x;
    }
  }
  const dz = 0.35;
  const stF = evalHullStation(z - dz);
  const stA = evalHullStation(z + dz);
  const dxDz = (stA.halfDeck - stF.halfDeck) / (2 * dz);
  const yaw = Math.atan2(-dxDz, 1); // rotation around Y for a +X-facing plane
  return { x: bestX, st, yaw };
}

/**
 * Creates a procedural repeating texture for the Gato-class black teak longitudinal deck slats
 * with transverse steel batten joints and subtle weathering (matching `drum_01` & `photo_14`).
 */
function makeSlattedDeckTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111418';
  ctx.fillRect(0, 0, 256, 256);

  // 16 longitudinal teak slats per meter width with dark drainage gaps between planks
  const slats = 16;
  const sw = 256 / slats;
  for (let i = 0; i < slats; i++) {
    const shade = 18 + ((i * 5) % 5);
    ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 5})`;
    ctx.fillRect(i * sw + 2, 0, sw - 4, 256);
    // Subtle wood-grain highlight along plank edge
    ctx.fillStyle = 'rgba(255,255,255,0.035)';
    ctx.fillRect(i * sw + 2, 0, 1.5, 256);
    // Open drainage slot shadow between planks
    ctx.fillStyle = '#060709';
    ctx.fillRect(i * sw, 0, 2.4, 256);
  }
  // Transverse steel batten strap
  ctx.fillStyle = '#252a30';
  ctx.fillRect(0, 124, 256, 6);
  ctx.fillStyle = '#0d1014';
  ctx.fillRect(0, 123, 256, 1);
  ctx.fillRect(0, 130, 256, 1);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Creates a crisp alpha decal texture for hull numbers ("236"), stern name, or draft numerals. */
function makeHullTextTexture(text, opts = {}) {
  if (typeof document === 'undefined') return null;
  const {
    w = 512,
    h = 256,
    font = '900 164px "Arial Black", "Impact", sans-serif',
    color = '#f2f3ef',
    shadow = '#11151a',
    letterSpacing = 0,
    verticalLines = null,
  } = opts;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (verticalLines) {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const step = h / (verticalLines.length + 0.6);
    verticalLines.forEach((ln, idx) => {
      const yy = h - (idx + 0.8) * step;
      ctx.fillStyle = shadow;
      ctx.fillText(ln, w * 0.5 + 2, yy + 2);
      ctx.fillStyle = color;
      ctx.fillText(ln, w * 0.5, yy);
    });
  } else {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (letterSpacing && 'letterSpacing' in ctx) {
      ctx.letterSpacing = `${letterSpacing}px`;
    }
    // Navy shaded block-number drop shadow (seen on `photo_07` & `photo_12`)
    ctx.fillStyle = shadow;
    ctx.fillText(text, w * 0.5 + 6, h * 0.52 + 6);
    ctx.fillStyle = color;
    ctx.fillText(text, w * 0.5, h * 0.52);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates the exact photo-verified USS Silversides (SS-236) Port Bridge Battle Scoreboard &
 * Cartoon Silversides Torpedo-Fish Diamond Emblem (`photo_12_USS_Silversides_-_2017_(36866938206).jpg`)!
 */
function makeSilversidesScoreboardTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);

  // 1. Top Award Ribbons (PUC top right, Battle "E" + NUC + American Campaign + Asiatic-Pacific 12 stars)
  const drawRibbon = (x, y, rw, rh, colors) => {
    const sw = rw / colors.length;
    colors.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(x + i * sw, y, sw + 0.5, rh);
    });
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, y, rw, rh);
  };
  // Row 1: Combat Action / Presidential Unit Citation (blue-gold-red horizontal stripes w/ stars)
  drawRibbon(165, 18, 86, 22, ['#244a9a', '#e6bd38', '#c62828', '#e6bd38', '#244a9a']);
  ctx.fillStyle = '#1b3e8a';
  ctx.fillRect(256, 18, 92, 7);
  ctx.fillStyle = '#ebb92f';
  ctx.fillRect(256, 25, 92, 8);
  ctx.fillStyle = '#c22424';
  ctx.fillRect(256, 33, 92, 7);

  // Row 2: Navy Battle "E" (blue w/ white E), American Defense, Asiatic-Pacific (yellow w/ stars)
  drawRibbon(78, 46, 86, 24, ['#1b3678']);
  ctx.fillStyle = '#f5f5f5';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('E', 121, 64);
  drawRibbon(170, 46, 86, 24, ['#e2b830', '#1e428a', '#f5f5f5', '#c62828', '#e2b830']);
  drawRibbon(262, 46, 92, 24, ['#e6ba2e', '#f5f5f5', '#c62828', '#e6ba2e', '#c62828', '#e6ba2e']);

  // Row 3: WWII Victory & Philippine Liberation ribbons
  drawRibbon(78, 75, 92, 24, ['#23448c', '#f5f5f5', '#c62828', '#f5f5f5', '#23448c']);
  drawRibbon(176, 75, 86, 24, ['#c62828', '#204288', '#f5f5f5', '#204288', '#c62828']);
  drawRibbon(268, 75, 86, 24, ['#c62828', '#e6ba2e', '#208844', '#e6ba2e', '#c62828']);

  // Helper for miniature Japanese warship (rising-sun rays) vs merchant flag (hinomaru disc)
  const drawFlag = (x, y, fw, fh, isWarship) => {
    ctx.fillStyle = '#f4f3ee';
    ctx.fillRect(x, y, fw, fh);
    ctx.strokeStyle = '#222830';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, fw, fh);
    const cx = x + fw * 0.5;
    const cy = y + fh * 0.5;
    if (isWarship) {
      ctx.strokeStyle = '#c82420';
      ctx.lineWidth = 1.6;
      for (let a = 0; a < 12; a++) {
        const ang = (a * Math.PI) / 6;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang) * fw * 0.46, cy + Math.sin(ang) * fh * 0.46);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#c82420';
    ctx.beginPath();
    ctx.arc(cx, cy, fh * 0.27, 0, Math.PI * 2);
    ctx.fill();
  };

  // 2. "SUNK" header + 29 flags (rows of 8, 8, 8, 5 matching photo_12!)
  ctx.fillStyle = '#14181d';
  ctx.font = '900 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SUNK', 220, 124);

  const sunkRows = [
    [0, 0, 1, 0, 1, 0, 0, 0],
    [0, 0, 1, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 1, 0, 0],
  ];
  sunkRows.forEach((row, r) => {
    const startX = 68 + (r === 3 ? 38 : 0);
    row.forEach((ws, col) => {
      drawFlag(startX + col * 39, 134 + r * 30, 33, 23, ws === 1);
    });
  });

  // 3. "DAMAGED" header + 14 flags (rows of 5, 5, 4 matching photo_12!)
  ctx.fillStyle = '#14181d';
  ctx.font = '900 21px sans-serif';
  ctx.fillText('DAMAGED', 220, 286);

  const dmgRows = [
    [1, 0, 1, 0, 0],
    [0, 0, 0, 0, 0],
    [1, 0, 0, 0],
  ];
  dmgRows.forEach((row, r) => {
    row.forEach((ws, col) => {
      drawFlag(126 + col * 39, 298 + r * 30, 33, 23, ws === 1);
    });
  });

  // Parachute aviator-rescue insignia below DAMAGED (2 downed airmen rescued!)
  ctx.fillStyle = '#f4f3ee';
  ctx.beginPath();
  ctx.arc(278, 420, 18, Math.PI, 0);
  ctx.fill();
  ctx.strokeStyle = '#181c20';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(260, 420);
  ctx.lineTo(278, 448);
  ctx.moveTo(296, 420);
  ctx.lineTo(278, 448);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Cartoon Silversides fish riding a torpedo in a blue-bordered diamond (`photo_12` left of scoreboard). */
function makeSilversidesFishPatchTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Diamond background
  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#8cc5e3';
  ctx.fillRect(-82, -82, 164, 164);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#182028';
  ctx.strokeRect(-82, -82, 164, 164);
  ctx.restore();

  // Blue wave bottom inside diamond
  ctx.fillStyle = '#2678b2';
  ctx.beginPath();
  ctx.moveTo(64, 152);
  ctx.quadraticCurveTo(128, 134, 192, 152);
  ctx.lineTo(128, 226);
  ctx.closePath();
  ctx.fill();

  // Yellow torpedo pointing left (forward on port side!)
  ctx.fillStyle = '#e5bd34';
  ctx.strokeStyle = '#182028';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(62, 132, 118, 22, 11);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#c63028';
  ctx.beginPath();
  ctx.arc(72, 143, 10, Math.PI * 0.5, Math.PI * 1.5);
  ctx.fill();

  // Silver cartoon Silversides fish wearing sailor cap straddling the torpedo!
  ctx.fillStyle = '#d9e2ea';
  ctx.beginPath();
  ctx.ellipse(126, 108, 26, 36, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // White Dixie cup sailor hat
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(108, 62, 28, 12);
  ctx.strokeRect(108, 62, 28, 12);
  // Eye & grin
  ctx.fillStyle = '#11151a';
  ctx.beginPath();
  ctx.arc(114, 94, 4, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** U.S. 48-star WWII naval ensign texture. */
function makeUsEnsignTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 136;
  const ctx = c.getContext('2d');
  for (let s = 0; s < 13; s++) {
    ctx.fillStyle = s % 2 === 0 ? '#b72025' : '#f2f1ec';
    ctx.fillRect(0, (s * 136) / 13, 256, 136 / 13 + 0.5);
  }
  ctx.fillStyle = '#1b2f5c';
  ctx.fillRect(0, 0, 104, (136 * 7) / 13);
  ctx.fillStyle = '#f5f5f2';
  for (let r = 0; r < 6; r++) {
    for (let col = 0; col < 8; col++) {
      ctx.beginPath();
      ctx.arc(9 + col * 12.2, 7 + r * 11.4, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds the photo-verified Mare Island Government-yard Limber Hole & Bow Flood-Port cutouts,
 * Torpedo Tube Outer Shutters (6 bow + 4 stern), Starboard Recessed Anchor, and Hull Markings.
 */
function buildHullOpeningsAndMarkings(mats, detailTier = 0) {
  const group = new THREE.Group();
  group.name = 'Hull_Openings_And_Markings';

  const darkVoidTmp = new THREE.Group();
  const grayTrimTmp = new THREE.Group();

  // Helper to stamp a dark recessed flood/limber opening flush onto the hull skin
  function addHullOpening(fr, y, widthZ, heightY, sides = [-1, 1], shape = 'roundRect') {
    const z = frameToZ(fr);
    const { x, yaw } = evalSideSkinAt(z, y);
    for (const sd of sides) {
      let geo;
      if (shape === 'arch') {
        // Arched D-shaped bow buoyancy flood hole (flat bottom at waterline, semicircular arch top)
        const s = new THREE.Shape();
        const hw = widthZ * 0.5;
        const hh = heightY * 0.5;
        s.moveTo(-hw, -hh);
        s.lineTo(hw, -hh);
        s.lineTo(hw, hh * 0.15);
        s.absarc(0, hh * 0.15, hw, 0, Math.PI, false);
        s.closePath();
        geo = new THREE.ShapeGeometry(s, 10);
      } else if (shape === 'circle') {
        geo = new THREE.CircleGeometry(widthZ * 0.5, 8);
      } else {
        // Rounded-rectangle Mare Island limber slot
        const s = new THREE.Shape();
        const hw = widthZ * 0.5;
        const hh = heightY * 0.5;
        const r = Math.min(hw, hh) * 0.62;
        s.moveTo(-hw + r, -hh);
        s.lineTo(hw - r, -hh);
        s.quadraticCurveTo(hw, -hh, hw, -hh + r);
        s.lineTo(hw, hh - r);
        s.quadraticCurveTo(hw, hh, hw - r, hh);
        s.lineTo(-hw + r, hh);
        s.quadraticCurveTo(-hw, hh, -hw, hh - r);
        s.lineTo(-hw, -hh + r);
        s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
        geo = new THREE.ShapeGeometry(s, 6);
      }
      const m = new THREE.Mesh(geo, mats.voidHole);
      // Orient plane outward (+X on starboard sd=1, -X on port sd=-1)
      m.rotation.y = sd > 0 ? Math.PI * 0.5 + yaw : -Math.PI * 0.5 - yaw;
      m.position.set(sd * (x + 0.014), y, z);
      darkVoidTmp.add(m);
    }
  }

  // 1. 9 Arched Bow Buoyancy Tank Flood Openings per side (Fr. 3.6 .. Fr. 11.0, photo_05 & photo_07!)
  // Plus paired small circular vent holes just above each arch!
  for (let k = 0; k < 9; k++) {
    const fr = 3.5 + k * 0.92;
    addHullOpening(fr, 0.34, 0.38, 0.42, [-1, 1], 'arch');
    if (detailTier === 0) {
      addHullOpening(fr - 0.14, 0.64, 0.055, 0.055, [-1, 1], 'circle');
      addHullOpening(fr + 0.14, 0.64, 0.055, 0.055, [-1, 1], 'circle');
    }
  }

  // 2. Two horizontal slots just forward of the folded bow planes (Fr. 15.8 & Fr. 16.7, photo_05 & photo_07)
  addHullOpening(15.7, 0.78, 0.42, 0.19);
  addHullOpening(16.6, 0.78, 0.42, 0.19);

  // Port-only horizontal mooring/towing fairing slot at Fr. 13.8 (`photo_07` & `photo_13`)
  addHullOpening(13.8, 0.78, 1.05, 0.16, [-1], 'roundRect');

  // Starboard-only Recessed Stockless Bow Anchor Pocket at Fr. 13.8 (`crop_photo05_fwd_bow.jpg`!)
  {
    const zAnc = frameToZ(13.8);
    const { x, yaw } = evalSideSkinAt(zAnc, 1.02);
    // Dark recessed pocket
    addHullOpening(13.8, 1.05, 1.26, 0.92, [1], 'roundRect');
    // Stockless Navy anchor head, crown & twin flukes tucked in the starboard pocket
    const ancGrp = new THREE.Group();
    ancGrp.position.set(x + 0.03, 0.95, zAnc);
    ancGrp.rotation.y = yaw;
    addBox(0.12, 0.24, 1.08, mats.hazeGray, 0.02, -0.14, 0, ancGrp); // crown base
    addCyl(0.07, 0.08, 0.65, 8, mats.hazeGray, 0.02, 0.22, 0, ancGrp); // vertical shank
    // Left & right upward flukes
    addBox(0.10, 0.56, 0.20, mats.hazeGray, 0.03, 0.10, -0.34, ancGrp, -0.15, 0, 0);
    addBox(0.10, 0.56, 0.20, mats.hazeGray, 0.03, 0.10, 0.34, ancGrp, 0.15, 0, 0);
    grayTrimTmp.add(ancGrp);
  }

  // 3. Mare Island Double-Row Limber Slots aft of bow planes (Fr. 21.5 .. Fr. 46.8, photo_05 & photo_07!)
  for (let fr = 21.6; fr <= 46.8; fr += 1.05) {
    addHullOpening(fr, 0.80, 0.44, 0.165); // Lower row
    addHullOpening(fr, 1.08, 0.44, 0.155); // Upper row
  }
  // Small high breather slot at Fr. 25.5 (`crop_photo05_fwd_bow.jpg`)
  addHullOpening(25.5, 1.66, 0.46, 0.09);

  // 4. Midbody & After Superstructure Single-Row Limber Slots (Fr. 47.9 .. Fr. 107.2, photo_05!)
  for (let fr = 48.0; fr <= 107.2; fr += 1.15) {
    const yRow = fr > 94 ? lerp(0.88, 0.72, (fr - 94) / 14) : 0.88;
    addHullOpening(fr, yRow, 0.46, 0.165);
  }
  // Vertical 4-slot vent/drain stack at Fr. 78.2 (`zoom_2026_stern_and_gun.jpg`!)
  for (const vy of [1.14, 1.38, 1.62]) {
    addHullOpening(78.2, vy, 0.36, 0.12);
  }
  // Upper breather slots along engine-room superstructure (Fr. 81..96, `zoom_2026_stern_and_gun.jpg`)
  for (let fr = 81.5; fr <= 95.5; fr += 2.8) {
    addHullOpening(fr, 1.46, 0.34, 0.085);
  }

  // 5. Main & Auxiliary Diesel Exhaust Outlets + low flood ports along black stern (Fr. 93..120)
  addHullOpening(93.0, 0.72, 0.42, 0.42, [-1, 1], 'circle'); // Aux/Fwd diesel exhaust P/S (Plate No. 3)
  addHullOpening(97.2, 0.72, 0.46, 0.46, [-1, 1], 'circle'); // Main diesel exhaust P/S (Plate No. 3)
  for (let fr = 109.0; fr <= 119.5; fr += 1.8) {
    addHullOpening(fr, 0.62, 0.34, 0.12);
  }

  // 6. Submerged Torpedo Tube Outer Shutter Doors (Plate No. 3 & Plate No. 8: 6 Forward + 4 Aft)
  if (detailTier <= 1) {
    // 6 Bow 21" torpedo tube shutters (3 stacked rows per side at Fr. 3..9 below DWL, Plate No. 3)
    const bowTubeRows = [
      { fr: 6.2, y: -0.78, len: 2.35 },
      { fr: 6.8, y: -1.62, len: 2.25 },
      { fr: 7.5, y: -2.46, len: 2.05 },
    ];
    for (const row of bowTubeRows) {
      const zT = frameToZ(row.fr);
      const stT = evalHullStation(zT);
      let xSub = 0.65;
      for (let k = 2; k <= 20; k++) {
        const p = sampleStationPoint(stT, k / 44);
        if (p.y >= row.y) {
          xSub = p.x;
          break;
        }
      }
      for (const sd of [-1, 1]) {
        const door = new THREE.Mesh(new THREE.PlaneGeometry(row.len, 0.50), mats.shutterSeam);
        door.rotation.y = sd > 0 ? Math.PI * 0.5 + 0.11 : -Math.PI * 0.5 - 0.11;
        door.position.set(sd * (xSub + 0.012), row.y, zT);
        darkVoidTmp.add(door);
      }
    }

    // 4 Stern 21" torpedo tube outer shutter doors flush on the stern tail cone (Fr. 133.5..136, Plate No. 3!)
    const sternTubeRows = [
      { fr: 134.0, y: 0.16, len: 1.45 },
      { fr: 134.4, y: -0.22, len: 1.25 },
    ];
    for (const row of sternTubeRows) {
      const zT = frameToZ(row.fr);
      const { x, yaw } = evalSideSkinAt(zT, row.y);
      for (const sd of [-1, 1]) {
        const door = new THREE.Mesh(new THREE.PlaneGeometry(row.len, 0.28), mats.shutterSeam);
        door.rotation.y = sd > 0 ? Math.PI * 0.5 + yaw : -Math.PI * 0.5 - yaw;
        door.position.set(sd * (x + 0.012), row.y, zT);
        darkVoidTmp.add(door);
      }
    }
  }

  group.add(collapseGroupToSingleMesh(darkVoidTmp, mats.voidHole));
  group.add(collapseGroupToSingleMesh(grayTrimTmp, mats.hazeGray));

  // 7. Crisp Photo-Verified Hull Markings: Bow "236", Draft Numerals "4..9 0", Stern "SILVERSIDES"
  const bowNumTex = makeHullTextTexture('2 3 6', {
    w: 512,
    h: 192,
    font: '900 132px "Arial Black", "Impact", sans-serif',
  });
  if (bowNumTex) {
    const bowNumMat = new THREE.MeshStandardMaterial({
      map: bowNumTex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const zNum = frameToZ(5.6);
    const { x, yaw } = evalSideSkinAt(zNum, 2.28);
    for (const sd of [-1, 1]) {
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 0.88), bowNumMat);
      decal.rotation.y = sd > 0 ? Math.PI * 0.5 + yaw : -Math.PI * 0.5 - yaw;
      decal.position.set(sd * (x + 0.022), 2.28, zNum);
      group.add(decal);
    }
  }

  const draftTex = makeHullTextTexture('', {
    w: 96,
    h: 384,
    font: 'bold 38px sans-serif',
    shadow: 'rgba(0,0,0,0.6)',
    verticalLines: ['5', '6', '7', '8', '9', '0'],
  });
  if (draftTex) {
    const draftMat = new THREE.MeshStandardMaterial({
      map: draftTex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.7,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const zDr = frameToZ(11.8);
    const { x, yaw } = evalSideSkinAt(zDr, 0.88);
    for (const sd of [-1, 1]) {
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 1.65), draftMat);
      dm.rotation.y = sd > 0 ? Math.PI * 0.5 + yaw : -Math.PI * 0.5 - yaw;
      dm.position.set(sd * (x + 0.024), 0.86, zDr);
      group.add(dm);
    }
  }

  const sternNameTex = makeHullTextTexture('SILVERSIDES', {
    w: 512,
    h: 96,
    font: 'bold 54px sans-serif',
  });
  if (sternNameTex) {
    const sternMat = new THREE.MeshStandardMaterial({
      map: sternNameTex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.7,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const zSn = frameToZ(127.5);
    const { x, yaw } = evalSideSkinAt(zSn, 0.82);
    for (const sd of [-1, 1]) {
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 0.34), sternMat);
      sm.rotation.y = sd > 0 ? Math.PI * 0.5 + yaw : -Math.PI * 0.5 - yaw;
      sm.position.set(sd * (x + 0.022), 0.82, zSn);
      group.add(sm);
    }
  }

  return group;
}

/**
 * Builds the Folding Bow Diving Planes at Frame 19 (`BOW DIVING PLANE P/S` on Plate No. 3,
 * `photo_05`, `photo_07`, `photo_13`).
 * When `stowed = true` (surfaced trim), the planes fold flat upward & slightly aft against the
 * superstructure side with their signature trapezoidal fairing plate exposed; when `stowed = false`,
 * they swing down horizontally (`0 deg`) ready for diving pitch animation!
 */
function buildBowDivingPlanes(mats, stowed = true) {
  const root = new THREE.Group();
  root.name = 'Bow_Diving_Planes';
  const zPivot = frameToZ(19.0);
  const yPivot = 0.62;
  const { x: xSkin, yaw } = evalSideSkinAt(zPivot, yPivot);

  const planes = [];
  for (const sd of [-1, 1]) {
    const sideMount = new THREE.Group();
    sideMount.position.set(sd * (xSkin - 0.03), yPivot, zPivot);
    sideMount.rotation.y = sd * yaw;

    // Dark recessed hull stowage pocket behind folded bow plane (`photo_05` & `photo_07`!)
    const pocket = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 1.92), mats.voidHole);
    pocket.rotation.y = sd > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    pocket.position.set(sd * 0.045, 0.92, 0.12);
    sideMount.add(pocket);

    // Lower trunnion knuckle fairing welded to hull (`crop_photo05_fwd_bow.jpg`)
    addBox(0.26, 0.32, 1.85, mats.hazeGray, sd * 0.05, -0.04, 0.14, sideMount);
    addCyl(0.11, 0.11, 0.38, 10, mats.gunmetal, sd * 0.10, 0.02, -0.22, sideMount, Math.PI * 0.5, 0, 0);

    // Folding wing assembly (pivots around Z to fold up against hull, and around X for dive pitch!)
    const foldPivot = new THREE.Group();
    foldPivot.name = sd > 0 ? 'BowPlane_Stbd' : 'BowPlane_Port';

    const pitchPivot = new THREE.Group();
    foldPivot.add(pitchPivot);

    // Broad trapezoidal Gato bow plane w/ raked forward edge (`crop_photo05_fwd_bow.jpg` & `photo_07`!)
    const span = 1.98;
    const shape = new THREE.Shape();
    shape.moveTo(0, -1.06); // lower/forward root corner
    shape.lineTo(span, -0.24); // raked ~23 deg swept leading edge (`photo_07`!)
    shape.lineTo(span, 1.02); // outer tip chord
    shape.lineTo(0, 1.08); // aft trailing edge
    shape.closePath();

    const extrude = new THREE.ExtrudeGeometry(shape, {
      depth: 0.13,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.04,
      bevelSegments: 2,
    });
    extrude.translate(0, 0, -0.065);
    extrude.rotateX(Math.PI * 0.5);
    if (sd < 0) {
      extrude.scale(-1, 1, 1);
      const idx = extrude.index;
      if (idx) {
        for (let i = 0; i < idx.count; i += 3) {
          const tmp = idx.getX(i + 1);
          idx.setX(i + 1, idx.getX(i + 2));
          idx.setX(i + 2, tmp);
        }
      } else {
        const pos = extrude.attributes.position;
        for (let i = 0; i < pos.count; i += 3) {
          for (let c = 0; c < 3; c++) {
            const a = pos.array[(i + 1) * 3 + c];
            pos.array[(i + 1) * 3 + c] = pos.array[(i + 2) * 3 + c];
            pos.array[(i + 2) * 3 + c] = a;
          }
        }
      }
      extrude.computeVertexNormals();
    }

    const blade = new THREE.Mesh(extrude, mats.hazeGray);
    pitchPivot.add(blade);

    // Recessed trunnion drag-link pocket visible on outboard face when stowed (`photo_05` & `photo_07`!)
    addBox(0.22, 0.09, 0.32, mats.gunmetal, sd * 0.44, -0.065, 0.34, pitchPivot);

    foldPivot.userData.setStowed = (isStowed) => {
      if (isStowed) {
        foldPivot.rotation.set(0, 0, sd * 1.48);
      } else {
        foldPivot.rotation.set(0, 0, 0);
      }
    };
    foldPivot.userData.setStowed(stowed);
    foldPivot.userData.pitchPivot = pitchPivot;

    sideMount.add(foldPivot);
    root.add(sideMount);
    planes.push(foldPivot);
  }

  return { group: root, planes };
}

/**
 * Builds a photo-verified U.S. Navy 20mm Oerlikon Mk 4 AA Cannon on tapered conical pedestal
 * with twin rectangular armored splinter shields, 60-round drum magazine, shoulder crutches, and
 * ring sight (mounted on USS Silversides' Forward Cigarette Deck at Frame 48.2 — `photo_12` left!).
 */
function buildOerlikon20mm(mats) {
  const g = new THREE.Group();
  g.name = 'Oerlikon_20mm_Mk4';

  const metalTmp = new THREE.Group();
  const darkTmp = new THREE.Group();

  // Conical steel pedestal & base flange (`photo_12` left)
  addCyl(0.28, 0.34, 0.06, 14, mats.hazeGray, 0, 0.03, 0, metalTmp);
  addCyl(0.14, 0.25, 0.96, 14, mats.hazeGray, 0, 0.52, 0, metalTmp);
  addCyl(0.17, 0.17, 0.14, 12, mats.hazeGray, 0, 1.04, 0, metalTmp); // elevation handwheel collar

  // Yoke & receiver cradle (aimed forward -Z)
  addBox(0.24, 0.22, 0.22, mats.gunmetal, 0, 1.20, 0, darkTmp);
  addBox(0.13, 0.16, 0.72, mats.gunmetal, 0, 1.30, -0.10, darkTmp); // receiver body
  // 20mm/70 barrel w/ recoil spring sleeve & muzzle flash trumpet (-Z forward)
  addCyl(0.036, 0.042, 0.45, 10, mats.gunmetal, 0, 1.32, -0.66, darkTmp, Math.PI * 0.5, 0, 0);
  addCyl(0.018, 0.024, 0.98, 8, mats.gunmetal, 0, 1.32, -1.34, darkTmp, Math.PI * 0.5, 0, 0);
  addCyl(0.032, 0.018, 0.10, 8, mats.gunmetal, 0, 1.32, -1.86, darkTmp, -Math.PI * 0.5, 0, 0);
  // 60-round top cylindrical drum magazine
  addCyl(0.14, 0.14, 0.14, 14, mats.gunmetal, 0, 1.44, -0.22, darkTmp, 0, 0, Math.PI * 0.5);
  // Curved tubular shoulder rests (+Z aft toward gunner)
  for (const sd of [-1, 1]) {
    addCyl(0.022, 0.022, 0.52, 8, mats.gunmetal, sd * 0.16, 1.26, 0.46, darkTmp, 0.28, 0, 0);
    addBox(0.06, 0.22, 0.14, mats.hullBlack, sd * 0.19, 1.20, 0.70, darkTmp);
  }

  // Twin dark rectangular armored splinter shields w/ central barrel slot (`photo_12` left!)
  for (const sd of [-1, 1]) {
    addBox(0.42, 0.56, 0.03, mats.gunmetal, sd * 0.27, 1.38, -0.34, darkTmp, -0.18, 0, 0);
  }

  g.add(collapseGroupToSingleMesh(metalTmp, mats.hazeGray));
  g.add(collapseGroupToSingleMesh(darkTmp, mats.gunmetal));
  return g;
}

/**
 * Builds the photo-verified U.S. Navy 40mm Bofors Mk 1 Single Wet-Mount ("Submarine Bofors")
 * AA Cannon on USS Silversides' After Cigarette Deck (`photo_12` right & `zoom_2026_sail_stbd.jpg`),
 * aimed aft (+Z) with tapered flash cone, recoil cylinder, handwheels, pointer footrest stirrup,
 * and black triangular clip-guide / ring-sight hood!
 */
function buildBofors40mm(mats) {
  const g = new THREE.Group();
  g.name = 'Bofors_40mm_Mk1';

  const grayTmp = new THREE.Group();
  const darkTmp = new THREE.Group();

  // Training base ring & pedestal trunnion standards
  addCyl(0.46, 0.52, 0.12, 16, mats.hazeGray, 0, 0.06, 0, grayTmp);
  addCyl(0.32, 0.42, 0.34, 16, mats.hazeGray, 0, 0.28, 0, grayTmp);
  for (const sd of [-1, 1]) {
    addBox(0.11, 0.62, 0.44, mats.hazeGray, sd * 0.24, 0.72, 0, grayTmp);
    // Training/elevation handwheels
    addCyl(0.14, 0.14, 0.03, 12, mats.gunmetal, sd * 0.36, 0.68, -0.18, darkTmp, 0, 0, Math.PI * 0.5);
  }

  // Breech casing, lower recuperator cylinder, and 40mm/56 barrel w/ flared funnel flash suppressor (+Z aft)
  addBox(0.34, 0.34, 0.96, mats.hazeGray, 0, 0.88, 0.04, grayTmp);
  addCyl(0.085, 0.095, 0.72, 10, mats.hazeGray, 0, 0.68, 0.52, grayTmp, Math.PI * 0.5, 0, 0); // under-barrel recoil cyl
  addCyl(0.062, 0.082, 0.65, 12, mats.gunmetal, 0, 0.90, 0.82, darkTmp, Math.PI * 0.5, 0, 0);
  addCyl(0.036, 0.056, 1.38, 12, mats.gunmetal, 0, 0.90, 1.82, darkTmp, Math.PI * 0.5, 0, 0);
  // Iconic Bofors conical funnel flash hider
  addCyl(0.078, 0.036, 0.22, 12, mats.gunmetal, 0, 0.90, 2.60, darkTmp, Math.PI * 0.5, 0, 0);

  // Top 4-round clip loader chute & black triangular sight/deflector hood (`photo_12` right!)
  addBox(0.22, 0.36, 0.48, mats.hullBlack, 0, 1.20, -0.06, darkTmp, -0.25, 0, 0);
  // Forward curved gunner backrest / balance arc (`photo_12` right!)
  addBox(0.56, 0.06, 0.78, mats.hazeGray, 0, 0.42, -0.48, grayTmp, 0.35, 0, 0);
  addBox(0.54, 0.46, 0.06, mats.hazeGray, 0, 0.68, -0.82, grayTmp, -0.2, 0, 0);

  g.add(collapseGroupToSingleMesh(grayTmp, mats.hazeGray));
  g.add(collapseGroupToSingleMesh(darkTmp, mats.gunmetal));
  return g;
}

/**
 * Builds USS Silversides' Main Wet-Mount 4-inch / 50-caliber Mk 9 Naval Deck Gun mounted AFT of
 * the conning tower at Frame 72.5 (`photo_05`, `photo_14`, `zoom_2026_stern_and_gun.jpg`!).
 * Includes heavy wet-mount conical pedestal, trunnion saddle, breech block, over/under recoil
 * cylinders, long stepped 50-caliber barrel (elevated ~24 deg aft as displayed in Muskegon!),
 * pointer & trainer tractor seats, telescopic sights, and brass handwheels.
 */
function buildDeckGun4Inch50(mats) {
  const root = new THREE.Group();
  root.name = 'DeckGun_4in50_Mk9';

  const grayTmp = new THREE.Group();
  const darkTmp = new THREE.Group();
  const brassTmp = new THREE.Group();

  // Deck reinforcing base ring & heavy conical wet-mount pedestal
  addCyl(0.76, 0.82, 0.09, 20, mats.deckSteel, 0, 0.045, 0, darkTmp);
  addCyl(0.36, 0.64, 0.78, 18, mats.hazeGray, 0, 0.46, 0, grayTmp);
  addCyl(0.42, 0.40, 0.16, 16, mats.hazeGray, 0, 0.90, 0, grayTmp);

  // Trainable upper carriage & trunnion cheeks
  const carriage = new THREE.Group();
  carriage.position.set(0, 0.96, 0);

  const carrGray = new THREE.Group();
  const carrDark = new THREE.Group();
  for (const sd of [-1, 1]) {
    addBox(0.14, 0.56, 0.64, mats.hazeGray, sd * 0.27, 0.26, 0, carrGray);
    // Pointer & trainer tubular arms + round tractor seats on port & starboard (`photo_14`!)
    addCyl(0.035, 0.035, 0.68, 8, mats.gunmetal, sd * 0.52, 0.02, -0.22, carrDark, 0.35, 0, sd * 0.85);
    addCyl(0.18, 0.16, 0.06, 12, mats.gunmetal, sd * 0.76, -0.10, -0.34, carrDark);
    // Brass elevation & training handwheels
    addCyl(0.17, 0.17, 0.03, 14, mats.brass, sd * 0.44, 0.24, -0.20, brassTmp, 0, 0, Math.PI * 0.5);
  }

  // Elevating slide, recoil/counter-recoil cylinders & 4"/50 barrel (5.08 m bore length, aimed aft +Z)
  const elevPivot = new THREE.Group();
  elevPivot.position.set(0, 0.36, 0);
  // In `photo_05` (`zoom_2026_stern_and_gun.jpg`), the aft deck gun barrel is elevated ~24 deg toward the stern (+Z)!
  elevPivot.rotation.x = -0.40;

  const bGray = new THREE.Group();
  const bDark = new THREE.Group();

  // Heavy breech ring, slide sleeve & twin under-barrel recoil cylinders
  addBox(0.42, 0.40, 0.74, mats.hazeGray, 0, 0, -0.42, bGray); // breech block
  addCyl(0.19, 0.21, 1.38, 16, mats.hazeGray, 0, 0.02, 0.55, bGray, Math.PI * 0.5, 0, 0); // slide jacket
  for (const sd of [-1, 1]) {
    addCyl(0.075, 0.075, 1.24, 10, mats.hazeGray, sd * 0.13, -0.17, 0.48, bGray, Math.PI * 0.5, 0, 0);
  }
  // Stepped 50-caliber gun tube + muzzle swell (+Z aft)
  addCyl(0.115, 0.145, 1.55, 14, mats.hazeGray, 0, 0.02, 1.98, bGray, Math.PI * 0.5, 0, 0);
  addCyl(0.088, 0.115, 1.85, 14, mats.gunmetal, 0, 0.02, 3.66, bDark, Math.PI * 0.5, 0, 0);
  addCyl(0.108, 0.092, 0.18, 14, mats.gunmetal, 0, 0.02, 4.64, bDark, Math.PI * 0.5, 0, 0); // flared muzzle collar
  addCyl(0.052, 0.052, 0.08, 12, mats.voidHole, 0, 0.02, 4.71, bDark, Math.PI * 0.5, 0, 0); // bore

  // Telescopic sight tubes on port & starboard trunnions
  for (const sd of [-1, 1]) {
    addCyl(0.036, 0.036, 0.92, 8, mats.gunmetal, sd * 0.36, 0.14, 0.10, bDark, Math.PI * 0.5, 0, 0);
  }

  elevPivot.add(collapseGroupToSingleMesh(bGray, mats.hazeGray));
  elevPivot.add(collapseGroupToSingleMesh(bDark, mats.gunmetal));

  carriage.add(collapseGroupToSingleMesh(carrGray, mats.hazeGray));
  carriage.add(collapseGroupToSingleMesh(carrDark, mats.gunmetal));
  carriage.add(elevPivot);

  root.add(collapseGroupToSingleMesh(grayTmp, mats.hazeGray));
  root.add(collapseGroupToSingleMesh(darkTmp, mats.gunmetal));
  root.add(collapseGroupToSingleMesh(brassTmp, mats.brass));
  root.add(carriage);
  root.userData.carriage = carriage;
  root.userData.elevPivot = elevPivot;
  return root;
}

/**
 * Builds a streamlined teardrop/elliptical fairwater shell extruded vertically from `y0` to `y1`,
 * spanning from `zFwd` (-Z forward rounded nose) to `zAft` (+Z aft tapered/rounded tail) with
 * half-width `halfW`. Supports optional open cockpit top or arched bridge cutouts.
 */
function makeStreamlinedShellGeo(zFwd, zAft, halfW, y0, y1, bluntAft = false, segs = 48) {
  const zMid = 0.5 * (zFwd + zAft);
  const halfLen = 0.5 * (zAft - zFwd);

  const pos = [];
  const idx = [];
  const ring = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const z = zMid - cosA * halfLen;
    const wf = cosA < 0 && !bluntAft ? 1.0 - 0.24 * Math.pow(-cosA, 1.55) : 1.0;
    const x = sinA * halfW * wf;
    ring.push({ x, z });
  }

  // Smooth-shaded side wall using shared bottom & top ring vertices (separated from top cap so
  // vertical wall normals stay purely horizontal with zero diagonal shading artifacts!)
  for (let i = 0; i <= segs; i++) {
    pos.push(ring[i].x, y0, ring[i].z); // 2*i
    pos.push(ring[i].x, y1, ring[i].z); // 2*i + 1
  }
  for (let i = 0; i < segs; i++) {
    const b0 = 2 * i;
    const t0 = 2 * i + 1;
    const b1 = 2 * (i + 1);
    const t1 = 2 * (i + 1) + 1;
    idx.push(b0, t1, t0, b0, b1, t1);
  }

  // Separate vertex ring for flat top cap at y1 (+Y normal)
  const topCenter = pos.length / 3;
  pos.push(0, y1, zMid);
  for (let i = 0; i <= segs; i++) {
    pos.push(ring[i].x, y1, ring[i].z);
  }
  for (let i = 0; i < segs; i++) {
    idx.push(topCenter, topCenter + 1 + i + 1, topCenter + 1 + i);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  return out;
}

/**
 * Builds the photo-verified Late-War Mare Island Stepped Conning Tower Fairwater, Open Cockpit
 * Bridge, Forward 20mm & After 40mm Cigarette Decks, Open 4-Tier Structural I-Beam Periscope
 * Shears, SJ Radar Dish, SD Mast, RDF Loop, Nos. 1 & 2 Periscopes, Scoreboard, and "236" Numbers!
 * (`photo_12_USS_Silversides_-_2017_(36866938206).jpg`, `zoom_2026_sail_stbd.jpg`, `photo_14`, Plate No. 2/3/4).
 */
function buildConningTowerAndShears(mats, detailTier = 0) {
  const sail = new THREE.Group();
  sail.name = 'Conning_Tower_Fairwater';

  const grayTmp = new THREE.Group();
  const shearsTmp = new THREE.Group();
  const darkTmp = new THREE.Group();
  const chromeTmp = new THREE.Group();

  // Exact BuShips frame stations & Plate No. 2 heights above DWL (T = 4.648 m):
  //   Main deck base:               y = 2.14 m
  //   Aft 40mm cigarette deck:      y = 3.94 m (Fr. 56.6 .. Fr. 64.4)
  //   Fwd 20mm cigarette deck:      y = 4.28 m (Fr. 46.2 .. Fr. 50.8)
  //   Central bridge bulwark top:   y = 5.66 m (Fr. 50.4 .. Fr. 57.0)
  //   Periscope shears top:         y = 9.77 m (47'-3.5" above keel, Fr. 52.2 .. Fr. 55.6)
  const yDeck = 2.13;
  const yAftCig = 3.94;
  const yFwdCig = 4.28;
  const yBridgeFloor = 4.30;
  const yBridgeTop = 5.66;
  const yShearsTop = 9.77;

  const zFwdNose = frameToZ(46.1);
  const zBridgeFwd = frameToZ(50.2);
  const zBridgeAft = frameToZ(57.1);
  const zAftTail = frameToZ(64.5);

  // 1. Lower continuous fairwater apron (Fr. 46.1 .. Fr. 64.5, half-width 1.48 m)
  //    - Forward section (zFwdNose .. zBridgeAft) rises to yFwdCig (4.28 m)
  //    - Aft cigarette apron (zBridgeAft - 1.2 .. zAftTail) steps down to yAftCig (3.94 m)
  grayTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zFwdNose, zBridgeAft + 0.8, 1.46, yDeck, yFwdCig, true, 32), mats.hazeGray));
  grayTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zBridgeAft - 1.5, zAftTail, 1.52, yDeck, yAftCig, false, 32), mats.hazeGray));

  // Dark non-skid walking deck pads on Forward 20mm Cigarette Deck, Bridge Floor, and Aft 40mm Cigarette Deck
  darkTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zFwdNose + 0.08, zBridgeFwd + 0.6, 1.38, yFwdCig - 0.02, yFwdCig + 0.03, true, 24), mats.deckSteel));
  darkTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zBridgeAft - 0.6, zAftTail - 0.08, 1.44, yAftCig - 0.02, yAftCig + 0.03, false, 24), mats.deckSteel));
  // Flared rolled gun-platform lip overhangs (`photo_12` shows prominent cantilevered deck lip + brackets!)
  grayTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zFwdNose - 0.18, zBridgeFwd + 0.3, 1.58, yFwdCig - 0.09, yFwdCig + 0.02, true, 24), mats.hazeGray));
  grayTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zBridgeAft - 0.4, zAftTail + 0.16, 1.62, yAftCig - 0.09, yAftCig + 0.02, false, 24), mats.hazeGray));

  // 3 Triangular external gusset knee-brackets per side bracing the lower fairwater to the main deck (`zoom_2026_sail_stbd.jpg`!)
  for (const frB of [49.4, 52.8, 56.2]) {
    const zb = frameToZ(frB);
    for (const sd of [-1, 1]) {
      addBox(0.52, 0.05, 0.08, mats.hazeGray, sd * 1.66, yDeck + 0.03, zb, grayTmp);
      const pTop = new THREE.Vector3(sd * 1.42, yDeck + 1.05, zb);
      const pOut = new THREE.Vector3(sd * 1.92, yDeck + 0.03, zb);
      grayTmp.add(strutBetween(pOut, pTop, 0.04, 0.04, mats.hazeGray, 6));
    }
  }

  // Lower fairwater side access doorways under the aft cigarette deck (`photo_12` right & `zoom_2026_sail_stbd.jpg`!)
  const zDoor = frameToZ(59.0);
  for (const sd of [-1, 1]) {
    const doorPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 1.38), mats.voidHole);
    doorPlane.rotation.y = sd > 0 ? Math.PI * 0.5 - 0.14 : -Math.PI * 0.5 + 0.14;
    doorPlane.position.set(sd * 1.435, yDeck + 0.76, zDoor);
    sail.add(doorPlane);
  }
  // Folded circular hatch/vent covers on forward fairwater nose & aft sides (`photo_12` & `photo_14`)
  for (const sd of [-1, 1]) {
    addCyl(0.32, 0.32, 0.08, 14, mats.hazeGray, sd * 0.92, yDeck + 1.35, zFwdNose + 0.72, grayTmp, 0.35, sd * 0.65, Math.PI * 0.5);
    addCyl(0.30, 0.30, 0.08, 14, mats.hazeGray, sd * 1.46, yDeck + 1.28, frameToZ(60.6), grayTmp, 0, 0, Math.PI * 0.5);
  }

  // 2. Central Raised Open-Cockpit Bridge Coaming & Rolled Wind-Deflector Brow (Fr. 50.2 .. Fr. 57.1)
  grayTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zBridgeFwd, zBridgeAft, 1.38, yFwdCig - 0.05, yBridgeTop, true, 48), mats.hazeGray));
  // Dark recessed open bridge cockpit interior (`photo_07`, `photo_13`, `photo_14`)
  darkTmp.add(new THREE.Mesh(makeStreamlinedShellGeo(zBridgeFwd + 0.24, zBridgeAft - 0.24, 1.24, yBridgeTop - 0.05, yBridgeTop + 0.025, true, 32), mats.voidHole));
  for (const sd of [-1, 1]) {
    // Arched forward-quarter lookout openings around curved bridge front (`photo_07`, `photo_13`, `zoom_2026_sail_stbd.jpg`)
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.72), mats.voidHole);
    win.rotation.y = sd > 0 ? Math.PI * 0.28 : -Math.PI * 0.28;
    win.position.set(sd * 1.07, yBridgeTop - 0.56, zBridgeFwd + 0.62);
    sail.add(win);
  }
  // Open U-shaped rolled wind-deflector brow around forward bridge coaming (hollow in center so open cockpit stays visible!)
  {
    const zMidB = 0.5 * (zBridgeFwd + zBridgeAft);
    const hlB = 0.5 * (zBridgeAft - zBridgeFwd);
    for (let i = 0; i < 20; i++) {
      const a0 = -Math.PI * 0.58 + (i / 20) * Math.PI * 1.16;
      const a1 = -Math.PI * 0.58 + ((i + 1) / 20) * Math.PI * 1.16;
      const p0 = new THREE.Vector3(Math.sin(a0) * 1.44, yBridgeTop - 0.05, zMidB - Math.cos(a0) * (hlB + 0.06));
      const p1 = new THREE.Vector3(Math.sin(a1) * 1.44, yBridgeTop - 0.05, zMidB - Math.cos(a1) * (hlB + 0.06));
      grayTmp.add(strutBetween(p0, p1, 0.085, 0.085, mats.hazeGray, 8));
    }
  }
  // Diagonal vent/stowage tube on port bridge flank between fish diamond & scoreboard (`photo_12`!)
  grayTmp.add(
    strutBetween(
      new THREE.Vector3(-1.41, yBridgeTop - 0.92, frameToZ(52.1)),
      new THREE.Vector3(-1.41, yBridgeTop - 0.42, frameToZ(52.8)),
      0.048,
      0.048,
      mats.hazeGray,
      8,
    ),
  );

  // Port (red) & Starboard (green) Navigation Sidelight Boxes on bridge flanks (`zoom_2026_sail_stbd.jpg`)
  const zNav = frameToZ(55.4);
  for (const sd of [-1, 1]) {
    addBox(0.18, 0.30, 0.36, mats.hazeGray, sd * 1.41, yBridgeTop - 0.92, zNav, grayTmp);
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 10, 8),
      sd > 0 ? mats.stbdGreen : mats.portRed,
    );
    lens.position.set(sd * 1.49, yBridgeTop - 0.92, zNav - 0.04);
    sail.add(lens);
  }

  // Forward 12" Signal Searchlight on bridge brow + Aft Mk 9 TBT Binocular Pedestal & Aft Signal Light (`photo_12`!)
  addCyl(0.05, 0.07, 0.32, 8, mats.hazeGray, 0.32, yBridgeTop + 0.16, zBridgeFwd + 0.55, grayTmp);
  addCyl(0.18, 0.18, 0.28, 12, mats.hazeGray, 0.32, yBridgeTop + 0.44, zBridgeFwd + 0.55, grayTmp, Math.PI * 0.5, 0, 0);
  addCyl(0.16, 0.16, 0.03, 12, mats.glassDark, 0.32, yBridgeTop + 0.44, zBridgeFwd + 0.40, darkTmp, Math.PI * 0.5, 0, 0);

  // Aft Mk 9 Target Bearing Transmitter (TBT) pedestal & binocular head (`photo_12` right of shears!)
  const zTbt = zBridgeAft + 0.42;
  addCyl(0.10, 0.14, 1.18, 10, mats.hazeGray, 0, yAftCig + 0.59, zTbt, grayTmp);
  addBox(0.32, 0.20, 0.28, mats.gunmetal, 0, yAftCig + 1.24, zTbt, darkTmp);
  // Aft signal spotlight just behind shears
  addCyl(0.15, 0.15, 0.24, 10, mats.hazeGray, -0.36, yAftCig + 1.26, zBridgeAft - 0.15, grayTmp, Math.PI * 0.5, 0, 0);

  // 3. Exposed 4-Tier Structural I-Beam Lattice Periscope Shears (`photo_12` & `zoom_2026_sail_stbd.jpg`!)
  //    Late-war Mare Island stripped off the upper fairwater plating to reduce surface visibility,
  //    leaving the heavy bolted/welded flanged steel A-frame shears exposed from y = 5.66 m to y = 9.77 m!
  const zShFwd = frameToZ(52.3);
  const zShMid = frameToZ(53.7);
  const zShAft = frameToZ(55.2);

  // Lower lookout/shears platform box right above the bridge (`y = 5.66 .. 6.52 m`, `photo_12`)
  const yBoxTop = 6.55;
  addBox(1.42, 0.08, zShAft - zShFwd + 0.85, mats.shearsGray, 0, yBoxTop, 0.5 * (zShFwd + zShAft) + 0.08, shearsTmp);
  for (const sx of [-0.62, 0, 0.62]) {
    for (const sz of [zShFwd - 0.18, zShMid, zShAft + 0.25]) {
      addBox(0.10, yBoxTop - yBridgeTop + 0.1, 0.14, mats.shearsGray, sx, 0.5 * (yBridgeTop + yBoxTop), sz, shearsTmp);
    }
  }

  // 3 pairs of tapered upright structural steel columns (port & stbd) rising from yBoxTop (6.55 m) to yShearsTop (9.77 m)
  const colZ = [zShFwd, zShMid, zShAft];
  for (let cIdx = 0; cIdx < colZ.length; cIdx++) {
    const cz = colZ[cIdx];
    for (const sd of [-1, 1]) {
      const pBot = new THREE.Vector3(sd * (cIdx === 2 ? 0.34 : 0.44), yBoxTop, cz);
      const pTop = new THREE.Vector3(sd * (cIdx === 2 ? 0.24 : 0.30), yShearsTop - (cIdx === 2 ? 0.45 : 0), cz);
      shearsTmp.add(strutBetween(pBot, pTop, 0.068, 0.056, mats.shearsGray, 6));
    }
  }
  // 4 horizontal flanged structural cross-girders & longitudinal web frames (`photo_12`!)
  const tierYs = [7.32, 8.14, 8.96, yShearsTop - 0.06];
  for (let tIdx = 0; tIdx < tierYs.length; tIdx++) {
    const ty = tierYs[tIdx];
    const hw = lerp(0.43, 0.30, tIdx / 3);
    const zEnd = tIdx === 3 ? zShMid + 0.35 : zShAft + 0.15;
    // Port & starboard longitudinal girder flanges
    for (const sd of [-1, 1]) {
      addBox(0.09, 0.15, zEnd - zShFwd + 0.42, mats.shearsGray, sd * hw, ty, 0.5 * (zShFwd + zEnd) - 0.08, shearsTmp);
    }
    // Transverse cross-ties between port & starboard frames
    addBox(hw * 2 + 0.08, 0.13, 0.12, mats.shearsGray, 0, ty, zShFwd, shearsTmp);
    addBox(hw * 2 + 0.08, 0.13, 0.12, mats.shearsGray, 0, ty, zShMid, shearsTmp);
    if (tIdx < 3) addBox(hw * 1.6, 0.12, 0.12, mats.shearsGray, 0, ty, zShAft, shearsTmp);
  }
  // Forward cantilevered SJ-radar & RDF bracket arms projecting forward of the shears (`photo_12` upper left!)
  addBox(0.56, 0.13, 0.68, mats.shearsGray, 0, 8.96, zShFwd - 0.34, shearsTmp);
  addBox(0.46, 0.10, 0.56, mats.shearsGray, 0, 7.32, zShFwd - 0.30, shearsTmp);
  // Circular RDF (Radio Direction Finder) loop antenna mounted on forward shears (`photo_12`!)
  const rdf = new THREE.Mesh(new THREE.TorusGeometry(0.27, 0.026, 8, 20), mats.shearsGray);
  rdf.rotation.y = Math.PI * 0.5;
  rdf.position.set(0, 8.52, zShFwd - 0.52);
  shearsTmp.add(rdf);
  // Lookout foot-ring / crows-nest hoop on aft shear column (`photo_12` upper right!)
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.022, 6, 18), mats.shearsGray);
  hoop.rotation.x = Math.PI * 0.5;
  hoop.position.set(0, 8.15, zShAft + 0.12);
  shearsTmp.add(hoop);

  // 4. Heavy Periscope Support Tubes, Extendable Nos. 1 & 2 Periscopes, SJ Radar Dish & SD Mast
  // Heavy stationary housing sleeves inside shears
  addCyl(0.11, 0.125, yShearsTop - yBridgeFloor, 12, mats.shearsGray, 0, 0.5 * (yShearsTop + yBridgeFloor), zShFwd + 0.18, shearsTmp);
  addCyl(0.11, 0.125, yShearsTop - yBridgeFloor - 0.4, 12, mats.shearsGray, 0, 0.5 * (yShearsTop + yBridgeFloor) - 0.2, zShMid + 0.18, shearsTmp);
  // SD Air-Search / Radio mast aft (`photo_12` right column)
  addCyl(0.085, 0.095, 4.1, 10, mats.shearsGray, 0, yBoxTop + 2.05, zShAft + 0.05, shearsTmp);
  addCyl(0.025, 0.035, 1.55, 8, mats.shearsGray, 0, yBoxTop + 4.7, zShAft + 0.05, shearsTmp);
  // Horizontal SD dipole cross-elements
  addCyl(0.01, 0.01, 0.72, 6, mats.chromeSteel, 0, yBoxTop + 4.35, zShAft + 0.05, chromeTmp, Math.PI * 0.5, 0, 0);

  // SJ Surface-Search Radar Mast & rotatable vertical slatted parabolic dish (`photo_12` top left!)
  addCyl(0.065, 0.075, 4.35, 10, mats.shearsGray, 0, yBridgeTop + 2.18, zShFwd - 0.34, shearsTmp);
  const sjRadar = new THREE.Group();
  sjRadar.name = 'SJ_Radar_Scanner';
  sjRadar.position.set(0, yShearsTop + 0.28, zShFwd - 0.34);
  {
    const rTmp = new THREE.Group();
    addCyl(0.09, 0.11, 0.24, 10, mats.shearsGray, 0, 0, 0, rTmp);
    // Vertical curved slatted parabolic reflector facing forward (-Z), exactly matching `photo_12`!
    for (let row = -3; row <= 3; row++) {
      const ry = 0.28 + row * 0.055;
      const archW = 0.72 * Math.sqrt(Math.max(0.25, 1 - (row / 3.8) * (row / 3.8)));
      for (let seg = 0; seg < 6; seg++) {
        const a0 = -0.65 + (seg / 6) * 1.3;
        const a1 = -0.65 + ((seg + 1) / 6) * 1.3;
        const rCurve = archW * 0.78;
        const p0 = new THREE.Vector3(Math.sin(a0) * rCurve, ry, 0.22 - Math.cos(a0) * 0.22);
        const p1 = new THREE.Vector3(Math.sin(a1) * rCurve, ry, 0.22 - Math.cos(a1) * 0.22);
        rTmp.add(strutBetween(p0, p1, 0.012, 0.012, mats.shearsGray, 5));
      }
    }
    // Outer elliptical rim & rear vertical ribs + forward feed horn arm (`photo_12`!)
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.018, 6, 18), mats.shearsGray);
    rim.scale.set(1.12, 0.72, 1);
    rim.position.set(0, 0.28, 0.04);
    rTmp.add(rim);
    addCyl(0.018, 0.022, 0.38, 6, mats.shearsGray, 0, 0.26, -0.15, rTmp, Math.PI * 0.5, 0, 0);
    addBox(0.10, 0.07, 0.07, mats.shearsGray, 0, 0.26, -0.32, rTmp);
    sjRadar.add(collapseGroupToSingleMesh(rTmp, mats.shearsGray));
  }
  sail.add(sjRadar);

  // Extendable Periscopes Group (No. 1 Observation forward, No. 2 Attack aft — Plate No. 2 max height +15.70 m!)
  const periscopes = new THREE.Group();
  periscopes.name = 'Periscopes';
  {
    const pChrome = new THREE.Group();
    const pGray = new THREE.Group();
    // Tall silver/chrome No. 2 Attack Periscope (seen extended high above the shears in `photo_05`, `photo_07`, `photo_12`!)
    addCyl(0.068, 0.076, 5.4, 12, mats.chromeSteel, 0, yShearsTop + 1.85, zShMid + 0.18, pChrome);
    addBox(0.15, 0.24, 0.19, mats.shearsGray, 0, yShearsTop + 4.58, zShMid + 0.16, pGray); // optical prism head
    addCyl(0.045, 0.045, 0.04, 10, mats.glassDark, 0, yShearsTop + 4.60, zShMid + 0.05, darkTmp, Math.PI * 0.5, 0, 0);

    // No. 1 Observation Periscope (stowed slightly lower by default)
    addCyl(0.072, 0.080, 3.6, 12, mats.chromeSteel, 0, yShearsTop - 0.15, zShFwd + 0.18, pChrome);
    addBox(0.17, 0.26, 0.21, mats.shearsGray, 0, yShearsTop + 1.68, zShFwd + 0.16, pGray);

    periscopes.add(collapseGroupToSingleMesh(pChrome, mats.chromeSteel));
    periscopes.add(collapseGroupToSingleMesh(pGray, mats.shearsGray));
  }
  sail.add(periscopes);

  // 5. Pipe Guard Rails around Forward 20mm Cigarette Deck & After 40mm Cigarette Deck (`photo_12`!)
  const fwdRailPts = [];
  for (let i = 0; i <= 14; i++) {
    const a = -Math.PI * 0.55 + (i / 14) * Math.PI * 1.1;
    const zMid = 0.5 * (zFwdNose + zBridgeFwd + 0.2);
    const hl = 0.5 * (zBridgeFwd + 0.2 - zFwdNose);
    fwdRailPts.push(new THREE.Vector3(Math.sin(a) * 1.44, yFwdCig + 0.02, zMid - Math.cos(a) * (hl + 0.08)));
  }
  sail.add(buildPipeRailing(fwdRailPts, 0.92, 2, 1.05, mats.shearsGray));

  const aftRailPts = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI * 0.42 + (i / 16) * Math.PI * 1.16;
    const zMid = 0.5 * (zBridgeAft - 0.2 + zAftTail);
    const hl = 0.5 * (zAftTail - (zBridgeAft - 0.2));
    const wf = Math.cos(a) < 0 ? 1.0 - 0.22 * Math.pow(-Math.cos(a), 1.55) : 1.0;
    aftRailPts.push(new THREE.Vector3(Math.sin(a) * 1.48 * wf, yAftCig + 0.02, zMid - Math.cos(a) * hl));
  }
  sail.add(buildPipeRailing(aftRailPts, 0.94, 2, 1.15, mats.shearsGray));

  // 6. Mount Forward 20mm Oerlikon & After 40mm Bofors AA Cannons
  const oerlikon20mm = buildOerlikon20mm(mats);
  oerlikon20mm.position.set(0, yFwdCig + 0.02, frameToZ(48.1));
  sail.add(oerlikon20mm);

  const bofors40mm = buildBofors40mm(mats);
  bofors40mm.position.set(0, yAftCig + 0.02, frameToZ(61.0));
  sail.add(bofors40mm);

  // 7. Lifering Buoys (White "USS SILVERSIDES SS-236" on Port, Safety-Orange on Starboard — `photo_12` & `zoom_2026_sail_stbd.jpg`!)
  const ringZ = frameToZ(55.4);
  const portRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 10, 20), mats.whiteMark);
  portRing.rotation.y = Math.PI * 0.5;
  portRing.position.set(-1.46, yDeck + 1.88, ringZ + 0.35);
  sail.add(portRing);

  const stbdRing = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 10, 20), mats.liferingOrange);
  stbdRing.rotation.y = Math.PI * 0.5;
  stbdRing.position.set(1.46, yDeck + 1.88, ringZ + 0.35);
  sail.add(stbdRing);

  // 8. Large White "236" Fairwater Numbers (Port & Starboard) + Port Battle Scoreboard & Fish Patch (`photo_12`!)
  const sailNumTex = makeHullTextTexture('236', {
    w: 384,
    h: 192,
    font: '900 144px "Arial Black", "Impact", sans-serif',
  });
  if (sailNumTex) {
    const sailNumMat = new THREE.MeshStandardMaterial({
      map: sailNumTex,
      transparent: true,
      alphaTest: 0.12,
      roughness: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const zSailNum = frameToZ(51.8);
    for (const sd of [-1, 1]) {
      const nm = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.72), sailNumMat);
      nm.rotation.y = sd > 0 ? Math.PI * 0.5 - 0.06 : -Math.PI * 0.5 + 0.06;
      nm.position.set(sd * 1.44, yDeck + 1.56, zSailNum);
      sail.add(nm);
    }
  }

  const scoreTex = makeSilversidesScoreboardTexture();
  if (scoreTex) {
    const scoreMat = new THREE.MeshStandardMaterial({
      map: scoreTex,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    // Positioned on port upper bridge flank right aft of "236" (`photo_12`!)
    const sb = new THREE.Mesh(new THREE.PlaneGeometry(1.58, 1.58), scoreMat);
    sb.rotation.y = -Math.PI * 0.5;
    sb.position.set(-1.395, yBridgeTop - 0.88, frameToZ(54.2));
    sail.add(sb);
  }

  const fishTex = makeSilversidesFishPatchTexture();
  if (fishTex) {
    const fishMat = new THREE.MeshStandardMaterial({
      map: fishTex,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.6,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const fp = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.72), fishMat);
    fp.rotation.y = -Math.PI * 0.5 + 0.14;
    fp.position.set(-1.38, yBridgeTop - 0.68, frameToZ(51.45));
    sail.add(fp);
  }

  // U.S. 48-star ensign on aft cigarette-deck flagstaff (`zoom_2026_sail_stbd.jpg`)
  const zFlag = zAftTail - 0.25;
  shearsTmp.add(
    strutBetween(
      new THREE.Vector3(0, yAftCig, zFlag),
      new THREE.Vector3(0, yAftCig + 1.95, zFlag + 0.35),
      0.025,
      0.018,
      mats.shearsGray,
      6,
    ),
  );
  const flagTex = makeUsEnsignTexture();
  if (flagTex) {
    const flagMat = new THREE.MeshStandardMaterial({
      map: flagTex,
      side: THREE.DoubleSide,
      roughness: 0.8,
    });
    const ensign = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.52), flagMat);
    ensign.rotation.y = Math.PI * 0.5;
    ensign.position.set(0.01, yAftCig + 1.62, zFlag + 0.74);
    sail.add(ensign);
  }

  sail.add(collapseGroupToSingleMesh(grayTmp, mats.hazeGray));
  sail.add(collapseGroupToSingleMesh(shearsTmp, mats.shearsGray));
  sail.add(collapseGroupToSingleMesh(darkTmp, mats.gunmetal));
  sail.add(collapseGroupToSingleMesh(chromeTmp, mats.chromeSteel));

  const bridgeEye = new THREE.Vector3(0, yBridgeTop + 0.32, zBridgeFwd + 0.95);

  return {
    sail,
    bridgeEye,
    periscopes,
    sjRadar,
    oerlikon20mm,
    bofors40mm,
  };
}

/**
 * Builds the photo- & blueprint-verified Fore & Aft Deck Hardware, Hatches, Capstans, Forward
 * Torpedo Loading Skid with Mk 14 Torpedo (`photo_05` & `photo_14`), Bow Bullnose & Jackstaff,
 * T-Bar Antenna Spreader Mast, Wire Antenna Rigging, and Perimeter Lifeline Stanchions
 * (`plan_03_outboard_profile.jpg`, `plan_05_main_deck.jpg`, `photo_05`, `photo_07`, `photo_14`).
 */
function buildDeckFittingsAndRigging(mats, detailTier = 0) {
  const grp = new THREE.Group();
  grp.name = 'Deck_Fittings_And_Rigging';

  const darkTmp = new THREE.Group();
  const grayTmp = new THREE.Group();
  const chromeTmp = new THREE.Group();
  const brassTmp = new THREE.Group();

  const deckYAt = (fr) => evalHullStation(frameToZ(fr)).yDeck;

  // 1. Bow Bullnose Towing Chock Casting & Bow Jackstaff / Anchor Light (`photo_07`, `photo_13`)
  {
    const zTip = -SILVERSIDES_SPECS.loa * 0.5 + 0.24;
    const yTip = evalHullStation(zTip).yDeck;
    // Rounded bullnose hawse casting & central towing eye
    addCyl(0.24, 0.28, 0.52, 12, mats.hazeGray, 0, yTip - 0.08, zTip + 0.14, grayTmp, Math.PI * 0.5, 0, 0);
    addCyl(0.13, 0.13, 0.56, 10, mats.voidHole, 0, yTip - 0.08, zTip + 0.10, darkTmp, Math.PI * 0.5, 0, 0);
    // Vertical bow jackstaff & white anchor lantern (`photo_07`, `photo_13`)
    addCyl(0.025, 0.032, 1.38, 8, mats.shearsGray, 0, yTip + 0.68, zTip + 0.38, grayTmp);
    addCyl(0.085, 0.065, 0.22, 10, mats.shearsGray, 0, yTip + 1.42, zTip + 0.38, grayTmp);
    const bowLight = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), mats.whiteMark);
    bowLight.position.set(0, yTip + 1.50, zTip + 0.38);
    grp.add(bowLight);
  }

  // 2. Forward & After Vertical Capstans (Plate No. 5 Main Deck: Fr. 16.8 Forward & Fr. 119.5 Aft, `photo_07`)
  for (const frCap of [16.8, 119.5]) {
    const zc = frameToZ(frCap);
    const yc = deckYAt(frCap);
    addCyl(0.32, 0.36, 0.08, 14, mats.deckSteel, 0, yc + 0.04, zc, darkTmp);
    addCyl(0.17, 0.22, 0.42, 14, mats.deckSteel, 0, yc + 0.26, zc, darkTmp);
    addCyl(0.24, 0.18, 0.10, 14, mats.deckSteel, 0, yc + 0.50, zc, darkTmp);
  }

  // 3. Forward T-Bar Radio Antenna Spreader Stanchion at Frame 22.8 (`photo_05`, `photo_07`, `photo_13`!)
  {
    const zAnt = frameToZ(22.8);
    const yAnt = deckYAt(22.8);
    addCyl(0.055, 0.075, 2.75, 8, mats.deckSteel, 0, yAnt + 1.37, zAnt, darkTmp);
    // Horizontal transverse T-crossarm + diagonal braces (`photo_07` & `photo_10`)
    addCyl(0.032, 0.032, 1.95, 8, mats.deckSteel, 0, yAnt + 2.68, zAnt, darkTmp, 0, 0, Math.PI * 0.5);
    for (const sd of [-1, 1]) {
      darkTmp.add(
        strutBetween(
          new THREE.Vector3(0, yAnt + 2.15, zAnt),
          new THREE.Vector3(sd * 0.68, yAnt + 2.68, zAnt),
          0.02,
          0.02,
          mats.deckSteel,
          6,
        ),
      );
    }
  }

  // 4. Forward Escape Trunk Hatch & Museum Companionway (Fr. 28.0) + JP-1 Hydrophone/Marker Pedestal (Fr. 33.0, `photo_14`!)
  {
    const zEsc = frameToZ(28.0);
    const yEsc = deckYAt(28.0);
    addCyl(0.52, 0.55, 0.22, 16, mats.deckSteel, 0, yEsc + 0.11, zEsc, darkTmp);
    // Visitor companionway coaming right beside escape trunk (`photo_14` & `plan_05`)
    addBox(0.86, 0.34, 1.45, mats.deckSteel, -0.35, yEsc + 0.17, frameToZ(30.4), darkTmp);
    // White/gray JP-1 sound head / marker pedestal seen on port-center forward deck in `photo_14`!
    const zPed = frameToZ(33.5);
    const yPed = deckYAt(33.5);
    addCyl(0.10, 0.14, 0.92, 10, mats.hazeGray, -0.62, yPed + 0.46, zPed, grayTmp);
    addBox(0.38, 0.08, 0.22, mats.hazeGray, -0.62, yPed + 0.94, zPed, grayTmp);
  }

  // 5. Forward Torpedo Loading Hatchway & Open Steel Inclined Torpedo Loading Skid (`photo_05` & `photo_14`!)
  //    Photo-verified in `crop_photo05_fwd_bow.jpg` and `crop_photo14_overhead_deck.jpg`: open dark-steel
  //    angled girder/roller loading skid dipping into the recessed deck hatchway trough (~0.88 m peak height).
  {
    const zSkid = frameToZ(39.0);
    const ySkid = deckYAt(39.0);
    addBox(0.88, 0.08, 3.9, mats.voidHole, 0.10, ySkid + 0.02, zSkid, darkTmp);
    const skidGrp = new THREE.Group();
    skidGrp.position.set(0.10, ySkid + 0.38, zSkid);
    skidGrp.rotation.x = -0.32;
    for (const sx of [-0.27, 0.27]) {
      addBox(0.07, 0.11, 3.15, mats.deckSteel, sx, 0, 0, skidGrp);
    }
    for (let k = -3; k <= 3; k++) {
      addCyl(0.032, 0.032, 0.54, 8, mats.shearsGray, 0, -0.02, k * 0.44, skidGrp, 0, 0, Math.PI * 0.5);
    }
    // Curved U-cradle hoops & forward A-frame support legs (`crop_photo05_fwd_bow.jpg`!)
    for (const kz of [-1.25, -0.25, 0.75]) {
      const uRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.024, 6, 12, Math.PI), mats.deckSteel);
      uRing.rotation.z = Math.PI;
      uRing.position.set(0, 0.18, kz);
      skidGrp.add(uRing);
    }
    darkTmp.add(skidGrp);
    for (const sx of [-0.27, 0.27]) {
      darkTmp.add(
        strutBetween(
          new THREE.Vector3(0.10 + sx, ySkid, zSkid - 1.15),
          new THREE.Vector3(0.10 + sx, ySkid + 0.78, zSkid - 1.15),
          0.035,
          0.035,
          mats.deckSteel,
          6,
        ),
      );
      darkTmp.add(
        strutBetween(
          new THREE.Vector3(0.10 + sx, ySkid, zSkid - 0.55),
          new THREE.Vector3(0.10 + sx, ySkid + 0.78, zSkid - 1.15),
          0.028,
          0.028,
          mats.deckSteel,
          6,
        ),
      );
    }
  }

  // Twin side-by-side circular flush hatches/plates right ahead of the conning tower at Fr. 44.2 (`crop_photo14_overhead_deck.jpg`!)
  {
    const zTw = frameToZ(44.2);
    const yTw = deckYAt(44.2);
    for (const sx of [-0.46, 0.46]) {
      addCyl(0.42, 0.42, 0.05, 16, mats.shearsGray, sx, yTw + 0.03, zTw, grayTmp);
      addCyl(0.34, 0.34, 0.06, 14, mats.deckSteel, sx, yTw + 0.035, zTw, darkTmp);
    }
  }

  // 6. After Main Deck Gun (4"/50 Mk 9 Wet Mount at Frame 72.5 — `photo_05`, `photo_14`, Plate No. 3 & 5!)
  const deckGun = buildDeckGun4Inch50(mats);
  deckGun.position.set(0, deckYAt(72.5) + 0.01, frameToZ(72.5));
  grp.add(deckGun);

  // 7. After Deck Hatches, Davit Socket, Mess/Engine Access Hatches & Aft Torpedo Loading Hatch (Plate No. 5)
  for (const frH of [67.2, 85.5, 93.5, 114.8]) {
    const zh = frameToZ(frH);
    const yh = deckYAt(frH);
    addCyl(0.46, 0.48, 0.14, 16, mats.deckSteel, 0, yh + 0.07, zh, darkTmp);
    addCyl(0.38, 0.38, 0.16, 14, mats.hazeGray, 0, yh + 0.08, zh, grayTmp);
  }
  // Curved portable torpedo/loading davit crane aft of the deck gun (`zoom_2026_stern_and_gun.jpg`!)
  {
    const zDav = frameToZ(89.5);
    const yDav = deckYAt(89.5);
    addCyl(0.065, 0.08, 1.85, 8, mats.deckSteel, 0.55, yDav + 0.92, zDav, darkTmp);
    darkTmp.add(
      strutBetween(
        new THREE.Vector3(0.55, yDav + 1.82, zDav),
        new THREE.Vector3(0.05, yDav + 2.45, zDav - 0.65),
        0.055,
        0.042,
        mats.deckSteel,
        8,
      ),
    );
  }
  // Aft Torpedo Loading Hatch inclined coaming (Fr. 108..112, Plate No. 5)
  addBox(0.84, 0.22, 2.5, mats.deckSteel, 0, deckYAt(110) + 0.11, frameToZ(110), darkTmp);

  // Stern Chock & Stern Anchor Light Post (Fr. 122.8, Plate No. 3)
  {
    const zStL = frameToZ(122.8);
    const yStL = deckYAt(122.8);
    addBox(0.38, 0.22, 0.32, mats.deckSteel, 0, yStL + 0.11, zStL + 0.6, darkTmp);
    addCyl(0.025, 0.032, 0.92, 8, mats.shearsGray, 0, yStL + 0.46, zStL, grayTmp);
    const sternLight = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), mats.whiteMark);
    sternLight.position.set(0, yStL + 0.95, zStL);
    grp.add(sternLight);
  }

  // 8. Mooring Bollards / 30" & 40" Cleats along Port & Starboard Deck Edges (Plate No. 5 Main Deck)
  if (detailTier <= 1) {
    const cleatFrames = [8.5, 15.2, 34.0, 45.0, 68.0, 81.0, 102.0, 115.5];
    for (const frC of cleatFrames) {
      const zc = frameToZ(frC);
      const stC = evalHullStation(zc);
      const xc = Math.max(0.28, stC.halfDeck - 0.24);
      for (const sd of [-1, 1]) {
        addBox(0.14, 0.10, 0.42, mats.deckSteel, sd * xc, stC.yDeck + 0.05, zc, darkTmp);
        addCyl(0.04, 0.04, 0.62, 6, mats.deckSteel, sd * xc, stC.yDeck + 0.13, zc, darkTmp, Math.PI * 0.5, 0, 0);
      }
    }
  }

  // 9. Perimeter Deck Lifeline Stanchions & Double Wire Lifelines (`photo_05`, `photo_07`, `photo_14`!)
  if (detailTier === 0) {
    for (const sd of [-1, 1]) {
      const fwdPts = [];
      for (let fr = 15; fr <= 45; fr += 3.0) {
        const z = frameToZ(fr);
        const st = evalHullStation(z);
        fwdPts.push(new THREE.Vector3(sd * (st.halfDeck - 0.09), st.yDeck, z));
      }
      grp.add(buildPipeRailing(fwdPts, 0.88, 2, 2.8, mats.shearsGray, 0.018, 0.011));

      const aftPts = [];
      for (let fr = 65; fr <= 119; fr += 3.0) {
        const z = frameToZ(fr);
        const st = evalHullStation(z);
        aftPts.push(new THREE.Vector3(sd * (st.halfDeck - 0.09), st.yDeck, z));
      }
      grp.add(buildPipeRailing(aftPts, 0.88, 2, 3.0, mats.shearsGray, 0.018, 0.011));
    }
  }

  // 10. Overhead Wire Radio Antenna Rigging (Bow Jackstaff -> Fwd T-Spreader -> Periscope Shears -> Aft Deck, `photo_05` & `plan_03`!)
  {
    const pBowTop = new THREE.Vector3(0, evalHullStation(-SILVERSIDES_SPECS.loa * 0.5 + 0.6).yDeck + 1.32, -SILVERSIDES_SPECS.loa * 0.5 + 0.62);
    const zSp = frameToZ(22.8);
    const ySp = deckYAt(22.8) + 2.68;
    const pSpPort = new THREE.Vector3(-0.88, ySp, zSp);
    const pSpStbd = new THREE.Vector3(0.88, ySp, zSp);
    const zSh = frameToZ(52.3);
    const pShPort = new THREE.Vector3(-0.34, 9.25, zSh);
    const pShStbd = new THREE.Vector3(0.34, 9.25, zSh);
    const pShAft = new THREE.Vector3(0, 9.15, frameToZ(55.2));
    const pAftEnd = new THREE.Vector3(0, deckYAt(101) + 1.05, frameToZ(101));

    // Aft antenna tie-down post at Frame 101
    addCyl(0.03, 0.04, 1.08, 6, mats.deckSteel, 0, deckYAt(101) + 0.54, frameToZ(101), darkTmp);

    const wires = [
      [pBowTop, pSpPort],
      [pBowTop, pSpStbd],
      [pSpPort, pShPort],
      [pSpStbd, pShStbd],
      [pShAft, pAftEnd],
    ];
    for (const [a, b] of wires) {
      darkTmp.add(strutBetween(a, b, 0.011, 0.011, mats.deckSteel, 5));
    }
  }

  grp.add(collapseGroupToSingleMesh(darkTmp, mats.deckSteel));
  grp.add(collapseGroupToSingleMesh(grayTmp, mats.hazeGray));
  grp.add(collapseGroupToSingleMesh(chromeTmp, mats.chromeSteel));
  grp.add(collapseGroupToSingleMesh(brassTmp, mats.brass));

  return { group: grp, deckGun };
}

/**
 * Builds a 4-blade naval bronze propeller (`diameter ~ 2.48 m / 8'-2"`, counter-rotating P/S)
 * positioned at `18'-6"` forward of A.P. (`Frame 128.0`) per Plate No. 2 General Dimensions!
 */
function buildSubmarinePropeller(diameter, handedness, mats) {
  const g = new THREE.Group();
  const rHub = diameter * 0.13;
  const rTip = diameter * 0.5;
  const tmp = new THREE.Group();

  // Streamlined bronze hub & conical spinner cap (+Z aft)
  addCyl(rHub * 0.88, rHub, diameter * 0.28, 14, mats.bronze, 0, 0, 0, tmp, Math.PI * 0.5, 0, 0);
  addCyl(0.015, rHub * 0.88, diameter * 0.22, 12, mats.bronze, 0, 0, diameter * 0.25, tmp, Math.PI * 0.5, 0, 0);

  // 4 skewed elliptical hydrofoil blades
  const bladeShape = new THREE.Shape();
  const span = rTip - rHub * 0.7;
  const maxW = diameter * 0.21;
  bladeShape.moveTo(0, -maxW * 0.30);
  bladeShape.bezierCurveTo(span * 0.35, -maxW * 0.55, span * 0.85, -maxW * 0.45, span, -maxW * 0.05);
  bladeShape.bezierCurveTo(span * 1.03, maxW * 0.22, span * 0.72, maxW * 0.56, span * 0.28, maxW * 0.46);
  bladeShape.lineTo(0, maxW * 0.28);
  bladeShape.closePath();

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.015,
    bevelSegments: 1,
  });
  bladeGeo.translate(rHub * 0.65, 0, -0.016);

  for (let b = 0; b < 4; b++) {
    const holder = new THREE.Group();
    holder.rotation.z = (b * Math.PI) / 2;
    const blade = new THREE.Mesh(bladeGeo, mats.bronze);
    blade.rotation.x = handedness * 0.52; // pitch angle
    holder.add(blade);
    tmp.add(holder);
  }

  g.add(collapseGroupToSingleMesh(tmp, mats.bronze));
  bladeGeo.dispose();
  return g;
}

/**
 * Builds the blueprint-verified Underwater Appendages & Twin-Screw Stern Gear (Plate No. 2, 3 & 8):
 *   - 154'-7.6" Straight Flat Bar Keel & Twin 45-deg Bilge Keels (Fr. 46 .. Fr. 86)
 *   - Twin Diverging Propeller Shafts (`1 deg 39'` outboard divergence from reduction gear 14" aft of Fr. 104:
 *     `x = 4'-3.5"` from CL, `8'-0"` above keel -> `6'-9"` above keel at Fr. 128!)
 *   - Hull exit bossings & twin A-frame shaft struts (Fr. 126.5)
 *   - Twin Counter-Rotating Bronze Propellers (`18'-6"` fwd of A.P. = Fr. 127.8)
 *   - Submerged Stern Diving Planes (Fr. 131.5..134.5) with curved horizontal propeller/plane guards!
 *   - Underhung Balanced Rudder (`10'-6"` fwd of A.P. = Fr. 131.8) + upper dorsal stern rudder fin!
 */
function buildUnderwaterAppendages(mats, detailTier = 0) {
  const grp = new THREE.Group();
  grp.name = 'Underwater_Appendages';

  const blackTmp = new THREE.Group();
  const T = SILVERSIDES_SPECS.draft; // 4.6482 m

  // 1. Flat docking keel shoe along the 154'-7.6" straight keel (Fr. 25 .. Fr. 92)
  const zKeelFwd = frameToZ(25);
  const zKeelAft = frameToZ(92);
  addBox(0.36, 0.14, zKeelAft - zKeelFwd, mats.hullBlack, 0, -T - 0.03, 0.5 * (zKeelFwd + zKeelAft), blackTmp);

  // 2. Twin 45-degree External Bilge Keels along Saddle Tanks (Fr. 46 .. Fr. 86, Plate No. 3 & `drum_00`!)
  {
    const nSeg = 20;
    for (const sd of [-1, 1]) {
      for (let i = 0; i < nSeg; i++) {
        const fr0 = lerp(46, 86, i / nSeg);
        const fr1 = lerp(46, 86, (i + 1) / nSeg);
        const frM = 0.5 * (fr0 + fr1);
        const z0 = frameToZ(fr0);
        const z1 = frameToZ(fr1);
        const zM = 0.5 * (z0 + z1);
        const stM = evalHullStation(zM);
        const pRoot = sampleStationPoint(stM, 0.25); // lower bilge turn at ~45 deg
        const taper = Math.sin(((i + 0.5) / nSeg) * Math.PI);
        const finDepth = 0.46 * Math.pow(taper, 0.45);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.06, finDepth, (z1 - z0) * 1.03), mats.hullBlack);
        fin.position.set(sd * (pRoot.x + finDepth * 0.30), pRoot.y - finDepth * 0.30, zM);
        fin.rotation.z = sd * 0.76;
        blackTmp.add(fin);
      }
    }
  }

  // 3. Twin Diverging Propeller Shafts, Bossings, A-Frame Struts & Propellers (Plate No. 2 Exact Specs!)
  //    Plate No. 2:
  //      - At Reduction Gear (14" aft of Fr. 104 -> Fr. 104.47): x = 4'-3.5" (1.308 m), y = -T + 8'-0" (-2.210 m)
  //      - Shafts diverge outboard & aft at 1 deg 39' (0.02874" per inch) -> at Fr. 127.8 (screws, 18'-6" fwd of AP):
  //        dz = ~46.7 ft (14.23 m) -> x_screw = 1.308 + 14.23 * 0.02874 = 1.717 m!
  //      - At Fr. 128: shaft CL is 6'-9" above baseline -> y_screw = -T + 6'-9" (-2.591 m)!
  const zShaftExit = frameToZ(109.5);
  const zStrut = frameToZ(126.4);
  const zProp = SILVERSIDES_SPECS.loa * 0.5 - (18 + 6 / 12) * FT; // Exact 18'-6" forward of A.P.!
  const xExit = 1.38;
  const yExit = -2.28;
  const xProp = 1.72;
  const yProp = -T + (6 + 9 / 12) * FT; // -2.591 m

  const propellers = [];
  for (const sd of [-1, 1]) {
    const pStart = new THREE.Vector3(sd * xExit, yExit, zShaftExit);
    const pEnd = new THREE.Vector3(sd * xProp, yProp, zProp);

    // Hull exit shaft bossing sleeve
    const pBossEnd = new THREE.Vector3().lerpVectors(pStart, pEnd, 0.28);
    blackTmp.add(strutBetween(pStart, pBossEnd, 0.24, 0.16, mats.hullBlack, 10));
    // Exposed steel tailshaft
    blackTmp.add(strutBetween(pBossEnd, pEnd, 0.105, 0.105, mats.gunmetal, 10));

    // A-frame twin V-struts at Frame 126.4 supporting the propeller shaft barrel!
    const tStrut = (zStrut - zShaftExit) / (zProp - zShaftExit);
    const pBarrel = new THREE.Vector3().lerpVectors(pStart, pEnd, tStrut);
    addCyl(0.15, 0.15, 0.62, 12, mats.hullBlack, pBarrel.x, pBarrel.y, pBarrel.z, blackTmp, Math.PI * 0.5, 0, 0);
    // Upper strut arm to circular aft torpedo hull; lower strut arm to centerline vertical fin skeg!
    const pUpperHull = new THREE.Vector3(sd * 0.72, -1.05, zStrut - 0.15);
    const pLowerSkeg = new THREE.Vector3(sd * 0.14, -3.55, zStrut - 0.15);
    blackTmp.add(strutBetween(pBarrel, pUpperHull, 0.085, 0.11, mats.hullBlack, 8));
    blackTmp.add(strutBetween(pBarrel, pLowerSkeg, 0.085, 0.11, mats.hullBlack, 8));

    // 4-Blade Bronze Propeller
    const prop = detailTier <= 1
      ? buildSubmarinePropeller(2.46, sd, mats)
      : new THREE.Group();
    prop.name = sd > 0 ? 'Propeller_Stbd' : 'Propeller_Port';
    prop.position.copy(pEnd);
    grp.add(prop);
    propellers.push(prop);
  }

  // 4. Submerged Stern Diving Planes & Curved Horizontal Plane/Propeller Guards (`Plate No. 3 & 5`, `zoom_2026_stern_and_gun.jpg`!)
  //    Notice in `zoom_2026_stern_and_gun.jpg` (far left at waterline!) you can even see the upper
  //    tubular stern plane guard frame projecting horizontally off the stern quarter!
  const zSternPlane = frameToZ(132.8);
  const ySternPlane = -2.42;
  const sternPlanes = new THREE.Group();
  sternPlanes.name = 'Stern_Diving_Planes';
  sternPlanes.position.set(0, ySternPlane, zSternPlane);
  {
    const spTmp = new THREE.Group();
    for (const sd of [-1, 1]) {
      const span = 2.55;
      const shape = new THREE.Shape();
      shape.moveTo(0, -0.78);
      shape.lineTo(span, -0.52);
      shape.lineTo(span, 0.58);
      shape.lineTo(0, 0.82);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.03,
        bevelSize: 0.03,
        bevelSegments: 1,
      });
      geo.translate(0, 0, -0.07);
      geo.rotateX(Math.PI * 0.5);
      if (sd < 0) {
        geo.scale(-1, 1, 1);
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i += 3) {
          for (let c = 0; c < 3; c++) {
            const a = pos.array[(i + 1) * 3 + c];
            pos.array[(i + 1) * 3 + c] = pos.array[(i + 2) * 3 + c];
            pos.array[(i + 2) * 3 + c] = a;
          }
        }
        geo.computeVertexNormals();
      }
      spTmp.add(new THREE.Mesh(geo, mats.hullBlack));
    }
    sternPlanes.add(collapseGroupToSingleMesh(spTmp, mats.hullBlack));
  }
  grp.add(sternPlanes);

  // Curved horizontal Stern Guard Struts protecting propellers & stern planes (`zoom_2026_stern_and_gun.jpg` & Plate No. 5!)
  for (const sd of [-1, 1]) {
    const pFwdGuard = new THREE.Vector3(sd * 0.85, -1.05, frameToZ(123.5));
    const pMidGuard = new THREE.Vector3(sd * 2.66, ySternPlane + 0.08, zSternPlane - 0.55);
    const pAftGuard = new THREE.Vector3(sd * 0.15, -0.16, frameToZ(135.2));
    blackTmp.add(strutBetween(pFwdGuard, pMidGuard, 0.06, 0.06, mats.hullBlack, 8));
    blackTmp.add(strutBetween(pMidGuard, pAftGuard, 0.06, 0.06, mats.hullBlack, 8));
    // Upper diagonal guard brace from stern tail cone down to outer guard tip (`zoom_2026_stern_and_gun.jpg`!)
    const pUpperBrace = new THREE.Vector3(sd * 0.28, 0.24, frameToZ(132.8));
    blackTmp.add(strutBetween(pUpperBrace, pMidGuard, 0.048, 0.048, mats.hullBlack, 6));
  }

  // 5. Underhung Balanced Rudder at `10'-6"` forward of A.P. (`Plate No. 2 & Plate No. 3`!)
  //    Look at `crop_plan03_aft.jpg`: large lower balanced rudder blade below the 4-tube tail cone,
  //    hanging down to keel baseline `y = -T`, with a shoe pintle from the aft skeg heel!
  const zRudder = SILVERSIDES_SPECS.loa * 0.5 - (10 + 6 / 12) * FT; // Exact 10'-6" forward of A.P.!
  // Lower skeg heel shoe extending from Fr. 130.5 (-3.92 m) back under the rudder stock (`crop_plan03_aft.jpg`)
  blackTmp.add(
    strutBetween(
      new THREE.Vector3(0, -3.88, frameToZ(130.2)),
      new THREE.Vector3(0, -4.42, zRudder + 0.18),
      0.16,
      0.12,
      mats.hullBlack,
      8,
    ),
  );

  const rudder = new THREE.Group();
  rudder.name = 'Balanced_Rudder';
  rudder.position.set(0, -2.75, zRudder);
  {
    const rTmp = new THREE.Group();
    // Rudder stock
    addCyl(0.14, 0.14, 3.1, 10, mats.hullBlack, 0, 0.25, 0, rTmp);
    // Streamlined balanced airfoil rudder blade (`chord ~ 2.45 m`, `span ~ 3.15 m`, Plate No. 3)
    const rShape = new THREE.Shape();
    rShape.moveTo(-0.72, -1.62); // forward lower toe
    rShape.lineTo(1.38, -1.52); // aft lower heel
    rShape.quadraticCurveTo(1.72, -1.42, 1.74, -0.95);
    rShape.lineTo(1.74, 1.25); // aft trailing edge
    rShape.lineTo(-0.62, 1.48); // upper leading edge under tail cone
    rShape.quadraticCurveTo(-0.82, 0.0, -0.72, -1.62);
    rShape.closePath();

    const rGeo = new THREE.ExtrudeGeometry(rShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.08,
      bevelSegments: 2,
    });
    rGeo.translate(0, 0, -0.11);
    rGeo.rotateY(-Math.PI * 0.5); // Blade chord along +Z aft, thickness along X!
    rTmp.add(new THREE.Mesh(rGeo, mats.hullBlack));
    rudder.add(collapseGroupToSingleMesh(rTmp, mats.hullBlack));
    rGeo.dispose();
  }
  grp.add(rudder);

  grp.add(collapseGroupToSingleMesh(blackTmp, mats.hullBlack));

  return {
    group: grp,
    propellers,
    sternPlanes,
    rudder,
  };
}

/**
 * Main factory: creates the complete procedural Three.js 3D model of USS Silversides (SS-236).
 *
 * @param {object} [options]
 * @param {number} [options.scale=1]             Uniform meter scale (1 = 1:1 meters, 95.02 m LOA)
 * @param {boolean} [options.lod=false]          Wrap in a 3-level `THREE.LOD` root if true
 * @param {boolean} [options.bowPlanesStowed=true] Fold bow diving planes upward in surfaced stowage
 * @param {number} [options.periscopeRaise=0]    Additional periscope extension in meters (0..4.5 m)
 * @param {boolean} [options.castShadow=true]
 * @param {boolean} [options.receiveShadow=true]
 * @param {object} [options.palette]             Optional color overrides
 * @returns {THREE.Object3D}
 */
export function createUssSilversides(options = {}) {
  const {
    scale = 1,
    lod: useLod = false,
    bowPlanesStowed = true,
    periscopeRaise = 0,
    castShadow = true,
    receiveShadow = true,
    palette = {},
  } = options;

  const pal = { ...DEFAULT_PALETTE, ...palette };
  const deckTex = makeSlattedDeckTexture();

  const mats = {
    hazeGray: new THREE.MeshStandardMaterial({
      color: pal.hazeGray,
      roughness: 0.62,
      metalness: 0.14,
    }),
    shearsGray: new THREE.MeshStandardMaterial({
      color: pal.shearsGray,
      roughness: 0.58,
      metalness: 0.18,
    }),
    saddleDark: new THREE.MeshStandardMaterial({
      color: pal.saddleDark,
      roughness: 0.56,
      metalness: 0.14,
    }),
    hullBlack: new THREE.MeshStandardMaterial({
      color: pal.hullBlack,
      roughness: 0.66,
      metalness: 0.12,
    }),
    deckSlatted: new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: deckTex || null,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.25,
    }),
    deckSteel: new THREE.MeshStandardMaterial({
      color: pal.deckSteelBlack,
      roughness: 0.64,
      metalness: 0.22,
    }),
    gunmetal: new THREE.MeshStandardMaterial({
      color: pal.gunmetal,
      roughness: 0.46,
      metalness: 0.48,
    }),
    chromeSteel: new THREE.MeshStandardMaterial({
      color: pal.chromeSteel,
      roughness: 0.22,
      metalness: 0.86,
    }),
    bronze: new THREE.MeshStandardMaterial({
      color: pal.bronze,
      roughness: 0.30,
      metalness: 0.84,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: pal.brass,
      roughness: 0.26,
      metalness: 0.88,
    }),
    whiteMark: new THREE.MeshStandardMaterial({
      color: pal.whiteMark,
      roughness: 0.52,
      metalness: 0.06,
    }),
    liferingOrange: new THREE.MeshStandardMaterial({
      color: pal.liferingOrange,
      roughness: 0.55,
      metalness: 0.05,
    }),
    torpedoGreen: new THREE.MeshStandardMaterial({
      color: pal.torpedoGreen,
      roughness: 0.52,
      metalness: 0.22,
    }),
    glassDark: new THREE.MeshStandardMaterial({
      color: pal.glassDark,
      roughness: 0.12,
      metalness: 0.35,
    }),
    portRed: new THREE.MeshStandardMaterial({
      color: pal.portRed,
      emissive: pal.portRed,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    }),
    stbdGreen: new THREE.MeshStandardMaterial({
      color: pal.stbdGreen,
      emissive: pal.stbdGreen,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    }),
    voidHole: new THREE.MeshBasicMaterial({
      color: '#07090c',
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
    shutterSeam: new THREE.MeshStandardMaterial({
      color: '#0a0c10',
      roughness: 0.7,
      metalness: 0.2,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  };
  if (!deckTex) mats.deckSlatted.color.set(pal.deckTeakBlack);

  const buildTier = (tier) => {
    const sub = new THREE.Group();
    sub.name = `USS_Silversides_SS236_Tier${tier}`;

    // 1. Lofted Double-Hull Saddle-Tank & Superstructure Envelope
    sub.add(buildLoftedHullGroups(mats, tier));

    // 2. Mare Island Limber Holes, Bow Flood Arches, Starboard Anchor, Torpedo Shutters & Markings
    if (tier <= 1) {
      sub.add(buildHullOpeningsAndMarkings(mats, tier));
    }

    // 3. Folding Bow Diving Planes (Frame 19.2)
    const bowPlanesRes = buildBowDivingPlanes(mats, bowPlanesStowed);
    sub.add(bowPlanesRes.group);

    // 4. Stepped Conning Tower Fairwater, Bridge, Open Lattice Shears, Guns & Scoreboard
    const sailRes = buildConningTowerAndShears(mats, tier);
    if (periscopeRaise) sailRes.periscopes.position.y = periscopeRaise;
    sub.add(sailRes.sail);

    // 5. Fore & Aft Deck Hardware, Torpedo Loading Skid, Aft 4"/50 Deck Gun & Rigging
    const deckRes = buildDeckFittingsAndRigging(mats, tier);
    sub.add(deckRes.group);

    // 6. Underwater Keel, Bilge Keels, Twin Diverging Shafts, Propellers, Stern Planes & Rudder
    const underRes = buildUnderwaterAppendages(mats, tier);
    sub.add(underRes.group);

    sub.traverse((obj) => {
      if (obj.isMesh) {
        const mt = obj.material;
        const isDecal = Array.isArray(mt)
          ? mt.some((m) => m.polygonOffset)
          : Boolean(mt && mt.polygonOffset);
        if (!isDecal) {
          obj.castShadow = castShadow;
          obj.receiveShadow = receiveShadow;
        }
      }
    });

    return {
      sub,
      bridgeEye: sailRes.bridgeEye,
      periscopes: sailRes.periscopes,
      sjRadar: sailRes.sjRadar,
      oerlikon20mm: sailRes.oerlikon20mm,
      bofors40mm: sailRes.bofors40mm,
      deckGun: deckRes.deckGun,
      bowPlanes: bowPlanesRes.planes,
      sternPlanes: underRes.sternPlanes,
      propellers: underRes.propellers,
      rudders: [underRes.rudder],
    };
  };

  const hero = buildTier(0);

  let root;
  if (useLod) {
    const lod = new THREE.LOD();
    lod.name = 'USS_Silversides_SS236_LOD';
    const med = buildTier(1);
    const low = buildTier(2);
    lod.addLevel(hero.sub, 0);
    lod.addLevel(med.sub, 350);
    lod.addLevel(low.sub, 1100);
    root = lod;
  } else {
    root = hero.sub;
    root.name = 'USS_Silversides_SS236';
  }

  if (scale !== 1) root.scale.setScalar(scale);

  const setBowPlanesStowed = (stowed) => {
    for (const bp of hero.bowPlanes) {
      if (bp.userData.setStowed) bp.userData.setStowed(stowed);
    }
  };

  const dispose = () => {
    const geos = new Set();
    const matSet = new Set();
    const texSet = new Set();
    root.traverse((obj) => {
      if (obj.geometry) geos.add(obj.geometry);
      if (obj.material) {
        const arr = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mt of arr) {
          matSet.add(mt);
          if (mt.map) texSet.add(mt.map);
        }
      }
    });
    geos.forEach((g) => g.dispose());
    texSet.forEach((t) => t.dispose());
    matSet.forEach((m) => m.dispose());
  };

  const parts = {
    specs: SILVERSIDES_SPECS,
    frameToZ,
    bridgeEye: hero.bridgeEye,
    rudders: hero.rudders,
    propellers: hero.propellers,
    propeller: hero.propellers[0],
    bowPlanes: hero.bowPlanes,
    sternPlanes: hero.sternPlanes,
    periscopes: hero.periscopes,
    radarScanner: hero.sjRadar,
    sjRadar: hero.sjRadar,
    deckGun: hero.deckGun,
    bofors40mm: hero.bofors40mm,
    oerlikon20mm: hero.oerlikon20mm,
    setBowPlanesStowed,
    dispose,
  };

  root.userData.silversides = parts;
  Object.assign(root.userData, parts);
  return root;
}

export default createUssSilversides;
