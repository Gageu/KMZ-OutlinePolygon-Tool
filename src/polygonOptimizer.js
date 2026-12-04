/**
 * High-speed minimum-area enclosing k-gon optimization:
 *  - Convex mode: Minkowski buffer + Greedy edge elimination + Rotating Calipers OBB +
 *    adaptive coordinate descent with golden-section search.
 *  - Tight-Fit (Concave) mode: OBB-aligned 2D Felzenszwalb-Huttenlocher Euclidean Distance
 *    Transform + MST component bridging + hole flood-fill + Marching Squares contour +
 *    Min-Heap linked-list simplification with progressive history caching (OptimizerSession).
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
export const MAX_VERTICES = 1000;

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
 * Fast pre-decimation of strictly collinear runs along the Marching Squares contour.
 */
function decimateCollinearSafe(poly, spatialIndex, rEff) {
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
        height < 1e-4 &&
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
 */
function buildSimplificationHierarchy(initialPoly, spatialIndex, rEff) {
  const cleanPoly = decimateCollinearSafe(ensureCCW(initialPoly), spatialIndex, rEff);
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

  for (let i = 0; i < M; i++) {
    xs[i] = cleanPoly[i].x;
    ys[i] = cleanPoly[i].y;
    prev[i] = (i - 1 + M) % M;
    next[i] = (i + 1) % M;
    alive[i] = 1;
  }

  const updateEdgeBox = (u) => {
    const v = next[u];
    const ax = xs[u];
    const ay = ys[u];
    const bx = xs[v];
    const by = ys[v];
    eMinX[u] = ax < bx ? ax : bx;
    eMaxX[u] = ax > bx ? ax : bx;
    eMinY[u] = ay < by ? ay : by;
    eMaxY[u] = ay > by ? ay : by;
  };

  for (let i = 0; i < M; i++) updateEdgeBox(i);

  let aliveCount = M;
  let head = 0;

  const extractPolygonFromArrays = (cXs, cYs, cNext, cHead) => {
    const out = [];
    let cur = cHead;
    do {
      out.push({ x: cXs[cur], y: cYs[cur] });
      cur = cNext[cur];
    } while (cur !== cHead && out.length <= M);
    return ensureCCW(out);
  };

  if (M <= 3) {
    const snap = extractPolygonFromArrays(xs, ys, next, head);
    return {
      tightCount: snap.length,
      getAtK: () => snap,
    };
  }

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

    // 1. No other live vertex inside triangle (vPrev, vCurr, vNext)
    for (let k = next[uNext]; k !== uPrev; k = next[k]) {
      const kx = xs[k];
      const ky = ys[k];
      if (kx < tMinX || kx > tMaxX || ky < tMinY || ky > tMaxY) continue;
      if (pointInTriangleInclusive({ x: kx, y: ky }, vPrev, vCurr, vNext)) {
        return false;
      }
    }

    // 2. Chord (vPrev, vNext) must not intersect/touch any non-adjacent edge
    const cMinX = (vPrev.x < vNext.x ? vPrev.x : vNext.x) - 1e-8;
    const cMaxX = (vPrev.x > vNext.x ? vPrev.x : vNext.x) + 1e-8;
    const cMinY = (vPrev.y < vNext.y ? vPrev.y : vNext.y) - 1e-8;
    const cMaxY = (vPrev.y > vNext.y ? vPrev.y : vNext.y) + 1e-8;

    for (let e = next[uNext]; e !== prev[uPrev]; e = next[e]) {
      if (
        cMaxX < eMinX[e] ||
        eMaxX[e] < cMinX ||
        cMaxY < eMinY[e] ||
        eMaxY[e] < cMinY
      ) {
        continue;
      }
      const en = next[e];
      if (
        segmentsIntersectOrTouch(
          vPrev,
          vNext,
          { x: xs[e], y: ys[e] },
          { x: xs[en], y: ys[en] },
          1e-9
        )
      ) {
        return false;
      }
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

    for (let k = next[i2]; k !== i1; k = next[k]) {
      const kx = xs[k];
      const ky = ys[k];
      if (kx < tMinX || kx > tMaxX || ky < tMinY || ky > tMaxY) continue;
      if (pointInTriangleInclusive({ x: kx, y: ky }, p1, vStar, p2)) {
        return null;
      }
    }

    const p0 = { x: p0x, y: p0y };
    const p3 = { x: p3x, y: p3y };
    const e1MinX = (p0x < vx ? p0x : vx) - 1e-8;
    const e1MaxX = (p0x > vx ? p0x : vx) + 1e-8;
    const e1MinY = (p0y < vy ? p0y : vy) - 1e-8;
    const e1MaxY = (p0y > vy ? p0y : vy) + 1e-8;

    const e2MinX = (p3x < vx ? p3x : vx) - 1e-8;
    const e2MaxX = (p3x > vx ? p3x : vx) + 1e-8;
    const e2MinY = (p3y < vy ? p3y : vy) - 1e-8;
    const e2MaxY = (p3y > vy ? p3y : vy) + 1e-8;

    const prevI0 = prev[i0];
    for (let e = next[i3]; e !== i0; e = next[e]) {
      const en = next[e];
      const touches1 = e === i0 || e === i1 || en === i0 || e === prevI0;
      if (
        !touches1 &&
        !(
          e1MaxX < eMinX[e] ||
          eMaxX[e] < e1MinX ||
          e1MaxY < eMinY[e] ||
          eMaxY[e] < e1MinY
        )
      ) {
        if (
          segmentsIntersectOrTouch(
            p0,
            vStar,
            { x: xs[e], y: ys[e] },
            { x: xs[en], y: ys[en] },
            1e-9
          )
        ) {
          return null;
        }
      }

      const touches2 = e === i1 || e === i2 || e === i3 || en === i3;
      if (
        !touches2 &&
        !(
          e2MaxX < eMinX[e] ||
          eMaxX[e] < e2MinX ||
          e2MaxY < eMinY[e] ||
          eMaxY[e] < e2MinY
        )
      ) {
        if (
          segmentsIntersectOrTouch(
            vStar,
            p3,
            { x: xs[e], y: ys[e] },
            { x: xs[en], y: ys[en] },
            1e-9
          )
        ) {
          return null;
        }
      }
    }

    return {
      type: 'merge',
      u: i1,
      uNext: i2,
      vx,
      vy,
      cost: 0.5 * addedArea2,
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

    if (Math.abs(c) < 1e-6 * Math.max(baseLenSq, 1)) {
      if (canShortcutLinked(u, true)) {
        consider({
          type: 'remove',
          u,
          cost: 0,
          requireContainment: true,
          vPrev: ver[uPrev],
          vCurr: ver[u],
          vNext: ver[uNext],
        });
      } else if (c <= 0 && canShortcutLinked(u, false)) {
        consider({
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
        consider({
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
        consider({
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
      alive: alive.slice(),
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
        ops.push({ type: 'remove', u });
      }

      next[uPrev] = uNext;
      prev[uNext] = uPrev;
      alive[u] = 0;
      aliveCount--;
      if (head === u) head = uNext;
      updateEdgeBox(uPrev);

      if (tightSnapshot && aliveCount % checkpointStride === 0) {
        saveCheckpoint();
      }

      const p2 = prev[uPrev];
      const n2 = next[uNext];
      ver[u]++;
      ver[p2]++;
      ver[uPrev]++;
      ver[uNext]++;
      ver[n2]++;

      const m1 = computeMoveAtLinked(p2);
      const m2 = computeMoveAtLinked(uPrev);
      const m3 = computeMoveAtLinked(uNext);
      const m4 = computeMoveAtLinked(n2);
      if (m1) heap.push(m1);
      if (m2) heap.push(m2);
      if (m3) heap.push(m3);
      if (m4) heap.push(m4);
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

      ops.push({ type: 'merge', u: i1, uNext: i2, vx: recheck.vx, vy: recheck.vy });

      xs[i1] = recheck.vx;
      ys[i1] = recheck.vy;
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
      ver[i2]++;
      ver[prevI0]++;
      ver[i0]++;
      ver[i1]++;
      ver[i3]++;

      const m1 = computeMoveAtLinked(prevI0);
      const m2 = computeMoveAtLinked(i0);
      const m3 = computeMoveAtLinked(i1);
      const m4 = computeMoveAtLinked(i3);
      if (m1) heap.push(m1);
      if (m2) heap.push(m2);
      if (m3) heap.push(m3);
      if (m4) heap.push(m4);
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
    this._bufferedHullCache = new Map();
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

  _getHierarchy(rEff) {
    const key = rEff.toFixed(4);
    if (this._hierarchyCache.has(key)) {
      return this._hierarchyCache.get(key);
    }
    const contourLocal = buildInitialContour(
      this.localSegments,
      this.localPoints,
      this.h0,
      this.obb,
      rEff,
      this.spatialIndex,
      this._edtCache
    );
    const hierarchy = contourLocal
      ? buildSimplificationHierarchy(contourLocal, this.spatialIndex, rEff)
      : null;
    if (this._hierarchyCache.size >= 6) {
      const oldest = this._hierarchyCache.keys().next().value;
      this._hierarchyCache.delete(oldest);
    }
    this._hierarchyCache.set(key, hierarchy);
    return hierarchy;
  }

  compute({ mode = 'concave', targetK = 12, bufferMeters = 5 } = {}) {
    const t0 = performance.now();
    const k = Math.max(3, Math.min(MAX_VERTICES, Math.round(targetK)));
    const buf = Math.max(0, Number.isFinite(bufferMeters) ? bufferMeters : 0);
    const rEff = this._getEffectiveBuffer(buf);

    let finalLocal = null;
    let finalVerification = null;
    let usedFallback = false;
    let convexPoly = null;
    let convexArea = 0;

    if (mode === 'convex' || k <= 3 || this.localPoints.length <= 2) {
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
      // Fast exact buffered convex hull for ghost comparison & area savings
      const bufferedHull = this._getBufferedHull(rEff);
      const bufferedHullArea = polygonArea(bufferedHull);
      convexPoly = bufferedHull;
      convexArea = bufferedHullArea;

      const hierarchy = this._getHierarchy(rEff);
      const candidate = hierarchy ? hierarchy.getAtK(k) : null;

      if (candidate && candidate.length <= k) {
        const candArea = polygonArea(candidate);
        const audit = verifyContainment(
          candidate,
          this.localSegments,
          this.localPoints,
          Math.max(0, rEff - 1e-2),
          this.spatialIndex
        );
        if (audit.valid && candArea < bufferedHullArea) {
          finalLocal = candidate;
          finalVerification = audit;
        }
      }

      if (!finalLocal) {
        const convexSafe = computeConvexEnclosingKgon(this.localPoints, buf, k, {
          h0: this.h0,
          obb: this.obb,
        });
        finalLocal = convexSafe.poly;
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
    const areaSqMeters = polygonArea(finalLocal);
    const perimeterMeters = polygonPerimeter(finalLocal);
    const savingsPercent =
      convexArea > 0
        ? Math.max(0, ((convexArea - areaSqMeters) / convexArea) * 100)
        : 0;

    return {
      mode,
      targetK: k,
      requestedBufferMeters: buf,
      effectiveBufferMeters: rEff,
      ringLocal: finalLocal,
      ringWgs84,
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
  const contourLocal = buildInitialContour(
    segments,
    points,
    h0,
    obb,
    rEff,
    spatialIndex
  );
  if (!contourLocal) {
    return {
      ...convexResult,
      convexArea: convexResult.area,
      convexPoly: convexResult.poly,
      usedConvexFallback: true,
    };
  }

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
  { mode = 'concave', targetK = 12, bufferMeters = 5 } = {}
) {
  const session = new OptimizerSession(includedFeatures);
  return session.compute({ mode, targetK, bufferMeters });
}
