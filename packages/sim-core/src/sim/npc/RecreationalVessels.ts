// Shared recreational boat NPC definitions & weather gating thresholds.
// Pure sim-core module (zero DOM/Three dependencies) shared by World, NpcManager, and SceneManager.

import type { WeatherPreset } from '../environment/Weather';
import type { VesselDefinition } from '../vessel/VesselDefinition';
import type { LakeId } from '../world/Geo';

/** Maximum open-lake significant wave height (m) for recreational boating (~4.4 ft). */
export const RECREATIONAL_MAX_HS_M = 1.35;
/** Maximum mean wind speed (kn) for recreational boating (filters rough/gale/storm even on sheltered rivers). */
export const RECREATIONAL_MAX_WIND_KN = 22;

export const MODERATE_SEAWORTHY_REC_IDS: ReadonlySet<string> = new Set([
  'rec-sloop',
  'rec-ketch',
  'rec-cruiser',
  'rec-yacht',
  'rec-trawler',
]);

export function isRecreationalNpcVesselId(id: string): boolean {
  return id.startsWith('npc:rec:');
}

export function isRecreationalBoatingWeather(preset: WeatherPreset): boolean {
  return preset.hsM <= RECREATIONAL_MAX_HS_M && preset.windKn <= RECREATIONAL_MAX_WIND_KN;
}

export function targetRecreationalNpcCount(lake: LakeId, preset: WeatherPreset): number {
  if (lake === 'welland') return 0;
  if (!isRecreationalBoatingWeather(preset)) return 0;
  if (preset.hsM <= 0.5 && preset.windKn <= 12) return 6;
  return 4;
}

function makeSmallCraftMmg() {
  return {
    mx: 0.04,
    my: 0.16,
    Jz: 0.012,
    Xvv: -0.04,
    Xvr: 0.008,
    Xrr: 0.008,
    Xvvvv: 0.5,
    Yv: -0.36,
    Yr: 0.05,
    Yvvv: -1.35,
    Yvvr: 0.28,
    Yvrr: -0.32,
    Yrrr: 0.01,
    Nv: -0.05,
    Nr: -0.068,
    Nvvv: -0.028,
    Nvvr: -0.22,
    Nvrr: 0.048,
    Nrrr: -0.016,
  };
}

function makeRecDrive(opts: {
  y?: number;
  diameter: number;
  maxRpm: number;
  kt0: number;
  rudderArea: number;
  rudderSpan: number;
}) {
  return {
    y: opts.y ?? 0,
    propeller: {
      diameter: opts.diameter,
      maxRpm: opts.maxRpm,
      rpmRate: opts.maxRpm * 0.45,
      kt: [opts.kt0, -0.36, -0.14] as [number, number, number],
      wakeFraction: 0.12,
      thrustDeduction: 0.1,
      asternFactor: 0.58,
    },
    rudder: {
      area: opts.rudderArea,
      span: opts.rudderSpan,
      aspectRatio: 1.75,
      maxAngleDeg: 35,
      rateDegPerSec: 36,
      xR: -0.47,
      tR: 0.28,
      aH: 0.16,
      xH: -0.42,
      epsilon: 1.0,
      kappa: 0.72,
      lR: -0.85,
      gammaR: 0.48,
    },
  };
}

