// Procedural CanvasTexture + bumpMap suite for all 5 pilothouse cabin archetypes.
// Zero external assets; strictly guarded against missing DOM so headless Node runs emit zero warnings.

import * as THREE from 'three';
import type { PilothouseArchetype, PilothousePalette } from './pilothouseSpec';

interface CanvasPair {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

function makeCanvas(w: number, h: number): CanvasPair | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

function makeRng(seedInit: number): () => number {
  let s = seedInit >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function toTexture(
  canvas: HTMLCanvasElement,
  opts: { repeatX?: number; repeatY?: number; srgb?: boolean } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (opts.repeatX !== undefined || opts.repeatY !== undefined) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(opts.repeatX ?? 1, opts.repeatY ?? 1);
  }
  tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Conditional material spread helper so undefined textures never trigger Three.js warnings. */
export function matTexSpread(
  tex: THREE.Texture | null,
  bumpTex?: THREE.Texture | null,
  bumpScale = 0.015,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (tex) out.map = tex;
  if (bumpTex) {
    out.bumpMap = bumpTex;
    out.bumpScale = bumpScale;
  }
  return out;
}

function drawWoodGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseHex: string,
  darkAlpha: number,
  seed: number,
  vertical = false,
): void {
  const rng = makeRng(seed);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  const count = vertical ? w : h;
  for (let i = 0; i < count; i += 2) {
    const shade = (rng() - 0.45) * darkAlpha;
    ctx.strokeStyle =
      shade >= 0
        ? `rgba(255,214,165,${(shade * 0.55).toFixed(3)})`
        : `rgba(18,8,2,${(-shade).toFixed(3)})`;
    ctx.lineWidth = 1 + rng() * 1.4;
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(i, 0);
      for (let y = 0; y <= h; y += 32) {
        ctx.lineTo(i + Math.sin(y * 0.05 + i * 0.12) * 1.6, y);
      }
    } else {
      ctx.moveTo(0, i);
      for (let x = 0; x <= w; x += 32) {
        ctx.lineTo(x, i + Math.sin(x * 0.05 + i * 0.12) * 1.6);
      }
    }
    ctx.stroke();
  }
}

function buildDeckPair(
  archetype: PilothouseArchetype,
  palette: PilothousePalette,
): { map: THREE.CanvasTexture | null; bump: THREE.CanvasTexture | null } {
  const col = makeCanvas(256, 256);
  const bmp = makeCanvas(256, 256);
  if (!col || !bmp) return { map: null, bump: null };
  const c = col.ctx;
  const b = bmp.ctx;
  const rng = makeRng(104729);

  if (archetype === 'classic_laker' || archetype === 'conning_tower') {
    const base = archetype === 'classic_laker' ? '#6a4b2b' : palette.deck;
    drawWoodGrain(c, 256, 256, base, 0.24, archetype === 'classic_laker' ? 202 : 303, true);
    b.fillStyle = '#c8c8c8';
    b.fillRect(0, 0, 256, 256);
    const plankW = archetype === 'conning_tower' ? 24 : 32;
    for (let x = 0; x < 256; x += plankW) {
      // Alternating plank warmth
      c.fillStyle = rng() > 0.5 ? 'rgba(255,215,170,0.06)' : 'rgba(0,0,0,0.07)';
      c.fillRect(x + 2, 0, plankW - 4, 256);
      // Dark caulked seam / grating slot
      c.fillStyle = archetype === 'conning_tower' ? '#17191c' : '#1e130b';
      c.fillRect(x, 0, archetype === 'conning_tower' ? 5 : 2, 256);
      b.fillStyle = '#202020';
      b.fillRect(x, 0, archetype === 'conning_tower' ? 5 : 2, 256);
      // Butt joints & brass plug dots
      const jointY = Math.floor(rng() * 190) + 32;
      c.fillStyle = '#24170c';
      c.fillRect(x, jointY, plankW, 2);
      b.fillStyle = '#303030';
      b.fillRect(x, jointY, plankW, 2);
      if (archetype === 'classic_laker') {
        c.fillStyle = 'rgba(20,12,6,0.45)';
        c.fillRect(x + 6, jointY - 6, 3, 3);
        c.fillRect(x + plankW - 9, jointY - 6, 3, 3);
        c.fillRect(x + 6, jointY + 5, 3, 3);
        c.fillRect(x + plankW - 9, jointY + 5, 3, 3);
      }
    }
  } else if (archetype === 'modern_panoramic') {
    c.fillStyle = palette.deck;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#606060';
    b.fillRect(0, 0, 256, 256);
    // Ribbed marine non-skid bridge matting
    for (let y = 0; y < 256; y += 8) {
      c.fillStyle = 'rgba(255,255,255,0.04)';
      c.fillRect(0, y, 256, 3);
      c.fillStyle = 'rgba(0,0,0,0.28)';
      c.fillRect(0, y + 4, 256, 2);
      b.fillStyle = '#d4d4d4';
      b.fillRect(0, y, 256, 3);
      b.fillStyle = '#383838';
      b.fillRect(0, y + 4, 256, 2);
    }
    // Subtle tile seam crosshairs
    c.strokeStyle = 'rgba(0,0,0,0.34)';
    c.lineWidth = 2;
    c.strokeRect(1, 1, 254, 254);
    b.strokeStyle = '#202020';
    b.strokeRect(1, 1, 254, 254);
  } else {
    // tug_360 & naval_open: industrial diamond-tread plate
    c.fillStyle = palette.deck;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#5a5a5a';
    b.fillRect(0, 0, 256, 256);
    const step = 16;
    for (let y = 0; y < 256; y += step) {
      for (let x = 0; x < 256; x += step) {
        const horiz = ((x / step) + (y / step)) % 2 === 0;
        for (const [ctx2, fill] of [
          [c, 'rgba(210,224,236,0.12)'],
          [b, '#efefef'],
        ] as const) {
          ctx2.save();
          ctx2.translate(x + step * 0.5, y + step * 0.5);
          ctx2.rotate(horiz ? Math.PI * 0.25 : -Math.PI * 0.25);
          ctx2.fillStyle = fill;
          ctx2.fillRect(-5, -1.7, 10, 3.4);
          ctx2.restore();
        }
      }
    }
    // Panel seam
    c.strokeStyle = 'rgba(0,0,0,0.35)';
    c.lineWidth = 2;
    c.strokeRect(1, 1, 254, 254);
  }

  return {
    map: toTexture(col.canvas, { repeatX: 4, repeatY: 3 }),
    bump: toTexture(bmp.canvas, { repeatX: 4, repeatY: 3, srgb: false }),
  };
}

