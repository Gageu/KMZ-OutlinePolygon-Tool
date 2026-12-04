/**
 * Minimum-area enclosing k-gon optimization:
 *  - Convex mode: Minkowski buffer + Greedy edge elimination + Rotating Calipers OBB +
 *    multi-start support-function coordinate descent with golden-section search.
 *  - Tight-Fit (Concave) mode: OBB-aligned 2D Felzenszwalb-Huttenlocher Euclidean Distance
 *    Transform + MST component bridging + hole flood-fill + Marching Squares contour +
 *    topology- and containment-preserving simplification down to targetK vertices.
 */

import { LocalProjection } from './geo.js';
import {
  SpatialIndex,
  convexHull,
  cross,
  dist,
  distSq,
  ensureCCW,
  minimumAreaOBB,
  pointInTriangleInclusive,
  polygonArea,
  polygonPerimeter,
  polygonSignedArea,
  segmentsIntersectOrTouch,
  verifyContainment,
} from './geometry.js';

const TWO_PI = Math.PI * 2;
const GOLDEN_RATIO_INV = (Math.sqrt(5) - 1) / 2;

function normalizeAngle(theta) {
  let a = theta % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

/**
 * Expand a convex hull by rEff using Minkowski sum with a circumscribed regular 24-gon.
 * Every point on the circle of radius rEff lies strictly inside the 24-gon.
 */
function buildBufferedConvexHull(h0, rEff) {
  if (!h0 || h0.length === 0) return [];
  const N = 24;
  const R = rEff / Math.cos(Math.PI / N);
  const offsets = [];
  for (let i = 0; i < N; i++) {
    const a = (TWO_PI * i) / N;
    offsets.push({ x: R * Math.cos(a), y: R * Math.sin(a) });
  }
  const cloud = [];
  for (const p of h0) {
    for (const o of offsets) {
      cloud.push({ x: p.x + o.x, y: p.y + o.y });
    }
  }
  return convexHull(cloud);
}

/**
 * Given sorted outward normal angles thetas[0..k-1] and a convex hull H,
 * intersect consecutive supporting half-planes to form the enclosing convex k-gon.
 * Returns null if any consecutive angle gap >= pi or any edge vanishes/inverts.
 */
function polygonFromNormals(hull, thetas) {
  const k = thetas.length;
  if (k < 3) return null;

  const normals = new Array(k);
  const ds = new Array(k);

  for (let j = 0; j < k; j++) {
    const nx = Math.cos(thetas[j]);
    const ny = Math.sin(thetas[j]);
    normals[j] = { x: nx, y: ny };
    let maxD = -Infinity;
    for (let i = 0; i < hull.length; i++) {
      const p = hull[i];
      const dot = p.x * nx + p.y * ny;
      if (dot > maxD) maxD = dot;
    }
    ds[j] = maxD;
  }

  // Check cyclic angle gaps
  for (let j = 0; j < k; j++) {
    const a0 = thetas[j];
    const a1 = thetas[(j + 1) % k];
    let gap = a1 - a0;
    if (j === k - 1) gap += TWO_PI;
    if (gap <= 1e-6 || gap >= Math.PI - 1e-6) {
      return null;
    }
  }

  const poly = new Array(k);
  for (let j = 0; j < k; j++) {
    const jNext = (j + 1) % k;
    const n1 = normals[j];
    const n2 = normals[jNext];
    const det = n1.x * n2.y - n1.y * n2.x;
    if (det <= 1e-9) return null;
    const d1 = ds[j];
    const d2 = ds[jNext];
    poly[j] = {
      x: (d1 * n2.y - d2 * n1.y) / det,
      y: (n1.x * d2 - n2.x * d1) / det,
    };
  }

  // Validate positive forward edge lengths so every edge actually supports the polygon
  for (let j = 0; j < k; j++) {
    const vPrev = poly[(j - 1 + k) % k];
    const vCurr = poly[j];
    const tx = -normals[j].y;
    const ty = normals[j].x;
    const forward = (vCurr.x - vPrev.x) * tx + (vCurr.y - vPrev.y) * ty;
    if (forward <= 1e-7) return null;
  }

  const area = polygonSignedArea(poly);
  if (!(area > 0) || !Number.isFinite(area)) return null;
  return { poly, area };
}

/**
 * Candidate A: Greedy edge elimination starting from the buffered convex hull H.
 * Repeatedly drops the edge whose removal adds the smallest exterior triangle.
 */
function greedyEdgeEliminationNormals(hull, targetK) {
  const n = hull.length;
  if (n <= targetK) return null;

  // Build initial list of edges with outward normals
  const edges = [];
  for (let i = 0; i < n; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-12) continue;
    // Outward normal for CCW polygon edge a -> b is (dy, -dx) / len
    const nx = dy / len;
    const ny = -dx / len;
    let maxD = -Infinity;
    for (const p of hull) {
      const dot = p.x * nx + p.y * ny;
      if (dot > maxD) maxD = dot;
    }
    edges.push({
      theta: Math.atan2(ny, nx),
      nx,
      ny,
      d: maxD,
    });
  }

  // Ensure strictly ascending order starting from smallest angle in (-pi, pi]
  edges.sort((a, b) => a.theta - b.theta);
  const work = edges.map((e) => ({ ...e, theta: normalizeAngle(e.theta) }));
  work.sort((a, b) => a.theta - b.theta);

  const intersectLines = (e1, e2) => {
    const det = e1.nx * e2.ny - e1.ny * e2.nx;
    if (det <= 1e-10) return null;
    return {
      x: (e1.d * e2.ny - e2.d * e1.ny) / det,
      y: (e1.nx * e2.d - e2.nx * e1.d) / det,
    };
  };

  while (work.length > targetK) {
    const m = work.length;
    let bestIdx = -1;
    let bestAddedArea = Infinity;

    for (let i = 0; i < m; i++) {
      const prev = work[(i - 1 + m) % m];
      const curr = work[i];
      const next = work[(i + 1) % m];

      let gap = next.theta - prev.theta;
      if (gap <= 0) gap += TWO_PI;
      if (gap >= Math.PI - 1e-6) continue;

      const pNew = intersectLines(prev, next);
      const p1 = intersectLines(prev, curr);
      const p2 = intersectLines(curr, next);
      if (!pNew || !p1 || !p2) continue;

      const added = Math.abs(0.5 * cross(p1, p2, pNew));
      if (added < bestAddedArea) {
        bestAddedArea = added;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    work.splice(bestIdx, 1);
  }

  if (work.length !== targetK) return null;
  return work.map((e) => e.theta);
}

/**
 * 1D Golden-Section Search minimizing fn(x) on [a, b].
 */
function goldenSectionMinimize(fn, a, b, iters = 18) {
  let lo = a;
  let hi = b;
  let x1 = hi - GOLDEN_RATIO_INV * (hi - lo);
  let x2 = lo + GOLDEN_RATIO_INV * (hi - lo);
  let f1 = fn(x1);
  let f2 = fn(x2);

  for (let it = 0; it < iters; it++) {
    if (f1 < f2) {
      hi = x2;
      x2 = x1;
      f2 = f1;
      x1 = hi - GOLDEN_RATIO_INV * (hi - lo);
      f1 = fn(x1);
    } else {
      lo = x1;
      x1 = x2;
      f1 = f2;
      x2 = lo + GOLDEN_RATIO_INV * (hi - lo);
      f2 = fn(x2);
    }
  }
  const bestX = f1 < f2 ? x1 : x2;
  const bestF = f1 < f2 ? f1 : f2;
  return { x: bestX, f: bestF };
}

/**
 * Optimize a vector of k outward normal angles around a buffered convex hull H
 * using coordinate descent + golden-section search.
 */
function optimizeNormalsCoordinateDescent(hull, initThetas) {
  const k = initThetas.length;
  // Unwrap angles monotonically so theta[0] < theta[1] < ... < theta[k-1] < theta[0] + 2*pi
  const thetas = [...initThetas].map(normalizeAngle).sort((a, b) => a - b);
  let current = polygonFromNormals(hull, thetas);
  if (!current) return null;

  for (let pass = 0; pass < 18; pass++) {
    const startArea = current.area;

    for (let j = 0; j < k; j++) {
      const prevAngle = j === 0 ? thetas[k - 1] - TWO_PI : thetas[j - 1];
      const nextAngle = j === k - 1 ? thetas[0] + TWO_PI : thetas[j + 1];

      // Constraint: prevAngle < theta_j < nextAngle AND both gaps < pi - 1e-4
      const margin = 1e-4;
      const lo = Math.max(prevAngle + margin, nextAngle - (Math.PI - margin));
      const hi = Math.min(nextAngle - margin, prevAngle + (Math.PI - margin));
      if (hi - lo <= 1e-5) continue;

      const evalTheta = (val) => {
        const trial = thetas.slice();
        trial[j] = normalizeAngle(val);
        trial.sort((a, b) => a - b);
        const res = polygonFromNormals(hull, trial);
        return res ? res.area : Infinity;
      };

      // Coarse 9-point scan across (lo, hi)
      const samples = 9;
      let bestSampleX = thetas[j];
      // Unwrap current angle into [lo, hi]
      while (bestSampleX < prevAngle) bestSampleX += TWO_PI;
      while (bestSampleX > nextAngle) bestSampleX -= TWO_PI;
      let bestSampleF = current.area;

      const step = (hi - lo) / (samples + 1);
      for (let s = 1; s <= samples; s++) {
        const x = lo + s * step;
        const f = evalTheta(x);
        if (f < bestSampleF) {
          bestSampleF = f;
          bestSampleX = x;
        }
      }

      const subLo = Math.max(lo, bestSampleX - step);
      const subHi = Math.min(hi, bestSampleX + step);
      const refined = goldenSectionMinimize(evalTheta, subLo, subHi, 18);

      const candVal = refined.f < bestSampleF ? refined.x : bestSampleX;
      const candArea = Math.min(refined.f, bestSampleF);

      if (candArea < current.area) {
        const trial = thetas.slice();
        trial[j] = normalizeAngle(candVal);
        trial.sort((a, b) => a - b);
        const res = polygonFromNormals(hull, trial);
        if (res && res.area < current.area) {
          for (let i = 0; i < k; i++) thetas[i] = trial[i];
          current = res;
        }
      }
    }

    if ((startArea - current.area) / Math.max(startArea, 1e-9) < 1e-5) {
      break;
    }
  }

  return current;
}

/**
 * Compute an enclosing convex k-gon (vertices <= targetK) around points + buffer.
 */
export function computeConvexEnclosingKgon(points, bufferMeters, targetK) {
  const k = Math.max(3, Math.round(targetK));
  const h0 = convexHull(points);
  const extent = h0.length >= 2 ? dist(h0[0], h0[Math.floor(h0.length / 2)]) : 0;
  const rEff =
    extent < 0.01 && bufferMeters <= 0 ? 5.0 : Math.max(bufferMeters, 0.05);

  const bufferedHull = buildBufferedConvexHull(h0, rEff);
  if (bufferedHull.length <= k) {
    const ccw = ensureCCW(bufferedHull);
    return { poly: ccw, area: polygonArea(ccw), rEff };
  }

  const candidates = [];

  // Candidate A: Greedy edge elimination
  const greedyThetas = greedyEdgeEliminationNormals(bufferedHull, k);
  if (greedyThetas) {
    const res = polygonFromNormals(bufferedHull, greedyThetas);
    if (res) candidates.push({ tag: 'greedy', thetas: greedyThetas, ...res });
  }

  // Candidate B: Rotating Calipers OBB for k = 4
  if (k === 4) {
    const obb = minimumAreaOBB(h0);
    const obbThetas = [
      obb.angle,
      obb.angle + Math.PI / 2,
      obb.angle + Math.PI,
      obb.angle + (3 * Math.PI) / 2,
    ]
      .map(normalizeAngle)
      .sort((a, b) => a - b);
    const res = polygonFromNormals(bufferedHull, obbThetas);
    if (res) candidates.push({ tag: 'obb', thetas: obbThetas, ...res });
  }

  // Candidate C: 8 multi-start uniform angle families
  for (let s = 0; s < 8; s++) {
    const phase = (TWO_PI * s) / (8 * k);
    const thetas = [];
    for (let j = 0; j < k; j++) {
      thetas.push(normalizeAngle((TWO_PI * j) / k + phase));
    }
    thetas.sort((a, b) => a - b);
    const res = polygonFromNormals(bufferedHull, thetas);
    if (res) candidates.push({ tag: `uniform-${s}`, thetas, ...res });
  }

  // Pick top 3 candidates (always retaining greedy and obb if present)
  const prioritized = [];
  const greedyCand = candidates.find((c) => c.tag === 'greedy');
  const obbCand = candidates.find((c) => c.tag === 'obb');
  if (greedyCand) prioritized.push(greedyCand);
  if (obbCand) prioritized.push(obbCand);

  const others = candidates
    .filter((c) => c.tag !== 'greedy' && c.tag !== 'obb')
    .sort((a, b) => a.area - b.area);
  for (const c of others) {
    if (prioritized.length >= 3) break;
    prioritized.push(c);
  }

  let best = null;
  for (const cand of prioritized) {
    if (!best || cand.area < best.area) {
      best = { poly: cand.poly, area: cand.area };
    }
    const opt = optimizeNormalsCoordinateDescent(bufferedHull, cand.thetas);
    if (opt && (!best || opt.area < best.area)) {
      best = opt;
    }
  }

  if (!best) {
    // Fallback to buffered hull (should never happen for valid k >= 3)
    const ccw = ensureCCW(bufferedHull);
    return { poly: ccw, area: polygonArea(ccw), rEff };
  }

  const ccw = ensureCCW(best.poly);
  return { poly: ccw, area: polygonArea(ccw), rEff };
}

/* ============================================================================
 * Tight-Fit (Concave) k-gon via 2D Felzenszwalb-Huttenlocher Squared EDT,
 * MST Bridging, Hole Flood-Fill, Marching Squares, and Exact Safe Simplification
 * ========================================================================== */

/**
 * Exact 1D Squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher 2012).
 * Input f[0..n-1] (0 for seeds, INF for non-seeds), output d[0..n-1] in squared grid cells.
 */
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;

  for (let q = 1; q < n; q++) {
    let s;
    while (true) {
      const r = v[k];
      s = ((f[q] + q * q) - (f[r] + r * r)) / (2 * q - 2 * r);
      if (s <= z[k]) {
        k--;
      } else {
        break;
      }
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const diff = q - r;
    d[q] = diff * diff + f[r];
  }
}

/**
 * Exact 2D Euclidean Distance Transform in meters over boolean seed mask.
 */
function computeEdt2D(seeds, width, height, cellSize) {
  const INF = 1e20;
  const total = width * height;
  const grid = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    grid[i] = seeds[i] ? 0 : INF;
  }

  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // Transform along columns (y)
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = grid[y * width + x];
    }
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) {
      grid[y * width + x] = d[y];
    }
  }

  // Transform along rows (x)
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      f[x] = grid[rowOff + x];
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x++) {
      grid[rowOff + x] = Math.sqrt(d[x]) * cellSize;
    }
  }

  return grid;
}

