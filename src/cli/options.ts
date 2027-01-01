import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';

import { caseData, caseSchema, parseCase } from '../volume/case.ts';
import { readSTL } from '../volume/mesh.ts';
import { domain, type Setup } from '../volume/model.ts';
import type { Plan } from './experiment.ts';
export const options = {
  case: 'JSON case path, or - for stdin. Defaults to a swept wing',
  mesh: 'STL path for body stl',
  set: 'Repeat key=value to override numeric inputs or grid',
  steps: 'Total additional steps, 1..1000000. Default 2048 scaled by grid',
  warmup: 'Discard first N additional steps. Default floor(0.75 × steps)',
  stride: 'Diagnostic interval 1..32. Default 32. Forces are always recorded every step',
  out: 'Create a new directory with raw data, reports and SHA-256 manifest',
  export: 'Comma list of vtk,stl,checkpoint. Requires --out. Checkpoints are single built-in runs only',
  probe: 'Repeat x,y,z integer cell indices, zero based. Sample the final field',
  slice: 'CSV plane, e.g. x=0.66. Fraction from 0 to 1. Requires --out',
  'max-flux': 'Upper limit on sampled absolute normalized flux imbalance',
  'max-drift': 'Upper limit on absolute split-window drift of any mean force coefficient',
  'min-time': 'Minimum dimensionless time at window start',
  events: 'Stream JSON Lines progress to stderr',
  'dry-run': 'Inspect planned cases and cost without advancing the solver or writing files',
  from: 'Checkpoint for resume, results directory for audit/analyze, or experiment JSON or directory for review',
  include: 'Append a second experiment JSON or audited results directory for review',
  candidate: 'Run index identifying design B. Default 1',
  margin: 'Minimum absolute lead in objective units, applied to each grid and quarter. Default 0',
  expect: 'Optionally require a specific consistent winner A or B',

  against: 'Second case JSON path. Use the first case as force and viscosity reference',
  vary: 'Repeat parameter=value,value for a Cartesian sweep of up to 128 designs',
  grids: 'Increasing comma list. Default draft,standard for verify and draft,standard,fine for refine',
  budget: '2..128 designs including baseline. Default 7',
  seed: 'Integer offset 0..1000000. Default 17',
  goal: 'efficiency, lift or drag. Default efficiency',
  'min-lift': 'Minimum mean Cl. Defaults to 0.12 for search and sweep, optional for verification',
  recheck: 'Run baseline and up to two eligible challengers on this finer grid',
  blocks: '2..256 equal contiguous blocks of at least two steps for variation analysis',
  index: 'Zero-based run index. Default 0',
  pretty: 'Indent the JSON response',
};
type Key = keyof typeof options;
const inputs: Key[] = ['case', 'set'];
const limits: Key[] = ['max-flux', 'max-drift', 'min-time'];
const run: Key[] = ['steps', 'warmup', 'stride', 'out', 'export', 'slice', 'dry-run', 'events', ...limits];
const goals: Key[] = ['goal', 'min-lift'];
function command(description: string, ...keys: Key[]) {
  return { description, flags: [...keys, 'pretty'] as Key[] };
}
export const commands = {
  help: command('Discover commands and flags. Use help COMMAND for a subset'),
  schema: command('Get JSON Schema, CLI contract and exit codes'),
  init: command('Emit a standalone case document', ...inputs),
  validate: command('Check case, voxelization, units and reference scales', ...inputs, 'mesh'),
  run: command('Simulate a case from uniform flow', ...inputs, 'mesh', 'probe', ...run),
  resume: command('Continue a verified .aero snapshot', 'from', 'probe', ...run),
  compare: command('Compare A and B with matching conditions', ...inputs, 'against', ...run),
  sweep: command('Evaluate a Cartesian parameter grid', ...inputs, 'vary', ...goals, ...run),
  verify: command(
    'Simulate two wings across grids and test the ranking over time',
    ...inputs,
    'against',
    'grids',
    'margin',
    'expect',
    ...goals,
    ...run,
  ),
  review: command(
    'Check an existing multi-grid comparison without running the solver',
    'from',
    'include',
    'index',
    'candidate',
    'margin',
    'expect',
    ...goals,
  ),
  refine: command('Compare grids over matching dimensionless time windows', ...inputs, 'grids', ...run),
  optimize: command(
    'Search wing designs and optionally recheck finalists',
    ...inputs,
    'budget',
    'seed',
    'recheck',
    ...goals,
    ...run,
  ),
  audit: command('Check every artifact against the saved manifest', 'from'),
  analyze: command(
    'Recompute statistics and limits from a saved force trace',
    'from',
    'index',
    'warmup',
    'blocks',
    ...limits,
  ),
  benchmark: command('Check uniform flow and analytical shear-wave decay'),
};
export type Command = keyof typeof commands;
export type Flags = Partial<
  Record<Exclude<Key, 'events' | 'dry-run' | 'pretty' | 'set' | 'probe' | 'vary'>, string>
