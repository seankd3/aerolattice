import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { caseData } from '../volume/case.ts';
import { Solver, type Reading } from '../volume/solver.ts';
import { Flow } from '../volume/flow.ts';
import { domain, type Setup } from '../volume/model.ts';

export const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const kernel = readFileSync(new URL('../volume/lattice.wasm', import.meta.url));
export const wasm = new WebAssembly.Module(kernel);
export const engine = {
  name: 'D3Q19 TRT',
  version: 1,
  sha256: digest(kernel),
  precision: 'float32',
  boundaries: ['incoming equilibrium', 'extrapolated outlet', 'periodic y,z', 'halfway bounce-back'],
};
export type Plan = { steps: number; warmup: number; stride: number };
export type Limits = { maxFlux?: number; maxDrift?: number; minTime?: number };
export type Forces = [number, number, number, number];
export function describe(c: Setup, ref = c) {
  const { nx, ny, nz, n, L, area } = domain(ref);
  const nu = (c.speed * L) / c.re;
  return {
    case: caseData(c),
    reference: caseData(ref),
    grid: [nx, ny, nz],
    cells: n,
    L,
    area,
    nu,
    tau: 0.5 + 3 * nu,
    inletMach: c.speed * Math.sqrt(3),
    units: 'lattice',
  };
}

export function stats(values: number[]) {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  let ss = 0,
    min = Infinity,
    max = -Infinity,
    drift = 0;
  const half = Math.floor(values.length / 2);
  values.forEach((v, i) => {
    ss += (v - mean) ** 2;
    min = Math.min(min, v);
    max = Math.max(max, v);
    if (i < half) drift -= v;
    if (i >= values.length - half) drift += v;
  });
  return {
    mean,
    sd: Math.sqrt(ss / values.length),
    min,
    max,
    secondMinusFirst: half ? drift / half : null,
  };
}
export function summarize(raw: Forces[], history: Reading[], warmup: number) {
  const w = raw.slice(warmup);
  const [cd, cl, cs] = [1, 2, 3].map((i) => stats(w.map((r) => r[i])));
  const sample = history.filter((r) => r.step >= w[0][0]);
  return {
    from: w[0][0],
    to: w.at(-1)![0],
    count: w.length,
    cd,
    cl,
    cs,
    liftToDrag: cd.mean > 0 ? cl.mean / cd.mean : null,
    maxDrift: w.length >= 2 ? Math.max(...[cd, cl, cs].map((v) => Math.abs(v.secondMinusFirst!))) : null,
    diagnosticSamples: sample.length,
    peakAbsFlux: sample.reduce((m, r) => Math.max(m, Math.abs(r.fluxError)), 0),
    peakMach: Math.sqrt(3) * sample.reduce((m, r) => Math.max(m, r.maxSpeed), 0),
  };
}
export function assess(s: ReturnType<typeof summarize>, startTime: number, limits: Limits) {
  const violations: string[] = [];
  if (limits.maxFlux !== undefined && s.peakAbsFlux > limits.maxFlux) violations.push('maxFlux');
  if (limits.maxDrift !== undefined && (s.maxDrift === null || s.maxDrift > limits.maxDrift))
    violations.push('maxDrift');
  if (limits.minTime !== undefined && startTime + 1e-12 < limits.minTime) violations.push('minTime');
  const warnings: string[] = [];
  if (startTime < 3) warnings.push('Measurement window includes startup (t* < 3)');
  if (s.count < 64) warnings.push('Fewer than 64 measured steps');
  if (s.peakMach > 0.3) warnings.push('Sampled local Mach exceeds 0.3');
  return {
    limits,
    violations,
    warnings,
    status: violations.length
      ? 'failed'
      : Object.values(limits).some((x) => x !== undefined)
        ? 'passed'
        : 'unchecked',
  };
}
export function simulate(
  c: Setup,
  ref: Setup,
  plan: Plan,
  limits: Limits,
  progress?: (step: number) => void,
  solver = new Solver(wasm, c, false, ref),
) {
  if (
    !Number.isInteger(plan.stride) ||
    plan.stride < 1 ||
    plan.stride > 32 ||
    !Number.isInteger(plan.steps) ||
    !Number.isInteger(plan.warmup) ||
    plan.warmup < 0 ||
    plan.warmup >= plan.steps
  )
    throw Error('Invalid sampling plan');
  const start = solver.step;
  const history: Reading[] = [],
    raw: Forces[] = [];
  const { area, L } = solver.ref;
  const norm = 0.5 * area * c.speed ** 2;
  for (let i = 0; i < plan.steps;) {
    const count = Math.min(plan.stride, plan.steps - i);
    const r = solver.advance(count);
    // Each ring slot contains a raw momentum sum. Capture it before it is overwritten.
    const window = solver.forceWindow();
    for (let t = r.step - count; t < r.step; t++) {
      const j = 3 * (t % 32);
      raw.push([t + 1, window[j] / norm, window[j + 1] / norm, window[j + 2] / norm]);
    }
    history.push(r);
    i += count;
    progress?.(i);
  }
  const summary = summarize(raw, history, plan.warmup);
  const windowStart = ((start + plan.warmup) * c.speed) / L;
  const reading = history.at(-1)!;
  const report = {
    ...describe(c, ref),
    start,
    plan,
    windowStart,
    endTime: (solver.step * c.speed) / L,
    summary,
    quality: assess(summary, windowStart, limits),
    last: reading,
    solidCells: solver.mask.reduce((s, v) => s + v, 0),
    maskSha256: digest(solver.mask),
    fieldSha256: digest(
      new Uint8Array(solver.field.buffer, solver.field.byteOffset, solver.field.byteLength),
    ),
  };
  const flow = new Flow(
    c,
    {
      field: solver.field,
      mask: solver.mask,
      history: history.slice(-240),
      reading,
      rate: 0,
      warm: start > 0,
    },
    ref,
  );
  return { solver, report, raw, history, flow };
}
export type Result = ReturnType<typeof simulate>;
export type Report = Result['report'];
