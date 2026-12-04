// Types shared by the main thread and the sim worker.

import type { LoadConditionId } from '../sim/vessel/Loading';
export type { LoadConditionId };

/** Operator commands for one vessel. */
export interface ControlInput {
  /** Engine order, -1 (full astern) .. 1 (full ahead). Applied to all drive units. */
  throttle: number;
  /** Commanded rudder angle (rad, + starboard). */
  rudder: number;
  /** Bow thruster, -1 (push bow to port) .. 1 (push bow to starboard). */
  thruster: number;
}

export const NEUTRAL_INPUT: ControlInput = { throttle: 0, rudder: 0, thruster: 0 };

export interface DamageSnapshot {
  /** Hull structural integrity (100 = intact, < 85 breaches plating). */
  hullIntegrity: number;
  /** Flooding progress (0 = dry, 1 = foundered). */
  floodFraction: number;
  /** Midship hull-girder stress ratio (|M_mid| / M_allow; 1.0 = 100% design limit). */
  girderStress: number;
  /** True when midship moment is hogging, false when sagging. */
  girderHogging: boolean;
  /** Cumulative structural fatigue (0..100%; 100 triggers midship breakup). */
  structuralFatigue: number;
  isGrounded: boolean;
  isBroken: boolean;
  isSunk: boolean;
}

export interface VesselSnapshot {
  id: string;
  defId: string;
  /** Local ENU position (m). */
  east: number;
  north: number;
  lat: number;
  lon: number;
  /** Heading (rad, clockwise from true north). */
  heading: number;
  /** Body-frame surge / sway (m/s) and yaw rate (rad/s). */
  u: number;
  v: number;
  r: number;
  /** Speed / course over ground. */
  sog: number;
  cog: number;
  /** Vertical motions (m, rad). */
  heave: number;
  pitch: number;
  roll: number;
  /** Active draft (m). */
  draft: number;
  /** Water depth at midship (m below waterline), null if outside loaded bathymetry. */
  depth: number | null;
  /** Minimum underkeel clearance across keel stations (m; <= 0 means touching/aground). */
  ukc: number | null;
  /** Maximum squat sinkage at bow/stern (m, >= 0). */
  squat: number;
  damage: DamageSnapshot;
  /** Actuators. */
  rpm: number[];
  rudder: number[];
  thruster: number;
  input: ControlInput;
}

export type CouplingType = 'itb' | 'atb' | 'hawser';
export type CouplingStatus = 'coupled' | 'warning' | 'disconnected' | 'parted';

export interface CouplingSnapshot {
  type: CouplingType;
  status: CouplingStatus;
  tugId: string;
  bargeId: string;
  /** Normalized load ratio (0..1+, >= 1 exceeds limit). */
  loadRatio: number;
  /** Coupling force magnitude (N): pin thrust/shear or hawser tension. */
  forceN: number;
  /** Relative pitch (tug - barge) in rad (ATB pin articulation). */
  relPitchRad: number;
  /** Cumulative coupling fatigue (0..100%). */
  fatigue: number;
  /** Hawser paid-out wire length & current 3D fairlead distance (m). */
  hawserLengthM?: number;
  hawserSpanM?: number;
}

export interface WorldSnapshot {
  simTime: number;
  timeScale: number;
  paused: boolean;
  weatherId: string;
  hsM: number;
  windKn: number;
  windFromDeg: number;
  waterLevelM: number;
  loadId: LoadConditionId;
  vessels: VesselSnapshot[];
  couplings: CouplingSnapshot[];
}
