import { rasterizeGeometries } from '../src/cfd/geometry.ts';
import { LbmCpuSolver } from '../src/cfd/lbm-cpu.ts';

function runPoiseuille() {
  const nx = 100;
  const ny = 34;
  const solver = new LbmCpuSolver({
    nx,
    ny,
    uInlet: 0.06,
    reynolds: 30,
    charLength: ny - 2,
    boundaryMode: 'channel',
    smagorinskyC: 0,
  });
  solver.step(1400);
  const xProbe = Math.floor(nx * 0.75);
  let uMax = 0;
  for (let y = 1; y < ny - 1; y++) uMax = Math.max(uMax, solver.ux[y * nx + xProbe]);
  const yMid = (ny - 1) / 2;
  const halfH = (ny - 2) / 2;
  let errSq = 0;
  let refSq = 0;
  for (let y = 1; y < ny - 1; y++) {
    const eta = (y - yMid) / halfH;
    const uExact = uMax * (1 - eta * eta);
    const uSim = solver.ux[y * nx + xProbe];
    errSq += (uSim - uExact) ** 2;
    refSq += uExact ** 2;
  }
  const relL2Pct = Math.sqrt(errSq / refSq) * 100;
  console.log(`1. Poiseuille Channel (Re=30): u_max=${uMax.toFixed(4)}, Rel L2 Error=${relL2Pct.toFixed(2)}% (Analytical target: < 3%)`);
}

function runCylinder(dampInlet: boolean) {
  const nx = 180;
  const ny = 80;
  const solver = new LbmCpuSolver({
    nx,
    ny,
    uInlet: 0.08,
    reynolds: 120,
    charLength: 14,
    dampInlet,
    boundaryMode: 'wind-tunnel',
    smagorinskyC: 0,
  });
  const mask = rasterizeGeometries(
    [{ kind: 'cylinder', cx: 0.25, cy: 0.508, radius: 7 / ny }],
    nx,
    ny
  );
  solver.setCellMask(mask);
  solver.resetFields();
  solver.step(5000);

  let cdSum = 0;
  let clMin = Infinity;
  let clMax = -Infinity;
  for (let i = 0; i < 800; i++) {
    solver.step(4);
    const t = solver.getTelemetry();
    cdSum += t.cd;
    clMin = Math.min(clMin, t.cl);
    clMax = Math.max(clMax, t.cl);
  }
  console.log(
    `2. Cylinder Cross-Flow (Re=120, inlet damping=${dampInlet}): Cd_mean=${(cdSum / 800).toFixed(3)}, Cl_amp=${(0.5 * (clMax - clMin)).toFixed(3)}, St=${solver.lastStrouhal.toFixed(3)} (confined domain, 14 cells across diameter)`
  );
}

function runCavity() {
  const n = 64;
  const solver = new LbmCpuSolver({
    nx: n,
    ny: n,
    uInlet: 0.08,
    reynolds: 100,
    charLength: n - 2,
    boundaryMode: 'lid-cavity',
    smagorinskyC: 0,
  });
  solver.step(1500);
  const midX = Math.floor(n / 2);
  let uMin = 1;
  for (let y = 1; y < n - 1; y++) {
    uMin = Math.min(uMin, solver.ux[y * n + midX] / 0.08);
  }
  console.log(`3. Lid-Driven Cavity (Re=100): min(u/U_lid)=${uMin.toFixed(3)} (Ghia et al. 1982: -0.211)`);
}

console.log('=== AeroLattice D2Q9 TRT + LES Validation Benchmarks ===');
runPoiseuille();
runCylinder(false);
runCylinder(true);
runCavity();
