import React, { useRef, useState } from 'react';
import {
  ShapeEvolutionOptimizer,
  type OptimizationHistoryEntry,
  type OptimizationTaskId,
} from '../cfd/optimizer.ts';
import type { GeometrySpec, SolverConfig } from '../cfd/types.ts';

interface Props {
  activeConfig: SolverConfig;
  activeGeometries: GeometrySpec[];
  onApplyBest: (geom: GeometrySpec, config: SolverConfig) => void;
}

const TASKS: { id: OptimizationTaskId; label: string; desc: string }[] = [
  {
    id: 'airfoil-ld',
    label: 'High-Lift CST Wing',
    desc: 'Evolves CST Bernstein weights & slot flap to maximize L/D.',
  },
  {
    id: 'bluff-drag',
    label: 'Bluff Drag Fairing',
    desc: 'Optimizes boat-tail & wake splitter to slash Cd and shedding.',
  },
  {
    id: 'tesla-diodicity',
    label: 'Coandă Tesla Diode',
    desc: 'Runs forward + reverse CFD to maximize Diodicity ΔP_rev/ΔP_fwd.',
  },
  {
    id: 'pinfin-thermal',
    label: 'Hydrofoil Cold Plate',
    desc: 'Maximizes vortex mixing per unit pressure drop √⟨ω²⟩/ΔP.',
  },
];

