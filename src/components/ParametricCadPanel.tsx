import React from 'react';
import type { GeometrySpec } from '../cfd/types.ts';

interface Props {
  geometries: GeometrySpec[];
  onChange: (next: GeometrySpec[]) => void;
}

export const ParametricCadPanel: React.FC<Props> = ({ geometries, onChange }) => {
  if (geometries.length === 0) {
    return <div className="desc-note">Use the brush above the flow field to add obstacles.</div>;
  }

  const g = geometries[0];
  const updateFirst = (nextFirst: GeometrySpec) => {
    onChange([nextFirst, ...geometries.slice(1)]);
  };

  if (g.kind === 'naca') {
    return (
      <div>
        <div className="control-row">
          <div className="control-label">
            <span>Angle of Attack (α)</span>
            <span className="control-val">{g.aoaDeg.toFixed(1)}°</span>
          </div>
          <input
            aria-label="Angle of attack"
            type="range"
            min={-18}
            max={22}
            step={0.5}
            value={g.aoaDeg}
            onChange={(e) => updateFirst({ ...g, aoaDeg: Number(e.target.value) })}
          />
        </div>
        <div className="control-row">
          <div className="control-label">
            <span>Max Camber (m)</span>
            <span className="control-val">{(g.m * 100).toFixed(1)}%</span>
          </div>
          <input
            aria-label="Maximum camber"
            type="range"
            min={0}
            max={0.09}
            step={0.005}
            value={g.m}
            onChange={(e) => updateFirst({ ...g, m: Number(e.target.value) })}
          />
        </div>
        <div className="control-row">
          <div className="control-label">
            <span>Thickness Ratio (t/c)</span>
            <span className="control-val">{(g.t * 100).toFixed(0)}%</span>
          </div>
          <input
            aria-label="Thickness ratio"
            type="range"
            min={0.06}
            max={0.24}
            step={0.01}
            value={g.t}
            onChange={(e) => updateFirst({ ...g, t: Number(e.target.value) })}
          />
        </div>
      </div>
    );
  }

  if (g.kind === 'cst') {
    return (
      <div>
        <div className="control-row">
          <div className="control-label">
            <span>Wing Pitch (α)</span>
            <span className="control-val">{g.aoaDeg.toFixed(1)}°</span>
          </div>
          <input
            aria-label="Wing pitch"
            type="range"
            min={-6}
            max={18}
            step={0.5}
            value={g.aoaDeg}
            onChange={(e) => updateFirst({ ...g, aoaDeg: Number(e.target.value) })}
          />
        </div>
        {g.flap && (
          <>
            <div className="control-row">
              <div className="control-label">
                <span>Slot Flap Deflection</span>
                <span className="control-val">{g.flap.deflectionDeg.toFixed(0)}°</span>
              </div>
              <input
                aria-label="Slot flap deflection"
                type="range"
                min={0}
                max={34}
                step={1}
                value={g.flap.deflectionDeg}
                onChange={(e) =>
                  updateFirst({
                    ...g,
                    flap: { ...g.flap!, deflectionDeg: Number(e.target.value) },
                  })
                }
              />
            </div>
            <div className="control-row">
              <div className="control-label">
                <span>Coandă Slot Gap</span>
                <span className="control-val">{(g.flap.gapX * 100).toFixed(1)}%c</span>
              </div>
              <input
                aria-label="Slot gap"
                type="range"
                min={0.01}
                max={0.1}
                step={0.005}
                value={g.flap.gapX}
                onChange={(e) =>
                  updateFirst({
                    ...g,
                    flap: { ...g.flap!, gapX: Number(e.target.value) },
                  })
                }
              />
            </div>
          </>
        )}
      </div>
    );
  }

  if (g.kind === 'bluff-fairing') {
    return (
      <div>
        <div className="control-row" style={{ display: 'flex', gap: 6 }}>
          <button
            className={`btn sm ${g.hasBoatTail ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() =>
              updateFirst({
                ...g,
                hasBoatTail: !g.hasBoatTail,
                boatTailLength: g.boatTailLength || 2.0,
              })
            }
          >
            Boat-Tail: {g.hasBoatTail ? 'ON' : 'OFF'}
          </button>
          <button
            className={`btn sm ${g.hasSplitter ? 'active' : ''}`}
            style={{ flex: 1 }}
            onClick={() =>
              updateFirst({
                ...g,
                hasSplitter: !g.hasSplitter,
                splitterGap: g.splitterGap || 1.5,
                splitterLength: g.splitterLength || 1.6,
              })
            }
          >
            Splitter: {g.hasSplitter ? 'ON' : 'OFF'}
          </button>
        </div>
        {g.hasBoatTail && (
          <div className="control-row">
            <div className="control-label">
              <span>Boat-Tail Length</span>
              <span className="control-val">{g.boatTailLength.toFixed(2)} R</span>
            </div>
            <input
              aria-label="Boat-tail length"
              type="range"
              min={0.6}
              max={3.4}
              step={0.1}
              value={g.boatTailLength}
              onChange={(e) => updateFirst({ ...g, boatTailLength: Number(e.target.value) })}
            />
          </div>
        )}
        {g.hasSplitter && (
          <div className="control-row">
            <div className="control-label">
              <span>Splitter Gap</span>
              <span className="control-val">{g.splitterGap.toFixed(2)} R</span>
            </div>
            <input
              aria-label="Splitter gap"
              type="range"
              min={0.4}
              max={3.0}
              step={0.1}
              value={g.splitterGap}
              onChange={(e) => updateFirst({ ...g, splitterGap: Number(e.target.value) })}
            />
          </div>
        )}
      </div>
    );
  }

  if (g.kind === 'tesla-valve') {
    return (
      <div>
        <div className="control-row">
          <div className="control-label">
            <span>Baffle Angle</span>
            <span className="control-val">{g.baffleAngleDeg.toFixed(0)}°</span>
          </div>
          <input
            aria-label="Baffle angle"
            type="range"
            min={30}
            max={74}
            step={1}
            value={g.baffleAngleDeg}
            onChange={(e) => updateFirst({ ...g, baffleAngleDeg: Number(e.target.value) })}
          />
        </div>
        <div className="control-row">
          <div className="control-label">
            <span>Coandă Cusp Curvature</span>
            <span className="control-val">{g.cuspCurvature.toFixed(2)}</span>
          </div>
          <input
            aria-label="Cusp curvature"
            type="range"
            min={0}
            max={1.4}
            step={0.05}
            value={g.cuspCurvature}
            onChange={(e) => updateFirst({ ...g, cuspCurvature: Number(e.target.value) })}
          />
        </div>
        <div className="control-row">
          <div className="control-label">
            <span>Baffle Length</span>
            <span className="control-val">{(g.baffleLength * 100).toFixed(0)}%H</span>
          </div>
          <input
            aria-label="Baffle length"
            type="range"
            min={0.34}
            max={0.65}
            step={0.01}
            value={g.baffleLength}
            onChange={(e) => updateFirst({ ...g, baffleLength: Number(e.target.value) })}
          />
        </div>
      </div>
    );
  }

  if (g.kind === 'pin-fin-array') {
    return (
      <div>
        <div className="control-row">
          <div className="control-label">
            <span>Pin-Fin Cross-Section</span>
          </div>
          <div className="segmented">
            {(['circle', 'diamond', 'hydrofoil'] as const).map((shape) => (
              <button
                key={shape}
                className={g.finShape === shape ? 'active' : ''}
                onClick={() => updateFirst({ ...g, finShape: shape })}
              >
                {shape}
              </button>
            ))}
          </div>
        </div>
        {g.finShape === 'hydrofoil' && (
          <>
            <div className="control-row">
              <div className="control-label">
                <span>Alternating Pitch (±α)</span>
                <span className="control-val">±{g.aoaDeg.toFixed(0)}°</span>
              </div>
              <input
                aria-label="Alternating pitch"
                type="range"
                min={0}
                max={28}
                step={1}
                value={g.aoaDeg}
                onChange={(e) => updateFirst({ ...g, aoaDeg: Number(e.target.value) })}
              />
            </div>
            <div className="control-row">
              <div className="control-label">
                <span>Hydrofoil Camber</span>
                <span className="control-val">{(g.camber * 100).toFixed(1)}%</span>
              </div>
              <input
                aria-label="Hydrofoil camber"
                type="range"
                min={0}
                max={0.1}
                step={0.005}
                value={g.camber}
                onChange={(e) => updateFirst({ ...g, camber: Number(e.target.value) })}
              />
            </div>
          </>
        )}
      </div>
    );
  }

  if (g.kind === 'cylinder') {
    return (
      <div className="control-row">
        <div className="control-label">
          <span>Cylinder Radius</span>
          <span className="control-val">{(g.radius * 100).toFixed(1)}%H</span>
        </div>
        <input
          aria-label="Cylinder radius"
          type="range"
          min={0.03}
          max={0.14}
          step={0.005}
          value={g.radius}
          onChange={(e) => updateFirst({ ...g, radius: Number(e.target.value) })}
        />
      </div>
    );
  }

  return null;
};
