// Procedural 3D mesh for M/V Paul R. Tregurtha (1,013.5 ft x 105 ft x 56 ft,
// stern-ender thousand-footer with a 260 ft self-unloading boom and twin rudders).

import * as THREE from 'three';
import type { VesselDefinition } from '@shipsim/sim-core/sim/vessel/VesselDefinition';
import type { VesselMeshInfo } from './VesselMesh';

/** 1 model unit = 10 ft = 3.048 m; HTML +x = bow, +y = up, +z = starboard. */
const SCALE = 3.048;

function sm(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

function makeMat(color: THREE.ColorRepresentation, roughness = 0.65, metalness = 0.05): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function makeCanvasTex(fn: (g: CanvasRenderingContext2D) => void, w = 512, h = 128): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) fn(g);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabel(text: string, w: number, h: number, px: number, col: string): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = Math.round((1024 * h) / w);
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = col;
    let f = px;
    g.font = `600 ${f}px system-ui,sans-serif`;
    while (g.measureText(text).width > 960 && f > 10) {
      f -= 4;
      g.font = `600 ${f}px system-ui,sans-serif`;
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 512, c.height / 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
}

function makeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  m: THREE.Material | THREE.Material[],
  parent: THREE.Object3D,
): THREE.Mesh {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z);
  parent.add(o);
  return o;
}

function makeCyl(
  r: number,
  h: number,
  x: number,
  y: number,
  z: number,
  m: THREE.Material,
  parent: THREE.Object3D,
  rz = 0,
): THREE.Mesh {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 8), m);
  o.position.set(x, y, z);
  o.rotation.z = rz;
  parent.add(o);
  return o;
}

function makeBar(
  a: THREE.Vector3,
  b: THREE.Vector3,
  r: number,
  m: THREE.Material,
  parent: THREE.Object3D,
): THREE.Mesh {
  const d = b.clone().sub(a);
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 5), m);
  o.position.copy(a).add(b).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  parent.add(o);
  return o;
}

function makeRails(x0: number, x1: number, z0: number, z1: number, y: number, parent: THREE.Object3D): void {
  const p: number[] = [];
  for (const o of [0, 0.22]) {
    const yy = y + 0.45 - o;
    p.push(
      x0, yy, z0, x1, yy, z0,
      x1, yy, z0, x1, yy, z1,
      x1, yy, z1, x0, yy, z1,
      x0, yy, z1, x0, yy, z0,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  parent.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xd0d3d6 })));
}