function buildWallPair(
  archetype: PilothouseArchetype,
  palette: PilothousePalette,
): { map: THREE.CanvasTexture | null; bump: THREE.CanvasTexture | null } {
  const col = makeCanvas(256, 256);
  const bmp = makeCanvas(256, 256);
  if (!col || !bmp) return { map: null, bump: null };
  const c = col.ctx;
  const b = bmp.ctx;
  const rng = makeRng(44917);

  if (archetype === 'classic_laker') {
    drawWoodGrain(c, 256, 256, palette.lowerWall, 0.26, 515, true);
    b.fillStyle = '#909090';
    b.fillRect(0, 0, 256, 256);
    // Vertical stile-and-rail wainscotting panels
    for (let x = 0; x < 256; x += 64) {
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.fillRect(x, 0, 64, 16);
      c.fillRect(x, 240, 64, 16);
      c.strokeStyle = 'rgba(20,10,4,0.65)';
      c.lineWidth = 3;
      c.strokeRect(x + 8, 22, 48, 212);
      c.strokeStyle = 'rgba(255,212,155,0.16)';
      c.lineWidth = 1.5;
      c.strokeRect(x + 11, 25, 42, 206);
      b.strokeStyle = '#383838';
      b.lineWidth = 3;
      b.strokeRect(x + 8, 22, 48, 212);
      b.fillStyle = '#c8c8c8';
      b.fillRect(x + 12, 26, 40, 204);
    }
  } else if (archetype === 'modern_panoramic') {
    c.fillStyle = palette.lowerWall;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#808080';
    b.fillRect(0, 0, 256, 256);
    // Brushed satin architectural composite cladding
    for (let y = 0; y < 256; y += 2) {
      c.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.035)';
      c.fillRect(0, y, 256, 1);
    }
    for (const x of [0, 128]) {
      c.fillStyle = 'rgba(0,0,0,0.42)';
      c.fillRect(x, 0, 3, 256);
      b.fillStyle = '#282828';
      b.fillRect(x, 0, 3, 256);
    }
    c.fillStyle = 'rgba(130,175,205,0.08)';
    c.fillRect(0, 12, 256, 2);
  } else if (archetype === 'conning_tower') {
    c.fillStyle = palette.lowerWall;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#888888';
    b.fillRect(0, 0, 256, 256);
    // Subtle weathering blotches
    for (let i = 0; i < 60; i++) {
      c.fillStyle = rng() > 0.5 ? 'rgba(25,22,18,0.09)' : 'rgba(210,218,224,0.04)';
      const s = 12 + rng() * 34;
      c.fillRect(rng() * 256, rng() * 256, s, s);
    }
    // Riveted steel plate seams
    for (const y of [0, 128]) {
      c.fillStyle = 'rgba(15,18,20,0.5)';
      c.fillRect(0, y, 256, 3);
      b.fillStyle = '#282828';
      b.fillRect(0, y, 256, 3);
      for (let x = 10; x < 256; x += 20) {
        c.fillStyle = 'rgba(230,235,240,0.22)';
        c.beginPath();
        c.arc(x, y + 10, 2.2, 0, Math.PI * 2);
        c.fill();
        b.fillStyle = '#f0f0f0';
        b.beginPath();
        b.arc(x, y + 10, 2.2, 0, Math.PI * 2);
        b.fill();
      }
    }
  } else {
    // tug_360 & naval_open: industrial hammer-tone aluminum plates + fasteners
    c.fillStyle = palette.lowerWall;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#7e7e7e';
    b.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 240; i++) {
      const rx = rng() * 256;
      const ry = rng() * 256;
      const rr = 1.5 + rng() * 2.5;
      c.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
      c.fillRect(rx, ry, rr, rr);
      b.fillStyle = rng() > 0.5 ? '#969696' : '#686868';
      b.fillRect(rx, ry, rr, rr);
    }
    for (const x of [0, 128]) {
      c.fillStyle = 'rgba(0,0,0,0.38)';
      c.fillRect(x, 0, 2, 256);
      b.fillStyle = '#303030';
      b.fillRect(x, 0, 2, 256);
      for (let y = 16; y < 256; y += 36) {
        c.fillStyle = 'rgba(200,210,220,0.22)';
        c.fillRect(x + 6, y, 3, 3);
        b.fillStyle = '#e0e0e0';
        b.fillRect(x + 6, y, 3, 3);
      }
    }
  }

  return {
    map: toTexture(col.canvas, { repeatX: 3, repeatY: 1 }),
    bump: toTexture(bmp.canvas, { repeatX: 3, repeatY: 1, srgb: false }),
  };
}

