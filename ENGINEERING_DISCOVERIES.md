# Four design experiments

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
