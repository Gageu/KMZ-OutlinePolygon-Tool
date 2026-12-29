/**
 * Core 2D computational geometry primitives, spatial indexing,
 * and independent containment / simplicity verification.
 */

export function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function distSq(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Signed area of a simple polygon (positive for counter-clockwise winding).
 */
export function polygonSignedArea(pts) {
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

export function polygonArea(pts) {
  return Math.abs(polygonSignedArea(pts));
}

export function polygonPerimeter(pts) {
  const n = pts.length;
  if (n < 2) return 0;
  let len = 0;
  for (let i = 0; i < n; i++) {
    len += dist(pts[i], pts[(i + 1) % n]);
  }
  return len;
}

/**
 * Return a copy of pts guaranteed to have counter-clockwise (CCW) winding.
 */
export function ensureCCW(pts) {
  if (pts.length < 3) return pts.map((p) => ({ x: p.x, y: p.y }));
  return polygonSignedArea(pts) < 0
    ? [...pts].reverse().map((p) => ({ x: p.x, y: p.y }))
    : pts.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * Andrew's monotone chain convex hull.
 * Deduplicates near-identical points and removes collinear boundary points.
 * Returns strictly convex hull in CCW order.
 */
export function convexHull(points) {
  if (!points || points.length === 0) return [];

  const sorted = points
    .map((p) => ({ x: p.x, y: p.y }))
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));

  // Deduplicate within 1e-9 m
  const unique = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = unique[unique.length - 1];
    if (
      Math.abs(sorted[i].x - prev.x) > 1e-9 ||
      Math.abs(sorted[i].y - prev.y) > 1e-9
    ) {
      unique.push(sorted[i]);
    }
  }

  if (unique.length <= 2) return unique;

  const lower = [];
  for (const p of unique) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-11
    ) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-11
    ) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * Rotating Calipers minimum-area oriented bounding box (OBB) of a convex hull.
 * Handles degenerate 1-point and 2-point hulls safely.
 */
export function minimumAreaOBB(hull) {
  if (!hull || hull.length === 0) {
    return {
      area: 0,
      width: 0,
      height: 0,
      origin: { x: 0, y: 0 },
      ux: 1,
      uy: 0,
      vx: 0,
      vy: 1,
      corners: [],
      angle: 0,
    };
  }

  if (hull.length === 1) {
    const p = hull[0];
    return {
      area: 0,
      width: 0,
      height: 0,
      origin: { x: p.x, y: p.y },
      ux: 1,
      uy: 0,
      vx: 0,
      vy: 1,
      corners: [
        { x: p.x, y: p.y },
        { x: p.x, y: p.y },
        { x: p.x, y: p.y },
        { x: p.x, y: p.y },
      ],
      angle: 0,
    };
  }

  if (hull.length === 2) {
    const [a, b] = hull;
    const len = dist(a, b);
    const ux = len > 0 ? (b.x - a.x) / len : 1;
    const uy = len > 0 ? (b.y - a.y) / len : 0;
    const vx = -uy;
    const vy = ux;
    return {
      area: 0,
      width: len,
      height: 0,
      origin: { x: a.x, y: a.y },
      ux,
      uy,
      vx,
      vy,
      corners: [a, b, b, a],
      angle: Math.atan2(uy, ux),
    };
  }

  let best = {
    area: Infinity,
    width: 0,
    height: 0,
    origin: hull[0],
    ux: 1,
    uy: 0,
    vx: 0,
    vy: 1,
    corners: [],
    angle: 0,
  };

  const n = hull.length;
  for (let i = 0; i < n; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const len = dist(a, b);
    if (len < 1e-12) continue;

    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (let j = 0; j < n; j++) {
      const p = hull[j];
      const u = p.x * ux + p.y * uy;
      const v = p.x * vx + p.y * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const width = maxU - minU;
    const height = maxV - minV;
    const area = width * height;
    if (area < best.area) {
      const origin = {
        x: minU * ux + minV * vx,
        y: minU * uy + minV * vy,
      };
      const corners = [
        { x: origin.x, y: origin.y },
        { x: origin.x + width * ux, y: origin.y + width * uy },
        {
          x: origin.x + width * ux + height * vx,
          y: origin.y + width * uy + height * vy,
        },
        { x: origin.x + height * vx, y: origin.y + height * vy },
      ];
      best = {
        area,
        width,
        height,
        origin,
        ux,
        uy,
        vx,
        vy,
        corners,
        angle: Math.atan2(uy, ux),
      };
    }
  }

  return best;
}

/**
 * Squared Euclidean distance from point p to segment (a, b).
 */
export function pointToSegmentDistSq(p, a, b) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-24) {
    return distSq(p, a);
  }
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = a.x + t * abx;
  const py = a.y + t * aby;
  const dx = p.x - px;
  const dy = p.y - py;
  return dx * dx + dy * dy;
}

