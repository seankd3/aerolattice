import { palette, scalars, type Flow, type Layers } from './flow.ts';
import { presets } from './model.ts';

// Compose the WebGL pixels on an opaque background and carry the case,
// timestamp and display scale with the image even outside the workbench.
export function snapshot(source: HTMLCanvasElement, flow: Flow, opts: Layers, save: (blob: Blob) => void) {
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
    'AeroLattice  /  ' +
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
  const { min, max, label } = scalars[opts.scalar];
  const gradient = ctx.createLinearGradient(16, 0, w - 16, 0);
  const ramp = palette(opts.scalar);
  ramp.forEach((color, i) => gradient.addColorStop(i / (ramp.length - 1), color));
  ctx.fillStyle = gradient;
  ctx.fillRect(16, h + 49, w - 32, 6);
  ctx.fillStyle = '#d7efff';
  ctx.fillText(String(min), 16, h + 78);
  ctx.textAlign = 'center';
  ctx.fillText(label, w / 2, h + 78);
  ctx.textAlign = 'right';
  ctx.fillText(String(max), w - 16, h + 78);
  canvas.toBlob((blob) => {
    if (blob) save(blob);
  });
}
