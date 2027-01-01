import type { ProbeReading, SolverConfig, SurfaceCpPoint, TelemetryPoint } from './types.ts';
import { LbmCpuSolver, dampingWidth } from './lbm-cpu.ts';

const LBM_WGSL = /* wgsl */ `
struct Params {
  nx: u32,
  ny: u32,
  nCells: u32,
  boundaryMode: u32, // 0 = wind-tunnel, 1 = channel, 2 = lid-cavity
  uTarget: f32,
  tauBase: f32,
  cs2: f32,
  reverseFlow: u32,
  spongeWidth: u32,
  inletWidth: u32,
  _pad1: u32,
  _pad2: u32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> cellType: array<u32>;
@group(0) @binding(2) var<storage, read> fIn: array<f32>;
@group(0) @binding(3) var<storage, read_write> fOut: array<f32>;
@group(0) @binding(4) var<storage, read_write> macroOut: array<vec4<f32>>; // ux, uy, rho, nuT
@group(0) @binding(5) var<storage, read_write> forceField: array<vec2<f32>>;

const CELL_FLUID: u32 = 0u;
const CELL_SOLID: u32 = 1u;
const CELL_WALL: u32 = 2u;
const CELL_INLET: u32 = 3u;
const CELL_OUTLET: u32 = 4u;
const TRT_LAMBDA: f32 = 0.25;

@compute @workgroup_size(16, 16)
fn collide_stream(@builtin(global_invocation_id) gid: vec3<u32>) {
  let x = gid.x;
  let y = gid.y;
  if (x >= params.nx || y >= params.ny) { return; }

  let idx = y * params.nx + x;
  let n = params.nCells;
  let ct = cellType[idx];

  forceField[idx] = vec2<f32>(0.0, 0.0);

  if (ct == CELL_SOLID || ct == CELL_WALL) {
    macroOut[idx] = vec4<f32>(0.0, 0.0, 1.0, 0.0);
    return;
  }

  let f0 = fIn[idx];
  let f1 = fIn[n + idx];
  let f2 = fIn[2u * n + idx];
  let f3 = fIn[3u * n + idx];
  let f4 = fIn[4u * n + idx];
  let f5 = fIn[5u * n + idx];
  let f6 = fIn[6u * n + idx];
  let f7 = fIn[7u * n + idx];
  let f8 = fIn[8u * n + idx];

  let r = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8;
  let invR = select(1.0, 1.0 / r, r > 1e-6);
  var vx = ((f1 - f3) + (f5 - f6 - f7 + f8)) * invR;
  var vy = ((f2 - f4) + (f5 + f6 - f7 - f8)) * invR;

  let spd2 = vx * vx + vy * vy;
  if (spd2 > 0.16) {
    let sc = 0.4 / sqrt(spd2);
    vx *= sc;
    vy *= sc;
  }

  let u2 = vx * vx + vy * vy;
  let feq0 = (4.0 / 9.0) * r * (1.0 - 1.5 * u2);
  let feq1 = (1.0 / 9.0) * r * (1.0 + 3.0 * vx + 4.5 * vx * vx - 1.5 * u2);
  let feq2 = (1.0 / 9.0) * r * (1.0 + 3.0 * vy + 4.5 * vy * vy - 1.5 * u2);
  let feq3 = (1.0 / 9.0) * r * (1.0 - 3.0 * vx + 4.5 * vx * vx - 1.5 * u2);
  let feq4 = (1.0 / 9.0) * r * (1.0 - 3.0 * vy + 4.5 * vy * vy - 1.5 * u2);
  let v5 = vx + vy;
  let v6 = -vx + vy;
  let feq5 = (1.0 / 36.0) * r * (1.0 + 3.0 * v5 + 4.5 * v5 * v5 - 1.5 * u2);
  let feq6 = (1.0 / 36.0) * r * (1.0 + 3.0 * v6 + 4.5 * v6 * v6 - 1.5 * u2);
  let feq7 = (1.0 / 36.0) * r * (1.0 - 3.0 * v5 + 4.5 * v5 * v5 - 1.5 * u2);
  let feq8 = (1.0 / 36.0) * r * (1.0 - 3.0 * v6 + 4.5 * v6 * v6 - 1.5 * u2);

  var tau = params.tauBase;
  if (params.spongeWidth > 0u) {
    let distOut = select(params.nx - 1u - x, x, params.reverseFlow == 1u);
    if (distOut < params.spongeWidth) {
      let s = f32(params.spongeWidth - distOut) / f32(params.spongeWidth);
      tau += 0.15 * s * s;
    }
  }

  var nuT = 0.0;
  if (params.cs2 > 0.0) {
    let n1 = f1 - feq1;
    let n2 = f2 - feq2;
    let n3 = f3 - feq3;
    let n4 = f4 - feq4;
    let n5 = f5 - feq5;
    let n6 = f6 - feq6;
    let n7 = f7 - feq7;
    let n8 = f8 - feq8;
    let pxx = n1 + n3 + n5 + n6 + n7 + n8;
    let pyy = n2 + n4 + n5 + n6 + n7 + n8;
    let pxy = n5 - n6 + n7 - n8;
    let qNorm = sqrt(pxx * pxx + pyy * pyy + 2.0 * pxy * pxy);
    let tauEff = 0.5 * (tau + sqrt(tau * tau + 18.0 * 1.41421356 * params.cs2 * qNorm * invR));
    nuT = (tauEff - tau) / 3.0;
    tau = tauEff;
  }

  macroOut[idx] = vec4<f32>(vx, vy, r, nuT);

  let wp = 1.0 / tau;
  let wm = 1.0 / (TRT_LAMBDA / (tau - 0.5) + 0.5);

  let g0 = f0 - wp * (f0 - feq0);
  let g1 = f1 - wp * (0.5 * (f1 + f3) - 0.5 * (feq1 + feq3)) - wm * (0.5 * (f1 - f3) - 0.5 * (feq1 - feq3));
  let g3 = f3 - wp * (0.5 * (f1 + f3) - 0.5 * (feq1 + feq3)) + wm * (0.5 * (f1 - f3) - 0.5 * (feq1 - feq3));
  let g2 = f2 - wp * (0.5 * (f2 + f4) - 0.5 * (feq2 + feq4)) - wm * (0.5 * (f2 - f4) - 0.5 * (feq2 - feq4));
  let g4 = f4 - wp * (0.5 * (f2 + f4) - 0.5 * (feq2 + feq4)) + wm * (0.5 * (f2 - f4) - 0.5 * (feq2 - feq4));
  let g5 = f5 - wp * (0.5 * (f5 + f7) - 0.5 * (feq5 + feq7)) - wm * (0.5 * (f5 - f7) - 0.5 * (feq5 - feq7));
  let g7 = f7 - wp * (0.5 * (f5 + f7) - 0.5 * (feq5 + feq7)) + wm * (0.5 * (f5 - f7) - 0.5 * (feq5 - feq7));
  let g6 = f6 - wp * (0.5 * (f6 + f8) - 0.5 * (feq6 + feq8)) - wm * (0.5 * (f6 - f8) - 0.5 * (feq6 - feq8));
  let g8 = f8 - wp * (0.5 * (f6 + f8) - 0.5 * (feq6 + feq8)) + wm * (0.5 * (f6 - f8) - 0.5 * (feq6 - feq8));

  fOut[idx] = g0;
  var fx: f32 = 0.0;
  var fy: f32 = 0.0;

  // Dir 1 (+1, 0)
  if (x + 1u < params.nx) {
    let ni = idx + 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[3u * n + idx] = g1; fx += 2.0 * g1; }
    else if (nct == CELL_WALL) { fOut[3u * n + idx] = g1; }
    else { fOut[1u * n + ni] = g1; }
  }
  // Dir 3 (-1, 0)
  if (x > 0u) {
    let ni = idx - 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[1u * n + idx] = g3; fx -= 2.0 * g3; }
    else if (nct == CELL_WALL) { fOut[1u * n + idx] = g3; }
    else { fOut[3u * n + ni] = g3; }
  }
  // Dir 2 (0, +1)
  if (y + 1u < params.ny) {
    let ni = idx + params.nx;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[4u * n + idx] = g2; fy += 2.0 * g2; }
    else if (nct == CELL_WALL) { fOut[4u * n + idx] = g2; }
    else { fOut[2u * n + ni] = g2; }
  } else if (params.boundaryMode == 0u) {
    fOut[4u * n + idx] = g2;
  }
  // Dir 4 (0, -1)
  if (y > 0u) {
    let ni = idx - params.nx;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[2u * n + idx] = g4; fy -= 2.0 * g4; }
    else if (nct == CELL_WALL) { fOut[2u * n + idx] = g4; }
    else { fOut[4u * n + ni] = g4; }
  } else if (params.boundaryMode == 0u) {
    fOut[2u * n + idx] = g4;
  }
  // Dir 5 (+1, +1)
  if (x + 1u < params.nx && y + 1u < params.ny) {
    let ni = idx + params.nx + 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[7u * n + idx] = g5; fx += 2.0 * g5; fy += 2.0 * g5; }
    else if (nct == CELL_WALL) { fOut[7u * n + idx] = g5; }
    else { fOut[5u * n + ni] = g5; }
  } else if (x + 1u < params.nx && y + 1u == params.ny && params.boundaryMode == 0u) {
    fOut[8u * n + (idx + 1u)] = g5;
  }
  // Dir 6 (-1, +1)
  if (x > 0u && y + 1u < params.ny) {
    let ni = idx + params.nx - 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[8u * n + idx] = g6; fx -= 2.0 * g6; fy += 2.0 * g6; }
    else if (nct == CELL_WALL) { fOut[8u * n + idx] = g6; }
    else { fOut[6u * n + ni] = g6; }
  } else if (x > 0u && y + 1u == params.ny && params.boundaryMode == 0u) {
    fOut[7u * n + (idx - 1u)] = g6;
  }
  // Dir 7 (-1, -1)
  if (x > 0u && y > 0u) {
    let ni = idx - params.nx - 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[5u * n + idx] = g7; fx -= 2.0 * g7; fy -= 2.0 * g7; }
    else if (nct == CELL_WALL) { fOut[5u * n + idx] = g7; }
    else { fOut[7u * n + ni] = g7; }
  } else if (x > 0u && y == 0u && params.boundaryMode == 0u) {
    fOut[6u * n + (idx - 1u)] = g7;
  }
  // Dir 8 (+1, -1)
  if (x + 1u < params.nx && y > 0u) {
    let ni = idx - params.nx + 1u;
    let nct = cellType[ni];
    if (nct == CELL_SOLID) { fOut[6u * n + idx] = g8; fx += 2.0 * g8; fy -= 2.0 * g8; }
    else if (nct == CELL_WALL) { fOut[6u * n + idx] = g8; }
    else { fOut[8u * n + ni] = g8; }
  } else if (x + 1u < params.nx && y == 0u && params.boundaryMode == 0u) {
    fOut[5u * n + (idx + 1u)] = g8;
  }

  forceField[idx] = vec2<f32>(fx, fy);
}

@compute @workgroup_size(64)
fn apply_bc(@builtin(global_invocation_id) gid: vec3<u32>) {
  let k = gid.x;
  let n = params.nCells;

  if (params.boundaryMode == 2u) {
    // Lid-driven cavity top wall
    if (k == 0u || k >= params.nx - 1u) { return; }
    let idx = (params.ny - 1u) * params.nx + k;
    let f0 = fOut[idx];
    let f1 = fOut[1u * n + idx];
    let f3 = fOut[3u * n + idx];
    let f2 = fOut[2u * n + idx];
    let f5 = fOut[5u * n + idx];
    let f6 = fOut[6u * n + idx];
    let rhoW = f0 + f1 + f3 + 2.0 * (f2 + f5 + f6);
    fOut[4u * n + idx] = f2;
    fOut[7u * n + idx] = f5 + 0.5 * (f1 - f3) - 0.5 * rhoW * params.uTarget;
    fOut[8u * n + idx] = f6 - 0.5 * (f1 - f3) + 0.5 * rhoW * params.uTarget;
    return;
  }

  if (k >= params.ny) { return; }

  if (params.reverseFlow == 0u) {
    // Left inlet
    let idxL = k * params.nx;
    if (cellType[idxL] == CELL_INLET) {
      let f0 = fOut[idxL];
      let f2 = fOut[2u * n + idxL];
      let f4 = fOut[4u * n + idxL];
      let f3 = fOut[3u * n + idxL];
      let f6 = fOut[6u * n + idxL];
      let f7 = fOut[7u * n + idxL];
      let rhoW = (f0 + f2 + f4 + 2.0 * (f3 + f6 + f7)) / (1.0 - params.uTarget);
      fOut[1u * n + idxL] = f3 + (2.0 / 3.0) * rhoW * params.uTarget;
      fOut[5u * n + idxL] = f7 - 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * params.uTarget;
      fOut[8u * n + idxL] = f6 + 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * params.uTarget;
    }
    // Right outlet
    let idxR = k * params.nx + (params.nx - 1u);
    if (cellType[idxR] == CELL_OUTLET) {
      let prev = idxR - 1u;
      let f0 = fOut[idxR];
      let f2 = fOut[2u * n + idxR];
      let f4 = fOut[4u * n + idxR];
      let f1 = fOut[1u * n + idxR];
      let f5 = fOut[5u * n + idxR];
      let f8 = fOut[8u * n + idxR];
      let uxOut = clamp(-1.0 + (f0 + f2 + f4 + 2.0 * (f1 + f5 + f8)), -0.05, 0.25);
      fOut[3u * n + idxR] = 0.08 * (f1 - (2.0 / 3.0) * uxOut) + 0.92 * fOut[3u * n + prev];
      fOut[7u * n + idxR] = 0.08 * (f5 + 0.5 * (f2 - f4) - (1.0 / 6.0) * uxOut) + 0.92 * fOut[7u * n + prev];
      fOut[6u * n + idxR] = 0.08 * (f8 - 0.5 * (f2 - f4) - (1.0 / 6.0) * uxOut) + 0.92 * fOut[6u * n + prev];
    }
  } else {
    // Reverse flow: right inlet, left outlet
    let idxR = k * params.nx + (params.nx - 1u);
    if (cellType[idxR] == CELL_INLET) {
      let f0 = fOut[idxR];
      let f2 = fOut[2u * n + idxR];
      let f4 = fOut[4u * n + idxR];
      let f1 = fOut[1u * n + idxR];
      let f5 = fOut[5u * n + idxR];
      let f8 = fOut[8u * n + idxR];
      let rhoW = (f0 + f2 + f4 + 2.0 * (f1 + f5 + f8)) / (1.0 - params.uTarget);
      fOut[3u * n + idxR] = f1 + (2.0 / 3.0) * rhoW * params.uTarget;
      fOut[7u * n + idxR] = f5 + 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * params.uTarget;
      fOut[6u * n + idxR] = f8 - 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * params.uTarget;
    }
    let idxL = k * params.nx;
    if (cellType[idxL] == CELL_OUTLET) {
      let next = idxL + 1u;
      let f0 = fOut[idxL];
      let f2 = fOut[2u * n + idxL];
      let f4 = fOut[4u * n + idxL];
      let f3 = fOut[3u * n + idxL];
      let f6 = fOut[6u * n + idxL];
      let f7 = fOut[7u * n + idxL];
      let uxOut = clamp(1.0 - (f0 + f2 + f4 + 2.0 * (f3 + f6 + f7)), -0.25, 0.05);
      fOut[1u * n + idxL] = 0.08 * (f3 + (2.0 / 3.0) * uxOut) + 0.92 * fOut[1u * n + next];
      fOut[5u * n + idxL] = 0.08 * (f7 - 0.5 * (f2 - f4) + (1.0 / 6.0) * uxOut) + 0.92 * fOut[5u * n + next];
      fOut[8u * n + idxL] = 0.08 * (f6 + 0.5 * (f2 - f4) + (1.0 / 6.0) * uxOut) + 0.92 * fOut[8u * n + next];
    }
  }
  // One invocation owns this entire row after streaming.
  let cx = array<f32,9>(0,1,0,-1,0,1,-1,-1,1);
  let weights = array<f32,9>(4./9.,1./9.,1./9.,1./9.,1./9.,1./36.,1./36.,1./36.,1./36.);
  let speed = select(params.uTarget,-params.uTarget,params.reverseFlow==1u);
  for(var x=0u; x<params.inletWidth; x++) {
    let a = 1.0 - f32(x)/f32(params.inletWidth);
    let j = k*params.nx + select(x,params.nx-1u-x,params.reverseFlow==1u);
    if (cellType[j] == CELL_SOLID || cellType[j] == CELL_WALL) { continue; }
    for (var q=0u; q<9u; q++) {
      let v = cx[q]*speed;
      let eq = weights[q]*(1.+3.*v+4.5*v*v-1.5*speed*speed);
      let i = q*n+j;
      fOut[i] += 0.06*a*a*(eq-fOut[i]);
    }
  }
}
`;

