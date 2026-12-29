/**
 * High-speed minimum-area enclosing k-gon optimization:
 *  - Convex mode: Minkowski buffer + Greedy edge elimination + Rotating Calipers OBB +
 *    adaptive coordinate descent with golden-section search.
 *  - Tight-Fit (Concave) mode: OBB-aligned 2D Felzenszwalb-Huttenlocher Euclidean Distance
 *    Transform + MST component bridging + hole flood-fill + Marching Squares contour +
 *    Min-Heap linked-list simplification with progressive history caching (OptimizerSession).
 */

import { triangulate } from './delaunay.js';
import { lighten, limits } from './thin.js';
import { LocalProjection } from './geo.js';
import { KeepClear, checkHollows, findHollows, landTest, shareVertices } from './hollows.js';
import {
  SpatialIndex,
  convexHull,
  cross,
  dist,
  distSq,
  ensureCCW,
  isSimplePolygon,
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
export const MAX_VERTICES = 5000;

function normalizeAngle(theta) {
  let a = theta % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

/**
 * Expand a convex hull by rEff using Minkowski sum with a circumscribed regular 24-gon.
 */
export function buildBufferedConvexHull(h0, rEff) {
  if (!h0 || h0.length === 0) return [];
  const N = 24;
  const R = rEff / Math.cos(Math.PI / N);
  const offsets = [];
  for (let i = 0; i < N; i++) {
    const a = (TWO_PI * i) / N;
    offsets.push({ x: R * Math.cos(a), y: R * Math.sin(a) });
  }
  const cloud = new Array(h0.length * N);
  let idx = 0;
  for (let i = 0; i < h0.length; i++) {
    const p = h0[i];
    for (let j = 0; j < N; j++) {
      const o = offsets[j];
      cloud[idx++] = { x: p.x + o.x, y: p.y + o.y };
    }
  }
  return convexHull(cloud);
}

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

function greedyEdgeEliminationNormals(hull, targetK) {
  const n = hull.length;
  if (n <= targetK) return null;

  const edges = [];
  for (let i = 0; i < n; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-12) continue;
    const nx = dy / len;
    const ny = -dx / len;
    let maxD = -Infinity;
    for (const p of hull) {
      const dot = p.x * nx + p.y * ny;
      if (dot > maxD) maxD = dot;
    }
    edges.push({
      theta: normalizeAngle(Math.atan2(ny, nx)),
      nx,
      ny,
      d: maxD,
    });
  }

  edges.sort((a, b) => a.theta - b.theta);
  const work = edges;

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

function goldenSectionMinimize(fn, a, b, iters = 16) {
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
  return f1 < f2 ? { x: x1, f: f1 } : { x: x2, f: f2 };
}

function optimizeNormalsCoordinateDescent(hull, initThetas, maxPasses = 16) {
  const k = initThetas.length;
  const thetas = [...initThetas].map(normalizeAngle).sort((a, b) => a - b);
  let current = polygonFromNormals(hull, thetas);
  if (!current) return null;

  for (let pass = 0; pass < maxPasses; pass++) {
    const startArea = current.area;

    for (let j = 0; j < k; j++) {
      const prevAngle = j === 0 ? thetas[k - 1] - TWO_PI : thetas[j - 1];
      const nextAngle = j === k - 1 ? thetas[0] + TWO_PI : thetas[j + 1];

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

      const samples = 9;
      let bestSampleX = thetas[j];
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
      const refined = goldenSectionMinimize(evalTheta, subLo, subHi, 16);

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
export function computeConvexEnclosingKgon(
  points,
  bufferMeters,
  targetK,
  precomputed = null
) {
  const k = Math.max(3, Math.min(MAX_VERTICES, Math.round(targetK)));
  const h0 = precomputed?.h0 || convexHull(points);
  const extent = h0.length >= 2 ? dist(h0[0], h0[Math.floor(h0.length / 2)]) : 0;
  const rEff =
    extent < 0.01 && bufferMeters <= 0 ? 5.0 : Math.max(bufferMeters, 0.05);

  const bufferedHull = buildBufferedConvexHull(h0, rEff);
  if (bufferedHull.length <= k) {
    const ccw = ensureCCW(bufferedHull);
    return { poly: ccw, area: polygonArea(ccw), rEff };
  }

  const candidates = [];

  const greedyThetas = greedyEdgeEliminationNormals(bufferedHull, k);
  if (greedyThetas) {
    const res = polygonFromNormals(bufferedHull, greedyThetas);
    if (res) candidates.push({ tag: 'greedy', thetas: greedyThetas, ...res });
  }

  // For high vertex counts (> 32), greedy edge elimination is already near-optimal and instantaneous
  if (k > 32 && candidates.length > 0) {
    const ccw = ensureCCW(candidates[0].poly);
    return { poly: ccw, area: polygonArea(ccw), rEff };
  }

  if (k === 4) {
    const obb = precomputed?.obb || minimumAreaOBB(h0);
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

  const multiCount = k <= 24 ? 8 : 3;
  for (let s = 0; s < multiCount; s++) {
    const phase = (TWO_PI * s) / (multiCount * k);
    const thetas = [];
    for (let j = 0; j < k; j++) {
      thetas.push(normalizeAngle((TWO_PI * j) / k + phase));
    }
    thetas.sort((a, b) => a - b);
    const res = polygonFromNormals(bufferedHull, thetas);
    if (res) candidates.push({ tag: `uniform-${s}`, thetas, ...res });
  }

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

  const maxPasses = k <= 12 ? 16 : k <= 24 ? 8 : 4;
  let best = null;
  for (const cand of prioritized) {
    if (!best || cand.area < best.area) {
      best = { poly: cand.poly, area: cand.area };
    }
    const opt = optimizeNormalsCoordinateDescent(
      bufferedHull,
      cand.thetas,
      maxPasses
    );
    if (opt && (!best || opt.area < best.area)) {
      best = opt;
    }
  }

  if (!best) {
    const ccw = ensureCCW(bufferedHull);
    return { poly: ccw, area: polygonArea(ccw), rEff };
  }

  const ccw = ensureCCW(best.poly);
  return { poly: ccw, area: polygonArea(ccw), rEff };
}

/* ============================================================================
 * Tight-Fit (Concave) k-gon via 2D Felzenszwalb-Huttenlocher Squared EDT,
 * MST Bridging, Hole Flood-Fill, Marching Squares, and Min-Heap Simplifier
 * ========================================================================== */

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

  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      f[y] = grid[y * width + x];
    }
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y++) {
      grid[y * width + x] = d[y];
    }
  }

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
 * O(W * H) multi-source BFS Voronoi component bridging + Kruskal MST.
 * Handles thousands of disconnected line segments without any O(C^2) blowup.
 */
function bridgeDisconnectedComponents(inside, width, height, seeds) {
  const total = width * height;
  const labels = new Int32Array(total);
  labels.fill(-1);
  const queue = new Int32Array(total);
  const voronoiX = new Int16Array(total);
  const voronoiY = new Int16Array(total);
  const bfsQueue = new Int32Array(total);
  let bfsHead = 0;
  let bfsTail = 0;
  let numComp = 0;

  for (let idx = 0; idx < total; idx++) {
    if (!inside[idx] || labels[idx] !== -1) continue;
    const compId = numComp++;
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
        voronoiX[cur] = x;
        voronoiY[cur] = y;
        bfsQueue[bfsTail++] = cur;
      }
    }
  }

  if (numComp <= 1) return false;

  // Multi-source BFS to partition the grid into nearest-component Voronoi cells
  while (bfsHead < bfsTail) {
    const cur = bfsQueue[bfsHead++];
    const compId = labels[cur];
    const sx = voronoiX[cur];
    const sy = voronoiY[cur];
    const x = cur % width;
    const y = (cur - x) / width;

    if (x > 0) {
      const n = cur - 1;
      if (labels[n] === -1) {
        labels[n] = compId;
        voronoiX[n] = sx;
        voronoiY[n] = sy;
        bfsQueue[bfsTail++] = n;
      }
    }
    if (x + 1 < width) {
      const n = cur + 1;
      if (labels[n] === -1) {
        labels[n] = compId;
        voronoiX[n] = sx;
        voronoiY[n] = sy;
        bfsQueue[bfsTail++] = n;
      }
    }
    if (y > 0) {
      const n = cur - width;
      if (labels[n] === -1) {
        labels[n] = compId;
        voronoiX[n] = sx;
        voronoiY[n] = sy;
        bfsQueue[bfsTail++] = n;
      }
    }
    if (y + 1 < height) {
      const n = cur + width;
      if (labels[n] === -1) {
        labels[n] = compId;
        voronoiX[n] = sx;
        voronoiY[n] = sy;
        bfsQueue[bfsTail++] = n;
      }
    }
  }

  // Collect minimum bridge edge across adjacent Voronoi cells
  const edgeMap = new Map();
  const considerPair = (a, b) => {
    const ca = labels[a];
    const cb = labels[b];
    if (ca === cb || ca < 0 || cb < 0) return;
    const lo = ca < cb ? ca : cb;
    const hi = ca < cb ? cb : ca;
    const key = lo * numComp + hi;
    const dx = voronoiX[a] - voronoiX[b];
    const dy = voronoiY[a] - voronoiY[b];
    const d2 = dx * dx + dy * dy;
    const existing = edgeMap.get(key);
    if (!existing || d2 < existing.d2) {
      edgeMap.set(key, {
        u: ca,
        v: cb,
        d2,
        ax: voronoiX[a],
        ay: voronoiY[a],
        bx: voronoiX[b],
        by: voronoiY[b],
      });
    }
  };

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (x + 1 < width) considerPair(idx, idx + 1);
      if (y + 1 < height) considerPair(idx, idx + width);
    }
  }

  const edges = [...edgeMap.values()].sort((a, b) => a.d2 - b.d2);
  const parent = new Int32Array(numComp);
  for (let i = 0; i < numComp; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  let bridgesAdded = 0;
  for (const e of edges) {
    const ru = find(e.u);
    const rv = find(e.v);
    if (ru !== rv) {
      parent[ru] = rv;
      rasterizeSegmentToSeeds(e.ax, e.ay, e.bx, e.by, width, height, seeds);
      bridgesAdded++;
      if (bridgesAdded === numComp - 1) break;
    }
  }

  return true;
}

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
      const v0 = field[y * width + x];
      const v1 = field[y * width + (x + 1)];
      const v2 = field[(y + 1) * width + (x + 1)];
      const v3 = field[(y + 1) * width + x];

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
 * Fast pre-decimation of collinear / near-collinear runs along the contour
 * while strictly guaranteeing zero containment or clearance violations.
 */