function buildConsolePair(
  archetype: PilothouseArchetype,
  palette: PilothousePalette,
): { map: THREE.CanvasTexture | null; bump: THREE.CanvasTexture | null } {
  const col = makeCanvas(256, 256);
  const bmp = makeCanvas(256, 256);
  if (!col || !bmp) return { map: null, bump: null };
  const c = col.ctx;
  const b = bmp.ctx;
  const rng = makeRng(88211);

  if (archetype === 'classic_laker') {
    drawWoodGrain(c, 256, 256, palette.consoleTop, 0.28, 707, false);
    b.fillStyle = '#909090';
    b.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) {
      b.fillStyle = rng() > 0.5 ? '#9f9f9f' : '#808080';
      b.fillRect(0, y, 256, 2);
    }
    c.strokeStyle = 'rgba(210,162,65,0.2)';
    c.lineWidth = 2;
    c.strokeRect(4, 4, 248, 248);
  } else if (archetype === 'modern_panoramic') {
    c.fillStyle = palette.consoleTop;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#787878';
    b.fillRect(0, 0, 256, 256);
    // Subtle dark carbon / anodized weave
    for (let y = 0; y < 256; y += 6) {
      for (let x = 0; x < 256; x += 6) {
        const alt = ((x + y) / 6) % 2 === 0;
        c.fillStyle = alt ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
        c.fillRect(x, y, 5, 5);
        b.fillStyle = alt ? '#929292' : '#646464';
        b.fillRect(x, y, 5, 5);
      }
    }
    c.strokeStyle = 'rgba(130,175,205,0.12)';
    c.lineWidth = 1.5;
    c.strokeRect(6, 6, 244, 244);
  } else {
    c.fillStyle = palette.consoleTop;
    c.fillRect(0, 0, 256, 256);
    b.fillStyle = '#7a7a7a';
    b.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 360; i++) {
      const rx = rng() * 256;
      const ry = rng() * 256;
      c.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)';
      c.fillRect(rx, ry, 2, 2);
      b.fillStyle = rng() > 0.5 ? '#969696' : '#606060';
      b.fillRect(rx, ry, 2, 2);
    }
    c.strokeStyle = 'rgba(0,0,0,0.35)';
    c.lineWidth = 2;
    c.strokeRect(2, 2, 252, 252);
  }

  return {
    map: toTexture(col.canvas, { repeatX: 2, repeatY: 1 }),
    bump: toTexture(bmp.canvas, { repeatX: 2, repeatY: 1, srgb: false }),
  };
}

