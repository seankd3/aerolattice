import { useEffect, useRef, useState } from 'react';
import { Download, Play, X } from 'lucide-react';
import type { Setup } from './model.ts';
import { tipHeights, type TipResult } from './study.ts';
import reference from '../../discoveries/wingtips.json';

export function WingStudy({
  setup,
  close,
  save,
}: {
  setup: Setup;
  close: (chosen?: Setup) => void;
  save: (file: Blob, name: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const worker = useRef<Worker | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [results, setResults] = useState<TipResult[] | null>(null);
  const [error, setError] = useState('');
  const [grid, choose] = useState(setup.grid === 'draft' ? 'draft' : 'standard');
  const rows = results ?? (reference as TipResult[]).filter((r) => r.setup.grid === grid);
  const active = progress !== null;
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
  const start = () => {
    setResults([]);
    setError('');
    setProgress(0);
    const w = (worker.current = new Worker(new URL('./tips.worker.ts', import.meta.url), {
      type: 'module',
    }));
    w.onmessage = ({ data }) => {
      if (data.progress != null) setProgress(data.progress);
      if (data.result) setResults((old) => [...old!, data.result]);
      if (data.error) setError(data.error);
      if (data.done || data.error) stop();
    };
    w.onerror = (e) => {
      setError(e.message || 'Could not start study.');
      stop();
    };
    w.postMessage(setup);
  };
  const widths = Math.max(0.001, ...rows.map((r) => Math.abs(r.ratio ?? 0)));
  const c = results ? setup : rows[0].setup;
  return (
    <dialog ref={dialog} onCancel={() => close()} className="tips3">
      <article>
        <div className="row">
          <h2>Wingtip study</h2>
          <button title="Close study" onClick={() => close()}>
            <X />
          </button>
        </div>
        <p>
          Compare tip rises of {tipHeights.join(', ')} with the same wing, inlet and grid. Each case starts
          from uniform flow. Select a row to load its geometry.
        </p>
        <div className="row">
          <h4>{results ? 'Your study' : 'Example results'}</h4>
          {results ? (
            !active && (
              <button
                onClick={() => {
                  setResults(null);
                  setError('');
                }}
              >
                Show examples
              </button>
            )
          ) : (
            <select aria-label="Example grid" value={grid} onChange={(e) => choose(e.target.value)}>
              <option value="draft">Draft</option>
              <option value="standard">Standard</option>
            </select>
          )}
        </div>
        <p>
          {c.grid} · {c.pitch}° incidence · {c.sweep}° sweep · Re {c.re} · U {c.speed}
        </p>
        {rows.length > 0 && (
          <>
            <table>
              <thead>
                <tr>
                  <th>Tip rise</th>
                  <th>Drag</th>
                  <th>Lift</th>
                  <th>Lift / drag</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.setup.rise} onClick={() => !active && close(r.setup)}>
                    <td>
                      <button disabled={active} title={'Load rise ' + r.setup.rise}>
                        {r.setup.rise}
                      </button>
                    </td>
                    <td>{r.cd.toFixed(4)}</td>
                    <td>{r.cl.toFixed(4)}</td>
                    <td>
                      <div style={{ width: (100 * Math.abs(r.ratio ?? 0)) / widths + '%' }} />
                      {r.ratio?.toFixed(4) ?? '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              Means over the final {rows[0].window} of {rows[0].steps} steps. Check another grid before
              drawing conclusions. Thin tips can occupy very few cells.
            </p>
            <button
              className="wide"
              onClick={() =>
                save(
                  new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' }),
                  'aerolattice-tips-' + c.grid + '.json',
                )
              }
            >
              <Download />
              Results and inputs · JSON
            </button>
          </>
        )}
        <h4>Current wing</h4>
        <p>
          {setup.grid} · {setup.pitch}° incidence · {setup.sweep}° sweep · Re {setup.re} · U {setup.speed}.
          The tunnel pauses during the study. Runs can take several minutes.
        </p>
        {error && <div role="alert">{error}</div>}
        {active ? (
          <>
            <progress max={1} value={progress} />
            <button className="wide" onClick={stop}>
              Cancel run
            </button>
          </>
        ) : (
          <button className="primary wide" onClick={start}>
            <Play />
            Run study
          </button>
        )}
      </article>
    </dialog>
  );
}
