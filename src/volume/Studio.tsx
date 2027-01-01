import { caseData, parseCase, controls, bounds } from './case.ts';
import { kernelId } from './compile.ts';
import { unpack } from './restart.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  ChartNoAxesCombined,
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
import {
  domain,
  grids,
  wingDefaults as profile,
  initial,
  preset,
  presets,
  type Setup,
  type Body,
} from './model.ts';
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
import { CompareButton, PairBar, PairProbe, Divider } from './Comparison.tsx';
import {
  compareRun,
  reference,
  section,
  sectionCSV,
  pairedCSV,
  differenceRanges,
  type Run,
} from './compare.ts';
import type { ComparisonView } from './scene.ts';
import { useVolume } from './useVolume.ts';
import { exportShape, readSTL } from './mesh.ts';
import type { Reading } from './solver.ts';

const GridStudy = lazy(() => import('./GridStudy.tsx'));
const wingDefaults: Partial<Setup> = profile;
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
        controls.every(([key]) => Number.isFinite(v[key] ?? wingDefaults[key])),
    );
  } catch {
    return [];
  }
}
function History({ flow, baseline }: { flow?: Flow; baseline?: Flow }) {
  const rows = flow?.frame.history.filter((r) => r.step > 0) ?? [];
  const base = baseline?.frame.history.filter((r) => r.step > 0) ?? [];
  const fmt = (v: number) => (Math.abs(v) < 0.0005 ? '0.000' : v.toFixed(3));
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
        const a = base.map((r) => r[key] * mult);
        const lo = Math.min(...values, ...a),
          hi = Math.max(...values, ...a);
        const av = base[hovered ? rows.indexOf(hovered) : base.length - 1]?.[key];
        const draw = (series: number[]) =>
          series
            .map((v, i) =>
              [(240 * (rows[i].step - first)) / span, 19 - (32 * (v - (hi + lo) * 0.5)) / range].join(','),
            )
            .join(' ');
        const range = Math.max(hi - lo, 0.0001);
        const latest = t?.step ? t[key] * mult : null;

        return (
          <div key={key} style={{ '--line': baseline ? '#53e4d5' : color } as React.CSSProperties}>
            <div className="row">
              <span>
                {label} <em>{symbol}</em>
              </span>
              <strong>
                {baseline && <em>B </em>}
                {latest === null ? '—' : Math.abs(latest) < 0.0005 ? '0.000' : latest.toFixed(3)}
              </strong>
            </div>
            {baseline && (
              <div className="delta3">
                <span>A {av === undefined ? '—' : fmt(av * mult)}</span>{' '}
                <span>Δ {av === undefined || latest === null ? '—' : fmt(latest - av * mult)}</span>
              </div>
            )}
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
                  stroke={baseline ? '#53e4d5' : color}
                  strokeWidth="1.35"
                  vectorEffect="non-scaling-stroke"
                  points={draw(values)}
                />
              )}
              {a.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#ffbe79"
                  strokeDasharray="4 3"
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                  points={draw(a)}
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
function Probe({
  flow,
  opts,
  point,
  baseline,
}: {
  flow: Flow;
  baseline?: Flow;
  opts: Options;
  point: [number, number];
}) {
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
      {baseline ? (
        <PairProbe a={baseline} b={flow} opts={opts} i={i} />
      ) : flow.frame.mask[i] ? (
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

export default function Studio() {
  const [run, setRun] = useState<Run>({ setup: initial, resume: true });
  const c = run.setup,
    d = domain(reference(run));
  const [mode, setMode] = useState<ComparisonView>('wipe');
  const [split, move] = useState(0.5);
  const delta = !!run.baseline && mode === 'delta';
  const [playing, play] = useState(true);
  const [batch, setBatch] = useState(4);
  const [study, setStudy] = useState<false | 'tips' | 'grid'>(
    location.hash === '#evidence' ? 'grid' : false,
  );
  useEffect(() => {
    const open = () => {
      if (location.hash === '#evidence') setStudy('grid');
    };
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);
  const [exporting, show] = useState(false);
  const [packing, setPacking] = useState(false);
  const running = playing && !study && !exporting;
  const { flow, baseline, error, step, checkpoint } = useVolume(run, running, batch);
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
    setRun({ baseline: run.baseline, setup: { ...c, ...patch }, resume: false });
  };
  const edit = (patch: Partial<Options>) => set((prev) => ({ ...prev, ...patch }));
  const load = (setup: Setup, resume = false) => {
    notify('');
    setRun({ setup, baseline: run.baseline, resume: !run.baseline && resume });
    pick(null);
  };
  const toggleCompare = () => {
    if (run.baseline) {
      setRun({ setup: c, resume: false });
    } else {
      setRun(compareRun(c));
      move(0.5);
    }
    setMode('wipe');
    pick(null);
    notify('');
  };
  const switchView = (m: ComparisonView) => {
    setMode(m);
    if (m === 'delta') edit({ slice: true });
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
  const display = useMemo(
    () => (delta ? { ...opts, lines: false, slice: true, surface: 'off' as const } : opts),
    [delta, opts],
  );
  useLayoutEffect(
    () => scene.current?.update(c, flow, display, point, baseline, mode),
    [c, flow, display, point, baseline, mode],
  );
  useLayoutEffect(() => scene.current?.wipe(split), [split]);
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
  const importModel = async (f: File) => {
    try {
      if (/\.aero$/i.test(f.name)) {
        if (f.size > 64000000) throw Error('Checkpoint too large.');
        const restart = await unpack(await f.arrayBuffer(), await kernelId());
        play(false);
        pick(null);
        setMode('wipe');
        setRun({ setup: restart.setup, restart, resume: false });
        notify('Checkpoint loaded. Press Run to continue.');
        return;
      }
      if (/\.json$/i.test(f.name)) {
        if (f.size > 100000) throw Error('Choose a case.json file.');
        const setup = parseCase(JSON.parse(await f.text()));
        if (setup.body === 'stl') throw Error('Import the original STL instead.');
        load(setup);
        return;
      }
      const mesh = await readSTL(f);
      load({ ...preset('stl'), file: mesh });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not open STL.');
    }
  };
  const slider = ([key, title, , , increment, suffix]: (typeof controls)[number]) => {
    let label: string = title,
      unit: string = suffix;
    const [min, max] = bounds(c.body, key);
    if (key === 'thickness' && c.body !== 'wing') {
      label = 'Diameter';
      unit = '';
    }
    const value = c[key] ?? Number(wingDefaults[key]);
    return (
      <label className="control-row" key={key}>
        <span className="control-label">
          {label}
          <code>
            {key === 'speed' ? value.toFixed(3) : value}
            {unit}
          </code>
        </span>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={increment}
          value={value}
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
  const extent = differenceRanges[opts.scalar];
  const scalar = scalars[opts.scalar];
  const plane = useMemo(
    () => (flow && display.slice ? section(flow, opts.axis, opts.fraction, opts.scalar, baseline) : null),
    [display.slice, flow, baseline, opts.axis, opts.fraction, opts.scalar],
  );
  const exportPlane = () => {
    if (flow)
      saveFile(
        new Blob([sectionCSV(flow, opts.axis, opts.fraction, opts.scalar, baseline)], { type: 'text/csv' }),
        name + '-slice.csv',
      );
  };
  const s = delta ? { label: 'Δ ' + scalar.label + ' · B − A', min: -extent, max: extent } : scalar;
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
          <CompareButton active={!!run.baseline} toggle={toggleCompare} />
          <input
            hidden
            ref={file}
            type="file"
            accept=".stl,.json,.aero"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importModel(f);
              e.target.value = '';
            }}
          />
          <button title="Import STL, JSON case or .aero checkpoint" onClick={() => file.current?.click()}>
            <Import />
            <span>Import</span>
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
              <h4>{run.baseline ? 'Editing B' : 'Wind tunnel'}</h4>
              {c.body === 'wing' && !run.baseline && (
                <button className="tipsButton" title="Wingtip study" onClick={() => setStudy('tips')}>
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
            {c.body === 'wing' && (
              <button className="gridLauncher" onClick={() => setStudy('grid')}>
                <ChartNoAxesCombined />
                Grid study
              </button>
            )}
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
              {c.body === 'wing' && (
                <details className="profile3">
                  <summary>Wing profile</summary>
                  {controls.slice(5, 8).map(slider)}
                  <p>Tip chord is relative to the root. Positive washout reduces tip incidence.</p>
                </details>
              )}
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
            {controls.slice(8).map(slider)}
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
            <p>
              {run.baseline
                ? 'A sets the length and area for both. Changes to grid and flow restart both runs.'
                : 'Periodic sides, top and bottom.'}{' '}
              Force reference area is {d.area.toFixed(1)} cells².
            </p>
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
          {run.baseline && (
            <PairBar
              a={run.baseline}
              b={c}
              mode={mode}
              switchView={switchView}
              pin={() => setRun({ setup: c, baseline: c, resume: false })}
              exit={toggleCompare}
            />
          )}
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
            <select
              aria-label="Flow surface"
              disabled={delta}
              value={display.surface}
              onChange={(e) => edit({ surface: e.target.value as Options['surface'] })}
            >
              <option value="off">No surface</option>
              <option value="wake">Wake</option>
              <option value="vortices">Vortices</option>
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
                  disabled={delta && (key === 'lines' || key === 'slice')}
                  aria-pressed={display[key]}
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
          {display.surface !== 'off' && (
            <div className="surface3">
              <span>{opts.surface === 'wake' ? 'Wake · u / U' : 'Vortices · Q*'}</span>
              <input
                aria-label="Surface threshold"
                type="range"
                min={opts.surface === 'wake' ? 0.1 : 0.01}
                max={opts.surface === 'wake' ? 0.99 : 2}
                step=".01"
                value={opts[display.surface]}
                onChange={(e) => edit({ [display.surface]: +e.target.value })}
              />
              <code>{opts[display.surface].toFixed(2)}</code>
              <small>
                {opts.surface === 'wake' ? 'Streamwise speed contour' : 'Rotation-dominated regions'}
              </small>
            </div>
          )}
          {display.slice && (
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
              <small>Click to probe</small>
              <button disabled={!flow} title="Export slice CSV" onClick={exportPlane}>
                <Download />
                CSV
              </button>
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
            {baseline && mode === 'wipe' && <Divider value={split} move={move} />}
            {point && display.slice && flow && (
              <Probe baseline={baseline} flow={flow} opts={opts} point={point} />
            )}
            <div className="legend3">
              <span>
                {s.label}
                {!delta && opts.scalar === 'pressure' && opts.body && !opts.voxels && c.body !== 'empty'
                  ? ' · Near-surface estimate'
                  : ''}
              </span>
              <div
                style={{
                  background:
                    'linear-gradient(90deg,' + palette(delta ? 'swirl' : opts.scalar).join(',') + ')',
                }}
              />
              <div className="row">
                {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                  <span key={v}>{+(s.min + v * (s.max - s.min)).toFixed(3)}</span>
                ))}
              </div>
            </div>
            {plane ? (
              <div className="planeStats">
                <div>
                  {scalar.label} · {plane.count.toLocaleString()} {baseline ? 'shared ' : ''}fluid cells
                </div>
                {baseline ? (
                  <>
                    <span>
                      Mean A {plane.baseline.toFixed(4)} · B {plane.mean.toFixed(4)}
                    </span>
                    <div>Peak |Δ| {plane.peak.toFixed(4)}</div>
                  </>
                ) : (
                  <span>
                    Mean {plane.mean.toFixed(4)} · Peak |value| {plane.peak.toFixed(4)}
                  </span>
                )}
              </div>
            ) : (
              <div className="help3">Drag to orbit · Scroll to zoom · F to fit</div>
            )}
          </div>
          {!focus && <History flow={flow} baseline={baseline} />}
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
      {study === 'grid' && (
        <Suspense fallback={<div className="notice3">Loading study…</div>}>
          <GridStudy
            active={c}
            baseline={run.baseline && reference(run)}
            save={saveFile}
            close={(pair) => {
              setStudy(false);
              if (location.hash === '#evidence')
                history.replaceState(null, '', location.pathname + location.search);
              if (pair) {
                setRun({ setup: pair[1], baseline: pair[0], resume: false });
                pick(null);
                setMode('wipe');
                move(0.5);
                notify('');
                play(true);
              }
            }}
          />
        </Suspense>
      )}
      {study === 'tips' && (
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
          {!c.file && !run.baseline && (
            <button
              className="wide"
              disabled={packing || !reading?.step || !!error}
              onClick={async () => {
                setPacking(true);
                try {
                  const { bytes, step } = await checkpoint();
                  saveFile(
                    new Blob([bytes], { type: 'application/octet-stream' }),
                    'aerolattice-' + c.body + '-' + step + '.aero',
                  );
                } catch (e) {
                  show(false);
                  notify(e instanceof Error ? e.message : 'Checkpoint export failed.');
                } finally {
                  setPacking(false);
                }
              }}
            >
              <Save />
              {packing ? 'Saving…' : 'Resume in CLI · .aero'}
            </button>
          )}
          {!c.file && (
            <button
              className="wide"
              onClick={() =>
                saveFile(
                  new Blob([JSON.stringify(caseData(c), null, 2)], { type: 'application/json' }),
                  name + '.json',
                )
              }
            >
              <Download />
              {run.baseline ? 'B · ' : ''}CLI case · JSON
            </button>
          )}
          <button
            className="wide"
            disabled={!flow}
            onClick={() => flow && saveFile(volumeVTK(flow), name + '.vtk')}
          >
            <Boxes />
            {run.baseline ? 'B · ' : ''}Full field · VTK
          </button>
          <button
            className="wide"
            disabled={c.body === 'empty'}
            onClick={() => saveFile(exportShape(c), name + '.stl')}
          >
            <Box />
            {run.baseline ? 'B · ' : ''}Surface · STL
          </button>
          <button
            className="wide"
            disabled={!flow}
            onClick={() =>
              flow &&
              (baseline
                ? saveFile(
                    new Blob([pairedCSV(baseline, flow)], { type: 'text/csv' }),
                    name + '-paired.csv',
                  )
                : exportHistory(flow.frame.history))
            }
          >
            <Download />
            {run.baseline ? 'A + B · ' : ''}Force history · CSV
          </button>
          <button
            className="wide"
            disabled={!flow || unavailable}
            onClick={() =>
              flow &&
              snapshot(
                canvas.current!,
                flow,
                display,
                (blob) => saveFile(blob, name + '.png'),
                baseline ? { mode, split, baseline } : undefined,
              )
            }
          >
            <Camera />
            Viewport · PNG
          </button>
          {baseline && (
            <button className="wide" onClick={() => saveFile(volumeVTK(baseline), name + '-reference.vtk')}>
              <Boxes />A · Full field · VTK
            </button>
          )}
          <p>
            CSV includes raw force coefficients and means over up to 32 steps. VTK uses lattice units. STL
            uses standard-grid units. Imported parts are rescaled.
          </p>
        </article>
      </dialog>
    </div>
  );
}
