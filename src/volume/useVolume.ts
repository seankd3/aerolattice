import { useEffect, useRef, useState } from 'react';
import { reference, type Reply, type Run } from './compare.ts';
import { Flow } from './flow.ts';

export function useVolume(run: Run, playing: boolean, batch: number) {
  const [result, setResult] = useState<{ run: Run; flow: Flow; baseline?: Flow }>();
  const current = useRef<Worker | undefined>(undefined);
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
    const masks: Uint8Array[] = [];
    const ref = reference(run);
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
        current.current = worker;
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          if ('error' in data) {
            setError(data.error);
            return;
          }
          const [flow, baseline] = data.frames.map((frame, i) => {
            if (frame.mask) masks[i] = frame.mask;
            return new Flow(i ? ref : run.setup, { ...frame, mask: masks[i] }, ref);
          });
          setResult({ run, flow, baseline });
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
      current.current = undefined;
      worker?.terminate();
      state.wake = () => {};
    };
  }, [run]);
  useEffect(() => {
    Object.assign(control.current, { playing, batch });
    control.current.wake();
  }, [playing, batch]);
  return {
    baseline: result?.run === run ? result.baseline : undefined,
    flow: result?.run === run ? result.flow : undefined,
    error,
    checkpoint: () =>
      new Promise<{ bytes: Uint8Array<ArrayBuffer>; step: number }>((resolve, reject) => {
        if (!current.current) return reject(Error('Solver unavailable.'));
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => {
          port1.close();
          reject(Error('Checkpoint timed out.'));
        }, 30000);
        port1.onmessage = ({ data }) => {
          clearTimeout(timer);
          port1.close();
          if (data.error) reject(Error(data.error));
          else resolve(data);
        };
        current.current.postMessage(port2, [port2]);
      }),
    step: () => {
      control.current.singles++;
      control.current.wake();
    },
  };
}
