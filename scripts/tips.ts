import { readFileSync, writeFileSync } from 'node:fs';
import { initial } from '../src/volume/model.ts';
import { runTip, tipHeights } from '../src/volume/study.ts';
const module = new WebAssembly.Module(readFileSync('src/volume/lattice.wasm'));
const results = [];
for (const grid of ['draft', 'standard'] as const) {
  for (const rise of tipHeights) {
    const result = runTip(module, { ...initial, grid, rise });
    const { samples, ...summary } = result;
    console.log(new Date().toISOString(), summary);
    results.push(result);
  }
}
writeFileSync('discoveries/wingtips.json', JSON.stringify(results, null, 2) + '\n');
