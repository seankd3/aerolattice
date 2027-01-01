import {
  CELL_FLUID,
  CELL_INLET,
  CELL_OUTLET,
  CELL_SOLID,
  CELL_WALL,
  type ProbeReading,
  type SolverConfig,
  type SurfaceCpPoint,
  type TelemetryPoint,
} from './types.ts';

// D2Q9 lattice constants
export const CX = new Int8Array([0, 1, 0, -1, 0, 1, -1, -1, 1]);
export const CY = new Int8Array([0, 0, 1, 0, -1, 1, 1, -1, -1]);
export const W = new Float32Array([
  4 / 9,
  1 / 9, 1 / 9, 1 / 9, 1 / 9,
  1 / 36, 1 / 36, 1 / 36, 1 / 36,
]);
export const OPP = new Uint8Array([0, 3, 4, 1, 2, 7, 8, 5, 6]);

// TRT magic parameter Lambda = 1/4 gives exact halfway bounce-back wall placement
// and superior high-Re stability compared to single-relaxation-time BGK.
const TRT_LAMBDA = 0.25;

export class LbmCpuSolver {
  public readonly nx: number;
  public readonly ny: number;
  public readonly nCells: number;
  public config: SolverConfig;

  // Structure-of-Arrays (SoA) distributions: f[q * nCells + idx]
  public f: Float32Array;
  public fNext: Float32Array;

  // Cell mask & macroscopic fields
  public cellType: Uint8Array;
  public rho: Float32Array;
  public ux: Float32Array;
  public uy: Float32Array;
  public vorticity: Float32Array;
  public nuT: Float32Array;

  // Simulation state & telemetry
  public stepCount = 0;
  public lastFx = 0;
  public lastFy = 0;
  public lastCd = 0;
  public lastCl = 0;
  public lastPressureDrop = 0;
  public lastMaxSpeed = 0;
  public lastMeanEnstrophy = 0;
  public lastStrouhal = 0;

  // Rolling Cl history for Strouhal number estimation
  private clHistory: Float32Array;
  private clHistoryLen = 0;
  private clHistoryIdx = 0;
  private clHistoryCap = 256;

  constructor(config: SolverConfig) {
    this.config = { ...config };
    this.nx = config.nx;
    this.ny = config.ny;
    this.nCells = this.nx * this.ny;

    this.f = new Float32Array(9 * this.nCells);
    this.fNext = new Float32Array(9 * this.nCells);
    this.cellType = new Uint8Array(this.nCells);
    this.rho = new Float32Array(this.nCells);
    this.ux = new Float32Array(this.nCells);
    this.uy = new Float32Array(this.nCells);
    this.vorticity = new Float32Array(this.nCells);
    this.nuT = new Float32Array(this.nCells);
    this.clHistory = new Float32Array(this.clHistoryCap);

    this.resetFields();
  }

  public get nu0(): number {
    return (this.config.uInlet * this.config.charLength) / Math.max(1, this.config.reynolds);
  }

  public get tau0(): number {
    return 3.0 * this.nu0 + 0.5;
  }

  public setCellMask(mask: Uint8Array): void {
    if (mask.length !== this.nCells) {
      throw new Error(`Mask length ${mask.length} does not match grid ${this.nCells}`);
    }
    this.cellType.set(mask);
    this.applyDomainBoundaryTypes();
  }

  private applyDomainBoundaryTypes(): void {
    const { nx, ny, cellType, config } = this;
    const rev = Boolean(config.reverseFlow);

    if (config.boundaryMode === 'lid-cavity') {
      for (let x = 0; x < nx; x++) {
        cellType[x] = CELL_WALL; // bottom
        cellType[(ny - 1) * nx + x] = CELL_INLET; // moving lid
      }
      for (let y = 0; y < ny; y++) {
        cellType[y * nx] = CELL_WALL;
        cellType[y * nx + (nx - 1)] = CELL_WALL;
      }
      return;
    }

    // Wind tunnel or channel
    for (let y = 0; y < ny; y++) {
      const leftIdx = y * nx;
      const rightIdx = y * nx + (nx - 1);
      if (cellType[leftIdx] !== CELL_WALL && cellType[leftIdx] !== CELL_SOLID) {
        cellType[leftIdx] = rev ? CELL_OUTLET : CELL_INLET;
      }
      if (cellType[rightIdx] !== CELL_WALL && cellType[rightIdx] !== CELL_SOLID) {
        cellType[rightIdx] = rev ? CELL_INLET : CELL_OUTLET;
      }
    }

    if (config.boundaryMode === 'channel') {
      for (let x = 0; x < nx; x++) {
        cellType[x] = CELL_WALL;
        cellType[(ny - 1) * nx + x] = CELL_WALL;
      }
    }
  }

