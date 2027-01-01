import { domain, type Setup } from './model.ts';
import { Solver, type Reading } from './solver.ts';

export const tipHeights = [0, 4, 8];
export function runTip(
  module: WebAssembly.Module,
  setup: Setup,
  progress?: (step: number, total: number) => void,
) {
  const solver = new Solver(module, setup);
  // All grids use the same U, Reynolds number and nondimensional window.
  // Consecutive non-overlapping means include every lattice step exactly once.
  const { k } = domain(setup);
  const total = 2048 * k,
    period = 512 * k;
  const samples: Reading[] = [];
  for (let n = 0; n < total; n += 32) {
    const r = solver.advance(32);
    if (r.step > total - period) samples.push(r);
    progress?.(r.step, total);
  }
  const mean = (key: 'cd' | 'cl' | 'cs') => samples.reduce((s, r) => s + r[key], 0) / samples.length;
  const cd = mean('cd'),
    cl = mean('cl'),
    cs = mean('cs');
  return { setup, steps: total, window: period, cd, cl, cs, ratio: cd > 0 ? cl / cd : null, samples };
}
export type TipResult = ReturnType<typeof runTip>;
