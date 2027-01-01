import { domain, voxelize, type Setup } from './model.ts';

interface Kernel {
  memory: WebAssembly.Memory;
  allocate(x: number, y: number, z: number): number;
  fields(): number;
  populations(): number;
  initialize(speed: number, nu: number, periodic: number): void;
  forces(): number;
  advance(count: number, step: number): number;
}
export interface Reading {
  step: number;
  cd: number;
  cl: number;
  cs: number;
  rawCd: number;
  rawCl: number;
  rawCs: number;
  maxSpeed: number;
  fluxError: number;
}
export interface Frame {
  field: Float32Array;
  mask: Uint8Array;
  reading: Reading;
  history: Reading[];
  rate: number;
  warm: boolean;
}
export class Solver {
  readonly kernel: Kernel;
  readonly field: Float32Array;
  readonly mask: Uint8Array;
  readonly setup: Setup;
  readonly ref: ReturnType<typeof domain>;
  step = 0;
  constructor(module: WebAssembly.Module, c: Setup, periodic = false, reference = c) {
    this.setup = c;
    if (c.grid !== reference.grid || c.re !== reference.re || c.speed !== reference.speed)
      throw Error('Flow settings must match the reference.');
    this.ref = domain(reference);
    const { nx, ny, nz, n, L } = this.ref;
    const k = (this.kernel = new WebAssembly.Instance(module).exports as unknown as Kernel);
    const address = k.allocate(nx, ny, nz);
    if (!address) throw Error('Out of memory. Choose a smaller grid.');
    this.mask = new Uint8Array(k.memory.buffer, address, n);
    this.mask.set(voxelize(c));
    k.initialize(c.speed, (c.speed * L) / c.re, Number(periodic));
    this.field = new Float32Array(k.memory.buffer, k.fields(), 4 * n);
  }
  populations() {
    return new Float32Array(this.kernel.memory.buffer, this.kernel.populations(), 19 * this.mask.length);
  }
  forceWindow() {
    return new Float32Array(this.kernel.memory.buffer, this.kernel.forces(), 32 * 3);
  }
  advance(count: number): Reading {
    const { speed } = this.setup;
    const { nx, ny, nz, area } = this.ref;
    const p = this.kernel.advance(count, this.step);
    if (!p) throw Error('Unstable flow. Reduce Reynolds number or speed, or refine the grid.');
    const [fx, fy, fz, maxSpeed] = new Float32Array(this.kernel.memory.buffer, p, 4);
    this.step += count;
    const q = 0.5 * area * speed ** 2;
    let inflow = 0,
      outflow = 0;
    for (let i = 0; i < ny * nz; i++) {
      const j = i * nx * 4,
        h = j + 4 * (nx - 1);
      inflow += this.field[j] * this.field[j + 3];
      outflow += this.field[h] * this.field[h + 3];
    }
    const samples = this.forceWindow(),
      len = Math.min(this.step, samples.length / 3);
    let x = 0,
      y = 0,
      z = 0;
    for (let i = 0; i < len; i++) {
      x += samples[i * 3];
      y += samples[i * 3 + 1];
      z += samples[i * 3 + 2];
    }
    return {
      step: this.step,
      cd: x / (len * q),
      cl: y / (len * q),
      cs: z / (len * q),
      rawCd: fx / q,
      rawCl: fy / q,
      rawCs: fz / q,
      maxSpeed,
      fluxError: (inflow - outflow) / (ny * nz * speed),
    };
  }
}
