import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { initial } from '../src/volume/model.ts';
import { Solver } from '../src/volume/solver.ts';

const solver = new Solver(new WebAssembly.Module(readFileSync('src/volume/lattice.wasm')), initial);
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
writeFileSync('src/volume/wing.bin', data);
writeFileSync(
  'src/volume/wing.json',
  JSON.stringify({ setup: initial, history, forces: [...solver.forceWindow()] }),
);
console.log(data.length);
