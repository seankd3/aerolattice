# AeroLattice

**Real-time WebGPU + Lattice Boltzmann browser CFD workbench and evolutionary aerodynamic design studio.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0ea5e9?style=for-the-badge)](https://seankd3.github.io/aerolattice/)
[![Physics](https://img.shields.io/badge/Solver-D2Q9_TRT_+_Smagorinsky_LES-34d399?style=for-the-badge)](#physics-engine)

![AeroLattice Slotted CST Wing](docs/screenshots/slotted-cst-wing.png)

## Why AeroLattice?

Most browser fluid demos are non-physical game smoke ("Stable Fluids") with heavy numerical diffusion and no force integration. **AeroLattice** brings a quantitative, validated **Lattice Boltzmann Method (LBM)** CFD studio directly into the browser:

- **Quantitative Physics Core (`D2Q9 TRT + Smagorinsky LES`):** Two-Relaxation-Time collision ($\Lambda = 1/4$) for exact wall placement and high-Re stability, Smagorinsky subgrid-scale turbulence closure, Zou-He velocity inlets, non-reflecting convective outlets, and exact **Momentum Exchange Method (MEM)** lift/drag force integration.
- **WebGPU Compute + Zero-Dependency CPU Reference:** Native WGSL compute shaders run when `navigator.gpu` is available, with automatic fallback to a zero-allocation `Float32Array` SoA solver that runs identically in browsers and Node.js (enabling automated CI physics validation and headless evolutionary optimization).
- **Interactive Parametric CAD & Live Sketching:** Live sliders for NACA 4-digit airfoils, Kulfan CST multi-element slotted wings, bluff-body boat-tails & wake splitters, Coandă-cusp Tesla valves, and staggered hydrofoil pin-fin arrays — plus freehand obstacle painting/erasing while fluid flows in real time.
- **Aerospace-Grade Telemetry & Visualization:** Real-time $C_d(t)$, $C_l(t)$, $L/D$, Hann-windowed DFT Strouhal number $St$, inverted surface pressure coefficient ($-C_p$ vs $x/c$), movable cross-section wake velocity rake $u_x(y)/U_\infty$, point flow probe, RK2 smoke streamlines, velocity vectors, and 5 scientific colormaps (`Turbo`, `Coolwarm`, `Viridis`, `Inferno`, `Blueprint`).
- **Built-In Evolutionary Shape Optimizer:** Run a `(1+1)` adaptive Evolution Strategy directly in the browser or CLI to discover novel geometries that beat classical engineering baselines.

---

## Creative Engineering Discoveries

We used AeroLattice's evolutionary CFD engine to discover and verify **4 creative engineering designs** (all loadable as one-click interactive presets in the app — full report in [ENGINEERING_DISCOVERIES.md](ENGINEERING_DISCOVERIES.md)):

| Engineering Challenge | Classical Baseline | AeroLattice Evolved Design | Verified Gain |
| --- | --- | --- | --- |
| **1. Low-Re Micro-Airfoil** ($Re=800$) | NACA 0012 ($\alpha=12^\circ$) | Slotted CST Wing + Coandă Flap | **+40.4% peak $C_l$** (`1.058 → 1.486`) |
| **2. Bluff-Body Drag Reduction** ($Re=300$) | Bare Cylinder | Contoured Boat-Tail + Detached Splitter | **-10.2% system $C_d$** (`1.636 → 1.469`) |
| **3. Microfluidic Valve** ($Re=220$) | Straight-Baffle Tesla Valve | Curved Coandă-Cusp Fluidic Diode | **+20.7% Diodicity** (`0.834 → 1.007`) |
| **4. Liquid Cold Plate** ($Re=250$) | Staggered Circular Pin-Fins | Alternating Cambered Hydrofoil Lattice | **+62.0% Mixing/ΔP**, **-56.2% ΔP** |

<table>
  <tr>
    <td><img src="docs/screenshots/coanda-tesla-diode.png" alt="Coandă-Cusp Fluidic Diode" /></td>
    <td><img src="docs/screenshots/hydrofoil-pinfin.png" alt="Alternating Hydrofoil Pin-Fin Lattice" /></td>
  </tr>
</table>

---

## Physics Engine & Validation

AeroLattice ships with an automated CFD verification suite (`pnpm test` and `pnpm bench`):

- **Poiseuille Channel Flow ($Re=30$):** **0.72%** relative $L_2$ error against the exact analytical parabola.
- **Cylinder Cross-Flow ($Re=120$):** $C_{d,\text{mean}} = 1.563$, $C_{l,\text{amp}} = 0.415$, Strouhal number $St = 0.185$ via Hann-windowed DFT.
- **Lid-Driven Cavity ($Re=100$):** Reproduces primary vortex recirculation ($\min u/U_{\text{lid}} = -0.180$ on 64×64 vs Ghia et al. 1982 `-0.211`).
- **Airfoil Symmetry ($Re=350$):** NACA 0012 zero-lift at $0^\circ$ and antisymmetric lift at $\pm 8^\circ$.
- **High-Re Turbulence ($Re=5000$):** Unconditionally stable with active Smagorinsky eddy viscosity $\nu_t > 0$.

---

## Quick Start

```bash
git clone https://github.com/seankd3/aerolattice.git
cd aerolattice
pnpm install

# Launch the interactive browser CFD workbench
pnpm dev

# Run the physics validation test suite
pnpm test

# Print quantitative CFD benchmark accuracy report
pnpm bench

# Re-run all 4 evolutionary CFD design discovery campaigns
pnpm optimize
```

## Architecture

```text
src/
├── cfd/
│   ├── types.ts          # Solver config, telemetry, parametric CAD geometry types
│   ├── lbm-cpu.ts        # Reference D2Q9 TRT + Smagorinsky LES solver + MEM + DFT Strouhal
│   ├── lbm-webgpu.ts     # Native WGSL WebGPU compute solver + automatic CPU fallback
│   ├── geometry.ts       # NACA 4-digit, Kulfan CST, slotted flaps, Tesla valve, pin-fin CAD
│   ├── optimizer.ts      # (1+1) Adaptive Evolution Strategy shape optimizer
│   ├── colormaps.ts      # Scientific RGBA LUTs (Turbo, Coolwarm, Viridis, Inferno, Blueprint)
│   ├── renderer.ts       # High-FPS field renderer + RK2 smoke streamlines + vectors + HUD
│   └── presets.ts        # Benchmarks + 4 Baseline/Evolved creative discovery pairs
├── components/
│   ├── TelemetryCharts.tsx     # Live Cd/Cl history, -Cp(x/c), and wake slice u_x(y) plots
│   ├── ParametricCadPanel.tsx  # Live geometry-adaptive CAD parameter sliders
│   └── OptimizerPanel.tsx      # In-browser live evolutionary shape discovery UI
└── App.tsx               # 3-column dark aerospace engineering workbench
```

## License

MIT
