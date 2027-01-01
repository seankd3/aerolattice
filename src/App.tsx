import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Crosshair,
  Download,
  Eraser,
  FolderOpen,
  Grid3X3,
  Maximize2,
  Minimize2,
  Paintbrush,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  StepForward,
  Undo2,
  Wind,
  X,
  ChartNoAxesColumn,
  Activity,
  Waypoints,
  MoveRight,
  Waves,
} from 'lucide-react';
import { PRESET_CASES } from './cfd/presets.ts';
import {
  cases,
  compatible,
  download,
  fieldCsv,
  telemetryCsv,
  type Design,
  type Run,
} from './cfd/experiment.ts';
import { rasterizeGeometries } from './cfd/geometry.ts';
import type { FieldMode, ColormapName, SolverConfig } from './cfd/types.ts';
import { ParametricCadPanel } from './components/ParametricCadPanel.tsx';
import { OptimizerPanel } from './components/OptimizerPanel.tsx';
import { TelemetryCharts } from './components/TelemetryCharts.tsx';
import { Tunnel, type Tool } from './components/Tunnel.tsx';
import { useFlow } from './useFlow.ts';

const fields = {
  vorticity: 'Vorticity',
  velocity: 'Velocity',
  pressure: 'Pressure',
  schlieren: 'Schlieren',
  turbulence: 'Eddy viscosity',
};
const palettes = {
  coolwarm: 'Coolwarm',
  turbo: 'Turbo',
  viridis: 'Viridis',
  inferno: 'Inferno',
  blueprint: 'Blueprint',
};
const tools = [
  ['probe', 'Point probe', Crosshair],
  ['rake', 'Move velocity slice', ChartNoAxesColumn],
  ['paint', 'Paint obstacle', Paintbrush],
  ['erase', 'Erase paint', Eraser],
] as const;
const storageKey = 'aerolattice.cases.v1';
function readLibrary(): Design[] {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? '[]').map((d: Design) => ({
      ...d,
      paint: d.paint ? new Uint8Array(d.paint) : undefined,
    }));
  } catch {
    return [];
  }
}
function Preview({ d }: { d: Design }) {
  const { nx, ny } = d.config;
  const path = useMemo(() => {
    const m = rasterizeGeometries(d.geometries, nx, ny, d.paint);
    let p = '';
    for (let i = 0; i < m.length; i++) {
      if (!m[i]) continue;
      const start = i;
      while (m[i + 1] && (i + 1) % nx) i++;
      p +=
        'M' +
        (start % nx) +
        ' ' +
        (ny - 1 - Math.floor(i / nx)) +
        'h' +
        (i - start + 1) +
        'v1H' +
        (start % nx) +
        'Z';
    }
    return p;
  }, [d, nx, ny]);
  return (
    <svg viewBox={`0 0 ${nx} ${ny}`} aria-hidden="true">
      {[1, 2, 3, 4, 5, 6, 7].map((i) => (
        <path
          key={i}
          d={`M0 ${(i * ny) / 8}H${nx}`}
          stroke="currentColor"
          strokeDasharray="5 5"
          opacity=".33"
        />
      ))}
      {path ? (
        <path d={path} fill="currentColor" />
      ) : (
        <rect width={nx} height={ny} strokeWidth="6" stroke="currentColor" fill="none" />
      )}
    </svg>
  );
}
type Modal = 'save' | 'library' | 'export' | 'compare';
export function App() {
  const [run, setRun] = useState<Run>({ design: cases[0], warm: true, cpu: false });
  const { design: d, reference } = run,
    { config: c } = d;
  const [back, setBack] = useState<Design[]>([]),
    [forward, setForward] = useState<Design[]>([]);
  const [running, play] = useState(true);
  const [batch, setBatch] = useState(6);
  const { result, error, step } = useFlow(run, running, batch);
  const [field, setField] = useState<FieldMode>('vorticity');
  const [palette, setPalette] = useState<ColormapName>('coolwarm');
  const [layers, setLayers] = useState({
    streamlines: true,
    showParticles: true,
    showVectors: false,
    showGrid: false,
  });
  const [tool, setTool] = useState<Tool>('probe');
  const [radius, setRadius] = useState(3);
  const [rake, setRake] = useState(0.7);
  const [study, setStudy] = useState(false);
  const [focus, setFocus] = useState(false);
  const [modal, setModal] = useState<Modal>();
  const [saved, setSaved] = useState(readLibrary);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [version, setVersion] = useState(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = result?.frames.at(-1);
  const time = frame?.telemetry;
  const brush = tool === 'paint' || tool === 'erase';
  const drag = useRef<Design | null>(null);
  const update = (design: Design) => {
    setRun({ ...run, design, warm: false });
    setVersion((v) => v + 1);
  };
  const change = (design: Design) => {
    if (!drag.current || drag.current === d) setBack((prev) => [...prev.slice(-39), d]);
    setForward([]);
    update(design);
  };
  const tune = (cfg: Partial<SolverConfig>) => change({ ...d, config: { ...c, ...cfg } });
  const load = (design: Design) => {
    const p = PRESET_CASES.find((item) => item.id === design.id)!;
    setField(p.defaultField);
    setPalette(p.defaultColormap);
    setBack([]);
    setForward([]);
    setRake(0.7);
    setTool('probe');
    setStudy(false);
    setRun({ design, warm: design === cases[0], cpu: run.cpu });
    setVersion((v) => v + 1);
    setModal(undefined);
  };
  const reset = () => setRun({ ...run, warm: false });
  useEffect(() => {
    if (modal) {
      dialog.current?.showModal();
      setMessage('');
    } else dialog.current?.close();
  }, [modal]);
  useEffect(() => {
    const finishDrag = () => {
      drag.current = null;
    };
    window.addEventListener('pointerup', finishDrag);
    const listener = (e: KeyboardEvent) => {
      if (modal || (e.target instanceof HTMLElement && e.target.matches('input,button,select,textarea')))
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        play((s) => !s);
      }
      if (e.key === 'Escape') setFocus(false);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
      window.removeEventListener('pointerup', finishDrag);
    };
  }, [modal]);
  const save = () => {
    if (!name.trim()) return;
    const next = [{ ...d, name: name.trim() }, ...saved];
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(next, (_, v) => (v instanceof Uint8Array ? Array.from(v) : v)),
      );
      setSaved(next);
      setModal('library');
    } catch {
      setMessage('Cannot save in this browser. Check local storage.');
    }
  };
  const configRows = [
    ['reynolds', 'Reynolds number', 20, 6000, 10, c.reynolds.toString()],
    [
      'uInlet',
      c.boundaryMode === 'lid-cavity' ? 'Lid speed' : 'Inlet speed',
      0.03,
      0.11,
      0.005,
      c.uInlet.toFixed(3),
    ],
    ['smagorinskyC', 'Smagorinsky Cₛ', 0, 0.22, 0.01, c.smagorinskyC ? c.smagorinskyC.toFixed(2) : 'Off'],
  ] as const;
  const title =
    c.boundaryMode === 'wind-tunnel'
      ? 'Wind tunnel'
      : c.boundaryMode === 'channel'
        ? 'Channel'
        : 'Lid cavity';
  const showLibrary = (list: Design[], label: string) => (
    <>
      {!!list.length && <h4>{label}</h4>}
      <div className="library">
        {list.map((item, i) => (
          <button
            key={i}
            disabled={modal === 'compare' && !compatible(d, item)}
            onClick={() => {
              if (modal === 'compare') {
                setRun({ ...run, reference: item, warm: false });
                setModal(undefined);
              } else load(item);
            }}
          >
            <Preview d={item} />
            <div>
              {item.name}
              <small>
                {item.config.nx} × {item.config.ny} · Re {item.config.reynolds}
              </small>
            </div>
            <ChevronRight />
          </button>
        ))}
      </div>
    </>
  );
  const primaryFile = 'aerolattice-' + d.id + '-' + time?.step;
  return (
    <div className={'app' + (focus ? ' focus' : '')}>
      <header>
        <div className="brand">
          <svg viewBox="0 0 40 32" aria-hidden="true">
            <path d="M1 27 17 4H25L9 27Zm12 0L27 7 30 14 21 27Zm12 0 7-10 5 10Z" fill="currentColor" />
          </svg>
          AeroLattice
        </div>
        <div className="transport">
          <button className="primary" title="Space to play or pause" onClick={() => play(!running)}>
            {running ? <Pause /> : <Play />}
            {running ? 'Pause' : 'Run'}
          </button>
          <button
            title="Advance 10 steps"
            disabled={!frame}
            onClick={() => {
              play(false);
              step();
            }}
          >
            <StepForward />
          </button>
          <button title="Reset to initial flow" onClick={reset}>
            <RotateCcw />
          </button>
          <select aria-label="Steps per frame" value={batch} onChange={(e) => setBatch(+e.target.value)}>
            {[1, 2, 4, 6, 8, 12, 16].map((n) => (
              <option value={n} key={n}>
                {n} steps/frame
              </option>
            ))}
          </select>
        </div>
        <div className="actions">
          <button
            className={reference ? 'active' : ''}
            title="Compare designs"
            onClick={() => setModal('compare')}
          >
            <Columns2 />
            <span>Compare</span>
          </button>
          <button
            onClick={() => {
              setName(d.name);
              setModal('save');
            }}
            title="Save case"
          >
            <Bookmark />
            <span>Save</span>
          </button>
          <button disabled={!frame} onClick={() => setModal('export')} title="Export">
            <Download />
            <span>Export</span>
          </button>
        </div>
      </header>
      <div className="work">
        <aside>
          <div className="case">
            <div className="row">
              <h4>Simulation</h4>
              <button title="Open case library" onClick={() => setModal('library')}>
                <FolderOpen />
                Library
              </button>
            </div>
            <button className="case-select" onClick={() => setModal('library')}>
              {d.name}
              <ChevronDown />
            </button>
            <small>
              {title} · {c.nx} × {c.ny}
              {!!back.length ? ' · Edited' : ''}
            </small>
          </div>
          <div className="tabs">
            <button className={!study ? 'active' : ''} onClick={() => setStudy(false)}>
              <SlidersHorizontal />
              Setup
            </button>
            <button className={study ? 'active' : ''} onClick={() => setStudy(true)}>
              <Activity />
              Studies
            </button>
          </div>
          <div
            hidden={study}
            onPointerDown={(e) => {
              if (e.target instanceof HTMLInputElement && e.target.type === 'range') drag.current = d;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          >
            <section>
              <div className="row">
                <h3>
                  <Waypoints />
                  Geometry
                </h3>
                <div className="group">
                  <button
                    title="Undo"
                    disabled={!back.length}
                    onClick={() => {
                      setForward([...forward, d]);
                      update(back.at(-1)!);
                      setBack(back.slice(0, -1));
                    }}
                  >
                    <Undo2 />
                  </button>
                  <button
                    title="Redo"
                    disabled={!forward.length}
                    onClick={() => {
                      setBack([...back, d]);
                      update(forward.at(-1)!);
                      setForward(forward.slice(0, -1));
                    }}
                  >
                    <Redo2 />
                  </button>
                </div>
              </div>
              <ParametricCadPanel
                geometries={d.geometries}
                onChange={(geometries) => change({ ...d, geometries })}
              />
              {d.geometries[0]?.kind === 'cylinder' &&
                (['cx', 'cy'] as const).map((key) => {
                  const g = d.geometries[0];
                  if (g.kind !== 'cylinder') return null;
                  return (
                    <label key={key} className="control-row">
                      <span className="control-label">
                        Center {key === 'cx' ? 'X' : 'Y'}
                        <code>{(g[key] * 100).toFixed(1)}%</code>
                      </span>
                      <input
                        type="range"
                        min=".18"
                        max=".82"
                        step=".005"
                        value={g[key]}
                        onChange={(e) => change({ ...d, geometries: [{ ...g, [key]: +e.target.value }] })}
                      />
                    </label>
                  );
                })}
              {d.paint?.some(Boolean) && (
                <button className="wide" onClick={() => change({ ...d, paint: undefined })}>
                  Clear painted obstacles
                </button>
              )}
            </section>
            <section>
              <div className="row">
                <h3>
                  <Wind />
                  Flow conditions
                </h3>
                {c.boundaryMode !== 'lid-cavity' && (
                  <button title="Reverse flow" onClick={() => tune({ reverseFlow: !c.reverseFlow })}>
                    <ArrowLeftRight />
                    {c.reverseFlow ? 'Reverse' : 'Forward'}
                  </button>
                )}
              </div>
              {configRows.map(([key, label, min, max, increment, text]) => (
                <label className="control-row" key={key}>
                  <span className="control-label">
                    {label}
                    <code>{text}</code>
                  </span>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={increment}
                    value={c[key]}
                    onChange={(e) => tune({ [key]: +e.target.value })}
                  />
                </label>
              ))}
              {c.boundaryMode === 'wind-tunnel' && (
                <label className="row damping">
                  Inlet damping
                  <input
                    type="checkbox"
                    checked={!!c.dampInlet}
                    onChange={(e) => tune({ dampInlet: e.target.checked })}
                  />
                </label>
              )}
              <div className="readout">
                <div className="row">
                  Reference length <code>{c.charLength} cells</code>
                </div>
                <div className="row">
                  {c.boundaryMode === 'lid-cavity' ? 'Lid' : 'Inlet'} Mach{' '}
                  <code>{(c.uInlet * Math.sqrt(3)).toFixed(3)}</code>
                </div>
                <div className="row">
                  Viscosity ν{' '}
                  <code>{Math.max(0.002 / 3, (c.uInlet * c.charLength) / c.reynolds).toPrecision(4)}</code>
                </div>
                {(c.uInlet * c.charLength) / c.reynolds < 0.002 / 3 && (
                  <p role="alert">
                    Viscosity floor active. Effective Re {Math.round(1500 * c.uInlet * c.charLength)}.
                  </p>
                )}
              </div>
            </section>
            <section>
              <label className="row">
                Compute
                <select
                  value={run.cpu ? 'cpu' : 'auto'}
                  onChange={(e) => setRun({ ...run, cpu: e.target.value === 'cpu' })}
                >
                  <option value="auto">Auto</option>
                  <option value="cpu">CPU</option>
                </select>
              </label>
            </section>
          </div>
          <div hidden={!study}>
            <OptimizerPanel
              key={version}
              design={d}
              apply={(design) => {
                if (design.id === d.id) change(design);
                else load(design);
                setStudy(false);
              }}
            />
          </div>
        </aside>
        <main>
          <div className="fieldbar">
            <div className="group">
              <select
                aria-label="Field"
                value={field}
                onChange={(e) => setField(e.target.value as FieldMode)}
              >
                {Object.entries(fields).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Palette"
                value={palette}
                onChange={(e) => setPalette(e.target.value as ColormapName)}
              >
                {Object.entries(palettes).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="group">
              {(
                [
                  ['streamlines', 'Streamlines', Waves],
                  ['showParticles', 'Particles', Wind],
                  ['showVectors', 'Vectors', MoveRight],
                  ['showGrid', 'Grid', Grid3X3],
                ] as const
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  title={label}
                  aria-pressed={layers[key]}
                  onClick={() => setLayers({ ...layers, [key]: !layers[key] })}
                >
                  <Icon />
                  {key !== 'showGrid' && <span>{label}</span>}
                </button>
              ))}
            </div>
            <div className="group">
              {tools.map(([id, name, Icon]) => (
                <button key={id} title={name} aria-pressed={tool === id} onClick={() => setTool(id)}>
                  <Icon />
                </button>
              ))}
            </div>
            <button
              title={focus ? 'Exit focus' : 'Focus view'}
              onClick={(e) => {
                e.currentTarget.blur();
                setFocus(!focus);
              }}
            >
              {focus ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
          {brush && (
            <div className="row brush">
              <span>
                {tool === 'paint' ? 'Paint solids' : 'Erase paint'} · {radius} cell radius
              </span>
              <input
                aria-label="Brush radius"
                type="range"
                min="1"
                max="12"
                value={radius}
                onChange={(e) => setRadius(+e.target.value)}
              />
            </div>
          )}
          {reference && (
            <div className="row pair">
              <span>A · {reference.name}</span>
              <span>B · {d.name}</span>
              <button title="End comparison" onClick={() => setRun({ ...run, reference: undefined })}>
                <X />
              </button>
            </div>
          )}
          {(error || result?.warning) && <div role="alert">{error || result?.warning}</div>}
          {frame && result ? (
            <>
              <Tunnel
                frames={result.frames}
                canvasRef={canvas}
                design={d}
                tool={tool}
                change={change}
                radius={radius}
                opts={{ field, colormap: palette, ...layers, crossSectionX: tool === 'rake' ? rake : null }}
                setRake={setRake}
              />
              {!focus && <TelemetryCharts frames={result.frames} series={result.series} rake={rake} />}
            </>
          ) : (
            <div className="loading">{error ? 'Simulation stopped' : 'Preparing flow field…'}</div>
          )}
        </main>
      </div>
      <footer>
        <span className={running && !error ? 'live' : ''}>
          <i />
          {error ? 'Stopped' : !result ? 'Initializing' : running ? 'Running' : 'Paused'}
        </span>
        <span>Step {time?.step.toLocaleString() ?? '—'}</span>
        <span>t* {time?.time.toFixed(2) ?? '—'}</span>
        {run.warm && time && time.step >= 9041 && (
          <span title="Resumed from a CPU solution at step 9040">Warm start</span>
        )}
        {time && time.time < 3 && (
          <span title="Startup forces can include large pressure transients">Startup · t* &lt; 3</span>
        )}
        <span className="spacer" />
        <span>{result?.backend ?? 'Connecting'}</span>
        <span>{running ? (result?.rate ?? 0) : 0} steps/s</span>
        <span>D2Q9 · TRT {c.smagorinskyC > 0 ? '+ LES' : ''}</span>
      </footer>
      <dialog
        ref={dialog}
        onCancel={() => setModal(undefined)}
        onClick={(e) => {
          if (e.target === dialog.current) setModal(undefined);
        }}
      >
        <article>
          <div className="row">
            <h2>
              {modal === 'save'
                ? 'Save case'
                : modal === 'library'
                  ? 'Case library'
                  : modal === 'compare'
                    ? 'Choose reference A'
                    : 'Export results'}
            </h2>
            <button title="Close" onClick={() => setModal(undefined)}>
              <X />
            </button>
          </div>
          {modal === 'save' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <p>
                Save the geometry, paint and flow settings on this device. Reopening starts a fresh run.
              </p>
              <input
                type="text"
                aria-label="Case name"
                maxLength={56}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button disabled={!name.trim()} className="primary wide">
                <Check />
                Save locally
              </button>
              <p>{message}</p>
            </form>
          )}
          {(modal === 'library' || modal === 'compare') && (
            <>
              {modal === 'compare' && (
                <>
                  <p>
                    Both cases restart together with B’s grid, flow and reference length. Drag the divider
                    to inspect the fields. Edit B to test a change.
                  </p>
                  <button
                    className="primary wide"
                    onClick={() => {
                      setRun({ ...run, warm: false, reference: d });
                      setModal(undefined);
                    }}
                  >
                    Use current shape as reference
                  </button>
                </>
              )}
              {showLibrary(saved, 'Saved on this device')}
              {showLibrary(cases.slice(0, 3), 'Benchmarks & airfoils')}
              {showLibrary(cases.slice(3), 'Design pairs')}
            </>
          )}
          {modal === 'export' && result && frame && (
            <>
              <p>
                {d.name} · Step {time?.step} · Lattice units
              </p>
              <button
                className="wide"
                onClick={() => {
                  const a = document.createElement('a');
                  a.href = canvas.current!.toDataURL();
                  a.download = primaryFile + '.png';
                  a.click();
                }}
              >
                Flow image · PNG
              </button>
              <button
                className="wide"
                onClick={() => download(primaryFile + '-history.csv', telemetryCsv(result.series))}
              >
                History · {result.series[0].length} samples per case · CSV
              </button>
              {result.frames.map((v, i) => (
                <button
                  className="wide"
                  key={i}
                  onClick={() => download(primaryFile + '-field-' + i + '.csv', fieldCsv(v))}
                >
                  Full field {reference ? (i ? 'B' : 'A') : ''} · CSV
                </button>
              ))}
            </>
          )}
        </article>
      </dialog>
    </div>
  );
}