export function buildTregurthaMesh(def: VesselDefinition): VesselMeshInfo {
  const { length: lenM, beam: beamM, draft: T, depth: depthM } = def.dimensions;
  const designT = def.dimensions.designDraft ?? T;
  const v = def.visual;

  const L = lenM / SCALE; // ~101.35
  const B = beamM / SCALE; // ~10.50
  const D = depthM / SCALE; // ~5.60
  const designWL = designT / SCALE; // ~2.60 at 26 ft loaded datum
  const hw = B / 2;
  const xs = -L / 2;
  const xb = L / 2;
  const xStep = xb - 0.105 * L;
  const H = 0.9;
  const bs = xb - 0.11 * L;

  const group = new THREE.Group();
  const foreGroup = new THREE.Group();
  const aftGroup = new THREE.Group();
  group.add(foreGroup);
  group.add(aftGroup);

  const foreSub = new THREE.Group();
  foreSub.scale.setScalar(SCALE);
  foreSub.rotation.y = Math.PI / 2;
  foreSub.position.set(0, -T, 0);
  foreGroup.add(foreSub);

  const aftSub = new THREE.Group();
  aftSub.scale.setScalar(SCALE);
  aftSub.rotation.y = Math.PI / 2;
  aftSub.position.set(0, -T, 0);
  aftGroup.add(aftSub);

  const half = (x: number): number => {
    if (x > bs) {
      const t = (x - bs) / (xb - bs);
      return hw * Math.pow(1 - Math.pow(t, 2.6), 1 / 2.6);
    }
    if (x < xs + 0.05 * L) return hw * (0.82 + 0.18 * sm((x - xs) / (0.05 * L)));
    return hw;
  };
  const hgt = (x: number): number => (x > xStep ? D + H : D);
  const flr = (x: number): number => 0.35 * sm((x - (xStep - 1)) / 1.5) * Math.min(1, half(x) / 2);
  const keel = (x: number): number => {
    let k = 0;
    const u = (xs + 0.22 * L - x) / (0.22 * L);
    if (u > 0) k += 2.3 * Math.pow(u, 1.6);
    if (x > bs) k += 1.0 * Math.pow((x - bs) / (xb - bs), 5);
    return k;
  };
  const ring = (x: number): [number, number][] => {
    const b = half(x);
    const k = keel(x);
    const h = hgt(x);
    const r = Math.min(1.1, b * 0.6);
    const P: [number, number][] = [];
    const f = flr(x);
    const ym = (h + designWL) / 2;
    P.push(
      [-(b + f), h],
      [-(b + f * 0.9), h - 0.5],
      [-(b + f * 0.25), ym],
      [-b, Math.max(designWL + 0.01, k + r)],
      [-b, Math.max(designWL - 0.01, k + r)],
      [-b, k + r],
    );
    for (let i = 1; i <= 5; i++) {
      const a = (i / 5) * (Math.PI / 2);
      P.push([-b + r - r * Math.cos(a), k + r - r * Math.sin(a)]);
    }
    for (let i = 5; i >= 0; i--) {
      const a = (i / 5) * (Math.PI / 2);
      P.push([b - r + r * Math.cos(a), k + r - r * Math.sin(a)]);
    }
    P.push(
      [b, Math.max(designWL - 0.01, k + r)],
      [b, Math.max(designWL + 0.01, k + r)],
      [b + f * 0.25, ym],
      [b + f * 0.9, h - 0.5],
      [b + f, h],
    );
    return P;
  };

  // ---------- hull (lofted stations, split at midship x = 0) ----------
  const X: number[] = [];
  for (let i = 0; i <= 64; i++) {
    X.push(xs + L * (0.5 - 0.5 * Math.cos((Math.PI * i) / 64)));
  }
  X.push(xStep - 0.003, xStep + 0.003);
  X.sort((a, b) => a - b);

  const X_aft = [...X.filter((x) => x < -1e-6), 0];
  const X_fore = [0, ...X.filter((x) => x > 1e-6)];

  const cR = new THREE.Color(v.hullColor);
  const cD = new THREE.Color(v.bottomColor);
  const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
  const deckMat = new THREE.MeshStandardMaterial({ color: v.deckColor, roughness: 0.8, side: THREE.DoubleSide });
  const railMat = new THREE.LineBasicMaterial({ color: 0xd0d3d6 });

  const buildHullHalf = (Xs: number[], parent: THREE.Object3D, capStern: boolean): void => {
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const rings = Xs.map(ring);
    const n = rings[0].length;
    rings.forEach((P, i) => {
      for (const [z, y] of P) {
        pos.push(Xs[i], y, z);
        const c = y < designWL - 0.005 ? cD : cR;
        col.push(c.r, c.g, c.b);
      }
    });
    for (let i = 0; i < Xs.length - 1; i++) {
      for (let j = 0; j < n - 1; j++) {
        const a = i * n + j;
        const c = a + n;
        idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
    if (capStern) {
      const o = pos.length / 3;
      for (const [z, y] of rings[0]) {
        pos.push(Xs[0], y, z);
        const c = y < designWL - 0.005 ? cD : cR;
        col.push(c.r, c.g, c.b);
      }
      for (let j = 1; j < n - 1; j++) idx.push(o, o + j, o + j + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    parent.add(new THREE.Mesh(g, hullMat));

    const dp: number[] = [];
    const di: number[] = [];
    Xs.forEach((x, i) => {
      const b = half(x) + flr(x);
      const h = hgt(x);
      dp.push(x, h, -b, x, h, b);
      if (i > 0) {
        const a = (i - 1) * 2;
        di.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    });
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3));
    dg.setIndex(di);
    dg.computeVertexNormals();
    parent.add(new THREE.Mesh(dg, deckMat));

    // Hull edge railings
    const rp: number[] = [];
    for (let i = 0; i < Xs.length - 1; i++) {
      for (const s of [-1, 1]) {
        const x0 = Xs[i];
        const x1 = Xs[i + 1];
        const b0 = half(x0) + flr(x0) - 0.08;
        const b1 = half(x1) + flr(x1) - 0.08;
        const h0 = hgt(x0);
        const h1 = hgt(x1);
        for (const o of [0.45, 0.22]) rp.push(x0, h0 + o, s * b0, x1, h1 + o, s * b1);
        rp.push(x0, h0, s * b0, x0, h0 + 0.45, s * b0);
      }
    }
    if (capStern) {
      const bb = half(xs + 0.01) - 0.08;
      for (const o of [0.45, 0.22]) rp.push(xs + 0.08, D + o, -bb, xs + 0.08, D + o, bb);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    parent.add(new THREE.LineSegments(rg, railMat));
  };

  buildHullHalf(X_aft, aftSub, true);
  buildHullHalf(X_fore, foreSub, false);

  // ---------- cargo deck (24 hatches + starboard deck pipe) ----------
  {
    const N = v.hatchCount ?? 24;
    const x0 = xs + 0.14 * L;
    const x1 = xb - 0.12 * L;
    const p = (x1 - x0) / N;
    const m1 = makeMat(0x8a3a36, 0.8);
    const m2 = makeMat(0x9a4640, 0.8);
    for (let i = 0; i < N; i++) {
      const x = x0 + p * (i + 0.5);
      const target = x >= 0 ? foreSub : aftSub;
      makeBox(p * 0.86, 0.28, B * 0.6, x, D + 0.14, 0, m1, target);
      makeBox(p * 0.74, 0.07, B * 0.5, x, D + 0.3, 0, m2, target);
    }
    const pipeMat = makeMat(0xb0b4b8);
    if (x0 < 0) makeCyl(0.07, -x0, x0 / 2, D + 0.15, B * 0.41, pipeMat, aftSub, Math.PI / 2);
    if (x1 > 0) makeCyl(0.07, x1, x1 / 2, D + 0.15, B * 0.41, pipeMat, foreSub, Math.PI / 2);
  }

  // ---------- aft house (strictly inside aftSub) ----------
  const xf = xs + 9.5;
  const dh = 1.1;
  const GLASS = makeCanvasTex((g) => {
    g.fillStyle = '#e9e9e4';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#1d2c38';
    g.fillRect(0, 26, 512, 62);
    g.fillStyle = '#e9e9e4';
    for (let i = 1; i < 14; i++) g.fillRect(i * 36.6, 26, 3, 62);
  });
  const white = makeMat(v.houseColor, 0.8);
  const glass = new THREE.MeshStandardMaterial({ map: GLASS, roughness: 0.4 });
  const deckM = makeMat(v.deckColor, 0.85);
  const roofG = makeMat(0xb9bcbe, 0.8);

  const wm = (cs: number[]): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      map: makeCanvasTex((g) => {
        g.fillStyle = '#e9e9e4';
        g.fillRect(0, 0, 512, 128 * cs.length);
        g.fillStyle = '#24465e';
        cs.forEach((c, k) => {
          for (let i = 0; i < c; i++) {
            g.fillRect(((i + 0.5) * 512) / c - 8, k * 128 + 49, 16, 30);
          }
        });
      }, 512, 128 * cs.length),
      roughness: 0.8,
    });

  const tiers: readonly [number, number, number, THREE.Material][] = [
    [1.5, 2, 0.72, deckM],
    [2.9, 1, 0.72, deckM],
    [4.3, 1, 0.72, roofG],
  ];
  tiers.reduce((y, [a, n, wf, rm]) => {
    const w = B * wf;
    const x0 = xs + a;
    const len = xf - x0;
    const h = dh * n;
    const sd = wm(n > 1 ? [3, 4] : [3]);
    const ed = wm(Array<number>(n).fill(3));
    makeBox(len, h, w, x0 + len / 2, y + h / 2, 0, [ed, ed, rm, rm, sd, sd], aftSub);
    makeRails(x0 + 0.05, xf - 0.05, -w / 2 + 0.05, w / 2 - 0.05, y + h, aftSub);
    return y + h;
  }, D);

  const TOP = D + 4 * dh;
  const gs = new THREE.MeshStandardMaterial({
    map: makeCanvasTex((g) => {
      g.fillStyle = '#e9e9e4';
      g.fillRect(0, 0, 512, 128);
      g.fillStyle = '#1d2c38';
      g.fillRect(0, 26, 512, 62);
      g.fillStyle = '#e9e9e4';
      for (let i = 1; i < 8; i++) g.fillRect(i * 64, 26, 3, 62);
    }),
    roughness: 0.4,
  });
  makeBox(3.0, 1.1, B * 0.72, xf - 1.5, TOP + 0.55, 0, [glass, glass, white, white, gs, gs], aftSub);
  makeBox(0.9, 0.1, B * 0.84, xf - 1.1, TOP + 0.1, 0, white, aftSub);
  makeBox(2.6, 0.4, B * 0.56, xf - 1.6, TOP + 1.3, 0, white, aftSub);
  makeRails(xf - 3.0, xf - 0.1, -B * 0.36, B * 0.36, TOP + 1.1, aftSub);
  makeCyl(0.05, 1.6, xf - 2.4, TOP + 2.3, 0, makeMat(0x333333), aftSub);
  makeBox(0.9, 0.12, 0.2, xf - 2.4, TOP + 3.05, 0, makeMat(0x2a6fb0), aftSub);
  {
    const radome = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 8), white);
    radome.position.set(xf - 2.0, TOP + 1.7, -1.6);
    aftSub.add(radome);
  }

  // Stack (black with orange Interlake band)
  makeBox(2.2, 2.2, 3.2, xs + 5.4, TOP + 1.1, 0, makeMat(0x15171a, 0.7), aftSub);
  makeBox(2.22, 0.4, 3.22, xs + 5.4, TOP + 1.2, 0, makeMat(v.stackColor, 0.6), aftSub);
  for (const [a, b] of [[-0.6, -1], [-0.6, 1], [0.6, -1], [0.6, 1]] as const) {
    makeCyl(0.12, 0.7, xs + 5.4 + a, TOP + 2.55, b * 0.9, makeMat(0x15171a), aftSub);
  }

  // Ladders, lifeboats, davits, and terrace stairs
  const ladderMat = makeMat(0x9aa0a6);
  const boatMat = makeMat(0xf06a1c, 0.5);
  const davitMat = makeMat(0x15171a);
  const stairMat = makeMat(0xb0b4b8);
  for (const s of [-1, 1] as const) {
    makeBox(0.1, 4.3, 0.5, xf - 0.6, D + 2.15, s * (B * 0.36 + 0.15), ladderMat, aftSub);
    const lb = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 8), boatMat);
    lb.scale.set(1.2, 0.45, 0.5);
    lb.position.set(xs + 6.2, D + 0.95, s * (hw - 0.05));
    aftSub.add(lb);

    const zz = s * (hw - 0.5);
    makeCyl(0.07, 1.4, xs + 5.2, D + 0.7, zz, davitMat, aftSub);
    makeBar(
      new THREE.Vector3(xs + 5.2, D + 1.4, zz),
      new THREE.Vector3(xs + 5.2, D + 1.3, zz - s * 1.0),
      0.05,
      davitMat,
      aftSub,
    );

    const fl = (x: number, z0: number, z1: number, y0: number, y1: number): void => {
      for (const o of [-0.25, 0.25]) {
        makeBar(new THREE.Vector3(x + o, y0, s * z0), new THREE.Vector3(x + o, y1, s * z1), 0.04, stairMat, aftSub);
        makeBar(
          new THREE.Vector3(x + o, y0 + 0.55, s * z0),
          new THREE.Vector3(x + o, y1 + 0.55, s * z1),
          0.025,
          stairMat,
          aftSub,
        );
      }
      makeBar(new THREE.Vector3(x, y0 + 0.3, s * z0), new THREE.Vector3(x, y1 + 0.3, s * z1), 0.1, stairMat, aftSub);
    };
    fl(xs + 1.3, 3.4, 1.6, D, D + 2.2);
    fl(xs + 2.65, 1.6, 3.3, D + 2.2, D + 3.3);
    fl(xs + 4.0, 3.3, 1.6, D + 3.3, D + 4.4);
  }

  // Boom house (port side of forward face)
  const bz = -0.18 * B;
  const red = makeMat(0x8a2c2c, 0.6);
  const dred = makeMat(0x6e2124, 0.65);
  makeBox(3.0, 1.5, 3.4, xf + 1.5, D + 0.75, bz, dred, aftSub);
  makeBox(3.2, 2.4, 3.6, xf + 1.6, D + 2.7, bz, red, aftSub);
  makeBox(2.4, 0.6, 2.6, xf + 1.6, D + 4.2, bz, red, aftSub);
  makeRails(xf + 0.1, xf + 3.2, bz - 1.8, bz + 1.8, D + 1.6, aftSub);
  makeCyl(0.14, 2.8, xf + 3.4, D + 4.0, bz, red, aftSub, Math.PI / 2);

  // Stowed 260 ft boom
  {
    const bg = new THREE.Group();
    bg.position.set(xf + 3.0, D + 3.0, bz);
    bg.rotation.set(0, 0.045, -0.052);
    aftSub.add(bg);
    const Lb = 26;
    const p = 0.76;
    for (const sz of [-1, 1]) {
      for (const sy of [-1, 1]) {
        makeBar(new THREE.Vector3(0, sy * 0.42, sz * 0.45), new THREE.Vector3(Lb, sy * 0.42, sz * 0.45), 0.045, red, bg);
      }
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < Lb / p; i++) {
        const u = i % 2;
        makeBar(
          new THREE.Vector3(i * p, u ? 0.42 : -0.42, s * 0.45),
          new THREE.Vector3((i + 1) * p, u ? -0.42 : 0.42, s * 0.45),
          0.03,
          red,
          bg,
        );
      }
    }
    for (let i = 0; i <= Lb / p; i += 2) {
      makeBar(new THREE.Vector3(i * p, 0.42, -0.45), new THREE.Vector3(i * p, 0.42, 0.45), 0.03, red, bg);
    }
    makeBox(Lb, 0.1, 0.5, Lb / 2, -0.36, 0, makeMat(0x222428), bg);
    makeBox(0.8, 0.6, 1.1, Lb, -0.05, 0, dred, bg);
  }
  makeBar(new THREE.Vector3(xf + 3.2, D + 4.5, bz), new THREE.Vector3(xf + 14, D + 3.0, bz - 0.5), 0.025, makeMat(0x222428), aftSub);

  // ---------- stern details & articulated twin rudders ----------
  {
    const t1 = makeLabel('PAUL R. TREGURTHA', 3.8, 0.4, 110, '#fff');
    t1.rotation.y = -Math.PI / 2;
    t1.position.set(xs - 0.05, D - 0.6, -2.2);
    aftSub.add(t1);

    const t2 = makeLabel('WILMINGTON DEL.', 3.0, 0.4, 110, '#fff');
    t2.rotation.y = -Math.PI / 2;
    t2.position.set(xs - 0.05, D - 0.6, 2.3);
    aftSub.add(t2);

    // Center skeg on aftSub
    makeBox(2.6, 1.9, 0.22, xs + 1.2, 1.35, 0, dred, aftSub);

    const winchRed = makeMat(0xb02a2a);
    const winchBlue = makeMat(0x2a4f9a);
    for (let i = 0; i < 6; i++) {
      makeCyl(0.2, 0.45, xs + 0.45 + (i % 3) * 0.35, D + 0.22, 3.7 + Math.floor(i / 3) * 0.35, winchRed, aftSub);
    }
    for (let i = 0; i < 4; i++) {
      makeCyl(0.2, 0.45, xs + 0.45 + (i % 2) * 0.35, D + 0.22, -3.7 - Math.floor(i / 2) * 0.35, winchBlue, aftSub);
    }
  }

  // Articulated rudders in ShipSim SI coordinates on aftGroup (aligned to driveUnits)
  const rudders: THREE.Object3D[] = [];
  const rudderChord = 1.3 * SCALE;
  const rudderH = 2.6 * SCALE;
  const rudderThick = 0.14 * SCALE;
  const rudderUnits = def.driveUnits.length > 0 ? def.driveUnits : [{ y: -0.3 * beamM }, { y: 0.3 * beamM }];
  for (const du of rudderUnits) {
    const pivot = new THREE.Object3D();
    pivot.position.set(du.y, -T + 1.1 * SCALE, -(xs + 1.25) * SCALE);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(rudderThick, rudderH, rudderChord), red);
    blade.position.z = rudderChord / 2;
    pivot.add(blade);
    aftGroup.add(pivot);
    rudders.push(pivot);
  }

  // ---------- bow details (strictly inside foreSub) ----------
  {
    const nm = makeLabel('PAUL R. TREGURTHA', 6.5, 0.5, 100, '#fff');
    const nm2 = nm.clone();
    const sub = makeLabel('THE INTERLAKE STEAMSHIP CO.', 5, 0.3, 70, '#fff');
    const s2 = sub.clone();
    const xn = xb - 0.15 * L;
    nm.position.set(xn, D - 0.55, hw + 0.05);
    foreSub.add(nm);
    nm2.rotation.y = Math.PI;
    nm2.position.set(xn, D - 0.55, -hw - 0.05);
    foreSub.add(nm2);

    sub.position.set(xb - 0.125 * L, D - 1.2, hw + 0.05);
    foreSub.add(sub);
    s2.rotation.y = Math.PI;
    s2.position.set(xb - 0.125 * L, D - 1.2, -hw - 0.05);
    foreSub.add(s2);

    makeBox(0.9, 1.5, 0.9, xb - 0.05 * L, D + H + 0.75, 0, white, foreSub);
    makeBox(1.4, 0.1, 1.4, xb - 0.05 * L, D + H + 1.5, 0, white, foreSub);
    makeCyl(0.04, 1.2, xb - 0.05 * L, D + H + 2.1, 0, makeMat(0x333333), foreSub);
    makeBox(0.8, 0.1, 0.2, xb - 0.05 * L, D + H + 2.7, 0, makeMat(0x2a6fb0), foreSub);

    const hawseMat = makeMat(0x15171a);
    const xAnchor = xb - 0.06 * L;
    const bAnchor = half(xAnchor);
    for (const s of [-1, 1] as const) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 16), hawseMat);
      disc.position.set(xAnchor, 1.1, s * (bAnchor + 0.05));
      disc.rotation.y = s > 0 ? 0.14 : Math.PI - 0.14;
      foreSub.add(disc);
    }
  }

  group.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const mat = mesh.material;
      const isTransparent = Array.isArray(mat) ? mat.some((m) => m.transparent) : mat.transparent;
      if (!isTransparent) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    }
  });

  // Stern-ender bridge eye just ahead of the bridge forward glass looking down the deck
  const bridgeEye = new THREE.Vector3(0, (TOP + 0.75) * SCALE - T, -(xf + 0.15) * SCALE);

  return {
    defId: def.id,
    length: lenM,
    draft: T,
    group,
    foreGroup,
    aftGroup,
    bridgeEye,
    rudders,
  };
}
