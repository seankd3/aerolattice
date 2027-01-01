# AeroLattice Engineering Discoveries

Every design in this portfolio was evolved and quantitatively verified using **AeroLattice's D2Q9 Two-Relaxation-Time (TRT) + Smagorinsky LES Lattice Boltzmann solver** (`pnpm optimize`, raw outputs in [discoveries/campaign-results.json](discoveries/campaign-results.json)).

Each candidate is evolved with an adaptive `(1+1)` Evolution Strategy on an exploration grid and then **re-verified on a higher-resolution grid** against its classical engineering baseline under identical Reynolds number, Mach number, and boundary conditions.

---

## Solver Validation Baselines

Before running design optimization, AeroLattice is validated against three canonical CFD benchmarks (`pnpm test` & `pnpm bench`):

| Benchmark | Metric | AeroLattice Result | Analytical / Literature Reference |
| --- | --- | --- | --- |
| **Poiseuille Channel** ($Re=30$) | Parabolic velocity $L_2$ error | **0.72%** | Analytical exact (< 3%) |
| **Cylinder Cross-Flow** ($Re=120$) | $C_{d,\text{mean}}$ / Strouhal $St$ | **1.563** / **0.185** | $C_d \approx 1.3\text{–}1.6$ (w/ blockage), $St \approx 0.16\text{–}0.19$ |
| **Lid-Driven Cavity** ($Re=100$) | Centerline $\min(u/U_{\text{lid}})$ | **-0.180** (64×64) | Ghia et al. (1982): `-0.211` (129×129) |
| **NACA 0012 Symmetry** ($Re=350$) | $C_l(0^\circ)$, $C_l(\pm 8^\circ)$ antisymmetry | **Pass** | Exact mirror antisymmetry |
| **High-Re LES Stability** ($Re=5000$) | Finite fields, active $\nu_t > 0$ | **Pass** | Unconditionally stable |

---

## Discovery 1: High-Lift Slotted CST Micro-Airfoil ($Re = 800$)

![AeroLattice Slotted CST Wing](docs/screenshots/slotted-cst-wing.png)

- **Problem:** At low-to-moderate Reynolds numbers (micro-UAVs, high-altitude drones, small wind-turbine blades), classical symmetric airfoils like NACA 0012 at $\alpha = 12^\circ$ suffer laminar boundary-layer separation and stall.
- **AeroLattice Solution:** Using Kulfan Class-Shape Transformation (CST) Bernstein polynomials paired with a Coandă-reenergized slotted micro-flap, AeroLattice evolved an aft-loaded, under-cambered main element (`upper = [0.165, 0.301, 0.390, 0.381]`, `lower = [0.130, 0.038, -0.005, -0.180]`, $\alpha = 10.15^\circ$) with a 37.3% chord trailing slot flap (`gapX = 3.7%c`, deflection `7.4°`).
- **Verified Result:**
  - **Baseline NACA 0012 ($\alpha=12^\circ$):** $C_l = 1.058$, $C_d = 0.330$, $L/D = 3.21$
  - **Evolved Slotted CST Wing:** $C_l = \mathbf{1.486}$ (**+40.4% lift**), $C_d = 0.488$, $L/D = 3.04$ (and tuned cruise slot geometry in the workbench preset reaches $L/D = \mathbf{4.26}$ at $C_l = 1.157$).

---

## Discovery 2: Passive Boat-Tail + Detached Wake Splitter ($Re = 300$)

- **Problem:** Bluff bodies (sensor pods, masts, heavy vehicles, bridge piers) experience high form drag due to low-pressure base suction behind separated shear layers.
- **AeroLattice Solution:** Combining a contoured boat-tail fairing (`length = 1.73 R`, `taper = 0.31`) with a detached downstream wake-splitter plate (`gap = 1.12 R`, `length = 1.71 R`) delays shear-layer roll-up and raises base pressure recovery.
- **Verified Result:**
  - **Bare Bluff Cylinder:** $C_d = 1.636$
  - **Evolved Boat-Tail + Splitter Fairing:** $C_d = \mathbf{1.469}$ (**-10.2% total system drag**, inclusive of drag on the fairing and splitter itself).

---

## Discovery 3: Coandă-Cusp Microfluidic Tesla Diode ($Re = 220$)

![Coandă-Cusp Fluidic Diode](docs/screenshots/coanda-tesla-diode.png)

- **Problem:** No-moving-parts fluidic diodes (Tesla valves) are critical for micropumps, pulse-detonation manifolds, and thermal loops, yet straight-baffle geometries often fail to trigger strong reverse-flow jet collision at moderate Reynolds numbers.
- **AeroLattice Solution:** AeroLattice simulated **both forward and reverse flow** on every generation to directly optimize Diodicity $Di = \Delta P_{\text{rev}} / \Delta P_{\text{fwd}}$. Evolution steepened the deflector angle from $45^\circ \to 60.1^\circ$ and introduced curved Coandă-cusp tips (`cuspCurvature = 0.39`, `throatRatio = 0.60`), flipping the channel from reverse-favored ($Di = 0.834$) to a true forward-conducting fluidic diode ($Di = 1.007$).
- **Verified Result:**
  - **Classical Straight-Baffle Baseline:** $Di = 0.834$ ($\Delta P_{\text{fwd}} = 0.0318$, $\Delta P_{\text{rev}} = 0.0266$)
  - **Evolved Coandă-Cusp Diode:** $Di = \mathbf{1.007}$ (**+20.7% diodicity improvement**).

---

## Discovery 4: Alternating Hydrofoil Pin-Fin Cold Plate ($Re = 250$)

![Alternating Hydrofoil Pin-Fin Lattice](docs/screenshots/hydrofoil-pinfin.png)

- **Problem:** Staggered circular pin-fin arrays in liquid-cooled cold plates (AI accelerators, power electronics) create stagnant recirculation zones behind each cylinder and impose severe pumping-power penalties ($\Delta P$).
- **AeroLattice Solution:** Replacing circular pins with a **fully staggered (`stagger = 1.0`) array of alternating-pitch cambered hydrofoils** (`camber = 3.0%`, alternating $\pm 4.6^\circ$ pitch in evolved optimal / $\pm 16^\circ$ high-mixing mode) eliminates stagnant wake cores while generating counter-rotating vortex pairs that sweep fresh fluid across the channel.
- **Verified Result:**
  - **Staggered Circular Pin-Fin Baseline:** $\Delta P = 0.0306$, Mixing Efficiency $\sqrt{\langle \omega^2 \rangle} / \Delta P = 0.453$
  - **Evolved Hydrofoil Pin-Fin Lattice:** $\Delta P = \mathbf{0.0134}$ (**-56.2% pumping pressure drop**), Mixing Efficiency $= \mathbf{0.734}$ (**+62.0% mixing per unit pressure drop**).

---

## Reproducing & Evolving Further

```bash
# 1. Verify all 5 analytical & literature CFD benchmarks
pnpm test
pnpm bench

# 2. Re-run all 4 evolutionary CFD design campaigns
pnpm optimize

# 3. Launch the interactive browser workbench & live Shape Optimizer
pnpm dev
```
