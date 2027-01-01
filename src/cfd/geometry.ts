import {
  CELL_FLUID,
  CELL_SOLID,
  CELL_WALL,
  type BluffFairingParams,
  type CstAirfoilParams,
  type CylinderParams,
  type GeometrySpec,
  type NacaParams,
  type PinFinArrayParams,
  type Point2D,
  type TeslaValveParams,
} from './types.ts';

function binomial(n: number, k: number): number {
  let res = 1;
  for (let i = 1; i <= k; i++) {
    res = (res * (n - i + 1)) / i;
  }
  return res;
}

function bernstein(n: number, i: number, x: number): number {
  return binomial(n, i) * Math.pow(x, i) * Math.pow(1 - x, n - i);
}

/**
 * Generate NACA 4-digit airfoil polygon in normalized [0,1]x[0,1] domain coordinates.
 * Physics coordinates: y=0 bottom, y=1 top; positive aoaDeg rotates nose UP (clockwise).
 */
export function generateNacaPolygon(params: NacaParams, aspect: number, nPts = 72): Point2D[] {
  const { cx, cy, chord, aoaDeg, m, p, t } = params;
  const rad = (-aoaDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const upper: Point2D[] = [];
  const lower: Point2D[] = [];

  for (let i = 0; i <= nPts; i++) {
    // Cosine clustering for crisp leading & trailing edges
    const beta = (Math.PI * i) / nPts;
    const x = 0.5 * (1 - Math.cos(beta));

    // Closed trailing edge thickness distribution (-0.1036)
    const yt =
      5 *
      t *
      (0.2969 * Math.sqrt(x) -
        0.126 * x -
        0.3516 * x * x +
        0.2843 * x * x * x -
        0.1036 * x * x * x * x);

    let yc = 0;
    let dyc = 0;
    if (m > 0 && p > 0 && p < 1) {
      if (x < p) {
        yc = (m / (p * p)) * (2 * p * x - x * x);
        dyc = ((2 * m) / (p * p)) * (p - x);
      } else {
        yc = (m / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * x - x * x);
        dyc = ((2 * m) / ((1 - p) * (1 - p))) * (p - x);
      }
    }

    const theta = Math.atan(dyc);
    const xu = x - yt * Math.sin(theta);
    const yu = yc + yt * Math.cos(theta);
    const xl = x + yt * Math.sin(theta);
    const yl = yc - yt * Math.cos(theta);

    // Center about quarter-chord (x = 0.25)
    const rxu = (xu - 0.25) * chord;
    const ryu = yu * chord;
    const rxl = (xl - 0.25) * chord;
    const ryl = yl * chord;

    upper.push({
      x: cx + rxu * cosA - ryu * sinA,
      y: cy + (rxu * sinA + ryu * cosA) * aspect,
    });
    lower.push({
      x: cx + rxl * cosA - ryl * sinA,
      y: cy + (rxl * sinA + ryl * cosA) * aspect,
    });
  }

  return [...upper, ...lower.reverse()];
}

/**
 * Generate Kulfan CST (Class-Shape Transformation) airfoil polygon(s).
 * Returns 1 polygon (main element) or 2 polygons (main + slotted flap).
 */
export function generateCstPolygons(params: CstAirfoilParams, aspect: number, nPts = 72): Point2D[][] {
  const { cx, cy, chord, aoaDeg, upper: wu, lower: wl, teGap = 0.002 } = params;
  const rad = (-aoaDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  const nu = wu.length - 1;
  const nl = wl.length - 1;
  const upperPts: Point2D[] = [];
  const lowerPts: Point2D[] = [];

  for (let i = 0; i <= nPts; i++) {
    const beta = (Math.PI * i) / nPts;
    const x = 0.5 * (1 - Math.cos(beta));
    const cVal = Math.sqrt(x) * (1 - x);

    let su = 0;
    for (let k = 0; k <= nu; k++) su += wu[k] * bernstein(nu, k, x);
    let sl = 0;
    for (let k = 0; k <= nl; k++) sl += wl[k] * bernstein(nl, k, x);

    const yu = cVal * su + x * teGap;
    const yl = -cVal * sl - x * teGap;

    const rx = (x - 0.25) * chord;
    upperPts.push({
      x: cx + rx * cosA - yu * chord * sinA,
      y: cy + (rx * sinA + yu * chord * cosA) * aspect,
    });
    lowerPts.push({
      x: cx + rx * cosA - yl * chord * sinA,
      y: cy + (rx * sinA + yl * chord * cosA) * aspect,
    });
  }

  const polys: Point2D[][] = [[...upperPts, ...lowerPts.reverse()]];

  if (params.flap) {
    const f = params.flap;
    // Trailing edge of main element in domain coords
    const teLocalX = 0.75 * chord;
    const flapOriginLocalX = teLocalX + f.gapX * chord;
    const flapOriginLocalY = f.gapY * chord;

    const flapCx = cx + flapOriginLocalX * cosA - flapOriginLocalY * sinA;
    const flapCy = cy + (flapOriginLocalX * sinA + flapOriginLocalY * cosA) * aspect;

    const flapPoly = generateNacaPolygon(
      {
        kind: 'naca',
        cx: flapCx,
        cy: flapCy,
        chord: chord * f.chordRatio,
        aoaDeg: aoaDeg + f.deflectionDeg,
        m: f.camber,
        p: 0.4,
        t: f.thickness,
      },
      aspect,
      40
    );
    polys.push(flapPoly);
  }

  return polys;
}

function pointInPolygon(px: number, py: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function rasterizePolygon(
  mask: Uint8Array,
  nx: number,
  ny: number,
  poly: Point2D[],
  cellVal: number
): void {
  if (poly.length < 3) return;
  let minX = nx;
  let maxX = 0;
  let minY = ny;
  let maxY = 0;
  for (const pt of poly) {
    const gx = pt.x * (nx - 1);
    const gy = pt.y * (ny - 1);
    if (gx < minX) minX = gx;
    if (gx > maxX) maxX = gx;
    if (gy < minY) minY = gy;
    if (gy > maxY) maxY = gy;
  }
  const x0 = Math.max(1, Math.floor(minX) - 1);
  const x1 = Math.min(nx - 2, Math.ceil(maxX) + 1);
  const y0 = Math.max(1, Math.floor(minY) - 1);
  const y1 = Math.min(ny - 2, Math.ceil(maxY) + 1);

  for (let y = y0; y <= y1; y++) {
    const py = y / (ny - 1);
    const row = y * nx;
    for (let x = x0; x <= x1; x++) {
      const px = x / (nx - 1);
      if (pointInPolygon(px, py, poly)) {
        mask[row + x] = cellVal;
      }
    }
  }
}

function rasterizeCircle(
  mask: Uint8Array,
  nx: number,
  ny: number,
  cxGrid: number,
  cyGrid: number,
  rGrid: number,
  cellVal: number
): void {
  const r2 = rGrid * rGrid;
  const x0 = Math.max(1, Math.floor(cxGrid - rGrid) - 1);
  const x1 = Math.min(nx - 2, Math.ceil(cxGrid + rGrid) + 1);
  const y0 = Math.max(1, Math.floor(cyGrid - rGrid) - 1);
  const y1 = Math.min(ny - 2, Math.ceil(cyGrid + rGrid) + 1);
  for (let y = y0; y <= y1; y++) {
    const dy = y - cyGrid;
    const row = y * nx;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cxGrid;
      if (dx * dx + dy * dy <= r2) {
        mask[row + x] = cellVal;
      }
    }
  }
}

function rasterizeBluffFairing(
  mask: Uint8Array,
  nx: number,
  ny: number,
  params: BluffFairingParams
): void {
  const cxG = params.cx * (nx - 1);
  const cyG = params.cy * (ny - 1);
  const rG = params.radius * ny;

  // Main bluff cylinder
  rasterizeCircle(mask, nx, ny, cxG, cyG, rG, CELL_SOLID);

  // Optional contoured boat-tail fairing attached downstream
  if (params.hasBoatTail && params.boatTailLength > 0.1) {
    const len = params.boatTailLength * rG;
    const taper = Math.max(0.05, Math.min(1.0, params.boatTailTaper));
    const poly: Point2D[] = [];
    const nSeg = 20;
    for (let i = 0; i <= nSeg; i++) {
      const s = i / nSeg;
      const x = cxG + s * len;
      const halfH = rG * (1 - (1 - taper) * Math.pow(s, 1.35));
      poly.push({ x: x / (nx - 1), y: (cyG + halfH) / (ny - 1) });
    }
    for (let i = nSeg; i >= 0; i--) {
      const s = i / nSeg;
      const x = cxG + s * len;
      const halfH = rG * (1 - (1 - taper) * Math.pow(s, 1.35));
      poly.push({ x: x / (nx - 1), y: (cyG - halfH) / (ny - 1) });
    }
    rasterizePolygon(mask, nx, ny, poly, CELL_SOLID);
  }

  // Optional detached downstream wake splitter plate
  if (params.hasSplitter && params.splitterLength > 0.1) {
    const xStart = cxG + (1.0 + params.splitterGap) * rG;
    const xEnd = xStart + params.splitterLength * rG;
    const halfT = Math.max(1.2, params.splitterThickness * rG * 0.5);
    for (let y = Math.floor(cyG - halfT); y <= Math.ceil(cyG + halfT); y++) {
      if (y < 1 || y >= ny - 1) continue;
      for (let x = Math.floor(xStart); x <= Math.ceil(xEnd); x++) {
        if (x < 1 || x >= nx - 1) continue;
        mask[y * nx + x] = CELL_SOLID;
      }
    }
  }

  // Optional twin miniature shear-layer control cylinders
  if (params.hasControlCylinders && params.controlRadius && params.controlRadius > 0.02) {
    const ox = (params.controlOffsetX ?? 1.1) * rG;
    const oy = (params.controlOffsetY ?? 1.15) * rG;
    const cr = params.controlRadius * rG;
    rasterizeCircle(mask, nx, ny, cxG + ox, cyG + oy, cr, CELL_SOLID);
    rasterizeCircle(mask, nx, ny, cxG + ox, cyG - oy, cr, CELL_SOLID);
  }
}

function rasterizeTeslaValve(
  mask: Uint8Array,
  nx: number,
  ny: number,
  params: TeslaValveParams
): void {
  const cyG = 0.5 * (ny - 1);
  const halfH = Math.max(10, params.channelHalfH * ny);
  const yBot = Math.max(2, Math.floor(cyG - halfH));
  const yTop = Math.min(ny - 3, Math.ceil(cyG + halfH));

  // Outer confining channel walls
  for (let y = 0; y < ny; y++) {
    if (y <= yBot || y >= yTop) {
      const row = y * nx;
      for (let x = 0; x < nx; x++) {
        mask[row + x] = CELL_WALL;
      }
    }
  }

  // Alternating angled Coanda baffles & teardrop cusps
  const stages = Math.max(2, Math.round(params.stages));
  const xMargin = Math.floor(nx * 0.16);
  const xSpan = nx - 2 * xMargin;
  const stageW = xSpan / stages;
  const channelH = yTop - yBot;
  const angleRad = (params.baffleAngleDeg * Math.PI) / 180;
  const baffleLen = params.baffleLength * channelH;
  const thickness = Math.max(2.2, channelH * 0.085);

  for (let s = 0; s < stages; s++) {
    const side = s % 2 === 0 ? 1 : -1; // +1 = anchored on top wall, -1 = bottom wall
    const xBase = xMargin + (s + 0.5) * stageW;
    const yBase = side > 0 ? yTop : yBot;

    // Main angled deflector pointing upstream-inward (resists reverse flow, streamlines forward flow)
    const dirX = Math.cos(angleRad);
    const dirY = -side * Math.sin(angleRad);
    const nSteps = 24;
    const poly: Point2D[] = [];
    const backPts: Point2D[] = [];

    for (let i = 0; i <= nSteps; i++) {
      const u = i / nSteps;
      // Optional Coanda cusp curvature bends tip slightly back upstream to trap reverse jets
      const curve = params.cuspCurvature * channelH * 0.18 * u * u;
      const px = xBase + u * baffleLen * dirX - curve * 0.6;
      const py = yBase + u * baffleLen * dirY;
      // Normal vector
      const nxV = -dirY;
      const nyV = dirX;
      // Teardrop thickness profile
      const halfW = thickness * 0.5 * (1.0 - 0.55 * u) * (1.0 + 0.35 * params.cuspCurvature * Math.sin(Math.PI * u));
      poly.push({
        x: (px + nxV * halfW) / (nx - 1),
        y: (py + nyV * halfW) / (ny - 1),
      });
      backPts.push({
        x: (px - nxV * halfW) / (nx - 1),
        y: (py - nyV * halfW) / (ny - 1),
      });
    }
    const bafflePoly = [...poly, ...backPts.reverse()];
    rasterizePolygon(mask, nx, ny, bafflePoly, CELL_SOLID);

    // Secondary teardrop island positioned downstream of anchor inside the reverse-flow scoop pocket
    const islandX = xBase + stageW * 0.24;
    const islandY = yBase - side * channelH * (0.24 + 0.12 * (1 - params.throatRatio));
    const islandRx = Math.max(2.5, stageW * 0.16);
    const islandRy = Math.max(2.0, channelH * 0.09);

    const islandPoly: Point2D[] = [];
    for (let k = 0; k < 20; k++) {
      const th = (2 * Math.PI * k) / 20;
      const ix = islandX + islandRx * Math.cos(th);
      const iy = islandY + islandRy * Math.sin(th) * (1 - 0.25 * Math.cos(th));
      islandPoly.push({ x: ix / (nx - 1), y: iy / (ny - 1) });
    }
    rasterizePolygon(mask, nx, ny, islandPoly, CELL_SOLID);
  }
}

function rasterizePinFinArray(
  mask: Uint8Array,
  nx: number,
  ny: number,
  params: PinFinArrayParams
): void {
  const cyG = 0.5 * (ny - 1);
  const halfH = Math.max(12, params.channelHalfH * ny);
  const yBot = Math.max(2, Math.floor(cyG - halfH));
  const yTop = Math.min(ny - 3, Math.ceil(cyG + halfH));

  // Channel walls
  for (let y = 0; y < ny; y++) {
    if (y <= yBot || y >= yTop) {
      const row = y * nx;
      for (let x = 0; x < nx; x++) {
        mask[row + x] = CELL_WALL;
      }
    }
  }

  const aspect = nx / ny;
  const xStart = nx * 0.24;
  const xEnd = nx * 0.72;
  const colStep = params.cols > 1 ? (xEnd - xStart) / (params.cols - 1) : 0;
  const usableH = (yTop - yBot) * 0.76;
  const rowStep = params.rows > 1 ? usableH / (params.rows - 1) : 0;
  const rG = params.finRadius * ny;

  for (let c = 0; c < params.cols; c++) {
    const xPos = xStart + c * colStep;
    const staggerShift = (c % 2 === 1 ? 0.5 : 0) * params.stagger * rowStep;
    const sign = c % 2 === 0 ? 1 : -1;

    for (let r = 0; r < params.rows; r++) {
      const yPos = cyG - usableH * 0.5 + r * rowStep + staggerShift - (c % 2 === 1 ? 0.25 * params.stagger * rowStep : 0);
      if (yPos - rG <= yBot + 2 || yPos + rG >= yTop - 2) continue;

      if (params.finShape === 'circle') {
        rasterizeCircle(mask, nx, ny, xPos, yPos, rG, CELL_SOLID);
      } else if (params.finShape === 'diamond') {
        const poly: Point2D[] = [
          { x: (xPos - rG * 1.4) / (nx - 1), y: yPos / (ny - 1) },
          { x: xPos / (nx - 1), y: (yPos + rG * 0.9) / (ny - 1) },
          { x: (xPos + rG * 1.4) / (nx - 1), y: yPos / (ny - 1) },
          { x: xPos / (nx - 1), y: (yPos - rG * 0.9) / (ny - 1) },
        ];
        rasterizePolygon(mask, nx, ny, poly, CELL_SOLID);
      } else {
        // Cambered hydrofoil pin-fin with alternating AoA to induce Coanda cross-mixing
        const poly = generateNacaPolygon(
          {
            kind: 'naca',
            cx: xPos / (nx - 1),
            cy: yPos / (ny - 1),
            chord: (rG * 3.1) / nx,
            aoaDeg: sign * params.aoaDeg,
            m: params.camber,
            p: 0.38,
            t: 0.26,
          },
          aspect,
          32
        );
        rasterizePolygon(mask, nx, ny, poly, CELL_SOLID);
      }
    }
  }
}

/**
 * Rasterize a list of parametric geometries into a solver cell mask.
 */
export function rasterizeGeometries(
  geometries: GeometrySpec[],
  nx: number,
  ny: number,
  existingPaint?: Uint8Array | null
): Uint8Array {
  const mask = new Uint8Array(nx * ny);
  mask.fill(CELL_FLUID);

  const aspect = nx / ny;

  for (const geom of geometries) {
    switch (geom.kind) {
      case 'naca': {
        const poly = generateNacaPolygon(geom, aspect);
        rasterizePolygon(mask, nx, ny, poly, CELL_SOLID);
        break;
      }
      case 'cst': {
        const polys = generateCstPolygons(geom, aspect);
        for (const poly of polys) {
          rasterizePolygon(mask, nx, ny, poly, CELL_SOLID);
        }
        break;
      }
      case 'cylinder': {
        const g = geom as CylinderParams;
        rasterizeCircle(mask, nx, ny, g.cx * (nx - 1), g.cy * (ny - 1), g.radius * ny, CELL_SOLID);
        break;
      }
      case 'bluff-fairing': {
        rasterizeBluffFairing(mask, nx, ny, geom);
        break;
      }
      case 'tesla-valve': {
        rasterizeTeslaValve(mask, nx, ny, geom);
        break;
      }
      case 'pin-fin-array': {
        rasterizePinFinArray(mask, nx, ny, geom);
        break;
      }
      case 'polygon': {
        rasterizePolygon(mask, nx, ny, geom.points, geom.isWall ? CELL_WALL : CELL_SOLID);
        break;
      }
    }
  }

  // Overlay any user-painted solid cells
  if (existingPaint && existingPaint.length === mask.length) {
    for (let i = 0; i < mask.length; i++) {
      if (existingPaint[i] === CELL_SOLID && mask[i] !== CELL_WALL) {
        mask[i] = CELL_SOLID;
      }
    }
  }

  return mask;
}
