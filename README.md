# AeroLattice

[Open the workbench](https://seankd3.github.io/aerolattice/) · [Design experiments](ENGINEERING_DISCOVERIES.md) · [Raw campaign data](discoveries/campaign-results.json)

A two-dimensional wind tunnel, channel and cavity simulator that runs in your browser. Edit geometry, compare flow fields and test candidate designs. Computation and saved cases stay on your device.

![A developed cylinder wake, instantaneous forces and sampled velocity profile](docs/screenshots/wake.png)

## Try a controlled experiment

1. Open **Library → Slotted CST Wing**. Choose **Compare → Baseline NACA 0012**. Both shapes start from uniform flow using the working case's grid, fluid settings, direction and reference length.
2. Drag the white handle to compare A and B on one color scale. Click the field to pin a probe. The probe reads both simulations at the same cell. The slice tool moves the velocity profile.
3. Change the flap deflection. A keeps its original geometry. Both runs restart together, so a chart cannot mix measurements from different settings. The history selector shows drag, lift or pressure loss. The reported difference averages the last 120 paired samples at most, excluding step zero. Keep steps per frame constant for uniform sampling.
4. Use **Save** to keep B's inputs, including painted obstacles, in local browser storage. Reopening starts a new simulation. **Export** saves a PNG, the latest 600 sampled readings per case, or one row per grid cell in CSV. Coordinates start at the lower left.

## Studies

On a wing, **Studies → Angle sweep** evaluates six angles independently, from −4° to 16°. Each row averages lift and drag over the final quarter of the run, sampled every four steps. L/D uses the ratio of those means when drag is positive. Select a row to apply the angle or export the table.

Four seeded evolutionary searches explore slotted wings, bluff-body fairings, Tesla valves and pin fins. The panel identifies the starting geometry and grid. Studies run in a separate CPU worker. Canceling terminates the study. A finished study waits for you to load a result. Changes to the input design discard the active study.

## Reading the results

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

`pnpm wake` regenerates the opening restart and sampled history. `pnpm optimize` reruns four historical design searches and writes the campaign JSON.

## CPU checks

| Case | Observation |
| --- | --- |
| Channel, Re 30 | 0.72% relative L₂ shape error against a parabola scaled to the simulated maximum |
| Cylinder, Re 120, damping off | Mean Cd 1.750, lift half-range 0.726, St 0.205 |
| Same cylinder, damping on | Mean Cd 1.723, lift half-range 0.556, St 0.200 |
| Cavity, Re 100 | Minimum centerline horizontal speed ratio −0.180 on a 64 × 64 grid |

The [benchmark script](scripts/validate-benchmarks.ts) uses a 180 × 80 cylinder domain, 14-cell diameter, 5,000 startup steps and 800 readings spaced four steps apart. The change with damping illustrates sensitivity to boundaries. The test suite also checks mirrored lift, finite fields in a short high-Re run, restart continuity, spectrum sampling, geometry edits and paired exports.

## License

MIT
