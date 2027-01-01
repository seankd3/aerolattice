import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateCandidate,
  ShapeEvolutionOptimizer,
  type OptimizationTaskId,
} from '../src/cfd/optimizer.ts';
import type { GeometrySpec, SolverConfig } from '../src/cfd/types.ts';

interface CampaignSummary {
  id: string;
  title: string;
  task: OptimizationTaskId;
  baselineLabel: string;
  evolvedLabel: string;
  baselineMetrics: Record<string, number>;
  evolvedMetrics: Record<string, number>;
  improvementSummary: string;
  evolvedGeometry: GeometrySpec;
  generations: number;
}

function runCampaign(
  id: string,
  title: string,
  task: OptimizationTaskId,
  baselineLabel: string,
  evolvedLabel: string,
  baselineGeom: GeometrySpec,
  seedGeom: GeometrySpec,
  optConfig: SolverConfig,
  verifyConfig: SolverConfig,
  generations: number,
  optSteps: number,
  verifySteps: number,
  seed: number
): CampaignSummary {
  console.log(`\n=== Campaign: ${title} ===`);
  const baseEval = evaluateCandidate(task, baselineGeom, verifyConfig, verifySteps);
  console.log('Baseline (verified):', baseEval.metrics);

  const opt = new ShapeEvolutionOptimizer(task, seedGeom, optConfig, optSteps, seed);
  for (let g = 0; g < generations; g++) {
    const entry = opt.stepGeneration();
    if (entry.accepted) {
      console.log(`  Gen ${entry.generation}: NEW BEST score=${entry.bestScore.toFixed(4)}`, entry.metrics);
    }
  }

  // Re-verify the discovered best geometry on the higher-resolution verification grid!
  const evolvedEval = evaluateCandidate(task, opt.best.geometry, verifyConfig, verifySteps);
  console.log('Evolved (verified): ', evolvedEval.metrics);

  let improvementSummary = '';
  if (task === 'airfoil-ld') {
    const ldGain = ((evolvedEval.metrics.ld - baseEval.metrics.ld) / Math.abs(baseEval.metrics.ld)) * 100;
    const clGain = ((evolvedEval.metrics.cl - baseEval.metrics.cl) / Math.abs(baseEval.metrics.cl)) * 100;
    improvementSummary = `L/D ${baseEval.metrics.ld.toFixed(2)} -> ${evolvedEval.metrics.ld.toFixed(2)} (${ldGain >= 0 ? '+' : ''}${ldGain.toFixed(1)}%), Cl ${baseEval.metrics.cl.toFixed(3)} -> ${evolvedEval.metrics.cl.toFixed(3)} (${clGain >= 0 ? '+' : ''}${clGain.toFixed(1)}%)`;
  } else if (task === 'bluff-drag') {
    const cdRed = ((baseEval.metrics.cd - evolvedEval.metrics.cd) / Math.abs(baseEval.metrics.cd)) * 100;
    const rmsRed = ((baseEval.metrics.clRms - evolvedEval.metrics.clRms) / Math.max(1e-5, baseEval.metrics.clRms)) * 100;
    improvementSummary = `Cd ${baseEval.metrics.cd.toFixed(3)} -> ${evolvedEval.metrics.cd.toFixed(3)} (-${cdRed.toFixed(1)}% drag), Cl_rms ${baseEval.metrics.clRms.toFixed(3)} -> ${evolvedEval.metrics.clRms.toFixed(3)} (-${rmsRed.toFixed(1)}% shedding)`;
  } else if (task === 'tesla-diodicity') {
    const diGain = ((evolvedEval.metrics.diodicity - baseEval.metrics.diodicity) / Math.max(1e-5, baseEval.metrics.diodicity)) * 100;
    improvementSummary = `Diodicity ${baseEval.metrics.diodicity.toFixed(3)} -> ${evolvedEval.metrics.diodicity.toFixed(3)} (${diGain >= 0 ? '+' : ''}${diGain.toFixed(1)}%)`;
  } else {
    const effGain = ((evolvedEval.metrics.mixEff - baseEval.metrics.mixEff) / Math.max(1e-5, baseEval.metrics.mixEff)) * 100;
    const dpRed = ((baseEval.metrics.dp - evolvedEval.metrics.dp) / Math.max(1e-6, baseEval.metrics.dp)) * 100;
    improvementSummary = `Mixing/ΔP ${baseEval.metrics.mixEff.toFixed(2)} -> ${evolvedEval.metrics.mixEff.toFixed(2)} (+${effGain.toFixed(1)}%), ΔP reduced by ${dpRed.toFixed(1)}%`;
  }

  console.log(`Summary: ${improvementSummary}`);

  return {
    id,
    title,
    task,
    baselineLabel,
    evolvedLabel,
    baselineMetrics: baseEval.metrics,
    evolvedMetrics: evolvedEval.metrics,
    improvementSummary,
    evolvedGeometry: opt.best.geometry,
    generations,
  };
}

