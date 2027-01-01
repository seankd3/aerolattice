import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';
import type { Flow } from './flow.ts';

export type Surface = 'off' | 'wake' | 'vortices';

// Q = -tr((grad u)^2)/2. Use centered differences and skip the open
// faces and all stencils crossing a solid. The y,z boundaries wrap.
export function qField(flow: Flow) {
  const { nx, ny, nz, L, n } = flow.d;
  const { field: f, mask } = flow.frame;
  const result = new Float32Array(n);
  const k = (L / (2 * flow.c.speed)) ** 2;
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++) {
      const up = (y === ny - 1 ? 1 - ny : 1) * nx,
        down = (y ? -1 : ny - 1) * nx;
      const right = (z === nz - 1 ? 1 - nz : 1) * nx * ny,
        left = (z ? -1 : nz - 1) * nx * ny;
      for (let x = 1, i = nx * (y + ny * z) + 1; x < nx - 1; x++, i++) {
        if (
          mask[i] ||
          mask[i - 1] ||
          mask[i + 1] ||
          mask[i + up] ||
          mask[i + down] ||
          mask[i + right] ||
          mask[i + left]
        )
          continue;
        const xp = 4 * (i + 1),
          xm = 4 * (i - 1),
          yp = 4 * (i + up),
          ym = 4 * (i + down),
          zp = 4 * (i + right),
          zm = 4 * (i + left);
        const ux = f[xp] - f[xm],
          vy = f[yp + 1] - f[ym + 1],
          wz = f[zp + 2] - f[zm + 2];
        result[i] =
          -k *
          (0.5 * (ux * ux + vy * vy + wz * wz) +
            (f[yp] - f[ym]) * (f[xp + 1] - f[xm + 1]) +
            (f[zp] - f[zm]) * (f[xp + 2] - f[xm + 2]) +
            (f[zp + 1] - f[zm + 1]) * (f[yp + 2] - f[ym + 2]));
      }
    }
  return result;
}

const start = [0, 1, 3, 0, 4, 5, 7, 4, 0, 1, 2, 3];
const axes = [0, 1, 0, 1, 0, 1, 0, 1, 2, 2, 2, 2];
const X = [0, 1, 1, 0, 0, 1, 1, 0],
  Y = [0, 0, 1, 1, 0, 0, 1, 1],
  Z = [0, 0, 0, 0, 1, 1, 1, 1];

// Rectangular marching cubes. Each lattice edge has exactly one vertex,
// shared across cubes for smooth normals. Cache only two planes of edges.
export function contour(flow: Flow, kind: Exclude<Surface, 'off'>, level: number) {
  const { nx, ny, nz, k, n } = flow.d;
  const { field } = flow.frame;
  const plane = nx * ny;
  const stride = [1, nx, plane];
  const offsets = [0, 1, nx + 1, nx, plane, plane + 1, plane + nx + 1, plane + nx];
  const values = kind === 'vortices' ? qField(flow) : new Float32Array(n);
  if (kind === 'wake') {
    const inv = 1 / flow.c.speed;
    for (let i = 0; i < n; i++) values[i] = field[4 * i] * inv;
  }
  const cache = new Int32Array(6 * plane).fill(-1);
  const corners = new Uint8Array(n);
  for (let i = 0; i < n; i++) corners[i] = values[i] < level ? 1 : 0;
  const vertices: number[] = [],
    faces: number[] = [];
  const edges = new Int32Array(12);
  for (let z = 0; z < nz - 1; z++) {
    const next = 3 * plane * ((z + 1) % 2);
    cache.fill(-1, next, next + 3 * plane);
    for (let y = 0; y < ny - 1; y++)
      for (let x = 0, i = nx * y + plane * z; x < nx - 1; x++, i++) {
        const j = i + plane;
        const code =
          corners[i] |
          (corners[i + 1] << 1) |
          (corners[i + nx + 1] << 2) |
          (corners[i + nx] << 3) |
          (corners[j] << 4) |
          (corners[j + 1] << 5) |
          (corners[j + nx + 1] << 6) |
          (corners[j + nx] << 7);
        const mask = edgeTable[code];
        if (!mask) continue;
        for (let e = 0; e < 12; e++) {
          if (!(mask & (1 << e))) continue;
          const a = start[e],
            axis = axes[e],
            v = i + offsets[a];
          const slot = (v % (2 * plane)) * 3 + axis;
          if (cache[slot] === -1) {
            const t = (level - values[v]) / (values[v + stride[axis]] - values[v]);
            cache[slot] = vertices.length / 3;
            vertices.push(
              (x + X[a] + (axis === 0 ? t : 0) - (nx - 1) / 2) / k,
              (y + Y[a] + (axis === 1 ? t : 0) - (ny - 1) / 2) / k,
              (z + Z[a] + (axis === 2 ? t : 0) - (nz - 1) / 2) / k,
            );
          }
          edges[e] = cache[slot];
        }
        for (let id = 16 * code; triTable[id] !== -1; id++) faces.push(edges[triTable[id]]);
      }
  }
  return { vertices: new Float32Array(vertices), faces: new Uint32Array(faces) };
}
