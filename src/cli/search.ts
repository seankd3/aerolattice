import { caseData, parseCase, controls } from '../volume/case.ts';
import type { Setup } from '../volume/model.ts';
import type { Report } from './experiment.ts';

export const objectives = ['efficiency', 'lift', 'drag'] as const;
export type Goal = (typeof objectives)[number];
export function score(row: Report, goal: Goal, minLift: number) {
  const s = row.summary;
  if (row.quality.status === 'failed' || s.cd.mean <= 0 || s.cl.mean < minLift) return null;
  return goal === 'efficiency' ? s.liftToDrag : goal === 'lift' ? s.cl.mean : -s.cd.mean;
}
export function rank(rows: Report[], goal: Goal, minLift: number) {
  return rows
    .map((r, index) => ({ index, score: score(r, goal, minLift) }))
    .filter((r) => r.score !== null)
    .sort((a, b) => b.score! - a.score!);
}
export function frontier(rows: Report[], goal: Goal, minLift: number) {
  const valid = rank(rows, goal, minLift);
  return valid
    .filter(({ index }) => {
      const a = rows[index].summary;
      return !valid.some(({ index: j }) => {
        const b = rows[j].summary;
        return (
          b.cd.mean <= a.cd.mean &&
          b.cl.mean >= a.cl.mean &&
          (b.cd.mean < a.cd.mean || b.cl.mean > a.cl.mean)
        );
      });
    })
    .map((r) => r.index);
}
// Low-discrepancy exploration followed by bounded local perturbations of the
// highest ranked feasible design. Incidence, span and planform area stay fixed.
function radical(n: number, base: number) {
  let y = 0,
    k = 1;
  while (n) {
    k /= base;
    y += k * (n % base);
    n = Math.floor(n / base);
  }
  return y;
}
export function propose(
  base: Setup,
  rows: Report[],
  budget: number,
  goal: Goal,
  minLift: number,
  seed: number,
) {
  if (!rows.length) return base;
  const leader = rank(rows, goal, minLift)[0];
  const local = rows.length > Math.ceil((budget - 1) * 0.65) && leader;
  const center = local ? parseCase(rows[leader.index].case) : base;
  const spec = caseData(base);
  for (let offset = 0; offset < 100; offset++) {
    const n = seed + rows.length + offset;
    for (const [key, prime] of [
      ['sweep', 2],
      ['rise', 3],
      ['camber', 5],
      ['twist', 7],
      ['thickness', 11],
    ] as const) {
      const [, , min, max, step] = controls.find((row) => row[0] === key)!;
      const u = radical(n, prime);
      const v = local ? center[key]! + (u - 0.5) * 0.35 * (max - min) : min + u * (max - min);
      spec[key] = Math.max(min, Math.min(max, step * Math.round(v / step)));
    }
    if (!rows.some((r) => Object.keys(spec).every((k) => spec[k] === r.case[k]))) return parseCase(spec);
  }
  throw Error('No unique design found');
}
