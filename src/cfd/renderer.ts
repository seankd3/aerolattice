import { COLORMAP_LUTS } from './colormaps.ts';
import { CELL_SOLID, CELL_WALL, type ColormapName, type FieldMode, type SolverConfig } from './types.ts';

export interface RenderOptions {
  field: FieldMode;
  colormap: ColormapName;
  showParticles: boolean;
  streamlines: boolean;
  showVectors: boolean;
  showGrid: boolean;
  cylinder?: { cx: number; cy: number; radius: number };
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

const SOLID_FILL_ABGR = 0xffe6ecee;
const WALL_FILL_ABGR = 0xff201815;

export class FlowRenderer {
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imgData: ImageData | null = null;
  private pixels32: Uint32Array | null = null;
  private lastNx = 0;
  private lastNy = 0;

  // Same initial tracer locations for both halves of a matched comparison.
  private seed = 42;
  private random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  private readonly maxParticles = 2100;
  private px = new Float32Array(this.maxParticles);
  private py = new Float32Array(this.maxParticles);
  private pAge = new Float32Array(this.maxParticles);
  private particlesInitialized = false;

  constructor() {
    this.offscreen = document.createElement('canvas');
    const ctx = this.offscreen.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable');
    this.offCtx = ctx;
  }

  public resetParticles(nx: number, ny: number, reverse = false): void {
    this.seed = 42;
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
    spreadAcrossDomain: boolean,
  ): void {
    this.px[i] = spreadAcrossDomain ? this.random() * (nx - 1) : reverse ? nx - 3 : 2;
    this.py[i] = this.random() * (ny - 1);
    this.pAge[i] = spreadAcrossDomain ? this.random() * 2400 : 0;
  }

  private sampleVelocity(field: FlowFieldView, x: number, y: number): [number, number] {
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
      (1 - fx) * (1 - fy) * ux[i00] + fx * (1 - fy) * ux[i10] + (1 - fx) * fy * ux[i01] + fx * fy * ux[i11];
    const vy =
      (1 - fx) * (1 - fy) * uy[i00] + fx * (1 - fy) * uy[i10] + (1 - fx) * fy * uy[i01] + fx * fy * uy[i11];
    return [vx, vy];
  }

  public advectParticles(field: FlowFieldView, steps: number): void {
    const { nx, ny, config, cellType } = field;
    if (!this.particlesInitialized) this.resetParticles(nx, ny, !!config.reverseFlow);
    const n = Math.ceil(steps / 3);
    const dt = steps / Math.max(1, n);
    for (let i = 0; i < this.maxParticles; i++) {
      let x = this.px[i],
        y = this.py[i];
      this.pAge[i] += steps;
      for (let j = 0; j < n; j++) {
        const [u, v] = this.sampleVelocity(field, x, y);
        const [a, b] = this.sampleVelocity(field, x + (u * dt) / 2, y + (v * dt) / 2);
        x += a * dt;
        y += b * dt;
        const ct = cellType[Math.round(y) * nx + Math.round(x)];
        if (
          x < 0 ||
          x >= nx - 1 ||
          y < 0 ||
          y >= ny - 1 ||
          ct === CELL_SOLID ||
          ct === CELL_WALL ||
          this.pAge[i] > 2600
        ) {
          this.respawnParticle(
            i,
            nx,
            ny,
            !!config.reverseFlow,
            config.boundaryMode === 'lid-cavity' || this.random() < 0.55,
          );
          break;
        }
        this.px[i] = x;
        this.py[i] = y;
      }
    }
  }