function buildSwitchBankTexture(archetype: PilothouseArchetype): THREE.CanvasTexture | null {
  const p = makeCanvas(256, 128);
  if (!p) return null;
  const c = p.ctx;
  const isClassic = archetype === 'classic_laker' || archetype === 'conning_tower';
  const isNaval = archetype === 'naval_open';
  const isTug = archetype === 'tug_360';

  c.fillStyle = isClassic ? '#231912' : '#0f1419';
  c.fillRect(0, 0, 256, 128);
  c.strokeStyle = isClassic ? '#c89b3c' : isTug ? '#52606c' : '#3a5568';
  c.lineWidth = 3;
  c.strokeRect(3, 3, 250, 122);

  c.fillStyle = isClassic ? '#e8c97a' : '#8cbcd6';
  c.font = 'bold 9px ui-monospace, Menlo, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(isClassic ? 'ELECTRICAL & NAV LIGHT PANEL' : 'BRIDGE DISTRIBUTION MATRIX', 128, 13);

  const labels = [
    'NAV LTS', 'MAST', 'ANCHOR', 'RADAR',
    'GYRO', 'WIPER', 'DEFOG', 'STAB',
    'ALARM', 'DIM', 'PUMP', 'DECK',
  ];
  const onFlags = [true, true, false, true, true, false, false, false, false, true, false, true];
  const onColor = isClassic ? '#ffbe55' : isTug ? '#5ee08a' : isNaval ? '#ff6a4f' : '#45d6ff';

  for (let i = 0; i < 12; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 14 + col * 58;
    const y = 26 + row * 31;
    const on = onFlags[i]!;

    // Switch cell recess
    c.fillStyle = '#192128';
    c.fillRect(x, y, 52, 24);
    c.strokeStyle = isClassic ? 'rgba(200,155,60,0.45)' : 'rgba(130,175,205,0.3)';
    c.lineWidth = 1;
    c.strokeRect(x, y, 52, 24);

    if (isNaval && (i === 0 || i === 8)) {
      // Red flip-guard highlight
      c.fillStyle = 'rgba(205,46,38,0.65)';
      c.fillRect(x + 2, y + 2, 12, 20);
    }

    // Rocker / toggle indicator LED
    c.fillStyle = on ? onColor : '#2c353d';
    c.fillRect(x + 4, y + 5, 10, 14);
    if (on) {
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.fillRect(x + 6, y + 7, 6, 4);
    }

    // Legend label
    c.fillStyle = on ? '#eef6fc' : '#8094a4';
    c.font = 'bold 8px ui-monospace, Menlo, monospace';
    c.textAlign = 'left';
    c.fillText(labels[i]!, x + 17, y + 12.5);
  }
  return toTexture(p.canvas);
}

