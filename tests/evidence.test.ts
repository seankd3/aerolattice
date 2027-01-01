import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import original from '../discoveries/wing-search.json';
import fine from '../discoveries/wing-fine.json';
import { readStudy, review } from '../src/volume/evidence.ts';
import { engine } from '../src/cli/experiment.ts';
import { loadAuditedStudy } from '../src/cli/artifacts.ts';

const all = readStudy(original, engine.sha256, fine);
const efficiency = { goal: 'efficiency' as const, margin: 0 };
const matched = { engine, runs: [...original.runs.slice(8), ...fine.runs] };
describe('paired verification', () => {
  it('reconstructs quarters and detects reversal independent of input order', () => {
    const r = review(all, 5, 6, efficiency);
    expect(r).toMatchObject({ verdict: 'reversed', winner: null, timeSensitive: false });
    expect(r.levels.map((l) => l.full.leader)).toEqual(['A', 'B', 'B']);
    expect(r.levels.flatMap((l) => l.blocks).map((b) => b.leader)).toEqual([
      ...Array(4).fill('A'),
      ...Array(8).fill('B'),
    ]);
    expect(r.levels[2].full.advantage).toBeCloseTo(0.02609772473, 10);
    expect(review(all, 9, 5, efficiency).levels.map((l) => l.full.leader)).toEqual(['B', 'A', 'A']);
  });
  it('distinguishes matched agreement, margin, lift floor, a single grid and a lower drag objective', () => {
    const data = readStudy(matched, engine.sha256);
    expect(review(data, 0, 1, efficiency)).toMatchObject({ verdict: 'consistent', winner: 'B' });
    expect(review(data, 0, 1, { ...efficiency, margin: 0.01 })).toMatchObject({
      verdict: 'inconclusive',
      timeSensitive: true,
      winner: null,
    });
    expect(review(data, 0, 1, { ...efficiency, minLift: 1 }).winner).toBeNull();
    expect(review(all, 5, 6, { goal: 'drag', margin: 0 }).levels.every((l) => l.full.advantage! > 0)).toBe(
      true,
    );
    expect(review(all, 1, 2, efficiency)).toMatchObject({
      winner: null,
      skipped: [],
      verdict: 'inconclusive',
    });
  });
  it('refuses unmatched inputs, duplicate runs and inconsistent raw readings', () => {
    const broken = structuredClone(matched);
    broken.runs[1].case.pitch += 1;
    expect(() => review(readStudy(broken, engine.sha256), 0, 1, efficiency)).toThrow(/angle/);
    const changed = structuredClone(matched);
    changed.runs[0].history[0].cl += 0.1;
    expect(() => readStudy(changed, engine.sha256)).toThrow(/Block means/);
    expect(() => readStudy(original, engine.sha256, original)).toThrow(/Duplicate/);
    expect(() => readStudy(original, 'wrong')).toThrow(/solver/);
    const wrong = structuredClone(matched);
    wrong.runs[0].reference.span -= 1;
    expect(() => readStudy(wrong, engine.sha256)).toThrow(/scale/);
    const late = structuredClone(matched);
    const row = late.runs[0];
    row.plan.steps += 32;
    row.plan.warmup += 32;
    row.summary.from += 32;
    row.summary.to += 32;
    row.windowStart = (row.plan.warmup * row.case.speed) / row.L;
    row.endTime = (row.plan.steps * row.case.speed) / row.L;
    for (const v of row.history) v.step += 32;
    expect(() => review(readStudy(late, engine.sha256), 0, 1, efficiency)).toThrow(/Dimensionless/);
  });
  it('withholds a winner for failed gates or missing measurements', () => {
    const failed = structuredClone(matched);
    failed.runs[0].quality.limits = { maxFlux: 0 };
    failed.runs[0].quality.status = 'failed';
    const result = review(readStudy(failed, engine.sha256), 0, 1, efficiency);
    expect(result.winner).toBeNull();
    expect(result.issues.join(' ')).toContain('maxFlux');
    const missing = structuredClone(matched);
    missing.runs[0].history = [];
    expect(review(readStudy(missing, engine.sha256), 0, 1, efficiency).verdict).toBe('inconclusive');
  });
  it(
    'runs four CLI cases with matched times, audits forces and fails safely during startup',
    { timeout: 90000 },
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'aero6-'));
      try {
        const path = join(dir, 'pair');
        const p = spawnSync(
          process.execPath,
          [
            'bin/aero',
            'verify',
            '--case',
            'examples/wing.json',
            '--against',
            'examples/wing-06.json',
            '--steps',
            '12',
            '--warmup',
            '0',
            '--out',
            path,
          ],
          { encoding: 'utf8' },
        );
        expect(p.status, p.stderr + p.stdout.slice(0, 300)).toBe(3);
        const result = JSON.parse(p.stdout);
        expect(result.verification.winner).toBeNull();
        expect(result.verification.issues.join(' ')).toContain('startup');
        const { stored } = loadAuditedStudy(path);
        expect(stored.runs.map((r: { plan: { steps: number } }) => r.plan.steps)).toEqual([12, 12, 16, 16]);
        expect(review(readStudy(stored, engine.sha256), 0, 1, efficiency)).toEqual(result.verification);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

it(
  'checks a requested winner and returns machine-readable evidence without a new simulation',
  { timeout: 60000 },
  () => {
    const check = (goal: string, expectation: string, exit: number) => {
      const p = spawnSync(
        process.execPath,
        [
          'bin/aero',
          'review',
          '--from',
          'discoveries/wing-search.json',
          '--include',
          'discoveries/wing-fine.json',
          '--index',
          '5',
          '--candidate',
          '6',
          '--goal',
          goal,
          '--expect',
          expectation,
        ],
        { encoding: 'utf8' },
      );
      expect(p.status, p.stderr + p.stdout.slice(0, 300)).toBe(exit);
      const json = JSON.parse(p.stdout);
      expect(json.ok).toBe(exit === 0);
      return json.verification;
    };
    expect(check('efficiency', 'B', 3)).toMatchObject({ verdict: 'reversed', winner: null });
    expect(check('drag', 'B', 0)).toMatchObject({ verdict: 'consistent', winner: 'B' });
    expect(check('drag', 'A', 3)).toMatchObject({ verdict: 'consistent', winner: 'B' });
  },
);
