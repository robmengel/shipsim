// Weather presets calibrated to Great Lakes conditions, per-lake fetch/depth wave caps,
// smart random weather generation, and river/breakwall sheltering.

import { clamp } from '../core/math';
import { Rng } from '../core/Rng';
import type { LakeId } from '../world/Geo';

export const WEATHER_IDS = ['calm', 'moderate', 'rough', 'gale', 'storm'] as const;
export const WEATHER_MENU_IDS = ['auto', ...WEATHER_IDS] as const;

export type CoreWeatherId = (typeof WEATHER_IDS)[number];
export type WeatherId = (typeof WEATHER_MENU_IDS)[number];

export interface WeatherPreset {
  id: WeatherId;
  label: string;
  /** Significant wave height (m). */
  hsM: number;
  /** Peak wave period (s). */
  tpS: number;
  /** Mean wind speed (kn). */
  windKn: number;
  /** Meteorological wind direction FROM (deg clockwise from north). */
  windFromDeg: number;
  gustFactor: number;
}

export const WEATHER_PRESETS: Record<WeatherId, WeatherPreset> = {
  auto: {
    id: 'auto',
    label: 'Smart Random (Auto)',
    hsM: 1.1,
    tpS: 4.8,
    windKn: 16,
    windFromDeg: 245,
    gustFactor: 0.2,
  },
  calm: {
    id: 'calm',
    label: 'Calm (0.5 ft)',
    hsM: 0.15,
    tpS: 3.0,
    windKn: 4,
    windFromDeg: 225,
    gustFactor: 0.12,
  },
  moderate: {
    id: 'moderate',
    label: 'Moderate Chop (3.6 ft)',
    hsM: 1.1,
    tpS: 4.6,
    windKn: 18,
    windFromDeg: 225,
    gustFactor: 0.18,
  },
  rough: {
    id: 'rough',
    label: 'Rough Seas (8 ft)',
    hsM: 2.4,
    tpS: 6.2,
    windKn: 30,
    windFromDeg: 245,
    gustFactor: 0.22,
  },
  gale: {
    id: 'gale',
    label: 'November Gale (14 ft)',
    hsM: 4.2,
    tpS: 9.0,
    windKn: 46,
    windFromDeg: 310,
    gustFactor: 0.28,
  },
  storm: {
    id: 'storm',
    label: 'Extreme Storm (20 ft)',
    hsM: 6.0,
    tpS: 10.6,
    windKn: 60,
    windFromDeg: 295,
    gustFactor: 0.32,
  },
};

/**
 * Physical maximum open-lake significant wave height (m) per region due to basin depth & fetch:
 * - Lake St. Clair: shallow (~3-6 m) and ~24 nm fetch -> capped at 6.0 ft (1.83 m), never 20-footers.
 * - Soo Locks / St. Marys River: confined river corridor -> capped at 4.0 ft (1.22 m).
 */
export const LAKE_MAX_HS_M: Record<LakeId, number> = {
  stclair: 1.83,
  soo: 1.22,
  welland: 0.9,
  erie: 4.57,
  ontario: 4.88,
  huron: 5.64,
  michigan: 5.94,
  superior: 6.1,
};