/**
 * Rasterize a segment in grid coordinates (gx, gy) into boolean seeds array.
 */
function rasterizeSegmentToSeeds(ax, ay, bx, by, width, height, seeds) {
  const len = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(len / 0.4));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const gx = Math.round(ax + t * (bx - ax));
    const gy = Math.round(ay + t * (by - ay));
    if (gx >= 0 && gx < width && gy >= 0 && gy < height) {
      seeds[gy * width + gx] = 1;
    }
  }
}

/**
 * Find 4-connected components of `inside` mask and bridge disconnected islands
 * using Prim's MST over subsampled boundary cells.
 */
function bridgeDisconnectedComponents(inside, width, height, seeds) {
  const total = width * height;
  const labels = new Int32Array(total);
  labels.fill(-1);
  const components = [];
  const queue = new Int32Array(total);

  for (let idx = 0; idx < total; idx++) {
    if (!inside[idx] || labels[idx] !== -1) continue;
    const compId = components.length;
    const boundary = [];
    let qHead = 0;
    let qTail = 0;
    queue[qTail++] = idx;
    labels[idx] = compId;

    while (qHead < qTail) {
      const cur = queue[qHead++];
      const x = cur % width;
      const y = (cur - x) / width;
      let isBoundary = false;

      if (x > 0) {
        const n = cur - 1;
        if (inside[n]) {
          if (labels[n] === -1) {
            labels[n] = compId;
            queue[qTail++] = n;
          }
        } else isBoundary = true;
      } else isBoundary = true;

      if (x + 1 < width) {
        const n = cur + 1;
        if (inside[n]) {
          if (labels[n] === -1) {
            labels[n] = compId;
            queue[qTail++] = n;
          }
        } else isBoundary = true;
      } else isBoundary = true;

      if (y > 0) {
        const n = cur - width;
        if (inside[n]) {
          if (labels[n] === -1) {
            labels[n] = compId;
            queue[qTail++] = n;
          }
        } else isBoundary = true;
      } else isBoundary = true;

      if (y + 1 < height) {
        const n = cur + width;
        if (inside[n]) {
          if (labels[n] === -1) {
            labels[n] = compId;
            queue[qTail++] = n;
          }
        } else isBoundary = true;
      } else isBoundary = true;

      if (isBoundary) {
        boundary.push({ x, y });
      }
    }

    // Subsample boundary cells up to 80 per component
    if (boundary.length > 80) {
      const step = boundary.length / 80;
      const sampled = [];
      for (let i = 0; i < 80; i++) {
        sampled.push(boundary[Math.floor(i * step)]);
      }
      components.push(sampled);
    } else {
      components.push(boundary);
    }
  }

  if (components.length <= 1) return false;

  // Prim's MST over components
  const numComp = components.length;
  const connected = new Uint8Array(numComp);
  connected[0] = 1;
  const minCost = new Float64Array(numComp).fill(Infinity);
  const bestPair = new Array(numComp).fill(null);

  const closestPair = (cA, cB) => {
    let bestD2 = Infinity;
    let pa = cA[0];
    let pb = cB[0];
    for (const a of cA) {
      for (const b of cB) {
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          pa = a;
          pb = b;
        }
      }
    }
    return { d2: bestD2, pa, pb };
  };

  for (let c = 1; c < numComp; c++) {
    const res = closestPair(components[0], components[c]);
    minCost[c] = res.d2;
    bestPair[c] = [res.pa, res.pb];
  }

  for (let step = 1; step < numComp; step++) {
    let pick = -1;
    let pickD2 = Infinity;
    for (let c = 0; c < numComp; c++) {
      if (!connected[c] && minCost[c] < pickD2) {
        pickD2 = minCost[c];
        pick = c;
      }
    }
    if (pick === -1) break;
    connected[pick] = 1;
    const [pa, pb] = bestPair[pick];
    rasterizeSegmentToSeeds(pa.x, pa.y, pb.x, pb.y, width, height, seeds);

    for (let c = 0; c < numComp; c++) {
      if (connected[c]) continue;
      const res = closestPair(components[pick], components[c]);
      if (res.d2 < minCost[c]) {
        minCost[c] = res.d2;
        bestPair[c] = [res.pa, res.pb];
      }
    }
  }

  return true;
}

