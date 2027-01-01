import { qField, type Surface } from './surface.ts';
import { domain, type Setup, type Vec } from './model.ts';
import type { Frame } from './solver.ts';

export const scalars = {
  speed: { label: 'Speed / U', min: 0, max: 1.8 },
  pressure: { label: 'Pressure Cp', min: -1.5, max: 1.5 },
  swirl: { label: 'Streamwise curl × L/U', min: -1, max: 1 },
  span: { label: 'Spanwise w / U', min: -0.12, max: 0.12 },
};
export type Scalar = keyof typeof scalars;
export interface Layers {
  lines: boolean;
  slice: boolean;
  body: boolean;
  grid: boolean;
  voxels: boolean;
  axis: number;
  fraction: number;
  scalar: Scalar;
  density: number;
  surface: Surface;
  wake: number;
  vortices: number;
}
export const defaults: Layers = {
  lines: true,
  slice: false,
  body: true,
  grid: true,
  voxels: false,
  axis: 0,
  fraction: 0.66,
  scalar: 'pressure',
  density: 7,
  surface: 'wake',
  wake: 0.74,
  vortices: 0.15,
};
export const ramps = {
  speed: ['#4022a0', '#2952d4', '#1788ef', '#20dafa', '#51ffcc', '#ffdc64', '#ff6027'],
  signed: ['#1b42dc', '#21c4ff', '#142749', '#ff6c3b', '#ffe78c'],
};
export const palette = (s: Scalar) => ramps[s === 'speed' ? 'speed' : 'signed'];

export class Flow {
  readonly d: ReturnType<typeof domain>;
  readonly c: Setup;
  readonly frame: Frame;
  constructor(c: Setup, frame: Frame, reference = c) {
    this.c = c;
    this.frame = frame;
    this.d = domain(reference);
  }
  sample(i: number, s: Scalar) {
    const { field: f } = this.frame,
      { speed: u } = this.c;
    const j = 4 * i,
      { nx, ny, nz, L } = this.d;
    switch (s) {
      case 'speed':
        return Math.hypot(f[j], f[j + 1], f[j + 2]) / u;
      case 'pressure':
        return (f[j + 3] - 1) / (1.5 * u * u);
      case 'span':
        return f[j + 2] / u;
      case 'swirl': {
        const y = Math.floor(i / nx) % ny,
          z = Math.floor(i / (nx * ny));
        const a = 4 * nx,
          b = a * ny;
        return (
          (L / (2 * u)) *
          (f[j + (y === ny - 1 ? a * (1 - ny) : a) + 2] -
            f[j + (y ? -a : a * (ny - 1)) + 2] -
            f[j + (z === nz - 1 ? b * (1 - nz) : b) + 1] +
            f[j + (z ? -b : b * (nz - 1)) + 1])
        );
      }
    }
  }
  // Trilinear interpolation in lattice coordinates, with solid cells at rest.
  velocity(x: number, y: number, z: number, out: Vec) {
    const { nx, ny, nz } = this.d;
    if (x < 0 || y < 0 || z < 0 || x >= nx - 1 || y >= ny - 1 || z >= nz - 1) return false;
    if (this.frame.mask[Math.round(x) + nx * (Math.round(y) + ny * Math.round(z))]) return false;
    const a = Math.floor(x),
      b = Math.floor(y),
      c = Math.floor(z);
    const u = x - a,
      v = y - b,
      w = z - c;
    out[0] = out[1] = out[2] = 0;
    const f = this.frame.field;
    for (let k = 0; k < 2; k++)
      for (let j = 0; j < 2; j++) {
        const i = 4 * (a + nx * (b + j + ny * (c + k)));
        const weight = (j ? v : 1 - v) * (k ? w : 1 - w);
        for (let q = 0; q < 3; q++) out[q] += ((1 - u) * f[i + q] + u * f[i + q + 4]) * weight;
      }
    return true;
  }
  slice(axis: number, fraction: number) {
    const { nx, ny, nz, k } = this.d;
    const sizes = [nx, ny, nz];
    const col = Math.round(fraction * (sizes[axis] - 1));
    const width = axis === 0 ? nz : nx,
      height = axis === 1 ? nz : ny;
    // Local axes of a plane rotated onto YZ, XZ or XY.
    const idx = (a: number, b: number) =>
      axis === 0
        ? col + nx * (b + ny * (nz - 1 - a))
        : axis === 1
          ? a + nx * (col + ny * (nz - 1 - b))
          : a + nx * (b + ny * col);
    return { width, height, col, center: (col - (sizes[axis] - 1) / 2) / k, idx };
  }
}

export function volumeVTK(flow: Flow) {
  const { nx, ny, nz, n } = flow.d;
  const { field, mask, reading } = flow.frame;
  const chunks: BlobPart[] = [
    `# vtk DataFile Version 3.0
AeroLattice step ${reading.step}, Re ${flow.c.re}, U ${flow.c.speed}, L ${flow.d.L}, A ${flow.d.area}
BINARY
DATASET STRUCTURED_POINTS
DIMENSIONS ${nx} ${ny} ${nz}
ORIGIN 0 0 0
SPACING 1 1 1
POINT_DATA ${n}
`,
  ];
  const append = (header: string, components: number, at: (i: number, j: number) => number) => {
    const raw = new ArrayBuffer(n * components * 4),
      view = new DataView(raw);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < components; j++) view.setFloat32(4 * (i * components + j), at(i, j), false);
    chunks.push(header + '\n', raw, '\n');
  };
  append('VECTORS velocity float', 3, (i, j) => field[4 * i + j]);
  append('SCALARS density float 1\nLOOKUP_TABLE default', 1, (i) => field[4 * i + 3]);
  append('SCALARS Cp float 1\nLOOKUP_TABLE default', 1, (i) => flow.sample(i, 'pressure'));
  const q = qField(flow);
  append('SCALARS Q_normalized float 1\nLOOKUP_TABLE default', 1, (i) => q[i]);
  chunks.push('SCALARS solid unsigned_char 1\nLOOKUP_TABLE default\n', mask.slice().buffer, '\n');
  return new Blob(chunks, { type: 'application/octet-stream' });
}
