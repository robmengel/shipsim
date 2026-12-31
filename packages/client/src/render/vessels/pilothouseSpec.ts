// Pure 3D pilothouse cabin specifications, vessel-class archetypes, wing-span math,
// and day/night chart-lamp lighting helpers. Zero DOM or Three.js runtime dependencies.

export type PilothouseArchetype =
  | 'classic_laker'
  | 'modern_panoramic'
  | 'tug_360'
  | 'naval_open'
  | 'conning_tower';

export interface PilothousePalette {
  deck: string;
  lowerWall: string;
  upperTrim: string;
  mullion: string;
  consoleTop: string;
  consoleBody: string;
  metal: string;
  accent: string;
  glassTint: string;
  railCap: string;
  wingDeck: string;
}

export interface PilothouseLayoutSpec {
  archetype: PilothouseArchetype;
  cabinHalfW: number;
  frontZ: number;
  aftZ: number;
  floorY: number;
  sillY: number;
  headerY: number;
  ceilingY: number;
  /** Positive = outward-raked marine anti-glare top edge; negative = aft-swept windscreen. */
  glassRakeRad: number;
  windowSegments: number;
  hasRoof: boolean;
  hasAftBulkhead: boolean;
  hasChartTable: boolean;
  hasBridgeWings: boolean;
  /** True for open boats whose first-person camera sits inside the real hull without a cabin mesh. */
  skipInteriorMesh?: boolean;
  /** Forward Z shift (m) applied to both bridge camera eye & interior root to clear exterior hull walls. */
  eyeForwardClearanceM: number;
  maxWingHalfSpanM?: number;
  palette: PilothousePalette;
}

export interface PilothouseLightingState {
  nightBlend: number;
  chartLampIntensity: number;
  cabinFillIntensity: number;
  instrumentBacklight: number;
  glassOpacity: number;
  lampHex: number;
  gaugeHex: number;
}

const EYE_FORWARD_CLEARANCE_M: Readonly<Record<string, number>> = {
  'edmund-fitzgerald': 0.55,
  'wilfred-sykes': 1.15,
  'ss-badger': 0.65,
  'paul-r-tregurtha': 0.85,
  'viking-octantis': 2.45,
  'great-lakes-tug': 0.85,
  'tug-minnesota': 0.6,
  'mark-v-soc': 0.65,
  'uss-silversides': 0.0,
  'ss-chad': 0.0,
};

const ARCHETYPE_BASE: Readonly<Record<PilothouseArchetype, Omit<PilothouseLayoutSpec, 'eyeForwardClearanceM'>>> = {
  classic_laker: {
    archetype: 'classic_laker',
    cabinHalfW: 3.15,
    frontZ: -1.32,
    aftZ: 0.9,
    floorY: -1.56,
    sillY: -0.44,
    headerY: 0.56,
    ceilingY: 0.84,
    glassRakeRad: 0.18,
    windowSegments: 7,
    hasRoof: true,
    hasAftBulkhead: true,
    hasChartTable: true,
    hasBridgeWings: false,
    palette: {
      deck: '#3b5748',
      lowerWall: '#5b3b22',
      upperTrim: '#ddd6c7',
      mullion: '#47301e',
      consoleTop: '#6b4527',
      consoleBody: '#3d2817',
      metal: '#c89b3c',
      accent: '#9a712c',
      glassTint: '#8cb0be',
      railCap: '#8a5d34',
      wingDeck: '#545b5f',
    },
  },
  modern_panoramic: {
    archetype: 'modern_panoramic',
    cabinHalfW: 3.95,
    frontZ: -1.38,
    aftZ: 0.94,
    floorY: -1.58,
    sillY: -0.42,
    headerY: 0.58,
    ceilingY: 0.86,
    glassRakeRad: 0.21,
    windowSegments: 7,
    hasRoof: true,
    hasAftBulkhead: true,
    hasChartTable: true,
    hasBridgeWings: true,
    palette: {
      deck: '#252a30',
      lowerWall: '#2c3238',
      upperTrim: '#40474f',
      mullion: '#191d22',
      consoleTop: '#1d2228',
      consoleBody: '#282e35',
      metal: '#9aa4ae',
      accent: '#3a7da0',
      glassTint: '#7ca2b4',
      railCap: '#333a42',
      wingDeck: '#3c434a',
    },
  },
  tug_360: {
    archetype: 'tug_360',
    cabinHalfW: 1.72,
    frontZ: -1.16,
    aftZ: 0.78,
    floorY: -1.52,
    sillY: -0.42,
    headerY: 0.52,
    ceilingY: 0.78,
    glassRakeRad: 0.24,
    windowSegments: 6,
    hasRoof: true,
    hasAftBulkhead: false,
    hasChartTable: true,
    hasBridgeWings: false,
    palette: {
      deck: '#24292e',
      lowerWall: '#2d333a',
      upperTrim: '#454c54',
      mullion: '#1b2025',
      consoleTop: '#1f242a',
      consoleBody: '#2d333b',
      metal: '#8e97a1',
      accent: '#3b829e',
      glassTint: '#7a9faf',
      railCap: '#2e343c',
      wingDeck: '#373e45',
    },
  },
  naval_open: {
    archetype: 'naval_open',
    cabinHalfW: 1.32,
    frontZ: -1.06,
    aftZ: 0.72,
    floorY: -1.38,
    sillY: -0.38,
    headerY: 0.48,
    ceilingY: 0.7,
    glassRakeRad: -0.28,
    windowSegments: 3,
    hasRoof: false,
    hasAftBulkhead: false,
    hasChartTable: false,
    hasBridgeWings: false,
    palette: {
      deck: '#1e2124',
      lowerWall: '#4f565d',
      upperTrim: '#34393e',
      mullion: '#17191c',
      consoleTop: '#1c2024',
      consoleBody: '#30363c',
      metal: '#a9b1b8',
      accent: '#59636c',
      glassTint: '#6f8e9a',
      railCap: '#1f2327',
      wingDeck: '#383e44',
    },
  },
  conning_tower: {
    archetype: 'conning_tower',
    cabinHalfW: 0.94,
    frontZ: -0.78,
    aftZ: 0.68,
    floorY: -1.36,
    sillY: -0.34,
    headerY: 0.36,
    ceilingY: 0.56,
    glassRakeRad: 0.12,
    windowSegments: 5,
    hasRoof: false,
    hasAftBulkhead: false,
    hasChartTable: false,
    hasBridgeWings: false,
    maxWingHalfSpanM: 1.55,
    palette: {
      deck: '#4d3e2d',
      lowerWall: '#59626a',
      upperTrim: '#474f56',
      mullion: '#33393e',
      consoleTop: '#363c42',
      consoleBody: '#485058',
      metal: '#be9238',
      accent: '#8a6b2f',
      glassTint: '#7f98a2',
      railCap: '#3d454c',
      wingDeck: '#434a50',
    },
  },
};