/**
 * Flood-fill exterior from grid boundary so interior holes are filled cleanly.
 */
function fillInteriorHoles(distGrid, inside, width, height, thresholdR, cellSize) {
  const total = width * height;
  const exterior = new Uint8Array(total);
  const queue = new Int32Array(total);
  let qHead = 0;
  let qTail = 0;

  const tryEnqueue = (idx) => {
    if (!inside[idx] && !exterior[idx]) {
      exterior[idx] = 1;
      queue[qTail++] = idx;
    }
  };

  for (let x = 0; x < width; x++) {
    tryEnqueue(x);
    tryEnqueue((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    tryEnqueue(y * width);
    tryEnqueue(y * width + (width - 1));
  }

  while (qHead < qTail) {
    const cur = queue[qHead++];
    const x = cur % width;
    const y = (cur - x) / width;
    if (x > 0) tryEnqueue(cur - 1);
    if (x + 1 < width) tryEnqueue(cur + 1);
    if (y > 0) tryEnqueue(cur - width);
    if (y + 1 < height) tryEnqueue(cur + width);
  }

  const field = new Float64Array(distGrid);
  const clampVal = thresholdR - 0.1 * cellSize;
  for (let i = 0; i < total; i++) {
    if (!exterior[i] && !inside[i]) {
      field[i] = Math.min(field[i], clampVal);
    }
  }
  return field;
}

/**
 * Extract closed iso-contour loops from scalar field `field <= level` via Marching Squares.
 * Uses linear edge interpolation and center-average saddle disambiguation.
 */
function extractMarchingSquaresLoop(field, width, height, level) {
  const segments = [];

  const interp = (v1, v2) => {
    const dv = v2 - v1;
    if (Math.abs(dv) < 1e-12) return 0.5;
    const t = (level - v1) / dv;
    return Math.max(1e-4, Math.min(1 - 1e-4, t));
  };

  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const v0 = field[y * width + x]; // bottom-left (x, y)
      const v1 = field[y * width + (x + 1)]; // bottom-right (x+1, y)
      const v2 = field[(y + 1) * width + (x + 1)]; // top-right (x+1, y+1)
      const v3 = field[(y + 1) * width + x]; // top-left (x, y+1)

      const b0 = v0 <= level ? 1 : 0;
      const b1 = v1 <= level ? 2 : 0;
      const b2 = v2 <= level ? 4 : 0;
      const b3 = v3 <= level ? 8 : 0;
      const code = b0 | b1 | b2 | b3;
      if (code === 0 || code === 15) continue;

      const eBottom = () => ({ x: x + interp(v0, v1), y });
      const eRight = () => ({ x: x + 1, y: y + interp(v1, v2) });
      const eTop = () => ({ x: x + interp(v3, v2), y: y + 1 });
      const eLeft = () => ({ x, y: y + interp(v0, v3) });

      const addSeg = (p, q) => {
        if (Math.hypot(p.x - q.x, p.y - q.y) > 1e-7) {
          segments.push([p, q]);
        }
      };

      switch (code) {
        case 1:
          addSeg(eLeft(), eBottom());
          break;
        case 2:
          addSeg(eBottom(), eRight());
          break;
        case 3:
          addSeg(eLeft(), eRight());
          break;
        case 4:
          addSeg(eRight(), eTop());
          break;
        case 5: {
          const center = 0.25 * (v0 + v1 + v2 + v3);
          if (center <= level) {
            addSeg(eLeft(), eTop());
            addSeg(eBottom(), eRight());
          } else {
            addSeg(eLeft(), eBottom());
            addSeg(eRight(), eTop());
          }
          break;
        }
        case 6:
          addSeg(eBottom(), eTop());
          break;
        case 7:
          addSeg(eLeft(), eTop());
          break;
        case 8:
          addSeg(eTop(), eLeft());
          break;
        case 9:
          addSeg(eTop(), eBottom());
          break;
        case 10: {
          const center = 0.25 * (v0 + v1 + v2 + v3);
          if (center <= level) {
            addSeg(eBottom(), eLeft());
            addSeg(eTop(), eRight());
          } else {
            addSeg(eBottom(), eRight());
            addSeg(eTop(), eLeft());
          }
          break;
        }
        case 11:
          addSeg(eTop(), eRight());
          break;
        case 12:
          addSeg(eRight(), eLeft());
          break;
        case 13:
          addSeg(eRight(), eBottom());
          break;
        case 14:
          addSeg(eBottom(), eLeft());
          break;
      }
    }
  }

  if (segments.length === 0) return null;

  // Chain segments into closed loops by snapped coordinate key
  const keyOf = (p) => `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)}`;
  const adj = new Map();
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i];
    const ka = keyOf(a);
    const kb = keyOf(b);
    if (!adj.has(ka)) adj.set(ka, []);
    if (!adj.has(kb)) adj.set(kb, []);
    adj.get(ka).push({ to: b, toKey: kb, segIdx: i });
    adj.get(kb).push({ to: a, toKey: ka, segIdx: i });
  }

  const used = new Uint8Array(segments.length);
  const loops = [];

  for (let i = 0; i < segments.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const [startPt, secondPt] = segments[i];
    const startKey = keyOf(startPt);
    let currKey = keyOf(secondPt);
    const loop = [startPt, secondPt];

    let guard = segments.length + 5;
    while (currKey !== startKey && guard-- > 0) {
      const neighbors = adj.get(currKey);
      if (!neighbors) break;
      let nextEdge = null;
      for (const edge of neighbors) {
        if (!used[edge.segIdx]) {
          nextEdge = edge;
          break;
        }
      }
      if (!nextEdge) break;
      used[nextEdge.segIdx] = 1;
      currKey = nextEdge.toKey;
      if (currKey !== startKey) {
        loop.push(nextEdge.to);
      }
    }

    if (loop.length >= 3) {
      loops.push(loop);
    }
  }

  if (loops.length === 0) return null;

  // Return largest-area loop in CCW order
  let bestLoop = null;
  let bestArea = -1;
  for (const loop of loops) {
    const a = polygonArea(loop);
    if (a > bestArea) {
      bestArea = a;
      bestLoop = loop;
    }
  }
  return bestLoop ? ensureCCW(bestLoop) : null;
}

