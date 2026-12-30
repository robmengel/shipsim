// Pure 3D pilothouse control kinematics, drag-to-command mappings, autopilot cycling,
// and hover tooltip formatting. Zero DOM or Three.js runtime dependencies.

import type { AutopilotMode } from '@shipsim/sim-core/sim/nav/Autopilot';
import { clamp } from '@shipsim/sim-core/sim/core/math';
import { radToDeg } from '@shipsim/sim-core/shared/units';
import { formatTelegraphOrder } from '../../helm/controls/EngineTelegraph';
import type { PilothouseArchetype } from './pilothouseSpec';
import type { WiperMode } from './pilothouseWeather';

export type PilothouseControlId =
  | 'helm'
  | 'telegraph'
  | 'telegraph_port'
  | 'telegraph_stbd'
  | 'thruster'
  | 'horn'
  | 'searchlight'
  | 'autopilot'
  | 'mfd_radar'
  | 'mfd_sounder'
  | 'mfd_ecdis'
  | 'mfd_vhf'
  | 'wiper';

export interface PilothouseControlVisualState {
  rudderCmdRad: number;
  rudderActRad: number;
  maxRudderRad: number;
  throttleCmd: number;
  rpmFrac: readonly number[];
  thruster: number;
  hornActive: boolean;
  searchlightOn: boolean;
  searchlightYawRad: number;
  searchlightPitchRad: number;
  autopilotMode: AutopilotMode;
  hasRoute: boolean;
  wiperMode?: WiperMode;
}

export interface PilothouseControlAngles {
  helmRotationRad: number;
  telegraphLeverRad: number;
  telegraphPortLeverRad: number;
  telegraphStbdLeverRad: number;
  thrusterLeverRad: number;
  hornPullOffsetM: number;
  searchlightCrankYawRad: number;
  searchlightCrankPitchRad: number;
  autopilotSwitchRad: number;
}

const HELM_ROTATION_SCALE: Readonly<Record<PilothouseArchetype, number>> = {
  classic_laker: 2.2 * Math.PI,
  modern_panoramic: 1.25 * Math.PI,
  tug_360: 0.62,
  naval_open: 1.1 * Math.PI,
  conning_tower: 0.95 * Math.PI,
};

export function computeControlAngles(
  archetype: PilothouseArchetype,
  state: PilothouseControlVisualState,
): PilothouseControlAngles {
  const maxR = Math.max(state.maxRudderRad, 0.1);
  const rudderNorm = clamp(state.rudderCmdRad / maxR, -1, 1);
  const helmRotationRad = -rudderNorm * HELM_ROTATION_SCALE[archetype];

  const thr = clamp(state.throttleCmd, -1, 1);
  const telegraphLeverRad = -thr * 1.05;

  const portFrac = Number.isFinite(state.rpmFrac[0]) ? clamp(state.rpmFrac[0]!, -1, 1) : thr;
  const stbdFrac = Number.isFinite(state.rpmFrac[1]) ? clamp(state.rpmFrac[1]!, -1, 1) : portFrac;
  const portDelta = clamp((portFrac - thr) * 0.08, -0.08, 0.08);
  const stbdDelta = clamp((stbdFrac - thr) * 0.08, -0.08, 0.08);

  const thrusterLeverRad = -clamp(state.thruster, -1, 1) * 0.65;
  const hornPullOffsetM = state.hornActive ? 0.095 : 0;
  const searchlightCrankYawRad = clamp(state.searchlightYawRad, -2.35, 2.35) * 0.85;
  const searchlightCrankPitchRad = clamp(state.searchlightPitchRad, -0.55, 0.25) * 0.85;

  const autopilotSwitchRad =
    state.autopilotMode === 'stby' ? -0.55 : state.autopilotMode === 'hdg' ? 0 : 0.55;

  return {
    helmRotationRad,
    telegraphLeverRad,
    telegraphPortLeverRad: telegraphLeverRad - portDelta,
    telegraphStbdLeverRad: telegraphLeverRad - stbdDelta,
    thrusterLeverRad,
    hornPullOffsetM,
    searchlightCrankYawRad,
    searchlightCrankPitchRad,
    autopilotSwitchRad,
  };
}

