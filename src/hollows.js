// Hollow areas and keep-clear layers for one outline.
// A hollow is open land that site features fully enclose. Every hollow keeps
// the buffer from every feature, so leaving it out never uncovers the site.
import {
  SpatialIndex,
  buildPolyYSlabIndex,
  isSimplePolygon,
  pointInPolyFast,
  polygonSignedArea,
} from './geometry.js';

const next = (e) => (e % 3 === 2 ? e - 2 : e + 1);
const edgesOf = (ring) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]]);
const inside = (p, slab) => pointInPolyFast(p.x, p.y, slab) === 'inside';

// Areas as [outer ring, ...holes]. Tells whether a point is on their land.
export function landTest(areas) {
  const slabs = areas
    .filter(([outer]) => outer.length > 2)
    .map((rings) => rings.filter((r) => r.length > 2).map(buildPolyYSlabIndex));
  return (p) => slabs.some(([outer, ...holes]) => inside(p, outer) && !holes.some((h) => inside(p, h)));
}

// Reference features that simplifying should not reach.
export class KeepClear {
  constructor(segments, points, areas) {
    this.index = new SpatialIndex(segments, points);
    this.within = landTest(areas);
    this.segments = segments;
    this.points = points;
  }
  triangle(a, b, c) {
    return (
      this.index.anyFeatureInTriangle(a, b, c) ||
      this.within({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 })
    );
  }
  // Whether any keep-clear feature reaches the land inside a ring.
  ring(ring) {
    if (this.within(ring[0]) || edgesOf(ring).some(([a, b]) => !this.index.isSegmentClear(a, b, 1e-6)))
      return true;
    const slab = buildPolyYSlabIndex(ring);
    return this.points.some((p) => inside(p, slab)) || this.segments.some(([a]) => inside(a, slab));
  }
}

// Grow each hollow over the triangles that keep the buffer. Adding a triangle
// only where the ring stays simple means a hollow never circles a feature.
export function findHollows({ points, triangles, halfedges, alive, index }, buffer, minArea, isSite) {
  const count = triangles.length / 3;
  const corners = (t) => [0, 1, 2].map((i) => points[triangles[3 * t + i]]);
  const size = (t) => Math.abs(polygonSignedArea(corners(t)));
  const state = new Uint8Array(count);
  const isClear = (t) => {
    if (!state[t]) {
      const [a, b, c] = corners(t);
      state[t] =
        !index.anyFeatureInTriangle(a, b, c) &&
        index.isSegmentClear(a, b, buffer) &&
        index.isSegmentClear(b, c, buffer) &&
        index.isSegmentClear(c, a, buffer)
          ? 1
          : 2;
    }
    return state[t] === 1;
  };
  const across = (e) => (halfedges[e] < 0 ? -1 : Math.floor(halfedges[e] / 3));
  const usable = (t) => t >= 0 && alive[t] && isClear(t);
  const seeds = [];
  for (let t = 0; t < count; t++) {
    const area = alive[t] ? size(t) : 0;
    if (area > minArea / 500) seeds.push([t, area]);
  }
  seeds.sort((a, b) => b[1] - a[1]);

  const seen = new Uint8Array(count),
    taken = new Uint8Array(count);
  const isTaken = (t) => t >= 0 && taken[t] === 1;
  const rings = [];
  for (const [seed] of seeds) {
    if (seen[seed] || !isClear(seed)) continue;
    const [a, b, c] = corners(seed);
    if (!isSite({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 })) {
      const edge = new Set([0, 1, 2].map((i) => triangles[3 * seed + i]));
      const queue = [seed];
      taken[seed] = 1;
      for (let q = 0; q < queue.length; q++) {
        for (let e = 3 * queue[q]; e < 3 * queue[q] + 3; e++) {
          const t = across(e);
          if (isTaken(t) || !usable(t)) continue;
          const sides = [0, 1, 2].map((i) => 3 * t + i);
          const shared = sides.filter((s) => isTaken(across(s)));
          if (shared.length === 1) {
            const far = triangles[next(next(shared[0]))];
            if (edge.has(far)) continue;
            edge.add(far);
          } else if (shared.length === 2) {
            // The corner between two shared sides moves inside the hollow.
            const open = sides.find((s) => !shared.includes(s));
            edge.delete(triangles[next(next(open))]);
          } else continue;
          taken[t] = 1;
          queue.push(t);
        }
      }
      const start = queue.flatMap((t) => [3 * t, 3 * t + 1, 3 * t + 2]).find((e) => !isTaken(across(e)));
      const ring = [];
      let e = start;
      do {
        ring.push(points[triangles[e]]);
        e = next(e);
        while (isTaken(across(e))) e = next(halfedges[e]);
      } while (e !== start && ring.length <= 3 * queue.length);
      // Clockwise, so the site is on the left as it is for the outer ring.
      if (e === start && polygonSignedArea(ring) >= minArea) rings.push(ring.reverse());
    }
    // One hollow for each open space.
    const flood = [seed];
    seen[seed] = 1;
    while (flood.length) {
      const t = flood.pop();
      for (let e = 3 * t; e < 3 * t + 3; e++) {
        const n = across(e);
        if (n >= 0 && !seen[n] && usable(n)) {
          seen[n] = 1;
          flood.push(n);
        }
      }
    }
  }
  return rings;
}