function buildEngineGaugeTexture(archetype: PilothouseArchetype): THREE.CanvasTexture | null {
  const p = makeCanvas(256, 96);
  if (!p) return null;
  const c = p.ctx;
  const isClassic = archetype === 'classic_laker' || archetype === 'conning_tower';

  c.fillStyle = isClassic ? '#221811' : '#0c131a';
  c.fillRect(0, 0, 256, 96);
  c.strokeStyle = isClassic ? '#c89b3c' : '#324858';
  c.lineWidth = 2.5;
  c.strokeRect(2, 2, 252, 92);

  const specs: Array<{ label: string; unit: string; norm: number }> =
    archetype === 'classic_laker'
      ? [
          { label: 'STEAM', unit: 'PSI', norm: 0.72 },
          { label: 'VAC', unit: 'INHG', norm: 0.64 },
          { label: 'RPM', unit: 'SFT', norm: 0.45 },
          { label: 'OIL', unit: 'PSI', norm: 0.58 },
        ]
      : archetype === 'naval_open'
        ? [
            { label: 'PORT', unit: 'RPM', norm: 0.52 },
            { label: 'STBD', unit: 'RPM', norm: 0.54 },
            { label: 'JET', unit: 'TRIM', norm: 0.48 },
            { label: 'BOOST', unit: 'BAR', norm: 0.66 },
          ]
        : archetype === 'conning_tower'
          ? [
              { label: 'PORT', unit: 'RPM', norm: 0.48 },
              { label: 'STBD', unit: 'RPM', norm: 0.48 },
              { label: 'BATT', unit: 'V', norm: 0.76 },
              { label: 'AIR', unit: 'PSI', norm: 0.82 },
            ]
          : [
              { label: 'PORT', unit: 'RPM', norm: 0.46 },
              { label: 'STBD', unit: 'RPM', norm: 0.46 },
              { label: 'OIL', unit: 'PSI', norm: 0.62 },
              { label: 'TEMP', unit: '°C', norm: 0.54 },
            ];

  const accent = isClassic ? '#ffca6b' : '#4ee09c';
  for (let i = 0; i < 4; i++) {
    const sp = specs[i]!;
    const cx = 34 + i * 62.5;
    const cy = 48;
    const r = 27;

    c.fillStyle = isClassic ? '#140e0a' : '#081018';
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = isClassic ? '#c89b3c' : '#587488';
    c.lineWidth = 2;
    c.stroke();

    // Green safe arc & red limit arc
    const startA = Math.PI * 0.75;
    const sweep = Math.PI * 1.5;
    c.lineWidth = 3;
    c.strokeStyle = accent;
    c.beginPath();
    c.arc(cx, cy, r - 5, startA, startA + sweep * 0.78);
    c.stroke();
    c.strokeStyle = '#e0483e';
    c.beginPath();
    c.arc(cx, cy, r - 5, startA + sweep * 0.8, startA + sweep);
    c.stroke();

    // Ticks
    c.strokeStyle = '#d8e4ec';
    c.lineWidth = 1;
    for (let t = 0; t <= 8; t++) {
      const a = startA + (sweep * t) / 8;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * (r - 9), cy + Math.sin(a) * (r - 9));
      c.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      c.stroke();
    }

    // Needle
    const na = startA + sweep * sp.norm;
    c.strokeStyle = '#ff6a42';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(cx + Math.cos(na) * (r - 6), cy + Math.sin(na) * (r - 6));
    c.stroke();
    c.fillStyle = '#d2a241';
    c.beginPath();
    c.arc(cx, cy, 3, 0, Math.PI * 2);
    c.fill();

    // Label
    c.fillStyle = isClassic ? '#f2d99a' : '#d6eaf8';
    c.font = 'bold 8px ui-monospace, Menlo, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(sp.label, cx, cy + 12);
    c.fillStyle = '#8aa4b8';
    c.font = '7px ui-monospace, Menlo, monospace';
    c.fillText(sp.unit, cx, cy + 21);
  }
  return toTexture(p.canvas);
}