export function resolvePilothouseArchetype(defId: string): PilothouseArchetype {
  switch (defId) {
    case 'edmund-fitzgerald':
    case 'wilfred-sykes':
    case 'ss-badger':
      return 'classic_laker';
    case 'paul-r-tregurtha':
    case 'viking-octantis':
      return 'modern_panoramic';
    case 'tug-minnesota':
    case 'great-lakes-tug':
      return 'tug_360';
    case 'mark-v-soc':
    case 'ss-chad':
      return 'naval_open';
    case 'uss-silversides':
      return 'conning_tower';
    default:
      return 'classic_laker';
  }
}

export function getPilothouseSpec(defId: string): PilothouseLayoutSpec {
  const archetype = resolvePilothouseArchetype(defId);
  const base = ARCHETYPE_BASE[archetype];
  const palette: PilothousePalette =
    defId === 'tug-minnesota'
      ? { ...base.palette, accent: '#b8322a', lowerWall: '#31373d' }
      : { ...base.palette };
  if (defId === 'ss-chad') {
    return {
      ...base,
      cabinHalfW: 0.78,
      hasBridgeWings: false,
      skipInteriorMesh: true,
      palette,
      eyeForwardClearanceM: 0.0,
    };
  }
  return {
    ...base,
    palette,
    eyeForwardClearanceM: EYE_FORWARD_CLEARANCE_M[defId] ?? 0.6,
  };
}

export function computeBridgeWingHalfSpanM(defId: string, beamM: number): number {
  const spec = getPilothouseSpec(defId);
  if (!spec.hasBridgeWings) {
    return Math.max(0.4, spec.cabinHalfW - 0.55);
  }
  const raw = Math.max(beamM, 4) * 0.48 + 0.6;
  return spec.maxWingHalfSpanM !== undefined ? Math.min(raw, spec.maxWingHalfSpanM) : raw;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function lerpHexColor(a: number, b: number, t: number): number {
  const c = clamp01(t);
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * c);
  const g = Math.round(ag + (bg - ag) * c);
  const bl = Math.round(ab + (bb - ab) * c);
  return (r << 16) | (g << 8) | bl;
}

export function computePilothouseLighting(nightFactor: number): PilothouseLightingState {
  const nf = Number.isFinite(nightFactor) ? clamp01(nightFactor) : 0;
  const nightBlend = smoothstep01(nf);
  const redShift = smoothstep01((nightBlend - 0.15) / 0.55);
  return {
    nightBlend,
    chartLampIntensity: 0.15 + 1.95 * nightBlend,
    cabinFillIntensity: 0.55 * (1 - 0.72 * nightBlend),
    instrumentBacklight: 0.18 + 0.92 * nightBlend,
    glassOpacity: 0.09 + 0.05 * (1 - nightBlend),
    lampHex: lerpHexColor(0xffe1b8, 0xff2c1a, redShift),
    gaugeHex: lerpHexColor(0x5ad8ff, 0xff4e2a, redShift),
  };
}
