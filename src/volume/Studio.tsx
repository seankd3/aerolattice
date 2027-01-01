import { useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  Box,
  Boxes,
  Download,
  Focus,
  Grid3X3,
  Import,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Save,
  StepForward,
  Wind,
  X,
  Camera,
  MoveRight,
  ScanLine,
} from 'lucide-react';
import { snapshot } from './snapshot.ts';
import { WingStudy } from './WingStudy.tsx';
import { Brand } from '../Mode.tsx';
import { domain, grids, initial, preset, presets, type Setup, type Body } from './model.ts';
import { TunnelScene, views } from './scene.ts';
import {
  Flow,
  defaults,
  scalars,
  palette,
  type Layers as Options,
  type Scalar,
  volumeVTK,
} from './flow.ts';
import { useVolume, type Run } from './useVolume.ts';
import { exportShape, readSTL } from './mesh.ts';
import type { Reading } from './solver.ts';

const storage = 'aerolattice.volume.v1';
function saveFile(file: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function readCases(): Setup[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storage) ?? '[]');
    return rows.filter(
      (v: Setup) =>
        v &&
        ['wing', 'sphere', 'pod', 'empty'].includes(v.body) &&
        !v.file &&
        Object.hasOwn(grids, v.grid) &&
        controls.every(([key]) => Number.isFinite(v[key])),
    );
  } catch {
    return [];
  }
}
function History({ flow }: { flow?: Flow }) {
  const rows = flow?.frame.history.filter((r) => r.step > 0) ?? [];
  const [cursor, inspect] = useState<number | null>(null);
  const first = rows[0]?.step ?? 0;
  const span = Math.max(1, (rows.at(-1)?.step ?? 0) - first);
  const target = cursor === null ? null : first + cursor * span;
  const hovered =
    target !== null && rows.length
      ? rows.reduce((a, b) => (Math.abs(a.step - target) < Math.abs(b.step - target) ? a : b))
      : null;
  const t = hovered ?? flow?.frame.reading;
  const metrics = [
    ['Drag', 'Cd', 'cd', '#ffb36a'],
    ['Lift', 'Cl', 'cl', '#52e0d2'],
    ['Side force', 'Cs', 'cs', '#89acff'],
    ['Flux imbalance', '%', 'fluxError', '#c0a3fc'],
  ] as const;
  return (
    <div className="history3">
      {metrics.map(([label, symbol, key, color]) => {
        const mult = key === 'fluxError' ? 100 : 1;
        const values = rows.map((r) => r[key] * mult);
        const lo = Math.min(...values),
          hi = Math.max(...values);
        const range = Math.max(hi - lo, 0.0001);
        const latest = t?.step ? t[key] * mult : null;

        return (
          <div key={key} style={{ '--line': color } as React.CSSProperties}>
            <div className="row">
              <span>
                {label} <em>{symbol}</em>
              </span>
              <strong>
                {latest === null ? '—' : Math.abs(latest) < 0.0005 ? '0.000' : latest.toFixed(3)}
              </strong>
            </div>
            <svg
              viewBox="0 0 240 38"
              preserveAspectRatio="none"
              aria-label={label + ' history'}
              onPointerMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                inspect((e.clientX - r.left) / r.width);
              }}
              onPointerLeave={() => inspect(null)}
              onPointerUp={() => inspect(null)}
            >
              <path d="M0 19H240" stroke="#354454" strokeDasharray="3 4" />
              {rows.length > 1 && (
                <polyline
                  fill="none"
                  stroke={color}
                  strokeWidth="1.35"
                  vectorEffect="non-scaling-stroke"
                  points={values
                    .map((v, i) =>
                      [
                        (240 * (rows[i].step - first)) / span,
                        19 - (32 * (v - (hi + lo) * 0.5)) / range,
                      ].join(','),
                    )
                    .join(' ')}
                />
              )}
              {hovered && (
                <path
                  d={'M' + (240 * (hovered.step - first)) / span + ' 0v38'}
                  stroke="#fff"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            <small>
              {hovered
                ? 'Step ' + hovered.step + ' · ' + (hovered[key] * mult).toPrecision(5)
                : t?.step
                  ? (key === 'fluxError' ? 'Instantaneous' : Math.min(32, t.step) + '-step mean') +
                    ' · ' +
                    rows.length +
                    ' points'
                  : 'Awaiting flow'}
            </small>
          </div>
        );
      })}
    </div>
  );
}
function Probe({ flow, opts, point }: { flow: Flow; opts: Options; point: [number, number] }) {
  const { width, height, idx } = flow.slice(opts.axis, opts.fraction);
  const i = idx(
    Math.min(width - 1, Math.floor(point[0] * width)),
    Math.min(height - 1, Math.floor(point[1] * height)),
  );
  const { nx, ny } = flow.d;
  return (
    <div className="probe3">
      <b>
        Cell · {i % nx}, {Math.floor(i / nx) % ny}, {Math.floor(i / (nx * ny))}
      </b>
      {flow.frame.mask[i] ? (
        <p>Solid</p>
      ) : (
        <>
          <div>u / v / w</div>
          {Array.from(flow.frame.field.slice(4 * i, 4 * i + 3), (x) => x.toFixed(4)).join(' / ')}
          <div>
            Cp {flow.sample(i, 'pressure').toFixed(3)} · |u|/U {flow.sample(i, 'speed').toFixed(3)}
          </div>
        </>
      )}
    </div>
  );
}

