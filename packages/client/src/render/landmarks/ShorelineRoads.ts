// Streams and renders merged vertex-colored shoreline roads extracted from Overture Maps.

import * as THREE from 'three';
import type { Geo, LakeId } from '@shipsim/sim-core/sim/world/Geo';
import type { TerrainDraper } from '../terrain/TerrainDraper';
import { isInBelleIsleRoadMask } from './BelleIsleVisuals';
import { isInChicagoMainStemRoadMask } from './ChicagoRiverVisuals';
import { isInDetroitRiverfrontRoadMask } from './DetroitRiverfrontVisuals';
import { ShorelineChunkStreamer } from './ShorelineChunkStreamer';

export const ROAD_CHUNK_MAGIC = 0x53524f44; // "SROD"
/** Tier-byte flag: run carries a baked 3D bridge/viaduct deck height and must not be terrain-draped. */
export const ROAD_FLAG_ELEVATED_DECK = 0x20;
const ROAD_TIER_MASK = 0x1f;
const DECK_FASCIA_DEPTH_M = 1.0;
const DECK_FASCIA_COLOR = new THREE.Color('#8a8780');
const DECK_SOFFIT_COLOR = new THREE.Color('#4a4946');

interface RoadChunkMeta {
  key: string;
  lat: number;
  lon: number;
  count: number;
  bytes: number;
}

export interface RoadManifest {
  lake: string;
  version: number;
  source: string;
  chunkLatDeg: number;
  chunkLonDeg: number;
  minLat: number;
  minLon: number;
  totalRoads: number;
  chunks: RoadChunkMeta[];
}

interface ParsedRoad {
  tier: number;
  verts: [number, number, number][];
}

export interface ParsedRoadChunk {
  count: number;
  centerLat: number;
  centerLon: number;
  roads: ParsedRoad[];
}

interface RoadTierStyle {
  halfW: number;
  yLift: number;
  r: number;
  g: number;
  b: number;
  stripe: { r: number; g: number; b: number; halfW: number } | null;
}

const ROAD_TIER_SPECS: readonly {
  halfW: number;
  yLift: number;
  colorHex: string;
  stripeHex: string | null;
  halfStripe: number;
}[] = [
  { halfW: 7.0, yLift: 0.26, colorHex: '#363b42', stripeHex: '#c8aa4e', halfStripe: 0.28 },
  { halfW: 5.5, yLift: 0.22, colorHex: '#3e444b', stripeHex: '#c2a44c', halfStripe: 0.22 },
  { halfW: 4.5, yLift: 0.19, colorHex: '#464c54', stripeHex: null, halfStripe: 0 },
  { halfW: 3.75, yLift: 0.16, colorHex: '#50565e', stripeHex: null, halfStripe: 0 },
  { halfW: 2.8, yLift: 0.13, colorHex: '#60656d', stripeHex: null, halfStripe: 0 },
];

const ROAD_STYLES: readonly RoadTierStyle[] = ROAD_TIER_SPECS.map((spec) => {
  const c = new THREE.Color(spec.colorHex);
  const s = spec.stripeHex ? new THREE.Color(spec.stripeHex) : null;
  return {
    halfW: spec.halfW,
    yLift: spec.yLift,
    r: c.r,
    g: c.g,
    b: c.b,
    stripe: s ? { r: s.r, g: s.g, b: s.b, halfW: spec.halfStripe } : null,
  };
});

export function parseRoadChunk(buf: ArrayBuffer): ParsedRoadChunk {
  if (buf.byteLength < 16) {
    throw new Error(`Invalid road chunk size: ${buf.byteLength}`);
  }
  const view = new DataView(buf);
  const magic = view.getUint32(0, true);
  if (magic !== ROAD_CHUNK_MAGIC) {
    throw new Error(`Invalid road chunk magic: 0x${magic.toString(16)}`);
  }
  const count = view.getUint32(4, true);
  const centerLat = view.getFloat32(8, true);
  const centerLon = view.getFloat32(12, true);

  const roads: ParsedRoad[] = [];
  let offset = 16;
  for (let i = 0; i < count; i++) {
    if (offset + 2 > buf.byteLength) break;
    const tier = view.getUint8(offset);
    const numVerts = view.getUint8(offset + 1);
    offset += 2;

    const verts: [number, number, number][] = [];
    for (let v = 0; v < numVerts; v++) {
      if (offset + 6 > buf.byteLength) break;
      const e = view.getInt16(offset, true) * 0.1;
      const n = view.getInt16(offset + 2, true) * 0.1;
      const y = view.getInt16(offset + 4, true) * 0.1;
      verts.push([e, n, y]);
      offset += 6;
    }
    if (verts.length >= 2) {
      roads.push({ tier, verts });
    }
  }

  return { count, centerLat, centerLon, roads };
}

