import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChartNoAxesCombined, Download, FolderOpen, Play, X } from 'lucide-react';
import { initial, wingPoint, type Setup } from './model.ts';
import { readStudy, review, checkPair, type Goal, type Evidence } from './evidence.ts';
import { kernelId } from './compile.ts';
import original from '../../discoveries/wing-search.json';
import fineRuns from '../../discoveries/wing-fine.json';
import './grid.css';

const example = readStudy(original, original.engine.sha256, fineRuns);
type Pair = [Setup, Setup];
type Progress = { progress: number; grid: string; design: string; step: number; steps: number };
type Level = ReturnType<typeof review>['levels'][number];
const fmt = (value: number | null) => (value === null ? '—' : value.toFixed(4));
const label = (index: number) => 'Wing ' + String(index).padStart(2, '0');
function Wing({ c }: { c: Setup }) {
  // Orthographic view of the actual parametric surface, with chordwise ribs.
  const point = (s: number, t: number) => {
    const [x, y, z] = wingPoint(c, s, t, 1);
    return [114 + z * 3.6 - x * 0.86, 71 + x * 1.75 + z * 0.4 - y * 2.9].join(',');
  };
  const span = Array.from({ length: 65 }, (_, i) => i / 32 - 1);
  const loop = [
    ...span.map((s) => point(s, 0)),
    ...span
      .slice()
      .reverse()
      .map((s) => point(s, 1)),
  ];
  return (
    <svg viewBox="0 0 240 110" aria-label="Wing geometry" role="img">
      <polygon
        points={loop.join(' ')}
        fill="currentColor"
        fillOpacity=".12"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {[0.08, 0.24, 0.5, 0.75].map((t) => (
        <polyline
          key={t}
          points={span.map((s) => point(s, t)).join(' ')}
          stroke="currentColor"
          opacity=".48"
          fill="none"
        />
      ))}
      {span
        .filter((_, i) => i % 4 === 0)
        .map((s) => (
          <polyline
            key={s}
            points={Array.from({ length: 25 }, (_, i) => point(s, i / 24)).join(' ')}
            fill="none"
            stroke="currentColor"
            opacity=".58"
          />
        ))}
    </svg>
  );
}
function LevelCard({ level, limit, load }: { level: Level; limit: number; load: () => void }) {
  const { full, blocks, grid } = level;
  return (
    <div className="gridCard">
      <div className="row">
        <strong>{grid}</strong>
        <small>{level.cells.toLocaleString()} cells</small>
      </div>
      <div className="gridValues">
        <span className="wingA">A {fmt(full.a)}</span>
        <span className="wingB">B {fmt(full.b)}</span>
      </div>
      <div
        className="advantage"
        style={{
          color:
            full.leader === 'A' ? 'var(--left)' : full.leader === 'B' ? 'var(--accent)' : 'var(--muted)',
        }}
      >
        {full.leader ? full.leader + ' leads by ' + fmt(Math.abs(full.advantage!)) : 'No clear lead'}
      </div>
      {blocks.length ? (
        <div className="blockPlot">
          {blocks.map(({ advantage: v, a, b }, i) => (
            <div
              key={i}
              className="blockLine"
              title={'Quarter ' + (i + 1) + ' · A ' + fmt(a) + ' · B ' + fmt(b)}
            >
              <small>Q{i + 1}</small>
              <div>
                <i
                  style={{
                    left: 50 + (50 * Math.min(0, v ?? 0)) / limit + '%',
                    width: (50 * Math.abs(v ?? 0)) / limit + '%',
                    background: (v ?? 0) < 0 ? 'var(--left)' : 'var(--accent)',
                  }}
                />
              </div>
              <code>{v === null ? '—' : (v > 0 ? '+' : '') + fmt(v)}</code>
            </div>
          ))}
        </div>
      ) : (
        <p>Four equal time blocks unavailable.</p>
      )}
      <button onClick={load} aria-label={'Compare ' + grid + ' in 3D'}>
        Compare in 3D <ArrowRight />
      </button>
    </div>
  );
}
// Keep the last study while moving between results and the live 3D tunnel.
const recorded = { data: example, title: 'Recorded wing search', a: 5, b: 6 };
let session = { source: recorded, goal: 'efficiency' as Goal, margin: '0', floor: '' };
const messages = {
  reversed: 'The lead changes with resolution',
  inconclusive: 'More evidence needed',
  consistent: ' leads across all checks',
};
export default function GridStudy({
  active,
  baseline,
  close,
  save,
}: {
  active: Setup;
  baseline?: Setup;
  close: (pair?: Pair) => void;
  save: (file: Blob, name: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const worker = useRef<Worker | null>(null);
  const [source, setSource] = useState(session.source);
  const [goal, setGoal] = useState<Goal>(session.goal);
  const [margin, setMargin] = useState(session.margin);
  const [floor, setFloor] = useState(session.floor);
  useEffect(() => {
    session = { source, goal, margin, floor };
  }, [source, goal, margin, floor]);
  const [error, setError] = useState('');
  const [fine, setFine] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const { data, title, a, b } = source;
  const pair: Pair = [data.rows[a].setup, data.rows[b].setup];
  const tunnel: Pair = [
    baseline ?? {
      ...initial,
      pitch: active.pitch,
      speed: active.speed,
      re: active.re,
      rise: active.rise === 0 ? 4 : 0,
    },
    active,
  ];
  let reason = '';
  try {
    checkPair(...tunnel);
  } catch (e) {
    reason = (e as Error).message;
  }
  const stop = () => {
    worker.current?.terminate();
    worker.current = null;
    setProgress(null);
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      worker.current?.terminate();
      el.close();
    };
  }, []);
  function displayStudy(study: Evidence, name: string, keepControls = false) {
    const previous = study.study.verification;
    const a = previous?.index ?? study.designs[0].index,
      b = previous?.candidate ?? study.designs[1].index;
    const criteria = previous?.criteria ?? { goal: 'efficiency' as const, margin: 0 };
    const result = review(study, a, b, criteria);
    setSource({ data: study, title: name, a: result.index, b: result.candidate });
    setError('');
    if (keepControls) return;
    setFloor(String(criteria.minLift ?? ''));
    setMargin(String(criteria.margin));
    setGoal(criteria.goal);
  }
  async function open(f: File) {
    try {
      if (f.size > 8e6) throw Error('Select an experiment JSON below 8 MB.');
      displayStudy(readStudy(JSON.parse(await f.text()), await kernelId()), f.name);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const run = () => {
    setError('');
    const w = (worker.current = new Worker(new URL('./grid.worker.ts', import.meta.url), {
      type: 'module',
    }));
    setProgress({ progress: 0, step: 0, steps: 1536, grid: 'draft', design: 'A' });
    w.onmessage = ({ data: message }) => {
      if (w !== worker.current) return;
      if (message.progress !== undefined) {
        setProgress(message);
        return;
      }
      stop();
      try {
        if (message.error) throw Error(message.error);
        displayStudy(readStudy(message.study, message.study.engine.sha256), 'Your tunnel pair', true);
      } catch (e) {
        setError((e as Error).message);
      }
    };
    w.onerror = () => {
      stop();
      setError('Could not start the grid study.');
    };
    w.postMessage({ pair: tunnel, fine });
  };
  let result: ReturnType<typeof review> | undefined;
  let invalid = '';
  try {
    result = review(data, a, b, {
      goal,
      margin: margin === '' ? 0 : Number(margin),
      minLift: floor === '' ? undefined : Number(floor),
    });
  } catch (e) {
    invalid = (e as Error).message;
  }
  const limit = Math.max(
    1e-9,
    ...(result?.levels ?? []).flatMap((l) => l.blocks.map((v) => Math.abs(v.advantage ?? 0))),
  );
  const exportStudy = () =>
    save(
      new Blob([JSON.stringify({ ...data.study, verification: result }, null, 2)], {
        type: 'application/json',
      }),
      'grid-study.json',
    );
  return (
    <dialog className="gridStudy" ref={dialog} onCancel={() => close()} aria-label="Grid study">
      <article>
        <div className="row gridHead">
          <h2>
            <ChartNoAxesCombined />
            Grid study
          </h2>
          <div className="group">
            {data !== example && (
              <button
                onClick={() => {
                  setSource(recorded);
                  setGoal('efficiency');
                  setFloor('');
                  setMargin('0');
                  setError('');
                }}
              >
                Example
              </button>
            )}
            <input
              hidden
              ref={file}
              type="file"
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void open(f);
                e.target.value = '';
              }}
            />
            <button disabled={!!progress} onClick={() => file.current?.click()}>
              <FolderOpen />
              Open JSON
            </button>
            <button disabled={!result} onClick={exportStudy}>
              <Download />
              Save JSON
            </button>
            <button title="Close grid study" onClick={() => close()}>
              <X />
            </button>
          </div>
        </div>
        {error && (
          <p className="problem" role="alert">
            {error} Previous results retained.
          </p>
        )}
        <div className="gridTools">
          <label>
            Objective
            <select value={goal} onChange={(e) => setGoal(e.target.value as Goal)}>
              <option value="efficiency">Higher lift / drag</option>
              <option value="lift">Higher lift</option>
              <option value="drag">Lower drag</option>
            </select>
          </label>
          <label>
            Minimum lead
            <input
              type="number"
              step=".001"
              min="0"
              value={margin}
              onChange={(e) => setMargin(e.target.value)}
            />
          </label>
          <label>
            Lift floor
            <input
              type="number"
              step=".01"
              value={floor}
              placeholder="Off"
              onChange={(e) => setFloor(e.target.value)}
            />
          </label>
          <small>{title}</small>
        </div>
        <div className="gridPair">
          {pair.map((c, i) => (
            <div key={i} className={i ? 'wingB' : 'wingA'}>
              <Wing c={c} />
              <div>
                <label>
                  {i ? 'B' : 'A'}
                  <select
                    aria-label={'Design ' + (i ? 'B' : 'A')}
                    value={i ? b : a}
                    onChange={(e) => setSource({ ...source, [i ? 'b' : 'a']: +e.target.value })}
                  >
                    {data.designs.map((d) => (
                      <option key={d.index} value={d.index}>
                        {label(d.index)}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {c.sweep}° sweep · {c.rise} rise · {c.twist}° washout
                  <br />
                  {c.camber}% camber · {c.thickness}% thick
                </small>
              </div>
            </div>
          ))}
        </div>
        {invalid && (
          <p role="alert" className="problem">
            {invalid}
          </p>
        )}
        {result && (
          <>
            <div className={'gridVerdict ' + result.verdict} aria-live="polite">
              <div>
                <strong>
                  {result.winner ?? ''}
                  {messages[result.verdict]}
                </strong>
                <small>
                  Re {pair[0].re} · U {pair[0].speed} · {pair[0].pitch}° · t*{' '}
                  {result.windowStart.toFixed(2)} to {result.endTime.toFixed(2)}
                </small>
              </div>
              {result.issues.map((s) => (
                <small key={s}>{s} </small>
              ))}
              {result.skipped.length > 0 && (
                <small>Unpaired grids excluded · {result.skipped.join(', ')}</small>
              )}
            </div>
            <div className="row gridLegend">
              <small>Lead in each quarter of the measurement window</small>
              <small>
                <span className="wingA">← A ahead</span>　<span className="wingB">B ahead →</span>
              </small>
            </div>
            <div className="gridLevels">
              {result.levels.map((level) => (
                <LevelCard
                  key={level.grid}
                  level={level}
                  limit={limit}
                  load={() =>
                    close([
                      { ...pair[0], grid: level.grid },
                      { ...pair[1], grid: level.grid },
                    ])
                  }
                />
              ))}
            </div>
            <details>
              <summary>Measurement details</summary>
              <p>
                Each bar shows B’s advantage in objective units. A consistent result needs the same leader
                in every quarter and full window on at least two matched grids. Check larger domains and
                independent measurements before relying on the result. Compare in 3D starts both wings from
                uniform flow.
              </p>
              <div className="gridTable">
                <table>
                  <thead>
                    <tr>
                      {[
                        'Grid',
                        'Wing',
                        'Steps used',
                        'Cd',
                        'Cl',
                        'L/D',
                        'Peak |flux|',
                        'Peak Mach',
                        'Drift',
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.levels.flatMap((l) =>
                      l.indices.map((id, i) => {
                        const s = data.study.runs[id].summary;
                        return (
                          <tr key={id}>
                            <td>{l.grid}</td>
                            <td>{i ? 'B' : 'A'}</td>
                            <td>
                              {s.from} – {s.to}
                            </td>
                            <td>{fmt(s.cd.mean)}</td>
                            <td>{fmt(s.cl.mean)}</td>
                            <td>{fmt(s.liftToDrag)}</td>
                            <td>{s.peakAbsFlux.toExponential(2)}</td>
                            <td>{fmt(s.peakMach)}</td>
                            <td>{fmt(s.maxDrift)}</td>
                          </tr>
                        );
                      }),
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
        <div className="gridCompute">
          {progress ? (
            <>
              <div>
                <b>
                  Running {progress.grid} · {progress.design} · {progress.step} / {progress.steps}
                </b>
                <progress max="1" value={progress.progress} />
                <small>Results above stay visible until all runs finish. Closing cancels the study.</small>
              </div>
              <button onClick={stop}>Cancel run</button>
            </>
          ) : (
            <>
              <div>
                <b>{baseline ? 'Test the current tunnel pair' : 'Test your current wing'}</b>
                <small>
                  {reason ||
                    (baseline
                      ? 'A sets the force reference.'
                      : 'A uses the default wing with ' +
                        tunnel[0].rise +
                        ' tip rise and matched incidence.') + ' Runs can take several minutes.'}
                </small>
              </div>
              <label>
                <input type="checkbox" checked={fine} onChange={(e) => setFine(e.target.checked)} /> Include
                fine
              </label>
              <button className="primary" disabled={!!reason} onClick={run}>
                <Play />
                Run {fine ? 6 : 4} cases
              </button>
            </>
          )}
        </div>
      </article>
    </dialog>
  );
}