const controls: [
  keyof Pick<Setup, 'pitch' | 'sweep' | 'span' | 'rise' | 'thickness' | 'speed' | 're'>,
  string,
  number,
  number,
  number,
  string,
][] = [
  ['pitch', 'Angle of attack', -14, 18, 0.5, '°'],
  ['sweep', 'Sweep', 0, 40, 1, '°'],
  ['span', 'Span', 20, 52, 1, ''],
  ['rise', 'Tip rise', 0, 10, 0.5, ''],
  ['thickness', 'Thickness', 12, 28, 1, '%'],
  ['re', 'Reynolds number', 40, 600, 10, ''],
  ['speed', 'Inlet speed', 0.035, 0.095, 0.005, ''],
];

export default function Studio() {
  const [run, setRun] = useState<Run>({ setup: initial, resume: true });
  const c = run.setup,
    d = domain(c);
  const [playing, play] = useState(true);
  const [batch, setBatch] = useState(4);
  const [study, setStudy] = useState(false);
  const [exporting, show] = useState(false);
  const running = playing && !study && !exporting;
  const { flow, error, step } = useVolume(run, running, batch);
  const [opts, set] = useState(defaults);
  const [point, pick] = useState<[number, number] | null>(null);
  const [focus, setFocus] = useState(false);
  const [saved, setSaved] = useState(readCases);
  const [notice, notify] = useState('');
  const [unavailable, fail] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<TunnelScene | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const reading = flow?.frame.reading;
  const mask = flow?.frame.mask;
  const count = useMemo(() => mask?.reduce((a, b) => a + b, 0), [mask]);
  const change = (patch: Partial<Setup>) => {
    notify('');
    setRun({ setup: { ...c, ...patch }, resume: false });
  };
  const edit = (patch: Partial<Options>) => set((prev) => ({ ...prev, ...patch }));
  const load = (setup: Setup, resume = false) => {
    notify('');
    setRun({ setup, resume });
    pick(null);
  };
  useLayoutEffect(() => {
    try {
      scene.current = new TunnelScene(canvas.current!, pick);
    } catch {
      fail(true);
      play(false);
    }
    return () => {
      scene.current?.destroy();
      scene.current = null;
    };
  }, []);
  useLayoutEffect(() => scene.current?.update(c, flow, opts, point), [c, flow, opts, point]);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (exporting || study) return;
      if (e.code === 'Escape') setFocus(false);
      if (e.target instanceof HTMLElement && e.target.matches('select,button,input')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        play((p) => !p);
      }
      if (e.code === 'KeyF') scene.current?.view('Orbit');
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [exporting, study]);
  useEffect(() => {
    if (exporting) dialog.current?.showModal();
    else dialog.current?.close();
  }, [exporting]);
  const save = () => {
    if (c.file) {
      notify('Imported models stay in memory. Export STL to keep a copy.');
      return;
    }
    const next = [c, ...saved.filter((s) => JSON.stringify(s) !== JSON.stringify(c))];
    try {
      localStorage.setItem(storage, JSON.stringify(next));
      setSaved(next);
      notify('Setup saved in this browser.');
    } catch {
      notify('Storage unavailable.');
    }
  };
  const importSTL = async (f: File) => {
    try {
      const mesh = await readSTL(f);
      load({ ...preset('stl'), file: mesh });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open STL.');
    }
  };
  const slider = ([key, label, min, max, increment, unit]: (typeof controls)[number]) => {
    if (key === 'thickness' && c.body !== 'wing') {
      label = 'Diameter';
      min = 8;
      max = 22;
      unit = '';
    }
    return (
      <label className="control-row" key={key}>
        <span className="control-label">
          {label}
          <code>
            {key === 'speed' ? c[key].toFixed(3) : c[key]}
            {unit}
          </code>
        </span>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={increment}
          value={c[key]}
          onChange={(e) => change({ [key]: +e.target.value })}
        />
      </label>
    );
  };
  const name = 'aerolattice-' + c.body + '-' + (reading?.step ?? 0);
  const exportHistory = (rows: Reading[]) => {
    const keys = Object.keys(rows[0]) as (keyof Reading)[];
    const { file: _, ...inputs } = c;
    const metadata = { ...inputs, referenceLength: d.L, referenceArea: d.area };
    saveFile(
      new Blob(
        [
          [
            [...Object.keys(metadata), ...keys].join(','),
            ...rows.map((r) => [...Object.values(metadata), ...keys.map((k) => r[k])].join(',')),
          ].join('\n'),
        ],
        { type: 'text/csv' },
      ),
      name + '.csv',
    );
  };
  const s = scalars[opts.scalar];
  return (
    <div className={'app studio' + (focus ? ' focus' : '')}>
      <header>
        <Brand mode="3D" />
        <div className="transport">
          <button className="primary" onClick={() => play(!playing)} disabled={!!error || unavailable}>
            {playing ? <Pause /> : <Play />}
            {playing ? 'Pause' : 'Run'}
          </button>
          <button title="Advance one step" disabled={!flow || !!error || playing} onClick={step}>
            <StepForward />
          </button>
          <button title="Reset to uniform flow" onClick={() => change({})}>
            <RotateCcw />
          </button>
          <select aria-label="Steps per update" value={batch} onChange={(e) => setBatch(+e.target.value)}>
            {[1, 2, 4, 8, 16].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'step' : 'steps'}/update
              </option>
            ))}
          </select>
        </div>
        <div className="actions">
          <input
            hidden
            ref={file}
            type="file"
            accept=".stl"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importSTL(f);
              e.target.value = '';
            }}
          />
          <button title="Import STL" onClick={() => file.current?.click()}>
            <Import />
            <span>Import STL</span>
          </button>
          <button title="Save setup" onClick={save}>
            <Save />
            <span>Save</span>
          </button>
          <button title="Export" onClick={() => show(true)}>
            <Download />
            <span>Export</span>
          </button>
        </div>
      </header>
      <div className="work">
        <aside>
          <section>
            <div className="row">
              <h4>Wind tunnel</h4>
              {c.body === 'wing' && (
                <button className="tipsButton" title="Wingtip study" onClick={() => setStudy(true)}>
                  Wingtip study
                </button>
              )}
            </div>
            <select
              className="models"
              aria-label="Model"
              value={c.body}
              onChange={(e) => {
                const id = e.target.value as Body;
                load(preset(id), id === 'wing');
              }}
            >
              {(Object.keys(presets) as Body[])
                .filter((b) => b !== 'stl' || c.file)
                .map((b) => (
                  <option value={b} key={b}>
                    {b === 'stl' ? c.file?.name : presets[b]}
                  </option>
                ))}
            </select>
            {saved.length > 0 && (
              <select aria-label="Saved setups" value="" onChange={(e) => load(saved[+e.target.value])}>
                <option disabled value="">
                  Saved setups ({saved.length})
                </option>
                {saved.map((v, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {presets[v.body]} · {v.pitch}° · Re {v.re}
                  </option>
                ))}
              </select>
            )}
            <div className="segmented">
              {(Object.keys(grids) as Setup['grid'][]).map((grid) => (
                <button
                  className={c.grid === grid ? 'active' : ''}
                  key={grid}
                  onClick={() => change({ grid })}
                >
                  {grid}
                </button>
              ))}
            </div>
            <small>
              {grids[c.grid].join(' × ')} · {d.n.toLocaleString()} cells
            </small>
          </section>
          {c.body !== 'empty' && (
            <section>
              <div className="row">
                <h3>
                  <Box />
                  Geometry
                </h3>
                <button
                  title="Restore model defaults"
                  onClick={() =>
                    load(c.file ? { ...preset('stl'), file: c.file } : preset(c.body), c.body === 'wing')
                  }
                >
                  <RotateCcw />
                </button>
              </div>
              {controls
                .slice(0, 5)
                .filter(
                  ([key]) =>
                    c.body === 'wing' ||
                    (key === 'pitch' && c.body !== 'sphere') ||
                    (key === 'thickness' && c.body !== 'stl'),
                )
                .map(slider)}
              {c.file && (
                <p>
                  Centered and fitted to the tunnel. X is downstream, Y is up. Check the solid cells in
                  voxel view.
                </p>
              )}
            </section>
          )}
          <section>
            <h3>
              <Wind />
              Flow conditions
            </h3>
            {controls.slice(5).map(slider)}
            <div className="readout">
              <div className="row">
                Reference length<code>{d.L} cells</code>
              </div>
              <div className="row">
                Viscosity ν<code>{((c.speed * d.L) / c.re).toFixed(5)}</code>
              </div>
              <div className="row">
                Solid cells<code>{count?.toLocaleString() ?? '—'}</code>
              </div>
            </div>
            <p>Periodic sides, top and bottom. Force reference area is {d.area.toFixed(1)} cells².</p>
          </section>
          <section>
            <h3>
              <Layers />
              Display
            </h3>
            <label className="control-row">
              <span className="control-label">
                Streamlines<code>{opts.density * (2 * opts.density + 1)} seeds</code>
              </span>
              <input
                type="range"
                aria-label="Streamline density"
                min={3}
                max={13}
                step={2}
                value={opts.density}
                onChange={(e) => edit({ density: +e.target.value })}
              />
            </label>
            <p>
              Select Pressure Cp to color the smooth surface. Use Voxels to inspect the actual solid
              boundary.
            </p>
          </section>
        </aside>
        <main>
          <div className="toolbar3">
            <select
              aria-label="Flow quantity"
              value={opts.scalar}
              onChange={(e) => edit({ scalar: e.target.value as Scalar })}
            >
              {Object.entries(scalars).map(([key, r]) => (
                <option key={key} value={key}>
                  {r.label}
                </option>
              ))}
            </select>
            <div className="group">
              {(
                [
                  ['lines', 'Streamlines', Wind],
                  ['slice', 'Slice', ScanLine],
                  ['body', 'Body', Box],
                  ['voxels', 'Voxels', Boxes],
                  ['grid', 'Grid', Grid3X3],
                ] as const
              ).map(([key, title, Icon]) => (
                <button
                  key={key}
                  title={title}
                  aria-pressed={opts[key]}
                  onClick={() => edit({ [key]: !opts[key], ...(key === 'voxels' ? { body: true } : {}) })}
                >
                  <Icon />
                  <span>{title}</span>
                </button>
              ))}
            </div>
            <button title="Focus view" onClick={() => setFocus(!focus)}>
              {focus ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
          {opts.slice && (
            <div className="slice3">
              <Layers />
              {['X', 'Y', 'Z'].map((axis, i) => (
                <button
                  key={axis}
                  aria-pressed={opts.axis === i}
                  onClick={() => {
                    edit({ axis: i });
                    pick(null);
                  }}
                >
                  {axis}
                </button>
              ))}
              <input
                type="range"
                aria-label="Slice position"
                value={opts.fraction}
                min="0"
                max="1"
                step=".005"
                onChange={(e) => edit({ fraction: +e.target.value })}
              />
              <code>{Math.round(opts.fraction * (grids[c.grid][opts.axis] - 1))}</code>
              <small>Click the plane to probe</small>
            </div>
          )}
          {notice && (
            <div className="row notice3">
              {notice}
              <button onClick={() => notify('')}>
                <X />
              </button>
            </div>
          )}
          {error && <div role="alert">{error}</div>}
          <div className="stage3">
            <canvas ref={canvas} aria-label="3D simulation. Drag to orbit, scroll to zoom." />
            {unavailable ? (
              <div className="start3">
                WebGL 2 unavailable. <a href="#2d">Open the 2D solver</a>
              </div>
            ) : (
              !flow &&
              !error && (
                <div className="start3">{run.resume ? 'Loading wing flow…' : 'Initializing lattice…'}</div>
              )
            )}
            <div className="camera3">
              {views.map((v) => (
                <button key={v} title={v + ' view'} onClick={() => scene.current?.view(v)}>
                  {v === 'Orbit' && <Focus />}
                  {v}
                </button>
              ))}
            </div>
            <div className="wind3">
              <MoveRight /> Flow along +X
            </div>
            <svg className="axes3" viewBox="-42 -42 84 84" aria-label="Tunnel axes">
              {['X', 'Y', 'Z'].map((v, i) => (
                <g key={v} color={['#ff9976', '#57dfca', '#7bb2ff'][i]}>
                  <line stroke="currentColor" strokeWidth={1.6} />
                  <text textAnchor="middle" dominantBaseline="central" fill="currentColor">
                    {v}
                  </text>
                </g>
              ))}
            </svg>
            {point && opts.slice && flow && <Probe flow={flow} opts={opts} point={point} />}
            <div className="legend3">
              <span>
                {s.label}
                {opts.scalar === 'pressure' && opts.body && !opts.voxels && c.body !== 'empty'
                  ? ' · Near-surface estimate'
                  : ''}
              </span>
              <div
                style={{ background: 'linear-gradient(90deg,' + palette(opts.scalar).join(',') + ')' }}
              />
              <div className="row">
                {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                  <span key={v}>{+(s.min + v * (s.max - s.min)).toFixed(3)}</span>
                ))}
              </div>
            </div>
            <div className="help3">Drag to orbit · Scroll to zoom · F to fit</div>
          </div>
          {!focus && <History flow={flow} />}
        </main>
      </div>
      <footer>
        <span className={running && !error && flow ? 'live' : ''}>
          <i />
          {error ? 'Stopped' : !flow ? 'Loading' : running ? 'Running' : 'Paused'}
        </span>
        <span>Step {reading?.step.toLocaleString() ?? '—'}</span>
        {flow?.frame.warm && <span>Warm start</span>}
        {reading && (reading.step * c.speed) / d.L < 3 && <span>Startup</span>}
        <span>t* {reading ? ((reading.step * c.speed) / d.L).toFixed(2) : '—'}</span>
        <span className="spacer" />
        <span>{flow && running && !error ? ((flow.frame.rate * d.n) / 1e6).toFixed(1) : '—'} MLUPS</span>
        <span>WASM · D3Q19 TRT</span>
      </footer>
      {study && (
        <WingStudy
          setup={c}
          save={saveFile}
          close={(chosen) => {
            setStudy(false);
            if (chosen) load(chosen);
          }}
        />
      )}
      <dialog ref={dialog} onCancel={() => show(false)}>
        <article>
          <div className="row">
            <h2>Export 3D case</h2>
            <button title="Close" onClick={() => show(false)}>
              <X />
            </button>
          </div>
          <p>
            {presets[c.body]} · Re {c.re} · {grids[c.grid].join(' × ')}
          </p>
          <button
            className="wide"
            disabled={!flow}
            onClick={() => flow && saveFile(volumeVTK(flow), name + '.vtk')}
          >
            <Boxes />
            Full field · VTK
          </button>
          <button
            className="wide"
            disabled={c.body === 'empty'}
            onClick={() => saveFile(exportShape(c), name + '.stl')}
          >
            <Box />
            Surface · STL
          </button>
          <button
            className="wide"
            disabled={!flow}
            onClick={() => flow && exportHistory(flow.frame.history)}
          >
            <Download />
            Force history · CSV
          </button>
          <button
            className="wide"
            disabled={!flow || unavailable}
            onClick={() =>
              flow && snapshot(canvas.current!, flow, opts, (blob) => saveFile(blob, name + '.png'))
            }
          >
            <Camera />
            Viewport · PNG
          </button>
          <p>
            CSV includes raw force coefficients and means over up to 32 steps. VTK uses lattice units. STL
            uses standard-grid units. Imported parts are rescaled.
          </p>
        </article>
      </dialog>
    </div>
  );
}
