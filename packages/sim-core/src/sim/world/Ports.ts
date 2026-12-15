// Port / spawn-point and channel definitions loaded from public/data/ports/ports.json.

import type { LakeId, LatLon } from './Geo';

export interface PortSpawn {
  id: string;
  name: string;
  lake: LakeId;
  lat: number;
  lon: number;
  headingDeg: number;
  notes?: string;
}

export interface ChannelDef {
  id: string;
  lake: LakeId;
  width: number;
  waypoints: LatLon[];
}

export type CommodityId = 'taconite' | 'coal' | 'grain' | 'limestone' | 'salt';
export type BerthFacilityKind = 'ore_dock' | 'shiploader' | 'grain_elevator' | 'bulk_quay' | 'approach_wall';

export interface PortBerthSpec {
  /** Stable globally unique slug; index in berths[] is its u8 wire berthIdx. */
  id: string;
  portName: string;
  berthName: string;
  lake: LakeId;
  /** Center of the quay fender face in WGS84. */
  lat: number;
  lon: number;
  /** True heading (deg, 0..360) looking forward ALONG the quay face (+s axis). */
  headingDeg: number;
  /** Which side of +s faces navigable water (+1 = starboard of +s, -1 = port of +s). */
  waterNormalSide: 1 | -1;
  /** Usable straight quay fender length (m) and lateral mooring capture apron width (m). */
  lengthM: number;
  boxWidthM: number;
  /** Guaranteed dredged slip depth below LWD (m) inside [0, boxWidthM + 22 m] off quay face. */
  dredgedDepthM: number;
  /** Local pool surface elevation above lake datum (m); e.g. +6.40 for Soo West Pier, 0 elsewhere. */
  surfaceYM?: number;
  /** Coping / bollard deck height above local pool datum (m, default 2.60). */
  deckHeightM?: number;
  /** Max vessel LOA (m) permitted. */
  maxLoaM: number;
  /** True if vessel may moor either bow-in (+s) or stern-in (-s). */
  bidirectional: boolean;
  facility: BerthFacilityKind;
  loads: CommodityId[];
  unloads: CommodityId[];
  /** Nominal sim-time cargo transfer rate (metric tons / sim-second at 1x). */
  transferRateTps: number;
  /** Distance (m) at which DockingHud auto-reveals (default 900). */
  hudRevealDistM?: number;
  /** Set true on Soo approach piers where SooLocksSpec already provides fender colliders. */
  omitQuayWallCollider?: boolean;
}

export interface PortsFile {
  spawns: PortSpawn[];
  channels?: ChannelDef[];
  berths?: PortBerthSpec[];
}

