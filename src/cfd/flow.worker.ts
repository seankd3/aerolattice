import { createBestSolver, type UnifiedCfdSolver } from './lbm-webgpu.ts';
import { rasterizeGeometries } from './geometry.ts';
import { matchedCases, type Run, type Snapshot } from './experiment.ts';
import wake from './wake.json';
import type { TelemetryPoint } from './types.ts';

let solvers: UnifiedCfdSolver[] = [];
let run: Run;
async function start(request: Run) {
  run = request;
  const designs = matchedCases(request);
  for (const d of designs) {
    const solver = await createBestSolver(d.config, !request.cpu);
    solver.setCellMask(rasterizeGeometries(d.geometries, solver.nx, solver.ny, d.paint));
    solver.resetFields();
    solvers.push(solver);
  }
  if (solvers.some((s) => s.backendName !== solvers[0].backendName)) {
    throw new Error('Mixed backends');
  }
  if (!run.warm || run.reference) return;
  const { config, geometries, paint } = request.design;
  if (
    paint ||
    JSON.stringify({ config, geometries }) !==
      JSON.stringify({ config: wake.config, geometries: wake.geometries })
  )
    return;
  try {
    const response = await fetch(new URL('./wake.bin', import.meta.url));
    if (!response.ok) return;
    solvers[0].restore(new Float32Array(await response.arrayBuffer()), wake.history);
  } catch {
    return;
  }
  await solvers[0].stepAsync(1);
  return wake.history;
}

// One request in flight. Worker termination cancels both GPU readback and CPU
// batches when the user loads another case. Old frames cannot enter a new run.
async function send(history?: TelemetryPoint[], warning?: string) {
  const cylinders = matchedCases(run).map((d) =>
    d.geometries[0]?.kind === 'cylinder' ? d.geometries[0] : undefined,
  );
  const frames = solvers.map((s, i) => ({
    cylinder: cylinders[i],
    nx: s.nx,
    ny: s.ny,
    config: s.config,
    cellType: s.cellType,
    ux: s.ux,
    uy: s.uy,
    rho: s.rho,
    vorticity: s.vorticity,
    nuT: s.nuT,
    telemetry: s.getTelemetry(),
    surface: s.getSurfaceCp(),
  }));
  for (const f of frames) {
    if (
      !Object.values(f.telemetry).every(Number.isFinite) ||
      f.rho.some((r) => !(r > 0) || !Number.isFinite(r))
    ) {
      throw new Error('Flow became unstable. Reduce speed or Reynolds number and restart.');
    }
  }
  postMessage({ frames, history, backend: solvers[0].backendName, warning } satisfies Snapshot);
}

onmessage = async ({ data }: MessageEvent<Run | number>) => {
  try {
    if (typeof data !== 'number') {
      await send(await start(data));
    } else {
      for (const solver of solvers) await solver.stepAsync(data);
      await send();
    }
  } catch (e) {
    if (!run.cpu && solvers.some((s) => s.backendName === 'WebGPU Compute')) {
      for (const s of solvers) s.destroy();
      solvers = [];
      try {
        await send(await start({ ...run, cpu: true }), 'GPU unavailable. Restarted on CPU.');
        return;
      } catch (error) {
        e = error;
      }
    }
    postMessage({ error: String(e) });
  }
};
