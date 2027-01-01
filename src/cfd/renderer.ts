import { COLORMAP_LUTS } from './colormaps.ts';
import {
  CELL_SOLID,
  CELL_WALL,
  type ColormapName,
  type FieldMode,
  type SolverConfig,
} from './types.ts';

export interface RenderOptions {
  field: FieldMode;
  colormap: ColormapName;
  showParticles: boolean;
  showVectors: boolean;
  showGrid: boolean;
  crossSectionX: number | null; // 0..1 normalized
  probePos: { gx: number; gy: number } | null;
}

export interface FlowFieldView {
  nx: number;
  ny: number;
  config: SolverConfig;
  cellType: Uint8Array;
  ux: Float32Array;
  uy: Float32Array;
  rho: Float32Array;
  vorticity: Float32Array;
  nuT: Float32Array;
}

const SOLID_FILL_ABGR = (255 << 24) | (68 << 16) | (54 << 8) | 44;   // Metallic slate #2c3644
const SOLID_EDGE_ABGR = (255 << 24) | (248 << 16) | (189 << 8) | 56; // Crisp cyan highlight #38bdf8
const WALL_FILL_ABGR = (255 << 24) | (38 << 16) | (28 << 8) | 22;    // Deep channel wall #161c26

export class FlowRenderer {
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imgData: ImageData | null = null;
  private pixels32: Uint32Array | null = null;
  private lastNx = 0;
  private lastNy = 0;

  // Advected Lagrangian dye/tracer particles
  private readonly maxParticles = 1400;
  private px = new Float32Array(1400);
  private py = new Float32Array(1400);
  private prevPx = new Float32Array(1400);
  private prevPy = new Float32Array(1400);
  private pAge = new Float32Array(1400);
  private pStream = new Uint8Array(1400);
  private particlesInitialized = false;

  constructor() {
    this.offscreen = document.createElement('canvas');
    const ctx = this.offscreen.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.offCtx = ctx;
  }

  public resetParticles(nx: number, ny: number, reverse = false): void {
    for (let i = 0; i < this.maxParticles; i++) {
      this.respawnParticle(i, nx, ny, reverse, true);
    }
    this.particlesInitialized = true;
  }

  private respawnParticle(
    i: number,
    nx: number,
    ny: number,
    reverse: boolean,
    spreadAcrossDomain: boolean
  ): void {
    // 12 crisp smoke rake streams across the middle 75% of the tunnel
    const rakeCount = 12;
    const streamId = i % rakeCount;
    this.pStream[i] = streamId;
    const yFrac = 0.14 + (streamId / (rakeCount - 1)) * 0.72 + (Math.random() - 0.5) * 0.012;
    const x = spreadAcrossDomain
      ? 2 + Math.random() * (nx - 4)
      : reverse
        ? nx - 3 - Math.random() * 4
        : 2 + Math.random() * 4;
    const y = Math.max(2, Math.min(ny - 3, yFrac * (ny - 1)));
    this.px[i] = x;
    this.py[i] = y;
    this.prevPx[i] = x;
    this.prevPy[i] = y;
    this.pAge[i] = spreadAcrossDomain ? Math.random() * 140 : 0;
  }

  private sampleVelocity(
    field: FlowFieldView,
    x: number,
    y: number
  ): [number, number] {
    const { nx, ny, ux, uy } = field;
    const ix = Math.max(0, Math.min(nx - 2, Math.floor(x)));
    const iy = Math.max(0, Math.min(ny - 2, Math.floor(y)));
    const fx = x - ix;
    const fy = y - iy;
    const i00 = iy * nx + ix;
    const i10 = i00 + 1;
    const i01 = i00 + nx;
    const i11 = i01 + 1;

    const vx =
      (1 - fx) * (1 - fy) * ux[i00] +
      fx * (1 - fy) * ux[i10] +
      (1 - fx) * fy * ux[i01] +
      fx * fy * ux[i11];
    const vy =
      (1 - fx) * (1 - fy) * uy[i00] +
      fx * (1 - fy) * uy[i10] +
      (1 - fx) * fy * uy[i01] +
      fx * fy * uy[i11];
    return [vx, vy];
  }

