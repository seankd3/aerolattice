export const CELL_FLUID = 0;
export const CELL_SOLID = 1; // Aerodynamic body (forces integrated)
export const CELL_WALL = 2;  // Domain / channel wall (no-slip, excluded from body force)
export const CELL_INLET = 3;
export const CELL_OUTLET = 4;

export type BoundaryMode = 'wind-tunnel' | 'channel' | 'lid-cavity';

export type FieldMode =
  | 'velocity'
  | 'vorticity'
  | 'pressure'
  | 'schlieren'
  | 'turbulence';

export type ColormapName =
  | 'turbo'
  | 'viridis'
  | 'inferno'
  | 'coolwarm'
  | 'blueprint';

export interface SolverConfig {
  nx: number;
  ny: number;
  uInlet: number;        // Lattice inlet speed (0.03 - 0.12 for low-Mach stability)
  reynolds: number;      // Target Reynolds number based on charLength
  charLength: number;    // Reference length L_ref in lattice cells
  boundaryMode: BoundaryMode;
  smagorinskyC: number;  // LES Smagorinsky constant (0 = pure laminar DNS, 0.14 = standard LES)
  dampInlet?: boolean; // Relax an upstream strip toward uniform inflow
  reverseFlow?: boolean; // If true, inlet is on right and outlet on left (for Tesla valve diodicity)
}

export interface TelemetryPoint {
  step: number;
  time: number;
  cd: number;
  cl: number;
  ld: number;
  fx: number;
  fy: number;
  pressureDrop: number;
  maxSpeed: number;
  meanEnstrophy: number;
  strouhal: number;
}

export interface SurfaceCpPoint {
  x: number;
  y: number;
  xNorm: number; // 0..1 along body chord
  cp: number;
  isUpper: boolean;
}

export interface ProbeReading {
  gx: number;
  gy: number;
  ux: number;
  uy: number;
  speed: number;
  rho: number;
  cp: number;
  vorticity: number;
  nuT: number;
  cellType: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface NacaParams {
  kind: 'naca';
  cx: number;       // Normalized 0..1 X center
  cy: number;       // Normalized 0..1 Y center
  chord: number;    // Normalized chord (fraction of nx)
  aoaDeg: number;   // Angle of attack in degrees (positive = nose up)
  m: number;        // Max camber (0..0.09)
  p: number;        // Location of max camber (0.1..0.9)
  t: number;        // Thickness ratio (0.04..0.30)
}

export interface CstAirfoilParams {
  kind: 'cst';
  cx: number;
  cy: number;
  chord: number;
  aoaDeg: number;
  upper: number[];  // Bernstein weights for upper surface (4-5 weights)
  lower: number[];  // Bernstein weights for lower surface (4-5 weights)
  teGap?: number;
  flap?: {
    chordRatio: number;
    gapX: number;
    gapY: number;
    deflectionDeg: number;
    thickness: number;
    camber: number;
  };
}

export interface CylinderParams {
  kind: 'cylinder';
  cx: number;
  cy: number;
  radius: number; // Fraction of ny
}

export interface BluffFairingParams {
  kind: 'bluff-fairing';
  cx: number;
  cy: number;
  radius: number;          // Main cylinder/bluff radius (fraction of ny)
  hasBoatTail: boolean;
  boatTailLength: number;  // Multiples of radius
  boatTailTaper: number;   // 0..1
  hasSplitter: boolean;
  splitterGap: number;     // Downstream gap in multiples of radius
  splitterLength: number;  // Length in multiples of radius
  splitterThickness: number;
  hasControlCylinders?: boolean;
  controlOffsetX?: number; // Multiples of radius
  controlOffsetY?: number; // Multiples of radius
  controlRadius?: number;  // Multiples of radius
}

export interface TeslaValveParams {
  kind: 'tesla-valve';
  stages: number;          // Number of alternating baffle stages
  channelHalfH: number;    // Fraction of ny (half channel height)
  baffleAngleDeg: number;  // Angle of internal deflector
  baffleLength: number;    // Fraction of channel height
  cuspCurvature: number;   // 0 = straight Tesla, >0 = Coanda teardrop cusp
  throatRatio: number;     // Opening ratio
}

export interface PinFinArrayParams {
  kind: 'pin-fin-array';
  rows: number;
  cols: number;
  finShape: 'circle' | 'diamond' | 'hydrofoil';
  finRadius: number;       // Fraction of ny
  camber: number;          // For hydrofoil fins
  aoaDeg: number;          // Alternating angle of attack for mixing
  stagger: number;         // 0..1
  channelHalfH: number;    // Fraction of ny
}

export interface PolygonParams {
  kind: 'polygon';
  points: Point2D[];       // Normalized 0..1 coordinates
  isWall?: boolean;
}

export type GeometrySpec =
  | NacaParams
  | CstAirfoilParams
  | CylinderParams
  | BluffFairingParams
  | TeslaValveParams
  | PinFinArrayParams
  | PolygonParams;

export interface PresetCase {
  id: string;
  name: string;
  category: 'benchmark' | 'aerospace' | 'discovery-baseline' | 'discovery-evolved';
  discoveryGroup?: string;
  config: SolverConfig;
  geometries: GeometrySpec[];
  defaultField: FieldMode;
  defaultColormap: ColormapName;
}