/** Maximum wave height (m) inside rivers, connecting channels, and behind breakwalls (4.0 ft). */
export const SHELTERED_MAX_HS_M = 1.219;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function hash2d(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed | 0, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2d(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const n00 = hash2d(ix, iy, seed);
  const n10 = hash2d(ix + 1, iy, seed);
  const n01 = hash2d(ix, iy + 1, seed);
  const n11 = hash2d(ix + 1, iy + 1, seed);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function boxShelter(
  lat: number,
  lon: number,
  minLat: number,
  maxLat: number,
  minLon: number,
  maxLon: number,
  marginDeg = 0.006,
): number {
  const inLat = smoothstep(minLat - marginDeg, minLat, lat) * (1 - smoothstep(maxLat, maxLat + marginDeg, lat));
  const inLon = smoothstep(minLon - marginDeg, minLon, lon) * (1 - smoothstep(maxLon, maxLon + marginDeg, lon));
  return inLat * inLon;
}

/**
 * Resolves effective open-water conditions for `(weatherId, seed, lake)`.
 * Preserves canonical `WEATHER_PRESETS[weatherId]` when `lake` is omitted and `weatherId !== 'auto'`
 * so standalone unit tests remain exact.
 */
export function resolveLakeWeather(weatherId: WeatherId, seed: number, lake?: LakeId): WeatherPreset {
  const base = WEATHER_PRESETS[weatherId] ?? WEATHER_PRESETS.auto;
  if (!lake && weatherId !== 'auto') {
    return base;
  }

  const effectiveLake: LakeId = lake ?? 'superior';
  const maxLakeHsM = LAKE_MAX_HS_M[effectiveLake];
  const combinedSeed = ((seed >>> 0) ^ hashString(effectiveLake) ^ hashString(weatherId)) >>> 0 || 1;
  const rng = new Rng(combinedSeed);

  if (weatherId === 'auto') {
    // 70% prevailing Great Lakes WSW-NW flow, 30% any compass direction.
    const windFromDeg =
      Math.round(rng.next() < 0.7 ? rng.range(195, 330) : rng.range(0, 360)) % 360;
    const u = Math.pow(rng.next(), 1.65);
    const hsM = Number(clamp(0.08 + u * (maxLakeHsM - 0.08), 0.08, maxLakeHsM).toFixed(2));
    const windKn = Math.round(clamp(3 + Math.pow(u, 0.85) * 48 + rng.range(-2.5, 3.5), 3, 56));
    const gustFactor = Number(clamp(0.12 + u * 0.2 + rng.range(-0.02, 0.03), 0.1, 0.35).toFixed(2));
    const tpS = Number(clamp(2.55 * Math.sqrt(hsM) + 1.55 + rng.range(-0.25, 0.25), 2.3, 10.6).toFixed(1));
    return {
      id: 'auto',
      label: base.label,
      hsM,
      tpS,
      windKn,
      windFromDeg,
      gustFactor,
    };
  }

  const windFromDeg = (((base.windFromDeg + Math.round(rng.range(-22, 22))) % 360) + 360) % 360;
  if (weatherId === 'calm') {
    return {
      ...base,
      hsM: Number(rng.range(0.12, Math.min(0.18, maxLakeHsM)).toFixed(2)),
      tpS: 2.8,
      windKn: Math.round(rng.range(3, 5)),
      windFromDeg,
      gustFactor: 0.12,
    };
  }

  const scaledBaseHs = Math.min(base.hsM, maxLakeHsM * Math.pow(base.hsM / 6.0, 0.55));
  const hsM = Number(clamp(scaledBaseHs * rng.range(0.9, 1.08), 0.15, maxLakeHsM).toFixed(2));
  const windKn = Math.round(clamp(base.windKn * rng.range(0.9, 1.1), 3, 60));
  const tpS = Number(Math.min(base.tpS, clamp(2.55 * Math.sqrt(hsM) + 1.6, 2.4, 10.8)).toFixed(1));
  const gustFactor = Number(clamp(base.gustFactor + rng.range(-0.02, 0.03), 0.1, 0.36).toFixed(2));

  return {
    ...base,
    hsM,
    tpS,
    windKn,
    windFromDeg,
    gustFactor,
  };
}

/**
 * Returns `[0..1]` sheltering weight (`1` = inside river, canal, or behind breakwall;
 * `0` = exposed open lake), smoothly feathered across river mouths and breakwall entrances.
 */
export function computeShelterWeight(lake: LakeId, lat: number, lon: number): number {
  switch (lake) {
    case 'soo':
      return 1;
    case 'stclair': {
      // Detroit River & Windmill Point / Peche Island (leaves open south Lake St. Clair east of -82.90 exposed).
      const detroitRiver = (1 - smoothstep(42.355, 42.369, lat)) * (1 - smoothstep(-82.922, -82.898, lon));
      // St. Clair Cutoff, Harsens/Walpole delta & St. Clair River up to Port Huron / Sarnia.
      const stClairRiver = smoothstep(42.51, 42.524, lat) * smoothstep(-82.695, -82.665, lon);
      return Math.max(detroitRiver, stClairRiver);
    }
    case 'erie': {
      const detroitMouth = smoothstep(41.98, 42.02, lat) * (1 - smoothstep(-83.09, -83.04, lon));
      const maumeeRiver = (1 - smoothstep(41.7, 41.74, lat)) * (1 - smoothstep(-83.43, -83.37, lon));
      const cleveland = boxShelter(lat, lon, 41.48, 41.522, -81.745, -81.64, 0.006);
      const buffalo = boxShelter(lat, lon, 42.815, 42.915, -78.902, -78.84, 0.006);
      return Math.max(detroitMouth, maumeeRiver, cleveland, buffalo);
    }
    case 'huron': {
      const stClairMouth = 1 - smoothstep(43.005, 43.022, lat);
      const mackinacIsland = boxShelter(lat, lon, 45.842, 45.852, -84.624, -84.611, 0.004);
      const detourPassage = boxShelter(lat, lon, 45.962, 46.06, -83.93, -83.86, 0.008);
      return Math.max(stClairMouth, mackinacIsland, detourPassage);
    }
    case 'michigan': {
      const chicagoHarbor = boxShelter(lat, lon, 41.86, 41.905, -87.65, -87.595, 0.006);
      const calumet = boxShelter(lat, lon, 41.71, 41.745, -87.56, -87.515, 0.006);
      const garyIndiana = boxShelter(lat, lon, 41.61, 41.675, -87.46, -87.32, 0.006);
      const milwaukee = boxShelter(lat, lon, 42.99, 43.05, -87.925, -87.884, 0.006);
      const ludingtonPereMarquette = boxShelter(lat, lon, 43.925, 43.958, -86.462, -86.422, 0.004);
      const ludingtonBreakwater = boxShelter(lat, lon, 43.949, 43.957, -86.469, -86.460, 0.004);
      return Math.max(
        chicagoHarbor,
        calumet,
        garyIndiana,
        milwaukee,
        ludingtonPereMarquette,
        ludingtonBreakwater,
      );
    }
    case 'superior': {
      const duluthSuperior = boxShelter(lat, lon, 46.69, 46.79, -92.2, -92.09, 0.006);
      const twoHarbors = boxShelter(lat, lon, 47.011, 47.022, -91.68, -91.658, 0.003);
      const marquePresque = boxShelter(lat, lon, 46.572, 46.588, -87.396, -87.375, 0.004);
      const marqueLower = boxShelter(lat, lon, 46.535, 46.55, -87.396, -87.376, 0.004);
      const thunderBay = boxShelter(lat, lon, 48.34, 48.455, -89.3, -89.198, 0.007);
      return Math.max(duluthSuperior, twoHarbors, marquePresque, marqueLower, thunderBay);
    }
    case 'ontario': {
      const toronto = boxShelter(lat, lon, 43.616, 43.65, -79.402, -79.335, 0.005);
      const portWeller = boxShelter(lat, lon, 43.2, 43.242, -79.23, -79.208, 0.005);
      const kingston = boxShelter(lat, lon, 44.218, 44.25, -76.502, -76.462, 0.005);
      return Math.max(toronto, portWeller, kingston);
    }
    case 'welland': {
      // Sheltered canal corridor & breakwaters (42.870..43.242°N); open-lake approaches ramp smoothly outside.
      return boxShelter(lat, lon, 42.872, 43.242, -79.275, -79.175, 0.006);
    }
  }
}

/**
 * Computes a seed-randomized and smoothly varying sheltered wave height strictly in
 * `[0.0 m, 1.219 m]` (`0.0 ft .. 4.0 ft`), capped by `openHsM`.
 */
export function computeShelteredTargetHsM(
  lake: LakeId,
  lat: number,
  lon: number,
  openHsM: number,
  seed: number,
): number {
  const s = ((seed >>> 0) ^ hashString(lake)) >>> 0 || 1;
  const voyageU = hash2d(s, 0x9e3779b9, s);
  const spatialU = smoothNoise2d(lat * 22, lon * 22, s);
  const r = clamp(0.65 * voyageU + 0.35 * spatialU, 0, 1);
  const weatherDrive = clamp(0.28 + 0.72 * Math.min(1, openHsM / 1.6), 0.15, 1.0);
  const targetM = clamp(r * SHELTERED_MAX_HS_M * weatherDrive, 0, SHELTERED_MAX_HS_M);
  return Math.min(openHsM, targetM);
}

/** Local significant wave height (m) blending open-lake seas and sheltered river/breakwall chop. */
export function computeLocalWaveHsM(
  lake: LakeId,
  lat: number,
  lon: number,
  openHsM: number,
  seed: number,
): number {
  const w = computeShelterWeight(lake, lat, lon);
  if (w <= 1e-4) return openHsM;
  const shelteredHsM = computeShelteredTargetHsM(lake, lat, lon, openHsM, seed);
  return openHsM * (1 - w) + shelteredHsM * w;
}

/** Dimensionless wave amplitude multiplier `[0..1]` applied relative to `openHsM`. */
export function computeWaveShelterScale(
  lake: LakeId,
  lat: number,
  lon: number,
  openHsM: number,
  seed: number,
): number {
  if (openHsM <= 1e-4) return 1;
  return clamp(computeLocalWaveHsM(lake, lat, lon, openHsM, seed) / openHsM, 0, 1);
}