/**
 * Pre-decimate very long nearly-straight grid chains (collinear within 1e-6 * cellSize)
 * safely using SpatialIndex so Phase 1/2 starts from clean vertices.
 */
function decimateCollinearSafe(poly, spatialIndex, rEff) {
  let pts = poly.slice();
  if (pts.length <= 4) return pts;
  const out = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = out.length > 0 ? out[out.length - 1] : pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const baseLenSq = distSq(prev, next);
    if (baseLenSq > 1e-12) {
      const area2 = Math.abs(cross(prev, curr, next));
      const height = area2 / Math.sqrt(baseLenSq);
      if (
        height < 1e-4 &&
        !spatialIndex.anyFeatureInTriangle(prev, curr, next) &&
        spatialIndex.minDistToSegment(prev, next, rEff) >= rEff
      ) {
        continue;
      }
    }
    out.push(curr);
  }
  return out.length >= 3 ? out : pts;
}

/**
 * Evaluate whether removing vertex `idx` (replacing vPrev -> vCurr -> vNext with vPrev -> vNext)
 * preserves polygon simplicity and optionally containment.
 */
function canShortcutVertex(poly, idx, requireContainment, spatialIndex, rEff) {
  const n = poly.length;
  if (n <= 3) return false;
  const iPrev = (idx - 1 + n) % n;
  const iNext = (idx + 1) % n;
  const vPrev = poly[iPrev];
  const vCurr = poly[idx];
  const vNext = poly[iNext];

  // Ensure no other polygon vertex lies inside or on triangle (vPrev, vCurr, vNext)
  for (let k = 0; k < n; k++) {
    if (k === iPrev || k === idx || k === iNext) continue;
    if (pointInTriangleInclusive(poly[k], vPrev, vCurr, vNext)) {
      return false;
    }
  }

  // Ensure chord (vPrev, vNext) does not intersect or touch any non-adjacent polygon edge
  for (let e = 0; e < n; e++) {
    const eNext = (e + 1) % n;
    if (
      e === iPrev ||
      e === idx ||
      eNext === iPrev ||
      eNext === idx ||
      e === iNext ||
      eNext === iNext
    ) {
      continue;
    }
    if (segmentsIntersectOrTouch(vPrev, vNext, poly[e], poly[eNext], 1e-9)) {
      return false;
    }
  }

  if (requireContainment) {
    if (spatialIndex.anyFeatureInTriangle(vPrev, vCurr, vNext)) {
      return false;
    }
    if (spatialIndex.minDistToSegment(vPrev, vNext, rEff) < rEff) {
      return false;
    }
  }

  return true;
}

