// Seamless inter-lake navigation portals, coordinate reprojection across LAKE_ORIGINS, and spawn lookup.

import type { SavedWorldState } from '../../shared/types';
import { Geo, LAKE_ORIGINS, type LakeId } from './Geo';
import type { PortSpawn } from './Ports';

/**
 * Checks whether a vessel at `(lat, lon)` in `currentLake` has crossed an inter-lake portal.
 * Thresholds include spatial hysteresis so crossing into an adjacent lake will not oscillate back.
 */
export function checkLakeTransition(currentLake: LakeId, lat: number, lon: number): LakeId | null {
  switch (currentLake) {
    case 'erie':
      if (lat >= 41.975 && lon >= -83.24 && lon <= -82.95) return 'stclair';
      if (lat >= 42.868 && lon >= -79.27 && lon <= -79.235) return 'welland';
      return null;
    case 'stclair':
      if (lat <= 41.935 && lon >= -83.24 && lon <= -82.95) return 'erie';
      if (lat >= 43.095 && lon >= -82.58 && lon <= -82.22) return 'huron';
      return null;
    case 'huron':
      if (lat <= 43.04 && lon >= -82.58 && lon <= -82.22) return 'stclair';
      if (lon <= -84.76 && lat >= 45.6 && lat <= 46.1) return 'michigan';
      if (lat >= 46.435 && lat <= 46.55 && lon >= -84.36 && lon <= -84.2) return 'soo';
      return null;
    case 'michigan':
      if (lon >= -84.69 && lat >= 45.6 && lat <= 46.1) return 'huron';
      return null;
    case 'soo':
      if (lon <= -84.595 || (lat >= 46.54 && lon <= -84.5)) return 'superior';
      if (lat <= 46.418 && lon >= -84.36 && lon <= -84.18) return 'huron';
      return null;
    case 'superior':
      if (lon >= -84.555 && lon <= -84.24 && lat >= 46.42 && lat <= 46.525) return 'soo';
      return null;
    case 'ontario':
      if (lat <= 43.242 && lon >= -79.235 && lon <= -79.2) return 'welland';
      return null;
    case 'welland':
      if (lat >= 43.255 && lon >= -79.245 && lon <= -79.195) return 'ontario';
      if (lat <= 42.855 && lon >= -79.275 && lon <= -79.23) return 'erie';
      return null;
    default:
      return null;
  }
}

/**
 * Validates whether an actor at `(lat, lon)` in `fromLake` is inside (or within ~2 km of) the portal boundary into `toLake`.
 */
export function isValidPortalHandoff(
  fromLake: LakeId,
  toLake: LakeId,
  lat: number,
  lon: number,
  marginDeg = 0.02,
): boolean {
  if (fromLake === toLake) return false;
  if (checkLakeTransition(fromLake, lat, lon) === toLake) return true;
  for (const dLat of [-marginDeg, 0, marginDeg]) {
    for (const dLon of [-marginDeg, 0, marginDeg]) {
      if (checkLakeTransition(fromLake, lat + dLat, lon + dLon) === toLake) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Reprojects saved player vessel/tug-barge coordinates from `fromLake` into `toLake`'s local ENU frame.
 * Secondary unit hulls preserve their exact metric offset from the primary hull so notch couplings stay locked.
 */
export function reprojectSavedWorldState(saved: SavedWorldState, fromLake: LakeId, toLake: LakeId): SavedWorldState {
  if (fromLake === toLake || saved.vessels.length === 0) return saved;
  const fromGeo = new Geo(LAKE_ORIGINS[fromLake]);
  const toGeo = new Geo(LAKE_ORIGINS[toLake]);
  const primary = saved.vessels.find((v) => v.id === 'player') ?? saved.vessels[0]!;
  const [nextPrimaryE, nextPrimaryN] = toGeo.toLocal(fromGeo.toLatLon(primary.east, primary.north));

  const vessels = saved.vessels.map((v) => {
    if (v === primary) {
      return { ...v, east: nextPrimaryE, north: nextPrimaryN };
    }
    return {
      ...v,
      east: nextPrimaryE + (v.east - primary.east),
      north: nextPrimaryN + (v.north - primary.north),
    };
  });

  const { locks: _droppedLocks, mooredBerthId: _droppedBerth, ...rest } = saved;
  return { ...rest, vessels };
}

/** Reprojects charted wake trail coordinates from `fromLake` into `toLake`'s local ENU frame. */
export function reprojectTrail(
  trail: readonly [number, number][],
  fromLake: LakeId,
  toLake: LakeId,
): [number, number][] {
  if (fromLake === toLake) return trail.map(([e, n]) => [e, n]);
  const fromGeo = new Geo(LAKE_ORIGINS[fromLake]);
  const toGeo = new Geo(LAKE_ORIGINS[toLake]);
  return trail.map(([e, n]) => toGeo.toLocal(fromGeo.toLatLon(e, n)));
}

/** Returns the closest configured PortSpawn belonging to `lake` from `(lat, lon)`. */
export function findNearestSpawnInLake(
  spawns: readonly PortSpawn[],
  lake: LakeId,
  lat: number,
  lon: number,
): PortSpawn | undefined {
  const candidates = spawns.filter((s) => s.lake === lake);
  if (candidates.length === 0) return undefined;
  const geo = new Geo(LAKE_ORIGINS[lake]);
  const [pe, pn] = geo.toLocal({ lat, lon });
  let best = candidates[0]!;
  let bestDist2 = Infinity;
  for (const s of candidates) {
    const [se, sn] = geo.toLocal({ lat: s.lat, lon: s.lon });
    const d2 = (se - pe) ** 2 + (sn - pn) ** 2;
    if (d2 < bestDist2) {
      bestDist2 = d2;
      best = s;
    }
  }
  return best;
}
