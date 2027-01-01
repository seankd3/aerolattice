# Design experiments

## 3D wing search

The [ten runs](discoveries/wing-search.json) include a starting wing, six alternatives and three rechecks. The two best challengers **changed order** on the standard grid. The search maximized the ratio of mean lift to mean drag subject to mean Cl ≥ 0.12. Two draft cases missed the floor. No drift or flux gates were applied.

| Wing | Draft L/D | Standard L/D | Standard Cl | Standard Cd | First half L/D | Second half L/D |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Starting wing | 0.2894 | 0.3470 | 0.1916 | 0.5521 | 0.3535 | 0.3406 |
| 05 | **0.3537** | 0.3783 | 0.2268 | 0.5995 | 0.3838 | 0.3726 |
| 06 | 0.3437 | **0.3955** | 0.2302 | 0.5819 | 0.4072 | 0.3838 |

[Wing 06](examples/wing-06.json) combines 31° sweep, 3 units of tip rise, 1.5% camber, −6° washout and 22% thickness. Its lift-to-drag ratio on the standard grid was 14.0% higher than the starting wing's. Both lift and drag increased. The result is specific to this screen. Both finalists reached the washout bound. The ordering changed across grids, and the ratio fell during the measurement window in all three rechecks. Test longer runs, a larger tunnel, finer meshes and independent data before drawing physical conclusions.

The study held span, chord, taper, root incidence, inlet speed and Reynolds number fixed. It used the scales and windows below. The last two columns split the standard measurement window into two 256-step intervals. The archive retains the consecutive 32-step readings in the measurement window. The command below also saves every instantaneous force step.

```sh
./bin/aero optimize --case examples/wing.json --budget 7 --seed 17 --goal efficiency \
  --min-lift 0.12 --recheck standard --out wing-search
./bin/aero analyze --from wing-search --index 9 --blocks 2
```

## The two finalists on a third grid

[Wing 05](examples/wing-05.json) and [Wing 06](examples/wing-06.json) ran again on a 132 × 54 × 90 lattice. Each started from uniform flow and ran 3,072 steps. The [fine-grid record](discoveries/wing-fine.json) contains the final 768 steps as 24 consecutive 32-step means. Both wings have the same reference chord and planform area. The time window matches the original search.

| Grid | Wing 05 L/D | Wing 06 L/D | 06 minus 05 | Quarter leaders |
| --- | ---: | ---: | ---: | --- |
| Draft | 0.3537 | 0.3437 | −0.0101 | 05 in all four |
| Standard | 0.3783 | 0.3955 | +0.0173 | 06 in all four |
| Fine | 0.3983 | 0.4244 | +0.0261 | 06 in all four |

On fine, Wing 06 produced Cl 0.2501 and Cd 0.5892. Wing 05 produced Cl 0.2399 and Cd 0.6023. The choice of grid changes the efficiency ranking, even though each grid has a stable ordering over time. The efficiency gap also grew between the two finest resolutions. This study does not establish grid convergence. If the objective is lower drag alone, Wing 06 leads across all three grids.

[Explore the time blocks](https://seankd3.github.io/aerolattice/#evidence) or [reproduce the checks](docs/CLI.md#verify-a-design-decision). The initial wing was not rerun on fine.

## 3D swept wing at Re 140

The [six recorded simulations](discoveries/wingtips.json) compare three tip heights. The flat tip gave the highest ratio of mean lift to mean drag on both grids. The raised tips had less lift and more drag at this angle. This does not imply that raising a wingtip generally hurts efficiency.

| Tip rise | Draft Cd | Draft Cl | Draft L/D | Standard Cd | Standard Cl | Standard L/D |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 0.5148 | 0.1689 | 0.3281 | 0.5363 | 0.2044 | 0.3811 |
| 4 | 0.5493 | 0.1589 | 0.2894 | 0.5521 | 0.1916 | 0.3470 |
| 8 | 0.5610 | 0.1334 | 0.2378 | 0.5873 | 0.1717 | 0.2923 |

Each wing had 26° quarter-chord sweep, 9° root incidence, 3° washout, a 44-unit span and a 22-unit root chord. The centerline rises by the tip height times the sixth power of fractional semi-span. Only that height changed. All runs started in uniform flow at 0.075 lattice units per step. The draft grid used 66 × 27 × 45 cells and 1,536 steps. The standard grid used 88 × 36 × 60 cells and 2,048 steps. The averages cover the final quarter of each run (t* from about 5.24 to 6.98).

The ranking held in both halves of the measurement window. However, for the flat tip on the standard grid, L/D decreased from 0.3865 in the first half to 0.3757 in the second. Moving from draft to standard also changed the full-window result considerably. The thin tips span just a few cells, and the tunnel has periodic side boundaries. Longer runs, a larger domain and finer meshes are needed to assess convergence.

Run [the study script](scripts/tips.ts) with `pnpm tips` or open **Wingtip study** in the [3D tunnel](https://seankd3.github.io/aerolattice/). Each saved sample has the mean force coefficients over 32 consecutive steps as well as the last instantaneous reading.

## 2D design searches

The [recorded runs](discoveries/campaign-results.json) are short numerical screens. Each compares a baseline and a candidate on the same evaluation grid after a search on a coarser grid. The scores guide follow-up work. They do not establish physical performance, novelty or grid convergence.

## Slotted wing at Re 800

The candidate gained lift and lost efficiency. Mean lift coefficient rose from 1.058 to 1.486 while mean drag coefficient rose from 0.330 to 0.488. Lift divided by drag fell from 3.21 to 3.04. The two designs use different angles and planforms. A useful next experiment is a sweep at matched lift and reference length.

## Boat-tail and splitter at Re 300

Mean drag coefficient fell from 1.636 to 1.469. Both runs had almost zero fluctuating lift. This symmetric, short test cannot demonstrate suppression of vortex shedding. Repeat with a small offset and enough time to develop a vortex street before averaging.

## Tesla valve at Re 220

Reverse pressure loss divided by forward pressure loss rose from 0.834 to 1.007. The latter value is close to equal resistance in either direction. These endpoint readings provide little evidence of useful rectification. Compare longer time averages at matched flow rates.

## Pin fins at Re 250

Pressure loss fell from 0.03056 to 0.01337. Mean squared vorticity also fell, from 0.000192 to 0.0000964. The ratio of RMS vorticity to pressure loss improved because pressure loss fell faster. That ratio is a flow proxy. No scalar mixing or heat transfer was measured.

## Reproduction

The [campaign script](scripts/run-design-campaigns.ts) records the initial shapes, seeds, and grid settings. The JSON contains the selected geometries. The interactive presets are editable variants on different grids. Their live values need not equal this table.

| Study | Search grid | Evaluation grid | Nominal evaluation steps | Seed |
| --- | --- | --- | --- | --- |
| Wing | 130 × 64 | 200 × 96 | 700 | 101 |
| Fairing | 140 × 64 | 200 × 90 | 850 | 202 |
| Valve | 136 × 56 | 200 × 84 | 680 per direction | 303 |
| Fins | 136 × 56 | 200 × 84 | 680 | 404 |

The wing, fairing and fins use samples every four steps after a 72% warmup. The last batch may extend up to three steps past the nominal length. The valve uses endpoint pressure differences. For the original archived implementation see commit `d0c5ff4`. The current optimizer rejects nonpositive pressure losses instead of replacing them with a tiny positive denominator.
