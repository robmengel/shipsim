// Handcrafted 1885 Detroit River Light (Bar Point Shoal Light) offshore "sparkplug" lighthouse:
// pointed hexagonal granite icebreaker pier on submerged timber crib, cast-iron conical white/black
// tower with proud bolted flanges, watchroom & lantern gallery with radial corbels, iron-clad fog
// signal house with twin trumpet horns, curved boat davits, boarding ladder, solar array, and the
// authentic USCG Fl (2) W 6s double-flash white beacon.
//
// Client-side visuals only: @shipsim/sim-core bathymetry and navigation physics stay untouched.
// Coordinate mapping: sim ENU (east, north, up) -> Three (x = east, y = up, z = -north).

import * as THREE from 'three';
import type { Geo } from '@shipsim/sim-core/sim/world/Geo';
import { addPart, MeshBuf } from './MeshBuf';
import {
  createMarineTimberMaterial,
  createWeatheredBridgeSteelMaterial,
  createWeatheredConcreteMaterial,
  createWeatheredGraniteCribMaterial,
  createWeatheredLighthouseIronMaterial,
} from './StructureMaterials';

export const DETROIT_RIVER_LIGHT_POS = { lat: 42.00083, lon: -83.14125 } as const;

const TOWER_Z = 3.2; // Tower centered slightly south of pier midpoint; fog house occupies north prow deck.
const FOCAL_PLANE_Y = 17.3; // ~55 ft focal height above Lake Erie summer water.

// CCW pointed-prow hexagonal pier outline in local (x = east, z = south); sharp prow faces -z (NNW upstream).
const PIER_BASE_RING: readonly [number, number][] = [
  [0.0, -14.2],   // 0: upstream icebreaker prow
  [-6.8, -7.2],   // 1: port bow shoulder
  [-6.8, 6.6],    // 2: port aft flank
  [-3.8, 13.2],   // 3: port stern
  [3.8, 13.2],    // 4: starboard stern
  [6.8, 6.6],     // 5: starboard aft flank
  [6.8, -7.2],    // 6: starboard bow shoulder
];

export function isDetroitRiverLightMarker(lat: number, lon: number): boolean {
  return Math.abs(lat - DETROIT_RIVER_LIGHT_POS.lat) < 0.00055 && Math.abs(lon - DETROIT_RIVER_LIGHT_POS.lon) < 0.00075;
}

function scaleRing(ring: readonly [number, number][], insetM: number): [number, number][] {
  // Compute signed radial inset around the pier centroid (0, 0.2) keeping prow sharp.
  return ring.map(([x, z]) => {
    const cz = 0.2;
    const dx = x;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    const scale = Math.max(0.2, (len - insetM) / len);
    return [dx * scale, cz + dz * scale];
  });
}

function addHexPierCap(buf: MeshBuf, ring: readonly [number, number][], y: number, upward: boolean): void {
  const p0: [number, number, number] = [ring[0]![0], y, ring[0]![1]];
  const p1: [number, number, number] = [ring[1]![0], y, ring[1]![1]];
  const p2: [number, number, number] = [ring[2]![0], y, ring[2]![1]];
  const p3: [number, number, number] = [ring[3]![0], y, ring[3]![1]];
  const p4: [number, number, number] = [ring[4]![0], y, ring[4]![1]];
  const p5: [number, number, number] = [ring[5]![0], y, ring[5]![1]];
  const p6: [number, number, number] = [ring[6]![0], y, ring[6]![1]];
  const midAft: [number, number, number] = [0.0, y, ring[2]![1]];

  const quads: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ][] = [
    [p0, p1, p2, midAft],
    [p0, midAft, p5, p6],
    [p2, p3, p4, p5],
  ];
  for (const [a, b, c, d] of quads) {
    if (upward) buf.addQuad(a, b, c, d);
    else buf.addQuad(a, d, c, b);
  }
}

function addHexPierSolid(
  buf: MeshBuf,
  botRing: readonly [number, number][],
  topRing: readonly [number, number][],
  y0: number,
  y1: number,
): void {
  const n = botRing.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const b0: [number, number, number] = [botRing[i]![0], y0, botRing[i]![1]];
    const b1: [number, number, number] = [botRing[j]![0], y0, botRing[j]![1]];
    const t1: [number, number, number] = [topRing[j]![0], y1, topRing[j]![1]];
    const t0: [number, number, number] = [topRing[i]![0], y1, topRing[i]![1]];
    buf.addQuad(b0, b1, t1, t0);
  }
  addHexPierCap(buf, topRing, y1, true);
  addHexPierCap(buf, botRing, y0, false);
}

