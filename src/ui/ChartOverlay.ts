// 2D nautical chart minimap with depth-contour shading, shipping channel, wake trail, and own-ship icon.

import type { VesselSnapshot } from '../shared/types';
import type { DepthField } from '../sim/bathymetry/DepthField';
import type { Geo } from '../sim/world/Geo';

const RANGES_KM = [2, 5, 12, 28];
const SIZE_PX = 176;

export class ChartOverlay {
  private readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly label: HTMLElement;
  private chartBitmap: HTMLCanvasElement | null = null;
  private df: DepthField | null = null;
  private westE = 0;
  private eastE = 1;
  private northN = 1;
  private southN = 0;
  private channelLocal: [number, number][] = [];
  private readonly trail: [number, number][] = [];
  private rangeIdx = 1; // 5 km default
  private visible = true;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'panel br';

    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE_PX;
    this.canvas.height = SIZE_PX;
    this.canvas.style.display = 'block';
    this.canvas.style.borderRadius = '4px';
    this.canvas.style.background = '#0d2a36';
    this.root.appendChild(this.canvas);

    this.label = document.createElement('div');
    this.label.className = 'lbl';
    this.label.style.marginTop = '5px';
    this.label.style.fontSize = '11px';
    this.label.style.textAlign = 'center';
    this.root.appendChild(this.label);

    parent.appendChild(this.root);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    this.ctx = ctx;
  }

  setBathymetry(df: DepthField, geo: Geo): void {
    this.df = df;
    const m = df.manifest;
    [this.westE, this.northN] = geo.toLocal({ lat: m.ulLat, lon: m.ulLon });
    [this.eastE, this.southN] = geo.toLocal({
      lat: m.ulLat - (m.rows - 1) * m.dLat,
      lon: m.ulLon + (m.cols - 1) * m.dLon,
    });

    const bmp = document.createElement('canvas');
    bmp.width = m.cols;
    bmp.height = m.rows;
    const bctx = bmp.getContext('2d');
    if (!bctx) return;

    const img = bctx.createImageData(m.cols, m.rows);
    const d = img.data;
    for (let r = 0; r < m.rows; r++) {
      for (let c = 0; c < m.cols; c++) {
        const elev = df.sampleGrid(r, c);
        let R = 216;
        let G = 207;
        let B = 168; // #d8cfa8 land
        if (elev !== null && elev < 0) {
          const h = -elev;
          if (h < 2.2) {
            R = 126;
            G = 196;
            B = 230; // #7ec4e6 shoal danger
          } else if (h < 4.0) {
            R = 185;
            G = 223;
            B = 242; // #b9dff2
          } else if (h < 6.5) {
            R = 228;
            G = 242;
            B = 248; // #e4f2f8
          } else {
            R = 247;
            G = 251;
            B = 253; // #f7fbfd dredged channel
          }
        }
        const i = (r * m.cols + c) * 4;
        d[i] = R;
        d[i + 1] = G;
        d[i + 2] = B;
        d[i + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);
    this.chartBitmap = bmp;
  }

  setChannel(waypointsLocal: [number, number][]): void {
    this.channelLocal = waypointsLocal;
  }

  clearTrail(): void {
    this.trail.length = 0;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.style.display = this.visible ? '' : 'none';
  }

  zoomIn(): void {
    this.rangeIdx = Math.max(0, this.rangeIdx - 1);
  }

  zoomOut(): void {
    this.rangeIdx = Math.min(RANGES_KM.length - 1, this.rangeIdx + 1);
  }

  update(v: VesselSnapshot | undefined): void {
    if (!this.visible || !v) return;

    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(v.east - last[0], v.north - last[1]) >= 20) {
      this.trail.push([v.east, v.north]);
      if (this.trail.length > 250) this.trail.shift();
    }

    const rangeKm = RANGES_KM[this.rangeIdx]!;
    const halfM = (rangeKm * 1000) / 2;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, SIZE_PX, SIZE_PX);
    ctx.fillStyle = '#0d2a36';
    ctx.fillRect(0, 0, SIZE_PX, SIZE_PX);

    const toPx = (east: number, north: number): [number, number] => [
      ((east - (v.east - halfM)) / (2 * halfM)) * SIZE_PX,
      ((v.north + halfM - north) / (2 * halfM)) * SIZE_PX,
    ];

    if (this.chartBitmap && this.df) {
      const m = this.df.manifest;
      const widthM = this.eastE - this.westE;
      const heightM = this.northN - this.southN;
      const sx = ((v.east - halfM - this.westE) / widthM) * m.cols;
      const sy = ((this.northN - (v.north + halfM)) / heightM) * m.rows;
      const sw = ((2 * halfM) / widthM) * m.cols;
      const sh = ((2 * halfM) / heightM) * m.rows;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.chartBitmap, sx, sy, sw, sh, 0, 0, SIZE_PX, SIZE_PX);
    }

    // Channel centerline
    if (this.channelLocal.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(192, 48, 128, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      this.channelLocal.forEach(([e, n], i) => {
        const [px, py] = toPx(e, n);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Breadcrumb trail
    if (this.trail.length >= 2) {
      ctx.save();
      ctx.strokeStyle = 'rgba(20, 90, 140, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      this.trail.forEach(([e, n], i) => {
        const [px, py] = toPx(e, n);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Own-ship chevron centered in the chart.
    ctx.save();
    ctx.translate(SIZE_PX / 2, SIZE_PX / 2);
    ctx.rotate(v.heading);
    ctx.fillStyle = v.damage.isGrounded ? '#e03a32' : '#d67a16';
    ctx.strokeStyle = '#111820';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    this.label.textContent = `${rangeKm} km · M chart · -/= zoom`;
  }
}