export const RECREATIONAL_NPC_VESSELS: readonly VesselDefinition[] = [
  {
    id: 'rec-sloop',
    name: '34ft Great Lakes Sloop',
    description: 'Cruising sailboat under mainsail and jib.',
    hullType: 'displacement',
    dimensions: { length: 10.4, beam: 3.35, draft: 1.65, depth: 2.8, blockCoefficient: 0.36 },
    gyrationRadiusFrac: 0.24,
    resistance: { wettedArea: 28, Ct: 0.0085, asternFactor: 1.35 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [makeRecDrive({ diameter: 0.46, maxRpm: 1650, kt0: 0.44, rudderArea: 0.52, rudderSpan: 0.96 })],
    structural: { designBendingMomentMNm: 12, fatigueLimit: 320 },
    windage: { frontalArea: 8, lateralArea: 32 },
    visual: {
      style: 'rec-sloop',
      hullColor: '#213a5c',
      bottomColor: '#6b2824',
      deckColor: '#eef1f3',
      houseColor: '#eef1f3',
      stackColor: '#eef1f3',
    },
  },
  {
    id: 'rec-ketch',
    name: '44ft Cruising Ketch',
    description: 'Two-masted Great Lakes cruising ketch under full canvas.',
    hullType: 'displacement',
    dimensions: { length: 13.4, beam: 4.0, draft: 1.85, depth: 3.2, blockCoefficient: 0.38 },
    gyrationRadiusFrac: 0.24,
    resistance: { wettedArea: 42, Ct: 0.008, asternFactor: 1.35 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [makeRecDrive({ diameter: 0.54, maxRpm: 1550, kt0: 0.45, rudderArea: 0.68, rudderSpan: 1.1 })],
    structural: { designBendingMomentMNm: 15, fatigueLimit: 340 },
    windage: { frontalArea: 11, lateralArea: 46 },
    visual: {
      style: 'rec-ketch',
      hullColor: '#1c3048',
      bottomColor: '#6b2824',
      deckColor: '#8f6239',
      houseColor: '#f0eee6',
      stackColor: '#f0eee6',
    },
  },
  {
    id: 'rec-cruiser',
    name: '36ft Express Cruiser',
    description: 'Sport express cruiser with swept radar arch.',
    hullType: 'planing',
    planing: { regime: 'planing', deadriseDeg: 18, chineBeamM: 3.1, liftFactor: 0.9 },
    dimensions: { length: 11.0, beam: 3.55, draft: 0.95, depth: 2.4, blockCoefficient: 0.38 },
    gyrationRadiusFrac: 0.23,
    resistance: { wettedArea: 32, Ct: 0.0115, asternFactor: 1.45 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [
      makeRecDrive({ y: -0.78, diameter: 0.42, maxRpm: 1950, kt0: 0.44, rudderArea: 0.22, rudderSpan: 0.52 }),
      makeRecDrive({ y: 0.78, diameter: 0.42, maxRpm: 1950, kt0: 0.44, rudderArea: 0.22, rudderSpan: 0.52 }),
    ],
    structural: { designBendingMomentMNm: 12, fatigueLimit: 300 },
    windage: { frontalArea: 9, lateralArea: 26 },
    visual: {
      style: 'rec-cruiser',
      hullColor: '#f2f4f7',
      bottomColor: '#22272d',
      deckColor: '#eef1f3',
      houseColor: '#eef1f3',
      stackColor: '#eef1f3',
    },
  },
  {
    id: 'rec-yacht',
    name: '48ft Flybridge Yacht',
    description: 'Twin-screw flybridge motor yacht.',
    hullType: 'semi-displacement',
    planing: { regime: 'semi-displacement', deadriseDeg: 15, chineBeamM: 4.0, liftFactor: 0.7 },
    dimensions: { length: 14.6, beam: 4.5, draft: 1.25, depth: 3.1, blockCoefficient: 0.42 },
    gyrationRadiusFrac: 0.24,
    resistance: { wettedArea: 52, Ct: 0.0095, asternFactor: 1.4 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [
      makeRecDrive({ y: -0.95, diameter: 0.56, maxRpm: 1650, kt0: 0.46, rudderArea: 0.34, rudderSpan: 0.65 }),
      makeRecDrive({ y: 0.95, diameter: 0.56, maxRpm: 1650, kt0: 0.46, rudderArea: 0.34, rudderSpan: 0.65 }),
    ],
    structural: { designBendingMomentMNm: 18, fatigueLimit: 340 },
    windage: { frontalArea: 14, lateralArea: 42 },
    visual: {
      style: 'rec-yacht',
      hullColor: '#20364f',
      bottomColor: '#22272d',
      deckColor: '#f4f5f6',
      houseColor: '#f4f5f6',
      stackColor: '#f4f5f6',
    },
  },
  {
    id: 'rec-trawler',
    name: '38ft Great Lakes Trawler',
    description: 'Long-range displacement pilothouse trawler.',
    hullType: 'displacement',
    dimensions: { length: 11.6, beam: 3.9, draft: 1.15, depth: 2.7, blockCoefficient: 0.46 },
    gyrationRadiusFrac: 0.23,
    resistance: { wettedArea: 39, Ct: 0.009, asternFactor: 1.38 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [makeRecDrive({ diameter: 0.52, maxRpm: 1600, kt0: 0.45, rudderArea: 0.48, rudderSpan: 0.85 })],
    structural: { designBendingMomentMNm: 14, fatigueLimit: 320 },
    windage: { frontalArea: 12, lateralArea: 34 },
    visual: {
      style: 'rec-trawler',
      hullColor: '#23405c',
      bottomColor: '#6b2824',
      deckColor: '#dce0e2',
      houseColor: '#f0eee8',
      stackColor: '#f0eee8',
    },
  },
  {
    id: 'rec-runabout',
    name: '24ft Mahogany Runabout',
    description: 'Classic varnished mahogany Great Lakes runabout.',
    hullType: 'planing',
    planing: { regime: 'planing', deadriseDeg: 18, chineBeamM: 2.1, liftFactor: 0.95 },
    dimensions: { length: 7.3, beam: 2.4, draft: 0.65, depth: 1.5, blockCoefficient: 0.36 },
    gyrationRadiusFrac: 0.23,
    resistance: { wettedArea: 15, Ct: 0.012, asternFactor: 1.45 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [makeRecDrive({ diameter: 0.34, maxRpm: 2100, kt0: 0.44, rudderArea: 0.24, rudderSpan: 0.5 })],
    structural: { designBendingMomentMNm: 10, fatigueLimit: 280 },
    windage: { frontalArea: 4, lateralArea: 11 },
    visual: {
      style: 'rec-runabout',
      hullColor: '#8c4420',
      bottomColor: '#6b2824',
      deckColor: '#6e3216',
      houseColor: '#6e3216',
      stackColor: '#6e3216',
    },
  },
  {
    id: 'rec-fishing',
    name: '26ft Center Console',
    description: 'Twin-outboard Great Lakes sportfishing boat.',
    hullType: 'planing',
    planing: { regime: 'planing', deadriseDeg: 20, chineBeamM: 2.35, liftFactor: 0.95 },
    dimensions: { length: 7.9, beam: 2.65, draft: 0.6, depth: 1.55, blockCoefficient: 0.36 },
    gyrationRadiusFrac: 0.23,
    resistance: { wettedArea: 17, Ct: 0.012, asternFactor: 1.45 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [
      makeRecDrive({ y: -0.46, diameter: 0.33, maxRpm: 2150, kt0: 0.44, rudderArea: 0.16, rudderSpan: 0.45 }),
      makeRecDrive({ y: 0.46, diameter: 0.33, maxRpm: 2150, kt0: 0.44, rudderArea: 0.16, rudderSpan: 0.45 }),
    ],
    structural: { designBendingMomentMNm: 10, fatigueLimit: 280 },
    windage: { frontalArea: 5, lateralArea: 14 },
    visual: {
      style: 'rec-fishing',
      hullColor: '#7aa4bf',
      bottomColor: '#22272d',
      deckColor: '#dce0e2',
      houseColor: '#eef1f3',
      stackColor: '#eef1f3',
    },
  },
  {
    id: 'rec-pontoon',
    name: '24ft Pontoon Boat',
    description: 'Calm-water leisure pontoon boat.',
    hullType: 'displacement',
    dimensions: { length: 7.3, beam: 2.55, draft: 0.45, depth: 1.4, blockCoefficient: 0.44 },
    gyrationRadiusFrac: 0.24,
    resistance: { wettedArea: 18, Ct: 0.014, asternFactor: 1.35 },
    mmg: makeSmallCraftMmg(),
    driveUnits: [makeRecDrive({ diameter: 0.34, maxRpm: 1800, kt0: 0.45, rudderArea: 0.26, rudderSpan: 0.55 })],
    structural: { designBendingMomentMNm: 10, fatigueLimit: 280 },
    windage: { frontalArea: 7, lateralArea: 18 },
    visual: {
      style: 'rec-pontoon',
      hullColor: '#274666',
      bottomColor: '#b8c1c8',
      deckColor: '#8f6239',
      houseColor: '#e8e2d0',
      stackColor: '#b8c1c8',
    },
  },
];