export interface UnifiedCfdSolver {
  readonly backendName: 'WebGPU Compute' | 'CPU TypedArray';
  readonly nx: number;
  readonly ny: number;
  config: SolverConfig;
  cellType: Uint8Array;
  ux: Float32Array;
  uy: Float32Array;
  rho: Float32Array;
  vorticity: Float32Array;
  nuT: Float32Array;
  stepCount: number;
  setCellMask(mask: Uint8Array): void;
  resetFields(): void;
  restore(f: Float32Array, history: TelemetryPoint[]): void;
  stepAsync(nSteps: number): Promise<void>;
  getTelemetry(): TelemetryPoint;
  probe(gx: number, gy: number): ProbeReading;
  getSurfaceCp(): SurfaceCpPoint[];
  getCrossSection(gx: number): { yNorm: number; ux: number; uy: number; speed: number }[];
  destroy(): void;
}

export class CpuSolverAdapter implements UnifiedCfdSolver {
  public readonly backendName = 'CPU TypedArray' as const;
  private inner: LbmCpuSolver;

  constructor(config: SolverConfig) {
    this.inner = new LbmCpuSolver(config);
  }

  get nx() {
    return this.inner.nx;
  }
  get ny() {
    return this.inner.ny;
  }
  get config() {
    return this.inner.config;
  }
  set config(c: SolverConfig) {
    this.inner.config = c;
  }
  get cellType() {
    return this.inner.cellType;
  }
  get ux() {
    return this.inner.ux;
  }
  get uy() {
    return this.inner.uy;
  }
  get rho() {
    return this.inner.rho;
  }
  get vorticity() {
    return this.inner.vorticity;
  }
  get nuT() {
    return this.inner.nuT;
  }
  get stepCount() {
    return this.inner.stepCount;
  }

