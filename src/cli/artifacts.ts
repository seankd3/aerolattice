import { mkdirSync, readFileSync, writeFileSync, lstatSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { volumeVTK } from '../volume/flow.ts';
import { exportShape } from '../volume/mesh.ts';
import { sectionCSV } from '../volume/compare.ts';
import { pack } from '../volume/restart.ts';
import {
  assess,
  digest,
  engine,
  stats,
  summarize,
  type Result,
  type Report,
  type Forces,
  type Limits,
} from './experiment.ts';
import { quarterMeans } from '../volume/measure.ts';
import type { Reading } from '../volume/solver.ts';

export function runPath(index: number) {
  return String(index).padStart(3, '0');
}
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
type FileRecord = { path: string; bytes: number; sha256: string };
export class Output {
  readonly path: string;
  readonly files: FileRecord[] = [];
  constructor(path: string) {
    this.path = resolve(path);
    mkdirSync(this.path);
  }
  write(path: string, value: string | Uint8Array) {
    const data = typeof value === 'string' ? Buffer.from(value) : value;
    writeFileSync(join(this.path, path), data, { flag: 'wx' });
    this.files.push({ path, bytes: data.length, sha256: digest(data) });
  }
  async save(index: number, result: Result, formats: string[], slice?: [number, number]) {
    const { report, flow, raw, history, solver } = result;
    const folder = runPath(index);
    mkdirSync(join(this.path, folder));
    const write = (name: string, data: string | Uint8Array) => this.write(folder + '/' + name, data);
    write('case.json', json(report.case));
    write('report.json', json(report));
    write('forces.csv', 'step,cd,cl,cs\n' + raw.map((r) => r.join(',')).join('\n') + '\n');
    write('history.json', json(history));
    if (slice) write('slice.csv', sectionCSV(flow, slice[0], slice[1], 'speed'));
    if (formats.includes('vtk')) write('field.vtk', new Uint8Array(await volumeVTK(flow).arrayBuffer()));
    if (formats.includes('stl'))
      write('surface.stl', new Uint8Array(await exportShape(flow.c).arrayBuffer()));
    if (formats.includes('checkpoint')) write('state.aero', await pack(solver, history, engine.sha256));
  }
  finish(report: unknown) {
    this.write('experiment.json', json(report));
    const manifest = json({ format: 'aerolattice-manifest/1', files: this.files });
    writeFileSync(join(this.path, 'manifest.json'), manifest, { flag: 'wx' });
    return { directory: this.path, files: this.files.length, manifestSha256: digest(manifest) };
  }
}
export function audit(dir: string) {
  const data = readFileSync(join(dir, 'manifest.json'));
  const m = JSON.parse(data.toString());
  if (m.format !== 'aerolattice-manifest/1' || !Array.isArray(m.files)) throw Error('Unknown manifest');
  const paths = new Set<string>();
  for (const { path, sha256, bytes } of m.files as FileRecord[]) {
    if (typeof path !== 'string' || !/^(?:\d{3}\/)?[a-z][a-z0-9-]*\.[a-z]+$/.test(path) || paths.has(path))
      throw Error('Invalid manifest path');
    if (path.includes('/') && !lstatSync(join(dir, path.split('/')[0])).isDirectory())
      throw Error('Invalid run directory');
    const file = join(dir, path);
    if (!lstatSync(file).isFile()) throw Error('Expected regular file');
    const value = readFileSync(file);
    if (value.length !== bytes || digest(value) !== sha256) throw Error('Integrity mismatch for ' + path);
    paths.add(path);
  }
  if (!paths.has('experiment.json')) throw Error('Missing experiment');
  const experiment = JSON.parse(readFileSync(join(dir, 'experiment.json'), 'utf8'));
  if (!Array.isArray(experiment.runs) || !experiment.runs.length) throw Error('Missing runs');
  for (let i = 0; i < experiment.runs.length; i++)
    for (const name of ['case.json', 'forces.csv', 'history.json', 'report.json'])
      if (!paths.has(runPath(i) + '/' + name)) throw Error('Incomplete manifest');
  return {
    files: paths.size,
    runs: experiment.runs.length,
    manifestSha256: digest(data),
    kernelMatches: experiment.engine.sha256 === engine.sha256,
  };
}
// Rebuild the evidence from the audited per-step forces. A directory also
// supports studies recorded before quarter means were saved in experiment.json.
export function loadAuditedStudy(dir: string) {
  const integrity = audit(dir);
  const stored = JSON.parse(readFileSync(join(dir, 'experiment.json'), 'utf8'));
  for (let i = 0; i < integrity.runs; i++) {
    const { report, raw, history } = trace(dir, i);
    const summary = summarize(raw, history, report.plan.warmup);
    if (
      JSON.stringify(report) !== JSON.stringify(stored.runs[i]) ||
      JSON.stringify(summary) !== JSON.stringify(report.summary)
    )
      throw Error('Trace or run report differs from experiment at ' + i);
    stored.runs[i].quarters = quarterMeans(raw, report.plan.warmup);
  }
  return { integrity, stored };
}
export function analyze(
  dir: string,
  index: number,
  warmup: number | undefined,
  limits: Limits,
  blocks?: number,
) {
  const { report, raw, history } = trace(dir, index);
  const discard = warmup ?? report.plan.warmup;
  if (discard >= raw.length) throw Error('Warmup must leave at least one measured step');
  const windowStart = ((report.start + discard) * Number(report.case.speed)) / report.L;
  const summary = summarize(raw, history, discard);
  let variability;
  if (blocks) {
    const width = summary.count / blocks;
    if (!Number.isInteger(width) || width < 2)
      throw Error('Use equal blocks of at least two steps, or adjust --warmup');
    const means = Array.from({ length: blocks }, (_, i) => {
      const start = discard + i * width;
      const data = raw.slice(start, start + width);
      const [cd, cl, cs] = [1, 2, 3].map((j) => stats(data.map((r) => r[j])).mean);
      return { from: data[0][0], to: data.at(-1)![0], cd, cl, cs, liftToDrag: cd > 0 ? cl / cd : null };
    });
    const spread = (key: 'cd' | 'cl' | 'cs') => stats(means.map((row) => row[key])).sd;
    variability = {
      width,
      means,
      sdOfBlockMeans: { cd: spread('cd'), cl: spread('cl'), cs: spread('cs') },
    };
  }
  return {
    case: report.case,
    index,
    windowStart,
    summary,
    variability,
    quality: assess(summary, windowStart, limits),
  };
}
function trace(dir: string, index: number) {
  const read = (name: string) => readFileSync(join(dir, runPath(index), name), 'utf8');
  const report: Report = JSON.parse(read('report.json'));
  const history: Reading[] = JSON.parse(read('history.json'));
  const raw = read('forces.csv')
    .trim()
    .split('\n')
    .slice(1)
    .map((row) => row.split(',').map(Number) as Forces);
  if (
    raw.length !== report.plan.steps ||
    raw.some((r, i) => r.length !== 4 || r[0] !== report.start + i + 1 || !r.every(Number.isFinite))
  )
    throw Error('Invalid force trace');
  return { report, raw, history };
}