function decimateCollinearSafe(poly, spatialIndex, rEff, heightTol = 1e-4) {
  if (poly.length <= 4) return poly;
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const prev = out.length > 0 ? out[out.length - 1] : poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const baseLenSq = distSq(prev, next);
    if (baseLenSq > 1e-12) {
      const area2 = Math.abs(cross(prev, curr, next));
      const height = area2 / Math.sqrt(baseLenSq);
      if (
        height < heightTol &&
        !spatialIndex.anyFeatureInTriangle(prev, curr, next) &&
        spatialIndex.isSegmentClear(prev, next, rEff)
      ) {
        continue;
      }
    }
    out.push(curr);
  }
  return out.length >= 3 ? out : poly;
}

/**
 * Compact Binary Min-Heap ordered by `.cost`.
 */
class MinHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    const arr = this.items;
    arr.push(item);
    let i = arr.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (arr[p].cost <= arr[i].cost) break;
      const tmp = arr[p];
      arr[p] = arr[i];
      arr[i] = tmp;
      i = p;
    }
  }
  pop() {
    const arr = this.items;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const n = arr.length;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && arr[l].cost < arr[best].cost) best = l;
        if (r < n && arr[r].cost < arr[best].cost) best = r;
        if (best === i) break;
        const tmp = arr[i];
        arr[i] = arr[best];
        arr[best] = tmp;
        i = best;
      }
    }
    return top;
  }
}

/**
 * Build an O(M log M) Min-Heap linked-list simplification hierarchy from the initial
 * Marching Squares contour down to 3 vertices, recording checkpoints & ops so any
 * targetK in [3, M] can be queried in < 0.2 ms.
 *
 * A hollow is a clockwise ring, so the site stays on its left and the same moves
 * add land there too. `price` is the land in square meters that is worth adding
 * elsewhere to stay off a `clear` feature. Without a limit, the ring would bulge
 * for miles to avoid a small one.
 */
