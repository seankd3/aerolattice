import { PRESET_CASES } from './presets.ts';
import type { GeometrySpec, SolverConfig, TelemetryPoint, SurfaceCpPoint } from './types.ts';
import type { FlowFieldView } from './renderer.ts';

export interface Design {
  id: string;
  name: string;
  config: SolverConfig;
  geometries: GeometrySpec[];
  paint?: Uint8Array;
}
export const cases: Design[] = PRESET_CASES.map(({ id, name, config, geometries }) => ({
  id,
  name,
  config,
  geometries,
}));
export interface Frame extends FlowFieldView {
  cylinder?: Extract<GeometrySpec, { kind: 'cylinder' }>;
  telemetry: TelemetryPoint;
  surface: SurfaceCpPoint[];
}
export interface Run {
  design: Design;
  reference?: Design;
  warm: boolean;
  cpu: boolean;
}
export interface Snapshot {
  frames: Frame[];
  backend: string;
  history?: TelemetryPoint[];
  warning?: string;
}

export function compatible(a: Design, b: Design) {
  return (
    a.config.nx === b.config.nx &&
    a.config.ny === b.config.ny &&
    a.config.boundaryMode === b.config.boundaryMode
  );
}

// Reference geometry stays fixed. Both cases use the working design's entire
// physical setup, including the same force reference and inlet direction.
export function matchedCases(run: Run): Design[] {
  if (!run.reference) return [run.design];
  if (!compatible(run.design, run.reference)) throw new Error('Domain mismatch');
  return [{ ...run.reference, config: run.design.config }, run.design];
}

export function stroke(design: Design, from: number[], to: number[], radius: number, erase: boolean) {
  const { nx, ny } = design.config;
  const paint = design.paint?.slice() ?? new Uint8Array(nx * ny);
  const distance = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1])));
  for (let i = 0; i <= distance; ++i) {
    const x = Math.round(from[0] + ((to[0] - from[0]) * i) / distance);
    const y = Math.round(from[1] + ((to[1] - from[1]) * i) / distance);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (
          dx * dx + dy * dy > radius * radius ||
          x + dx < 3 ||
          y + dy < 3 ||
          x + dx >= nx - 3 ||
          y + dy >= ny - 3
        )
          continue;
        paint[(y + dy) * nx + x + dx] = erase ? 0 : 1;
      }
    }
  }
  return { ...design, paint };
}

export function fieldCsv(frame: Frame) {
  const lines = ['x,y,cellType,ux,uy,rho,cp,vorticity,nuT'];
  for (let i = 0; i < frame.cellType.length; ++i) {
    lines.push(
      [
        i % frame.nx,
        Math.floor(i / frame.nx),
        frame.cellType[i],
        frame.ux[i],
        frame.uy[i],
        frame.rho[i],
        cp(frame, i),
        frame.vorticity[i],
        frame.nuT[i],
      ].join(','),
    );
  }
  return lines.join('\n');
}

export function cp(frame: FlowFieldView, i: number) {
  return (frame.rho[i] - 1) / (1.5 * frame.config.uInlet ** 2);
}

export function telemetryCsv(series: TelemetryPoint[][]) {
  const keys = Object.keys(series[0][0]) as (keyof TelemetryPoint)[];
  return [
    'case,' + keys.join(','),
    ...series.flatMap((points, i) =>
      points.map((t) =>
        [series.length === 2 && !i ? 'reference' : 'working', ...keys.map((k) => t[k])].join(','),
      ),
    ),
  ].join('\n');
}

export function download(name: string, data: string, type = 'text/csv') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
