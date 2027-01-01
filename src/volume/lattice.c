// Freestanding D3Q19 solver. Coordinates are x downstream, y up, z spanwise.
// Population pairs have opposite velocities. Field output is (u,v,w,rho).
typedef unsigned char byte;
static const int dx[] = {0,  1, -1, 0, 0,  0, 0, 1, -1, 1,
                         -1, 1, -1, 1, -1, 0, 0, 0, 0};
static const int dy[] = {0, 0, 0, 1, -1, 0, 0,  1, -1, -1,
                         1, 0, 0, 0, 0,  1, -1, 1, -1};
static const int dz[] = {0, 0, 0,  0,  0, 1, -1, 0,  0, 0,
                         0, 1, -1, -1, 1, 1, -1, -1, 1};

static int nx, ny, nz, n, periodic, offset[19];
static float *f, *next, *field, upstream[19], even, odd;
static byte *solid, *special;
static float stats[4];
// Keep every force reading independent of the display interval.
static float recent[32][3];
float *forces(void) { return &recent[0][0]; }
extern byte __heap_base;

static float weight(int q) {
  return q == 0 ? 1.f / 3 : q < 7 ? 1.f / 18 : 1.f / 36;
}
static float equilibrium(int q, float u, float v, float w, float rho) {
  float a = dx[q] * u + dy[q] * v + dz[q] * w;
  return weight(q) * rho *
         (1 + 3 * a + 4.5f * a * a - 1.5f * (u * u + v * v + w * w));
}

// Each worker owns one instance. Reserve the arrays after the static stack.
byte *allocate(int x, int y, int z) {
  nx = x;
  ny = y;
  nz = z;
  n = x * y * z;
  f = (float *)&__heap_base;
  next = f + 19 * n;
  field = next + 19 * n;
  solid = (byte *)(field + 4 * n);
  special = solid + n;
  unsigned pages = ((unsigned)(special + n) + 65535u) / 65536u;
  if (pages > __builtin_wasm_memory_size(0) &&
      __builtin_wasm_memory_grow(0, pages - __builtin_wasm_memory_size(0)) ==
          (unsigned)-1)
    return 0;
  return solid;
}

float *fields(void) { return field; }
float *populations(void) { return f; }

void initialize(float speed, float nu, int all_periodic) {
  periodic = all_periodic;
  even = 1.f / (0.5f + 3 * nu);
  odd = 1.f / (0.5f + 0.25f / (3 * nu));
  for (int q = 0; q < 19; q++) {
    offset[q] = q * n - dx[q] - nx * (dy[q] + ny * dz[q]);
    upstream[q] = equilibrium(q, speed, 0, 0, 1);
  }
  for (int i = 0; i < n; i++) {
    int x = i % nx, y = i / nx % ny, z = i / (nx * ny);
    special[i] = !x || !y || !z || x == nx - 1 || y == ny - 1 || z == nz - 1;
    if (!special[i])
      for (int q = 1; q < 19; q++)
        special[i] |= solid[i + offset[q] - q * n];
    for (int q = 0; q < 19; q++)
      f[q * n + i] = solid[i] ? weight(q) : upstream[q];
    field[4 * i] = solid[i] ? 0 : speed;
    field[4 * i + 1] = field[4 * i + 2] = 0;
    field[4 * i + 3] = 1;
  }
}

static int wrap(int x, int count) {
  return x < 0 ? count - 1 : x >= count ? 0 : x;
}

float *advance(int count, unsigned step) {
  for (int t = 0; t < count; t++) {
    double fx = 0, fy = 0, fz = 0;
    float max2 = 0;
    for (int i = 0; i < n; i++) {
      if (solid[i])
        continue;
      float p[19];
      if (!special[i]) {
#pragma clang loop unroll(full)
        for (int q = 0; q < 19; q++)
          p[q] = f[i + offset[q]];
      } else {
        int x = i % nx, y = i / nx % ny, z = i / (nx * ny);
        // Open ends: prescribed incoming equilibrium and extrapolated
        // incoming populations at the outlet. The lateral faces are periodic.
        for (int q = 0; q < 19; q++) {
          if (!periodic && x - dx[q] < 0) {
            p[q] = upstream[q];
            continue;
          }
          if (!periodic && x - dx[q] >= nx) {
            p[q] = f[q * n + i - 1];
            continue;
          }
          int j = wrap(x - dx[q], nx) +
                  nx * (wrap(y - dy[q], ny) + ny * wrap(z - dz[q], nz));
          if (solid[j]) {
            // Halfway bounce-back. Integrate momentum imparted to the body.
            p[q] = f[(q + (q % 2 ? 1 : -1)) * n + i];
            fx -= 2 * dx[q] * p[q];
            fy -= 2 * dy[q] * p[q];
            fz -= 2 * dz[q] * p[q];
          } else
            p[q] = f[q * n + j];
        }
      }
      float rho = p[0], u = 0, v = 0, w = 0;
#pragma clang loop unroll(full)
      for (int q = 1; q < 19; q += 2) {
        float diff = p[q] - p[q + 1];
        rho += p[q] + p[q + 1];
        u += dx[q] * diff;
        v += dy[q] * diff;
        w += dz[q] * diff;
      }
      float inv = 1 / rho;
      u *= inv;
      v *= inv;
      w *= inv;
      float s2 = u * u + v * v + w * w;
      if (!(rho > 0.5f && rho < 1.5f && s2 < 0.16f))
        return 0;
      if (s2 > max2)
        max2 = s2;
      if (t == count - 1) {
        field[4 * i] = u;
        field[4 * i + 1] = v;
        field[4 * i + 2] = w;
        field[4 * i + 3] = rho;
      }
      float base = 1 - 1.5f * s2;
      next[i] = p[0] - even * (p[0] - rho * base / 3);
#pragma clang loop unroll(full)
      for (int q = 1; q < 19; q += 2) {
        float a = dx[q] * u + dy[q] * v + dz[q] * w;
        float wr = weight(q) * rho;
        float plus =
            even * (0.5f * (p[q] + p[q + 1]) - wr * (base + 4.5f * a * a));
        float minus = odd * (0.5f * (p[q] - p[q + 1]) - 3 * wr * a);
        next[q * n + i] = p[q] - plus - minus;
        next[(q + 1) * n + i] = p[q + 1] - plus + minus;
      }
    }
    float *swap = f;
    f = next;
    next = swap;
    float *sample = recent[(step + t) % 32];
    stats[0] = sample[0] = fx;
    stats[1] = sample[1] = fy;
    stats[2] = sample[2] = fz;
    stats[3] = __builtin_sqrtf(max2);
  }
  return stats;
}
