import { wingDefaults, domain, initial, type Setup } from './model.ts';
import type { Frame, Reading } from './solver.ts';
import type { Flow, Scalar } from './flow.ts';

export interface Run {
  setup: Setup;
  baseline?: Setup;
  resume: boolean;
  restart?: import('./restart.ts').Restart;
}
export type WireFrame = Omit<Frame, 'mask'> & { mask?: Uint8Array };
export type Reply = { frames: WireFrame[] } | { error: string };

// Keep A's geometry independent of edits to B. Both solvers use A's
// reference area and length, scaled to the working grid.
export function match(baseline: Setup, setup: Setup) {
  return { ...baseline, grid: setup.grid, re: setup.re, speed: setup.speed };
}
export function reference(run: Run) {
  return run.baseline ? match(run.baseline, run.setup) : run.setup;
}
export function checkpoint(c: Setup) {
  if (c.body !== 'wing' || c.file) return;
  for (const key of ['camber', 'twist', 'taper'] as const)
    if (c[key] !== undefined && c[key] !== wingDefaults[key]) return;
  for (const key of ['grid', 'speed', 're', 'pitch', 'sweep', 'span', 'thickness'] as const)
    if (c[key] !== initial[key]) return;
  if (c.rise === 0) return 'flat';
  if (c.rise === initial.rise) return 'wing';
}
export function compareRun(c: Setup): Run {
  // Give the opening case an immediately useful reference, otherwise pin
  // exactly the geometry the user is looking at.
  const baseline = checkpoint(c) === 'wing' ? { ...c, rise: 0 } : c;
  return { setup: c, baseline, resume: !!checkpoint(c) };
}
export const differenceRanges: Record<Scalar, number> = { speed: 0.25, pressure: 0.5, swirl: 1, span: 0.1 };
export function difference(a: Flow, b: Flow, i: number, s: Scalar) {
  if (a.frame.mask[i] || b.frame.mask[i]) return null;
  return b.sample(i, s) - a.sample(i, s);
}
export function pairedCSV(a: Flow, b: Flow) {
  const rows = a.frame.history;
  const other = b.frame.history;
  if (rows.length !== other.length || rows.some((r, i) => r.step !== other[i].step))
    throw Error('Unmatched sample steps');
  const keys = [
    'cd',
    'cl',
    'cs',
    'fluxError',
    'rawCd',
    'rawCl',
    'rawCs',
    'maxSpeed',
  ] as const satisfies readonly (keyof Reading)[];
  const inputs = [
    'body',
    'grid',
    'speed',
    're',
    'pitch',
    'sweep',
    'rise',
    'span',
    'thickness',
    'camber',
    'twist',
    'taper',
  ] as const;
  const values = (c: Setup) => inputs.map((k) => c[k] ?? (wingDefaults as Partial<Setup>)[k]);
  const labels = ['A', 'B'].flatMap((id) => inputs.map((k) => id + '_' + k));
  const { L, area } = domain(a.c);
  const common = [...values(a.c), ...values(b.c), L, area];
  return [
    [
      ...labels,
      'referenceLength',
      'referenceArea',
      'step',
      ...keys.flatMap((k) => ['A_' + k, 'B_' + k, 'delta_' + k]),
    ],
    ...rows.map((r, i) => [
      ...common,
      r.step,
      ...keys.flatMap((k) => [r[k], other[i][k], other[i][k] - r[k]]),
    ]),
  ]
    .map((row) => row.join(','))
    .join('\n');
}

// Plane averages use the same set of fluid cells on both sides of a pair.
// Never count a solid as a sample with zero speed or pressure.
export function section(b: Flow, axis: number, fraction: number, scalar: Scalar, a?: Flow) {
  const { width, height, idx } = b.slice(axis, fraction);
  let count = 0,
    total = 0,
    other = 0,
    peak = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = idx(x, y);
      if (b.frame.mask[i] || a?.frame.mask[i]) continue;
      const value = b.sample(i, scalar),
        before = a?.sample(i, scalar) ?? 0;
      total += value;
      other += before;
      count++;
      peak = Math.max(peak, Math.abs(value - before));
    }
  return count ? { count, mean: total / count, baseline: other / count, peak } : null;
}

export function sectionCSV(b: Flow, axis: number, fraction: number, scalar: Scalar, a?: Flow) {
  const { width, height, idx } = b.slice(axis, fraction);
  const { nx, ny } = b.d;
  const flows = a ? [a, b] : [b];
  const keys = ['solid', 'u', 'v', 'w', 'rho', 'Cp', 'speed_over_U', 'w_over_U', 'curl_x_L_over_U'];
  const columns = flows.flatMap((_, j) => keys.map((k) => (!a ? k : (j ? 'B_' : 'A_') + k)));
  const lines = [['step', 'x', 'y', 'z', ...columns, ...(a ? ['delta_' + scalar] : [])].join(',')];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = idx(x, y);
      const values = flows.flatMap((f) =>
        f.frame.mask[i]
          ? [1, ...Array(keys.length - 1).fill('')]
          : [
              0,
              ...f.frame.field.subarray(4 * i, 4 * i + 4),
              f.sample(i, 'pressure'),
              f.sample(i, 'speed'),
              f.sample(i, 'span'),
              f.sample(i, 'swirl'),
            ],
      );
      lines.push(
        [
          b.frame.reading.step,
          i % nx,
          Math.floor(i / nx) % ny,
          Math.floor(i / (nx * ny)),
          ...values,
          ...(a ? [difference(a, b, i, scalar)] : []),
        ].join(','),
      );
    }
  return lines.join('\n');
}
