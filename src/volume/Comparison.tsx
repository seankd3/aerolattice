import { ChevronsLeftRight, GitCompareArrows, Pin, X } from 'lucide-react';
import { presets, wingDefaults, type Setup } from './model.ts';
import { difference } from './compare.ts';
import type { Flow, Layers } from './flow.ts';
import type { ComparisonView } from './scene.ts';

export function describeCase(c: Setup) {
  if (c.body === 'wing') return 'Wing · ' + c.pitch + '° · rise ' + c.rise;
  if (c.file) return c.file.name + ' · ' + c.pitch + '°';
  if (c.body === 'empty') return presets[c.body];
  return presets[c.body] + ' · Ø ' + c.thickness + (c.body === 'pod' ? ' · ' + c.pitch + '°' : '');
}

export function PairBar({
  a,
  b,
  mode,
  switchView,
  pin,
  exit,
}: {
  a: Setup;
  b: Setup;
  mode: ComparisonView;
  switchView: (m: ComparisonView) => void;
  pin: () => void;
  exit: () => void;
}) {
  const defaults: Partial<Setup> = wingDefaults;
  const diffs =
    a.body === b.body
      ? (['pitch', 'sweep', 'span', 'rise', 'thickness', 'camber', 'twist', 'taper'] as const).filter(
          (k) => (a[k] ?? defaults[k]) !== (b[k] ?? defaults[k]),
        )
      : [];
  const label = (c: Setup) =>
    diffs.length && c.body === 'wing'
      ? diffs.map((k) => (k === 'rise' ? 'Tip rise' : k) + ' ' + (c[k] ?? defaults[k])).join(' · ')
      : describeCase(c);
  return (
    <div className="pair3">
      <div className="pairNames">
        <span title={'Reference · ' + label(a)}>
          <b>A</b> {label(a)}
        </span>
        <span title={'Editing · ' + label(b)}>
          <b>B</b> {label(b)}
        </span>
      </div>
      <div className="group">
        {(
          [
            ['wipe', 'Split'],
            ['delta', 'Difference'],
            ['candidate', 'B only'],
          ] as const
        ).map(([id, name]) => (
          <button key={id} onClick={() => switchView(id)} aria-pressed={mode === id}>
            {name}
          </button>
        ))}
      </div>
      <div className="group">
        <button title="Pin B as the new reference" onClick={pin}>
          <Pin />
          Pin B
        </button>
        <button title="Exit comparison" onClick={exit}>
          <X />
        </button>
      </div>
    </div>
  );
}

export function Divider({ value, move }: { value: number; move: (v: number) => void }) {
  return (
    <div className="divider3">
      <div className="rail" style={{ left: value * 100 + '%' }}>
        <div>
          <b>A</b>
          <ChevronsLeftRight />
          <b>B</b>
        </div>
      </div>
      <input
        aria-label="Comparison divider"
        type="range"
        min="0"
        max="100"
        step=".1"
        value={value * 100}
        onChange={(e) => move(+e.target.value / 100)}
      />
    </div>
  );
}
export function CompareButton({ active, toggle }: { active: boolean; toggle: () => void }) {
  return (
    <button title="Compare designs" aria-pressed={active} onClick={toggle}>
      <GitCompareArrows />
      <span>Compare</span>
    </button>
  );
}

export function PairProbe({ a, b, opts, i }: { a: Flow; b: Flow; opts: Layers; i: number }) {
  const scalar = opts.scalar;
  const value = (f: Flow) => (f.frame.mask[i] ? 'Solid' : f.sample(i, scalar).toFixed(4));
  const diff = difference(a, b, i, scalar);
  return (
    <>
      <div>
        {scalar} · A {value(a)}
      </div>
      <div>
        {scalar} · B {value(b)}
      </div>
      <div>Δ B − A &nbsp; {diff === null ? '—' : diff.toFixed(4)}</div>
    </>
  );
}
