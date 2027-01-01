import { ShapeEvolutionOptimizer, type OptimizationTaskId } from './optimizer.ts';
import type { Design } from './experiment.ts';
import { LbmCpuSolver } from './lbm-cpu.ts';
import { rasterizeGeometries } from './geometry.ts';

export type Study = { design: Design; task: OptimizationTaskId | 'polar'; steps: number };

onmessage = ({ data: { design, task, steps } }: MessageEvent<Study>) => {
  const {
    config,
    geometries: [geometry],
  } = design;
  if (task === 'polar') {
    if (geometry.kind !== 'naca' && geometry.kind !== 'cst') throw new Error('Expected an airfoil');
    for (const angle of [-4, 0, 4, 8, 12, 16]) {
      const g = { ...geometry, aoaDeg: angle };
      const s = new LbmCpuSolver(config);
      s.setCellMask(rasterizeGeometries([g], config.nx, config.ny, design.paint));
      s.resetFields();
      s.step((steps * 3) / 4);
      let cd = 0,
        cl = 0;
      for (let j = 0; j < steps / 4; j += 4) {
        s.step(4);
        cd += s.lastCd;
        cl += s.lastCl;
      }
      cd *= 16 / steps;
      cl *= 16 / steps;
      if (!Number.isFinite(cl + cd)) throw new Error('Unstable flow');
      postMessage({ point: { angle, cd, cl, ld: cd > 1e-4 ? cl / cd : null } });
    }
  } else {
    const opt = new ShapeEvolutionOptimizer(task, geometry, config, steps, 42);
    for (let i = 0; i <= 12; i++) {
      if (i) opt.stepGeneration();
      const valid = Number.isFinite(opt.best.score) && opt.best.score !== -999;
      if (i === 12 && !valid) throw new Error('No valid candidates');
      postMessage({ entry: opt.history[i], best: valid ? opt.best.geometry : undefined });
    }
  }
  postMessage({ done: true });
};