/** Adds a thick sloped roof plate along Z spanning [xOuter..xRidge] rising from yEave to yRidge. */
function addGableRoofSlope(
  buf: MeshBuf,
  xEave: number,
  xRidge: number,
  yEave: number,
  yRidge: number,
  z0: number,
  z1: number,
  thick: number,
): void {
  const dx = xRidge - xEave;
  const dy = yRidge - yEave;
  const len = Math.hypot(dx, dy) || 1;
  // Normal pointing upward away from roof slope
  const ny = Math.abs(dx) / len;
  const nx = -Math.sign(dx) * (dy / len);
  const ox = nx * thick;
  const oy = ny * thick;

  const isLeft = xEave < xRidge;
  const b0: [number, number, number] = [xEave, yEave, z0];
  const b1: [number, number, number] = [xEave, yEave, z1];
  const b2: [number, number, number] = [xRidge, yRidge, z1];
  const b3: [number, number, number] = [xRidge, yRidge, z0];
  const t0: [number, number, number] = [b0[0] + ox, b0[1] + oy, z0];
  const t1: [number, number, number] = [b1[0] + ox, b1[1] + oy, z1];
  const t2: [number, number, number] = [b2[0] + ox, b2[1] + oy, z1];
  const t3: [number, number, number] = [b3[0] + ox, b3[1] + oy, z0];

  if (isLeft) {
    buf.addQuad(t0, t1, t2, t3);
    buf.addQuad(b0, b3, b2, b1);
    buf.addQuad(b0, b1, t1, t0);
    buf.addQuad(b2, b3, t3, t2);
    buf.addQuad(b1, b2, t2, t1);
    buf.addQuad(b3, b0, t0, t3);
  } else {
    buf.addQuad(t0, t3, t2, t1);
    buf.addQuad(b0, b1, b2, b3);
    buf.addQuad(b0, t0, t1, b1);
    buf.addQuad(b2, t2, t3, b3);
    buf.addQuad(b1, t1, t2, b2);
    buf.addQuad(b3, t3, t0, b0);
  }
}

