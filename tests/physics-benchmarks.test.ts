import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { LbmCpuSolver } from '../src/cfd/lbm-cpu.ts';
import { rasterizeGeometries } from '../src/cfd/geometry.ts';

// Let Vitest exchange status messages even on a busy host. Diagnostics at
// chunk boundaries only read the flow and never modify the distributions.
async function advance(solver: LbmCpuSolver, steps: number) {
  for (let left = steps; left > 0; left -= 100) {
    solver.step(Math.min(left, 100));
    await setImmediate();
  }
}

describe('AeroLattice D2Q9 TRT + LES Physics Benchmarks', { timeout: 120000 }, () => {
  it('reproduces analytical Poiseuille parabolic velocity profile within 3% L2 error', async () => {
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

    await advance(solver, 1400);

    // Measure velocity profile near outlet (x = 75% of channel, fully developed)
    const xProbe = Math.floor(nx * 0.75);
    let uMax = 0;
    for (let y = 1; y < ny - 1; y++) {
      const u = solver.ux[y * nx + xProbe];
      if (u > uMax) uMax = u;
    }
    expect(uMax).toBeGreaterThan(0.07); // Parabolic peak ~ 1.5 * u_mean

    const yMid = (ny - 1) / 2;
    const halfH = (ny - 2) / 2; // Half-way bounce-back walls sit at y=0.5 and y=ny-1.5
    let errSq = 0;
    let refSq = 0;
    for (let y = 1; y < ny - 1; y++) {
      const eta = (y - yMid) / halfH;
      const uExact = uMax * (1 - eta * eta);
      const uSim = solver.ux[y * nx + xProbe];
      errSq += (uSim - uExact) ** 2;
      refSq += uExact ** 2;
    }
    const relL2 = Math.sqrt(errSq / refSq);
    expect(relL2).toBeLessThan(0.03);
  });

  it('captures symmetric NACA 0012 zero-lift at 0° and antisymmetric lift at ±8°', async () => {
    const runAirfoil = async (aoaDeg: number) => {
      const nx = 140;
      const ny = 70;
      const solver = new LbmCpuSolver({
        nx,
        ny,
        uInlet: 0.07,
        reynolds: 350,
        charLength: 31,
        boundaryMode: 'wind-tunnel',
        smagorinskyC: 0.14,
      });
      const mask = rasterizeGeometries(
        [{ kind: 'naca', cx: 0.3, cy: 0.5, chord: 0.22, aoaDeg, m: 0, p: 0.4, t: 0.12 }],
        nx,
        ny
      );
      solver.setCellMask(mask);
      solver.resetFields();
      await advance(solver, 700);
      return solver.getTelemetry();
    };

    const t0 = await runAirfoil(0);
    const tPos = await runAirfoil(8);
    const tNeg = await runAirfoil(-8);

    expect(Math.abs(t0.cl)).toBeLessThan(0.05);
    expect(t0.cd).toBeGreaterThan(0.05);
    expect(tPos.cl).toBeGreaterThan(0.25);
    expect(tNeg.cl).toBeLessThan(-0.25);
    // Antisymmetry check
    expect(Math.abs(tPos.cl + tNeg.cl)).toBeLessThan(0.12);
    expect(tPos.ld).toBeGreaterThan(1.5);
  });

  it('reproduces cylinder cross-flow drag and Kármán vortex shedding at Re=120', async () => {
    const nx = 150;
    const ny = 68;
    const solver = new LbmCpuSolver({
      nx,
      ny,
      uInlet: 0.08,
      reynolds: 120,
      charLength: 13,
      boundaryMode: 'wind-tunnel',
      smagorinskyC: 0,
    });
    // Slight vertical asymmetry triggers Kármán shedding cleanly without acoustic shock
    const mask = rasterizeGeometries(
      [{ kind: 'cylinder', cx: 0.25, cy: 0.515, radius: 6.5 / ny }],
      nx,
      ny
    );
    solver.setCellMask(mask);
    solver.resetFields();

    // Run until vortex street saturates, then sample pure periodic shedding
    await advance(solver, 1700);
    let cdSum = 0;
    let clMin = Infinity;
    let clMax = -Infinity;
    const samples = 200;
    for (let i = 0; i < samples; i++) {
      solver.step(4);
      if (i % 25 === 0) await setImmediate();
      const t = solver.getTelemetry();
      cdSum += t.cd;
      if (t.cl < clMin) clMin = t.cl;
      if (t.cl > clMax) clMax = t.cl;
    }
    const cdMean = cdSum / samples;
    const clAmp = 0.5 * (clMax - clMin);
    const st = solver.lastStrouhal;

    expect(cdMean).toBeGreaterThan(1.0);
    expect(cdMean).toBeLessThan(2.0);
    expect(clAmp).toBeGreaterThan(0.05);
    expect(st).toBeGreaterThan(0.12);
    expect(st).toBeLessThan(0.24);
  });

  it('reproduces lid-driven cavity primary vortex recirculation (Ghia et al. Re=100)', async () => {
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
    await advance(solver, 1500);

    const midX = Math.floor(n / 2);
    const uTop = solver.ux[(n - 2) * n + midX] / 0.08;
    // Around y = 0.45 * H, Ghia et al. Re=100 has minimum u/U_lid ≈ -0.21
    let uMin = 1;
    for (let y = 1; y < n - 1; y++) {
      const uNorm = solver.ux[y * n + midX] / 0.08;
      if (uNorm < uMin) uMin = uNorm;
    }
    expect(uTop).toBeGreaterThan(0.5);
    expect(uMin).toBeLessThan(-0.14);
    expect(uMin).toBeGreaterThan(-0.32);
  });

  it('stays finite for 600 steps at high Re=5000 with Smagorinsky LES active', async () => {
    const nx = 140;
    const ny = 70;
    const solver = new LbmCpuSolver({
      nx,
      ny,
      uInlet: 0.08,
      reynolds: 5000,
      charLength: 28,
      boundaryMode: 'wind-tunnel',
      smagorinskyC: 0.14,
    });
    const mask = rasterizeGeometries(
      [{ kind: 'naca', cx: 0.3, cy: 0.5, chord: 0.22, aoaDeg: 10, m: 0.04, p: 0.4, t: 0.12 }],
      nx,
      ny
    );
    solver.setCellMask(mask);
    solver.resetFields();
    await advance(solver, 600);

    const t = solver.getTelemetry();
    expect(Number.isFinite(t.cd)).toBe(true);
    expect(Number.isFinite(t.cl)).toBe(true);
    expect(t.maxSpeed).toBeLessThan(0.45);
    let maxNuT = 0;
    for (let i = 0; i < solver.nuT.length; i++) {
      if (solver.nuT[i] > maxNuT) maxNuT = solver.nuT[i];
    }
    expect(maxNuT).toBeGreaterThan(0);
  });
});
