import { grids, preset, presets, wingDefaults, type Setup } from './model.ts';

// Shared bounds for the browser controls and the case-file contract.
export const controls = [
  ['pitch', 'Angle of attack', -14, 18, 0.5, '°'],
  ['sweep', 'Sweep', 0, 40, 1, '°'],
  ['span', 'Span', 20, 52, 1, ''],
  ['rise', 'Tip rise', 0, 10, 0.5, ''],
  ['thickness', 'Thickness', 12, 28, 1, '%'],
  ['camber', 'Camber', -3, 7, 0.5, '%'],
  ['twist', 'Tip washout', -6, 12, 0.5, '°'],
  ['taper', 'Tip chord', 30, 100, 1, '%'],
  ['re', 'Reynolds number', 40, 600, 10, ''],
  ['speed', 'Inlet speed', 0.035, 0.095, 0.005, ''],
] as const;
export type Parameter = (typeof controls)[number][0];
export function bounds(body: Setup['body'], key: Parameter) {
  if (key === 'thickness' && body !== 'wing') return [8, 22];
  const row = controls.find((r) => r[0] === key)!;
  return [row[2], row[3]];
}
export function applicable(body: Setup['body'], key: Parameter) {
  return (
    body === 'wing' ||
    key === 're' ||
    key === 'speed' ||
    (key === 'pitch' && (body === 'pod' || body === 'stl')) ||
    (key === 'thickness' && (body === 'sphere' || body === 'pod'))
  );
}
export function parseCase(input: unknown): Setup {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Expected a JSON case object');
  const x = input as Record<string, unknown>;
  if (typeof x.body !== 'string' || !Object.hasOwn(presets, x.body)) throw Error('Unknown or missing body');
  const body = x.body as Setup['body'];
  const c = preset(body);
  if (body === 'wing') Object.assign(c, wingDefaults);
  for (const [key, value] of Object.entries(x)) {
    if (key === 'body') continue;
    if (key === 'grid') {
      if (typeof value !== 'string' || !Object.hasOwn(grids, value)) throw Error('Invalid grid');
      c.grid = value as Setup['grid'];
      continue;
    }
    const row = controls.find((r) => r[0] === key);
    if (!row || !applicable(body, row[0])) throw Error('Unknown or inapplicable case parameter ' + key);
    const [min, max] = bounds(body, row[0]);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      throw Error(key + ' must be numeric in [' + min + ', ' + max + ']');
    c[row[0]] = value;
  }
  return c;
}
export function caseData(c: Setup) {
  const data: Record<string, string | number> = { body: c.body, grid: c.grid };
  for (const [k] of controls)
    if (applicable(c.body, k)) data[k] = c[k] ?? ((wingDefaults as Partial<Setup>)[k] as number);
  return data;
}
export function caseSchema() {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'AeroLattice 3D case v1',
    oneOf: (Object.keys(presets) as Setup['body'][]).map((body) => {
      const defaults = caseData(preset(body));
      return {
        type: 'object',
        required: ['body'],
        additionalProperties: false,
        properties: {
          body: { const: body },
          grid: { enum: Object.keys(grids), default: defaults.grid },
          ...Object.fromEntries(
            controls
              .filter(([key]) => applicable(body, key))
              .map(([key, title, , , , unit]) => {
                const [minimum, maximum] = bounds(body, key);
                return [
                  key,
                  {
                    type: 'number',
                    title: title + (unit ? ' (' + unit + ')' : ''),
                    minimum,
                    maximum,
                    default: defaults[key],
                  },
                ];
              }),
          ),
        },
      };
    }),
  };
}
