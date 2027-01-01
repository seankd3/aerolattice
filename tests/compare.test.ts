import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, it, describe } from 'vitest';
import {
  section,
  sectionCSV,
  checkpoint,
  compareRun,
  reference,
  pairedCSV,
  difference,
} from '../src/volume/compare.ts';
import { initial, domain, voxelize, preset, type Setup } from '../src/volume/model.ts';
import { Flow } from '../src/volume/flow.ts';
import { Solver } from '../src/volume/solver.ts';
import { qField, contour } from '../src/volume/surface.ts';
import wing from '../src/volume/wing.json';
import flat from '../src/volume/flat.json';

const module = new WebAssembly.Module(readFileSync('src/volume/lattice.wasm'));
function run(c: Setup, ref = c) {
  const solver = new Solver(module, c, false, ref);
  const history = [solver.advance(2), solver.advance(4)];
  return new Flow(c, { ...solver, history, reading: history[1], warm: false, rate: 0 }, ref);
}
describe('3D comparisons', { timeout: 60000 }, () => {
  it('pins the geometry while sharing inlet, viscosity, grid and normalization', () => {
    const pin = { ...initial, span: 38, taper: 40 };
    const b: Setup = { ...initial, span: 50, taper: 80, grid: 'draft', speed: 0.055, re: 180 };
    const a = reference({ baseline: pin, setup: b, resume: false });
    expect(a).toEqual({ ...b, span: 38, taper: 40 });
    expect(domain(a).area).toBeCloseTo(0.75 ** 2 * 22 * 38 * 0.7);
    const normal = run(b),
      matched = run(b, a);
    expect(matched.frame.reading.cd).toBeCloseTo(
      (normal.frame.reading.cd * domain(b).area) / domain(a).area,
      6,
    );
    expect(() => new Solver(module, b, false, pin)).toThrow(/match/);
    const sphere = { ...b, body: 'sphere' } as const;
    expect(run(sphere, a).d.L).toEqual(domain(a).L);
  });
  it('subtracts B minus A only in common fluid and exports synchronized samples', () => {
    const b = run({ ...initial, grid: 'draft' });
    const a = run({ ...b.c, rise: 0 });
    const mask = b.frame.mask;
    expect(difference(a, b, mask.indexOf(1), 'pressure')).toBeNull();
    const fluid = mask.findIndex(
      (v, i) => !v && !a.frame.mask[i] && b.frame.field[4 * i] !== a.frame.field[4 * i],
    );
    expect(fluid).toBeGreaterThan(0);
    expect(difference(a, b, fluid, 'speed')).toBe(b.sample(fluid, 'speed') - a.sample(fluid, 'speed'));
    const [headers, , values] = pairedCSV(a, b)
      .split('\n')
      .map((r) => r.split(','));
    expect(+values[headers.indexOf('delta_cl')]).toBeCloseTo(b.frame.reading.cl - a.frame.reading.cl, 9);
    b.frame.history.pop();
    expect(() => pairedCSV(a, b)).toThrow(/Unmatched/);
  });
  it('the two demo restarts agree on time and reject modified inputs', () => {
    expect(wing.history.map((r) => r.step)).toEqual(flat.history.map((r) => r.step));
    const a = compareRun(initial).baseline!;
    expect(a).toEqual(flat.setup);
    expect(checkpoint(a)).toBe('flat');
    expect(checkpoint({ ...a, camber: 4 })).toBeUndefined();
    expect(checkpoint({ ...initial, taper: 65 })).toBeUndefined();
    expect(checkpoint({ ...initial, twist: 0 })).toBeUndefined();
    const solver = new Solver(module, a);
    const bytes = gunzipSync(readFileSync('src/volume/flat.bin'));
    solver.populations().set(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4));
    solver.forceWindow().set(flat.forces);
    solver.step = flat.history.at(-1)!.step;
    const reading = solver.advance(1);
    expect(reading.step).toBe(2401);
    expect(reading.cd).toBeCloseTo(flat.history.at(-1)!.cd, 1);
    expect(Math.abs(reading.cs)).toBeLessThan(0.001);
  });
  it('resolves new wing profiles and preserves the original defaults', () => {
    const mask = voxelize(initial);
    expect(Buffer.from(voxelize({ ...initial, taper: 46, twist: 3, camber: 2 })).equals(mask)).toBe(true);
    for (const patch of [{ twist: 8 }, { camber: -2 }, { taper: 70 }])
      expect(Buffer.from(voxelize({ ...initial, ...patch })).equals(mask)).toBe(false);
  });
});

describe('flow surfaces', { timeout: 60000 }, () => {
  const c: Setup = { ...preset('empty'), grid: 'draft' };
  it('distinguishes solid rotation, shear and planar strain by Q', () => {
    const flow = run(c);
    const { nx, ny, L, n } = flow.d;
    const f = flow.frame.field;
    const omega = (0.45 * c.speed) / L;
    for (const [sign, expected] of [
      [-1, 0.45 ** 2],
      [0, 0],
      [1, -(0.45 ** 2)],
    ]) {
      for (let i = 0; i < n; i++) {
        f[4 * i] = omega * (Math.floor(i / nx) % ny);
        f[4 * i + 1] = sign * omega * (i % nx);
      }
      const q = qField(flow);
      expect(q[3 * nx + 3]).toBeCloseTo(expected, 5);
      expect(q[0]).toBe(0);
    }
  });
  it('places an interpolated wake plane at the correct x without duplicate vertices or holes', () => {
    const flow = run(c);
    const { nx, ny, nz, k, n } = flow.d;
    expect(contour(flow, 'wake', 0.8).faces.length).toBe(0);
    for (let i = 0; i < n; i++) flow.frame.field[i * 4] = (c.speed * (i % nx)) / (nx - 1);
    const { vertices, faces } = contour(flow, 'wake', 0.5);
    expect(vertices.length).toBe(3 * ny * nz);
    expect(faces.length).toBe(6 * (ny - 1) * (nz - 1));
    expect(faces.every((i) => i < ny * nz)).toBe(true);
    expect(vertices.every((x, i) => i % 3 !== 0 || Math.abs(x * k) < 1e-5)).toBe(true);
  });
});

it('samples a slice on common fluid cells only and leaves excluded differences blank', () => {
  const a = run({ ...preset('empty'), grid: 'draft' }),
    b = run({ ...preset('sphere'), grid: 'draft' });
  const plane = section(b, 2, 0.5, 'speed', a)!;
  const [labels, ...rows] = sectionCSV(b, 2, 0.5, 'speed', a)
    .split('\n')
    .map((r) => r.split(','));
  expect(rows.length).toBe(b.d.nx * b.d.ny);
  const shared = rows.filter((r) => r.at(-1) !== '');
  expect(shared.length).toBeLessThan(rows.length);
  expect(shared.length).toBe(plane.count);
  expect(plane.mean).toBeCloseTo(
    shared.reduce((v, r) => v + Number(r[labels.indexOf('B_speed_over_U')]), 0) / shared.length,
    8,
  );
  expect(plane.peak).toBeCloseTo(Math.max(...shared.map((r) => Math.abs(Number(r.at(-1))))), 8);
});