  public advectParticles(field: FlowFieldView, substeps = 4): void {
    const { nx, ny, cellType, config } = field;
    const rev = Boolean(config.reverseFlow);
    if (!this.particlesInitialized || this.lastNx !== nx || this.lastNy !== ny) {
      this.resetParticles(nx, ny, rev);
    }

    const dt = 4.5;
    for (let i = 0; i < this.maxParticles; i++) {
      this.prevPx[i] = this.px[i];
      this.prevPy[i] = this.py[i];
      let x = this.px[i];
      let y = this.py[i];
      let dead = false;

      for (let s = 0; s < substeps; s++) {
        // RK2 midpoint advection
        const [vx1, vy1] = this.sampleVelocity(field, x, y);
        const mx = x + 0.5 * dt * vx1;
        const my = y + 0.5 * dt * vy1;
        if (mx < 1 || mx >= nx - 2 || my < 1 || my >= ny - 2) {
          dead = true;
          break;
        }
        const [vx2, vy2] = this.sampleVelocity(field, mx, my);
        x += dt * vx2;
        y += dt * vy2;
        if (x < 1 || x >= nx - 2 || y < 1 || y >= ny - 2) {
          dead = true;
          break;
        }
        const ct = cellType[Math.round(y) * nx + Math.round(x)];
        if (ct === CELL_SOLID || ct === CELL_WALL) {
          dead = true;
          break;
        }
      }

      this.pAge[i] += 1;
      if (dead || this.pAge[i] > 220) {
        this.respawnParticle(i, nx, ny, rev, false);
      } else {
        this.px[i] = x;
        this.py[i] = y;
      }
    }
  }

  public render(
    canvas: HTMLCanvasElement,
    field: FlowFieldView,
    opts: RenderOptions
  ): { minVal: number; maxVal: number; unit: string } {
    const { nx, ny, cellType, ux, uy, rho, vorticity, nuT, config } = field;

    if (nx !== this.lastNx || ny !== this.lastNy || !this.imgData || !this.pixels32) {
      this.offscreen.width = nx;
      this.offscreen.height = ny;
      this.imgData = this.offCtx.createImageData(nx, ny);
      this.pixels32 = new Uint32Array(this.imgData.data.buffer);
      this.lastNx = nx;
      this.lastNy = ny;
    }

    const lut = COLORMAP_LUTS[opts.colormap];
    const pix = this.pixels32;
    const uRef = Math.max(0.01, config.uInlet);
    const qDyn = 0.5 * uRef * uRef;

    let minVal = 0;
    let maxVal = 1;
    let unit = 'u / U∞';

    if (opts.field === 'velocity') {
      minVal = 0;
      maxVal = 1.85;
      unit = '|u| / U∞';
    } else if (opts.field === 'vorticity') {
      const wScale = (uRef / Math.max(8, config.charLength)) * 7.5;
      minVal = -wScale;
      maxVal = wScale;
      unit = 'ω (1/Δt)';
    } else if (opts.field === 'pressure') {
      minVal = -2.2;
      maxVal = 1.5;
      unit = 'Cp';
    } else if (opts.field === 'schlieren') {
      minVal = 0;
      maxVal = 0.008;
      unit = '|∇ρ|';
    } else {
      minVal = 0;
      maxVal = 0.04;
      unit = 'ν_t';
    }

    const invRange = 255 / Math.max(1e-9, maxVal - minVal);

    // Flip Y when writing to canvas so physics y=0 is at bottom and y=ny-1 is at top
    for (let y = 0; y < ny; y++) {
      const srcRow = y * nx;
      const dstRow = (ny - 1 - y) * nx;

      for (let x = 0; x < nx; x++) {
        const idx = srcRow + x;
        const ct = cellType[idx];

        if (ct === CELL_SOLID) {
          // Highlight boundary edge of solid body for razor-sharp CAD look
          const isEdge =
            (x > 0 && cellType[idx - 1] !== CELL_SOLID) ||
            (x < nx - 1 && cellType[idx + 1] !== CELL_SOLID) ||
            (y > 0 && cellType[idx - nx] !== CELL_SOLID) ||
            (y < ny - 1 && cellType[idx + nx] !== CELL_SOLID);
          pix[dstRow + x] = isEdge ? SOLID_EDGE_ABGR : SOLID_FILL_ABGR;
          continue;
        }
        if (ct === CELL_WALL) {
          pix[dstRow + x] = WALL_FILL_ABGR;
          continue;
        }

        let val = 0;
        if (opts.field === 'velocity') {
          val = Math.sqrt(ux[idx] * ux[idx] + uy[idx] * uy[idx]) / uRef;
        } else if (opts.field === 'vorticity') {
          val = vorticity[idx];
        } else if (opts.field === 'pressure') {
          val = ((rho[idx] - 1.0) / 3.0) / qDyn;
        } else if (opts.field === 'schlieren') {
          if (x > 0 && x < nx - 1 && y > 0 && y < ny - 1) {
            const drdx = 0.5 * (rho[idx + 1] - rho[idx - 1]);
            const drdy = 0.5 * (rho[idx + nx] - rho[idx - nx]);
            val = Math.sqrt(drdx * drdx + drdy * drdy);
          }
        } else {
          val = nuT[idx];
        }

        let cIdx = Math.round((val - minVal) * invRange);
        if (cIdx < 0) cIdx = 0;
        else if (cIdx > 255) cIdx = 255;
        pix[dstRow + x] = lut[cIdx];
      }
    }

    this.offCtx.putImageData(this.imgData, 0, 0);

    const ctx = canvas.getContext('2d');
    if (!ctx) return { minVal, maxVal, unit };

    const cw = canvas.width;
    const ch = canvas.height;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, cw, ch);

