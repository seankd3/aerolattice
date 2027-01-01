import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cases, matchedCases, stroke, telemetryCsv } from '../src/cfd/experiment.ts';
import { rasterizeGeometries } from '../src/cfd/geometry.ts';
import { LbmCpuSolver } from '../src/cfd/lbm-cpu.ts';
import { LiftSpectrum } from '../src/cfd/spectrum.ts';
import wake from '../src/cfd/wake.json';

describe('Experiment integrity', () => {
  it('advances a restart just like an uninterrupted damped run', () => {
    const config = { ...cases[0].config, nx: 80, ny: 36, charLength: 6 };
    const a = new LbmCpuSolver(config),
      b = new LbmCpuSolver(config);
    const mask = rasterizeGeometries(cases[0].geometries, 80, 36);
    for (const s of [a, b]) {
      s.setCellMask(mask);
      s.resetFields();
    }
    a.step(37);
    b.restore(a.f, [a.getTelemetry()]);
    a.step(9);
    b.step(9);
    expect(b.getTelemetry()).toEqual(a.getTelemetry());
    expect(b.f.every((v, i) => v === a.f[i])).toBe(true);
  });

  it('ships the CPU restart for the actual opening case', () => {
    const { config, geometries } = cases[0];
    expect(wake.config).toEqual(config);
    expect(wake.geometries).toEqual(geometries);
    const s = new LbmCpuSolver(config);
    s.setCellMask(rasterizeGeometries(geometries, config.nx, config.ny));
    const raw = readFileSync('src/cfd/wake.bin');
    s.restore(new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), wake.history);
    s.step(1);
    expect(s.stepCount).toBe(wake.history.at(-1)!.step + 1);
    expect(s.lastStrouhal).toBeGreaterThan(0.12);
    expect(s.lastStrouhal).toBeLessThan(0.24);
    expect(s.rho.every((v) => v > 0 && Number.isFinite(v))).toBe(true);
    s.resetFields();
    expect(s.lastStrouhal).toBe(0);
    expect(s.stepCount).toBe(0);
  });
  it('measures lift frequency across changing batch sizes and withholds short windows', () => {
    const spectrum = new LiftSpectrum(),
      c = cases[0].config;
    for (let step = 0; step < 5500; step += step % 3 === 0 ? 16 : 5) {
      spectrum.record(step, Math.sin((2 * Math.PI * 0.18 * step * c.uInlet) / c.charLength), c);
      if (step < 900) expect(spectrum.read(c)).toBe(0);
    }
    expect(spectrum.read(c)).toBeCloseTo(0.18, 2);
  });
  it('preserves CAD and walls when editing a continuous paint stroke', () => {
    const d = cases[7];
    const { nx, ny } = d.config;
    const painted = stroke(d, [7, 0], [7, ny - 1], 1, false);
    expect(d.paint).toBeUndefined();
    const mask = rasterizeGeometries(d.geometries, nx, ny, painted.paint);
    expect(mask[7 * nx + 7]).toBe(2);
    expect(mask[55 * nx + 7]).toBe(1);
    const erased = stroke(painted, [7, 0], [7, ny - 1], 1, true);
    expect(erased.paint.some(Boolean)).toBe(false);
    expect(painted.paint[55 * nx + 7]).toBe(1);
  });
  it('matches physical settings without mutating the reference, and rejects incompatible grids', () => {
    const run = { design: cases[8], reference: cases[7], warm: false, cpu: true };
    const [a, b] = matchedCases(run);
    expect(a.config).toEqual(b.config);
    expect(a.geometries).toEqual(cases[7].geometries);
    expect(cases[7].config.reverseFlow).toBe(false);
    expect(() => matchedCases({ ...run, reference: cases[0] })).toThrow('Domain mismatch');
  });
  it('labels paired exports and preserves simulation step and raw force values', () => {
    const t = wake.history[0];
    const [header, a, b] = telemetryCsv([[t], [t]]).split('\n');
    expect(header).toContain('fx,fy');
    expect(a).toContain('reference,' + t.step);
    expect(b).toContain('working,' + t.step);
    expect(b).toContain(String(t.fx));
  });
});