export function mapHelmDragToRudderRad(
  startRudderRad: number,
  dxPx: number,
  maxRudderRad: number,
): number {
  const maxR = Math.max(maxRudderRad, 0.1);
  return clamp(startRudderRad + (dxPx / 180) * maxR * 2, -maxR, maxR);
}

export function mapTelegraphDragToThrottle(startThrottle: number, dyPx: number): number {
  return Math.round(clamp(startThrottle - dyPx / 110, -1, 1) * 10) / 10;
}

export function mapThrusterDragToVal(dxPx: number): number {
  return clamp(dxPx / 80, -1, 1);
}

export function mapSearchlightDrag(
  startYaw: number,
  startPitch: number,
  dxPx: number,
  dyPx: number,
): { yawRad: number; pitchRad: number } {
  return {
    yawRad: clamp(startYaw + dxPx * 0.0085, -2.35, 2.35),
    pitchRad: clamp(startPitch - dyPx * 0.0055, -0.55, 0.25),
  };
}

export function nextAutopilotModeFromSwitch(
  current: AutopilotMode,
  hasRoute: boolean,
): AutopilotMode {
  if (current === 'stby') return 'hdg';
  if (current === 'hdg') return hasRoute ? 'track' : 'stby';
  return 'stby';
}

export function formatControlTooltip(
  id: PilothouseControlId,
  state: PilothouseControlVisualState,
): string {
  switch (id) {
    case 'helm': {
      const deg = radToDeg(state.rudderCmdRad);
      const txt =
        Math.abs(deg) < 0.5
          ? 'MIDSHIPS'
          : `${deg > 0 ? 'STBD' : 'PORT'} ${Math.abs(deg).toFixed(0)}°`;
      return `HELM · ${txt} (drag ←/→ · dbl-click MID)`;
    }
    case 'telegraph': {
      const ord = formatTelegraphOrder(state.throttleCmd);
      return `TELEGRAPH · ${ord.label} (drag ↑/↓)`;
    }
    case 'telegraph_port': {
      const ord = formatTelegraphOrder(state.throttleCmd);
      return `TELEGRAPH (PORT) · ${ord.label} (drag ↑/↓)`;
    }
    case 'telegraph_stbd': {
      const ord = formatTelegraphOrder(state.throttleCmd);
      return `TELEGRAPH (STBD) · ${ord.label} (drag ↑/↓)`;
    }
    case 'thruster': {
      const pct = Math.round(Math.abs(state.thruster) * 100);
      const txt =
        Math.abs(state.thruster) < 0.02
          ? 'OFF'
          : `${pct}% ${state.thruster > 0 ? 'STBD' : 'PORT'}`;
      return `BOW THRUSTER · ${txt} (drag ←/→)`;
    }
    case 'horn':
      return state.hornActive
        ? 'WHISTLE LANYARD · SOUNDING'
        : 'WHISTLE LANYARD (hold to blow)';
    case 'searchlight':
      return `SEARCHLIGHT · ${state.searchlightOn ? 'ON' : 'OFF'} (click toggle · drag aim)`;
    case 'autopilot':
      return `AUTOPILOT · ${state.autopilotMode.toUpperCase()} (click cycle)`;
    case 'mfd_radar':
      return 'RADAR / ARPA MFD (click open)';
    case 'mfd_sounder':
      return 'DEPTH SOUNDER MFD (click open)';
    case 'mfd_ecdis':
      return 'ECDIS CHART / ROUTE (click open)';
    case 'mfd_vhf':
      return 'VHF MARINE RADIO (click open)';
    case 'wiper': {
      const mode = (state.wiperMode ?? 'off').toUpperCase();
      return `WIPER / SPIN SCREEN · ${mode} (click cycle)`;
    }
  }
}
