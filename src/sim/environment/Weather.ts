// Weather presets calibrated to Great Lakes conditions (calm summer -> November gale / storm).

export const WEATHER_IDS = ['calm', 'moderate', 'rough', 'gale', 'storm'] as const;
export type WeatherId = (typeof WEATHER_IDS)[number];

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
