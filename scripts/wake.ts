// A restart of the CPU case, never a rendered texture. Keep everything needed
// for the next collision plus sampled diagnostics for the initial plots.
import { writeFileSync } from 'node:fs';
import { PRESET_CASES } from '../src/cfd/presets.ts';
import { LbmCpuSolver } from '../src/cfd/lbm-cpu.ts';
import { rasterizeGeometries } from '../src/cfd/geometry.ts';

const { config, geometries } = PRESET_CASES.find((p) => p.id === 'karman-cylinder')!;
const s = new LbmCpuSolver(config);
s.setCellMask(rasterizeGeometries(geometries, config.nx, config.ny));
s.resetFields();
s.step(5200);
const history = [];
for (let i = 0; i < 240; ++i) {
  s.step(16);
  history.push(s.getTelemetry());
}
console.log(history.at(-1), Math.min(...history.map((t) => t.cl)), Math.max(...history.map((t) => t.cl)));
writeFileSync('src/cfd/wake.bin', new Uint8Array(s.f.buffer));
writeFileSync('src/cfd/wake.json', JSON.stringify({ config, geometries, history }));
