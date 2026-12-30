// Shared day/night illumination palette for the Bridge Helm Console.
// Pure module (zero DOM dependencies) so it can be unit-tested in Node.

export type HelmDimMode = 'auto' | 'day' | 'night';

export interface HelmPalette {
  bg: string;
  panelBg: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  port: string;
  stbd: string;
  bug: string;
  warn: string;
  danger: string;
  needle: string;
  grid: string;
  isNight: boolean;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
  alpha?: number,
): string {
  const r = Math.round(lerpNum(a[0], b[0], t));
  const g = Math.round(lerpNum(a[1], b[1], t));
  const bl = Math.round(lerpNum(a[2], b[2], t));
  if (alpha !== undefined) {
    return `rgba(${r},${g},${bl},${alpha.toFixed(2)})`;
  }
  return `rgb(${r},${g},${bl})`;
}

export function resolveHelmNightBlend(dimMode: HelmDimMode, atmosphereNightFactor: number): number {
  if (dimMode === 'day') return 0;
  if (dimMode === 'night') return 1;
  const nf = Number.isFinite(atmosphereNightFactor) ? atmosphereNightFactor : 0;
  return clamp01((nf - 0.25) / 0.5);
}

export function getHelmPalette(nightBlend: number): HelmPalette {
  const t = clamp01(Number.isFinite(nightBlend) ? nightBlend : 0);
  return {
    bg: lerpRgb([8, 18, 28], [18, 6, 8], t, lerpNum(0.88, 0.94, t)),
    panelBg: lerpRgb([11, 24, 38], [26, 8, 10], t, lerpNum(0.92, 0.95, t)),
    border: lerpRgb([140, 196, 232], [205, 76, 58], t, lerpNum(0.28, 0.42, t)),
    text: lerpRgb([232, 241, 247], [255, 166, 138], t),
    muted: lerpRgb([143, 176, 198], [190, 96, 78], t),
    accent: lerpRgb([63, 167, 224], [255, 104, 74], t),
    port: lerpRgb([255, 107, 99], [255, 86, 68], t),
    stbd: lerpRgb([94, 224, 138], [255, 179, 92], t),
    bug: lerpRgb([255, 210, 87], [255, 179, 92], t),
    warn: lerpRgb([255, 210, 87], [255, 179, 92], t),
    danger: lerpRgb([255, 107, 99], [255, 92, 72], t),
    needle: lerpRgb([240, 248, 255], [255, 138, 102], t),
    grid: lerpRgb([160, 205, 235], [220, 92, 72], t, lerpNum(0.2, 0.28, t)),
    isNight: t >= 0.5,
  };
}
