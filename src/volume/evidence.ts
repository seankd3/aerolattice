import { caseData, parseCase } from './case.ts';
import { grids, domain, type Setup } from './model.ts';
import { assess, describe, engineInfo, type Measurement } from './measure.ts';
import type { Reading } from './solver.ts';

export const objectives = ['efficiency', 'lift', 'drag'] as const;
export type Goal = (typeof objectives)[number];
export type Criteria = { goal: Goal; margin: number; minLift?: number };
type Block = { from: number; to: number; cd: number; cl: number };
type Design = { index: number; setup: Setup; rows: Partial<Record<Setup['grid'], number>> };
export type Study = {
  engine: ReturnType<typeof engineInfo>;
  runs: Measurement[];
  verification?: { index: number; candidate: number; criteria: Criteria };
};
const near = (a: number, b: number) =>
  Number.isFinite(a) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw Error(why);
}
export function objective(goal: Goal, cd: number, cl: number) {
  if (cd <= 0) return null;
  return goal === 'efficiency' ? cl / cd : goal === 'lift' ? cl : -cd;
}
function identity(setup: Setup) {
  return JSON.stringify({ ...caseData(setup), grid: null });
}
export function checkPair(a: Setup, b: Setup) {
  check(a.body === 'wing' && b.body === 'wing', 'Select two built-in wings.');
  check(a.speed === b.speed && a.re === b.re, 'Reynolds number and inlet speed must match.');
  check(a.pitch === b.pitch, 'Match the root angle of attack before comparing wings.');
  check(identity(a) !== identity(b), 'Select two different designs.');
}
// Older studies saved exact 32-step means, without the per-step export.
// Only use them when the blocks tile the entire measurement window.
function quarters(r: Measurement & { history?: Reading[] }): Block[] {
  if (r.quarters?.length) return r.quarters;
  const h = r.history;
  if (!h?.length || h.length % 4 || h.length * 32 !== r.summary.count) return [];
  check(
    h.every((v, i) => v.step === r.summary.from - 1 + (i + 1) * 32),
    'Misaligned force history.',
  );
  const n = h.length / 4;
  return Array.from({ length: 4 }, (_, i) => {
    const block = h.slice(i * n, (i + 1) * n);
    const mean = (key: 'cd' | 'cl') => block.reduce((s, v) => s + v[key], 0) / n;
    return { from: block[0].step - 31, to: block.at(-1)!.step, cd: mean('cd'), cl: mean('cl') };
  });
}
function validateRow(row: Measurement) {
  const setup = parseCase(row.case),
    ref = parseCase(row.reference);
  check(setup.body === 'wing' && ref.body === 'wing', 'Evidence requires built-in wings.');
  const { plan, summary: s, start, quality } = row;
  const expected = describe(setup, ref);
  check(
    setup.grid === ref.grid && setup.re === ref.re && setup.speed === ref.speed,
    'Reference flow mismatch.',
  );
  check(
    row.units === expected.units &&
      row.cells === expected.cells &&
      JSON.stringify(row.grid) === JSON.stringify(expected.grid) &&
      near(row.L, expected.L) &&
      near(row.area, expected.area) &&
      near(row.nu, expected.nu) &&
      near(row.tau, expected.tau),
    'Grid or reference scale mismatch.',
  );
  check(start === 0, 'Use runs started from uniform flow, not restart segments.');
  check(
    Number.isSafeInteger(plan.steps) &&
      Number.isSafeInteger(plan.warmup) &&
      plan.warmup >= 0 &&
      plan.warmup < plan.steps &&
      Number.isInteger(plan.stride) &&
      plan.stride >= 1 &&
      plan.stride <= 32 &&
      s.count === plan.steps - plan.warmup &&
      s.from === plan.warmup + 1 &&
      s.to === plan.steps &&
      near(row.windowStart, (plan.warmup * setup.speed) / row.L) &&
      near(row.endTime, (plan.steps * setup.speed) / row.L),
    'Inconsistent measurement window.',
  );
  check(
    [s.cd.mean, s.cl.mean, s.cs.mean, s.peakAbsFlux, s.peakMach].every(Number.isFinite) &&
      s.peakAbsFlux >= 0 &&
      s.peakMach >= 0 &&
      s.diagnosticSamples === Math.ceil(plan.steps / plan.stride) - Math.floor(plan.warmup / plan.stride),
    'Invalid diagnostics.',
  );
  if (s.count > 1) {
    const drift = [s.cd, s.cl, s.cs].map((v) => v.secondMinusFirst);
    check(
      drift.every(Number.isFinite) &&
        s.maxDrift !== null &&
        near(s.maxDrift, Math.max(...drift.map((v) => Math.abs(v!)))),
      'Invalid drift.',
    );
  }
  check(
    s.cd.mean > 0
      ? s.liftToDrag != null && near(s.liftToDrag, s.cl.mean / s.cd.mean)
      : s.liftToDrag === null,
    'Inconsistent lift to drag ratio.',
  );
  check(
    quality?.limits &&
      typeof quality.limits === 'object' &&
      Object.entries(quality.limits).every(
        ([k, v]) =>
          v === undefined ||
          (['maxFlux', 'maxDrift', 'minTime'].includes(k) && Number.isFinite(v) && v >= 0),
      ),
    'Invalid quality limits.',
  );
  const assessed = assess(s, row.windowStart, quality.limits);
  check(assessed.status === quality.status, 'Inconsistent quality status.');
  const parts = quarters(row);
  if (parts.length) {
    const size = s.count / 4;
    check(
      parts.length === 4 &&
        Number.isInteger(size) &&
        parts.every(
          (v, i) =>
            v.from === s.from + i * size &&
            v.to === v.from + size - 1 &&
            Number.isFinite(v.cd) &&
            Number.isFinite(v.cl),
        ),
      'Invalid quarter windows.',
    );
    for (const key of ['cd', 'cl'] as const) {
      const [a, b, c, d] = parts.map((q) => q[key]);
      check(
        near((a + b + c + d) / 4, s[key].mean) && near((c + d - a - b) / 2, s[key].secondMinusFirst!),
        'Block means disagree with the force summary.',
      );
    }
  }
  return { setup, parts, assessed };
}