async function main() {
  const results: CampaignSummary[] = [];

  // 1. High-Lift Slotted CST Wing vs NACA 0012 at alpha=12 deg
  results.push(
    runCampaign(
      'high-lift-wing',
      'Discovery 1: High-Lift Slotted CST Micro-Airfoil (Re=800)',
      'airfoil-ld',
      'Baseline NACA 0012 (α=12°)',
      'AeroLattice Slotted CST Wing',
      {
        kind: 'naca',
        cx: 0.28,
        cy: 0.50,
        chord: 0.22,
        aoaDeg: 12,
        m: 0,
        p: 0.4,
        t: 0.12,
      },
      {
        kind: 'cst',
        cx: 0.27,
        cy: 0.52,
        chord: 0.20,
        aoaDeg: 9.5,
        upper: [0.22, 0.34, 0.31, 0.26],
        lower: [0.10, -0.04, -0.08, -0.02],
        flap: {
          chordRatio: 0.32,
          gapX: 0.04,
          gapY: -0.03,
          deflectionDeg: 18,
          thickness: 0.10,
          camber: 0.05,
        },
      },
      { nx: 130, ny: 64, uInlet: 0.08, reynolds: 800, charLength: 29, boundaryMode: 'wind-tunnel', smagorinskyC: 0.14 },
      { nx: 200, ny: 96, uInlet: 0.08, reynolds: 800, charLength: 44, boundaryMode: 'wind-tunnel', smagorinskyC: 0.14 },
      14,
      360,
      700,
      101
    )
  );

  // 2. Passive Boat-Tail + Detached Wake Splitter vs Bare Bluff Cylinder
  results.push(
    runCampaign(
      'drag-reduction',
      'Discovery 2: Passive Boat-Tail + Detached Wake Splitter (Re=300)',
      'bluff-drag',
      'Bare Bluff Cylinder',
      'Boat-Tail + Detached Splitter Fairing',
      {
        kind: 'bluff-fairing',
        cx: 0.24,
        cy: 0.50,
        radius: 10 / 120,
        hasBoatTail: false,
        boatTailLength: 0,
        boatTailTaper: 0.2,
        hasSplitter: false,
        splitterGap: 0,
        splitterLength: 0,
        splitterThickness: 0.2,
      },
      {
        kind: 'bluff-fairing',
        cx: 0.24,
        cy: 0.50,
        radius: 10 / 120,
        hasBoatTail: true,
        boatTailLength: 2.0,
        boatTailTaper: 0.16,
        hasSplitter: true,
        splitterGap: 1.4,
        splitterLength: 1.6,
        splitterThickness: 0.16,
      },
      { nx: 140, ny: 64, uInlet: 0.08, reynolds: 300, charLength: 11, boundaryMode: 'wind-tunnel', smagorinskyC: 0.12 },
      { nx: 200, ny: 90, uInlet: 0.08, reynolds: 300, charLength: 15, boundaryMode: 'wind-tunnel', smagorinskyC: 0.12 },
      14,
      420,
      850,
      202
    )
  );

  // 3. Coanda-Cusp Tesla Fluidic Diode vs Classical Straight Tesla Valve
  results.push(
    runCampaign(
      'tesla-diode',
      'Discovery 3: Coandă-Cusp Microfluidic Tesla Diode (Re=220)',
      'tesla-diodicity',
      'Classical Straight-Baffle Tesla Valve',
      'Coandă-Cusp Asymmetric Fluidic Diode',
      {
        kind: 'tesla-valve',
        stages: 3,
        channelHalfH: 0.26,
        baffleAngleDeg: 45,
        baffleLength: 0.44,
        cuspCurvature: 0.0,
        throatRatio: 0.55,
      },
      {
        kind: 'tesla-valve',
        stages: 3,
        channelHalfH: 0.26,
        baffleAngleDeg: 54,
        baffleLength: 0.50,
        cuspCurvature: 0.65,
        throatRatio: 0.48,
      },
      { nx: 136, ny: 56, uInlet: 0.06, reynolds: 220, charLength: 28, boundaryMode: 'channel', smagorinskyC: 0.12 },
      { nx: 200, ny: 84, uInlet: 0.06, reynolds: 220, charLength: 42, boundaryMode: 'channel', smagorinskyC: 0.12 },
      12,
      360,
      680,
      303
    )
  );

  // 4. Alternating Hydrofoil Pin-Fin Lattice vs Staggered Circular Pin-Fins
  results.push(
    runCampaign(
      'thermal-mixer',
      'Discovery 4: Alternating Hydrofoil Pin-Fin Cold Plate (Re=250)',
      'pinfin-thermal',
      'Staggered Circular Pin-Fin Array',
      'Alternating Cambered Hydrofoil Pin-Fins',
      {
        kind: 'pin-fin-array',
        rows: 3,
        cols: 4,
        finShape: 'circle',
        finRadius: 0.055,
        camber: 0,
        aoaDeg: 0,
        stagger: 0.75,
        channelHalfH: 0.34,
      },
      {
        kind: 'pin-fin-array',
        rows: 3,
        cols: 4,
        finShape: 'hydrofoil',
        finRadius: 0.052,
        camber: 0.05,
        aoaDeg: 14,
        stagger: 0.80,
        channelHalfH: 0.34,
      },
      { nx: 136, ny: 56, uInlet: 0.06, reynolds: 250, charLength: 28, boundaryMode: 'channel', smagorinskyC: 0.12 },
      { nx: 200, ny: 84, uInlet: 0.06, reynolds: 250, charLength: 42, boundaryMode: 'channel', smagorinskyC: 0.12 },
      12,
      360,
      680,
      404
    )
  );

  const outDir = path.resolve('discoveries');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'campaign-results.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2)
  );
  console.log('\nSaved discoveries/campaign-results.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