  setCellMask(mask: Uint8Array) {
    this.inner.setCellMask(mask);
  }
  resetFields() {
    this.inner.resetFields();
  }
  restore(f: Float32Array, history: TelemetryPoint[]) {
    this.inner.restore(f, history);
  }
  async stepAsync(nSteps: number) {
    this.inner.step(nSteps);
  }
  getTelemetry() {
    return this.inner.getTelemetry();
  }
  probe(gx: number, gy: number) {
    return this.inner.probe(gx, gy);
  }
  getSurfaceCp() {
    return this.inner.getSurfaceCp();
  }
  getCrossSection(gx: number) {
    return this.inner.getCrossSection(gx);
  }
  destroy() {
    /* nothing to release */
  }
}

export class WebGpuLbmSolver implements UnifiedCfdSolver {
  public readonly backendName = 'WebGPU Compute' as const;
  public readonly nx: number;
  public readonly ny: number;
  public readonly nCells: number;
  public config: SolverConfig;

  // CPU mirror mirrors macroscopic fields & delegates diagnostics
  private mirror: LbmCpuSolver;

  private device: GPUDevice;
  private collidePipeline: GPUComputePipeline;
  private bcPipeline: GPUComputePipeline;
  private paramsBuf: GPUBuffer;
  private cellTypeBuf: GPUBuffer;
  private fBufA: GPUBuffer;
  private fBufB: GPUBuffer;
  private macroBuf: GPUBuffer;
  private forceBuf: GPUBuffer;
  private macroReadBuf: GPUBuffer;
  private forceReadBuf: GPUBuffer;
  private bindGroupAB: GPUBindGroup;
  private bindGroupBA: GPUBindGroup;
  private ping = true;

