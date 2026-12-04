// Small numeric helpers so the sim has no three.js dependency.

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

/** Wrap angle to (-PI, PI]. */
export function wrapPi(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Wrap angle to [0, 2PI). */
export function wrap2Pi(a: number): number {
  a %= 2 * Math.PI;
  return a < 0 ? a + 2 * Math.PI : a;
}

/** Move `current` toward `target` by at most `maxDelta`. */
export function approach(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxDelta) return target;
  return current + Math.sign(d) * maxDelta;
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Shortest-path angular interpolation. */
export const lerpAngle = (a: number, b: number, t: number): number => a + wrapPi(b - a) * t;
