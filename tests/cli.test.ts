import type { Reading } from '../src/volume/solver.ts';
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { caseData, parseCase, caseSchema } from '../src/volume/case.ts';
import { engine, simulate, stats, assess, type Report } from '../src/cli/experiment.ts';
import { propose, rank, frontier } from '../src/cli/search.ts';
import { planFor, sweep } from '../src/cli/options.ts';
import { audit, analyze } from '../src/cli/artifacts.ts';
const wing = parseCase({ body: 'wing', grid: 'draft' });
function cli(args: string[], status = 0, input = '') {
  const p = spawnSync(process.execPath, ['bin/aero', ...args], { input, encoding: 'utf8' });
  expect(p.status, p.stderr + p.stdout.slice(0, 320)).toBe(status);
  return {
    data: JSON.parse(p.stdout),
    events: p.stderr
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l)),
  };
}
describe('scientific CLI', { timeout: 120000 }, () => {
  it('round trips all defaults and rejects silent input mistakes', () => {
    for (const branch of caseSchema().oneOf) {
      const c = parseCase({ body: branch.properties.body.const });
      expect(parseCase(caseData(c))).toEqual(c);
    }
    for (const bad of [
      { body: 'wing', swep: 2 },
      { body: 'wing', span: 55 },
      { body: 'empty', pitch: 3 },
      { body: 'sphere', thickness: 23 },
      { body: '__proto__' },
      { body: 'pod', speed: '0.05' },
    ])
      expect(() => parseCase(bad)).toThrow();
    expect(sweep(wing, ['pitch=1,2', 'rise=4,5']).map((c) => [c.pitch, c.rise])).toEqual([
      [1, 4],
      [1, 5],
      [2, 4],
      [2, 5],
    ]);
    expect(() => sweep(wing, ['rise=2,2'])).toThrow();
    expect(planFor({ ...wing, grid: 'standard' }, { steps: '12', warmup: '3' }, wing)).toMatchObject({
      steps: 16,
      warmup: 4,
    });
    expect(() => planFor({ ...wing, grid: 'standard' }, { steps: '10' }, wing)).toThrow();
  });
  it('rejects invalid flags and returns JSON on failures and stdin', () => {
    expect(cli(['run', '--stepps', '3'], 2).data.error.message).toMatch(/stepps/);
    expect(cli(['init', '--case', '-', '--set', 'pitch=7'], 0, '{"body":"pod"}').data.pitch).toBe(7);
    expect(
      cli(['run', '--set', 'grid=draft', '--steps', '1', '--max-drift', '100'], 3).data.runs[0].quality
        .violations,
    ).toEqual(['maxDrift']);
  });
  it('keeps every instantaneous force even across partial batches and a discarded prefix', () => {
    const plan = { steps: 39, warmup: 6, stride: 32 };
    const a = simulate(wing, wing, plan, {});
    const b = simulate(wing, wing, { ...plan, stride: 1 }, {});
    expect(a.raw).toEqual(b.history.map((r) => [r.step, r.rawCd, r.rawCl, r.rawCs]));
    expect(a.report.summary.cd).toEqual(stats(b.raw.slice(6).map((r) => r[1])));
    expect(a.report.fieldSha256).toBe(b.report.fieldSha256);
    expect(assess(a.report.summary, 1, { minTime: 3 }).violations).toEqual(['minTime']);
    expect(stats([0, 2, 400, 4, 6]).secondMinusFirst).toBe(4);
  });
  it('restarts exactly, reanalyzes a new window, verifies files and rejects corruption', () => {
    const root = mkdtempSync(join(tmpdir(), 'aerolattice-'));
    try {
      const out = join(root, 'trial');
      const { data, events } = cli([
        'run',
        '--case',
        'examples/wing.json',
        '--steps',
        '11',
        '--stride',
        '7',
        '--out',
        out,
        '--events',
        '--export',
        'checkpoint',
        '--slice',
        'x=0.25',
        '--probe',
        '0,0,0',
      ]);
      expect(events.map((e) => e.event)).toEqual(['start', 'progress', 'progress', 'complete']);
      expect(data.runs[0].probes[0].solid).toBe(false);
      expect(audit(out).manifestSha256).toBe(data.output.manifestSha256);
      expect(analyze(out, 0, undefined, {}).summary).toEqual(data.runs[0].summary);
      expect(analyze(out, 0, 3, {}, 4).variability?.means.map((m) => m.from)).toEqual([4, 6, 8, 10]);
      expect(() => analyze(out, 0, 3, {}, 3)).toThrow(/equal blocks/);
      const path = join(out, '000/state.aero');
      const cont = cli(['resume', '--from', path, '--steps', '26', '--stride', '9', '--warmup', '0']).data
        .runs[0];
      const direct = simulate(wing, wing, { steps: 37, warmup: 11, stride: 9 }, {});
      expect(cont.start).toBe(11);
      expect(cont.fieldSha256).toBe(direct.report.fieldSha256);
      expect(cont.last).toEqual(direct.report.last);
      expect(cont.summary.cl).toEqual(direct.report.summary.cl);
      const buf = readFileSync(path);
      buf[buf.length - 1] ^= 1;
      writeFileSync(path, buf);
      expect(() => audit(out)).toThrow(/Integrity/);
      expect(cli(['resume', '--from', path], 4).data.error.message).toMatch(/Corrupt/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('excludes failed, low-lift and dominated trials and repeats proposals deterministically', () => {
    const trial = (cl: number, cd: number, status = 'unchecked') =>
      ({
        case: caseData(wing),
        quality: { status },
        summary: { cl: { mean: cl }, cd: { mean: cd }, liftToDrag: cl / cd },
      }) as Report;
    const rows = [
      trial(0.2, 0.3),
      trial(0.3, 0.2),
      trial(0.1, 0.01),
      trial(0.9, 0.1, 'failed'),
      trial(0.4, 0.4),
    ];
    expect(frontier(rows, 'efficiency', 0.12)).toEqual([1, 4]);
    expect(rank(rows, 'lift', 0.12)[0].index).toBe(4);
    expect(rank(rows, 'drag', 0.5)).toEqual([]);
    expect(propose(wing, rows, 7, 'lift', 0.12, 17)).toEqual(propose(wing, rows, 7, 'lift', 0.12, 17));
    expect(propose(wing, rows, 7, 'lift', 0.12, 17)).toMatchObject({
      pitch: wing.pitch,
      span: wing.span,
      taper: wing.taper,
    });
  });
});

it('reproduces the published design sequence, block averages and the grid-dependent ranking', () => {
  const {
    runs,
    search,
    engine: recorded,
  } = JSON.parse(readFileSync('discoveries/wing-search.json', 'utf8'));
  expect(recorded.sha256).toBe(engine.sha256);
  const screen = runs.slice(0, search.budget);
  for (let i = 0; i < screen.length; i++) {
    const design = propose(
      wing,
      screen.slice(0, i),
      search.budget,
      search.goal,
      search.minLift,
      search.seed,
    );
    expect(caseData(design)).toEqual(screen[i].case);
  }
  const selected = rank(screen, search.goal, search.minLift)
    .slice(0, 2)
    .map((r) => r.index);
  expect(selected).toEqual([5, 6]);
  const fine = runs.slice(search.budget);
  expect(fine.map((r: Report) => r.case)).toEqual(
    [0, ...selected].map((i) => ({ ...screen[i].case, grid: 'standard' })),
  );
  expect(rank(fine, search.goal, search.minLift)[0].index).toBe(2);
  for (const row of runs) {
    expect(row.history.length * 32).toBe(row.summary.count);
    for (const key of ['cd', 'cl', 'cs'] as const) {
      const values = stats(row.history.map((r: Reading) => r[key]));
      expect(values.mean).toBeCloseTo(row.summary[key].mean, 10);
      expect(values.secondMinusFirst).toBeCloseTo(row.summary[key].secondMinusFirst, 10);
    }
  }
});

it('runs matched rechecks and produces the right global winner index', { timeout: 60000 }, () => {
  const { data } = cli([
    'optimize',
    '--case',
    'examples/wing.json',
    '--budget',
    '4',
    '--steps',
    '12',
    '--warmup',
    '3',
    '--recheck',
    'standard',
    '--min-lift=-25',
  ]);
  expect(data.runs.length).toBe(7);
  expect(data.best).toBeGreaterThanOrEqual(4);
  for (const [i, index] of data.recheck.screened.entries()) {
    const a = data.runs[index],
      b = data.runs[i + 4];
    expect(b.case).toEqual({ ...a.case, grid: 'standard' });
    expect(b.endTime).toBeCloseTo(a.endTime, 12);
    expect(b.windowStart).toBeCloseTo(a.windowStart, 12);
  }
});