function buildChadburnDialTexture(archetype: PilothouseArchetype): THREE.CanvasTexture | null {
  const p = makeCanvas(192, 192);
  if (!p) return null;
  const c = p.ctx;
  const cx = 96;
  const cy = 96;
  const r = 88;
  const isSub = archetype === 'conning_tower';

  c.fillStyle = '#18130e';
  c.fillRect(0, 0, 192, 192);
  c.fillStyle = '#f2ecda';
  c.beginPath();
  c.arc(cx, cy, r, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#c89b3c';
  c.lineWidth = 6;
  c.stroke();

  const orders = isSub
    ? ['FLANK', 'FULL', 'STD', '2/3', '1/3', 'STOP', 'BACK']
    : ['FULL', 'HALF', 'SLOW', 'D.SLOW', 'STOP', 'STBY', 'ASTERN'];
  const colors = ['#1f7a44', '#268a4d', '#3a9b56', '#7aa43a', '#d8a62a', '#d48224', '#b83228'];
  const n = orders.length;
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI * 0.9 + (i * Math.PI * 1.8) / n;
    const a1 = -Math.PI * 0.9 + ((i + 1) * Math.PI * 1.8) / n;
    c.fillStyle = colors[i]!;
    c.beginPath();
    c.moveTo(cx, cy);
    c.arc(cx, cy, r - 6, a0, a1);
    c.closePath();
    c.fill();
    c.strokeStyle = '#1c1812';
    c.lineWidth = 2;
    c.stroke();

    const am = (a0 + a1) * 0.5;
    c.save();
    c.translate(cx + Math.cos(am) * (r - 28), cy + Math.sin(am) * (r - 28));
    c.rotate(am + Math.PI * 0.5);
    c.fillStyle = '#ffffff';
    c.font = 'bold 12px ui-monospace, Menlo, monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(orders[i]!, 0, 0);
    c.restore();
  }
  c.fillStyle = '#c89b3c';
  c.beginPath();
  c.arc(cx, cy, 24, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#1e1a14';
  c.beginPath();
  c.arc(cx, cy, 18, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#f2d99a';
  c.font = 'bold 8px ui-monospace, Menlo, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(isSub ? 'EOT' : 'AHEAD', cx, cy);

  return toTexture(p.canvas);
}

function buildClockBarometerTexture(): THREE.CanvasTexture | null {
  const p = makeCanvas(256, 128);
  if (!p) return null;
  const c = p.ctx;
  c.fillStyle = '#1e1510';
  c.fillRect(0, 0, 256, 128);

  const drawFace = (cx: number, isBaro: boolean) => {
    const cy = 64;
    const r = 52;
    c.fillStyle = '#c89b3c';
    c.beginPath();
    c.arc(cx, cy, r + 5, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f6f1e2';
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#332b22';
    c.lineWidth = 1.5;
    c.stroke();

    if (!isBaro) {
      // Radio silence red sectors on ship's clock
      c.fillStyle = 'rgba(200,45,38,0.22)';
      for (const a0 of [-Math.PI * 0.5, Math.PI * 0.5]) {
        c.beginPath();
        c.moveTo(cx, cy);
        c.arc(cx, cy, r - 6, a0, a0 + Math.PI / 10);
        c.closePath();
        c.fill();
      }
      const numerals = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
      c.fillStyle = '#1e1a14';
      c.font = 'bold 9px Georgia, serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 - Math.PI * 0.5;
        c.fillText(numerals[i]!, cx + Math.cos(a) * (r - 13), cy + Math.sin(a) * (r - 13));
      }
      // Hands at 10:10
      c.strokeStyle = '#141414';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx - 18, cy - 14);
      c.stroke();
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + 26, cy - 22);
      c.stroke();
    } else {
      const labels = ['STORMY', 'RAIN', 'CHANGE', 'FAIR', 'DRY'];
      c.fillStyle = '#1e1a14';
      c.font = 'bold 7px ui-monospace, Menlo, monospace';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (let i = 0; i < labels.length; i++) {
        const a = Math.PI * 0.78 + (i * Math.PI * 1.44) / (labels.length - 1);
        c.fillText(labels[i]!, cx + Math.cos(a) * (r - 16), cy + Math.sin(a) * (r - 16));
      }
      c.strokeStyle = '#1e1a14';
      c.lineWidth = 1.5;
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI * 0.78 + (i * Math.PI * 1.44) / 16;
        c.beginPath();
        c.moveTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6));
        c.lineTo(cx + Math.cos(a) * (r - 2), cy + Math.sin(a) * (r - 2));
        c.stroke();
      }
      // Aneroid pointer
      c.strokeStyle = '#b42e24';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(cx + 22, cy - 26);
      c.stroke();
      c.fillStyle = '#332b22';
      c.font = '7px ui-monospace, Menlo, monospace';
      c.fillText('hPa', cx, cy + 28);
    }
    c.fillStyle = '#c89b3c';
    c.beginPath();
    c.arc(cx, cy, 4, 0, Math.PI * 2);
    c.fill();
  };

  drawFace(64, false);
  drawFace(192, true);
  return toTexture(p.canvas);
}

function buildSwitchLegendTexture(
  title: string,
  items: readonly [string, string, string],
  colors: readonly [string, string, string],
  isClassic: boolean,
): THREE.CanvasTexture | null {
  const p = makeCanvas(160, 96);
  if (!p) return null;
  const c = p.ctx;
  c.fillStyle = isClassic ? '#221710' : '#0f161d';
  c.fillRect(0, 0, 160, 96);
  c.strokeStyle = isClassic ? '#c89b3c' : '#4a6b82';
  c.lineWidth = 3;
  c.strokeRect(2, 2, 156, 92);

  c.fillStyle = isClassic ? '#f2d99a' : '#dcebf5';
  c.font = 'bold 14px ui-monospace, Menlo, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(title, 80, 18);

  // Radial tick arc
  c.strokeStyle = 'rgba(200,220,235,0.4)';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(80, 76, 36, Math.PI * 1.18, Math.PI * 1.82);
  c.stroke();

  const positions: readonly [number, number][] = [
    [28, 52],
    [80, 38],
    [132, 52],
  ];
  for (let i = 0; i < 3; i++) {
    c.fillStyle = colors[i]!;
    c.font = 'bold 13px ui-monospace, Menlo, monospace';
    c.fillText(items[i]!, positions[i]![0], positions[i]![1]);
  }
  return toTexture(p.canvas);
}

