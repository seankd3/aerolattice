export type Vec = [number, number, number];
export type Body = 'wing' | 'sphere' | 'pod' | 'stl' | 'empty';
export interface Setup {
  body: Body;
  grid: 'draft' | 'standard' | 'fine';
  speed: number;
  re: number;
  pitch: number;
  sweep: number;
  rise: number;
  span: number;
  thickness: number;
  camber?: number;
  twist?: number;
  taper?: number;
  file?: { name: string; vertices: Float32Array };
}
export const grids: Record<Setup['grid'], Vec> = {
  draft: [66, 27, 45],
  standard: [88, 36, 60],
  fine: [132, 54, 90],
};
export const wingDefaults = { camber: 2, twist: 3, taper: 46 };
export const initial: Setup = {
  body: 'wing',
  grid: 'standard',
  speed: 0.075,
  re: 140,
  pitch: 9,
  sweep: 26,
  rise: 4,
  span: 44,
  thickness: 19,
};
export const presets: Record<Body, string> = {
  wing: 'Swept wing',
  sphere: 'Sphere',
  pod: 'Streamlined pod',
  empty: 'Empty tunnel',
  stl: 'Imported STL',
};
export function preset(body: Body): Setup {
  return { ...initial, body, ...(body === 'wing' ? {} : { pitch: 0, thickness: 14 }) };
}

export function domain(setup: Setup) {
  const [nx, ny, nz] = grids[setup.grid];
  const k = nx / 88;
  const L =
    k *
    (setup.body === 'wing' ? 22 : setup.body === 'pod' ? 36 : setup.body === 'stl' ? 32 : setup.thickness);
  // Wing forces use projected planform (trapezoidal, independent of sweep and incidence).
  // STL uses a fixed reference square, independent of rotation.
  const area =
    setup.body === 'wing'
      ? (L * k * setup.span * (1 + (setup.taper ?? wingDefaults.taper) / 100)) / 2
      : setup.body === 'stl'
        ? L * L
        : Math.PI * ((setup.thickness * k) / 2) ** 2;
  return { nx, ny, nz, n: nx * ny * nz, k, L, area };
}

