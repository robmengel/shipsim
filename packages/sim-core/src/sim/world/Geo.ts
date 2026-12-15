// Lat/lon <-> local ENU tangent plane. One origin per lake keeps coordinates small
// (good float32 precision on the GPU). Equirectangular is plenty accurate at lake scale.

const R_EARTH = 6_371_000;
const D2R = Math.PI / 180;

export interface LatLon {
  lat: number;
  lon: number;
}

export const LAKE_ORIGINS = {
  stclair: { lat: 42.45, lon: -82.7 },
  soo: { lat: 46.5026, lon: -84.349 },
  superior: { lat: 47.7, lon: -87.5 },
  michigan: { lat: 43.9, lon: -87.1 },
  huron: { lat: 44.8, lon: -82.4 },
  erie: { lat: 42.2, lon: -81.2 },
  ontario: { lat: 43.7, lon: -77.9 },
  welland: { lat: 43.05, lon: -79.22 },
} satisfies Record<string, LatLon>;

export type LakeId = keyof typeof LAKE_ORIGINS;

export class Geo {
  private readonly cosLat0: number;

  constructor(readonly origin: LatLon) {
    this.cosLat0 = Math.cos(origin.lat * D2R);
  }

  /** Returns [east, north] in metres. */
  toLocal(p: LatLon): [number, number] {
    const east = (p.lon - this.origin.lon) * D2R * R_EARTH * this.cosLat0;
    const north = (p.lat - this.origin.lat) * D2R * R_EARTH;
    return [east, north];
  }

  toLatLon(east: number, north: number): LatLon {
    return {
      lat: this.origin.lat + north / R_EARTH / D2R,
      lon: this.origin.lon + east / (R_EARTH * this.cosLat0) / D2R,
    };
  }
}
