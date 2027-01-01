import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { initial } from '../src/volume/model.ts';
import { Solver } from '../src/volume/solver.ts';

const flat = process.argv.includes('--flat');
const setup = flat ? { ...initial, rise: 0 } : initial;
const path = flat ? 'src/volume/flat' : 'src/volume/wing';
const solver = new Solver(new WebAssembly.Module(readFileSync('src/volume/lattice.wasm')), setup);
const history = [];
for (let j = 0; j < 480; j++) {
  const t = solver.advance(5);
  if (j % 20 === 19) console.log(t);
  if (j >= 280) history.push(t);
}
const data = gzipSync(
  Buffer.from(
    solver.populations().buffer,
    solver.populations().byteOffset,
    solver.populations().byteLength,
  ),
);
writeFileSync(path + '.bin', data);
writeFileSync(path + '.json', JSON.stringify({ setup, history, forces: [...solver.forceWindow()] }));
console.log(data.length);
