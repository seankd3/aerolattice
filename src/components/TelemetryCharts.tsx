import React from 'react';
import type { SurfaceCpPoint, TelemetryPoint } from '../cfd/types.ts';

interface Props {
  history: TelemetryPoint[];
  surfaceCp: SurfaceCpPoint[];
  crossSection: { yNorm: number; ux: number; uy: number; speed: number }[] | null;
}

export const TelemetryCharts: React.FC<Props> = ({ history, surfaceCp, crossSection }) => {
  const w = 266;
  const h = 92;

  // 1. Cd & Cl time-series polyline
  const renderForceChart = () => {
    if (history.length < 2) {
      return <div className="desc-note" style={{ padding: 12 }}>Collecting force telemetry…</div>;
    }
    let minV = -0.5;
    let maxV = 1.5;
    for (const p of history) {
      if (p.cd < minV) minV = p.cd;
      if (p.cd > maxV) maxV = p.cd;
      if (p.cl < minV) minV = p.cl;
      if (p.cl > maxV) maxV = p.cl;
    }
    const pad = Math.max(0.15, (maxV - minV) * 0.12);
    minV -= pad;
    maxV += pad;
    const span = Math.max(1e-4, maxV - minV);

    const toY = (v: number) => h - 6 - ((v - minV) / span) * (h - 12);
    const toX = (i: number) => (i / Math.max(1, history.length - 1)) * w;

    const cdPath = history
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.cd).toFixed(1)}`)
      .join(' ');
    const clPath = history
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(i).toFixed(1)},${toY(p.cl).toFixed(1)}`)
      .join(' ');
    const zeroY = toY(0);

    return (
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
        {zeroY > 4 && zeroY < h - 4 && (
          <line x1={0} y1={zeroY} x2={w} y2={zeroY} stroke="#1e2b42" strokeDasharray="3 3" />
        )}
        <path d={cdPath} fill="none" stroke="#fbbf24" strokeWidth={1.6} />
        <path d={clPath} fill="none" stroke="#38bdf8" strokeWidth={1.6} />
      </svg>
    );
  };

  // 2. Surface Pressure Coefficient Cp vs x/c (inverted Y axis: suction peak on top!)
  const renderCpChart = () => {
    if (surfaceCp.length < 4) {
      return <div className="desc-note" style={{ padding: 10 }}>No solid body surface detected.</div>;
    }
    let minCp = -1.5;
    let maxCp = 1.2;
    for (const p of surfaceCp) {
      if (p.cp < minCp) minCp = Math.max(-4, p.cp);
      if (p.cp > maxCp) maxCp = Math.min(2.5, p.cp);
    }
    const span = Math.max(0.5, maxCp - minCp);
    // Aerospace convention: negative Cp (suction) plots UPWARD
    const toY = (cp: number) => 6 + ((cp - minCp) / span) * (h - 12);

    const upper = surfaceCp.filter((p) => p.isUpper);
    const lower = surfaceCp.filter((p) => !p.isUpper);

    return (
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
        <line x1={0} y1={toY(0)} x2={w} y2={toY(0)} stroke="#1e2b42" strokeDasharray="3 3" />
        {upper.map((p, i) => (
          <circle
            key={`u-${i}`}
            cx={p.xNorm * (w - 8) + 4}
            cy={toY(Math.max(minCp, Math.min(maxCp, p.cp)))}
            r={1.45}
            fill="#38bdf8"
            opacity={0.85}
          />
        ))}
        {lower.map((p, i) => (
          <circle
            key={`l-${i}`}
            cx={p.xNorm * (w - 8) + 4}
            cy={toY(Math.max(minCp, Math.min(maxCp, p.cp)))}
            r={1.45}
            fill="#fbbf24"
            opacity={0.85}
          />
        ))}
      </svg>
    );
  };

  // 3. Cross-Section Wake Velocity Profile u_x(y)/U_inf
  const renderWakeChart = () => {
    if (!crossSection || crossSection.length < 2) return null;
    const minU = -0.4;
    const maxU = 1.6;
    const toX = (u: number) => ((Math.max(minU, Math.min(maxU, u)) - minU) / (maxU - minU)) * (w - 8) + 4;
    const toY = (yNorm: number) => (1 - yNorm) * (h - 8) + 4;

    const path = crossSection
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.ux).toFixed(1)},${toY(p.yNorm).toFixed(1)}`)
      .join(' ');

    return (
      <div style={{ marginTop: 10 }}>
        <div className="section-title" style={{ marginBottom: 4 }}>
          <span>Wake Slice u_x(y) / U∞</span>
        </div>
        <div className="chart-box">
          <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }}>
            <line x1={toX(0)} y1={0} x2={toX(0)} y2={h} stroke="#334155" strokeDasharray="2 2" />
            <line x1={toX(1)} y1={0} x2={toX(1)} y2={h} stroke="#1e2b42" strokeDasharray="2 2" />
            <path d={path} fill="none" stroke="#34d399" strokeWidth={1.7} />
          </svg>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="section-title" style={{ marginBottom: 4 }}>
        <span>Force Coefficients vs Time</span>
      </div>
      <div className="chart-box">
        <div className="chart-legend">
          <span><span className="dot" style={{ background: '#fbbf24' }} />Cd</span>
          <span><span className="dot" style={{ background: '#38bdf8' }} />Cl</span>
        </div>
        {renderForceChart()}
      </div>

      <div className="section-title" style={{ marginTop: 10, marginBottom: 4 }}>
        <span>Surface Pressure Cp (-Cp ↑)</span>
      </div>
      <div className="chart-box">
        <div className="chart-legend">
          <span><span className="dot" style={{ background: '#38bdf8' }} />Upper</span>
          <span><span className="dot" style={{ background: '#fbbf24' }} />Lower</span>
        </div>
        {renderCpChart()}
      </div>

      {renderWakeChart()}
    </div>
  );
};
