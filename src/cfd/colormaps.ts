import type { ColormapName } from './types.ts';

type RgbStop = [number, number, number, number]; // [t, r, g, b]

const STOPS: Record<ColormapName, RgbStop[]> = {
  turbo: [
    [0.0, 18, 22, 54],
    [0.15, 42, 95, 210],
    [0.32, 30, 186, 214],
    [0.5, 114, 232, 118],
    [0.68, 245, 206, 56],
    [0.85, 244, 102, 36],
    [1.0, 152, 16, 24],
  ],
  viridis: [
    [0.0, 15, 12, 34],
    [0.2, 59, 44, 116],
    [0.4, 37, 104, 142],
    [0.6, 33, 158, 134],
    [0.8, 126, 208, 82],
    [1.0, 253, 231, 37],
  ],
  inferno: [
    [0.0, 8, 7, 16],
    [0.2, 66, 15, 104],
    [0.45, 147, 38, 103],
    [0.7, 221, 81, 58],
    [0.88, 252, 165, 10],
    [1.0, 252, 255, 164],
  ],
  // Diverging dark-centered palette ideal for vorticity & Cp in dark engineering UI
  coolwarm: [
    [0, 182, 253, 255],
    [0.18, 38, 219, 250],
    [0.33, 12, 126, 241],
    [0.43, 19, 51, 116],
    [0.5, 10, 19, 36],
    [0.57, 87, 29, 65],
    [0.67, 222, 49, 75],
    [0.82, 255, 111, 48],
    [1, 255, 230, 149],
  ],
  blueprint: [
    [0.0, 9, 15, 28],
    [0.25, 14, 42, 82],
    [0.5, 22, 92, 158],
    [0.75, 56, 189, 248],
    [1.0, 224, 247, 255],
  ],
};

function buildLut(stops: RgbStop[]): Uint32Array {
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let s0 = stops[0];
    let s1 = stops[stops.length - 1];
    for (let k = 0; k < stops.length - 1; k++) {
      if (t >= stops[k][0] && t <= stops[k + 1][0]) {
        s0 = stops[k];
        s1 = stops[k + 1];
        break;
      }
    }
    const f = s1[0] > s0[0] ? (t - s0[0]) / (s1[0] - s0[0]) : 0;
    const r = Math.round(s0[1] + (s1[1] - s0[1]) * f);
    const g = Math.round(s0[2] + (s1[2] - s0[2]) * f);
    const b = Math.round(s0[3] + (s1[3] - s0[3]) * f);
    // Little-endian ABGR for ImageData Uint32Array
    lut[i] = (255 << 24) | (b << 16) | (g << 8) | r;
  }
  return lut;
}

export const COLORMAP_LUTS: Record<ColormapName, Uint32Array> = {
  turbo: buildLut(STOPS.turbo),
  viridis: buildLut(STOPS.viridis),
  inferno: buildLut(STOPS.inferno),
  coolwarm: buildLut(STOPS.coolwarm),
  blueprint: buildLut(STOPS.blueprint),
};

export function getColormapCssGradient(name: ColormapName): string {
  const stops = STOPS[name];
  const parts = stops.map(([t, r, g, b]) => `rgb(${r},${g},${b}) ${(t * 100).toFixed(0)}%`);
  return `linear-gradient(to right, ${parts.join(', ')})`;
}