/** Custom shader emitting authentic USCG Fl (2) W 6s double-flash white optic characteristic. */
export function createDetroitRiverBeaconMaterial(
  navClockUniform: { value: number } = { value: 0 },
  navLightFactorUniform: { value: number } = { value: 0 },
  halo = false,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uNavClockS: navClockUniform,
      uNavLightFactor: navLightFactorUniform,
    },
    transparent: halo,
    depthWrite: !halo,
    blending: halo ? THREE.AdditiveBlending : THREE.NormalBlending,
    vertexShader: /* glsl */ `
      uniform float uNavClockS;
      uniform float uNavLightFactor;
      varying float vPulse;
      varying float vDist;
      void main() {
        float t = mod(uNavClockS, 6.0);
        float f1 = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.38, 0.48, t));
        float f2 = smoothstep(1.20, 1.28, t) * (1.0 - smoothstep(1.62, 1.74, t));
        float flash = max(f1, f2);
        vPulse = flash;
        vec4 mvBase = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vDist = length(mvBase.xyz);
        ${
          halo
            ? `float expand = 1.0 + clamp(vDist * 0.0022, 0.0, 4.5) * (0.20 + 0.80 * flash);
               vec4 mv = modelViewMatrix * vec4(position * expand, 1.0);`
            : `vec4 mv = modelViewMatrix * vec4(position, 1.0);`
        }
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNavLightFactor;
      varying float vPulse;
      varying float vDist;
      void main() {
        vec3 warmWhite = vec3(1.0, 0.96, 0.84);
        float dayGain = 0.35 + 1.15 * uNavLightFactor;
        ${
          halo
            ? `float alpha = (0.04 + 0.72 * vPulse) * (0.30 + 0.70 * uNavLightFactor);
               vec3 col = warmWhite * (0.65 + 1.55 * vPulse) * dayGain;
               gl_FragColor = vec4(col, alpha);`
            : `vec3 col = warmWhite * (0.42 + 2.20 * vPulse) * dayGain;
               gl_FragColor = vec4(col, 1.0);`
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function buildDetroitRiverLight(
  geo: Geo,
  navClockUniform: { value: number } = { value: 0 },
  navLightFactorUniform: { value: number } = { value: 0 },
): THREE.Group {
  const [east, north] = geo.toLocal(DETROIT_RIVER_LIGHT_POS);
  const group = new THREE.Group();
  group.name = 'detroit-river-light';
  group.position.set(east, 0, -north);
  // Rotate so the pointed upstream icebreaker prow aims cleanly NNW (~352°) into Detroit River ice floes.
  group.rotation.y = (8 * Math.PI) / 180;

  const timberCrib = new MeshBuf();
  const granitePier = new MeshBuf();
  const concreteDeck = new MeshBuf();
  const whiteIron = new MeshBuf();
  const blackIron = new MeshBuf();
  const rustedHardware = new MeshBuf();
  const lanternGlass = new MeshBuf();
  const solarPanel = new MeshBuf();

  // ── 1. Submerged hexagonal 12-inch timber foundation crib + east landing fenders ──
  const cribBot = scaleRing(PIER_BASE_RING, -0.55);
  const cribTop = scaleRing(PIER_BASE_RING, -0.35);
  addHexPierSolid(timberCrib, cribBot, cribTop, -8.0, 0.35);
  for (let z = 1.6; z <= 6.0; z += 1.1) {
    timberCrib.addAxisBox(6.62, 7.02, -0.5, 3.9, z - 0.16, z + 0.16);
  }

  // ── 2. Pointed hexagonal battered cut-granite icebreaker pier (27.4 m N-S x 13.6 m E-W) ──
  const pierTop = scaleRing(PIER_BASE_RING, 0.35);
  addHexPierSolid(granitePier, PIER_BASE_RING, pierTop, -0.2, 3.85);
  // Circular granite tower plinth ring & fog-signal foundation curb
  granitePier.addCylinder(0, TOWER_Z, 3.95, 4.55, 3.60, 3.42, 20);
  granitePier.addAxisBox(-3.55, 3.55, 3.92, 4.18, -10.0, -1.0);

  // ── 3. Cantilevered concrete coping collar, recessed deck, steps & threshold ──
  const copingOuter = scaleRing(pierTop, -0.26);
  const copingInner = scaleRing(pierTop, 0.40);
  addHexPierSolid(concreteDeck, copingOuter, copingOuter, 3.72, 4.08);
  addHexPierCap(concreteDeck, copingInner, 3.95, true);
  // East boat-landing concrete steps recessed beside fenders & tower entry threshold pad
  concreteDeck.addAxisBox(5.85, 6.75, 2.2, 3.96, 2.4, 5.2);
  concreteDeck.addAxisBox(6.15, 6.95, 1.3, 2.2, 2.7, 4.9);
  concreteDeck.addAxisBox(-1.15, 1.15, 3.92, 4.22, TOWER_Z - 4.25, TOWER_Z - 3.15);

  // ── 4. White lower cast-iron sparkplug tower drum + bolted horizontal flange collars ──
  whiteIron.addCylinder(0, TOWER_Z, 4.55, 9.65, 3.35, 3.04, 20);
  for (const fy of [6.15, 7.75, 9.35] as const) {
    const t = (fy - 4.55) / (9.65 - 4.55);
    const r = 3.35 + (3.04 - 3.35) * t;
    whiteIron.addCylinder(0, TOWER_Z, fy - 0.06, fy + 0.06, r + 0.07, r + 0.07, 20);
  }

  // Historic 1885 iron-clad rectangular fog signal house on north deck (6.7 x 8.6 m)
  whiteIron.addAxisBox(-3.35, 3.35, 4.10, 7.45, -9.8, -1.2);
  // North & south gable end walls (CCW outward: north faces -Z, south faces +Z)
  whiteIron.addQuad([3.35, 7.45, -9.8], [-3.35, 7.45, -9.8], [-0.08, 9.55, -9.8], [0.08, 9.55, -9.8]);
  whiteIron.addQuad([-3.35, 7.45, -1.2], [3.35, 7.45, -1.2], [0.08, 9.55, -1.2], [-0.08, 9.55, -1.2]);

  // ── 5. Black upper cast-iron drum, gallery deck, corbels, watchroom, lantern & fog roof ──
  blackIron.addCylinder(0, TOWER_Z, 9.65, 14.35, 3.04, 2.75, 20);
  for (const fy of [11.25, 12.85] as const) {
    const t = (fy - 9.65) / (14.35 - 9.65);
    const r = 3.04 + (2.75 - 3.04) * t;
    blackIron.addCylinder(0, TOWER_Z, fy - 0.06, fy + 0.06, r + 0.07, r + 0.07, 20);
  }

  // Cantilevered circular gallery floor + 16 radial cast-iron corbel brackets + handrail
  blackIron.addCylinder(0, TOWER_Z, 14.20, 14.68, 3.45, 3.45, 20);
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI * 2) / 16;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    blackIron.addStrut(
      ca * 2.72, 13.45, TOWER_Z + sa * 2.72,
      ca * 3.38, 14.25, TOWER_Z + sa * 3.38,
      0.08, 0.12,
    );
    blackIron.addStrut(
      ca * 3.36, 14.65, TOWER_Z + sa * 3.36,
      ca * 3.36, 15.78, TOWER_Z + sa * 3.36,
      0.045, 0.045,
    );
    const aNext = ((i + 1) * Math.PI * 2) / 16;
    const cn = Math.cos(aNext);
    const sn = Math.sin(aNext);
    for (const ry of [15.25, 15.75] as const) {
      blackIron.addStrut(
        ca * 3.36, ry, TOWER_Z + sa * 3.36,
        cn * 3.36, ry, TOWER_Z + sn * 3.36,
        0.04, 0.04,
      );
    }
  }

  // Watchroom, upper lantern catwalk, decagonal parapet, astragal mullions, conical roof, vent ball & lightning rod
  blackIron.addCylinder(0, TOWER_Z, 14.68, 15.85, 2.05, 2.05, 16);
  blackIron.addCylinder(0, TOWER_Z, 15.80, 16.05, 2.55, 2.55, 16);
  blackIron.addCylinder(0, TOWER_Z, 16.05, 16.60, 1.66, 1.66, 10);
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI * 2) / 10;
    const mx = Math.cos(a) * 1.64;
    const mz = TOWER_Z + Math.sin(a) * 1.64;
    blackIron.addStrut(mx, 16.58, mz, mx, 17.92, mz, 0.045, 0.045);
  }
  blackIron.addCylinder(0, TOWER_Z, 17.90, 18.08, 1.88, 1.88, 12);
  blackIron.addCylinder(0, TOWER_Z, 18.08, 18.98, 1.82, 0.25, 12);
  blackIron.addCylinder(0, TOWER_Z, 18.98, 19.38, 0.28, 0.28, 10);
  blackIron.addCylinder(0, TOWER_Z, 19.38, 20.15, 0.05, 0.015, 6);

  // Heavy arched iron entry door + rain hood on north face of tower facing fog house
  blackIron.addAxisBox(-0.68, 0.68, 4.55, 6.72, TOWER_Z - 3.48, TOWER_Z - 3.12);
  blackIron.addAxisBox(-0.82, 0.82, 6.70, 6.86, TOWER_Z - 3.72, TOWER_Z - 3.15);

  // Recessed cast-iron porthole / window frames & glazing across stories 1..4
  const storyHeights: readonly [number, number][] = [
    [6.95, 3.18],
    [8.60, 3.09],
    [11.05, 2.94],
    [13.30, 2.81],
  ];
  for (let s = 0; s < storyHeights.length; s++) {
    const [sy, sr] = storyHeights[s]!;
    const angOffset = s % 2 === 0 ? 0 : Math.PI / 4;
    for (let i = 0; i < 4; i++) {
      const a = angOffset + (i * Math.PI) / 2;
      if (s === 0 && Math.abs(Math.sin(a) + 1) < 0.2) continue; // skip tower north door side
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      const tx = -uz;
      const tz = ux;
      const cx = ux * (sr + 0.03);
      const cz = TOWER_Z + uz * (sr + 0.03);
      blackIron.addStrut(cx - tx * 0.44, sy - 0.50, cz - tz * 0.44, cx + tx * 0.44, sy - 0.50, cz + tz * 0.44, 0.09, 0.09);
      blackIron.addStrut(cx - tx * 0.46, sy + 0.52, cz - tz * 0.46, cx + tx * 0.46, sy + 0.52, cz + tz * 0.46, 0.10, 0.11);
      blackIron.addStrut(cx - tx * 0.40, sy - 0.46, cz - tz * 0.40, cx - tx * 0.40, sy + 0.48, cz - tz * 0.40, 0.06, 0.06);
      blackIron.addStrut(cx + tx * 0.40, sy - 0.46, cz + tz * 0.40, cx + tx * 0.40, sy + 0.48, cz + tz * 0.40, 0.06, 0.06);
      lanternGlass.addStrut(cx - tx * 0.34, sy, cz - tz * 0.34, cx + tx * 0.34, sy, cz + tz * 0.34, 0.04, 0.42);
    }
  }

  // Fog signal dark gable roof (0.35 m eaves overhang), boiler chimney, and shuttered frames
  addGableRoofSlope(blackIron, -3.70, 0.0, 7.30, 9.62, -10.15, -0.85, 0.16);
  addGableRoofSlope(blackIron, 3.70, 0.0, 7.30, 9.62, -10.15, -0.85, 0.16);
  blackIron.addCylinder(-1.6, -4.4, 8.2, 11.3, 0.32, 0.28, 8);
  blackIron.addCylinder(-1.6, -4.4, 11.2, 11.45, 0.42, 0.42, 8);
  // Shuttered fog-house windows & south entry door
  for (const sx of [-3.38, 3.38] as const) {
    for (const wz of [-7.8, -5.5, -3.2] as const) {
      blackIron.addAxisBox(sx - 0.08, sx + 0.08, 5.15, 6.45, wz - 0.55, wz + 0.55);
    }
  }
  blackIron.addAxisBox(-0.62, 0.62, 4.10, 6.40, -1.28, -1.06);

  // ── 6. Heavily rusted deck hardware: perimeter railings, bollards, ladder, boat davits & fog horns ──
  const railRing = scaleRing(pierTop, 0.12);
  for (let i = 0; i < railRing.length; i++) {
    const j = (i + 1) % railRing.length;
    const [x0, z0] = railRing[i]!;
    const [x1, z1] = railRing[j]!;
    const isEastFlank = i === 4;
    const segLen = Math.hypot(x1 - x0, z1 - z0);
    const posts = Math.max(2, Math.round(segLen / 2.2));
    for (let k = 0; k < posts; k++) {
      const t0 = k / posts;
      const t1 = (k + 1) / posts;
      const px = x0 + (x1 - x0) * t0;
      const pz = z0 + (z1 - z0) * t0;
      const qx = x0 + (x1 - x0) * t1;
      const qz = z0 + (z1 - z0) * t1;
      // Leave east boat-landing opening clear (z between 1.8 and 5.6)
      if (isEastFlank && 0.5 * (pz + qz) > 1.8 && 0.5 * (pz + qz) < 5.6) continue;
      rustedHardware.addCylinder(px, pz, 4.04, 5.14, 0.05, 0.05, 5);
      for (const ry of [4.62, 5.10] as const) {
        rustedHardware.addStrut(px, ry, pz, qx, ry, qz, 0.038, 0.038);
      }
    }
  }

  // 4 cast-iron mooring bollards
  for (const [bx, bz] of [[-5.7, -5.8], [5.7, -5.8], [-5.5, 5.8], [5.8, 0.4]] as const) {
    rustedHardware.addCylinder(bx, bz, 3.95, 4.58, 0.24, 0.22, 8);
    rustedHardware.addCylinder(bx, bz, 4.58, 4.72, 0.30, 0.30, 8);
  }

  // East-side vertical boarding ladder at landing
  for (const lz of [3.4, 4.2] as const) {
    rustedHardware.addStrut(6.88, -0.2, lz, 6.88, 4.20, lz, 0.04, 0.04);
  }
  for (let ly = 0.2; ly <= 4.0; ly += 0.45) {
    rustedHardware.addStrut(6.88, ly, 3.4, 6.88, ly, 4.2, 0.025, 0.025);
  }

  // Twin curved boat davits overhanging east landing
  for (const dz of [2.2, 5.4] as const) {
    rustedHardware.addCylinder(6.1, dz, 3.95, 6.35, 0.14, 0.11, 6);
    rustedHardware.addStrut(6.1, 6.30, dz, 7.25, 7.20, dz, 0.10, 0.08);
    rustedHardware.addStrut(7.25, 7.20, dz, 8.20, 7.10, dz, 0.08, 0.06);
    // Hanging hoist cable stub
    rustedHardware.addStrut(8.15, 7.05, dz, 8.15, 5.20, dz, 0.025, 0.025);
  }

  // Twin fog-horn trumpet resonators facing north on the fog signal gable
  for (const hx of [-0.95, 0.95] as const) {
    rustedHardware.addStrut(hx, 8.25, -9.8, hx, 8.32, -10.85, 0.14, 0.14, 0.34, 0.34);
  }

  // ── 7. Lantern storm panes & modern USCG south-facing solar array ──
  lanternGlass.addCylinder(0, TOWER_Z, 16.60, 17.90, 1.60, 1.60, 10);
  // Tilted solar panel mounted on south gallery rail
  solarPanel.addStrut(-1.15, 14.95, TOWER_Z + 3.45, 1.15, 14.95, TOWER_Z + 3.45, 0.55, 0.05);
  rustedHardware.addStrut(-0.85, 14.65, TOWER_Z + 3.36, -0.85, 15.05, TOWER_Z + 3.45, 0.04, 0.04);
  rustedHardware.addStrut(0.85, 14.65, TOWER_Z + 3.36, 0.85, 15.05, TOWER_Z + 3.45, 0.04, 0.04);

  // ── Assemble merged static meshes (8 draw calls) ──
  addPart(group, timberCrib, createMarineTimberMaterial({ color: '#4d3e30', roughness: 0.92, waterlineY: 0 }));
  addPart(group, granitePier, createWeatheredGraniteCribMaterial({ color: '#8f887d', roughness: 0.88, waterlineY: 0 }));
  addPart(
    group,
    concreteDeck,
    createWeatheredConcreteMaterial({ color: '#8a8984', variant: 'marine', roughness: 0.90, waterlineY: 0, weathering: 1.0 }),
  );
  addPart(
    group,
    whiteIron,
    createWeatheredLighthouseIronMaterial({
      color: '#e2dcd0',
      roughness: 0.74,
      metalness: 0.20,
      rustAmount: 0.88,
      chipAmount: 0.72,
      primerColor: '#8d482a',
      seamPitchY: 1.6,
      waterlineY: 0,
    }),
  );
  addPart(
    group,
    blackIron,
    createWeatheredLighthouseIronMaterial({
      color: '#22262b',
      roughness: 0.66,
      metalness: 0.34,
      rustAmount: 0.72,
      chipAmount: 0.60,
      primerColor: '#7a3d24',
      seamPitchY: 1.6,
      waterlineY: -999,
    }),
  );
  addPart(
    group,
    rustedHardware,
    createWeatheredBridgeSteelMaterial({
      color: '#45342a',
      roughness: 0.78,
      metalness: 0.32,
      rustAmount: 0.92,
      chipAmount: 0.85,
      waterlineY: 0,
    }),
  );
  addPart(
    group,
    lanternGlass,
    new THREE.MeshStandardMaterial({
      color: '#b9dce3',
      transparent: true,
      opacity: 0.42,
      roughness: 0.16,
      metalness: 0.25,
      depthWrite: false,
    }),
  );
  addPart(
    group,
    solarPanel,
    new THREE.MeshStandardMaterial({
      color: '#1b2d47',
      roughness: 0.24,
      metalness: 0.55,
    }),
  );

  // ── 8. Authentic USCG Fl (2) W 6s double-flash white beacon core + distance-expanded halo (2 draw calls) ──
  const beaconCore = new THREE.Mesh(
    new THREE.CylinderGeometry(0.65, 0.65, 0.90, 12),
    createDetroitRiverBeaconMaterial(navClockUniform, navLightFactorUniform, false),
  );
  beaconCore.name = 'detroit-river-light-beacon';
  beaconCore.position.set(0, FOCAL_PLANE_Y, TOWER_Z);
  group.add(beaconCore);

  const beaconHalo = new THREE.Mesh(
    new THREE.SphereGeometry(1.15, 12, 10),
    createDetroitRiverBeaconMaterial(navClockUniform, navLightFactorUniform, true),
  );
  beaconHalo.name = 'detroit-river-light-halo';
  beaconHalo.position.set(0, FOCAL_PLANE_Y, TOWER_Z);
  beaconHalo.frustumCulled = false;
  group.add(beaconHalo);

  return group;
}