/**
 * Evaluate whether convex edge (idx, idx+1) can be merged into intersection point v*
 * of forward ray (idx-1 -> idx) and backward ray (idx+2 -> idx+1), expanding outward.
 */
function evaluateConvexEdgeMerge(poly, idx) {
  const n = poly.length;
  if (n <= 4) return null;
  const i0 = (idx - 1 + n) % n;
  const i1 = idx;
  const i2 = (idx + 1) % n;
  const i3 = (idx + 2) % n;

  const p0 = poly[i0];
  const p1 = poly[i1];
  const p2 = poly[i2];
  const p3 = poly[i3];

  // Both corners should turn CCW (convex) or nearly straight
  const d1x = p1.x - p0.x;
  const d1y = p1.y - p0.y;
  const d2x = p2.x - p3.x;
  const d2y = p2.y - p3.y;

  // Solve p0 + t1 * d1 = p3 + t2 * d2 => t1 * d1 - t2 * d2 = p3 - p0
  const det = -d1x * d2y + d1y * d2x;
  if (Math.abs(det) <= 1e-9) return null;

  const rhsX = p3.x - p0.x;
  const rhsY = p3.y - p0.y;
  const t1 = (-rhsX * d2y + rhsY * d2x) / det;
  const t2 = (d1x * rhsY - d1y * rhsX) / det;

  // v* must extend strictly past p1 (t1 > 1) and past p2 (t2 > 1)
  if (t1 <= 1 + 1e-6 || t2 <= 1 + 1e-6) return null;
  // Reject extreme needle spikes (> 25x edge length extension)
  if (t1 > 25 || t2 > 25) return null;

  const vStar = { x: p0.x + t1 * d1x, y: p0.y + t1 * d1y };
  // Must lie strictly on the exterior (right) side of edge (p1 -> p2) for CCW polygon:
  // Wait: in CCW order p0 -> p1 -> p2 -> p3, exterior right side of p1->p2 has cross(p1, p2, vStar) < 0,
  // equivalently cross(p1, vStar, p2) > 0!
  const addedArea2 = cross(p1, vStar, p2);
  if (addedArea2 <= 1e-12) return null;

  // No other polygon vertex inside triangle (p1, vStar, p2)
  for (let k = 0; k < n; k++) {
    if (k === i1 || k === i2) continue;
    if (pointInTriangleInclusive(poly[k], p1, vStar, p2)) {
      return null;
    }
  }

  // New edges (p0 -> vStar) and (vStar -> p3) must not intersect non-adjacent edges
  for (let e = 0; e < n; e++) {
    const eNext = (e + 1) % n;
    // Skip edges touching i0, i1, i2, i3 appropriately
    const touchesNew1 = e === i0 || e === i1 || eNext === i0 || e === (i0 - 1 + n) % n;
    if (!touchesNew1 && segmentsIntersectOrTouch(p0, vStar, poly[e], poly[eNext], 1e-9)) {
      return null;
    }
    const touchesNew2 = e === i1 || e === i2 || e === i3 || eNext === i3;
    if (!touchesNew2 && segmentsIntersectOrTouch(vStar, p3, poly[e], poly[eNext], 1e-9)) {
      return null;
    }
  }

  return {
    type: 'merge',
    idx: i1,
    vStar,
    cost: 0.5 * addedArea2,
  };
}