> & {
  events?: boolean;
  'dry-run'?: boolean;
  pretty?: boolean;
  set?: string[];
  probe?: string[];
  vary?: string[];
};
function option(k: Key) {
  return {
    type: (['events', 'dry-run', 'pretty'].includes(k) ? 'boolean' : 'string') as 'boolean' | 'string',
    multiple: ['set', 'probe', 'vary'].includes(k),
  };
}
export function help(name?: string) {
  if (name && !Object.hasOwn(commands, name)) throw Error('Unknown command ' + name);
  const list = name ? [name as Command] : (Object.keys(commands) as Command[]);
  const flags = new Set(list.flatMap((k) => commands[k].flags));
  return {
    usage: 'aero COMMAND [--flag value] [--pretty]',
    commands: Object.fromEntries(list.map((k) => [k, commands[k]])),
    options: Object.fromEntries([...flags].map((k) => [k, { ...option(k), description: options[k] }])),
    exitCodes: {
      0: 'success',
      1: 'runtime failure',
      2: 'invalid input',
      3: 'quality limit failed, no eligible design or unresolved verification',
      4: 'integrity failure',
    },
  };
}
export function parse(args: string[]) {
  const [first, ...rest] = args;
  const cmd = (!first || first === '--help' || first === '-h' ? 'help' : first) as Command;
  if (!Object.hasOwn(commands, cmd)) throw Error('Unknown command ' + cmd);
  if (cmd === 'help' || rest.includes('--help'))
    return {
      cmd: 'help' as const,
      flags: { pretty: true } as Flags,
      info: help(cmd === 'help' ? rest.find((v) => !v.startsWith('-')) : cmd),
    };
  const spec = Object.fromEntries(commands[cmd].flags.map((k) => [k, option(k)]));
  const { values, tokens } = parseArgs({ args: rest, options: spec, tokens: true, strict: true });
  const seen = new Set<string>();
  for (const t of tokens)
    if (t.kind === 'option') {
      if ((seen.has(t.name) && !spec[t.name].multiple) || t.value === '')
        throw Error('Duplicate or empty --' + t.name);
      seen.add(t.name);
    }
  return { cmd, flags: values as Flags };
}
export function numeric(input: string, key: string, min = -Infinity, max = Infinity, integer = false) {
  const n = Number(input);
  if (
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(input) ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  )
    throw Error('Invalid ' + key + ' value ' + input);
  return n;
}
export function required(v: string | undefined, key: string) {
  if (!v) throw Error('Missing --' + key);
  return v;
}
export function limitsFor(f: Flags) {
  const limit = (key: (typeof limits)[number]) =>
    f[key] === undefined ? undefined : numeric(String(f[key]), key, 0);
  return { maxDrift: limit('max-drift'), maxFlux: limit('max-flux'), minTime: limit('min-time') };
}
export function planFor(c: Setup, f: Flags, base = c): Plan {
  const k = domain(base).k;
  const steps = numeric(f.steps ?? String(2048 * k), 'steps', 1, 1e6, true);
  const warmup = numeric(f.warmup ?? String(Math.floor(0.75 * steps)), 'warmup', 0, steps - 1, true);
  const factor = domain(c).k / k;
  const scaled = [steps, warmup].map((n) => Math.round(n * factor));
  if (
    scaled[0] <= scaled[1] ||
    scaled[0] > 1e6 ||
    scaled.some((v, i) => Math.abs(v - [steps, warmup][i] * factor) > 1e-8)
  )
    throw Error('Use steps and warmup divisible by the grid ratio for matched time windows');
  return { steps: scaled[0], warmup: scaled[1], stride: numeric(f.stride ?? '32', 'stride', 1, 32, true) };
}
export function loadCase(path?: string) {
  return path ? JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8')) : { body: 'wing' };
}
export async function inputsFor(f: Flags, cmd: Command) {
  const raw = loadCase(f.case);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Expected a JSON case object');
  const seen = new Set();
  for (const pair of f.set ?? []) {
    const [key, v, ...extra] = pair.split('=');
    if (!v || extra.length || seen.has(key) || !/^([a-z]+)$/.test(key))
      throw Error('Invalid or duplicate assignment ' + pair);
    seen.add(key);
    raw[key] = key === 'body' || key === 'grid' ? v : numeric(v, key);
  }
  const c = parseCase(raw);
  if (f.mesh) {
    if (c.body !== 'stl') throw Error('--mesh requires body=stl');
    c.file = await readSTL(new File([readFileSync(f.mesh)], 'model.stl'));
  } else if (c.body === 'stl' && cmd !== 'init') throw Error('Use run or validate with --mesh for STL');
  return c;
}
export function sweep(base: Setup, axes: string[]) {
  let cases = [base];
  const seen = new Set();
  if (!axes.length) throw Error('Missing --vary');
  for (const axis of axes) {
    const [key, list, ...extra] = axis.split('=');
    if (!list || extra.length || seen.has(key) || key === 'grid' || key === 'body')
      throw Error('Invalid or duplicate sweep axis ' + axis);
    seen.add(key);
    const values = list.split(',').map((v) => numeric(v, key));
    if (values.length < 2 || new Set(values).size !== values.length || cases.length * values.length > 128)
      throw Error('Use distinct values and 2..128 total cases');
    cases = cases.flatMap((c) => values.map((v) => parseCase({ ...caseData(c), [key]: v })));
  }
  return cases;
}
export function schema() {
  return { caseSchema: caseSchema(), ...help() };
}