  public resetFields(): void {
    const { nCells, f, fNext, rho, ux, uy, vorticity, nuT, cellType, config } = this;
    this.applyDomainBoundaryTypes();

    const u0 =
      config.boundaryMode === 'lid-cavity'
        ? 0
        : (config.reverseFlow ? -config.uInlet : config.uInlet);

    for (let i = 0; i < nCells; i++) {
      const isSolid = cellType[i] === CELL_SOLID || cellType[i] === CELL_WALL;
      const vx = isSolid ? 0 : u0;
      const vy = 0;
      rho[i] = 1.0;
      ux[i] = vx;
      uy[i] = vy;
      vorticity[i] = 0;
      nuT[i] = 0;

      const u2 = vx * vx + vy * vy;
      for (let q = 0; q < 9; q++) {
        const cu = CX[q] * vx + CY[q] * vy;
        const feq = W[q] * (1.0 + 3.0 * cu + 4.5 * cu * cu - 1.5 * u2);
        f[q * nCells + i] = feq;
        fNext[q * nCells + i] = feq;
      }
    }

    this.stepCount = 0;
    this.lastFx = 0;
    this.lastFy = 0;
    this.lastCd = 0;
    this.lastCl = 0;
    this.lastPressureDrop = 0;
    this.lastMaxSpeed = Math.abs(u0);
    this.lastMeanEnstrophy = 0;
    this.lastStrouhal = 0;
    this.clHistoryLen = 0;
    this.clHistoryIdx = 0;
  }

  /**
   * Advance the LBM simulation by `nSteps` timesteps.
   */
  public step(nSteps = 1): void {
    for (let s = 0; s < nSteps; s++) {
      this.stepOnce();
    }
    this.computeVorticityAndDiagnostics();
  }