/**
 * Compute best valid reduction move centered at vertex/edge `idx` in `poly`.
 */
function computeMoveAt(poly, idx, spatialIndex, rEff) {
  const n = poly.length;
  const iPrev = (idx - 1 + n) % n;
  const iNext = (idx + 1) % n;
  const vPrev = poly[iPrev];
  const vCurr = poly[idx];
  const vNext = poly[iNext];

  const c = cross(vPrev, vCurr, vNext);
  const baseLenSq = distSq(vPrev, vNext);

  let bestMove = null;
  const consider = (m) => {
    if (m && (!bestMove || m.cost < bestMove.cost)) {
      bestMove = m;
    }
  };

  if (Math.abs(c) < 1e-6 * Math.max(baseLenSq, 1)) {
    // Near-collinear vertex
    if (canShortcutVertex(poly, idx, true, spatialIndex, rEff)) {
      consider({ type: 'remove', idx, cost: 0 });
    } else if (c <= 0 && canShortcutVertex(poly, idx, false, spatialIndex, rEff)) {
      consider({ type: 'remove', idx, cost: Math.max(0, -0.5 * c) });
    }
  } else if (c > 0) {
    // Convex corner: try safe inward tightening first
    if (canShortcutVertex(poly, idx, true, spatialIndex, rEff)) {
      consider({ type: 'remove', idx, cost: -0.5 * c });
    }
    // Also evaluate convex edge merge of edge (idx, idx+1)
    consider(evaluateConvexEdgeMerge(poly, idx));
  } else {
    // Reflex corner (c < 0): chord (vPrev, vNext) expands polygon outward (cost = +area > 0)
    if (canShortcutVertex(poly, idx, false, spatialIndex, rEff)) {
      consider({ type: 'remove', idx, cost: -0.5 * c });
    }
  }

  return bestMove;
}

/**
 * Simplify simple CCW contour P down to <= targetK vertices while strictly maintaining
 * polygon simplicity and 100% feature containment + buffer clearance.
 */
