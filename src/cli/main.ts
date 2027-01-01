import { readFileSync, statSync } from 'node:fs';
import { caseData, parseCase } from '../volume/case.ts';
import { domain, voxelize, type Setup } from '../volume/model.ts';
import { restore, unpack, type Restart } from '../volume/restart.ts';
import { Solver } from '../volume/solver.ts';
import { describe, digest, engine, simulate, wasm, type Report } from './experiment.ts';
import {
  parse,
  schema,
  required,
  numeric,
  planFor,
  limitsFor,
  inputsFor,
  loadCase,
  sweep,
  type Command,
  type Flags,
} from './options.ts';
import { objectives, rank, frontier, propose, type Goal } from './search.ts';
import { checkPair, readStudy, review, type Criteria } from '../volume/evidence.ts';
import { Output, audit, analyze, loadAuditedStudy } from './artifacts.ts';
import { benchmark } from './benchmark.ts';

let code = 2;
const api = 'aerolattice/1';
function send(value: unknown, pretty = false) {
  process.stdout.write(JSON.stringify(value, null, pretty ? 2 : undefined) + '\n');
}
function gridOf(body: Setup, grid: string) {
  return parseCase({ ...caseData(body), grid });
}
function delta(a: Report, b: Report) {
  const x = a.summary,
    y = b.summary;
  return {
    cd: y.cd.mean - x.cd.mean,
    cl: y.cl.mean - x.cl.mean,
    cs: y.cs.mean - x.cs.mean,
    liftToDrag: x.liftToDrag === null || y.liftToDrag === null ? null : y.liftToDrag - x.liftToDrag,
  };
}
function validate(c: Setup, ref = c) {
  const mask = voxelize(c);
  return { ...describe(c, ref), solidCells: mask.reduce((n, v) => n + v, 0), maskSha256: digest(mask) };
}
function positions(c: Setup, f: Flags) {
  const { nx, ny, nz } = domain(c);
  const probes = (f.probe ?? []).map((p) => {
    const coords = p.split(',').map((v, i) => numeric(v, 'probe', 0, [nx, ny, nz][i] - 1, true));
    if (coords.length !== 3) throw Error('Expected --probe x,y,z');
    return coords;
  });
  let slice: [number, number] | undefined;
  if (f.slice) {
    const [axis, value, ...extra] = f.slice.split('=');
    if (!/^[xyz]$/.test(axis) || !value || extra.length) throw Error('Expected --slice x=0.5');
    slice = ['xyz'.indexOf(axis), numeric(value, 'slice', 0, 1)];
  }
  return { probes, slice };
}
function formatsFor(cases: Setup[], cmd: Command, f: Flags) {
  const formats = f.export?.split(',') ?? [];
  if ((formats.length || f.slice) && !f.out) throw Error('Use --out to save artifacts');
  if (formats.some((x) => !['vtk', 'stl', 'checkpoint'].includes(x))) throw Error('Unknown export format');
  if (formats.includes('checkpoint') && (!['run', 'resume'].includes(cmd) || cases[0].file))
    throw Error('Checkpoints require a single built-in model');
  if (formats.includes('stl') && cases.some((c) => c.body === 'empty'))
    throw Error('Empty tunnel has no surface');
  return formats;
}
function criteria(f: Flags): Criteria {
  const goal = (f.goal ?? 'efficiency') as Goal;
  if (!objectives.includes(goal)) throw Error('Unknown objective');
  if (f.expect !== undefined && !['A', 'B'].includes(f.expect)) throw Error('Expected --expect A or B');
  return {
    goal,
    margin: numeric(f.margin ?? '0', 'margin', 0),
    minLift: f['min-lift'] === undefined ? undefined : numeric(f['min-lift'], 'min-lift'),
  };
}
function accepted(winner: string | null, expect?: string) {
  return winner !== null && (!expect || winner === expect);
}
async function execute(cmd: Command, f: Flags) {
  if (cmd === 'review') {
    const path = required(f.from, 'from');
    const load = (path: string) => {
      code = 2;
      const directory = path !== '-' && statSync(path).isDirectory();
      code = directory ? 4 : 2;
      return directory ? loadAuditedStudy(path) : { integrity: undefined, stored: loadCase(path) };
    };
    if (path === '-' && f.include === '-') throw Error('Only one input may use stdin');
    const { integrity, stored } = load(path);
    const extra = f.include ? load(f.include) : undefined;
    code = 2;
    const data = readStudy(stored, engine.sha256, extra?.stored);
    const previous = data.study.verification;
    const defaults = previous?.criteria;
    const verification = review(
      data,
      numeric(f.index ?? String(previous?.index ?? 0), 'index', 0, data.rows.length - 1, true),
      numeric(f.candidate ?? String(previous?.candidate ?? 1), 'candidate', 0, data.rows.length - 1, true),
      criteria({
        ...f,
        goal: f.goal ?? defaults?.goal,
        margin: f.margin ?? String(defaults?.margin ?? 0),
        'min-lift':
          f['min-lift'] ?? (defaults?.minLift === undefined ? undefined : String(defaults.minLift)),
      }),
    );
    return {
      integrity,
      includedIntegrity: extra?.integrity,
      verification,
      expect: f.expect,
      ok: accepted(verification.winner, f.expect),
    };
  }
  if (cmd === 'schema') return schema();
  if (cmd === 'benchmark') {
    code = 1;
    const result = benchmark(wasm);
    return { engine, ...result, ok: result.pass };
  }
  if (cmd === 'analyze' || cmd === 'audit') {
    const dir = required(f.from, 'from');
    code = 4;
    const integrity = audit(dir);
    if (cmd === 'audit') return integrity;
    code = 2;
    const analysis = analyze(
      dir,
      numeric(f.index ?? '0', 'index', 0, integrity.runs - 1, true),
      f.warmup === undefined ? undefined : numeric(f.warmup, 'warmup', 0, 1e6, true),
      limitsFor(f),
      f.blocks ? numeric(f.blocks, 'blocks', 2, 256, true) : undefined,
    );
    return { integrity, ...analysis, ok: !analysis.quality.violations.length };
  }
  let restart: Restart | undefined;
  let parentSha256: string | undefined;
  if (cmd === 'resume') {
    const file = required(f.from, 'from');
    code = 4;
    if (statSync(file).size > 64000000) throw Error('Checkpoint too large');
    const data = readFileSync(file);
    restart = await unpack(
      data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer,
      engine.sha256,
    );
    parentSha256 = digest(data);
    code = 2;
  }
  const base = restart?.setup ?? (await inputsFor(f, cmd));
  if (cmd === 'validate') return { engine, ...validate(base) };
  const limits = limitsFor(f);
  const { probes, slice } = positions(base, f);
  const goal = (f.goal ?? 'efficiency') as Goal;
  if (!objectives.includes(goal)) throw Error('Unknown objective');
  const minLift = numeric(f['min-lift'] ?? '.12', 'min-lift');
  const budget = numeric(f.budget ?? '7', 'budget', 2, 128, true);
  const seed = numeric(f.seed ?? '17', 'seed', 0, 1e6, true);
  const optimize = cmd === 'optimize';
  const verifying = cmd === 'verify';
  const settings = verifying ? criteria(f) : undefined;
  let cases = [base];
  if (cmd === 'compare' || verifying) {
    const path = required(f.against, 'against');
    if (path === '-' && f.case === '-') throw Error('Only one case may use stdin');
    const b = parseCase(loadCase(path));
    if (verifying) checkPair(base, b);
    else if (b.body === 'stl' || b.grid !== base.grid || b.speed !== base.speed || b.re !== base.re)
      throw Error('Compare built-in cases with matching grid, speed and Re');
    cases.push(b);
  }
  if (cmd === 'sweep') cases = sweep(base, f.vary ?? []);
  if (cmd === 'refine' || verifying) {
    const levels = (f.grids ?? (verifying ? 'draft,standard' : 'draft,standard,fine'))
      .split(',')
      .map((g) => gridOf(base, g));
    if (levels.length < 2 || levels.some((c, i) => i && domain(c).k <= domain(levels[i - 1]).k))
      throw Error('Use at least two grids in increasing order');
    cases = levels.flatMap((level) => cases.map((c) => gridOf(c, level.grid)));
  }
  const referenceFor = (c: Setup) => (cmd === 'compare' || verifying ? gridOf(base, c.grid) : c);
  if (optimize && base.body !== 'wing') throw Error('Optimization requires a wing');
  const finer = f.recheck ? gridOf(base, f.recheck) : undefined;
  if (finer && domain(finer).k <= domain(base).k) throw Error('Recheck requires a finer grid');
  const plan = (c: Setup) => planFor(c, f, cmd === 'refine' || verifying ? cases[0] : base);
  const formats = formatsFor(cases, cmd, f);
  const planned = [...cases, ...(finer ? [finer] : [])].map((c) => {
    const info = validate(c, referenceFor(c));
    const schedule = plan(c);
    if (verifying && (schedule.steps - schedule.warmup) % 4)
      throw Error('Verification needs a measurement window divisible by four on every grid.');
    if ((restart?.history.at(-1)?.step ?? 0) + schedule.steps > 4294967295)
      throw Error('Step limit exceeded');
    const count = optimize ? (c === finer ? Math.min(3, budget) : budget) : 1;
    return { ...info, plan: schedule, maxRuns: count, maxCellUpdates: count * info.cells * schedule.steps };
  });
  const search = optimize
    ? { goal, minLift, budget, seed, recheck: f.recheck }
    : cmd === 'sweep'
      ? { goal, minLift }
      : undefined;
  if (f['dry-run'])
    return {
      engine,
      planned,
      criteria: settings,
      expect: f.expect,
      search,
      limits,
      maxCellUpdates: planned.reduce((s, r) => s + r.maxCellUpdates, 0),
    };
  const out = f.out ? new Output(f.out) : undefined;
  if (base.file) out?.write('input.stl', readFileSync(f.mesh!));
  code = 1;
  const runs: Report[] = [];
  const event = (value: unknown) => {
    if (f.events) process.stderr.write(JSON.stringify(value) + '\n');
  };
  async function run(c: Setup, ref: Setup) {
    const index = runs.length;
    const schedule = plan(c);
    event({ event: 'start', index, case: caseData(c), ...schedule });
    const solver = new Solver(wasm, c, false, ref);
    if (restart) restore(solver, restart);
    const result = simulate(
      c,
      ref,
      schedule,
      limits,
      f.events ? (step) => event({ event: 'progress', index, step, total: schedule.steps }) : undefined,
      solver,
    );
    const report = result.report;
    if (probes.length)
      Object.assign(report, {
        probes: probes.map(([x, y, z]) => {
          const i = x + solver.ref.nx * (y + solver.ref.ny * z);
          if (solver.mask[i]) return { x, y, z, solid: true };
          const [u, v, w, rho] = solver.field.subarray(4 * i, 4 * i + 4);
          return { x, y, z, solid: false, u, v, w, rho, cp: result.flow.sample(i, 'pressure') };
        }),
      });
    await out?.save(index, result, formats, slice);
    runs.push(report);
    event({ event: 'complete', index, quality: report.quality.status, step: solver.step });
  }
  if (optimize) {
    while (runs.length < budget) await run(propose(base, runs, budget, goal, minLift, seed), base);
  } else for (const c of cases) await run(c, referenceFor(c));
  const ranking = (rows: Report[], offset = 0) => {
    const ranked = rank(rows, goal, minLift).map((r) => ({ ...r, index: offset + r.index }));
    return {
      ranked,
      pareto: frontier(rows, goal, minLift).map((i) => offset + i),
      best: ranked[0]?.index ?? null,
    };
  };
  const screening = search ? ranking(runs) : undefined;
  let recheck;
  if (finer && screening) {
    const screened = [
      0,
      ...screening.ranked
        .filter((r) => r.index !== 0)
        .slice(0, 2)
        .map((r) => r.index),
    ];
    for (const index of screened) await run(gridOf(parseCase(runs[index].case), finer.grid), finer);
    recheck = {
      screened,
      ...ranking(runs.slice(budget), budget),
      changes: screened.map((i, j) => delta(runs[i], runs[budget + j])),
    };
  }
  const best = (recheck ?? screening)?.best;
  if (best != null) out?.write('best.json', JSON.stringify(runs[best].case, null, 2) + '\n');
  const differences =
    cmd === 'compare' || cmd === 'refine' ? runs.slice(1).map((r, i) => delta(runs[i], r)) : undefined;
  const verification = settings
    ? review(readStudy({ engine, runs }, engine.sha256), 0, 1, settings)
    : undefined;
  if (recheck && recheck.ranked.length >= 2) {
    const [first, second] = recheck.ranked;
    Object.assign(recheck, {
      verification: review(readStudy({ engine, runs }, engine.sha256), first.index, second.index, {
        goal,
        minLift,
        margin: 0,
      }),
    });
  }
  const ok =
    (!verification || accepted(verification.winner, f.expect)) &&
    best !== null &&
    !runs.some((r) => r.quality.violations.length);
  const experiment = {
    api,
    command: cmd,
    ok,
    engine,
    node: process.version,
    parentSha256,
    search,
    runs,
    differences,
    verification,
    expect: f.expect,
    screening,
    recheck,
    best,
  };
  const output = out?.finish(experiment);
  return { ...experiment, output };
}
try {
  const { cmd, flags: f, info } = parse(process.argv.slice(2));
  if (cmd === 'init') send(caseData(await inputsFor(f, cmd)), f.pretty);
  else {
    const result = info ?? (await execute(cmd, f));
    const response = { api, command: cmd, ok: true, ...result };
    if (!response.ok) process.exitCode = 3;
    send(response, f.pretty);
  }
} catch (error) {
  process.exitCode = code;
  send({
    api,
    ok: false,
    error: { code, message: error instanceof Error ? error.message : String(error) },
  });
}
