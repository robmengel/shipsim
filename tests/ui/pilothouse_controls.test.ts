import { describe, expect, it } from 'vitest';
import {
  computeControlAngles,
  formatControlTooltip,
  mapHelmDragToRudderRad,
  mapSearchlightDrag,
  mapTelegraphDragToThrottle,
  mapThrusterDragToVal,
  nextAutopilotModeFromSwitch,
  type PilothouseControlVisualState,
} from '../../packages/client/src/render/vessels/pilothouseControls';
import { DEG } from '@shipsim/sim-core/shared/units';

function makeState(
  overrides: Partial<PilothouseControlVisualState> = {},
): PilothouseControlVisualState {
  return {
    rudderCmdRad: 0,
    rudderActRad: 0,
    maxRudderRad: 35 * DEG,
    throttleCmd: 0,
    rpmFrac: [0, 0],
    thruster: 0,
    hornActive: false,
    searchlightOn: false,
    searchlightYawRad: 0,
    searchlightPitchRad: 0,
    autopilotMode: 'stby',
    hasRoute: false,
    ...overrides,
  };
}

describe('pilothouseControls (Milestone 10B)', () => {
  it('computes wheel vs tiller rotations, telegraph split, thruster, horn, searchlight, and autopilot angles', () => {
    const neutral = computeControlAngles('classic_laker', makeState());
    expect(neutral.helmRotationRad).toBeCloseTo(0, 6);
    expect(neutral.telegraphLeverRad).toBeCloseTo(0, 6);
    expect(neutral.thrusterLeverRad).toBeCloseTo(0, 6);
    expect(neutral.hornPullOffsetM).toBe(0);
    expect(neutral.autopilotSwitchRad).toBeCloseTo(-0.55, 5);

    const active = makeState({
      rudderCmdRad: 35 * DEG,
      throttleCmd: 0.6,
      rpmFrac: [0.8, 0.2],
      thruster: -1,
      hornActive: true,
      searchlightOn: true,
      searchlightYawRad: 1.0,
      searchlightPitchRad: -0.2,
      autopilotMode: 'track',
    });
    const laker = computeControlAngles('classic_laker', active);
    const tug = computeControlAngles('tug_360', active);
    expect(Math.abs(laker.helmRotationRad)).toBeGreaterThan(Math.abs(tug.helmRotationRad));
    expect(laker.telegraphLeverRad).toBeLessThan(0);
    expect(laker.telegraphPortLeverRad).not.toBeCloseTo(laker.telegraphStbdLeverRad, 4);
    expect(laker.thrusterLeverRad).toBeGreaterThan(0);
    expect(laker.hornPullOffsetM).toBeGreaterThan(0.05);
    expect(laker.searchlightCrankYawRad).toBeCloseTo(0.85, 5);
    expect(laker.searchlightCrankPitchRad).toBeCloseTo(-0.17, 5);
    expect(laker.autopilotSwitchRad).toBeCloseTo(0.55, 5);

    const hdg = computeControlAngles('modern_panoramic', makeState({ autopilotMode: 'hdg' }));
    expect(hdg.autopilotSwitchRad).toBe(0);
  });

  it('maps pointer drags accurately with clamping and exact 0.1 telegraph steps', () => {
    const maxR = 35 * DEG;
    expect(mapHelmDragToRudderRad(0, 90, maxR)).toBeCloseTo(maxR, 5);
    expect(mapHelmDragToRudderRad(0, -999, maxR)).toBeCloseTo(-maxR, 5);

    expect(mapTelegraphDragToThrottle(0, -55)).toBe(0.5);
    expect(mapTelegraphDragToThrottle(0, 33)).toBe(-0.3);
    expect(mapTelegraphDragToThrottle(0.8, -100)).toBe(1);
    expect(mapTelegraphDragToThrottle(-0.8, 100)).toBe(-1);

    expect(mapThrusterDragToVal(40)).toBeCloseTo(0.5, 5);
    expect(mapThrusterDragToVal(-200)).toBe(-1);

    const aim = mapSearchlightDrag(0, 0, 100, -50);
    expect(aim.yawRad).toBeCloseTo(0.85, 5);
    expect(aim.pitchRad).toBe(0.25);
  });

  it('cycles autopilot mode switch and formats concise tooltips', () => {
    expect(nextAutopilotModeFromSwitch('stby', false)).toBe('hdg');
    expect(nextAutopilotModeFromSwitch('hdg', false)).toBe('stby');
    expect(nextAutopilotModeFromSwitch('hdg', true)).toBe('track');
    expect(nextAutopilotModeFromSwitch('track', true)).toBe('stby');

    const tipState = makeState({
      rudderCmdRad: 12 * DEG,
      throttleCmd: 0.6,
      thruster: -0.5,
      hornActive: true,
      searchlightOn: true,
      autopilotMode: 'hdg',
    });
    expect(formatControlTooltip('helm', tipState)).toContain('STBD 12°');
    expect(formatControlTooltip('telegraph_port', tipState)).toContain('HALF AHD');
    expect(formatControlTooltip('thruster', tipState)).toContain('50% PORT');
    expect(formatControlTooltip('horn', tipState)).toContain('SOUNDING');
    expect(formatControlTooltip('searchlight', tipState)).toContain('ON');
    expect(formatControlTooltip('autopilot', tipState)).toContain('HDG');
  });
});
