import { compileKernel } from './compile.ts';
import { Solver, type Reading } from './solver.ts';
import type { Setup } from './model.ts';
import saved from './wing.json';

let solver: Solver;
let history: Reading[] = [];
let warm = false;
async function start(c: Setup, resume: boolean) {
  const module = await compileKernel();
  solver = new Solver(module, c);
  if (!resume || JSON.stringify(c) !== JSON.stringify(saved.setup)) return;
  try {
    const response = await fetch(new URL('./wing.bin', import.meta.url));
    if (!response.ok || !response.body) return;
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
    const bytes = await new Response(stream).arrayBuffer();
    const target = solver.populations();
    if (bytes.byteLength !== target.byteLength) return;
    target.set(new Float32Array(bytes));
    solver.forceWindow().set(saved.forces);
    history = saved.history;
    solver.step = history[history.length - 1].step;
    warm = true;
  } catch {
    /* A cold start also works without the optional checkpoint. */
  }
}
onmessage = async ({ data }: MessageEvent<number | { setup: Setup; resume: boolean }>) => {
  try {
    if (typeof data !== 'number') await start(data.setup, data.resume);
    const count = typeof data === 'number' ? data : warm ? 1 : 0;
    const before = performance.now();
    const reading = count
      ? solver.advance(count)
      : {
          step: 0,
          cd: 0,
          cl: 0,
          cs: 0,
          rawCd: 0,
          rawCl: 0,
          rawCs: 0,
          fluxError: 0,
          maxSpeed: solver.setup.speed,
        };
    const rate = (count * 1000) / Math.max(0.01, performance.now() - before);
    history = [...history.slice(-239), reading];
    const field = solver.field.slice(),
      mask = typeof data === 'number' ? undefined : solver.mask.slice();
    const message = { field, mask, reading, history, rate, warm };
    self.postMessage(message, { transfer: mask ? [field.buffer, mask.buffer] : [field.buffer] });
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
