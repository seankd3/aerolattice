import { rasterizeGeometries } from './geometry.ts';
import { LbmCpuSolver } from './lbm-cpu.ts';
import type {
  BluffFairingParams,
  CstAirfoilParams,
  GeometrySpec,
  PinFinArrayParams,
  SolverConfig,
  TeslaValveParams,
} from './types.ts';

export type OptimizationTaskId = 'airfoil-ld' | 'bluff-drag' | 'tesla-diodicity' | 'pinfin-thermal';

export interface OptimizationEvalResult {
  score: number;
  metrics: Record<string, number>;
  geometry: GeometrySpec;
}

export interface OptimizationHistoryEntry {
  generation: number;
  bestScore: number;
  candidateScore: number;
  accepted: boolean;
  metrics: Record<string, number>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function gaussianRand(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Evaluate a single candidate geometry via real D2Q9 TRT+LES CFD simulation.
 */
export function evaluateCandidate(
  task: OptimizationTaskId,
  geometry: GeometrySpec,
  config: SolverConfig,
  simSteps: number,
): OptimizationEvalResult {
  if (task === 'tesla-diodicity') {
    // Run BOTH forward and reverse flow through the exact same geometry!
    const mask = rasterizeGeometries([geometry], config.nx, config.ny);

    const fwd = new LbmCpuSolver({ ...config, reverseFlow: false });
    fwd.setCellMask(mask);
    fwd.resetFields();
    fwd.step(simSteps);
    const dpFwd = fwd.lastPressureDrop;

    const rev = new LbmCpuSolver({ ...config, reverseFlow: true });
    rev.setCellMask(mask);
    rev.resetFields();
    rev.step(simSteps);
    const dpRev = rev.lastPressureDrop;
    if (!(dpFwd > 1e-6 && dpRev > 1e-6)) return { score: -999, metrics: { dpFwd, dpRev }, geometry };

    const diodicity = dpRev / dpFwd;
    // Penalize excessively choked channels (very high forward pressure drop)
    const chokePenalty = dpFwd > 0.025 ? (dpFwd - 0.025) * 20 : 0;
    const score = diodicity - chokePenalty;
    return {
      score,
      metrics: { diodicity, dpFwd, dpRev },
      geometry,
    };
  }

  const solver = new LbmCpuSolver(config);
  const mask = rasterizeGeometries([geometry], config.nx, config.ny);
  solver.setCellMask(mask);
  solver.resetFields();

  // Warm up, then time-average over the final 28% of steps for steady/unsteady robustness
  const warmup = Math.floor(simSteps * 0.72);
  const avgSteps = simSteps - warmup;
  solver.step(warmup);

  let cdSum = 0;
  let clSum = 0;
  let clSqSum = 0;
  let dpSum = 0;
  let enstrophySum = 0;
  const sampleEvery = 4;
  let nSamples = 0;

  for (let s = 0; s < avgSteps; s += sampleEvery) {
    solver.step(sampleEvery);
    const t = solver.getTelemetry();
    cdSum += t.cd;
    clSum += t.cl;
    clSqSum += t.cl * t.cl;
    dpSum += t.pressureDrop;
    enstrophySum += t.meanEnstrophy;
    nSamples++;
  }

  const cd = cdSum / Math.max(1, nSamples);
  const cl = clSum / Math.max(1, nSamples);
  const clRms = Math.sqrt(Math.max(0, clSqSum / Math.max(1, nSamples) - cl * cl));
  const dp = dpSum / Math.max(1, nSamples);
  const enstrophy = enstrophySum / Math.max(1, nSamples);
  const ld = cd > 0.02 ? cl / cd : 0;

  if (task === 'airfoil-ld') {
    // Maximize L/D while rewarding genuine high-lift (Cl > 0.7)
    const score = cd > 0.02 && Number.isFinite(ld) ? ld + 0.35 * Math.min(1.6, cl) : -999;
    return { score, metrics: { cd, cl, ld }, geometry };
  }

  if (task === 'bluff-drag') {
    // Reject non-physical negative/zero drag artifacts on coarse grids
    if (!Number.isFinite(cd) || cd < 0.05) {
      return { score: -999, metrics: { cd, clRms, strouhal: solver.lastStrouhal }, geometry };
    }
    // Minimize total drag Cd and suppress Kármán lift oscillation amplitude
    const score = -(cd + 0.45 * clRms);
    return { score, metrics: { cd, clRms, strouhal: solver.lastStrouhal }, geometry };
  }

  // pinfin-thermal: Maximize mixing intensity (sqrt enstrophy) per unit pressure drop
  if (!(dp > 1e-6)) return { score: -999, metrics: { dp, enstrophy }, geometry };
  const mixEff = Math.sqrt(enstrophy) / dp;
  return {
    score: mixEff,
    metrics: { mixEff, dp, enstrophy },
    geometry,
  };
}

/**
 * Mutate a parametric geometry within physically manufacturable bounds.
 */
export function mutateGeometry(geom: GeometrySpec, sigma: number, rng: () => number): GeometrySpec {
  const g = () => gaussianRand(rng) * sigma;

  if (geom.kind === 'cst') {
    const next: CstAirfoilParams = {
      ...geom,
      aoaDeg: clamp(geom.aoaDeg + g() * 3.5, 2, 16),
      upper: geom.upper.map((w, i) => clamp(w + g() * 0.08, i === 0 ? 0.14 : 0.1, 0.5)),
      lower: geom.lower.map((w, i) => clamp(w + g() * 0.08, i === 0 ? 0.06 : -0.18, 0.25)),
      flap: geom.flap
        ? {
            ...geom.flap,
            chordRatio: clamp(geom.flap.chordRatio + g() * 0.06, 0.22, 0.4),
            gapX: clamp(geom.flap.gapX + g() * 0.03, 0.015, 0.08),
            gapY: clamp(geom.flap.gapY + g() * 0.03, -0.07, 0.02),
            deflectionDeg: clamp(geom.flap.deflectionDeg + g() * 5.0, 6, 30),
          }
        : undefined,
    };
    return next;
  }

  if (geom.kind === 'bluff-fairing') {
    const next: BluffFairingParams = {
      ...geom,
      hasBoatTail: true,
      boatTailLength: clamp(geom.boatTailLength + g() * 0.6, 0.8, 3.2),
      boatTailTaper: clamp(geom.boatTailTaper + g() * 0.15, 0.08, 0.55),
      hasSplitter: true,
      splitterGap: clamp(geom.splitterGap + g() * 0.5, 0.6, 2.8),
      splitterLength: clamp(geom.splitterLength + g() * 0.6, 0.8, 2.8),
      splitterThickness: clamp(geom.splitterThickness + g() * 0.05, 0.12, 0.25),
    };
    return next;
  }

  if (geom.kind === 'tesla-valve') {
    const next: TeslaValveParams = {
      ...geom,
      baffleAngleDeg: clamp(geom.baffleAngleDeg + g() * 8.0, 32, 72),
      baffleLength: clamp(geom.baffleLength + g() * 0.08, 0.36, 0.64),
      cuspCurvature: clamp(geom.cuspCurvature + g() * 0.35, 0.0, 1.35),
      throatRatio: clamp(geom.throatRatio + g() * 0.08, 0.34, 0.68),
    };
    return next;
  }

  if (geom.kind === 'pin-fin-array') {
    const next: PinFinArrayParams = {
      ...geom,
      finShape: 'hydrofoil',
      camber: clamp(geom.camber + g() * 0.03, 0.0, 0.11),
      aoaDeg: clamp(geom.aoaDeg + g() * 6.0, 4, 28),
      stagger: clamp(geom.stagger + g() * 0.2, 0.35, 1.0),
    };
    return next;
  }

  return geom;
}

/**
 * (1 + 1) Adaptive Evolution Strategy for aerodynamic shape discovery.
 */
export class ShapeEvolutionOptimizer {
  public best: OptimizationEvalResult;
  public generation = 0;
  public sigma = 1.0;
  public history: OptimizationHistoryEntry[] = [];
  private rng: () => number;
  private task: OptimizationTaskId;
  private config: SolverConfig;
  private simSteps: number;

  constructor(
    task: OptimizationTaskId,
    initialGeometry: GeometrySpec,
    config: SolverConfig,
    simSteps = 520,
    seed = 42,
  ) {
    this.task = task;
    this.config = { ...config };
    this.simSteps = simSteps;
    this.rng = createSeededRng(seed);
    this.best = evaluateCandidate(task, initialGeometry, this.config, this.simSteps);
    this.history.push({
      generation: 0,
      bestScore: this.best.score,
      candidateScore: this.best.score,
      accepted: true,
      metrics: { ...this.best.metrics },
    });
  }

  public stepGeneration(): OptimizationHistoryEntry {
    this.generation++;
    const candidateGeom = mutateGeometry(this.best.geometry, this.sigma, this.rng);
    const res = evaluateCandidate(this.task, candidateGeom, this.config, this.simSteps);
    const accepted =
      Number.isFinite(res.score) &&
      res.score !== -999 &&
      (!Number.isFinite(this.best.score) || this.best.score === -999 || res.score > this.best.score);
    if (accepted) {
      this.best = res;
      this.sigma = Math.min(1.4, this.sigma * 1.15); // 1/5th success rule expansion
    } else {
      this.sigma = Math.max(0.22, this.sigma * 0.9); // contract toward optimum
    }

    const entry: OptimizationHistoryEntry = {
      generation: this.generation,
      bestScore: this.best.score,
      candidateScore: res.score,
      accepted,
      metrics: { ...this.best.metrics },
    };
    this.history.push(entry);
    return entry;
  }
}