  // Instantaneous streamlines. Integrate the direction of the local velocity
  // in both directions and keep a spacing mask so recirculation stays legible.
  private lines(ctx: CanvasRenderingContext2D, f: FlowFieldView, sx: number, sy: number) {
    const { nx, ny, cellType } = f;
    const spacing = ny / 44,
      stride = Math.ceil(nx / spacing);
    const seen = new Int32Array(stride * Math.ceil(ny / spacing));
    let id = 0;
    ctx.beginPath();
    for (let col = 0; col < stride; col++) {
      for (let row = 0; row < 44; row++) {
        if (seen[row * stride + col]) continue;
        ++id;
        for (const sign of [1, -1]) {
          let x = (col + 0.5) * spacing,
            y = (row + 0.5) * spacing;
          ctx.moveTo(x * sx, (ny - 1 - y) * sy);
          for (let j = 0; j < 2 * nx && x >= 0 && x < nx - 1 && y >= 0 && y < ny - 1; j++) {
            const index = Math.floor(y / spacing) * stride + Math.floor(x / spacing);
            if (seen[index] && seen[index] !== id) break;
            seen[index] = id;
            const [u, v] = this.sampleVelocity(f, x, y);
            const length = Math.hypot(u, v);
            if (length < 0.002) break;
            const [a, b] = this.sampleVelocity(
              f,
              x + (sign * 0.35 * u) / length,
              y + (sign * 0.35 * v) / length,
            );
            const dt = (sign * 0.7) / Math.max(0.002, Math.hypot(a, b));
            x += dt * a;
            y += dt * b;
            const ct = cellType[Math.round(y) * nx + Math.round(x)];
            if (ct === CELL_SOLID || ct === CELL_WALL) break;
            ctx.lineTo(x * sx, (ny - 1 - y) * sy);
            if (j > 12 && Math.hypot(x - (col + 0.5) * spacing, y - (row + 0.5) * spacing) < 0.45) break;
          }
        }
      }
    }
    ctx.strokeStyle = 'rgba(195,229,255,0.23)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  public render(
    canvas: HTMLCanvasElement,
    field: FlowFieldView,
    opts: RenderOptions,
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
      const wScale = (uRef / Math.max(8, config.charLength)) * 4.2;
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
      maxVal = 0.002;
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
          pix[dstRow + x] = SOLID_FILL_ABGR;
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
          val = (rho[idx] - 1.0) / 3.0 / qDyn;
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

    const cw = canvas.clientWidth || canvas.width;
    const ch = canvas.clientHeight || canvas.height;
    ctx.setTransform(canvas.width / cw, 0, 0, canvas.height / ch, 0, 0);
    ctx.imageSmoothingEnabled = !opts.showGrid;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, cw, ch);

    const sx = cw / nx,
      sy = ch / ny;
    ctx.translate(sx / 2, sy / 2);
    if (opts.streamlines) this.lines(ctx, field, sx, sy);

    // Optional subtle technical grid
    if (opts.showGrid) {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.lineWidth = 1;
      const stride = sx >= 4 ? 1 : 5;
      ctx.beginPath();
      for (let gx = -sx / 2; gx < cw; gx += stride * sx) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, ch);
      }
      for (let gy = -sy / 2; gy < ch; gy += stride * sy) {
        ctx.moveTo(0, gy);
        ctx.lineTo(cw, gy);
      }
      ctx.stroke();
    }

    if (opts.showParticles) {
      ctx.lineCap = 'round';
      // Short streaks tangent to the velocity, anchored to the advected tracers.
      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath();
        for (let i = layer; i < Math.min(this.maxParticles, cw * 1.2); i += 3) {
          const x = this.px[i],
            y = this.py[i];
          const [u, v] = this.sampleVelocity(field, x, y);
          if (u * u + v * v < 0.00001) continue;
          const dt = (1.3 + layer * 0.65) / config.uInlet;
          ctx.moveTo(x * sx, (ny - 1 - y) * sy);
          ctx.lineTo((x - dt * u) * sx, (ny - 1 - y + dt * v) * sy);
        }
        ctx.lineWidth = 0.85 + layer * 0.19;
        ctx.strokeStyle = ['#d2f3ff38', '#d2f3ff60', '#e5faff92'][layer];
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
          ctx.lineTo(px0 + dx * 0.68 - dy * 0.21, py0 + dy * 0.68 + dx * 0.21);
          ctx.moveTo(px0 + dx, py0 + dy);
          ctx.lineTo(px0 + dx * 0.68 + dy * 0.21, py0 + dy * 0.68 - dx * 0.21);
        }
      }
      ctx.stroke();
    }

    // The analytic outline is the input shape. Grid mode reveals the actual
    // staircase boundary used by the lattice.
    if (opts.cylinder && !opts.showGrid) {
      const { cx, cy, radius } = opts.cylinder;
      ctx.beginPath();
      ctx.arc(cx * (nx - 1) * sx, (1 - cy) * (ny - 1) * sy, radius * ny * sy, 0, Math.PI * 2);
      ctx.fillStyle = '#e9eef4';
      ctx.fill();
      ctx.strokeStyle = '#122237';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Optional cross-section wake rake line
    if (opts.crossSectionX !== null) {
      const rx = Math.round(opts.crossSectionX * (nx - 1)) * sx;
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
