import { compileKernel, kernelId } from './compile.ts';
import { checkPair } from './evidence.ts';
import { measure, engineInfo, type Measurement } from './measure.ts';
import { domain, type Setup } from './model.ts';
import { Solver } from './solver.ts';

onmessage = async ({ data }: { data: { pair: [Setup, Setup]; fine: boolean } }) => {
  try {
    const [a, b] = data.pair;
    checkPair(a, b);
    const module = await compileKernel();
    const engine = engineInfo(await kernelId());
    const runs: Measurement[] = [];
    const levels: Setup['grid'][] = data.fine ? ['draft', 'standard', 'fine'] : ['draft', 'standard'];
    const cost = (c: Setup) => domain(c).n * 2048 * domain(c).k;
    const total = 2 * levels.reduce((s, grid) => s + cost({ ...a, grid }), 0);
    let done = 0;
    for (const grid of levels) {
      const ref = { ...a, grid };
      for (const wing of [a, b]) {
        const setup = { ...wing, grid };
        const { n, k } = domain(setup);
        const plan = { steps: 2048 * k, warmup: 1536 * k, stride: 32 };
        const { report } = measure(new Solver(module, setup, false, ref), setup, ref, plan, {}, (step) => {
          postMessage({
            progress: (done + n * step) / total,
            grid,
            design: wing === a ? 'A' : 'B',
            step,
            steps: plan.steps,
          });
        });
        runs.push(report);
        done += cost(setup);
      }
    }
    postMessage({ study: { engine, runs } });
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : 'Simulation failed.' });
  }
};
