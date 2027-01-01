import { domain, preset, type Setup } from '../volume/model.ts';
import { Solver } from '../volume/solver.ts';
const empty: Setup = { ...preset('empty'), grid: 'draft' };
export function shearWave(module: WebAssembly.Module) {
  const c = { ...empty, re: 40 };
  const s = new Solver(module, c, true);
  const { nx, ny, nz, n, L } = domain(c);
  const k = (2 * Math.PI) / nz;
  const dx = [0, 1, -1, 0, 0, 0, 0, 1, -1, 1, -1, 1, -1, 1, -1, 0, 0, 0, 0];
  const f = s.populations();
  for (let z = 0; z < nz; z++) {
    const u = 0.025 * Math.sin(k * z);
    dx.forEach((a, q) => {
      const w = q === 0 ? 1 / 3 : q < 7 ? 1 / 18 : 1 / 36;
      const i = q * n + nx * ny * z;
      f.fill(w * (1 + 3 * a * u + 4.5 * (a * u) ** 2 - 1.5 * u * u), i, i + nx * ny);
    });
  }
  const amplitude = () =>
    (Array.from({ length: nz }, (_, z) => s.field[4 * z * nx * ny] * Math.sin(k * z)).reduce(
      (a, b) => a + b,
    ) *
      2) /
    nz;
  s.advance(10);
  const start = amplitude();
  s.advance(60);
  const expected = Math.exp(((-c.speed * L) / c.re) * k * k * 60);
  const measured = amplitude() / start;
  return {
    start,
    expected,
    measured,
    absoluteError: Math.abs(measured - expected),
    steps: 60,
    viscosity: (c.speed * L) / c.re,
  };
}
export function benchmark(module: WebAssembly.Module) {
  const s = new Solver(module, empty);
  const reading = s.advance(20);
  let maxError = 0;
  for (let j = 0; j < s.field.length; j += 4)
    maxError = Math.max(
      maxError,
      Math.abs(s.field[j] - empty.speed),
      Math.abs(s.field[j + 3] - 1),
      Math.hypot(s.field[j + 1], s.field[j + 2]),
    );
  const wave = shearWave(module);
  const uniform = {
    maxError,
    reading,
    tolerance: 1e-5,
    pass: maxError <= 1e-5 && Math.abs(reading.fluxError) <= 1e-5,
  };
  const shear = {
    ...wave,
    tolerance: 0.001,
    pass: wave.absoluteError < 0.001 && Math.abs(wave.start - 0.025) < 0.0005,
  };
  return { uniform, shear, pass: uniform.pass && shear.pass };
}