    const sx = cw / (nx - 1);
    const sy = ch / (ny - 1);

    // Optional subtle technical grid
    if (opts.showGrid) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      const stepPx = Math.max(36, Math.round(cw / 16));
      ctx.beginPath();
      for (let gx = stepPx; gx < cw; gx += stepPx) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, ch);
      }
      for (let gy = stepPx; gy < ch; gy += stepPx) {
        ctx.moveTo(0, gy);
        ctx.lineTo(cw, gy);
      }
      ctx.stroke();
    }

    // Advected smoke/tracer streaks
    if (opts.showParticles) {
      ctx.lineWidth = 1.45;
      ctx.lineCap = 'round';
      for (let i = 0; i < this.maxParticles; i++) {
        const x1 = this.prevPx[i] * sx;
        const y1 = (ny - 1 - this.prevPy[i]) * sy;
        const x2 = this.px[i] * sx;
        const y2 = (ny - 1 - this.py[i]) * sy;
        const dist2 = (x2 - x1) * (x2 - x1) + (y2 - y1) * (y2 - y1);
        if (dist2 > 2500 || dist2 < 0.05) continue;

        const alpha = Math.min(0.75, this.pAge[i] / 18) * (1 - this.pAge[i] / 230);
        if (alpha <= 0.02) continue;
        const even = (this.pStream[i] & 1) === 0;
        ctx.strokeStyle = even
          ? `rgba(224, 242, 254, ${alpha.toFixed(2)})`
          : `rgba(125, 211, 252, ${(alpha * 0.85).toFixed(2)})`;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }

    // Optional velocity quiver vectors
    if (opts.showVectors) {
      const stride = Math.max(8, Math.round(nx / 26));
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let y = stride; y < ny - stride; y += stride) {
        for (let x = stride; x < nx - stride; x += stride) {
          const idx = y * nx + x;
          if (cellType[idx] === CELL_SOLID || cellType[idx] === CELL_WALL) continue;
          const vx = ux[idx] / uRef;
          const vy = uy[idx] / uRef;
          const mag = Math.sqrt(vx * vx + vy * vy);
          if (mag < 0.05) continue;
          const px0 = x * sx;
          const py0 = (ny - 1 - y) * sy;
          const len = Math.min(18, mag * 11);
          const dx = (vx / mag) * len;
          const dy = -(vy / mag) * len;
          ctx.moveTo(px0, py0);
          ctx.lineTo(px0 + dx, py0 + dy);
        }
      }
      ctx.stroke();
    }

    // Optional cross-section wake rake line
    if (opts.crossSectionX !== null) {
      const rx = opts.crossSectionX * cw;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, ch);
      ctx.stroke();
      ctx.restore();
    }

    // Optional point probe reticle
    if (opts.probePos) {
      const px0 = opts.probePos.gx * sx;
      const py0 = (ny - 1 - opts.probePos.gy) * sy;
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px0, py0, 6, 0, Math.PI * 2);
      ctx.moveTo(px0 - 10, py0);
      ctx.lineTo(px0 - 3, py0);
      ctx.moveTo(px0 + 3, py0);
      ctx.lineTo(px0 + 10, py0);
      ctx.moveTo(px0, py0 - 10);
      ctx.lineTo(px0, py0 - 3);
      ctx.moveTo(px0, py0 + 3);
      ctx.lineTo(px0, py0 + 10);
      ctx.stroke();
    }

    return { minVal, maxVal, unit };
  }
}
