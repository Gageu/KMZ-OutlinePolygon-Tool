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
 */
export function isSimplePolygon(poly) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (distSq(a, b) <= 1e-16) return false;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (segmentsIntersectOrTouch(a, b, c, d, 1e-9)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Uniform grid spatial index over line segments and standalone points
 * for fast clearance queries and triangle-emptiness checks during polygon simplification.
 */
export class SpatialIndex {
  constructor(segments, points) {
    this.segments = segments;
    this.points = points;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    for (const [a, b] of segments) {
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

    const span = Math.max(maxX - minX, maxY - minY, 1);
    const totalItems = Math.max(1, segments.length + points.length);
    const targetSide = Math.max(4, Math.min(96, Math.round(Math.sqrt(totalItems))));
    this.cellSize = span / targetSide;
    this.minX = minX - this.cellSize;
    this.minY = minY - this.cellSize;

    this.segBuckets = new Map();
    this.ptBuckets = new Map();
    this._segSeen = new Int32Array(segments.length);
    this._ptSeen = new Int32Array(points.length);
    this._stamp = 1;

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const cx = Math.floor((p.x - this.minX) / this.cellSize);
      const cy = Math.floor((p.y - this.minY) / this.cellSize);
      const key = `${cx},${cy}`;
      let list = this.ptBuckets.get(key);
      if (!list) {
        list = [];
        this.ptBuckets.set(key, list);
      }
      list.push(i);
    }

    for (let i = 0; i < segments.length; i++) {
      const [a, b] = segments[i];
      const x0 = Math.floor((Math.min(a.x, b.x) - this.minX) / this.cellSize);
      const x1 = Math.floor((Math.max(a.x, b.x) - this.minX) / this.cellSize);
      const y0 = Math.floor((Math.min(a.y, b.y) - this.minY) / this.cellSize);
      const y1 = Math.floor((Math.max(a.y, b.y) - this.minY) / this.cellSize);
      for (let cy = y0; cy <= y1; cy++) {
        for (let cx = x0; cx <= x1; cx++) {
          const key = `${cx},${cy}`;
          let list = this.segBuckets.get(key);
          if (!list) {
            list = [];
            this.segBuckets.set(key, list);
          }
          list.push(i);
        }
      }
    }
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
   */
  minDistToSegment(a, b, stopIfBelow = -1) {
    // Fast check: scan cells within expanding bounding box only if total features are large;
    // for small feature counts direct scan is faster and simpler.
    if (this.segments.length + this.points.length <= 120) {
      let minD2 = Infinity;
      const stopD2 = stopIfBelow >= 0 ? stopIfBelow * stopIfBelow : -1;
      for (const p of this.points) {
        const d2 = pointToSegmentDistSq(p, a, b);
        if (d2 < minD2) {
          minD2 = d2;
          if (d2 < stopD2) return Math.sqrt(d2);
        }
      }
      for (const [c, d] of this.segments) {
        const d2 = segmentToSegmentDistSq(a, b, c, d);
        if (d2 < minD2) {
          minD2 = d2;
          if (d2 < stopD2) return Math.sqrt(d2);
        }
      }
      return Math.sqrt(minD2);
    }

    // Ring-expanding search over grid cells around segment AABB
    const sMinX = Math.min(a.x, b.x);
    const sMaxX = Math.max(a.x, b.x);
    const sMinY = Math.min(a.y, b.y);
    const sMaxY = Math.max(a.y, b.y);

    const cx0 = Math.floor((sMinX - this.minX) / this.cellSize);
    const cx1 = Math.floor((sMaxX - this.minX) / this.cellSize);
    const cy0 = Math.floor((sMinY - this.minY) / this.cellSize);
    const cy1 = Math.floor((sMaxY - this.minY) / this.cellSize);

    const stamp = this._nextStamp();
    let minD2 = Infinity;
    const stopD2 = stopIfBelow >= 0 ? stopIfBelow * stopIfBelow : -1;

    // Limit ring expansion to full grid if needed, else stop as soon as ring exceeds sqrt(minD2)
    let r = 0;
    const maxR = 150;
    while (r <= maxR) {
      const ringDist = Math.max(0, (r - 1) * this.cellSize);
      if (ringDist * ringDist > minD2) break;

      const xLo = cx0 - r;
      const xHi = cx1 + r;
      const yLo = cy0 - r;
      const yHi = cy1 + r;

      for (let cy = yLo; cy <= yHi; cy++) {
        for (let cx = xLo; cx <= xHi; cx++) {
          if (r > 0 && cx > xLo && cx < xHi && cy > yLo && cy < yHi) {
            continue;
          }
          const key = `${cx},${cy}`;
          const ptList = this.ptBuckets.get(key);
          if (ptList) {
            for (const idx of ptList) {
              if (this._ptSeen[idx] === stamp) continue;
              this._ptSeen[idx] = stamp;
              const d2 = pointToSegmentDistSq(this.points[idx], a, b);
              if (d2 < minD2) {
                minD2 = d2;
                if (d2 < stopD2) return Math.sqrt(d2);
              }
            }
          }
          const segList = this.segBuckets.get(key);
          if (segList) {
            for (const idx of segList) {
              if (this._segSeen[idx] === stamp) continue;
              this._segSeen[idx] = stamp;
              const [c, d] = this.segments[idx];
              const d2 = segmentToSegmentDistSq(a, b, c, d);
              if (d2 < minD2) {
                minD2 = d2;
                if (d2 < stopD2) return Math.sqrt(d2);
              }
            }
          }
        }
      }
      r++;
    }

    if (!Number.isFinite(minD2)) {
      // Fallback exact scan if grid was sparse beyond maxR
      for (const p of this.points) {
        const d2 = pointToSegmentDistSq(p, a, b);
        if (d2 < minD2) minD2 = d2;
      }
      for (const [c, d] of this.segments) {
        const d2 = segmentToSegmentDistSq(a, b, c, d);
        if (d2 < minD2) minD2 = d2;
      }
    }

    return Math.sqrt(minD2);
  }

  /**
   * Returns true if any indexed point or segment intersects or lies inside triangle (a, b, c).
   */
  anyFeatureInTriangle(a, b, c) {
    const tMinX = Math.min(a.x, b.x, c.x);
    const tMaxX = Math.max(a.x, b.x, c.x);
    const tMinY = Math.min(a.y, b.y, c.y);
    const tMaxY = Math.max(a.y, b.y, c.y);

    const cx0 = Math.floor((tMinX - this.minX) / this.cellSize);
    const cx1 = Math.floor((tMaxX - this.minX) / this.cellSize);
    const cy0 = Math.floor((tMinY - this.minY) / this.cellSize);
    const cy1 = Math.floor((tMaxY - this.minY) / this.cellSize);

    const stamp = this._nextStamp();

    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = `${cx},${cy}`;
        const ptList = this.ptBuckets.get(key);
        if (ptList) {
          for (const idx of ptList) {
            if (this._ptSeen[idx] === stamp) continue;
            this._ptSeen[idx] = stamp;
            const p = this.points[idx];
            if (pointInTriangleInclusive(p, a, b, c)) return true;
          }
        }
        const segList = this.segBuckets.get(key);
        if (segList) {
          for (const idx of segList) {
            if (this._segSeen[idx] === stamp) continue;
            this._segSeen[idx] = stamp;
            const [s0, s1] = this.segments[idx];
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
    }
    return false;
  }
}

/**
 * Independent containment, simplicity, winding, and clearance audit.
 * Checks EVERY vertex, EVERY segment, and EVERY polygon boundary edge.
 */
export function verifyContainment(poly, segments, points, requiredBuffer = 0) {
  const n = poly ? poly.length : 0;
  const isCCW = n >= 3 && polygonSignedArea(poly) > 0;
  const simple = n >= 3 && isSimplePolygon(poly);

  let containedPoints = 0;
  let minDistSq = Infinity;

  const checkMinDistToEdges = (pt) => {
    for (let i = 0; i < n; i++) {
      const d2 = pointToSegmentDistSq(pt, poly[i], poly[(i + 1) % n]);
      if (d2 < minDistSq) minDistSq = d2;
    }
  };

  for (const p of points) {
    const loc = pointInPolygon(p, poly, 1e-8);
    if (loc !== 'outside') {
      containedPoints++;
    }
    checkMinDistToEdges(p);
  }

  let containedSegments = 0;
  for (const [a, b] of segments) {
    const locA = pointInPolygon(a, poly, 1e-8);
    const locB = pointInPolygon(b, poly, 1e-8);
    let crossesEdge = false;
    for (let i = 0; i < n; i++) {
      const e0 = poly[i];
      const e1 = poly[(i + 1) % n];
      if (segmentsProperlyIntersect(a, b, e0, e1, 1e-8)) {
        crossesEdge = true;
        break;
      }
      const d2 = segmentToSegmentDistSq(a, b, e0, e1);
      if (d2 < minDistSq) minDistSq = d2;
    }
    if (locA !== 'outside' && locB !== 'outside' && !crossesEdge) {
      containedSegments++;
    }
  }

  const allPointsInside = containedPoints === points.length;
  const allSegmentsInside = containedSegments === segments.length;
  const minClearance = Number.isFinite(minDistSq) ? Math.sqrt(minDistSq) : 0;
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