// Share a vertex limit between the outer ring and its hollows. Always take the
// cheapest simplification, and fill a hollow when that costs less than keeping
// its vertices. Reaching a keep-clear feature adds `price` to the cost.
export function shareVertices(outer, hollows, limit, price) {
  const list = [outer, ...hollows];
  const state = list.map((h) => ({ count: h.tightCount, area: h.tightArea, at: 0 }));
  let total = state.reduce((n, s) => n + s.count, 0);
  let clearCount = null;
  while (total > limit) {
    let best = Infinity,
      pick = -1,
      fill = false;
    for (let i = 0; i < list.length; i++) {
      const s = state[i];
      if (!s.count) continue;
      const cost = list[i].steps[s.at]?.cost ?? Infinity;
      if (cost < best) [best, pick, fill] = [cost, i, false];
      if (!i) continue;
      const whole = (s.area + (list[i].holdsClear ? price : 0)) / s.count;
      if (whole < best) [best, pick, fill] = [whole, i, true];
    }
    if (pick < 0) return null;
    const s = state[pick];
    const step = list[pick].steps[s.at];
    if (clearCount === null && (fill ? list[pick].holdsClear : step.reaches)) clearCount = total;
    if (fill) {
      total -= s.count;
      s.count = 0;
    } else {
      s.area -= step.added;
      s.at++;
      s.count--;
      total--;
    }
  }
  return { counts: state.map((s) => s.count), clearCount };
}

// Independent check. A hollow that fails is filled in, which only adds land.
export function checkHollows(outer, hollows, index, features, buffer) {
  const kept = [];
  if (!hollows.length) return kept;
  const shell = buildPolyYSlabIndex(outer);
  const rings = [new SpatialIndex(edgesOf(outer), [])];
  const slabs = [];
  for (const ring of hollows) {
    const slab = buildPolyYSlabIndex(ring);
    const good =
      isSimplePolygon(ring) &&
      inside(ring[0], shell) &&
      edgesOf(ring).every(
        ([a, b]) => index.isSegmentClear(a, b, buffer) && rings.every((r) => r.isSegmentClear(a, b, 1e-3)),
      ) &&
      !slabs.some((other, i) => inside(ring[0], other) || inside(kept[i][0], slab)) &&
      !features.some((p) => pointInPolyFast(p.x, p.y, slab) !== 'outside');
    if (!good) continue;
    kept.push(ring);
    slabs.push(slab);
    rings.push(new SpatialIndex(edgesOf(ring), []));
  }
  return kept;
}
