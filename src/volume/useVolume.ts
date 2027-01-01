import { useEffect, useRef, useState } from 'react';
import type { Frame } from './solver.ts';
import { Flow } from './flow.ts';
import type { Setup } from './model.ts';

export interface Run {
  setup: Setup;
  resume: boolean;
}
export function useVolume(run: Run, playing: boolean, batch: number) {
  const [result, setResult] = useState<{ run: Run; flow: Flow }>();
  const [error, setError] = useState('');
  const control = useRef({ playing, batch, singles: 0, wake: () => {} });
  useEffect(() => {
    setError('');
    setResult(undefined);
    const state = control.current;
    state.singles = 0;
    let raf = 0;
    let worker: Worker | undefined;
    let ready = false;
    let mask: Uint8Array;
    // Only one batch may be in flight. A paused scene schedules no frames.
    state.wake = () => {
      if (!ready || raf || (!state.singles && !state.playing)) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!state.playing && !state.singles) return;
        ready = false;
        worker!.postMessage(state.singles ? 1 : state.batch);
        if (state.singles) state.singles--;
      });
    };
    const timer = setTimeout(
      () => {
        worker = new Worker(new URL('./volume.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = ({
          data,
        }: MessageEvent<(Omit<Frame, 'mask'> & { mask?: Uint8Array }) | { error: string }>) => {
          if ('error' in data) {
            setError(data.error);
            return;
          }
          if (data.mask) mask = data.mask;
          setResult({ run, flow: new Flow(run.setup, { ...data, mask }) });
          ready = true;
          state.wake();
        };
        worker.onerror = (e) => setError(e.message || 'Could not start 3D solver.');
        worker.postMessage(run);
      },
      run.resume ? 0 : 150,
    );
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      worker?.terminate();
      state.wake = () => {};
    };
  }, [run]);
  useEffect(() => {
    Object.assign(control.current, { playing, batch });
    control.current.wake();
  }, [playing, batch]);
  return {
    flow: result?.run === run ? result.flow : undefined,
    error,
    step: () => {
      control.current.singles++;
      control.current.wake();
    },
  };
}