function orient2d(a, b, c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(p, a, b, eps = 1e-10) {
  return (
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

/**
 * Returns true if closed segments [a, b] and [c, d] intersect or touch.
 */
export function segmentsIntersectOrTouch(a, b, c, d, eps = 1e-10) {
  // Fast bounding box check
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - eps ||
    Math.max(c.x, d.x) < Math.min(a.x, b.x) - eps ||
    Math.max(a.y, b.y) < Math.min(c.y, d.y) - eps ||
    Math.max(c.y, d.y) < Math.min(a.y, b.y) - eps
  ) {
    return false;
  }

  const d1 = orient2d(a, b, c);
  const d2 = orient2d(a, b, d);
  const d3 = orient2d(c, d, a);
  const d4 = orient2d(c, d, b);

  if (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  ) {
    return true;
  }

  const abScale = Math.hypot(b.x - a.x, b.y - a.y) * eps;
  const cdScale = Math.hypot(d.x - c.x, d.y - c.y) * eps;

  if (Math.abs(d1) <= abScale && onSegment(c, a, b, eps)) return true;
  if (Math.abs(d2) <= abScale && onSegment(d, a, b, eps)) return true;
  if (Math.abs(d3) <= cdScale && onSegment(a, c, d, eps)) return true;
  if (Math.abs(d4) <= cdScale && onSegment(b, c, d, eps)) return true;

  return false;
}

/**
 * Returns true if open segments (a, b) and (c, d) cross strictly in their interiors.
 */
export function segmentsProperlyIntersect(a, b, c, d, eps = 1e-10) {
  if (
    Math.max(a.x, b.x) <= Math.min(c.x, d.x) + eps ||
    Math.max(c.x, d.x) <= Math.min(a.x, b.x) + eps ||
    Math.max(a.y, b.y) <= Math.min(c.y, d.y) + eps ||
    Math.max(c.y, d.y) <= Math.min(a.y, b.y) + eps
  ) {
    return false;
  }
  const d1 = orient2d(a, b, c);
  const d2 = orient2d(a, b, d);
  const d3 = orient2d(c, d, a);
  const d4 = orient2d(c, d, b);
  return (
    ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
    ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
  );
}

/**
 * Minimum squared distance between segments [a, b] and [c, d].
 */
export function segmentToSegmentDistSq(a, b, c, d) {
  if (segmentsIntersectOrTouch(a, b, c, d, 1e-11)) {
    return 0;
  }
  return Math.min(
    pointToSegmentDistSq(a, c, d),
    pointToSegmentDistSq(b, c, d),
    pointToSegmentDistSq(c, a, b),
    pointToSegmentDistSq(d, a, b)
  );
}

/**
 * Robust point-in-polygon classification.
 * @returns {'inside' | 'boundary' | 'outside'}
 */
export function pointInPolygon(p, poly, boundaryEps = 1e-8) {
  const n = poly.length;
  if (n < 3) return 'outside';
  const epsSq = boundaryEps * boundaryEps;
  let inside = false;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = poly[j];
    const b = poly[i];
    if (pointToSegmentDistSq(p, a, b) <= epsSq) {
      return 'boundary';
    }
    const intersects =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }

  return inside ? 'inside' : 'outside';
}

/**
 * Returns true if point p lies inside or on the boundary of triangle (a, b, c).
 */
export function pointInTriangleInclusive(p, a, b, c, eps = 1e-9) {
  const c1 = orient2d(a, b, p);
  const c2 = orient2d(b, c, p);
  const c3 = orient2d(c, a, p);
  const areaScale = Math.abs(orient2d(a, b, c));
  const tol = eps * Math.max(1, areaScale);
  const hasNeg = c1 < -tol || c2 < -tol || c3 < -tol;
  const hasPos = c1 > tol || c2 > tol || c3 > tol;
  return !(hasNeg && hasPos);
}

/**
 * Check if polygon is simple (no non-adjacent edge intersections, no duplicate vertices).
 * Uses precomputed edge AABBs in flat Float64Arrays for fast rejection.
 */
export function isSimplePolygon(poly) {
  const n = poly.length;
  if (n < 3) return false;
  const eMinX = new Float64Array(n);
  const eMaxX = new Float64Array(n);
  const eMinY = new Float64Array(n);
  const eMaxY = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (distSq(a, b) <= 1e-16) return false;
    eMinX[i] = a.x < b.x ? a.x : b.x;
    eMaxX[i] = a.x > b.x ? a.x : b.x;
    eMinY[i] = a.y < b.y ? a.y : b.y;
    eMaxY[i] = a.y > b.y ? a.y : b.y;
  }

  // Sweep the edge boxes in X order. A long river contour can have thousands
  // of edges before simplification, most of which cannot possibly intersect.
  const order = Array.from({length:n}, (_,i)=>i);
  order.sort((i,j)=>eMinX[i]-eMinX[j]);
  const eps = 1e-9;
  for (let u = 0; u < n; u++) {
    const i = order[u];
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const maxXi = eMaxX[i] + eps;
    const minYi = eMinY[i] - eps;
    const maxYi = eMaxY[i] + eps;
    for (let v = u + 1; v < n; v++) {
      const j = order[v];
      if (maxXi < eMinX[j]) break;
      if (maxYi < eMinY[j] || eMaxY[j] < minYi) continue;
      const gap = Math.abs(j-i);
      if (gap === 1 || gap === n-1) continue;
      if (segmentsIntersectOrTouch(a, b, poly[j], poly[(j + 1) % n], eps)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Scalar squared distance from point (px, py) to segment (ax, ay)-(bx, by).
 */
export function pointToSegDistSqXY(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-24) {
    const dx = px - ax;
    const dy = py - ay;
    return dx * dx + dy * dy;
  }
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = px - (ax + t * abx);
  const dy = py - (ay + t * aby);
  return dx * dx + dy * dy;
}

function segToSegDistSqXY(ax, ay, bx, by, cx, cy, dx, dy) {
  // Fast AABB-free scalar check
  if (
    segmentsIntersectOrTouch(
      { x: ax, y: ay },
      { x: bx, y: by },
      { x: cx, y: cy },
      { x: dx, y: dy },
      1e-11
    )
  ) {
    return 0;
  }
  const d1 = pointToSegDistSqXY(ax, ay, cx, cy, dx, dy);
  const d2 = pointToSegDistSqXY(bx, by, cx, cy, dx, dy);
  const d3 = pointToSegDistSqXY(cx, cy, ax, ay, bx, by);
  const d4 = pointToSegDistSqXY(dx, dy, ax, ay, bx, by);
  let m = d1 < d2 ? d1 : d2;
  if (d3 < m) m = d3;
  if (d4 < m) m = d4;
  return m;
}

/**
 * Flat typed-array CSR uniform grid spatial index over line segments and points.
 * Zero string keys, zero per-cell array allocations during queries, with exact
 * early-exit ring bounds.
 */
export class SpatialIndex {
  constructor(segments, points) {
    this.segments = segments;
    this.points = points;
    const nPts = points.length;
    const nSegs = segments.length;

    const ptX = new Float64Array(nPts);
    const ptY = new Float64Array(nPts);
    const segAx = new Float64Array(nSegs);
    const segAy = new Float64Array(nSegs);
    const segBx = new Float64Array(nSegs);
    const segBy = new Float64Array(nSegs);

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < nPts; i++) {
      const p = points[i];
      ptX[i] = p.x;
      ptY[i] = p.y;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    for (let i = 0; i < nSegs; i++) {
      const [a, b] = segments[i];
      segAx[i] = a.x;
      segAy[i] = a.y;
      segBx[i] = b.x;
      segBy[i] = b.y;
      if (a.x < minX) minX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.x > maxX) maxX = a.x;
      if (a.y > maxY) maxY = a.y;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x > maxX) maxX = b.x;
      if (b.y > maxY) maxY = b.y;
    }

    if (!Number.isFinite(minX)) {
      minX = minY = maxX = maxY = 0;
    }

    this.ptX = ptX;
    this.ptY = ptY;
    this.segAx = segAx;
    this.segAy = segAy;
    this.segBx = segBx;
    this.segBy = segBy;

    const width = Math.max(maxX - minX, 1);
    const height = Math.max(maxY - minY, 1);
    const totalItems = Math.max(1, nSegs + nPts);
    const targetMaxCells = Math.max(8, Math.min(256, Math.round(Math.sqrt(totalItems) * 2.2)));
    const cellSize = Math.max(width / targetMaxCells, height / targetMaxCells, 1e-3);

    this.cellSize = cellSize;
    this.invCellSize = 1 / cellSize;
    this.minX = minX;
    this.minY = minY;
    this.gridW = Math.max(1, Math.min(256, Math.ceil(width / cellSize) + 1));
    this.gridH = Math.max(1, Math.min(256, Math.ceil(height / cellSize) + 1));

    const numCells = this.gridW * this.gridH;
    const ptCounts = new Int32Array(numCells);
    const segCounts = new Int32Array(numCells);

    const clampX = (c) => (c < 0 ? 0 : c >= this.gridW ? this.gridW - 1 : c);
    const clampY = (c) => (c < 0 ? 0 : c >= this.gridH ? this.gridH - 1 : c);

    // Pass 1: count points per cell
    for (let i = 0; i < nPts; i++) {
      const cx = clampX(Math.floor((ptX[i] - minX) * this.invCellSize));
      const cy = clampY(Math.floor((ptY[i] - minY) * this.invCellSize));
      ptCounts[cy * this.gridW + cx]++;
    }

    const ptOffsets = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      ptOffsets[c + 1] = ptOffsets[c] + ptCounts[c];
    }
    const ptIds = new Int32Array(ptOffsets[numCells]);
    ptCounts.fill(0);

    // Pass 2: fill point IDs
    for (let i = 0; i < nPts; i++) {
      const cx = clampX(Math.floor((ptX[i] - minX) * this.invCellSize));
      const cy = clampY(Math.floor((ptY[i] - minY) * this.invCellSize));
      const cell = cy * this.gridW + cx;
      ptIds[ptOffsets[cell] + ptCounts[cell]++] = i;
    }

    // Pass 1: count segments per cell (capped so huge segments don't explode memory;
    // since gridW, gridH <= 128, max cells per segment <= 16384 and usually tiny)
    for (let i = 0; i < nSegs; i++) {
      const xMin = segAx[i] < segBx[i] ? segAx[i] : segBx[i];
      const xMax = segAx[i] > segBx[i] ? segAx[i] : segBx[i];
      const yMin = segAy[i] < segBy[i] ? segAy[i] : segBy[i];
      const yMax = segAy[i] > segBy[i] ? segAy[i] : segBy[i];
      const x0 = clampX(Math.floor((xMin - minX) * this.invCellSize));
      const x1 = clampX(Math.floor((xMax - minX) * this.invCellSize));
      const y0 = clampY(Math.floor((yMin - minY) * this.invCellSize));
      const y1 = clampY(Math.floor((yMax - minY) * this.invCellSize));
      for (let cy = y0; cy <= y1; cy++) {
        const row = cy * this.gridW;
        for (let cx = x0; cx <= x1; cx++) {
          segCounts[row + cx]++;
        }
      }
    }

    const segOffsets = new Int32Array(numCells + 1);
    for (let c = 0; c < numCells; c++) {
      segOffsets[c + 1] = segOffsets[c] + segCounts[c];
    }
    const segIds = new Int32Array(segOffsets[numCells]);
    segCounts.fill(0);

    // Pass 2: fill segment IDs
    for (let i = 0; i < nSegs; i++) {
      const xMin = segAx[i] < segBx[i] ? segAx[i] : segBx[i];
      const xMax = segAx[i] > segBx[i] ? segAx[i] : segBx[i];
      const yMin = segAy[i] < segBy[i] ? segAy[i] : segBy[i];
      const yMax = segAy[i] > segBy[i] ? segAy[i] : segBy[i];
      const x0 = clampX(Math.floor((xMin - minX) * this.invCellSize));
      const x1 = clampX(Math.floor((xMax - minX) * this.invCellSize));
      const y0 = clampY(Math.floor((yMin - minY) * this.invCellSize));
      const y1 = clampY(Math.floor((yMax - minY) * this.invCellSize));
      for (let cy = y0; cy <= y1; cy++) {
        const row = cy * this.gridW;
        for (let cx = x0; cx <= x1; cx++) {
          const cell = row + cx;
          segIds[segOffsets[cell] + segCounts[cell]++] = i;
        }
      }
    }

    this.ptOffsets = ptOffsets;
    this.ptIds = ptIds;
    this.segOffsets = segOffsets;
    this.segIds = segIds;
    this._segSeen = new Int32Array(nSegs);
    this._ptSeen = new Int32Array(nPts);
    this._stamp = 1;
  }

  _nextStamp() {
    this._stamp++;
    if (this._stamp >= 0x7ffffff0) {
      this._segSeen.fill(0);
      this._ptSeen.fill(0);
      this._stamp = 1;
    }
    return this._stamp;
  }

  /**
   * Minimum Euclidean distance from segment [a, b] to any indexed point or segment.
   * When stopIfBelow >= 0, exits immediately once distance is proven < stopIfBelow
   * OR once the search ring expands beyond stopIfBelow (proving distance >= stopIfBelow).
   */
  minDistToSegment(a, b, stopIfBelow = -1) {
    const ax = a.x;
    const ay = a.y;
    const bx = b.x;
    const by = b.y;
    const nPts = this.ptX.length;
    const nSegs = this.segAx.length;

    if (nSegs + nPts <= 96) {
      let minD2 = Infinity;
      const stopD2 = stopIfBelow >= 0 ? stopIfBelow * stopIfBelow : -1;
      for (let i = 0; i < nPts; i++) {
        const d2 = pointToSegDistSqXY(this.ptX[i], this.ptY[i], ax, ay, bx, by);
        if (d2 < minD2) {
          minD2 = d2;
          if (d2 < stopD2) return Math.sqrt(d2);
        }
      }
      for (let i = 0; i < nSegs; i++) {
        const d2 = segToSegDistSqXY(
          ax,
          ay,
          bx,
          by,
          this.segAx[i],
          this.segAy[i],
          this.segBx[i],
          this.segBy[i]
        );
        if (d2 < minD2) {
          minD2 = d2;
          if (d2 < stopD2) return Math.sqrt(d2);
        }
      }
      return Math.sqrt(minD2);
    }

    const sMinX = ax < bx ? ax : bx;
    const sMaxX = ax > bx ? ax : bx;
    const sMinY = ay < by ? ay : by;
    const sMaxY = ay > by ? ay : by;

    const cx0 = Math.floor((sMinX - this.minX) * this.invCellSize);
    const cx1 = Math.floor((sMaxX - this.minX) * this.invCellSize);
    const cy0 = Math.floor((sMinY - this.minY) * this.invCellSize);
    const cy1 = Math.floor((sMaxY - this.minY) * this.invCellSize);

    const gridW = this.gridW;
    const gridH = this.gridH;
    const stamp = this._nextStamp();
    let minD2 = Infinity;
    const stopD2 = stopIfBelow >= 0 ? stopIfBelow * stopIfBelow : -1;

    const minStartR = Math.max(0, -cx1, cx0 - (gridW - 1), -cy1, cy0 - (gridH - 1));
    const maxR = Math.max(cx1, gridW - 1 - cx0, cy1, gridH - 1 - cy0) + 1;

    for (let r = minStartR; r <= maxR; r++) {
      const ringDist = r > 1 ? (r - 1) * this.cellSize : 0;
      if (ringDist * ringDist > minD2) break;
      if (stopIfBelow >= 0 && ringDist >= stopIfBelow) {
        return Number.isFinite(minD2) ? Math.min(Math.sqrt(minD2), ringDist) : ringDist;
      }

      const rawXLo = cx0 - r;
      const rawXHi = cx1 + r;
      const rawYLo = cy0 - r;
      const rawYHi = cy1 + r;

      const xLo = rawXLo < 0 ? 0 : rawXLo;
      const xHi = rawXHi >= gridW ? gridW - 1 : rawXHi;
      const yLo = rawYLo < 0 ? 0 : rawYLo;
      const yHi = rawYHi >= gridH ? gridH - 1 : rawYHi;

      for (let cy = yLo; cy <= yHi; cy++) {
        const isYEdge = cy === rawYLo || cy === rawYHi;
        const row = cy * gridW;
        for (let cx = xLo; cx <= xHi; cx++) {
          if (r > 0 && !isYEdge && cx !== rawXLo && cx !== rawXHi) {
            continue;
          }
          const cell = row + cx;

          const pStart = this.ptOffsets[cell];
          const pEnd = this.ptOffsets[cell + 1];
          for (let k = pStart; k < pEnd; k++) {
            const idx = this.ptIds[k];
            if (this._ptSeen[idx] === stamp) continue;
            this._ptSeen[idx] = stamp;
            const d2 = pointToSegDistSqXY(this.ptX[idx], this.ptY[idx], ax, ay, bx, by);
            if (d2 < minD2) {
              minD2 = d2;
              if (d2 < stopD2) return Math.sqrt(d2);
            }
          }

          const sStart = this.segOffsets[cell];
          const sEnd = this.segOffsets[cell + 1];
          for (let k = sStart; k < sEnd; k++) {
            const idx = this.segIds[k];
            if (this._segSeen[idx] === stamp) continue;
            this._segSeen[idx] = stamp;
            const d2 = segToSegDistSqXY(
              ax,
              ay,
              bx,
              by,
              this.segAx[idx],
              this.segAy[idx],
              this.segBx[idx],
              this.segBy[idx]
            );
            if (d2 < minD2) {
              minD2 = d2;
              if (d2 < stopD2) return Math.sqrt(d2);
            }
          }
        }
      }
    }

    return Number.isFinite(minD2) ? Math.sqrt(minD2) : Infinity;
  }

  /**
   * Fast boolean check: true iff segment [a, b] maintains >= minClearance to all features.
   */
  isSegmentClear(a, b, minClearance) {
    if (minClearance <= 0) return true;
    // For this Boolean query only features in the expanded segment box can
    // violate clearance. Avoid a nearest-neighbour search and its extra rings.
    const left = Math.min(a.x,b.x)-minClearance;
    const right = Math.max(a.x,b.x)+minClearance;
    const bottom = Math.min(a.y,b.y)-minClearance;
    const top = Math.max(a.y,b.y)+minClearance;
    const x0 = Math.max(0, Math.floor((left-this.minX)*this.invCellSize));
    const x1 = Math.min(this.gridW-1, Math.floor((right-this.minX)*this.invCellSize));
    const y0 = Math.max(0, Math.floor((bottom-this.minY)*this.invCellSize));
    const y1 = Math.min(this.gridH-1, Math.floor((top-this.minY)*this.invCellSize));
    const stamp = this._nextStamp();
    const limit = minClearance*minClearance;
    for (let y=y0; y<=y1; y++) {
      for (let x=x0; x<=x1; x++) {
        const cell = y*this.gridW+x;
        for(let k=this.ptOffsets[cell]; k<this.ptOffsets[cell+1]; k++){
          const i=this.ptIds[k], px=this.ptX[i], py=this.ptY[i];
          if(px<left || px>right || py<bottom || py>top)continue;
          if(pointToSegDistSqXY(px,py,a.x,a.y,b.x,b.y)<limit)return false;
        }
        for(let k=this.segOffsets[cell]; k<this.segOffsets[cell+1]; k++){
          const i=this.segIds[k];
          if(this._segSeen[i]===stamp)continue;
          this._segSeen[i]=stamp;
          const ax=this.segAx[i], bx=this.segBx[i], ay=this.segAy[i], by=this.segBy[i];
          if(Math.max(ax,bx)<left || Math.min(ax,bx)>right ||
             Math.max(ay,by)<bottom || Math.min(ay,by)>top)continue;
          if(segToSegDistSqXY(ax,ay,bx,by,a.x,a.y,b.x,b.y)<limit)return false;
        }
      }
    }
    return true;
  }

  /**
   * Returns true if any indexed segment properly crosses open segment (a, b).
   */
  anySegmentProperlyIntersects(a, b, eps = 1e-8) {
    const minX = (a.x < b.x ? a.x : b.x) - eps;
    const maxX = (a.x > b.x ? a.x : b.x) + eps;
    const minY = (a.y < b.y ? a.y : b.y) - eps;
    const maxY = (a.y > b.y ? a.y : b.y) + eps;

    const x0 = Math.max(0, Math.floor((minX - this.minX) * this.invCellSize));
    const x1 = Math.min(this.gridW - 1, Math.floor((maxX - this.minX) * this.invCellSize));
    const y0 = Math.max(0, Math.floor((minY - this.minY) * this.invCellSize));
    const y1 = Math.min(this.gridH - 1, Math.floor((maxY - this.minY) * this.invCellSize));
    if (x0 > x1 || y0 > y1) return false;

    const stamp = this._nextStamp();
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * this.gridW;
      for (let cx = x0; cx <= x1; cx++) {
        const cell = row + cx;
        const sStart = this.segOffsets[cell];
        const sEnd = this.segOffsets[cell + 1];
        for (let k = sStart; k < sEnd; k++) {
          const idx = this.segIds[k];
          if (this._segSeen[idx] === stamp) continue;
          this._segSeen[idx] = stamp;
          if (
            segmentsProperlyIntersect(
              a,
              b,
              { x: this.segAx[idx], y: this.segAy[idx] },
              { x: this.segBx[idx], y: this.segBy[idx] },
              eps
            )
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Returns true if any indexed point or segment intersects or lies inside triangle (a, b, c).
   */
  anyFeatureInTriangle(a, b, c) {
    const tMinX = Math.min(a.x, b.x, c.x);
    const tMaxX = Math.max(a.x, b.x, c.x);
    const tMinY = Math.min(a.y, b.y, c.y);
    const tMaxY = Math.max(a.y, b.y, c.y);

    const cx0 = Math.max(0, Math.floor((tMinX - this.minX) * this.invCellSize));
    const cx1 = Math.min(this.gridW - 1, Math.floor((tMaxX - this.minX) * this.invCellSize));
    const cy0 = Math.max(0, Math.floor((tMinY - this.minY) * this.invCellSize));
    const cy1 = Math.min(this.gridH - 1, Math.floor((tMaxY - this.minY) * this.invCellSize));
    if (cx0 > cx1 || cy0 > cy1) return false;

    const stamp = this._nextStamp();
    for (let cy = cy0; cy <= cy1; cy++) {
      const row = cy * this.gridW;
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = row + cx;
        const pStart = this.ptOffsets[cell];
        const pEnd = this.ptOffsets[cell + 1];
        for (let k = pStart; k < pEnd; k++) {
          const idx = this.ptIds[k];
          if (this._ptSeen[idx] === stamp) continue;
          this._ptSeen[idx] = stamp;
          const p = { x: this.ptX[idx], y: this.ptY[idx] };
          if (pointInTriangleInclusive(p, a, b, c)) return true;
        }

        const sStart = this.segOffsets[cell];
        const sEnd = this.segOffsets[cell + 1];
        for (let k = sStart; k < sEnd; k++) {
          const idx = this.segIds[k];
          if (this._segSeen[idx] === stamp) continue;
          this._segSeen[idx] = stamp;
          const s0 = { x: this.segAx[idx], y: this.segAy[idx] };
          const s1 = { x: this.segBx[idx], y: this.segBy[idx] };
          if (
            pointInTriangleInclusive(s0, a, b, c) ||
            pointInTriangleInclusive(s1, a, b, c) ||
            segmentsIntersectOrTouch(s0, s1, a, b) ||
            segmentsIntersectOrTouch(s0, s1, b, c) ||
            segmentsIntersectOrTouch(s0, s1, c, a)
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

/**
 * Build a fast Y-slab CSR index over polygon edges for O(1)-average pointInPolygon queries.
 */
export function buildPolyYSlabIndex(poly) {
  const n = poly.length;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const bx = new Float64Array(n);
  const by = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    ax[i] = p.x;
    ay[i] = p.y;
    bx[i] = q.x;
    by[i] = q.y;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const numSlabs = Math.min(64, Math.max(4, n));
  const spanY = Math.max(maxY - minY, 1e-6);
  const invSlabH = numSlabs / spanY;
  const counts = new Int32Array(numSlabs);
  const pad = 1e-6;

  for (let i = 0; i < n; i++) {
    const eMinY = (ay[i] < by[i] ? ay[i] : by[i]) - pad;
    const eMaxY = (ay[i] > by[i] ? ay[i] : by[i]) + pad;
    const s0 = Math.max(0, Math.floor((eMinY - minY) * invSlabH));
    const s1 = Math.min(numSlabs - 1, Math.floor((eMaxY - minY) * invSlabH));
    for (let s = s0; s <= s1; s++) counts[s]++;
  }

  const offsets = new Int32Array(numSlabs + 1);
  for (let s = 0; s < numSlabs; s++) offsets[s + 1] = offsets[s] + counts[s];
  const edges = new Int32Array(offsets[numSlabs]);
  counts.fill(0);

  for (let i = 0; i < n; i++) {
    const eMinY = (ay[i] < by[i] ? ay[i] : by[i]) - pad;
    const eMaxY = (ay[i] > by[i] ? ay[i] : by[i]) + pad;
    const s0 = Math.max(0, Math.floor((eMinY - minY) * invSlabH));
    const s1 = Math.min(numSlabs - 1, Math.floor((eMaxY - minY) * invSlabH));
    for (let s = s0; s <= s1; s++) {
      edges[offsets[s] + counts[s]++] = i;
    }
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    numSlabs,
    invSlabH,
    offsets,
    edges,
    ax,
    ay,
    bx,
    by,
  };
}

export function pointInPolyFast(px, py, slab) {
  const eps = 1e-8;
  if (
    px < slab.minX - eps ||
    px > slab.maxX + eps ||
    py < slab.minY - eps ||
    py > slab.maxY + eps
  ) {
    return 'outside';
  }
  const s = Math.max(
    0,
    Math.min(slab.numSlabs - 1, Math.floor((py - slab.minY) * slab.invSlabH))
  );
  const start = slab.offsets[s];
  const end = slab.offsets[s + 1];
  const epsSq = eps * eps;
  let inside = false;

  for (let k = start; k < end; k++) {
    const e = slab.edges[k];
    const ax = slab.ax[e];
    const ay = slab.ay[e];
    const bx = slab.bx[e];
    const by = slab.by[e];
    if (pointToSegDistSqXY(px, py, ax, ay, bx, by) <= epsSq) {
      return 'boundary';
    }
    if (
      ay > py !== by > py &&
      px < ((bx - ax) * (py - ay)) / (by - ay) + ax
    ) {
      inside = !inside;
    }
  }
  return inside ? 'inside' : 'outside';
}

/**
 * Independent containment, simplicity, winding, and clearance audit.
 * Checks EVERY vertex, EVERY segment, and EVERY polygon boundary edge
 * using Y-slab point-in-polygon and SpatialIndex edge clearance checks.
 */
export function verifyContainment(
  poly,
  segments,
  points,
  requiredBuffer = 0,
  spatialIndex = null
) {
  const n = poly ? poly.length : 0;
  const isCCW = n >= 3 && polygonSignedArea(poly) > 0;
  const simple = n >= 3 && isSimplePolygon(poly);

  if (n < 3) {
    return {
      valid: false,
      isSimple: false,
      isCCW: false,
      allPointsInside: points.length === 0,
      allSegmentsInside: segments.length === 0,
      containedPoints: 0,
      totalPoints: points.length,
      containedSegments: 0,
      totalSegments: segments.length,
      minClearance: 0,
      vertexCount: n,
    };
  }

  const slab = buildPolyYSlabIndex(poly);
  let containedPoints = 0;
  for (let i = 0; i < points.length; i++) {
    if (pointInPolyFast(points[i].x, points[i].y, slab) !== 'outside') {
      containedPoints++;
    }
  }

  // Edge clearance & crossing check via SpatialIndex
  const idx =
    spatialIndex ||
    (segments.length + points.length > 150
      ? new SpatialIndex(segments, points)
      : null);

  let minClearance = Infinity;
  let anyEdgeCrossed = false;

  if (idx) {
    for (let i = 0; i < n; i++) {
      const e0 = poly[i];
      const e1 = poly[(i + 1) % n];
      const d = idx.minDistToSegment(e0, e1);
      if (d < minClearance) minClearance = d;
      if (d <= 1e-8 && !anyEdgeCrossed) {
        if (idx.anySegmentProperlyIntersects(e0, e1, 1e-8)) {
          anyEdgeCrossed = true;
        }
      }
    }
  } else {
    let minDistSq = Infinity;
    for (let pIdx = 0; pIdx < points.length; pIdx++) {
      const p = points[pIdx];
      for (let i = 0; i < n; i++) {
        const d2 = pointToSegDistSqXY(
          p.x,
          p.y,
          slab.ax[i],
          slab.ay[i],
          slab.bx[i],
          slab.by[i]
        );
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
    for (let sIdx = 0; sIdx < segments.length; sIdx++) {
      const [a, b] = segments[sIdx];
      for (let i = 0; i < n; i++) {
        const e0 = poly[i];
        const e1 = poly[(i + 1) % n];
        if (!anyEdgeCrossed && segmentsProperlyIntersect(a, b, e0, e1, 1e-8)) {
          anyEdgeCrossed = true;
        }
        const d2 = segToSegDistSqXY(a.x, a.y, b.x, b.y, e0.x, e0.y, e1.x, e1.y);
        if (d2 < minDistSq) minDistSq = d2;
      }
    }
    minClearance = Number.isFinite(minDistSq) ? Math.sqrt(minDistSq) : 0;
  }

  if (!Number.isFinite(minClearance)) minClearance = 0;

  let containedSegments = 0;
  if (!anyEdgeCrossed) {
    for (let i = 0; i < segments.length; i++) {
      const [a, b] = segments[i];
      if (
        pointInPolyFast(a.x, a.y, slab) !== 'outside' &&
        pointInPolyFast(b.x, b.y, slab) !== 'outside'
      ) {
        containedSegments++;
      }
    }
  } else {
    for (let i = 0; i < segments.length; i++) {
      const [a, b] = segments[i];
      const locA = pointInPolyFast(a.x, a.y, slab);
      const locB = pointInPolyFast(b.x, b.y, slab);
      if (locA === 'outside' || locB === 'outside') continue;
      let crosses = false;
      for (let e = 0; e < n; e++) {
        if (segmentsProperlyIntersect(a, b, poly[e], poly[(e + 1) % n], 1e-8)) {
          crosses = true;
          break;
        }
      }
      if (!crosses) containedSegments++;
    }
  }

  const allPointsInside = containedPoints === points.length;
  const allSegmentsInside = containedSegments === segments.length;
  const bufferOk =
    requiredBuffer <= 0 || minClearance >= requiredBuffer - 1e-2;

  return {
    valid: simple && isCCW && allPointsInside && allSegmentsInside && bufferOk,
    isSimple: simple,
    isCCW,
    allPointsInside,
    allSegmentsInside,
    containedPoints,
    totalPoints: points.length,
    containedSegments,
    totalSegments: segments.length,
    minClearance,
    vertexCount: n,
  };
}
