// Unit helpers. The sim is SI internally; convert only at the UI boundary.

export const KNOT = 0.514444; // m/s
export const FOOT = 0.3048; // m
export const DEG = Math.PI / 180;

/** Great Lakes are fresh water. */
export const RHO_FRESH = 1000; // kg/m^3
export const G = 9.80665; // m/s^2

export const msToKn = (v: number): number => v / KNOT;
export const knToMs = (v: number): number => v * KNOT;
export const mToFt = (m: number): number => m / FOOT;
export const ftToM = (ft: number): number => ft * FOOT;
export const degToRad = (d: number): number => d * DEG;
export const radToDeg = (r: number): number => r / DEG;
