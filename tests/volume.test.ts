import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { initial, domain, preset, voxelize, type Setup } from '../src/volume/model.ts';
import { Solver } from '../src/volume/solver.ts';
import { Flow, volumeVTK } from '../src/volume/flow.ts';
import { readSTL, exportShape } from '../src/volume/mesh.ts';
import restart from '../src/volume/wing.json';

const module = new WebAssembly.Module(readFileSync('src/volume/lattice.wasm'));
const empty: Setup = { ...preset('empty'), grid: 'draft' };
describe('3D D3Q19 kernel', { timeout: 60000 }, () => {
  it('keeps a uniform open tunnel at equilibrium', () => {
    const s = new Solver(module, empty);
    const r = s.advance(20);
    expect([r.cd, r.cl, r.cs]).toEqual([0, 0, 0]);
    expect(Math.abs(r.fluxError)).toBeLessThan(1e-5);
    expect(r.maxSpeed).toBeCloseTo(empty.speed, 5);
    for (let j = 0; j < s.field.length; j += 4) {
      if (
        Math.abs(s.field[j] - empty.speed) > 1e-6 ||
        Math.abs(s.field[j + 3] - 1) > 1e-5 ||
        Math.hypot(s.field[j + 1], s.field[j + 2]) > 1e-6
      )
        throw Error('Nonuniform flow at ' + j / 4);
    }
  });
  it('diffuses a periodic shear wave along Z at the imposed viscosity', () => {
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
    console.log({ start, expected, measured });
    expect(start).toBeCloseTo(0.025, 3);
    expect(Math.abs(measured - expected)).toBeLessThan(0.001);
  });
  it('produces spanwise flow around a sphere with symmetric forces', () => {
    const s = new Solver(module, { ...preset('sphere'), grid: 'draft' });
    const r = s.advance(16);
    const ref = new Solver(module, s.setup);
    const raw = Array.from({ length: 16 }, () => ref.advance(1));
    expect(raw.at(-1)!.rawCd).toBeLessThan(0);
    expect(r.cd).toBeCloseTo(raw.reduce((sum, r) => sum + r.rawCd, 0) / 16, 8);
    const w = s.field.filter((_, i) => i % 4 === 2);
    const peak = w.reduce((m, v) => Math.max(m, v));
    console.log({ r, peak });
    expect(r.cd).toBeGreaterThan(0);
    expect(Math.abs(r.cl) + Math.abs(r.cs)).toBeLessThan(0.001);
    expect(peak).toBeGreaterThan(0.01);
    expect(w.reduce((m, v) => Math.min(m, v))).toBeCloseTo(-peak, 5);
  });
  it('reverses pod lift under reflection and preserves drag', () => {
    const run = (pitch: number) =>
      new Solver(module, { ...preset('pod'), grid: 'draft', pitch }).advance(40);
    const a = run(10),
      b = run(-10);
    expect(Math.abs(a.cl)).toBeGreaterThan(0.01);
    expect(a.cl).toBeCloseTo(-b.cl, 3);
    expect(a.cd).toBeCloseTo(b.cd, 3);
  });
  it('resumes the distributed wing with finite forces and no side bias', () => {
    expect(restart.setup).toEqual(initial);
    const s = new Solver(module, initial);
    const bytes = gunzipSync(readFileSync('src/volume/wing.bin'));
    expect(bytes.length).toBe(s.populations().byteLength);
    s.populations().set(new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4));
    s.forceWindow().set(restart.forces);
    s.step = restart.history.at(-1)!.step;
    const r = s.advance(1);
    expect(r.cd).toBeCloseTo(restart.history.at(-1)!.cd, 1);
    expect(r.cl).toBeGreaterThan(0.05);
    expect(Math.abs(r.cs)).toBeLessThan(0.001);
    expect(Math.abs(r.fluxError)).toBeLessThan(0.001);
  });
  it('matches the uninterrupted solver across a restart and detects invalid density', () => {
    const c = { ...empty, body: 'pod', pitch: 8 } as const;
    const a = new Solver(module, c),
      b = new Solver(module, c);
    a.advance(7);
    b.populations().set(a.populations());
    b.forceWindow().set(a.forceWindow());
    b.step = a.step;
    expect(a.advance(6)).toEqual(b.advance(6));
    expect(
      Buffer.from(a.field.buffer, a.field.byteOffset, a.field.byteLength).equals(
        Buffer.from(b.field.buffer, b.field.byteOffset, b.field.byteLength),
      ),
    ).toBe(true);
    b.populations().fill(0);
    expect(() => b.advance(1)).toThrow(/Unstable/);
  });
});

describe('3D mesh and field exchange', { timeout: 60000 }, () => {
  it.each(['wing', 'sphere', 'pod'] as const)(
    'voxelizes exported %s after loading as STL',
    async (body) => {
      const shape = exportShape(preset(body));
      const file = await readSTL(new File([shape], body + '.stl'));
      const mask = voxelize({ ...preset('stl'), file });
      expect(mask.includes(1)).toBe(true);
      expect(mask[0]).toBe(0);
    },
  );
  it('accepts a closed ASCII tetrahedron', async () => {
    const points = ['0 0 0', '2 0 0', '0 1 0', '0 0 1'];
    const triangles = [
      [0, 1, 2],
      [1, 2, 3],
      [0, 2, 3],
      [0, 1, 3],
    ];
    const facets = triangles
      .map(
        (face) =>
          'facet normal 0 0 0\nouter loop\n' +
          face.map((i) => 'vertex ' + points[i]).join('\n') +
          '\nendloop\nendfacet',
      )
      .join('\n');
    const file = await readSTL(new File(['solid tetra\n' + facets + '\nendsolid tetra\n'], 'tetra.stl'));
    expect(voxelize({ ...preset('stl'), file }).includes(1)).toBe(true);
  });
  it('rejects invalid facets and open sections', async () => {
    await expect(readSTL(new File([new Uint8Array(134)], 'bad.stl'))).rejects.toThrow();
    expect(() => voxelize(initial, new Float32Array([0, 0, 0, 0, 5, 0, 0, 0, 5]))).toThrow(/Open section/);
  });
  it('maps all three plane orientations and writes big-endian VTK vectors', async () => {
    const solver = new Solver(module, empty);
    const reading = solver.advance(1);
    const flow = new Flow(empty, { ...solver, reading, history: [reading], rate: 0, warm: false });
    const { nx, ny, nz } = flow.d;
    expect(flow.slice(0, 0).idx(0, 0)).toBe(nx * ny * (nz - 1));
    expect(flow.slice(1, 1).idx(0, 0)).toBe(nx * (ny * nz - 1));
    expect(flow.slice(2, 1).idx(nx - 1, ny - 1)).toBe(nx * ny * nz - 1);
    const blob = Buffer.from(await volumeVTK(flow).arrayBuffer());
    const label = 'VECTORS velocity float\n';
    const offset = blob.indexOf(label) + label.length;
    expect(blob.readFloatBE(offset)).toBeCloseTo(empty.speed, 5);
    expect(blob.includes(Buffer.from('SCALARS solid unsigned_char'))).toBe(true);
  });
});
