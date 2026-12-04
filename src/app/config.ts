// Global tunables.

export const CONFIG = {
  lake: 'stclair' as const,
  vesselFile: '/data/vessels/clair-runner.json',
  portsFile: '/data/ports/ports.json',
  spawnId: 'stclair-channel-sw',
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