function computeMiterPerps(verts: readonly [number, number, number][]): [number, number][] {
  const segPerps: [number, number][] = [];
  for (let i = 0; i < verts.length - 1; i++) {
    const [e0, n0] = verts[i]!;
    const [e1, n1] = verts[i + 1]!;
    const de = e1 - e0;
    const dn = n1 - n0;
    const len = Math.hypot(de, dn);
    if (len < 1e-4) {
      segPerps.push(segPerps.length > 0 ? segPerps[segPerps.length - 1]! : [1, 0]);
    } else {
      segPerps.push([dn / len, -de / len]);
    }
  }

  const out: [number, number][] = [];
  for (let i = 0; i < verts.length; i++) {
    if (i === 0) {
      out.push(segPerps[0]!);
    } else if (i === verts.length - 1) {
      out.push(segPerps[segPerps.length - 1]!);
    } else {
      const [ae, an] = segPerps[i - 1]!;
      const [be, bn] = segPerps[i]!;
      const sx = ae + be;
      const sn = an + bn;
      const sLen = Math.hypot(sx, sn);
      if (sLen < 1e-4) {
        out.push([be, bn]);
      } else {
        const ux = sx / sLen;
        const un = sn / sLen;
        const dot = ux * be + un * bn;
        const miter = dot > 0.2 ? Math.min(1.4, 1 / dot) : 1.0;
        out.push([ux * miter, un * miter]);
      }
    }
  }
  return out;
}

function appendRibbon(
  verts: readonly [number, number, number][],
  perps: readonly [number, number][],
  halfW: number,
  yOffset: number,
  r: number,
  g: number,
  b: number,
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
): void {
  const base = pos.length / 3;
  for (let i = 0; i < verts.length; i++) {
    const [e, n, baseY] = verts[i]!;
    const [rx, rn] = perps[i]!;
    const y = baseY + yOffset;
    pos.push(
      e - rx * halfW, y, -(n - rn * halfW),
      e + rx * halfW, y, -(n + rn * halfW),
    );
    norm.push(0, 1, 0, 0, 1, 0);
    col.push(r, g, b, r, g, b);
  }
  for (let i = 0; i < verts.length - 1; i++) {
    const b0 = base + i * 2;
    const b1 = base + (i + 1) * 2;
    idx.push(b0, b0 + 1, b1 + 1, b0, b1 + 1, b1);
  }
}

function appendDrapedRibbon(
  verts: readonly [number, number, number][],
  perps: readonly [number, number][],
  halfW: number,
  yOffset: number,
  r: number,
  g: number,
  b: number,
  chunkEast: number,
  chunkNorth: number,
  draper: TerrainDraper,
  pos: number[],
  col: number[],
  idx: number[],
): void {
  const emitTri = (
    ae: number,
    ay: number,
    an: number,
    be: number,
    by: number,
    bn: number,
    ce: number,
    cy: number,
    cn: number,
  ): void => {
    const vBase = pos.length / 3;
    pos.push(ae, ay, -an, be, by, -bn, ce, cy, -cn);
    col.push(r, g, b, r, g, b, r, g, b);
    idx.push(vBase, vBase + 1, vBase + 2);
  };

  for (let i = 0; i < verts.length - 1; i++) {
    const [e0, n0, y0] = verts[i]!;
    const [e1, n1, y1] = verts[i + 1]!;
    const [rx0, rn0] = perps[i]!;
    const [rx1, rn1] = perps[i + 1]!;

    const l0e = chunkEast + e0 - rx0 * halfW;
    const l0n = chunkNorth + n0 - rn0 * halfW;
    const r0e = chunkEast + e0 + rx0 * halfW;
    const r0n = chunkNorth + n0 + rn0 * halfW;
    const l1e = chunkEast + e1 - rx1 * halfW;
    const l1n = chunkNorth + n1 - rn1 * halfW;
    const r1e = chunkEast + e1 + rx1 * halfW;
    const r1n = chunkNorth + n1 + rn1 * halfW;

    draper.drapeTriangle(l0e, l0n, y0, r0e, r0n, y0, r1e, r1n, y1, yOffset, chunkEast, chunkNorth, emitTri);
    draper.drapeTriangle(l0e, l0n, y0, r1e, r1n, y1, l1e, l1n, y1, yOffset, chunkEast, chunkNorth, emitTri);
  }
}