function simplifyContourToK(initialPoly, segments, points, rEff, targetK) {
  const spatialIndex = new SpatialIndex(segments, points);
  let poly = decimateCollinearSafe(ensureCCW(initialPoly), spatialIndex, rEff);

  if (poly.length <= targetK) {
    return poly;
  }

  // Phase 1: Safe Inward Tightening (greedily trim convex ears that keep all features >= rEff inside)
  while (poly.length > 3) {
    const n = poly.length;
    let bestIdx = -1;
    let bestDelta = 0; // negative area change (most negative = largest shrinkage)

    for (let i = 0; i < n; i++) {
      const vPrev = poly[(i - 1 + n) % n];
      const vCurr = poly[i];
      const vNext = poly[(i + 1) % n];
      const c = cross(vPrev, vCurr, vNext);
      if (c <= 1e-12) continue;
      const delta = -0.5 * c;
      if (delta < bestDelta && canShortcutVertex(poly, i, true, spatialIndex, rEff)) {
        bestDelta = delta;
        bestIdx = i;
      }
    }

    if (bestIdx === -1) break;
    poly.splice(bestIdx, 1);
  }

  if (poly.length <= targetK) {
    return poly;
  }

  // Phase 2: Exact Outward / Minimum-Area Reduction down to targetK
  let moves = new Array(poly.length);
  for (let i = 0; i < poly.length; i++) {
    moves[i] = computeMoveAt(poly, i, spatialIndex, rEff);
  }

  while (poly.length > targetK) {
    let bestPos = -1;
    let bestMove = null;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (m && (!bestMove || m.cost < bestMove.cost)) {
        bestMove = m;
        bestPos = i;
      }
    }

    if (!bestMove) break;

    if (bestMove.type === 'remove') {
      const nOld = poly.length;
      poly.splice(bestPos, 1);
      moves.splice(bestPos, 1);
      const nNew = poly.length;
      if (nNew <= targetK) break;
      // Refresh affected local neighborhood around removal point
      for (let d = -2; d <= 1; d++) {
        const j = (bestPos + d + nNew) % nNew;
        moves[j] = computeMoveAt(poly, j, spatialIndex, rEff);
      }
      // Also guard if very small polygon
      if (nOld <= 8) {
        for (let j = 0; j < nNew; j++) {
          moves[j] = computeMoveAt(poly, j, spatialIndex, rEff);
        }
      }
    } else if (bestMove.type === 'merge') {
      const nOld = poly.length;
      const i1 = bestPos;
      const i2 = (i1 + 1) % nOld;
      poly[i1] = bestMove.vStar;
      poly.splice(i2, 1);
      moves.splice(i2, 1);
      const nNew = poly.length;
      if (nNew <= targetK) break;
      const anchor = i2 < i1 ? i1 - 1 : i1;
      for (let d = -2; d <= 2; d++) {
        const j = (anchor + d + nNew) % nNew;
        moves[j] = computeMoveAt(poly, j, spatialIndex, rEff);
      }
      if (nOld <= 10) {
        for (let j = 0; j < nNew; j++) {
          moves[j] = computeMoveAt(poly, j, spatialIndex, rEff);
        }
      }
    }
  }

  return ensureCCW(poly);
}

/**
 * Compute tight-fit (potentially concave) enclosing k-gon around segments and points.
 */
export function computeConcaveEnclosingKgon(segments, points, bufferMeters, targetK) {
  const k = Math.max(3, Math.round(targetK));
  const convexResult = computeConvexEnclosingKgon(points, bufferMeters, k);
  const rEff = convexResult.rEff;

  if (k <= 3 || points.length <= 2) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: false,
    };
  }

  const h0 = convexHull(points);
  const obb = minimumAreaOBB(h0);
  const W = obb.width;
  const H = obb.height;
  const maxDim = Math.max(W, H, rEff * 4, 1);

  let cellSize = maxDim / 180;
  let pad = rEff + 3.5 * cellSize;
  let gridW = Math.ceil((W + 2 * pad) / cellSize) + 2;
  let gridH = Math.ceil((H + 2 * pad) / cellSize) + 2;

  if (gridW * gridH > 40000) {
    const scale = Math.sqrt((gridW * gridH) / 40000);
    cellSize *= scale;
    pad = rEff + 3.5 * cellSize;
    gridW = Math.ceil((W + 2 * pad) / cellSize) + 2;
    gridH = Math.ceil((H + 2 * pad) / cellSize) + 2;
  }

  const toGrid = (p) => {
    const dx = p.x - obb.origin.x;
    const dy = p.y - obb.origin.y;
    const u = dx * obb.ux + dy * obb.uy;
    const v = dx * obb.vx + dy * obb.vy;
    return {
      gx: (u + pad) / cellSize,
      gy: (v + pad) / cellSize,
    };
  };

  const toLocal = (gx, gy) => {
    const u = gx * cellSize - pad;
    const v = gy * cellSize - pad;
    return {
      x: obb.origin.x + u * obb.ux + v * obb.vx,
      y: obb.origin.y + u * obb.uy + v * obb.vy,
    };
  };

  const seeds = new Uint8Array(gridW * gridH);
  for (const p of points) {
    const { gx, gy } = toGrid(p);
    const ix = Math.round(gx);
    const iy = Math.round(gy);
    if (ix >= 0 && ix < gridW && iy >= 0 && iy < gridH) {
      seeds[iy * gridW + ix] = 1;
    }
  }
  for (const [a, b] of segments) {
    const ga = toGrid(a);
    const gb = toGrid(b);
    rasterizeSegmentToSeeds(ga.gx, ga.gy, gb.gx, gb.gy, gridW, gridH, seeds);
  }

  let R = rEff + 0.85 * cellSize;
  let distGrid = computeEdt2D(seeds, gridW, gridH, cellSize);
  let inside = new Uint8Array(gridW * gridH);
  for (let i = 0; i < inside.length; i++) {
    inside[i] = distGrid[i] <= R ? 1 : 0;
  }

  if (bridgeDisconnectedComponents(inside, gridW, gridH, seeds)) {
    distGrid = computeEdt2D(seeds, gridW, gridH, cellSize);
    for (let i = 0; i < inside.length; i++) {
      inside[i] = distGrid[i] <= R ? 1 : 0;
    }
  }

  let contourLocal = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const curInside = new Uint8Array(gridW * gridH);
    for (let i = 0; i < curInside.length; i++) {
      curInside[i] = distGrid[i] <= R ? 1 : 0;
    }
    const field = fillInteriorHoles(distGrid, curInside, gridW, gridH, R, cellSize);
    const gridLoop = extractMarchingSquaresLoop(field, gridW, gridH, R);
    if (gridLoop && gridLoop.length >= 3) {
      const candidateLocal = ensureCCW(gridLoop.map((pt) => toLocal(pt.x, pt.y)));
      const audit0 = verifyContainment(candidateLocal, segments, points, rEff - 1e-4);
      if (audit0.valid) {
        contourLocal = candidateLocal;
        break;
      }
    }
    R += cellSize;
  }

  if (!contourLocal) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: true,
    };
  }

  const simplified = simplifyContourToK(contourLocal, segments, points, rEff, k);
  const finalAudit = verifyContainment(simplified, segments, points, rEff - 1e-3);
  const simplifiedArea = polygonArea(simplified);

  if (
    !finalAudit.valid ||
    simplified.length > k ||
    simplifiedArea >= convexResult.area
  ) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: simplifiedArea >= convexResult.area && finalAudit.valid ? false : true,
    };
  }

  return {
    poly: simplified,
    area: simplifiedArea,
    rEff,
    convexArea: convexResult.area,
    convexPoly: convexResult.poly,
    usedConvexFallback: false,
  };
}

