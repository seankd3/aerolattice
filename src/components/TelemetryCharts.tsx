import { useState } from 'react';
import type { Frame } from '../cfd/experiment.ts';
import type { TelemetryPoint } from '../cfd/types.ts';

type Line = { color: string; name: string; points: [number, number][] };
const cyan = '#50dfdd',
  orange = '#ffa666',
  blue = '#7aa9ff';
const fmt = (n: number) =>
  n !== 0 && Math.abs(n) < 0.01 ? n.toExponential(1) : Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2);

function Plot({
  title,
  lines,
  invert = false,
  dots = false,
}: {
  title: string;
  lines: Line[];
  invert?: boolean;
  dots?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const points = lines.flatMap((l) => l.points);
  if (points.length < 2 || lines.every((l) => l.points.length < 2))
    return (
      <section>
        <h3>{title}</h3>
        <p>Waiting for samples</p>
      </section>
    );
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const left = Math.min(...xs),
    right = Math.max(...xs),
    low = Math.min(...ys),
    high = Math.max(...ys);
  const pad = Math.max((high - low) * 0.1, 0.01);
  const y0 = low - pad,
    y1 = high + pad;
  const x = (v: number) => 44 + (287 * (v - left)) / (right - left || 1);
  const y = (v: number) => 10 + (94 * (invert ? v - y0 : y1 - v)) / (y1 - y0);
  const target =
    hover === null
      ? null
      : points.reduce((a, b) => (Math.abs(x(a[0]) - hover) < Math.abs(x(b[0]) - hover) ? a : b));
  return (
    <section>
      <div className="row">
        <h3>{title}</h3>
        <div className="legend">
          {lines.map((l) => (
            <span key={l.name}>
              <i style={{ background: l.color }} />
              {l.name}
            </span>
          ))}
        </div>
      </div>
      <svg
        className="plot"
        viewBox="0 0 352 128"
        role="img"
        aria-label={title}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(((e.clientX - r.left) * 352) / r.width);
        }}
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((f) => {
          const a = left + (right - left) * f,
            b = y0 + (y1 - y0) * f;
          return (
            <g key={f}>
              <path
                d={`M44 ${y(b)}H331 M${x(a)} 10V104`}
                stroke="#283340"
                fill="none"
                strokeDasharray="3 3"
              />
              <text x="36" y={y(b) + 4} textAnchor="end">
                {fmt(b)}
              </text>
              <text x={x(a)} y={122} textAnchor="middle">
                {fmt(a)}
              </text>
            </g>
          );
        })}
        {y0 < 0 && y1 > 0 && <path d={`M44 ${y(0)}H331`} stroke="#344555" />}
        {lines.map((l) =>
          dots ? (
            <g key={l.name} fill={l.color}>
              {l.points.map(([a, b], i) => (
                <circle key={i} cx={x(a)} cy={y(b)} r={1.9} />
              ))}
            </g>
          ) : (
            <polyline
              key={l.name}
              points={l.points.map(([a, b]) => x(a) + ',' + y(b)).join(' ')}
              fill="none"
              stroke={l.color}
              strokeWidth={1.7}
              strokeLinejoin="round"
            />
          ),
        )}
        {target && (
          <g pointerEvents="none">
            <path d={`M${x(target[0])} 10V104`} stroke="white" opacity=".6" />
            <g transform={`translate(${x(target[0]) > 190 ? 48 : 195} 12)`}>
              <rect width="132" height={24 + lines.length * 16} fill="#0a1019" stroke="#344555" rx="4" />
              <text x="8" y="16">
                x {fmt(target[0])}
              </text>
              {lines.map(
                (l, i) =>
                  l.points.length > 0 && (
                    <text key={l.name} x="8" y={32 + i * 16} style={{ fill: l.color }}>
                      {l.name}{' '}
                      {l.points
                        .reduce((a, b) =>
                          Math.abs(a[0] - target[0]) < Math.abs(b[0] - target[0]) ? a : b,
                        )[1]
                        .toFixed(4)}
                    </text>
                  ),
              )}
            </g>
          </g>
        )}
      </svg>
    </section>
  );
}