function appendDeckStructure(
  verts: readonly [number, number, number][],
  perps: readonly [number, number][],
  halfW: number,
  topY: number,
  pos: number[],
  norm: number[],
  col: number[],
  idx: number[],
): void {
  const depth = DECK_FASCIA_DEPTH_M;
  // Vertical concrete fascia skirts on both deck edges (outward-facing).
  for (const side of [-1, 1] as const) {
    const base = pos.length / 3;
    for (let i = 0; i < verts.length; i++) {
      const [e, n, baseY] = verts[i]!;
      const [rx, rn] = perps[i]!;
      const ex = e + side * rx * halfW;
      const nx = n + side * rn * halfW;
      const y = baseY + topY;
      pos.push(ex, y, -nx, ex, y - depth, -nx);
      norm.push(side * rx, 0, -side * rn, side * rx, 0, -side * rn);
      col.push(
        DECK_FASCIA_COLOR.r, DECK_FASCIA_COLOR.g, DECK_FASCIA_COLOR.b,
        DECK_FASCIA_COLOR.r, DECK_FASCIA_COLOR.g, DECK_FASCIA_COLOR.b,
      );
    }
    for (let i = 0; i < verts.length - 1; i++) {
      const t0 = base + i * 2;
      const t1 = base + (i + 1) * 2;
      if (side > 0) idx.push(t0, t0 + 1, t1 + 1, t0, t1 + 1, t1);
      else idx.push(t0, t1, t1 + 1, t0, t1 + 1, t0 + 1);
    }
  }
  // Downward-facing soffit so the deck reads solid from a pilothouse passing underneath.
  const base = pos.length / 3;
  for (let i = 0; i < verts.length; i++) {
    const [e, n, baseY] = verts[i]!;
    const [rx, rn] = perps[i]!;
    const y = baseY + topY - depth;
    pos.push(e - rx * halfW, y, -(n - rn * halfW), e + rx * halfW, y, -(n + rn * halfW));
    norm.push(0, -1, 0, 0, -1, 0);
    col.push(
      DECK_SOFFIT_COLOR.r, DECK_SOFFIT_COLOR.g, DECK_SOFFIT_COLOR.b,
      DECK_SOFFIT_COLOR.r, DECK_SOFFIT_COLOR.g, DECK_SOFFIT_COLOR.b,
    );
  }
  for (let i = 0; i < verts.length - 1; i++) {
    const b0 = base + i * 2;
    const b1 = base + (i + 1) * 2;
    idx.push(b0, b1 + 1, b0 + 1, b0, b1, b1 + 1);
  }
}

