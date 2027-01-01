import { caseData, parseCase } from './case.ts';
import { domain } from './model.ts';
import type { Solver, Reading } from './solver.ts';

// 32 bytes SHA-256 over the entire payload, then a little-endian JSON length,
// UTF-8 metadata padded to four bytes, and three float32 arrays.
async function hash(bytes: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}
export async function pack(s: Solver, history: Reading[], kernel: string) {
  const { area, L } = domain(s.setup);
  if (s.setup.file || area !== s.ref.area || L !== s.ref.L)
    throw Error('Restart requires a built-in model with its own reference');
  const meta = new TextEncoder().encode(
    JSON.stringify({
      format: 'aerolattice/1',
      kernel,
      case: caseData(s.setup),
      history: history.slice(-240),
    }),
  );
  const start = 36 + 4 * Math.ceil(meta.length / 4);
  const arrays = [s.populations(), s.forceWindow(), s.field];
  const data = new Uint8Array(start + arrays.reduce((n, a) => n + a.byteLength, 0));
  new DataView(data.buffer).setUint32(32, meta.length, true);
  data.set(meta, 36);
  let offset = start;
  for (const a of arrays) {
    data.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offset);
    offset += a.byteLength;
  }
  data.set(await hash(data.subarray(32)));
  return data;
}
export async function unpack(buffer: ArrayBuffer, kernel: string) {
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 40 ||
    bytes.length > 64000000 ||
    !(await hash(bytes.subarray(32))).every((v, i) => v === bytes[i])
  )
    throw Error('Corrupt checkpoint');
  const size = new DataView(buffer).getUint32(32, true);
  if (size > 200000) throw Error('Invalid checkpoint header');
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(36, 36 + size)));
  if (meta.format !== 'aerolattice/1' || meta.kernel !== kernel)
    throw Error('Incompatible checkpoint or solver');
  const setup = parseCase(meta.case);
  const h: Reading[] = meta.history;
  const keys: (keyof Reading)[] = [
    'step',
    'cd',
    'cl',
    'cs',
    'rawCd',
    'rawCl',
    'rawCs',
    'fluxError',
    'maxSpeed',
  ];
  if (
    setup.body === 'stl' ||
    !Array.isArray(h) ||
    !h.length ||
    h.length > 240 ||
    h.some(
      (r, i) =>
        !r ||
        !keys.every((k) => Number.isFinite(r[k])) ||
        !Number.isInteger(r.step) ||
        r.step <= 0 ||
        r.step > 4294967295 ||
        (i > 0 && h[i - 1].step >= r.step),
    )
  )
    throw Error('Invalid checkpoint history');
  const { n } = domain(setup);
  const offset = 36 + 4 * Math.ceil(size / 4);
  if (offset + 4 * (23 * n + 96) !== bytes.length) throw Error('Invalid checkpoint dimensions');
  const state = new Float32Array(buffer, offset);
  if (!state.every(Number.isFinite)) throw Error('Nonfinite checkpoint values');
  return { setup, history: h, state };
}
export type Restart = Awaited<ReturnType<typeof unpack>>;
export function restore(s: Solver, data: Restart) {
  const n = s.mask.length;
  s.populations().set(data.state.subarray(0, 19 * n));
  s.forceWindow().set(data.state.subarray(19 * n, 19 * n + 96));
  s.field.set(data.state.subarray(19 * n + 96));
  s.step = data.history.at(-1)!.step;
}