export function readStudy(input: unknown, expectedHash: string, extra?: unknown) {
  const sources = (extra === undefined ? [input] : [input, extra]) as Study[];
  for (const study of sources) {
    check(Array.isArray(study?.runs) && study.runs.length > 0, 'Select an experiment JSON.');
    const e = engineInfo(expectedHash);
    check(
      study.engine?.sha256 === expectedHash &&
        study.engine.name === e.name &&
        study.engine.version === e.version &&
        study.engine.precision === e.precision &&
        JSON.stringify(study.engine.boundaries) === JSON.stringify(e.boundaries),
      'Incompatible solver or boundary conditions.',
    );
  }
  const study: Study = {
    engine: sources[0].engine,
    runs: sources.flatMap((source) => source.runs),
    verification:
      sources[0].verification ??
      (sources[0] as { recheck?: Pick<Study, 'verification'> }).recheck?.verification,
  };
  check(study.runs.length >= 2 && study.runs.length <= 256, 'Use a study with 2 to 256 runs.');
  const designs = new Map<string, Design>();
  const rows = study.runs.map((r, i) => {
    const row = validateRow(r);
    const key = identity(row.setup);
    const item: Design = designs.get(key) ?? { index: i, setup: row.setup, rows: {} };
    check(item.rows[row.setup.grid] === undefined, 'Duplicate run for the same design and grid.');
    item.rows[row.setup.grid] = i;
    designs.set(key, item);
    return row;
  });
  check(designs.size >= 2, 'Need at least two distinct wing designs.');
  return { study, designs: [...designs.values()], rows };
}
export type Evidence = ReturnType<typeof readStudy>;
export function review(data: Evidence, index: number, candidate: number, criteria: Criteria) {
  const { study, designs, rows } = data;
  const { goal, margin, minLift } = criteria;
  check(
    objectives.includes(goal) &&
      Number.isFinite(margin) &&
      margin >= 0 &&
      (minLift === undefined || Number.isFinite(minLift)),
    'Invalid comparison criteria.',
  );
  const find = (i: number) => designs.find((d) => Object.values(d.rows).includes(i));
  const a = find(index),
    b = find(candidate);
  check(a && b, 'Choose valid run indexes.');
  checkPair(a.setup, b.setup);
  const skipped: string[] = [],
    issues = new Set<string>();
  const first = study.runs[index];
  const ref = domain({ ...a.setup, grid: 'standard' });
  function value(v: { cd: number; cl: number }) {
    if (minLift !== undefined && v.cl < minLift) issues.add('Below the lift floor in at least one window.');
    const score = objective(goal, v.cd, v.cl);
    if (score === null) issues.add('Non-positive mean drag.');
    return score;
  }
  function compare(x: { cd: number; cl: number }, y: { cd: number; cl: number }) {
    const left = value(x),
      right = value(y);
    const advantage = left === null || right === null ? null : right - left;
    const leader =
      advantage === null || Math.abs(advantage) <= Math.max(1e-12, margin)
        ? null
        : advantage > 0
          ? 'B'
          : 'A';
    return { a: goal === 'drag' ? x.cd : left, b: goal === 'drag' ? y.cd : right, advantage, leader };
  }
  const levels = (Object.keys(grids) as Setup['grid'][]).flatMap((grid) => {
    const i = a.rows[grid],
      j = b.rows[grid];
    if (i === undefined || j === undefined) {
      if (i !== j) skipped.push(grid);
      return [];
    }
    const x = study.runs[i],
      y = study.runs[j];
    for (const id of [i, j]) {
      const r = study.runs[id],
        d = domain(rows[id].setup);
      check(
        near(r.L / d.k, ref.L) && near(r.area / (d.k * d.k), ref.area),
        'Force reference length or area differs from design A.',
      );
      check(
        near(r.windowStart, first.windowStart) && near(r.endTime, first.endTime),
        'Dimensionless measurement windows differ.',
      );
      check(r.plan.stride === first.plan.stride, 'Diagnostic strides differ.');
      const { assessed, parts } = rows[id];
      for (const warning of assessed.warnings) issues.add(warning);
      for (const limit of assessed.violations) issues.add('Failed quality limit · ' + limit);
      if (!parts.length) issues.add('Missing equal quarter windows.');
    }
    const full = compare(
      { cd: x.summary.cd.mean, cl: x.summary.cl.mean },
      { cd: y.summary.cd.mean, cl: y.summary.cl.mean },
    );
    const blocks =
      rows[i].parts.length && rows[j].parts.length
        ? rows[i].parts.map((v, k) => compare(v, rows[j].parts[k]))
        : [];
    return [{ grid, indices: [i, j], cells: x.cells, count: x.summary.count, full, blocks }];
  });
  check(levels.length, 'No common grid for these designs.');
  if (levels.length < 2) issues.add('A second matched grid is required.');
  const directions = new Set(levels.map((l) => l.full.leader).filter(Boolean));
  const reversal = directions.size > 1;
  const leader = levels[0].full.leader;
  const timeSensitive = levels.some((l) => l.blocks.some((block) => block.leader !== l.full.leader));
  if (reversal) issues.add('No overall winner. Check a larger tunnel and a longer measurement window.');
  if (timeSensitive) issues.add('At least one quarter disagrees with the full window.');
  if (levels.some((l) => !l.full.leader)) issues.add('No clear lead beyond the margin.');
  const verdict: 'reversed' | 'inconclusive' | 'consistent' = reversal
    ? 'reversed'
    : issues.size
      ? 'inconclusive'
      : 'consistent';
  return {
    criteria,
    designs: { a: caseData(a.setup), b: caseData(b.setup) },
    index: a.index,
    candidate: b.index,
    windowStart: first.windowStart,
    endTime: first.endTime,
    levels,
    skipped,
    verdict,
    winner: verdict === 'consistent' ? leader : null,
    timeSensitive,
    issues: [...issues],
  };
}