  private constructor(device: GPUDevice, config: SolverConfig) {
    this.device = device;
    this.config = { ...config };
    this.nx = config.nx;
    this.ny = config.ny;
    this.nCells = this.nx * this.ny;
    this.mirror = new LbmCpuSolver(config);

    const module = device.createShaderModule({ code: LBM_WGSL });
    const bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] });

    this.collidePipeline = device.createComputePipeline({
      layout,
      compute: { module, entryPoint: 'collide_stream' },
    });
    this.bcPipeline = device.createComputePipeline({
      layout,
      compute: { module, entryPoint: 'apply_bc' },
    });

    const fBytes = 9 * this.nCells * 4;
    const macroBytes = 4 * this.nCells * 4;
    const forceBytes = 2 * this.nCells * 4;

    this.paramsBuf = device.createBuffer({
      size: 48,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.cellTypeBuf = device.createBuffer({
      size: this.nCells * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.fBufA = device.createBuffer({
      size: fBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.fBufB = device.createBuffer({
      size: fBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.macroBuf = device.createBuffer({
      size: macroBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.forceBuf = device.createBuffer({
      size: forceBytes,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.macroReadBuf = device.createBuffer({
      size: macroBytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    this.forceReadBuf = device.createBuffer({
      size: forceBytes,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });

    this.bindGroupAB = device.createBindGroup({
      layout: bgl,
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuf } },
        { binding: 1, resource: { buffer: this.cellTypeBuf } },
        { binding: 2, resource: { buffer: this.fBufA } },
        { binding: 3, resource: { buffer: this.fBufB } },
        { binding: 4, resource: { buffer: this.macroBuf } },
        { binding: 5, resource: { buffer: this.forceBuf } },
      ],
    });
    this.bindGroupBA = device.createBindGroup({
      layout: bgl,
      entries: [
        { binding: 0, resource: { buffer: this.paramsBuf } },
        { binding: 1, resource: { buffer: this.cellTypeBuf } },
        { binding: 2, resource: { buffer: this.fBufB } },
        { binding: 3, resource: { buffer: this.fBufA } },
        { binding: 4, resource: { buffer: this.macroBuf } },
        { binding: 5, resource: { buffer: this.forceBuf } },
      ],
    });

    this.resetFields();
  }

  public static async tryCreate(config: SolverConfig): Promise<WebGpuLbmSolver | null> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
      return null;
    }
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      device.pushErrorScope('validation');
      const solver = new WebGpuLbmSolver(device, config);
      if (await device.popErrorScope()) {
        solver.destroy();
        return null;
      }
      return solver;
    } catch {
      return null;
    }
  }

  get cellType() {
    return this.mirror.cellType;
  }
  get ux() {
    return this.mirror.ux;
  }
  get uy() {
    return this.mirror.uy;
  }
  get rho() {
    return this.mirror.rho;
  }
  get vorticity() {
    return this.mirror.vorticity;
  }
  get nuT() {
    return this.mirror.nuT;
  }
  get stepCount() {
    return this.mirror.stepCount;
  }

  public setCellMask(mask: Uint8Array): void {
    this.mirror.setCellMask(mask);
    const u32 = new Uint32Array(this.nCells);
    for (let i = 0; i < this.nCells; i++) u32[i] = this.mirror.cellType[i];
    this.device.queue.writeBuffer(this.cellTypeBuf, 0, u32);
  }

  public resetFields(): void {
    this.mirror.config = { ...this.config };
    this.mirror.resetFields();
    const u32 = new Uint32Array(this.nCells);
    for (let i = 0; i < this.nCells; i++) u32[i] = this.mirror.cellType[i];
    this.device.queue.writeBuffer(this.cellTypeBuf, 0, u32);
    this.device.queue.writeBuffer(this.fBufA, 0, this.mirror.f as Float32Array<ArrayBuffer>);
    this.device.queue.writeBuffer(this.fBufB, 0, this.mirror.fNext as Float32Array<ArrayBuffer>);
    this.ping = true;
  }

  restore(f: Float32Array, history: TelemetryPoint[]) {
    this.resetFields();
    this.mirror.restore(f, history);
    this.device.queue.writeBuffer(this.fBufA, 0, this.mirror.f as Float32Array<ArrayBuffer>);
  }

  private writeUniforms(): void {
    this.mirror.config = { ...this.config };
    const buf = new ArrayBuffer(48);
    const u32 = new Uint32Array(buf);
    const f32 = new Float32Array(buf);
    const bm =
      this.config.boundaryMode === 'wind-tunnel' ? 0 : this.config.boundaryMode === 'channel' ? 1 : 2;
    const spongeWidth = bm === 2 ? 0 : Math.min(10, Math.floor(this.nx * 0.05));

    u32[0] = this.nx;
    u32[1] = this.ny;
    u32[2] = this.nCells;
    u32[3] = bm;
    f32[4] = this.config.uInlet;
    f32[5] = Math.max(0.502, this.mirror.tau0);
    f32[6] = this.config.smagorinskyC * this.config.smagorinskyC;
    u32[7] = this.config.reverseFlow ? 1 : 0;
    u32[8] = spongeWidth;
    u32[9] = dampingWidth(this.config);
    this.device.queue.writeBuffer(this.paramsBuf, 0, buf);
  }

  public async stepAsync(nSteps: number): Promise<void> {
    this.writeUniforms();
    const encoder = this.device.createCommandEncoder();
    const wgX = Math.ceil(this.nx / 16);
    const wgY = Math.ceil(this.ny / 16);
    const bcWork = Math.ceil(Math.max(this.nx, this.ny) / 64);

    for (let s = 0; s < nSteps; s++) {
      const bg = this.ping ? this.bindGroupAB : this.bindGroupBA;
      const p1 = encoder.beginComputePass();
      p1.setPipeline(this.collidePipeline);
      p1.setBindGroup(0, bg);
      p1.dispatchWorkgroups(wgX, wgY);
      p1.end();

      const p2 = encoder.beginComputePass();
      p2.setPipeline(this.bcPipeline);
      p2.setBindGroup(0, bg);
      p2.dispatchWorkgroups(bcWork);
      p2.end();

      this.ping = !this.ping;
    }

    encoder.copyBufferToBuffer(this.macroBuf, 0, this.macroReadBuf, 0, 4 * this.nCells * 4);
    encoder.copyBufferToBuffer(this.forceBuf, 0, this.forceReadBuf, 0, 2 * this.nCells * 4);
    this.device.queue.submit([encoder.finish()]);

    await Promise.all([
      this.macroReadBuf.mapAsync(GPUMapMode.READ),
      this.forceReadBuf.mapAsync(GPUMapMode.READ),
    ]);
    const macroArr = new Float32Array(this.macroReadBuf.getMappedRange());
    const forceArr = new Float32Array(this.forceReadBuf.getMappedRange());

    let fxSum = 0;
    let fySum = 0;
    for (let i = 0; i < this.nCells; i++) {
      this.mirror.ux[i] = macroArr[4 * i];
      this.mirror.uy[i] = macroArr[4 * i + 1];
      this.mirror.rho[i] = macroArr[4 * i + 2];
      this.mirror.nuT[i] = macroArr[4 * i + 3];
      fxSum += forceArr[2 * i];
      fySum += forceArr[2 * i + 1];
    }

    this.macroReadBuf.unmap();
    this.forceReadBuf.unmap();
    this.mirror.recordForce(fxSum, fySum, nSteps);
    this.mirror.computeVorticityAndDiagnostics();
  }

  getTelemetry() {
    return this.mirror.getTelemetry();
  }
  probe(gx: number, gy: number) {
    return this.mirror.probe(gx, gy);
  }
  getSurfaceCp() {
    return this.mirror.getSurfaceCp();
  }
  getCrossSection(gx: number) {
    return this.mirror.getCrossSection(gx);
  }

  public destroy(): void {
    this.paramsBuf.destroy();
    this.cellTypeBuf.destroy();
    this.fBufA.destroy();
    this.fBufB.destroy();
    this.macroBuf.destroy();
    this.forceBuf.destroy();
    this.macroReadBuf.destroy();
    this.forceReadBuf.destroy();
    this.device.destroy();
  }
}

export async function createBestSolver(
  config: SolverConfig,
  preferWebGpu = true,
): Promise<UnifiedCfdSolver> {
  if (preferWebGpu) {
    const gpu = await WebGpuLbmSolver.tryCreate(config);
    if (gpu) return gpu;
  }
  return new CpuSolverAdapter(config);
}