  private stepOnce(): void {
    const { nx, ny, nCells, f, fNext, cellType, rho, ux, uy, nuT, config } = this;
    const rev = Boolean(config.reverseFlow);
    const tauBase = Math.max(0.502, this.tau0);
    const cs2 = config.smagorinskyC * config.smagorinskyC;
    const useLes = cs2 > 0;

    // Match inlet velocity to initial uniform field (no startup mismatch shockwave)
    const uTarget = config.uInlet;

    // Sponge zone width at outlet to damp acoustic reflections
    const spongeWidth = config.boundaryMode === 'lid-cavity' ? 0 : Math.min(10, Math.floor(nx * 0.05));

    // Offsets for each of the 9 populations in SoA layout
    const o0 = 0;
    const o1 = nCells;
    const o2 = 2 * nCells;
    const o3 = 3 * nCells;
    const o4 = 4 * nCells;
    const o5 = 5 * nCells;
    const o6 = 6 * nCells;
    const o7 = 7 * nCells;
    const o8 = 8 * nCells;

    let fxTotal = 0;
    let fyTotal = 0;

    // 1. Collision + Pull/Push Streaming with Half-Way Bounce-Back & Momentum Exchange
    for (let y = 0; y < ny; y++) {
      const row = y * nx;
      for (let x = 0; x < nx; x++) {
        const idx = row + x;
        const ct = cellType[idx];
        if (ct === CELL_SOLID || ct === CELL_WALL) {
          rho[idx] = 1.0;
          ux[idx] = 0;
          uy[idx] = 0;
          nuT[idx] = 0;
          continue;
        }

        const f0 = f[o0 + idx];
        const f1 = f[o1 + idx];
        const f2 = f[o2 + idx];
        const f3 = f[o3 + idx];
        const f4 = f[o4 + idx];
        const f5 = f[o5 + idx];
        const f6 = f[o6 + idx];
        const f7 = f[o7 + idx];
        const f8 = f[o8 + idx];

        const r = f0 + f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8;
        const invR = r > 1e-6 ? 1.0 / r : 1.0;
        let vx = ((f1 - f3) + (f5 - f6 - f7 + f8)) * invR;
        let vy = ((f2 - f4) + (f5 + f6 - f7 - f8)) * invR;

        // Clamp extreme velocities for unconditional numerical resilience
        const speed2 = vx * vx + vy * vy;
        if (speed2 > 0.16) {
          const scale = 0.4 / Math.sqrt(speed2);
          vx *= scale;
          vy *= scale;
        }

        rho[idx] = r;
        ux[idx] = vx;
        uy[idx] = vy;

        const u2 = vx * vx + vy * vy;

        // Equilibrium distributions
        const feq0 = (4 / 9) * r * (1.0 - 1.5 * u2);
        const feq1 = (1 / 9) * r * (1.0 + 3.0 * vx + 4.5 * vx * vx - 1.5 * u2);
        const feq2 = (1 / 9) * r * (1.0 + 3.0 * vy + 4.5 * vy * vy - 1.5 * u2);
        const feq3 = (1 / 9) * r * (1.0 - 3.0 * vx + 4.5 * vx * vx - 1.5 * u2);
        const feq4 = (1 / 9) * r * (1.0 - 3.0 * vy + 4.5 * vy * vy - 1.5 * u2);
        const v5 = vx + vy;
        const v6 = -vx + vy;
        const feq5 = (1 / 36) * r * (1.0 + 3.0 * v5 + 4.5 * v5 * v5 - 1.5 * u2);
        const feq6 = (1 / 36) * r * (1.0 + 3.0 * v6 + 4.5 * v6 * v6 - 1.5 * u2);
        const feq7 = (1 / 36) * r * (1.0 - 3.0 * v5 + 4.5 * v5 * v5 - 1.5 * u2);
        const feq8 = (1 / 36) * r * (1.0 - 3.0 * v6 + 4.5 * v6 * v6 - 1.5 * u2);

        // Local relaxation time (base + outlet sponge + Smagorinsky LES)
        let tau = tauBase;
        if (spongeWidth > 0) {
          const distOutlet = rev ? x : nx - 1 - x;
          if (distOutlet < spongeWidth) {
            const s = (spongeWidth - distOutlet) / spongeWidth;
            tau += 0.15 * s * s;
          }
        }

        if (useLes) {
          const n1 = f1 - feq1;
          const n2 = f2 - feq2;
          const n3 = f3 - feq3;
          const n4 = f4 - feq4;
          const n5 = f5 - feq5;
          const n6 = f6 - feq6;
          const n7 = f7 - feq7;
          const n8 = f8 - feq8;

          const pxx = n1 + n3 + n5 + n6 + n7 + n8;
          const pyy = n2 + n4 + n5 + n6 + n7 + n8;
          const pxy = n5 - n6 + n7 - n8;
          const qNorm = Math.sqrt(pxx * pxx + pyy * pyy + 2.0 * pxy * pxy);
          const tauEff = 0.5 * (tau + Math.sqrt(tau * tau + 18.0 * 1.41421356 * cs2 * qNorm * invR));
          nuT[idx] = (tauEff - tau) / 3.0;
          tau = tauEff;
        } else {
          nuT[idx] = 0;
        }

        // Two-Relaxation-Time (TRT) collision
        const wp = 1.0 / tau;
        const tauMinus = TRT_LAMBDA / (tau - 0.5) + 0.5;
        const wm = 1.0 / tauMinus;

        const g0 = f0 - wp * (f0 - feq0);

        // Pair (1, 3)
        const f13p = 0.5 * (f1 + f3);
        const f13m = 0.5 * (f1 - f3);
        const e13p = 0.5 * (feq1 + feq3);
        const e13m = 0.5 * (feq1 - feq3);
        const g1 = f1 - wp * (f13p - e13p) - wm * (f13m - e13m);
        const g3 = f3 - wp * (f13p - e13p) + wm * (f13m - e13m);

        // Pair (2, 4)
        const f24p = 0.5 * (f2 + f4);
        const f24m = 0.5 * (f2 - f4);
        const e24p = 0.5 * (feq2 + feq4);
        const e24m = 0.5 * (feq2 - feq4);
        const g2 = f2 - wp * (f24p - e24p) - wm * (f24m - e24m);
        const g4 = f4 - wp * (f24p - e24p) + wm * (f24m - e24m);

        // Pair (5, 7)
        const f57p = 0.5 * (f5 + f7);
        const f57m = 0.5 * (f5 - f7);
        const e57p = 0.5 * (feq5 + feq7);
        const e57m = 0.5 * (feq5 - feq7);
        const g5 = f5 - wp * (f57p - e57p) - wm * (f57m - e57m);
        const g7 = f7 - wp * (f57p - e57p) + wm * (f57m - e57m);

        // Pair (6, 8)
        const f68p = 0.5 * (f6 + f8);
        const f68m = 0.5 * (f6 - f8);
        const e68p = 0.5 * (feq6 + feq8);
        const e68m = 0.5 * (feq6 - feq8);
        const g6 = f6 - wp * (f68p - e68p) - wm * (f68m - e68m);
        const g8 = f8 - wp * (f68p - e68p) + wm * (f68m - e68m);

        // Push-streaming with bounce-back & momentum exchange on solid neighbors
        fNext[o0 + idx] = g0;

        // Inline helper logic for each of the 8 moving directions
        // Dir 1: (+1, 0), opp = 3
        if (x + 1 < nx) {
          const nIdx = idx + 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o3 + idx] = g1;
            fxTotal += 2.0 * g1;
          } else if (nct === CELL_WALL) {
            fNext[o3 + idx] = g1;
          } else {
            fNext[o1 + nIdx] = g1;
          }
        }

        // Dir 3: (-1, 0), opp = 1
        if (x - 1 >= 0) {
          const nIdx = idx - 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o1 + idx] = g3;
            fxTotal -= 2.0 * g3;
          } else if (nct === CELL_WALL) {
            fNext[o1 + idx] = g3;
          } else {
            fNext[o3 + nIdx] = g3;
          }
        }

        // Dir 2: (0, +1), opp = 4
        if (y + 1 < ny) {
          const nIdx = idx + nx;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o4 + idx] = g2;
            fyTotal += 2.0 * g2;
          } else if (nct === CELL_WALL) {
            fNext[o4 + idx] = g2;
          } else {
            fNext[o2 + nIdx] = g2;
          }
        } else if (config.boundaryMode === 'wind-tunnel') {
          // Free-slip top wall (specular reflection)
          fNext[o4 + idx] = g2;
        }

        // Dir 4: (0, -1), opp = 2
        if (y - 1 >= 0) {
          const nIdx = idx - nx;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o2 + idx] = g4;
            fyTotal -= 2.0 * g4;
          } else if (nct === CELL_WALL) {
            fNext[o2 + idx] = g4;
          } else {
            fNext[o4 + nIdx] = g4;
          }
        } else if (config.boundaryMode === 'wind-tunnel') {
          // Free-slip bottom wall
          fNext[o2 + idx] = g4;
        }

        // Dir 5: (+1, +1), opp = 7
        if (x + 1 < nx && y + 1 < ny) {
          const nIdx = idx + nx + 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o7 + idx] = g5;
            fxTotal += 2.0 * g5;
            fyTotal += 2.0 * g5;
          } else if (nct === CELL_WALL) {
            fNext[o7 + idx] = g5;
          } else {
            fNext[o5 + nIdx] = g5;
          }
        } else if (x + 1 < nx && y + 1 === ny && config.boundaryMode === 'wind-tunnel') {
          fNext[o8 + (idx + 1)] = g5;
        }

        // Dir 6: (-1, +1), opp = 8
        if (x - 1 >= 0 && y + 1 < ny) {
          const nIdx = idx + nx - 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o8 + idx] = g6;
            fxTotal -= 2.0 * g6;
            fyTotal += 2.0 * g6;
          } else if (nct === CELL_WALL) {
            fNext[o8 + idx] = g6;
          } else {
            fNext[o6 + nIdx] = g6;
          }
        } else if (x - 1 >= 0 && y + 1 === ny && config.boundaryMode === 'wind-tunnel') {
          fNext[o7 + (idx - 1)] = g6;
        }

        // Dir 7: (-1, -1), opp = 5
        if (x - 1 >= 0 && y - 1 >= 0) {
          const nIdx = idx - nx - 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o5 + idx] = g7;
            fxTotal -= 2.0 * g7;
            fyTotal -= 2.0 * g7;
          } else if (nct === CELL_WALL) {
            fNext[o5 + idx] = g7;
          } else {
            fNext[o7 + nIdx] = g7;
          }
        } else if (x - 1 >= 0 && y - 1 < 0 && config.boundaryMode === 'wind-tunnel') {
          fNext[o6 + (idx - 1)] = g7;
        }

        // Dir 8: (+1, -1), opp = 6
        if (x + 1 < nx && y - 1 >= 0) {
          const nIdx = idx - nx + 1;
          const nct = cellType[nIdx];
          if (nct === CELL_SOLID) {
            fNext[o6 + idx] = g8;
            fxTotal += 2.0 * g8;
            fyTotal -= 2.0 * g8;
          } else if (nct === CELL_WALL) {
            fNext[o6 + idx] = g8;
          } else {
            fNext[o8 + nIdx] = g8;
          }
        } else if (x + 1 < nx && y - 1 < 0 && config.boundaryMode === 'wind-tunnel') {
          fNext[o5 + (idx + 1)] = g8;
        }
      }
    }

    // 2. Apply Inlet / Outlet / Moving Lid Boundary Conditions on fNext
    if (config.boundaryMode === 'lid-cavity') {
      // Top moving lid (Zou-He velocity BC: ux = uTarget, uy = 0)
      const y = ny - 1;
      for (let x = 1; x < nx - 1; x++) {
        const idx = y * nx + x;
        const f0 = fNext[o0 + idx];
        const f1 = fNext[o1 + idx];
        const f3 = fNext[o3 + idx];
        const f2 = fNext[o2 + idx];
        const f5 = fNext[o5 + idx];
        const f6 = fNext[o6 + idx];
        const rhoW = f0 + f1 + f3 + 2.0 * (f2 + f5 + f6);
        fNext[o4 + idx] = f2;
        fNext[o7 + idx] = f5 + 0.5 * (f1 - f3) - 0.5 * rhoW * uTarget;
        fNext[o8 + idx] = f6 - 0.5 * (f1 - f3) + 0.5 * rhoW * uTarget;
      }
    } else if (!rev) {
      // Standard left-to-right flow:
      // Left (x = 0): Zou-He velocity inlet (ux = uTarget, uy = 0)
      for (let y = 0; y < ny; y++) {
        const idx = y * nx;
        if (cellType[idx] !== CELL_INLET) continue;
        const f0 = fNext[o0 + idx];
        const f2 = fNext[o2 + idx];
        const f4 = fNext[o4 + idx];
        const f3 = fNext[o3 + idx];
        const f6 = fNext[o6 + idx];
        const f7 = fNext[o7 + idx];
        const rhoW = (f0 + f2 + f4 + 2.0 * (f3 + f6 + f7)) / (1.0 - uTarget);
        fNext[o1 + idx] = f3 + (2.0 / 3.0) * rhoW * uTarget;
        fNext[o5 + idx] = f7 - 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * uTarget;
        fNext[o8 + idx] = f6 + 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * uTarget;
      }
      // Right (x = nx - 1): Open zero-gradient / fixed-pressure outlet (Zou-He rho = 1.0)
      for (let y = 0; y < ny; y++) {
        const idx = y * nx + (nx - 1);
        if (cellType[idx] !== CELL_OUTLET) continue;
        const prev = idx - 1;
        // Copy unknown incoming populations from neighbor + weakly pin rho = 1.0
        const f0 = fNext[o0 + idx];
        const f2 = fNext[o2 + idx];
        const f4 = fNext[o4 + idx];
        const f1 = fNext[o1 + idx];
        const f5 = fNext[o5 + idx];
        const f8 = fNext[o8 + idx];
        const rhoOut = 1.0;
        const uxOut = -1.0 + (f0 + f2 + f4 + 2.0 * (f1 + f5 + f8)) / rhoOut;
        const clampedUx = Math.max(-0.05, Math.min(0.25, uxOut));
        // Non-reflecting open outlet: 92% zero-gradient Neumann + 8% gentle rho=1 pinning
        // Prevents acoustic pressure waves from reflecting back upstream into the test section
        fNext[o3 + idx] = 0.08 * (f1 - (2.0 / 3.0) * rhoOut * clampedUx) + 0.92 * fNext[o3 + prev];
        fNext[o7 + idx] = 0.08 * (f5 + 0.5 * (f2 - f4) - (1.0 / 6.0) * rhoOut * clampedUx) + 0.92 * fNext[o7 + prev];
        fNext[o6 + idx] = 0.08 * (f8 - 0.5 * (f2 - f4) - (1.0 / 6.0) * rhoOut * clampedUx) + 0.92 * fNext[o6 + prev];
      }
    } else {
      // Reverse right-to-left flow (for Tesla valve diodicity measurement):
      // Right (x = nx - 1): Zou-He velocity inlet (ux = -uTarget, uy = 0)
      for (let y = 0; y < ny; y++) {
        const idx = y * nx + (nx - 1);
        if (cellType[idx] !== CELL_INLET) continue;
        const f0 = fNext[o0 + idx];
        const f2 = fNext[o2 + idx];
        const f4 = fNext[o4 + idx];
        const f1 = fNext[o1 + idx];
        const f5 = fNext[o5 + idx];
        const f8 = fNext[o8 + idx];
        const rhoW = (f0 + f2 + f4 + 2.0 * (f1 + f5 + f8)) / (1.0 - uTarget);
        fNext[o3 + idx] = f1 + (2.0 / 3.0) * rhoW * uTarget;
        fNext[o7 + idx] = f5 + 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * uTarget;
        fNext[o6 + idx] = f8 - 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoW * uTarget;
      }
      // Left (x = 0): Zou-He pressure outlet (rho = 1.0)
      for (let y = 0; y < ny; y++) {
        const idx = y * nx;
        if (cellType[idx] !== CELL_OUTLET) continue;
        const next = idx + 1;
        const f0 = fNext[o0 + idx];
        const f2 = fNext[o2 + idx];
        const f4 = fNext[o4 + idx];
        const f3 = fNext[o3 + idx];
        const f6 = fNext[o6 + idx];
        const f7 = fNext[o7 + idx];
        const rhoOut = 1.0;
        const uxOut = 1.0 - (f0 + f2 + f4 + 2.0 * (f3 + f6 + f7)) / rhoOut;
        const clampedUx = Math.max(-0.25, Math.min(0.05, uxOut));
        fNext[o1 + idx] = 0.08 * (f3 + (2.0 / 3.0) * rhoOut * clampedUx) + 0.92 * fNext[o1 + next];
        fNext[o5 + idx] = 0.08 * (f7 - 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoOut * clampedUx) + 0.92 * fNext[o5 + next];
        fNext[o8 + idx] = 0.08 * (f6 + 0.5 * (f2 - f4) + (1.0 / 6.0) * rhoOut * clampedUx) + 0.92 * fNext[o8 + next];
      }
    }

    // Swap buffers
    const tmp = this.f;
    this.f = this.fNext;
    this.fNext = tmp;

    // Record force & dimensionless aerodynamic coefficients
    const signedFx = rev ? -fxTotal : fxTotal;
    this.lastFx = signedFx;
    this.lastFy = fyTotal;

    const qDyn = 0.5 * config.uInlet * config.uInlet * config.charLength;
    this.lastCd = qDyn > 1e-12 ? signedFx / qDyn : 0;
    this.lastCl = qDyn > 1e-12 ? fyTotal / qDyn : 0;

    // Sample Cl every 4 steps for Strouhal frequency estimation
    if ((this.stepCount & 3) === 0) {
      this.clHistory[this.clHistoryIdx] = this.lastCl;
      this.clHistoryIdx = (this.clHistoryIdx + 1) % this.clHistoryCap;
      if (this.clHistoryLen < this.clHistoryCap) this.clHistoryLen++;
    }

    this.stepCount++;
  }

  public computeVorticityAndDiagnostics(): void {
    const { nx, ny, ux, uy, rho, vorticity, cellType, config } = this;
    let maxSpd2 = 0;
    let enstrophySum = 0;
    let fluidCount = 0;

    for (let y = 1; y < ny - 1; y++) {
      const row = y * nx;
      for (let x = 1; x < nx - 1; x++) {
        const idx = row + x;
        const ct = cellType[idx];
        if (ct === CELL_SOLID || ct === CELL_WALL) {
          vorticity[idx] = 0;
          continue;
        }
        const dvdx = 0.5 * (uy[idx + 1] - uy[idx - 1]);
        const dudy = 0.5 * (ux[idx + nx] - ux[idx - nx]);
        const w = dvdx - dudy;
        vorticity[idx] = w;
        enstrophySum += w * w;
        fluidCount++;

        const s2 = ux[idx] * ux[idx] + uy[idx] * uy[idx];
        if (s2 > maxSpd2) maxSpd2 = s2;
      }
    }

    this.lastMaxSpeed = Math.sqrt(maxSpd2);
    this.lastMeanEnstrophy = fluidCount > 0 ? enstrophySum / fluidCount : 0;

    // Compute inlet-to-outlet pressure drop (delta P = cs^2 * (rho_in - rho_out))
    const rev = Boolean(config.reverseFlow);
    const xIn = rev ? nx - 4 : 3;
    const xOut = rev ? 3 : nx - 4;
    let rhoInSum = 0;
    let rhoInN = 0;
    let rhoOutSum = 0;
    let rhoOutN = 0;
    for (let y = 1; y < ny - 1; y++) {
      const iIn = y * nx + xIn;
      const iOut = y * nx + xOut;
      if (cellType[iIn] === CELL_FLUID) {
        rhoInSum += rho[iIn];
        rhoInN++;
      }
      if (cellType[iOut] === CELL_FLUID) {
        rhoOutSum += rho[iOut];
        rhoOutN++;
      }
    }
    const meanRhoIn = rhoInN > 0 ? rhoInSum / rhoInN : 1.0;
    const meanRhoOut = rhoOutN > 0 ? rhoOutSum / rhoOutN : 1.0;
    this.lastPressureDrop = (meanRhoIn - meanRhoOut) / 3.0;

    // Estimate Strouhal number from Cl(t) zero-crossings
    this.lastStrouhal = this.estimateStrouhal();
  }

  private estimateStrouhal(): number {
    const n = this.clHistoryLen;
    if (n < 96) return 0;

    // Extract ordered window of recent Cl samples (sampled every 4 steps)
    const vals = new Float32Array(n);
    const start = n < this.clHistoryCap ? 0 : this.clHistoryIdx;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      const v = this.clHistory[(start + i) % this.clHistoryCap];
      vals[i] = v;
      mean += v;
    }
    mean /= n;

    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = vals[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / n);
    if (std < 0.008) return 0; // Steady flow, no significant vortex shedding

    // Hann-windowed DFT over physical Strouhal band [0.04, 0.50]
    // Immune to high-frequency acoustic jitter that breaks zero-crossing detectors
    const dtSample = 4.0;
    const stMin = 0.04;
    const stMax = 0.50;
    const nBins = 92;
    let bestPower = 0;
    let bestSt = 0;

    for (let b = 0; b <= nBins; b++) {
      const st = stMin + (b / nBins) * (stMax - stMin);
      const freqPerStep = (st * this.config.uInlet) / Math.max(1, this.config.charLength);
      const omega = 2.0 * Math.PI * freqPerStep * dtSample;

      let re = 0;
      let im = 0;
      for (let i = 0; i < n; i++) {
        const win = 0.5 * (1.0 - Math.cos((2.0 * Math.PI * i) / (n - 1)));
        const y = (vals[i] - mean) * win;
        const angle = omega * i;
        re += y * Math.cos(angle);
        im -= y * Math.sin(angle);
      }
      const power = re * re + im * im;
      if (power > bestPower) {
        bestPower = power;
        bestSt = st;
      }
    }

    return bestSt;
  }

  public getTelemetry(): TelemetryPoint {
    const cdAbs = Math.abs(this.lastCd);
    return {
      step: this.stepCount,
      time: (this.stepCount * this.config.uInlet) / Math.max(1, this.config.charLength),
      cd: this.lastCd,
      cl: this.lastCl,
      ld: cdAbs > 1e-4 ? this.lastCl / this.lastCd : 0,
      fx: this.lastFx,
      fy: this.lastFy,
      pressureDrop: this.lastPressureDrop,
      maxSpeed: this.lastMaxSpeed,
      meanEnstrophy: this.lastMeanEnstrophy,
      strouhal: this.lastStrouhal,
    };
  }

  public probe(gx: number, gy: number): ProbeReading {
    const x = Math.max(0, Math.min(this.nx - 1, Math.round(gx)));
    const y = Math.max(0, Math.min(this.ny - 1, Math.round(gy)));
    const idx = y * this.nx + x;
    const vx = this.ux[idx];
    const vy = this.uy[idx];
    const r = this.rho[idx];
    const qDyn = 0.5 * this.config.uInlet * this.config.uInlet;
    const cp = qDyn > 1e-12 ? ((r - 1.0) / 3.0) / qDyn : 0;
    return {
      gx: x,
      gy: y,
      ux: vx,
      uy: vy,
      speed: Math.sqrt(vx * vx + vy * vy),
      rho: r,
      cp,
      vorticity: this.vorticity[idx],
      nuT: this.nuT[idx],
      cellType: this.cellType[idx],
    };
  }

  /**
   * Extract surface pressure coefficient Cp along the solid body boundary.
   */
  public getSurfaceCp(): SurfaceCpPoint[] {
    const { nx, ny, cellType, rho, config } = this;
    const qDyn = 0.5 * config.uInlet * config.uInlet;
    if (qDyn < 1e-12) return [];

    let minX = nx;
    let maxX = 0;
    let sumY = 0;
    let solidCount = 0;

    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        if (cellType[y * nx + x] === CELL_SOLID) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          sumY += y;
          solidCount++;
        }
      }
    }
    if (solidCount === 0 || maxX <= minX) return [];
    const meanY = sumY / solidCount;
    const spanX = maxX - minX;

    const points: SurfaceCpPoint[] = [];
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const idx = y * nx + x;
        if (cellType[idx] !== CELL_FLUID) continue;
        // Check if adjacent to CELL_SOLID
        if (
          cellType[idx + 1] === CELL_SOLID ||
          cellType[idx - 1] === CELL_SOLID ||
          cellType[idx + nx] === CELL_SOLID ||
          cellType[idx - nx] === CELL_SOLID
        ) {
          const cp = ((rho[idx] - 1.0) / 3.0) / qDyn;
          points.push({
            x,
            y,
            xNorm: Math.max(0, Math.min(1, (x - minX) / spanX)),
            cp,
            isUpper: y >= meanY,
          });
        }
      }
    }

    points.sort((a, b) => a.xNorm - b.xNorm);
    return points;
  }

  /**
   * Extract a vertical velocity profile slice u_x(y) at grid column gx.
   */
  public getCrossSection(gx: number): { yNorm: number; ux: number; uy: number; speed: number }[] {
    const x = Math.max(0, Math.min(this.nx - 1, Math.round(gx)));
    const out: { yNorm: number; ux: number; uy: number; speed: number }[] = [];
    for (let y = 0; y < this.ny; y++) {
      const idx = y * this.nx + x;
      const vx = this.ux[idx];
      const vy = this.uy[idx];
      out.push({
        yNorm: y / (this.ny - 1),
        ux: vx / Math.max(1e-6, this.config.uInlet),
        uy: vy / Math.max(1e-6, this.config.uInlet),
        speed: Math.sqrt(vx * vx + vy * vy) / Math.max(1e-6, this.config.uInlet),
      });
    }
    return out;
  }
}
