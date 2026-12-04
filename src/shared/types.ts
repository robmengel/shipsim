// Types shared by the main thread and the sim worker.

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
  /** Vertical motions — zero until seakeeping lands. */
  heave: number;
  pitch: number;
  roll: number;
  /** Actuators. */
  rpm: number[];
  rudder: number[];
  thruster: number;
  input: ControlInput;
}

export interface WorldSnapshot {
  simTime: number;
  timeScale: number;
  paused: boolean;
  vessels: VesselSnapshot[];
}
