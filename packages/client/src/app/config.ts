// Global tunables.

import { LAKE_LABELS, SIM_CONSTANTS } from '@shipsim/sim-core/shared/constants';
import type { CouplingType } from '@shipsim/sim-core/shared/types';
import type { LakeId } from '@shipsim/sim-core/sim/world/Geo';

export { LAKE_LABELS };

export interface VesselChoice {
  id: string;
  label: string;
  file?: string;
  planing?: boolean;
  tugBarge?: {
    tugFile: string;
    bargeFile: string;
    coupling: CouplingType;
    hawserLengthM?: number;
  };
}

const RAW_BASE = import.meta.env?.BASE_URL ?? '/';
const BASE_URL = RAW_BASE.endsWith('/') ? RAW_BASE : `${RAW_BASE}/`;
export const assetUrl = (path: string): string => `${BASE_URL}${path.replace(/^\/+/, '')}`;

export const bathymetryUrlForLake = (lake: LakeId): string => assetUrl(`data/bathymetry/${lake}`);

export const CONFIG = {
  lake: 'stclair' as const,
  vessels: [
    { id: 'edmund-fitzgerald', label: 'SS Edmund Fitzgerald (729 ft · 24.5 ft draft)', file: assetUrl('data/vessels/edmund-fitzgerald.json') },
    { id: 'wilfred-sykes', label: 'SS Wilfred Sykes (678 ft · 24.5 ft draft)', file: assetUrl('data/vessels/wilfred-sykes.json') },
    { id: 'paul-r-tregurtha', label: 'MV Paul R. Tregurtha (1,013.5 ft · 25 ft draft)', file: assetUrl('data/vessels/paul-r-tregurtha.json') },
    {
      id: 'atb-mackinac',
      label: 'ATB Mackinac / Superior (531 ft · Pinned Notch)',
      tugBarge: {
        tugFile: assetUrl('data/vessels/great-lakes-tug.json'),
        bargeFile: assetUrl('data/vessels/great-lakes-barge.json'),
        coupling: 'atb',
      },
    },
    {
      id: 'itb-mackinac',
      label: 'ITB Mackinac / Superior (531 ft · Rigid Notch)',
      tugBarge: {
        tugFile: assetUrl('data/vessels/great-lakes-tug.json'),
        bargeFile: assetUrl('data/vessels/great-lakes-barge.json'),
        coupling: 'itb',
      },
    },
    {
      id: 'hawser-mackinac',
      label: 'Hawser Tow: Mackinac + Superior (90 m wire)',
      tugBarge: {
        tugFile: assetUrl('data/vessels/great-lakes-tug.json'),
        bargeFile: assetUrl('data/vessels/great-lakes-barge.json'),
        coupling: 'hawser',
        hawserLengthM: 90,
      },
    },
    { id: 'mark-v-soc', label: 'US Navy Mark V SOC (82 ft · 50 kt Planing)', file: assetUrl('data/vessels/mark-v-soc.json'), planing: true },
    { id: 'uss-silversides', label: 'USS Silversides SS-236 (312 ft · Gato Submarine)', file: assetUrl('data/vessels/uss-silversides.json') },
    { id: 'ss-badger', label: 'SS Badger (410.5 ft · Lake Michigan Carferry)', file: assetUrl('data/vessels/ss-badger.json') },
    { id: 'tug-minnesota', label: 'Tug Minnesota (64 ft · Damen Stan Tug 1907 ICE)', file: assetUrl('data/vessels/tug-minnesota.json') },
    { id: 'viking-octantis', label: 'Viking Octantis (672.6 ft · Polar Expedition Ship)', file: assetUrl('data/vessels/viking-octantis.json') },
    { id: 'ss-chad', label: 'The SS Chad (14 ft · Chrysler Outboard · Unreasonably Seaworthy)', file: assetUrl('data/vessels/ss-chad.json'), planing: true },
  ] satisfies VesselChoice[],
  defaultVesselId: SIM_CONSTANTS.defaultVesselId,
  portsFile: assetUrl('data/ports/ports.json'),
  bathymetryUrl: assetUrl('data/bathymetry/stclair'),
  spawnId: SIM_CONSTANTS.defaultSpawnId,
  defaultWeatherId: 'auto' as const,
  defaultLoadId: 'loaded' as const,
  defaultWaterLevelId: 'summer' as const,
  timeScales: [...SIM_CONSTANTS.timeScales],
  /** Rudder wheel slew when holding A/D (deg/s). */
  rudderInputRateDeg: SIM_CONSTANTS.rudderInputRateDeg,
  /** Engine order step per W/S press. */
  throttleStep: SIM_CONSTANTS.throttleStep,
  render: {
    maxPixelRatio: 2,
    far: 40_000,
  },
};
