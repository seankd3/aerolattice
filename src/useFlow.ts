import { useEffect, useRef, useState } from 'react';
import type { Run, Snapshot } from './cfd/experiment.ts';
import type { TelemetryPoint } from './cfd/types.ts';

interface Result extends Snapshot {
  run: Run;
  series: TelemetryPoint[][];
  rate: number;
}
export function useFlow(run: Run, running: boolean, batch: number) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const control = useRef({ running, batch, steps: 0 });
  control.current.running = running;
  control.current.batch = batch;
  useEffect(() => {
    setError('');
    control.current.steps = 0;
    const worker = new Worker(new URL('./cfd/flow.worker.ts', import.meta.url), { type: 'module' });
    let raf = 0,
      count = 0,
      rate = 0,
      last = performance.now(),
      advanced = 0;
    let series: TelemetryPoint[][] = [];
    let warning: string | undefined;
    const next = () => {
      const c = control.current;
      advanced = c.steps || (c.running ? c.batch : 0);
      c.steps = 0;
      if (advanced) worker.postMessage(advanced);
      else raf = requestAnimationFrame(next);
    };
    worker.onmessage = ({ data }: MessageEvent<Snapshot & { error?: string }>) => {
      if (data.error) {
        setError(data.error);
        return;
      }
      const now = performance.now();
      if (!series.length || data.warning) {
        series = data.frames.map(() => data.history ?? []);
        last = now;
        count = rate = 0;
        warning = data.warning;
      } else count += advanced;
      if (now - last > 800) {
        rate = Math.round((count * 1000) / (now - last));
        last = now;
        count = 0;
      }
      series = data.frames.map((f, i) => [...series[i].slice(-599), f.telemetry]);
      setResult({ ...data, run, series, rate, warning });
      raf = requestAnimationFrame(next);
    };
    worker.onerror = (e) => setError(e.message || 'Solver worker failed. Try resetting the case.');
    const launch = setTimeout(() => worker.postMessage(run), run.warm ? 0 : 80);
    return () => {
      clearTimeout(launch);
      cancelAnimationFrame(raf);
      worker.terminate();
    };
  }, [run]);
  return {
    result: result?.run === run ? result : undefined,
    error,
    step: () => {
      control.current.running = false;
      control.current.steps += 10;
    },
  };
}
