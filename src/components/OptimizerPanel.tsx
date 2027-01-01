import { useEffect, useRef, useState } from 'react';
import { Download, Play, Square } from 'lucide-react';
import { cases, download, type Design } from '../cfd/experiment.ts';
import type { OptimizationHistoryEntry, OptimizationTaskId } from '../cfd/optimizer.ts';
import type { Study } from '../cfd/study.worker.ts';
import type { GeometrySpec } from '../cfd/types.ts';

const tasks: [OptimizationTaskId, string, string, string][] = [
  ['airfoil-ld', 'Slotted wing', 'disc-airfoil-evolved', 'Lift / drag with a lift bonus'],
  ['bluff-drag', 'Wake fairing', 'disc-bluff-evolved', 'Low drag and small lift fluctuations'],
  [
    'tesla-diodicity',
    'Tesla valve',
    'disc-tesla-evolved',
    'Reverse / forward pressure loss, penalizing restriction',
  ],
  ['pinfin-thermal', 'Pin fins', 'disc-pinfin-evolved', 'RMS vorticity / pressure drop. No heat model.'],
];
interface Point {
  angle: number;
  cd: number;
  cl: number;
  ld: number | null;
}
export function OptimizerPanel({ design, apply }: { design: Design; apply: (design: Design) => void }) {
  const kind = design.geometries[0]?.kind;
  const foil = kind === 'cst' || kind === 'naca';
  const [task, setTask] = useState<Study['task']>(
    foil
      ? 'polar'
      : (tasks.find((t) => cases.find((c) => c.id === t[2])?.geometries[0]?.kind === kind)?.[0] ??
          'bluff-drag'),
  );
  const [steps, setSteps] = useState(800);
  const [history, setHistory] = useState<OptimizationHistoryEntry[]>([]);
  const [points, setPoints] = useState<Point[]>([]);
  const [best, setBest] = useState<GeometrySpec>();
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  const selected = tasks.find((t) => t[0] === task);
  const preset = cases.find((c) => c.id === selected?.[2])!;
  const polar = task === 'polar';
  const base =
    polar || (preset.geometries[0].kind === kind && !design.paint?.some(Boolean)) ? design : preset;
  const cfg = base.config;
  const busy = state === 'running';
  const clear = () => {
    worker.current?.terminate();
    setState('idle');
    setBest(undefined);
    setPoints([]);
    setHistory([]);
  };
  const run = () => {
    clear();
    const w = new Worker(new URL('../cfd/study.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setState('running');
    w.onmessage = ({ data }) => {
      if (data.done) {
        setState('done');
        w.terminate();
      }
      if (data.entry) {
        setHistory((h) => [...h, data.entry]);
        setBest(data.best);
      }
      if (data.point) setPoints((p) => [...p, data.point]);
    };
    w.onerror = () => {
      setState('error');
      w.terminate();
    };
    w.postMessage({ design: base, task, steps } satisfies Study);
  };
  const done = state === 'done';
  const scores = history.map((h) => h.bestScore).filter((n) => Number.isFinite(n) && n !== -999);
  const low = Math.min(...scores),
    high = Math.max(...scores);
  return (
    <div className="study">
      <label>
        Study type
        <select
          value={task}
          disabled={busy}
          onChange={(e) => {
            clear();
            setTask(e.target.value as Study['task']);
          }}
        >
          {foil && <option value="polar">Angle sweep</option>}
          {tasks.map((t) => (
            <option key={t[0]} value={t[0]}>
              {t[1]} optimization
            </option>
          ))}
        </select>
      </label>
      <p>
        {selected?.[3] ??
          'Test six angles from −4° to 16°. Each starts from uniform flow. Averages use the final quarter.'}
      </p>
      <div className="note">
        {base === design ? 'Current geometry' : 'Starts from ' + base.name}
        <br />
        {cfg.nx} × {cfg.ny} · Re {cfg.reynolds} · CPU {polar ? '' : '· seed 42'}
      </div>
      <label>
        Steps per test
        <select
          disabled={busy}
          value={steps}
          onChange={(e) => {
            clear();
            setSteps(+e.target.value);
          }}
        >
          {[400, 800, 3200, 8000].map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      </label>
      <button className="primary wide" onClick={busy ? clear : run}>
        {busy ? (
          <>
            <Square />
            Cancel study
          </>
        ) : (
          <>
            <Play />
            Run {polar ? 'sweep' : '12 generations'}
          </>
        )}
      </button>
      {state === 'error' && <p role="alert">Study stopped. Try a lower inlet speed.</p>}
      {(busy || done) && (
        <>
          <progress value={polar ? points.length : history.length} max={polar ? 6 : 13} />
          <small>
            {done
              ? 'Finished'
              : (polar ? points.length + ' / 6 angles' : history.length + ' / 13 evaluations') +
                ' · running'}
          </small>
        </>
      )}
      {!!points.length && (
        <>
          <div className="polar">
            <b>α</b>
            <b>Cl</b>
            <b>Cd</b>
            <b>L/D</b>
            {points.map((p) => (
              <button
                key={p.angle}
                disabled={!done}
                onClick={() =>
                  apply({
                    ...base,
                    geometries: [{ ...base.geometries[0], aoaDeg: p.angle } as GeometrySpec],
                  })
                }
              >
                <span>{p.angle}°</span>
                <span>{p.cl.toFixed(2)}</span>
                <span>{p.cd.toFixed(2)}</span>
                <span>{p.ld?.toFixed(2) ?? '—'}</span>
              </button>
            ))}
          </div>
          {done && <small>Select a row to load its angle.</small>}
          <button
            className="wide"
            onClick={() =>
              download(
                'polar.csv',
                [
                  'degrees,cl,cd,ld,re,steps',
                  ...points.map((p) => [p.angle, p.cl, p.cd, p.ld, cfg.reynolds, steps].join(',')),
                ].join('\n'),
              )
            }
          >
            <Download />
            Export sweep
          </button>
        </>
      )}
      {!!scores.length && (
        <>
          <div className="row">
            Best score <code>{high.toFixed(3)}</code>
          </div>
          <svg width="100%" viewBox="0 0 240 72">
            <polyline
              stroke="var(--accent)"
              fill="none"
              strokeWidth="2"
              points={scores
                .map((v, i) => [i * 20, 66 - (60 * (v - low)) / (high - low || 1)].join(','))
                .join(' ')}
            />
          </svg>
          {done && best && (
            <button className="wide" onClick={() => apply({ ...base, geometries: [best] })}>
              Load best design
            </button>
          )}
        </>
      )}
      <p>Short runs include startup effects. Check promising designs over longer windows.</p>
    </div>
  );
}
