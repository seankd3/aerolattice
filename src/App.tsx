import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Cpu,
  Crosshair,
  Download,
  Eraser,
  Flame,
  Grid,
  Paintbrush,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  StepForward,
  Wind,
} from 'lucide-react';
import { getColormapCssGradient } from './cfd/colormaps.ts';
import { rasterizeGeometries } from './cfd/geometry.ts';
import { createBestSolver, type UnifiedCfdSolver } from './cfd/lbm-webgpu.ts';
import { PRESET_CASES } from './cfd/presets.ts';
import { FlowRenderer } from './cfd/renderer.ts';
import {
  CELL_FLUID,
  CELL_SOLID,
  type ColormapName,
  type FieldMode,
  type GeometrySpec,
  type PresetCase,
  type ProbeReading,
  type SolverConfig,
  type SurfaceCpPoint,
  type TelemetryPoint,
} from './cfd/types.ts';
import { OptimizerPanel } from './components/OptimizerPanel.tsx';
import { ParametricCadPanel } from './components/ParametricCadPanel.tsx';
import { TelemetryCharts } from './components/TelemetryCharts.tsx';

type ToolMode = 'probe' | 'rake' | 'paint' | 'erase';
type RightTab = 'telemetry' | 'optimizer';

export const App: React.FC = () => {
  const initialPreset = PRESET_CASES[4]; // Start on Evolved Slotted CST Wing for instant visual impact!

  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [config, setConfig] = useState<SolverConfig>({ ...initialPreset.config });
  const [geometries, setGeometries] = useState<GeometrySpec[]>(initialPreset.geometries);
  const [field, setField] = useState<FieldMode>(initialPreset.defaultField);
  const [colormap, setColormap] = useState<ColormapName>(initialPreset.defaultColormap);

  const [running, setRunning] = useState(true);
  const [stepsPerFrame, setStepsPerFrame] = useState(6);
  const [showParticles, setShowParticles] = useState(true);
  const [showVectors, setShowVectors] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [tool, setTool] = useState<ToolMode>('probe');
  const [rightTab, setRightTab] = useState<RightTab>('telemetry');

  const [backendName, setBackendName] = useState<'WebGPU Compute' | 'CPU TypedArray'>('CPU TypedArray');
  const [fps, setFps] = useState(0);
  const [mlups, setMlups] = useState(0);
  const [telemetry, setTelemetry] = useState<TelemetryPoint>({
    step: 0,
    time: 0,
    cd: 0,
    cl: 0,
    ld: 0,
    fx: 0,
    fy: 0,
    pressureDrop: 0,
    maxSpeed: 0,
    meanEnstrophy: 0,
    strouhal: 0,
  });
  const [history, setHistory] = useState<TelemetryPoint[]>([]);
  const [surfaceCp, setSurfaceCp] = useState<SurfaceCpPoint[]>([]);
  const [scaleInfo, setScaleInfo] = useState({ minVal: 0, maxVal: 1.85, unit: '|u| / U∞' });

  const [probePos, setProbePos] = useState<{ gx: number; gy: number } | null>(null);
  const [probeReading, setProbeReading] = useState<ProbeReading | null>(null);
  const [crossSectionX, setCrossSectionX] = useState<number | null>(0.68);
  const [crossSectionData, setCrossSectionData] = useState<
    { yNorm: number; ux: number; uy: number; speed: number }[] | null
  >(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const solverRef = useRef<UnifiedCfdSolver | null>(null);
  const rendererRef = useRef<FlowRenderer | null>(null);
  const paintMaskRef = useRef<Uint8Array | null>(null);
  const isPointerDownRef = useRef(false);

  // Refs synced with React state for zero-stale-closure animation loop
  const runningRef = useRef(running);
  runningRef.current = running;
  const stepsPerFrameRef = useRef(stepsPerFrame);
  stepsPerFrameRef.current = stepsPerFrame;
  const fieldRef = useRef(field);
  fieldRef.current = field;
  const colormapRef = useRef(colormap);
  colormapRef.current = colormap;
  const showParticlesRef = useRef(showParticles);
  showParticlesRef.current = showParticles;
  const showVectorsRef = useRef(showVectors);
  showVectorsRef.current = showVectors;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const probePosRef = useRef(probePos);
  probePosRef.current = probePos;
  const crossSectionXRef = useRef(crossSectionX);
  crossSectionXRef.current = crossSectionX;

  const activePreset = PRESET_CASES.find((p) => p.id === selectedPresetId) ?? initialPreset;

  const applyMaskToSolver = useCallback(
    (solver: UnifiedCfdSolver, geoms: GeometrySpec[], resetFlow: boolean) => {
      const mask = rasterizeGeometries(geoms, solver.nx, solver.ny, paintMaskRef.current);
      solver.setCellMask(mask);
      if (resetFlow) {
        solver.resetFields();
        setHistory([]);
        rendererRef.current?.resetParticles(solver.nx, solver.ny, Boolean(solver.config.reverseFlow));
      }
    },
    []
  );

  // Initialize / recreate solver whenever grid dimensions or boundaryMode change
  useEffect(() => {
    let cancelled = false;
    if (!rendererRef.current) {
      rendererRef.current = new FlowRenderer();
    }

    (async () => {
      const prev = solverRef.current;
      const solver = await createBestSolver(config, true);
      if (cancelled) {
        solver.destroy();
        return;
      }
      prev?.destroy();
      solverRef.current = solver;
      paintMaskRef.current = new Uint8Array(solver.nx * solver.ny);
      setBackendName(solver.backendName);
      applyMaskToSolver(solver, geometries, true);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.nx, config.ny, config.boundaryMode, config.reverseFlow]);

  // Update solver live physical parameters (Re, uInlet, Smagorinsky) without full rebuild
  useEffect(() => {
    const s = solverRef.current;
    if (!s) return;
    s.config = { ...config };
  }, [config]);

  // Re-rasterize when parametric CAD sliders move
  useEffect(() => {
    const s = solverRef.current;
    if (!s) return;
    applyMaskToSolver(s, geometries, false);
  }, [geometries, applyMaskToSolver]);

  // Main animation & simulation loop
  useEffect(() => {
    let rafId = 0;
    let alive = true;
    let frameCount = 0;
    let stepAccum = 0;
    let lastPerfTime = performance.now();
    let uiTick = 0;

    const loop = async () => {
      if (!alive) return;
      const solver = solverRef.current;
      const canvas = canvasRef.current;
      const renderer = rendererRef.current;

      if (solver && canvas && renderer) {
        if (runningRef.current) {
          const nSteps = stepsPerFrameRef.current;
          await solver.stepAsync(nSteps);
          stepAccum += nSteps;
          if (showParticlesRef.current) {
            renderer.advectParticles(solver, 3);
          }
        }

        // Maintain crisp aspect ratio on canvas
        const parent = canvas.parentElement;
        if (parent) {
          const maxW = parent.clientWidth - 4;
          const maxH = parent.clientHeight - 4;
          const aspect = solver.nx / solver.ny;
          let targetW = maxW;
          let targetH = Math.round(targetW / aspect);
          if (targetH > maxH) {
            targetH = maxH;
            targetW = Math.round(targetH * aspect);
          }
          if (
            targetW > 100 &&
            targetH > 60 &&
            (Math.abs(canvas.width - targetW) > 2 || Math.abs(canvas.height - targetH) > 2)
          ) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
        }

        const scale = renderer.render(canvas, solver, {
          field: fieldRef.current,
          colormap: colormapRef.current,
          showParticles: showParticlesRef.current,
          showVectors: showVectorsRef.current,
          showGrid: showGridRef.current,
          crossSectionX: crossSectionXRef.current,
          probePos: probePosRef.current,
        });

        frameCount++;
        uiTick++;
        const now = performance.now();
        if (now - lastPerfTime >= 500) {
          const dtSec = (now - lastPerfTime) / 1000;
          setFps(Math.round(frameCount / dtSec));
          const updates = stepAccum * solver.nx * solver.ny;
          setMlups(updates / dtSec / 1e6);
          frameCount = 0;
          stepAccum = 0;
          lastPerfTime = now;
        }

        if (uiTick % 5 === 0) {
          const t = solver.getTelemetry();
          setTelemetry(t);
          setScaleInfo(scale);
          if (runningRef.current) {
            setHistory((prev) => {
              const next = prev.length >= 160 ? prev.slice(prev.length - 159) : prev.slice();
              next.push(t);
              return next;
            });
          }
          if (uiTick % 15 === 0) {
            setSurfaceCp(solver.getSurfaceCp());
            if (crossSectionXRef.current !== null) {
              const gx = Math.round(crossSectionXRef.current * (solver.nx - 1));
              setCrossSectionData(solver.getCrossSection(gx));
            }
          }
          if (probePosRef.current) {
            setProbeReading(solver.probe(probePosRef.current.gx, probePosRef.current.gy));
          }
        }
      }

      if (alive) {
        rafId = requestAnimationFrame(loop);
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
    };
  }, []);

  const loadPreset = (preset: PresetCase) => {
    setSelectedPresetId(preset.id);
    setConfig({ ...preset.config });
    setGeometries(preset.geometries.map((g) => ({ ...g })));
    setField(preset.defaultField);
    setColormap(preset.defaultColormap);
    setHistory([]);
    if (solverRef.current) {
      paintMaskRef.current = new Uint8Array(preset.config.nx * preset.config.ny);
      if (
        solverRef.current.nx === preset.config.nx &&
        solverRef.current.ny === preset.config.ny &&
        solverRef.current.config.boundaryMode === preset.config.boundaryMode &&
        Boolean(solverRef.current.config.reverseFlow) === Boolean(preset.config.reverseFlow)
      ) {
        solverRef.current.config = { ...preset.config };
        applyMaskToSolver(solverRef.current, preset.geometries, true);
      }
    }
  };

  const handleResetFlow = () => {
    const s = solverRef.current;
    if (!s) return;
    s.resetFields();
    setHistory([]);
    rendererRef.current?.resetParticles(s.nx, s.ny, Boolean(s.config.reverseFlow));
  };

  const handleSingleStep = async () => {
    setRunning(false);
    const s = solverRef.current;
    if (!s) return;
    await s.stepAsync(10);
    setTelemetry(s.getTelemetry());
    setSurfaceCp(s.getSurfaceCp());
  };

  const getGridCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const solver = solverRef.current;
    if (!canvas || !solver) return null;
    const rect = canvas.getBoundingClientRect();
    const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const gx = Math.round(u * (solver.nx - 1));
    const gy = Math.round((1 - v) * (solver.ny - 1)); // Flip back to physics y
    return { u, v, gx, gy };
  };

  const applyBrush = (gx: number, gy: number, erase: boolean) => {
    const solver = solverRef.current;
    if (!solver) return;
    if (!paintMaskRef.current || paintMaskRef.current.length !== solver.nx * solver.ny) {
      paintMaskRef.current = new Uint8Array(solver.nx * solver.ny);
    }
    const r = 4;
    const mask = new Uint8Array(solver.cellType);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const x = gx + dx;
        const y = gy + dy;
        if (x <= 2 || x >= solver.nx - 3 || y <= 2 || y >= solver.ny - 3) continue;
        const idx = y * solver.nx + x;
        if (erase) {
          paintMaskRef.current[idx] = CELL_FLUID;
          if (mask[idx] === CELL_SOLID) mask[idx] = CELL_FLUID;
        } else {
          paintMaskRef.current[idx] = CELL_SOLID;
          mask[idx] = CELL_SOLID;
        }
      }
    }
    solver.setCellMask(mask);
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    isPointerDownRef.current = true;
    const coords = getGridCoords(e);
    if (!coords) return;
    if (tool === 'probe') {
      setProbePos({ gx: coords.gx, gy: coords.gy });
      if (solverRef.current) {
        setProbeReading(solverRef.current.probe(coords.gx, coords.gy));
      }
    } else if (tool === 'rake') {
      setCrossSectionX(coords.u);
      if (solverRef.current) {
        setCrossSectionData(solverRef.current.getCrossSection(coords.gx));
      }
    } else if (tool === 'paint' || tool === 'erase') {
      applyBrush(coords.gx, coords.gy, tool === 'erase');
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const coords = getGridCoords(e);
    if (!coords) return;
    if (tool === 'probe') {
      setProbePos({ gx: coords.gx, gy: coords.gy });
      if (solverRef.current) {
        setProbeReading(solverRef.current.probe(coords.gx, coords.gy));
      }
    } else if (isPointerDownRef.current) {
      if (tool === 'rake') {
        setCrossSectionX(coords.u);
        if (solverRef.current) {
          setCrossSectionData(solverRef.current.getCrossSection(coords.gx));
        }
      } else if (tool === 'paint' || tool === 'erase') {
        applyBrush(coords.gx, coords.gy, tool === 'erase');
      }
    }
  };

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `aerolattice-${selectedPresetId}-step${telemetry.step}.png`;
    a.click();
  };

  const exportCsv = () => {
    const header = 'step,time,cd,cl,ld,pressureDrop,meanEnstrophy,strouhal\n';
    const rows = history
      .map(
        (h) =>
          `${h.step},${h.time.toFixed(4)},${h.cd.toFixed(5)},${h.cl.toFixed(5)},${h.ld.toFixed(4)},${h.pressureDrop.toFixed(6)},${h.meanEnstrophy.toFixed(7)},${h.strouhal.toFixed(4)}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aerolattice-${selectedPresetId}-telemetry.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const discoveries = PRESET_CASES.filter(
    (p) => p.category === 'discovery-baseline' || p.category === 'discovery-evolved'
  );
  const classics = PRESET_CASES.filter(
    (p) => p.category === 'benchmark' || p.category === 'aerospace'
  );

  return (
    <div className="app-shell">
      {/* TOP COMMAND BAR */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-logo">AL</div>
          <div>
            <span className="brand-title">AeroLattice</span>
            <span className="brand-sub">D2Q9 TRT + Smagorinsky LES</span>
          </div>
          <span className={`pill ${backendName === 'WebGPU Compute' ? 'gpu' : 'cpu'}`}>
            <Cpu size={12} />
            {backendName}
          </span>
          <span className="pill">
            {fps} FPS · {mlups.toFixed(1)} MLUPS · t={telemetry.step}
          </span>
        </div>

        <div className="toolbar-group">
          <button
            className={`btn ${running ? 'active' : 'primary'}`}
            onClick={() => setRunning((r) => !r)}
            title="Play / Pause Simulation"
          >
            {running ? <Pause size={13} /> : <Play size={13} />}
            {running ? 'Pause' : 'Run'}
          </button>
          <button className="btn" onClick={handleSingleStep} title="Advance 10 LBM steps">
            <StepForward size={13} />
          </button>
          <button className="btn" onClick={handleResetFlow} title="Reset Flow Field">
            <RotateCcw size={13} />
            Reset
          </button>
          <button
            className={`btn ${config.reverseFlow ? 'active' : ''}`}
            onClick={() => setConfig((c) => ({ ...c, reverseFlow: !c.reverseFlow }))}
            title="Toggle Reverse Flow (e.g. Tesla Valve Diodicity)"
          >
            <ArrowLeftRight size={13} />
            {config.reverseFlow ? 'Rev ←' : 'Fwd →'}
          </button>

          <div className="divider-v" />

          <button
            className={`btn ${tool === 'probe' ? 'active' : ''}`}
            onClick={() => setTool('probe')}
            title="Point Flow Probe"
          >
            <Crosshair size={13} /> Probe
          </button>
          <button
            className={`btn ${tool === 'rake' ? 'active' : ''}`}
            onClick={() => setTool('rake')}
            title="Move Cross-Section Wake Rake"
          >
            <Activity size={13} /> Rake
          </button>
          <button
            className={`btn ${tool === 'paint' ? 'active' : ''}`}
            onClick={() => setTool('paint')}
            title="Paint Solid Obstacle"
          >
            <Paintbrush size={13} /> Paint
          </button>
          <button
            className={`btn ${tool === 'erase' ? 'active' : ''}`}
            onClick={() => setTool('erase')}
            title="Erase Solid Obstacle"
          >
            <Eraser size={13} />
          </button>

          <div className="divider-v" />

          <button className="btn" onClick={exportPng} title="Capture PNG Snapshot">
            <Download size={13} /> PNG
          </button>
          <button className="btn" onClick={exportCsv} title="Export Telemetry CSV">
            CSV
          </button>
        </div>
      </header>

      {/* 3-COLUMN WORKSPACE */}
      <div className="workspace">
        {/* LEFT PANEL: PRESETS, PHYSICS, PARAMETRIC CAD */}
        <aside className="panel">
          <div className="section">
            <div className="section-title">
              <span>Creative Engineering Discoveries</span>
              <Sparkles size={12} color="#34d399" />
            </div>
            <div className="preset-list">
              {discoveries.map((p) => (
                <button
                  key={p.id}
                  className={`preset-btn ${selectedPresetId === p.id ? 'selected' : ''}`}
                  onClick={() => loadPreset(p)}
                >
                  <div className="preset-head">
                    <span>{p.name.replace(/^Discovery \d+ · /, '')}</span>
                    {p.badge && (
                      <span className={`badge ${p.category === 'discovery-evolved' ? 'evolved' : 'baseline'}`}>
                        {p.badge}
                      </span>
                    )}
                  </div>
                  <div className="preset-tagline">{p.tagline}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="section">
            <div className="section-title">
              <span>Benchmarks & Aerospace</span>
              <Wind size={12} />
            </div>
            <div className="preset-list">
              {classics.map((p) => (
                <button
                  key={p.id}
                  className={`preset-btn ${selectedPresetId === p.id ? 'selected' : ''}`}
                  onClick={() => loadPreset(p)}
                >
                  <div className="preset-head">
                    <span>{p.name}</span>
                  </div>
                  <div className="preset-tagline">{p.tagline}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="section">
            <div className="section-title">
              <span>Parametric CAD Geometry</span>
              <Sliders size={12} />
            </div>
            <ParametricCadPanel geometries={geometries} onChange={setGeometries} />
          </div>

          <div className="section">
            <div className="section-title">
              <span>Solver & Turbulence (TRT + LES)</span>
              <Flame size={12} />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Reynolds Number (Re)</span>
                <span className="control-val">{Math.round(config.reynolds)}</span>
              </div>
              <input
                type="range"
                min={40}
                max={6000}
                step={20}
                value={config.reynolds}
                onChange={(e) => setConfig((c) => ({ ...c, reynolds: Number(e.target.value) }))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Inlet Speed (U∞)</span>
                <span className="control-val">{config.uInlet.toFixed(3)} (Ma={(config.uInlet * 1.732).toFixed(2)})</span>
              </div>
              <input
                type="range"
                min={0.03}
                max={0.11}
                step={0.005}
                value={config.uInlet}
                onChange={(e) => setConfig((c) => ({ ...c, uInlet: Number(e.target.value) }))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Smagorinsky LES (Cs)</span>
                <span className="control-val">{config.smagorinskyC === 0 ? 'DNS (Off)' : config.smagorinskyC.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.22}
                step={0.02}
                value={config.smagorinskyC}
                onChange={(e) => setConfig((c) => ({ ...c, smagorinskyC: Number(e.target.value) }))}
              />
            </div>

            <div className="control-row">
              <div className="control-label">
                <span>Solver Speed (Steps/Frame)</span>
                <span className="control-val">{stepsPerFrame}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={16}
                step={1}
                value={stepsPerFrame}
                onChange={(e) => setStepsPerFrame(Number(e.target.value))}
              />
            </div>
          </div>
        </aside>

        {/* CENTER VIEWPORT */}
        <main className="viewport-wrap">
          <div className="canvas-frame">
            <canvas
              ref={canvasRef}
              className="cfd-canvas"
              width={840}
              height={390}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => { isPointerDownRef.current = false; }}
              onPointerLeave={() => { isPointerDownRef.current = false; }}
            />

            {/* Floating Field / Overlay Controls */}
            <div className="hud-top">
              <div className="hud-bar">
                <select
                  className="select-dark"
                  value={field}
                  onChange={(e) => setField(e.target.value as FieldMode)}
                >
                  <option value="velocity">Velocity |u|</option>
                  <option value="vorticity">Vorticity ω</option>
                  <option value="pressure">Pressure Cp</option>
                  <option value="schlieren">Schlieren |∇ρ|</option>
                  <option value="turbulence">Eddy Viscosity ν_t</option>
                </select>
                <select
                  className="select-dark"
                  value={colormap}
                  onChange={(e) => setColormap(e.target.value as ColormapName)}
                >
                  <option value="turbo">Turbo</option>
                  <option value="coolwarm">Coolwarm</option>
                  <option value="viridis">Viridis</option>
                  <option value="inferno">Inferno</option>
                  <option value="blueprint">Blueprint</option>
                </select>
                <button
                  className={`btn sm ${showParticles ? 'active' : ''}`}
                  onClick={() => setShowParticles((v) => !v)}
                >
                  Smoke
                </button>
                <button
                  className={`btn sm ${showVectors ? 'active' : ''}`}
                  onClick={() => setShowVectors((v) => !v)}
                >
                  Vectors
                </button>
                <button
                  className={`btn sm ${showGrid ? 'active' : ''}`}
                  onClick={() => setShowGrid((v) => !v)}
                  title="Toggle Reference Grid"
                >
                  <Grid size={12} />
                </button>
              </div>
            </div>

            {/* Scientific Colorbar */}
            <div className="hud-bottom-left">
              <div className="colorbar-ticks">
                <span>{scaleInfo.unit}</span>
                <span>{config.nx}×{config.ny} LBM</span>
              </div>
              <div
                className="colorbar"
                style={{ background: getColormapCssGradient(colormap) }}
              />
              <div className="colorbar-ticks">
                <span>{scaleInfo.minVal.toFixed(2)}</span>
                <span>{((scaleInfo.minVal + scaleInfo.maxVal) * 0.5).toFixed(2)}</span>
                <span>{scaleInfo.maxVal.toFixed(2)}</span>
              </div>
            </div>

            {/* Point Probe HUD */}
            {probeReading && (
              <div className="hud-probe">
                <div style={{ color: '#38bdf8', fontWeight: 600 }}>
                  PROBE ({probeReading.gx}, {probeReading.gy})
                </div>
                <div className="probe-grid">
                  <span>|u|/U∞: {(probeReading.speed / Math.max(1e-5, config.uInlet)).toFixed(2)}</span>
                  <span>Cp: {probeReading.cp.toFixed(2)}</span>
                  <span>ω: {probeReading.vorticity.toFixed(4)}</span>
                  <span>ν_t: {probeReading.nuT.toFixed(4)}</span>
                </div>
              </div>
            )}
          </div>
        </main>

        {/* RIGHT PANEL: TELEMETRY & LIVE EVOLUTIONARY OPTIMIZER */}
        <aside className="panel right">
          <div className="section">
            <div className="segmented">
              <button
                className={rightTab === 'telemetry' ? 'active' : ''}
                onClick={() => setRightTab('telemetry')}
              >
                Live Telemetry
              </button>
              <button
                className={rightTab === 'optimizer' ? 'active' : ''}
                onClick={() => setRightTab('optimizer')}
              >
                Shape Optimizer
              </button>
            </div>
          </div>

          <div className="section">
            <div className="kpi-grid">
              <div className="kpi-card">
                <div className="kpi-label">Drag Coeff (Cd)</div>
                <div className="kpi-value amber">{telemetry.cd.toFixed(3)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Lift Coeff (Cl)</div>
                <div className="kpi-value accent">{telemetry.cl.toFixed(3)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Lift / Drag (L/D)</div>
                <div className="kpi-value emerald">{telemetry.ld.toFixed(2)}</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">
                  {config.boundaryMode === 'channel' ? 'Pressure ΔP' : 'Strouhal (St)'}
                </div>
                <div className="kpi-value">
                  {config.boundaryMode === 'channel'
                    ? (telemetry.pressureDrop * 1000).toFixed(2)
                    : telemetry.strouhal > 0
                      ? telemetry.strouhal.toFixed(3)
                      : 'Steady'}
                </div>
              </div>
            </div>
            <div className="desc-note" style={{ marginTop: 8 }}>
              <strong>{activePreset.name}:</strong> {activePreset.description}
            </div>
          </div>

          <div className="section" style={{ flex: 1 }}>
            {rightTab === 'telemetry' ? (
              <TelemetryCharts
                history={history}
                surfaceCp={surfaceCp}
                crossSection={crossSectionData}
              />
            ) : (
              <OptimizerPanel
                activeConfig={config}
                activeGeometries={geometries}
                onApplyBest={(bestGeom, nextCfg) => {
                  setGeometries([bestGeom]);
                  setConfig((prev) => ({
                    ...prev,
                    boundaryMode: nextCfg.boundaryMode,
                    reynolds: nextCfg.reynolds,
                  }));
                  if (solverRef.current) {
                    applyMaskToSolver(solverRef.current, [bestGeom], true);
                  }
                }}
              />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
