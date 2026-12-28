// Shared flat-shaded merged BufferGeometry builder for procedural bridge and building landmarks.

import * as THREE from 'three';

export class MeshBuf {
  private readonly pos: number[] = [];
  private readonly norm: number[] = [];
  private readonly idx: number[] = [];

  private pushQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ): void {
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2, ...p3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  private pushTri(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    nx: number,
    ny: number,
    nz: number,
  ): void {
    const base = this.pos.length / 3;
    this.pos.push(...p0, ...p1, ...p2);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.idx.push(base, base + 1, base + 2);
  }

  private pushComputedQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ): void {
    const e1x = p1[0] - p0[0];
    const e1y = p1[1] - p0[1];
    const e1z = p1[2] - p0[2];
    const e2x = p2[0] - p0[0];
    const e2y = p2[1] - p0[1];
    const e2z = p2[2] - p0[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;
    this.pushQuad(p0, p1, p2, p3, nx, ny, nz);
  }

  addQuad(
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ): void {
    this.pushComputedQuad(p0, p1, p2, p3);
  }

  addAxisBox(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
    const xa = Math.min(x0, x1);
    const xb = Math.max(x0, x1);
    const ya = Math.min(y0, y1);
    const yb = Math.max(y0, y1);
    const za = Math.min(z0, z1);
    const zb = Math.max(z0, z1);
    if (xb - xa < 1e-4 || yb - ya < 1e-4 || zb - za < 1e-4) return;

    this.pushQuad([xb, ya, zb], [xb, ya, za], [xb, yb, za], [xb, yb, zb], 1, 0, 0);
    this.pushQuad([xa, ya, za], [xa, ya, zb], [xa, yb, zb], [xa, yb, za], -1, 0, 0);
    this.pushQuad([xa, yb, zb], [xb, yb, zb], [xb, yb, za], [xa, yb, za], 0, 1, 0);
    this.pushQuad([xa, ya, za], [xb, ya, za], [xb, ya, zb], [xa, ya, zb], 0, -1, 0);
    this.pushQuad([xa, ya, zb], [xb, ya, zb], [xb, yb, zb], [xa, yb, zb], 0, 0, 1);
    this.pushQuad([xb, ya, za], [xa, ya, za], [xa, yb, za], [xb, yb, za], 0, 0, -1);
  }

  addStrut(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ru0: number,
    rv0 = ru0,
    ru1 = ru0,
    rv1 = rv0,
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;

    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;

    const refX = Math.abs(fy) < 0.9 ? 0 : 1;
    const refY = Math.abs(fy) < 0.9 ? 1 : 0;
    const refZ = 0;

    let ux = refY * fz - refZ * fy;
    let uy = refZ * fx - refX * fz;
    let uz = refX * fy - refY * fx;
    const uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-6) return;
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;

    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    const corner = (
      cx: number,
      cy: number,
      cz: number,
      su: number,
      sv: number,
    ): [number, number, number] => [cx + ux * su + vx * sv, cy + uy * su + vy * sv, cz + uz * su + vz * sv];

    const a0 = corner(ax, ay, az, -ru0, -rv0);
    const a1 = corner(ax, ay, az, ru0, -rv0);
    const a2 = corner(ax, ay, az, ru0, rv0);
    const a3 = corner(ax, ay, az, -ru0, rv0);

    const b0 = corner(bx, by, bz, -ru1, -rv1);
    const b1 = corner(bx, by, bz, ru1, -rv1);
    const b2 = corner(bx, by, bz, ru1, rv1);
    const b3 = corner(bx, by, bz, -ru1, rv1);

    this.pushComputedQuad(a0, a1, b1, b0);
    this.pushComputedQuad(a1, a2, b2, b1);
    this.pushComputedQuad(a2, a3, b3, b2);
    this.pushComputedQuad(a3, a0, b0, b3);
    this.pushComputedQuad(a0, a3, a2, a1);
    this.pushComputedQuad(b0, b1, b2, b3);
  }

  addCylinder(
    cx: number,
    cz: number,
    y0: number,
    y1: number,
    rBottom: number,
    rTop = rBottom,
    segs = 24,
  ): void {
    if (y1 - y0 < 1e-4 || (rBottom < 1e-4 && rTop < 1e-4)) return;
    const step = (Math.PI * 2) / segs;
    const topCenter: [number, number, number] = [cx, y1, cz];
    const botCenter: [number, number, number] = [cx, y0, cz];

    for (let i = 0; i < segs; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const b0: [number, number, number] = [cx + rBottom * c0, y0, cz + rBottom * s0];
      const b1: [number, number, number] = [cx + rBottom * c1, y0, cz + rBottom * s1];
      const t0: [number, number, number] = [cx + rTop * c0, y1, cz + rTop * s0];
      const t1: [number, number, number] = [cx + rTop * c1, y1, cz + rTop * s1];

      this.pushComputedQuad(b1, b0, t0, t1);
      if (rTop > 1e-3) this.pushTri(topCenter, t1, t0, 0, 1, 0);
      if (rBottom > 1e-3) this.pushTri(botCenter, b0, b1, 0, -1, 0);
    }
  }

  toMesh(material: THREE.Material): THREE.Mesh | null {
    if (this.idx.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setIndex(this.idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    return mesh;
  }
}

export function addPart(group: THREE.Group, buf: MeshBuf, material: THREE.Material): void {
  const mesh = buf.toMesh(material);
  if (mesh) group.add(mesh);
}
