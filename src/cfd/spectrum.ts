import type { SolverConfig } from './types.ts';

// Use actual lattice times. GPU batches, CPU samples and saved runs may all have
// different intervals. Keep roughly 20 convective times, regardless of frame rate.
export class LiftSpectrum {
  private samples: { step: number; cl: number }[] = [];
  private lastUpdate = -Infinity;
  private estimate = 0;

  record(step: number, cl: number, config: SolverConfig) {
    const interval = Math.max(4, Math.floor(config.charLength / config.uInlet / 24));
    const last = this.samples.at(-1);
    if (!last || step - last.step >= interval) {
      this.samples.push({ step, cl });
      if (this.samples.length > 512) this.samples.shift();
    }
  }

  read(config: SolverConfig) {
    const points = this.samples;
    if (points.length < 64) return 0;
    const end = points.at(-1)!.step;
    if (end - this.lastUpdate < 64) return this.estimate;
    this.lastUpdate = end;
    const scale = config.uInlet / config.charLength;
    const duration = (end - points[0].step) * scale;
    const mean = points.reduce((sum, p) => sum + p.cl, 0) / points.length;
    const signal = points.map((p) => {
      const t = (p.step - points[0].step) * scale;
      return { t, y: (p.cl - mean) * (1 - Math.cos((2 * Math.PI * t) / duration)) };
    });
    let peak = 0,
      best = 0;
    for (let bin = 8; bin <= 100; bin++) {
      let re = 0,
        im = 0;
      const st = bin / 200;
      for (const { t, y } of signal) {
        const a = 2 * Math.PI * st * t;
        re += y * Math.cos(a);
        im -= y * Math.sin(a);
      }
      const power = re * re + im * im;
      if (power > peak) {
        peak = power;
        best = st;
      }
    }
    // Don't report a trend at the search edge or a sub-cycle as shedding.
    this.estimate =
      best > 0.04 && best < 0.5 && duration * best >= 2 && (2 * Math.sqrt(peak)) / points.length > 0.012
        ? best
        : 0;
    return this.estimate;
  }
}
