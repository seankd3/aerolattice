# AeroLattice scientific CLI

Use Node 22 or newer. From the repository root run `pnpm install --frozen-lockfile`. Use `./bin/aero` on Unix or `node bin/aero` on any platform. The CLI runs the same local D3Q19 WebAssembly solver as the 3D browser. It needs no GPU, display, server or API key. The 2D experiments retain their own scripts.

## First experiment

```sh
./bin/aero help
./bin/aero schema > schema.json
./bin/aero benchmark
./bin/aero init --set grid=draft --set pitch=8 > wing.json
./bin/aero validate --case wing.json
./bin/aero run --case wing.json --dry-run
./bin/aero run --case wing.json --out trial --events \
  --max-flux 0.005 --min-time 3 --probe 43,13,22 --slice x=0.66 \
  --export vtk,stl,checkpoint > result.json
./bin/aero audit --from trial
./bin/aero analyze --from trial --warmup 1152 --blocks 6 --max-drift 0.02
./bin/aero resume --from trial/000/state.aero --steps 768 --warmup 0 --out longer
```

Output directories must be new and their parent must exist. A failed numerical limit still saves the measurements. The example limits illustrate a screening rule. Choose tolerances for the physical question and check sensitivity to the averaging interval. A short smoke test can use `--steps 32 --warmup 0`. Expect startup warnings.

## Agent contract

Each invocation writes one JSON document to stdout. Use `--pretty` for indentation. `init` emits the case itself for direct piping. Other responses include `api` and `ok`. Successful command responses also include `command`. Errors contain `error.code` and `error.message`. Inspect the numeric process exit status even if the JSON parses.

| Exit | Meaning |
| --- | --- |
| 0 | Command completed and any requested gates passed |
| 1 | Solver or runtime failure |
| 2 | Invalid input, unsupported flag or preflight error |
| 3 | Numerical gate failed, benchmark failed, no eligible design or verification did not meet the target |
| 4 | Checkpoint or artifact integrity check failed |

- `help COMMAND` lists accepted flags. `schema` returns the same catalog plus a Draft 2020-12 JSON Schema under `caseSchema`. Case inputs use a required `body` and optional properties with defaults. Unknown fields, inapplicable parameters, nonfinite numbers and invalid bounds are errors.
- Supply `--case -` for stdin. Repeat `--set key=value` for overrides. A missing case defaults to the standard wing. Use `--set body=stl --mesh part.stl` with run or validate for a closed mesh. The import fits it to the browser envelope. The original STL is copied into the output. Inspect the voxel mask for lost features.
- `--dry-run` checks known geometry and reports upper bounds on run counts and lattice cell updates. Future adaptive shapes depend on previous results. `--events` streams start, progress and complete events as JSON Lines to stderr. Progress steps are relative to the segment. Indexes are zero-based.
- A run report includes resolved inputs, reference scales, grid, viscosity, relaxation time, inlet Mach, solid cell count, mask and final field hashes, averaging window, force statistics, sampled diagnostics, last reading, warnings and gate violations. `engine.sha256` identifies the solver binary. Keep the checkout revision with the experiment for host code provenance.
- `--out` creates an experiment report, a SHA-256 manifest and numbered run folders. Each folder contains case.json, report.json, forces.csv and history.json. Optional exports include field.vtk, surface.stl, slice.csv and state.aero. The manifest is written last. An interrupted run can leave partial files. Check the returned manifest digest against your own retained digest before trusting a transferred directory. Checksums alone do not authenticate the author.
- `audit` checks listed files against the manifest and reports whether the local solver matches. `analyze` audits first, then recalculates an existing run using `--index`, a new warmup and optional new gates. A previous gate is only reapplied if you specify it again.
- `--probe x,y,z` reads a final cell at zero-based lattice indices. Solid cells return only coordinates and a mask flag. Repeat for multiple probes. Slice fractions span the first to last cell center. VTK includes velocity, density, pressure coefficient, normalized Q and solids. X points downstream, Y up and Z spanwise.

## Compare, sweep and search

```sh
./bin/aero init --case examples/wing.json --set rise=0 > flat.json
./bin/aero compare --case examples/wing.json --against flat.json --out paired
./bin/aero sweep --case examples/wing.json --vary pitch=5,9,13 --vary rise=0,4 \
  --goal drag --min-lift 0.12 --out polar
./bin/aero refine --case examples/wing.json --grids draft,standard --out mesh-study
./bin/aero optimize --case examples/wing.json --seed 17 --budget 7 \
  --goal efficiency --min-lift 0.12 --recheck standard --out search
```

**Compare** starts both built-in bodies from uniform flow with matching grid, speed and Reynolds setting. A supplies the reference area and length to both. Differences are B minus A. **Sweep** takes a Cartesian product of distinct numeric inputs, up to 128 cases. Each uses its own native reference. Changing the size, speed or Reynolds number may change normalization or elapsed dimensionless time. Use compare for a fixed reference.

**Refine** runs at increasing resolutions. The first grid sets the steps and warmup. Both scale with grid density to preserve dimensionless time at fixed lattice speed and Reynolds number. Inexact step ratios are rejected. Differences are finer minus preceding coarser values. Grid agreement alone cannot establish a converged solution.

**Optimize** includes the original wing in the budget. It samples sweep, tip rise, camber, tip washout and thickness using a seeded Halton sequence with rounding to the control increments. It keeps planform area, incidence and flow fixed. After the first 65% of challengers, rounded up, it samples within 17.5% of each parameter's full range around the best eligible result, clipped to bounds. Without an eligible design it continues global exploration.

