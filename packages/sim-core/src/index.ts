export {
  Environment,
  FOG_VISIBILITY_IDS,
  TIME_OF_DAY_IDS,
  computeNightFactor,
  computeSolarElevationDeg,
  computeSolarHour,
  computeVisibilityM,
  isValidFogVisibilityId,
  isValidTimeOfDayId,
  resolveFogCategory,
  resolveTimeOfDay,
  type AtmosphereConfig,
  type AtmosphereState,
  type CoreFogVisibilityId,
  type CoreTimeOfDayId,
  type FogVisibilityId,
  type TimeOfDayId,
} from './sim/environment/Environment';
export * from './sim/environment/Weather';
export { World } from './sim/World';
export {
  MODERATE_SEAWORTHY_REC_IDS,
  RECREATIONAL_MAX_HS_M,
  RECREATIONAL_MAX_WIND_KN,
  RECREATIONAL_NPC_VESSELS,
  isRecreationalBoatingWeather,
  isRecreationalNpcVesselId,
  targetRecreationalNpcCount,
} from './sim/npc/RecreationalVessels';
export { TorpedoSystem, type TorpedoFireResult } from './sim/weapons/TorpedoSystem';
export {
  HeadingAutopilot,
  type AutopilotInput,
  type AutopilotMode,
  type AutopilotSnapshot,
  type AutopilotStatus,
  type AutopilotVesselProfile,
} from './sim/nav/Autopilot';
export {
  EMPTY_ROUTE_GUIDANCE,
  METERS_PER_NM,
  RoutePlanner,
  buildChannelRouteWaypoints,
  formatEtaShort,
  type RouteGuidanceInput,
  type RouteGuidanceSnapshot,
  type RouteLegMetrics,
  type RouteWaypoint,
  type SerializedRouteWaypoint,
} from './sim/nav/RoutePlanner';
export {
  DEFAULT_ARPA_GUARD,
  EMPTY_ARPA_RESULT,
  RADAR_RANGES_NM,
  collectArpaContacts,
  computeArpaTarget,
  evaluateArpa,
  type ArpaContactInput,
  type ArpaEvaluationResult,
  type ArpaGuardConfig,
  type ArpaOwnShip,
  type ArpaTargetMetrics,
  type ArpaThreatLevel,
  type ArpaVectorMode,
  type RadarRangeNm,
} from './sim/nav/Arpa';
export {
  DepthSounderModel,
  EMPTY_SOUNDER_SNAPSHOT,
  SOUNDER_ALARM_PRESETS_FT,
  SOUNDER_SCALES_FT,
  resolveSounderScaleFt,
  type DepthSample,
  type ForwardSoundingPoint,
  type ShoalAlarmState,
  type SounderRangeMode,
  type SounderScaleFt,
  type SounderSnapshot,
  type SounderUpdateInput,
} from './sim/nav/DepthSounderModel';
export {
  EMPTY_VHF_SNAPSHOT,
  GREAT_LAKES_VHF_ZONES,
  VHF_CHANNELS,
  VHF_CHANNEL_META,
  VhfRadioModel,
  defaultVhfChannelForLake,
  formatBoundDirection,
  type VhfCategory,
  type VhfChannel,
  type VhfChannelInfo,
  type VhfMessage,
  type VhfPriority,
  type VhfSnapshot,
  type VhfUpdateInput,
  type VhfZoneSpec,
} from './sim/nav/VhfRadioModel';
export {
  WELLAND_FLIGHT_CHAMBER_T_M,
  WELLAND_LOCK_CONFIG,
  WELLAND_LOCK_IDS,
  WELLAND_LOCK_SPECS,
  WELLAND_STEP_PLANES,
  queryWellandWorldPoolSurfaceY,
} from './sim/locks/WellandLocksSpec';
export { Geo, LAKE_ORIGINS, type LakeId, type LatLon } from './sim/world/Geo';
export {
  DEFAULT_BERTHS,
  getBerthIndexById,
  getBerthsForLake,
  type BerthFacilityKind,
  type CommodityId,
  type PortBerthSpec,
  type PortsFile,
  type PortSpawn,
} from './sim/world/Ports';
export { BerthSystem } from './sim/berths/BerthSystem';
export * from './sim/cargo/Commodities';
export { CargoTransferSystem, MIN_CARGO_LOAD_UKC_M, type CargoActionResult } from './sim/cargo/CargoTransferSystem';
export * from './sim/contracts/ContractTypes';
export * from './sim/contracts/ContractGenerator';
export { ContractManager, type ContractActionResult } from './sim/contracts/ContractManager';
export * from './sim/challenges/ChallengeTypes';
export * from './sim/challenges/ChallengeScoring';
export { ChallengeEvaluator } from './sim/challenges/ChallengeEvaluator';
export * from './sim/challenges/ShareCodec';
export {
  checkLakeTransition,
  findNearestSpawnInLake,
  isValidPortalHandoff,
  reprojectSavedWorldState,
  reprojectTrail,
} from './sim/world/LakeTransitions';
export { DepthField, type BathymetryInsetManifest, type BathymetryManifest, type GridBounds } from './sim/bathymetry/DepthField';
export { TileLoader } from './sim/bathymetry/TileLoader';
export type { BathymetrySource } from './sim/bathymetry/BathymetrySource';
export { FixedStep } from './sim/core/FixedStep';
export { LAKE_LABELS, SIM_CONSTANTS } from './shared/constants';
export * from './shared/events';
export * from './shared/logbook';
export * from './shared/units';
export * from './shared/types';
export * from './shared/messages';
export * from './protocol/wire';
export * from './protocol/SimSessionTransport';
