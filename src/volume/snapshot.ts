import { differenceRanges } from './compare.ts';
import type { ComparisonView } from './scene.ts';
import { palette, scalars, type Flow, type Layers } from './flow.ts';
import { presets } from './model.ts';

// Compose the WebGL pixels on an opaque background and carry the case,
// timestamp and display scale with the image even outside the workbench.
export function snapshot(
  source: HTMLCanvasElement,
  flow: Flow,
  opts: Layers,
  save: (blob: Blob) => void,
  pair?: { mode: ComparisonView; split: number; baseline: Flow },
) {
  const canvas = document.createElement('canvas');
  const scale = source.width / source.clientWidth;
  const w = source.clientWidth,
    h = source.clientHeight;
  canvas.width = source.width;
  canvas.height = source.height + Math.round(92 * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.fillStyle = '#0b1727';
  ctx.fillRect(0, 0, w, h + 92);
  ctx.drawImage(source, 0, 40, w, h);
  ctx.font = '13px monospace';
  ctx.fillStyle = '#d7efff';
  const { body, grid, re } = flow.c;
  ctx.fillText(
    (pair ? 'A · ' + presets[pair.baseline.c.body] + '  /  B · ' : 'AeroLattice  /  ') +
      presets[body] +
      '  /  ' +
      grid +
      '  /  Re ' +
      re +
      '  /  step ' +
      flow.frame.reading.step,
    16,
    26,
    w - 32,
  );
  if (pair?.mode === 'wipe') {
    const x = pair.split * w;
    ctx.fillRect(x, 40, 1, h);
    ctx.fillText('A', x - 20, 70);
    ctx.fillText('B', x + 12, 70);
  }
  const delta = pair?.mode === 'delta',
    extent = differenceRanges[opts.scalar];
  const { min, max, label } = delta
    ? { min: -extent, max: extent, label: 'Δ ' + scalars[opts.scalar].label + ' · B − A' }
    : scalars[opts.scalar];
  const surface =
    opts.surface === 'off'
      ? ''
      : ' · ' + (opts.surface === 'wake' ? 'u/U = ' : 'Q* = ') + opts[opts.surface].toFixed(2);
  const gradient = ctx.createLinearGradient(16, 0, w - 16, 0);
  const ramp = palette(delta ? 'swirl' : opts.scalar);
  ramp.forEach((color, i) => gradient.addColorStop(i / (ramp.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(16, h + 49, w - 32, 6);
  ctx.fillStyle = '#d7efff';
  ctx.fillText(String(min), 16, h + 78);
  ctx.textAlign = 'center';
  ctx.fillText(label + surface, w / 2, h + 78, w - 110);
  ctx.textAlign = 'right';
  ctx.fillText(String(max), w - 16, h + 78);
  canvas.toBlob((blob) => {
    if (blob) save(blob);
  });
}
