# AeroLattice

[Open the workbench](https://seankd3.github.io/aerolattice/) · [Scientific CLI](docs/CLI.md) · [Design experiments](ENGINEERING_DISCOVERIES.md) · [Raw campaign data](discoveries/campaign-results.json)

AeroLattice runs a **3D wind tunnel** and a [2D CFD workbench](https://seankd3.github.io/aerolattice/#2d) in the browser. The solver, imported parts and saved cases stay on your device. Switching workspaces or reloading the page ends the current simulation.

![Swept wing with streamlines integrated through the 3D velocity field](docs/screenshots/3d.png)

## Automate a 3D study

Run the [scientific CLI](docs/CLI.md) locally with Node 22 or newer and pnpm. Every command returns JSON. Use the schema for agent discovery, run an analytical check, then plan a search without starting the simulation.

```sh
pnpm install --frozen-lockfile
./bin/aero schema
./bin/aero benchmark
./bin/aero optimize --case examples/wing.json --budget 7 --recheck standard --dry-run
```

Remove `--dry-run` and add `--events --out study` to run it. The [recorded search](discoveries/wing-search.json) shows why resolution matters. The two leading wings exchanged places on the finer grid. [Read the measurements](ENGINEERING_DISCOVERIES.md#3d-wing-search) or import [the leading case](examples/wing-06.json) into the browser.

Use **Import** for STL, JSON inputs or a .aero restart. **Export** can send a single built-in simulation back to the CLI. The checkpoint preserves the field, force history and solver state. A JSON case saves only inputs. The CLI supports probes, slices, grid studies, controlled comparisons, parameter sweeps, quality limits and offline reanalysis.

## Does the winner change with resolution?

Open the [interactive grid study](https://seankd3.github.io/aerolattice/#evidence). The two finalists from the search traded places. Wing 05 led on draft. Wing 06 led on standard and fine. Each held its lead in every quarter of the respective measurement window. Changing the objective to drag gives a different answer. Wing 06 had lower drag on all three grids.

![Matched grid study comparing Wing 05 and Wing 06 in each time block](docs/screenshots/grid-study.png)

- Pick A and B, choose a metric and set a minimum lead or lift floor. The bars show which wing led in each time block. Expand **Measurement details** for force coefficients, peak flux imbalance, Mach and drift.
- Choose **Compare in 3D** to start that pair in the tunnel on the selected grid. Edit B, then open **Grid study** and choose **Run 4 cases** for new draft and standard simulations. Include fine to run all six. Each run starts from uniform flow. Closing the study cancels active calculations. The last displayed results stay available in the current page session.
- **Save JSON** takes a study back to the CLI. **Open JSON** accepts a CLI experiment or saved browser study. You can also run the [agent checks](docs/CLI.md#verify-a-design-decision) entirely offline.

## Fly through a wake

1. Drag to orbit, scroll or pinch to zoom and use **F** to fit the tunnel. The opening swept wing resumes from step 2,400. **Reset** starts with uniform flow. The solver can also run from scratch if the optional 11 MB restart is unavailable.
2. The opening view colors the smooth model by estimated **Pressure Cp**. Choose **No surface** to hide the wake. Turn on **Slice**, select **X** and move the plane behind the wing. Click the plane to read a cell. Try **Streamwise curl** and **Front** to see rotation in the wake.
3. Edit the angle, sweep, span, thickness or tip rise. Under **Wing profile**, change the camber, tip washout or tip chord. Each edit starts a new run. **Voxels** shows the solid cells used by the solver. Thin features can disappear on the draft grid.
4. Open **Wingtip study** to compare three tip heights on the same wing. Explore the supplied runs on two grids, or run your own. Click a result to load it. Download the settings and measurements as JSON.
5. **Import** accepts closed ASCII and binary meshes up to 8 MB and 100,000 triangles. Orient the part with X downstream, Y up and Z across the tunnel. Imports are centered and uniformly fitted. Inspect the voxels because the scanline check cannot detect every mesh defect.
6. **Save** stores the inputs for built-in models in this browser. **Export** writes the surface as STL, the current view as PNG, up to 240 sampled readings as CSV or a binary VTK volume with velocity, density, Cp, normalized Q and the solid mask. VTK uses cell centers in lattice units, starting at the first cell. STL uses standard-grid units. Importing an exported part fits it to the import envelope again.

## Compare designs in 3D

1. Choose **Compare**. From the opening wing you get a flat reference tip (A) and the raised tip (B) at step 2,401. This downloads another 11 MB restart on demand. If either restart is unavailable, both cases start together from uniform flow. On a custom model, the current geometry becomes A and B starts as a copy.
2. Edit B or import a new STL. Both solvers restart together. A keeps its geometry. The working grid, inlet speed and Reynolds setting apply to both cases. A sets the reference length for viscosity, dimensionless time and curl, and the area for force coefficients. This makes the force comparison consistent even if B has a different span. Exiting comparison starts a new B run with its own reference values.
3. Drag the divider while rotating or zooming. Both views share the same camera. The dashed orange trace shows A and the solid teal trace shows B. Hover over a chart to inspect the same step across all four measurements. Use **Pin B** to make the candidate the reference for another experiment.
4. Choose **Difference** for B minus A. Select **Speed / U** and **Front** to examine the wake. The plane omits cells inside either model. Its summary gives two area means and the largest absolute cell difference. Click the plane for both local values and their signed difference. The slice CSV preserves cell coordinates, values and solid masks. Blank entries indicate excluded samples.
5. **Export** offers both volume files and a CSV with paired force histories, reference dimensions and deltas. A single 32-step mean can change as the wake develops. Compare longer windows at multiple resolutions before choosing a design.

![Same-time speed difference behind two wings, with a probe and paired charts](docs/screenshots/difference.png)

### Read the flow surfaces

- **Wake** draws the contour where downstream velocity divided by inlet speed equals the slider value. It includes low-speed regions around the body. Interpolation uses zero velocity in solids. This is a velocity threshold, independent of the color scale on the streamlines.
- **Vortices** draws a positive Q threshold. Q* is −½ trace((∇u)²) × (L/U)². Positive values indicate local rotation exceeding strain. The solver uses centered differences and wraps the periodic axes. At the open faces and on stencils touching solids the diagnostic is set to zero. Near those boundaries the contour can be truncated. A contour alone does not establish a coherent vortex.
- The [surface tests](tests/compare.test.ts) check solid rotation, pure shear, planar strain, and interpolation on a known plane. They also check the reference scaling and paired exports.

## How the 3D tunnel works

- The [D3Q19 kernel](src/volume/lattice.c) runs in WebAssembly on a worker. It uses single-precision distributions, two relaxation times, halfway bounce-back and momentum exchange. The inlet prescribes incoming equilibrium populations. The outlet extrapolates incoming populations. The four lateral faces are periodic. WebGL 2 renders the field.
- The grid ranges from 66 × 27 × 45 to 132 × 54 × 90. The reference length L is the wing root chord, sphere diameter, pod length or a fixed 32 standard cells for imports. Viscosity is U L / Re. Dimensionless time is step × U / L. MLUPS measures millions of lattice site updates per second in the solver and excludes rendering.
- Drag, lift and side force are along X, Y and Z. Divide force by ½ U² A at unit reference density. A is the wing planform, a circle based on the sphere or pod diameter parameter, or L² for imports. The display averages the latest 32 steps or all steps so far. CSV also includes the instantaneous value at each sampled step. Flux imbalance is inlet minus outlet mass flow divided by nominal inlet mass flow. Startup marks t* < 3. Later readings can still change.
- Streamlines integrate the instantaneous velocity field using midpoint steps. The colored pulses illustrate travel along each curve. The smooth surface uses a weighted estimate from neighboring fluid cells. Cp uses a density reference of one. Vorticity uses centered differences, including zero velocity at solids. Colors clip at the legend limits.
- The [3D tests](tests/volume.test.ts) check equilibrium, viscous decay along the span, sphere symmetry, force sampling, restart continuity, mesh exchange and volume output. The shear wave retained 0.977124 of its amplitude over 60 steps against an analytical 0.977234. This checks diffusion in a periodic box. It does not establish wing force accuracy.

Use this for exploring designs. Blockage, periodic neighbors, outlet reflections, transient forces and the stair-stepped solid boundary all matter. The 3D solver has no turbulence model. Check grid and domain sensitivity, averaging windows and independent measurements before making engineering decisions.

## 2D workbench

![A developed cylinder wake, instantaneous forces and sampled velocity profile](docs/screenshots/wake.png)

### Try a controlled experiment

1. Switch to **2D**. Open **Library → Slotted CST Wing**. Choose **Compare → Baseline NACA 0012**. Both shapes start from uniform flow using the working case's grid, fluid settings, direction and reference length.
2. Drag the white handle to compare A and B on one color scale. Click the field to pin a probe. The probe reads both simulations at the same cell. The slice tool moves the velocity profile.
3. Change the flap deflection. A keeps its original geometry. Both runs restart together, so a chart cannot mix measurements from different settings. The history selector shows drag, lift or pressure loss. The reported difference averages the last 120 paired samples at most, excluding step zero. Keep steps per frame constant for uniform sampling.
4. Use **Save** to keep B's inputs, including painted obstacles, in local browser storage. Reopening starts a new simulation. **Export** saves a PNG, the latest 600 sampled readings per case, or one row per grid cell in CSV. Coordinates start at the lower left.

### Studies

On a wing, **Studies → Angle sweep** evaluates six angles independently, from −4° to 16°. Each row averages lift and drag over the final quarter of the run, sampled every four steps. L/D uses the ratio of those means when drag is positive. Select a row to apply the angle or export the table.

Four seeded evolutionary searches explore slotted wings, bluff-body fairings, Tesla valves and pin fins. The panel identifies the starting geometry and grid. Studies run in a separate CPU worker. Canceling terminates the study. A finished study waits for you to load a result. Changes to the input design discard the active study.

### Reading the results

- The opening cylinder resumes from a [CPU restart](scripts/wake.ts) at step 9,040. Reset starts from uniform flow. The moving-lid cavity starts at rest. Space toggles playback outside form controls.
- The solver uses D2Q9 two-relaxation-time lattice Boltzmann collision, optional Smagorinsky viscosity, bounce-back at solids, and momentum exchange for body forces. WebGPU runs when available. Choose CPU to use the reference implementation. The interface, simulation and study have separate execution threads.
- Inputs use lattice units. The reference length stays fixed during geometry edits. Time t* is step × U / L. Drag and lift use ½U²L at unit reference density. Pressure drop uses mean density three cells inside each open end. Surface Cp groups samples by position above or below the body's mean height and uses projected horizontal span. Multiple bodies share that reference.
- Grid mode shows the discrete obstacle mask. Other views interpolate the field and can show a smooth cylinder outline. Streamlines follow instantaneous velocity. Particles track the changing velocity field. Both are visual aids.
- The cylinder preset uses optional inlet damping. A strip up to 18 cells wide relaxes distributions toward uniform inflow. The outlet blends extrapolation with a pressure correction. Reflections and domain blockage still affect forces.
- St is a Hann-windowed estimate from lift samples using their lattice timestamps. A dash means the signal is insufficient or the peak is unresolved. The detector requires two periods in the window. Startup forces may be large. The startup label uses t* < 3 and is not a convergence test.

These are exploratory 2D calculations. Check multiple resolutions, domain sizes and averaging windows before drawing conclusions. No heat transport, structural response or three-dimensional turbulence is simulated.

## Local development

Use Node 22 and pnpm. Run these commands from the project root.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm build
pnpm test
pnpm bench
```

The compiled 3D kernel is checked in. Run `pnpm wasm` with Clang and wasm-ld to rebuild it. After kernel or preset changes, use `pnpm wing` and `pnpm wing --flat` to regenerate the two 3D restarts and `pnpm tips` for the [matched wingtip experiments](discoveries/wingtips.json). The experiments average consecutive 32-step blocks over the last quarter of each run. Grid spacing and step count scale together to match dimensionless time.

`pnpm wake` regenerates the 2D restart and sampled history. `pnpm optimize` reruns four historical design searches and writes the campaign JSON.

## 2D CPU checks

| Case | Observation |
| --- | --- |
| Channel, Re 30 | 0.72% relative L₂ shape error against a parabola scaled to the simulated maximum |
| Cylinder, Re 120, damping off | Mean Cd 1.750, lift half-range 0.726, St 0.205 |
| Same cylinder, damping on | Mean Cd 1.723, lift half-range 0.556, St 0.200 |
| Cavity, Re 100 | Minimum centerline horizontal speed ratio −0.180 on a 64 × 64 grid |

The [benchmark script](scripts/validate-benchmarks.ts) uses a 180 × 80 cylinder domain, 14-cell diameter, 5,000 startup steps and 800 readings spaced four steps apart. The change with damping illustrates sensitivity to boundaries. The test suite also checks mirrored lift, finite fields in a short high-Re run, restart continuity, spectrum sampling, geometry edits and paired exports.

## License

MIT