function buildThrusterScaleTexture(): THREE.CanvasTexture | null {
  const p = makeCanvas(160, 64);
  if (!p) return null;
  const c = p.ctx;
  c.fillStyle = '#0d151d';
  c.fillRect(0, 0, 160, 64);
  c.strokeStyle = '#3f6278';
  c.lineWidth = 2;
  c.strokeRect(2, 2, 156, 60);

  c.fillStyle = '#b9d8ec';
  c.font = 'bold 11px ui-monospace, Menlo, monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('BOW THRUSTER', 80, 16);

  // Port red / Stbd green scale bar
  c.fillStyle = '#d9453a';
  c.fillRect(14, 30, 62, 10);
  c.fillStyle = '#2ec970';
  c.fillRect(84, 30, 62, 10);
  c.fillStyle = '#f2f7fb';
  c.fillRect(78, 26, 4, 18);

  c.font = 'bold 10px ui-monospace, Menlo, monospace';
  c.fillStyle = '#ff9c94';
  c.textAlign = 'left';
  c.fillText('PORT ◄', 14, 52);
  c.fillStyle = '#8ef5b8';
  c.textAlign = 'right';
  c.fillText('► STBD', 146, 52);
  return toTexture(p.canvas);
}

function buildTelegraphScaleTexture(): THREE.CanvasTexture | null {
  const p = makeCanvas(128, 192);
  if (!p) return null;
  const c = p.ctx;
  c.fillStyle = '#0e141a';
  c.fillRect(0, 0, 128, 192);
  c.strokeStyle = '#486070';
  c.lineWidth = 3;
  c.strokeRect(2, 2, 124, 188);

  const stops: Array<[number, string, string]> = [
    [22, 'FULL', '#35d178'],
    [52, 'HALF', '#5ee08a'],
    [80, 'SLOW', '#9fe070'],
    [106, 'STOP', '#ffd257'],
    [136, 'SLOW', '#ff8c42'],
    [168, 'AST', '#ff524a'],
  ];
  c.font = 'bold 13px ui-monospace, Menlo, monospace';
  c.textBaseline = 'middle';
  for (const [y, label, color] of stops) {
    c.fillStyle = color;
    c.fillRect(10, y - 3, 18, 6);
    c.fillRect(100, y - 3, 18, 6);
    c.textAlign = 'center';
    c.fillText(label, 64, y);
  }
  return toTexture(p.canvas);
}