// Model coordinates in standard-grid units, origin at tunnel center.
// t is normalized chord, s is signed fractional semi-span.
export function wingPoint(c: Setup, s: number, t: number, side: number): Vec {
  const z = (s * c.span) / 2;
  const chord = 22 * (1 - (1 - (c.taper ?? wingDefaults.taper) / 100) * Math.abs(s));
  const a = (-(c.pitch - (c.twist ?? wingDefaults.twist) * s * s) * Math.PI) / 180;
  const x = (t - 0.25) * chord;
  const h =
    ((5 * c.thickness) / 100) *
    (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
  const y = chord * (side * h + 0.04 * (c.camber ?? wingDefaults.camber) * t * (1 - t));
  return [
    -15 + Math.abs(z) * Math.tan((c.sweep * Math.PI) / 180) + x * Math.cos(a) - y * Math.sin(a),
    -1.5 + c.rise * s ** 6 + x * Math.sin(a) + y * Math.cos(a),
    z,
  ];
}

export function triangles(c: Setup): Float32Array {
  const v: number[] = [];
  const quad = (a: Vec, b: Vec, d: Vec, e: Vec) => v.push(...a, ...b, ...d, ...a, ...d, ...e);
  const steps = 48;
  if (c.body === 'wing') {
    const T = (i: number) => (1 - Math.cos((Math.PI * i) / steps)) / 2;
    for (let i = 0; i < steps; i++) {
      for (const side of [-1, 1]) {
        for (let j = -32; j < 32; j++) {
          const a = j / 32,
            b = (j + 1) / 32,
            t = T(i),
            u = T(i + 1);
          const p = wingPoint(c, a, t, side),
            q = wingPoint(c, b, t, side),
            r = wingPoint(c, b, u, side),
            s = wingPoint(c, a, u, side);
          if (side > 0) quad(p, q, r, s);
          else quad(s, r, q, p);
        }
        const a = wingPoint(c, side, T(i), 1),
          b = wingPoint(c, side, T(i + 1), 1);
        const d = wingPoint(c, side, T(i + 1), -1),
          e = wingPoint(c, side, T(i), -1);
        if (side > 0) quad(e, d, b, a);
        else quad(a, b, d, e);
      }
    }
  } else if (c.body === 'sphere' || c.body === 'pod') {
    const pt = (i: number, j: number): Vec => {
      const t = (1 - Math.cos((Math.PI * i) / steps)) / 2,
        theta = (j * Math.PI) / 24;
      const r = c.thickness * Math.sqrt(t * (1 - t)) * (c.body === 'pod' ? 1.26 - 1.1 * t : 1);
      const x = (t - 0.5) * (c.body === 'pod' ? 36 : c.thickness),
        y = r * Math.cos(theta),
        a = (-c.pitch * Math.PI) / 180;
      return [
        -10 + x * Math.cos(a) - y * Math.sin(a),
        x * Math.sin(a) + y * Math.cos(a),
        r * Math.sin(theta),
      ];
    };
    for (let i = 0; i < steps; i++)
      for (let j = 0; j < 48; j++) quad(pt(i, j), pt(i, j + 1), pt(i + 1, j + 1), pt(i + 1, j));
  } else if (c.body === 'stl' && c.file) {
    const a = (-c.pitch * Math.PI) / 180;
    const data = c.file.vertices.slice();
    for (let i = 0; i < data.length; i += 3) {
      const x = data[i],
        y = data[i + 1];
      data[i] = -9 + x * Math.cos(a) - y * Math.sin(a);
      data[i + 1] = x * Math.sin(a) + y * Math.cos(a);
    }
    return data;
  }
  return new Float32Array(v);
}

// Cast one ray per yz column. A tiny deterministic offset avoids sampling
// shared edges on symmetry planes. Odd intersections flag open meshes.
export function voxelize(c: Setup, mesh = triangles(c)) {
  const { nx, ny, nz, n, k } = domain(c);
  const mask = new Uint8Array(n);
  let budget = 8_000_000;
  const cuts = Array.from({ length: ny * nz }, () => [] as number[]);
  for (let i = 0; i < mesh.length; i += 9) {
    const x = mesh[i],
      y = mesh[i + 1],
      z = mesh[i + 2];
    const ay = mesh[i + 4] - y,
      az = mesh[i + 5] - z,
      by = mesh[i + 7] - y,
      bz = mesh[i + 8] - z;
    const det = ay * bz - az * by;
    if (Math.abs(det) < 1e-13) continue;
    const loY = Math.floor((y + Math.min(0, ay, by)) * k + ny / 2),
      hiY = Math.floor((y + Math.max(0, ay, by)) * k + ny / 2);
    const loZ = Math.floor((z + Math.min(0, az, bz)) * k + nz / 2),
      hiZ = Math.floor((z + Math.max(0, az, bz)) * k + nz / 2);
    if (loY < 1 || hiY >= ny - 1 || loZ < 1 || hiZ >= nz - 1)
      throw Error('Shape is too close to the tunnel edge. Reduce pitch or size.');
    budget -= (hiY - loY + 1) * (hiZ - loZ + 1);
    if (budget < 0) throw Error('Too many overlapping facets. Simplify the mesh.');
    for (let iz = loZ; iz <= hiZ; iz++)
      for (let iy = loY; iy <= hiY; iy++) {
        const dy = (iy + 0.500013 - ny / 2) / k - y,
          dz = (iz + 0.500037 - nz / 2) / k - z;
        const a = (dy * bz - dz * by) / det,
          b = (ay * dz - az * dy) / det;
        if (a >= 0 && b >= 0 && a + b <= 1)
          cuts[iz * ny + iy].push((x + a * (mesh[i + 3] - x) + b * (mesh[i + 6] - x)) * k + (nx - 1) / 2);
      }
  }
  for (let i = 0; i < cuts.length; i++) {
    const xs = cuts[i].sort((a, b) => a - b);
    if (xs[0] < 0 || xs.at(-1)! >= nx - 1) throw Error('Shape touches an open boundary.');
    if (xs.length % 2) throw Error('Open section detected. Use a closed, watertight STL.');
    for (let j = 0; j < xs.length; j += 2)
      mask.fill(1, i * nx + Math.ceil(xs[j]), i * nx + Math.ceil(xs[j + 1]));
  }
  if (c.body !== 'empty' && !mask.includes(1))
    throw Error('No solid cells. Try a finer grid or a thicker body.');
  return mask;
}
