// Global tunables.

export interface VesselChoice {
  id: string;
  label: string;
  file: string;
}

export const CONFIG = {
  lake: 'stclair' as const,
  vessels: [
    { id: 'huron-carrier', label: 'MV Huron Carrier (500 ft · 18 ft draft)', file: '/data/vessels/huron-carrier.json' },
    { id: 'clair-runner', label: 'MV Clair Runner (200 ft · 6 ft draft)', file: '/data/vessels/clair-runner.json' },
    { id: 'edmund-fitzgerald', label: 'SS Edmund Fitzgerald (729 ft · 24.5 ft draft)', file: '/data/vessels/edmund-fitzgerald.json' },
  ] satisfies VesselChoice[],
  defaultVesselId: 'huron-carrier',
  portsFile: '/data/ports/ports.json',
  bathymetryUrl: '/data/bathymetry/stclair',
  spawnId: 'stclair-windmill-pt',
  defaultWeatherId: 'moderate' as const,
  timeScales: [1, 2, 4, 8, 16],
  /** Rudder wheel slew when holding A/D (deg/s). */
  rudderInputRateDeg: 20,
  /** Engine order step per W/S press. */
  throttleStep: 0.1,
  render: {
    maxPixelRatio: 2,
    far: 40_000,
  },
};
