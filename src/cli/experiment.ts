import { engineInfo, measure, type Plan, type Limits } from '../volume/measure.ts';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

import { Solver } from '../volume/solver.ts';
import { Flow } from '../volume/flow.ts';
import { type Setup } from '../volume/model.ts';

export const digest = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');
const kernel = readFileSync(new URL('../volume/lattice.wasm', import.meta.url));
export const wasm = new WebAssembly.Module(kernel);
export {
  describe,
  stats,
  summarize,
  assess,
  type Forces,
  type Limits,
  type Plan,
} from '../volume/measure.ts';
export const engine = engineInfo(digest(kernel));
export function simulate(
  c: Setup,
  ref: Setup,
  plan: Plan,
  limits: Limits,
  progress?: (step: number) => void,
  solver = new Solver(wasm, c, false, ref),
) {
  const { report: measurements, history, raw, reading } = measure(solver, c, ref, plan, limits, progress);
  const report = {
    ...measurements,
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
      warm: report.start > 0,
    },
    ref,
  );
  return { solver, report, raw, history, flow };
}
export type Result = ReturnType<typeof simulate>;
export type Report = Result['report'];