/**
 * Top-level entry point: takes included KML features and computes the verified
 * enclosing polygon in both local ENU meters and WGS84 [lon, lat] degrees.
 *
 * @param {Array} includedFeatures
 * @param {{ mode?: 'concave'|'convex', targetK?: number, bufferMeters?: number }} options
 */
export function computeBoundingPolygon(
  includedFeatures,
  { mode = 'concave', targetK = 12, bufferMeters = 5 } = {}
) {
  if (!includedFeatures || includedFeatures.length === 0) {
    throw new Error('No features are selected to enclose.');
  }

  const rawCoords = [];
  for (const f of includedFeatures) {
    for (const pl of f.polylines) {
      for (const c of pl) rawCoords.push(c);
    }
    for (const c of f.points) rawCoords.push(c);
  }

  if (rawCoords.length === 0) {
    throw new Error('Selected features contain no valid coordinates.');
  }

  const proj = new LocalProjection(rawCoords);
  const localSegments = [];
  const localPoints = [];
  const seenPointKeys = new Set();

  const addLocalPoint = (pt) => {
    const key = `${Math.round(pt.x * 1e5)},${Math.round(pt.y * 1e5)}`;
    if (!seenPointKeys.has(key)) {
      seenPointKeys.add(key);
      localPoints.push(pt);
    }
  };

  for (const f of includedFeatures) {
    for (const pl of f.polylines) {
      const projected = pl.map(([lon, lat]) => proj.toLocal(lon, lat));
      for (let i = 0; i < projected.length; i++) {
        addLocalPoint(projected[i]);
        if (i + 1 < projected.length) {
          const a = projected[i];
          const b = projected[i + 1];
          if (distSq(a, b) > 1e-12) {
            localSegments.push([a, b]);
          }
        }
      }
    }
    for (const [lon, lat] of f.points) {
      addLocalPoint(proj.toLocal(lon, lat));
    }
  }

  const k = Math.max(3, Math.min(100, Math.round(targetK)));
  const buf = Math.max(0, Number.isFinite(bufferMeters) ? bufferMeters : 0);

  let result;
  if (mode === 'convex') {
    const res = computeConvexEnclosingKgon(localPoints, buf, k);
    result = {
      ...res,
      convexArea: res.area,
      convexPoly: res.poly,
      usedConvexFallback: false,
    };
  } else {
    result = computeConcaveEnclosingKgon(localSegments, localPoints, buf, k);
  }

  const polyLocal = ensureCCW(result.poly);
  const verification = verifyContainment(
    polyLocal,
    localSegments,
    localPoints,
    Math.max(0, result.rEff - 1e-2)
  );

  // Absolute safety net: if anything ever failed verification, fall back to convex hull buffer
  let finalLocal = polyLocal;
  let finalVerification = verification;
  let usedFallback = result.usedConvexFallback;

  if (!finalVerification.valid) {
    const convexSafe = computeConvexEnclosingKgon(localPoints, buf, k);
    finalLocal = ensureCCW(convexSafe.poly);
    finalVerification = verifyContainment(
      finalLocal,
      localSegments,
      localPoints,
      Math.max(0, convexSafe.rEff - 1e-2)
    );
    usedFallback = true;
  }

  const ringWgs84 = finalLocal.map((p) => proj.toWgs84(p.x, p.y));
  const convexRingWgs84 = result.convexPoly.map((p) => proj.toWgs84(p.x, p.y));
  const areaSqMeters = polygonArea(finalLocal);
  const perimeterMeters = polygonPerimeter(finalLocal);
  const convexAreaSqMeters = result.convexArea;
  const savingsPercent =
    convexAreaSqMeters > 0
      ? Math.max(0, ((convexAreaSqMeters - areaSqMeters) / convexAreaSqMeters) * 100)
      : 0;

  return {
    mode,
    targetK: k,
    requestedBufferMeters: buf,
    effectiveBufferMeters: result.rEff,
    ringLocal: finalLocal,
    ringWgs84,
    convexRingWgs84,
    areaSqMeters,
    perimeterMeters,
    convexAreaSqMeters,
    savingsPercent,
    usedConvexFallback: usedFallback,
    verification: finalVerification,
    projection: proj,
    inputCounts: {
      features: includedFeatures.length,
      segments: localSegments.length,
      points: localPoints.length,
    },
  };
}
