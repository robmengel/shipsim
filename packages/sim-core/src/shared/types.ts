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
  lengthM: number;
  beamM: number;
  isNpc?: boolean;
  ownerName?: string;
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
  /** Local pool / lock water surface elevation above lower datum (m). */
  surfaceY: number;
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

export type LockId = 'poe' | 'macarthur' | 'chicago';
export type LockDirection = 'downbound' | 'upbound';
export type LockSignal = 'red' | 'amber' | 'green';
export type LockPhase =
  | 'idle'
  | 'equalizing_entry'
  | 'opening_entry'
  | 'ready_enter'
  | 'closing_entry'
  | 'transferring'
  | 'opening_exit'
  | 'ready_exit';

export interface LockChamberSnapshot {
  id: LockId;
  name: string;
  lengthM: number;
  widthM: number;
  sillDepthM: number;
  tCenterM: number;
  stopMarginM: number;
  phase: LockPhase;
  direction: LockDirection;
  /** Chamber water surface elevation above lower pool (0..6.40 m). */
  waterElevationM: number;
  /** 0 = closed, 1 = fully open in wall recesses. */
  westGateOpen: number;
  eastGateOpen: number;
  westSignal: LockSignal;
  eastSignal: LockSignal;
  /** 0..1 progress of current gate/fill/empty step. */
  progress: number;
  /** Remaining seconds at 1x sim speed for current timed phase. */
  remainingS: number;
  moored: boolean;
}

export interface LockClearanceSnapshot {
  lockId: LockId;
  fits: boolean;
  fitReason?: string;
  /** Signed longitudinal position of ship center in lock frame (m). */
  sCenterM: number;
  /** Lateral offset from lock centerline (m, + right/south when downbound). */
  tOffsetM: number;
  /** Clearances to port & starboard lock walls (m; negative = rubbing/wall contact). */
  portClearanceM: number;
  stbdClearanceM: number;
  /** Distance from bow to forward stop stripe & stern to aft stop stripe (m; > 0 = inside box). */
  fwdStopMarginM: number;
  aftStopMarginM: number;
  insideChamber: boolean;
  insideStopBox: boolean;
  canMoor: boolean;
  canCastOff: boolean;
  approachSpeedMs: number;
  wallContact: boolean;
  gateStrike: boolean;
  /** Distance from lock center (m). */
  distToLockM: number;
}

export interface LockComplexSnapshot {
  complexId: 'soo' | 'chicago';
  title: string;
  irlNote: string;
  originEast: number;
  originNorth: number;
  originHeadingDeg: number;
  westPoolM: number;
  eastPoolM: number;
  upperPoolM: number;
  lowerPoolM: number;
  posDirLabel: string;
  negDirLabel: string;
  hudRevealDistM: number;
  /** Simulated full transfer duration at 1x. */
  transferDurationS: number;
  activeLockId: LockId;
  locks: LockChamberSnapshot[];
  clearance: LockClearanceSnapshot | null;
  /** World ENU endpoints [shipE, shipN, shipY, bollardE, bollardN, bollardY] for 3D mooring lines when moored. */
  mooringLines: [number, number, number, number, number, number][];
}

export interface AisContactSnapshot {
  id: string;
  netId?: number;
  defId: string;
  ownerName?: string;
  isNpc?: boolean;
  isSelf?: boolean;
  isBarge?: boolean;
  east: number;
  north: number;
  cog: number;
  sog: number;
  lengthM: number;
  beamM: number;
  isGrounded?: boolean;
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
  locks?: LockComplexSnapshot;
  aisContacts?: AisContactSnapshot[];
}

export interface SavedVesselState {
  id: string;
  east: number;
  north: number;
  psi: number;
  u: number;
  v: number;
  r: number;
  rpm: number[];
  rudder: number[];
  thruster: number;
  input: ControlInput;
  damage: DamageSnapshot;
}

export interface SavedCouplingState {
  status: CouplingStatus;
  fatigue: number;
}

export interface SavedLockChamberState {
  id: LockId;
  phase: LockPhase;
  direction: LockDirection;
  waterElevationM: number;
  westGateOpen: number;
  eastGateOpen: number;
  progress: number;
  moored: boolean;
}

export interface SavedLockComplexState {
  activeLockId: LockId;
  chambers: SavedLockChamberState[];
}

export interface SavedWorldState {
  simTime: number;
  vessels: SavedVesselState[];
  coupling?: SavedCouplingState;
  locks?: SavedLockComplexState;
}
