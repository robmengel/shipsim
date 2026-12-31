// Schema for vessel JSON files in public/data/vessels/.
//
// Hydrodynamics follow the MMG standard method (Yasukawa & Yoshimura, 2015).
// Non-dimensionalisation: forces by 0.5*rho*L*d*U^2, moments by 0.5*rho*L^2*d*U^2,
// v' = v/U, r' = r*L/U. Body axes: x forward, y starboard, yaw positive clockwise
// (bow to starboard) — matches nautical heading.

export interface HullDimensions {
  /** Length between perpendiculars (m). */
  length: number;
  beam: number;
  /** Active draft (m). */
  draft: number;
  /** Original full-load design draft (m), preserved across load changes. */
  designDraft?: number;
  /** Moulded depth, keel to main deck (m). */
  depth: number;
  blockCoefficient: number;
}

export interface ResistanceDef {
  /** Wetted surface area (m^2). */
  wettedArea: number;
  /** Total resistance coefficient based on wetted area. */
  Ct: number;
  /** Multiplier on resistance when moving astern. */
  asternFactor: number;
}

/** Non-dimensional MMG hull coefficients. */
export interface MmgHullCoefficients {
  /** Added masses / inertia (non-dim). */
  mx: number;
  my: number;
  Jz: number;
  Xvv: number;
  Xvr: number;
  Xrr: number;
  Xvvvv: number;
  Yv: number;
  Yr: number;
  Yvvv: number;
  Yvvr: number;
  Yvrr: number;
  Yrrr: number;
  Nv: number;
  Nr: number;
  Nvvv: number;
  Nvvr: number;
  Nvrr: number;
  Nrrr: number;
}

export interface PropellerDef {
  diameter: number;
  maxRpm: number;
  /** Max rate of change of shaft speed (rpm/s). */
  rpmRate: number;
  /** KT(J) = k0 + k1*J + k2*J^2 */
  kt: [number, number, number];
  wakeFraction: number;
  thrustDeduction: number;
  /** KT multiplier when running astern. */
  asternFactor: number;
}

export interface RudderDef {
  area: number;
  span: number;
  aspectRatio: number;
  maxAngleDeg: number;
  rateDegPerSec: number;
  /** Non-dim longitudinal position (x/L, midship = 0, negative aft). */
  xR: number;
  /** MMG rudder/hull interaction coefficients. */
  tR: number;
  aH: number;
  xH: number;
  epsilon: number;
  kappa: number;
  lR: number;
  gammaR: number;
}

export interface DriveUnitDef {
  /** Lateral offset from centreline (m, + starboard). */
  y: number;
  propeller: PropellerDef;
  rudder: RudderDef;
}

export interface ThrusterDef {
  /** Longitudinal position from midship (m, + forward). */
  x: number;
  /** Max thrust (N). */
  maxThrust: number;
  /** Seconds from zero to full. */
  rampTime: number;
  /** Speed (m/s) at which effectiveness falls to 50%. */
  fadeSpeed: number;
}

export interface VisualDef {
  style:
    | 'laker'
    | 'fitzgerald'
    | 'wilfred-sykes'
    | 'tug'
    | 'barge'
    | 'tregurtha'
    | 'mark-v'
    | 'silversides'
    | 'ss-badger'
    | 'tug-minnesota'
    | 'viking-octantis'
    | 'ss-chad'
    | 'rec-sloop'
    | 'rec-ketch'
    | 'rec-cruiser'
    | 'rec-yacht'
    | 'rec-trawler'
    | 'rec-runabout'
    | 'rec-fishing'
    | 'rec-pontoon';
  hullColor: string;
  bottomColor: string;
  deckColor: string;
  houseColor: string;
  stackColor: string;
  trimColor?: string;
  stackBandColor?: string;
  hatchCount?: number;
  notch?: { depth: number; halfWidth: number };
}

export interface StructuralDef {
  /** Allowable midship wave bending moment (MN*m). Derived from L/D if omitted. */
  designBendingMomentMNm?: number;
  fatigueLimit?: number;
}

export interface WindageDef {
  frontalArea?: number;
  lateralArea?: number;
}

export type HullRegime = 'displacement' | 'semi-displacement' | 'planing';

export interface PlaningDef {
  /** Hull hydrodynamic regime; defaults to 'displacement' unless specified. */
  regime?: HullRegime;
  /** Bottom deadrise angle at mid-to-aft planing surface (deg, default 14). */
  deadriseDeg?: number;
  /** Planing chine beam (m, defaults to dimensions.beam * 0.92). */
  chineBeamM?: number;
  /** Dynamic lift coefficient multiplier (default 1.0). */
  liftFactor?: number;
}

export interface SubmersibleDef {
  /** Maximum trim-submergence sinkage below design surface waterline (m). */
  maxSubmergeDepthM: number;
  /** Vertical ballast dive/surface rate (m/s). */
  diveRateMs: number;
}

export interface TorpedoArmamentDef {
  bowTubes: number;
  sternTubes: number;
  totalAmmo: number;
  bowLaunchX: number;
  sternLaunchX: number;
  tubeLateralM: number;
  speedMs: number;
  maxRangeM: number;
  runDepthM: number;
  reloadTimeS: number;
  fireIntervalS: number;
  warheadBreachAreaM2: number;
  warheadHullDamage: number;
  warheadImpulseNs: number;
}

export interface SeaworthinessDef {
  /** Multiplier on wave added resistance (default 1.0). */
  waveResistanceScale?: number;
  /** Multiplier on wave-induced pitch and roll forcing (default 1.0). */
  motionAttenuation?: number;
  /** Additive roll damping ratio (default 0). */
  extraRollDamping?: number;
  /** Multiplier on aerodynamic wind forces (default 1.0). */
  windForceScale?: number;
  /** Multiplier on inter-vessel wake forces (default 1.0). */
  wakeForceScale?: number;
  /** Extra heave crest lift fraction of Hs, capped at 0.38 m (default 0). */
  buoyantCrestBias?: number;
  /** Static visual/buoyant ride height offset above waterline (m, default 0). */
  rideHeightOffsetM?: number;
  /** Surface-tracking blend [0..0.95] reducing Smith attenuation & draft lag (default 0). */
  surfaceTracking?: number;
  /** Multiplier on hull damage from grounding, waves, collisions, and torpedoes (default 1.0). */
  damageScale?: number;
  /** When true, prevents hull breakup, fatigue, flooding, and sinking. */
  unsinkable?: boolean;
}

export interface VesselDefinition {
  id: string;
  name: string;
  description?: string;
  hullType?: HullRegime;
  planing?: PlaningDef;
  submersible?: SubmersibleDef;
  torpedoes?: TorpedoArmamentDef;
  seaworthiness?: SeaworthinessDef;
  dimensions: HullDimensions;
  /** Yaw radius of gyration as a fraction of length. */
  gyrationRadiusFrac: number;
  resistance: ResistanceDef;
  mmg: MmgHullCoefficients;
  driveUnits: DriveUnitDef[];
  bowThruster?: ThrusterDef;
  structural?: StructuralDef;
  windage?: WindageDef;
  visual: VisualDef;
}