Ranking requires positive mean drag, the lift floor and all requested gates. Efficiency maximizes mean Cl divided by mean Cd, lift maximizes mean Cl and drag maximizes negative mean Cd. The Pareto set retains eligible designs unmatched on both higher lift and lower drag. With `--recheck`, the baseline and up to two eligible challengers run again on a finer grid. Inspect `recheck.screened` for their original indexes. `best` is a global run index on the final grid or null. A failed gate on any run still sets exit 3. Inspect the full results before using best.json.

## Verify a design decision

**Review without rerunning.** The archived search and two subsequent fine-grid simulations make a regression test for agents. The first command below should exit 3 with `verdict: "reversed"` and a null winner. The second should exit 0. Both read the same six matched simulations, evaluated for different objectives.

```sh
./bin/aero review --from discoveries/wing-search.json --include discoveries/wing-fine.json \
  --index 5 --candidate 6 --goal efficiency --pretty
./bin/aero review --from discoveries/wing-search.json --include discoveries/wing-fine.json \
  --index 5 --candidate 6 --goal drag --expect B
```

**Run new cases.** Use two different built-in wings with the same root incidence, inlet speed and Reynolds number. A sets the force reference. The grid list overrides both stored grids. The default is draft and standard. Add fine for a six-run study. Start with a cost estimate.

```sh
./bin/aero verify --case examples/wing-05.json --against examples/wing-06.json \
  --grids draft,standard,fine --dry-run
./bin/aero verify --case examples/wing-05.json --against examples/wing-06.json \
  --grids standard,fine --goal efficiency --min-lift 0.12 --expect B --events --out check
./bin/aero review --from check --margin 0.01
```

The first grid sets the time plan. Steps and warmup scale with grid density. The measurement count must divide into four equal blocks on each grid. Each block uses all instantaneous samples and computes L/D as the ratio of its means. For lift and efficiency, advantage is B minus A. For drag, advantage is A minus B. A positive advantage always favors B.

| Verification result | Interpretation |
| --- | --- |
| `consistent` | One wing leads in every full window and every quarter of at least two matched grids, with no blocking issues. |
| `reversed` | Opposite wings lead beyond the margin on different grids. |
| `inconclusive` | Evidence is insufficient, too close, time-sensitive or disqualified by a limit. |

- Inspect `verification.winner`, `levels`, `issues` and `skipped`. The lead must strictly exceed `--margin` in objective units, with a numerical tie floor of 1e-12. If supplied, `--min-lift` must hold for both wings in every block and full window. The check also withholds a winner for startup, fewer than 64 measured steps, nonpositive drag, sampled Mach above 0.3 or a failed recorded gate. Four blocks reveal time variation. They are not independent confidence intervals.
- Without `--expect`, either consistent winner passes. With `--expect B`, even a consistent A win returns exit 3. Invalid cases, mismatched flow, incompatible scales, restarted segments, unequal dimensionless windows and duplicate design/grid pairs fail as input errors. Only common grids count. Unpaired levels appear in `skipped`.
- `review` accepts a results directory, one experiment JSON or stdin. Use `--include` for a second input. Directories are audited and the means are recomputed from the force trace. Standalone JSON is checked for internal consistency only. The original archived search has consecutive 32-step means that exactly tile each quarter. Older files without sufficient time information cannot produce a consistent verdict.
- `--index` and `--candidate` refer to run indexes in the concatenated inputs. They identify the designs across grids. A saved verification supplies the default pair and criteria. Otherwise the defaults are 0 and 1, efficiency, zero margin and no lift floor. Override the options to retest a decision. The optional `--expect` is specific to each invocation.
- A rechecked optimization also reports `recheck.verification` for the top two eligible rechecked designs, when available. The search still returns its final-grid ranking and best.json. Use a separate `review` as the decision gate. The [browser grid study](https://seankd3.github.io/aerolattice/#evidence) can open experiment.json and export a portable study for the same check.

## Measurement and restart rules

The default run uses 1,536, 2,048 or 3,072 steps on draft, standard or fine. Warmup defaults to the first three quarters. Time is t* = step × U / L. The measurement interval is open on the left and closed on the right. The force trace contains every step, including warmup. Summary statistics use instantaneous coefficients after warmup. The separate history samples every `--stride` steps (1 to 32) and always includes the final step. Its Cd, Cl and Cs are rolling means over up to 32 steps.

- SD uses the population formula. Split drift is the second half mean minus the first, dropping the middle step for odd windows. `--max-drift` checks the largest absolute drift across all three coefficients and fails for a one-step window. `analyze --blocks N` reports contiguous equal-size block means and their population spread. Correlated blocks cannot be treated as independent samples without further checks.
- `--max-flux` checks the peak absolute sampled mass imbalance normalized by nominal inlet mass flow. Sampled peak Mach and flux can miss excursions. Use stride 1 for every step. `--min-time` checks absolute t* at the start of measurement. With no gates the status is unchecked. Passing a gate does not establish force accuracy.
- **Import** in the 3D browser accepts a JSON case or a .aero checkpoint. JSON starts from uniform flow. A checkpoint opens paused at its saved step. **Export** offers a JSON setup and, after the first step of a single built-in model, a restart for the CLI. Browser checkpoint exchange needs HTTPS or localhost for Web Crypto.
- A checkpoint contains the kernel identifier, case, recent diagnostics, all 19 populations per cell, force ring and macroscopic field. It is checksummed and uses little-endian float32 arrays. Resume preserves the absolute clock and rolling force history. Steps and warmup apply to the new segment alone. Keep both directories to preserve earlier raw data.
- `benchmark` tests an empty tunnel and periodic shear-wave attenuation against viscous decay. See [the solver notes](../README.md#how-the-3d-tunnel-works) for reference conventions and limitations. The built-in tunnel uses a small domain and voxelized geometry. Independent validation is still needed for engineering use.