function buildSimplificationHierarchy(initialPoly, spatialIndex, rEff, { hollow = false, clear = null, price = 0 } = {}) {
  const orient = hollow ? (ring) => ring : ensureCCW;
  const reaches = (a, b, c) => !!clear?.triangle(a, b, c);
  const cleanPoly = decimateCollinearSafe(orient(initialPoly), spatialIndex, rEff);
  const M = cleanPoly.length;

  const xs = new Float64Array(M);
  const ys = new Float64Array(M);
  const prev = new Int32Array(M);
  const next = new Int32Array(M);
  const ver = new Int32Array(M);
  const alive = new Uint8Array(M);
  const eMinX = new Float64Array(M);
  const eMaxX = new Float64Array(M);
  const eMinY = new Float64Array(M);
  const eMaxY = new Float64Array(M);

  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinY = Infinity;
  let pMaxY = -Infinity;

  for (let i = 0; i < M; i++) {
    const x = cleanPoly[i].x;
    const y = cleanPoly[i].y;
    xs[i] = x;
    ys[i] = y;
    if (x < pMinX) pMinX = x;
    if (x > pMaxX) pMaxX = x;
    if (y < pMinY) pMinY = y;
    if (y > pMaxY) pMaxY = y;
    prev[i] = (i - 1 + M) % M;
    next[i] = (i + 1) % M;
    alive[i] = 1;
  }

  let aliveCount = M;
  let head = 0;
  const span = Math.max(pMaxX - pMinX, pMaxY - pMinY);

  const extractPolygonFromArrays = (cXs, cYs, cNext, cHead) => {
    const out = [];
    let cur = cHead;
    do {
      out.push({ x: cXs[cur], y: cYs[cur] });
      cur = cNext[cur];
    } while (cur !== cHead && out.length <= M);
    return orient(out);
  };

  if (M <= 3) {
    const snap = extractPolygonFromArrays(xs, ys, next, head);
    return {
      tightCount: snap.length,
      tightArea: polygonArea(snap),
      steps: [],
      getAtK: () => snap,
    };
  }

  // O(1)-update 64x64 dynamic spatial grid over live vertices and edges for high-M speed
  const useGrid = M > 250;
  const G = 64;
  const gridSpanX = Math.max(pMaxX - pMinX, 1);
  const gridSpanY = Math.max(pMaxY - pMinY, 1);
  const invGridW = G / gridSpanX;
  const invGridH = G / gridSpanY;
  const clampCell = (c) => (c < 0 ? 0 : c >= G ? G - 1 : c);

  const vCellHead = useGrid ? new Int32Array(G * G).fill(-1) : null;
  const vCellPrev = useGrid ? new Int32Array(M).fill(-1) : null;
  const vCellNext = useGrid ? new Int32Array(M).fill(-1) : null;
  const vCellId = useGrid ? new Int32Array(M).fill(-1) : null;

  const cellEdges = useGrid ? Array.from({ length: G * G }, () => []) : null;
  const edgeCellList = useGrid ? new Array(M).fill(null) : null;
  const longEdges = useGrid ? new Set() : null;
  const edgeStampArr = useGrid ? new Int32Array(M) : null;
  let edgeStamp = 1;

  const insertVertexGrid = (u) => {
    if (!useGrid) return;
    const gx = clampCell(Math.floor((xs[u] - pMinX) * invGridW));
    const gy = clampCell(Math.floor((ys[u] - pMinY) * invGridH));
    const cid = gy * G + gx;
    const oldHead = vCellHead[cid];
    vCellPrev[u] = -1;
    vCellNext[u] = oldHead;
    if (oldHead !== -1) vCellPrev[oldHead] = u;
    vCellHead[cid] = u;
    vCellId[u] = cid;
  };

  const removeVertexGrid = (u) => {
    if (!useGrid) return;
    const cid = vCellId[u];
    if (cid === -1) return;
    const vp = vCellPrev[u];
    const vn = vCellNext[u];
    if (vp !== -1) vCellNext[vp] = vn;
    else vCellHead[cid] = vn;
    if (vn !== -1) vCellPrev[vn] = vp;
    vCellId[u] = -1;
  };

  const removeEdgeGrid = (e) => {
    if (!useGrid) return;
    const list = edgeCellList[e];
    if (list === null) {
      longEdges.delete(e);
      return;
    }
    for (let i = 0; i < list.length; i++) {
      const bucket = cellEdges[list[i]];
      const pos = bucket.indexOf(e);
      if (pos !== -1) {
        const last = bucket.pop();
        if (pos < bucket.length) bucket[pos] = last;
      }
    }
    edgeCellList[e] = null;
  };

  const insertEdgeGrid = (e) => {
    if (!useGrid) return;
    const x0 = clampCell(Math.floor((eMinX[e] - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((eMaxX[e] - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((eMinY[e] - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((eMaxY[e] - pMinY) * invGridH));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 16) {
      edgeCellList[e] = null;
      longEdges.add(e);
      return;
    }
    const list = [];
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        const cid = row + cx;
        cellEdges[cid].push(e);
        list.push(cid);
      }
    }
    edgeCellList[e] = list;
  };

  const updateEdgeBox = (u, reindex = true) => {
    if (useGrid && reindex) removeEdgeGrid(u);
    const v = next[u];
    const ax = xs[u];
    const ay = ys[u];
    const bx = xs[v];
    const by = ys[v];
    eMinX[u] = ax < bx ? ax : bx;
    eMaxX[u] = ax > bx ? ax : bx;
    eMinY[u] = ay < by ? ay : by;
    eMaxY[u] = ay > by ? ay : by;
    if (useGrid && reindex) insertEdgeGrid(u);
  };

  for (let i = 0; i < M; i++) {
    updateEdgeBox(i, false);
    if (useGrid) {
      insertVertexGrid(i);
      insertEdgeGrid(i);
    }
  }

  const anyOtherVertexInTriangle = (tMinX, tMaxX, tMinY, tMaxY, vPrev, vCurr, vNext, skipA, skipB, skipC) => {
    if (!useGrid || aliveCount <= 200) {
      for (let k = next[skipC]; k !== skipA; k = next[k]) {
        const kx = xs[k];
        const ky = ys[k];
        if (kx < tMinX || kx > tMaxX || ky < tMinY || ky > tMaxY) continue;
        if (pointInTriangleInclusive({ x: kx, y: ky }, vPrev, vCurr, vNext)) {
          return true;
        }
      }
      return false;
    }
    const x0 = clampCell(Math.floor((tMinX - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((tMaxX - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((tMinY - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((tMaxY - pMinY) * invGridH));
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        let k = vCellHead[row + cx];
        while (k !== -1) {
          if (k !== skipA && k !== skipB && k !== skipC) {
            const kx = xs[k];
            const ky = ys[k];
            if (
              kx >= tMinX &&
              kx <= tMaxX &&
              ky >= tMinY &&
              ky <= tMaxY &&
              pointInTriangleInclusive({ x: kx, y: ky }, vPrev, vCurr, vNext)
            ) {
              return true;
            }
          }
          k = vCellNext[k];
        }
      }
    }
    return false;
  };

  const anyEdgeIntersects = (segA, segB, sMinX, sMaxX, sMinY, sMaxY, skipFn) => {
    if (!useGrid || aliveCount <= 200) {
      for (let e = next[head]; e !== head; e = next[e]) {
        if (skipFn(e)) continue;
        if (
          sMaxX < eMinX[e] ||
          eMaxX[e] < sMinX ||
          sMaxY < eMinY[e] ||
          eMaxY[e] < sMinY
        ) {
          continue;
        }
        const en = next[e];
        if (
          segmentsIntersectOrTouch(
            segA,
            segB,
            { x: xs[e], y: ys[e] },
            { x: xs[en], y: ys[en] },
            1e-9
          )
        ) {
          return true;
        }
      }
      if (!skipFn(head)) {
        const en = next[head];
        if (
          !(
            sMaxX < eMinX[head] ||
            eMaxX[head] < sMinX ||
            sMaxY < eMinY[head] ||
            eMaxY[head] < sMinY
          ) &&
          segmentsIntersectOrTouch(
            segA,
            segB,
            { x: xs[head], y: ys[head] },
            { x: xs[en], y: ys[en] },
            1e-9
          )
        ) {
          return true;
        }
      }
      return false;
    }

    const x0 = clampCell(Math.floor((sMinX - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((sMaxX - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((sMinY - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((sMaxY - pMinY) * invGridH));
    edgeStamp++;
    if (edgeStamp >= 0x7ffffff0) {
      edgeStampArr.fill(0);
      edgeStamp = 1;
    }
    const stamp = edgeStamp;

    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = cellEdges[row + cx];
        for (let i = 0; i < bucket.length; i++) {
          const e = bucket[i];
          if (edgeStampArr[e] === stamp) continue;
          edgeStampArr[e] = stamp;
          if (!alive[e] || skipFn(e)) continue;
          if (
            sMaxX < eMinX[e] ||
            eMaxX[e] < sMinX ||
            sMaxY < eMinY[e] ||
            eMaxY[e] < sMinY
          ) {
            continue;
          }
          const en = next[e];
          if (
            segmentsIntersectOrTouch(
              segA,
              segB,
              { x: xs[e], y: ys[e] },
              { x: xs[en], y: ys[en] },
              1e-9
            )
          ) {
            return true;
          }
        }
      }
    }
    for (const e of longEdges) {
      if (!alive[e] || skipFn(e)) continue;
      if (
        sMaxX < eMinX[e] ||
        eMaxX[e] < sMinX ||
        sMaxY < eMinY[e] ||
        eMaxY[e] < sMinY
      ) {
        continue;
      }
      const en = next[e];
      if (
        segmentsIntersectOrTouch(
          segA,
          segB,
          { x: xs[e], y: ys[e] },
          { x: xs[en], y: ys[en] },
          1e-9
        )
      ) {
        return true;
      }
    }
    return false;
  };

  const canShortcutLinked = (u, requireContainment) => {
    if (aliveCount <= 3) return false;
    const uPrev = prev[u];
    const uNext = next[u];

    const vPrev = { x: xs[uPrev], y: ys[uPrev] };
    const vCurr = { x: xs[u], y: ys[u] };
    const vNext = { x: xs[uNext], y: ys[uNext] };

    const tMinX = Math.min(vPrev.x, vCurr.x, vNext.x) - 1e-8;
    const tMaxX = Math.max(vPrev.x, vCurr.x, vNext.x) + 1e-8;
    const tMinY = Math.min(vPrev.y, vCurr.y, vNext.y) - 1e-8;
    const tMaxY = Math.max(vPrev.y, vCurr.y, vNext.y) + 1e-8;

    if (
      anyOtherVertexInTriangle(
        tMinX,
        tMaxX,
        tMinY,
        tMaxY,
        vPrev,
        vCurr,
        vNext,
        uPrev,
        u,
        uNext
      )
    ) {
      return false;
    }

    const cMinX = (vPrev.x < vNext.x ? vPrev.x : vNext.x) - 1e-8;
    const cMaxX = (vPrev.x > vNext.x ? vPrev.x : vNext.x) + 1e-8;
    const cMinY = (vPrev.y < vNext.y ? vPrev.y : vNext.y) - 1e-8;
    const cMaxY = (vPrev.y > vNext.y ? vPrev.y : vNext.y) + 1e-8;
    const p2 = prev[uPrev];

    if (
      anyEdgeIntersects(
        vPrev,
        vNext,
        cMinX,
        cMaxX,
        cMinY,
        cMaxY,
        (e) => e === p2 || e === uPrev || e === u || e === uNext
      )
    ) {
      return false;
    }

    if (requireContainment) {
      if (spatialIndex.anyFeatureInTriangle(vPrev, vCurr, vNext)) {
        return false;
      }
      if (!spatialIndex.isSegmentClear(vPrev, vNext, rEff)) {
        return false;
      }
    }

    return true;
  };

  const evaluateConvexEdgeMergeLinked = (u) => {
    if (aliveCount <= 4) return null;
    const i0 = prev[u];
    const i1 = u;
    const i2 = next[u];
    const i3 = next[i2];

    const p0x = xs[i0];
    const p0y = ys[i0];
    const p1x = xs[i1];
    const p1y = ys[i1];
    const p2x = xs[i2];
    const p2y = ys[i2];
    const p3x = xs[i3];
    const p3y = ys[i3];

    const d1x = p1x - p0x;
    const d1y = p1y - p0y;
    const d2x = p2x - p3x;
    const d2y = p2y - p3y;

    const det = -d1x * d2y + d1y * d2x;
    if (Math.abs(det) <= 1e-9) return null;

    const rhsX = p3x - p0x;
    const rhsY = p3y - p0y;
    const t1 = (-rhsX * d2y + rhsY * d2x) / det;
    const t2 = (d1x * rhsY - d1y * rhsX) / det;

    if (t1 <= 1 + 1e-6 || t2 <= 1 + 1e-6 || t1 > 25 || t2 > 25) return null;

    const vx = p0x + t1 * d1x;
    const vy = p0y + t1 * d1y;
    const vStar = { x: vx, y: vy };
    const p1 = { x: p1x, y: p1y };
    const p2 = { x: p2x, y: p2y };

    const addedArea2 = cross(p1, vStar, p2);
    if (addedArea2 <= 1e-12) return null;

    const tMinX = Math.min(p1x, vx, p2x) - 1e-8;
    const tMaxX = Math.max(p1x, vx, p2x) + 1e-8;
    const tMinY = Math.min(p1y, vy, p2y) - 1e-8;
    const tMaxY = Math.max(p1y, vy, p2y) + 1e-8;

    if (
      anyOtherVertexInTriangle(
        tMinX,
        tMaxX,
        tMinY,
        tMaxY,
        p1,
        vStar,
        p2,
        i1,
        i2,
        i2
      )
    ) {
      return null;
    }

    const p0 = { x: p0x, y: p0y };
    const p3 = { x: p3x, y: p3y };
    const prevI0 = prev[i0];

    if (
      anyEdgeIntersects(
        p0,
        vStar,
        (p0x < vx ? p0x : vx) - 1e-8,
        (p0x > vx ? p0x : vx) + 1e-8,
        (p0y < vy ? p0y : vy) - 1e-8,
        (p0y > vy ? p0y : vy) + 1e-8,
        (e) => e === prevI0 || e === i0 || e === i1 || e === i2
      )
    ) {
      return null;
    }

    if (
      anyEdgeIntersects(
        vStar,
        p3,
        (p3x < vx ? p3x : vx) - 1e-8,
        (p3x > vx ? p3x : vx) + 1e-8,
        (p3y < vy ? p3y : vy) - 1e-8,
        (p3y > vy ? p3y : vy) + 1e-8,
        (e) => e === i0 || e === i1 || e === i2 || e === i3
      )
    ) {
      return null;
    }

    // Area alone makes a long thin spike look free. Count its length as well.
    const added = 0.5 * addedArea2;
    const base = Math.sqrt(Math.max(distSq(p1, p2), 1e-12));
    const height = addedArea2 / base;
    const over = reaches(p1, vStar, p2);
    // A long needle is worse than reaching a layer.
    const needle = height > 2 * base && height > span / 200;
    return {
      type: 'merge',
      u: i1,
      uNext: i2,
      vx,
      vy,
      added,
      reaches: over,
      cost: added + height * height + (over ? price : 0) + (needle ? 10 * price : 0),
      v0: ver[i0],
      v1: ver[i1],
      v2: ver[i2],
      v3: ver[i3],
    };
  };

  const computeMoveAtLinked = (u) => {
    if (!alive[u] || aliveCount <= 3) return null;
    const uPrev = prev[u];
    const uNext = next[u];
    const ax = xs[uPrev];
    const ay = ys[uPrev];
    const bx = xs[u];
    const by = ys[u];
    const cx = xs[uNext];
    const cy = ys[uNext];

    const c = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const dx = cx - ax;
    const dy = cy - ay;
    const baseLenSq = dx * dx + dy * dy;

    let best = null;
    const consider = (m) => {
      if (m && (!best || m.cost < best.cost)) best = m;
    };
    const considerCut = (m) => {
      const over =
        !m.requireContainment && reaches({ x: ax, y: ay }, { x: bx, y: by }, { x: cx, y: cy });
      consider({ ...m, added: -0.5 * c, reaches: over, cost: m.cost + (over ? price : 0) });
    };

    if (Math.abs(c) < 1e-6 * Math.max(baseLenSq, 1)) {
      if (canShortcutLinked(u, true)) {
        considerCut({
          type: 'remove',
          u,
          cost: 0,
          requireContainment: true,
          vPrev: ver[uPrev],
          vCurr: ver[u],
          vNext: ver[uNext],
        });
      } else if (c <= 0 && canShortcutLinked(u, false)) {
        considerCut({
          type: 'remove',
          u,
          cost: Math.max(0, -0.5 * c),
          requireContainment: false,
          vPrev: ver[uPrev],
          vCurr: u ? ver[u] : ver[u],
          vNext: ver[uNext],
        });
      }
    } else if (c > 0) {
      if (canShortcutLinked(u, true)) {
        considerCut({
          type: 'remove',
          u,
          cost: -0.5 * c,
          requireContainment: true,
          vPrev: ver[uPrev],
          vCurr: ver[u],
          vNext: ver[uNext],
        });
      }
      consider(evaluateConvexEdgeMergeLinked(u));
    } else {
      if (canShortcutLinked(u, false)) {
        considerCut({
          type: 'remove',
          u,
          cost: -0.5 * c,
          requireContainment: false,
          vPrev: ver[uPrev],
          vCurr: ver[u],
          vNext: ver[uNext],
        });
      }
    }
    return best;
  };

  const heap = new MinHeap();
  for (let i = 0; i < M; i++) {
    const m = computeMoveAtLinked(i);
    if (m) heap.push(m);
  }

  let tightSnapshot = null;
  let tightCount = M;
  const ops = [];
  const checkpoints = [];
  const checkpointStride = Math.max(12, Math.floor(M / 28));

  const saveCheckpoint = () => {
    checkpoints.push({
      count: aliveCount,
      head,
      xs: xs.slice(),
      ys: ys.slice(),
      prev: prev.slice(),
      next: next.slice(),
      opIndex: ops.length,
    });
  };

  while (aliveCount > 3 && heap.size > 0) {
    const m = heap.pop();
    const u = m.u;
    if (!alive[u]) continue;

    if (m.type === 'remove') {
      const uPrev = prev[u];
      const uNext = next[u];
      if (
        ver[uPrev] !== m.vPrev ||
        ver[u] !== m.vCurr ||
        ver[uNext] !== m.vNext
      ) {
        continue;
      }
      // Re-validate right before commit in case a distant move affected simplicity
      if (!canShortcutLinked(u, m.requireContainment)) {
        const refreshed = computeMoveAtLinked(u);
        if (refreshed) heap.push(refreshed);
        continue;
      }

      if (!tightSnapshot && m.cost >= 0) {
        tightSnapshot = extractPolygonFromArrays(xs, ys, next, head);
        tightCount = aliveCount;
        saveCheckpoint();
      }

      if (tightSnapshot) {
        ops.push({ type: 'remove', u, added: m.added, reaches: m.reaches, cost: m.cost });
      }

      next[uPrev] = uNext;
      prev[uNext] = uPrev;
      alive[u] = 0;
      aliveCount--;
      if (head === u) head = uNext;
      removeVertexGrid(u);
      removeEdgeGrid(u);
      updateEdgeBox(uPrev);

      if (tightSnapshot && aliveCount % checkpointStride === 0) {
        saveCheckpoint();
      }

      const p2 = prev[uPrev];
      const p3 = prev[p2];
      const n2 = next[uNext];
      ver[u]++;
      ver[uPrev]++;
      ver[uNext]++;

      for (const node of [p3, p2, uPrev, uNext, n2]) {
        const mv = computeMoveAtLinked(node);
        if (mv) heap.push(mv);
      }
    } else if (m.type === 'merge') {
      const i1 = u;
      const i2 = next[i1];
      if (i2 !== m.uNext || !alive[i2]) continue;
      const i0 = prev[i1];
      const i3 = next[i2];
      if (
        ver[i0] !== m.v0 ||
        ver[i1] !== m.v1 ||
        ver[i2] !== m.v2 ||
        ver[i3] !== m.v3
      ) {
        continue;
      }

      // Re-validate merge simplicity right before commit
      const recheck = evaluateConvexEdgeMergeLinked(i1);
      if (!recheck) {
        const refreshed = computeMoveAtLinked(i1);
        if (refreshed) heap.push(refreshed);
        continue;
      }

      if (!tightSnapshot) {
        tightSnapshot = extractPolygonFromArrays(xs, ys, next, head);
        tightCount = aliveCount;
        saveCheckpoint();
      }

      ops.push({
        type: 'merge',
        u: i1,
        uNext: i2,
        vx: recheck.vx,
        vy: recheck.vy,
        added: recheck.added,
        reaches: recheck.reaches,
        cost: recheck.cost,
      });

      removeVertexGrid(i1);
      removeVertexGrid(i2);
      removeEdgeGrid(i2);
      xs[i1] = recheck.vx;
      ys[i1] = recheck.vy;
      insertVertexGrid(i1);
      next[i1] = i3;
      prev[i3] = i1;
      alive[i2] = 0;
      aliveCount--;
      if (head === i2) head = i1;
      updateEdgeBox(i0);
      updateEdgeBox(i1);

      if (aliveCount % checkpointStride === 0) {
        saveCheckpoint();
      }

      const prevI0 = prev[i0];
      const prev2I0 = prev[prevI0];
      const nI3 = next[i3];
      ver[i2]++;
      ver[i0]++;
      ver[i1]++;
      ver[i3]++;

      for (const node of [prev2I0, prevI0, i0, i1, i3, nI3]) {
        const mv = computeMoveAtLinked(node);
        if (mv) heap.push(mv);
      }
    }
  }

  if (!tightSnapshot) {
    tightSnapshot = extractPolygonFromArrays(xs, ys, next, head);
    tightCount = tightSnapshot.length;
    saveCheckpoint();
  }
  // Also save final checkpoint
  saveCheckpoint();

  return {
    tightCount,
    tightArea: polygonArea(tightSnapshot),
    // One step for each vertex given up after the tightest ring.
    steps: ops,
    minReachedCount: aliveCount,
    getAtK: (targetK) => {
      const k = Math.max(3, Math.round(targetK));
      if (k >= tightCount) {
        return tightSnapshot;
      }
      if (k < aliveCount) {
        return null;
      }

      // Pick the checkpoint with smallest count >= k
      let chosen = checkpoints[0];
      for (let i = 1; i < checkpoints.length; i++) {
        if (checkpoints[i].count >= k && checkpoints[i].count < chosen.count) {
          chosen = checkpoints[i];
        }
      }

      const cXs = chosen.xs.slice();
      const cYs = chosen.ys.slice();
      const cPrev = chosen.prev.slice();
      const cNext = chosen.next.slice();
      let curCount = chosen.count;
      let curHead = chosen.head;

      for (let i = chosen.opIndex; curCount > k && i < ops.length; i++) {
        const op = ops[i];
        if (op.type === 'remove') {
          const ru = op.u;
          const up = cPrev[ru];
          const un = cNext[ru];
          cNext[up] = un;
          cPrev[un] = up;
          if (curHead === ru) curHead = un;
          curCount--;
        } else if (op.type === 'merge') {
          const ru = op.u;
          const rn = op.uNext;
          const r2 = cNext[rn];
          cXs[ru] = op.vx;
          cYs[ru] = op.vy;
          cNext[ru] = r2;
          cPrev[r2] = ru;
          if (curHead === rn) curHead = ru;
          curCount--;
        }
      }

      return extractPolygonFromArrays(cXs, cYs, cNext, curHead);
    },
  };
}

/**
 * Compact Binary Max-Heap ordered by `.lenSq`.
 */
class MaxHeap {
  constructor() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  push(item) {
    const arr = this.items;
    arr.push(item);
    let i = arr.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (arr[p].lenSq >= arr[i].lenSq) break;
      const tmp = arr[p];
      arr[p] = arr[i];
      arr[i] = tmp;
      i = p;
    }
  }
  pop() {
    const arr = this.items;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const n = arr.length;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && arr[l].lenSq > arr[best].lenSq) best = l;
        if (r < n && arr[r].lenSq > arr[best].lenSq) best = r;
        if (best === i) break;
        const tmp = arr[i];
        arr[i] = arr[best];
        arr[best] = tmp;
        i = best;
      }
    }
    return top;
  }
}

/**
 * Buffered-Envelope Delaunay + EMST + Clearance-Guarded Chi-Shape Peeling.
 * Buffers *before* Delaunay triangulation so opposite banks of thin 1D lines/rivers
 * become distinct vertices, eliminating 1D pinch-vertex walls.
 */
function buildVectorConcaveContour(
  segments,
  points,
  obb,
  rEff,
  spatialIndex,
  onProgress,
  onMesh,
  late = () => false
) {
  const maxDim = Math.max(obb.width, obb.height, rEff * 4, 1);

  // 1. Skeleton vertices + Delaunay-EMST bridging
  let maxSegLen = Math.max(maxDim / 260, rEff * 2, 15);
  let estExtra = 0;
  for (let i = 0; i < segments.length; i++) {
    const len = dist(segments[i][0], segments[i][1]);
    if (len > maxSegLen) estExtra += Math.ceil(len / maxSegLen) - 1;
  }
  const skelBudget = Math.max(400, 10000 - points.length);
  if (estExtra > skelBudget) {
    maxSegLen *= estExtra / skelBudget;
  }

  const skelPts = [];
  const skelMap = new Map();
  const addSkelPt = (x, y) => {
    const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)}`;
    let idx = skelMap.get(key);
    if (idx === undefined) {
      idx = skelPts.length;
      skelMap.set(key, idx);
      skelPts.push({ x, y });
    }
    return idx;
  };

  for (let i = 0; i < points.length; i++) {
    addSkelPt(points[i].x, points[i].y);
  }

  const skelEdges = [];
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i];
    const len = dist(a, b);
    const steps = len > maxSegLen ? Math.min(200, Math.ceil(len / maxSegLen)) : 1;
    let prevIdx = addSkelPt(a.x, a.y);
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const curIdx =
        s === steps
          ? addSkelPt(b.x, b.y)
          : addSkelPt(a.x + t * (b.x - a.x), a.y + t * (b.y - a.y));
      if (curIdx !== prevIdx) {
        skelEdges.push([prevIdx, curIdx]);
        prevIdx = curIdx;
      }
    }
  }

  const Nskel = skelPts.length;
  if (Nskel < 1) return null;

  const emstBridges = [];
  if (Nskel >= 3) {
    onProgress?.('Bridging disconnected line segments…');
    const skelCoords = new Float64Array(Nskel * 2);
    for (let i = 0; i < Nskel; i++) {
      skelCoords[2 * i] = skelPts[i].x;
      skelCoords[2 * i + 1] = skelPts[i].y;
    }
    const { triangles: sTris, halfedges: sHalf } = triangulate(skelCoords);
    if (sTris.length > 0) {
      const parent = new Int32Array(Nskel);
      for (let i = 0; i < Nskel; i++) parent[i] = i;
      const find = (x) => {
        while (parent[x] !== x) {
          parent[x] = parent[parent[x]];
          x = parent[x];
        }
        return x;
      };
      for (let i = 0; i < skelEdges.length; i++) {
        const ru = find(skelEdges[i][0]);
        const rv = find(skelEdges[i][1]);
        if (ru !== rv) parent[ru] = rv;
      }

      const dEdges = [];
      for (let e = 0; e < sTris.length; e++) {
        if (sHalf[e] > e || sHalf[e] === -1) {
          const u = sTris[e];
          const v = sTris[e % 3 === 2 ? e - 2 : e + 1];
          const dx = skelPts[u].x - skelPts[v].x;
          const dy = skelPts[u].y - skelPts[v].y;
          dEdges.push({ u, v, d2: dx * dx + dy * dy });
        }
      }
      dEdges.sort((a, b) => a.d2 - b.d2);

      for (let i = 0; i < dEdges.length; i++) {
        const { u, v } = dEdges[i];
        const ru = find(u);
        const rv = find(v);
        if (ru !== rv) {
          parent[ru] = rv;
          emstBridges.push([skelPts[u], skelPts[v]]);
        }
      }
    }
  } else if (Nskel === 2 && skelEdges.length === 0) {
    emstBridges.push([skelPts[0], skelPts[1]]);
  }

  const combinedSegments =
    emstBridges.length > 0 ? segments.concat(emstBridges) : segments;
  const combinedIndex =
    emstBridges.length > 0
      ? new SpatialIndex(combinedSegments, points)
      : spatialIndex;

  // 2. Generate exterior-only buffered envelope points (4-corner segment rectangles + standalone point caps)
  onProgress?.('Building buffered exterior envelope…');
  const dedupCell = Math.max(rEff * 0.65, 1e-4);
  const invDedup = 1 / dedupCell;
  const rPad = rEff + dedupCell * 0.85;
  const capSides = points.length > 1500 ? 4 : 6;
  const Rcap = rPad / Math.cos(Math.PI / capSides);
  const capOffsets = [];
  for (let i = 0; i < capSides; i++) {
    const a = (TWO_PI * i) / capSides + (capSides === 4 ? Math.PI / 4 : 0);
    capOffsets.push({ x: Rcap * Math.cos(a), y: Rcap * Math.sin(a) });
  }

  const dedupMap = new Map();
  const outerPts = [];
  const minClear = rEff * 0.995;

  const tryAddOuter = (x, y) => {
    const gx = Math.round(x * invDedup);
    const gy = Math.round(y * invDedup);
    const key = gx * 67108864 + gy;
    if (dedupMap.has(key)) return;
    const pt = { x, y };
    if (!combinedIndex.isSegmentClear(pt, pt, minClear)) return;
    dedupMap.set(key, 1);
    outerPts.push(pt);
  };

  // Emit exact 4-corner rPad-buffered rectangles around each segment (plus interior banks if long)
  const segStep = Math.max(rEff * 4.0, maxDim / 200);
  const segEndpointSet = new Set();
  for (let i = 0; i < combinedSegments.length; i++) {
    if (i % 512 === 0 && late()) return null;
    const [a, b] = combinedSegments[i];
    if (i < segments.length) {
      segEndpointSet.add(a);
      segEndpointSet.add(b);
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      for (let h = 0; h < capSides; h++) {
        tryAddOuter(a.x + capOffsets[h].x, a.y + capOffsets[h].y);
      }
      continue;
    }
    const tx = (dx / len) * rPad;
    const ty = (dy / len) * rPad;
    const nx = (dy / len) * rPad;
    const ny = (-dx / len) * rPad;

    // 4 outer corners enclosing [a, b] with >= rEff clearance on all sides & ends
    tryAddOuter(a.x - tx + nx, a.y - ty + ny);
    tryAddOuter(a.x - tx - nx, a.y - ty - ny);
    tryAddOuter(b.x + tx + nx, b.y + ty + ny);
    tryAddOuter(b.x + tx - nx, b.y + ty - ny);

    if (len > segStep) {
      const steps = Math.min(80, Math.ceil(len / segStep));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const mx = a.x + t * dx;
        const my = a.y + t * dy;
        tryAddOuter(mx + nx, my + ny);
        tryAddOuter(mx - nx, my - ny);
      }
    }
  }

  // Emit caps only for standalone points not already covered by segment endpoints
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (segEndpointSet.has(p)) continue;
    for (let h = 0; h < capSides; h++) {
      tryAddOuter(p.x + capOffsets[h].x, p.y + capOffsets[h].y);
    }
  }

  const envPts = outerPts;
  const N = envPts.length;
  // Giving up here leaves a wide site with the coarse grid outline, so allow
  // for a utility network with tens of thousands of segments.
  if (N < 3 || N > 600000) return null;

  // 3. Delaunay Triangulation + Clearance-Guarded Chi-Shape Peeling
  onProgress?.('Carving tight concave boundary…');
  const coords = new Float64Array(N * 2);
  for (let i = 0; i < N; i++) {
    coords[2 * i] = envPts[i].x;
    coords[2 * i + 1] = envPts[i].y;
  }

  const { triangles, halfedges, hull } = triangulate(coords);
  if (triangles.length === 0 || hull.length < 3) return null;

  const numHalf = triangles.length;
  const numTris = numHalf / 3;
  const triAlive = new Uint8Array(numTris);
  triAlive.fill(1);
  const onBoundary = new Uint8Array(N);
  for (let i = 0; i < hull.length; i++) {
    onBoundary[hull[i]] = 1;
  }

  const nextHE = (e) => (e % 3 === 2 ? e - 2 : e + 1);
  const queuedOrRejected = new Uint8Array(numHalf);

  const isStructurallyPeelable = (e) => {
    const t = Math.floor(e / 3);
    if (!triAlive[t]) return false;

    const oppOut = halfedges[e];
    if (oppOut !== -1 && triAlive[Math.floor(oppOut / 3)]) return false;

    const e1 = nextHE(e);
    const e2 = nextHE(e1);
    const opp1 = halfedges[e1];
    const opp2 = halfedges[e2];
    if (opp1 === -1 || opp2 === -1) return false;
    if (!triAlive[Math.floor(opp1 / 3)] || !triAlive[Math.floor(opp2 / 3)]) {
      return false;
    }

    const w = triangles[e2];
    return !onBoundary[w];
  };

  const isClearancePeelable = (e) => {
    const e1 = nextHE(e);
    const e2 = nextHE(e1);
    const uPt = envPts[triangles[e]];
    const vPt = envPts[triangles[e1]];
    const wPt = envPts[triangles[e2]];

    if (combinedIndex.anyFeatureInTriangle(uPt, vPt, wPt)) return false;
    if (!combinedIndex.isSegmentClear(vPt, wPt, rEff)) return false;
    if (!combinedIndex.isSegmentClear(wPt, uPt, rEff)) return false;
    return true;
  };

  const heap = new MaxHeap();
  for (let e = 0; e < numHalf; e++) {
    if (halfedges[e] === -1 && isStructurallyPeelable(e)) {
      queuedOrRejected[e] = 1;
      const u = triangles[e];
      const v = triangles[nextHE(e)];
      const lenSq =
        (envPts[u].x - envPts[v].x) ** 2 + (envPts[u].y - envPts[v].y) ** 2;
      heap.push({ e, lenSq });
    }
  }

  for (let turn = 1; heap.size > 0; turn++) {
    if (turn % 1024 === 0 && late()) return null;
    const { e } = heap.pop();
    if (!isStructurallyPeelable(e)) continue;
    if (!isClearancePeelable(e)) continue;

    const t = Math.floor(e / 3);
    const e1 = nextHE(e);
    const e2 = nextHE(e1);
    const w = triangles[e2];
    triAlive[t] = 0;
    onBoundary[w] = 1;

    const opp1 = halfedges[e1];
    const opp2 = halfedges[e2];
    if (opp1 !== -1 && !queuedOrRejected[opp1] && isStructurallyPeelable(opp1)) {
      queuedOrRejected[opp1] = 1;
      const a = triangles[opp1];
      const b = triangles[nextHE(opp1)];
      heap.push({
        e: opp1,
        lenSq:
          (envPts[a].x - envPts[b].x) ** 2 + (envPts[a].y - envPts[b].y) ** 2,
      });
    }
    if (opp2 !== -1 && !queuedOrRejected[opp2] && isStructurallyPeelable(opp2)) {
      queuedOrRejected[opp2] = 1;
      const a = triangles[opp2];
      const b = triangles[nextHE(opp2)];
      heap.push({
        e: opp2,
        lenSq:
          (envPts[a].x - envPts[b].x) ** 2 + (envPts[a].y - envPts[b].y) ** 2,
      });
    }
  }

  // Extract CCW boundary loop from remaining alive triangles
  let startEdge = -1;
  for (let e = 0; e < numHalf; e++) {
    const t = Math.floor(e / 3);
    if (!triAlive[t]) continue;
    const opp = halfedges[e];
    if (opp === -1 || !triAlive[Math.floor(opp / 3)]) {
      startEdge = e;
      break;
    }
  }
  if (startEdge === -1) return null;

  const boundaryPoly = [];
  let curEdge = startEdge;
  for (let guard = 0; guard <= numHalf; guard++) {
    boundaryPoly.push(envPts[triangles[curEdge]]);
    let step = nextHE(curEdge);
    while (
      halfedges[step] !== -1 &&
      triAlive[Math.floor(halfedges[step] / 3)]
    ) {
      step = nextHE(halfedges[step]);
    }
    curEdge = step;
    if (curEdge === startEdge) break;
  }

  if (boundaryPoly.length < 3 || curEdge !== startEdge) {
    return null;
  }

  onMesh?.({ points: envPts, triangles, halfedges, alive: triAlive, index: combinedIndex });
  const finalPoly = ensureCCW(boundaryPoly);
  const audit = verifyContainment(
    finalPoly,
    segments,
    points,
    rEff - 1e-2,
    spatialIndex
  );
  return audit.valid ? finalPoly : null;
}

/**
 * Sphere-traced inward pocket carving: probes long boundary edges to find
 * deep empty pockets and inserts 1 reflex vertex to pull the boundary in up to rEff.
 */
function carveEmptyPockets(initialPoly, spatialIndex, rEff, late = () => false, maxCarves = 120) {
  const poly = ensureCCW(initialPoly);
  const M0 = poly.length;
  if (M0 < 3) return poly;

  const totalArea = polygonArea(poly);
  const minGain = Math.max(totalArea * 0.0004, rEff * rEff * 2);
  const minEdgeLen = Math.max(rEff * 3, 1);

  const cap = M0 + maxCarves + 4;
  const xs = new Float64Array(cap);
  const ys = new Float64Array(cap);
  const prev = new Int32Array(cap);
  const next = new Int32Array(cap);
  const ver = new Int32Array(cap);
  const alive = new Uint8Array(cap);
  const eMinX = new Float64Array(cap);
  const eMaxX = new Float64Array(cap);
  const eMinY = new Float64Array(cap);
  const eMaxY = new Float64Array(cap);

  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinY = Infinity;
  let pMaxY = -Infinity;

  for (let i = 0; i < M0; i++) {
    const x = poly[i].x;
    const y = poly[i].y;
    xs[i] = x;
    ys[i] = y;
    if (x < pMinX) pMinX = x;
    if (x > pMaxX) pMaxX = x;
    if (y < pMinY) pMinY = y;
    if (y > pMaxY) pMaxY = y;
    prev[i] = (i - 1 + M0) % M0;
    next[i] = (i + 1) % M0;
    alive[i] = 1;
  }

  let nextAlloc = M0;
  let head = 0;

  // Dynamic 64x64 grid for O(1) vertex/edge checks during carving
  const useGrid = M0 > 200;
  const G = 64;
  const invGridW = G / Math.max(pMaxX - pMinX, 1);
  const invGridH = G / Math.max(pMaxY - pMinY, 1);
  const clampCell = (c) => (c < 0 ? 0 : c >= G ? G - 1 : c);

  const vCellHead = useGrid ? new Int32Array(G * G).fill(-1) : null;
  const vCellPrev = useGrid ? new Int32Array(cap).fill(-1) : null;
  const vCellNext = useGrid ? new Int32Array(cap).fill(-1) : null;
  const cellEdges = useGrid ? Array.from({ length: G * G }, () => []) : null;
  const edgeCellList = useGrid ? new Array(cap).fill(null) : null;
  const longEdges = useGrid ? new Set() : null;
  const edgeStampArr = useGrid ? new Int32Array(cap) : null;
  let edgeStamp = 1;

  const insertVertexGrid = (u) => {
    if (!useGrid) return;
    const gx = clampCell(Math.floor((xs[u] - pMinX) * invGridW));
    const gy = clampCell(Math.floor((ys[u] - pMinY) * invGridH));
    const cid = gy * G + gx;
    const oldHead = vCellHead[cid];
    vCellPrev[u] = -1;
    vCellNext[u] = oldHead;
    if (oldHead !== -1) vCellPrev[oldHead] = u;
    vCellHead[cid] = u;
  };

  const removeEdgeGrid = (e) => {
    if (!useGrid) return;
    const list = edgeCellList[e];
    if (list === null) {
      longEdges.delete(e);
      return;
    }
    for (let i = 0; i < list.length; i++) {
      const bucket = cellEdges[list[i]];
      const pos = bucket.indexOf(e);
      if (pos !== -1) {
        const last = bucket.pop();
        if (pos < bucket.length) bucket[pos] = last;
      }
    }
    edgeCellList[e] = null;
  };

  const insertEdgeGrid = (e) => {
    if (!useGrid) return;
    const x0 = clampCell(Math.floor((eMinX[e] - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((eMaxX[e] - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((eMinY[e] - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((eMaxY[e] - pMinY) * invGridH));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 16) {
      edgeCellList[e] = null;
      longEdges.add(e);
      return;
    }
    const list = [];
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        const cid = row + cx;
        cellEdges[cid].push(e);
        list.push(cid);
      }
    }
    edgeCellList[e] = list;
  };

  const updateEdgeBox = (u, reindex = true) => {
    if (useGrid && reindex) removeEdgeGrid(u);
    const v = next[u];
    const ax = xs[u];
    const ay = ys[u];
    const bx = xs[v];
    const by = ys[v];
    eMinX[u] = ax < bx ? ax : bx;
    eMaxX[u] = ax > bx ? ax : bx;
    eMinY[u] = ay < by ? ay : by;
    eMaxY[u] = ay > by ? ay : by;
    if (useGrid && reindex) insertEdgeGrid(u);
  };

  for (let i = 0; i < M0; i++) {
    updateEdgeBox(i, false);
    if (useGrid) {
      insertVertexGrid(i);
      insertEdgeGrid(i);
    }
  }

  const anyVertexInTriangle = (tMinX, tMaxX, tMinY, tMaxY, A, B, C, skipU, skipV) => {
    if (!useGrid) {
      for (let k = next[skipV]; k !== skipU; k = next[k]) {
        const kx = xs[k];
        const ky = ys[k];
        if (kx < tMinX || kx > tMaxX || ky < tMinY || ky > tMaxY) continue;
        if (pointInTriangleInclusive({ x: kx, y: ky }, A, B, C)) return true;
      }
      return false;
    }
    const x0 = clampCell(Math.floor((tMinX - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((tMaxX - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((tMinY - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((tMaxY - pMinY) * invGridH));
    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        let k = vCellHead[row + cx];
        while (k !== -1) {
          if (k !== skipU && k !== skipV) {
            const kx = xs[k];
            const ky = ys[k];
            if (
              kx >= tMinX &&
              kx <= tMaxX &&
              ky >= tMinY &&
              ky <= tMaxY &&
              pointInTriangleInclusive({ x: kx, y: ky }, A, B, C)
            ) {
              return true;
            }
          }
          k = vCellNext[k];
        }
      }
    }
    return false;
  };

  const anyEdgeCrosses = (segA, segB, sMinX, sMaxX, sMinY, sMaxY, skipE1, skipE2) => {
    if (!useGrid) {
      let cur = head;
      do {
        if (cur !== skipE1 && cur !== skipE2) {
          if (
            !(
              sMaxX < eMinX[cur] ||
              eMaxX[cur] < sMinX ||
              sMaxY < eMinY[cur] ||
              eMaxY[cur] < sMinY
            )
          ) {
            const en = next[cur];
            if (
              segmentsIntersectOrTouch(
                segA,
                segB,
                { x: xs[cur], y: ys[cur] },
                { x: xs[en], y: ys[en] },
                1e-9
              )
            ) {
              return true;
            }
          }
        }
        cur = next[cur];
      } while (cur !== head);
      return false;
    }

    const x0 = clampCell(Math.floor((sMinX - pMinX) * invGridW));
    const x1 = clampCell(Math.floor((sMaxX - pMinX) * invGridW));
    const y0 = clampCell(Math.floor((sMinY - pMinY) * invGridH));
    const y1 = clampCell(Math.floor((sMaxY - pMinY) * invGridH));
    edgeStamp++;
    if (edgeStamp >= 0x7ffffff0) {
      edgeStampArr.fill(0);
      edgeStamp = 1;
    }
    const stamp = edgeStamp;

    for (let cy = y0; cy <= y1; cy++) {
      const row = cy * G;
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = cellEdges[row + cx];
        for (let i = 0; i < bucket.length; i++) {
          const e = bucket[i];
          if (edgeStampArr[e] === stamp) continue;
          edgeStampArr[e] = stamp;
          if (!alive[e] || e === skipE1 || e === skipE2) continue;
          if (
            sMaxX < eMinX[e] ||
            eMaxX[e] < sMinX ||
            sMaxY < eMinY[e] ||
            eMaxY[e] < sMinY
          ) {
            continue;
          }
          const en = next[e];
          if (
            segmentsIntersectOrTouch(
              segA,
              segB,
              { x: xs[e], y: ys[e] },
              { x: xs[en], y: ys[en] },
              1e-9
            )
          ) {
            return true;
          }
        }
      }
    }
    for (const e of longEdges) {
      if (!alive[e] || e === skipE1 || e === skipE2) continue;
      if (
        sMaxX < eMinX[e] ||
        eMaxX[e] < sMinX ||
        sMaxY < eMinY[e] ||
        eMaxY[e] < sMinY
      ) {
        continue;
      }
      const en = next[e];
      if (
        segmentsIntersectOrTouch(
          segA,
          segB,
          { x: xs[e], y: ys[e] },
          { x: xs[en], y: ys[en] },
          1e-9
        )
      ) {
        return true;
      }
    }
    return false;
  };

  const isCarveSafe = (u, v, A, B, C) => {
    if (cross(A, B, C) <= 1e-9) return false;
    const tMinX = Math.min(A.x, B.x, C.x) - 1e-8;
    const tMaxX = Math.max(A.x, B.x, C.x) + 1e-8;
    const tMinY = Math.min(A.y, B.y, C.y) - 1e-8;
    const tMaxY = Math.max(A.y, B.y, C.y) + 1e-8;

    if (anyVertexInTriangle(tMinX, tMaxX, tMinY, tMaxY, A, B, C, u, v)) {
      return false;
    }

    const pu = prev[u];
    if (
      anyEdgeCrosses(
        A,
        C,
        (A.x < C.x ? A.x : C.x) - 1e-8,
        (A.x > C.x ? A.x : C.x) + 1e-8,
        (A.y < C.y ? A.y : C.y) - 1e-8,
        (A.y > C.y ? A.y : C.y) + 1e-8,
        pu,
        u
      )
    ) {
      return false;
    }
    if (
      anyEdgeCrosses(
        C,
        B,
        (C.x < B.x ? C.x : B.x) - 1e-8,
        (C.x > B.x ? C.x : B.x) + 1e-8,
        (C.y < B.y ? C.y : B.y) - 1e-8,
        (C.y > B.y ? C.y : B.y) + 1e-8,
        u,
        v
      )
    ) {
      return false;
    }

    if (spatialIndex.anyFeatureInTriangle(A, B, C)) return false;
    if (!spatialIndex.isSegmentClear(A, C, rEff)) return false;
    if (!spatialIndex.isSegmentClear(C, B, rEff)) return false;
    return true;
  };

  const evaluateEdgeCarve = (u) => {
    if (!alive[u]) return null;
    const v = next[u];
    const A = { x: xs[u], y: ys[u] };
    const B = { x: xs[v], y: ys[v] };
    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const L = Math.hypot(dx, dy);
    if (L <= minEdgeLen) return null;

    const nx = -dy / L;
    const ny = dx / L;
    const maxDepth = L * 1.15;

    let bestC = null;
    let bestGain = minGain;

    for (const t of [0.25, 0.5, 0.75]) {
      const mx = A.x + t * dx;
      const my = A.y + t * dy;

      let depth = 0;
      for (let stepIdx = 0; stepIdx < 6; stepIdx++) {
        const probe = { x: mx + depth * nx, y: my + depth * ny };
        const d = spatialIndex.minDistToSegment(probe, probe);
        const advance = d - rEff * 1.03;
        if (advance <= rEff * 0.1) break;
        depth = Math.min(maxDepth, depth + advance);
        if (depth >= maxDepth) break;
      }

      if (depth <= rEff * 0.25) continue;

      let chosenC = { x: mx + depth * nx, y: my + depth * ny };
      if (!isCarveSafe(u, v, A, B, chosenC)) {
        let lo = 0;
        let hi = depth;
        let validD = 0;
        for (let bs = 0; bs < 8; bs++) {
          const mid = 0.5 * (lo + hi);
          const cand = { x: mx + mid * nx, y: my + mid * ny };
          if (isCarveSafe(u, v, A, B, cand)) {
            validD = mid;
            lo = mid;
          } else {
            hi = mid;
          }
        }
        if (validD <= rEff * 0.25) continue;
        chosenC = { x: mx + validD * nx, y: my + validD * ny };
      }

      const gain = 0.5 * cross(A, B, chosenC);
      if (gain > bestGain) {
        bestGain = gain;
        bestC = chosenC;
      }
    }

    if (!bestC) return null;
    return {
      u,
      v,
      vu: ver[u],
      vv: ver[v],
      cx: bestC.x,
      cy: bestC.y,
      lenSq: bestGain,
    };
  };

  const heap = new MaxHeap();
  for (let i = 0; i < M0; i++) {
    if (i % 256 === 0 && late()) return poly;
    const mv = evaluateEdgeCarve(i);
    if (mv) heap.push(mv);
  }

  let carves = 0;
  while (carves < maxCarves && heap.size > 0 && nextAlloc < cap) {
    const m = heap.pop();
    const u = m.u;
    const v = m.v;
    if (!alive[u] || !alive[v] || next[u] !== v) continue;
    if (ver[u] !== m.vu || ver[v] !== m.vv) continue;

    const A = { x: xs[u], y: ys[u] };
    const B = { x: xs[v], y: ys[v] };
    const C = { x: m.cx, y: m.cy };
    if (!isCarveSafe(u, v, A, B, C)) {
      const refreshed = evaluateEdgeCarve(u);
      if (refreshed) heap.push(refreshed);
      continue;
    }

    const w = nextAlloc++;
    xs[w] = C.x;
    ys[w] = C.y;
    alive[w] = 1;
    prev[w] = u;
    next[w] = v;
    next[u] = w;
    prev[v] = w;
    insertVertexGrid(w);
    updateEdgeBox(u, true);
    updateEdgeBox(w, false);
    if (useGrid) insertEdgeGrid(w);

    ver[u]++;
    ver[v]++;
    carves++;

    const m1 = evaluateEdgeCarve(u);
    const m2 = evaluateEdgeCarve(w);
    if (m1) heap.push(m1);
    if (m2) heap.push(m2);
  }

  const out = [];
  let cur = head;
  for (let guard = 0; guard < cap; guard++) {
    out.push({ x: xs[cur], y: ys[cur] });
    cur = next[cur];
    if (cur === head) break;
  }
  return ensureCCW(out);
}

/**
 * Compute initial OBB distance grid & Marching Squares contour, caching the base EDT
 * across buffer changes inside `edtCache` when provided.
 */
function buildInitialContour(
  segments,
  points,
  h0,
  obb,
  rEff,
  spatialIndex,
  edtCache = null
) {
  const W = obb.width;
  const H = obb.height;
  const maxDim = Math.max(W, H, rEff * 4, 1);

  let cellSize = maxDim / 260;
  let basePad = Math.max(Math.min(maxDim * 0.18, 80), rEff) + 4 * cellSize;
  let gridW = Math.ceil((W + 2 * basePad) / cellSize) + 2;
  let gridH = Math.ceil((H + 2 * basePad) / cellSize) + 2;

  if (gridW * gridH > 65000) {
    const scale = Math.sqrt((gridW * gridH) / 65000);
    cellSize *= scale;
    basePad = Math.max(Math.min(maxDim * 0.18, 80), rEff) + 4 * cellSize;
    gridW = Math.ceil((W + 2 * basePad) / cellSize) + 2;
    gridH = Math.ceil((H + 2 * basePad) / cellSize) + 2;
  }

  let pad = basePad;
  let baseSeeds;
  let baseDistGrid;

  if (edtCache && edtCache.baseDistGrid && rEff + 3 * edtCache.cellSize <= edtCache.pad) {
    cellSize = edtCache.cellSize;
    pad = edtCache.pad;
    gridW = edtCache.gridW;
    gridH = edtCache.gridH;
    baseSeeds = edtCache.seeds;
    baseDistGrid = edtCache.baseDistGrid;
  } else {
    const seeds = new Uint8Array(gridW * gridH);
    const invCell = 1 / cellSize;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const dx = p.x - obb.origin.x;
      const dy = p.y - obb.origin.y;
      const u = dx * obb.ux + dy * obb.uy;
      const v = dx * obb.vx + dy * obb.vy;
      const ix = Math.round((u + pad) * invCell);
      const iy = Math.round((v + pad) * invCell);
      if (ix >= 0 && ix < gridW && iy >= 0 && iy < gridH) {
        seeds[iy * gridW + ix] = 1;
      }
    }
    for (let i = 0; i < segments.length; i++) {
      const [a, b] = segments[i];
      const dax = a.x - obb.origin.x;
      const day = a.y - obb.origin.y;
      const dbx = b.x - obb.origin.x;
      const dby = b.y - obb.origin.y;
      const gaX = (dax * obb.ux + day * obb.uy + pad) * invCell;
      const gaY = (dax * obb.vx + day * obb.vy + pad) * invCell;
      const gbX = (dbx * obb.ux + dby * obb.uy + pad) * invCell;
      const gbY = (dbx * obb.vx + dby * obb.vy + pad) * invCell;
      rasterizeSegmentToSeeds(gaX, gaY, gbX, gbY, gridW, gridH, seeds);
    }

    baseSeeds = seeds;
    baseDistGrid = computeEdt2D(seeds, gridW, gridH, cellSize);
    if (edtCache) {
      edtCache.cellSize = cellSize;
      edtCache.pad = pad;
      edtCache.gridW = gridW;
      edtCache.gridH = gridH;
      edtCache.seeds = baseSeeds;
      edtCache.baseDistGrid = baseDistGrid;
    }
  }

  let R = rEff + 0.85 * cellSize;
  let distGrid = baseDistGrid;
  const inside = new Uint8Array(gridW * gridH);
  for (let i = 0; i < inside.length; i++) {
    inside[i] = distGrid[i] <= R ? 1 : 0;
  }

  const bridgedSeeds = new Uint8Array(baseSeeds);
  if (bridgeDisconnectedComponents(inside, gridW, gridH, bridgedSeeds)) {
    distGrid = computeEdt2D(bridgedSeeds, gridW, gridH, cellSize);
    for (let i = 0; i < inside.length; i++) {
      inside[i] = distGrid[i] <= R ? 1 : 0;
    }
  }

  const toLocal = (gx, gy) => {
    const u = gx * cellSize - pad;
    const v = gy * cellSize - pad;
    return {
      x: obb.origin.x + u * obb.ux + v * obb.vx,
      y: obb.origin.y + u * obb.uy + v * obb.vy,
    };
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const curInside = new Uint8Array(gridW * gridH);
    for (let i = 0; i < curInside.length; i++) {
      curInside[i] = distGrid[i] <= R ? 1 : 0;
    }
    const field = fillInteriorHoles(distGrid, curInside, gridW, gridH, R, cellSize);
    const gridLoop = extractMarchingSquaresLoop(field, gridW, gridH, R);
    if (gridLoop && gridLoop.length >= 3) {
      const candidateLocal = ensureCCW(gridLoop.map((pt) => toLocal(pt.x, pt.y)));
      const audit0 = verifyContainment(
        candidateLocal,
        segments,
        points,
        rEff - 1e-4,
        spatialIndex
      );
      if (audit0.valid) {
        return candidateLocal;
      }
    }
    R += cellSize;
  }

  return null;
}

/**
 * Stateful optimization session that caches local projection, SpatialIndex,
 * convex hull, OBB, base 2D EDT grid, and concave simplification hierarchy so
 * dragging vertex or buffer sliders stays fast on 10,000+ point files.
 */
export class OptimizerSession {
  constructor(includedFeatures) {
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

    this.featureCount = includedFeatures.length;
    this.proj = new LocalProjection(rawCoords);
    this.localSegments = [];
    this.localPoints = [];
    // Land inside an imported area is part of the site, except its own holes.
    this.areas = [];
    this.holeSegments = [];
    this.clear = null;
    const seenPointKeys = new Set();

    const addLocalPoint = (pt) => {
      const key = `${Math.round(pt.x * 1e5)},${Math.round(pt.y * 1e5)}`;
      if (!seenPointKeys.has(key)) {
        seenPointKeys.add(key);
        this.localPoints.push(pt);
      }
    };

    for (const f of includedFeatures) {
      for (const pl of f.polylines) {
        const projected = pl.map(([lon, lat]) => this.proj.toLocal(lon, lat));
        for (let i = 0; i < projected.length; i++) {
          addLocalPoint(projected[i]);
          if (i + 1 < projected.length) {
            const a = projected[i];
            const b = projected[i + 1];
            if (distSq(a, b) > 1e-12) {
              this.localSegments.push([a, b]);
            }
          }
        }
      }
      for (const [lon, lat] of f.points) {
        addLocalPoint(this.proj.toLocal(lon, lat));
      }
      if (f.type === 'polygon' || f.type === 'overlay') {
        f.polylines.forEach((path, i) => {
          const rings = [path, ...(f.holes?.[i] || [])].map((ring) =>
            ring.map(([lon, lat]) => this.proj.toLocal(lon, lat))
          );
          this.areas.push(rings);
          for (const ring of rings.slice(1)) {
            ring.forEach((a, j) => {
              const b = ring[(j + 1) % ring.length];
              if (distSq(a, b) > 1e-12) this.holeSegments.push([a, b]);
            });
          }
        });
      }
    }

    this.spatialIndex = new SpatialIndex(this.localSegments, this.localPoints);
    this.h0 = convexHull(this.localPoints);
    this.obb = minimumAreaOBB(this.h0);
    this.extent =
      this.h0.length >= 2
        ? dist(this.h0[0], this.h0[Math.floor(this.h0.length / 2)])
        : 0;

    this._edtCache = {};
    this._hierarchyCache = new Map();
    // Groups on one site share these, so many groups do not multiply the work
    // of a quick outline or the results held in memory.
    this.quickLimit = limits.quick;
    this.cacheSize = 6;
    this._bufferedHullCache = new Map();
  }

  // Reference features to keep clear while simplifying. Those far from the
  // site cannot meet its outline.
  keepClear(features = []) {
    this._hierarchyCache.clear();
    this.clear = null;
    const box = (pts) => {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of pts) {
        b[0] = Math.min(b[0], p.x);
        b[1] = Math.min(b[1], p.y);
        b[2] = Math.max(b[2], p.x);
        b[3] = Math.max(b[3], p.y);
      }
      return b;
    };
    const [w, s, e, n] = box(this.h0);
    const pad = Math.max(e - w, n - s) / 2 + 2000;
    const near = (pts) => {
      const b = box(pts);
      return b[0] <= e + pad && b[2] >= w - pad && b[1] <= n + pad && b[3] >= s - pad;
    };
    const local = (path) => path.map(([lon, lat]) => this.proj.toLocal(lon, lat));
    const segments = [];
    const points = [];
    const areas = [];
    for (const f of features) {
      for (const p of local(f.points)) if (near([p])) points.push(p);
      const area = f.type === 'polygon' || f.type === 'overlay';
      f.polylines.forEach((path, i) => {
        const rings = [path, ...((area && f.holes?.[i]) || [])].map(local);
        if (!near(rings[0])) return;
        if (area) areas.push(rings);
        for (const ring of rings) {
          for (let j = area ? 0 : 1; j < ring.length; j++) {
            const side = [ring.at(j - 1), ring[j]];
            if (distSq(...side) > 1e-12 && near(side)) segments.push(side);
          }
        }
      });
    }
    if (segments.length || points.length || areas.length) {
      this.clear = new KeepClear(segments, points, areas);
    }
  }

  _getEffectiveBuffer(bufferMeters) {
    const buf = Math.max(0, Number.isFinite(bufferMeters) ? bufferMeters : 0);
    return this.extent < 0.01 && buf <= 0 ? 5.0 : Math.max(buf, 0.05);
  }

  _getBufferedHull(rEff) {
    const key = rEff.toFixed(4);
    let hull = this._bufferedHullCache.get(key);
    if (!hull) {
      hull = ensureCCW(buildBufferedConvexHull(this.h0, rEff));
      this._bufferedHullCache.set(key, hull);
    }
    return hull;
  }

  // Whether the quick outline differs from the precise one.
  get large() {
    return this.localSegments.length > this.quickLimit;
  }

  _getHierarchy(rEff, { hollowMin = null, quick = false, deadline = Infinity, onProgress = null } = {}) {
    quick &&= this.large;
    const key = [rEff.toFixed(4), hollowMin, quick].join(':');
    // Try again after running out of time only when there is clearly more of it.
    const time = deadline - performance.now();
    const known = this._hierarchyCache.get(key);
    if (known !== undefined && !(known?.coarse && time > known.time + 1000)) return known;
    const late = () => performance.now() > deadline;

    // Work from lighter lines on a large site. Their slack joins the buffer here, and
    // the result is checked against the original lines.
    const light = lighten(this.localSegments, this.localPoints, rEff, quick ? this.quickLimit : limits.precise);
    const index = light.slack ? new SpatialIndex(light.segments, light.points) : this.spatialIndex;
    const reach = rEff + light.slack;
    const leaveOut = hollowMin !== null;
    const holes = leaveOut ? this.holeSegments : [];
    const segments = holes.length ? light.segments.concat(holes) : light.segments;
    let mesh = null;
    const vecContour = buildVectorConcaveContour(
      segments,
      light.points,
      this.obb,
      reach,
      holes.length ? new SpatialIndex(segments, light.points) : index,
      onProgress,
      leaveOut ? (found) => (mesh = found) : null,
      late
    );

    onProgress?.('Building distance-field contour…');
    const rasterContour = buildInitialContour(
      light.segments,
      light.points,
      this.h0,
      this.obb,
      reach,
      index,
      this._edtCache
    );

    let contourLocal = null;
    if (vecContour && rasterContour) {
      contourLocal =
        polygonArea(vecContour) <= polygonArea(rasterContour)
          ? vecContour
          : rasterContour;
    } else {
      contourLocal = vecContour || rasterContour;
    }

    if (contourLocal) {
      onProgress?.('Carving remaining empty pockets…');
      contourLocal = carveEmptyPockets(contourLocal, index, reach, late);
    }

    onProgress?.('Building progressive vertex hierarchy…');
    const { clear } = this;
    const price = (Math.max(this.obb.width, this.obb.height) / 40) ** 2;
    // Out of time, so finish from the coarse grid and leave hollows filled.
    const coarse = !!rasterContour && late();
    let found = null;
    if (contourLocal) {
      const outer = buildSimplificationHierarchy(coarse ? rasterContour : contourLocal, index, reach, {
        clear,
        price,
      });
      const rings =
        mesh && !coarse ? findHollows(mesh, reach, Math.max(hollowMin, 1), landTest(this.areas)) : [];
      const hollows = rings.map((ring) => ({
        ...buildSimplificationHierarchy(ring, mesh.index, reach, { hollow: true, clear, price }),
        holdsClear: !!clear?.ring(ring),
      }));
      found = { outer, hollows, price, slack: light.slack, coarse, time };
    }

    // A large site keeps fewer results, because each holds many copies.
    const most = found?.outer.tightCount > 8000 ? 2 : this.cacheSize;
    while (this._hierarchyCache.size >= most) {
      const oldest = this._hierarchyCache.keys().next().value;
      this._hierarchyCache.delete(oldest);
    }
    this._hierarchyCache.set(key, found);
    return found;
  }

  compute({
    mode = 'concave',
    targetK = 12,
    bufferMeters = 5,
    // Leave out enclosed open land of at least this many square meters.
    hollowMin = null,
    onProgress = null,
    // Draw a large site from lighter lines.
    quick = false,
    // When to settle for a coarse outline, as a performance.now() time.
    deadline = Infinity,
  } = {}) {
    const t0 = performance.now();
    const k = Math.max(3, Math.min(MAX_VERTICES, Math.round(targetK)));
    const buf = Math.max(0, Number.isFinite(bufferMeters) ? bufferMeters : 0);
    const rEff = this._getEffectiveBuffer(buf);

    let finalLocal = null;
    let finalVerification = null;
    let usedFallback = false;
    let convexPoly = null;
    let convexArea = 0;
    let maxDetailVertices = null;
    let holes = [];
    let clearVertices = null;
    let slackMeters = 0;
    let coarse = false;

    if (mode === 'convex' || k <= 3 || this.localPoints.length <= 2) {
      onProgress?.('Optimizing convex polygon…');
      const res = computeConvexEnclosingKgon(this.localPoints, buf, k, {
        h0: this.h0,
        obb: this.obb,
      });
      finalLocal = res.poly;
      convexPoly = res.poly;
      convexArea = res.area;
      finalVerification = verifyContainment(
        finalLocal,
        this.localSegments,
        this.localPoints,
        Math.max(0, rEff - 1e-2),
        this.spatialIndex
      );
    } else {
      const bufferedHull = this._getBufferedHull(rEff);
      const bufferedHullArea = polygonArea(bufferedHull);
      convexPoly = bufferedHull;
      convexArea = bufferedHullArea;

      const found = this._getHierarchy(rEff, { hollowMin, quick, deadline, onProgress });
      slackMeters = found?.slack || 0;
      coarse = !!found?.coarse;
      const share = found && shareVertices(found.outer, found.hollows, k, found.price);
      maxDetailVertices = found
        ? found.hollows.reduce((n, h) => n + h.tightCount, found.outer.tightCount)
        : null;
      clearVertices = share ? share.clearCount : null;
      const candidate = share ? found.outer.getAtK(share.counts[0]) : null;
      const cut = share
        ? found.hollows.flatMap((h, i) => (share.counts[i + 1] ? [h.getAtK(share.counts[i + 1])] : []))
        : [];
      const checked = (outer) =>
        checkHollows(outer, cut, this.spatialIndex, this.localPoints, Math.max(0, rEff - 2e-2));

      if (candidate && candidate.length <= k) {
        onProgress?.('Verifying 100% containment…');
        const candArea = polygonArea(candidate);
        const audit = verifyContainment(
          candidate,
          this.localSegments,
          this.localPoints,
          Math.max(0, rEff - 1e-2),
          this.spatialIndex
        );
        // The hull can be smaller but still reach what this ring stays off.
        if (audit.valid && (candArea < bufferedHullArea || (this.clear && clearVertices === null))) {
          finalLocal = candidate;
          finalVerification = audit;
          holes = checked(finalLocal);
        }
      }

      if (!finalLocal) {
        const outerK = cut.length ? Math.max(3, share.counts[0]) : k;
        const convexSafe = computeConvexEnclosingKgon(this.localPoints, buf, outerK, {
          h0: this.h0,
          obb: this.obb,
        });
        finalLocal = convexSafe.poly;
        holes = checked(finalLocal);
        convexPoly = convexSafe.poly;
        convexArea = convexSafe.area;
        finalVerification = verifyContainment(
          finalLocal,
          this.localSegments,
          this.localPoints,
          Math.max(0, convexSafe.rEff - 1e-2),
          this.spatialIndex
        );
        usedFallback = true;
      }
    }

    const ringWgs84 = finalLocal.map((p) => this.proj.toWgs84(p.x, p.y));
    const convexRingWgs84 = convexPoly.map((p) => this.proj.toWgs84(p.x, p.y));
    const total = (read) => holes.reduce((n, ring) => n + read(ring), 0);
    const hollowSqMeters = total(polygonArea);
    const areaSqMeters = polygonArea(finalLocal) - hollowSqMeters;
    const perimeterMeters = polygonPerimeter(finalLocal) + total(polygonPerimeter);
    finalVerification.vertexCount += total((ring) => ring.length);
    const savingsPercent =
      convexArea > 0
        ? Math.max(0, ((convexArea - areaSqMeters) / convexArea) * 100)
        : 0;

    return {
      mode,
      targetK: k,
      maxDetailVertices,
      requestedBufferMeters: buf,
      effectiveBufferMeters: rEff,
      ringLocal: finalLocal,
      ringWgs84,
      holesWgs84: holes.map((ring) => ring.map((p) => this.proj.toWgs84(p.x, p.y))),
      hollowSqMeters,
      // Vertices needed to stay off keep-clear layers, when the limit is lower.
      clearVertices,
      // How far lines were thinned on a large site, and whether time ran out.
      slackMeters,
      coarse,
      convexRingWgs84,
      areaSqMeters,
      perimeterMeters,
      convexAreaSqMeters: convexArea,
      savingsPercent,
      usedConvexFallback: usedFallback,
      verification: finalVerification,
      inputCounts: {
        features: this.featureCount,
        segments: this.localSegments.length,
        points: this.localPoints.length,
      },
      computeMs: performance.now() - t0,
    };
  }
}

/**
 * Compute tight-fit (potentially concave) enclosing k-gon around segments and points.
 */
export function computeConcaveEnclosingKgon(segments, points, bufferMeters, targetK) {
  const k = Math.max(3, Math.min(MAX_VERTICES, Math.round(targetK)));
  const h0 = convexHull(points);
  const obb = minimumAreaOBB(h0);
  const convexResult = computeConvexEnclosingKgon(points, bufferMeters, k, { h0, obb });
  const rEff = convexResult.rEff;

  if (k <= 3 || points.length <= 2) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: false,
    };
  }

  const spatialIndex = new SpatialIndex(segments, points);
  const vecContour = buildVectorConcaveContour(
    segments,
    points,
    obb,
    rEff,
    spatialIndex
  );
  const rasterContour = buildInitialContour(
    segments,
    points,
    h0,
    obb,
    rEff,
    spatialIndex
  );
  let contourLocal = null;
  if (vecContour && rasterContour) {
    contourLocal =
      polygonArea(vecContour) <= polygonArea(rasterContour)
        ? vecContour
        : rasterContour;
  } else {
    contourLocal = vecContour || rasterContour;
  }
  if (!contourLocal) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: true,
    };
  }

  contourLocal = carveEmptyPockets(contourLocal, spatialIndex, rEff);
  const hierarchy = buildSimplificationHierarchy(contourLocal, spatialIndex, rEff);
  const simplified = hierarchy.getAtK(k);
  if (!simplified || simplified.length > k) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: true,
    };
  }

  const finalAudit = verifyContainment(
    simplified,
    segments,
    points,
    rEff - 1e-3,
    spatialIndex
  );
  const simplifiedArea = polygonArea(simplified);

  if (!finalAudit.valid || simplifiedArea >= convexResult.area) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: !(simplifiedArea >= convexResult.area && finalAudit.valid),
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
 * Top-level one-shot helper wrapping OptimizerSession.
 */
export function computeBoundingPolygon(
  includedFeatures,
  { mode = 'concave', targetK = 12, bufferMeters = 5, onProgress = null } = {}
) {
  const session = new OptimizerSession(includedFeatures);
  return session.compute({ mode, targetK, bufferMeters, onProgress });
}