export function buildRoadChunkMesh(
  chunk: ParsedRoadChunk,
  geo: Geo,
  material: THREE.Material,
  draper?: TerrainDraper | null,
  excludeSegment?: (lat: number, lon: number, elevated: boolean) => boolean,
): THREE.Mesh | null {
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const [chunkEast, chunkNorth] = geo.toLocal({ lat: chunk.centerLat, lon: chunk.centerLon });

  const emitRoadVerts = (
    verts: readonly [number, number, number][],
    style: RoadTierStyle,
    elevated: boolean,
  ): void => {
    if (verts.length < 2) return;
    const perps = computeMiterPerps(verts);

    if (draper && !elevated) {
      appendDrapedRibbon(
        verts,
        perps,
        style.halfW,
        style.yLift,
        style.r,
        style.g,
        style.b,
        chunkEast,
        chunkNorth,
        draper,
        pos,
        col,
        idx,
      );
      if (style.stripe) {
        appendDrapedRibbon(
          verts,
          perps,
          style.stripe.halfW,
          style.yLift + 0.03,
          style.stripe.r,
          style.stripe.g,
          style.stripe.b,
          chunkEast,
          chunkNorth,
          draper,
          pos,
          col,
          idx,
        );
      }
      return;
    }

    appendRibbon(verts, perps, style.halfW, style.yLift, style.r, style.g, style.b, pos, norm, col, idx);
    if (style.stripe) {
      appendRibbon(
        verts,
        perps,
        style.stripe.halfW,
        style.yLift + 0.03,
        style.stripe.r,
        style.stripe.g,
        style.stripe.b,
        pos,
        norm,
        col,
        idx,
      );
    }
    if (elevated) {
      appendDeckStructure(verts, perps, style.halfW + 0.4, style.yLift, pos, norm, col, idx);
    }
  };

  for (const road of chunk.roads) {
    if (road.verts.length < 2) continue;
    const style = ROAD_STYLES[road.tier & ROAD_TIER_MASK] ?? ROAD_STYLES[ROAD_STYLES.length - 1]!;
    const elevated = (road.tier & ROAD_FLAG_ELEVATED_DECK) !== 0;

    if (!excludeSegment) {
      emitRoadVerts(road.verts, style, elevated);
      continue;
    }

    if (elevated) {
      let skip = false;
      for (const [ve, vn] of road.verts) {
        const ll = geo.toLatLon(chunkEast + ve, chunkNorth + vn);
        if (excludeSegment(ll.lat, ll.lon, true)) {
          skip = true;
          break;
        }
      }
      if (!skip) emitRoadVerts(road.verts, style, true);
      continue;
    }

    // Split ground roads into maximal contiguous runs outside the excluded corridor.
    let run: [number, number, number][] = [];
    for (let i = 0; i < road.verts.length - 1; i++) {
      const a = road.verts[i]!;
      const b = road.verts[i + 1]!;
      const midLL = geo.toLatLon(chunkEast + 0.5 * (a[0] + b[0]), chunkNorth + 0.5 * (a[1] + b[1]));
      if (excludeSegment(midLL.lat, midLL.lon, false)) {
        if (run.length >= 2) emitRoadVerts(run, style, false);
        run = [];
      } else {
        if (run.length === 0) run.push(a);
        run.push(b);
      }
    }
    if (run.length >= 2) emitRoadVerts(run, style, false);
  }

  if (pos.length === 0 || idx.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geom.setIndex(idx);
  if (draper || norm.length !== pos.length) {
    geom.computeVertexNormals();
  } else {
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  }
  geom.computeBoundingSphere();

  const mesh = new THREE.Mesh(geom, material);
  mesh.position.set(chunkEast, 0, -chunkNorth);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export class ShorelineRoadStreamer extends ShorelineChunkStreamer<ParsedRoadChunk> {
  private activeLake: LakeId | null = null;

  constructor() {
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    super({
      groupName: 'shoreline-roads',
      filePrefix: 'r',
      meshPrefix: 'roads',
      loadRadiusM: 9_000,
      unloadRadiusM: 12_000,
      retainParsed: true,
      materials: [material],
      parseChunk: parseRoadChunk,
      buildObject: (parsed, geo, draper) =>
        buildRoadChunkMesh(
          parsed,
          geo,
          material,
          draper,
          this.activeLake === 'michigan'
            ? isInChicagoMainStemRoadMask
            : this.activeLake === 'stclair'
              ? (lat, lon, elevated) =>
                  isInBelleIsleRoadMask(lat, lon, elevated) ||
                  isInDetroitRiverfrontRoadMask(lat, lon, elevated)
              : undefined,
        ),
    });
  }

  override setLake(lake: LakeId, geo: Geo, baseUrl: string | null): void {
    this.activeLake = lake;
    super.setLake(lake, geo, baseUrl);
  }
}