export const DEFAULT_BERTHS: readonly PortBerthSpec[] = [
  {
    id: 'duluth-cn-ore-dock',
    portName: 'Duluth-Superior',
    berthName: 'CN Ore Dock #6',
    lake: 'superior',
    lat: 46.7505,
    lon: -92.133,
    headingDeg: 142,
    waterNormalSide: 1,
    lengthM: 340,
    boxWidthM: 10,
    dredgedDepthM: 9.1,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'ore_dock',
    loads: ['taconite'],
    unloads: [],
    transferRateTps: 1000,
  },
  {
    id: 'duluth-chs-grain',
    portName: 'Duluth-Superior',
    berthName: 'CHS Superior Grain Slip',
    lake: 'superior',
    lat: 46.7435,
    lon: -92.094,
    headingDeg: 180,
    waterNormalSide: -1,
    lengthM: 265,
    boxWidthM: 9,
    dredgedDepthM: 8.8,
    maxLoaM: 245,
    bidirectional: true,
    facility: 'grain_elevator',
    loads: ['grain', 'coal'],
    unloads: ['limestone', 'salt'],
    transferRateTps: 650,
  },
  {
    id: 'two-harbors-ore-2',
    portName: 'Two Harbors',
    berthName: 'CN Ore Dock #2',
    lake: 'superior',
    lat: 47.0138,
    lon: -91.6695,
    headingDeg: 154,
    waterNormalSide: 1,
    lengthM: 350,
    boxWidthM: 10,
    dredgedDepthM: 9.8,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'ore_dock',
    loads: ['taconite'],
    unloads: [],
    transferRateTps: 1100,
  },
  {
    id: 'marquette-presque-isle',
    portName: 'Marquette',
    berthName: 'LS&I Presque Isle Ore Dock',
    lake: 'superior',
    lat: 46.5786,
    lon: -87.3822,
    headingDeg: 146,
    waterNormalSide: 1,
    lengthM: 345,
    boxWidthM: 10,
    dredgedDepthM: 9.8,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'ore_dock',
    loads: ['taconite'],
    unloads: ['coal', 'limestone'],
    transferRateTps: 1050,
  },
  {
    id: 'soo-west-pier',
    portName: 'Sault Ste. Marie',
    berthName: 'Soo Locks West Center Pier',
    lake: 'soo',
    lat: 46.50284,
    lon: -84.3541,
    headingDeg: 95,
    waterNormalSide: -1,
    lengthM: 350,
    boxWidthM: 9,
    dredgedDepthM: 9.5,
    surfaceYM: 6.4,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'approach_wall',
    loads: [],
    unloads: [],
    transferRateTps: 0,
    hudRevealDistM: 600,
    omitQuayWallCollider: true,
  },
  {
    id: 'soo-east-pier',
    portName: 'Sault Ste. Marie',
    berthName: 'Soo Locks East Center Pier',
    lake: 'soo',
    lat: 46.50205,
    lon: -84.3439,
    headingDeg: 275,
    waterNormalSide: 1,
    lengthM: 350,
    boxWidthM: 9,
    dredgedDepthM: 9.1,
    surfaceYM: 0,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'approach_wall',
    loads: [],
    unloads: [],
    transferRateTps: 0,
    hudRevealDistM: 600,
    omitQuayWallCollider: true,
  },
  {
    id: 'huron-calcite-stone',
    portName: 'DeTour / Calcite',
    berthName: 'Carmeuse Stone Dock',
    lake: 'huron',
    lat: 45.9535,
    lon: -83.8965,
    headingDeg: 172,
    waterNormalSide: 1,
    lengthM: 325,
    boxWidthM: 10,
    dredgedDepthM: 9.1,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'shiploader',
    loads: ['limestone'],
    unloads: ['coal'],
    transferRateTps: 900,
  },
  {
    id: 'detroit-zug-island',
    portName: 'Detroit',
    berthName: 'Zug Island Blast Furnace Quay',
    lake: 'stclair',
    lat: 42.2836,
    lon: -83.1072,
    headingDeg: 32,
    waterNormalSide: 1,
    lengthM: 335,
    boxWidthM: 9,
    dredgedDepthM: 8.8,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: ['salt'],
    unloads: ['taconite', 'coal', 'limestone'],
    transferRateTps: 950,
  },
  {
    id: 'toledo-csx-coal',
    portName: 'Toledo',
    berthName: 'Presque Isle Coal & Iron Dock',
    lake: 'erie',
    lat: 41.6938,
    lon: -83.4675,
    headingDeg: 223,
    waterNormalSide: 1,
    lengthM: 335,
    boxWidthM: 9,
    dredgedDepthM: 8.7,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'shiploader',
    loads: ['coal', 'grain'],
    unloads: ['taconite', 'salt'],
    transferRateTps: 900,
  },
  {
    id: 'cleveland-cuyahoga-bulk',
    portName: 'Cleveland',
    berthName: 'Cuyahoga Bulk Ore & Stone Quay',
    lake: 'erie',
    lat: 41.4942,
    lon: -81.7035,
    headingDeg: 205,
    waterNormalSide: -1,
    lengthM: 250,
    boxWidthM: 10,
    dredgedDepthM: 9.1,
    maxLoaM: 230,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: ['salt'],
    unloads: ['taconite', 'limestone'],
    transferRateTps: 900,
  },
  {
    id: 'buffalo-outer-grain',
    portName: 'Buffalo',
    berthName: 'Outer Harbor Grain Quay',
    lake: 'erie',
    lat: 42.8692,
    lon: -78.885,
    headingDeg: 162,
    waterNormalSide: -1,
    lengthM: 260,
    boxWidthM: 9,
    dredgedDepthM: 8.6,
    maxLoaM: 245,
    bidirectional: true,
    facility: 'grain_elevator',
    loads: [],
    unloads: ['grain', 'coal', 'salt'],
    transferRateTps: 650,
  },
  {
    id: 'chicago-calumet-terminal',
    portName: 'Chicago / Calumet',
    berthName: 'Calumet Bulk Slip',
    lake: 'michigan',
    lat: 41.7335,
    lon: -87.5295,
    headingDeg: 90,
    waterNormalSide: 1,
    lengthM: 320,
    boxWidthM: 9,
    dredgedDepthM: 8.8,
    maxLoaM: 320,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: ['grain'],
    unloads: ['taconite', 'coal', 'limestone', 'salt'],
    transferRateTps: 850,
  },
  {
    id: 'chicago-navy-pier-south',
    portName: 'Chicago',
    berthName: 'Inner Harbor South Guide Quay',
    lake: 'michigan',
    lat: 41.8902,
    lon: -87.6032,
    headingDeg: 90,
    waterNormalSide: 1,
    lengthM: 215,
    boxWidthM: 8,
    dredgedDepthM: 7.3,
    maxLoaM: 205,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: [],
    unloads: ['salt', 'grain'],
    transferRateTps: 500,
  },
  {
    id: 'toronto-redpath-bulk',
    portName: 'Toronto',
    berthName: 'East Gap Bulk Berth',
    lake: 'ontario',
    lat: 43.6418,
    lon: -79.3652,
    headingDeg: 118,
    waterNormalSide: 1,
    lengthM: 250,
    boxWidthM: 9,
    dredgedDepthM: 8.8,
    maxLoaM: 240,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: ['salt'],
    unloads: ['grain', 'coal', 'limestone'],
    transferRateTps: 700,
  },
  {
    id: 'port-colborne-grain',
    portName: 'Port Colborne',
    berthName: 'Maple Leaf Grain Elevator Quay',
    lake: 'erie',
    lat: 42.8788,
    lon: -79.2498,
    headingDeg: 356,
    waterNormalSide: 1,
    lengthM: 230,
    boxWidthM: 9,
    dredgedDepthM: 8.6,
    maxLoaM: 225.5,
    bidirectional: true,
    facility: 'grain_elevator',
    loads: ['grain'],
    unloads: ['grain', 'salt'],
    transferRateTps: 650,
  },
  {
    id: 'welland-wharf-10-thorold',
    portName: 'Thorold',
    berthName: 'Welland Wharf 10 Industrial Dock',
    lake: 'welland',
    lat: 43.1128,
    lon: -79.1977,
    headingDeg: 27,
    waterNormalSide: -1,
    lengthM: 230,
    boxWidthM: 9,
    dredgedDepthM: 8.5,
    surfaceYM: 99.0,
    maxLoaM: 225.5,
    bidirectional: true,
    facility: 'bulk_quay',
    loads: ['limestone'],
    unloads: ['coal', 'limestone', 'salt'],
    transferRateTps: 650,
  },
];

export function getBerthsForLake(
  lake: LakeId,
  berths: readonly PortBerthSpec[] = DEFAULT_BERTHS,
): PortBerthSpec[] {
  return berths.filter((b) => b.lake === lake);
}

export function getBerthIndexById(
  berthId: string,
  berths: readonly PortBerthSpec[] = DEFAULT_BERTHS,
): number {
  return berths.findIndex((b) => b.id === berthId);
}