export const OptimizerPanel: React.FC<Props> = ({
  activeConfig,
  activeGeometries,
  onApplyBest,
}) => {
  const [task, setTask] = useState<OptimizationTaskId>('airfoil-ld');
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<OptimizationHistoryEntry[]>([]);
  const [bestGeom, setBestGeom] = useState<GeometrySpec | null>(null);
  const stopRef = useRef(false);

  const getInitialForTask = (t: OptimizationTaskId): { geom: GeometrySpec; cfg: SolverConfig } => {
    if (t === 'airfoil-ld') {
      const g =
        activeGeometries[0]?.kind === 'cst'
          ? activeGeometries[0]
          : ({
              kind: 'cst',
              cx: 0.28,
              cy: 0.52,
              chord: 0.22,
              aoaDeg: 8,
              upper: [0.18, 0.24, 0.22, 0.18],
              lower: [0.14, 0.08, 0.04, 0.02],
              flap: {
                chordRatio: 0.30,
                gapX: 0.04,
                gapY: -0.02,
                deflectionDeg: 14,
                thickness: 0.10,
                camber: 0.04,
              },
            } as GeometrySpec);
      return {
        geom: g,
        cfg: {
          nx: 132,
          ny: 64,
          uInlet: 0.08,
          reynolds: 700,
          charLength: 29,
          boundaryMode: 'wind-tunnel',
          smagorinskyC: 0.14,
        },
      };
    }
    if (t === 'bluff-drag') {
      return {
        geom: {
          kind: 'bluff-fairing',
          cx: 0.24,
          cy: 0.50,
          radius: 7 / 64,
          hasBoatTail: true,
          boatTailLength: 1.5,
          boatTailTaper: 0.25,
          hasSplitter: true,
          splitterGap: 1.2,
          splitterLength: 1.4,
          splitterThickness: 0.18,
        },
        cfg: {
          nx: 140,
          ny: 64,
          uInlet: 0.08,
          reynolds: 300,
          charLength: 14,
          boundaryMode: 'wind-tunnel',
          smagorinskyC: 0.12,
        },
      };
    }
    if (t === 'tesla-diodicity') {
      return {
        geom: {
          kind: 'tesla-valve',
          stages: 3,
          channelHalfH: 0.27,
          baffleAngleDeg: 48,
          baffleLength: 0.46,
          cuspCurvature: 0.3,
          throatRatio: 0.52,
        },
        cfg: {
          nx: 140,
          ny: 56,
          uInlet: 0.06,
          reynolds: 200,
          charLength: 28,
          boundaryMode: 'channel',
          smagorinskyC: 0.12,
        },
      };
    }
    return {
      geom: {
        kind: 'pin-fin-array',
        rows: 3,
        cols: 4,
        finShape: 'hydrofoil',
        finRadius: 0.055,
        camber: 0.04,
        aoaDeg: 10,
        stagger: 0.7,
        channelHalfH: 0.34,
      },
      cfg: {
        nx: 140,
        ny: 56,
        uInlet: 0.06,
        reynolds: 240,
        charLength: 28,
        boundaryMode: 'channel',
        smagorinskyC: 0.12,
      },
    };
  };

  const runEvolution = async () => {
    stopRef.current = false;
    setRunning(true);
    const { geom, cfg } = getInitialForTask(task);
    // Yield to paint UI before heavy CFD evaluation
    await new Promise((r) => setTimeout(r, 20));

    const opt = new ShapeEvolutionOptimizer(task, geom, cfg, 320, Date.now() & 0xffff);
    setHistory([...opt.history]);
    setBestGeom(opt.best.geometry);

    const totalGens = 12;
    for (let gen = 0; gen < totalGens; gen++) {
      if (stopRef.current) break;
      await new Promise((r) => setTimeout(r, 16));
      opt.stepGeneration();
      setHistory([...opt.history]);
      setBestGeom(opt.best.geometry);
    }

    setRunning(false);
    // Apply discovered best geometry directly onto the main high-res wind tunnel!
    onApplyBest(opt.best.geometry, {
      ...activeConfig,
      boundaryMode: cfg.boundaryMode,
      reynolds: cfg.reynolds,
    });
  };

  const latest = history[history.length - 1];
  const initial = history[0];
  const deltaPct =
    initial && latest && Math.abs(initial.bestScore) > 1e-6
      ? ((latest.bestScore - initial.bestScore) / Math.abs(initial.bestScore)) * 100
      : 0;

  return (
    <div>
      <div className="desc-note" style={{ marginBottom: 8 }}>
        Real-time <strong>(1+1) Evolution Strategy</strong> evaluating candidate geometries directly inside the D2Q9 TRT+LES solver.
      </div>

      <div className="control-row">
        <div className="control-label"><span>Optimization Campaign</span></div>
        <select
          className="select-dark"
          style={{ width: '100%' }}
          value={task}
          disabled={running}
          onChange={(e) => setTask(e.target.value as OptimizationTaskId)}
        >
          {TASKS.map((t) => (
            <option key={t.id} value={t.id}>{t.label}</option>
          ))}
        </select>
        <div className="desc-note" style={{ marginTop: 4 }}>
          {TASKS.find((t) => t.id === task)?.desc}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        {!running ? (
          <button className="btn primary" style={{ flex: 1 }} onClick={runEvolution}>
            Run Live Evolution (12 Gen)
          </button>
        ) : (
          <button
            className="btn"
            style={{ flex: 1, borderColor: '#fb7185', color: '#fb7185' }}
            onClick={() => { stopRef.current = true; }}
          >
            Stop Evolution
          </button>
        )}
      </div>

      {history.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">Generation</div>
              <div className="kpi-value">{latest.generation} / 12</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label">Fitness Gain</div>
              <div className="kpi-value emerald">
                {deltaPct >= 0 ? '+' : ''}{deltaPct.toFixed(1)}%
              </div>
            </div>
          </div>

          <div className="chart-box" style={{ marginTop: 8 }}>
            <div className="chart-legend">
              <span><span className="dot" style={{ background: '#34d399' }} />Best Fitness: {latest.bestScore.toFixed(3)}</span>
            </div>
            <svg width="100%" viewBox="0 0 260 72" style={{ display: 'block' }}>
              {(() => {
                const scores = history.map((h) => h.bestScore);
                const lo = Math.min(...scores) - 0.05;
                const hi = Math.max(...scores) + 0.05;
                const span = Math.max(1e-4, hi - lo);
                const path = history
                  .map((h, i) => {
                    const x = (i / Math.max(1, history.length - 1)) * 252 + 4;
                    const y = 66 - ((h.bestScore - lo) / span) * 60;
                    return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                  })
                  .join(' ');
                return <path d={path} fill="none" stroke="#34d399" strokeWidth={2} />;
              })()}
            </svg>
          </div>

          {bestGeom && !running && (
            <button
              className="btn emerald"
              style={{ width: '100%', marginTop: 8 }}
              onClick={() => onApplyBest(bestGeom, activeConfig)}
            >
              Load Evolved Design into Wind Tunnel
            </button>
          )}
        </div>
      )}
    </div>
  );
};