export function TelemetryCharts({
  frames,
  series,
  rake,
}: {
  frames: Frame[];
  series: TelemetryPoint[][];
  rake: number;
}) {
  const f = frames.at(-1)!,
    h = series.at(-1)!;
  const column = Math.round((f.nx - 1) * rake);
  const comparing = series.length === 2;
  const [metric, setMetric] = useState<'cd' | 'cl' | 'pressureDrop'>('cd');
  const t = f.telemetry,
    channel = f.config.boundaryMode === 'channel';
  const cavity = f.config.boundaryMode === 'lid-cavity';
  const coefficients = (
    s: TelemetryPoint[],
    key: keyof TelemetryPoint,
    name: string,
    color: string,
  ): Line => ({
    color,
    name,
    points: s.map((v) => [v.step, v[key]]),
  });
  const wake = (v: Frame, name: string, color: string): Line => ({
    name,
    color,
    points: Array.from({ length: v.ny }, (_, i) => [
      i / (v.ny - 1),
      v.ux[i * v.nx + column] / v.config.uInlet,
    ]),
  });
  const history = comparing
    ? series.map((s, i) => coefficients(s, metric, i ? 'B' : 'A', i ? cyan : orange))
    : cavity
      ? [coefficients(h, 'maxSpeed', 'Max |u|', cyan)]
      : channel
        ? [coefficients(h, 'pressureDrop', 'ΔP', cyan)]
        : [coefficients(h, 'cl', 'Cl', cyan), coefficients(h, 'cd', 'Cd', orange)];
  const paired = comparing
    ? h
        .map((p, i) => (p.step ? p[metric] - series[0][i][metric] : null))
        .filter((v): v is number => v !== null)
        .slice(-120)
    : [];
  const stats: [string, keyof TelemetryPoint, string][] = cavity
    ? [
        ['Max speed', 'maxSpeed', '|u|'],
        ['Mean ω²', 'meanEnstrophy', ''],
        ['Time', 'time', 't*'],
      ]
    : [
        ['Drag', 'cd', 'Cd'],
        ['Lift', 'cl', 'Cl'],
        ['Lift / drag', 'ld', 'L/D'],
        channel ? ['Pressure drop', 'pressureDrop', 'ΔP'] : ['Strouhal', 'strouhal', 'St'],
      ];
  const value = (p: TelemetryPoint, k: keyof TelemetryPoint) => {
    if (!p.step || (k === 'strouhal' && !p[k]) || (k === 'ld' && Math.abs(p.cd) < 1e-4)) return '—';
    return k === 'meanEnstrophy' ? p[k].toExponential(2) : p[k].toFixed(k === 'pressureDrop' ? 5 : 3);
  };
  return (
    <>
      <div className="metrics">
        {stats.map(([label, k, sym]) => (
          <div key={k}>
            <span>
              {label} <em>{sym}</em>
            </span>
            <strong>
              {comparing && <small>{value(frames[0].telemetry, k)} → </small>}
              {value(t, k)}
            </strong>
          </div>
        ))}
      </div>
      {comparing && (
        <div className="comparison row">
          <select
            aria-label="Compare metric"
            value={metric}
            onChange={(e) => setMetric(e.target.value as typeof metric)}
          >
            <option value="cd">Drag · Cd</option>
            <option value="cl">Lift · Cl</option>
            <option value="pressureDrop">Pressure drop</option>
          </select>
          <span>Mean B − A · last {paired.length} samples</span>
          <code>
            {paired.length ? (paired.reduce((sum, x) => sum + x, 0) / paired.length).toFixed(5) : '—'}
          </code>
        </div>
      )}
      <div className="plots">
        <Plot title="History · step" lines={history} />
        {f.surface.length > 0 ? (
          <Plot
            title={comparing ? 'B · Surface Cp' : 'Surface Cp · x/L'}
            dots
            invert
            lines={[true, false].map((upper) => ({
              name: upper ? 'Upper' : 'Lower',
              color: upper ? cyan : orange,
              points: f.surface.filter((p) => p.isUpper === upper).map((p) => [p.xNorm, p.cp]),
            }))}
          />
        ) : (
          <Plot title="Mean squared vorticity" lines={[coefficients(h, 'meanEnstrophy', 'ω²', orange)]} />
        )}
        <Plot
          title={`Velocity · x = ${column}`}
          lines={
            comparing ? [wake(frames[0], 'A', orange), wake(f, 'B', cyan)] : [wake(f, 'uₓ/U vs y/H', blue)]
          }
        />
      </div>
    </>
  );
}
