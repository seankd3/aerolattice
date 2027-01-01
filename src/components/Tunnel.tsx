import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { Frame, Design } from '../cfd/experiment.ts';
import { cp, stroke } from '../cfd/experiment.ts';
import { FlowRenderer, type RenderOptions } from '../cfd/renderer.ts';
import { getColormapCssGradient } from '../cfd/colormaps.ts';

export type Tool = 'probe' | 'rake' | 'paint' | 'erase';
interface Props {
  frames: Frame[];
  design: Design;
  tool: Tool;
  opts: Omit<RenderOptions, 'probePos'>;
  radius: number;
  change: (d: Design) => void;
  setRake: (x: number) => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}
export function Tunnel({ frames, design, tool, opts, radius, change, setRake, canvasRef }: Props) {
  const f = frames.at(-1)!;
  const [point, setPoint] = useState<number[]>();
  const [pinned, pin] = useState(false);
  const [split, setSplit] = useState(50);
  const [scale, setScale] = useState({ unit: '', minVal: 0, maxVal: 1 });
  const [width, setWidth] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const painters = useRef<FlowRenderer[]>([]);
  const previous = useRef<Frame[]>([]);
  const drawing = useRef<{ d: Design; point: number[] } | undefined>(undefined);
  const [preview, setPreview] = useState<Design>();
  const comparing = frames.length === 2;
  useLayoutEffect(() => {
    const ro = new ResizeObserver(() => setWidth(host.current!.clientWidth));
    ro.observe(host.current!);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const c = canvasRef.current!;
    const ctx = c.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr),
      h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    frames.forEach((v, i) => {
      const painter = (painters.current[i] ??= new FlowRenderer());
      const prev = previous.current[i];
      if (prev !== v) {
        const delta = prev ? v.telemetry.step - prev.telemetry.step : 0;
        if (delta <= 0 || delta > 128) painter.resetParticles(v.nx, v.ny, !!v.config.reverseFlow);
        else painter.advectParticles(v, delta);
      }
      ctx.save();
      if (comparing && i) {
        ctx.beginPath();
        ctx.rect((w * split) / 100, 0, w, h);
        ctx.clip();
      }
      const scaleInfo = painter.render(c, v, {
        ...opts,
        cylinder: v.cylinder,
        probePos: tool === 'probe' && point ? { gx: point[0], gy: point[1] } : null,
      });
      ctx.restore();
      if (!i)
        setScale((old) =>
          old.unit === scaleInfo.unit && old.minVal === scaleInfo.minVal && old.maxVal === scaleInfo.maxVal
            ? old
            : scaleInfo,
        );
    });
    previous.current = frames;
    if (preview?.paint) {
      ctx.fillStyle = '#7ffff1';
      for (let i = 0; i < preview.paint.length; i++) {
        if (preview.paint[i] === (design.paint?.[i] ?? 0)) continue;
        ctx.fillStyle = preview.paint[i] ? '#7ffff1' : '#101623';
        ctx.fillRect(
          ((i % f.nx) * w) / f.nx,
          ((f.ny - 1 - Math.floor(i / f.nx)) * h) / f.ny,
          w / f.nx + 1,
          h / f.ny + 1,
        );
      }
    }
  }, [frames, opts, preview, split, tool, point, width, canvasRef, comparing, design, f]);
  function pointer(e: PointerEvent<HTMLCanvasElement>, down = false) {
    const r = e.currentTarget.getBoundingClientRect();
    const xy = [
      Math.min(f.nx - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * f.nx))),
      f.ny - 1 - Math.min(f.ny - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * f.ny))),
    ];
    if (down) e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === 'probe') {
      if (!pinned || down) setPoint(xy);
      if (down) pin(!pinned);
    } else if (down || e.currentTarget.hasPointerCapture(e.pointerId)) {
      if (tool === 'rake') setRake(xy[0] / (f.nx - 1));
      else {
        const prev = drawing.current;
        const d = stroke(prev?.d ?? design, prev?.point ?? xy, xy, radius, tool === 'erase');
        drawing.current = { d, point: xy };
        setPreview(d);
      }
    }
  }
  const precision = scale.maxVal < 0.01 ? 4 : scale.maxVal < 1 ? 3 : 2;
  return (
    <>
      <div className="stage" ref={host}>
        <div
          className="domain"
          style={{ aspectRatio: f.nx / f.ny, '--aspect': f.nx / f.ny } as React.CSSProperties}
        >
          <canvas
            ref={canvasRef}
            aria-label="Flow field"
            onPointerMove={(e) => pointer(e)}
            onPointerDown={(e) => pointer(e, true)}
            onPointerLeave={() => {
              if (!pinned) setPoint(undefined);
            }}
            onPointerUp={() => {
              if (drawing.current) change(drawing.current.d);
              drawing.current = undefined;
              setPreview(undefined);
            }}
            onPointerCancel={() => {
              drawing.current = undefined;
              setPreview(undefined);
            }}
          />
          {comparing && (
            <>
              <div className="split" style={{ left: split + '%' }}>
                <span>A ⟷ B</span>
              </div>
              <input
                className="wipe"
                aria-label="Compare fields"
                type="range"
                value={split}
                onChange={(e) => setSplit(+e.target.value)}
              />
            </>
          )}
          {tool === 'probe' && point && (
            <div
              className="probe"
              style={{ left: point[0] > f.nx / 2 ? 12 : 'auto', right: point[0] > f.nx / 2 ? 'auto' : 12 }}
            >
              <b>
                {pinned ? 'Pinned' : 'Probe'} · {point.join(', ')}
              </b>
              {frames.map((v, i) => {
                const j = point[1] * v.nx + point[0];
                return (
                  <div key={i}>
                    {comparing ? (i ? 'B · ' : 'A · ') : ''}
                    {[1, 2].includes(v.cellType[j]) ? (
                      'Solid'
                    ) : (
                      <>
                        |u|/U {(Math.hypot(v.ux[j], v.uy[j]) / v.config.uInlet).toFixed(3)} · Cp{' '}
                        {cp(v, j).toFixed(3)}
                        <br />ω {v.vorticity[j].toFixed(4)} · νₜ {v.nuT[j].toFixed(5)}
                      </>
                    )}
                  </div>
                );
              })}
              <small>Click to {pinned ? 'release' : 'pin'}</small>
            </div>
          )}
        </div>
      </div>
      <div className="scale">
        <span>{scale.unit}</span>
        <div>
          <div className="gradient" style={{ background: getColormapCssGradient(opts.colormap) }} />
          <div className="row">
            {[0, 0.25, 0.5, 0.75, 1].map((x) => (
              <span key={x}>{(scale.minVal + x * (scale.maxVal - scale.minVal)).toFixed(precision)}</span>
            ))}
          </div>
        </div>
        <span>
          {f.nx} × {f.ny}
        </span>
      </div>
    </>
  );
}