function buildChartTexture(): THREE.CanvasTexture | null {
  const p = makeCanvas(256, 160);
  if (!p) return null;
  const c = p.ctx;
  c.fillStyle = '#e7e1cc';
  c.fillRect(0, 0, 256, 160);

  // Depth contours & lake body
  c.fillStyle = '#c8e3ec';
  c.beginPath();
  c.moveTo(20, 136);
  c.quadraticCurveTo(72, 24, 154, 48);
  c.quadraticCurveTo(214, 66, 240, 126);
  c.lineTo(200, 150);
  c.lineTo(38, 148);
  c.closePath();
  c.fill();
  c.strokeStyle = '#6f8772';
  c.lineWidth = 2;
  c.stroke();

  c.fillStyle = '#9fcadd';
  c.beginPath();
  c.ellipse(134, 96, 56, 28, -0.15, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#4e8ea8';
  c.lineWidth = 1;
  c.stroke();

  // Graticule grid
  c.strokeStyle = 'rgba(40,56,64,0.28)';
  c.lineWidth = 0.8;
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.moveTo(i * 48, 0);
    c.lineTo(i * 48, 160);
    c.stroke();
  }
  for (let j = 0; j < 4; j++) {
    c.beginPath();
    c.moveTo(0, j * 44);
    c.lineTo(256, j * 44);
    c.stroke();
  }

  // Magenta shipping track & waypoints
  c.strokeStyle = '#b8428e';
  c.lineWidth = 1.8;
  c.beginPath();
  c.moveTo(46, 120);
  c.lineTo(126, 76);
  c.lineTo(212, 98);
  c.stroke();
  for (const [wx, wy] of [
    [46, 120],
    [126, 76],
    [212, 98],
  ] as const) {
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(wx, wy, 3.5, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }

  // Sounding numbers
  c.fillStyle = '#2d4652';
  c.font = '8px ui-monospace, Menlo, monospace';
  for (const [sx, sy, txt] of [
    [82, 82, '28'],
    [110, 108, '36'],
    [146, 88, '42'],
    [172, 114, '31'],
    [96, 124, '19'],
  ] as const) {
    c.fillText(txt, sx, sy);
  }

  // Compass rose
  c.strokeStyle = 'rgba(130,38,90,0.55)';
  c.lineWidth = 1;
  c.beginPath();
  c.arc(198, 40, 22, 0, Math.PI * 2);
  c.stroke();
  c.beginPath();
  c.moveTo(198, 16);
  c.lineTo(198, 64);
  c.moveTo(174, 40);
  c.lineTo(222, 40);
  c.stroke();

  // Title block
  c.fillStyle = 'rgba(245,240,224,0.92)';
  c.fillRect(6, 6, 78, 22);
  c.strokeStyle = '#5c5244';
  c.strokeRect(6, 6, 78, 22);
  c.fillStyle = '#241e18';
  c.font = 'bold 8px Georgia, serif';
  c.fillText('GREAT LAKES', 10, 16);
  c.font = '6px ui-monospace, Menlo, monospace';
  c.fillText('NOAA / CHS ENC', 10, 24);

  return toTexture(p.canvas);
}

export class PilothouseTextureSet {
  readonly deckTex: THREE.CanvasTexture | null;
  readonly deckBumpTex: THREE.CanvasTexture | null;
  readonly wallTex: THREE.CanvasTexture | null;
  readonly wallBumpTex: THREE.CanvasTexture | null;
  readonly consoleTex: THREE.CanvasTexture | null;
  readonly consoleBumpTex: THREE.CanvasTexture | null;
  readonly switchBankTex: THREE.CanvasTexture | null;
  readonly engineGaugeTex: THREE.CanvasTexture | null;
  readonly chadburnDialTex: THREE.CanvasTexture | null;
  readonly clockBarometerTex: THREE.CanvasTexture | null;
  readonly apLegendTex: THREE.CanvasTexture | null;
  readonly wiperLegendTex: THREE.CanvasTexture | null;
  readonly thrusterScaleTex: THREE.CanvasTexture | null;
  readonly telegraphScaleTex: THREE.CanvasTexture | null;
  readonly chartTex: THREE.CanvasTexture | null;

  private readonly owned: THREE.CanvasTexture[] = [];

  constructor(archetype: PilothouseArchetype, palette: PilothousePalette) {
    const isClassic = archetype === 'classic_laker' || archetype === 'conning_tower';
    const deck = buildDeckPair(archetype, palette);
    const wall = buildWallPair(archetype, palette);
    const cons = buildConsolePair(archetype, palette);

    this.deckTex = deck.map;
    this.deckBumpTex = deck.bump;
    this.wallTex = wall.map;
    this.wallBumpTex = wall.bump;
    this.consoleTex = cons.map;
    this.consoleBumpTex = cons.bump;
    this.switchBankTex = buildSwitchBankTexture(archetype);
    this.engineGaugeTex = buildEngineGaugeTexture(archetype);
    this.chadburnDialTex = buildChadburnDialTexture(archetype);
    this.clockBarometerTex = buildClockBarometerTexture();
    this.apLegendTex = buildSwitchLegendTexture(
      'AUTOPILOT',
      ['STBY', 'HDG', 'TRK'],
      ['#9ab0c0', '#5ee08a', '#e44bb8'],
      isClassic,
    );
    this.wiperLegendTex = buildSwitchLegendTexture(
      archetype === 'classic_laker' ? 'SPIN SCRN' : 'WIPER',
      ['OFF', 'INT', 'ON'],
      ['#9ab0c0', '#ffc857', '#5ee08a'],
      isClassic,
    );
    this.thrusterScaleTex = buildThrusterScaleTexture();
    this.telegraphScaleTex = buildTelegraphScaleTexture();
    this.chartTex = buildChartTexture();

    for (const t of [
      this.deckTex,
      this.deckBumpTex,
      this.wallTex,
      this.wallBumpTex,
      this.consoleTex,
      this.consoleBumpTex,
      this.switchBankTex,
      this.engineGaugeTex,
      this.chadburnDialTex,
      this.clockBarometerTex,
      this.apLegendTex,
      this.wiperLegendTex,
      this.thrusterScaleTex,
      this.telegraphScaleTex,
      this.chartTex,
    ]) {
      if (t) this.owned.push(t);
    }
  }

  dispose(): void {
    for (const t of this.owned) t.dispose();
    this.owned.length = 0;
  }
}
