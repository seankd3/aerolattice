import { compileKernel } from './compile.ts';
import { runTip, tipHeights } from './study.ts';
import type { Setup } from './model.ts';

onmessage = async ({ data }: MessageEvent<Setup>) => {
  try {
    const module = await compileKernel();
    for (const [index, rise] of tipHeights.entries()) {
      const result = runTip(module, { ...data, rise }, (step, total) => {
        postMessage({ progress: (index + step / total) / tipHeights.length });
      });
      postMessage({ result });
    }
    postMessage({ done: true });
  } catch (e) {
    postMessage({ error: e instanceof Error ? e.message : 'Study failed.' });
  }
};
