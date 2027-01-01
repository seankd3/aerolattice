import { pack, restore } from './restart.ts';
import { compileKernel, kernelId } from './compile.ts';
import { Solver, type Reading } from './solver.ts';
import { checkpoint, reference, type Run, type WireFrame } from './compare.ts';
import wing from './wing.json';
import flat from './flat.json';

const files = {
  wing: { ...wing, url: new URL('./wing.bin', import.meta.url) },
  flat: { ...flat, url: new URL('./flat.bin', import.meta.url) },
};
async function read(name: keyof typeof files) {
  const saved = files[name];
  const response = await fetch(saved.url);
  if (!response.ok || !response.body) throw Error('No saved flow');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  return { saved, values: new Float32Array(await new Response(stream).arrayBuffer()) };
}

let cases: { solver: Solver; history: Reading[] }[] = [];
let warm = false;
async function start(run: Run) {
  const module = await compileKernel();
  const ref = reference(run);
  const setups = run.baseline ? [run.setup, ref] : [run.setup];
  cases = setups.map((c) => ({ solver: new Solver(module, c, false, ref), history: [] }));
  if (run.restart) {
    restore(cases[0].solver, run.restart);
    cases[0].history = run.restart.history;
    warm = true;
    return;
  }
  const names = setups.map(checkpoint);
  if (!run.resume || !names.every((n) => n !== undefined)) return;
  // Validate the entire pair before changing either solver. If one download
  // fails both cases must start from the same uniform initial condition.
  try {
    const data = await Promise.all(names.map(read));
    const steps = data[0].saved.history;
    if (
      data.some(
        ({ saved, values }, i) =>
          values.length !== cases[i].solver.populations().length ||
          saved.forces.length !== cases[i].solver.forceWindow().length ||
          saved.history.length !== steps.length ||
          saved.history.some((r, j) => r.step !== steps[j].step),
      )
    )
      return;
    data.forEach(({ saved, values }, i) => {
      const entry = cases[i];
      entry.solver.populations().set(values);
      entry.solver.forceWindow().set(saved.forces);
      entry.history = saved.history;
      entry.solver.step = steps.at(-1)!.step;
    });
    warm = true;
  } catch {
    /* Both cases can run without the optional restarts. */
  }
}

onmessage = async ({ data }: MessageEvent<number | Run | MessagePort>) => {
  if (data instanceof MessagePort) {
    try {
      const { solver, history } = cases[0];
      const id = await kernelId();
      const step = solver.step;
      if (history.at(-1)?.step !== step) throw Error('The solver advanced. Pause and try again.');
      const bytes = await pack(
        solver,
        history.filter((r) => r.step > 0),
        id,
      );
      data.postMessage({ bytes, step }, [bytes.buffer]);
    } catch (e) {
      data.postMessage({ error: e instanceof Error ? e.message : 'Could not export checkpoint.' });
    } finally {
      data.close();
    }
    return;
  }
  try {
    const init = typeof data !== 'number';
    if (init) await start(data);
    const count = init ? (warm && !data.restart ? 1 : 0) : data;
    const transfer: ArrayBuffer[] = [];
    const frames: WireFrame[] = cases.map((entry) => {
      const { solver } = entry;
      const before = performance.now();
      const reading = count
        ? solver.advance(count)
        : (entry.history.at(-1) ?? {
            step: 0,
            cd: 0,
            cl: 0,
            cs: 0,
            rawCd: 0,
            rawCl: 0,
            rawCs: 0,
            fluxError: 0,
            maxSpeed: solver.setup.speed,
          });
      const rate = (count * 1000) / Math.max(0.01, performance.now() - before);
      if (count || !entry.history.length) entry.history = [...entry.history.slice(-239), reading];
      const field = solver.field.slice(),
        mask = init ? solver.mask.slice() : undefined;
      transfer.push(field.buffer);
      if (mask) transfer.push(mask.buffer);
      return { field, mask, reading, history: entry.history, rate, warm };
    });
    self.postMessage({ frames }, { transfer });
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
